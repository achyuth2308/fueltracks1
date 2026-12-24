// ============================================================
// SUPPORT TICKET CONTROLLER
// Handles ticket creation, listing, detail view, replies,
// internal notes, status/assignment updates, and attachments.
// ============================================================

const env = require('../config/env');
const fs = require('fs');
const path = require('path');
const db = require('../config/db');
const { classifyFileType, UPLOAD_DIR } = require('../middleware/ticketUpload');
const EmailService = require('../services/emailService');
const fcmService = require('../services/fcmService');
const ticketSlaMonitor = require('../jobs/ticketSlaMonitor');

async function notifyCustomerPush(userId, { title, body, ticketId, ticketNumber }) {
  if (!userId) return;
  try {
    const { rows } = await db.query(
      `SELECT fcm_token FROM user_fcm_tokens WHERE user_id = $1`,
      [userId]
    );
    const tokens = rows.map((r) => r.fcm_token).filter(Boolean);
    if (tokens.length > 0) {
      await fcmService.sendMulticast(tokens, {
        title,
        body,
        data: {
          type: 'support_ticket',
          ticketId: String(ticketId),
          ticketNumber: String(ticketNumber || ''),
        },
      });
    }
  } catch (err) {
    console.warn('[TICKETS] Customer FCM push skipped:', err.message);
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let schemaReadyPromise = null;
function ensureTicketTables() {
  if (!schemaReadyPromise) {
    const sqlPath = path.join(__dirname, '..', '..', 'database', 'support_tickets_migration.sql');
    const sql =
      fs.readFileSync(sqlPath, 'utf8') +
      `\nALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS assigned_to_name VARCHAR(255);\n` +
      `ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS sla_due_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '24 hours');\n` +
      `ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS sla_warning_sent_at TIMESTAMPTZ;\n` +
      `ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS sla_breached_at TIMESTAMPTZ;\n` +
      `CREATE TABLE IF NOT EXISTS support_alert_contacts (
        id SERIAL PRIMARY KEY,
        org_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
        name VARCHAR(100) NOT NULL,
        phone VARCHAR(30),
        email VARCHAR(150),
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );\n`;
    schemaReadyPromise = db.query(sql).catch((err) => {
      schemaReadyPromise = null;
      throw err;
    });
  }
  return schemaReadyPromise;
}

const VALID_CATEGORIES = new Set([
  'gps_offline',
  'fuel_sensor',
  'live_tracking',
  'alerts',
  'reports_billing',
  'app_bug',
  'other',
]);

const VALID_PRIORITIES = new Set(['low', 'medium', 'high', 'critical']);
const VALID_STATUSES = new Set([
  'open',
  'in_progress',
  'waiting_on_customer',
  'resolved',
  'closed',
]);
const VALID_PLATFORMS = new Set(['web', 'android', 'ios']);

function isGlobalSupport(role) {
  return role === 'superadmin' || role === 'support';
}

function isSupportRole(role) {
  return role === 'superadmin' || role === 'dealer' || role === 'support';
}

/**
 * Check if req.user is allowed to access a ticket (which includes org_parent_id).
 */
async function canAccessTicket(user, ticket) {
  if (isGlobalSupport(user.role)) return true;
  if (user.role === 'dealer') {
    if (!user.orgId) return false;
    if (ticket.org_id === user.orgId) return true;
    if (!ticket.org_id) return false;
    const { rows } = await db.query(
      `SELECT 1 FROM organizations WHERE id = $1 AND parent_id = $2`,
      [ticket.org_id, user.orgId]
    );
    return rows.length > 0;
  }
  return user.orgId
    ? ticket.org_id === user.orgId
    : ticket.user_id === user.userId;
}

/**
 * Clean up uploaded files on error so disk doesn't leak orphan files.
 */
function cleanupFiles(files = []) {
  for (const f of files) {
    if (f?.path) {
      fs.unlink(f.path, () => {});
    }
  }
}

/**
 * Generate a unique human-readable ticket number (e.g. FT-1001) atomically via sequence.
 */
async function generateTicketNumber(client) {
  await client.query(`CREATE SEQUENCE IF NOT EXISTS support_ticket_seq START 1001`);
  const { rows } = await client.query(
    `SELECT nextval('support_ticket_seq') AS next_num`
  );
  const num = rows[0]?.next_num || 1001;
  return `FT-${num}`;
}

/**
 * Insert uploaded multer files into support_ticket_attachments.
 */
async function saveAttachments(client, ticketId, messageId, userId, files = []) {
  const saved = [];
  for (const file of files) {
    const fileType = classifyFileType(file.mimetype);
    const storagePath = `/uploads/tickets/${file.filename}`;
    const { rows } = await client.query(
      `INSERT INTO support_ticket_attachments
        (ticket_id, message_id, uploaded_by, file_name, file_type, mime_type, file_size, storage_path)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        ticketId,
        messageId,
        userId,
        file.originalname.slice(0, 255),
        fileType,
        file.mimetype,
        file.size,
        storagePath,
      ]
    );
    saved.push(rows[0]);
  }
  return saved;
}

/**
 * POST /api/tickets
 * Create a new support ticket (with optional image/video attachments).
 */
async function createTicket(req, res) {
  const files = req.files || [];
  try {
    await ensureTicketTables();
    const {
      subject,
      description,
      category = 'other',
      priority = 'medium',
      vehicle_id: vehicleIdRaw,
      imei: imeiRaw,
      vehicle_number: vehicleNumberRaw,
      source_platform: platformRaw = 'web',
    } = req.body;

    if (!subject || !subject.trim()) {
      cleanupFiles(files);
      return res.status(400).json({
        success: false,
        error: 'Subject is required.',
        code: 'VALIDATION_ERROR',
      });
    }

    if (!description || !description.trim()) {
      cleanupFiles(files);
      return res.status(400).json({
        success: false,
        error: 'Description is required.',
        code: 'VALIDATION_ERROR',
      });
    }

    const safeCategory = VALID_CATEGORIES.has(category) ? category : 'other';
    const safePriority = VALID_PRIORITIES.has(priority) ? priority : 'medium';
    const safePlatform = VALID_PLATFORMS.has(platformRaw) ? platformRaw : 'web';

    const userId = req.user.userId;
    const orgId = req.user.orgId || null;

    // Resolve optional vehicle context safely within user's org (unless support)
    let vehicleId =
      vehicleIdRaw && UUID_RE.test(String(vehicleIdRaw).trim())
        ? String(vehicleIdRaw).trim()
        : null;
    let imei = imeiRaw ? String(imeiRaw).trim() : null;
    let vehicleNumber = vehicleNumberRaw ? String(vehicleNumberRaw).trim() : null;

    if (vehicleId) {
      const vParams = isSupportRole(req.user.role)
        ? [vehicleId]
        : [vehicleId, orgId];
      const vQuery = isSupportRole(req.user.role)
        ? `SELECT id, imei, COALESCE(NULLIF(plate, ''), name) AS vehicle_number FROM vehicles WHERE id = $1`
        : `SELECT id, imei, COALESCE(NULLIF(plate, ''), name) AS vehicle_number FROM vehicles WHERE id = $1 AND org_id = $2`;
      const vRes = await db.query(vQuery, vParams);
      if (vRes.rows.length > 0) {
        vehicleId = vRes.rows[0].id;
        imei = imei || vRes.rows[0].imei;
        vehicleNumber = vehicleNumber || vRes.rows[0].vehicle_number;
      } else {
        vehicleId = null;
      }
    }

    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');

      const ticketNumber = await generateTicketNumber(client);
      const { rows } = await client.query(
        `INSERT INTO support_tickets
          (ticket_number, user_id, org_id, vehicle_id, imei, vehicle_number,
           category, priority, status, subject, description, source_platform)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'open', $9, $10, $11)
         RETURNING *`,
        [
          ticketNumber,
          userId,
          orgId,
          vehicleId,
          imei,
          vehicleNumber,
          safeCategory,
          safePriority,
          subject.trim().slice(0, 255),
          description.trim(),
          safePlatform,
        ]
      );

      const ticket = rows[0];
      const attachments = await saveAttachments(client, ticket.id, null, userId, files);

      await client.query('COMMIT');

      // Non-blocking instant notification to support team (Socket.io + Email)
      (async () => {
        try {
          await ticketSlaMonitor.emitToSupport(
            'ticket:new',
            {
              type: 'new_ticket',
              ticketId: ticket.id,
              ticketNumber: ticket.ticket_number,
              subject: ticket.subject,
              priority: ticket.priority,
              slaDueAt: ticket.sla_due_at,
              message: `New ${ticket.priority} ticket ${ticket.ticket_number}: ${ticket.subject}`,
            },
            orgId
          );
          const emails = await ticketSlaMonitor.getSupportEmails(orgId);
          await EmailService.sendSupportTicketAlert({
            toEmails: emails,
            subject: `[New Ticket] ${ticket.ticket_number}: ${ticket.subject}`,
            title: `New Support Ticket — ${ticket.ticket_number}`,
            bodyLines: [
              `<strong>Category:</strong> ${ticket.category}`,
              `<strong>Priority:</strong> ${ticket.priority.toUpperCase()}`,
              `<strong>Subject:</strong> ${ticket.subject}`,
              ...(vehicleNumber ? [`<strong>Vehicle:</strong> ${vehicleNumber} (${imei || ''})`] : []),
              `<strong>24h SLA Due:</strong> ${new Date(ticket.sla_due_at).toLocaleString()}`,
            ],
          });
          await ticketSlaMonitor.sendSupportWhatsAppAlert(
            `🎫 New FuelTracks Ticket ${ticket.ticket_number} (${ticket.priority.toUpperCase()})\nSubject: ${ticket.subject}${vehicleNumber ? `\nVehicle: ${vehicleNumber}` : ''}\n24h SLA Due: ${new Date(ticket.sla_due_at).toLocaleString()}`,
            orgId
          );
        } catch (_) {}
      })();

      return res.status(201).json({
        success: true,
        ticket: { ...ticket, attachments },
      });
    } catch (err) {
      await client.query('ROLLBACK');
      cleanupFiles(files);
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    cleanupFiles(files);
    console.error('[TICKETS] createTicket error:', err);
    return res.status(500).json({
      success: false,
      error: 'Failed to create support ticket.',
    });
  }
}

/**
 * GET /api/tickets
 * Customers see their org/own tickets; Support roles see all tickets.
 */
async function listTickets(req, res) {
  try {
    await ensureTicketTables();
    const {
      status,
      priority,
      category,
      search,
      assigned_to: assignedTo,
      limit = 50,
      offset = 0,
    } = req.query;

    const support = isSupportRole(req.user.role);
    const conditions = [];
    const params = [];

    if (isGlobalSupport(req.user.role)) {
      // Global access
    } else if (req.user.role === 'dealer') {
      params.push(req.user.orgId);
      conditions.push(`(t.org_id = $${params.length} OR o.parent_id = $${params.length})`);
    } else {
      if (req.user.orgId) {
        params.push(req.user.orgId);
        conditions.push(`t.org_id = $${params.length}`);
      } else {
        params.push(req.user.userId);
        conditions.push(`t.user_id = $${params.length}`);
      }
    }

    if (status && status !== 'all' && VALID_STATUSES.has(status)) {
      params.push(status);
      conditions.push(`t.status = $${params.length}`);
    }

    if (priority && priority !== 'all' && VALID_PRIORITIES.has(priority)) {
      params.push(priority);
      conditions.push(`t.priority = $${params.length}`);
    }

    if (category && category !== 'all' && VALID_CATEGORIES.has(category)) {
      params.push(category);
      conditions.push(`t.category = $${params.length}`);
    }

    if (support && assignedTo) {
      if (assignedTo === 'unassigned') {
        conditions.push(`t.assigned_to IS NULL`);
      } else if (UUID_RE.test(String(assignedTo).trim())) {
        params.push(String(assignedTo).trim());
        conditions.push(`t.assigned_to = $${params.length}`);
      }
    }

    if (search && search.trim()) {
      params.push(`%${search.trim()}%`);
      const idx = params.length;
      conditions.push(
        `(t.ticket_number ILIKE $${idx} OR t.subject ILIKE $${idx} OR t.vehicle_number ILIKE $${idx} OR t.imei ILIKE $${idx} OR o.name ILIKE $${idx} OR u.name ILIKE $${idx})`
      );
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const safeLimit = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200);
    const safeOffset = Math.max(parseInt(offset, 10) || 0, 0);

    const listParams = [...params, safeLimit, safeOffset];

    const query = `
      SELECT
        t.*,
        u.name AS customer_name,
        u.email AS customer_email,
        u.phone AS customer_phone,
        o.name AS org_name,
        COALESCE(NULLIF(t.assigned_to_name, ''), a.name) AS assigned_to_name,
        (SELECT COUNT(*)::int FROM support_ticket_attachments att WHERE att.ticket_id = t.id) AS attachment_count,
        (SELECT COUNT(*)::int FROM support_ticket_messages msg WHERE msg.ticket_id = t.id ${support ? '' : 'AND msg.is_internal = FALSE'}) AS message_count
      FROM support_tickets t
      LEFT JOIN users u ON u.id = t.user_id
      LEFT JOIN organizations o ON o.id = t.org_id
      LEFT JOIN users a ON a.id = t.assigned_to
      ${whereClause}
      ORDER BY t.updated_at DESC, t.created_at DESC
      LIMIT $${listParams.length - 1} OFFSET $${listParams.length}
    `;

    // Summary counts scoped by customer/dealer/global visibility
    let summaryWhere = '';
    const summaryParams = [];
    if (isGlobalSupport(req.user.role)) {
      summaryWhere = '';
    } else if (req.user.role === 'dealer') {
      summaryParams.push(req.user.orgId);
      summaryWhere = `LEFT JOIN organizations o ON o.id = support_tickets.org_id WHERE (support_tickets.org_id = $1 OR o.parent_id = $1)`;
    } else {
      summaryParams.push(req.user.orgId || req.user.userId);
      summaryWhere = req.user.orgId
        ? 'WHERE support_tickets.org_id = $1'
        : 'WHERE support_tickets.user_id = $1';
    }
    const summaryQuery = `
      SELECT
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE status = 'open')::int AS open,
        COUNT(*) FILTER (WHERE status = 'in_progress')::int AS in_progress,
        COUNT(*) FILTER (WHERE status = 'waiting_on_customer')::int AS waiting_on_customer,
        COUNT(*) FILTER (WHERE status = 'resolved')::int AS resolved,
        COUNT(*) FILTER (WHERE status = 'closed')::int AS closed
      FROM support_tickets
      ${summaryWhere}
    `;

    const [listRes, summaryRes] = await Promise.all([
      db.query(query, listParams),
      db.query(summaryQuery, summaryParams),
    ]);

    return res.json({
      success: true,
      tickets: listRes.rows,
      summary: summaryRes.rows[0] || {},
    });
  } catch (err) {
    console.error('[TICKETS] listTickets error:', err);
    return res.status(500).json({
      success: false,
      error: 'Failed to load support tickets.',
    });
  }
}

/**
 * GET /api/tickets/:id
 * Full ticket details + attachments + conversation thread.
 */
async function getTicketById(req, res) {
  try {
    await ensureTicketTables();
    const ticketId = parseInt(req.params.id, 10);
    if (Number.isNaN(ticketId)) {
      return res.status(400).json({ success: false, error: 'Invalid ticket ID.' });
    }

    const { rows: existingRows } = await db.query(
      `SELECT * FROM support_tickets WHERE id = $1`,
      [ticketId]
    );
    if (existingRows.length === 0) {
      return res.status(404).json({ success: false, error: 'Ticket not found.' });
    }
    if (!(await canAccessTicket(req.user, existingRows[0]))) {
      return res.status(403).json({ success: false, error: 'Access denied.' });
    }

    const support = isSupportRole(req.user.role);

    const { rows } = await db.query(
      `SELECT
        t.*,
        u.name AS customer_name,
        u.email AS customer_email,
        u.phone AS customer_phone,
        o.name AS org_name,
        COALESCE(NULLIF(t.assigned_to_name, ''), a.name) AS assigned_to_name,
        a.email AS assigned_to_email
       FROM support_tickets t
       LEFT JOIN users u ON u.id = t.user_id
       LEFT JOIN organizations o ON o.id = t.org_id
       LEFT JOIN users a ON a.id = t.assigned_to
       WHERE t.id = $1`,
      [ticketId]
    );

    if (rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Ticket not found.' });
    }

    const ticket = rows[0];

    if (!(await canAccessTicket(req.user, ticket))) {
      return res.status(403).json({ success: false, error: 'Access denied.' });
    }

    const [messagesRes, attachmentsRes] = await Promise.all([
      db.query(
        `SELECT m.*
         FROM support_ticket_messages m
         WHERE m.ticket_id = $1 ${support ? '' : 'AND m.is_internal = FALSE'}
         ORDER BY m.created_at ASC`,
        [ticketId]
      ),
      db.query(
        `SELECT *
         FROM support_ticket_attachments
         WHERE ticket_id = $1
         ORDER BY created_at ASC`,
        [ticketId]
      ),
    ]);

    return res.json({
      success: true,
      ticket,
      messages: messagesRes.rows,
      attachments: attachmentsRes.rows,
    });
  } catch (err) {
    console.error('[TICKETS] getTicketById error:', err);
    return res.status(500).json({
      success: false,
      error: 'Failed to load ticket details.',
    });
  }
}

/**
 * POST /api/tickets/:id/messages
 * Add a reply (or internal note for support roles) with optional image/video attachments.
 */
async function addTicketMessage(req, res) {
  const files = req.files || [];
  try {
    await ensureTicketTables();
    const ticketId = parseInt(req.params.id, 10);
    if (Number.isNaN(ticketId)) {
      cleanupFiles(files);
      return res.status(400).json({ success: false, error: 'Invalid ticket ID.' });
    }

    const { message, is_internal: isInternalRaw } = req.body;
    if ((!message || !message.trim()) && files.length === 0) {
      cleanupFiles(files);
      return res.status(400).json({
        success: false,
        error: 'Message text or attachment is required.',
      });
    }

    const support = isSupportRole(req.user.role);
    const isInternal = support && (isInternalRaw === true || isInternalRaw === 'true');

    const { rows: ticketRows } = await db.query(
      `SELECT * FROM support_tickets WHERE id = $1`,
      [ticketId]
    );
    if (ticketRows.length === 0) {
      cleanupFiles(files);
      return res.status(404).json({ success: false, error: 'Ticket not found.' });
    }

    const ticket = ticketRows[0];
    if (!(await canAccessTicket(req.user, ticket))) {
      cleanupFiles(files);
      return res.status(403).json({ success: false, error: 'Access denied.' });
    }
    if (!support && ticket.status === 'closed') {
      cleanupFiles(files);
      return res.status(400).json({
        success: false,
        error: 'This ticket is closed. Please raise a new ticket or ask support to reopen it.',
        code: 'TICKET_CLOSED',
      });
    }

    // Resolve sender display name from DB if not in JWT
    let senderName = req.user.name;
    if (!senderName) {
      const uRes = await db.query(`SELECT name FROM users WHERE id = $1`, [req.user.userId]);
      senderName = uRes.rows[0]?.name || req.user.role;
    }

    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');

      const { rows: msgRows } = await client.query(
        `INSERT INTO support_ticket_messages
          (ticket_id, sender_id, sender_role, sender_name, message, is_internal)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [
          ticketId,
          req.user.userId,
          req.user.role,
          senderName,
          (message || '').trim() || '(Attachment)',
          isInternal,
        ]
      );

      const createdMsg = msgRows[0];
      const attachments = await saveAttachments(
        client,
        ticketId,
        createdMsg.id,
        req.user.userId,
        files
      );

      // Update ticket updated_at (and reopen if customer replies to waiting_on_customer)
      let nextStatus = ticket.status;
      if (!support && ticket.status === 'waiting_on_customer') {
        nextStatus = 'in_progress';
      }

      await client.query(
        `UPDATE support_tickets SET status = $1, updated_at = NOW() WHERE id = $2`,
        [nextStatus, ticketId]
      );

      await client.query('COMMIT');

      // Non-blocking FCM push to customer when support posts a public reply
      if (support && !isInternal && ticket.user_id) {
        notifyCustomerPush(ticket.user_id, {
          title: `Support Reply: ${ticket.ticket_number}`,
          body: (createdMsg.message || 'New attachment from support').slice(0, 140),
          ticketId: ticket.id,
          ticketNumber: ticket.ticket_number,
        });
      }

      return res.status(201).json({
        success: true,
        message: { ...createdMsg, attachments },
        ticket_status: nextStatus,
      });
    } catch (err) {
      await client.query('ROLLBACK');
      cleanupFiles(files);
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    cleanupFiles(files);
    console.error('[TICKETS] addTicketMessage error:', err);
    return res.status(500).json({
      success: false,
      error: 'Failed to post reply.',
    });
  }
}

