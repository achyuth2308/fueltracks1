// ============================================================
// SMS SERVICE
// Multi-provider SMS adapter (MSG91, Fast2SMS, TextLocal, Twilio)
// with India DLT support, phone normalization, and delivery logging.
// ============================================================

'use strict';

const axios = require('axios');
const env = require('../config/env');
const db = require('../config/db');
const { normalizePhone, maskPhone } = require('../utils/phone');

/**
 * Resolve effective SMS configuration from org.settings with env fallbacks.
 * @param {object} [orgSettings={}]
 */
function resolveConfig(orgSettings = {}) {
  const s = orgSettings || {};
  const rawProvider = s.sms_provider || env.SMS_PROVIDER || 'msg91';
  const provider = String(rawProvider).trim().toLowerCase();

  const apiKey = s.text_local_sms_key || s.sms_api_key || env.SMS_API_KEY || '';
  const sender = s.sms_sender || env.SMS_SENDER || 'FUELTK';
  const entityId = s.sms_entity_name || s.sms_dlt_entity_id || env.SMS_DLT_ENTITY_ID || '';
  const templateId = s.sms_dlt_template_id || env.SMS_DEFAULT_TEMPLATE_ID || '';

  return {
    provider,
    apiKey: String(apiKey).trim(),
    sender: String(sender).trim(),
    entityId: String(entityId).trim(),
    templateId: String(templateId).trim(),
    twilioSid: s.sms_twilio_sid || env.SMS_TWILIO_ACCOUNT_SID || '',
    twilioToken: s.sms_twilio_token || env.SMS_TWILIO_AUTH_TOKEN || '',
    twilioFrom: s.sms_twilio_from || env.SMS_TWILIO_FROM || '',
    dailyLimit: parseInt(s.sms_daily_limit, 10) || env.SMS_DAILY_LIMIT || 50,
  };
}

/**
 * Collect, normalize (E.164 digits without '+'), and deduplicate SMS recipients for an org.
 * Checks org.phone, org.primary_user_phone, and org.settings.sms_recipients.
 * @param {object} org
 * @returns {string[]}
 */
function resolveRecipients(org) {
  if (!org) return [];
  const s = org.settings || {};
  const rawList = [];

  if (org.phone) rawList.push(org.phone);
  if (org.primary_user_phone) rawList.push(org.primary_user_phone);

  if (s.sms_recipients) {
    if (Array.isArray(s.sms_recipients)) {
      rawList.push(...s.sms_recipients);
    } else if (typeof s.sms_recipients === 'string') {
      rawList.push(...s.sms_recipients.split(/[,;\n]+/));
    }
  }

  const seen = new Set();
  const normalized = [];
  for (const item of rawList) {
    const phone = normalizePhone(item, 'IN');
    if (phone && !seen.has(phone)) {
      seen.add(phone);
      normalized.push(phone);
    }
  }
  return normalized;
}

/**
 * Format a concise (<= 160 chars) SMS alert message.
 */
function formatAlertMessage(alertType, vehicleInfo = {}, alertText = '') {
  const typeLabel = String(alertType || 'ALERT').replace(/_/g, ' ').toUpperCase();
  const plate = vehicleInfo.plate || vehicleInfo.name || 'Vehicle';
  const details = String(alertText || '').trim();
  const timeStr = new Date(vehicleInfo.deviceTime || Date.now()).toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
  });

  const base = `FuelTracks: ${typeLabel} on ${plate} at ${timeStr}.`;
  if (!details) return base.slice(0, 160);
  const combined = `${base} ${details}`;
  return combined.length <= 160 ? combined : `${combined.slice(0, 157)}...`;
}

/**
 * Fire-and-forget audit log to sms_delivery_log.
 */
