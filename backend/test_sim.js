const db = require('./config/db');

async function test() {
  const vId = 'ff81bcc1-722b-4cd1-b97a-1ab67ec44acf';
  const vRes = await db.query('SELECT metadata FROM vehicles WHERE id = $1', [vId]);
  const meta = vRes.rows[0].metadata;
  const cal = meta.fuelCalibration || meta.fuel || {};
  const tankCapacity = parseFloat(meta.tankSize || cal.tankSize) || 100;
  
  const points = (cal.calibrationPoints || []).map(p => ({
    adc: parseFloat(p.adcValue ?? p.frequency ?? p.volt),
    ltr: parseFloat(p.litres)
  })).sort((a,b) => a.adc - b.adc);

  const minCalibratedLtr = points.length >= 2 ? points[0].ltr : 0;
  const emptyAdc = points.length >= 2 ? points[0].adc : 0;

  // Simulate calibrateFuelValue:
  const calibrate = (rawFuel) => {
    if (rawFuel == null) return null;
    const num = parseFloat(rawFuel);
    if (isNaN(num) || num <= 0 || num === 32767 || num === 0x7FFF) return null;

    // Disconnect guard: If calibrated empty point is near 0 ADC (<= 15 ADC),
    // receiving num <= empty point ltr (or ADC <= emptyAdc) is an open circuit / disconnected sensor.
    if (points.length >= 2) {
      if (num <= minCalibratedLtr) return null;
    } else if (num <= 5 && tankCapacity >= 50) {
      return null;
    }
    return Math.round(num * 10) / 10;
  };

  const gpsRes = await db.query(`
    SELECT device_time, fuel, speed, ignition 
    FROM gps_points 
    WHERE vehicle_id = $1 AND device_time >= '2026-11-18 18:30:00' AND device_time <= '2026-11-19 13:00:00'
    ORDER BY device_time ASC
  `, [vId]);

  const rawFuels = gpsRes.rows.map(pt => calibrate(pt.fuel));

  const filteredFuels = new Array(gpsRes.rows.length).fill(null);
  let lastEma = rawFuels.find(f => f != null && f > minCalibratedLtr) || null;

  for (let i = 0; i < gpsRes.rows.length; i++) {
    const windowVals = [];
    for (let w = Math.max(0, i - 2); w <= Math.min(gpsRes.rows.length - 1, i + 2); w++) {
      if (rawFuels[w] != null) windowVals.push(rawFuels[w]);
    }

    if (windowVals.length > 0) {
      windowVals.sort((a, b) => a - b);
      const median = windowVals[Math.floor(windowVals.length / 2)];
      const spd = parseFloat(gpsRes.rows[i]?.speed) || 0;

      if (lastEma == null) {
        lastEma = median;
      } else if (spd <= 6.0) {
        // Disconnect cliff drop guard:
        // A stationary vehicle CANNOT drop > 30% of tank capacity in one step straight to near-empty.
        // If median is drastically lower (> 40% capacity drop) and at/near bottom, hold lastEma
        const isSuddenCollapse = (lastEma - median) > (tankCapacity * 0.35) && median <= (minCalibratedLtr + 10);
        if (isSuddenCollapse) {
          // Hold lastEma
        } else if (Math.abs(median - lastEma) >= 3.0) {
          lastEma = median;
        } else {
          lastEma = (0.5 * median) + (0.5 * lastEma);
        }
      } else {
        lastEma = (0.25 * median) + (0.75 * lastEma);
      }
      filteredFuels[i] = Math.max(0, Math.min(tankCapacity, Math.round(lastEma * 10) / 10));
    } else {
      filteredFuels[i] = lastEma;
    }
  }

  // Refuel & Drop detection test:
  const refuels = [];
  const drops = [];
  let currentNormalized = filteredFuels[0];
  const refuelThreshold = Math.max(5, Math.min(25, tankCapacity * 0.05));
  const theftThreshold = Math.max(5, Math.min(25, tankCapacity * 0.05));

  for (let i = 0; i < filteredFuels.length; i++) {
    const fVal = filteredFuels[i];
    const spd = parseFloat(gpsRes.rows[i].speed) || 0;
    const diff = fVal - currentNormalized;

    // Check refuel
    if (spd <= 6.0 && diff >= refuelThreshold) {
      let maxVal = fVal;
      let maxIdx = i;
      for (let k = i + 1; k < Math.min(filteredFuels.length, i + 30); k++) {
        if (parseFloat(gpsRes.rows[k].speed) > 6.0) break;
        if (filteredFuels[k] > maxVal) {
          maxVal = filteredFuels[k];
          maxIdx = k;
        }
      }
      const rise = maxVal - currentNormalized;
      if (rise >= refuelThreshold && maxIdx > i) {
        refuels.push({ time: gpsRes.rows[i].device_time, rise: Math.round(rise * 10) / 10, from: currentNormalized, to: maxVal });
        currentNormalized = maxVal;
        i = maxIdx;
        continue;
      }
    }

    if (fVal < currentNormalized) {
      currentNormalized = fVal;
    }
  }

  console.log('Refuels detected:', refuels);
  console.log('Min filtered fuel:', Math.min(...filteredFuels));
  console.log('Max filtered fuel:', Math.max(...filteredFuels));
  process.exit(0);
}

test().catch(e => { console.error(e); process.exit(1); });
