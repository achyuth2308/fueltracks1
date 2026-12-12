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
const reportRepository = require('../modules/reports/repositories/reportRepository');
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

async function processOrgReport(org, { startUtc, endUtc, dateKey, displayDate }) {
  const activity = await reportRepository.getConsolidatedActivity(
    org.id,
    'superadmin',
    null,
    startUtc,
    endUtc
  );

  if (!activity || activity.length === 0) {
    console.log(`[DAILY-EMAIL-REPORT-JOB] Skipping "${org.name}": no vehicle activity.`);
    return false;
  }

  const hasFuelSensor = Boolean(org.has_fuel_sensor);
  const fuelRows = hasFuelSensor
    ? activity.filter((r) => (
        r.start_fuel != null ||
        r.end_fuel != null ||
        parseFloat(r.total_refill) > 0 ||
        parseFloat(r.total_theft) > 0
      ))
    : [];

  const sent = await ReportEmailService.sendConsolidatedReportEmail({
    toEmails: org.recipient_emails,
    orgName: org.name,
    dateKey,
    displayDate,
    vehicleRows: activity,
    fuelRows,
    hasFuelSensor,
  });

  if (sent) {
    await db.query(
      `INSERT INTO email_report_logs (org_id, report_date)
       VALUES ($1, $2)
       ON CONFLICT (org_id, report_date) DO NOTHING`,
      [org.id, dateKey]
    );
  }

  return sent;
}

async function runDailyEmailReports() {
  const window = getYesterdayIstWindow();
  const { dateKey, displayDate } = window;
  console.log(`[DAILY-EMAIL-REPORT-JOB] Running for ${dateKey} (${displayDate})...`);

  try {
    // 1. Fetch active customer orgs with email_reports_enabled = true and not yet sent for dateKey
    const orgsQuery = `
      SELECT o.id, o.name,
             ARRAY_AGG(DISTINCT u.email) FILTER (WHERE u.email IS NOT NULL AND u.email <> '') AS recipient_emails,
             BOOL_OR(COALESCE(v.has_fuel_sensor, false) OR v.fuel_sensor_type IS NOT NULL) AS has_fuel_sensor
      FROM organizations o
      JOIN users u ON u.org_id = o.id
        AND u.is_active = true
        AND u.role IN ('admin', 'org_admin', 'manager')
      LEFT JOIN vehicles v ON v.org_id = o.id AND v.is_active = true
      WHERE o.is_active = true
        AND o.type = 'customer'
        AND COALESCE(o.email_reports_enabled, false) = true
        AND NOT EXISTS (
          SELECT 1 FROM email_report_logs l
          WHERE l.org_id = o.id AND l.report_date = $1
        )
      GROUP BY o.id, o.name
      HAVING COUNT(DISTINCT u.email) FILTER (WHERE u.email IS NOT NULL AND u.email <> '') > 0
      ORDER BY o.name ASC
    `;

    const { rows: orgs } = await db.query(orgsQuery, [dateKey]);
    console.log(`[DAILY-EMAIL-REPORT-JOB] Found ${orgs.length} pending customer org(s).`);

    let sentCount = 0;
    const CONCURRENCY = 3;

    for (let i = 0; i < orgs.length; i += CONCURRENCY) {
      const batch = orgs.slice(i, i + CONCURRENCY);
      const results = await Promise.allSettled(
        batch.map((org) => processOrgReport(org, window))
      );

      results.forEach((res, idx) => {
        if (res.status === 'fulfilled' && res.value) {
          sentCount++;
        } else if (res.status === 'rejected') {
          const org = batch[idx];
          console.error(`[DAILY-EMAIL-REPORT-JOB] Error processing org "${org.name}" (${org.id}):`, res.reason?.message || res.reason);
        }
      });
    }

    console.log(`[DAILY-EMAIL-REPORT-JOB] Completed. Sent ${sentCount}/${orgs.length} report email(s).`);
  } catch (err) {
    console.error('[DAILY-EMAIL-REPORT-JOB] Fatal error:', err.message);
    process.exitCode = 1;
  }
}

if (require.main === module) {
  runDailyEmailReports()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}

module.exports = { runDailyEmailReports };
