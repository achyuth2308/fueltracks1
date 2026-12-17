#!/usr/bin/env node
// READ-ONLY: explains why a given user did / did not get a push for an alert type on a vehicle.
// Usage: node scripts/trace_push.js <user-email|username> <alert_type> <vehicle-plate|name|imei>
// Example: node scripts/trace_push.js user@example.com ignition_on AP39TX8507
// Mirrors GpsModel.getFcmTokensForAlert (same rules) but prints the reason for each step. Sends nothing.
const db = require('../config/db');

const ROUTINE = new Set(['ignition_on', 'ignition_off', 'moving', 'start_moving', 'parking', 'excessive_idle', 'idle', 'stopped', 'trip_started', 'trip_ended']);
const KEY_MAP = {
  ignition_on: ['engine_on', 'ignition'], ignition_off: ['engine_off', 'ignition'],
  excessive_idle: ['excessive_idle', 'idle'], idle: ['excessive_idle', 'idle'], stopped: ['excessive_idle', 'idle'],
  parking: ['parking'], moving: ['moving'], start_moving: ['moving'],
  trip_started: ['trip_started'], trip_ended: ['trip_ended', 'trip_started'],
  main_battery_disconnected: ['main_battery_disconnected', 'power_cut'], main_battery_connected: ['main_battery_connected', 'power_cut'],
};

(async () => {
  const [userArg, typeArg, vehArg] = process.argv.slice(2);
  if (!userArg || !typeArg || !vehArg) { console.log('Usage: node scripts/trace_push.js <email|username> <alert_type> <plate|name|imei>'); process.exit(1); }
  const type = typeArg.toLowerCase();
  const say = (ok, msg) => console.log(`${ok ? 'PASS' : 'STOP'}  ${msg}`);

  const u = (await db.query(`SELECT id, org_id, role, email, username, is_active FROM users WHERE lower(email)=lower($1) OR lower(username)=lower($1) LIMIT 1`, [userArg])).rows[0];
  if (!u) { console.log('User not found'); process.exit(2); }
  const v = (await db.query(`SELECT id, org_id, name, plate, imei FROM vehicles WHERE imei=$1 OR lower(plate)=lower($1) OR lower(name)=lower($1) LIMIT 1`, [vehArg])).rows[0];
  if (!v) { console.log('Vehicle not found'); process.exit(2); }
  console.log(`User: ${u.email || u.username} (role ${u.role}, active ${u.is_active})   Vehicle: ${v.name || v.plate} (${v.imei})   Alert: ${type}\n`);

  say(u.is_active !== false, 'user is active');
  const toks = (await db.query(`SELECT updated_at, device_info->>'platform' AS platform FROM user_fcm_tokens WHERE user_id=$1 ORDER BY updated_at DESC`, [u.id])).rows;
  say(toks.length > 0, `has ${toks.length} push token(s)` + (toks[0] ? `; newest refreshed ${toks[0].updated_at.toISOString()} (${toks[0].platform})` : ' - the app never registered, or the token was purged'));

  const inOrg = u.org_id === v.org_id;
  const grpLink = (await db.query(`SELECT 1 FROM user_groups ug JOIN vehicle_groups vg ON ug.group_id=vg.group_id WHERE ug.user_id=$1 AND vg.vehicle_id=$2 LIMIT 1`, [u.id, v.id])).rows.length > 0;
  const hasGroups = (await db.query(`SELECT 1 FROM user_groups WHERE user_id=$1 LIMIT 1`, [u.id])).rows.length > 0;
  say(inOrg || u.role === 'superadmin' || grpLink, `vehicle is reachable by this user (same org: ${inOrg}, via a group: ${grpLink})`);
  if (u.role === 'customer') say(grpLink || !hasGroups, `customer rule: vehicle must be in one of the user's groups (user has groups: ${hasGroups}, vehicle in them: ${grpLink})`);

  const prefs = (await db.query(`SELECT preferences FROM user_alert_preferences WHERE user_id=$1`, [u.id])).rows[0]?.preferences || null;
  const keys = KEY_MAP[type] || [type];
  const isRoutine = ROUTINE.has(type);
  console.log(`\nSaved preferences: ${prefs ? 'yes' : 'NONE'}   checked keys: ${keys.join(', ')}`);
  const defaultOn = ['moving', 'start_moving', 'parking'].includes(type);
  if (isRoutine && defaultOn) {
    say(u.role !== 'superadmin', 'moving/parking: ON by default (superadmins excluded)');
    if (keys[0] === 'moving' && prefs && prefs.moving === undefined) say(prefs.ignition !== false, '"Ignition & Movement" is not switched off');
    if (keys[0] === 'parking' && prefs && prefs.parking === undefined) say(prefs.stoppage !== false, 'older "stoppage" switch is not off');
  } else if (isRoutine) say(u.role !== 'superadmin' && !!prefs && keys.some(k => prefs[k] === true), `routine alert: user must have it switched ON (no saved preferences = OFF). Values: ${keys.map(k => `${k}=${prefs ? prefs[k] : 'n/a'}`).join(', ')}`);
  if (prefs) {
    say(!keys.some(k => prefs[k] === false), `user has not switched this alert OFF`);
    const t = prefs.timings && (prefs.timings[keys[keys.length - 1]] || prefs.timings[type]);
    if (t && t.all_day === false) console.log(`NOTE  time window set: ${t.start_time} - ${t.end_time} (IST) - alerts outside it are skipped`);
  }
  const recent = (await db.query(`SELECT to_char(at,'MM-DD HH24:MI') t, alert_type, candidates, selected, sent, failed, skipped_routine, skipped_optout, skipped_window, error FROM push_delivery_log WHERE vehicle_id=$1 ORDER BY at DESC LIMIT 5`, [v.id]).catch(() => ({ rows: [] }))).rows;
  if (recent.length) { console.log('\nLast pushes logged for this vehicle:'); recent.forEach(r => console.log(' ', JSON.stringify(r))); }
  process.exit(0);
})().catch(e => { console.error(e.message); process.exit(3); });
