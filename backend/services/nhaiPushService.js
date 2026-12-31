// ============================================================
// NHAI ERS (CAD-Based Emergency Response System) PUSH SERVICE
// Pushes live GPS telemetry for vehicles in the "Toll Vehicles"
// group (excluding license-expired vehicles) to NHAI's REST API.
//
// ZERO-OVERHEAD DESIGN:
//  - No DB queries or timers started on require() — explicit start().
//  - O(1) in-memory Set of vehicle IDs/IMEIs refreshed every 2 min
//    with an in-flight mutex (zero queries on hot GPS packet loop).
//  - Bounded LRUCache instances (max 5000) prevent unbounded RAM growth.
//  - Native https.request + keepAlive agent (max 5 TLS sockets),
//    MAX_INFLIGHT=10 cap, 4s timeout, and 60s circuit breaker.
//  - Redis status writes deduplicated (status change or >= 60s).
// ============================================================

'use strict';

const http = require('http');
const https = require('https');
const { LRUCache } = require('lru-cache');
const { isVehicleLicenseExpired: defaultIsExpired } = require('../utils/licenseExpiry');

const CACHE_SYNC_INTERVAL_MS = 2 * 60 * 1000; // 2 minutes
const UNMAPPED_COOLDOWN_MS = 15 * 60 * 1000;  // 15 minutes backoff for 401/403/unmapped IMEIs
const STATUS_REDIS_MIN_INTERVAL_MS = 60 * 1000; // Write Redis status at most once/min unless state flips
const REQUEST_TIMEOUT_MS = 4000;
const MAX_RESPONSE_BYTES = 1024;
const MAX_INFLIGHT = 10;
const CIRCUIT_FAILURE_THRESHOLD = 10;
const CIRCUIT_OPEN_MS = 60 * 1000;

/**
 * Formats a UTC Date/timestamp into IST "yyyy-MM-dd HH:mm:ss" required by NHAI.
 * Clamps timestamps >2m in the future or >24h in the past to server now.
 */
