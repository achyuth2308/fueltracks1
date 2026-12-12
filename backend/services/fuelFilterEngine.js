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
function calibrateFuelValue(rawFuel, pointDeviceTime, vehicle) {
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
    if (isAfterCalibration && num <= sortedPoints[sortedPoints.length - 1].ltr * 1.1) {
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
    if (num > tankCapacity * 1.15 || !isAfterCalibration) {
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
function processVehicleFuelHistory(points, vehicle) {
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

  // 1. Raw Fuel Calibration
  const rawFuels = sorted.map(pt => pt.fuel != null ? calibrateFuelValue(pt.fuel, pt.device_time, vehicle) : null);

  // 2. Speed-Adaptive Anti-Slosh Filter: Window 5 Median + Conditional EMA -> "Filtered Fuel"
  const filteredFuels = new Array(sorted.length).fill(null);
  let lastEma = null;

  // Seed lastEma with first valid non-null fuel point in dataset above calibration floor
  const firstValidRaw = rawFuels.find(f => f != null && f > (minCalibratedLtr || 0));
  if (firstValidRaw != null) {
    lastEma = firstValidRaw;
  }

  for (let i = 0; i < sorted.length; i++) {
    const windowVals = [];
    for (let w = Math.max(0, i - 2); w <= Math.min(sorted.length - 1, i + 2); w++) {
      if (rawFuels[w] != null) windowVals.push(rawFuels[w]);
    }
    if (windowVals.length > 0) {
      windowVals.sort((a, b) => a - b);
      const median = windowVals[Math.floor(windowVals.length / 2)];
      const spd = parseFloat(sorted[i]?.speed) || 0;

      if (lastEma == null) {
        lastEma = median;
      } else if (spd <= 6.0) {
        // Stationary at bunk or parked: no road slosh waves.
        // Disconnect cliff & clamping spike guards (parity with FuelAnalyticsPage.jsx):
        const isSuddenCollapse = (lastEma - median) > (tankCapacity * 0.35) && median <= (minCalibratedLtr + 5);
        const isGlitchSpike = tankCapacity > 0 && lastEma < (tankCapacity * 0.70) && median >= (tankCapacity * 0.98);
        if (isSuddenCollapse || isGlitchSpike) {
          // Sensor disconnect or clamp glitch artifact: hold lastEma
        } else if (Math.abs(median - lastEma) >= 3.0) {
          lastEma = median;
        } else {
          lastEma = (0.5 * median) + (0.5 * lastEma);
        }
      } else {
        // Moving on road: heavy EMA filter rejects highway liquid slosh ripples
        lastEma = (0.25 * median) + (0.75 * lastEma);
      }
      filteredFuels[i] = Math.max(0, Math.min(tankCapacity, Math.round(lastEma * 10) / 10));
    } else {
      filteredFuels[i] = lastEma;
    }
  }

  // 3. Physical Reality Normalization (Ramp Refuel & Theft Window Verification)
  const normalizedFuels = new Array(sorted.length).fill(null);
  const refuelEvents = [];
  const dropEvents = [];

  const firstValidFiltered = filteredFuels.find(f => f != null);
  let currentNormalized = firstValidFiltered != null ? firstValidFiltered : 0;

  // Pre-compute ignition-state transition pairs for slant-parking theft detection
  const PRE_POST_WINDOW = 5 * 60 * 1000;
  const ignOffTransitionFuel = new Map();
  const ignOnTransitionFuel = new Map();

  for (let i = 1; i < sorted.length; i++) {
    const prevIgnOn = sorted[i - 1].ignition === true || sorted[i - 1].ignition === 'true' || sorted[i - 1].ignition === 1;
    const currIgnOn = sorted[i].ignition === true || sorted[i].ignition === 'true' || sorted[i].ignition === 1;
    const tCurr = new Date(sorted[i].device_time).getTime();

    if (prevIgnOn && !currIgnOn) {
      const preFuels = [];
      for (let j = i - 1; j >= 0; j--) {
        const tJ = new Date(sorted[j].device_time).getTime();
        if (tCurr - tJ > PRE_POST_WINDOW) break;
        if (filteredFuels[j] != null) preFuels.push(filteredFuels[j]);
      }
      if (preFuels.length > 0) {
        ignOffTransitionFuel.set(i, preFuels.reduce((s, v) => s + v, 0) / preFuels.length);
      }
    }

    if (!prevIgnOn && currIgnOn) {
      const postFuels = [];
      for (let j = i; j < sorted.length; j++) {
        const tJ = new Date(sorted[j].device_time).getTime();
        if (tJ - tCurr > PRE_POST_WINDOW) break;
        if (filteredFuels[j] != null) postFuels.push(filteredFuels[j]);
      }
      if (postFuels.length > 0) {
        ignOnTransitionFuel.set(i, postFuels.reduce((s, v) => s + v, 0) / postFuels.length);
      }
    }
  }

  const offToOnPairs = [];
  const offIdxs = Array.from(ignOffTransitionFuel.keys()).sort((a, b) => a - b);
  const onIdxs = Array.from(ignOnTransitionFuel.keys()).sort((a, b) => a - b);
  for (const offIdx of offIdxs) {
    const nextOnIdx = onIdxs.find(idx => idx > offIdx);
    if (nextOnIdx !== undefined) {
      offToOnPairs.push({
        offIdx,
        onIdx: nextOnIdx,
        preFuel: ignOffTransitionFuel.get(offIdx),
        postFuel: ignOnTransitionFuel.get(nextOnIdx)
      });
    }
  }

  const confirmedTheftWindows = new Set();
  for (const pair of offToOnPairs) {
    if (pair.preFuel - pair.postFuel >= theftThreshold) {
      confirmedTheftWindows.add(pair.offIdx);
    }
  }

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
    const fVal = filteredFuels[i];

    if (fVal != null) {
      const diff = fVal - currentNormalized;
      let rampHandled = false;

      // Refuel detection
      if (rawSpeed <= 6.0 && diff >= 2.0) {
        const tStart = new Date(pt.device_time).getTime();
        let maxRampVal = fVal;
        let maxRampIdx = i;
        let k = i + 1;
        let firstMoveTime = null;

        while (k < sorted.length) {
          const nextPt = sorted[k];
          const nextSpd = parseFloat(nextPt.speed) || 0;
          const nextTime = new Date(nextPt.device_time).getTime();

          if ((nextTime - tStart) > 25 * 60 * 1000) break;

          const nextF = filteredFuels[k];

          // Vehicle moved: allow up to 3 minutes of post-departure settling
          // while the fuel curve is still rising (catches foam/EMA lag after leaving pump).
          if (nextSpd > 6.0) {
            if (firstMoveTime === null) firstMoveTime = nextTime;
            if ((nextTime - firstMoveTime) > 3 * 60 * 1000) break;
            if (nextF == null || nextF <= maxRampVal) break;
          }

          if (nextF != null && nextF > maxRampVal) {
            maxRampVal = nextF;
            maxRampIdx = k;
          }
          k++;
        }

        const cumRise = maxRampVal - currentNormalized;
        const tEnd = new Date(sorted[maxRampIdx].device_time).getTime();

        // 4-5 CONSECUTIVE PACKETS VERIFICATION:
        // Strictly observe 4 to 5 consecutive packets instead of elapsed seconds.
        // This eliminates discrepancies between raw and downsampled telematics packets.
        if (cumRise >= refuelThreshold) {
          let isStable = true;
          let stableCount = 0;
          const lookAhead = Math.min(sorted.length, maxRampIdx + 6);
          for (let s = maxRampIdx + 1; s < lookAhead; s++) {
            const sf = filteredFuels[s];
            if (sf == null) continue;
            if (sf < currentNormalized + (cumRise * 0.5)) {
              isStable = false;
              break;
            }
            stableCount++;
          }

          // TIME-BASED SUSTAIN (2026-12-10): the 4-5 packet check above only spans ~20 s. Fuel sensors on engine start /
          // pull-away jump +10..17 L for a few seconds and fall back within minutes, which was reported as a refill every
          // time the engine started. A real refill stays: the typical level 2-8 minutes after the ramp must still be well above the start.
          // Sensor dropout recovery guard (parity with the live alert): a "refill" that starts from ~empty is the sensor
          // coming back after reading ~0, not fuel going in.
          if (currentNormalized <= Math.max(3, tankCapacity * 0.02)) isStable = false;
          if (isStable) {
            const med = (arr) => { arr.sort((x, y) => x - y); return arr[Math.floor(arr.length / 2)]; };
            // typical level BEFORE the rise (up to 6 min before) and AFTER it (2-8 min after the ramp), on raw readings
            const before = [];
            for (let s1 = i - 1; s1 >= 0; s1--) {
              const t1 = new Date(sorted[s1].device_time).getTime();
              if (tStart - t1 > 6 * 60 * 1000) break;
              if (rawFuels[s1] != null) before.push(rawFuels[s1]);
            }
            const later = [];
            for (let s2 = maxRampIdx + 1; s2 < sorted.length; s2++) {
              const t2 = new Date(sorted[s2].device_time).getTime();
              if (t2 < tEnd + 2 * 60 * 1000) continue;
              if (t2 > tEnd + 8 * 60 * 1000) break;
              if (rawFuels[s2] != null) later.push(rawFuels[s2]);
            }
            if (later.length >= 5) {
              const medLater = med(later);
              const baseLevel = before.length >= 5 ? med(before) : currentNormalized;
              if (medLater < baseLevel + Math.max(cumRise * 0.6, refuelThreshold * 0.8)) isStable = false;
            }
          }

          const minRequired = Math.min(4, sorted.length - 1 - maxRampIdx);
          if (isStable && stableCount >= minRequired) {
            rampHandled = true;
            const refuelLiters = Math.round(cumRise * 10) / 10;
            const durMin = Math.max(1, Math.round((tEnd - tStart) / 60000));
            const startFuelVal = Math.round(currentNormalized * 10) / 10;
            const endFuelVal = Math.round(maxRampVal * 10) / 10;

            const startPt = pt;
            const endPt = sorted[maxRampIdx];
            const latVal = endPt.lat || startPt.lat || null;
            const lngVal = endPt.lng || startPt.lng || null;
            const odometerVal = endPt.odometer ?? startPt.odometer ?? null;
            const engineOnVal = Boolean(startPt.ignition === 1 || startPt.ignition === true || endPt.ignition === 1 || endPt.ignition === true);

            refuelEvents.push({
              id: refuelEvents.length + 1,
              startIdx: i,
              endIdx: maxRampIdx,
              startTime: pt.device_time,
              endTime: sorted[maxRampIdx].device_time,
              startFuel: startFuelVal,
              endFuel: endFuelVal,
              liters: refuelLiters,
              durationMin: durMin,
              lat: latVal,
              lng: lngVal,
              odometer: odometerVal,
              engineOn: engineOnVal
            });

            for (let fillIdx = i; fillIdx <= maxRampIdx; fillIdx++) {
              if (filteredFuels[fillIdx] != null) {
                currentNormalized = Math.max(currentNormalized, filteredFuels[fillIdx]);
              }
              normalizedFuels[fillIdx] = Math.max(0, Math.min(tankCapacity, Math.round(currentNormalized * 10) / 10));
            }
            currentNormalized = maxRampVal;
            i = maxRampIdx;
            continue;
          }
        }
      }

      // Theft / drain detection
      if (!rampHandled && rawSpeed <= 6.0 && !ign && diff <= -2.0) {
        let isConfirmedTheft = false;
        for (const pair of offToOnPairs) {
          if (i >= pair.offIdx && i < pair.onIdx) {
            if (confirmedTheftWindows.has(pair.offIdx)) {
              isConfirmedTheft = true;
            }
            break;
          }
        }

        if (!isConfirmedTheft) {
          // 2026-12-10: theft without an ignition off->on pair (usual siphoning): vehicle must stay parked, engine off, for 10+ min after the drop
          const tNow = new Date(pt.device_time).getTime();
          let parkedMs = 0, lastT = tNow, brokeEarly = false;
          for (let q = i + 1; q < sorted.length; q++) {
            const tq = new Date(sorted[q].device_time).getTime();
            const igq = sorted[q].ignition === true || sorted[q].ignition === 'true' || sorted[q].ignition === 1;
            if (igq || (parseFloat(sorted[q].speed) || 0) > 6.0) { brokeEarly = true; break; }
            lastT = tq; parkedMs = lastT - tNow;
            if (parkedMs >= 10 * 60 * 1000) break;
          }
          if (parkedMs >= 10 * 60 * 1000) isConfirmedTheft = true;
        }

        if (isConfirmedTheft) {
          const tStart = new Date(pt.device_time).getTime();
          let minRampVal = fVal;
          let minRampIdx = i;
          let k = i + 1;

          while (k < sorted.length) {
            const nextPt = sorted[k];
            const nextSpd = parseFloat(nextPt.speed) || 0;
            const nextIgn = nextPt.ignition === true || nextPt.ignition === 'true' || nextPt.ignition === 1;
            const nextTime = new Date(nextPt.device_time).getTime();

            if ((nextTime - tStart) > 25 * 60 * 1000) break;
            if (nextSpd > 6.0 || nextIgn) break;

            const nextF = filteredFuels[k];
            if (nextF != null && nextF < minRampVal) {
              minRampVal = nextF;
              minRampIdx = k;
            }
            k++;
          }

          const cumDrop = currentNormalized - minRampVal;
          const tEnd = new Date(sorted[minRampIdx].device_time).getTime();

          // 4-5 CONSECUTIVE PACKETS VERIFICATION FOR THEFT:
          if (cumDrop >= theftThreshold) {
            let isStable = true;
            let stableCount = 0;
            const lookAhead = Math.min(sorted.length, minRampIdx + 6);
            for (let s = minRampIdx + 1; s < lookAhead; s++) {
              const sf = filteredFuels[s];
              if (sf == null) continue;
              if (sf > currentNormalized - (cumDrop * 0.5)) {
                isStable = false;
                break;
              }
              stableCount++;
            }

            const minRequired = Math.min(4, sorted.length - 1 - minRampIdx);
            // Sensor cut-out guard: a collapse to ~empty is a disconnected/dead sensor, not siphoning
            if (minRampVal <= Math.max(3, tankCapacity * 0.03)) isStable = false;
            if (isStable) {
              const med = (arr) => { arr.sort((x, y) => x - y); return arr[Math.floor(arr.length / 2)]; };
              const before = [];
              for (let s1 = i - 1; s1 >= 0; s1--) {
                if (tStart - new Date(sorted[s1].device_time).getTime() > 6 * 60 * 1000) break;
                if (rawFuels[s1] != null) before.push(rawFuels[s1]);
              }
              const later = [];
              for (let s2 = minRampIdx + 1; s2 < sorted.length; s2++) {
                const t2 = new Date(sorted[s2].device_time).getTime();
                if (t2 < tEnd + 2 * 60 * 1000) continue;
                if (t2 > tEnd + 8 * 60 * 1000) break;
                if (rawFuels[s2] != null) later.push(rawFuels[s2]);
              }
              if (later.length >= 3) {
                const baseLevel = before.length >= 3 ? med(before) : currentNormalized;
                if (med(later) > baseLevel - Math.max(cumDrop * 0.6, theftThreshold * 0.8)) isStable = false;
              }
            }
            if (isStable && stableCount >= minRequired) {
              rampHandled = true;
              const dropLiters = Math.round(cumDrop * 10) / 10;
              const durMin = Math.max(1, Math.round((tEnd - tStart) / 60000));
              const startFuelVal = Math.round(currentNormalized * 10) / 10;
              const endFuelVal = Math.round(minRampVal * 10) / 10;

            const startPtTheft = pt;
            const endPtTheft = sorted[minRampIdx];
            const latValTheft = endPtTheft.lat || startPtTheft.lat || null;
            const lngValTheft = endPtTheft.lng || startPtTheft.lng || null;

            dropEvents.push({
              id: dropEvents.length + 1,
              startIdx: i,
              endIdx: minRampIdx,
              startTime: pt.device_time,
              endTime: sorted[minRampIdx].device_time,
              startFuel: startFuelVal,
              endFuel: endFuelVal,
              liters: dropLiters,
              durationMin: durMin,
              lat: latValTheft,
              lng: lngValTheft,
              odometer: endPtTheft.odometer ?? startPtTheft.odometer ?? null,
              engineOn: Boolean(startPtTheft.ignition === 1 || startPtTheft.ignition === true || endPtTheft.ignition === 1 || endPtTheft.ignition === true)
            });

            for (let fillIdx = i; fillIdx <= minRampIdx; fillIdx++) {
              if (filteredFuels[fillIdx] != null) {
                currentNormalized = Math.min(currentNormalized, filteredFuels[fillIdx]);
              }
              normalizedFuels[fillIdx] = Math.max(0, Math.min(tankCapacity, Math.round(currentNormalized * 10) / 10));
            }
            currentNormalized = minRampVal;
            i = minRampIdx;
            continue;
          }
        }
      }
    }

      // Motion & consumption rules (scale EMA decay by elapsed minutes so sampled multi-day curves don't lag)
      if (!rampHandled) {
        const dtMin = i > 0
          ? Math.max(1, Math.min(20, (new Date(pt.device_time).getTime() - new Date(sorted[i - 1].device_time).getTime()) / 60000))
          : 1;
        const moveAlpha = 1 - Math.pow(0.88, dtMin);
        const idleAlpha = 1 - Math.pow(0.92, dtMin);

        if (rawSpeed > 6.0) {
          if (diff >= refuelThreshold) {
            let sustainedCount = 0;
            let sampleCount = 0;
            const lookAhead = Math.min(sorted.length, i + 6);
            for (let j = i + 1; j < lookAhead; j++) {
              const fj = filteredFuels[j];
              if (fj != null) {
                sampleCount++;
                if (fj >= currentNormalized + (refuelThreshold * 0.6)) sustainedCount++;
              }
            }
            if (sampleCount === 0 || sustainedCount >= Math.ceil(sampleCount * 0.75)) {
              currentNormalized = fVal;
            }
          } else if (diff < 0) {
            currentNormalized = ((1 - moveAlpha) * currentNormalized) + (moveAlpha * fVal);
          }
        } else if (ign) {
          if (diff >= refuelThreshold) {
            let sustainedCount = 0;
            let sampleCount = 0;
            const lookAhead = Math.min(sorted.length, i + 6);
            for (let j = i + 1; j < lookAhead; j++) {
              const fj = filteredFuels[j];
              if (fj != null) {
                sampleCount++;
                if (fj >= currentNormalized + (refuelThreshold * 0.6)) sustainedCount++;
              }
            }
            if (sampleCount === 0 || sustainedCount >= Math.ceil(sampleCount * 0.75)) {
              currentNormalized = fVal;
            }
          } else if (diff < 0) {
            currentNormalized = ((1 - idleAlpha) * currentNormalized) + (idleAlpha * fVal);
          }
        } else {
          if (diff < 0 || Math.abs(diff) < refuelThreshold) {
            currentNormalized = ((1 - moveAlpha) * currentNormalized) + (moveAlpha * fVal);
          }
        }
      }
    }

    normalizedFuels[i] = Math.max(0, Math.min(tankCapacity, Math.round(currentNormalized * 10) / 10));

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
  // Ignore sensor-dropout readings (near-empty) when picking the day's start/end fuel
  const dropoutLvl = Math.max(3, tankCapacity * 0.02);
  const healthyNorms = validNorms.filter(x => x > dropoutLvl);
  const edgeNorms = healthyNorms.length > 0 ? healthyNorms : validNorms;
  const startF = edgeNorms.length > 0 ? edgeNorms[0] : 0;
  const endF = edgeNorms.length > 0 ? edgeNorms[edgeNorms.length - 1] : 0;

  // Sensor-fault day: a large share of the day's readings are near-empty (dropout), so theft and
  // consumption cannot be trusted. Report none rather than invent numbers.
  const rawFuelReadings = sorted.filter(p => p.fuel != null && Number(p.fuel) > 0);
  const nearEmptyShare = rawFuelReadings.length > 50
    ? rawFuelReadings.filter(p => Number(p.fuel) <= dropoutLvl).length / rawFuelReadings.length
    : 0;
  const sensorFault = nearEmptyShare >= 0.25;
  if (sensorFault) dropEvents.length = 0;

  // NET-LOSS RULE (2026-12-11): a parked "drop" that is undone is sensor wobble, not theft. Discard a drop when
  //  (a) within the next 12 h the fuel climbs back to within 3 L of where the drop started, or
  //  (b) it only falls back to a level the tank already had in the previous 12 h (it came down from a non-refill rise).
  let discardedDropLiters = 0;
  if (dropEvents.length > 0 && !sensorFault) {
    const HOUR12 = 12 * 3600 * 1000;
    const kept = [];
    for (const ev of dropEvents) {
      const tStartMs = new Date(ev.startTime).getTime();
      const tEndMs = new Date(ev.endTime).getTime();
      let recovered = false;
      let priorMin = Infinity;
      for (let j = 0; j < sorted.length; j++) {
        const rf = rawFuels[j];
        if (rf == null || !(rf > dropoutLvl)) continue;
        const tj = new Date(sorted[j].device_time).getTime();
        if (tj > tEndMs + 10 * 60 * 1000 && tj <= tEndMs + HOUR12 && rf >= ev.startFuel - 3) { recovered = true; break; }
        if (tj < tStartMs && tj >= tStartMs - HOUR12 && rf < priorMin) priorMin = rf;
      }
      const backToPriorLevel = priorMin !== Infinity && ev.startFuel - priorMin > 3 && ev.endFuel <= priorMin + 3;
      if (!recovered && !backToPriorLevel) kept.push(ev); else discardedDropLiters += (ev.liters || 0);
    }
    if (kept.length !== dropEvents.length) {
      dropEvents.length = 0;
      kept.forEach((e, n) => { e.id = n + 1; dropEvents.push(e); });
    }
  }

  // DRIVE-AWAY CHECK (2026-12-12): a tilted or loading vehicle can read high for many minutes and pass the checks
  // above. Real fuel is still there after the vehicle leaves; if the level has fallen back, it was never a refill.
  if (refuelEvents.length > 0 && !sensorFault) {
    const kept = [];
    for (const ev of refuelEvents) {
      const tEndMs = new Date(ev.endTime).getTime();
      let leftAt = null;
      const after = [];
      for (let j = ev.endIdx + 1; j < sorted.length; j++) {
        const p = sorted[j];
        const tj = new Date(p.device_time).getTime();
        if (leftAt === null) {
          if (tj - tEndMs > 6 * 3600 * 1000) break;
          if (parseFloat(p.speed) > 6 && ev.lat && ev.lng && p.lat && p.lng &&
              haversine(Number(ev.lat), Number(ev.lng), Number(p.lat), Number(p.lng)) > 0.5) leftAt = tj;
          continue;
        }
        if (tj - leftAt > 20 * 60 * 1000) break;
        if (tj - leftAt >= 2 * 60 * 1000 && rawFuels[j] != null && rawFuels[j] > dropoutLvl) after.push(rawFuels[j]);
      }
      after.sort((x, y) => x - y);
      const fellBack = after.length >= 5 && after[Math.floor(after.length / 2)] < ev.startFuel + ev.liters * 0.4;
      if (!fellBack) kept.push(ev);
    }
    if (kept.length !== refuelEvents.length) {
      refuelEvents.length = 0;
      kept.forEach((e, n) => { e.id = n + 1; refuelEvents.push(e); });
    }
  }

  const totalRefueled = refuelEvents.reduce((acc, r) => acc + (r.liters || 0), 0);
  const totalTheft = dropEvents.reduce((acc, d) => acc + (d.liters || 0), 0);

  const grossConsumed = sensorFault ? 0 : Math.max(0, (startF + totalRefueled) - endF - totalTheft - discardedDropLiters);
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
    sensor_fault: sensorFault,
    refuels: refuelEvents,
    thefts: dropEvents,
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
