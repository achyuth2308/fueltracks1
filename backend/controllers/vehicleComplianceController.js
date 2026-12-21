// ============================================================
// VEHICLE COMPLIANCE, TOOLKIT, TYRES, EXPENDITURES & P&L CONTROLLER
// ============================================================

const model = require('../models/vehicleComplianceModel');

function getOrgId(req) {
  return req.user?.orgId || req.user?.organization_id || req.user?.org_id || req.query.organization_id || null;
}

function getUserId(req) {
  return req.user?.userId || req.user?.id || null;
}

// ── Fleet Cost Dashboard & Settings & Lists ───────────────────
async function getDashboard(req, res) {
  try {
    const data = await model.getFleetCostDashboard({
      organizationId: getOrgId(req),
      vehicleId: req.query.vehicle_id || null,
    });
    res.json({ success: true, data });
  } catch (err) {
    console.error('[vehicleCompliance] getDashboard error:', err);
    res.status(500).json({ success: false, message: 'Failed to load fleet cost dashboard' });
  }
}

async function getSettings(req, res) {
  try {
    const data = await model.getToolkitSettings(getOrgId(req));
    res.json({ success: true, data });
  } catch (err) {
    console.error('[vehicleCompliance] getSettings error:', err);
    res.status(500).json({ success: false, message: 'Failed to load settings' });
  }
}

async function updateSettings(req, res) {
  try {
    const data = await model.saveToolkitSettings(getOrgId(req), req.body);
    res.json({ success: true, data });
  } catch (err) {
    console.error('[vehicleCompliance] updateSettings error:', err);
    res.status(400).json({ success: false, message: err.message || 'Failed to save settings' });
  }
}

async function getLists(req, res) {
  try {
    const data = await model.getToolkitLists(getOrgId(req));
    res.json({ success: true, data });
  } catch (err) {
    console.error('[vehicleCompliance] getLists error:', err);
    res.status(500).json({ success: false, message: 'Failed to load lists' });
  }
}

async function updateLists(req, res) {
  try {
    const data = await model.saveToolkitLists(getOrgId(req), req.body);
    res.json({ success: true, data });
  } catch (err) {
    console.error('[vehicleCompliance] updateLists error:', err);
    res.status(400).json({ success: false, message: err.message || 'Failed to save lists' });
  }
}

// ── Vehicles Master & Profile ─────────────────────────────────
async function getVehiclesSummary(req, res) {
  try {
    const rows = await model.listVehiclesSummary({
      organizationId: getOrgId(req),
      vehicleId: req.query.vehicle_id || null,
    });
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('[vehicleCompliance] getVehiclesSummary error:', err);
    res.status(500).json({ success: false, message: 'Failed to load vehicles summary' });
  }
}

async function saveVehicleProfile(req, res) {
  try {
    const { vehicleId } = req.params;
    if (!vehicleId) {
      return res.status(400).json({ success: false, message: 'vehicleId is required' });
    }
    const row = await model.upsertVehicleProfile(vehicleId, getOrgId(req), req.body);
    res.json({ success: true, data: row });
  } catch (err) {
    console.error('[vehicleCompliance] saveVehicleProfile error:', err);
    res.status(500).json({ success: false, message: 'Failed to save vehicle profile' });
  }
}

// ── Diesel Log ────────────────────────────────────────────────
async function getDieselLogs(req, res) {
  try {
    const rows = await model.listDieselLogs({
      organizationId: getOrgId(req),
      vehicleId: req.query.vehicle_id || null,
      fromDate: req.query.from_date || null,
      toDate: req.query.to_date || null,
    });
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('[vehicleCompliance] getDieselLogs error:', err);
    res.status(500).json({ success: false, message: 'Failed to load diesel logs' });
  }
}

async function addDieselLog(req, res) {
  try {
    const { vehicle_id, log_date, odometer, litres } = req.body;
    if (!vehicle_id || !log_date || odometer === undefined || litres === undefined) {
      return res.status(400).json({
        success: false,
        message: 'vehicle_id, log_date, odometer, and litres are required',
      });
    }
    const row = await model.createDieselLog({
      ...req.body,
      organization_id: getOrgId(req),
      created_by: getUserId(req),
    });
    res.status(201).json({ success: true, data: row });
  } catch (err) {
    console.error('[vehicleCompliance] addDieselLog error:', err);
    res.status(500).json({ success: false, message: 'Failed to create diesel log' });
  }
}

