const { test, describe } = require('node:test');
const assert = require('node:assert');
const { applyOdometerSeries } = require('../utils/odometerSeries');

describe('applyOdometerSeries offline and pre-baseline odometer handling', () => {
  const vehicle = {
    id: 'v1',
    metadata: { odometerReading: '874', odometerSnapshot: '859' }
  };

  test('leading offline null points before edit do not snap to baseline 874', async () => {
    const pts = [
      { device_time: '2026-12-19T19:47:08Z', lat: 17.5282, lng: 78.4765, speed: 0, odometer: null },
      { device_time: '2026-12-20T03:18:05Z', lat: 17.5282, lng: 78.4765, speed: 0, odometer: 579 },
      { device_time: '2026-12-27T04:57:04Z', lat: 17.5282, lng: 78.4765, speed: 0, odometer: 885 }
    ];
    await applyOdometerSeries(pts, vehicle);

    assert.strictEqual(pts[0].odometer, 594);
    assert.strictEqual(pts[1].odometer, 594);
    assert.strictEqual(pts[2].odometer, 900);
  });

  test('offline driving gaps accumulate distance smoothly and preserve DESC array order', async () => {
    const ptsDesc = [
      { device_time: '2026-12-20T03:20:00Z', lat: 17.5462, lng: 78.4765, speed: 40, odometer: null },
      { device_time: '2026-12-20T03:10:00Z', lat: 17.5282, lng: 78.4765, speed: 0, odometer: 579 }
    ];
    await applyOdometerSeries(ptsDesc, vehicle);

    assert.strictEqual(ptsDesc[1].odometer, 594);
    assert.ok(ptsDesc[0].odometer > 595.5 && ptsDesc[0].odometer < 596.5, `expected ~596 km, got ${ptsDesc[0].odometer}`);
  });

  test('all-null window resolves backwards from nextSeed boundary instead of baseline', async () => {
    const pts = [
      { device_time: '2026-12-19T19:47:08Z', lat: 17.5282, lng: 78.4765, speed: 0, odometer: null },
      { device_time: '2026-12-19T20:00:00Z', lat: 17.5282, lng: 78.4765, speed: 0, odometer: null }
    ];
    await applyOdometerSeries(pts, vehicle, {
      fetchBoundaryOdo: async () => ({ prevOdo: null, nextOdo: 579 })
    });

    assert.strictEqual(pts[0].odometer, 594);
    assert.strictEqual(pts[1].odometer, 594);
  });
});
