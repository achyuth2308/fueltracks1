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