async function removeDieselLog(req, res) {
  try {
    const ok = await model.deleteDieselLog(req.params.id, getOrgId(req));
    if (!ok) return res.status(404).json({ success: false, message: 'Diesel log not found' });
    res.json({ success: true });
  } catch (err) {
    console.error('[vehicleCompliance] removeDieselLog error:', err);
    res.status(500).json({ success: false, message: 'Failed to delete diesel log' });
  }
}

// ── Service & Repairs ─────────────────────────────────────────
async function getServiceJobs(req, res) {
  try {
    const rows = await model.listServiceJobs({
      organizationId: getOrgId(req),
      vehicleId: req.query.vehicle_id || null,
      fromDate: req.query.from_date || null,
      toDate: req.query.to_date || null,
    });
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('[vehicleCompliance] getServiceJobs error:', err);
    res.status(500).json({ success: false, message: 'Failed to load service jobs' });
  }
}

async function addServiceJob(req, res) {
  try {
    const { vehicle_id, service_date, work_type } = req.body;
    if (!vehicle_id || !service_date || !work_type) {
      return res.status(400).json({
        success: false,
        message: 'vehicle_id, service_date, and work_type are required',
      });
    }
    const receiptUrl = req.file ? `/uploads/compliance/${req.file.filename}` : req.body.receipt_url || null;
    const row = await model.createServiceJob({
      ...req.body,
      organization_id: getOrgId(req),
      receipt_url: receiptUrl,
      created_by: getUserId(req),
    });
    res.status(201).json({ success: true, data: row });
  } catch (err) {
    console.error('[vehicleCompliance] addServiceJob error:', err);
    res.status(500).json({ success: false, message: 'Failed to create service job' });
  }
}

async function removeServiceJob(req, res) {
  try {
    const ok = await model.deleteServiceJob(req.params.id, getOrgId(req));
    if (!ok) return res.status(404).json({ success: false, message: 'Service job not found' });
    res.json({ success: true });
  } catch (err) {
    console.error('[vehicleCompliance] removeServiceJob error:', err);
    res.status(500).json({ success: false, message: 'Failed to delete service job' });
  }
}

// ── Documents ─────────────────────────────────────────────────
async function getDocuments(req, res) {
  try {
    const rows = await model.listDocuments({
      organizationId: getOrgId(req),
      vehicleId: req.query.vehicle_id || null,
      docType: req.query.doc_type || null,
    });
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('[vehicleCompliance] getDocuments error:', err);
    res.status(500).json({ success: false, message: 'Failed to load documents' });
  }
}

async function addDocument(req, res) {
  try {
    const { vehicle_id, doc_type, expiry_date, issue_date, valid_months } = req.body;
    if (!vehicle_id || !doc_type || (!expiry_date && !(issue_date && valid_months))) {
      return res.status(400).json({
        success: false,
        message: 'vehicle_id, doc_type, and expiry_date (or issue_date + valid_months) are required',
      });
    }
    const fileUrl = req.file ? `/uploads/compliance/${req.file.filename}` : req.body.file_url || null;
    const row = await model.createDocument({
      ...req.body,
      organization_id: getOrgId(req),
      file_url: fileUrl,
      created_by: getUserId(req),
    });
    res.status(201).json({ success: true, data: row });
  } catch (err) {
    console.error('[vehicleCompliance] addDocument error:', err);
    res.status(500).json({ success: false, message: 'Failed to create document' });
  }
}

async function removeDocument(req, res) {
  try {
    const ok = await model.deleteDocument(req.params.id, getOrgId(req));
    if (!ok) return res.status(404).json({ success: false, message: 'Document not found' });
    res.json({ success: true });
  } catch (err) {
    console.error('[vehicleCompliance] removeDocument error:', err);
    res.status(500).json({ success: false, message: 'Failed to delete document' });
  }
}

// ── Tyres ─────────────────────────────────────────────────────
async function getTyres(req, res) {
  try {
    const rows = await model.listTyres({
      organizationId: getOrgId(req),
      vehicleId: req.query.vehicle_id || null,
    });
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('[vehicleCompliance] getTyres error:', err);
    res.status(500).json({ success: false, message: 'Failed to load tyres' });
  }
}

