// ============================================================
// DRIVER MANAGEMENT KIT CONTROLLER (Add-on 03)
// ============================================================

const driverModel = require('../models/driverManagementModel');

function getOrgId(req) {
  return req.user?.orgId || req.user?.organization_id || req.user?.org_id || req.query.organization_id || null;
}

function getUserId(req) {
  return req.user?.userId || req.user?.id || null;
}

async function getDriverDashboard(req, res) {
  try {
    const data = await driverModel.getDriverDashboard({ organizationId: getOrgId(req) });
    res.json({ success: true, data });
  } catch (err) {
    console.error('[driverManagement] getDriverDashboard error:', err);
    res.status(500).json({ success: false, message: 'Failed to load driver dashboard' });
  }
}

async function getDrivers(req, res) {
  try {
    const rows = await driverModel.listDrivers({ organizationId: getOrgId(req) });
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('[driverManagement] getDrivers error:', err);
    res.status(500).json({ success: false, message: 'Failed to load drivers' });
  }
}

async function addDriver(req, res) {
  try {
    if (!req.body?.name) {
      return res.status(400).json({ success: false, message: 'Driver name is required' });
    }
    const row = await driverModel.createDriver({
      ...req.body,
      organization_id: getOrgId(req),
      created_by: getUserId(req),
    });
    res.status(201).json({ success: true, data: row });
  } catch (err) {
    console.error('[driverManagement] addDriver error:', err);
    res.status(500).json({ success: false, message: 'Failed to create driver' });
  }
}

async function editDriver(req, res) {
  try {
    const row = await driverModel.updateDriver(req.params.id, getOrgId(req), req.body);
    if (!row) return res.status(404).json({ success: false, message: 'Driver not found' });
    res.json({ success: true, data: row });
  } catch (err) {
    console.error('[driverManagement] editDriver error:', err);
    res.status(500).json({ success: false, message: 'Failed to update driver' });
  }
}

async function removeDriver(req, res) {
  try {
    const ok = await driverModel.deleteDriver(req.params.id, getOrgId(req));
    if (!ok) return res.status(404).json({ success: false, message: 'Driver not found' });
    res.json({ success: true });
  } catch (err) {
    console.error('[driverManagement] removeDriver error:', err);
    res.status(500).json({ success: false, message: 'Failed to delete driver' });
  }
}

async function getAttendance(req, res) {
  try {
    const rows = await driverModel.listAttendance({
      organizationId: getOrgId(req),
      driverId: req.query.driver_id || null,
      fromDate: req.query.from_date || null,
      toDate: req.query.to_date || null,
    });
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('[driverManagement] getAttendance error:', err);
    res.status(500).json({ success: false, message: 'Failed to load attendance' });
  }
}

async function saveAttendance(req, res) {
  try {
    const { driver_id, attendance_date } = req.body;
    if (!driver_id || !attendance_date) {
      return res.status(400).json({ success: false, message: 'driver_id and attendance_date are required' });
    }
    const row = await driverModel.upsertAttendance({
      ...req.body,
      organization_id: getOrgId(req),
      created_by: getUserId(req),
    });
    res.status(201).json({ success: true, data: row });
  } catch (err) {
    console.error('[driverManagement] saveAttendance error:', err);
    res.status(500).json({ success: false, message: err.message || 'Failed to save attendance' });
  }
}

async function removeAttendance(req, res) {
  try {
    const ok = await driverModel.deleteAttendance(req.params.id, getOrgId(req));
    if (!ok) return res.status(404).json({ success: false, message: 'Attendance entry not found' });
    res.json({ success: true });
  } catch (err) {
    console.error('[driverManagement] removeAttendance error:', err);
    res.status(500).json({ success: false, message: 'Failed to delete attendance entry' });
  }
}

async function getAdvances(req, res) {
  try {
    const rows = await driverModel.listAdvances({
      organizationId: getOrgId(req),
      driverId: req.query.driver_id || null,
      fromDate: req.query.from_date || null,
      toDate: req.query.to_date || null,
    });
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('[driverManagement] getAdvances error:', err);
    res.status(500).json({ success: false, message: 'Failed to load advances' });
  }
}

async function addAdvance(req, res) {
  try {
    const { driver_id, entry_date, entry_type, amount } = req.body;
    if (!driver_id || !entry_date || !entry_type || amount === undefined) {
      return res.status(400).json({ success: false, message: 'driver_id, entry_date, entry_type, and amount are required' });
    }
    const row = await driverModel.createAdvance({
      ...req.body,
      organization_id: getOrgId(req),
      created_by: getUserId(req),
    });
    res.status(201).json({ success: true, data: row });
  } catch (err) {
    console.error('[driverManagement] addAdvance error:', err);
    res.status(500).json({ success: false, message: err.message || 'Failed to save advance entry' });
  }
}

async function removeAdvance(req, res) {
  try {
    const ok = await driverModel.deleteAdvance(req.params.id, getOrgId(req));
    if (!ok) return res.status(404).json({ success: false, message: 'Advance entry not found' });
    res.json({ success: true });
  } catch (err) {
    console.error('[driverManagement] removeAdvance error:', err);
    res.status(500).json({ success: false, message: 'Failed to delete advance entry' });
  }
}

async function getSalaries(req, res) {
  try {
    const rows = await driverModel.listSalaries({
      organizationId: getOrgId(req),
      salaryMonth: req.query.salary_month || null,
    });
    res.json({ success: true, data: rows });
  } catch (err) {
    console.error('[driverManagement] getSalaries error:', err);
    res.status(500).json({ success: false, message: 'Failed to load salaries' });
  }
}

async function saveSalary(req, res) {
  try {
    const { driver_id, salary_month } = req.body;
    if (!driver_id || !salary_month) {
      return res.status(400).json({ success: false, message: 'driver_id and salary_month are required' });
    }
    const row = await driverModel.saveSalary({
      ...req.body,
      organization_id: getOrgId(req),
      created_by: getUserId(req),
    });
    res.json({ success: true, data: row });
  } catch (err) {
    console.error('[driverManagement] saveSalary error:', err);
    res.status(500).json({ success: false, message: err.message || 'Failed to save salary' });
  }
}

module.exports = {
  getDriverDashboard,
  getDrivers,
  addDriver,
  editDriver,
  removeDriver,
  getAttendance,
  saveAttendance,
  removeAttendance,
  getAdvances,
  addAdvance,
  removeAdvance,
  getSalaries,
  saveSalary,
};
