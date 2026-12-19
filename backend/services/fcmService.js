// ============================================================
// FCM SERVICE - Firebase Cloud Messaging push notifications
// Requires FIREBASE_SERVICE_ACCOUNT_JSON in .env (JSON string)
// ============================================================

const { initializeApp, getApps, cert } = require('firebase-admin/app');
const { getMessaging } = require('firebase-admin/messaging');

let messaging = null;

/**
 * Initialize Firebase Admin SDK (lazy init, only if configured)
 */
function getFcmMessaging() {
  if (messaging) return messaging;

  const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  if (!serviceAccountJson) {
    // FCM not configured — silent no-op mode
    return null;
  }

  try {
    if (getApps().length === 0) {
      // Strip surrounding quotes if the environment variable was loaded with them intact
      let cleanJson = serviceAccountJson.trim();
      if ((cleanJson.startsWith("'") && cleanJson.endsWith("'")) || (cleanJson.startsWith('"') && cleanJson.endsWith('"'))) {
        cleanJson = cleanJson.slice(1, -1);
      }
      
      const serviceAccount = JSON.parse(cleanJson);
      
      // Fix double-escaped newlines common when loading JSON from .env files
      if (serviceAccount.private_key) {
        serviceAccount.private_key = serviceAccount.private_key.replace(/\\n/g, '\n');
      }

      initializeApp({
        credential: cert(serviceAccount),
      });
      console.log('[FCM] Firebase Admin SDK initialized');
    }
    messaging = getMessaging();
    return messaging;
  } catch (err) {
    console.error('[FCM] Failed to initialize Firebase Admin SDK:', err.message);
    return null;
  }
}

/**
 * Send a push notification to multiple FCM tokens
 * @param {string[]} tokens - Array of FCM device tokens
 * @param {object} payload  - { title, body, data }
 * @returns {object}         - { success, sent, failed }
 */
async function sendMulticast(tokens, { title, body, data = {} }) {
  if (!tokens || tokens.length === 0) return { success: true, sent: 0, failed: 0 };

  const msg = getFcmMessaging();
  if (!msg) {
    return { success: true, sent: 0, failed: 0, skipped: true };
  }

  try {
    const alertType = String(data?.alertType || data?.type || '').toLowerCase().trim();
    const isTheft = alertType === 'safety_park';
    const channelId = isTheft ? 'theft_alarm_channel_v2' : 'default_channel_v2';
    const soundName = isTheft ? 'police_siren' : 'app_notification';

    const message = {
      tokens,
      // Theft alerts are sent data-only on Android so firebaseBackgroundHandler
      // always runs even when the app is closed, triggering fullScreenIntent
      // and looping police_siren with FLAG_INSISTENT. iOS still gets apns alert.
      ...(isTheft ? {} : {
        notification: {
          title,
          body,
        },
      }),
      data: Object.assign(
        { title, body, isTheft: isTheft ? 'true' : 'false', channelId },
        Object.fromEntries(
          Object.entries(data).map(([k, v]) => [k, String(v)])
        )
      ),
      android: isTheft
        ? { priority: 'high' }
        : {
            priority: 'high',
            notification: {
              channelId,
              sound: soundName,
              priority: 'high',
              visibility: 'public',
              defaultSound: false,
            },
          },
      apns: {
        headers: {
          'apns-push-type': 'alert',
          'apns-priority': '10',
          'apns-expiration': '0',
        },
        payload: {
          aps: {
            alert: { title, body },
            sound: isTheft ? 'police_siren.wav' : 'default',
            badge: 1,
            contentAvailable: true,
          },
        },
      },
    };

    const response = await msg.sendEachForMulticast(message);
    const sent = response.successCount;
    const failed = response.failureCount;
    const failures = []; // small summary for the delivery log (max 10)

    if (failed > 0) {
      const staleTokens = [];
      response.responses.forEach((resp, idx) => {
        if (!resp.success) {
          const errCode = resp.error?.code || resp.error?.message || '';
          if (failures.length < 10) failures.push({ code: String(errCode).slice(0, 80), tokenTail: String(tokens[idx]).slice(-8) });
          // NotRegistered = app uninstalled / token expired after reinstall
          // InvalidRegistration = malformed or revoked token
          if (errCode.includes('registration-token-not-registered') ||
              errCode.includes('NotRegistered') ||
              errCode.includes('InvalidRegistration')) {
            staleTokens.push(tokens[idx]);
          } else {
            console.warn(`[FCM] Token [${idx}] failed:`, resp.error?.message);
          }
        }
      });

      // Auto-purge stale tokens so they stop generating errors on every alert
      if (staleTokens.length > 0) {
        console.log(`[FCM] Purging ${staleTokens.length} stale/expired FCM token(s) from DB`);
        try {
          const db = require('../config/db');
          await db.query(
            `DELETE FROM user_fcm_tokens WHERE fcm_token = ANY($1::text[])`,
            [staleTokens]
          );
        } catch (dbErr) {
          console.error('[FCM] Failed to purge stale tokens:', dbErr.message);
        }
      }
    }

    return { success: true, sent, failed, failures };
  } catch (err) {
    console.error('[FCM] sendMulticast error:', err.message);
    return { success: false, sent: 0, failed: tokens.length, error: err.message };
  }
}

/**
 * Send a push notification to a single FCM token
 */
async function sendToToken(token, { title, body, data = {} }) {
  return sendMulticast([token], { title, body, data });
}

module.exports = { sendMulticast, sendToToken };
