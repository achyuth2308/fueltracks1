const { test, describe } = require('node:test');
const assert = require('node:assert');
const {
  createNhaiPushService,
  buildNhaiPayload,
  formatNhaiDate,
  isNhaiAccepted,
} = require('../services/nhaiPushService');

function makeTestEnv(overrides = {}) {
  return {
    NHAI_PUSH_ENABLED: true,
    NHAI_ENDPOINT: 'https://api.nhaiers.com/api/GPS/SaveGpsData',
    NHAI_USER: 'test_user',
    NHAI_PASSWORD: 'test_password',
    NHAI_GROUP_NAME: 'tollvehicles',
    NHAI_ORG_ID: '',
    NHAI_THROTTLE_MS: 15000,
    NHAI_OFF_VALUE: 'Of',
    NHAI_SKIP_EXPIRED: true,
    ...overrides,
  };
}

describe('NHAI ERS Push Service (Toll Vehicles)', () => {
  test('formatNhaiDate formats UTC to IST yyyy-MM-dd HH:mm:ss and clamps drift', () => {
    const fixedNow = Date.UTC(2026, 3, 7, 15, 49, 42); // 2026-04-07 21:19:42 IST
    assert.strictEqual(
      formatNhaiDate(new Date(fixedNow).toISOString(), fixedNow),
      '2026-04-07 21:19:42'
    );

    // Future > 2 min clamps to now
    const futureIso = new Date(fixedNow + 10 * 60 * 1000).toISOString();
    assert.strictEqual(formatNhaiDate(futureIso, fixedNow), '2026-04-07 21:19:42');

    // Ancient > 24h clamps to now
    const ancientIso = new Date(fixedNow - 48 * 3600 * 1000).toISOString();
    assert.strictEqual(formatNhaiDate(ancientIso, fixedNow), '2026-04-07 21:19:42');
  });

  test('buildNhaiPayload matches Section 5.3 field names, types, and On/Of rules', () => {
    const nowMs = Date.UTC(2026, 3, 7, 15, 49, 42);
    const vehicle = {
      id: 'v-1',
      imei: '5754120090401',
      plate: 'MH 04 FA 1905',
      name: 'Patrol-1',
    };

    const payloadOn = buildNhaiPayload(vehicle, {
      lat: 19.076,
      lng: 72.8777,
      speed: 48.5,
      voltage: 12.6,
      odometer: 1234.56,
      ignition: true,
      powerCut: false,
      altitude: 14,
      deviceTime: new Date(nowMs).toISOString(),
      isLive: true,
    }, { offValue: 'Of', nowMs });

    assert.strictEqual(payloadOn.ImeiNo, '5754120090401');
    assert.strictEqual(payloadOn.VehicleNo, 'MH04FA1905');
    assert.strictEqual(typeof payloadOn.Speed, 'number');
    assert.strictEqual(payloadOn.Speed, 48.5);
    assert.strictEqual(payloadOn.IPower, 'On');
    assert.strictEqual(payloadOn.IIgnition, 'On');
    assert.strictEqual(typeof payloadOn.IBatteryVolt, 'number');
    assert.strictEqual(payloadOn.IBatteryVolt, 12.6);
    assert.strictEqual(typeof payloadOn.Odo, 'number');
    assert.strictEqual(payloadOn.Odo, 1234.56);
    assert.strictEqual(payloadOn.IsLive, true);
    assert.strictEqual(typeof payloadOn.Altitude, 'number');
    assert.strictEqual(payloadOn.Altitude, 14);
    assert.strictEqual(payloadOn.DateAndTime, '2026-04-07 21:19:42');
    assert.strictEqual(typeof payloadOn.Lat, 'string');
    assert.strictEqual(payloadOn.Lat, '19.076');
    assert.strictEqual(typeof payloadOn.Lng, 'string');
    assert.strictEqual(payloadOn.Lng, '72.8777');

    // Low voltage / ignition off maps to 'Of'
    const payloadOff = buildNhaiPayload(vehicle, {
      lat: 19.076,
      lng: 72.8777,
      speed: 0,
      voltage: 3.2,
      ignition: false,
      deviceTime: new Date(nowMs).toISOString(),
    }, { offValue: 'Of', nowMs });

    assert.strictEqual(payloadOff.IPower, 'Of');
    assert.strictEqual(payloadOff.IIgnition, 'Of');
  });

  test('isNhaiAccepted handles {true}, true, false, and HTTP errors', () => {
    assert.strictEqual(isNhaiAccepted(200, '{true}'), true);
    assert.strictEqual(isNhaiAccepted(200, 'true'), true);
    assert.strictEqual(isNhaiAccepted(200, '{"status":true}'), true);
    assert.strictEqual(isNhaiAccepted(200, '{false}'), false);
    assert.strictEqual(isNhaiAccepted(200, '{"status":false}'), false);
    assert.strictEqual(isNhaiAccepted(401, 'Unauthorized'), false);
    assert.strictEqual(isNhaiAccepted(500, 'Internal Server Error'), false);
  });

  test('pushes only vehicles in Toll Vehicles group and skips non-group vehicles', async () => {
    const httpCalls = [];
    const redisSets = [];
    let currentTime = 1_700_000_000_000;

    const service = createNhaiPushService({
      env: makeTestEnv(),
      now: () => currentTime,
      disableAutoTimer: true,
      db: {
        query: async () => ({
          rows: [{ id: 'v-toll-1', imei: '111111111111111' }],
        }),
      },
      redis: {
        set: async (k, v) => { redisSets.push({ k, v }); },
      },
      isVehicleLicenseExpired: () => false,
      httpPost: async (body, auth) => {
        httpCalls.push({ body: JSON.parse(body), auth });
        return { statusCode: 200, body: '{true}' };
      },
    });

    await service.refreshNhaiVehicles();

    // Non-group vehicle -> skipped with 0 HTTP calls
    const resOther = await service.pushToNhai(
      { id: 'v-other', imei: '999999999999999', plate: 'KA01AB0001' },
      { lat: 12.97, lng: 77.59, speed: 30, ignition: true, deviceTime: currentTime }
    );
    assert.strictEqual(resOther, false);
    assert.strictEqual(httpCalls.length, 0);

    // Group vehicle -> pushed with Basic Auth header
    const resToll = await service.pushToNhai(
      { id: 'v-toll-1', imei: '111111111111111', plate: 'TN01AB1234' },
      { lat: 13.08, lng: 80.27, speed: 55, ignition: true, deviceTime: currentTime }
    );
    assert.strictEqual(resToll, true);
    assert.strictEqual(httpCalls.length, 1);
    assert.strictEqual(
      httpCalls[0].auth,
      `Basic ${Buffer.from('test_user:test_password').toString('base64')}`
    );
    assert.strictEqual(httpCalls[0].body.ImeiNo, '111111111111111');
    assert.strictEqual(httpCalls[0].body.VehicleNo, 'TN01AB1234');
    assert.strictEqual(redisSets.length, 1);
    assert.strictEqual(redisSets[0].k, 'api_push_status:111111111111111');
    assert.strictEqual(JSON.parse(redisSets[0].v).target, 'NHAI ERS');
    assert.strictEqual(JSON.parse(redisSets[0].v).status, 'SUCCESS');
  });

  test('skips license-expired vehicles and resumes when license is active', async () => {
    const httpCalls = [];
    let currentTime = 1_700_000_000_000;

    const service = createNhaiPushService({
      env: makeTestEnv(),
      now: () => currentTime,
      disableAutoTimer: true,
      db: {
        query: async () => ({
          rows: [{ id: 'v-toll-2', imei: '222222222222222' }],
        }),
      },
      redis: null,
      isVehicleLicenseExpired: (v) => Boolean(v._expired),
      httpPost: async (body) => {
        httpCalls.push(JSON.parse(body));
        return { statusCode: 200, body: '{true}' };
      },
    });

    await service.refreshNhaiVehicles();

    // Expired license -> skipped even though in Toll Vehicles
    const pushedExpired = await service.pushToNhai(
      { id: 'v-toll-2', imei: '222222222222222', plate: 'AP09XY1111', _expired: true },
      { lat: 17.38, lng: 78.48, speed: 40, ignition: true, deviceTime: currentTime }
    );
    assert.strictEqual(pushedExpired, false);
    assert.strictEqual(httpCalls.length, 0);

    // Renewed license -> pushes immediately (not blocked by throttle since expired was skipped)
    const pushedActive = await service.pushToNhai(
      { id: 'v-toll-2', imei: '222222222222222', plate: 'AP09XY1111', _expired: false },
      { lat: 17.38, lng: 78.48, speed: 40, ignition: true, deviceTime: currentTime }
    );
    assert.strictEqual(pushedActive, true);
    assert.strictEqual(httpCalls.length, 1);
  });

  test('enforces per-vehicle throttle and deduplicates Redis status writes', async () => {
    let httpCount = 0;
    const redisWrites = [];
    let currentTime = 1_700_000_000_000;

    const service = createNhaiPushService({
      env: makeTestEnv({ NHAI_THROTTLE_MS: 15000 }),
      now: () => currentTime,
      disableAutoTimer: true,
      db: { query: async () => ({ rows: [{ id: 'v-3', imei: '333333333333333' }] }) },
      redis: { set: async (k, v) => { redisWrites.push(JSON.parse(v)); } },
      isVehicleLicenseExpired: () => false,
      httpPost: async () => {
        httpCount++;
        return { statusCode: 200, body: '{true}' };
      },
    });

    await service.refreshNhaiVehicles();
    const v = { id: 'v-3', imei: '333333333333333', plate: 'DL01AA0001' };

    // t=0: allowed, Redis written
    assert.strictEqual(await service.pushToNhai(v, { lat: 28.6, lng: 77.2, deviceTime: currentTime }), true);
    assert.strictEqual(httpCount, 1);
    assert.strictEqual(redisWrites.length, 1);

    // t=5s: throttled
    currentTime += 5000;
    assert.strictEqual(await service.pushToNhai(v, { lat: 28.61, lng: 77.21, deviceTime: currentTime }), false);
    assert.strictEqual(httpCount, 1);

    // t=20s: allowed, but Redis status unchanged (<60s) so Redis write skipped
    currentTime += 15000;
    assert.strictEqual(await service.pushToNhai(v, { lat: 28.62, lng: 77.22, deviceTime: currentTime }), true);
    assert.strictEqual(httpCount, 2);
    assert.strictEqual(redisWrites.length, 1);

    // t=65s: allowed, >=60s elapsed so Redis status refreshed
    currentTime += 45000;
    assert.strictEqual(await service.pushToNhai(v, { lat: 28.63, lng: 77.23, deviceTime: currentTime }), true);
    assert.strictEqual(httpCount, 3);
    assert.strictEqual(redisWrites.length, 2);
  });

  test('applies 15m backoff on unmapped/401 and opens circuit breaker on consecutive 5xx/timeouts', async () => {
    let currentTime = 1_700_000_000_000;
    let mode = 'unmapped';
    let calls = 0;

    const service = createNhaiPushService({
      env: makeTestEnv({ NHAI_THROTTLE_MS: 1000 }),
      now: () => currentTime,
      disableAutoTimer: true,
      db: {
        query: async () => ({
          rows: [
            { id: 'v-u', imei: '444444444444444' },
            { id: 'v-cb', imei: '555555555555555' },
          ],
        }),
      },
      redis: null,
      isVehicleLicenseExpired: () => false,
      httpPost: async () => {
        calls++;
        if (mode === 'unmapped') return { statusCode: 403, body: 'IMEI not registered' };
        if (mode === 'fail') {
          const e = new Error('timeout');
          e.code = 'ETIMEDOUT';
          throw e;
        }
        return { statusCode: 200, body: '{true}' };
      },
    });

    await service.refreshNhaiVehicles();
    const vUnmapped = { id: 'v-u', imei: '444444444444444', plate: 'RJ14AA1111' };
    const vCb = { id: 'v-cb', imei: '555555555555555', plate: 'GJ01BB2222' };

    // First 403 triggers 15-min cooldown
    assert.strictEqual(await service.pushToNhai(vUnmapped, { lat: 26.9, lng: 75.7, deviceTime: currentTime }), false);
    assert.strictEqual(calls, 1);

    currentTime += 5000;
    assert.strictEqual(await service.pushToNhai(vUnmapped, { lat: 26.9, lng: 75.7, deviceTime: currentTime }), false);
    assert.strictEqual(calls, 1); // No HTTP call made during cooldown

    // 10 consecutive timeouts open the circuit breaker for 60s
    mode = 'fail';
    for (let i = 0; i < 10; i++) {
      currentTime += 2000;
      await service.pushToNhai(vCb, { lat: 23.0, lng: 72.5, deviceTime: currentTime });
    }
    assert.strictEqual(calls, 11);

    // 11th call while circuit is open -> skipped without HTTP call
    currentTime += 5000;
    assert.strictEqual(await service.pushToNhai(vCb, { lat: 23.0, lng: 72.5, deviceTime: currentTime }), false);
    assert.strictEqual(calls, 11);

    // After 60s circuit closes / half-open probe succeeds
    mode = 'ok';
    currentTime += 61000;
    assert.strictEqual(await service.pushToNhai(vCb, { lat: 23.0, lng: 72.5, deviceTime: currentTime }), true);
    assert.strictEqual(calls, 12);
  });

  test('does nothing when NHAI_PUSH_ENABLED is false', async () => {
    let dbCalls = 0;
    let httpCalls = 0;
    const service = createNhaiPushService({
      env: makeTestEnv({ NHAI_PUSH_ENABLED: false }),
      disableAutoTimer: true,
      db: { query: async () => { dbCalls++; return { rows: [] }; } },
      httpPost: async () => { httpCalls++; return { statusCode: 200, body: '{true}' }; },
    });

    service.start();
    await service.refreshNhaiVehicles();
    const res = await service.pushToNhai(
      { id: 'v-1', imei: '111111111111111', plate: 'MH01AA1111' },
      { lat: 19.0, lng: 72.8 }
    );
    assert.strictEqual(res, false);
    assert.strictEqual(dbCalls, 0);
    assert.strictEqual(httpCalls, 0);
  });

  test('normalizes hyphenated Toll-Vehicles group names in query and config', async () => {
    let seenSql = '';
    let seenParams = null;
    const service = createNhaiPushService({
      env: makeTestEnv({ NHAI_GROUP_NAME: 'Toll-Vehicles' }),
      disableAutoTimer: true,
      db: {
        query: async (sql, params) => {
          seenSql = sql;
          seenParams = params;
          return { rows: [] };
        },
      },
    });
    await service.refreshNhaiVehicles();
    assert.ok(seenSql.includes("REGEXP_REPLACE(LOWER(g.name), '[^a-z0-9]', '', 'g')"));
    assert.deepStrictEqual(seenParams, ['tollvehicles']);
  });
});
