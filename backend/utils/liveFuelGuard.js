'use strict';
/**
 * Live-fuel sensor dropout guard (display path only; raw packets/history are untouched).
 *
 * Some devices intermittently report 0 L (or a wild value) for 1-5 packets while the tank is fine.
 * The EMA filter alone turned each of those into a visible drop (120 -> 90 -> ... ) and then a climb back.
 * We hold the previous filtered value for up to MAX_HOLD consecutive suspect packets; if the new level
 * persists longer than that it is accepted as real.
 */
const MAX_HOLD = 6;
const hits = new Map(); // vehicleId -> consecutive suspect packets

function shouldHold(vehicleId, raw, prev, speed, capacity) {
  const r = Number(raw);
  const p = Number(prev);
  if (!Number.isFinite(r) || !Number.isFinite(p)) { hits.delete(vehicleId); return false; }
  const cap = Number(capacity) > 0 ? Number(capacity) : 0;
  const zeroDropout = r <= 1.0 && p > 10.0;
  const wild = Number(speed) > 6.0 && Math.abs(r - p) > Math.max(25, cap * 0.25);
  if (!(zeroDropout || wild)) { hits.delete(vehicleId); return false; }
  const n = (hits.get(vehicleId) || 0) + 1;
  if (n > MAX_HOLD) { hits.delete(vehicleId); return false; } // persists: accept as real
  hits.set(vehicleId, n);
  return true;
}

module.exports = { shouldHold, MAX_HOLD, _hits: hits };
