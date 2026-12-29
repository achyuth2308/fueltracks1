const { test, describe } = require('node:test');
const assert = require('node:assert');
const { computeFuelGraph } = require('../../frontend/src/utils/fuelGraphLogic.js');
const { processVehicleFuelHistory } = require('../services/fuelFilterEngine.js');

function makePoints(startIso, stepSec, series) {
  const baseMs = new Date(startIso).getTime();
  return series.map((entry, idx) => {
    const isObj = entry !== null && typeof entry === 'object';
    const fuel = isObj ? entry.fuel : entry;
    const speed = isObj && entry.speed != null ? entry.speed : 0;
    const ignition = isObj && entry.ignition != null ? entry.ignition : true;
    const lat = isObj && entry.lat != null ? entry.lat : 14.0486;
    const lng = isObj && entry.lng != null ? entry.lng : 79.8781;
    return {
      device_time: new Date(baseMs + idx * stepSec * 1000).toISOString(),
      speed,
      ignition,
      lat,
      lng,
      fuel
    };
  });
}

describe('computeFuelGraph full-tank refill vs clamp spike guard', () => {
  test('captures full 171 L refill (81 -> 252) on 1-minute reporting tracker', () => {
    const raw = [
      81, 81, 81, 81, 81, 81, 81,
      133, 172, 249, 252, 252, 252, 252, null, 252, 252, 252, 252, 252
    ];
    const pts = makePoints('2026-12-21T07:58:00Z', 60, raw);
    const graph = computeFuelGraph(pts, raw, {
      tankCapacity: 252,
      refuelThreshold: 9,
      theftThreshold: 5,
      minCalibratedLtr: 0
    });

    assert.strictEqual(graph.refuels.length, 1);
    assert.strictEqual(graph.refuels[0].startFuel, 81);
    assert.strictEqual(graph.refuels[0].endFuel, 252);
    assert.strictEqual(graph.refuels[0].liters, 171);
    assert.strictEqual(graph.filteredFuels[graph.filteredFuels.length - 1], 252);
  });

  test('still rejects temporary 3-sample 100% clamping glitch spike while stationary', () => {
    const raw = [
      100, 100, 100, 100, 100, 100,
      252, 252, 252,
      100, 100, 100, 100, 100, 100
    ];
    const pts = makePoints('2026-12-21T07:58:00Z', 60, raw);
    const graph = computeFuelGraph(pts, raw, {
      tankCapacity: 252,
      refuelThreshold: 9,
      theftThreshold: 5,
      minCalibratedLtr: 0
    });

    assert.strictEqual(graph.refuels.length, 0);
    assert.ok(graph.filteredFuels.every(v => v <= 105), 'filteredFuels should stay near 100 on short clamp spike');
  });

  test('rejects false refill when vehicle drives away at 56 km/h after brief stop (18.6 L over 10 min)', () => {
    const series = [
      { fuel: 15.3, speed: 0 },
      { fuel: 15.3, speed: 0 },
      { fuel: 15.3, speed: 0 },
      { fuel: 18.0, speed: 0 },   // brief stop triggers diff >= 2
      { fuel: 22.0, speed: 56 },  // vehicle immediately drives off at 56 km/h
      { fuel: 26.0, speed: 56 },
      { fuel: 29.6, speed: 56 },
      { fuel: 31.5, speed: 45 },
      { fuel: 32.5, speed: 0 },   // brief slowdown does not reset moving timer
      { fuel: 33.9, speed: 30 },
      { fuel: 33.9, speed: 40 },
      { fuel: 33.9, speed: 45 },
      { fuel: 33.5, speed: 50 },
      { fuel: 33.0, speed: 50 },
      { fuel: 32.5, speed: 50 },
    ];
    const pts = makePoints('2026-12-19T00:28:42Z', 60, series);
    const raw = series.map(s => s.fuel);
    const graph = computeFuelGraph(pts, raw, {
      tankCapacity: 391,
      refuelThreshold: 9,
      theftThreshold: 5,
      minCalibratedLtr: 0
    });

    assert.strictEqual(graph.refuels.length, 0);
  });

  test('rejects false refill when stationary rise is below threshold (9.8 L < 11 L) before driving at 55-60 km/h', () => {
    const series = [
      { fuel: 12.9, speed: 0 },
      { fuel: 12.9, speed: 0 },
      { fuel: 12.9, speed: 0 },
      { fuel: 16.0, speed: 0 },
      { fuel: 19.5, speed: 0 },
      { fuel: 22.7, speed: 0 },   // +9.8 L stationary (< 11 L effectiveRefuelThreshold)
      { fuel: 25.5, speed: 34 },  // drives off before crossing threshold
      { fuel: 28.5, speed: 55 },
      { fuel: 31.0, speed: 60 },
      { fuel: 32.5, speed: 50 },
      { fuel: 32.5, speed: 0 },
      { fuel: 32.5, speed: 0 },
      { fuel: 32.5, speed: 0 },
      { fuel: 32.5, speed: 0 },
    ];
    const pts = makePoints('2026-12-19T00:27:00Z', 30, series);
    const raw = series.map(s => s.fuel);
    const graph = computeFuelGraph(pts, raw, {
      tankCapacity: 372,
      refuelThreshold: 9,
      theftThreshold: 5,
      minCalibratedLtr: 0
    });

    assert.strictEqual(graph.refuels.length, 0);
  });

  test('ignores 1.24 L sensor dropouts in 410 L tank when fuel is ~100 L (<35% tank) without false refill', () => {
    const raw = [
      103.9, 103.9, 103.9, 1.24, 103.9, 1.24,
      103.9, 103.9, 1.24, 98.9, 1.24, 103.9,
      103.9, 103.9, 103.9, 103.9
    ];
    const pts = makePoints('2026-12-23T02:35:00Z', 20, raw);
    const graph = computeFuelGraph(pts, raw, {
      tankCapacity: 410,
      refuelThreshold: 9,
      theftThreshold: 5,
      minCalibratedLtr: 0
    });

    assert.strictEqual(graph.refuels.length, 0);
    assert.ok(graph.filteredFuels.every(v => v >= 95), 'filteredFuels should stay near 100 L despite 1.24 L dropouts');
  });

  test('captures full settled refill on sparse 7-day departure without phantom traffic-stop split (TS11UD6777 pattern)', () => {
    const series = [
      { fuel: 16.0, speed: 0, ignition: true },
      { fuel: 16.0, speed: 0, ignition: true },
      { fuel: 16.0, speed: 0, ignition: false },
      { fuel: 39.0, speed: 0, ignition: false },
      { fuel: 72.0, speed: 0, ignition: false },
      { fuel: 135.0, speed: 0, ignition: false },
      { fuel: 167.0, speed: 0, ignition: false },
      { fuel: 184.0, speed: 19, ignition: true },
      { fuel: 187.0, speed: 31, ignition: true },
      { fuel: 187.0, speed: 36, ignition: true },
      { fuel: 186.0, speed: 60, ignition: true },
      { fuel: 185.0, speed: 62, ignition: true },
      { fuel: 185.0, speed: 0, ignition: true },
      { fuel: 184.0, speed: 49, ignition: true },
      { fuel: 184.0, speed: 68, ignition: true }
    ];
    const pts = makePoints('2026-12-28T01:36:00Z', 140, series);
    const graph = computeFuelGraph(pts, series.map(s => s.fuel), {
      tankCapacity: 200, refuelThreshold: 9, theftThreshold: 5, minCalibratedLtr: 0
    });
    assert.strictEqual(graph.refuels.length, 1);
    assert.ok(graph.refuels[0].endFuel >= 184, `expected full refill endFuel >= 184, got ${graph.refuels[0].endFuel}`);
  });

  test('never triggers a 0-duration refill at a brief traffic stop when raw fuel was already high while driving', () => {
    const series = [
      { fuel: 170.0, speed: 0, ignition: true },
      { fuel: 170.0, speed: 0, ignition: true },
      { fuel: 170.0, speed: 0, ignition: true },
      { fuel: 170.0, speed: 0, ignition: true },
      { fuel: 176.0, speed: 35, ignition: true },
      { fuel: 180.0, speed: 40, ignition: true },
      { fuel: 185.0, speed: 45, ignition: true },
      { fuel: 185.0, speed: 45, ignition: true },
      { fuel: 185.0, speed: 45, ignition: true },
      { fuel: 185.0, speed: 0, ignition: true },
      { fuel: 184.5, speed: 35, ignition: true },
      { fuel: 184.5, speed: 40, ignition: true },
      { fuel: 184.5, speed: 40, ignition: true }
    ];
    const pts = makePoints('2026-12-28T01:55:00Z', 120, series);
    const graph = computeFuelGraph(pts, series.map(s => s.fuel), {
      tankCapacity: 200, refuelThreshold: 9, theftThreshold: 5, minCalibratedLtr: 0
    });
    assert.strictEqual(graph.refuels.length, 0);
  });
});

