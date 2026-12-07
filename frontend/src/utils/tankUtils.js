/**
 * tankUtils.js
 * Utility helpers for resolving multi-tank and single-tank telemetry & metadata.
 */

export function getVehicleTanksInfo(vehicle) {
  if (!vehicle) {
    return {
      hasTwoTanks: false,
      isMultiTank: false,
      isDualSensorSingleTank: false,
      shortLabel1: 'T1',
      shortLabel2: 'T2',
      tankCount: 1,
      totalFuel: 0,
      totalCapacity: 0,
      totalPercentage: 0,
      tanks: []
    };
  }

  let meta = vehicle.metadata;
  if (typeof meta === 'string') {
    try { meta = JSON.parse(meta); } catch (_) { meta = {}; }
  }
  meta = meta || {};

  const fuelCal = meta.fuelCalibration || meta.fuel || {};
  const fuelConfig = meta.fuelConfig || {};
  const tanksConfig = fuelCal.tanks || {};
  const tanksTelem = vehicle.tanks || vehicle.tanksTelemetry || vehicle.obd_data?.tanks || {};

  const configuredNoOfTanks = Number(
    fuelConfig.noOfTank ||
    fuelCal.noOfTank ||
    meta.numberOfTanks ||
    meta.numTank ||
    meta.noOfTank ||
    1
  );

  const configKeys = typeof tanksConfig === 'object' && tanksConfig !== null ? Object.keys(tanksConfig) : [];
  const telemKeys = typeof tanksTelem === 'object' && tanksTelem !== null ? Object.keys(tanksTelem) : [];

  const t1Cfg = tanksConfig['1'] || tanksConfig[1] || {};
  const t2Cfg = tanksConfig['2'] || tanksConfig[2] || {};
  const t1Telem = tanksTelem['1'] || tanksTelem[1] || {};
  const t2Telem = tanksTelem['2'] || tanksTelem[2] || {};

  const t1SensorsObj = t1Cfg.sensors || fuelCal.sensors || {};
  const t1SensorKeys = typeof t1SensorsObj === 'object' && t1SensorsObj !== null
    ? Object.keys(t1SensorsObj).filter(k => t1SensorsObj[k])
    : [];
  const configuredNoOfSensors = Number(
    t1Cfg.noOfSensor ||
    fuelConfig.noOfSensor ||
    fuelCal.noOfSensor ||
    meta.noOfSensor ||
    t1Telem.sensorCount ||
    1
  );

  const isMultiTank = configuredNoOfTanks >= 2 || configKeys.length >= 2 || telemKeys.length >= 2;
  const isDualSensorSingleTank = !isMultiTank && (
    configuredNoOfSensors >= 2 ||
    t1SensorKeys.length >= 2 ||
    t1Telem.sensor2Litres != null ||
    vehicle.fuel2 != null ||
    vehicle.fuel_2 != null
  );

  if (!isMultiTank && !isDualSensorSingleTank) {
    const rawFuel = vehicle.current_fuel !== undefined && vehicle.current_fuel !== null
      ? Number(vehicle.current_fuel)
      : (vehicle.fuel !== undefined && vehicle.fuel !== null ? Number(vehicle.fuel) : 0);
    const cap = Number(vehicle.tank_capacity || meta.tankSize || fuelCal.tankSize || fuelConfig.tankSize || 0);
    const cleanFuel = Math.max(0, Math.round(rawFuel * 10) / 10);
    const cleanCap = Math.round(cap);
    const pct = cleanCap > 0 ? Math.min(100, Math.round((cleanFuel / cleanCap) * 100)) : 0;

    return {
      hasTwoTanks: false,
      isMultiTank: false,
      isDualSensorSingleTank: false,
      shortLabel1: 'T1',
      shortLabel2: 'T2',
      tankCount: 1,
      totalFuel: cleanFuel,
      totalCapacity: cleanCap,
      totalPercentage: pct,
      tank1: {
        tankIndex: 1,
        name: 'Tank 1',
        capacity: cleanCap,
        litres: cleanFuel,
        percentage: pct
      },
      tank2: null,
      tanks: [
        {
          tankIndex: 1,
          name: 'Tank 1',
          capacity: cleanCap,
          litres: cleanFuel,
          percentage: pct
        }
      ]
    };
  }

  // 2 Tanks OR 2 Sensors on the Same Tank Detected
  const rawTotal = vehicle.current_fuel !== undefined && vehicle.current_fuel !== null
    ? Number(vehicle.current_fuel)
    : (vehicle.fuel !== undefined && vehicle.fuel !== null ? Number(vehicle.fuel) : 0);

  if (isDualSensorSingleTank) {
    const cap = Number(t1Telem.capacity || t1Cfg.tankSize || t1Cfg.capacity || vehicle.tank_capacity || meta.tankSize || fuelCal.tankSize || 0);
    let s1Litres = t1Telem.sensor1Litres != null ? Number(t1Telem.sensor1Litres) : (vehicle.sensor1_fuel ?? vehicle.fuel1 ?? null);
    let s2Litres = t1Telem.sensor2Litres != null ? Number(t1Telem.sensor2Litres) : (vehicle.sensor2_fuel ?? vehicle.fuel2 ?? vehicle.fuel_2 ?? null);

    if (s1Litres === null || isNaN(s1Litres)) {
      s1Litres = t1Telem.litres != null ? Number(t1Telem.litres) : (rawTotal > 0 ? rawTotal : 0);
    }
    if (s2Litres === null || isNaN(s2Litres)) {
      s2Litres = 0;
    }

    const cleanS1 = Math.max(0, Math.round(Number(s1Litres) * 10) / 10);
    const cleanS2 = Math.max(0, Math.round(Number(s2Litres) * 10) / 10);
    const cleanCap = Math.round(cap);
    const s1Percent = cleanCap > 0 ? Math.min(100, Math.round((cleanS1 / cleanCap) * 100)) : 0;
    const s2Percent = cleanCap > 0 ? Math.min(100, Math.round((cleanS2 / cleanCap) * 100)) : 0;

    return {
      hasTwoTanks: true,
      isMultiTank: false,
      isDualSensorSingleTank: true,
      shortLabel1: 'S1',
      shortLabel2: 'S2',
      tankCount: 1,
      totalFuel: Math.max(0, Math.round(rawTotal * 10) / 10),
      totalCapacity: cleanCap,
      totalPercentage: cleanCap > 0 ? Math.min(100, Math.round((rawTotal / cleanCap) * 100)) : 0,
      tank1: {
        tankIndex: 1,
        name: 'Sensor 1',
        capacity: cleanCap,
        litres: cleanS1,
        percentage: s1Percent
      },
      tank2: {
        tankIndex: 2,
        name: 'Sensor 2',
        capacity: cleanCap,
        litres: cleanS2,
        percentage: s2Percent
      },
      tanks: [
        {
          tankIndex: 1,
          name: 'Sensor 1',
          capacity: cleanCap,
          litres: cleanS1,
          percentage: s1Percent
        },
        {
          tankIndex: 2,
          name: 'Sensor 2',
          capacity: cleanCap,
          litres: cleanS2,
          percentage: s2Percent
        }
      ]
    };
  }

  const t1Cap = Number(t1Telem.capacity || t1Cfg.tankSize || t1Cfg.capacity || meta.tankSize || 0);
  const t2Cap = Number(t2Telem.capacity || t2Cfg.tankSize || t2Cfg.capacity || 0);
  const totalCapacity = (t1Cap + t2Cap) || Number(vehicle.tank_capacity || 0);

  let t1Litres = null;
  if (t1Telem.litres !== undefined && t1Telem.litres !== null) {
    t1Litres = Number(t1Telem.litres);
  } else if (vehicle.tank1_fuel !== undefined && vehicle.tank1_fuel !== null) {
    t1Litres = Number(vehicle.tank1_fuel);
  } else if (vehicle.fuel1 !== undefined && vehicle.fuel1 !== null) {
    t1Litres = Number(vehicle.fuel1);
  } else if (vehicle.fuel_1 !== undefined && vehicle.fuel_1 !== null) {
    t1Litres = Number(vehicle.fuel_1);
  }

  let t2Litres = null;
  if (t2Telem.litres !== undefined && t2Telem.litres !== null) {
    t2Litres = Number(t2Telem.litres);
  } else if (vehicle.tank2_fuel !== undefined && vehicle.tank2_fuel !== null) {
    t2Litres = Number(vehicle.tank2_fuel);
  } else if (vehicle.fuel2 !== undefined && vehicle.fuel2 !== null) {
    t2Litres = Number(vehicle.fuel2);
  } else if (vehicle.fuel_2 !== undefined && vehicle.fuel_2 !== null) {
    t2Litres = Number(vehicle.fuel_2);
  }

  // If specific individual readings are not provided, distribute proportionally based on capacities
  if ((t1Litres === null || isNaN(t1Litres)) && (t2Litres === null || isNaN(t2Litres)) && rawTotal > 0) {
    if (t1Cap > 0 && t2Cap > 0) {
      const sumCap = t1Cap + t2Cap;
      t1Litres = (rawTotal * (t1Cap / sumCap));
      t2Litres = (rawTotal * (t2Cap / sumCap));
    } else {
      t1Litres = rawTotal / 2;
      t2Litres = rawTotal / 2;
    }
  } else {
    t1Litres = t1Litres !== null && !isNaN(t1Litres) ? t1Litres : 0;
    t2Litres = t2Litres !== null && !isNaN(t2Litres) ? t2Litres : 0;
  }

  const cleanT1 = Math.max(0, Math.round(Number(t1Litres) * 10) / 10);
  const cleanT2 = Math.max(0, Math.round(Number(t2Litres) * 10) / 10);
  const cleanTotal = Math.round((cleanT1 + cleanT2) * 10) / 10 || Math.max(0, Math.round(rawTotal * 10) / 10);

  const t1Percent = t1Cap > 0 ? Math.min(100, Math.round((cleanT1 / t1Cap) * 100)) : 0;
  const t2Percent = t2Cap > 0 ? Math.min(100, Math.round((cleanT2 / t2Cap) * 100)) : 0;
  const totalPercent = totalCapacity > 0 ? Math.min(100, Math.round((cleanTotal / totalCapacity) * 100)) : 0;

  return {
    hasTwoTanks: true,
    isMultiTank: true,
    isDualSensorSingleTank: false,
    shortLabel1: 'T1',
    shortLabel2: 'T2',
    tankCount: 2,
    totalFuel: cleanTotal,
    totalCapacity: Math.round(totalCapacity),
    totalPercentage: totalPercent,
    tank1: {
      tankIndex: 1,
      name: 'Tank 1',
      capacity: Math.round(t1Cap),
      litres: cleanT1,
      percentage: t1Percent
    },
    tank2: {
      tankIndex: 2,
      name: 'Tank 2',
      capacity: Math.round(t2Cap),
      litres: cleanT2,
      percentage: t2Percent
    },
    tanks: [
      {
        tankIndex: 1,
        name: 'Tank 1',
        capacity: Math.round(t1Cap),
        litres: cleanT1,
        percentage: t1Percent
      },
      {
        tankIndex: 2,
        name: 'Tank 2',
        capacity: Math.round(t2Cap),
        litres: cleanT2,
        percentage: t2Percent
      }
    ]
  };
}

