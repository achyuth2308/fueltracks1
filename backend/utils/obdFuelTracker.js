'use strict';

const MAX_OBD_STEP_LITRES = 2.0;

/**
 * Compute fuel burned since the previous OBD telemetry packet.
 * Handles B20 counter resets (0x0102/0x0103 resetting to 0 on ignition OFF)
 * and rejects single-packet spikes above MAX_OBD_STEP_LITRES.
 *
 * @param {{ lastTotal: number|null, lastTrip: number|null }|null} prevCounter
 * @param {object} obd
 * @returns {{ deltaL: number, nextCounter: { lastTotal: number|null, lastTrip: number|null } }}
 */
function computeObdFuelStep(prevCounter, obd) {
  const rawTotal = Number(obd?.totalFuelLitres);
  const rawTrip = Number(obd?.tripFuelLitres);
  const currTotal = Number.isFinite(rawTotal) && rawTotal >= 0 ? rawTotal : null;
  const currTrip = Number.isFinite(rawTrip) && rawTrip >= 0 ? rawTrip : null;

  if (!prevCounter) {
    return {
      deltaL: 0,
      nextCounter: { lastTotal: currTotal, lastTrip: currTrip }
    };
  }

  let deltaL = 0;
  if (currTotal !== null && prevCounter.lastTotal !== null) {
    deltaL = currTotal >= prevCounter.lastTotal
      ? currTotal - prevCounter.lastTotal
      : currTotal;
  } else if (currTrip !== null && prevCounter.lastTrip !== null) {
    deltaL = currTrip >= prevCounter.lastTrip
      ? currTrip - prevCounter.lastTrip
      : currTrip;
  }

  if (!Number.isFinite(deltaL) || deltaL <= 0 || deltaL > MAX_OBD_STEP_LITRES) {
    deltaL = 0;
  }

  return {
    deltaL: Math.round(deltaL * 100) / 100,
    nextCounter: {
      lastTotal: currTotal !== null ? currTotal : prevCounter.lastTotal,
      lastTrip: currTrip !== null ? currTrip : prevCounter.lastTrip
    }
  };
}

/**
 * Read/update the per-vehicle Redis OBD fuel counter and return burned litres delta.
 */
async function applyObdFuelCounter(redisClient, vehicleId, obd) {
  if (!redisClient || !vehicleId || !obd) return 0;
  const key = `obd:fuel_counter:${vehicleId}`;
  let prev = null;
  try {
    const raw = await redisClient.get(key);
    if (raw) prev = JSON.parse(raw);
  } catch (_) {}

  const { deltaL, nextCounter } = computeObdFuelStep(prev, obd);
  try {
    await redisClient.set(key, JSON.stringify(nextCounter), 'EX', 86400 * 14);
  } catch (_) {}

  return deltaL;
}

module.exports = {
  MAX_OBD_STEP_LITRES,
  computeObdFuelStep,
  applyObdFuelCounter
};