function formatNhaiDate(utcDate, nowMs = Date.now()) {
  let d = utcDate ? new Date(utcDate) : new Date(nowMs);
  if (Number.isNaN(d.getTime())) {
    d = new Date(nowMs);
  }

  if (d.getTime() > nowMs + 120000) {
    d = new Date(nowMs);
  } else if (d.getTime() < nowMs - 24 * 3600 * 1000) {
    d = new Date(nowMs);
  }

  const ist = new Date(d.getTime() + 5.5 * 60 * 60 * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return `${ist.getUTCFullYear()}-${pad(ist.getUTCMonth() + 1)}-${pad(ist.getUTCDate())} ` +
    `${pad(ist.getUTCHours())}:${pad(ist.getUTCMinutes())}:${pad(ist.getUTCSeconds())}`;
}

/**
 * Normalizes a numeric telemetry field with a safe finite float fallback.
 */
function toSafeFloat(val, fallback = 0) {
  if (val === null || val === undefined || val === '') return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? Number(n.toFixed(2)) : fallback;
}

/**
 * Builds the 12-field JSON payload matching NHAI ERS SOP Section 5.3.
 */
function buildNhaiPayload(vehicle, point, options = {}) {
  const offValue = options.offValue || 'Of';
  const imei = String(vehicle.imei || point.imei || '').trim();
  const rawVehicleNo = vehicle.plate || vehicle.name || imei;
  const vehicleNo = String(rawVehicleNo).replace(/\s+/g, '').toUpperCase() || imei;

  const latNum = Number(point.lat);
  const lngNum = Number(point.lng);

  const isPowerCut = point.powerCut === true ||
    (point.voltage !== null && point.voltage !== undefined && Number(point.voltage) < 5.0);

  const isIgnitionOn = point.ignition === true ||
    point.ignition === 'true' ||
    point.ignition === 1;

  const battVolt = (point.voltage !== null && point.voltage !== undefined && Number.isFinite(Number(point.voltage)))
    ? toSafeFloat(point.voltage, 0)
    : toSafeFloat(point.battery, 0);

  return {
    ImeiNo: imei,
    VehicleNo: vehicleNo,
    Speed: toSafeFloat(point.speed, 0),
    IPower: isPowerCut ? offValue : 'On',
    IIgnition: isIgnitionOn ? 'On' : offValue,
    IBatteryVolt: battVolt,
    Odo: toSafeFloat(point.odometer, 0),
    IsLive: point.isLive !== false,
    Altitude: toSafeFloat(point.altitude, 0),
    DateAndTime: formatNhaiDate(point.deviceTime, options.nowMs),
    Lat: String(latNum),
    Lng: String(lngNum),
  };
}

/**
 * Evaluates whether the NHAI response indicates acceptance.
 * Spec states `Response:{true}` (ASP.NET backends may return `true`, `{true}`, or `{status:true}`).
 */
function isNhaiAccepted(statusCode, rawBody) {
  if (statusCode < 200 || statusCode >= 300) return false;
  const trimmed = String(rawBody || '').trim();
  if (!trimmed) return true;
  if (/^\{?\s*true\s*\}?$/i.test(trimmed)) return true;
  if (/^\{?\s*false\s*\}?$/i.test(trimmed)) return false;
  try {
    const parsed = JSON.parse(trimmed);
    if (typeof parsed === 'boolean') return parsed;
    if (parsed && typeof parsed === 'object') {
      if (parsed.status === false || parsed.success === false || parsed.Status === false) return false;
      if (parsed.status === true || parsed.success === true || parsed.Status === true) return true;
    }
  } catch (_) {
    // Non-JSON 2xx string — treat as accepted unless explicit failure wording
    if (/fail|error|invalid|unauthorized|unmapped/i.test(trimmed)) return false;
  }
  return true;
}

/**
 * Default native HTTP/HTTPS POST helper with bounded response read and keepAlive agent.
 */
function createHttpPoster(parsedUrl) {
  const isHttps = parsedUrl.protocol === 'https:';
  const lib = isHttps ? https : http;
  const AgentCtor = isHttps ? https.Agent : http.Agent;
  const agent = new AgentCtor({
    keepAlive: true,
    maxSockets: 5,
    maxFreeSockets: 2,
    timeout: 5000,
  });

  const post = (bodyStr, authHeader) => new Promise((resolve, reject) => {
    const bodyBuf = Buffer.from(bodyStr, 'utf8');
    const req = lib.request({
      hostname: parsedUrl.hostname,
      port: parsedUrl.port || (isHttps ? 443 : 80),
      path: `${parsedUrl.pathname}${parsedUrl.search}`,
      method: 'POST',
      agent,
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json, text/plain, */*',
        'Authorization': authHeader,
        'Content-Length': bodyBuf.length,
        'User-Agent': 'FuelTracks-NHAI-Push/1.0',
      },
    }, (res) => {
      let body = '';
      res.on('data', (chunk) => {
        if (body.length < MAX_RESPONSE_BYTES) {
          body += chunk.toString('utf8', 0, MAX_RESPONSE_BYTES - body.length);
        }
      });
      res.on('end', () => {
        resolve({ statusCode: res.statusCode || 0, body });
      });
    });

    req.setTimeout(REQUEST_TIMEOUT_MS, () => {
      const err = new Error(`NHAI request timed out after ${REQUEST_TIMEOUT_MS}ms`);
      err.code = 'ETIMEDOUT';
      req.destroy(err);
    });
    req.on('error', reject);
    req.write(bodyBuf);
    req.end();
  });

  const destroy = () => agent.destroy();
  return { post, destroy };
}

/**
 * Factory creating an isolated NHAI push service instance (clean for tests and production).
 */
function createNhaiPushService(deps = {}) {
  const getDb = () => deps.db || require('../config/db');
  const getRedis = () => (deps.redis !== undefined ? deps.redis : require('../config/redis').redis);
  const envCfg = deps.env || require('../config/env');
  const isExpiredFn = deps.isVehicleLicenseExpired || defaultIsExpired;
  const nowFn = deps.now || (() => Date.now());

  const enabled = Boolean(envCfg.NHAI_PUSH_ENABLED);
  const endpointStr = envCfg.NHAI_ENDPOINT || 'https://api.nhaiers.com/api/GPS/SaveGpsData';
  const user = envCfg.NHAI_USER || '';
  const password = envCfg.NHAI_PASSWORD || '';
  const groupNameNormalized = (envCfg.NHAI_GROUP_NAME || 'tollvehicles').toLowerCase().replace(/[^a-z0-9]/g, '');
  const orgIdFilter = envCfg.NHAI_ORG_ID ? String(envCfg.NHAI_ORG_ID).trim() : '';
  const throttleMs = Math.max(1000, Number(envCfg.NHAI_THROTTLE_MS) || 15000);
  const offValue = envCfg.NHAI_OFF_VALUE || 'Of';
  const skipExpired = envCfg.NHAI_SKIP_EXPIRED !== false;

  const authHeader = (user && password)
    ? `Basic ${Buffer.from(`${user}:${password}`, 'utf8').toString('base64')}`
    : '';

  let parsedUrl = null;
  let poster = null;
  if (deps.httpPost) {
    poster = { post: deps.httpPost, destroy: () => {} };
  } else if (enabled && authHeader) {
    try {
      parsedUrl = new URL(endpointStr);
      poster = createHttpPoster(parsedUrl);
    } catch (err) {
      console.error('[NHAI PUSH] Invalid NHAI_ENDPOINT URL:', err.message);
    }
  }

  // O(1) membership set containing vehicle IDs and IMEIs in the Toll Vehicles group
  let nhaiVehicleSet = new Set();
  let syncTimer = null;
  let refreshPromise = null;

  // Bounded LRU caches — zero risk of unbounded memory growth
  const lastPushCache = new LRUCache({ max: 5000 });
  const unmappedCooldowns = new LRUCache({ max: 5000 });
  const statusWriteCache = new LRUCache({ max: 5000 });

  // Concurrency + circuit breaker state
  let inFlight = 0;
  let consecutiveFailures = 0;
  let circuitOpenUntil = 0;

  async function refreshNhaiVehicles() {
    if (!enabled) return nhaiVehicleSet;
    if (refreshPromise) return refreshPromise;

    refreshPromise = (async () => {
      try {
        const params = [groupNameNormalized];
        let sql = `
          SELECT DISTINCT v.id, v.imei
          FROM vehicles v
          JOIN vehicle_groups vg ON v.id = vg.vehicle_id
          JOIN groups g ON g.id = vg.group_id
          WHERE REGEXP_REPLACE(LOWER(g.name), '[^a-z0-9]', '', 'g') = $1
            AND v.is_active = TRUE
        `;
        if (orgIdFilter) {
          params.push(orgIdFilter);
          sql += ` AND g.org_id = $2`;
        }

        const result = await getDb().query(sql, params);
        const nextSet = new Set();
        for (const row of result.rows || []) {
          if (row.id) nextSet.add(row.id);
          if (row.imei) nextSet.add(String(row.imei).trim());
        }
        nhaiVehicleSet = nextSet;
      } catch (err) {
        console.error('[NHAI PUSH] Error refreshing Toll Vehicles cache:', err.message);
      } finally {
        refreshPromise = null;
      }
      return nhaiVehicleSet;
    })();

    return refreshPromise;
  }

  function start() {
    if (!enabled) return;
    if (!authHeader) {
      console.warn('[NHAI PUSH] NHAI_PUSH_ENABLED=true but NHAI_USER/NHAI_PASSWORD missing — push paused');
      return;
    }
    if (!syncTimer) {
      refreshNhaiVehicles();
      syncTimer = setInterval(refreshNhaiVehicles, CACHE_SYNC_INTERVAL_MS);
      if (syncTimer.unref) syncTimer.unref();
    }
  }

  function stop() {
    if (syncTimer) {
      clearInterval(syncTimer);
      syncTimer = null;
    }
    if (poster && poster.destroy) {
      poster.destroy();
    }
  }

  function recordPushStatus(imei, status, code, message) {
    const redis = getRedis();
    if (!redis || !imei) return;
    const now = nowFn();
    const prev = statusWriteCache.get(imei);
    if (prev && prev.status === status && (now - prev.writtenAt) < STATUS_REDIS_MIN_INTERVAL_MS) {
      return;
    }
    statusWriteCache.set(imei, { status, writtenAt: now });
    redis.set(`api_push_status:${imei}`, JSON.stringify({
      target: 'NHAI ERS',
      status,
      code,
      message,
      timestamp: now,
    }), 'EX', 86400).catch(() => {});
  }

  async function pushToNhai(vehicle, point) {
    try {
      if (!enabled || !authHeader || !poster || !vehicle || !point) return false;

      // Ensure background sync timer is running if pushToNhai is called directly
      if (!syncTimer && !deps.disableAutoTimer) {
        start();
      }

      const imei = String(vehicle.imei || point.imei || '').trim();
      if (!imei) return false;

      // 1. O(1) memory group check
      const isTarget = nhaiVehicleSet.has(vehicle.id) || nhaiVehicleSet.has(imei);
      if (!isTarget) return false;

      // 2. Skip license-expired vehicles
      if (skipExpired && isExpiredFn(vehicle)) {
        return false;
      }

      // 3. Coordinate validity gate
      const lat = Number(point.lat);
      const lng = Number(point.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) {
        return false;
      }

      const now = nowFn();

      // 4. Unmapped / auth backoff gate
      const cooldownUntil = unmappedCooldowns.get(imei) || 0;
      if (now < cooldownUntil) return false;

      // 5. Per-vehicle throttle gate
      const throttleKey = vehicle.id || imei;
      const lastPushedAt = lastPushCache.get(throttleKey) || 0;
      if (lastPushedAt && (now - lastPushedAt) < throttleMs) return false;

      // 6. Circuit breaker & concurrency gate
      if (now < circuitOpenUntil) return false;
      if (inFlight >= MAX_INFLIGHT) return false;

      lastPushCache.set(throttleKey, now);
      const payload = buildNhaiPayload(vehicle, point, { offValue, nowMs: now });
      const bodyStr = JSON.stringify(payload);

      inFlight++;
      try {
        const res = await poster.post(bodyStr, authHeader);
        if (isNhaiAccepted(res.statusCode, res.body)) {
          consecutiveFailures = 0;
          circuitOpenUntil = 0;
          recordPushStatus(imei, 'SUCCESS', res.statusCode, `${res.statusCode} OK`);
          return true;
        }

        const snippet = String(res.body || '').slice(0, 200);
        if (res.statusCode === 401 || res.statusCode === 403 || /unmapped|not\s*found|invalid\s*imei|not\s*registered/i.test(snippet)) {
          unmappedCooldowns.set(imei, nowFn() + UNMAPPED_COOLDOWN_MS);
          const msg = res.statusCode === 401 || res.statusCode === 403
            ? `Auth Failed (${res.statusCode})`
            : 'Not Mapped on NHAI Portal';
          recordPushStatus(imei, res.statusCode === 401 || res.statusCode === 403 ? 'FAILED' : 'UNMAPPED', res.statusCode, msg);
        } else {
          if (res.statusCode >= 500 || res.statusCode === 0) {
            consecutiveFailures++;
            if (consecutiveFailures >= CIRCUIT_FAILURE_THRESHOLD) {
              circuitOpenUntil = nowFn() + CIRCUIT_OPEN_MS;
              console.warn(`[NHAI PUSH] Circuit breaker opened for ${CIRCUIT_OPEN_MS / 1000}s after ${consecutiveFailures} failures`);
            }
          }
          recordPushStatus(imei, 'FAILED', res.statusCode || 502, `Rejected (${res.statusCode})`);
        }
        return false;
      } catch (err) {
        consecutiveFailures++;
        if (consecutiveFailures >= CIRCUIT_FAILURE_THRESHOLD) {
          circuitOpenUntil = nowFn() + CIRCUIT_OPEN_MS;
          console.warn(`[NHAI PUSH] Circuit breaker opened for ${CIRCUIT_OPEN_MS / 1000}s (${err.message})`);
        }
        const code = err.code === 'ETIMEDOUT' ? 504 : 502;
        recordPushStatus(imei, 'FAILED', code, code === 504 ? 'Failed (504 Timeout)' : `Failed (${err.message})`);
        return false;
      } finally {
        inFlight = Math.max(0, inFlight - 1);
      }
    } catch (err) {
      console.error('[NHAI PUSH] Unexpected error:', err.message);
      return false;
    }
  }

  return {
    start,
    stop,
    pushToNhai,
    refreshNhaiVehicles,
    getStats: () => ({
      enabled,
      cachedVehicleCount: nhaiVehicleSet.size,
      inFlight,
      consecutiveFailures,
      circuitOpenUntil,
    }),
  };
}

let defaultInstance = null;
function getDefaultInstance() {
  if (!defaultInstance) {
    defaultInstance = createNhaiPushService();
  }
  return defaultInstance;
}

module.exports = {
  start: () => getDefaultInstance().start(),
  stop: () => (defaultInstance ? defaultInstance.stop() : undefined),
  pushToNhai: (vehicle, point) => getDefaultInstance().pushToNhai(vehicle, point),
  refreshNhaiVehicles: () => getDefaultInstance().refreshNhaiVehicles(),
  getStats: () => getDefaultInstance().getStats(),
  createNhaiPushService,
  buildNhaiPayload,
  formatNhaiDate,
  isNhaiAccepted,
};
