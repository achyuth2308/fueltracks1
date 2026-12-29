const { test, describe } = require('node:test');
const assert = require('node:assert');
const { resolvePacketIgnition, IGNITION_OFF_HOLD_MS } = require('../utils/ignitionState');

describe('resolvePacketIgnition', () => {
  const maruthiVehicle = {
    metadata: {
      engineOnStatus: 'Voltage+Ignition',
      vehicleVoltage: '26',
      batteryVoltage: '26'
    }
  };

  test('buffered packet below voltage threshold never inherits live prevState.ignition', () => {
    const nowMs = Date.parse('2026-12-29T01:15:00.000Z');
    const prevState = {
      ignition: true,
      ignitionOffPendingSince: null,
      ignitionEvidenceAt: '2026-12-29T01:14:40.000Z'
    };

    for (const isLive of [false, 0]) {
      const res = resolvePacketIgnition({
        vehicle: maruthiVehicle,
        data: { ignition: true, voltage: 25.39, speed: 0, isLive },
        prevState,
        nowMs
      });

      assert.strictEqual(res.isLivePacket, false);
      assert.strictEqual(res.rawIgnition, false);
      assert.strictEqual(res.finalIgnition, false);
      assert.strictEqual(res.ignitionOffPendingSince, null);
    }
  });

  test('buffered packet with null ignition does not inherit live prevState.ignition', () => {
    const nowMs = Date.parse('2026-12-29T01:15:00.000Z');
    const prevState = {
      ignition: true,
      ignitionEvidenceAt: '2026-12-29T01:14:40.000Z'
    };

    const offRes = resolvePacketIgnition({
      vehicle: maruthiVehicle,
      data: { ignition: null, voltage: 25.3, speed: 0, isLive: false },
      prevState,
      nowMs
    });
    assert.strictEqual(offRes.finalIgnition, false);

    const onRes = resolvePacketIgnition({
      vehicle: maruthiVehicle,
      data: { ignition: null, voltage: 28.4, speed: 0, isLive: false },
      prevState: { ignition: false, ignitionEvidenceAt: '2026-12-29T01:14:40.000Z' },
      nowMs
    });
    assert.strictEqual(onRes.finalIgnition, true);
  });

  test('live packet holds transient OFF until IGNITION_OFF_HOLD_MS elapses', () => {
    const t0 = Date.parse('2026-12-29T02:00:00.000Z');
    const firstDrop = resolvePacketIgnition({
      vehicle: maruthiVehicle,
      data: { ignition: true, voltage: 25.3, speed: 0, isLive: 1 },
      prevState: { ignition: true, ignitionOffPendingSince: null },
      nowMs: t0
    });
    assert.strictEqual(firstDrop.isLivePacket, true);
    assert.strictEqual(firstDrop.rawIgnition, false);
    assert.strictEqual(firstDrop.finalIgnition, true);
    assert.strictEqual(firstDrop.ignitionOffPendingSince, new Date(t0).toISOString());

    const sustainedDrop = resolvePacketIgnition({
      vehicle: maruthiVehicle,
      data: { ignition: true, voltage: 25.3, speed: 0, isLive: true },
      prevState: { ignition: true, ignitionOffPendingSince: firstDrop.ignitionOffPendingSince },
      nowMs: t0 + IGNITION_OFF_HOLD_MS + 1000
    });
    assert.strictEqual(sustainedDrop.finalIgnition, false);
    assert.strictEqual(sustainedDrop.ignitionOffPendingSince, null);
  });
});
