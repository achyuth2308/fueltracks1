'use strict';

const nodemailer = require('nodemailer');
const env = require('../config/env');

let transporter = null;

function getTransporter() {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      pool: true,
      maxConnections: 3,
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      auth: {
        user: env.SMTP_USER,
        pass: env.SMTP_PASS,
      },
    });
  }
  return transporter;
}

function escapeCsv(val) {
  if (val === null || val === undefined) return '';
  const str = String(val);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function formatDuration(seconds) {
  const sec = Math.max(0, parseInt(seconds, 10) || 0);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return `${h}h ${m}m`;
}

function buildVehicleConsolidatedCsv(rows) {
  const headers = [
    'Vehicle Number',
    'Distance (km)',
    'Running Time',
    'Idle Time',
    'Stoppage Time',
    'Max Speed (km/h)',
    'Overspeed Count',
  ];
  const lines = [headers.join(',')];

  for (const r of rows) {
    lines.push([
      escapeCsv(r.vehicle_number || r.registration_number || r.imei || r.vehicle_id),
      escapeCsv(Number(r.distance_travelled || 0).toFixed(2)),
      escapeCsv(formatDuration(r.running_seconds || r.moving_seconds || 0)),
      escapeCsv(formatDuration(r.idle_seconds || 0)),
      escapeCsv(formatDuration(r.stoppage_seconds || r.stopped_seconds || 0)),
      escapeCsv(r.max_speed || 0),
      escapeCsv(r.overspeed_count || 0),
    ].join(','));
  }

  return lines.join('\n');
}

function buildFuelConsolidatedCsv(rows) {
  const headers = [
    'Vehicle Number',
    'Start Fuel (L)',
    'End Fuel (L)',
    'Total Refill (L)',
    'Total Theft/Drop (L)',
    'Fuel Consumed (L)',
    'Distance (km)',
  ];
  const lines = [headers.join(',')];

  for (const r of rows) {
    const startF = parseFloat(r.start_fuel);
    const endF = parseFloat(r.end_fuel);
    const refill = parseFloat(r.total_refill) || 0;
    const theft = parseFloat(r.total_theft) || 0;
    const consumed = (!isNaN(startF) && !isNaN(endF))
      ? Math.max(0, startF + refill - endF).toFixed(2)
      : '0.00';

    lines.push([
      escapeCsv(r.vehicle_number || r.registration_number || r.imei || r.vehicle_id),
      escapeCsv(isNaN(startF) ? '0.00' : startF.toFixed(2)),
      escapeCsv(isNaN(endF) ? '0.00' : endF.toFixed(2)),
      escapeCsv(refill.toFixed(2)),
      escapeCsv(theft.toFixed(2)),
      escapeCsv(consumed),
      escapeCsv(Number(r.distance_travelled || 0).toFixed(2)),
    ].join(','));
  }

  return lines.join('\n');
}

const ReportEmailService = {
  /**
   * Send daily consolidated report email to a customer.
   * Always attaches Vehicle Consolidated Report.
   * If hasFuelSensor is true, also attaches Fuel Consolidated Report.
   */
  async sendConsolidatedReportEmail({
    toEmails,
    orgName,
    dateKey,
    displayDate,
    vehicleRows = [],
    fuelRows = [],
    hasFuelSensor = false,
  }) {
    if (!env.SMTP_USER || !env.SMTP_PASS) {
      console.warn('[ReportEmailService] SMTP_USER / SMTP_PASS not configured. Skipping email send.');
      return false;
    }

    const recipients = Array.isArray(toEmails) ? toEmails.filter(Boolean) : [toEmails].filter(Boolean);
    if (recipients.length === 0) {
      return false;
    }

    const totalDistance = vehicleRows.reduce((sum, r) => sum + (parseFloat(r.distance_travelled) || 0), 0);
    const attachments = [
      {
        filename: `Vehicle_Consolidated_Report_${dateKey}.csv`,
        content: buildVehicleConsolidatedCsv(vehicleRows),
        contentType: 'text/csv',
      },
    ];

    if (hasFuelSensor && fuelRows.length > 0) {
      attachments.push({
        filename: `Fuel_Consolidated_Report_${dateKey}.csv`,
        content: buildFuelConsolidatedCsv(fuelRows),
        contentType: 'text/csv',
      });
    }

    const reportListHtml = hasFuelSensor && fuelRows.length > 0
      ? '<li><strong>Vehicle Consolidated Report</strong> (CSV)</li><li><strong>Fuel Consolidated Report</strong> (CSV)</li>'
      : '<li><strong>Vehicle Consolidated Report</strong> (CSV)</li>';

    const html = `
<!DOCTYPE html>
<html>
<head><meta charset="UTF-8" /></head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:'Segoe UI',Arial,sans-serif;color:#1e293b;">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:24px 0;">
    <tr>
      <td align="center">
        <table width="600" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;">
          <tr>
            <td style="background:#1e293b;padding:24px 32px;">
              <div style="font-size:22px;font-weight:800;color:#f97316;">FuelTracks</div>
              <div style="font-size:12px;color:#94a3b8;margin-top:4px;">Daily Fleet Consolidated Report · ${displayDate}</div>
            </td>
          </tr>
          <tr>
            <td style="padding:28px 32px;">
              <p style="margin:0 0 16px;font-size:15px;">Hello <strong>${orgName}</strong>,</p>
              <p style="margin:0 0 20px;font-size:14px;color:#475569;line-height:1.6;">
                Please find attached your daily fleet report(s) for <strong>${displayDate}</strong>:
              </p>
              <ul style="margin:0 0 20px;padding-left:20px;font-size:14px;color:#334155;line-height:1.8;">
                ${reportListHtml}
              </ul>
              <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:16px;font-size:13px;color:#475569;">
                <strong>Summary:</strong> ${vehicleRows.length} vehicle(s) · Total Distance: ${totalDistance.toFixed(1)} km
              </div>
            </td>
          </tr>
          <tr>
            <td style="background:#f8fafc;padding:16px 32px;border-top:1px solid #e2e8f0;font-size:11px;color:#94a3b8;text-align:center;">
              Automated report from FuelTracks. Please do not reply to this email.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

    const subject = hasFuelSensor && fuelRows.length > 0
      ? `FuelTracks Daily Report (${displayDate}) - Vehicle & Fuel Consolidated | ${orgName}`
      : `FuelTracks Daily Report (${displayDate}) - Vehicle Consolidated | ${orgName}`;

    const info = await getTransporter().sendMail({
      from: env.REPORT_EMAIL_FROM || env.SMTP_USER,
      to: recipients.join(', '),
      subject,
      html,
      attachments,
    });

    console.log(`[ReportEmailService] Sent report for "${orgName}" to [${recipients.join(', ')}] | messageId: ${info.messageId}`);
    return true;
  },
};

module.exports = ReportEmailService;
