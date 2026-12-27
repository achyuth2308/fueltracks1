// ============================================================
// LOCATION SUBSCRIBER
// Subscribes to Redis 'tracking' channel
// Writes GPS points to database in batches, performs alert checks,
// and emits live updates over Socket.io
// ============================================================

const { redis, createSubscriber } = require('../config/redis');
const VehicleModel = require('../models/vehicleModel');
const GpsModel = require('../models/gpsModel');
const liveFuelGuard = require('../utils/liveFuelGuard');
const ingestStream = require('../utils/ingestStream');
const odoRebase = require('../utils/odoRebase');
const obdFuelService = require('../modules/obdFuel/obdFuelService');
let stopIngest = null;
const GeofenceModel = require('../models/geofenceModel');
const RouteModel = require('../models/routeModel');
const db = require('../config/db');
const { gpsQuery } = require('../config/db'); // GPS writes use a separate isolated pool
const env = require('../config/env');
const webhookService = require('../services/webhookService'); // Civil Supply webhook push
const sclenPushService = require('../services/sclenPushService'); // SCLEN Push
const minesPushService = require('../services/minesPushService'); // Mines Server Push
const FuelEventAggregator = require('../services/fuelEventAggregator');
const theftHold = require('../services/theftHold');
const manualFuelService = require('../modules/fuel/services/manualFuelService');
const { isVehicleLicenseExpired } = require('../utils/licenseExpiry');
let subscriber = null;

// Bounded global queue for distance recomputes (concurrency 2, max 1000)
const distQueue = [];
const distQueueSet = new Set();
let distQueueRunning = 0;
let distQueueDrops = 0;
const MAX_DIST_CONCURRENCY = 2;
const MAX_DIST_QUEUE_LEN = 5000;

// In-memory deduplication so each active (imei, port) syncs DB metadata at most once per process.
const syncedTelemetrySource = new Set();

/**
 * Automatically record detected TCP port and device model from live packets
 * when a vehicle/device has empty or generic ('GPS Tracker') values.
 * Non-blocking and bounded to at most once per IMEI+port per process lifetime.
 */
function syncTelemetrySourceIfNeeded(vehicle, data) {
  const tcpPort = data && data.tcpPort ? String(data.tcpPort) : '';
  const detectedModel = data && data.detectedDeviceModel ? String(data.detectedDeviceModel) : '';
  const protocolName = data && data.protocolName ? String(data.protocolName) : '';
  if (!vehicle || !vehicle.imei || !tcpPort || !detectedModel) return;

  const cacheKey = `${vehicle.imei}:${tcpPort}`;
  if (syncedTelemetrySource.has(cacheKey)) return;
  if (syncedTelemetrySource.size > 10000) syncedTelemetrySource.clear();
  syncedTelemetrySource.add(cacheKey);

  const serverLabel = `fueltracks:${tcpPort}`;
  const metaPatch = JSON.stringify({
    detectedPort: tcpPort,
    detectedProtocol: protocolName || detectedModel,
    detectedDeviceModel: detectedModel,
  });

  Promise.all([
    db.query(
      `UPDATE devices
       SET device_type = $2, updated_at = NOW()
       WHERE device_id = $1
         AND (device_type IS NULL OR TRIM(device_type) = '' OR device_type = 'GPS Tracker')`,
      [vehicle.imei, detectedModel]
    ),
    db.query(
      `UPDATE vehicles
       SET server_name = COALESCE(NULLIF(TRIM(server_name), ''), $2),
           device_version = COALESCE(NULLIF(NULLIF(TRIM(device_version), ''), 'GPS Tracker'), $3),
           metadata = COALESCE(metadata, '{}'::jsonb) || $4::jsonb
       WHERE id = $1
         AND (
           server_name IS NULL OR TRIM(server_name) = ''
           OR device_version IS NULL OR TRIM(device_version) = '' OR device_version = 'GPS Tracker'
           OR metadata->>'detectedPort' IS DISTINCT FROM $5
         )`,
      [vehicle.id, serverLabel, detectedModel, metaPatch, tcpPort]
    ),
  ])
    .then(([, vRes]) => {
      if (vRes && vRes.rowCount > 0) {
        redis.del(`vehicle:imei:${vehicle.imei}`).catch(() => {});
      }
    })
    .catch((err) => {
      syncedTelemetrySource.delete(cacheKey);
      console.warn(`[TELEMETRY-SOURCE] Auto-detect update failed for ${vehicle.imei}:`, err.message);
    });
}

setInterval(() => {
  console.log(`[DIST_QUEUE] Length: ${distQueue.length}, Running: ${distQueueRunning}, Drops (last min): ${distQueueDrops}`);
  distQueueDrops = 0;
}, 60000);

function queueDistanceRecompute(vehicleId, imei) {
  // Dedupe: don't add if already in queue
  if (distQueueSet.has(vehicleId)) return;
  
  if (distQueue.length >= MAX_DIST_QUEUE_LEN) {
    distQueueDrops++;
    console.warn(`[SUBSCRIBER] distQueue full, dropping ${imei}`);
    redis.del(`dist:throttle:${vehicleId}`).catch(() => {});
    return;
  }
  distQueue.push({ vehicleId, imei });
  distQueueSet.add(vehicleId);
  processDistQueue();
}

async function processDistQueue() {
  if (distQueueRunning >= MAX_DIST_CONCURRENCY || distQueue.length === 0) return;
  distQueueRunning++;
  const { vehicleId, imei } = distQueue.shift();
  distQueueSet.delete(vehicleId);
  try {
    await GpsModel.getTodayDistanceFromHistory(vehicleId);
  } catch (err) {
    console.warn(`[SUBSCRIBER] distQueue failed for ${imei}:`, err.message);
  } finally {
    distQueueRunning--;
    processDistQueue();
  }
}


// ============================================================
// IMMEDIATE GPS WRITER
// Writes GPS points immediately to PostgreSQL for real-time accuracy.
// ============================================================

/**
 * Inserts a GPS point immediately to Postgres.
 */
const GPS_RETRY_KEY = 'gps_points:retry';
let gpsRetryTimer = null;
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * NEVER lose a GPS point: retry the insert a few times (DB busy / statement timeout), and if it still
 * fails park the point in a durable Redis list that drainGpsRetry() keeps re-inserting.
 */
async function queueGpsPoint(point) {
  let lastErr = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      await insertGpsPointRow(point);
      return;
    } catch (err) {
      lastErr = err;
      if (attempt < 3) await sleepMs(250 * Math.pow(3, attempt)); // 250ms, 750ms, 2.25s
    }
  }
  try {
    await redis.lpush(GPS_RETRY_KEY, JSON.stringify(point));
    console.error(`[GPS-INSERT] parked point for retry (vehicle ${point.vehicleId}): ${lastErr && lastErr.message}`);
  } catch (e2) {
    console.error(`[GPS-INSERT] LOST point vehicle ${point.vehicleId} (insert + redis spill failed): ${lastErr && lastErr.message} / ${e2.message}`);
  }
}

let gpsRetryDraining = false;
async function drainGpsRetry() {
  if (gpsRetryDraining) return;
  gpsRetryDraining = true;
  try {
    for (let i = 0; i < 300; i++) {
      const raw = await redis.rpop(GPS_RETRY_KEY);
      if (!raw) break;
      let point;
      try { point = JSON.parse(raw); } catch (_) { continue; }
      try {
        await insertGpsPointRow(point);
      } catch (err) {
        await redis.rpush(GPS_RETRY_KEY, raw); // put it back, try again next round
        break;
      }
      await sleepMs(5);
    }
  } catch (_) { /* redis hiccup - next tick */ } finally { gpsRetryDraining = false; }
}

async function insertGpsPointRow(point) {
  {
    // Fast inline bounds check to prevent numeric(6,2) overflow (max 9999.99)
    let safeFuel = null;
    if (point.fuel != null && !isNaN(point.fuel)) {
      const numFuel = Number(point.fuel);
      safeFuel = numFuel > 9999.99 ? 9999.99 : (numFuel < 0 ? 0 : numFuel);
    }

    // Use the dedicated GPS pool — never blocks the API/login pool
    await gpsQuery(`
      INSERT INTO gps_points
        (vehicle_id, lat, lng, speed, direction, odometer, fuel, ignition,
         satellites, gsm_signal, battery, voltage, is_live, device_time,
         rpm, coolant_temp, throttle, obd_data)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
      ON CONFLICT (vehicle_id, device_time) DO NOTHING
    `, [
      point.vehicleId,
      point.lat,
      point.lng,
      point.speed != null ? Math.round(point.speed) : null,
      point.direction != null ? Math.round(point.direction) : null,
      point.odometer != null ? Math.round(point.odometer) : null,
      safeFuel,
      point.ignition ?? null,
      point.satellites != null ? Math.round(point.satellites) : null,
      point.gsmSignal != null ? Math.round(point.gsmSignal) : null,
      point.battery != null ? Math.round(point.battery) : null,
      point.voltage ?? null,
      point.isLive ?? true,
      point.deviceTime,
      point.rpm != null ? Math.round(point.rpm) : null,
      point.coolantTemp != null ? Math.round(point.coolantTemp) : null,
      point.throttle != null ? Math.round(point.throttle) : null,
      point.obdData ? JSON.stringify(point.obdData) : null
    ]);
  }
}

// ============================================================
// GEO HELPERS
// ============================================================

