'use strict';

/**
 * OBD Fuel module (isolated).
 *
 * Estimated fuel level for OBD vehicles that report fuel USED but not fuel LEFT:
 *   level = level at setup (or last confirmed entry) - fuel used since then
 *
 * Isolation rules:
 *  - Own tables only: obd_fuel_configs / obd_fuel_states / obd_fuel_events.
 *  - Nothing here reads or writes the sensor fuel or non-sensor (manual) fuel tables, except a
 *    read-only check that refuses setup on a vehicle that already has a manual fuel config.
 *  - onPacket() is the only code that runs in the packet path. It is cheap for vehicles that are
 *    not enabled (one Map lookup) and never throws to its caller.
 *  - If the tables do not exist yet (migration not applied), everything degrades to "no vehicles enabled".
 */

const db = require('../../config/db');
const { redis } = require('../../config/redis');
const { stepTank } = require('../../utils/obdTankEstimator');
const {
  isRoleSubjectToLicenseBlock,
  isVehicleLicenseExpired,
  LICENSE_EXPIRED_CODE,
  LICENSE_EXPIRED_MESSAGE,
} = require('../../utils/licenseExpiry');

const CACHE_REFRESH_MS = 60 * 1000;
const FLUSH_EVERY_MS = 60 * 1000;
const REDIS_TTL_SEC = 60 * 60 * 24 * 30;
const FUTURE_CLOCK_SLACK_MS = 10 * 60 * 1000;
const NO_DATA_AFTER_MS = 6 * 60 * 60 * 1000;

const stateKey = (id) => `obdfuel:state:${id}`;

let enabled = new Map(); // vehicleId -> { capacity, fuelType, low, critical }
let lastRefresh = 0;
let refreshing = false;
let warnedMissingTable = false;
const chains = new Map(); // vehicleId -> promise (keeps one vehicle's updates in order)

function round2(n) {
  return Math.round(n * 100) / 100;
}

async function refreshEnabled() {
  if (refreshing) return;
  refreshing = true;
  try {
    const res = await db.query(
      `SELECT vehicle_id, tank_capacity, fuel_type, low_alert_litres, critical_alert_litres
         FROM obd_fuel_configs WHERE enabled = TRUE`
    );
    const next = new Map();
    for (const r of res.rows) {
      next.set(String(r.vehicle_id), {
        capacity: Number(r.tank_capacity),
        fuelType: r.fuel_type,
        low: Number(r.low_alert_litres),
        critical: Number(r.critical_alert_litres)
      });
    }
    enabled = next;
  } catch (err) {
    if (!warnedMissingTable) {
      warnedMissingTable = true;
      console.warn('[OBD-FUEL] config cache not loaded (tables missing?):', err.message);
    }
  } finally {
    lastRefresh = Date.now();
    refreshing = false;
  }
}

/** Cheap check used in the packet path. Never touches the database on the hot path. */
function isEnabled(vehicleId) {
  if (Date.now() - lastRefresh > CACHE_REFRESH_MS) refreshEnabled().catch(() => {});
  return enabled.has(String(vehicleId));
}

function serialize(vehicleId, fn) {
  const key = String(vehicleId);
  const prev = chains.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  chains.set(key, next);
  next.finally(() => {
    if (chains.get(key) === next) chains.delete(key);
  }).catch(() => {});
  return next;
}

async function loadStateFromDb(vehicleId) {
  const res = await db.query(`SELECT * FROM obd_fuel_states WHERE vehicle_id = $1`, [vehicleId]);
  if (!res.rows.length) return null;
  const r = res.rows[0];
  return {
    level: Number(r.level_litres),
    anchorTime: new Date(r.anchor_time).getTime(),
    lastTime: r.last_packet_time ? new Date(r.last_packet_time).getTime() : 0,
    prev: null,
    used: Number(r.used_since_anchor_litres),
    total: Number(r.total_used_litres),
    source: r.last_source || null,
    confirmedAt: r.last_confirmed_at ? new Date(r.last_confirmed_at).getTime() : null,
    flushedAt: 0
  };
}

async function readState(vehicleId) {
  const raw = await redis.get(stateKey(vehicleId));
  if (raw) return JSON.parse(raw);
  return loadStateFromDb(vehicleId);
}

async function writeState(vehicleId, st) {
  await redis.set(stateKey(vehicleId), JSON.stringify(st), 'EX', REDIS_TTL_SEC);
}