function logDelivery({ orgId, vehicleId, alertType, phone, provider, status, providerMsgId, messagePreview, error }) {
  db.query(
    `INSERT INTO sms_delivery_log
       (org_id, vehicle_id, alert_type, phone_masked, provider, status, provider_msg_id, message_preview, error)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      orgId || null,
      vehicleId || null,
      alertType || null,
      maskPhone(phone),
      provider || 'unknown',
      status,
      providerMsgId ? String(providerMsgId).slice(0, 120) : null,
      messagePreview ? String(messagePreview).slice(0, 160) : null,
      error ? String(error).slice(0, 300) : null,
    ]
  ).catch(() => { /* logging must never break alert dispatch */ });
}

// ── Provider Adapters ─────────────────────────────────────────────────────────

async function sendViaMsg91({ apiKey, sender, toPhone, message, templateId, entityId, variables = {} }) {
  // Prefer MSG91 v5 Flow API when a DLT Flow/Template ID is configured
  if (templateId) {
    const resp = await axios.post(
      'https://control.msg91.com/api/v5/flow/',
      {
        template_id: templateId,
        sender,
        short_url: '0',
        mobiles: toPhone,
        ...variables,
      },
      {
        headers: {
          authkey: apiKey,
          'Content-Type': 'application/json',
        },
        timeout: 10000,
      }
    );
    const data = resp.data || {};
    if (data.type === 'error') {
      throw new Error(data.message || 'MSG91 flow error');
    }
    return { messageId: data.request_id || data.message || 'msg91-flow-ok' };
  }

  // Fallback: MSG91 v2 transactional route
  const payload = {
    sender,
    route: '4',
    country: '91',
    sms: [{ message, to: [toPhone.replace(/^91/, '')] }],
  };
  if (entityId) payload.DLT_TE_ID = entityId;

  const resp = await axios.post('https://api.msg91.com/api/v2/sendsms', payload, {
    headers: {
      authkey: apiKey,
      'Content-Type': 'application/json',
    },
    timeout: 10000,
  });
  const data = resp.data || {};
  if (data.type === 'error') {
    throw new Error(data.message || 'MSG91 error');
  }
  return { messageId: data.message || 'msg91-ok' };
}

async function sendViaFast2SMS({ apiKey, sender, toPhone, message, templateId, entityId }) {
  const localNumber = toPhone.replace(/^91/, '');
  const body = templateId
    ? {
        route: 'dlt',
        sender_id: sender,
        message: templateId,
        variables_values: message,
        numbers: localNumber,
        ...(entityId ? { entity_id: entityId } : {}),
      }
    : {
        route: 'q',
        message,
        language: 'english',
        numbers: localNumber,
      };

  const resp = await axios.post('https://www.fast2sms.com/dev/bulkV2', body, {
    headers: {
      authorization: apiKey,
      'Content-Type': 'application/json',
    },
    timeout: 10000,
  });
  const data = resp.data || {};
  if (data.return === false) {
    throw new Error(Array.isArray(data.message) ? data.message.join(', ') : (data.message || 'Fast2SMS error'));
  }
  return { messageId: data.request_id || 'fast2sms-ok' };
}

async function sendViaTextLocal({ apiKey, sender, toPhone, message }) {
  const params = new URLSearchParams();
  params.append('apikey', apiKey);
  params.append('numbers', toPhone);
  params.append('sender', sender);
  params.append('message', message);

  const resp = await axios.post('https://api.textlocal.in/send/', params.toString(), {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    timeout: 10000,
  });
  const data = resp.data || {};
  if (data.status !== 'success') {
    const errMsg = data.errors && data.errors[0] ? data.errors[0].message : 'TextLocal error';
    throw new Error(errMsg);
  }
  return { messageId: (data.messages && data.messages[0] && data.messages[0].id) || 'textlocal-ok' };
}

async function sendViaTwilio({ twilioSid, twilioToken, twilioFrom, toPhone, message }) {
  if (!twilioSid || !twilioToken || !twilioFrom) {
    throw new Error('Twilio credentials (SID, Auth Token, From number) are incomplete');
  }
  const params = new URLSearchParams();
  params.append('To', `+${toPhone}`);
  params.append('From', twilioFrom);
  params.append('Body', message);

  const auth = Buffer.from(`${twilioSid}:${twilioToken}`).toString('base64');
  const resp = await axios.post(
    `https://api.twilio.com/2010-04-01/Accounts/${twilioSid}/Messages.json`,
    params.toString(),
    {
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      timeout: 10000,
    }
  );
  return { messageId: (resp.data && resp.data.sid) || 'twilio-ok' };
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Send a single SMS through the configured provider (or mock mode if no credentials).
 * @param {object} opts
 * @returns {Promise<{ok: boolean, mocked?: boolean, provider: string, messageId?: string, error?: string}>}
 */
async function send({ toPhone, message, orgSettings = {}, alertType = null, variables = {}, orgId = null, vehicleId = null }) {
  const normalizedPhone = normalizePhone(toPhone, 'IN');
  const cfg = resolveConfig(orgSettings);

  if (!normalizedPhone) {
    console.warn('[NOTIFY-SMS] Invalid or missing recipient phone number.');
    return { ok: false, provider: cfg.provider, error: 'Invalid phone number' };
  }

  const hasProviderCreds = cfg.provider === 'twilio'
    ? Boolean(cfg.twilioSid && cfg.twilioToken && cfg.twilioFrom)
    : Boolean(cfg.apiKey);

  if (!hasProviderCreds) {
    console.log(`[MOCK-SMS] (${cfg.provider}) -> ${maskPhone(normalizedPhone)} via ${cfg.sender}: "${message}"`);
    logDelivery({
      orgId,
      vehicleId,
      alertType,
      phone: normalizedPhone,
      provider: cfg.provider,
      status: 'mocked',
      messagePreview: message,
    });
    return { ok: true, mocked: true, provider: cfg.provider };
  }

  try {
    let result;
    switch (cfg.provider) {
      case 'fast2sms':
        result = await sendViaFast2SMS({ ...cfg, toPhone: normalizedPhone, message });
        break;
      case 'textlocal':
        result = await sendViaTextLocal({ ...cfg, toPhone: normalizedPhone, message });
        break;
      case 'twilio':
        result = await sendViaTwilio({ ...cfg, toPhone: normalizedPhone, message });
        break;
      case 'msg91':
      default:
        result = await sendViaMsg91({ ...cfg, toPhone: normalizedPhone, message, variables });
        break;
    }

    console.log(`[NOTIFY-SMS] (${cfg.provider}) Sent to ${maskPhone(normalizedPhone)}: ${result.messageId}`);
    logDelivery({
      orgId,
      vehicleId,
      alertType,
      phone: normalizedPhone,
      provider: cfg.provider,
      status: 'sent',
      providerMsgId: result.messageId,
      messagePreview: message,
    });
    return { ok: true, provider: cfg.provider, messageId: result.messageId };
  } catch (err) {
    console.error(`[NOTIFY-SMS] (${cfg.provider}) Failed for ${maskPhone(normalizedPhone)}:`, err.message);
    logDelivery({
      orgId,
      vehicleId,
      alertType,
      phone: normalizedPhone,
      provider: cfg.provider,
      status: 'failed',
      messagePreview: message,
      error: err.message,
    });
    return { ok: false, provider: cfg.provider, error: err.message };
  }
}

module.exports = {
  resolveConfig,
  resolveRecipients,
  formatAlertMessage,
  send,
};
