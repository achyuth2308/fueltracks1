// ============================================================
// DAILY EMAIL REPORT JOB
// Computes yesterday's (IST) consolidated fleet activity and
// emails Vehicle Consolidated Report to all active customers,
// plus Fuel Consolidated Report if the customer has a fuel sensor.
// ============================================================

'use strict';

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const db = require('../config/db');
const ReportService = require('../modules/reports/services/reportService');
const ReportEmailService = require('../services/reportEmailService');
const WhatsAppService = require('../services/whatsappService');
const reportRepository = require('../modules/reports/repositories/reportRepository');
const { getAddress } = require('../utils/geocodeUtils');

function getCurrentIstHHMM(now = new Date()) {
  const istOffsetMs = 5.5 * 60 * 60 * 1000;
  const istNow = new Date(now.getTime() + istOffsetMs);
  const hh = String(istNow.getUTCHours()).padStart(2, '0');
  const mm = String(istNow.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function buildWhatsAppSummary({ orgName, displayDate, rows, fuelRows }) {
  const totalKm = rows.reduce((n, r) => n + (parseFloat(r.distance_travelled) || 0), 0);
  const totalFuel = fuelRows.reduce((n, r) => n + (parseFloat(r.fuel_consumed) || 0), 0);
  const totalRefill = fuelRows.reduce((n, r) => n + (parseFloat(r.fuel_refilled) || 0), 0);
  const lines = [
    `*Daily Consolidated Report — ${orgName}*`,
    `Date: ${displayDate}`,
    `Vehicles: ${rows.length}`,
    `Total Distance: ${totalKm.toFixed(1)} km`,
  ];
  if (fuelRows.length > 0) {
    lines.push(`Fuel Consumed: ${totalFuel.toFixed(1)} L`);
    lines.push(`Fuel Refilled: ${totalRefill.toFixed(1)} L`);
  }
  lines.push(`View full report in the FuelTracks app.`);
  return lines.join('\n');
}

function getYesterdayIstWindow(now = new Date()) {
  const istOffsetMs = 5.5 * 60 * 60 * 1000;
  const istNow = new Date(now.getTime() + istOffsetMs);

  const istYesterday = new Date(istNow);
  istYesterday.setUTCDate(istYesterday.getUTCDate() - 1);

  const yYear = istYesterday.getUTCFullYear();
  const yMonth = istYesterday.getUTCMonth();
  const yDate = istYesterday.getUTCDate();

  const startIst = new Date(Date.UTC(yYear, yMonth, yDate, 0, 0, 0, 0) - istOffsetMs);
  const endIst = new Date(Date.UTC(yYear, yMonth, yDate, 23, 59, 59, 999) - istOffsetMs);

  const pad = (n) => String(n).padStart(2, '0');
  const dateKey = `${yYear}-${pad(yMonth + 1)}-${pad(yDate)}`;

  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const displayDate = `${pad(yDate)} ${months[yMonth]} ${yYear}`;

  return {
    startUtc: startIst.toISOString(),
    endUtc: endIst.toISOString(),
    dateKey,
    displayDate,
  };
}

// Window of the most recent finished shift (IST wall-clock "HH:MM[:SS]" strings);
// no shift set = the previous full day. A shift may cross midnight (20:00 -> 08:00).
// shortcut: one shift per org per day, because the sent-log is keyed by the shift's end date.
function getReportWindow(shiftStart, shiftEnd, now = new Date()) {
  if (!shiftStart || !shiftEnd) return getYesterdayIstWindow(now);
  const offMs = 5.5 * 60 * 60 * 1000;
  const toMin = (t) => { const [h, m] = String(t).split(':'); return Number(h) * 60 + Number(m); };
  const startMin = toMin(shiftStart);
  const endMin = toMin(shiftEnd);
  const lenMin = (((endMin - startMin) % 1440) + 1440) % 1440 || 1440;

  const istNow = now.getTime() + offMs; // IST wall clock, read through UTC fields
  const d = new Date(istNow);
  let endWall = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, endMin);
  if (endWall > istNow) endWall -= 86400000; // today's shift has not ended yet
  const startWall = endWall - lenMin * 60000;

  const pad = (n) => String(n).padStart(2, '0');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const k = new Date(endWall - 1);
  const sd = new Date(startWall);
  const hhmm = (t) => String(t).slice(0, 5);
  return {
    startUtc: new Date(startWall - offMs).toISOString(),
    endUtc: new Date(endWall - offMs - 1).toISOString(),
    dateKey: `${k.getUTCFullYear()}-${pad(k.getUTCMonth() + 1)}-${pad(k.getUTCDate())}`,
    displayDate: `${pad(sd.getUTCDate())} ${months[sd.getUTCMonth()]} ${sd.getUTCFullYear()} (${hhmm(shiftStart)} - ${hhmm(shiftEnd)})`,
  };
}

// A vehicle has fuel figures only if a physical sensor is set up on it
function hasFuelSensor(meta = {}) {
  const cal = meta.fuelCalibration || meta.fuel || {};
  return Boolean(
    (meta.sensorNo && !['', '0'].includes(String(meta.sensorNo).trim())) ||
    cal.tanks || cal.calibration || cal.calibrationPoints ||
    parseFloat(meta.tankSize || meta.tankCapacity || 0) > 0 ||
    meta.fuel_sensor === true || meta.has_fuel_sensor === true
  );
}

// Stops = parked events at least STOPPAGE_REPORT_MIN_SEC long (same rule as the app's Stoppage report), with their address.
// One vehicle at a time and sequential address lookups: gps_points queries are heavy and the geocoder is rate-limited.
// shortcut: at most MAX_STOPS_PER_VEHICLE stops listed per vehicle, raise it if customers need the full list.
const MAX_STOPS_PER_VEHICLE = 25;
async function getStopsByVehicle(rows, startUtc, endUtc) {
  const minSec = parseInt(process.env.STOPPAGE_REPORT_MIN_SEC) || 900;
  const map = new Map();
  for (const r of rows) {
    try {
      const events = await reportRepository.getStoppages(r.vehicle_id, startUtc, endUtc);
      const stops = events
        .filter((e) => e.status === 'Parked' && (Number(e.duration_seconds) || 0) >= minSec)
        .slice(0, MAX_STOPS_PER_VEHICLE);
      for (const s of stops) s.address = await getAddress(s.lat, s.lng);
      map.set(r.vehicle_id, stops);
    } catch (err) {
      console.error(`[DAILY-EMAIL-REPORT-JOB] Stops failed for vehicle ${r.vehicle_id}:`, err.message); // report still goes out
    }
  }
  return map;
}

// One email per user, containing only the vehicles that user can see in the app
// (customers: vehicles in their groups; other roles: their organisation).
async function processUserReport(user, window, { dryRun, overrideTo }) {
  const { startUtc, endUtc, dateKey, displayDate } = window;
  const activity = await ReportService.getConsolidatedReport(
    user.org_id, user.role === 'customer' ? 'customer' : 'dealer', user.id, startUtc, endUtc
  );
  if (!activity || activity.length === 0) return false;

  const rows = activity.map((r) => ({ ...r, vehicle_number: r.vehicle_name || r.plate }));
  const fuelRows = rows.filter((r) => hasFuelSensor(r.metadata || {}));

  if (dryRun) {
    const km = rows.reduce((n, r) => n + (parseFloat(r.distance_travelled) || 0), 0);
    console.log(`[DAILY-EMAIL-REPORT-JOB] DRY RUN org="${user.org_name}" vehicles=${rows.length} fuelVehicles=${fuelRows.length} totalKm=${km.toFixed(1)}`);
    return false;
  }

  const channels = (user.daily_report_channels || 'both').toLowerCase();
  const wantEmail = (channels === 'email' || channels === 'both') && !user._emailAlreadySent;
  const wantWhatsapp = (channels === 'whatsapp' || channels === 'both') && !user._whatsappAlreadySent && Boolean(user.phone);

  let emailSent = false;
  if (wantEmail) {
    const stopsByVehicle = await getStopsByVehicle(rows, startUtc, endUtc);
    emailSent = await ReportEmailService.sendConsolidatedReportEmail({
      toEmails: [overrideTo || user.email],
      orgName: user.org_name,
      dateKey,
      displayDate,
      vehicleRows: rows,
      fuelRows,
      stopsByVehicle,
      hasFuelSensor: fuelRows.length > 0,
    });
    if (emailSent && !overrideTo) {
      await db.query(
        `INSERT INTO email_report_logs (org_id, user_id, report_date)
         VALUES ($1, $2, $3)
         ON CONFLICT DO NOTHING`,
        [user.org_id, user.id, dateKey]
      );
    }
  }

  let whatsappSent = false;
  if (wantWhatsapp && !overrideTo) {
    try {
      const wa = new WhatsAppService();
      const totalKm = rows.reduce((n, r) => n + (parseFloat(r.distance_travelled) || 0), 0);
      const totalFuel = fuelRows.reduce((n, r) => n + (parseFloat(r.fuel_consumed) || 0), 0);
      const totalRefill = fuelRows.reduce((n, r) => n + (parseFloat(r.fuel_refilled) || 0), 0);
      const waRes = await wa.sendTemplate({
        to: user.phone,
        name: 'daily_consolidated_report',
        language: 'en',
        bodyParams: [
          user.org_name,
          displayDate,
          String(rows.length),
          totalKm.toFixed(1),
          totalFuel.toFixed(1),
          totalRefill.toFixed(1),
        ],
      });
      if (waRes?.ok) {
        whatsappSent = true;
        await db.query(
          `INSERT INTO whatsapp_report_logs (org_id, user_id, report_date)
           VALUES ($1, $2, $3)
           ON CONFLICT DO NOTHING`,
          [user.org_id, user.id, dateKey]
        );
      } else {
        console.error(`[DAILY-EMAIL-REPORT-JOB] WhatsApp not sent for user ${user.id}:`, waRes?.error_message || waRes?.error_code);
      }
    } catch (err) {
      console.error(`[DAILY-EMAIL-REPORT-JOB] WhatsApp failed for user ${user.id}:`, err.message);
    }
  }

  return emailSent || whatsappSent;
}

// Options: --dry-run (compute only) · --org <id> (one organisation) · --to <email> (test send, needs --org)
function parseOptions(argv) {
  const value = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : null);
  return { dryRun: argv.includes('--dry-run'), onlyOrg: value('--org'), overrideTo: value('--to') };
}

