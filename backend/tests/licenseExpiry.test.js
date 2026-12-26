const { test, describe } = require('node:test');
const assert = require('node:assert');
const {
  LICENSE_EXPIRED_CODE,
  getIstYmd,
  getLicenseExpiryStatus,
  isVehicleLicenseExpired,
  isRoleSubjectToLicenseBlock,
  sendLicenseExpiredResponse,
  maskExpiredVehicle,
  annotateVehicleList,
  invalidateVehicleLicenseCaches,
  emitVehicleLicenseChange,
} = require('../utils/licenseExpiry');

function shiftIstDays(deltaDays) {
  const todayStr = getIstYmd(new Date());
  const d = new Date(`${todayStr}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

describe('Vehicle License Expiry Enforcement & Renewal Release', () => {
  const sampleVehicle = {
    id: '11111111-1111-1111-1111-111111111111',
    org_id: '22222222-2222-2222-2222-222222222222',
    imei: '358480081234567',
    name: 'TRUCK-01',
    plate: 'AP09AB1234',
    lat: 17.385,
    lng: 78.4867,
    current_speed: 45,
    current_fuel: 120.5,
    fuel_percentage: 60.2,
    tank_capacity: 200,
    current_ignition: true,
    current_voltage: 24.1,
    current_battery: 100,
    is_online: true,
    last_seen: '2026-12-26T04:00:00.000Z',
    current_odometer: 51234,
    today_distance: 84.5,
    licence_expire_date: shiftIstDays(-2),
  };

  test('cuts telemetry 1 day before expiry date in Asia/Kolkata', () => {
    assert.strictEqual(isVehicleLicenseExpired({ licence_expire_date: shiftIstDays(-1) }), true);
    assert.strictEqual(isVehicleLicenseExpired({ licence_expire_date: shiftIstDays(0) }), true);
    assert.strictEqual(isVehicleLicenseExpired({ licence_expire_date: shiftIstDays(1) }), true);
    assert.strictEqual(isVehicleLicenseExpired({ licence_expire_date: shiftIstDays(2) }), false);
    assert.strictEqual(isVehicleLicenseExpired({ licence_expire_date: shiftIstDays(5) }), false);
    assert.strictEqual(isVehicleLicenseExpired({ licence_expire_date: null }), false);

    // Midnight IST (UTC 18:30 previous UTC day) 2 days ahead is still active
    const twoDaysAhead = shiftIstDays(2);
    const midnightIstUtc = new Date(`${twoDaysAhead}T00:00:00+05:30`).toISOString();
    assert.strictEqual(getLicenseExpiryStatus({ licence_expire_date: midnightIstUtc }).isExpired, false);
  });

  test('only blocks customer role so superadmin and dealer can manage and renew', () => {
    assert.strictEqual(isRoleSubjectToLicenseBlock('customer'), true);
    assert.strictEqual(isRoleSubjectToLicenseBlock('dealer'), false);
    assert.strictEqual(isRoleSubjectToLicenseBlock('superadmin'), false);
  });

  test('masks telemetry in list for customer while keeping card identity, and restores when renewed', () => {
    const expiredForCustomer = annotateVehicleList([sampleVehicle], 'customer')[0];
    assert.strictEqual(expiredForCustomer.id, sampleVehicle.id);
    assert.strictEqual(expiredForCustomer.plate, sampleVehicle.plate);
    assert.strictEqual(expiredForCustomer.name, sampleVehicle.name);
    assert.strictEqual(expiredForCustomer.is_licence_expired, true);
    assert.strictEqual(expiredForCustomer.licence_message, 'Licence Expired');
    assert.strictEqual(expiredForCustomer.lat, null);
    assert.strictEqual(expiredForCustomer.lng, null);
    assert.strictEqual(expiredForCustomer.current_speed, 0);
    assert.strictEqual(expiredForCustomer.current_fuel, null);
    assert.strictEqual(expiredForCustomer.current_ignition, false);
    assert.strictEqual(expiredForCustomer.is_online, false);
    assert.strictEqual(expiredForCustomer.last_seen, null);
    assert.strictEqual(expiredForCustomer.current_odometer, null);
    assert.strictEqual(expiredForCustomer.today_distance, 0);

    // Dealer still sees unmasked data so they can inspect and renew
    const expiredForDealer = annotateVehicleList([sampleVehicle], 'dealer')[0];
    assert.strictEqual(expiredForDealer.is_licence_expired, true);
    assert.strictEqual(expiredForDealer.lat, sampleVehicle.lat);
    assert.strictEqual(expiredForDealer.lng, sampleVehicle.lng);

    // Renewing expiry date to future immediately releases all telemetry for customer
    const renewedVehicle = { ...sampleVehicle, licence_expire_date: shiftIstDays(365) };
    const restoredForCustomer = annotateVehicleList([renewedVehicle], 'customer')[0];
    assert.strictEqual(restoredForCustomer.is_licence_expired, false);
    assert.strictEqual(restoredForCustomer.licence_status, 'active');
    assert.strictEqual(restoredForCustomer.lat, sampleVehicle.lat);
    assert.strictEqual(restoredForCustomer.lng, sampleVehicle.lng);
    assert.strictEqual(restoredForCustomer.current_speed, 45);
    assert.strictEqual(restoredForCustomer.current_fuel, 120.5);
    assert.strictEqual(restoredForCustomer.is_online, true);
  });

  test('sendLicenseExpiredResponse sends 403 LICENSE_EXPIRED payload', () => {
    let sentStatus = null;
    let sentBody = null;
    const mockRes = {
      status(code) {
        sentStatus = code;
        return this;
      },
      json(body) {
        sentBody = body;
        return body;
      },
    };
    sendLicenseExpiredResponse(mockRes, sampleVehicle);
    assert.strictEqual(sentStatus, 403);
    assert.strictEqual(sentBody.success, false);
    assert.strictEqual(sentBody.code, LICENSE_EXPIRED_CODE);
    assert.strictEqual(sentBody.message, 'Licence Expired');
    assert.strictEqual(sentBody.is_licence_expired, true);
    assert.strictEqual(sentBody.vehicle.id, sampleVehicle.id);
  });

  test('invalidateVehicleLicenseCaches clears IMEI cache, routeCache, and report caches', async () => {
    global.routeCache = new Map([
      [`${sampleVehicle.id}_2026-12-25_2026-12-26`, { timestamp: Date.now(), data: {} }],
      ['other-vehicle_2026-12-25_2026-12-26', { timestamp: Date.now(), data: {} }],
    ]);

    const deletedKeys = [];
    const mockRedis = {
      async del(...keys) {
        deletedKeys.push(...keys);
      },
      async scan(cursor, _m, pattern) {
        if (pattern.startsWith(`rep_cache:${sampleVehicle.org_id}:`)) {
          return ['0', [`rep_cache:${sampleVehicle.org_id}:u1:customer:/trip`]];
        }
        return ['0', []];
      },
    };

    await invalidateVehicleLicenseCaches({
      vehicleId: sampleVehicle.id,
      imei: sampleVehicle.imei,
      orgId: sampleVehicle.org_id,
      redis: mockRedis,
    });

    assert.strictEqual(global.routeCache.has(`${sampleVehicle.id}_2026-12-25_2026-12-26`), false);
    assert.strictEqual(global.routeCache.has('other-vehicle_2026-12-25_2026-12-26'), true);
    assert.ok(deletedKeys.includes(`vehicle:imei:${sampleVehicle.imei}`));
    assert.ok(deletedKeys.includes(`rep_cache:${sampleVehicle.org_id}:u1:customer:/trip`));
    delete global.routeCache;
  });

  test('emitVehicleLicenseChange pushes live release or lock events to customer socket room', async () => {
    const emitted = [];
    const mockIo = {
      to(room) {
        return {
          emit(event, payload) {
            emitted.push({ room, event, payload });
          },
        };
      },
    };

    const renewedVehicle = { ...sampleVehicle, licence_expire_date: shiftIstDays(30) };
    await emitVehicleLicenseChange(mockIo, renewedVehicle);

    const custLicenseEvt = emitted.find(
      (e) => e.room === `customer:vehicle:${sampleVehicle.id}` && e.event === 'vehicle:license_updated'
    );
    const custLocEvt = emitted.find(
      (e) => e.room === `customer:vehicle:${sampleVehicle.id}` && e.event === 'location:update'
    );
    assert.ok(custLicenseEvt);
    assert.strictEqual(custLicenseEvt.payload.is_licence_expired, false);
    assert.ok(custLocEvt);
    assert.strictEqual(custLocEvt.payload.lat, sampleVehicle.lat);
    assert.strictEqual(custLocEvt.payload.isOnline, true);

    emitted.length = 0;
    await emitVehicleLicenseChange(mockIo, sampleVehicle);
    const lockedLocEvt = emitted.find(
      (e) => e.room === `customer:vehicle:${sampleVehicle.id}` && e.event === 'location:update'
    );
    assert.ok(lockedLocEvt);
    assert.strictEqual(lockedLocEvt.payload.lat, null);
    assert.strictEqual(lockedLocEvt.payload.is_licence_expired, true);
  });

  test('maskExpiredVehicle keeps reference fields and clears telemetry', () => {
    const masked = maskExpiredVehicle(sampleVehicle);
    assert.strictEqual(masked.fuel, null);
    assert.strictEqual(masked.today_distance, 0);
    assert.strictEqual(masked.licence_expire_date, sampleVehicle.licence_expire_date);
  });
});