describe('processVehicleFuelHistory refill location selection', () => {
  const vehicle = {
    name: 'TEST_TRUCK',
    metadata: {
      tankSize: 400,
      fuelConfig: { tankSize: 400, minFilling: 9, minTheft: 5, calibrateType: 'Direct' },
      fuelCalibration: { tankSize: 400, minFilling: 9, minTheft: 5, calibrateType: 'Direct', directMultiplier: 1, directOffset: 0 }
    }
  };

  test('uses startPt bunk location even when vehicle drives onto highway by endPt', () => {
    const bunkLat = 17.45589, bunkLng = 78.38633;
    const midLat = 17.44500, midLng = 78.37500;
    const hwyLat = 17.43450, hwyLng = 78.36120;
    const pts = makePoints('2026-12-28T22:00:00Z', 60, [
      { fuel: 50, speed: 0, ignition: false, lat: bunkLat, lng: bunkLng },
      { fuel: 50, speed: 0, ignition: false, lat: bunkLat, lng: bunkLng },
      { fuel: 50, speed: 0, ignition: false, lat: bunkLat, lng: bunkLng },
      { fuel: 50, speed: 0, ignition: false, lat: bunkLat, lng: bunkLng },
      { fuel: 50, speed: 0, ignition: false, lat: bunkLat, lng: bunkLng },
      { fuel: 120, speed: 0, ignition: false, lat: bunkLat, lng: bunkLng },
      { fuel: 220, speed: 0, ignition: false, lat: bunkLat, lng: bunkLng },
      { fuel: 320, speed: 0, ignition: false, lat: bunkLat, lng: bunkLng },
      { fuel: 390, speed: 0, ignition: false, lat: bunkLat, lng: bunkLng },
      { fuel: 394, speed: 20, ignition: true, lat: midLat, lng: midLng },
      { fuel: 398, speed: 35, ignition: true, lat: hwyLat, lng: hwyLng },
      { fuel: 398, speed: 35, ignition: true, lat: hwyLat, lng: hwyLng },
      { fuel: 398, speed: 35, ignition: true, lat: hwyLat, lng: hwyLng },
      { fuel: 398, speed: 35, ignition: true, lat: hwyLat, lng: hwyLng },
      { fuel: 398, speed: 35, ignition: true, lat: hwyLat, lng: hwyLng },
      { fuel: 398, speed: 35, ignition: true, lat: hwyLat, lng: hwyLng }
    ]);

    const res = processVehicleFuelHistory(pts, vehicle);
    assert.strictEqual(res.refuels.length, 1);
    assert.strictEqual(res.refuels[0].lat, bunkLat);
    assert.strictEqual(res.refuels[0].lng, bunkLng);
  });

  test('falls back to first valid location after startPt without waiting for endPt', () => {
    const firstValidLat = 17.45589, firstValidLng = 78.38633;
    const hwyLat = 17.43450, hwyLng = 78.36120;
    const pts = makePoints('2026-12-28T22:00:00Z', 60, [
      { fuel: 50, speed: 0, ignition: false, lat: 0, lng: 0 },
      { fuel: 50, speed: 0, ignition: false, lat: 0, lng: 0 },
      { fuel: 50, speed: 0, ignition: false, lat: 0, lng: 0 },
      { fuel: 50, speed: 0, ignition: false, lat: 0, lng: 0 },
      { fuel: 50, speed: 0, ignition: false, lat: 0, lng: 0 },
      { fuel: 120, speed: 0, ignition: false, lat: 0, lng: 0 },
      { fuel: 220, speed: 0, ignition: false, lat: firstValidLat, lng: firstValidLng },
      { fuel: 320, speed: 0, ignition: false, lat: firstValidLat, lng: firstValidLng },
      { fuel: 390, speed: 0, ignition: false, lat: firstValidLat, lng: firstValidLng },
      { fuel: 396, speed: 30, ignition: true, lat: hwyLat, lng: hwyLng },
      { fuel: 398, speed: 35, ignition: true, lat: hwyLat, lng: hwyLng },
      { fuel: 398, speed: 35, ignition: true, lat: hwyLat, lng: hwyLng },
      { fuel: 398, speed: 35, ignition: true, lat: hwyLat, lng: hwyLng },
      { fuel: 398, speed: 35, ignition: true, lat: hwyLat, lng: hwyLng },
      { fuel: 398, speed: 35, ignition: true, lat: hwyLat, lng: hwyLng }
    ]);

    const res = processVehicleFuelHistory(pts, vehicle);
    assert.strictEqual(res.refuels.length, 1);
    assert.strictEqual(res.refuels[0].lat, firstValidLat);
    assert.strictEqual(res.refuels[0].lng, firstValidLng);
  });
});