async function addTyre(req, res) {
  try {
    const { vehicle_id, position, installed_date } = req.body;
    if (!vehicle_id || !position || !installed_date) {
      return res.status(400).json({ success: false, message: 'vehicle_id, position, and installed_date are required' });
    }
    const receiptUrl = req.file ? `/uploads/compliance/${req.file.filename}` : req.body.receipt_url || null;
    const row = await model.createTyre({
      ...req.body,
      organization_id: getOrgId(req),
      receipt_url: receiptUrl,
      created_by: getUserId(req),
    });
    res.status(201).json({ success: true, data: row });
  } catch (err) {
    console.error('[vehicleCompliance] addTyre error:', err);
    res.status(500).json({ success: false, message: 'Failed to create tyre record' });
  }
}

async function removeTyre(req, res) {
  try {
    const ok = await model.deleteTyre(req.params.id, getOrgId(req));
    if (!ok) return res.status(404).json({ success: false, message: 'Tyre record not found' });
    res.json({ success: true });
  } catch (err) {
    console.error('[vehicleCompliance] removeTyre error:', err);
    res.status(500).json({ success: false, message: 'Failed to delete tyre record' });
  }
}

// ── Expenditures ──────────────────────────────────────────────
async function getExpenditures(req, res) {
  try {
    const rows = await model.listExpenditures({
      organizationId: getOrgId(req),
      vehicleId: req.query.vehicle_id || null,
      fromDate: req.query.from_date || null,
      toDate: req.query.to_date || null,
    });
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('[vehicleCompliance] getExpenditures error:', err);
    res.status(500).json({ success: false, message: 'Failed to load expenditures' });
  }
}

async function addExpenditure(req, res) {
  try {
    const { vehicle_id, expense_date, category, amount } = req.body;
    if (!vehicle_id || !expense_date || !category || amount === undefined) {
      return res.status(400).json({ success: false, message: 'vehicle_id, expense_date, category, and amount are required' });
    }
    const receiptUrl = req.file ? `/uploads/compliance/${req.file.filename}` : req.body.receipt_url || null;
    const row = await model.createExpenditure({
      ...req.body,
      organization_id: getOrgId(req),
      receipt_url: receiptUrl,
      created_by: getUserId(req),
    });
    res.status(201).json({ success: true, data: row });
  } catch (err) {
    console.error('[vehicleCompliance] addExpenditure error:', err);
    res.status(500).json({ success: false, message: 'Failed to create expenditure' });
  }
}

async function removeExpenditure(req, res) {
  try {
    const ok = await model.deleteExpenditure(req.params.id, getOrgId(req));
    if (!ok) return res.status(404).json({ success: false, message: 'Expenditure not found' });
    res.json({ success: true });
  } catch (err) {
    console.error('[vehicleCompliance] removeExpenditure error:', err);
    res.status(500).json({ success: false, message: 'Failed to delete expenditure' });
  }
}

// ── Revenues ──────────────────────────────────────────────────
async function getRevenues(req, res) {
  try {
    const rows = await model.listRevenues({
      organizationId: getOrgId(req),
      vehicleId: req.query.vehicle_id || null,
      fromDate: req.query.from_date || null,
      toDate: req.query.to_date || null,
    });
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('[vehicleCompliance] getRevenues error:', err);
    res.status(500).json({ success: false, message: 'Failed to load revenues' });
  }
}

async function addRevenue(req, res) {
  try {
    const { vehicle_id, revenue_date, source, amount } = req.body;
    if (!vehicle_id || !revenue_date || !source || amount === undefined) {
      return res.status(400).json({ success: false, message: 'vehicle_id, revenue_date, source, and amount are required' });
    }
    const row = await model.createRevenue({
      ...req.body,
      organization_id: getOrgId(req),
      created_by: getUserId(req),
    });
    res.status(201).json({ success: true, data: row });
  } catch (err) {
    console.error('[vehicleCompliance] addRevenue error:', err);
    res.status(500).json({ success: false, message: 'Failed to create revenue' });
  }
}

async function removeRevenue(req, res) {
  try {
    const ok = await model.deleteRevenue(req.params.id, getOrgId(req));
    if (!ok) return res.status(404).json({ success: false, message: 'Revenue not found' });
    res.json({ success: true });
  } catch (err) {
    console.error('[vehicleCompliance] removeRevenue error:', err);
    res.status(500).json({ success: false, message: 'Failed to delete revenue' });
  }
}

