const test = require('node:test');
const assert = require('node:assert/strict');

const SmsService = require('../services/smsService');
const NotificationService = require('../services/notificationService');

test('SmsService.resolveConfig prefers orgSettings and falls back to env defaults', () => {
  const cfgDefault = SmsService.resolveConfig({});
  assert.equal(cfgDefault.sender, 'FUELTK');
  assert.equal(cfgDefault.provider, 'msg91');
  assert.equal(cfgDefault.dailyLimit, 50);

  const cfgOrg = SmsService.resolveConfig({
    sms_provider: 'Fast2SMS',
    sms_sender: 'FLTRCK',
    text_local_sms_key: 'test-key-123',
    sms_entity_name: '120115999',
    sms_dlt_template_id: 'tpl_999',
    sms_daily_limit: 25,
  });
  assert.equal(cfgOrg.provider, 'fast2sms');
  assert.equal(cfgOrg.sender, 'FLTRCK');
  assert.equal(cfgOrg.apiKey, 'test-key-123');
  assert.equal(cfgOrg.entityId, '120115999');
  assert.equal(cfgOrg.templateId, 'tpl_999');
  assert.equal(cfgOrg.dailyLimit, 25);
});

test('SmsService.resolveRecipients normalizes and deduplicates phone numbers', () => {
  const recipients = SmsService.resolveRecipients({
    phone: '9876543210',
    primary_user_phone: '+91 98765 43210',
    settings: {
      sms_recipients: '09123456789, invalid-num, +91-9988776655\n9123456789',
    },
  });

  assert.deepEqual(recipients, ['919876543210', '919123456789', '919988776655']);
});

test('SmsService.formatAlertMessage produces concise <= 160 char messages', () => {
  const shortMsg = SmsService.formatAlertMessage('fuel_theft', { plate: 'KA01AB1234' }, 'Drop of 22L detected');
  assert.ok(shortMsg.includes('FUEL THEFT'));
  assert.ok(shortMsg.includes('KA01AB1234'));
  assert.ok(shortMsg.length <= 160);

  const longDetails = 'X'.repeat(250);
  const truncated = SmsService.formatAlertMessage('overspeed', { plate: 'KA01AB1234' }, longDetails);
  assert.equal(truncated.length, 160);
  assert.ok(truncated.endsWith('...'));
});

test('SmsService.send uses mock mode when no API key is configured', async () => {
  const res = await SmsService.send({
    toPhone: '9876543210',
    message: 'FuelTracks test message',
    orgSettings: { sms_provider: 'Msg91', text_local_sms_key: '' },
    alertType: 'test_sms',
  });
  assert.equal(res.ok, true);
  assert.equal(res.mocked, true);
  assert.equal(res.provider, 'msg91');
});

test('SmsService.send rejects invalid phone numbers', async () => {
  const res = await SmsService.send({
    toPhone: '123',
    message: 'FuelTracks test message',
    orgSettings: {},
  });
  assert.equal(res.ok, false);
  assert.equal(res.error, 'Invalid phone number');
});

test('NotificationService.sendSMS delegates to SmsService and returns boolean', async () => {
  const ok = await NotificationService.sendSMS('9876543210', 'Test SMS', { sms_provider: 'Msg91' });
  assert.equal(ok, true);

  const bad = await NotificationService.sendSMS('123', 'Test SMS', {});
  assert.equal(bad, false);
});

test.after(async () => {
  const db = require('../config/db');
  const { redis } = require('../config/redis');
  try { await redis.quit(); } catch (_) {}
  try { await db.pool.end(); } catch (_) {}
});
