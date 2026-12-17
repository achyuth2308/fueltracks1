'use strict';

/**
 * Tank estimator for OBD devices that report fuel USED but not fuel LEFT.
 *
 *   tank(t) = tank(0) - integral(fuel_flow dt)
 *
 * Discrete form: tank += -(litres burned between two packets).
 * Litres burned come from the best source available, in this order:
 *   1. the engine's trip fuel counter (increase since the previous packet; a drop means a new trip)
 *   2. instant consumption (L/100km) x distance driven since the previous packet
 * It cannot see refills or theft: those need a real tank signal, or the user re-anchoring the level.
 */

const MAX_STEP_LITRES = 5.0;
const MAX_STEP_KM = 5.0;

function num(v) {
  const n = Number(v);
  return v != null && v !== '' && Number.isFinite(n) ? n : null;
}

/** Litres burned between two consecutive OBD readings; also says which source gave the answer. */
function burnedBetween(prev, curr) {
  if (!prev) return { litres: 0, source: 'none' };

  const tripPrev = num(prev.tripFuelLitres);
  const tripCurr = num(curr.tripFuelLitres);
  if (tripPrev !== null && tripCurr !== null && tripCurr >= 0) {
    const d = tripCurr >= tripPrev ? tripCurr - tripPrev : tripCurr; // drop = new trip
    if (d >= 0 && d <= MAX_STEP_LITRES) return { litres: d, source: 'counter' };
  }

  const odoPrev = num(prev.totalOdometerKm);
  const odoCurr = num(curr.totalOdometerKm);
  const l100 = num(curr.instantFuelL100km);
  if (odoPrev !== null && odoCurr !== null && l100 !== null) {
    const km = odoCurr - odoPrev;
    if (km > 0 && km <= MAX_STEP_KM) return { litres: (km * l100) / 100, source: 'distance' };
  }
  return { litres: 0, source: 'none' };
}

/**
 * @param {{ level: number, capacity: number, prev: object|null }} state
 * @param {object} obd reading with tripFuelLitres, totalOdometerKm, instantFuelL100km
 */
function stepTank(state, obd) {
  const { litres, source } = burnedBetween(state.prev, obd);
  const level = Math.max(0, state.level - litres);
  return {
    state: { level, capacity: state.capacity, prev: obd },
    burnedL: litres,
    source,
    levelL: level,
    percent: state.capacity > 0 ? Math.round((level / state.capacity) * 1000) / 10 : null
  };
}

module.exports = { burnedBetween, stepTank, MAX_STEP_LITRES, MAX_STEP_KM };
