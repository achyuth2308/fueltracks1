const { test, describe } = require('node:test');
const assert = require('node:assert');
const { computeFuelGraph } = require('../../frontend/src/utils/fuelGraphLogic.js');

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