// ── Profit & Loss ─────────────────────────────────────────────
async function getPnL(req, res) {
  try {
    const rows = await model.getVehiclePnL({
      organizationId: getOrgId(req),
      vehicleId: req.query.vehicle_id || null,
      fromDate: req.query.from_date || null,
      toDate: req.query.to_date || null,
    });
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('[vehicleCompliance] getPnL error:', err);
    res.status(500).json({ success: false, message: 'Failed to compute P&L' });
  }
}

// ── Trips & Freight Register (Add-on 01) ──────────────────────
async function getTrips(req, res) {
  try {
    const rows = await model.listTrips({
      organizationId: getOrgId(req),
      vehicleId: req.query.vehicle_id || null,
      fromDate: req.query.from_date || null,
      toDate: req.query.to_date || null,
      podStatus: req.query.pod_status || null,
      paymentType: req.query.payment_type || null,
    });
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('[vehicleCompliance] getTrips error:', err);
    res.status(500).json({ success: false, message: 'Failed to load trips' });
  }
}

async function addTrip(req, res) {
  try {
    const orgId = getOrgId(req);
    const { trip_date } = req.body;
    if (!trip_date) {
      return res.status(400).json({ success: false, message: 'trip_date is required' });
    }
    const row = await model.createTrip({
      ...req.body,
      organization_id: orgId,
      created_by: getUserId(req),
    });
    res.status(201).json({ success: true, data: row });
  } catch (err) {
    console.error('[vehicleCompliance] addTrip error:', err);
    res.status(500).json({ success: false, message: 'Failed to save trip' });
  }
}

async function editTrip(req, res) {
  try {
    const row = await model.updateTrip(req.params.id, getOrgId(req), req.body);
    if (!row) return res.status(404).json({ success: false, message: 'Trip not found' });
    res.json({ success: true, data: row });
  } catch (err) {
    console.error('[vehicleCompliance] editTrip error:', err);
    res.status(500).json({ success: false, message: 'Failed to update trip' });
  }
}

async function removeTrip(req, res) {
  try {
    const ok = await model.deleteTrip(req.params.id, getOrgId(req));
    if (!ok) return res.status(404).json({ success: false, message: 'Trip not found' });
    res.json({ success: true });
  } catch (err) {
    console.error('[vehicleCompliance] removeTrip error:', err);
    res.status(500).json({ success: false, message: 'Failed to delete trip' });
  }
}

async function getTripExpenses(req, res) {
  try {
    const rows = await model.listTripExpenses({
      organizationId: getOrgId(req),
      vehicleId: req.query.vehicle_id || null,
      tripId: req.query.trip_id || null,
      fromDate: req.query.from_date || null,
      toDate: req.query.to_date || null,
    });
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('[vehicleCompliance] getTripExpenses error:', err);
    res.status(500).json({ success: false, message: 'Failed to load trip expenses' });
  }
}

async function addTripExpense(req, res) {
  try {
    const { trip_id, expense_date, expense_head, amount } = req.body;
    if (!trip_id || !expense_date || !expense_head || amount === undefined) {
      return res.status(400).json({ success: false, message: 'trip_id, expense_date, expense_head, and amount are required' });
    }
    const row = await model.createTripExpense({
      ...req.body,
      organization_id: getOrgId(req),
      created_by: getUserId(req),
    });
    res.status(201).json({ success: true, data: row });
  } catch (err) {
    console.error('[vehicleCompliance] addTripExpense error:', err);
    res.status(500).json({ success: false, message: 'Failed to save trip expense' });
  }
}

async function removeTripExpense(req, res) {
  try {
    const ok = await model.deleteTripExpense(req.params.id, getOrgId(req));
    if (!ok) return res.status(404).json({ success: false, message: 'Trip expense not found' });
    res.json({ success: true });
  } catch (err) {
    console.error('[vehicleCompliance] removeTripExpense error:', err);
    res.status(500).json({ success: false, message: 'Failed to delete trip expense' });
  }
}

async function getTripDashboard(req, res) {
  try {
    const data = await model.getTripDashboard({
      organizationId: getOrgId(req),
      vehicleId: req.query.vehicle_id || null,
    });
    res.json({ success: true, data });
  } catch (err) {
    console.error('[vehicleCompliance] getTripDashboard error:', err);
    res.status(500).json({ success: false, message: 'Failed to load trip dashboard' });
  }
}