async function flushToDb(vehicleId, st) {
  await db.query(
    `UPDATE obd_fuel_states
        SET level_litres = $2, used_since_anchor_litres = $3, total_used_litres = $4,
            last_packet_time = $5, last_source = $6, updated_at = NOW()
      WHERE vehicle_id = $1`,
    [vehicleId, st.level, round2(st.used), round2(st.total), st.lastTime ? new Date(st.lastTime) : null, st.source]
  );
  st.flushedAt = Date.now();
}

async function processPacket(vehicleId, obd, deviceTime) {
  const cfg = enabled.get(String(vehicleId));
  if (!cfg || !obd) return;
  const time = new Date(deviceTime).getTime();
  if (!Number.isFinite(time)) return;
  if (obd.tripFuelLitres == null && obd.totalOdometerKm == null) return;

  const st = await readState(vehicleId);
  if (!st) return; // enabled but no state yet (setup not finished)

  if (time < st.anchorTime) return; // before setup / last confirmed time: never counted
  // Not newer than the last packet: ignore (late/duplicate). Exception: the stored time is far in
  // the future, which means an earlier packet carried a wrong device clock.
  if (st.lastTime && time <= st.lastTime && st.lastTime <= Date.now() + FUTURE_CLOCK_SLACK_MS) return;

  const subset = {
    tripFuelLitres: obd.tripFuelLitres,
    totalOdometerKm: obd.totalOdometerKm,
    instantFuelL100km: obd.instantFuelL100km
  };
  const r = stepTank({ level: st.level, capacity: cfg.capacity, prev: st.prev }, subset);

  st.level = round2(Math.min(cfg.capacity, r.levelL));
  st.used = (st.used || 0) + r.burnedL;
  st.total = (st.total || 0) + r.burnedL;
  st.lastTime = time;
  st.prev = subset;
  st.source = r.source;

  await writeState(vehicleId, st);
  if (Date.now() - (st.flushedAt || 0) >= FLUSH_EVERY_MS) {
    await flushToDb(vehicleId, st);
    await writeState(vehicleId, st);
  }
}

/**
 * Packet-path entry point. Returns a promise that never rejects. Callers must NOT await it.
 */
function onPacket(vehicleId, obd, deviceTime) {
  return serialize(vehicleId, () => processPacket(vehicleId, obd, deviceTime)).catch((err) => {
    console.warn(`[OBD-FUEL] update failed for ${vehicleId}:`, err.message);
  });
}

// ---------------------------------------------------------------------------------------------
// API-facing functions
// ---------------------------------------------------------------------------------------------

function fuelStatus(level, cfg) {
  if (level == null) return 'No Fuel Data';
  if (level <= cfg.critical) return 'Critical Fuel';
  if (level <= cfg.low) return 'Low Fuel';
  return level >= cfg.capacity * 0.5 ? 'Healthy' : 'Normal';
}

function scopeClause(user, params) {
  const role = user?.role;
  const userId = user?.userId || user?.id;
  const orgId = user?.orgId || user?.org_id;
  if (role === 'superadmin') return '';
  if (role === 'customer' && userId) {
    params.push(userId);
    return ` AND v.id IN (SELECT vg.vehicle_id FROM vehicle_groups vg
                          JOIN user_groups ug ON vg.group_id = ug.group_id
                          WHERE ug.user_id = $${params.length})`;
  }
  if (orgId) {
    params.push(orgId);
    return ` AND (o.id = $${params.length} OR o.parent_id = $${params.length})`;
  }
  return ' AND FALSE';
}

async function assertAccess(user, vehicleId) {
  const params = [vehicleId];
  const res = await db.query(
    `SELECT v.id, v.org_id, v.licence_expire_date FROM vehicles v JOIN organizations o ON v.org_id = o.id
      WHERE v.id = $1${scopeClause(user, params)}`,
    params
  );
  if (!res.rows.length) {
    const e = new Error('Vehicle not found or not accessible.');
    e.status = 404;
    throw e;
  }
  if (isRoleSubjectToLicenseBlock(user?.role) && isVehicleLicenseExpired(res.rows[0])) {
    const e = new Error(LICENSE_EXPIRED_MESSAGE);
    e.status = 403;
    e.code = LICENSE_EXPIRED_CODE;
    throw e;
  }
  return res.rows[0];
}

