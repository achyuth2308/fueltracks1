// Display-only fuel dropout hold for chronological history points (same rule as the backend live guard).
// A reading of 0 L while the previous level was > 10 L
// is treated as a sensor dropout and replaced by the previous level. If the new level
// persists for more than MAX_HOLD consecutive packets it is accepted as real (empty tank / real event).
const MAX_HOLD = 6;

export function holdFuelDropouts(points, tankCapacity = 0) {
  if (!Array.isArray(points) || points.length === 0) return points;
  const cap = Number(tankCapacity) > 0 ? Number(tankCapacity) : 0;
  const out = new Array(points.length);
  let prev = null;
  let hits = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const raw = p && p.fuel !== undefined && p.fuel !== null ? Number(p.fuel) : NaN;
    if (!Number.isFinite(raw)) { out[i] = p; continue; }
    if (prev === null) { prev = raw; out[i] = p; continue; }
    const zeroDropout = raw <= 1.0 && prev > 10.0;
    const wild = false; // only 0 L dropouts are held in history so real refills are never delayed
    if ((zeroDropout || wild) && hits < MAX_HOLD) {
      hits += 1;
      out[i] = { ...p, fuel: prev, rawFuel: raw };
    } else {
      hits = 0;
      prev = raw;
      out[i] = p;
    }
  }
  return out;
}
