import assert from 'node:assert';
import { refillHolds } from './refillSustain.js';
import { sampleLikeGraph } from './fuelGraphLogic.js';

// one reading a minute; refill ramp is index 10 -> 14
const points = Array.from({ length: 30 }, (_, i) => ({ device_time: new Date(i * 60000).toISOString() }));
const series = (pre, post) => points.map((_, i) => (i < 10 ? pre : post));

// screenshot case: reading already ~187 while the held line is 180, rises to 191 -> not a refill
assert.strictEqual(refillHolds(points, series(187, 191), 10, 14, 10.9, 9, 180), false);
// real 50 L fill
assert.strictEqual(refillHolds(points, series(180, 230), 10, 14, 50, 9, 180), true);
// data ends right after the ramp: keep the old behaviour
assert.strictEqual(refillHolds(points.slice(0, 16), series(187, 191), 10, 14, 10.9, 9, 180), true);
console.log('refillSustain: OK');

// reports thin a full day of readings down to what the graph receives
const day = Array.from({ length: 5000 }, (_, i) => ({ device_time: new Date(Date.UTC(2026, 11, 14, 18, 30) + i * 17000).toISOString() }));
const thin = sampleLikeGraph(day);
assert.ok(thin.length <= 500 && thin.length > 450);
assert.strictEqual(thin[0], day[0]);
assert.strictEqual(sampleLikeGraph(points), points);
console.log('sampleLikeGraph: OK');