// ── Dispatch Plan & Delivery Milestones (Add-on 06) ──────────────────────
async function getDispatchBookings(req, res) {
  try {
    const rows = await model.listDispatchBookings({
      organizationId: getOrgId(req),
      stage: req.query.stage || null,
    });
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('[vehicleCompliance] getDispatchBookings error:', err);
    res.status(500).json({ success: false, message: 'Failed to load dispatch bookings' });
  }
}

async function addDispatchBooking(req, res) {
  try {
    const { dispatch_on, party_name } = req.body;
    if (!dispatch_on || !party_name) {
      return res.status(400).json({ success: false, message: 'dispatch_on and party_name are required' });
    }
    const row = await model.createDispatchBooking({
      ...req.body,
      organization_id: getOrgId(req),
      created_by: getUserId(req),
    });
    res.status(201).json({ success: true, data: row });
  } catch (err) {
    console.error('[vehicleCompliance] addDispatchBooking error:', err);
    res.status(500).json({ success: false, message: 'Failed to save booking' });
  }
}

async function editDispatchBooking(req, res) {
  try {
    const row = await model.updateDispatchBooking(req.params.id, getOrgId(req), req.body);
    if (!row) return res.status(404).json({ success: false, message: 'Booking not found' });
    res.json({ success: true, data: row });
  } catch (err) {
    console.error('[vehicleCompliance] editDispatchBooking error:', err);
    res.status(500).json({ success: false, message: 'Failed to update booking' });
  }
}

async function removeDispatchBooking(req, res) {
  try {
    const ok = await model.deleteDispatchBooking(req.params.id, getOrgId(req));
    if (!ok) return res.status(404).json({ success: false, message: 'Booking not found' });
    res.json({ success: true });
  } catch (err) {
    console.error('[vehicleCompliance] removeDispatchBooking error:', err);
    res.status(500).json({ success: false, message: 'Failed to delete booking' });
  }
}

async function convertDispatchBooking(req, res) {
  try {
    const result = await model.convertBookingToTrip(
      req.params.id,
      getOrgId(req),
      getUserId(req),
      req.body || {}
    );
    if (!result) return res.status(404).json({ success: false, message: 'Booking not found' });
    if (result.alreadyConverted) {
      return res.status(400).json({ success: false, message: 'Booking is already converted to a Trip / LR' });
    }
    res.status(201).json({ success: true, data: result });
  } catch (err) {
    console.error('[vehicleCompliance] convertDispatchBooking error:', err);
    res.status(500).json({ success: false, message: 'Failed to convert booking to trip' });
  }
}

async function getTripMilestones(req, res) {
  try {
    const rows = await model.listTripMilestones(req.params.id, getOrgId(req));
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('[vehicleCompliance] getTripMilestones error:', err);
    res.status(500).json({ success: false, message: 'Failed to load trip milestones' });
  }
}

async function addTripMilestone(req, res) {
  try {
    const { status } = req.body;
    if (!status) {
      return res.status(400).json({ success: false, message: 'status is required' });
    }
    const row = await model.createTripMilestone({
      ...req.body,
      trip_id: req.params.id,
      organization_id: getOrgId(req),
      created_by: getUserId(req),
    });
    res.status(201).json({ success: true, data: row });
  } catch (err) {
    console.error('[vehicleCompliance] addTripMilestone error:', err);
    res.status(500).json({ success: false, message: 'Failed to save milestone' });
  }
}

async function removeTripMilestone(req, res) {
  try {
    const ok = await model.deleteTripMilestone(req.params.milestoneId, getOrgId(req));
    if (!ok) return res.status(404).json({ success: false, message: 'Milestone not found' });
    res.json({ success: true });
  } catch (err) {
    console.error('[vehicleCompliance] removeTripMilestone error:', err);
    res.status(500).json({ success: false, message: 'Failed to delete milestone' });
  }
}

async function getFixedCosts(req, res) {
  try {
    const rows = await model.listVehicleFixedCosts({
      organizationId: getOrgId(req),
      vehicleId: req.query.vehicle_id || null,
    });
    res.json({ success: true, data: rows, heads: model.FIXED_COST_HEADS });
  } catch (err) {
    console.error('[vehicleCompliance] getFixedCosts error:', err);
    res.status(500).json({ success: false, message: 'Failed to load fixed costs' });
  }
}

