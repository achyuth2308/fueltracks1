/**
 * Fuel Filter & Telematics Processing Engine
 * 
 * Provides 100% mathematical parity with the Fuel Analytics Chart:
 * 1. Sensor ADC/BLE Calibration (Auto, Manual, Direct).
 * 2. Speed-Adaptive Anti-Slosh Filter (Window 5 Median + Conditional EMA).
 * 3. Physical Reality Normalization (Ramp Refuel & Theft Window Verification).
 * 4. Mileage (km/L) & Engine Burn (L/h) calculation.
 */

'use strict';

const { computeFuelGraph, sampleLikeGraph } = require('../../frontend/src/utils/fuelGraphLogic.js');

/**
 * Haversine formula for calculating distance in kilometers between two GPS coordinates
 */
function haversine(lat1, lon1, lat2, lon2) {
  if (!lat1 || !lon1 || !lat2 || !lon2) return 0;
  const R = 6371; // Earth radius in km
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
            Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function resolveTankCapacity(vehicle) {
  const meta = vehicle?.metadata || {};
  const cal = meta.fuelCalibration || meta.fuel || {};
  if (cal.tanks && typeof cal.tanks === 'object') {
    const tVals = Object.values(cal.tanks);
    const sumCap = tVals.reduce((sum, t) => sum + (parseFloat(t.tankSize) || 0), 0);
    if (sumCap > 0) return sumCap;
  }
  return parseFloat(cal.tankSize || meta.tankSize || meta.tankCapacity || meta.fuelCapacity) || 400;
}

/**
 * Calibrates raw fuel sensor reading into Litres according to vehicle metadata
 */
function calibrateFuelValue(rawFuel, pointDeviceTime, vehicle, preCalHasRawAdc = true) {
  if (rawFuel == null || isNaN(rawFuel)) return null;
  const num = parseFloat(rawFuel);
  if (isNaN(num)) return null;

  // Disconnect & Open-Circuit Guard:
  // BLE offline sends 32767 (0x7FFF), open-circuit analog sends 0 or near 0.
  if (num <= 0 || num === 32767 || num === 0x7FFF) return null;

  const meta = vehicle?.metadata || {};
  const tankCapacity = resolveTankCapacity(vehicle);
  const cal = meta.fuelCalibration || meta.fuel || {};
  const calUpdatedAt = cal.updatedAt ? new Date(cal.updatedAt).getTime() : 0;
  const ptTime = pointDeviceTime ? new Date(pointDeviceTime).getTime() : 0;

  const points = cal.calibrationPoints || cal.tanks?.['1']?.calibrationPoints || cal.tanks?.tank1?.calibrationPoints || [];
  let minCalibratedLtr = 0;
  let minCalibratedAdc = 0;
  let sortedPoints = [];
  if (Array.isArray(points) && points.length >= 2) {
    sortedPoints = points
      .map(p => ({
        adc: parseFloat(p.adcValue !== undefined ? p.adcValue : (p.frequency !== undefined ? p.frequency : p.volt)),
        ltr: parseFloat(p.litres)
      }))
      .filter(p => !isNaN(p.adc) && !isNaN(p.ltr))
      .sort((a, b) => a.adc - b.adc);

    if (sortedPoints.length >= 2) {
      minCalibratedLtr = sortedPoints[0].ltr;
      minCalibratedAdc = sortedPoints[0].adc;
    }
  }

  // Open-Circuit / Disconnected Sensor Floor:
  // If the lowest calibration point is at ground / 0 ADC (<= 20 ADC), receiving num <= minCalibratedLtr
  // represents an open circuit / unplugged probe (0 Volts), NOT real fuel!
  if (minCalibratedLtr > 0 && minCalibratedAdc <= 20 && num <= minCalibratedLtr) {
    return null;
  }

  // If point was recorded after calibration was configured AND is within reasonable tank limits,
  // it was already calibrated by the ingestion pipeline.
  const isAfterCalibration = calUpdatedAt > 0 && ptTime >= calUpdatedAt;
  if (isAfterCalibration && num <= tankCapacity * 1.15) {
    return Math.round(num * 10) / 10;
  }

  const sCalType = cal.calibrateType || 'Auto';

  // 1. Direct Calibration (Technoton / Jointech / BLE direct)
  if (sCalType === 'Direct') {
    const mult = parseFloat(cal.directMultiplier ?? 1.0) || 1.0;
    const offset = parseFloat(cal.directOffset ?? 0.0) || 0.0;
    const unit = cal.directUnit || 'Litres';
    const scaled = (num * mult) + offset;
    if (unit === 'Percentage' && tankCapacity > 0) {
      return Math.max(0, Math.min(tankCapacity, Math.round(((scaled / 100) * tankCapacity) * 10) / 10));
    }
    return Math.max(0, tankCapacity > 0 ? Math.min(tankCapacity, Math.round(scaled * 10) / 10) : Math.round(scaled * 10) / 10);
  }

  // 2. Manual Calibration (Points table)
  if (sortedPoints.length >= 2) {
    if (sortedPoints[0].adc > 50 && num < sortedPoints[0].adc * 0.4) {
      return null;
    }
    if ((isAfterCalibration || preCalHasRawAdc === false) && num <= sortedPoints[sortedPoints.length - 1].ltr * 1.1) {
      return Math.round(num * 10) / 10;
    }
    if (num <= sortedPoints[0].adc) return sortedPoints[0].ltr;
    if (num >= sortedPoints[sortedPoints.length - 1].adc) return sortedPoints[sortedPoints.length - 1].ltr;

    for (let i = 0; i < sortedPoints.length - 1; i++) {
      const p1 = sortedPoints[i];
      const p2 = sortedPoints[i + 1];
      if (num >= p1.adc && num <= p2.adc) {
        const range = p2.adc - p1.adc;
        const ratio = range !== 0 ? (num - p1.adc) / range : 0;
        const val = p1.ltr + ratio * (p2.ltr - p1.ltr);
        return Math.max(0, Math.min(tankCapacity, Math.round(val * 10) / 10));
      }
    }
  }

  // 3. Auto Calibration (minAdc -> maxAdc)
  const emptyAdc = parseFloat(cal.minAdc ?? meta.fuelEmptyAdc ?? 0);
  const fullAdc = parseFloat(cal.maxAdc ?? meta.fuelFullAdc ?? 4095);
  if (tankCapacity > 0 && fullAdc !== emptyAdc && !isNaN(emptyAdc) && !isNaN(fullAdc)) {
    if (emptyAdc > 50 && num < emptyAdc * 0.4) {
      return null;
    }
    if (num > tankCapacity * 1.15 || (!isAfterCalibration && preCalHasRawAdc !== false)) {
      let frac = (num - emptyAdc) / (fullAdc - emptyAdc);
      frac = Math.max(0, Math.min(1, frac));
      return Math.round((tankCapacity * frac) * 10) / 10;
    }
  }

  // Fallback
  if (num > 1000) return Math.round((num / 10) * 10) / 10;
  return Math.max(0, Math.min(tankCapacity, Math.round(num * 10) / 10));
}

/**
 * Processes a sequence of GPS points for a vehicle and extracts exact Filtered Fuel metrics
 * 
 * @param {Array} points - Array of GPS points { device_time, fuel, speed, ignition, lat, lng, odometer }
 * @param {Object} vehicle - Vehicle object with metadata
 * @returns {Object} Comprehensive filtered fuel metrics matching Fuel Analytics Chart
 */
function processVehicleFuelHistory(points, vehicle, options = {}) {
  if (!Array.isArray(points) || points.length === 0) {
    return {
      start_fuel: null,
      end_fuel: null,
      total_refill: 0,
      total_theft: 0,
      consumption: 0,
      distance_travelled: 0,
      kmpl: null,
      lph: null,
      running_seconds: 0,
      idle_seconds: 0,
      stopped_seconds: 0,
      engine_on_seconds: 0,
      max_speed: 0,
      avg_speed: 0,
      refuels: [],
      thefts: [],
      start_lat: null,
      start_lng: null,
      end_lat: null,
      end_lng: null,
      refill_location: null
    };
  }

  const meta = vehicle?.metadata || {};
  const tankCapacity = resolveTankCapacity(vehicle);
  const fuelCfg = meta.fuelConfig || {};
  const cal = meta.fuelCalibration || meta.fuel || {};
  const calPoints = cal.calibrationPoints || cal.tanks?.['1']?.calibrationPoints || cal.tanks?.tank1?.calibrationPoints || [];
  let minCalibratedLtr = 0;
  if (Array.isArray(calPoints) && calPoints.length >= 2) {
    const sp = calPoints
      .map(p => ({
        adc: parseFloat(p.adcValue !== undefined ? p.adcValue : (p.frequency !== undefined ? p.frequency : p.volt)),
        ltr: parseFloat(p.litres)
      }))
      .filter(p => !isNaN(p.adc) && !isNaN(p.ltr))
      .sort((a, b) => a.adc - b.adc);
    if (sp.length >= 2) {
      minCalibratedLtr = sp[0].ltr;
    }
  }

  // Thresholds matching FuelAnalyticsPage.jsx: fuelCalibration.minFilling || 9.0 & minTheft || 5.0
  const refuelThreshold = parseFloat(cal.minFilling) || 9.0;
  const theftThreshold = parseFloat(cal.minTheft) || 5.0;

  // Sort chronologically
  const sorted = [...points].sort((a, b) => new Date(a.device_time) - new Date(b.device_time));

  const requestedSensor = (options?.sensor === 1 || options?.sensor === '1') ? 1
    : ((options?.sensor === 2 || options?.sensor === '2') ? 2 : null);

  // 1. Raw Fuel Calibration

  // The fuel graph's own calculation, so reports and the graph follow the same rules.
  const graphPoints = sampleLikeGraph(sorted);
  const hasMultiTankCfg = Boolean(cal.tanks && (cal.tanks['2'] || cal.tanks[2]));
  const hasDualSensorPts = graphPoints.some(pt => {
    const tMap = pt?.tanks && typeof pt.tanks === 'object' ? pt.tanks : null;
    if (!tMap) return false;
    return Boolean(tMap['2'] || tMap[2] || tMap['1']?.sensor2Litres != null || tMap[1]?.sensor2Litres != null);
  });
  const isDualVehicle = hasMultiTankCfg || hasDualSensorPts;
  const isMultiTank = hasMultiTankCfg || graphPoints.some(pt => pt?.tanks && (pt.tanks['2'] || pt.tanks[2]));

  const resolvePerTankCap = (idx) => {
    if (isMultiTank) {
      const tCfg = cal.tanks?.[String(idx)] || cal.tanks?.[idx];
      const c = parseFloat(tCfg?.tankSize);
      if (!isNaN(c) && c > 0) return c;
    }
    return tankCapacity;
  };
  const extractSensorSeries = (idx, cap) => graphPoints.map(pt => {
    const tMap = pt?.tanks && typeof pt.tanks === 'object' ? pt.tanks : null;
    if (!tMap) return null;
    if (isMultiTank) {
      const tObj = idx === 2 ? (tMap[2] || tMap['2']) : (tMap[1] || tMap['1']);
      if (!tObj) return null;
      const raw = tObj.litres != null ? Number(tObj.litres) : (tObj.sensor1Litres != null ? Number(tObj.sensor1Litres) : null);
      return (raw != null && !isNaN(raw) && raw >= 0) ? Math.min(cap, Math.round(raw * 10) / 10) : null;
    }
    const t1Obj = tMap[1] || tMap['1'];
    if (!t1Obj) return null;
    const raw = idx === 2 ? Number(t1Obj.sensor2Litres) : Number(t1Obj.sensor1Litres);
    return (!isNaN(raw) && raw >= 0) ? Math.min(cap, Math.round(raw * 10) / 10) : null;
  });

  const calUpdatedAtMs = cal.updatedAt ? new Date(cal.updatedAt).getTime() : 0;
  const preCalHasRawAdc = calUpdatedAtMs > 0 && graphPoints.some(pt => {
    const t = pt?.device_time ? new Date(pt.device_time).getTime() : 0;
    if (!(t > 0 && t < calUpdatedAtMs)) return false;
    const rawVal = parseFloat(pt.fuel);
    return !isNaN(rawVal) && rawVal !== 32767 && rawVal !== 0x7FFF && rawVal > tankCapacity * 1.15;
  });

  let effectiveCap = tankCapacity;
  let graphFuels;
  if (requestedSensor && isDualVehicle) {
    effectiveCap = resolvePerTankCap(requestedSensor);
    graphFuels = extractSensorSeries(requestedSensor, effectiveCap);
  } else {
    graphFuels = graphPoints.map(pt => pt.fuel != null ? calibrateFuelValue(pt.fuel, pt.device_time, vehicle, preCalHasRawAdc) : null);
  }
  const graph = computeFuelGraph(graphPoints, graphFuels, { tankCapacity: effectiveCap, refuelThreshold, theftThreshold, minCalibratedLtr });
  const { normalizedFuels } = graph;
  const hasValidCoords = (p) => {
    if (!p) return false;
    const la = parseFloat(p.lat);
    const ln = parseFloat(p.lng);
    return Number.isFinite(la) && Number.isFinite(ln) && (Math.abs(la) > 0.001 || Math.abs(ln) > 0.001);
  };
  const describe = (ev) => {
    const startPt = graphPoints[ev.startIdx];
    const endPt = graphPoints[ev.endIdx];
    const on = (p) => p.ignition === 1 || p.ignition === true || p.ignition === 'true';
    let locPt = hasValidCoords(startPt) ? startPt : null;
    if (!locPt) {
      for (let idx = ev.startIdx + 1; idx <= ev.endIdx; idx++) {
        if (hasValidCoords(graphPoints[idx])) {
          locPt = graphPoints[idx];
          break;
        }
      }
    }
    return {
      ...ev,
      startTime: startPt.device_time,
      endTime: endPt.device_time,
      lat: locPt ? locPt.lat : (startPt.lat || endPt.lat || null),
      lng: locPt ? locPt.lng : (startPt.lng || endPt.lng || null),
      odometer: endPt.odometer ?? startPt.odometer ?? null,
      engineOn: on(startPt) || on(endPt)
    };
  };
  const refuelEvents = graph.refuels.map(describe);
  const dropEvents = graph.drops.map(describe);

  let cumulativeDist = 0;
  let maxSpd = 0;
  let sumSpd = 0;
  let speedSamples = 0;
  let runningSec = 0;
  let idleSec = 0;
  let stoppedSec = 0;
  let engineOnSec = 0;

  for (let i = 0; i < sorted.length; i++) {
    const pt = sorted[i];
    const rawSpeed = parseFloat(pt.speed) || 0;
    const ign = pt.ignition === true || pt.ignition === 'true' || pt.ignition === 1;

    // Distance & Operating Time
    if (i > 0) {
      const prevPt = sorted[i - 1];
      if (pt.lat && pt.lng && prevPt.lat && prevPt.lng) {
        const segDist = haversine(prevPt.lat, prevPt.lng, pt.lat, pt.lng);
        if (segDist > 0.005 && segDist < 10) {
          cumulativeDist += segDist;
        }
      }

      const prevTime = new Date(prevPt.device_time).getTime();
      const currTime = new Date(pt.device_time).getTime();
      if (currTime > prevTime) {
        const segSec = Math.min(900, Math.max(0, (currTime - prevTime) / 1000));
        if (rawSpeed > 6.0) {
          runningSec += segSec;
          engineOnSec += segSec;
        } else if (ign) {
          idleSec += segSec;
          engineOnSec += segSec;
        } else {
          stoppedSec += segSec;
        }
      }
    }

    if (rawSpeed > maxSpd) maxSpd = rawSpeed;
    sumSpd += rawSpeed;
    speedSamples++;
  }

  // Start & End Fuel from Normalized Fuel curve
  const validNorms = normalizedFuels.filter(p => p != null);
  const startF = validNorms.length > 0 ? validNorms[0] : 0;
  const endF = validNorms.length > 0 ? validNorms[validNorms.length - 1] : 0;
  const totalRefueled = refuelEvents.reduce((acc, r) => acc + (r.liters || 0), 0);
  const totalTheft = dropEvents.reduce((acc, d) => acc + (d.liters || 0), 0);
  const grossConsumed = Math.max(0, (startF + totalRefueled) - endF - totalTheft); // stolen fuel was not consumed
  const netDistance = Math.round(cumulativeDist * 10) / 10;
  const mileage = (grossConsumed > 0 && netDistance > 0)
    ? Math.round((netDistance / grossConsumed) * 100) / 100
    : null;

  const engineHours = engineOnSec / 3600;
  const burnRate = (grossConsumed > 0 && engineHours > 0)
    ? Math.round((grossConsumed / engineHours) * 100) / 100
    : null;

  const firstPt = sorted[0];
  const lastPt = sorted[sorted.length - 1];
  const lastRefill = refuelEvents.length > 0 ? refuelEvents[refuelEvents.length - 1] : null;

  // Additive per-tank / per-sensor breakdown (only computed on combined view when points carry dual-tank/dual-sensor telemetry)
  let tankBreakdown = null;
  if (!requestedSensor && isDualVehicle) {

    const summarizeTank = (idx) => {
      const cap = resolvePerTankCap(idx);
      const series = extractSensorSeries(idx, cap);
      if (series.filter(v => v != null).length < 2) return null;
      const tg = computeFuelGraph(graphPoints, series, { tankCapacity: cap, refuelThreshold, theftThreshold, minCalibratedLtr });
      const norms = tg.normalizedFuels.filter(v => v != null);
      const sf = norms.length > 0 ? norms[0] : 0;
      const ef = norms.length > 0 ? norms[norms.length - 1] : 0;
      const tr = tg.refuels.reduce((a, r) => a + (r.liters || 0), 0);
      const tt = tg.drops.reduce((a, d) => a + (d.liters || 0), 0);
      return {
        start_fuel: Math.round(sf * 10) / 10,
        end_fuel: Math.round(ef * 10) / 10,
        total_refill: Math.round(tr * 10) / 10,
        total_theft: Math.round(tt * 10) / 10,
        consumption: Math.round(Math.max(0, sf + tr - ef - tt) * 100) / 100,
        refuels: tg.refuels.map(describe),
        thefts: tg.drops.map(describe)
      };
    };

    const t1 = summarizeTank(1);
    const t2 = summarizeTank(2);
    if (t1 || t2) {
      tankBreakdown = { isMultiTank, tank1: t1, tank2: t2 };
    }
  }

  return {
    start_fuel: Math.round(startF * 10) / 10,
    end_fuel: Math.round(endF * 10) / 10,
    total_refill: Math.round(totalRefueled * 10) / 10,
    total_theft: Math.round(totalTheft * 10) / 10,
    consumption: Math.round(grossConsumed * 100) / 100,
    distance_travelled: netDistance,
    kmpl: mileage,
    lph: burnRate,
    running_seconds: Math.round(runningSec),
    idle_seconds: Math.round(idleSec),
    stopped_seconds: Math.round(stoppedSec),
    engine_on_seconds: Math.round(engineOnSec),
    max_speed: Math.round(maxSpd),
    avg_speed: speedSamples > 0 ? Math.round(sumSpd / speedSamples) : 0,
    sensor_fault: false,
    refuels: refuelEvents,
    thefts: dropEvents,
    tankBreakdown,
    start_lat: firstPt?.lat || null,
    start_lng: firstPt?.lng || null,
    end_lat: lastPt?.lat || null,
    end_lng: lastPt?.lng || null,
    refill_lat: lastRefill?.lat || null,
    refill_lng: lastRefill?.lng || null
  };
}

/**
 * Single source of truth for "does this vehicle have fuel telemetry".
 * Mirrors the hasFuelCap heuristic previously inlined in reportService so the
 * nightly fuel rollup and the consolidated report agree on exactly which
 * vehicles get fuel_daily coverage.
 * Accepts { metadata, name|vehicle_name, model, is_dispenser, is_generator }.
 */
function hasFuelCapability(v) {
  if (!v) return false;
  let meta = v.metadata || {};
  if (typeof meta === 'string') {
    try { meta = JSON.parse(meta); } catch { meta = {}; }
  }
  const name = String(v.name || v.vehicle_name || '');
  const model = String(v.model || '');
  const lcName = name.toLowerCase();
  const lcModel = model.toLowerCase();
  const lcCat = String(meta.vehicleCategory || '').toLowerCase();
  const lcMode = String(meta.modeOfVehicle || '').toLowerCase();

  const isDispenser =
    v.is_dispenser === true ||
    lcCat.includes('dispenser') || lcCat.includes('bowser') ||
    lcCat.includes('fkpcm') ||
    lcModel.includes('dispenser') || lcModel.includes('bowser') ||
    lcName.includes('dispenser') || lcName.includes('bowser') || lcName.includes('fkpcm');
  const isGenerator =
    v.is_generator === true ||
    lcCat.includes('generator') || lcMode.includes('generator') ||
    lcModel.includes('generator') || lcName.includes('generator');

  const sensorNum = String(meta.sensorNo || meta.sensorNumber || '').trim();
  return (
    isDispenser ||
    isGenerator ||
    meta.hasFuel === true ||
    meta.hasFuel === 'true' ||
    meta.fuel_sensor === true ||
    meta.has_fuel_sensor === true ||
    meta.hasFuelSensor === true ||
    meta.hasFuelSensor === 'YES' ||
    meta.fuelSensor === true ||
    meta.fuelSensor === 'YES' ||
    meta.fuelCalibration != null ||
    meta.fuelConfig != null ||
    (sensorNum !== '' && sensorNum !== '0') ||
    parseFloat(meta.fuelCapacity || meta.tankSize || meta.tank_size || meta.tankCapacity || 0) > 0 ||
    lcName.includes('fuel') ||
    lcName.includes('sensor') ||
    lcName.includes('tank') ||
    lcName.includes('fmb') ||
    lcName.includes('fkpcm')
  );
}

module.exports = {
  haversine,
  calibrateFuelValue,
  processVehicleFuelHistory,
  hasFuelCapability
};