/**
 * PATCH /api/tickets/:id
 * Support roles update status, priority, or assigned_to.
 */
async function updateTicket(req, res) {
  try {
    await ensureTicketTables();
    if (!isSupportRole(req.user.role)) {
      return res.status(403).json({
        success: false,
        error: 'Only support team members can update ticket status or assignment.',
      });
    }

    const ticketId = parseInt(req.params.id, 10);
    if (Number.isNaN(ticketId)) {
      return res.status(400).json({ success: false, error: 'Invalid ticket ID.' });
    }

    const { rows: existingRows } = await db.query(
      `SELECT * FROM support_tickets WHERE id = $1`,
      [ticketId]
    );
    if (existingRows.length === 0) {
      return res.status(404).json({ success: false, error: 'Ticket not found.' });
    }
    if (!(await canAccessTicket(req.user, existingRows[0]))) {
      return res.status(403).json({ success: false, error: 'Access denied.' });
    }

    const { status, priority, assigned_to: assignedTo, assigned_to_name: assignedToName } = req.body;
    const updates = [];
    const params = [];

    if (status !== undefined) {
      if (!VALID_STATUSES.has(status)) {
        return res.status(400).json({ success: false, error: 'Invalid ticket status.' });
      }
      params.push(status);
      updates.push(`status = $${params.length}`);
      if (status === 'resolved' || status === 'closed') {
        updates.push(`resolved_at = COALESCE(resolved_at, NOW())`);
      } else {
        updates.push(`resolved_at = NULL`);
      }
    }

    if (priority !== undefined) {
      if (!VALID_PRIORITIES.has(priority)) {
        return res.status(400).json({ success: false, error: 'Invalid ticket priority.' });
      }
      params.push(priority);
      updates.push(`priority = $${params.length}`);
    }

    if (assignedToName !== undefined) {
      const cleanName = assignedToName ? String(assignedToName).trim().slice(0, 255) : '';
      if (cleanName) {
        updates.push(`assigned_to = NULL`);
        params.push(cleanName);
        updates.push(`assigned_to_name = $${params.length}`);
      } else {
        updates.push(`assigned_to_name = NULL`);
      }
    } else if (assignedTo !== undefined) {
      if (assignedTo === null || assignedTo === '') {
        updates.push(`assigned_to = NULL`);
        updates.push(`assigned_to_name = NULL`);
      } else {
        const assigneeId = String(assignedTo).trim();
        if (!UUID_RE.test(assigneeId)) {
          return res.status(400).json({ success: false, error: 'Invalid assignee ID.' });
        }
        params.push(assigneeId);
        updates.push(`assigned_to = $${params.length}`);
        updates.push(`assigned_to_name = NULL`);
      }
    }

    if (updates.length === 0) {
      return res.status(400).json({ success: false, error: 'No valid fields to update.' });
    }

    updates.push(`updated_at = NOW()`);
    params.push(ticketId);

    const { rows } = await db.query(
      `UPDATE support_tickets SET ${updates.join(', ')} WHERE id = $${params.length} RETURNING *`,
      params
    );

    if (rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Ticket not found.' });
    }

    const updatedTicket = rows[0];
    if (
      status !== undefined &&
      updatedTicket.user_id &&
      (status === 'resolved' || status === 'waiting_on_customer' || status === 'in_progress')
    ) {
      notifyCustomerPush(updatedTicket.user_id, {
        title: `Ticket ${updatedTicket.ticket_number} Updated`,
        body: `Status changed to ${status.replace(/_/g, ' ')}: ${updatedTicket.subject}`,
        ticketId: updatedTicket.id,
        ticketNumber: updatedTicket.ticket_number,
      });
    }

    return res.json({ success: true, ticket: updatedTicket });
  } catch (err) {
    console.error('[TICKETS] updateTicket error:', err);
    return res.status(500).json({
      success: false,
      error: 'Failed to update ticket.',
    });
  }
}

