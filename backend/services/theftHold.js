// A theft alert is held for 10 minutes and sent only if the fuel is still missing.
// Sensor readings that dip and come back (tilt, slosh, loading) are dropped.
'use strict';

const HOLD_MS = 10 * 60 * 1000;
const RECENT_MS = 5 * 60 * 1000;
const TTL_SEC = 86400;

// Vehicles with an alert on hold, so other packets cost no Redis call
const holding = new Set();
const keyFor = (vehicleId) => `theft:hold:${vehicleId}`;
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

async function hold(redis, vehicleId, alert, db = null) {
  const at = new Date(alert.deviceTime || Date.now()).getTime();
  let startLevel = alert?.alertPayload?.startLevel;
  const endLevel = alert?.alertPayload?.endLevel;
  const theftThreshold = alert?.alertPayload?.theftThreshold;

  // Use settled pre-drop median (last 6 non-null readings before deviceTime) so a single-packet
  // upward sensor/voltage spike cannot inflate startLevel and trigger a false theft alert.
  if (db && Number.isFinite(startLevel)) {
    try {
      const res = await db.query(
        `SELECT fuel FROM gps_points
         WHERE vehicle_id = $1 AND device_time < $2 AND fuel IS NOT NULL
         ORDER BY device_time DESC LIMIT 6`,
        [vehicleId, new Date(at).toISOString()]
      );
      const vals = res.rows.map((r) => Number(r.fuel)).filter((f) => Number.isFinite(f) && f > 1);
      if (vals.length >= 3) {
        const preMedian = median(vals);
        startLevel = Math.min(startLevel, preMedian);
      }
    } catch (_) {
      // Fallback to caller's startLevel if DB lookup fails
    }
  }

  if (Number.isFinite(startLevel) && Number.isFinite(endLevel) && Number.isFinite(theftThreshold)) {
    if ((startLevel - endLevel) < theftThreshold) {
      return null;
    }
  }

  const normalizedAlert = {
    ...alert,
    alertPayload: { ...alert.alertPayload, startLevel }
  };

  // NX: the first drop keeps its starting level if more drops follow
  await redis.set(keyFor(vehicleId), JSON.stringify({ alert: normalizedAlert, at, readings: [] }), 'EX', TTL_SEC, 'NX');
  holding.add(vehicleId);
}

async function check(redis, vehicleId, fuel, deviceTime) {
  if (!holding.has(vehicleId)) return null;
  const now = new Date(deviceTime || Date.now()).getTime();
  const raw = await redis.get(keyFor(vehicleId));
  if (!raw) { holding.delete(vehicleId); return null; }
  const state = JSON.parse(raw);
  const level = Number(fuel);
  if (!Number.isFinite(level) || !(now > state.at)) return null;

  state.readings.push([now, level]);
  state.readings = state.readings.slice(-40);
  if (now - state.at < HOLD_MS) {
    await redis.set(keyFor(vehicleId), JSON.stringify(state), 'EX', TTL_SEC);
    return null;
  }

  holding.delete(vehicleId);
  await redis.del(keyFor(vehicleId));

  const recent = state.readings.filter(([t]) => now - t <= RECENT_MS).map(([, f]) => f);
  // A reading of ~0 is usually the sensor cutting out, so ignore it when real readings exist
  const real = recent.filter((f) => f > 1);
  const endLevel = median(real.length ? real : recent);
  const { startLevel, theftThreshold } = state.alert.alertPayload;
  const drop = Math.round((startLevel - endLevel) * 10) / 10;
  if (drop < theftThreshold) return null;

  const confirmed = {
    ...state.alert,
    alertText: `Fuel dropped by ${drop.toFixed(1)}L while engine is OFF and is still missing 10 minutes later. Possible theft or leak.`,
    alertPayload: { ...state.alert.alertPayload, endLevel, dropLitres: drop }
  };
  await redis.publish('alerts', JSON.stringify(confirmed));
  return confirmed;
}

module.exports = { hold, check };
