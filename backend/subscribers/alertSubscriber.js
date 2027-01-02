// ============================================================
// ALERT SUBSCRIBER
// Subscribes to Redis 'alerts' channel
// Writes alerts to database and broadcasts notifications over Socket.io
// ============================================================

const { redis, createSubscriber } = require('../config/redis');
const db = require('../config/db');
const OrgModel = require('../models/orgModel');
const VehicleModel = require('../models/vehicleModel');
const GpsModel = require('../models/gpsModel');
const profileRepository = require('../modules/profile/repositories/profileRepository');
const NotificationService = require('../services/notificationService');
const fcmService = require('../services/fcmService');
const { getAddress } = require('../utils/geocodeUtils');
const { isVehicleLicenseExpired } = require('../utils/licenseExpiry');

// ---- Push delivery log (tiny rolling table, 7-day retention, fire-and-forget, nothing buffered in RAM) ----
function logPushDelivery({ alertId, vehicleId, alertType, stats, selected, fcmRes, error }) {
  const st = stats || {};
  db.query(
    `INSERT INTO push_delivery_log
       (alert_id, vehicle_id, alert_type, candidates, selected, sent, failed, skipped_routine, skipped_optout, skipped_window, error, failure_detail)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [String(alertId || ''), vehicleId || null, alertType || null, st.candidates || 0, selected || 0,
     (fcmRes && fcmRes.sent) || 0, (fcmRes && fcmRes.failed) || 0, st.skippedRoutine || 0, st.skippedOptout || 0, st.skippedWindow || 0,
     error ? String(error).slice(0, 300) : (fcmRes && fcmRes.error ? String(fcmRes.error).slice(0, 300) : null),
     fcmRes && fcmRes.failures && fcmRes.failures.length ? JSON.stringify(fcmRes.failures) : null]
  ).catch(() => { /* logging must never affect alert delivery */ });
}
let pushLogTimer = null;

// Concurrency limit for geocodes (BN-1 fix)
const IN_FLIGHT_LIMIT = 5;
let inFlightGeocodes = 0;
const geocodeQueue = [];

function processGeocodeQueue() {
  if (inFlightGeocodes >= IN_FLIGHT_LIMIT || geocodeQueue.length === 0) return;
  inFlightGeocodes++;
  const { lat, lng, alertId, resolve } = geocodeQueue.shift();
  
  getAddress(lat, lng).then(async (addr) => {
    if (alertId && addr && addr !== 'Unknown Location') {
      await GpsModel.updateAlertAddress(alertId, addr);
    }
    resolve(addr);
  }).catch(() => {
    resolve('Unknown Location');
  }).finally(() => {
    inFlightGeocodes--;
    processGeocodeQueue();
  });
}

function queueGeocode(lat, lng, alertId) {
  if (!lat || !lng) return Promise.resolve('Unknown Location');
  return new Promise((resolve) => {
    geocodeQueue.push({ lat, lng, alertId, resolve });
    processGeocodeQueue();
  });
}

let subscriber = null;
let stopIngest = null;
const ingestStream = require('../utils/ingestStream');

/**
 * Start listening to Redis alert updates
 * @param {object} io - Socket.io server instance
 */
async function start(io) {
  subscriber = createSubscriber();

  // Keep the delivery log small: delete rows older than 7 days every 6 h (indexed on "at")
  if (pushLogTimer) clearInterval(pushLogTimer);
  pushLogTimer = setInterval(() => {
    db.query("DELETE FROM push_delivery_log WHERE at < now() - interval '7 days'").catch(() => {});
  }, 6 * 3600 * 1000);
  if (pushLogTimer.unref) pushLogTimer.unref();

  subscriber.on('connect', () => {
    console.log('[SUBSCRIBER] Alert subscriber connected to Redis');
  });

  // Messages arrive via pub/sub (default) or via durable Redis Streams (INGEST_MODE=stream)
  const handleMessage = async (channel, message) => {
    if (channel !== 'alerts') return;

    try {
      const data = JSON.parse(message);
      const { imei, alertType, alertText, lat, lng, deviceTime } = data;

      // 1. Resolve IMEI to Vehicle ID and Org ID
      const vehicle = await VehicleModel.findByImei(imei);
      if (!vehicle) {
        console.warn(`[SUBSCRIBER] Alert received for unregistered IMEI: ${imei}`);
        return;
      }

      const rawType = (alertType || '').toLowerCase().trim();
      const rawText = (alertText || '').toLowerCase().trim();

      // 1. Filter routine ping noise and spurious battery alerts
      const droppedNoise = [
        'general', 'location_update', 'location', 'heartbeat', 'ping', 'periodic_report',
        // Drop noisy/routine internal battery chatter
        'internal_battery_low', 'low_battery', 'low_battery_removed', 'battery_low', 'battery_charged',
        // Drop non-alert emergency state clear / stop messages
        'emergency_off', 'sos_cleared',
        // Drop legacy/bogus stoppage alerts (parking/idle alerts replace this)
        'stoppage', 'long_stoppage'
      ];
      if (droppedNoise.includes(rawType)) {
        return; // Drop routine location pings and battery noise silently
      }

      // Filter spurious battery text patterns (fluctuating internal battery, charge restore pings)
      if (
        rawText.includes('low battery') ||
        rawText.includes('internal battery charged') ||
        rawText.includes('internal battery low') ||
        rawText.includes('battery low') ||
        rawText.includes('low battery removed')
      ) {
        return; // Drop spurious battery alerts
      }

      // 1b. Filter raw momentary ignition bounces (< 3 min glitches)
      // If an instant raw alert arrives from TCP (e.g. BSTPL$2 or AIS-140) but the vehicle's
      // stable debounced state in Redis disagrees, drop the momentary glitch (< 3 mins).
      if (rawType === 'ignition_off' || rawType === 'ignition_on') {
        const stableIgnKey = `vehicle:stable_ignition:${vehicle.id}`;
        let stableIgnStr = null;
        try {
          stableIgnStr = await redis.get(stableIgnKey);
        } catch (e) {}

        // If vehicle is stably ON and an isolated OFF alert packet arrives, drop the dip
        if (rawType === 'ignition_off' && stableIgnStr === '1') {
          return;
        }
        // If vehicle is stably OFF and an isolated ON alert packet arrives, drop the surge
        if (rawType === 'ignition_on' && stableIgnStr === '0') {
          return;
        }
      }

      // 2. Identify Main Battery Disconnected and Connected events
      const isMainBatteryDisconnect = (
        rawType === 'main_battery_disconnected' ||
        rawType === 'power_cut' ||
        rawType === 'power_disconnected' ||
        rawText.includes('disconnected from main battery') ||
        rawText.includes('disconnect from main battery') ||
        rawText.includes('main battery disconnected') ||
        rawText.includes('mains off') ||
        rawText.includes('power cut') ||
        (rawType === 'battery' && (rawText.includes('disconnect') || rawText.includes('off')))
      );

      const isMainBatteryConnect = (
        rawType === 'main_battery_connected' ||
        rawText.includes('connected to main battery') ||
        rawText.includes('connect back to main battery') ||
        rawText.includes('main battery connected') ||
        rawText.includes('mains on') ||
        (rawType === 'battery' && (rawText.includes('connect') || rawText.includes('on')))
      );

      // If it's another generic 'battery' type alert that isn't a main battery event, drop it
      if (rawType === 'battery' && !isMainBatteryDisconnect && !isMainBatteryConnect) {
        return;
      }

      let finalAlertType = alertType;
      let finalAlertText = alertText;

      // 3. State-latch Main Battery Disconnected / Connected alerts:
      // - Disconnected alert triggers ONCE upon disconnection, and remains silent until reconnected.
      // - Connected alert triggers ONCE upon reconnection, only if previously disconnected.
      // - Drops all continuous/repeated alerts while remaining in the same state.
      if (isMainBatteryDisconnect || isMainBatteryConnect) {
        const batteryStateKey = `vehicle:main_battery_state:${vehicle.id}`;
        let lastState = null;
        try {
          lastState = await redis.get(batteryStateKey);
        } catch (rErr) {
          console.warn('[SUBSCRIBER] Redis battery state lookup warning:', rErr.message);
        }

        if (isMainBatteryDisconnect) {
          if (lastState === 'disconnected') {
            // Already disconnected; drop continuous duplicate alert packets
            return;
          }
          // State transition: connected/unknown -> disconnected
          try {
            await redis.set(batteryStateKey, 'disconnected', 'EX', 48 * 3600);
          } catch (rErr) {
            console.warn('[SUBSCRIBER] Redis battery state set warning:', rErr.message);
          }
          finalAlertType = 'main_battery_disconnected';
          finalAlertText = 'Main Battery Disconnected';
        } else if (isMainBatteryConnect) {
          if (lastState === 'connected') {
            // Already connected; drop continuous duplicate alert packets
            return;
          }
          if (!lastState) {
            // Initial state: device startup with battery already connected.
            // Latch state without firing an alert since it was never disconnected.
            try {
              await redis.set(batteryStateKey, 'connected', 'EX', 48 * 3600);
            } catch (rErr) {
              console.warn('[SUBSCRIBER] Redis battery state set warning:', rErr.message);
            }
            return;
          }
          // State transition: disconnected -> connected
          try {
            await redis.set(batteryStateKey, 'connected', 'EX', 48 * 3600);
          } catch (rErr) {
            console.warn('[SUBSCRIBER] Redis battery state set warning:', rErr.message);
          }
          finalAlertType = 'main_battery_connected';
          finalAlertText = 'Main Battery Connected';
        }
      }

      const vehicleId = vehicle.id;
      const orgId = vehicle.org_id;

      let address = 'Location Pending';
      if (lat && lng) {
        try {
          const fastAddr = await Promise.race([
            getAddress(lat, lng),
            new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 600))
          ]);
          if (fastAddr && fastAddr !== 'Unknown Location') {
            address = fastAddr;
          }
        } catch (_) {}
      }

      const dateObj = new Date(deviceTime || Date.now());
      const dateStr = dateObj.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' });
      const timeStr = dateObj.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' });

      // 3a. State-latch Ignition ON / OFF alerts:
      // Prevents repeated duplicate ENGINE ON / ENGINE OFF alerts when hardware ACC wire flickers
      // or both raw TCP event packets and locationSubscriber fire for the same transition.
      const isIgnitionEvent = finalAlertType === 'ignition_on' || finalAlertType === 'ignition_off';
      const ignAlertStateKey = isIgnitionEvent ? `vehicle:ignition_alert_state:${vehicleId}` : null;
      const ignTargetState = finalAlertType === 'ignition_on' ? 'on' : 'off';
      if (isIgnitionEvent) {
        try {
          const lastIgnAlertState = await redis.get(ignAlertStateKey);
          if (lastIgnAlertState === ignTargetState) {
            return; // Already alerted in this ignition state; drop duplicate until opposite transition
          }
        } catch (rErr) {
          console.warn('[SUBSCRIBER] Redis ignition alert state lookup warning:', rErr.message);
        }
      }

      // 3b. Alert Deduplication / Rate Limiting (Prevents multi-packet storms & duplicate spam)
      const isFuelEvent = finalAlertType === 'fuel_theft' || finalAlertType === 'fuel_refill' || finalAlertType === 'fuel_refill_final';
      const isSosEvent = finalAlertType === 'sos' || finalAlertType === 'panic';
      const cooldownSec = (isFuelEvent || isIgnitionEvent || isSosEvent) ? 300 : 60;
      const alertDedupKey = `alert_cooldown:${vehicleId}:${finalAlertType}`;
      try {
        // 2026-12-04: atomic SET NX — only the first packet acquires the cooldown; concurrent duplicates are dropped
        const acquired = await redis.set(alertDedupKey, '1', 'EX', cooldownSec, 'NX');
        if (acquired !== 'OK') {
          return; // Drop duplicate alert within cooldown period
        }
      } catch (rErr) {
        console.warn('[SUBSCRIBER] Alert dedup warning:', rErr.message);
      }

      if (isIgnitionEvent) {
        try {
          await redis.set(ignAlertStateKey, ignTargetState, 'EX', 48 * 3600);
        } catch (rErr) {
          console.warn('[SUBSCRIBER] Redis ignition alert state set warning:', rErr.message);
        }
      }

      // 4. Save alert to database
      const alert = await GpsModel.saveAlert({
        vehicleId,
        alertType: finalAlertType,
        alertText: finalAlertText,
        lat,
        lng,
        deviceTime
      });

      // Fire-and-forget geocode in background
      queueGeocode(lat, lng, alert.id).catch(() => {});

      // Dispatch external notifications (Email, SMS, Telegram, WhatsApp) based on org alert matrix & settings
      try {
        let org = null;
        try {
          const cached = await redis.get(`org:minimal:${orgId}`);
          if (cached) org = JSON.parse(cached);
        } catch (_) {}
        if (!org) {
          const oRes = await db.query('SELECT id, name, type, settings, email, phone FROM organizations WHERE id = $1', [orgId]);
          if (oRes.rows.length > 0) {
            org = oRes.rows[0];
            await redis.set(`org:minimal:${orgId}`, JSON.stringify(org), 'EX', 120).catch(() => {});
          }
        }
        if (org) {
          await NotificationService.dispatchAlertWithMatrix(org, finalAlertType, finalAlertText, {
            id: vehicle.id,
            alertId: alert.id,
            name: vehicle.name,
            plate: vehicle.plate,
            imei: vehicle.imei,
            lat,
            lng,
            address,
            deviceTime,
            licenceType: vehicle.licence_type || vehicle.licenceType,
            licenceId: vehicle.licence_id || vehicle.licenceId || vehicle.licence_no,
            metadata: vehicle.metadata,
            payload: data.alertPayload || {}
          });
        }
      } catch (notifyErr) {
        console.error('[SUBSCRIBER] Error sending alert notifications:', notifyErr.message);
      }

      // 5. Emit real-time alert over Socket.io
      const payload = {
        id: alert.id,
        vehicleId,
        imei,
        vehicleName: vehicle.name,
        plate: vehicle.plate,
        alertType: finalAlertType,
        alertText: finalAlertText,
        lat,
        lng,
        address,
        deviceTime,
        serverTime: alert.server_time
      };

      const vehicleExpired = isVehicleLicenseExpired(vehicle);

      // Emit to single vehicle room (admin/dealer) and customer room (only if active)
      io.to(`vehicle:${vehicleId}`).emit('alert:new', payload);
      if (!vehicleExpired) {
        io.to(`customer:vehicle:${vehicleId}`).emit('alert:new', payload);
      }

      // Emit to organization room for general fleet events, but exclude safety_park theft sirens so admins are not spammed
      if (finalAlertType !== 'safety_park') {
        io.to(`org:${orgId}`).emit('alert:new', payload);
      }

      // 5.5 Cache in Redis for instant Topbar retrieval
      try {
        const redisKey = `org:alerts:${orgId}`;
        const cachePayload = { ...payload, isRead: false };
        await redis.lpush(redisKey, JSON.stringify(cachePayload));
        await redis.ltrim(redisKey, 0, 49); // Keep strictly latest 50
        await redis.expire(redisKey, 86400); // 24 hours expiry
      } catch (redisErr) {
        console.warn('[SUBSCRIBER] Error caching alert to Redis:', redisErr.message);
      }

      // 6. Dispatch FCM push to users who have this alert type enabled
      try {
        const fcmTokens = await GpsModel.getFcmTokensForAlert(orgId, vehicleId, finalAlertType.toLowerCase(), {
          skipCustomers: vehicleExpired
        });
        if (fcmTokens.length === 0) {
          logPushDelivery({ alertId: alert.id, vehicleId, alertType: finalAlertType, stats: fcmTokens.stats, selected: 0 });
        }
        if (fcmTokens.length > 0) {
          let typeUpper = finalAlertType.toUpperCase().replace(/_/g, ' ');
          if (typeUpper === 'IGNITION ON') typeUpper = 'ENGINE ON';
          if (typeUpper === 'IGNITION OFF') typeUpper = 'ENGINE OFF';
          
          const shortAddress = address.split(',')[0].substring(0, 15) + '...';
          
          const vehicleDisplay = vehicle.name || vehicle.plate || 'Unknown Vehicle';
          let fcmTitle = `${typeUpper}-${vehicleDisplay}`;
          let fcmBody = '';
          
          if (finalAlertType.toLowerCase() === 'overspeed') {
             const pld = data.alertPayload || {};
             const spd = pld.speed ? Math.round(pld.speed) : 0;
             const spdStr = spd > 0 ? ` - ${spd} Km/h` : '';
             fcmBody = `${typeUpper}${spdStr} - ${vehicleDisplay} ${dateStr} (${timeStr}) ${shortAddress}`;
          } else {
             fcmBody = `${typeUpper} - ${vehicleDisplay} ${dateStr} (${timeStr}) ${shortAddress}`;
          }
          
          const fcmRes = await fcmService.sendMulticast(fcmTokens, {
            title: fcmTitle,
            body: fcmBody,
            data: {
              vehicleId: String(vehicleId),
              alertType: finalAlertType,
              alertId: String(alert.id),
              lat: String(lat),
              lng: String(lng)
            },
          });
          logPushDelivery({ alertId: alert.id, vehicleId, alertType: finalAlertType, stats: fcmTokens.stats, selected: fcmTokens.length, fcmRes });
        }
      } catch (fcmErr) {
        console.error('[SUBSCRIBER] FCM dispatch error:', fcmErr.message);
        logPushDelivery({ alertId: alert && alert.id, vehicleId, alertType: finalAlertType, selected: 0, error: fcmErr.message });
      }

    } catch (err) {
      console.error('[SUBSCRIBER] Error processing alert packet:', err.message);
    }
  };

  stopIngest = await ingestStream.attach({ subscriber, channels: ['alerts'], handler: handleMessage, name: 'alerts' });
}

/**
 * Stop subscriber connection
 */
async function stop() {
  if (pushLogTimer) { clearInterval(pushLogTimer); pushLogTimer = null; }
  if (stopIngest) { await stopIngest(); stopIngest = null; }
  if (subscriber) {
    await subscriber.quit();
    subscriber = null;
  }
}

module.exports = { start, stop };