async function runDailyEmailReports(options = {}) {
  const { dryRun = false, onlyOrg = null, overrideTo = null } = options;
  if (overrideTo && !onlyOrg) throw new Error('--to needs --org');
  const { dateKey, displayDate } = getYesterdayIstWindow();
  console.log(`[DAILY-EMAIL-REPORT-JOB] Running for ${dateKey} (${displayDate})${dryRun ? ' [dry run]' : ''}...`);

  try {
    // Testing one organisation (--dry-run / --to) does not require it to be switched on
    const needEnabled = !(onlyOrg && (dryRun || overrideTo));
    const { rows: users } = await db.query(
      `SELECT u.id, u.email, u.phone, u.role, u.org_id,
              COALESCE(u.daily_report_enabled, true) AS daily_report_enabled,
              COALESCE(u.daily_report_time, '08:00') AS daily_report_time,
              COALESCE(u.daily_report_channels, 'both') AS daily_report_channels,
              o.name AS org_name, o.shift_start, o.shift_end
       FROM users u
       JOIN organizations o ON o.id = u.org_id
       WHERE o.is_active = true
         AND o.type = 'customer'
         AND u.is_active = true
         AND u.role IN ('customer', 'admin', 'org_admin', 'manager')
         AND u.email LIKE '%@%'
         AND ($1::boolean = false OR (o.email_reports_enabled = true AND COALESCE(u.daily_report_enabled, true) = true))
         AND ($2::text IS NULL OR o.id::text = $2)
         AND (
           o.email_reports_enabled = true
           OR EXISTS (
             SELECT 1 FROM vehicles v
             WHERE v.org_id = o.id
               AND (
                 UPPER(COALESCE(v.metadata->>'licenceId', v.metadata->>'licenceNo', '')) LIKE 'EN%'
                 OR UPPER(COALESCE(v.metadata->>'licenceId', v.metadata->>'licenceNo', '')) LIKE 'PR%'
                 OR LOWER(COALESCE(v.metadata->>'licenceType', '')) IN ('premium', 'enterprise')
               )
           )
         )
       ORDER BY o.name, u.id`,
      [needEnabled, onlyOrg]
    );
    // Each org has its own window (shift or default day), so the already-sent check is per user
    const { rows: sentLogs } = await db.query('SELECT user_id, report_date::text AS d FROM email_report_logs WHERE report_date >= CURRENT_DATE - 2');
    const alreadySentEmail = new Set(sentLogs.map((l) => `${l.user_id}|${l.d}`));
    let alreadySentWa = new Set();
    try {
      const { rows: waLogs } = await db.query('SELECT user_id, report_date::text AS d FROM whatsapp_report_logs WHERE report_date >= CURRENT_DATE - 2');
      alreadySentWa = new Set(waLogs.map((l) => `${l.user_id}|${l.d}`));
    } catch (_) {
      // whatsapp_report_logs may not exist before migration
    }
    const nowHHMM = getCurrentIstHHMM();
    const pending = users
      .map((u) => {
        const win = getReportWindow(u.shift_start, u.shift_end);
        const key = `${u.id}|${win.dateKey}`;
        return {
          ...u,
          window: win,
          _emailAlreadySent: alreadySentEmail.has(key),
          _whatsappAlreadySent: alreadySentWa.has(key),
        };
      })
      .filter((u) => {
        if (!needEnabled) return true;
        if (nowHHMM < (u.daily_report_time || '08:00')) return false;
        const ch = (u.daily_report_channels || 'both').toLowerCase();
        const needEmail = (ch === 'email' || ch === 'both') && !u._emailAlreadySent;
        const needWa = (ch === 'whatsapp' || ch === 'both') && !u._whatsappAlreadySent && Boolean(u.phone);
        return needEmail || needWa;
      });
    // A test send goes to one address once, not once per user
    const targets = overrideTo || (dryRun && onlyOrg) ? pending.slice(0, 1) : pending;
    console.log(`[DAILY-EMAIL-REPORT-JOB] ${targets.length} report(s) to prepare.`);

    let sentCount = 0;
    // One at a time: report computation is heavy and shares the database with live tracking
    for (const user of targets) {
      try {
        if (await processUserReport(user, user.window, { dryRun, overrideTo })) sentCount++;
      } catch (err) {
        console.error(`[DAILY-EMAIL-REPORT-JOB] Error for org "${user.org_name}" user ${user.id}:`, err.message);
      }
    }
    console.log(`[DAILY-EMAIL-REPORT-JOB] Completed. Sent ${sentCount}/${targets.length} report email(s).`);
  } catch (err) {
    console.error('[DAILY-EMAIL-REPORT-JOB] Fatal error:', err.message);
    process.exitCode = 1;
  }
}

if (require.main === module) {
  runDailyEmailReports(parseOptions(process.argv.slice(2)))
    .then(() => process.exit(process.exitCode || 0))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}

module.exports = { runDailyEmailReports, getReportWindow, hasFuelSensor, getStopsByVehicle };