function buildView(vehicleId, cfgRow, st) {
  const cfg = {
    capacity: Number(cfgRow.tank_capacity),
    low: Number(cfgRow.low_alert_litres),
    critical: Number(cfgRow.critical_alert_litres)
  };
  const level = st ? st.level : null;
  const lastPacket = st && st.lastTime ? st.lastTime : null;
  const noData = lastPacket ? Date.now() - lastPacket > NO_DATA_AFTER_MS : true;
  return {
    vehicleId,
    enabled: cfgRow.enabled,
    estimated: true,
    fuelType: cfgRow.fuel_type,
    tankCapacity: cfg.capacity,
    levelLitres: level,
    levelPercent: level != null ? Math.round((level / cfg.capacity) * 1000) / 10 : null,
    status: noData ? 'No Recent Data' : fuelStatus(level, cfg),
    usedSinceConfirmedLitres: st ? round2(st.used || 0) : null,
    totalUsedLitres: st ? round2(st.total || 0) : null,
    lastPacketTime: lastPacket ? new Date(lastPacket).toISOString() : null,
    lastConfirmedAt: st && st.confirmedAt ? new Date(st.confirmedAt).toISOString() : null,
    source: st ? st.source : null,
    lowAlertLitres: cfg.low,
    criticalAlertLitres: cfg.critical
  };
}

async function getState(user, vehicleId) {
  await assertAccess(user, vehicleId);
  const cfg = await db.query(`SELECT * FROM obd_fuel_configs WHERE vehicle_id = $1`, [vehicleId]);
  if (!cfg.rows.length) return { vehicleId, enabled: false, needsSetup: true };
  const st = await readState(vehicleId);
  return buildView(vehicleId, cfg.rows[0], st);
}

async function listVehicles(user) {
  const params = [];
  const res = await db.query(
    `SELECT c.*, v.plate, v.licence_expire_date, COALESCE(v.name, v.plate) AS vehicle_name
       FROM obd_fuel_configs c
       JOIN vehicles v ON v.id = c.vehicle_id
       JOIN organizations o ON v.org_id = o.id
      WHERE c.enabled = TRUE AND v.is_active = TRUE${scopeClause(user, params)}
      ORDER BY v.name ASC`,
    params
  );
  const blockExpired = isRoleSubjectToLicenseBlock(user?.role);
  const out = [];
  for (const row of res.rows) {
    if (blockExpired && isVehicleLicenseExpired(row)) continue;
    const st = await readState(row.vehicle_id);
    out.push({ ...buildView(String(row.vehicle_id), row, st), plate: row.plate, vehicleName: row.vehicle_name });
  }
  return out;
}

function userInfo(user) {
  return {
    id: user?.userId || user?.id || null,
    name: user?.name || user?.username || user?.email || null
  };
}

async function setup(user, vehicleId, body = {}) {
  const veh = await assertAccess(user, vehicleId);
  const capacity = Number(body.tankCapacity);
  if (!Number.isFinite(capacity) || capacity <= 0 || capacity > 2000) {
    const e = new Error('Enter a valid tank capacity in litres.');
    e.status = 400;
    throw e;
  }
  const full = body.currentLevel === 'full' || body.currentLevel === 'FULL';
  const level = full ? capacity : Number(body.currentLevel);
  if (!Number.isFinite(level) || level < 0 || level > capacity) {
    const e = new Error('Current fuel must be between 0 and the tank capacity (or "full").');
    e.status = 400;
    throw e;
  }
  const fuelType = ['Diesel', 'Petrol', 'CNG'].includes(body.fuelType) ? body.fuelType : 'Diesel';
  const low = body.lowAlertLitres != null ? Number(body.lowAlertLitres) : Math.round(capacity * 0.2);
  const critical = body.criticalAlertLitres != null ? Number(body.criticalAlertLitres) : Math.round(capacity * 0.1);

  // Isolation guard: a vehicle must never run two fuel systems at once.
  const manual = await db.query(`SELECT 1 FROM vehicle_fuel_configs WHERE vehicle_id = $1`, [vehicleId]);
  if (manual.rows.length) {
    const e = new Error('This vehicle already uses non-sensor (manual) fuel. Remove that first.');
    e.status = 409;
    throw e;
  }
  // Only vehicles that really send OBD engine data can use this module.
  const obd = await db.query(
    `SELECT 1 FROM vehicle_latest_state
      WHERE vehicle_id = $1 AND (obd_data ? 'tripFuelLitres' OR obd_data ? 'engineRpm')`,
    [vehicleId]
  );
  if (!obd.rows.length) {
    const e = new Error('This vehicle is not sending OBD engine data, so OBD fuel cannot be enabled.');
    e.status = 409;
    throw e;
  }

  const who = userInfo(user);
  const anchor = new Date(Date.now() - 2 * 60 * 1000);
  await serialize(vehicleId, async () => {
    await db.query(
      `INSERT INTO obd_fuel_configs (vehicle_id, org_id, fuel_type, tank_capacity, low_alert_litres, critical_alert_litres, enabled)
       VALUES ($1,$2,$3,$4,$5,$6,TRUE)
       ON CONFLICT (vehicle_id) DO UPDATE SET fuel_type=$3, tank_capacity=$4, low_alert_litres=$5,
         critical_alert_litres=$6, enabled=TRUE, updated_at=NOW()`,
      [vehicleId, veh.org_id, fuelType, capacity, low, critical]
    );
    await db.query(
      `INSERT INTO obd_fuel_states (vehicle_id, level_litres, anchor_level_litres, anchor_time, last_confirmed_at)
       VALUES ($1,$2,$2,$3,NOW())
       ON CONFLICT (vehicle_id) DO UPDATE SET level_litres=$2, anchor_level_litres=$2, anchor_time=$3,
         used_since_anchor_litres=0, last_packet_time=NULL, last_source=NULL, last_confirmed_at=NOW(), updated_at=NOW()`,
      [vehicleId, level, anchor]
    );
    await db.query(
      `INSERT INTO obd_fuel_events (vehicle_id, event_type, litres_entered, level_before, level_after, remarks, created_by, created_by_name)
       VALUES ($1,'SETUP',$2,NULL,$2,$3,$4,$5)`,
      [vehicleId, level, body.remarks || null, who.id, who.name]
    );
    await redis.del(stateKey(vehicleId));
  });
  await refreshEnabled();
  return getState(user, vehicleId);
}

