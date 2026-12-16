'use strict';

const nodemailer = require('nodemailer');
const PDFDocument = require('pdfkit');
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

function formatDuration(seconds) {
  const sec = Math.max(0, parseInt(seconds, 10) || 0);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return `${h}h ${m}m`;
}
// Day Consolidated PDF (read-only, unlike CSV), drawn as a bordered table.
// One row per vehicle; fuel columns (incl. KMPL / LPH) filled only for vehicles with a fuel sensor.
// stopsByVehicle: Map(vehicle_id -> [{ start_time, end_time, duration_seconds, address }]) feeds the stoppage table.
function buildDayConsolidatedPdf({ rows, fuelRows, orgName, displayDate, stopsByVehicle = new Map() }) {
  const fuelIds = new Set(fuelRows);
  const anyFuel = fuelRows.length > 0;
  const num = (v) => (v !== null && v !== undefined && Number.isFinite(parseFloat(v)) ? parseFloat(v).toFixed(2) : '');
  const fmtTime = (t) => new Date(t).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });

  const summaryHeaders = ['Vehicle', 'Distance (km)', 'Running', 'Idle', 'Stoppage', 'Max Speed', 'Stops'];
  if (anyFuel) summaryHeaders.push('Start Fuel (L)', 'End Fuel (L)', 'Refill (L)', 'Theft/Drop (L)', 'Consumed (L)', 'KMPL', 'LPH');
  const summaryRows = rows.map((r) => {
    const line = [
      r.vehicle_number || r.registration_number || r.imei || r.vehicle_id,
      Number(r.distance_travelled || 0).toFixed(2),
      formatDuration(r.running_seconds || r.moving_seconds || 0),
      formatDuration(r.idle_seconds || 0),
      formatDuration(r.stoppage_seconds || r.stopped_seconds || 0),
      r.max_speed || 0,
      (stopsByVehicle.get(r.vehicle_id) || []).length,
    ];
    if (anyFuel) {
      line.push(...(fuelIds.has(r)
        ? [num(r.start_fuel), num(r.end_fuel), num(r.total_refill || 0), num(r.total_theft || 0), num(r.consumption || 0), num(r.kmpl), num(r.lph)]
        : ['', '', '', '', '', '', '']));
    }
    return line.map(String);
  });

  // Each vehicle's stops sit right under its row as full-width, indented sub-rows (a PDF cannot have a real dropdown)
  const tableBody = [];
  rows.forEach((r, idx) => {
    tableBody.push(summaryRows[idx]);
    (stopsByVehicle.get(r.vehicle_id) || []).forEach((s, i) => tableBody.push({
      full: `Stop ${i + 1}:  ${fmtTime(s.start_time)} to ${fmtTime(s.end_time)}  (${formatDuration(s.duration_seconds)})  -  ${s.address || ''}`,
    }));
  });

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 30 });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const left = doc.page.margins.left;
    const width = doc.page.width - left - doc.page.margins.right;
    const bottom = doc.page.height - doc.page.margins.bottom;
    const pad = 3;
    let y = 30;

    const title = (text, size) => {
      doc.font('Helvetica-Bold').fontSize(size).fillColor('#0f172a').text(text, left, y, { lineBreak: false });
      y += size + 8;
    };

    // Draws a table with a border around every cell; the header row repeats on each new page.
    const drawTable = (headers, body, widthShares) => {
      const total = widthShares.reduce((a, b) => a + b, 0);
      const widths = widthShares.map((w) => (w / total) * width);
      const xs = widths.map((_, i) => left + widths.slice(0, i).reduce((a, b) => a + b, 0));
      const drawRow = (cells, bold) => {
        doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(7.5);
        if (!Array.isArray(cells)) { // stop sub-row: one indented cell across the whole table
          const indent = 14;
          const fh = doc.heightOfString(cells.full, { width: width - indent - pad * 2 }) + pad * 2;
          if (y + fh > bottom) { doc.addPage(); y = 30; drawRow(headers, true); }
          doc.rect(left, y, width, fh).fill('#f1f5f9');
          doc.lineWidth(0.5).strokeColor('#64748b').rect(left, y, width, fh).stroke();
          doc.fillColor('#334155').text(cells.full, left + indent, y + pad, { width: width - indent - pad * 2 });
          y += fh;
          return;
        }
        const h = Math.max(...cells.map((c, i) => doc.heightOfString(c, { width: widths[i] - pad * 2 }))) + pad * 2;
        if (y + h > bottom) { doc.addPage(); y = 30; if (!bold) drawRow(headers, true); }
        cells.forEach((c, i) => {
          if (bold) doc.rect(xs[i], y, widths[i], h).fill('#e2e8f0');
          doc.lineWidth(0.5).strokeColor('#64748b').rect(xs[i], y, widths[i], h).stroke();
          doc.fillColor('#0f172a').text(c, xs[i] + pad, y + pad, { width: widths[i] - pad * 2 });
        });
        y += h;
      };
      drawRow(headers, true);
      body.forEach((r) => drawRow(r, false));
    };

    title(`Day Consolidated Report - ${orgName}`, 14);
    doc.font('Helvetica').fontSize(10).fillColor('#475569').text(displayDate, left, y - 2, { lineBreak: false });
    y += 16;
    drawTable(summaryHeaders, tableBody, anyFuel ? [2.2, 1.1, 1, 1, 1, 1, 0.8, 1.1, 1.1, 1, 1.2, 1.1, 0.9, 0.9] : [3, 1.3, 1.2, 1.2, 1.2, 1.2, 1]);
    doc.end();
  });
}

const ReportEmailService = {
  /**
   * Send daily consolidated report email to a customer.
   * Attaches one Day Consolidated Report: vehicle columns, plus fuel columns when any vehicle has a fuel sensor.
   */
  async sendConsolidatedReportEmail({
    toEmails,
    orgName,
    dateKey,
    displayDate,
    vehicleRows = [],
    fuelRows = [],
    stopsByVehicle = new Map(),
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
        filename: `Day_Consolidated_Report_${dateKey}.pdf`,
        content: await buildDayConsolidatedPdf({ rows: vehicleRows, fuelRows, orgName, displayDate, stopsByVehicle }),
        contentType: 'application/pdf',
      },
    ];

    const reportListHtml = '<li><strong>Day Consolidated Report</strong> (PDF)</li>';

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

    const subject = `FuelTracks Day Consolidated Report (${displayDate}) | ${orgName}`;

    const info = await getTransporter().sendMail({
      from: env.REPORT_EMAIL_FROM || env.SMTP_USER,
      to: recipients.join(', '),
      subject,
      html,
      attachments,
    });

    console.log(`[ReportEmailService] Sent report for "${orgName}" to ${recipients.length} recipient(s) | messageId: ${info.messageId}`);
    return true;
  },
};

ReportEmailService.buildDayConsolidatedPdf = buildDayConsolidatedPdf; // exposed for tests
module.exports = ReportEmailService;