describe('computeFuelGraph theft detection improvements', () => {
  test('catches overnight theft when dataset starts with ignition OFF and never saw ON->OFF', () => {
    const series = [
      { fuel: 250, speed: 0, ignition: false },
      { fuel: 250, speed: 0, ignition: false },
      { fuel: 250, speed: 0, ignition: false },
      { fuel: 220, speed: 0, ignition: false },
      { fuel: 180, speed: 0, ignition: false },
      { fuel: 150, speed: 0, ignition: false },
      { fuel: 150, speed: 0, ignition: false },
      { fuel: 150, speed: 0, ignition: false },
      { fuel: 150, speed: 0, ignition: false },
      { fuel: 150, speed: 0, ignition: false },
      { fuel: 150, speed: 0, ignition: true },
      { fuel: 150, speed: 25, ignition: true },
      { fuel: 150, speed: 35, ignition: true },
      { fuel: 149, speed: 40, ignition: true }
    ];
    const pts = makePoints('2026-12-20T00:00:00Z', 60, series);
    const graph = computeFuelGraph(pts, series.map(s => s.fuel), {
      tankCapacity: 400, refuelThreshold: 9, theftThreshold: 5, minCalibratedLtr: 0
    });
    assert.strictEqual(graph.drops.length, 1);
    assert.strictEqual(graph.drops[0].liters, 100);
  });

  test('catches live theft when vehicle is still parked with ignition OFF at end of window', () => {
    const series = [
      { fuel: 260, speed: 30, ignition: true },
      { fuel: 260, speed: 0, ignition: true },
      { fuel: 260, speed: 0, ignition: false },
      { fuel: 260, speed: 0, ignition: false },
      { fuel: 230, speed: 0, ignition: false },
      { fuel: 190, speed: 0, ignition: false },
      { fuel: 180, speed: 0, ignition: false },
      { fuel: 180, speed: 0, ignition: false },
      { fuel: 180, speed: 0, ignition: false },
      { fuel: 180, speed: 0, ignition: false },
      { fuel: 180, speed: 0, ignition: false }
    ];
    const pts = makePoints('2026-12-29T08:00:00Z', 60, series);
    const graph = computeFuelGraph(pts, series.map(s => s.fuel), {
      tankCapacity: 400, refuelThreshold: 9, theftThreshold: 5, minCalibratedLtr: 0
    });
    assert.strictEqual(graph.drops.length, 1);
    assert.strictEqual(graph.drops[0].liters, 80);
  });

  test('catches slow-hose siphon at ~1.5 L/min over 20 min (30 L)', () => {
    const series = [
      { fuel: 300, speed: 0, ignition: true },
      { fuel: 300, speed: 0, ignition: false },
      { fuel: 300, speed: 0, ignition: false },
      { fuel: 297, speed: 0, ignition: false },
      { fuel: 294, speed: 0, ignition: false },
      { fuel: 291, speed: 0, ignition: false },
      { fuel: 288, speed: 0, ignition: false },
      { fuel: 285, speed: 0, ignition: false },
      { fuel: 282, speed: 0, ignition: false },
      { fuel: 279, speed: 0, ignition: false },
      { fuel: 276, speed: 0, ignition: false },
      { fuel: 273, speed: 0, ignition: false },
      { fuel: 270, speed: 0, ignition: false },
      { fuel: 270, speed: 0, ignition: false },
      { fuel: 270, speed: 0, ignition: false },
      { fuel: 270, speed: 0, ignition: false },
      { fuel: 270, speed: 0, ignition: false },
      { fuel: 270, speed: 0, ignition: true },
      { fuel: 270, speed: 30, ignition: true }
    ];
    const pts = makePoints('2026-12-20T10:00:00Z', 120, series);
    const graph = computeFuelGraph(pts, series.map(s => s.fuel), {
      tankCapacity: 400, refuelThreshold: 9, theftThreshold: 5, minCalibratedLtr: 0
    });
    assert.strictEqual(graph.drops.length, 1);
    assert.strictEqual(graph.drops[0].liters, 30);
  });

  test('rejects slant-parking dip when vehicle idles 20 min on slope then recovers after moving >= 0.5 km', () => {
    const series = [
      { fuel: 250, speed: 0, ignition: true, lat: 17.4000, lng: 78.4000 },
      { fuel: 250, speed: 0, ignition: false, lat: 17.4000, lng: 78.4000 },
      { fuel: 230, speed: 0, ignition: false, lat: 17.4000, lng: 78.4000 },
      { fuel: 210, speed: 0, ignition: false, lat: 17.4000, lng: 78.4000 },
      { fuel: 210, speed: 0, ignition: false, lat: 17.4000, lng: 78.4000 },
      { fuel: 210, speed: 0, ignition: false, lat: 17.4000, lng: 78.4000 },
      { fuel: 210, speed: 0, ignition: false, lat: 17.4000, lng: 78.4000 },
      { fuel: 210, speed: 0, ignition: true, lat: 17.4000, lng: 78.4000 },
      { fuel: 210, speed: 0, ignition: true, lat: 17.4000, lng: 78.4000 },
      { fuel: 210, speed: 0, ignition: true, lat: 17.4000, lng: 78.4000 },
      { fuel: 210, speed: 0, ignition: true, lat: 17.4000, lng: 78.4000 },
      // Moves > 0.5 km onto flat ground and fuel recovers to 248 L
      { fuel: 248, speed: 30, ignition: true, lat: 17.4060, lng: 78.4000 },
      { fuel: 248, speed: 35, ignition: true, lat: 17.4080, lng: 78.4000 },
      { fuel: 248, speed: 35, ignition: true, lat: 17.4100, lng: 78.4000 },
      { fuel: 248, speed: 35, ignition: true, lat: 17.4120, lng: 78.4000 }
    ];
    const pts = makePoints('2026-12-20T12:00:00Z', 300, series);
    const graph = computeFuelGraph(pts, series.map(s => s.fuel), {
      tankCapacity: 400, refuelThreshold: 9, theftThreshold: 5, minCalibratedLtr: 0
    });
    assert.strictEqual(graph.drops.length, 0);
  });
});

