// ============================================================
// TICKET 24-HOUR SLA MONITOR JOB
// Periodically checks unresolved tickets:
//   - Warning at <= 4 hours remaining before 24h SLA due
//   - Breach escalation when > 24h overdue
// Emits Socket.io alerts to support rooms + sends email alerts.
// ============================================================

const db = require('../config/db');
const EmailService = require('../services/emailService');
const WhatsAppService = require('../services/whatsappService');

const CHECK_INTERVAL_MS = 10 * 60 * 1000; // Every 10 minutes
let timerId = null;
let ioRef = null;

async function getSupportEmails(orgId) {
  const emails = [];
  if (process.env.SUPPORT_ALERT_EMAIL) {
    process.env.SUPPORT_ALERT_EMAIL.split(',').forEach((e) => {
      if (e.trim()) emails.push(e.trim());
    });
  }

  try {
    const { rows: contactRows } = await db.query(
      `SELECT DISTINCT email FROM support_alert_contacts
       WHERE is_active = TRUE
         AND email IS NOT NULL AND email <> ''
         AND (
           org_id IS NULL
           OR org_id = (SELECT parent_id FROM organizations WHERE id = $1)
         )`,
      [orgId || null]
    );
    contactRows.forEach((r) => {
      if (r.email) emails.push(r.email.trim());
    });
  } catch (_) {}

  const { rows } = await db.query(
    `SELECT DISTINCT email FROM users
     WHERE is_active = TRUE
       AND email IS NOT NULL
       AND (
         role IN ('superadmin', 'support')
         OR (role = 'dealer' AND org_id = (SELECT parent_id FROM organizations WHERE id = $1))
       )`,
    [orgId || null]
  );
  rows.forEach((r) => {
    if (r.email) emails.push(r.email.trim());
  });
  return [...new Set(emails)];
}

async function sendSupportWhatsAppAlert(text, orgId) {
  try {
    if (!WhatsAppService.isConfigured() && process.env.NODE_ENV === 'production') {
      return;
    }
    const phones = [];
    if (process.env.SUPPORT_ALERT_PHONE) {
      process.env.SUPPORT_ALERT_PHONE.split(',').forEach((p) => {
        if (p.trim()) phones.push(p.trim());
      });
    }

    try {
      const { rows: contactRows } = await db.query(
        `SELECT DISTINCT phone FROM support_alert_contacts
         WHERE is_active = TRUE
           AND phone IS NOT NULL AND phone <> ''
           AND (
             org_id IS NULL
             OR org_id = (SELECT parent_id FROM organizations WHERE id = $1)
           )`,
        [orgId || null]
      );
      contactRows.forEach((r) => {
        if (r.phone) phones.push(r.phone.trim());
      });
    } catch (_) {}

    if (phones.length === 0) {
      const { rows } = await db.query(
        `SELECT DISTINCT phone FROM users
         WHERE is_active = TRUE
           AND phone IS NOT NULL AND phone <> ''
           AND (
             role IN ('superadmin', 'support')
             OR (role = 'dealer' AND org_id = (SELECT parent_id FROM organizations WHERE id = $1))
           )
         LIMIT 5`,
        [orgId || null]
      );
      rows.forEach((r) => {
        if (r.phone) phones.push(r.phone.trim());
      });
    }
    for (const phone of [...new Set(phones)]) {
      await WhatsAppService.sendTextMessage(phone, text);
    }
  } catch (err) {
    console.warn('[TicketSLA] WhatsApp alert skipped:', err.message);
  }
}

async function emitToSupport(event, payload, orgId) {
  if (!ioRef) return;
  ioRef.to('support:global').emit(event, payload);
  if (orgId) {
    try {
      const { rows } = await db.query(
        `SELECT parent_id FROM organizations WHERE id = $1`,
        [orgId]
      );
      const parentId = rows[0]?.parent_id;
      if (parentId) {
        ioRef.to(`support:dealer:${parentId}`).emit(event, payload);
      }
      ioRef.to(`support:dealer:${orgId}`).emit(event, payload);
    } catch (_) {}
  }
}