/**
 * GET /api/tickets/support-agents
 * List support/admin users for ticket assignment dropdown.
 */
async function listSupportAgents(req, res) {
  try {
    await ensureTicketTables();
    if (!isSupportRole(req.user.role)) {
      return res.status(403).json({ success: false, error: 'Access denied.' });
    }

    const { rows } = isGlobalSupport(req.user.role)
      ? await db.query(
          `SELECT id, name, email, role
           FROM users
           WHERE role IN ('superadmin', 'dealer', 'support')
           ORDER BY name ASC`
        )
      : await db.query(
          `SELECT id, name, email, role
           FROM users
           WHERE org_id = $1 AND role IN ('dealer', 'support')
           ORDER BY name ASC`,
          [req.user.orgId]
        );

    return res.json({ success: true, agents: rows });
  } catch (err) {
    console.error('[TICKETS] listSupportAgents error:', err);
    return res.status(500).json({
      success: false,
      error: 'Failed to load support agents.',
    });
  }
}

/**
 * GET /api/tickets/:id/attachments/:attachmentId
 * Authenticated file streaming for ticket images/videos.
 */
async function getAttachment(req, res) {
  try {
    await ensureTicketTables();
    const ticketId = parseInt(req.params.id, 10);
    const attachmentId = parseInt(req.params.attachmentId, 10);
    if (Number.isNaN(ticketId) || Number.isNaN(attachmentId)) {
      return res.status(400).json({ success: false, error: 'Invalid ID.' });
    }

    const { rows } = await db.query(
      `SELECT a.*, t.org_id, t.user_id
       FROM support_ticket_attachments a
       JOIN support_tickets t ON t.id = a.ticket_id
       WHERE a.id = $1 AND a.ticket_id = $2`,
      [attachmentId, ticketId]
    );
    if (rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Attachment not found.' });
    }

    const att = rows[0];
    if (!(await canAccessTicket(req.user, att))) {
      return res.status(403).json({ success: false, error: 'Access denied.' });
    }

    const filename = path.basename(att.storage_path || '');
    let fullPath = path.join(UPLOAD_DIR, filename);
    if (!fs.existsSync(fullPath)) {
      // Fallback for any earlier files saved under uploads/tickets/
      fullPath = path.join(__dirname, '..', 'uploads', 'tickets', filename);
    }
    if (!fs.existsSync(fullPath)) {
      return res.status(404).json({ success: false, error: 'File missing on disk.' });
    }

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', att.mime_type || 'application/octet-stream');
    return res.sendFile(fullPath);
  } catch (err) {
    console.error('[TICKETS] getAttachment error:', err);
    return res.status(500).json({ success: false, error: 'Failed to load attachment.' });
  }
}

