export const LICENSE_TIER_PREFIXES = {
  'Standard': 'BC',
  'Standard Pro': 'ST',
  'Advanced': 'AD',
  'Premium': 'EN',
  // Backward compatibility aliases
  'Basic': 'BC',
  'Starter': 'ST'
};

/**
 * Returns the license tier ('Standard' | 'Standard Pro' | 'Advanced' | 'Premium' | 'Other') for a vehicle.
 * Seamlessly maps existing production data (BC / Basic -> Standard, ST / Starter -> Standard Pro).
 */
export const getVehicleLicenseTier = (v) => {
  if (!v) return 'Other';
  const meta = v.metadata || {};

  // 1. Explicit licenceType check (case-insensitive, safe against non-string values)
  const rawExplicit = meta.licenceType || v.licenceType || v.licence_type || '';
  const explicitType = (typeof rawExplicit === 'string'
    ? rawExplicit
    : String(rawExplicit?.target?.value ?? '')
  ).trim().toLowerCase();
  if (
    explicitType === 'standard pro' ||
    explicitType === 'starter' ||
    explicitType.includes('starter') ||
    explicitType.includes('standard pro')
  ) {
    return 'Standard Pro';
  }
  if (
    explicitType === 'standard' ||
    explicitType === 'basic' ||
    explicitType.includes('basic') ||
    explicitType.includes('standard')
  ) {
    return 'Standard';
  }
  if (explicitType === 'advanced' || explicitType.includes('advanced')) {
    return 'Advanced';
  }
  if (explicitType === 'premium' || explicitType.includes('premium') || explicitType.includes('enterprise')) {
    return 'Premium';
  }

  // 2. Licence ID prefix check:
  // BC = Standard (formerly Basic)
  // ST = Standard Pro (formerly Starter)
  // AD = Advanced
  // EN / PR = Premium
  const licId = String(v.licenceId || meta.licenceId || v.licence_no || meta.licenceNo || '').trim().toUpperCase();
  if (licId.startsWith('ST')) return 'Standard Pro';
  if (licId.startsWith('BC')) return 'Standard';
  if (licId.startsWith('AD')) return 'Advanced';
  if (licId.startsWith('EN') || licId.startsWith('PR')) return 'Premium';

  return 'Other';
};

/**
 * Normalizes any tier query / filter parameter ('Basic', 'Standard', 'Starter', 'Standard Pro', etc.)
 * to canonical display name.
 */
export const normalizeTierName = (tier) => {
  if (!tier || tier === 'all') return 'all';
  const t = String(tier).trim().toLowerCase();
  if (t === 'starter' || t === 'standard pro' || t === 'standardpro' || t === 'standard_pro') {
    return 'Standard Pro';
  }
  if (t === 'basic' || t === 'standard') {
    return 'Standard';
  }
  if (t === 'advanced') {
    return 'Advanced';
  }
  if (t === 'premium' || t === 'enterprise') {
    return 'Premium';
  }
  return tier;
};

/**
 * Checks whether an individual vehicle has fuel monitoring hardware/capability configured.
 */
/**
 * Checks whether an individual vehicle has an actual physical hardware fuel sensor installed.
 * Strictly separates physical hardware sensors from software-estimated Non-Sensor Fuel.
 */
export const hasVehicleFuelCapability = (v) => {
  if (!v) return false;
  const meta = v.metadata || {};

  // 0. Standard and Standard Pro never include physical fuel sensor hardware
  const tier = getVehicleLicenseTier(v);
  if (tier === 'Standard' || tier === 'Standard Pro') {
    return false;
  }

  // 1. Explicit boolean flag if configured on vehicle
  if (v.fuel_sensor === false || v.has_fuel_sensor === false || meta.fuel_sensor === false || meta.has_fuel_sensor === false) {
    return false;
  }
  if (v.fuel_sensor === true || v.has_fuel_sensor === true || meta.fuel_sensor === true || meta.has_fuel_sensor === true) {
    return true;
  }

  // 2. Physical hardware sensor number (e.g. 'FS-1476')
  if (meta.sensorNo && String(meta.sensorNo).trim() !== '' && String(meta.sensorNo).trim() !== '0') {
    return true;
  }

  // 3. Physical hardware calibration table (multipoint rod/capacitive calibration)
  const fuelCal = meta.fuelCalibration || meta.fuel || {};
  if (fuelCal && typeof fuelCal === 'object' && Object.keys(fuelCal).length > 0) {
    if (fuelCal.tanks || fuelCal.calibration || fuelCal.calibrationPoints) {
      return true;
    }
  }

  // 4. Physical tank size configured in device hardware metadata (only if not a non-sensor manual vehicle)
  const metaTank = parseFloat(meta.tankSize || meta.tank_size || meta.tankCapacity || 0);
  if (!isNaN(metaTank) && metaTank > 0 && !v.manual_tank_capacity) {
    return true;
  }

  // 5. Tier based detection for physical hardware (Advanced AD / Premium EN)
  if ((tier === 'Advanced' || tier === 'Premium') && !v.manual_tank_capacity) {
    return true;
  }

  return false;
};

