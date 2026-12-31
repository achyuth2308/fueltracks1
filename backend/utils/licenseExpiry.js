// ============================================================
// VEHICLE LICENSE EXPIRY HELPERS (licenseExpiry.js)
// Shared enforcement & auto-release rules across REST, Reports,
// Fuel, Alerts, and Socket.io streams.
// ============================================================

const IST_TIMEZONE = 'Asia/Kolkata';

const SALES_CONTACT_PHONE = '7337433356';
const LICENSE_EXPIRED_CODE = 'LICENSE_EXPIRED';
const LICENSE_EXPIRED_MESSAGE =
  `Licence has expired. Please renew by contacting the sales team at ${SALES_CONTACT_PHONE}.`;

/**
 * Subtracts calendar days from a YYYY-MM-DD date string.
 */
function shiftYmd(ymd, deltaDays) {
  if (!ymd) return null;
  const d = new Date(`${ymd}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return null;
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

/**
 * Formats a Date or date-string into YYYY-MM-DD in Asia/Kolkata.
 * Plain YYYY-MM-DD strings are kept verbatim to avoid UTC shift.
 */
function getIstYmd(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  }
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-CA', { timeZone: IST_TIMEZONE });
}

/**
 * Computes expiry cutoff matching business rule:
 * telemetry is cut 1 day before the calendar expiry date (IST).
 * E.g. expiryDate 2026-12-27 -> cuts starting 2026-12-26 (diffDays <= 1).
 */
function getLicenseExpiryStatus(vehicleOrDate) {
  const rawDate =
    vehicleOrDate && typeof vehicleOrDate === 'object' && !(vehicleOrDate instanceof Date)
      ? (vehicleOrDate.licence_expire_date ?? vehicleOrDate.licenceExpiryDate ?? vehicleOrDate.expiryDate)
      : vehicleOrDate;

  const expiryYmd = getIstYmd(rawDate);
  if (!expiryYmd) {
    return { isExpired: false, expiryDate: null, expiryYmd: null, cutoffYmd: null, todayYmd: null };
  }

  const cutoffYmd = shiftYmd(expiryYmd, -1);
  const todayYmd = getIstYmd(new Date());
  const isExpired = Boolean(todayYmd && cutoffYmd && todayYmd >= cutoffYmd);
  return {
    isExpired,
    expiryDate: rawDate,
    expiryYmd,
    cutoffYmd,
    todayYmd,
  };
}

function isVehicleLicenseExpired(vehicleOrDate) {
  return getLicenseExpiryStatus(vehicleOrDate).isExpired;
}

/**
 * Only customer logins are gated on expired vehicles so superadmin & dealer
 * retain access to manage, edit, and renew vehicle licenses.
 */
function isRoleSubjectToLicenseBlock(role) {
  return role === 'customer';
}

function buildLicenseExpiredPayload(vehicle = null) {
  const payload = {
    success: false,
    code: LICENSE_EXPIRED_CODE,
    error: LICENSE_EXPIRED_MESSAGE,
    message: 'Licence Expired',
    is_licence_expired: true,
  };
  if (vehicle && typeof vehicle === 'object') {
    payload.vehicle = {
      id: vehicle.id || null,
      name: vehicle.name || null,
      plate: vehicle.plate || null,
      licence_expire_date: vehicle.licence_expire_date || null,
    };
  }
  return payload;
}

function sendLicenseExpiredResponse(res, vehicle = null) {
  return res.status(403).json(buildLicenseExpiredPayload(vehicle));
}

/**
 * Masks live telemetry & fuel fields on an expired vehicle list item
 * while preserving identity & expiry fields so cards remain visible
 * and can display "Licence Expired" when tapped.
 */
function maskExpiredVehicle(vehicle) {
  if (!vehicle || typeof vehicle !== 'object') return vehicle;
  return {
    ...vehicle,
    lat: null,
    lng: null,
    current_speed: 0,
    speed: 0,
    current_fuel: null,
    fuel: null,
    raw_fuel: null,
    tank_capacity: null,
    fuel_percentage: null,
    tanks: null,
    manual_tank_capacity: null,
    manual_fuel_consumed: 0,
    manual_mileage: null,
    manual_estimated_range: null,
    mileage: null,
    estimated_range: null,
    current_ignition: false,
    ignition: false,
    current_voltage: null,
    voltage: null,
    current_battery: null,
    battery: null,
    is_online: false,
    isOnline: false,
    is_immobilized: false,
    immobilizer_updated_at: null,
    last_seen: null,
    current_odometer: null,
    today_distance: 0,
    current_direction: null,
    current_satellites: null,
    current_gsm_signal: null,
    rpm: null,
    coolant_temp: null,
    throttle: null,
    obd_data: null,
    status: 'expired',
    statusKey: 'expired',
    isMoving: false,
    is_moving: false,
    motion_status: 'Licence Expired',
    motionStatus: 'Licence Expired',
    engine_status: 'Locked',
    engineStatus: 'Locked',
    is_licence_expired: true,
    licence_status: 'expired',
    licence_message: 'Licence Expired',
  };
}

function hasConfiguredHardwareFuel(v) {
  const meta = (v && typeof v.metadata === 'object' && v.metadata) ? v.metadata : {};
  if (meta.hasFuelSensor === false || meta.hasFuelSensor === 'NO' || meta.hasFuelSensor === 'false') return false;
  if (meta.obdFuelEnabled === true || meta.isNonSensor === true || meta.isNonSensor === 'YES' || meta.manualFuel === true) return true;

  const tankSize = parseFloat(meta.tankSize || meta.tank_size || meta.tankCapacity || meta.fuelConfig?.tankSize || 0);
  const hasCal = Boolean(
    meta.fuelCalibration &&
    (meta.fuelCalibration.tanks ||
      (Array.isArray(meta.fuelCalibration.calibrationPoints) && meta.fuelCalibration.calibrationPoints.length > 0))
  );
  const sensorNo = String(meta.sensorNo || meta.sensor_no || '').trim().toLowerCase();
  const hasSensorNo = Boolean(sensorNo && sensorNo !== '0' && sensorNo !== 'none');
  const lic = String(meta.licenceType || v.licence_type || '').trim().toLowerCase();

  if (lic === 'standard' || lic === 'standard pro' || lic === 'basic' || lic === 'starter') {
    return tankSize > 0 && (hasCal || hasSensorNo);
  }
  return tankSize > 0 || hasCal || hasSensorNo;
}

function annotateVehicleList(vehicles, role) {
  if (!Array.isArray(vehicles)) return vehicles;
  const shouldMask = isRoleSubjectToLicenseBlock(role);
  return vehicles.map((v) => {
    const expired = isVehicleLicenseExpired(v);
    if (shouldMask && expired) {
      return maskExpiredVehicle(v);
    }
    const fuelEnabled = hasConfiguredHardwareFuel(v);
    return {
      ...v,
      ...(fuelEnabled ? {} : { hasFuelSensor: false }),
      is_licence_expired: expired,
      licence_status: expired ? 'expired' : 'active',
    };
  });
}

async function deleteRedisKeysByPattern(redis, pattern) {
  if (!redis || typeof redis.scan !== 'function') return;
  let cursor = '0';
  do {
    const reply = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', 200);
    cursor = reply[0];
    const keys = reply[1];
    if (Array.isArray(keys) && keys.length > 0) {
      await redis.del(...keys);
    }
  } while (cursor !== '0');
}

/**
 * Clears cached IMEI lookup, route cache, and cached reports when a vehicle's
 * expiry date is updated or renewed so data locks or releases immediately.
 */
async function invalidateVehicleLicenseCaches({ vehicleId, imei, orgId, redis } = {}) {
  if (global.routeCache instanceof Map && vehicleId) {
    const prefix = `${vehicleId}_`;
    for (const key of global.routeCache.keys()) {
      if (String(key).startsWith(prefix)) {
        global.routeCache.delete(key);
      }
    }
  }

  let redisClient = redis;
  if (!redisClient) {
    try {
      ({ redis: redisClient } = require('../config/redis'));
    } catch (_) {
      redisClient = null;
    }
  }
  if (!redisClient) return;

  const ops = [];
  if (imei) {
    ops.push(redisClient.del(`vehicle:imei:${imei}`).catch(() => {}));
  }
  if (orgId) {
    ops.push(deleteRedisKeysByPattern(redisClient, `rep_cache:${orgId}:*`).catch(() => {}));
  }
  if (vehicleId) {
    ops.push(deleteRedisKeysByPattern(redisClient, `rep_cache:*${vehicleId}*`).catch(() => {}));
  }
  // Customer reports may key by userId and omit vehicleId when viewing all vehicles.
  ops.push(deleteRedisKeysByPattern(redisClient, 'rep_cache:*:*:customer:*').catch(() => {}));
  await Promise.all(ops);
}

/**
 * Notifies open customer/admin Socket.io clients when license status changes.
 * On renewal (not expired), pushes the latest unmasked snapshot right away so
 * live UI recovers without waiting for the next GPS packet.
 */
async function emitVehicleLicenseChange(io, vehicle) {
  if (!io || !vehicle || !vehicle.id) return;
  const expired = isVehicleLicenseExpired(vehicle);
  const metaPayload = {
    vehicleId: vehicle.id,
    imei: vehicle.imei || null,
    is_licence_expired: expired,
    licence_status: expired ? 'expired' : 'active',
    licence_expire_date: vehicle.licence_expire_date || null,
  };

  io.to(`customer:vehicle:${vehicle.id}`).emit('vehicle:license_updated', metaPayload);
  io.to(`vehicle:${vehicle.id}`).emit('vehicle:license_updated', metaPayload);

  if (!expired) {
    const speed = Number(vehicle.current_speed ?? 0);
    const ignition = Boolean(vehicle.current_ignition);
    const statusKey = !ignition ? 'parked' : speed > 5 ? 'moving' : 'idle';
    io.to(`customer:vehicle:${vehicle.id}`).emit('location:update', {
      vehicleId: vehicle.id,
      imei: vehicle.imei || null,
      name: vehicle.name,
      plate: vehicle.plate,
      lat: vehicle.lat ?? null,
      lng: vehicle.lng ?? null,
      speed,
      direction: vehicle.current_direction ?? null,
      fuel: vehicle.current_fuel ?? null,
      current_fuel: vehicle.current_fuel ?? null,
      tanks: vehicle.tanks || null,
      tank_capacity: vehicle.tank_capacity ?? null,
      fuel_percentage: vehicle.fuel_percentage ?? null,
      ignition,
      voltage: vehicle.current_voltage ?? null,
      battery: vehicle.current_battery ?? null,
      odometer: vehicle.current_odometer ?? null,
      today_distance: vehicle.today_distance ?? 0,
      satellites: vehicle.current_satellites ?? null,
      gsmSignal: vehicle.current_gsm_signal ?? null,
      isOnline: Boolean(vehicle.is_online),
      is_online: Boolean(vehicle.is_online),
      deviceTime: vehicle.last_seen || null,
      status: statusKey,
      statusKey,
      is_licence_expired: false,
      licence_status: 'active',
    });
  } else {
    io.to(`customer:vehicle:${vehicle.id}`).emit('location:update', {
      vehicleId: vehicle.id,
      imei: vehicle.imei || null,
      name: vehicle.name,
      plate: vehicle.plate,
      lat: null,
      lng: null,
      speed: 0,
      fuel: null,
      current_fuel: null,
      tanks: null,
      tank_capacity: null,
      fuel_percentage: null,
      ignition: false,
      voltage: null,
      battery: null,
      odometer: null,
      today_distance: 0,
      satellites: null,
      gsmSignal: null,
      isOnline: false,
      is_online: false,
      deviceTime: null,
      status: 'expired',
      statusKey: 'expired',
      motion_status: 'Licence Expired',
      engine_status: 'Locked',
      is_licence_expired: true,
      licence_status: 'expired',
    });
  }
}

module.exports = {
  IST_TIMEZONE,
  LICENSE_EXPIRED_CODE,
  LICENSE_EXPIRED_MESSAGE,
  getIstYmd,
  getLicenseExpiryStatus,
  isVehicleLicenseExpired,
  isRoleSubjectToLicenseBlock,
  buildLicenseExpiredPayload,
  sendLicenseExpiredResponse,
  maskExpiredVehicle,
  annotateVehicleList,
  invalidateVehicleLicenseCaches,
  emitVehicleLicenseChange,
};