/**
 * Resolves 1, 2, 3+ individual fuel/sensor meters for a route history point
 * based on the vehicle's configured tanks/sensors and historical point telemetry.
 */
export function getRoutePointFuelMeters(vehicle, point, allPoints = []) {
  if (!vehicle || !point) return [];

  let meta = vehicle.metadata;
  if (typeof meta === 'string') {
    try { meta = JSON.parse(meta); } catch (_) { meta = {}; }
  }
  meta = meta || {};

  const fuelCal = meta.fuelCalibration || meta.fuel || {};
  const fuelConfig = meta.fuelConfig || {};
  const tanksCfg = fuelCal.tanks || {};
  const tanksTelem = point.tanks || point.obd_data?.tanks || {};

  const cfgKeys = typeof tanksCfg === 'object' && tanksCfg !== null
    ? Object.keys(tanksCfg).filter(k => !isNaN(Number(k)))
    : [];
  const telemKeys = typeof tanksTelem === 'object' && tanksTelem !== null
    ? Object.keys(tanksTelem).filter(k => !isNaN(Number(k)))
    : [];

  const maxCfgTankIdx = cfgKeys.length > 0 ? Math.max(...cfgKeys.map(Number)) : 0;
  const maxTelemTankIdx = telemKeys.length > 0 ? Math.max(...telemKeys.map(Number)) : 0;
  const tankCount = Math.max(
    Number(fuelConfig.noOfTank || fuelCal.noOfTank || meta.numberOfTanks || meta.numTank || meta.noOfTank || 1) || 1,
    maxCfgTankIdx,
    maxTelemTankIdx
  );

  const rawTotal = point.fuel !== undefined && point.fuel !== null ? Math.max(0, Number(point.fuel)) : 0;
  const maxRouteFuel = Array.isArray(allPoints)
    ? allPoints.reduce((m, p) => {
        const f = Number(p?.fuel || 0);
        return !isNaN(f) && f > m ? f : m;
      }, 0)
    : 0;

  // Case A: Multiple physical tanks (2 tanks, 3 tanks, etc.)
  if (tankCount >= 2) {
    const caps = [];
    const litresArr = [];
    let hasExplicitTelem = false;

    for (let i = 1; i <= tankCount; i++) {
      const cfg = tanksCfg[String(i)] || tanksCfg[i] || {};
      const telem = tanksTelem[String(i)] || tanksTelem[i] || {};
      const cap = Number(telem.capacity || cfg.tankSize || cfg.capacity || 0) || 0;
      caps.push(cap);

      const val = telem.litres ?? point[`tank${i}_fuel`] ?? point[`fuel${i}`] ?? point[`fuel_${i}`];
      if (val !== undefined && val !== null && !isNaN(Number(val))) {
        hasExplicitTelem = true;
        litresArr.push(Math.max(0, Number(val)));
      } else {
        litresArr.push(null);
      }
    }

    const sumCap = caps.reduce((a, b) => a + b, 0);
    return Array.from({ length: tankCount }, (_, idx) => {
      const i = idx + 1;
      const cap = caps[idx];
      let val = litresArr[idx];
      if (val === null) {
        if (!hasExplicitTelem && rawTotal > 0) {
          val = sumCap > 0 && cap > 0 ? rawTotal * (cap / sumCap) : rawTotal / tankCount;
        } else {
          val = 0;
        }
      }
      const cleanVal = Math.max(0, Math.round(val * 10) / 10);
      const maxScale = Math.max(
        cap,
        sumCap > 0 ? 0 : Math.ceil(maxRouteFuel / tankCount),
        Math.ceil(cleanVal),
        100
      );
      return {
        key: `tank-${i}`,
        label: `Tank ${i}`,
        value: cleanVal,
        max: maxScale
      };
    });
  }

  // Case B: Single tank with multiple sensors (2 sensors, 3 sensors, etc.)
  const t1Cfg = tanksCfg['1'] || tanksCfg[1] || {};
  const t1Telem = tanksTelem['1'] || tanksTelem[1] || {};
  const sensorsObj = t1Cfg.sensors || fuelCal.sensors || {};
  const sensorKeys = typeof sensorsObj === 'object' && sensorsObj !== null
    ? Object.keys(sensorsObj).filter(k => sensorsObj[k] && !isNaN(Number(k)))
    : [];
  const sensorCount = Math.max(
    Number(t1Cfg.noOfSensor || fuelConfig.noOfSensor || fuelCal.noOfSensor || meta.noOfSensor || t1Telem.sensorCount || 1) || 1,
    sensorKeys.length,
    t1Telem.sensor3Litres != null ? 3 : (t1Telem.sensor2Litres != null ? 2 : 1)
  );

  const singleCap = Math.max(
    Number(t1Telem.capacity || t1Cfg.tankSize || t1Cfg.capacity || vehicle.tank_capacity || meta.tankSize || fuelCal.tankSize || fuelConfig.tankSize || 0) || 0,
    Math.ceil(maxRouteFuel),
    Math.ceil(rawTotal),
    100
  );

  if (sensorCount >= 2) {
    return Array.from({ length: sensorCount }, (_, idx) => {
      const i = idx + 1;
      const val = t1Telem[`sensor${i}Litres`] ?? point[`sensor${i}_fuel`] ?? point[`fuel${i}`] ?? point[`fuel_${i}`];
      const numericVal = val !== undefined && val !== null && !isNaN(Number(val))
        ? Math.max(0, Number(val))
        : (i === 1 && t1Telem.litres != null ? Math.max(0, Number(t1Telem.litres)) : (i === 1 ? rawTotal : 0));
      const cleanVal = Math.round(numericVal * 10) / 10;
      return {
        key: `sensor-${i}`,
        label: `Sensor ${i}`,
        value: cleanVal,
        max: Math.max(singleCap, Math.ceil(cleanVal))
      };
    });
  }

  // Case C: Single tank, single sensor
  const cleanVal = Math.round(rawTotal * 10) / 10;
  return [
    {
      key: 'fuel-1',
      label: 'Fuel',
      value: cleanVal,
      max: singleCap
    }
  ];
}