/**
 * User entries: FULL (tank filled to full), REFILL (litres added), LEVEL (actual level in the tank).
 */
async function addEntry(user, vehicleId, body = {}) {
  await assertAccess(user, vehicleId);
  const type = String(body.type || '').toUpperCase();
  if (!['FULL', 'REFILL', 'LEVEL'].includes(type)) {
    const e = new Error('Entry type must be FULL, REFILL or LEVEL.');
    e.status = 400;
    throw e;
  }
  const cfgRes = await db.query(`SELECT * FROM obd_fuel_configs WHERE vehicle_id = $1 AND enabled = TRUE`, [vehicleId]);
  if (!cfgRes.rows.length) {
    const e = new Error('OBD fuel is not set up for this vehicle.');
    e.status = 409;
    throw e;
  }
  const capacity = Number(cfgRes.rows[0].tank_capacity);
  const litres = body.litres != null ? Number(body.litres) : null;
  if (type !== 'FULL' && (!Number.isFinite(litres) || litres < 0 || litres > capacity)) {
    const e = new Error('Enter litres between 0 and the tank capacity.');
    e.status = 400;
    throw e;
  }
  const who = userInfo(user);

  return serialize(vehicleId, async () => {
    const st = (await readState(vehicleId)) || null;
    if (!st) {
      const e = new Error('No fuel state found. Run setup first.');
      e.status = 409;
      throw e;
    }
    const before = st.level;
    let after;
    let difference = null;
    if (type === 'FULL') {
      after = capacity;
      difference = round2(capacity - before);
    } else if (type === 'REFILL') {
      after = Math.min(capacity, round2(before + litres));
    } else {
      after = round2(litres);
      difference = round2(after - before);
    }
    st.level = after;
    st.used = 0;
    st.confirmedAt = Date.now();
    await db.query(
      `INSERT INTO obd_fuel_events (vehicle_id, event_type, litres_entered, level_before, level_after, difference_litres, remarks, created_by, created_by_name)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [vehicleId, type, litres, before, after, difference, body.remarks || null, who.id, who.name]
    );
    await db.query(
      `UPDATE obd_fuel_states
          SET level_litres=$2, anchor_level_litres=$2, used_since_anchor_litres=0, last_confirmed_at=NOW(), updated_at=NOW()
        WHERE vehicle_id=$1`,
      [vehicleId, after]
    );
    st.flushedAt = Date.now();
    await writeState(vehicleId, st);
    return { levelBefore: before, levelAfter: after, differenceLitres: difference };
  });
}

async function getEvents(user, vehicleId, limit = 50) {
  await assertAccess(user, vehicleId);
  const res = await db.query(
    `SELECT id, event_type, litres_entered, level_before, level_after, difference_litres, remarks, created_by_name, created_at
       FROM obd_fuel_events WHERE vehicle_id = $1 ORDER BY created_at DESC LIMIT $2`,
    [vehicleId, Math.min(Number(limit) || 50, 200)]
  );
  return res.rows;
}

module.exports = {
  isEnabled,
  onPacket,
  processPacket,
  refreshEnabled,
  getState,
  listVehicles,
  setup,
  addEntry,
  getEvents,
  _internals: { serialize, stateKey }
};
