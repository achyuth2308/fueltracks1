'use strict';

function haversineKm(lat1, lng1, lat2, lng2) {
  if (lat1 == null || lng1 == null || lat2 == null || lng2 == null) return 0;
  const a1 = Number(lat1), o1 = Number(lng1), a2 = Number(lat2), o2 = Number(lng2);
  if (!Number.isFinite(a1) || !Number.isFinite(o1) || !Number.isFinite(a2) || !Number.isFinite(o2)) return 0;
  if ((a1 === 0 && o1 === 0) || (a2 === 0 && o2 === 0)) return 0;
  const R = 6371;
  const dLat = (a2 - a1) * Math.PI / 180;
  const dLon = (o2 - o1) * Math.PI / 180;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a1 * Math.PI / 180) * Math.cos(a2 * Math.PI / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

function segmentDistanceKm(prev, curr) {
  const distKm = haversineKm(prev?.lat, prev?.lng, curr?.lat, curr?.lng);
  if (!(distKm > 0.01 && distKm <= 10)) return 0;
  const spd = Number(curr?.speed) || 0;
  const t1 = prev?.device_time ? new Date(prev.device_time).getTime() : NaN;
  const t2 = curr?.device_time ? new Date(curr.device_time).getTime() : NaN;
  if (Number.isFinite(t1) && Number.isFinite(t2) && t2 > t1) {
    const dtH = (t2 - t1) / 3600000;
    if (distKm / dtH > 150) return 0;
  }
  return (spd > 5 || distKm > 0.05) ? distKm : 0;
}

/**
 * Applies baseline/snapshot odometer mapping and smoothly fills offline (null/0)
 * packets in chronological order so offline periods never snap to `baseline` or `0`.
 */
async function applyOdometerSeries(points, vehicle, { fetchBoundaryOdo } = {}) {
  if (!Array.isArray(points) || points.length === 0) return points;

  const baseline = parseFloat(vehicle?.metadata?.odometerReading) || 0;
  const snapshot = parseFloat(vehicle?.metadata?.odometerSnapshot) || 0;
  const mapRawOdo = (raw) => (baseline > 0 ? Math.max(0, baseline + (raw - snapshot)) : raw);

  // Work in chronological order even when paginated queries return DESC
  const chrono = [...points].sort((a, b) => new Date(a.device_time) - new Date(b.device_time));
  const firstPosIdx = chrono.findIndex(p => Number(p?.odometer) > 0);

  let prevSeed = null;
  let nextSeed = null;
  if (typeof fetchBoundaryOdo === 'function' && vehicle?.id && (firstPosIdx > 0 || firstPosIdx === -1)) {
    const bounds = await fetchBoundaryOdo(
      vehicle.id,
      chrono[0].device_time,
      chrono[chrono.length - 1].device_time,
      firstPosIdx === -1
    ).catch(() => null);
    if (bounds?.prevOdo > 0) prevSeed = Number(bounds.prevOdo);
    if (bounds?.nextOdo > 0) nextSeed = Number(bounds.nextOdo);
  }

  // Nothing positive anywhere in range or DB boundaries
  if (firstPosIdx === -1 && prevSeed == null && nextSeed == null) {
    if (baseline <= 0) return points;
    let curr = baseline;
    for (let i = 0; i < chrono.length; i++) {
      if (i > 0) curr += segmentDistanceKm(chrono[i - 1], chrono[i]);
      chrono[i].odometer = Math.round(curr * 100) / 100;
    }
    return points;
  }

  let startOdo;
  if (prevSeed != null) {
    startOdo = mapRawOdo(prevSeed);
  } else if (firstPosIdx >= 0) {
    let distBeforeFirst = 0;
    for (let i = 1; i <= firstPosIdx; i++) {
      distBeforeFirst += segmentDistanceKm(chrono[i - 1], chrono[i]);
    }
    startOdo = Math.max(0, mapRawOdo(Number(chrono[firstPosIdx].odometer)) - distBeforeFirst);
  } else {
    let totalDist = 0;
    for (let i = 1; i < chrono.length; i++) {
      totalDist += segmentDistanceKm(chrono[i - 1], chrono[i]);
    }
    startOdo = Math.max(0, mapRawOdo(nextSeed) - totalDist);
  }

  let currOdo = startOdo;
  for (let i = 0; i < chrono.length; i++) {
    const raw = Number(chrono[i]?.odometer);
    if (Number.isFinite(raw) && raw > 0) {
      currOdo = mapRawOdo(raw);
    } else if (i > 0) {
      currOdo += segmentDistanceKm(chrono[i - 1], chrono[i]);
    }
    chrono[i].odometer = Math.round(Math.max(0, currOdo) * 100) / 100;
  }

  return points;
}

module.exports = { applyOdometerSeries };