async function runSlaCheck() {
  try {
    // Ensure table & SLA columns exist before querying
    const tblCheck = await db.query(
      `SELECT to_regclass('public.support_tickets') AS tbl`
    );
    if (!tblCheck.rows[0]?.tbl) return;

    // 1. 4-Hour Warning (unresolved, <= 4h left, not yet warned)
    const { rows: warnings } = await db.query(
      `SELECT t.*, o.name AS org_name, u.name AS customer_name
       FROM support_tickets t
       LEFT JOIN organizations o ON o.id = t.org_id
       LEFT JOIN users u ON u.id = t.user_id
       WHERE t.status NOT IN ('resolved', 'closed', 'waiting_on_customer')
         AND t.sla_due_at IS NOT NULL
         AND t.sla_due_at > NOW()
         AND t.sla_due_at <= NOW() + INTERVAL '4 hours'
         AND t.sla_warning_sent_at IS NULL`
    );

    for (const t of warnings) {
      await db.query(
        `UPDATE support_tickets SET sla_warning_sent_at = NOW() WHERE id = $1`,
        [t.id]
      );
      const payload = {
        type: 'sla_warning',
        ticketId: t.id,
        ticketNumber: t.ticket_number,
        subject: t.subject,
        orgName: t.org_name,
        slaDueAt: t.sla_due_at,
        message: `Ticket ${t.ticket_number} has less than 4 hours left before 24h SLA breach.`,
      };
      await emitToSupport('ticket:sla_warning', payload, t.org_id);
      await sendSupportWhatsAppAlert(
        `⚠️ FuelTracks SLA Warning: ${t.ticket_number} (${t.priority.toUpperCase()}) has < 4 hours left.\nSubject: ${t.subject}\nOrg: ${t.org_name || 'N/A'}`,
        t.org_id
      );
      const emails = await getSupportEmails(t.org_id);
      await EmailService.sendSupportTicketAlert({
        toEmails: emails,
        subject: `[SLA Warning] ${t.ticket_number}: ${t.subject}`,
        title: `24h SLA Warning — ${t.ticket_number}`,
        bodyLines: [
          `<strong>Ticket:</strong> ${t.ticket_number} (${t.priority.toUpperCase()})`,
          `<strong>Subject:</strong> ${t.subject}`,
          `<strong>Customer / Org:</strong> ${t.customer_name || 'N/A'} (${t.org_name || 'N/A'})`,
          `<strong>Due At:</strong> ${new Date(t.sla_due_at).toLocaleString()}`,
          `Please resolve this ticket within the remaining 4 hours.`,
        ],
      });
    }

    // 2. 24-Hour Breach Escalation (unresolved, overdue, not yet escalated)
    const { rows: breaches } = await db.query(
      `SELECT t.*, o.name AS org_name, u.name AS customer_name
       FROM support_tickets t
       LEFT JOIN organizations o ON o.id = t.org_id
       LEFT JOIN users u ON u.id = t.user_id
       WHERE t.status NOT IN ('resolved', 'closed', 'waiting_on_customer')
         AND t.sla_due_at IS NOT NULL
         AND t.sla_due_at <= NOW()
         AND t.sla_breached_at IS NULL`
    );

    for (const t of breaches) {
      await db.query(
        `UPDATE support_tickets SET sla_breached_at = NOW() WHERE id = $1`,
        [t.id]
      );
      const payload = {
        type: 'sla_breach',
        ticketId: t.id,
        ticketNumber: t.ticket_number,
        subject: t.subject,
        orgName: t.org_name,
        slaDueAt: t.sla_due_at,
        message: `URGENT: Ticket ${t.ticket_number} has breached the 24-hour resolution SLA!`,
      };
      await emitToSupport('ticket:sla_breach', payload, t.org_id);
      await sendSupportWhatsAppAlert(
        `🚨 URGENT FuelTracks 24h SLA BREACHED: ${t.ticket_number} (${t.priority.toUpperCase()})\nSubject: ${t.subject}\nOrg: ${t.org_name || 'N/A'}`,
        t.org_id
      );
      const emails = await getSupportEmails(t.org_id);
      await EmailService.sendSupportTicketAlert({
        toEmails: emails,
        subject: `[SLA BREACHED] ${t.ticket_number}: ${t.subject}`,
        title: `URGENT: 24h SLA Breached — ${t.ticket_number}`,
        bodyLines: [
          `<strong>Ticket:</strong> ${t.ticket_number} (${t.priority.toUpperCase()})`,
          `<strong>Subject:</strong> ${t.subject}`,
          `<strong>Customer / Org:</strong> ${t.customer_name || 'N/A'} (${t.org_name || 'N/A'})`,
          `<strong>Was Due At:</strong> ${new Date(t.sla_due_at).toLocaleString()}`,
          `This ticket has exceeded the 24-hour resolution target and requires immediate attention.`,
        ],
      });
    }
  } catch (err) {
    console.error('[TicketSLA] SLA check error:', err.message);
  }
}

function start(io) {
  ioRef = io;
  if (timerId) clearInterval(timerId);
  setTimeout(runSlaCheck, 15000);
  timerId = setInterval(runSlaCheck, CHECK_INTERVAL_MS);
  console.log('[TicketSLA] 24h SLA monitor started (interval: 10m).');
}

module.exports = {
  start,
  runSlaCheck,
  emitToSupport,
  getSupportEmails,
  sendSupportWhatsAppAlert,
};
