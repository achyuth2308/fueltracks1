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
