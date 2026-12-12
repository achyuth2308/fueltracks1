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

function getYesterdayIstWindow() {
  const now = new Date();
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

  const sent = await ReportEmailService.sendConsolidatedReportEmail({
    toEmails: [overrideTo || user.email],
    orgName: user.org_name,
    dateKey,
    displayDate,
    vehicleRows: rows,
    fuelRows,
    hasFuelSensor: fuelRows.length > 0,
  });

  // A test send to another address is not recorded, so the real user still gets theirs
  if (sent && !overrideTo) {
    await db.query(
      `INSERT INTO email_report_logs (org_id, user_id, report_date)
       VALUES ($1, $2, $3)
       ON CONFLICT DO NOTHING`,
      [user.org_id, user.id, dateKey]
    );
  }
  return sent;
}

// Options: --dry-run (compute only) · --org <id> (one organisation) · --to <email> (test send, needs --org)
function parseOptions(argv) {
  const value = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : null);
  return { dryRun: argv.includes('--dry-run'), onlyOrg: value('--org'), overrideTo: value('--to') };
}

async function runDailyEmailReports(options = {}) {
  const { dryRun = false, onlyOrg = null, overrideTo = null } = options;
  if (overrideTo && !onlyOrg) throw new Error('--to needs --org');
  const window = getYesterdayIstWindow();
  const { dateKey, displayDate } = window;
  console.log(`[DAILY-EMAIL-REPORT-JOB] Running for ${dateKey} (${displayDate})${dryRun ? ' [dry run]' : ''}...`);

  try {
    // Testing one organisation (--dry-run / --to) does not require it to be switched on
    const needEnabled = !(onlyOrg && (dryRun || overrideTo));
    const { rows: users } = await db.query(
      `SELECT u.id, u.email, u.role, u.org_id, o.name AS org_name
       FROM users u
       JOIN organizations o ON o.id = u.org_id
       WHERE o.is_active = true
         AND o.type = 'customer'
         AND u.is_active = true
         AND u.role IN ('customer', 'admin', 'org_admin', 'manager')
         AND u.email LIKE '%@%'
         AND ($2::boolean = false OR o.email_reports_enabled = true)
         AND ($3::text IS NULL OR o.id::text = $3)
         AND NOT EXISTS (
           SELECT 1 FROM email_report_logs l
           WHERE l.user_id = u.id AND l.report_date = $1
         )
       ORDER BY o.name, u.id`,
      [dateKey, needEnabled, onlyOrg]
    );
    // A test send goes to one address once, not once per user
    const targets = overrideTo || (dryRun && onlyOrg) ? users.slice(0, 1) : users;
    console.log(`[DAILY-EMAIL-REPORT-JOB] ${targets.length} report(s) to prepare.`);

    let sentCount = 0;
    // One at a time: report computation is heavy and shares the database with live tracking
    for (const user of targets) {
      try {
        if (await processUserReport(user, window, { dryRun, overrideTo })) sentCount++;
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

module.exports = { runDailyEmailReports };