async function listAlertContacts(req, res) {
  try {
    await ensureTicketTables();
    if (!isSupportRole(req.user.role)) {
      return res.status(403).json({ success: false, error: 'Access denied.' });
    }
    const { rows } = isGlobalSupport(req.user.role)
      ? await db.query(
          `SELECT * FROM support_alert_contacts WHERE org_id IS NULL ORDER BY created_at DESC`
        )
      : await db.query(
          `SELECT * FROM support_alert_contacts WHERE org_id = $1 ORDER BY created_at DESC`,
          [req.user.orgId]
        );
    return res.json({ success: true, contacts: rows });
  } catch (err) {
    console.error('[TICKETS] listAlertContacts error:', err);
    return res.status(500).json({ success: false, error: 'Failed to load alert contacts.' });
  }
}

async function createAlertContact(req, res) {
  try {
    await ensureTicketTables();
    if (!isSupportRole(req.user.role)) {
      return res.status(403).json({ success: false, error: 'Access denied.' });
    }
    const name = (req.body.name || '').trim();
    const phone = (req.body.phone || '').trim() || null;
    const email = (req.body.email || '').trim() || null;

    if (!name) {
      return res.status(400).json({ success: false, error: 'Name is required.' });
    }
    if (!phone && !email) {
      return res.status(400).json({
        success: false,
        error: 'Please provide at least a phone number or email.',
      });
    }

    const orgId = isGlobalSupport(req.user.role) ? null : req.user.orgId;
    const { rows } = await db.query(
      `INSERT INTO support_alert_contacts (org_id, name, phone, email)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [orgId, name.slice(0, 100), phone ? phone.slice(0, 30) : null, email ? email.slice(0, 150) : null]
    );
    return res.status(201).json({ success: true, contact: rows[0] });
  } catch (err) {
    console.error('[TICKETS] createAlertContact error:', err);
    return res.status(500).json({ success: false, error: 'Failed to save contact.' });
  }
}

async function toggleAlertContact(req, res) {
  try {
    await ensureTicketTables();
    if (!isSupportRole(req.user.role)) {
      return res.status(403).json({ success: false, error: 'Access denied.' });
    }
    const contactId = parseInt(req.params.contactId, 10);
    if (Number.isNaN(contactId)) {
      return res.status(400).json({ success: false, error: 'Invalid contact ID.' });
    }
    const isActive = req.body.is_active !== false;
    const { rows } = isGlobalSupport(req.user.role)
      ? await db.query(
          `UPDATE support_alert_contacts SET is_active = $1 WHERE id = $2 AND org_id IS NULL RETURNING *`,
          [isActive, contactId]
        )
      : await db.query(
          `UPDATE support_alert_contacts SET is_active = $1 WHERE id = $2 AND org_id = $3 RETURNING *`,
          [isActive, contactId, req.user.orgId]
        );
    if (rows.length === 0) {
      return res.status(404).json({ success: false, error: 'Contact not found.' });
    }
    return res.json({ success: true, contact: rows[0] });
  } catch (err) {
    console.error('[TICKETS] toggleAlertContact error:', err);
    return res.status(500).json({ success: false, error: 'Failed to update contact.' });
  }
}

async function deleteAlertContact(req, res) {
  try {
    await ensureTicketTables();
    if (!isSupportRole(req.user.role)) {
      return res.status(403).json({ success: false, error: 'Access denied.' });
    }
    const contactId = parseInt(req.params.contactId, 10);
    if (Number.isNaN(contactId)) {
      return res.status(400).json({ success: false, error: 'Invalid contact ID.' });
    }
    const { rowCount } = isGlobalSupport(req.user.role)
      ? await db.query(
          `DELETE FROM support_alert_contacts WHERE id = $1 AND org_id IS NULL`,
          [contactId]
        )
      : await db.query(
          `DELETE FROM support_alert_contacts WHERE id = $1 AND org_id = $2`,
          [contactId, req.user.orgId]
        );
    if (rowCount === 0) {
      return res.status(404).json({ success: false, error: 'Contact not found.' });
    }
    return res.json({ success: true });
  } catch (err) {
    console.error('[TICKETS] deleteAlertContact error:', err);
    return res.status(500).json({ success: false, error: 'Failed to delete contact.' });
  }
}

async function createBotTicket(req, res) {
  try {
    const secret = req.headers['x-bot-secret'] || req.query.secret;
    const expectedSecret = env.WHATSAPP_APP_SECRET;
    if (!expectedSecret) {
      return res.status(503).json({ success: false, error: 'Bot authentication is not configured' });
    }
    if (!secret || secret !== expectedSecret) {
      return res.status(401).json({ success: false, error: 'Unauthorized bot access' });
    }

    await ensureTicketTables();
    const {
      phone,
      subject,
      description,
      category = 'other',
      priority = 'medium',
      vehicle_number: vehicleNumberRaw,
    } = req.body || {};

    if (!phone || !subject || !String(subject).trim() || !description || !String(description).trim()) {
      return res.status(400).json({
        success: false,
        error: 'phone, subject, and description are required.',
      });
    }

    const cleanDigits = String(phone).replace(/\D/g, '');
    const last10 = cleanDigits.slice(-10);
    if (last10.length < 10) {
      return res.status(400).json({ success: false, error: 'Valid phone number is required.' });
    }

    const uRes = await db.query(
      `SELECT id, name, org_id FROM users
       WHERE regexp_replace(COALESCE(phone, ''), '\\D', '', 'g') LIKE $1
       LIMIT 1`,
      [`%${last10}`]
    );
    if (uRes.rows.length === 0) {
      return res.status(404).json({
        success: false,
        error: 'No FuelTracks account found for this phone number.',
      });
    }

    const user = uRes.rows[0];
    const userId = user.id;
    const orgId = user.org_id || null;
    const safeCategory = VALID_CATEGORIES.has(category) ? category : 'other';
    const safePriority = VALID_PRIORITIES.has(priority) ? priority : 'medium';

    let vehicleId = null;
    let imei = null;
    let vehicleNumber = vehicleNumberRaw ? String(vehicleNumberRaw).trim() : null;

    if (vehicleNumber && orgId) {
      const cleanPlate = vehicleNumber.replace(/\s+/g, '').toUpperCase();
      const vRes = await db.query(
        `SELECT id, imei, COALESCE(NULLIF(plate, ''), name) AS vehicle_number
         FROM vehicles
         WHERE org_id = $1
           AND (UPPER(REPLACE(COALESCE(plate, ''), ' ', '')) = $2 OR UPPER(COALESCE(name, '')) LIKE $3)
         LIMIT 1`,
        [orgId, cleanPlate, `%${cleanPlate}%`]
      );
      if (vRes.rows.length > 0) {
        vehicleId = vRes.rows[0].id;
        imei = vRes.rows[0].imei;
        vehicleNumber = vRes.rows[0].vehicle_number || vehicleNumber;
      }
    }

    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      const ticketNumber = await generateTicketNumber(client);
      const { rows } = await client.query(
        `INSERT INTO support_tickets
          (ticket_number, user_id, org_id, vehicle_id, imei, vehicle_number,
           category, priority, status, subject, description, source_platform)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'open', $9, $10, 'web')
         RETURNING *`,
        [
          ticketNumber,
          userId,
          orgId,
          vehicleId,
          imei,
          vehicleNumber,
          safeCategory,
          safePriority,
          String(subject).trim().slice(0, 255),
          `[WhatsApp AI Bot]\n${String(description).trim()}`,
        ]
      );
      const ticket = rows[0];
      await client.query('COMMIT');

      (async () => {
        try {
          await ticketSlaMonitor.emitToSupport(
            'ticket:new',
            {
              type: 'new_ticket',
              ticketId: ticket.id,
              ticketNumber: ticket.ticket_number,
              subject: ticket.subject,
              priority: ticket.priority,
              slaDueAt: ticket.sla_due_at,
              message: `New WhatsApp ${ticket.priority} ticket ${ticket.ticket_number}: ${ticket.subject}`,
            },
            orgId
          );
          const emails = await ticketSlaMonitor.getSupportEmails(orgId);
          await EmailService.sendSupportTicketAlert({
            toEmails: emails,
            subject: `[WhatsApp Ticket] ${ticket.ticket_number}: ${ticket.subject}`,
            title: `New Support Ticket — ${ticket.ticket_number}`,
            bodyLines: [
              `<strong>Source:</strong> WhatsApp AI Bot (${phone})`,
              `<strong>Category:</strong> ${ticket.category}`,
              `<strong>Priority:</strong> ${ticket.priority.toUpperCase()}`,
              `<strong>Subject:</strong> ${ticket.subject}`,
              ...(vehicleNumber ? [`<strong>Vehicle:</strong> ${vehicleNumber} (${imei || ''})`] : []),
              `<strong>24h SLA Due:</strong> ${new Date(ticket.sla_due_at).toLocaleString()}`,
            ],
          });
          await ticketSlaMonitor.sendSupportWhatsAppAlert(
            `🎫 New WhatsApp Ticket ${ticket.ticket_number} (${ticket.priority.toUpperCase()})\nSubject: ${ticket.subject}${vehicleNumber ? `\nVehicle: ${vehicleNumber}` : ''}`,
            orgId
          );
        } catch (_) {}
      })();

      return res.status(201).json({
        success: true,
        ticket: {
          id: ticket.id,
          ticket_number: ticket.ticket_number,
          subject: ticket.subject,
          category: ticket.category,
          priority: ticket.priority,
          status: ticket.status,
          vehicle_number: ticket.vehicle_number,
          sla_due_at: ticket.sla_due_at,
        },
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    console.error('[TICKETS] createBotTicket error:', err);
    return res.status(500).json({ success: false, error: 'Failed to create support ticket.' });
  }
}

module.exports = {
  createTicket,
  createBotTicket,
  listTickets,
  getTicketById,
  addTicketMessage,
  updateTicket,
  listSupportAgents,
  getAttachment,
  listAlertContacts,
  createAlertContact,
  toggleAlertContact,
  deleteAlertContact,
};
