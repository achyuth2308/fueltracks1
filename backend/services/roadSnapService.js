/**
 * Road snapping for GPS gaps.
 *
 * Given pairs of points (a -> b) where the device sent no packets in between, return the road path between them
 * so the trail follows the road instead of drawing a straight chord.
 *
 * - Uses OSRM `route` (set OSRM_URL to a self-hosted server later; default is the public demo server, which is
 *   only for light use - so everything is cached and requests are serialised and rate limited).
 * - Results are cached in Redis (30 days for success, 1 hour for "no usable road path").
 * - A path is only accepted if it is plausible: not much longer than the straight distance and starting/ending
 *   close to the given points. Otherwise null is returned and the client keeps the straight line.
 * - Circuit breaker: after repeated failures the service pauses for a couple of minutes (never blocks the API).
 */
const { redis } = require('../config/redis');

const OSRM_URL = (process.env.OSRM_URL || 'https://router.project-osrm.org').replace(/\/+$/, '');
const TIMEOUT_MS = parseInt(process.env.OSRM_TIMEOUT_MS || '4000', 10);
const SPACING_MS = parseInt(process.env.OSRM_SPACING_MS || '300', 10);
const MAX_GAPS_PER_REQUEST = 40;
const MAX_GAP_KM = 8;
const MIN_GAP_KM = 0.12;
const OK_TTL = 7 * 24 * 3600;   // short TTL: Redis here has no maxmemory cap, keep the cache small
const NO_TTL = 3600;

let failures = 0;
let pausedUntil = 0;
let chain = Promise.resolve(); // serialises upstream calls
let lastCallAt = 0;

const r5 = (n) => Math.round(Number(n) * 1e5) / 1e5;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function pathLengthKm(path) {
  let d = 0;
  for (let i = 1; i < path.length; i++) d += haversineKm(path[i - 1][0], path[i - 1][1], path[i][0], path[i][1]);
  return d;
}

// Initial compass bearing a -> b in degrees (0-359)
function bearingDeg(a, b) {
  const toR = (d) => (d * Math.PI) / 180;
  const y = Math.sin(toR(b[1] - a[1])) * Math.cos(toR(b[0]));
  const x = Math.cos(toR(a[0])) * Math.sin(toR(b[0])) - Math.sin(toR(a[0])) * Math.cos(toR(b[0])) * Math.cos(toR(b[1] - a[1]));
  return Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360);
}

// Largest distance (km) of any path point from the straight chord a-b (local flat approximation)
function maxDeviationKm(a, b, path) {
  const kx = 111.32 * Math.cos((a[0] * Math.PI) / 180); const ky = 110.57;
  const bx = (b[1] - a[1]) * kx; const by = (b[0] - a[0]) * ky;
  const len2 = bx * bx + by * by || 1e-9;
  let max = 0;
  for (const p of path) {
    const px = (p[1] - a[1]) * kx; const py = (p[0] - a[0]) * ky;
    const t = Math.max(0, Math.min(1, (px * bx + py * by) / len2));
    const d = Math.hypot(px - t * bx, py - t * by);
    if (d > max) max = d;
  }
  return max;
}

function validPoint(p) {
  return Array.isArray(p) && p.length === 2 && Number.isFinite(+p[0]) && Number.isFinite(+p[1]) &&
    +p[0] > 6 && +p[0] < 38 && +p[1] > 65 && +p[1] < 100;
}

async function fetchOsrm(a, b) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    // Force both ends onto a road driving in the direction of travel (stops it picking a parallel/other road),
    // and only snap to roads within 40 m of the real GPS point.
    const brg = bearingDeg(a, b);
    const url = `${OSRM_URL}/route/v1/driving/${a[1]},${a[0]};${b[1]},${b[0]}?overview=full&geometries=geojson&alternatives=false&steps=false&radiuses=40;40&bearings=${brg},70;${brg},70`;
    const res = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': 'fueltracks-road-snap/1.0' } });
    if (!res.ok) throw new Error(`OSRM HTTP ${res.status}`);
    const json = await res.json();
    if (json.code !== 'Ok' || !json.routes || !json.routes[0]) return null;
    // round to 5 decimals (~1 m) and drop points closer than ~8 m to keep the cached value small
    const pts = [];
    for (const [lng, lat] of json.routes[0].geometry.coordinates) {
      const p = [r5(lat), r5(lng)];
      const last = pts[pts.length - 1];
      if (!last || haversineKm(last[0], last[1], p[0], p[1]) >= 0.008) pts.push(p);
    }
    const end = json.routes[0].geometry.coordinates[json.routes[0].geometry.coordinates.length - 1];
    if (pts.length) pts[pts.length - 1] = [r5(end[1]), r5(end[0])];
    return pts;
  } finally {
    clearTimeout(timer);
  }
}

function acceptable(a, b, path) {
  if (!path || path.length < 2) return false;
  const straight = haversineKm(a[0], a[1], b[0], b[1]);
  const len = pathLengthKm(path);
  if (len > Math.max(straight * 1.5, straight + 0.25)) return false;           // detour: probably a different road
  const s = haversineKm(a[0], a[1], path[0][0], path[0][1]);
  const e = haversineKm(b[0], b[1], path[path.length - 1][0], path[path.length - 1][1]);
  if (s > 0.06 || e > 0.06) return false;                                      // snapped too far from the real point
  // a real road between two nearby points stays close to the straight line; a big bulge = a different road
  if (maxDeviationKm(a, b, path) > Math.max(0.08, straight * 0.12)) return false;
  return true;
}

async function snapOne(a, b) {
  const key = `snap:v2:${r5(a[0])},${r5(a[1])}:${r5(b[0])},${r5(b[1])}`;
  try {
    const cached = await redis.get(key);
    if (cached) { const v = JSON.parse(cached); return v.path || null; }
  } catch (_) { /* cache miss */ }

  if (Date.now() < pausedUntil) return null;

  // serialise + rate-limit upstream calls
  const job = chain.then(async () => {
    const wait = lastCallAt + SPACING_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastCallAt = Date.now();
    try {
      const path = await fetchOsrm(a, b);
      failures = 0;
      const ok = acceptable(a, b, path);
      try { await redis.set(key, JSON.stringify({ path: ok ? path : null }), 'EX', ok ? OK_TTL : NO_TTL); } catch (_) {}
      return ok ? path : null;
    } catch (err) {
      failures++;
      if (failures >= 5) { pausedUntil = Date.now() + 2 * 60 * 1000; failures = 0; console.warn('[ROAD-SNAP] upstream failing - paused 2 min:', err.message); }
      return null;
    }
  });
  chain = job.catch(() => {});
  return job;
}

/** gaps: [{a:[lat,lng], b:[lat,lng]}] -> [{path:[[lat,lng],...]|null}] (same order) */
async function snapGaps(gaps) {
  const list = Array.isArray(gaps) ? gaps.slice(0, MAX_GAPS_PER_REQUEST) : [];
  const out = [];
  for (const g of list) {
    const a = g && g.a; const b = g && g.b;
    if (!validPoint(a) || !validPoint(b)) { out.push({ path: null }); continue; }
    const A = [+a[0], +a[1]]; const B = [+b[0], +b[1]];
    const km = haversineKm(A[0], A[1], B[0], B[1]);
    if (km < MIN_GAP_KM || km > MAX_GAP_KM) { out.push({ path: null }); continue; }
    out.push({ path: await snapOne(A, B) });
  }
  return out;
}

module.exports = { snapGaps };
