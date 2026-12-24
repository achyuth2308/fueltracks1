// ============================================================
// PARTY LEDGER & PAYMENTS CONTROLLER
// Multi-tenant (org_id scoped) with AuditService logging
// ============================================================

const model = require('../models/partyLedgerModel');
const db = require('../config/db');
const AuditService = require('../services/auditService');

async function resolveOrgId(req) {
  const userOrgId = req.user?.orgId || req.user?.organization_id || req.user?.org_id || null;
  const requestedOrgId = req.query?.organization_id || req.body?.organization_id || null;

  if (req.user?.role === 'superadmin') {
    return requestedOrgId || userOrgId;
  }

  if (req.user?.role === 'dealer') {
    if (!requestedOrgId || requestedOrgId === userOrgId) {
      return userOrgId;
    }
    const check = await db.query(
      'SELECT id FROM organizations WHERE id = $1 AND (id = $2 OR parent_id = $2) LIMIT 1',
      [requestedOrgId, userOrgId]
    );
    if (check.rows.length === 0) {
      throw makeError('Access denied for this organization', 403, 'FORBIDDEN');
    }
    return requestedOrgId;
  }

  return userOrgId;
}

function getUserId(req) {
  return req.user?.userId || req.user?.id || null;
}

function makeError(message, status = 400, code = 'BAD_REQUEST') {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

async function logAudit(req, { entityType, entityId, entityName, action, oldData = null, newData = null, orgId }) {
  try {
    await AuditService.log({
      auditType: 'party_ledger',
      entityType,
      entityId,
      entityName,
      action,
      oldData,
      newData,
      performedById: getUserId(req),
      performedByRole: req.user?.role || 'customer',
      orgId,
      ipAddress: AuditService.getIp(req),
      userAgent: AuditService.getUserAgent(req),
    });
  } catch (auditErr) {
    console.error('[partyLedger] Audit log failed:', auditErr.message);
  }
}

async function getDashboard(req, res, next) {
  try {
    const orgId = await resolveOrgId(req);
    if (!orgId) return next(makeError('Organization context is required', 400, 'ORG_REQUIRED'));
    const data = await model.getDashboard(orgId);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function getSettings(req, res, next) {
  try {
    const orgId = await resolveOrgId(req);
    if (!orgId) return next(makeError('Organization context is required', 400, 'ORG_REQUIRED'));
    const data = await model.getSettings(orgId);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function updateSettings(req, res, next) {
  try {
    const orgId = await resolveOrgId(req);
    if (!orgId) return next(makeError('Organization context is required', 400, 'ORG_REQUIRED'));
    const prev = await model.getSettings(orgId);
    const data = await model.saveSettings(orgId, req.body || {});
    await logAudit(req, {
      entityType: 'LedgerSettings',
      entityId: data.id,
      entityName: data.company_name,
      action: 'UPDATED',
      oldData: prev,
      newData: data,
      orgId,
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function getParties(req, res, next) {
  try {
    const orgId = await resolveOrgId(req);
    if (!orgId) return next(makeError('Organization context is required', 400, 'ORG_REQUIRED'));
    const data = await model.listParties(orgId, {
      search: req.query.search || '',
      limit: req.query.limit,
      offset: req.query.offset,
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function createParty(req, res, next) {
  try {
    const orgId = await resolveOrgId(req);
    if (!orgId) return next(makeError('Organization context is required', 400, 'ORG_REQUIRED'));
    if (!req.body?.name || !String(req.body.name).trim()) {
      return next(makeError('Party name is required', 400, 'VALIDATION_ERROR'));
    }
    const created = await model.createParty(orgId, getUserId(req), req.body);
    await logAudit(req, {
      entityType: 'LedgerParty',
      entityId: created.id,
      entityName: `${created.party_code} - ${created.name}`,
      action: 'CREATED',
      newData: created,
      orgId,
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function updateParty(req, res, next) {
  try {
    const orgId = await resolveOrgId(req);
    if (!orgId) return next(makeError('Organization context is required', 400, 'ORG_REQUIRED'));
    const prev = await model.getPartyById(orgId, req.params.id);
    if (!prev) return next(makeError('Party not found', 404, 'NOT_FOUND'));
    const updated = await model.updateParty(orgId, req.params.id, req.body || {});
    await logAudit(req, {
      entityType: 'LedgerParty',
      entityId: updated.id,
      entityName: `${updated.party_code} - ${updated.name}`,
      action: 'UPDATED',
      oldData: prev,
      newData: updated,
      orgId,
    });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
}

async function deleteParty(req, res, next) {
  try {
    const orgId = await resolveOrgId(req);
    if (!orgId) return next(makeError('Organization context is required', 400, 'ORG_REQUIRED'));
    const deleted = await model.deleteParty(orgId, req.params.id);
    if (!deleted) return next(makeError('Party not found', 404, 'NOT_FOUND'));
    await logAudit(req, {
      entityType: 'LedgerParty',
      entityId: deleted.id,
      entityName: `${deleted.party_code} - ${deleted.name}`,
      action: 'DELETED',
      oldData: deleted,
      orgId,
    });
    res.json({ success: true, data: deleted });
  } catch (err) {
    next(err);
  }
}

async function getBills(req, res, next) {
  try {
    const orgId = await resolveOrgId(req);
    if (!orgId) return next(makeError('Organization context is required', 400, 'ORG_REQUIRED'));
    const data = await model.listBills(orgId, {
      partyId: req.query.party_id || null,
      status: req.query.status || '',
      search: req.query.search || '',
      limit: req.query.limit,
      offset: req.query.offset,
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function createBill(req, res, next) {
  try {
    const orgId = await resolveOrgId(req);
    if (!orgId) return next(makeError('Organization context is required', 400, 'ORG_REQUIRED'));
    if (!req.body?.party_id || !req.body?.bill_date) {
      return next(makeError('party_id and bill_date are required', 400, 'VALIDATION_ERROR'));
    }
    const created = await model.createBill(orgId, getUserId(req), req.body);
    await logAudit(req, {
      entityType: 'LedgerBill',
      entityId: created.id,
      entityName: created.bill_no,
      action: 'CREATED',
      newData: created,
      orgId,
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function updateBill(req, res, next) {
  try {
    const orgId = await resolveOrgId(req);
    if (!orgId) return next(makeError('Organization context is required', 400, 'ORG_REQUIRED'));
    const prev = await model.getBillById(orgId, req.params.id);
    if (!prev) return next(makeError('Bill not found', 404, 'NOT_FOUND'));
    const updated = await model.updateBill(orgId, req.params.id, req.body || {});
    await logAudit(req, {
      entityType: 'LedgerBill',
      entityId: updated.id,
      entityName: updated.bill_no,
      action: 'UPDATED',
      oldData: prev,
      newData: updated,
      orgId,
    });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
}

async function deleteBill(req, res, next) {
  try {
    const orgId = await resolveOrgId(req);
    if (!orgId) return next(makeError('Organization context is required', 400, 'ORG_REQUIRED'));
    const deleted = await model.deleteBill(orgId, req.params.id);
    if (!deleted) return next(makeError('Bill not found', 404, 'NOT_FOUND'));
    await logAudit(req, {
      entityType: 'LedgerBill',
      entityId: deleted.id,
      entityName: deleted.bill_no,
      action: 'DELETED',
      oldData: deleted,
      orgId,
    });
    res.json({ success: true, data: deleted });
  } catch (err) {
    next(err);
  }
}

async function getReceipts(req, res, next) {
  try {
    const orgId = await resolveOrgId(req);
    if (!orgId) return next(makeError('Organization context is required', 400, 'ORG_REQUIRED'));
    const data = await model.listReceipts(orgId, {
      partyId: req.query.party_id || null,
      billId: req.query.bill_id || null,
      mode: req.query.mode || '',
      limit: req.query.limit,
      offset: req.query.offset,
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
}

async function createReceipt(req, res, next) {
  try {
    const orgId = await resolveOrgId(req);
    if (!orgId) return next(makeError('Organization context is required', 400, 'ORG_REQUIRED'));
    if (!req.body?.bill_id || !req.body?.receipt_date) {
      return next(makeError('bill_id and receipt_date are required', 400, 'VALIDATION_ERROR'));
    }
    const created = await model.createReceipt(orgId, getUserId(req), req.body);
    await logAudit(req, {
      entityType: 'LedgerReceipt',
      entityId: created.id,
      entityName: created.reference || `Receipt ${created.receipt_date}`,
      action: 'CREATED',
      newData: created,
      orgId,
    });
    res.status(201).json({ success: true, data: created });
  } catch (err) {
    next(err);
  }
}

async function updateReceipt(req, res, next) {
  try {
    const orgId = await resolveOrgId(req);
    if (!orgId) return next(makeError('Organization context is required', 400, 'ORG_REQUIRED'));
    const prev = await model.getReceiptById(orgId, req.params.id);
    if (!prev) return next(makeError('Receipt not found', 404, 'NOT_FOUND'));
    const updated = await model.updateReceipt(orgId, req.params.id, req.body || {});
    await logAudit(req, {
      entityType: 'LedgerReceipt',
      entityId: updated.id,
      entityName: updated.reference || `Receipt ${updated.receipt_date}`,
      action: 'UPDATED',
      oldData: prev,
      newData: updated,
      orgId,
    });
    res.json({ success: true, data: updated });
  } catch (err) {
    next(err);
  }
}

async function deleteReceipt(req, res, next) {
  try {
    const orgId = await resolveOrgId(req);
    if (!orgId) return next(makeError('Organization context is required', 400, 'ORG_REQUIRED'));
    const deleted = await model.deleteReceipt(orgId, req.params.id);
    if (!deleted) return next(makeError('Receipt not found', 404, 'NOT_FOUND'));
    await logAudit(req, {
      entityType: 'LedgerReceipt',
      entityId: deleted.id,
      entityName: deleted.id,
      action: 'DELETED',
      oldData: deleted,
      orgId,
    });
    res.json({ success: true, data: deleted });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getDashboard,
  getSettings,
  updateSettings,
  getParties,
  createParty,
  updateParty,
  deleteParty,
  getBills,
  createBill,
  updateBill,
  deleteBill,
  getReceipts,
  createReceipt,
  updateReceipt,
  deleteReceipt,
};
