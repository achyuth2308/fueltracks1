// Same check as backend/services/fuelFilterEngine.js (TIME-BASED SUSTAIN): a real refill leaves the typical level
// 2-8 minutes after the ramp well above the typical level before it, not just above the held "Normalize" line.
const median = (arr) => arr.sort((a, b) => a - b)[Math.floor(arr.length / 2)];

export function refillHolds(points, rawFuels, startIdx, endIdx, cumRise, threshold, baseline) {
  const time = (i) => new Date(points[i].device_time).getTime();
  const tStart = time(startIdx);
  const tEnd = time(endIdx);
  const before = [];
  for (let i = startIdx - 1; i >= 0 && tStart - time(i) <= 6 * 60 * 1000; i--) {
    if (rawFuels[i] != null) before.push(rawFuels[i]);
  }
  const later = [];
  for (let i = endIdx + 1; i < points.length && time(i) <= tEnd + 8 * 60 * 1000; i++) {
    if (time(i) >= tEnd + 2 * 60 * 1000 && rawFuels[i] != null) later.push(rawFuels[i]);
  }
  if (later.length < 5) return true; // too little data afterwards to judge
  const base = before.length >= 5 ? median(before) : baseline;
  return median(later) >= base + Math.max(cumRise * 0.6, threshold * 0.8);
}
