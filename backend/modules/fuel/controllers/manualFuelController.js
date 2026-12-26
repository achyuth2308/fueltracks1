const manualFuelService = require('../services/manualFuelService');
const VehicleModel = require('../../../models/vehicleModel');
const {
  isRoleSubjectToLicenseBlock,
  isVehicleLicenseExpired,
  sendLicenseExpiredResponse,
} = require('../../../utils/licenseExpiry');

async function guardExpiredFuelVehicle(req, res, vehicleId) {
  if (!isRoleSubjectToLicenseBlock(req.user?.role) || !vehicleId || vehicleId === 'all' || vehicleId === 'ALL') {
    return false;
  }
  const cleanId = String(vehicleId).trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanId)) {
    return false;
  }
  const vehicle = await VehicleModel.findById(cleanId);
  if (vehicle && isVehicleLicenseExpired(vehicle)) {
    sendLicenseExpiredResponse(res, vehicle);
    return true;
  }
  return false;
}

class ManualFuelController {
  /**
   * GET /api/fuel/manual/config/:vehicleId
   */
  async getConfig(req, res, next) {
    try {
      const { vehicleId } = req.params;
      if (await guardExpiredFuelVehicle(req, res, vehicleId)) return;
      const config = await manualFuelService.getVehicleFuelConfig(vehicleId);
      res.json({ success: true, data: config, config: config });
    } catch (err) {
      next(err);
    }
  }

  /**
   * POST /api/fuel/manual/config/:vehicleId
   */
  async saveConfig(req, res, next) {
    try {
      const { vehicleId } = req.params;
      if (await guardExpiredFuelVehicle(req, res, vehicleId)) return;
      const orgId = req.user?.orgId || req.user?.org_id;
      const config = await manualFuelService.upsertVehicleFuelConfig(vehicleId, orgId, req.body);
      res.json({ success: true, message: 'Vehicle fuel configuration saved successfully.', data: config });
    } catch (err) {
      console.error('[MANUAL_FUEL] Error saving fuel config:', err.message);
      res.status(400).json({
        success: false,
        error: err.message || 'Failed to save vehicle fuel configuration.',
      });
    }
  }

  /**
   * GET /api/fuel/manual/state/:vehicleId
   */
  async getState(req, res, next) {
    try {
      const { vehicleId } = req.params;
      if (await guardExpiredFuelVehicle(req, res, vehicleId)) return;
      const state = await manualFuelService.getVehicleFuelState(vehicleId);
      res.json({ success: true, data: state });
    } catch (err) {
      next(err);
    }
  }

  /**
   * POST /api/fuel/manual/entry/:vehicleId
   * Driver manual fuel entry: Initial, Refill, or Current Tank reconciliation
   */
  async submitEntry(req, res, next) {
    try {
      const { vehicleId } = req.params;
      if (await guardExpiredFuelVehicle(req, res, vehicleId)) return;
      const driverUser = req.user;
      const result = await manualFuelService.addManualFuelEntry(vehicleId, driverUser, req.body);
      res.json({
        success: true,
        message: 'Fuel entry recorded successfully.',
        data: result,
      });
    } catch (err) {
      console.error('[MANUAL_FUEL] Error submitting fuel entry:', err.message);
      res.status(400).json({
        success: false,
        error: err.message || 'Error recording fuel entry.',
      });
    }
  }

  /**
   * GET /api/fuel/manual/entries/:vehicleId
   */
  async getEntries(req, res, next) {
    try {
      const { vehicleId } = req.params;
      if (await guardExpiredFuelVehicle(req, res, vehicleId)) return;
      const { page, limit, entryType } = req.query;
      const result = await manualFuelService.getFuelEntries(vehicleId, { page, limit, entryType });
      res.json({ success: true, data: result.entries, pagination: { total: result.total, page: result.page, limit: result.limit } });
    } catch (err) {
      next(err);
    }
  }

  /**
   * GET /api/fuel/manual/chart/:vehicleId
   * Chart timeline, refills & mileage history for manual fuel
   */
  async getChartData(req, res, next) {
    try {
      const { vehicleId } = req.params;
      if (await guardExpiredFuelVehicle(req, res, vehicleId)) return;
      const { range, startDate, endDate, from, to } = req.query;
      const data = await manualFuelService.getFuelChartData(vehicleId, {
        range,
        startDate: startDate || from,
        endDate: endDate || to
      });
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  /**
   * GET /api/fuel/manual/overview
   * Fleet-wide manual fuel monitoring summary for dashboard
   */
  async getOverview(req, res, next) {
    try {
      const orgId = req.user?.orgId || req.user?.org_id;
      const role = req.user?.role;
      const userId = req.user?.userId || req.user?.id;
      const data = await manualFuelService.getFleetFuelOverview(orgId, role, userId);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  /**
   * GET /api/fuel/manual/report
   * Non-sensor fuel report with fuel, range, entered fuel, fuel used, and logs
   */
  async getReport(req, res, next) {
    try {
      const orgId = req.user?.orgId || req.user?.org_id;
      const role = req.user?.role;
      const userId = req.user?.userId || req.user?.id;
      const { vehicleId, startDate, endDate } = req.query;
      if (await guardExpiredFuelVehicle(req, res, vehicleId)) return;
      const data = await manualFuelService.getNonSensorFuelReport(orgId, role, userId, { vehicleId, startDate, endDate });
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
}

module.exports = new ManualFuelController();