/** Haversine formula — returns distance in metres */
function getHaversineDistance(lat1, lon1, lat2, lon2) {
  const R = 6371e3;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/** Ray-casting point-in-polygon */
function isPointInPolygon(lat, lng, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].lat, yi = polygon[i].lng;
    const xj = polygon[j].lat, yj = polygon[j].lng;
    const intersect = ((yi > lng) !== (yj > lng))
      && (lat < (xj - xi) * (lng - yi) / (yj - yi) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function getDistanceToSegment(p, a, b) {
  const dAB = getHaversineDistance(a.lat, a.lng, b.lat, b.lng);
  if (dAB === 0) return getHaversineDistance(p.lat, p.lng, a.lat, a.lng);
  const l2 = (b.lat - a.lat) ** 2 + (b.lng - a.lng) ** 2;
  let t = ((p.lat - a.lat) * (b.lat - a.lat) + (p.lng - a.lng) * (b.lng - a.lng)) / l2;
  t = Math.max(0, Math.min(1, t));
  const projectionLat = a.lat + t * (b.lat - a.lat);
  const projectionLng = a.lng + t * (b.lng - a.lng);
  return getHaversineDistance(p.lat, p.lng, projectionLat, projectionLng);
}

function getMinDistanceToRoute(lat, lng, routeCoords) {
  let minDistance = Infinity;
  for (let i = 0; i < routeCoords.length - 1; i++) {
    const dist = getDistanceToSegment({ lat, lng }, routeCoords[i], routeCoords[i + 1]);
    if (dist < minDistance) minDistance = dist;
  }
  return minDistance;
}

// ============================================================
// SUBSCRIBER
// ============================================================

/**
 * Start listening to Redis tracking updates
 * @param {object} io - Socket.io server instance
 */
async function start(io, options = {}) {
  subscriber = createSubscriber();

  subscriber.on('connect', () => {
    console.log('[SUBSCRIBER] Location subscriber connected to Redis (immediate writes)');
  });

  // Messages arrive via pub/sub (default) or via durable Redis Streams (INGEST_MODE=stream)
  const handleMessage = async (channel, message) => {
    // ── raw_logs channel: persist raw packet to DB ──────────────────────────
    if (channel === 'raw_logs') {
      try {
        const data = JSON.parse(message);
        const actualRaw = data.rawHex || data.rawString || data.raw || message;
        const isParsed = data.parsed !== false;
        const errorMsg = data.error || null;
        const rawArgs = {
          imei: data.imei,
          raw: actualRaw,
          packetType: data.packetType,
          deviceTime: data.deviceTime,
          odometer: data.odometer,
          rawHex: data.rawHex || actualRaw,
          parsedJson: data.parsedJson || data,
          parsed: isParsed,
          error: errorMsg
        };
        for (let a = 0; a < 4; a++) {
          try { await GpsModel.saveRawPacketWithMetadata(rawArgs); break; }
          catch (e) { if (a === 3) throw e; await sleepMs(250 * Math.pow(3, a)); }
        }

        if (io) {
          const vehicle = await VehicleModel.findByImei(data.imei);
          if (vehicle) {
            const rawVoltage = (data.parsedJson && data.parsedJson.voltage != null) ? data.parsedJson.voltage : (data.voltage != null ? data.voltage : null);
            const rawIgnition = (data.parsedJson && data.parsedJson.ignition != null) ? data.parsedJson.ignition : (data.ignition != null ? data.ignition : null);
            const rawSpeed = (data.parsedJson && data.parsedJson.speed != null) ? parseFloat(data.parsedJson.speed) : (data.speed != null ? parseFloat(data.speed) : 0);

            // Engine status evaluation: Ignition is the master gate. Speed only matters when ignition is ON.
            let engineStatus = null;
            if (rawIgnition === false) {
              engineStatus = 'OFF';
            } else if (rawIgnition === true && rawSpeed > 5.0) {
              engineStatus = 'ON (Moving)';
            } else if (rawIgnition === true) {
              engineStatus = 'ON (Idle)';
            } else {
              engineStatus = 'OFF';
            }

            const rawPayload = {
              id: `${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
              imei: vehicle.imei,
              vehicleId: vehicle.id,
              received_at: new Date().toISOString(),
              device_time: data.deviceTime,
              odometer: data.odometer,
              parsed: isParsed,
              packet_type: data.packetType || 'DATA',
              raw_hex: data.rawHex || actualRaw,
              raw: actualRaw,
              error: errorMsg,
              parsed_data: data.parsedJson || data,
              voltage: rawVoltage,
              ignition: rawIgnition,
              engine_status: engineStatus
            };
            io.to(`vehicle:${vehicle.id}`).emit('raw:update', rawPayload);
            if (!isVehicleLicenseExpired(vehicle)) {
              io.to(`customer:vehicle:${vehicle.id}`).emit('raw:update', rawPayload);
            }
          }
        }
      } catch (err) {
        console.error('[SUBSCRIBER] Error processing raw log:', err.message);
      }
      return;
    }

    if (channel !== 'tracking') return;

    // ── tracking channel: main location processing path ─────────────────────
    try {
      const data = JSON.parse(message);
      const { imei, lat, lng, speed, fuel, ignition, voltage, direction,
        odometer, satellites, gsmSignal, battery, deviceTime, isLive } = data;

      // 1. Resolve IMEI → Vehicle ID + Org ID
      const vehicle = await VehicleModel.findByImei(imei);
      if (!vehicle) {
        // Unknown IMEI — log raw packet and bail
        await GpsModel.saveRawPacket(imei, message, false, 'Unregistered IMEI');
        return;
      }

      const vehicleId = vehicle.id;
      const orgId = vehicle.org_id;

      // Record detected TCP port & device model cleanly on first packet per IMEI/port
      syncTelemetrySourceIfNeeded(vehicle, data);

      // 1a. Fetch previous state from Redis BEFORE processing new packet (for transition alerts & heartbeat guards)
      const prevStateRaw = await redis.get(`vehicle:state:${imei}`);
      let prevState = null;
      if (prevStateRaw) {
        try { prevState = JSON.parse(prevStateRaw); } catch (e) { }
      }

      // 1b. Compute raw Engine ON state based on admin-configured preference
      const engineOnPref = vehicle.metadata?.engineOnStatus || vehicle.metadata?.engineOn || 'Ignition';
      const batteryThresh = parseFloat(vehicle.metadata?.vehicleVoltage || vehicle.metadata?.batteryVoltage) || 13.2;
      // NOTE: isMoving is used ONLY for status (Moving/Idle/Parked), NOT to override the ignition wire.
      // GPS speed can read 5-15 km/h on a parked vehicle due to satellite drift.
      // Forcing rawIgnition=true from GPS speed causes false "Engine ON" alerts when the key is out.
      const isMoving = speed != null && parseFloat(speed) > 5.0;
      let rawIgnition = ignition;

      // REMOVED: the old `if (isMoving) { rawIgnition = true; }` block.
      // The ignition wire is authoritative. GPS speed must NEVER override it.
      // If a device sends speed > 0 with ignition=false, trust ignition=false (parked, GPS drift).
      if (engineOnPref === 'Voltage+Ignition') {
        // If voltage is null/unavailable (e.g. PN02 boot packet with 0xFF bytes),
        // fall back to ignition signal alone rather than blocking it
        if (voltage != null && !isNaN(voltage)) {
          rawIgnition = ignition === true && voltage >= batteryThresh;
        } else {
          rawIgnition = ignition === true;
        }
      } else if (engineOnPref === 'Voltage') {
        if (voltage != null && !isNaN(voltage)) {
          rawIgnition = voltage >= batteryThresh;
        } else {
          rawIgnition = ignition === true; // Fallback when voltage unavailable
        }
      } else if (engineOnPref === 'Digital Input 1') {
        rawIgnition = data.din1 === true;
      } else {
        rawIgnition = ignition === true;
      }

      // ── Ignition evidence freshness ──────────────────────────────────────
      // Only an explicit ACC/ignition bit from the device (non-heartbeat,
      // non-inferred) counts as fresh evidence. Speed-inferred ignition
      // (publisher fallback for broken ACC wires) and preserved state must
      // age out after IGNITION_EVIDENCE_TTL_MS so devices with dead/missing
      // ACC wires cannot stay "ON" forever (stuck Moving/Idle while parked).
      const IGNITION_EVIDENCE_TTL_MS = 30 * 60 * 1000;
      const lastIgnEvidenceMs = prevState && prevState.ignitionEvidenceAt
        ? new Date(prevState.ignitionEvidenceAt).getTime() : null;
      const hasFreshIgnEvidence = lastIgnEvidenceMs != null && !isNaN(lastIgnEvidenceMs)
        && (Date.now() - lastIgnEvidenceMs) < IGNITION_EVIDENCE_TTL_MS;
      let ignitionEvidenceAt = prevState && prevState.ignitionEvidenceAt
        ? prevState.ignitionEvidenceAt : null;
      let ignitionSource = 'none';
      if (typeof ignition === 'boolean' && !data.isHeartbeat && data.ignitionInferred !== true) {
        ignitionEvidenceAt = new Date().toISOString();
        ignitionSource = engineOnPref === 'Voltage' ? 'voltage'
          : engineOnPref === 'Voltage+Ignition' ? 'acc+voltage'
          : engineOnPref === 'Digital Input 1' ? 'digital-input' : 'acc';
      } else if (data.ignitionInferred === true) {
        ignitionSource = 'inferred-speed';
      }

      // Heartbeat Keep-Alive Guard:
      // Heartbeats (0x13) only report internal battery & GSM keepalive, NOT the vehicle's ACC engine wire.
      // A heartbeat packet must NEVER override an active Idle vehicle (ignition: true) to Parked (ignition: false).
      // The heartbeat payload echoes prevState.ignition back, so it carries NO new ACC evidence:
      // preserve prior state only while evidence is fresh; stale evidence + heartbeat-only
      // stream means the device is parked/asleep — stop trusting the dead ACC state.
      // EXCEPTION: some protocols (EC08 termInfo.acc) DO report real ACC in heartbeats —
      // heartbeatIgnitionReported=true means the device itself said ON/OFF, so we trust it
      // and let the normal OFF-hold debounce handle flapping. Never override real ACC data.
      if (data.isHeartbeat && data.heartbeatIgnitionReported !== true && prevState && prevState.ignition === true) {
        if (hasFreshIgnEvidence) {
          rawIgnition = true;
          if (ignitionSource === 'none') ignitionSource = 'heartbeat-preserved';
        } else {
          rawIgnition = false;
          ignitionSource = 'stale-evidence-off';
        }
      }

      // Clone Tracker Guard (e.g. EC33/EC08 — parser returns ignition: null):
      // If packet has null/undefined ignition:
      //   - fresh ACC evidence  → preserve confirmed prior ignition state
      //   - stale evidence      → infer from motion (speed>5) or charging voltage
      //     instead of trusting a possibly-dead ignition wire indefinitely.
      if (ignition == null && !data.isHeartbeat && prevState && prevState.ignition !== undefined) {
        if (hasFreshIgnEvidence) {
          rawIgnition = prevState.ignition;
          ignitionSource = 'preserved';
        } else {
          const inferredOn = (speed != null && parseFloat(speed) > 5)
            || (voltage != null && !isNaN(voltage) && voltage >= batteryThresh);
          rawIgnition = inferredOn;
          ignitionSource = inferredOn ? 'inferred-speed/voltage' : 'stale-evidence-off';
        }
      }

      // 1c. Direct Real-Time Engine State (No false fallback to parked)
      // When device sends ignition ON, vehicle immediately transitions to ON (Idle if stopped, Moving if speed > 2).
      let finalIgnition = rawIgnition;

      // 1d. Ignition-OFF hold (anti-flap debounce):
      // Some devices (EC08 clones, GNSS speed quantization) emit intermittent
      // ignition=false / speed=0 packets while the engine is still ON.
      // OFF must persist for IGNITION_OFF_HOLD_MS before it is accepted;
      // any ON packet resets the pending marker automatically.
      const IGNITION_OFF_HOLD_MS = 45000;
      let ignitionOffPendingSince = null;
      if (rawIgnition === false && prevState && prevState.ignition === true) {
        const pendingRaw = prevState.ignitionOffPendingSince;
        const pendingMs = pendingRaw ? new Date(pendingRaw).getTime() : null;
        const pendingValid = pendingMs != null && !isNaN(pendingMs);
        if (pendingValid && (Date.now() - pendingMs) >= IGNITION_OFF_HOLD_MS) {
          finalIgnition = false; // sustained OFF — accept
        } else {
          finalIgnition = true;  // inside grace window — keep previous ON
          ignitionOffPendingSince = pendingValid ? pendingRaw : new Date().toISOString();
        }
      }

      const stableIgnKey = `vehicle:stable_ignition:${vehicleId}`;
      await redis.set(stableIgnKey, finalIgnition ? '1' : '0', 'EX', 86400 * 7);

      // ============================================================
      // 2a. VALIDATE DEVICE TIMESTAMP & GPS JUMPS
      // ============================================================
      if (!data.isHeartbeat) {
        const serverTimeMs = Date.now();
        const deviceTimeMs = new Date(deviceTime).getTime();
        const prevDeviceTimeMs = prevState && prevState.deviceTime ? new Date(prevState.deviceTime).getTime() : null;
        
        let isValidPoint = true;
        let rejectReason = '';

        // 0. Unparseable deviceTime (NaN) — corrupt firmware packets must never
        //    reach gps_points (e.g. device_time=2070 rows with absurd odometer).
        if (isNaN(deviceTimeMs)) {
          isValidPoint = false;
          rejectReason = `Unparseable deviceTime: ${deviceTime}`;
        }
        // 1. Check for wildly invalid timestamps (e.g., 2017 on startup)
        else if (deviceTimeMs < serverTimeMs - (30 * 24 * 60 * 60 * 1000)) {
          isValidPoint = false;
          rejectReason = `Timestamp too old (>30 days behind server): ${new Date(deviceTime).toISOString()}`;
        } else if (deviceTimeMs > serverTimeMs + (15 * 60 * 1000)) {
          // Check if timestamp was sent in GMT+8 (Beijing time, 8 hours ahead of UTC)
          const gmt8OffsetMs = 8 * 3600 * 1000;
          if (Math.abs((deviceTimeMs - gmt8OffsetMs) - serverTimeMs) <= (60 * 60 * 1000)) {
            // Self-correct GMT+8 timestamp to UTC
            data.deviceTime = new Date(deviceTimeMs - gmt8OffsetMs).toISOString();
            console.log(`[SUBSCRIBER] Self-corrected GMT+8 timestamp for ${imei}: ${deviceTime} -> ${data.deviceTime}`);
          } else {
            isValidPoint = false;
            rejectReason = `Timestamp in future (>15m ahead of server): ${new Date(deviceTime).toISOString()}`;
          }
        } 
        // 2. Rollback check for genuine live streams (allow 2 min slack for unordered network delivery)
        // Stored buffer dumps (isLive === 0 or false, or timestamp > 5 min behind server) MUST NEVER be dropped!
        else if ((isLive === true || isLive === 1) && Math.abs(serverTimeMs - deviceTimeMs) < (5 * 60 * 1000) && prevDeviceTimeMs && deviceTimeMs < prevDeviceTimeMs - (2 * 60 * 1000)) {
          isValidPoint = false;
          rejectReason = `Timestamp rollback on live stream: ${new Date(deviceTime).toISOString()} < ${new Date(prevState.deviceTime).toISOString()}`;
        }

        // 3. Impossible Jump Check
        if (isValidPoint && prevState && prevState.lat && prevState.lng && lat && lng) {
          const distMeters = getHaversineDistance(parseFloat(prevState.lat), parseFloat(prevState.lng), parseFloat(lat), parseFloat(lng));
          // If moved > 100m, verify if the speed required to cover it is physically possible
          if (distMeters > 100 && prevDeviceTimeMs && deviceTimeMs > prevDeviceTimeMs) {
            const timeDiffHours = (deviceTimeMs - prevDeviceTimeMs) / (1000 * 60 * 60);
            const impliedSpeedKmph = (distMeters / 1000) / timeDiffHours;
            
            // Reject if > 250 km/h (impossible for a commercial vehicle)
            if (impliedSpeedKmph > 250 && timeDiffHours < 1) {
              isValidPoint = false;
              rejectReason = `Impossible GPS jump: ${Math.round(impliedSpeedKmph)} km/h over ${Math.round(distMeters)}m`;
            }
          }
        }

        if (!isValidPoint) {
          console.warn(`[GPS-REJECT] IMEI ${imei}: ${rejectReason}. Dropped from live tracking & DB.`);
          // Keep device online in DB even if GPS is drifting or resetting
          await GpsModel.updateLatestState({ vehicleId, ignition: finalIgnition, voltage, battery: battery != null ? Math.round(battery) : null });
          return;
        }
      }

      // 2b. Compute final Odometer based on deviceOdo flag
      const parsedPacketOdo = (odometer != null && !isNaN(parseFloat(odometer))) ? parseFloat(odometer) : null;
      const hasValidPacketOdo = parsedPacketOdo !== null && parsedPacketOdo > 0;
      let finalOdometer = hasValidPacketOdo ? parsedPacketOdo : null;
      let odoSource = hasValidPacketOdo ? 'device' : null;

      // Packet-odometer sanity: reject physically impossible upward jumps.
      // Corrupt firmware packets have written odometer=197215 km etc. into
      // gps_points — a jump implying >250 km/h average over the packet gap,
      // or any single-packet jump >2000 km, is garbage. Hold last known value.
      const prevOdoForCheck = prevState && prevState.odometer ? parseFloat(prevState.odometer) : null;
      if (hasValidPacketOdo && prevOdoForCheck > 0 && parsedPacketOdo > prevOdoForCheck) {
        const odoJumpKm = parsedPacketOdo - prevOdoForCheck;
        const odoDtMs = (prevState && prevState.deviceTime && deviceTime)
          ? new Date(deviceTime).getTime() - new Date(prevState.deviceTime).getTime() : null;
        const odoDtHours = (odoDtMs != null && !isNaN(odoDtMs) && odoDtMs > 0) ? odoDtMs / 3600000 : null;
        const impliedAvgKmph = (odoDtHours != null && odoDtHours > 0) ? odoJumpKm / odoDtHours : null;
        // Reject only LARGE implausible jumps: >2000km absolute, or >20km at
        // >250km/h implied average. Small offsets (≤20km) are allowed to step
        // once — a persistent device-odometer offset (device swap/recalibration)
        // must self-heal instead of freezing the odometer forever.
        if (odoJumpKm > 2000 || (odoDtHours != null && odoDtHours < 24 && impliedAvgKmph > 250 && odoJumpKm > 20)) {
          // Self-heal: a long consistent, plausible rising series of "rejected" values means the device
          // odometer is genuine and the stored one is stale (device swap/reset) -> re-baseline once.
          const dtMsForRebase = deviceTime ? new Date(deviceTime).getTime() : NaN;
          if (odoRebase.onRejected(vehicleId, parsedPacketOdo, dtMsForRebase)) {
            odoSource = 'rebased';
            console.warn(`[ODO-REBASE] IMEI ${imei}: stored odometer ${prevOdoForCheck} replaced by consistent device odometer ${parsedPacketOdo}`);
          } else {
            finalOdometer = prevOdoForCheck;
            odoSource = 'rejected-jump';
            console.warn(`[ODO-REJECT] IMEI ${imei}: packet odometer ${parsedPacketOdo} implausible vs prev ${prevOdoForCheck} (jump ${Math.round(odoJumpKm)}km)`);
          }
        } else {
          odoRebase.onAccepted(vehicleId);
        }
      }

      // If deviceOdo !== 'YES' OR device did not supply a positive odometer reading from packet,
      // fallback to software GPS distance accumulation so the odometer never stays stuck at 0.
      if ((vehicle.metadata?.deviceOdo !== 'YES' || !hasValidPacketOdo) && lat && lng) {
        let prevOdo = prevState && prevState.odometer ? parseFloat(prevState.odometer) : 0;
        // If Redis has no previous odometer (its state key expires after 24h of silence), continue from the last
        // odometer saved in the database instead of restarting at 0 / the baseline.
        if (prevOdo <= 0) {
          try {
            const lastRes = await db.query('SELECT odometer FROM vehicle_latest_state WHERE vehicle_id = $1', [vehicleId]);
            const lastOdo = lastRes.rows[0] ? parseFloat(lastRes.rows[0].odometer) : 0;
            if (lastOdo > 0) prevOdo = lastOdo;
          } catch (e) { /* fall through to baseline */ }
        }
        // Still nothing (brand-new vehicle): fallback to baseline reading
        if (prevOdo <= 0) {
          prevOdo = parseFloat(vehicle.metadata?.odometerReading) || 0;
        }
        let distanceMeters = 0;

        // ONLY accumulate software distance if this is a live packet AND vehicle is actually moving.
        // Use speed > 5 km/h threshold (not > 2) to prevent GPS drift from adding fake km.
        // Idle vehicles (ignition ON but speed <= 5) should NOT accumulate distance.
        const isVehicleMoving = (speed || 0) > 5;
        if (isLive && prevState && prevState.lat && prevState.lng) {
          distanceMeters = getHaversineDistance(parseFloat(prevState.lat), parseFloat(prevState.lng), parseFloat(lat), parseFloat(lng));

          // Physics-bounded accumulation: the distance added per packet can never
          // exceed what the reported speed + elapsed time allows (×1.5 margin),
          // and implied speed must stay ≤150 km/h. This kills odometer jumps
          // from GPS multipath jumps and sleep→wake position teleports while
          // parked (drift speed>5 + km-scale position jump used to add real km).
          const odoDtSec = (prevState.deviceTime && deviceTime)
            ? Math.max(1, (new Date(deviceTime).getTime() - new Date(prevState.deviceTime).getTime()) / 1000)
            : 60;
          const impliedKmph = (distanceMeters / 1000) / (odoDtSec / 3600);
          const maxPlausibleM = Math.min(50000, Math.max(200, (speed || 0) * odoDtSec / 3.6 * 1.5));
          if (isVehicleMoving && distanceMeters > 10 && distanceMeters <= maxPlausibleM && impliedKmph <= 150) {
            finalOdometer = prevOdo + (distanceMeters / 1000); // km
            odoSource = 'computed';
          } else {
            finalOdometer = prevOdo;
            if (!odoSource) odoSource = 'hold';
          }
        } else if (!isLive) {
          // IMPORTANT: Do NOT assign the current LIVE odometer to a historical buffered packet!
          // This causes massive odometer rollbacks/jumps in the history table.
          finalOdometer = null;
          odoSource = 'none';
        } else {
          finalOdometer = prevOdo;
          if (!odoSource) odoSource = 'hold';
        }
      } else if (!hasValidPacketOdo) {
        odoSource = 'none';
      }

      let parkedSince = null;
      // parkedSince: set whenever ignition is OFF (key is out). Speed is irrelevant.
      if (finalIgnition === false) {
        if (prevState && prevState.parkedSince) {
          parkedSince = prevState.parkedSince;
        } else {
          parkedSince = deviceTime;
        }
      }

      // Stuck-ignition observer (observe-only, never changes status):
      // ignition ON + ~zero speed + static position sustained >4h almost always
      // means a dead ACC wire tied to constant +12V (e.g. TG05U1786: 20,941
      // packets/12h all ignition=true, speed=0, never once OFF). Surfaced as
      // ignitionSuspect in the state payload for admin review — the vehicle
      // keeps its computed status; we flag, not force.
      let ignitionOnStaticSince = prevState ? (prevState.ignitionOnStaticSince || null) : null;
      const obsPrevLat = prevState && prevState.lat ? parseFloat(prevState.lat) : null;
      const obsPrevLng = prevState && prevState.lng ? parseFloat(prevState.lng) : null;
      const obsLat = lat != null ? parseFloat(lat) : null;
      const obsLng = lng != null ? parseFloat(lng) : null;
      const obsStaticDistM = (obsPrevLat != null && obsPrevLng != null && obsLat != null && obsLng != null)
        ? getHaversineDistance(obsPrevLat, obsPrevLng, obsLat, obsLng) : null;
      const isIgnStatic = finalIgnition === true
        && (speed == null || parseFloat(speed) <= 1)
        && (obsStaticDistM == null || obsStaticDistM < 50);
      if (isIgnStatic) {
        if (!ignitionOnStaticSince) ignitionOnStaticSince = deviceTime;
      } else {
        ignitionOnStaticSince = null;
      }
      const ignitionOnStaticMs = ignitionOnStaticSince ? new Date(ignitionOnStaticSince).getTime() : null;
      const obsDtMs = deviceTime ? new Date(deviceTime).getTime() : null;
      const ignitionSuspect = ignitionOnStaticMs != null && obsDtMs != null && !isNaN(obsDtMs)
        && (obsDtMs - ignitionOnStaticMs) > 4 * 60 * 60 * 1000;

      // ── STATUS DETERMINATION ────────────────────────────────────────────
      // Ignition is the MASTER GATE. Speed only matters when ignition is ON.
      //
      //   PARKED  → ignition == false  (GPS drift speed is irrelevant — key is out)
      //   IDLE    → ignition == true  AND speed <= 5 km/h  (engine on, not moving)
      //   MOVING  → ignition == true  AND speed >  5 km/h  (engine on, driving)
      //
      // This prevents GPS satellite jitter (which can read 2–8 km/h on a parked vehicle)
      // from ever flipping a truly parked vehicle into Moving or Idle status.
      const evalSpeedForStatus = finalIgnition === true ? (speed || 0) : 0;
      let candidateStatusKey;
      if (finalIgnition === true && evalSpeedForStatus > 5) {
        candidateStatusKey = 'moving';
      } else if (finalIgnition === true) {
        candidateStatusKey = 'idle';
      } else {
        // ignition == false → always PARKED, speed doesn't matter
        candidateStatusKey = 'parked';
      }

      // Status transition debounce: a NEW speed-only candidate (moving ↔ idle) must persist
      // for STATUS_HOLD_MS before replacing the committed statusKey.
      // Ignition transitions (parked ↔ idle/moving) commit immediately so key-ON shows Idle
      // right away and parked vehicles never linger as Moving.
      const STATUS_HOLD_MS = 20000;
      const prevStatusKey = prevState ? prevState.statusKey : null;
      let currentStatusKey = candidateStatusKey;
      let pendingStatusKey = prevState ? prevState.pendingStatusKey : null;
      let pendingStatusSince = prevState ? prevState.pendingStatusSince : null;
      let confirmedStatusSince = null;
      const statusNowMs = Date.now();
      const isIgnitionTransition =
        prevStatusKey != null &&
        ((prevStatusKey === 'parked') !== (candidateStatusKey === 'parked'));

      if (prevStatusKey && candidateStatusKey !== prevStatusKey && !isIgnitionTransition) {
        if (pendingStatusKey === candidateStatusKey && pendingStatusSince) {
          const pendingAgeMs = statusNowMs - new Date(pendingStatusSince).getTime();
          if (isNaN(pendingAgeMs)) {
            // Corrupt timestamp — restart the hold window instead of sticking forever
            pendingStatusSince = new Date(statusNowMs).toISOString();
            currentStatusKey = prevStatusKey;
          } else if (pendingAgeMs >= STATUS_HOLD_MS) {
            // Candidate persisted long enough — commit the transition
            currentStatusKey = candidateStatusKey;
            confirmedStatusSince = pendingStatusSince;
            pendingStatusKey = null;
            pendingStatusSince = null;
          } else {
            // Still inside hold window — keep showing previous status
            currentStatusKey = prevStatusKey;
          }
        } else {
          // New candidate — start the hold timer, keep previous status
          pendingStatusKey = candidateStatusKey;
          pendingStatusSince = new Date(statusNowMs).toISOString();
          currentStatusKey = prevStatusKey;
        }
      } else {
        // Candidate matches committed status (or first packet) — clear pending
        pendingStatusKey = null;
        pendingStatusSince = null;
      }

      // Detect transitions and persist statusSince in the Redis cache
      let statusSince = prevState ? prevState.statusSince : null;
      if (prevStatusKey !== currentStatusKey || !statusSince) {
        // When a debounced transition commits, statusSince marks when the
        // candidate FIRST appeared (pendingStatusSince), not the confirm packet.
        statusSince = confirmedStatusSince || deviceTime;
      }

      // 2c. Compute Fuel in Liters (Auto, Manual, or Direct Calibration)
      // IMPORTANT: Heartbeat packets never carry fresh fuel sensor telemetry — preserve
      // prevState's already-calibrated fuel without re-running calibration (prevents litres
      // from being fed back into ADC/voltage calibration tables and clamping to 100% tankSize).
      let finalFuelLiters = data.isHeartbeat
        ? (prevState?.raw_fuel ?? prevState?.fuel ?? null)
        : fuel; // Default to raw if no calibration exists
      if (data.isHeartbeat) {
        data.tanksTelemetry = prevState?.tanks ?? prevState?.tanksTelemetry ?? null;
      } else if (vehicle.metadata) {
        const fuelCal = vehicle.metadata.fuelCalibration || vehicle.metadata.fuel || {};
        const tanksMap = (fuelCal.tanks && typeof fuelCal.tanks === 'object' && Object.keys(fuelCal.tanks).length > 0)
          ? fuelCal.tanks
          : { 1: fuelCal };

        const totalTanks = parseInt(vehicle.metadata.fuelConfig?.noOfTank || fuelCal.noOfTank) || Object.keys(tanksMap).length || 1;

        // Helper to evaluate fuel in litres for a given sensor calibration config
        const evaluateSensorLiters = (cfg, rawVal, cap, shp, pos) => {
          if (!cfg || rawVal == null || isNaN(rawVal)) return null;
          const sCalType = cfg.calibrateType || 'Auto';

          if (sCalType === 'Direct') {
            const mult = parseFloat(cfg.directMultiplier ?? 1.0);
            const offset = parseFloat(cfg.directOffset ?? 0.0);
            const unit = cfg.directUnit || 'Litres';
            const validMult = !isNaN(mult) ? mult : 1.0;
            const validOffset = !isNaN(offset) ? offset : 0.0;
            const rawScaled = (parseFloat(rawVal) * validMult) + validOffset;
            if (unit === 'Percentage' && cap > 0) {
              return Math.max(0, Math.min(cap, (rawScaled / 100) * cap));
            }
            // Defense-in-depth: if rawScaled is more than 2x tank capacity, reject as corrupt telemetry spike
            if (cap > 0 && rawScaled > cap * 2.0) {
              return null;
            }
            return Math.max(0, cap > 0 ? Math.min(cap, rawScaled) : rawScaled);
          } else if (sCalType === 'Manual' && Array.isArray(cfg.calibrationPoints) && cfg.calibrationPoints.length >= 2) {
            const points = cfg.calibrationPoints
              .map(p => {
                const l = parseFloat(p.litres);
                const adc = parseFloat(p.adcValue);
                const v = parseFloat(p.volt);
                const f = parseFloat(p.frequency);
                return {
                  litres: l,
                  adcValue: !isNaN(adc) ? adc : (!isNaN(f) && f > 0 ? f : v),
                  volt: !isNaN(v) ? v : 0,
                  frequency: !isNaN(f) ? f : 0
                };
              })
              .filter(p => !isNaN(p.litres) && !isNaN(p.adcValue))
              .sort((a, b) => a.adcValue - b.adcValue);

            if (points.length >= 2) {
              const inputVal = parseFloat(rawVal);
              if (isNaN(inputVal)) return null;

              // Disconnect & Open-Circuit Guard:
              // BLE offline sends 32767 (0x7FFF), open-circuit analog sends 0 or near 0.
              // If calibrated empty ADC > 50 and incoming ADC is < 40% of empty ADC, sensor is disconnected/offline.
              if (inputVal <= 0 || inputVal === 32767 || (points[0].adcValue > 50 && inputVal < points[0].adcValue * 0.4)) {
                return null;
              }

              if (inputVal <= points[0].adcValue) return points[0].litres;
              if (inputVal >= points[points.length - 1].adcValue) return points[points.length - 1].litres;

              for (let i = 0; i < points.length - 1; i++) {
                const p1 = points[i];
                const p2 = points[i + 1];
                if (inputVal >= p1.adcValue && inputVal <= p2.adcValue) {
                  const range = p2.adcValue - p1.adcValue;
                  const ratio = range !== 0 ? (inputVal - p1.adcValue) / range : 0;
                  return Math.round((p1.litres + ratio * (p2.litres - p1.litres)) * 100) / 100;
                }
              }
            }
          } else {
            // Auto Mode
            const emptyAdcRaw = parseFloat(cfg.minAdc ?? vehicle.metadata.fuelEmptyAdc);
            const fullAdcRaw = parseFloat(cfg.maxAdc ?? vehicle.metadata.fuelFullAdc);
            const emptyAdc = !isNaN(emptyAdcRaw) ? emptyAdcRaw : 0;
            const fullAdc = !isNaN(fullAdcRaw) ? fullAdcRaw : 4095;
            const numRaw = parseFloat(rawVal);

            if (cap > 0 && fullAdc !== emptyAdc && !isNaN(numRaw)) {
              // Disconnect & Open-Circuit Guard
              if (numRaw <= 0 || numRaw === 32767 || (emptyAdc > 50 && numRaw < emptyAdc * 0.4)) {
                return null;
              }
              let heightFraction = (numRaw - emptyAdc) / (fullAdc - emptyAdc);
              if (heightFraction < 0) heightFraction = 0;
              if (heightFraction > 1) heightFraction = 1;

              if (shp === 'Cylinder' && pos === 'Horizontal') {
                const f = heightFraction;
                if (f <= 0) return 0;
                if (f >= 1) return cap;
                const term1 = Math.acos(1 - 2 * f);
                const term2 = (1 - 2 * f) * Math.sqrt(4 * f * (1 - f));
                const volumeFraction = (term1 - term2) / Math.PI;
                return Math.round(cap * volumeFraction * 100) / 100;
              } else {
                return Math.round(cap * heightFraction * 100) / 100;
              }
            }
          }
          if (rawVal == null || isNaN(parseFloat(rawVal))) return null;
          return parseFloat(rawVal);
        };

        // Helper to evaluate a single tank (with single or multiple sensors)
        const evaluateTankMetrics = (tankCfg, tankIndex) => {
          if (!tankCfg) return { litres: null, s1Litres: null, s2Litres: null, s1Raw: null, s2Raw: null };
          const capacity = parseFloat(tankCfg.tankSize || (tankIndex === 1 ? vehicle.metadata?.tankSize : 0));
          const shape = tankCfg.fuelTankShape || vehicle.metadata?.fuelTankShape || 'Rectangle';
          const position = tankCfg.fuelTankPosition || vehicle.metadata?.fuelTankPosition || 'Horizontal';

          const configuredSensors = tankCfg.sensors || {};
          const sensorKeys = Object.keys(configuredSensors).filter(k => configuredSensors[k]);
          const declaredSensors = parseInt(tankCfg.noOfSensor || (tankIndex === 1 ? (fuelCal.noOfSensor || vehicle.metadata?.fuelConfig?.noOfSensor) : 1)) || 1;

          if (sensorKeys.length > 1 || declaredSensors > 1) {
            // Multi-sensor for this tank (e.g. 2 sensors in 1 large tank)
            let s1Raw = tankIndex === 1 ? fuel : (data[`fuel${tankIndex}`] ?? data[`fuel_${tankIndex}`] ?? fuel);
            const isS1Analog = (configuredSensors[1]?.fuelType === 'Analog' || configuredSensors[1]?.sensorType === 'Analog' || tankCfg?.fuelType === 'Analog' || vehicle.metadata?.fuelType === 'Analog');
            if ((tankIndex === 1 || s1Raw == null || parseFloat(s1Raw) === 0) && isS1Analog && data.ain != null && parseFloat(data.ain) > 0) {
              s1Raw = parseFloat(data.ain);
            }
            const s2Raw = data.fuel2 ?? data.fuel_2 ?? data.ble_fuel_2 ?? data.lls2 ?? (data.obd?.auxFuelL ?? null);
            const s1Litres = evaluateSensorLiters(configuredSensors[1] || tankCfg, s1Raw, capacity, shape, position);
            const s2Litres = s2Raw != null ? evaluateSensorLiters(configuredSensors[2] || tankCfg, s2Raw, capacity, shape, position) : null;

            const formula = tankCfg.sensorFormula || 'Average';
            let calculated = fuel;
            if (formula === 'Average' && s1Litres != null && s2Litres != null) {
              calculated = Math.round(((s1Litres + s2Litres) / 2) * 100) / 100;
            } else if (formula === 'Sum' && s1Litres != null && s2Litres != null) {
              calculated = Math.round((s1Litres + s2Litres) * 100) / 100;
            } else if (formula === 'Failover') {
              calculated = s1Litres != null ? s1Litres : s2Litres;
            } else {
              calculated = s1Litres != null ? s1Litres : (s2Litres != null ? s2Litres : (fuel ?? null));
            }
            return {
              litres: calculated,
              s1Litres,
              s2Litres,
              s1Raw,
              s2Raw
            };
          } else {
            // Single sensor for this tank
            let raw = tankIndex === 1 ? fuel : (data[`fuel${tankIndex}`] ?? data[`fuel_${tankIndex}`] ?? data.fuel2 ?? data.fuel_2 ?? data.lls2 ?? fuel);
            const activeSensorCfg = configuredSensors[1] || tankCfg;
            const isAnalogSensor = (activeSensorCfg?.fuelType === 'Analog' || activeSensorCfg?.sensorType === 'Analog' || tankCfg?.fuelType === 'Analog' || vehicle.metadata?.fuelType === 'Analog');
            if ((tankIndex === 1 || raw == null || parseFloat(raw) === 0) && isAnalogSensor && data.ain != null && parseFloat(data.ain) > 0) {
              raw = parseFloat(data.ain);
            }

            // If the vehicle has no configured capacity and no incoming raw fuel, don't invent 0 litres
            if ((raw == null || isNaN(parseFloat(raw))) && (!capacity || capacity <= 0)) {
              return {
                litres: null,
                s1Litres: null,
                s2Litres: null,
                s1Raw: null,
                s2Raw: null
              };
            }
            const sLitres = evaluateSensorLiters(activeSensorCfg, raw, capacity, shape, position);
            return {
              litres: sLitres,
              s1Litres: sLitres,
              s2Litres: null,
              s1Raw: raw,
              s2Raw: null
            };
          }
        };

        const tanksTelemetry = {};
        if (totalTanks > 1) {
          let combinedLiters = 0;
          let calculatedAny = false;
          for (let t = 1; t <= totalTanks; t++) {
            const tCfg = tanksMap[t];
            if (tCfg) {
              const capacity = parseFloat(tCfg.tankSize || (t === 1 ? vehicle.metadata?.tankSize : 0)) || 0;
              const configuredSensors = tCfg.sensors || {};
              const sCount = Math.max(Object.keys(configuredSensors).filter(k => configuredSensors[k]).length, parseInt(tCfg.noOfSensor || 1) || 1);
              const metrics = evaluateTankMetrics(tCfg, t) || { litres: null, s1Litres: null, s2Litres: null, s1Raw: null, s2Raw: null };
              if (metrics.litres != null && !isNaN(metrics.litres)) {
                combinedLiters += metrics.litres;
                calculatedAny = true;
              }
              tanksTelemetry[t] = {
                tankIndex: t,
                litres: metrics.litres,
                sensor1Litres: metrics.s1Litres,
                sensor2Litres: metrics.s2Litres,
                capacity: capacity,
                fillPercentage: capacity > 0 && metrics.litres != null ? Math.min(100, Math.max(0, Math.round((metrics.litres / capacity) * 100))) : null,
                shape: tCfg.fuelTankShape || 'Rectangle',
                position: tCfg.fuelTankPosition || 'Horizontal',
                fuelType: tCfg.fuelType || 'LLS Fuel 1(Serial)',
                sensorCount: sCount,
                sensor1Raw: metrics.s1Raw,
                sensor2Raw: metrics.s2Raw,
                formula: tCfg.sensorFormula || 'Average'
              };
            }
          }
          if (calculatedAny) {
            finalFuelLiters = Math.round(combinedLiters * 100) / 100;
          } else {
            finalFuelLiters = null;
          }
        } else {
          const t1 = tanksMap[1] || fuelCal;
          const capacity = parseFloat(t1.tankSize || vehicle.metadata?.tankSize || 0) || 0;
          const configuredSensors = t1.sensors || {};
          const sCount = Math.max(
            Object.keys(configuredSensors).filter(k => configuredSensors[k]).length,
            parseInt(t1.noOfSensor || fuelCal.noOfSensor || vehicle.metadata?.fuelConfig?.noOfSensor || 1) || 1
          );
          const metrics = evaluateTankMetrics(t1, 1) || { litres: null, s1Litres: null, s2Litres: null, s1Raw: null, s2Raw: null };
          if (metrics.litres != null && !isNaN(metrics.litres)) {
            finalFuelLiters = metrics.litres;
          } else {
            finalFuelLiters = null;
          }
          tanksTelemetry[1] = {
            tankIndex: 1,
            litres: metrics.litres,
            sensor1Litres: metrics.s1Litres,
            sensor2Litres: metrics.s2Litres,
            capacity: capacity,
            fillPercentage: capacity > 0 && metrics.litres != null ? Math.min(100, Math.max(0, Math.round((metrics.litres / capacity) * 100))) : null,
            shape: t1.fuelTankShape || 'Rectangle',
            position: t1.fuelTankPosition || 'Horizontal',
            fuelType: t1.fuelType || 'LLS Fuel 1(Serial)',
            sensorCount: sCount,
            sensor1Raw: metrics.s1Raw,
            sensor2Raw: metrics.s2Raw,
            formula: t1.sensorFormula || 'Average'
          };
        }
        data.tanksTelemetry = tanksTelemetry;
      }
 
       // Compute configured tank capacity from vehicle metadata
       let vehicleTankCapacity = null;
       const fuelMeta = vehicle.metadata || {};
       const fuelCalMeta = fuelMeta.fuelCalibration || fuelMeta.fuel || {};
       if (fuelCalMeta.tanks && typeof fuelCalMeta.tanks === 'object') {
         const tVals = Object.values(fuelCalMeta.tanks);
         const sumCap = tVals.reduce((sum, t) => sum + (parseFloat(t.tankSize) || 0), 0);
         if (sumCap > 0) vehicleTankCapacity = Math.round(sumCap * 10) / 10;
       }
       if (!vehicleTankCapacity) {
         const rawCap = parseFloat(fuelCalMeta.tankSize || fuelMeta.tankSize || fuelMeta.tankCapacity);
         if (!isNaN(rawCap) && rawCap > 0) vehicleTankCapacity = Math.round(rawCap * 10) / 10;
       }

       // 2e. Speed-Adaptive Anti-Slosh Filter for Live Tracking & Mobile App
       let liveFilteredFuel = data.isHeartbeat
         ? (prevState?.filteredFuel ?? prevState?.fuel ?? finalFuelLiters)
         : finalFuelLiters;
       if (!data.isHeartbeat && finalFuelLiters != null && !isNaN(finalFuelLiters)) {
         const prevFilt = (prevState && prevState.filteredFuel != null && !isNaN(prevState.filteredFuel))
           ? parseFloat(prevState.filteredFuel)
           : (prevState && prevState.fuel != null && !isNaN(prevState.fuel) ? parseFloat(prevState.fuel) : finalFuelLiters);

         const currentSpeed = speed != null ? parseFloat(speed) : 0;
         // Sensor dropout guard: a lone 0 L / wild reading must not drag the displayed fuel down and back up
         if (liveFuelGuard.shouldHold(vehicleId, finalFuelLiters, prevFilt, currentSpeed, vehicleTankCapacity)) {
           liveFilteredFuel = prevFilt;
         } else if (currentSpeed > 6.0) {
           // Vehicle driving on highway: anti-slosh exponential smoothing to reject liquid wave ripples
           liveFilteredFuel = Math.round(((0.25 * finalFuelLiters) + (0.75 * prevFilt)) * 100) / 100;
         } else if (finalIgnition === false) {
           // ── PARKED (Ignition OFF): STRICT NO-RISE CEILING ──
           // Physical reality: a parked vehicle's fuel CANNOT increase unless a genuine refuel occurs (>= 3L).
           // Any upward rise < 3.0L is 100% thermal expansion or electrical ADC ripple (+13mV).
           const fuelDiff = finalFuelLiters - prevFilt;
           if (fuelDiff >= 3.0) {
             // Real refill at bunk while parked: track immediately with zero delay
             liveFilteredFuel = Math.round(finalFuelLiters * 100) / 100;
           } else if (fuelDiff > 0) {
             // False upward creep (< 3L) from heat / slosh / ADC noise: strictly hold previous baseline!
             liveFilteredFuel = prevFilt;
           } else if (Math.abs(fuelDiff) < 1.2) {
             // Minor drop (< 1.2L) within deadband: hold previous baseline
             liveFilteredFuel = prevFilt;
           } else if (Math.abs(fuelDiff) >= 3.0) {
             // Real drop / theft: track immediately
             liveFilteredFuel = Math.round(finalFuelLiters * 100) / 100;
           } else {
             // Gradual drop: damped settling convergence
             liveFilteredFuel = Math.round(((0.15 * finalFuelLiters) + (0.85 * prevFilt)) * 100) / 100;
           }
         } else {
           // Stationary at bunk or idling (Ignition ON):
           const fuelDiff = Math.abs(finalFuelLiters - prevFilt);
           if (fuelDiff >= 3.0) {
             liveFilteredFuel = Math.round(finalFuelLiters * 100) / 100;
           } else if (fuelDiff < 1.2) {
             // Deadband noise gate: minor ripples (< 1.2L) hold previous steady baseline
             liveFilteredFuel = prevFilt;
           } else {
             // Damped settling convergence: 85% previous steady baseline + 15% new incoming reading
             liveFilteredFuel = Math.round(((0.15 * finalFuelLiters) + (0.85 * prevFilt)) * 100) / 100;
           }
         }
         if (vehicleTankCapacity > 0) {
           liveFilteredFuel = Math.max(0, Math.min(vehicleTankCapacity, liveFilteredFuel));
         }
       } else if (!data.isHeartbeat && prevState && prevState.filteredFuel != null && !isNaN(parseFloat(prevState.filteredFuel))) {
         // Sensor disconnected or offline: hold previous valid filtered fuel so live tracking doesn't plummet to 0!
         liveFilteredFuel = parseFloat(prevState.filteredFuel);
       }

       // 2d. Fuel Alerts (Theft & Refill)
       if (!data.isHeartbeat && isLive && prevState && prevState.fuel != null && finalFuelLiters != null && !isNaN(parseFloat(prevState.fuel)) && !isNaN(parseFloat(finalFuelLiters))) {
         const prevFuel = parseFloat(prevState.fuel);
         const currFuel = parseFloat(finalFuelLiters);
         const capacity = vehicleTankCapacity || parseFloat(vehicle.metadata?.tankSize) || 100;
         const fuelCfg = vehicle.metadata?.fuelConfig || {};
         
         const configuredMinTheft = parseFloat(fuelCfg.minTheft);
         const configuredMinFilling = parseFloat(fuelCfg.minFilling);
 
         // Thresholds: Use technician configured values if present, else safe dynamic default
         const theftThreshold = !isNaN(configuredMinTheft) && configuredMinTheft > 0
           ? configuredMinTheft
           : Math.max(5, Math.min(30, capacity * 0.05));
 
         const refillThreshold = !isNaN(configuredMinFilling) && configuredMinFilling > 0
           ? configuredMinFilling
           : Math.max(5, Math.min(30, capacity * 0.05));
 
         const diff = currFuel - prevFuel;
         
         // We only trigger alert if there was a real jump AND vehicle is stationary (sloshing filter)
         const isSloshing = speed > 5;

         // Categorize vehicle asset: Fuel Dispenser, Generator, Machinery, or Moving Vehicle
         const metaCat = (vehicle.metadata?.vehicleCategory || vehicle.metadata?.modeOfVehicle || vehicle.metadata?.vehicleTypeSelect || '').toLowerCase();
         const modelLower = (vehicle.model || '').toLowerCase();
         const nameLower = (vehicle.name || '').toLowerCase();
         const isDispenser = metaCat.includes('dispenser') || metaCat.includes('bowser') ||
                             modelLower.includes('dispenser') || modelLower.includes('bowser') ||
                             nameLower.includes('dispenser') || nameLower.includes('bowser') || nameLower.includes('fkpcm');
         const isGenerator = metaCat.includes('generator') || metaCat.includes('dg') ||
                             modelLower.includes('generator') || modelLower.includes('dg set') || modelLower.includes('genset') ||
                             nameLower.includes('generator') || nameLower.includes('dg set') || nameLower.includes('genset');

         const isEngineOff = ignition === false || ignition === 0 || ignition === '0' || ignition === null || ignition === undefined;

         // Send any held theft alert once its 10 minutes have passed
         await theftHold.check(redis, vehicleId, currFuel, deviceTime).catch(() => {});

         // Battery-cut fuel guard: when main battery is disconnected (< 5V), save pre-cut fuel
         // and suppress false 0L theft alerts. On reconnect, compare pre-cut vs post-reconnect fuel.
         const vNum = voltage != null ? parseFloat(voltage) : null;
         const isBatteryCutNow = (vNum !== null && !isNaN(vNum) && vNum < 5.0) || data.powerCut === true;
         const batteryCutKey = `battery:cut:fuel:${vehicleId}`;
         let batteryCutHandled = false;

         if (isBatteryCutNow) {
           if (prevFuel > 1.0) {
             await redis.set(batteryCutKey, String(prevFuel), 'EX', 86400, 'NX');
           }
           batteryCutHandled = true;
         } else if (currFuel > 1.0) {
           const savedCutFuelStr = await redis.get(batteryCutKey);
           if (savedCutFuelStr != null) {
             await redis.del(batteryCutKey);
             const savedCutFuel = parseFloat(savedCutFuelStr);
             const cutDrop = savedCutFuel - currFuel;
             if (!isNaN(cutDrop) && cutDrop >= theftThreshold && isEngineOff && !isDispenser) {
               theftHold.hold(redis, vehicleId, {
                 imei: vehicle.imei, alertType: 'fuel_theft',
                 alertText: `Fuel dropped by ${cutDrop.toFixed(1)}L after battery disconnect/reconnect while engine is OFF. Possible theft or leak.`,
                 lat, lng, deviceTime,
                 alertPayload: {
                   startLevel: savedCutFuel,
                   endLevel: currFuel,
                   dropLitres: Math.round(cutDrop * 10) / 10,
                   theftThreshold
                 }
               }).catch(() => {});
             }
             batteryCutHandled = true;
           }
         }

         if (!batteryCutHandled && !isSloshing) {
           if (diff <= -theftThreshold) {
             if (isDispenser) {
               // Dispensers/Bowsers: Stationary fuel drop is normal fuel dispensing operation
               redis.publish('alerts', JSON.stringify({
                 imei: vehicle.imei, alertType: 'fuel_dispensed',
                 alertText: `Fuel dispensed: ${Math.abs(diff).toFixed(1)}L.`,
                 lat, lng, deviceTime,
                 alertPayload: {
                   startLevel: prevFuel,
                   endLevel: currFuel,
                   dispensedLitres: Math.round(Math.abs(diff) * 10) / 10,
                   theftThreshold
                 }
               }));
             } else if (isEngineOff) {
               // Moving Vehicles & Generators: STRICTLY require engine/ignition = OFF!
               // When ignition = ON, fuel drop is engine consumption (running/idling), NOT theft!
               // 0L Sensor Dropout Guard: require sudden drop to <=1L from >10L to persist for 2 consecutive packets
               let allowTheftAlert = true;
               if (currFuel <= 1.0 && prevFuel > 10.0) {
                 const dropoutKey = `fuel:dropout:${vehicleId}`;
                 const hits = await redis.incr(dropoutKey);
                 await redis.expire(dropoutKey, 120);
                 if (hits < 2) {
                   allowTheftAlert = false;
                 }
               }
               if (allowTheftAlert) {
                 theftHold.hold(redis, vehicleId, {
                   imei: vehicle.imei, alertType: 'fuel_theft',
                   alertText: `Fuel dropped rapidly by ${Math.abs(diff).toFixed(1)}L while engine is OFF. Possible theft or leak.`,
                   lat, lng, deviceTime,
                   alertPayload: {
                     startLevel: prevFuel,
                     endLevel: currFuel,
                     dropLitres: Math.round(Math.abs(diff) * 10) / 10,
                     theftThreshold
                   }
                 }, db).catch(() => {});
               }
             }
           } else if (diff >= refillThreshold) {
             redis.del(`fuel:dropout:${vehicleId}`).catch(() => {});
             // Unconfirmed & confirmed refill alerts are emitted once per stationary session
             // by FuelEventAggregator.processRefillPacket() below (prevents slosh spam).
           }
         }

        // 2e. Refill session state machine (debounces multi-packet fills into confirmed single alert)
        FuelEventAggregator.processRefillPacket(
          vehicle, currFuel, prevFuel, speed, ignition, lat, lng, deviceTime
        ).catch(() => {});
      }

      // 3. Cache updated state in Redis (fast — always per-packet)
      // Only cache LIVE packets so historical/buffered dumps don't overwrite the true current state
      if (isLive) {
        // State preservation: Never erase last-known GPS coordinates or voltage from Redis cache
        // when a vehicle enters a tunnel, shed, or stationary GPS-blind spot.
        const cachedLat = lat || (prevState && prevState.lat) || null;
        const cachedLng = lng || (prevState && prevState.lng) || null;
        const cachedVoltage = voltage || (prevState && prevState.voltage) || null;

        const updatedPayload = {
          ...data,
          lat: cachedLat,
          lng: cachedLng,
          voltage: cachedVoltage,
          ignition: finalIgnition,
          odometer: finalOdometer,
          parkedSince,
          // Redis cache MUST use filteredFuel so dashboard REST endpoints (/api/vehicles) reading
          // vehicle:state:{imei} always show the filtered value (no-rise guard applied), never raw.
          // raw_fuel preserves the original sensor reading for debugging.
          fuel: (liveFilteredFuel !== undefined && liveFilteredFuel !== null) ? liveFilteredFuel : finalFuelLiters,
          raw_fuel: finalFuelLiters,
          filteredFuel: liveFilteredFuel,
          tankCapacity: vehicleTankCapacity,
          tanks: data.tanksTelemetry || null,
          statusKey: currentStatusKey,
          statusSince,
          // Anti-flap debounce markers — persisted so the next packet's
          // prevState can continue/expire the hold windows correctly.
          ignitionOffPendingSince,
          pendingStatusKey,
          pendingStatusSince,
          // Explainability: why the system believes what it believes.
          // ignitionSource: acc | acc+voltage | voltage | digital-input |
          //   inferred-speed | heartbeat-preserved | preserved |
          //   inferred-speed/voltage | stale-evidence-off | none
          ignitionSource,
          ignitionEvidenceAt,
          ignitionOnStaticSince,
          ...(ignitionSuspect ? { ignitionSuspect: true } : {}),
          odoSource
        };
        await redis.set(
          `vehicle:state:${imei}`,
          JSON.stringify(updatedPayload),
          'EX', 86400 // 24 hours — must outlive the 5-min safety park arming window
        );
      }

      // 4. Queue GPS point for batched DB write (skipped for heartbeats)
      //
      // GPS VALIDITY RULES (fixes Indian Ocean + Africa/Niger bugs):
      // - Bug A: BSTPL firmware sends lat=0 when GPS fix is lost → Indian Ocean
      // - Bug B: BSTPL firmware drops leading zero from longitude ("0831" instead of "08331")
      //          → parser gets degrees=8 instead of 83 → Niger/Africa
      //
      // PERMANENT FIX: Hard India bounding box. All vehicles use Indian SIM cards.
      // ANY coordinate outside India bounding box is guaranteed firmware garbage.
      // India bbox with generous buffer: lat 6–38°N, lng 65–100°E
      const fLat = parseFloat(lat);
      const fLng = parseFloat(lng);
      const isWithinIndia = fLat >= 6.0 && fLat <= 38.0 && fLng >= 65.0 && fLng <= 100.0;
      const hasValidGps = lat && lng && fLat !== 0 && fLng !== 0 && isWithinIndia;

      const baseObdData = data.obd || (prevState && prevState.obd) || null;
      const hasMultiFuelTelemetry = Boolean(
        data.tanksTelemetry && (
          Object.keys(data.tanksTelemetry).length > 1 ||
          Number(data.tanksTelemetry[1]?.sensorCount || 1) > 1 ||
          data.tanksTelemetry[1]?.sensor2Litres != null ||
          data.fuel2 != null || data.fuel_2 != null || data.ble_fuel_2 != null || data.lls2 != null
        )
      );
      const resolvedRpm = data.rpm ?? data.obd?.engineRpm ?? prevState?.rpm ?? null;
      const persistedObdData = (baseObdData || hasMultiFuelTelemetry)
        ? {
            ...(baseObdData && typeof baseObdData === 'object' ? baseObdData : {}),
            ...(hasMultiFuelTelemetry ? { tanks: data.tanksTelemetry } : {})
          }
        : null;

      if (!data.isHeartbeat && hasValidGps) {
        await queueGpsPoint({
          vehicleId, lat, lng, speed, direction, odometer: finalOdometer, fuel: finalFuelLiters,
          ignition: finalIgnition, satellites, gsmSignal, battery,
          voltage, isLive, deviceTime,
          rpm: resolvedRpm,
          coolantTemp: data.coolantTemp !== undefined && data.coolantTemp !== null ? data.coolantTemp : (data.obd?.coolantTempCelsius !== undefined ? data.obd.coolantTempCelsius : (prevState && prevState.temperature !== undefined ? prevState.temperature : null)),
          throttle: data.throttle !== undefined && data.throttle !== null ? data.throttle : (data.obd?.throttlePercent !== undefined ? data.obd.throttlePercent : (prevState && prevState.throttle !== undefined ? prevState.throttle : null)),
          obdData: persistedObdData
        });
      } else if (!data.isHeartbeat && !hasValidGps) {
        console.warn(`[GPS-REJECT] IMEI ${imei}: Coordinates (${fLat},${fLng}) outside India bbox or zero — firmware glitch, dropped from DB.`);
      }

      // 5. Update denormalized latest-state table (per-packet, needed for dashboard accuracy)
      // If the device lost GPS fix and sends a 0 coordinate, don't overwrite the last known valid location!
      // ONLY update latest state if the packet is LIVE, to prevent historical jumps.
      let todayDistanceKm = 0;
      if (isLive) {
        // Only write lat/lng to latest state if it's within India — same bbox guard as GPS history
        const validLat = hasValidGps ? fLat : null;
        const validLng = hasValidGps ? fLng : null;

        let updateResult = 0;
        try {
          updateResult = await GpsModel.updateLatestState({
            vehicleId,
            lat: validLat,
            lng: validLng,
            speed: speed != null ? Math.round(speed) : null,
            direction: direction != null ? Math.round(direction) : null,
            fuel: (liveFilteredFuel !== undefined && liveFilteredFuel !== null) ? liveFilteredFuel : finalFuelLiters,
            ignition: finalIgnition,
            voltage,
            odometer: finalOdometer != null ? Math.round(finalOdometer) : null,
            satellites: satellites != null ? Math.round(satellites) : null,
            gsmSignal: gsmSignal != null ? Math.round(gsmSignal) : null,
            battery: battery != null ? Math.round(battery) : null,
            rpm: resolvedRpm,
            coolantTemp: data.coolantTemp !== undefined && data.coolantTemp !== null ? data.coolantTemp : (data.obd?.coolantTempCelsius !== undefined ? data.obd.coolantTempCelsius : (prevState && prevState.temperature !== undefined ? prevState.temperature : null)),
            throttle: data.throttle !== undefined && data.throttle !== null ? data.throttle : (data.obd?.throttlePercent !== undefined ? data.obd.throttlePercent : (prevState && prevState.throttle !== undefined ? prevState.throttle : null)),
            obdData: persistedObdData
          });
        } catch (dbErr) {
          console.error(`[SUBSCRIBER] Error updating latest state for ${imei}:`, dbErr.message);
        }

        // 5a. today_distance: use incremental value from updateLatestState for the
        //     live dashboard. Only run the expensive full-history recompute at most
        //     ONCE per 60 seconds per vehicle (throttled via Redis TTL key).
        //     This avoids the "thundering herd" where 4000+ vehicles each trigger a
        //     full gps_points table scan simultaneously after a deployment restart.
        todayDistanceKm = updateResult ?? 0;

        const throttleKey = `dist:throttle:${vehicleId}`;
        const alreadyQueued = await redis.exists(throttleKey);
        if (!alreadyQueued) {
          // Arm the throttle — expires in 180s (3m) to protect DB pool from excessive recomputes
          await redis.set(throttleKey, '1', 'EX', 180);
          // Run the heavy full-history recompute in the background via queue
          queueDistanceRecompute(vehicleId, imei);
        }
      } else if (!isLive && hasValidGps) {
        // 5c. For buffered packets (isLive === false), queue a background distance recompute
        // so distance accumulated during cellular dead zones is fully recovered.
        const throttleKey = `dist:throttle:${vehicleId}`;
        const alreadyQueued = await redis.exists(throttleKey);
        if (!alreadyQueued) {
          await redis.set(throttleKey, '1', 'EX', 180);
          queueDistanceRecompute(vehicleId, imei);
        }
      }

      // OBD Fuel module (isolated): only runs for vehicles set up in obd_fuel_configs. Not awaited,
      // and wrapped so a failure here can never affect packet processing.
      try {
        if (data.obd && obdFuelService.isEnabled(vehicleId)) obdFuelService.onPacket(vehicleId, data.obd, deviceTime);
      } catch (_obdFuelErr) { /* never block packet processing */ }

      // 5b. Distance Accumulation & Manual Fuel Consumption Deduction
      if (isLive && lat && lng && prevState && prevState.lat && prevState.lng) {
        try {
          const incDistKm = getHaversineDistance(
            parseFloat(prevState.lat), parseFloat(prevState.lng),
            parseFloat(lat), parseFloat(lng)
          ) / 1000;

          // Reliable incremental movement filter (between 5m and 5km per packet)
          if (incDistKm > 0.005 && incDistKm < 5) {
            // A. User active trip accumulation if vehicle has an ongoing trip
            const activeTripId = await redis.get(`vehicle:active_trip:${vehicleId}`);
            if (activeTripId) {
              await redis.incrbyfloat(`trip:dist:${activeTripId}`, incDistKm);
              await redis.incr(`trip:pts:${activeTripId}`);
              const curMax = parseFloat(await redis.get(`trip:maxspd:${activeTripId}`) || '0');
              if ((speed || 0) > curMax) {
                await redis.set(`trip:maxspd:${activeTripId}`, String(speed || 0));
              }
              await redis.incrbyfloat(`trip:spdsum:${activeTripId}`, speed || 0);
            }

            // B. Manual Fuel Monitoring Deduction (automatic estimation based on mileage)
            // Deduct fuel when vehicle is moving or engine is on
            if ((speed || 0) > 1 || finalIgnition === true) {
              manualFuelService.deductGpsDistanceFuel(vehicleId, incDistKm, finalOdometer).catch(fuelErr => {
                console.warn(`[MANUAL-FUEL] Failed GPS fuel deduction for vehicle ${vehicleId}:`, fuelErr.message);
              });
            }
          }
        } catch (distErr) {
          console.error('[SUBSCRIBER] Distance/Fuel accumulation error:', distErr.message);
        }
      }

      // 6. Perform alert checks (only for live packets that are recent)
      // Prevents historical bursts from spamming state transitions (Ignition ON/OFF)
      const isRecent = (Date.now() - new Date(deviceTime).getTime()) < 15 * 60 * 1000;
      if (isLive && isRecent) {
        const alertsToTrigger = [];

        // Detect if device was asleep (no packets for > 5 mins)
        // If it was asleep, it was likely parked, so we shouldn't falsely accumulate Idling time during the sleep gap.
        const prevDeviceTimeMs = prevState && prevState.deviceTime ? new Date(prevState.deviceTime).getTime() : 0;
        const currentDeviceTimeMs = new Date(deviceTime).getTime();
        const timeSinceLastPacketMs = currentDeviceTimeMs - prevDeviceTimeMs;
        const wasAsleep = timeSinceLastPacketMs > (5 * 60 * 1000); // 5 minutes gap


        // For Heartbeat packets, inherit lat, lng, and speed from prevState
        const evalLat = data.isHeartbeat ? (prevState ? parseFloat(prevState.lat) : null) : lat;
        const evalLng = data.isHeartbeat ? (prevState ? parseFloat(prevState.lng) : null) : lng;
        const evalSpeed = data.isHeartbeat ? (prevState ? parseFloat(prevState.speed) : 0) : (speed || 0);

        // Check A: Ignition ON transition — with 15-second anti-flap debounce + GPS drift guard
        // FIX 2026-11-29: Added igPendingKey debounce. Ignition must stay ON for >=15s before alert fires.
        // Also removed redis.del of opposite key (the ping-pong cause) and kept Sahithi's isGpsDriftTrigger guard.
        // 2026-12-01: inferred ignition (publisher speed fallback, broken ACC wire) must NOT
        // fire ignition_on alerts — a parked vehicle with GPS drift could otherwise alert "Engine ON".
        if (finalIgnition === true && prevState && prevState.ignition === false && data.ignitionInferred !== true) {
          const igKey = `vehicle:ignition_on_fired:${vehicleId}`;
          const igPendingKey = `vehicle:ignition_on_pending:${vehicleId}`;
          const alreadyFired = await redis.get(igKey);

          let wasParkedLongEnough = false;
          if (prevState.parkedSince) {
            const parkedDurationMs = currentDeviceTimeMs - new Date(prevState.parkedSince).getTime();
            if (parkedDurationMs >= 3 * 60 * 1000) {
              wasParkedLongEnough = true;
            }
          }

          // Extra guard: if evalSpeed > 5 AND the raw ignition from the device wire is NOT true,
          // this is a GPS drift false trigger — skip the alert entirely.
          const isGpsDriftTrigger = (evalSpeed > 5 && ignition !== true);

          if (!alreadyFired && !isGpsDriftTrigger && (wasParkedLongEnough || wasAsleep)) {
            const existing = await redis.get(igPendingKey);
            if (!existing) {
              // First packet with ignition ON — start the 15-second stability timer
              await redis.set(igPendingKey, String(currentDeviceTimeMs), 'EX', 60);
            } else {
              const pendingMs = parseInt(existing, 10);
              if (currentDeviceTimeMs - pendingMs >= 15000) {
                // Ignition has been ON for >=15 seconds — fire the alert
                alertsToTrigger.push({
                  type: 'ignition_on',
                  text: `Engine ON Alert: ${vehicle.name} (${vehicle.plate}) engine turned ON.`,
                  deviceTime: new Date(currentDeviceTimeMs).toISOString()
                });
                await redis.set(igKey, '1', 'EX', 1800);
                await redis.del(igPendingKey);
                // NOTE: Do NOT delete ignition_off_fired here — removing that del call stops the ping-pong
              }
            }
          }
        }

        // Check A1: Ignition OFF transition — with 15-second anti-flap debounce
        // FIX 2026-11-29: Added igOffPendingKey debounce. Ignition must stay OFF for >=15s before alert fires.
        // Also removed redis.del of opposite key (the ping-pong cause).
        if (finalIgnition === false && prevState && prevState.ignition === true) {
          const igOffKey = `vehicle:ignition_off_fired:${vehicleId}`;
          const igOffPendingKey = `vehicle:ignition_off_pending:${vehicleId}`;
          const alreadyFired = await redis.get(igOffKey);
          if (!alreadyFired) {
            const existing = await redis.get(igOffPendingKey);
            if (!existing) {
              // First packet with ignition OFF — start the 15-second stability timer
              await redis.set(igOffPendingKey, String(currentDeviceTimeMs), 'EX', 60);
            } else {
              const pendingMs = parseInt(existing, 10);
              if (currentDeviceTimeMs - pendingMs >= 15000) {
                // Ignition has been OFF for >=15 seconds — fire the alert
                alertsToTrigger.push({
                  type: 'ignition_off',
                  text: `Engine OFF Alert: ${vehicle.name} (${vehicle.plate}) engine turned OFF.`,
                  deviceTime: new Date(currentDeviceTimeMs).toISOString()
                });
                await redis.set(igOffKey, '1', 'EX', 1800);
                await redis.del(igOffPendingKey);
                // NOTE: Do NOT delete ignition_on_fired here — removing that del call stops the ping-pong
              }
            }
          }
        }

        // Check A2: Safety Parking Alarm (Theft / Unauthorized Ignition or Movement)
        // Arms immediately whenever Safety Parking is toggled ON for this vehicle.
        if (vehicle.metadata?.safetyPark === 'YES') {
          const hasIgnitionOn = rawIgnition === true || finalIgnition === true;
          // Use > 2 km/h threshold to eliminate false triggers from GPS satellite jitter/drift while idling
          const isMovingWithIgnition = hasIgnitionOn && evalSpeed > 2;

          if (isMovingWithIgnition) {
            // Whenever vehicle ignition is ON and speed > 2 km/h, safety parking automatically disables.
            console.log(`[SAFETY_PARK] Vehicle ${vehicle.name} (${vehicle.plate}) ignition ON & speed ${evalSpeed} km/h > 2. Disabling Safety Parking.`);
            const newMeta = { ...(vehicle.metadata || {}), safetyPark: 'NO' };
            await VehicleModel.update(vehicleId, { metadata: newMeta });
            vehicle.metadata = newMeta;

            // Clear Redis breach & alert throttle keys
            await redis.del(`vehicle:safety_park_fired:${vehicleId}`);
            await redis.del(`vehicle:safety_park_breach:${vehicleId}`);
            await redis.del('vehicles:all');
            await redis.del(`vehicle:obj:${vehicleId}`);
            if (vehicle.imei) await redis.del(`vehicle:imei:${vehicle.imei}`);

            // Notify user that Safety Parking was automatically disarmed upon vehicle drive-off
            alertsToTrigger.push({
              type: 'safety_park',
              speed: evalSpeed,
              text: `ℹ️ Safety Parking Disarmed: ${vehicle.name} (${vehicle.plate}) engine turned ON and vehicle started moving at ${Math.round(evalSpeed)} km/h.`,
              deviceTime: new Date(currentDeviceTimeMs).toISOString()
            });

            // Broadcast real-time disabled event to web dashboard and mobile app
            if (io) {
              io.to(`vehicle:${vehicleId}`).emit('vehicle:safety_park', {
                vehicleId,
                safetyPark: 'NO'
              });
              if (!isVehicleLicenseExpired(vehicle)) {
                io.to(`customer:vehicle:${vehicleId}`).emit('vehicle:safety_park', {
                  vehicleId,
                  safetyPark: 'NO'
                });
              }
              io.to(`org:${orgId}`).emit('vehicle:safety_park', {
                vehicleId,
                safetyPark: 'NO'
              });
            }
          } else {
            const isBreached = rawIgnition === true || finalIgnition === true || evalSpeed > 10;

            if (isBreached) {
              // Mark vehicle as actively breached in Redis
              const breachKey = `vehicle:safety_park_breach:${vehicleId}`;
              await redis.set(breachKey, '1', 'EX', 86400);

              // Throttle database alerts to once every 60s so user is notified without flooding DB
              const spKey = `vehicle:safety_park_fired:${vehicleId}`;
              const alreadyFired = await redis.get(spKey);
              if (!alreadyFired) {
                const hasIgn = rawIgnition === true || finalIgnition === true;
                const movementType = (hasIgn && evalSpeed > 10)
                  ? `Engine ON & Moving at ${Math.round(evalSpeed)} km/h`
                  : (hasIgn ? 'Engine turned ON' : `Moving at ${Math.round(evalSpeed)} km/h`);

                alertsToTrigger.push({
                  type: 'safety_park',
                  speed: evalSpeed,
                  text: `🚨 THEFT ALARM: ${vehicle.name} (${vehicle.plate}) — ${movementType} while Safety Parking was ACTIVE! Check immediately!`,
                  deviceTime: new Date(currentDeviceTimeMs).toISOString()
                });
                await redis.set(spKey, '1', 'EX', 60); // Retrigger every 60s if condition persists
              }
            }
          }
        }

        // Check B: Trip started (Automated trip started notification removed as requested)
        // Only Manual Trips (Check G) will now trigger trip_started / trip_ended alerts.

        // Check C: Stoppage & Moving Tracking based on SPEED and PARKING
        // Track parking duration and trigger alert once when vehicle reaches configured parking duration (default 1 hr).
        // When vehicle resumes moving, fire moving alert reporting total duration parked.
        const stoppageStartKey = `vehicle:stoppage_start:${vehicleId}`;
        const stoppageAlertFiredKey = `vehicle:stoppage_fired:${vehicleId}`;
        const parkedStartKey = `vehicle:parked_start:${vehicleId}`;
        const parkAlertFiredKey = `vehicle:parking_alert_fired:${vehicleId}`;
        // FIX 2026-11-30: 15-second debounce for Moving alert (same pattern as Engine ON debounce).
        // A 1-2 packet ACC bounce (ignition glitch at low battery ~10.7V) must NEVER fire a Moving alert.
        // Ignition ON must be sustained for >=15 seconds before the parking state is cleared and alert fires.
        const movingPendingKey = `vehicle:moving_pending:${vehicleId}`;

        const isParkedState = (finalIgnition === false && evalSpeed <= 2);
        // FIX 2026-11-29: Ignition MUST be ON to trigger a Moving alert.
        // GPS satellite drift while parked (3-6 km/h) will NEVER fire a Moving alert when engine is OFF.
        const isConfirmedMoving = (finalIgnition === true && evalSpeed > 2);

        if (isParkedState) {
          // Vehicle is parked (ignition OFF + stationary) — clear any in-flight moving debounce
          await redis.del(movingPendingKey);

          // Track when vehicle entered parking (engine OFF & stationary)
          let parkedStart = await redis.get(parkedStartKey);
          if (!parkedStart) {
            const pTime = prevState?.parkedSince ? new Date(prevState.parkedSince).getTime() : currentDeviceTimeMs;
            await redis.set(parkedStartKey, pTime, 'EX', 604800); // 7 days max
            parkedStart = String(pTime);
          }

          const parkedStartMs = parseInt(parkedStart, 10);
          const parkingDurationMin = (currentDeviceTimeMs - parkedStartMs) / 60000;
          const parkDurationLimitMin = parseFloat(vehicle.metadata?.parkingDurationAlert || vehicle.metadata?.parkDurationAlert) || 60; // Default 1 hr (60 mins)

          if (parkingDurationMin >= parkDurationLimitMin) {
            const alreadyFired = await redis.get(parkAlertFiredKey);
            if (!alreadyFired) {
              const formatOpts = { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true };
              const startFmt = new Date(parkedStartMs).toLocaleTimeString('en-US', formatOpts);
              const durationText = parkingDurationMin >= 60
                ? `${Math.floor(parkingDurationMin / 60)} hr${parkingDurationMin >= 120 ? 's' : ''}${Math.round(parkingDurationMin % 60) > 0 ? ` ${Math.round(parkingDurationMin % 60)} mins` : ''}`
                : `${Math.round(parkingDurationMin)} mins`;

              alertsToTrigger.push({
                type: 'parking',
                text: `Parking Alert: ${vehicle.name} (${vehicle.plate}) has been parked since ${startFmt} (${durationText}).`,
                deviceTime: new Date(parkedStartMs).toISOString()
              });
              // Fire ONCE per parking session; suppress all further parking alerts until vehicle actually moves
              await redis.set(parkAlertFiredKey, '1', 'EX', 604800);
            }
          }
        } else if (isConfirmedMoving) {
          // Vehicle APPEARS to be moving (ignition ON + speed > 2 km/h).
          // Apply 15-second debounce: ignition must stay ON for >=15s before we treat it as a real departure.
          // This eliminates false alerts from momentary ACC bounce (1-2 packets at ~10.7V battery voltage).
          const existingPending = await redis.get(movingPendingKey);
          if (!existingPending) {
            // First packet with ignition ON — start the 15-second stability timer, do NOT clear parking yet
            await redis.set(movingPendingKey, String(currentDeviceTimeMs), 'EX', 60);
          } else {
            const pendingMs = parseInt(existingPending, 10);
            if (currentDeviceTimeMs - pendingMs >= 15000) {
              // Ignition has been ON for >=15 seconds — this is a genuine departure, fire the Moving alert
              await redis.del(movingPendingKey);

              const parkedStartStr = await redis.get(parkedStartKey);
              if (parkedStartStr) {
                const parkedStartMs = parseInt(parkedStartStr, 10);
                const durationMin = Math.round((currentDeviceTimeMs - parkedStartMs) / 60000);

                // Minimum 5 minutes of parking to avoid false moving alerts
                if (durationMin >= 5) {
                  const formatOpts = { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true };
                  const startFmt = new Date(parkedStartMs).toLocaleTimeString('en-US', formatOpts);
                  const endFmt = new Date(currentDeviceTimeMs).toLocaleTimeString('en-US', formatOpts);

                  const durationText = durationMin >= 60
                    ? `${Math.floor(durationMin / 60)} hr${durationMin >= 120 ? 's' : ''}${durationMin % 60 > 0 ? ` ${durationMin % 60} mins` : ''}`
                    : `${durationMin} mins`;

                  alertsToTrigger.push({
                    type: 'moving',
                    text: `Moving Alert: After ${durationText} of parking (from ${startFmt} to ${endFmt}), your vehicle ${vehicle.name} (${vehicle.plate}) has started moving.`,
                    deviceTime: new Date(currentDeviceTimeMs).toISOString()
                  });
                }
                // Clear parking state so the next parking session starts fresh
                await redis.del(parkedStartKey);
                await redis.del(parkAlertFiredKey);
              }

              // Clear generic stoppage tracking
              const stoppageStartStr = await redis.get(stoppageStartKey);
              if (stoppageStartStr) {
                await redis.del(stoppageStartKey);
                await redis.del(stoppageAlertFiredKey);
              }
            }
            // else: pending < 15s — ignition ON but not long enough yet; do nothing, wait for next packet
          }
        } else {
          // Not parked (stationary) and not confirmed moving — clear any stale moving debounce
          // This handles the case where ignition goes OFF before the 15s debounce completes (glitch resolved itself)
          await redis.del(movingPendingKey);

          if (evalSpeed <= 2) {
            // Idling or stopped with ignition ON
            const existingStart = await redis.get(stoppageStartKey);
            if (!existingStart) {
              await redis.set(stoppageStartKey, currentDeviceTimeMs, 'EX', 86400);
            }
          }
        }

        // Check D: Excessive idle (ignition ON, speed 0) using custom duration limit
        // Default threshold: 60 minutes (1 hr). Configurable by customer per vehicle metadata.
        if (finalIgnition === true && evalSpeed === 0) {
          const idleDurationLimitMin = parseFloat(vehicle.metadata?.idleDurationAlert) || 60; // Default 1 hr (60 mins)
          const idleKey = `vehicle:idle_start:${vehicleId}`;
          const alertFiredKey = `vehicle:idle_alert_fired:${vehicleId}`;

          let idleStart = await redis.get(idleKey);
          if (!idleStart || wasAsleep) {
            // If it was asleep, it wasn't actively idling. Reset the idle start time!
            await redis.set(idleKey, currentDeviceTimeMs, 'EX', 48 * 3600);
          } else {
            const idleStartMs = parseInt(idleStart, 10);
            const idleDurationMin = (currentDeviceTimeMs - idleStartMs) / 60000;
            if (idleDurationMin >= idleDurationLimitMin) {
              const alreadyFired = await redis.get(alertFiredKey);
              if (!alreadyFired) {
                const formatOpts = { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true };
                const startFmt = new Date(idleStartMs).toLocaleTimeString('en-US', formatOpts);
                const durationText = idleDurationMin >= 60
                  ? `${Math.floor(idleDurationMin / 60)} hr${idleDurationMin >= 120 ? 's' : ''}${Math.round(idleDurationMin % 60) > 0 ? ` ${Math.round(idleDurationMin % 60)} mins` : ''}`
                  : `${Math.round(idleDurationMin)} mins`;

                alertsToTrigger.push({
                  type: 'excessive_idle',
                  text: `Idling Alert: ${vehicle.name} (${vehicle.plate}) has been idling since ${startFmt} (${durationText}).`,
                  deviceTime: new Date(idleStartMs).toISOString()
                });
                await redis.set(alertFiredKey, '1', 'EX', 86400); // Lock until vehicle stops idling
              }
            }
          }
        } else {
          await redis.del(`vehicle:idle_start:${vehicleId}`);
          await redis.del(`vehicle:idle_alert_fired:${vehicleId}`);
        }

        // Check F: Overspeeding
        // Trigger alert ONCE when speed exceeds limit.
        // Suppress any further overspeed alerts for that vehicle for 1 hour (3600s cooldown).
        const speedLimit = parseFloat(vehicle.metadata?.overSpeedLimit) || 80;
        const overspeed1HrCooldownKey = `vehicle:overspeed_cooldown_1hr:${vehicleId}`;

        if (evalSpeed > speedLimit) {
          const alreadyInCooldown = await redis.get(overspeed1HrCooldownKey);
          if (!alreadyInCooldown) {
            const formatOpts = { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true };
            const startFmt = new Date(currentDeviceTimeMs).toLocaleTimeString('en-US', formatOpts);
            alertsToTrigger.push({
              type: 'overspeed',
              speed: evalSpeed,
              text: `Overspeed Alert: ${vehicle.name} (${vehicle.plate}) exceeded speed limit at ${Math.round(evalSpeed)} km/h (speed limit: ${speedLimit} km/h) at ${startFmt}.`,
              deviceTime: new Date(currentDeviceTimeMs).toISOString()
            });
            // 1-hour cooldown: no more overspeed alerts for this vehicle for up to 1 hour
            await redis.set(overspeed1HrCooldownKey, '1', 'EX', 3600);
          }
        }

        // Check E: Geofence checks with Anti-Jitter Hysteresis Buffer
        if (evalLat != null && evalLng != null) {
          try {
            const geofences = await GeofenceModel.findGeofencesForVehicle(vehicleId);
            for (const geofence of geofences) {
              if (geofence.is_active === false) continue;

              const geoStateKey = `vehicle:geofence:${geofence.id}:${vehicleId}`;
              const wasInsideRaw = await redis.get(geoStateKey);
              const wasInside = wasInsideRaw === 'inside';

              let isInsideNow = false;

              if (geofence.type === 'circle') {
                const dist = getHaversineDistance(evalLat, evalLng, parseFloat(geofence.center_lat), parseFloat(geofence.center_lng));
                const radius = parseFloat(geofence.radius);
                // Hysteresis buffer: 25 meters or 5% of radius (whichever is larger)
                // Prevents GPS drift near boundary from rapid entry/exit flapping
                const exitBufferMeters = Math.max(25, radius * 0.05);

                if (wasInside) {
                  // To exit: vehicle must strictly exceed radius + buffer
                  isInsideNow = dist <= (radius + exitBufferMeters);
                } else {
                  // To enter: vehicle must be within radius
                  isInsideNow = dist <= radius;
                }
              } else if (geofence.type === 'polygon' && Array.isArray(geofence.coordinates) && geofence.coordinates.length >= 3) {
                const insideStrict = isPointInPolygon(evalLat, evalLng, geofence.coordinates);
                if (wasInside) {
                  // If stationary near border, don't flap outside on GPS jitter
                  isInsideNow = insideStrict || (evalSpeed < 2);
                } else {
                  isInsideNow = insideStrict;
                }
              }

              // Initial boot latching: If no prior state existed in Redis,
              // latch current state without firing a false arrival alert.
              if (wasInsideRaw === null) {
                await redis.set(geoStateKey, isInsideNow ? 'inside' : 'outside', 'EX', 86400 * 7);
                continue;
              }

              if (isInsideNow && !wasInside) {
                if (geofence.alert_on_enter !== false) {
                  alertsToTrigger.push({ type: 'geofence', text: `Geofence In Alert: Entered geofence "${geofence.name}".` });
                }
                await redis.set(geoStateKey, 'inside', 'EX', 86400 * 7);
              } else if (!isInsideNow && wasInside) {
                if (geofence.alert_on_exit !== false) {
                  alertsToTrigger.push({ type: 'geofence', text: `Geofence Out Alert: Exited geofence "${geofence.name}".` });
                }
                await redis.set(geoStateKey, 'outside', 'EX', 86400 * 7);
              }
            }
          } catch (geoErr) {
            console.error('[SUBSCRIBER] Geofence calculation error:', geoErr.message);
          }
        }

        // Check G: Route deviation, Trip Started, Trip Ended
        // Only runs if the vehicle has an active route assigned.
        try {
          const assignedRoute = await RouteModel.findRouteForVehicle(vehicleId);
          if (assignedRoute && Array.isArray(assignedRoute.coordinates) && assignedRoute.coordinates.length >= 2) {
            const tripKey = `vehicle:on_trip:${vehicleId}`;
            const currentTripRouteId = await redis.get(tripKey);

            // ── Trip Started: ignition ON, moving, not already on a tracked trip ──
            if (finalIgnition === true && evalSpeed > 0 && !currentTripRouteId) {
              alertsToTrigger.push({
                type: 'trip_started',
                text: `Trip Started: Vehicle has started a trip on route "${assignedRoute.name}".`
              });
              await redis.set(tripKey, String(assignedRoute.id), 'EX', 86400); // 24h max trip
            }

            // ── Trip Ended: ignition OFF and was on a trip ──
            if (finalIgnition === false && currentTripRouteId) {
              alertsToTrigger.push({
                type: 'trip_ended',
                text: `Trip Ended: Vehicle has completed/stopped the trip on route "${assignedRoute.name}".`
              });
              await redis.del(tripKey);
              await redis.del(`vehicle:route_deviation_fired:${vehicleId}`);
            }

            // ── Route Deviation: moving on a trip but off-route ──
            if (currentTripRouteId && evalLat != null && evalLng != null && evalSpeed > 0) {
              const distanceFromRoute = getMinDistanceToRoute(evalLat, evalLng, assignedRoute.coordinates);
              const toleranceMeters = parseFloat(assignedRoute.tolerance) || 100;

              if (distanceFromRoute > toleranceMeters) {
                // Debounce: only fire once every 10 minutes so we don't spam the user
                const deviationFiredKey = `vehicle:route_deviation_fired:${vehicleId}`;
                const alreadyFired = await redis.get(deviationFiredKey);
                if (!alreadyFired) {
                  alertsToTrigger.push({
                    type: 'route_deviation',
                    text: `Route Deviation Alert: Vehicle has deviated ${Math.round(distanceFromRoute)}m from route "${assignedRoute.name}" (allowed: ${toleranceMeters}m).`
                  });
                  await redis.set(deviationFiredKey, '1', 'EX', 600); // Lock for 10 mins
                }
              }
            }
          }
        } catch (routeErr) {
          console.error('[SUBSCRIBER] Route deviation check error:', routeErr.message);
        }

        // Publish all triggered alerts to Redis
        for (const triggered of alertsToTrigger) {
          const alertPayload = {
            imei,
            alertType: triggered.type,
            alertText: triggered.text,
            speed: triggered.speed,
            lat: evalLat,
            lng: evalLng,
            deviceTime: triggered.deviceTime || deviceTime || new Date().toISOString()
          };
          await redis.publish('alerts', JSON.stringify(alertPayload));
        }
      }

      // 7. Emit real-time events over Socket.io (only for live packets)
      if (isLive) {
        let displayedOdometer = finalOdometer;
        const baseline = parseFloat(vehicle.metadata?.odometerReading) || 0;
        let snapshot = parseFloat(vehicle.metadata?.odometerSnapshot) || 0;
        if (baseline > 0) {
          // If a baseline is configured but no initial snapshot exists, take this initial hardware reading as snapshot
          if (snapshot === 0 && finalOdometer != null && finalOdometer > 0) {
            snapshot = finalOdometer;
            db.query(
              `UPDATE vehicles 
               SET metadata = jsonb_set(COALESCE(metadata, '{}'::jsonb), '{odometerSnapshot}', $1::jsonb) 
               WHERE id = $2`,
              [JSON.stringify(String(finalOdometer)), vehicleId]
            ).catch(err => console.error(`[SUBSCRIBER] Failed to auto-persist odometerSnapshot for vehicle ${vehicleId}:`, err.message));

            if (imei) {
              redis.del(`vehicle:imei:${imei}`).catch(() => {});
            }
            if (!vehicle.metadata) vehicle.metadata = {};
            vehicle.metadata.odometerSnapshot = String(finalOdometer);
          }
          displayedOdometer = baseline + Math.max(0, (finalOdometer || 0) - snapshot);
        } else if ((displayedOdometer == null || displayedOdometer <= 0) && (todayDistanceKm || 0) > 0) {
          displayedOdometer = todayDistanceKm;
        }

        const emitLat = hasValidGps ? lat : (prevState ? prevState.lat : null);
        const emitLng = hasValidGps ? lng : (prevState ? prevState.lng : null);

        const fuelPercentage = (vehicleTankCapacity && vehicleTankCapacity > 0 && liveFilteredFuel != null)
          ? Math.max(0, Math.min(100, Math.round((liveFilteredFuel / vehicleTankCapacity) * 1000) / 10))
          : null;

        const serverTimeIso = new Date().toISOString();
        const payload = {
          vehicleId, imei, name: vehicle.name, plate: vehicle.plate,
          lat: emitLat, lng: emitLng, speed, direction,
          fuel: (liveFilteredFuel !== undefined && liveFilteredFuel !== null) ? liveFilteredFuel : finalFuelLiters,
          current_fuel: (liveFilteredFuel !== undefined && liveFilteredFuel !== null) ? liveFilteredFuel : finalFuelLiters,
          rawFuel: fuel,
          raw_fuel: finalFuelLiters,
          tank_capacity: vehicleTankCapacity,
          fuel_percentage: fuelPercentage,
          tanks: data.tanksTelemetry || null,
          ignition: finalIgnition, voltage,
          status: currentStatusKey,
          statusKey: currentStatusKey,
          isMoving: currentStatusKey === 'moving',
          is_moving: currentStatusKey === 'moving',
          motion_status: currentStatusKey === 'moving' ? 'Moving' : (currentStatusKey === 'idle' ? 'Idle' : 'Parked'),
          motionStatus: currentStatusKey === 'moving' ? 'Moving' : (currentStatusKey === 'idle' ? 'Idle' : 'Parked'),
          engine_status: finalIgnition ? (evalSpeedForStatus > 5 ? 'ON (Moving)' : 'ON (Idle)') : 'OFF',
          engineStatus: finalIgnition ? (evalSpeedForStatus > 5 ? 'ON (Moving)' : 'ON (Idle)') : 'OFF',
          odometer: displayedOdometer,
          satellites, gsmSignal, battery, deviceTime, serverTime: serverTimeIso, last_seen: serverTimeIso, isOnline: true,
          // today_distance included so the mobile app can display live covered distance
          today_distance: todayDistanceKm ?? 0,
          rpm: resolvedRpm,
          temperature: data.temperature !== undefined && data.temperature !== null ? data.temperature : (data.obd?.coolantTempCelsius !== undefined ? data.obd.coolantTempCelsius : (prevState && prevState.temperature !== undefined ? prevState.temperature : null)),
          coolant_temp: data.coolantTemp !== undefined && data.coolantTemp !== null ? data.coolantTemp : (data.obd?.coolantTempCelsius !== undefined ? data.obd.coolantTempCelsius : null),
          throttle: data.throttle !== undefined && data.throttle !== null ? data.throttle : (data.obd?.throttlePercent !== undefined ? data.obd.throttlePercent : null),
          obd: data.obd || (prevState && prevState.obd) || null,
          // statusSince: the exact timestamp when the vehicle entered its current status
          // (Moving/Idle/Parked). Flutter uses this to show accurate duration like
          // "Moving Since 10:25 AM (3h 15m)" instead of resetting to now() every packet.
          statusSince
        };
        io.to(`vehicle:${vehicleId}`).emit('location:update', payload);
        if (!isVehicleLicenseExpired(vehicle)) {
          io.to(`customer:vehicle:${vehicleId}`).emit('location:update', payload);
        }
        io.to(`org:${orgId}`).emit('fleet:update', payload);

        // 8. Webhook push (Civil Supply / third-party clients)
        // Fire-and-forget: NEVER awaited, NEVER blocks this pipeline.
        // webhookService internally catches all errors — safe in production.
        if (hasValidGps) {
          webhookService.dispatch(vehicle, {
            lat, lng, speed, direction, voltage, battery, satellites,
            ignition: finalIgnition, deviceTime
          });
          sclenPushService.pushToCoromandel(vehicle, {
            lat, lng, deviceTime
          });
          // Mines Department Push (Fire-and-forget, zero DB queries, O(1) memory lookup)
          minesPushService.pushToMines(vehicle, {
            lat, lng, speed, direction, voltage, battery, satellites,
            odometer: finalOdometer, fuel: finalFuelLiters,
            ignition: finalIgnition, deviceTime, isLive,
            packetType: data.packetType, rawHex: data.rawHex,
            gsmSignal
          });
        }
      }

    } catch (err) {
      console.error('[SUBSCRIBER] Error processing location packet:', err.message);
    }
  };

  const channels = options.channels
    || (process.env.LOCATION_CHANNELS ? process.env.LOCATION_CHANNELS.split(',').map(s => s.trim()).filter(Boolean) : null)
    || ['tracking', 'raw_logs'];
  stopIngest = await ingestStream.attach({
    subscriber,
    channels,
    handler: handleMessage,
    name: options.name || 'location'
  });
  if (!gpsRetryTimer) { gpsRetryTimer = setInterval(drainGpsRetry, 10000); if (gpsRetryTimer.unref) gpsRetryTimer.unref(); }
}

/**
 * Stop subscriber — flush any pending batch before closing
 */
async function stop() {
  if (stopIngest) { await stopIngest(); stopIngest = null; }
  if (subscriber) {
    await subscriber.quit();
    subscriber = null;
  }
}

module.exports = { start, stop };
