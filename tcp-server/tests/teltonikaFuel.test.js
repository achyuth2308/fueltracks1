const assert = require('assert');
const { resolveTeltonikaFuel: f } = require('../utils/teltonikaFuel');

// AP26TD7639: analog sensor, BLE slots empty
assert.strictEqual(f({ 9: 3034, 25: 32767, 270: -1 }).fuel, 3.034);
// Working BLE sensor still wins over analog
assert.strictEqual(f({ 9: 3034, 25: 215, 270: 180 }).fuel, 180);
// BLE unit gone offline, analog unconnected: no reading
assert.strictEqual(f({ 9: 12, 25: 32767, 270: -1 }).fuel, null);
// LLS wins; plain analog-only unit unchanged
assert.strictEqual(f({ 84: 500, 9: 3000 }).fuel, 500);
assert.strictEqual(f({ 9: 0 }).fuel, 0);
// Empty BLE slot 2 is not a second tank
assert.strictEqual(f({ 9: 3000, 271: -1 }).fuel2, null);
assert.deepStrictEqual(f({}), { fuel: null, fuel2: null });
console.log('teltonikaFuel: OK');
