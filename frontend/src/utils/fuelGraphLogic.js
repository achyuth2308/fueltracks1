// The fuel graph's calculation. The analytics page AND the server reports both run this file.
import { refillHolds } from './refillSustain.js';

export function computeFuelGraph(sorted, rawFuels, { tankCapacity, refuelThreshold, theftThreshold, minCalibratedLtr }) {
    const cap = Number(tankCapacity) > 0 ? Number(tankCapacity) : 400;
    // Capacitive probes have ~2-3% inherent thermal/tilt noise band; scale floor on large tanks (>=200L)
    const effectiveRefuelThreshold = cap >= 200 ? Math.max(refuelThreshold, Math.round(cap * 0.03)) : refuelThreshold;
    const effectiveTheftThreshold = cap >= 200 ? Math.max(theftThreshold, Math.round(cap * 0.03)) : theftThreshold;

    // 2. Speed-Adaptive Anti-Slosh Filter: Window 5 Median + Conditional EMA -> "Filtered Fuel Data"
    // When stationary (speed <= 6 km/h): zero road slosh. Median tracks real refuel/drain immediately without 12-min lag.
    // When moving (speed > 6 km/h): apply anti-slosh exponential smoothing to reject highway road ripples.
    const filteredFuels = new Array(sorted.length).fill(null);
    let lastEma = null;

    // Seed lastEma with first valid non-null fuel point in the dataset so an offline sensor doesn't initialize to 0
    const firstValidRaw = rawFuels.find(f => f != null && f > (minCalibratedLtr || 0));
    if (firstValidRaw != null) {
      lastEma = firstValidRaw;
    }
    const floorCutoff = (minCalibratedLtr || 0) + 5;
    const isTransientFloorDrop = (idx) => {
      const v = rawFuels[idx];
      if (v == null || lastEma == null) return false;
      if (v > floorCutoff || (lastEma - v) < Math.max(15, cap * 0.10)) return false;
      let lowCount = 0;
      let totalChecked = 0;
      for (let k = idx + 1; k < sorted.length && totalChecked < 6; k++) {
        if (rawFuels[k] == null) continue;
        totalChecked++;
        if (rawFuels[k] <= floorCutoff + 5) lowCount++;
      }
      return totalChecked < 4 || lowCount < 4;
    };

    for (let i = 0; i < sorted.length; i++) {
      const windowVals = [];
      for (let w = Math.max(0, i - 2); w <= Math.min(sorted.length - 1, i + 2); w++) {
        if (rawFuels[w] != null && !isTransientFloorDrop(w)) windowVals.push(rawFuels[w]);
      }
      if (windowVals.length > 0) {
        windowVals.sort((a, b) => a - b);
        const median = windowVals[Math.floor(windowVals.length / 2)];
        const spd = parseFloat(sorted[i]?.speed) || 0;

        // Clamping / Transient Upward Spike Guard (both stationary & moving):
        // A sudden upward jump (>= 98% tank from < 70%, or >= 15% of tank) is a sensor glitch
        // unless upcoming raw readings genuinely STAY high (not a 1-3 packet spike that drops back).
        let isGlitchSpike = false;
        const isClampJump = tankCapacity > 0 && lastEma != null && lastEma < (tankCapacity * 0.70) && median >= (tankCapacity * 0.98);
        const isSuddenJump = tankCapacity > 0 && lastEma != null && (median - lastEma) >= Math.max(20, tankCapacity * 0.15);
        if (isClampJump || isSuddenJump) {
          const lookAheadRaw = [];
          for (let k = i + 1; k < sorted.length && lookAheadRaw.length < 6; k++) {
            if (rawFuels[k] != null) lookAheadRaw.push(rawFuels[k]);
          }
          const minSustained = isClampJump ? (tankCapacity * 0.85) : (lastEma + Math.max(10, tankCapacity * 0.08));
          const tail = lookAheadRaw.slice(-3);
          const sustainedHigh = lookAheadRaw.filter(v => v >= minSustained).length;
          const tailHigh = tail.filter(v => v >= minSustained).length;
          isGlitchSpike = lookAheadRaw.length < 3 || sustainedHigh < 3 || tailHigh < 2;
        }

        if (lastEma == null) {
          lastEma = median;
        } else if (spd <= 6.0) {
          // Stationary at bunk or parked: no road slosh waves.
          // Disconnect cliff drop guard:
          // A stationary vehicle CANNOT drop >= max(15 L, 10% tank) straight down to the calibration floor (<= minCalibratedLtr + 5).
          // If median suddenly collapses while previous fuel was high, it is a disconnected sensor! Hold lastEma!
          const isSuddenCollapse = (lastEma - median) >= Math.max(15, cap * 0.10) && median <= floorCutoff;

          if (isSuddenCollapse || isGlitchSpike) {
            // Sensor disconnect or clamp glitch artifact: hold lastEma
          } else if (Math.abs(median - lastEma) >= 3.0) {
            lastEma = median;
          } else {
            lastEma = (0.5 * median) + (0.5 * lastEma);
          }
        } else {
          // Moving on road: guard against low-floor disconnects & transient upward spikes, otherwise heavy EMA rejects slosh
          const isMovingCollapse = (lastEma - median) >= Math.max(15, cap * 0.10) && median <= floorCutoff;
          if (!isMovingCollapse && !isGlitchSpike) {
            lastEma = (0.25 * median) + (0.75 * lastEma);
          }
        }
        filteredFuels[i] = Math.max(0, Math.min(tankCapacity, Math.round(lastEma * 10) / 10));
      } else {
        filteredFuels[i] = lastEma;
      }
    }

    // 3. Physical Reality Normalization (Consumption-Constrained Monotonic Curve) -> "Normalize"
    const normalizedFuels = new Array(sorted.length).fill(null);
    const refuelEvents = [];
    const dropEvents = [];
    
    // Find initial baseline fuel
    const firstValidFiltered = filteredFuels.find(f => f != null);
    let currentNormalized = firstValidFiltered != null ? firstValidFiltered : 0;

    // Helper: Is the vehicle STOPPED (speed=0 or GPS jitter <= 6 km/h)?
    // Refills happen at speed=0 regardless of ignition (people fill with engine running).
    const isStopped = (pt) => (parseFloat(pt.speed) || 0) <= 6.0;

    // Helper: Is ignition OFF?
    const isIgnOff = (pt) => !(pt.ignition === true || pt.ignition === 'true' || pt.ignition === 1);

    // Helper: Is the vehicle moving (speed > 6 km/h)?
    const isMoving = (pt) => (parseFloat(pt.speed) || 0) > 6.0;

    // Pre-compute ignition-state transition pairs for slant-parking theft detection.
    // For theft: compare avg fuel in last 5 min before ignition OFF
    //            vs avg fuel in first 5 min after next ignition ON.
    //            If drop >= theftThreshold AND fuel stays low after start -> real theft.
    //            If fuel recovers after vehicle moves -> slant parking -> NOT theft.
    const PRE_POST_WINDOW = 5 * 60 * 1000; // 5-minute pre-park observation window
    const POST_SETTLE_WINDOW = 15 * 60 * 1000; // Up to 15-min post-start window so slow EMA recovery after slant parking is not misread as theft

    const ignOffTransitionFuel = new Map(); // idx -> avg pre-park fuel
    const ignOnTransitionFuel  = new Map(); // idx -> avg post-start fuel

    // Boundary: if dataset starts with ignition OFF, seed offIdx = 0 with initial baseline
    // so overnight thefts before the first engine start are not missed.
    if (sorted.length > 0 && isIgnOff(sorted[0]) && firstValidFiltered != null) {
      ignOffTransitionFuel.set(0, firstValidFiltered);
    }

    const haversineKm = (aLat, aLng, bLat, bLng) => {
      const R = 6371, rad = Math.PI / 180;
      const dLat = (bLat - aLat) * rad, dLng = (bLng - aLng) * rad;
      const s = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) ** 2;
      return 2 * R * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
    };

    for (let i = 1; i < sorted.length; i++) {
      const prevIgnOn = sorted[i-1].ignition === true || sorted[i-1].ignition === 'true' || sorted[i-1].ignition === 1;
      const currIgnOn = sorted[i].ignition === true || sorted[i].ignition === 'true' || sorted[i].ignition === 1;
      const tCurr = new Date(sorted[i].device_time).getTime();

      // Ignition ON -> OFF transition (parking event)
      if (prevIgnOn && !currIgnOn) {
        // Collect fuel values from last 5 min before this point (while engine was ON and stopped)
        const preFuels = [];
        for (let j = i - 1; j >= 0; j--) {
          const tJ = new Date(sorted[j].device_time).getTime();
          if (tCurr - tJ > PRE_POST_WINDOW) break;
          if (filteredFuels[j] != null) preFuels.push(filteredFuels[j]);
        }
        if (preFuels.length > 0) {
          const avg = preFuels.reduce((s, v) => s + v, 0) / preFuels.length;
          ignOffTransitionFuel.set(i, avg);
        }
      }

      // Ignition OFF -> ON transition (engine start event)
      if (!prevIgnOn && currIgnOn) {
        // Collect fuel values up to 15 min after start, plus post-movement (>= 0.5 km) settlement
        // within 2h if the vehicle idled on a slope past 15 min before driving onto flat ground.
        const earlyFuels = [];
        const settledFuels = [];
        const postMoveFuels = [];
        const odoStart = parseFloat(sorted[i]?.odometer);
        const latStart = parseFloat(sorted[i]?.lat);
        const lngStart = parseFloat(sorted[i]?.lng);
        const hasOdo = Number.isFinite(odoStart) && odoStart > 0;
        const hasCoord = Number.isFinite(latStart) && Number.isFinite(lngStart) && (latStart !== 0 || lngStart !== 0);
        let movedHalfKm = false;

        for (let j = i; j < sorted.length; j++) {
          const tJ = new Date(sorted[j].device_time).getTime();
          const dt = tJ - tCurr;
          if (dt > 2 * 60 * 60 * 1000) break;
          const fJ = filteredFuels[j];
          const rJ = rawFuels[j];
          if (dt <= POST_SETTLE_WINDOW && fJ != null) {
            const val = rJ != null ? Math.max(fJ, rJ) : fJ;
            if (dt <= PRE_POST_WINDOW) earlyFuels.push(fJ);
            if (dt >= PRE_POST_WINDOW) settledFuels.push(val);
          }
          if (!movedHalfKm && (hasOdo || hasCoord)) {
            const jOdo = parseFloat(sorted[j]?.odometer);
            if (hasOdo && Number.isFinite(jOdo) && jOdo > 0 && Math.abs(jOdo - odoStart) >= 0.5) {
              movedHalfKm = true;
            } else if (hasCoord) {
              const jLat = parseFloat(sorted[j]?.lat), jLng = parseFloat(sorted[j]?.lng);
              if (Number.isFinite(jLat) && Number.isFinite(jLng) && (jLat !== 0 || jLng !== 0) && haversineKm(latStart, lngStart, jLat, jLng) >= 0.5) {
                movedHalfKm = true;
              }
            }
          }
          if (movedHalfKm && fJ != null) {
            postMoveFuels.push(rJ != null ? Math.max(fJ, rJ) : fJ);
            if (postMoveFuels.length >= 5) break;
          }
          if (dt > POST_SETTLE_WINDOW && !hasOdo && !hasCoord) break;
        }
        let basePost = null;
        if (settledFuels.length >= 2) {
          const sSorted = [...settledFuels].sort((a, b) => a - b);
          basePost = sSorted[Math.floor(sSorted.length / 2)];
        } else if (earlyFuels.length > 0) {
          basePost = earlyFuels.reduce((s, v) => s + v, 0) / earlyFuels.length;
        }
        if (postMoveFuels.length >= 3) {
          const mSorted = [...postMoveFuels].sort((a, b) => a - b);
          const movePost = mSorted[Math.floor(mSorted.length / 2)];
          basePost = basePost != null ? Math.max(basePost, movePost) : movePost;
        }
        if (basePost != null) {
          ignOnTransitionFuel.set(i, basePost);
        }
      }
    }

    // Build a quick lookup: for each ignition-OFF transition, find the NEXT ignition-ON transition
    // (or the end of the dataset if the vehicle is still parked with ignition OFF).
    const offToOnPairs = []; // [{offIdx, onIdx, preFuel, postFuel}]
    const offIdxs = Array.from(ignOffTransitionFuel.keys()).sort((a,b) => a - b);
    const onIdxs  = Array.from(ignOnTransitionFuel.keys()).sort((a,b) => a - b);
    for (const offIdx of offIdxs) {
      const nextOnIdx = onIdxs.find(idx => idx > offIdx);
      if (nextOnIdx !== undefined) {
        offToOnPairs.push({
          offIdx,
          onIdx: nextOnIdx,
          preFuel: ignOffTransitionFuel.get(offIdx),
          postFuel: ignOnTransitionFuel.get(nextOnIdx)
        });
      } else {
        const tailFuels = [];
        for (let t = sorted.length - 1; t >= offIdx && tailFuels.length < 5; t--) {
          if (filteredFuels[t] != null) tailFuels.push(filteredFuels[t]);
        }
        if (tailFuels.length > 0) {
          const avgTail = tailFuels.reduce((s, v) => s + v, 0) / tailFuels.length;
          offToOnPairs.push({
            offIdx,
            onIdx: sorted.length,
            preFuel: ignOffTransitionFuel.get(offIdx),
            postFuel: avgTail
          });
        }
      }
    }

    // Mark theft-confirmed windows: between offIdx and onIdx where drop > theftThreshold
    // (will be checked later in the main loop)
    const confirmedTheftWindows = new Set(); // Set of offIdx values that are real thefts
    for (const pair of offToOnPairs) {
      const drop = pair.preFuel - pair.postFuel;
      if (drop >= effectiveTheftThreshold) {
        confirmedTheftWindows.add(pair.offIdx);
      }
    }

    for (let i = 0; i < sorted.length; i++) {
      const pt = sorted[i];
      const rawSpeed = parseFloat(pt.speed) || 0;
      const ign = pt.ignition === true || pt.ignition === 'true' || pt.ignition === 1;
      const fVal = filteredFuels[i];

      if (fVal != null) {
        const diff = fVal - currentNormalized;
        let rampHandled = false;

        // ================================================================
        // A. REFUEL DETECTION
        // Rule: speed must be 0 (stationary, speed <= 6 km/h with GPS jitter).
        // Ignition state doesn't matter — some drivers fill with engine running.
        // The fuel must show a sustained RISE >= refuelThreshold.
        // ================================================================
        if (rawSpeed <= 6.0 && diff >= 2.0) {
          const tStart = new Date(pt.device_time).getTime();
          let maxRampVal = fVal;
          let maxRampIdx = i;
          let stationaryMaxVal = fVal;
          let k = i + 1;

          let movingMs = 0;
          let prevLoopTime = tStart;
          let hasDeparted = false;

          while (k < sorted.length) {
            const nextPt = sorted[k];
            const nextSpd = parseFloat(nextPt.speed) || 0;
            const nextTime = new Date(nextPt.device_time).getTime();

            // Time window: 60 minutes max for a stationary refueling stop (supports large 400L-600L tanks)
            if ((nextTime - tStart) > 60 * 60 * 1000) break;

            const nextF = filteredFuels[k];
            const stepDt = Math.max(0, nextTime - prevLoopTime);
            prevLoopTime = nextTime;

            // Vehicle moved: allow up to 3 minutes cumulative post-departure settling
            // (extended to 6 minutes once the stationary rise already crossed effectiveRefuelThreshold
            // so downsampled 7-day graphs don't clip the tail of a real pump refill).
            // Never reset movingMs on brief slowdowns, so stop-and-go driving can't extend a ramp.
            const confirmedStationary = (stationaryMaxVal - currentNormalized) >= effectiveRefuelThreshold;
            if (nextSpd > 6.0) {
              hasDeparted = true;
              movingMs += stepDt;
              const moveLimitMs = confirmedStationary ? 6 * 60 * 1000 : 3 * 60 * 1000;
              if (movingMs > moveLimitMs) break;
              const dropTol = confirmedStationary ? 1.5 : 0;
              if (nextF == null || nextF < maxRampVal - dropTol) break;
            }

            if (nextF != null && nextF > maxRampVal) {
              maxRampVal = nextF;
              maxRampIdx = k;
              if (!hasDeparted && nextF > stationaryMaxVal) {
                stationaryMaxVal = nextF;
              }
            }
            k++;
          }

          // When a confirmed stationary refill departs before highway EMA catches up to settled raw fuel,
          // use the sustained raw post-departure median (bounded within 6 min) so the full refill is captured.
          const tEndBeforeRaw = new Date(sorted[maxRampIdx].device_time).getTime();
          if (hasDeparted && (stationaryMaxVal - currentNormalized) >= effectiveRefuelThreshold) {
            const rawSettling = [];
            for (let m = maxRampIdx; m < sorted.length && m <= maxRampIdx + 4; m++) {
              const dtM = new Date(sorted[m].device_time).getTime() - tEndBeforeRaw;
              if (dtM > 6 * 60 * 1000) break;
              if (rawFuels[m] != null) rawSettling.push(rawFuels[m]);
            }
            if (rawSettling.length >= 2) {
              const rawSorted = [...rawSettling].sort((a, b) => a - b);
              const rawMed = Math.min(tankCapacity, Math.round(rawSorted[Math.floor(rawSorted.length / 2)] * 10) / 10);
              if (rawMed > maxRampVal) {
                maxRampVal = rawMed;
              }
            }
          }

          // Verify raw tank fuel actually increased at this stop vs recent pre-stop raw readings.
          // Prevents lagged filter catch-up from firing a phantom refill at a brief traffic stop down the road.
          let hasRawGainAtStop = true;
          const preRaw = [];
          for (let b = i - 1; b >= 0 && b >= i - 15 && preRaw.length < 5; b--) {
            if (rawFuels[b] != null) preRaw.push(rawFuels[b]);
          }
          const stopRawVals = [];
          for (let s = i; s <= maxRampIdx; s++) {
            if (rawFuels[s] != null) stopRawVals.push(rawFuels[s]);
          }
          if (preRaw.length >= 3 && stopRawVals.length >= 1) {
            const preSorted = [...preRaw].sort((a, b) => a - b);
            const preRawMed = preSorted[Math.floor(preSorted.length / 2)];
            const stopPeakRaw = Math.max(...stopRawVals);
            if ((stopPeakRaw - preRawMed) < Math.max(4, effectiveRefuelThreshold * 0.5)) {
              hasRawGainAtStop = false;
            }
          }

          const cumRise = maxRampVal - currentNormalized;
          const stationaryRise = stationaryMaxVal - currentNormalized;
          const tEnd = new Date(sorted[maxRampIdx].device_time).getTime();
          const durMin = Math.max(1, Math.round((tEnd - tStart) / 60000));

          // 4-5 CONSECUTIVE PACKETS VERIFICATION:
          // Strictly observe 4 to 5 consecutive packets instead of elapsed seconds.
          // This eliminates discrepancies between raw and downsampled telematics packets.
          // Step-rate qualification: reject slow >=8 min creeps (< 2.5 L/min) that are thermal/tilt drift.
          // Departure guard: if the vehicle moved before gaining at least effectiveRefuelThreshold while stopped,
          // the rise crossed the threshold while driving (slosh/tilt), not at a fuel bunk.
          const departedTooEarly = hasDeparted && stationaryRise < effectiveRefuelThreshold;
          if (hasRawGainAtStop && cumRise >= effectiveRefuelThreshold && !departedTooEarly && !(durMin >= 8 && (cumRise / durMin) < 2.5)) {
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

            if (isStable) isStable = refillHolds(sorted, rawFuels, i, maxRampIdx, cumRise, effectiveRefuelThreshold, currentNormalized);

            let effectiveStartFuel = currentNormalized;
            // Slant-recovery guard: if no real theft occurred in the prior 30 min, ensure the peak
            // exceeds the recent pre-dip baseline rather than merely recovering from a temporary slope dip.
            if (isStable) {
              const hasRecentTheft = dropEvents.some(d => (tStart - new Date(sorted[d.endIdx].device_time).getTime()) <= 30 * 60 * 1000);
              if (!hasRecentTheft) {
                let preDipMax = currentNormalized;
                for (let b = i - 1; b >= 0; b--) {
                  const dtB = tStart - new Date(sorted[b].device_time).getTime();
                  if (dtB > 30 * 60 * 1000) break;
                  if (filteredFuels[b] != null && filteredFuels[b] > preDipMax) preDipMax = filteredFuels[b];
                }
                const dipDepth = preDipMax - currentNormalized;
                const minRealDip = Math.max(6, cap * 0.02);
                if ((maxRampVal - preDipMax) < effectiveRefuelThreshold) {
                  isStable = false;
                } else if (dipDepth >= minRealDip && preDipMax > effectiveStartFuel) {
                  effectiveStartFuel = preDipMax;
                }
              }
            }

            // Zero-distance reversal guard: if the vehicle has not driven >= 1.0 km since the ramp peak
            // and within 2 hours upon ignition-on / movement raw fuel drops back below
            // half the rise, it was a temporary slant-parking tilt/surge rather than a real refill.
            if (isStable) {
              let odoStart = parseFloat(sorted[maxRampIdx]?.odometer);
              if (!(Number.isFinite(odoStart) && odoStart > 0)) {
                for (let b = maxRampIdx - 1; b >= 0 && (tEnd - new Date(sorted[b].device_time).getTime()) <= 10 * 60 * 1000; b--) {
                  const cand = parseFloat(sorted[b]?.odometer);
                  if (Number.isFinite(cand) && cand > 0) { odoStart = cand; break; }
                }
              }
              const latStart = parseFloat(sorted[maxRampIdx]?.lat);
              const lngStart = parseFloat(sorted[maxRampIdx]?.lng);
              const hasCoordStart = Number.isFinite(latStart) && Number.isFinite(lngStart) && (latStart !== 0 || lngStart !== 0);
              const hasOdoStart = Number.isFinite(odoStart) && odoStart > 0;
              if (hasOdoStart || hasCoordStart) {
                const distKm = (aLat, aLng, bLat, bLng) => {
                  const R = 6371, rad = Math.PI / 180;
                  const dLat = (bLat - aLat) * rad, dLng = (bLng - aLng) * rad;
                  const s = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) ** 2;
                  return 2 * R * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
                };
                let triggerTime = null;
                const postMoveFuels = [];
                for (let m = maxRampIdx + 1; m < sorted.length; m++) {
                  const mTime = new Date(sorted[m].device_time).getTime();
                  const mOdo = parseFloat(sorted[m]?.odometer);
                  if (hasOdoStart && Number.isFinite(mOdo) && mOdo > 0) {
                    if (Math.abs(mOdo - odoStart) >= 1.0) break;
                  } else if (hasCoordStart) {
                    const mLat = parseFloat(sorted[m]?.lat), mLng = parseFloat(sorted[m]?.lng);
                    if (Number.isFinite(mLat) && Number.isFinite(mLng) && (mLat !== 0 || mLng !== 0) && distKm(latStart, lngStart, mLat, mLng) >= 1.0) {
                      break;
                    }
                  }
                  const mSpd = parseFloat(sorted[m]?.speed) || 0;
                  const mIgn = sorted[m]?.ignition === true || sorted[m]?.ignition === 'true' || sorted[m]?.ignition === 1;
                  const prevIgn = sorted[m - 1]?.ignition === true || sorted[m - 1]?.ignition === 'true' || sorted[m - 1]?.ignition === 1;
                  if (triggerTime === null && ((!prevIgn && mIgn) || mSpd > 6.0)) {
                    triggerTime = mTime;
                  }
                  if (triggerTime !== null && ((mTime - triggerTime) >= 3 * 60 * 1000 || mSpd > 6.0) && rawFuels[m] != null) {
                    postMoveFuels.push(rawFuels[m]);
                    if (postMoveFuels.length >= 8) break;
                  }
                }
                if (postMoveFuels.length >= 3) {
                  const sortedPost = [...postMoveFuels].sort((a, b) => a - b);
                  const settledPost = sortedPost[Math.floor(sortedPost.length / 2)];
                  if (settledPost < currentNormalized + (cumRise * 0.5)) {
                    isStable = false;
                  }
                }
              }
            }

            const minRequired = Math.min(4, sorted.length - 1 - maxRampIdx);
            if (isStable && stableCount >= minRequired) {
              rampHandled = true;
              const refuelLiters = Math.round((maxRampVal - effectiveStartFuel) * 10) / 10;
              const startFuelVal = Math.round(effectiveStartFuel * 10) / 10;
              const endFuelVal = Math.round(maxRampVal * 10) / 10;

              refuelEvents.push({ id: refuelEvents.length + 1, startIdx: i, endIdx: maxRampIdx, startFuel: startFuelVal, endFuel: endFuelVal, liters: refuelLiters, durationMin: durMin });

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

        // ================================================================
        // B. THEFT / SIPHON DETECTION
        // Uses pre-parking vs post-start fuel comparison to eliminate
        // slant-parking false positives:
        //   - Slant: parked on slope → fuel drops → vehicle moves → fuel recovers → NOT theft
        //   - Theft: parked → fuel drops → vehicle starts → fuel stays low → REAL theft
        //
        // Condition: speed==0, ignition OFF, sustained drop >= theftThreshold,
        //            AND confirmed by the pre/post ign transition pair.
        // ================================================================
        if (!rampHandled && rawSpeed <= 6.0 && !ign && diff <= -2.0) {
          // Check if this point falls in a confirmed theft window
          // (a pre/post ignition pair where the fuel drop was confirmed)
          let isConfirmedTheft = false;
          for (const pair of offToOnPairs) {
            if (i >= pair.offIdx && i < pair.onIdx) {
              if (confirmedTheftWindows.has(pair.offIdx)) {
                isConfirmedTheft = true;
              }
              break;
            }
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

              if ((nextTime - tStart) > 60 * 60 * 1000) break;
              if (nextSpd > 6.0 || nextIgn) break; // Stop at motion or engine start

              const nextF = filteredFuels[k];
              if (nextF != null && nextF < minRampVal) {
                minRampVal = nextF;
                minRampIdx = k;
              }
              k++;
            }

            const cumDrop = currentNormalized - minRampVal;
            const tEnd = new Date(sorted[minRampIdx].device_time).getTime();
            const durMin = Math.max(1, Math.round((tEnd - tStart) / 60000));

            // 4-5 CONSECUTIVE PACKETS VERIFICATION FOR THEFT:
            // Step-rate qualification: reject slow >10 min creeps (< 1.0 L/min) that are thermal/tilt drift.
            if (cumDrop >= effectiveTheftThreshold && !(durMin > 10 && (cumDrop / durMin) < 1.0)) {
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

              let hadGapOrRefillAfter = false;
              if (minRampIdx + 1 < sorted.length) {
                const dtNext = new Date(sorted[minRampIdx + 1].device_time).getTime() - tEnd;
                const fNext = filteredFuels[minRampIdx + 1];
                if (dtNext >= 15 * 60 * 1000 || (fNext != null && (fNext - minRampVal) >= effectiveRefuelThreshold)) {
                  hadGapOrRefillAfter = true;
                }
              }
              const reqPts = (cumDrop >= Math.max(effectiveTheftThreshold, 20) && isConfirmedTheft)
                ? (hadGapOrRefillAfter ? 1 : 2)
                : 4;
              const minRequired = Math.min(reqPts, sorted.length - 1 - minRampIdx);
              if (isStable && stableCount >= minRequired) {
                rampHandled = true;
                const dropLiters = Math.round(cumDrop * 10) / 10;
                const startFuelVal = Math.round(currentNormalized * 10) / 10;
                const endFuelVal = Math.round(minRampVal * 10) / 10;

              dropEvents.push({ id: dropEvents.length + 1, startIdx: i, endIdx: minRampIdx, startFuel: startFuelVal, endFuel: endFuelVal, liters: dropLiters, durationMin: durMin });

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

        // ================================================================
        // C. STANDARD MOTION & CONSUMPTION RULES
        // (applied when not a verified refill or theft event)
        // ================================================================
        if (!rampHandled) {
          if (rawSpeed > 6.0) {
            // C1. VEHICLE MOVING:
            if (diff >= effectiveRefuelThreshold) {
              // LATE CATCH: If vehicle departed bunk or sensor scrutinized data stepped up,
              // check if the higher fuel reading is sustained over the next 5 packets (~1.5 min).
              let sustainedCount = 0;
              let sampleCount = 0;
              const lookAhead = Math.min(sorted.length, i + 6);
              for (let j = i + 1; j < lookAhead; j++) {
                const fj = filteredFuels[j];
                if (fj != null) {
                  sampleCount++;
                  if (fj >= currentNormalized + (effectiveRefuelThreshold * 0.6)) {
                    sustainedCount++;
                  }
                }
              }
              if (sampleCount === 0 || sustainedCount >= Math.ceil(sampleCount * 0.75)) {
                // Confirmed sustained refuel level on highway -> catch up to filtered fuel
                currentNormalized = fVal;
              }
              // If not sustained (road bump slosh), diff is safely rejected
            } else if (diff < 0) {
              // Normal consumption while moving: smooth blend rejects sharp slosh dips
              currentNormalized = (0.88 * currentNormalized) + (0.12 * fVal);
            }
            // diff between 0 and refuelThreshold while moving: road slosh ripple -> silently rejected
          } else if (ign) {
            // C2. STOPPED + IGNITION ON (idling, genset, machinery running)
            if (diff >= refuelThreshold) {
              // LATE CATCH: If vehicle/machinery refueled with engine running,
              // check if higher fuel reading is sustained over next 5 packets (~1.5 min).
              let sustainedCount = 0;
              let sampleCount = 0;
              const lookAhead = Math.min(sorted.length, i + 6);
              for (let j = i + 1; j < lookAhead; j++) {
                const fj = filteredFuels[j];
                if (fj != null) {
                  sampleCount++;
                  if (fj >= currentNormalized + (refuelThreshold * 0.6)) {
                    sustainedCount++;
                  }
                }
              }
              if (sampleCount === 0 || sustainedCount >= Math.ceil(sampleCount * 0.75)) {
                currentNormalized = fVal;
              }
            } else if (diff < 0) {
              currentNormalized = (0.92 * currentNormalized) + (0.08 * fVal);
            }
          } else {
            // C3. STOPPED + IGNITION OFF (vehicle parked)
            // Allow gentle sensor settling convergence for small fluctuations or downward burn
            if (diff < 0 || Math.abs(diff) < refuelThreshold) {
              currentNormalized = (0.88 * currentNormalized) + (0.12 * fVal);
            }
            // diff >= refuelThreshold while parked & not confirmed theft → likely slant → ignore
          }
        }
      }

      normalizedFuels[i] = Math.max(0, Math.min(tankCapacity, Math.round(currentNormalized * 10) / 10));
    }

  // Merge back-to-back refill splits:
  // 1) Short pause / EMA split (<= 5 min gap), OR
  // 2) Tracker went offline mid-refill and woke up at the exact same parked spot (<= 2 intervening packets, 0 km moved).
  const isSameParkedSpot = (aPt, bPt) => {
    const odoA = parseFloat(aPt?.odometer);
    const odoB = parseFloat(bPt?.odometer);
    if (Number.isFinite(odoA) && odoA > 0 && Number.isFinite(odoB) && odoB > 0) {
      if (Math.abs(odoB - odoA) > 0.5) return false;
    }
    const latA = parseFloat(aPt?.lat), lngA = parseFloat(aPt?.lng);
    const latB = parseFloat(bPt?.lat), lngB = parseFloat(bPt?.lng);
    if (Number.isFinite(latA) && Number.isFinite(lngA) && Number.isFinite(latB) && Number.isFinite(lngB) &&
        (latA !== 0 || lngA !== 0) && (latB !== 0 || lngB !== 0)) {
      const rad = Math.PI / 180;
      const dLat = (latB - latA) * rad, dLng = (lngB - lngA) * rad;
      const s = Math.sin(dLat / 2) ** 2 + Math.cos(latA * rad) * Math.cos(latB * rad) * Math.sin(dLng / 2) ** 2;
      const distKm = 2 * 6371 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
      return distKm <= 0.2;
    }
    return Number.isFinite(odoA) && odoA > 0 && Number.isFinite(odoB) && odoB > 0;
  };

  const mergedRefuels = [];
  for (const ev of refuelEvents) {
    const prev = mergedRefuels[mergedRefuels.length - 1];
    if (prev && ev.startFuel >= prev.endFuel - 2.0) {
      const gapMs = new Date(sorted[ev.startIdx].device_time).getTime() - new Date(sorted[prev.endIdx].device_time).getTime();
      const isShortGap = gapMs <= 5 * 60 * 1000;
      const isOfflineSameSpotGap = (ev.startIdx - prev.endIdx) <= 3 && isSameParkedSpot(sorted[prev.endIdx], sorted[ev.startIdx]);
      if (isShortGap || isOfflineSameSpotGap) {
        prev.endIdx = ev.endIdx;
        prev.endFuel = Math.max(prev.endFuel, ev.endFuel);
        prev.liters = Math.round((prev.endFuel - prev.startFuel) * 10) / 10;
        prev.durationMin = (!isShortGap && gapMs > 15 * 60 * 1000)
          ? (prev.durationMin + ev.durationMin)
          : Math.max(
              1,
              Math.round((new Date(sorted[prev.endIdx].device_time).getTime() - new Date(sorted[prev.startIdx].device_time).getTime()) / 60000)
            );
        continue;
      }
    }
    mergedRefuels.push({ ...ev, id: mergedRefuels.length + 1 });
  }

  const displayFilteredFuels = smoothFilteredDisplay(filteredFuels, sorted, mergedRefuels, dropEvents, tankCapacity);

  return { filteredFuels: displayFilteredFuels, normalizedFuels, refuels: mergedRefuels, drops: dropEvents };
}

// Event-aware display smoother for "Filtered Fuel Data".
// Runs strictly AFTER normalizedFuels, refuels, and drops are finalized so detection & reports never change.
function smoothFilteredDisplay(filteredFuels, sorted, refuels, drops, tankCapacity) {
  const n = filteredFuels.length;
  if (n === 0) return filteredFuels;

  const cap = Number(tankCapacity) > 0 ? Number(tankCapacity) : 400;
  const outlierTol = Math.max(2.5, cap * 0.008);

  // Protect confirmed refill & theft intervals so real steps stay sharp
  const isEventIdx = new Uint8Array(n);
  const markEvents = (list) => {
    for (const ev of list || []) {
      const s = Math.max(0, ev.startIdx);
      const e = Math.min(n - 1, ev.endIdx);
      for (let k = s; k <= e; k++) isEventIdx[k] = 1;
    }
  };
  markEvents(refuels);
  markEvents(drops);

  // Pass 1: Density-adaptive centered Hampel-style outlier suppression (removes upward bumps & downward slant dips outside events)
  const cleaned = new Array(n).fill(null);
  const halfWin = Math.min(30, Math.max(4, Math.round(n * 0.006)));
  for (let i = 0; i < n; i++) {
    const val = filteredFuels[i];
    if (val == null || isEventIdx[i]) {
      cleaned[i] = val;
      continue;
    }
    const win = [];
    for (let w = Math.max(0, i - halfWin); w <= Math.min(n - 1, i + halfWin); w++) {
      if (filteredFuels[w] != null && !isEventIdx[w]) win.push(filteredFuels[w]);
    }
    if (win.length >= 3) {
      win.sort((a, b) => a - b);
      const med = win[Math.floor(win.length / 2)];
      cleaned[i] = Math.abs(val - med) > outlierTol ? med : val;
    } else {
      cleaned[i] = val;
    }
  }

  // Pass 2: Gentle EMA outside events; exact snap inside confirmed refill/theft events
  const out = new Array(n).fill(null);
  let ema = cleaned.find(v => v != null) ?? null;
  for (let i = 0; i < n; i++) {
    const val = cleaned[i];
    if (val == null) {
      out[i] = ema;
      continue;
    }
    if (ema == null || isEventIdx[i]) {
      ema = val;
    } else {
      const spd = parseFloat(sorted[i]?.speed) || 0;
      const alpha = n > 1000 ? 0.05 : (spd <= 6.0 ? 0.14 : 0.10);
      ema = alpha * val + (1 - alpha) * ema;
    }
    out[i] = Math.max(0, Math.min(cap, Math.round(ema * 10) / 10));
  }
  return out;
}

// The graph receives at most ~5000 readings: the first one in each time slot of the chosen days (IST), as
// gpsModel.getHistory picks them. Reports must feed the calculation the same readings or they find other events.
export function sampleLikeGraph(sorted, maxPoints = 5000) {
  if (sorted.length <= maxPoints) return sorted;
  const DAY = 86400000;
  const IST = 19800000;
  const ms = (p) => new Date(p.device_time).getTime();
  const from = Math.floor((ms(sorted[0]) + IST) / DAY) * DAY - IST;
  const to = (Math.floor((ms(sorted[sorted.length - 1]) + IST) / DAY) + 1) * DAY - IST - 1000;
  const step = Math.ceil((to - from) / 1000 / maxPoints) * 1000;
  let last = -1;
  return sorted.filter((p) => {
    const slot = Math.floor((ms(p) - from) / step);
    if (slot === last) return false;
    last = slot;
    return true;
  });
}