export const hasPhysicalFuelSensor = hasVehicleFuelCapability;

/**
 * Which fuel information a vehicle may show:
 *   'ns'     - Non-Sensor Fuel was set up for it (manual fuel config)
 *   'sensor' - it has a physical fuel sensor
 *   'none'   - neither: show no fuel values at all (a stored 0 is not a reading)
 */
export const getFuelDisplayMode = (v) => {
  if (!v) return 'none';
  if (v.is_manual_fuel || v.manual_tank_capacity) return 'ns';
  return hasVehicleFuelCapability(v) ? 'sensor' : 'none';
};

/**
 * Checks whether a fleet of vehicles has ANY vehicle with fuel capability.
 */
export const hasAnyFuelVehicle = (vehicles) => {
  if (!Array.isArray(vehicles) || vehicles.length === 0) return false;
  return vehicles.some(v => hasVehicleFuelCapability(v));
};

export const LICENSE_TIER_RANK = {
  'Standard': 1,
  'Standard Pro': 2,
  'Advanced': 3,
  'Premium': 4
};

/**
 * Returns the highest license tier across a fleet of vehicles.
 * Defaults to 'Standard' if no vehicles or no recognized tier is found.
 */
export const getFleetMaxLicenseTier = (vehicles) => {
  if (!Array.isArray(vehicles) || vehicles.length === 0) return 'Standard';
  let maxRank = 0;
  let maxTier = 'Standard';
  for (const v of vehicles) {
    const tier = getVehicleLicenseTier(v);
    const rank = LICENSE_TIER_RANK[tier] || 0;
    if (rank > maxRank) {
      maxRank = rank;
      maxTier = tier;
    }
  }
  return maxTier;
};

/**
 * Minimum license tier required for each report route.
 */
export const REPORT_MIN_TIER = {
  // Standard
  '/admin/reports/distance': 'Standard',
  '/admin/reports/ignition': 'Standard',
  '/admin/reports/overspeeding': 'Standard',
  '/admin/reports/stoppage': 'Standard',
  '/admin/reports/daily-trip': 'Standard',
  '/admin/reports/trip': 'Standard',
  '/admin/reports/idle': 'Standard',
  '/admin/reports/route-history': 'Standard',
  // Standard Pro (Standard Plus)
  '/fuel-overview': 'Standard Pro',
  '/fuel-graph': 'Standard Pro',
  '/fuel-entry': 'Standard Pro',
  '/fuel-report': 'Standard Pro',
  '/admin/reports/manual-trips': 'Standard Pro',
  '/admin/reports/vehicle-activity': 'Standard Pro',
  '/admin/reports/geofence-single': 'Standard Pro',
  '/admin/reports/geofence-oneway': 'Standard Pro',
  '/admin/reports/geofence-twoway': 'Standard Pro',
  '/admin/reports/geofence-roundtrip': 'Standard Pro',
  '/admin/reports/geofence-transit': 'Standard Pro',
  // Advanced
  '/admin/reports/fuel-refill': 'Advanced',
  '/admin/reports/fuel-consumption': 'Advanced',
  '/admin/reports/kmpl-mileage': 'Advanced',
  '/admin/reports/lph-burn-rate': 'Advanced',
  '/admin/reports/fuel-theft': 'Advanced',
  '/admin/reports/fuel-consolidated': 'Advanced',
  // Premium
  '/vehicle-compliance': 'Premium',
  '/admin/reports/consolidated': 'Premium',
  '/admin/reports/individual': 'Premium'
};

/**
 * Checks whether a user/fleet can access a given report path based on license tier.
 */
export const canAccessReport = (path, vehicles, userRole) => {
  if (userRole === 'superadmin' || userRole === 'dealer') return true;
  const minTier = REPORT_MIN_TIER[path];
  if (!minTier) return true;
  const fleetTier = getFleetMaxLicenseTier(vehicles);
  return (LICENSE_TIER_RANK[fleetTier] || 1) >= (LICENSE_TIER_RANK[minTier] || 1);
};
