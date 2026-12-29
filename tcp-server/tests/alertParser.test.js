const { test, describe } = require('node:test');
const assert = require('node:assert');
const { parseAlertPacket } = require('../parser/alertParser');
const { validateAlertPacket } = require('../utils/packetValidator');

describe('BSTPL-17 $11 alertParser', () => {
  test('parses 10-field $11 alert packet with A fix flag preserving packet deviceTime and alertText (AP39UK5087)', () => {
    const raw = '$11,860657056420934,A,291226,051933,1429.8277,N,07959.9199,E,MAIN BATTERY DISCONNECTED#';
    const parsed = parseAlertPacket(raw);

    assert.strictEqual(parsed.packetType, '$11');
    assert.strictEqual(parsed.imei, '860657056420934');
    assert.strictEqual(parsed.gpsValid, 'A');
    assert.strictEqual(parsed.deviceTime, '2026-12-29T05:19:33.000Z');
    assert.strictEqual(parsed.alertText, 'MAIN BATTERY DISCONNECTED');
    assert.strictEqual(parsed.alertType, 'battery');
    assert.ok(Math.abs(parsed.lat - 14.4971283) < 0.0001);
    assert.ok(Math.abs(parsed.lng - 79.998665) < 0.0001);
    assert.strictEqual(validateAlertPacket(parsed).valid, true);
  });

  test('parses 10-field $11 alert packet with V fix and zeroed coords cleanly', () => {
    const raw = '$11,860657056420934,V,000000,000000,0000.0000,0,00000.0000,0,IGNITION OFF#';
    const parsed = parseAlertPacket(raw);

    assert.strictEqual(parsed.imei, '860657056420934');
    assert.strictEqual(parsed.gpsValid, 'V');
    assert.strictEqual(parsed.lat, null);
    assert.strictEqual(parsed.lng, null);
    assert.strictEqual(parsed.alertText, 'IGNITION OFF');
    assert.strictEqual(parsed.alertType, 'ignition_off');
    assert.strictEqual(validateAlertPacket(parsed).valid, true);
  });

  test('preserves backward compatibility for legacy 9-field $11 alert packets without A/V flag', () => {
    const raw = '$11,123456789012345,080626,113000,1720.7174,N,07831.4323,E,Ignition On#';
    const parsed = parseAlertPacket(raw);

    assert.strictEqual(parsed.imei, '123456789012345');
    assert.strictEqual(parsed.gpsValid, undefined);
    assert.strictEqual(parsed.deviceTime, '2026-06-08T11:30:00.000Z');
    assert.strictEqual(parsed.alertText, 'Ignition On');
    assert.strictEqual(parsed.alertType, 'ignition_on');
    assert.strictEqual(validateAlertPacket(parsed).valid, true);
  });
});