function validateFixedCostPayload(body) {
  if (!body.vehicle_id) return 'Vehicle is required';
  const amt = Number(body.amount);
  if (!Number.isFinite(amt) || amt < 0) return 'Amount must be a non-negative number';
  if (body.effective_from && body.effective_to && body.effective_to < body.effective_from) {
    return 'Effective To date cannot be earlier than Effective From date';
  }
  return null;
}

async function addFixedCost(req, res) {
  try {
    const orgId = getOrgId(req);
    if (!orgId) return res.status(400).json({ success: false, message: 'Organization is required' });
    const errMsg = validateFixedCostPayload(req.body);
    if (errMsg) return res.status(400).json({ success: false, message: errMsg });
    const row = await model.createVehicleFixedCost({
      organizationId: orgId,
      createdBy: getUserId(req),
      data: req.body,
    });
    res.status(201).json({ success: true, data: row });
  } catch (err) {
    console.error('[vehicleCompliance] addFixedCost error:', err);
    res.status(500).json({ success: false, message: 'Failed to add fixed cost' });
  }
}

async function editFixedCost(req, res) {
  try {
    const orgId = getOrgId(req);
    if (!orgId) return res.status(400).json({ success: false, message: 'Organization is required' });
    const errMsg = validateFixedCostPayload(req.body);
    if (errMsg) return res.status(400).json({ success: false, message: errMsg });
    const row = await model.updateVehicleFixedCost({
      organizationId: orgId,
      id: req.params.id,
      data: req.body,
    });
    if (!row) return res.status(404).json({ success: false, message: 'Fixed cost not found' });
    res.json({ success: true, data: row });
  } catch (err) {
    console.error('[vehicleCompliance] editFixedCost error:', err);
    res.status(500).json({ success: false, message: 'Failed to update fixed cost' });
  }
}

async function removeFixedCost(req, res) {
  try {
    const ok = await model.deleteVehicleFixedCost({
      organizationId: getOrgId(req),
      id: req.params.id,
    });
    if (!ok) return res.status(404).json({ success: false, message: 'Fixed cost not found' });
    res.json({ success: true });
  } catch (err) {
    console.error('[vehicleCompliance] removeFixedCost error:', err);
    res.status(500).json({ success: false, message: 'Failed to delete fixed cost' });
  }
}

async function getProfitAnalytics(req, res) {
  try {
    const data = await model.getFleetProfitAnalytics({
      organizationId: getOrgId(req),
      vehicleId: req.query.vehicle_id || null,
      months: Number(req.query.months || 6),
    });
    res.json({ success: true, data });
  } catch (err) {
    console.error('[vehicleCompliance] getProfitAnalytics error:', err);
    res.status(500).json({ success: false, message: 'Failed to compute profit analytics' });
  }
}

async function getOnboardingStatus(req, res) {
  try {
    const data = await model.getOnboardingStatus(getOrgId(req));
    res.json({ success: true, data });
  } catch (err) {
    console.error('[vehicleCompliance] getOnboardingStatus error:', err);
    res.status(500).json({ success: false, message: 'Failed to load onboarding status' });
  }
}

module.exports = {
  getDashboard,
  getSettings,
  updateSettings,
  getLists,
  updateLists,
  getVehiclesSummary,
  saveVehicleProfile,
  getDieselLogs,
  addDieselLog,
  removeDieselLog,
  getServiceJobs,
  addServiceJob,
  removeServiceJob,
  getDocuments,
  addDocument,
  removeDocument,
  getTyres,
  addTyre,
  removeTyre,
  getExpenditures,
  addExpenditure,
  removeExpenditure,
  getRevenues,
  addRevenue,
  removeRevenue,
  getPnL,
  getTrips,
  addTrip,
  editTrip,
  removeTrip,
  getTripExpenses,
  addTripExpense,
  removeTripExpense,
  getTripDashboard,
  getDispatchBookings,
  addDispatchBooking,
  editDispatchBooking,
  removeDispatchBooking,
  convertDispatchBooking,
  getTripMilestones,
  addTripMilestone,
  removeTripMilestone,
  getFixedCosts,
  addFixedCost,
  editFixedCost,
  removeFixedCost,
  getProfitAnalytics,
  getOnboardingStatus,
};