describe('processVehicleFuelHistory dual-tank / dual-sensor tankBreakdown', () => {
  const { processVehicleFuelHistory } = require('../services/fuelFilterEngine.js');

  test('returns tankBreakdown: null for standard single-sensor vehicles', () => {
    const vehicle = { metadata: { tankSize: 400, fuelCalibration: { minFilling: 9, minTheft: 5 } } };
    const pts = makePoints('2026-12-29T00:00:00Z', 60, [
      { fuel: 200, speed: 0, ignition: false },
      { fuel: 200, speed: 0, ignition: false },
      { fuel: 200, speed: 0, ignition: false },
      { fuel: 199, speed: 40, ignition: true },
      { fuel: 198, speed: 40, ignition: true },
      { fuel: 197, speed: 40, ignition: true }
    ]);
    const res = processVehicleFuelHistory(pts, vehicle);
    assert.strictEqual(res.tankBreakdown, null);
  });

  test('computes separate tank1 and tank2 breakdowns for dual-tank vehicles', () => {
    const vehicle = {
      metadata: {
        fuelCalibration: {
          minFilling: 9,
          minTheft: 5,
          tanks: {
            1: { tankSize: 200 },
            2: { tankSize: 200 }
          }
        }
      }
    };
    const baseMs = new Date('2026-12-29T00:00:00Z').getTime();
    const rawSeries = [
      [100, 100], [100, 100], [100, 100], [100, 100],
      [130, 100], [160, 100], [180, 100], [180, 100],
      [180, 100], [180, 100], [180, 100], [180, 100]
    ];
    const pts = rawSeries.map(([t1, t2], idx) => ({
      device_time: new Date(baseMs + idx * 60000).toISOString(),
      speed: 0,
      ignition: false,
      lat: 17.4,
      lng: 78.4,
      fuel: t1 + t2,
      tanks: { 1: { litres: t1 }, 2: { litres: t2 } }
    }));

    const res = processVehicleFuelHistory(pts, vehicle);
    assert.ok(res.tankBreakdown);
    assert.strictEqual(res.tankBreakdown.isMultiTank, true);
    assert.strictEqual(res.tankBreakdown.tank1.total_refill, 80);
    assert.strictEqual(res.tankBreakdown.tank2.total_refill, 0);
  });

  test('computes separate sensor1 and sensor2 breakdowns for single-tank dual-sensor vehicles', () => {
    const vehicle = { metadata: { tankSize: 400, fuelCalibration: { minFilling: 9, minTheft: 5 } } };
    const baseMs = new Date('2026-12-29T00:00:00Z').getTime();
    const rawSeries = [
      [100, 102], [100, 102], [100, 102], [100, 102],
      [140, 142], [180, 182], [180, 182], [180, 182],
      [180, 182], [180, 182], [180, 182]
    ];
    const pts = rawSeries.map(([s1, s2], idx) => ({
      device_time: new Date(baseMs + idx * 60000).toISOString(),
      speed: 0,
      ignition: false,
      lat: 17.4,
      lng: 78.4,
      fuel: Math.round((s1 + s2) / 2),
      tanks: { 1: { sensor1Litres: s1, sensor2Litres: s2 } }
    }));

    const res = processVehicleFuelHistory(pts, vehicle);
    assert.ok(res.tankBreakdown);
    assert.strictEqual(res.tankBreakdown.isMultiTank, false);
    assert.strictEqual(res.tankBreakdown.tank1.total_refill, 80);
    assert.strictEqual(res.tankBreakdown.tank2.total_refill, 80);
  });

  test('computes individual sensor=1 and sensor=2 summaries when requested', () => {
    const vehicle = {
      metadata: {
        fuelCalibration: {
          minFilling: 9,
          minTheft: 5,
          tanks: {
            1: { tankSize: 200 },
            2: { tankSize: 200 }
          }
        }
      }
    };
    const baseMs = new Date('2026-12-29T00:00:00Z').getTime();
    const rawSeries = [
      [100, 150], [100, 150], [100, 150], [100, 150],
      [130, 150], [160, 150], [180, 150], [180, 150],
      [180, 150], [180, 150], [180, 150], [180, 150]
    ];
    const pts = rawSeries.map(([t1, t2], idx) => ({
      device_time: new Date(baseMs + idx * 60000).toISOString(),
      speed: 0,
      ignition: false,
      lat: 17.4,
      lng: 78.4,
      fuel: t1 + t2,
      tanks: { 1: { litres: t1 }, 2: { litres: t2 } }
    }));

    const r1 = processVehicleFuelHistory(pts, vehicle, { sensor: 1 });
    assert.strictEqual(r1.start_fuel, 100);
    assert.strictEqual(r1.end_fuel, 180);
    assert.strictEqual(r1.total_refill, 80);

    const r2 = processVehicleFuelHistory(pts, vehicle, { sensor: 2 });
    assert.strictEqual(r2.start_fuel, 150);
    assert.strictEqual(r2.end_fuel, 150);
    assert.strictEqual(r2.total_refill, 0);
  });
});
