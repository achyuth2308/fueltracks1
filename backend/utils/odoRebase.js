'use strict';
/**
 * Odometer self-heal for vehicles whose device odometer jumped far away from the stored one
 * (device swap / odometer reset / recalibration). The jump guard rejects any single-packet jump
 * > 2000 km, which froze the stored odometer FOREVER when the new device value stayed far away
 * (e.g. stored 53056 vs device now 71xxx and rising).
 *
 * If consecutive rejected packets form a plausible, rising odometer series (each step 0..250 km/h
 * worth of distance), the device odometer is genuine, so after MIN_CONSISTENT packets we re-baseline.
 * A one-off corrupt packet never forms such a series, so it is still rejected.
 */
const MIN_CONSISTENT = 20;
const state = new Map(); // vehicleId -> { value, timeMs, count }

function onRejected(vehicleId, value, deviceTimeMs) {
  const v = Number(value);
  const t = Number(deviceTimeMs);
  if (!Number.isFinite(v) || !Number.isFinite(t)) { state.delete(vehicleId); return false; }
  const s = state.get(vehicleId);
  if (s) {
    const dtH = (t - s.timeMs) / 3600000;
    const step = v - s.value;
    // plausible continuation: not going backwards by more than 1 km, and no faster than 250 km/h
    const ok = dtH > 0 ? (step >= -1 && step <= Math.max(1, 250 * dtH)) : Math.abs(step) <= 1;
    if (ok) {
      s.value = Math.max(s.value, v); s.timeMs = Math.max(s.timeMs, t); s.count += 1;
      if (s.count >= MIN_CONSISTENT) { state.delete(vehicleId); return true; }
      return false;
    }
  }
  state.set(vehicleId, { value: v, timeMs: t, count: 1 });
  return false;
}

function onAccepted(vehicleId) { state.delete(vehicleId); }

module.exports = { onRejected, onAccepted, MIN_CONSISTENT, _state: state };
