const reportService = require('../services/reportService');
const geofenceTransitService = require('../services/geofenceTransitService');
const VehicleModel = require('../../../models/vehicleModel');
const { runHeavy } = require('../utils/heavyReportGate');
const {
  isRoleSubjectToLicenseBlock,
  isVehicleLicenseExpired,
  sendLicenseExpiredResponse,
} = require('../../../utils/licenseExpiry');

// Fuel/consolidated reports are heavy; cap how wide a range one request may ask for.
const MAX_HEAVY_RANGE_DAYS = 35;

class ReportController {
  
  // Helper to parse dates
  parseDates(req) {
    let { startDate, endDate } = req.query;
    if (!startDate || !endDate) {
      throw new Error('startDate and endDate are required');
    }

    // Ensure plain YYYY-MM-DD or date-only inputs strictly follow IST (UTC+05:30)
    if (/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
      startDate = `${startDate}T00:00:00+05:30`;
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
      endDate = `${endDate}T23:59:59.999+05:30`;
    }

    return {
      start: new Date(startDate),
      end: new Date(endDate)
    };
  }

  // Rejects ranges wider than maxDays with a clean 400 (instead of a heavy scan that freezes the API)
  assertRange(start, end, maxDays = MAX_HEAVY_RANGE_DAYS) {
    const days = (end.getTime() - start.getTime()) / 86400000;
    if (days > maxDays) {
      const e = new Error(`Please select a date range of up to ${maxDays} days for this report.`);
      e.statusCode = 400;
      throw e;
    }
  }

  // 503 (server busy) / 400 (bad range) are returned as clean JSON; everything else uses the normal error handler
  sendHeavyError(err, res, next) {
    if (err && (err.statusCode === 503 || err.statusCode === 400)) {
      return res.status(err.statusCode).json({ success: false, message: err.message });
    }
    return next(err);
  }

  // Helper to inject user scope
  enrichFilters(req) {
    const filters = { ...req.query };
    if (req.user?.role !== 'superadmin' && req.user?.orgId) {
      filters.orgId = req.user.orgId;
    } else if (req.user?.role === 'superadmin') {
      filters.isSuperAdmin = true;
    }
    filters.role = req.user?.role;
    filters.userId = req.user?.userId;
    return filters;
  }

  // Blocks customer report requests targeting an explicitly expired vehicle
  async guardExpiredSingleVehicle(req, res, rawVehicleId = req.query?.vehicleId) {
    if (!isRoleSubjectToLicenseBlock(req.user?.role)) return false;
    const cleanId = rawVehicleId && rawVehicleId !== 'ALL' && rawVehicleId !== 'All' && rawVehicleId !== 'all'
      ? String(rawVehicleId).trim()
      : null;
    if (!cleanId || cleanId.includes(',')) return false;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanId)) return false;
    const vehicle = await VehicleModel.findById(cleanId);
    if (vehicle && isVehicleLicenseExpired(vehicle)) {
      sendLicenseExpiredResponse(res, vehicle);
      return true;
    }
    return false;
  }

  async getTripReport(req, res, next) {
    try {
      if (await this.guardExpiredSingleVehicle(req, res)) return;
      const { start, end } = this.parseDates(req);
      const filters = this.enrichFilters(req);
      const data = await reportService.getTripReport(filters, start, end);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async getDailyTripReport(req, res, next) {
    try {
      if (await this.guardExpiredSingleVehicle(req, res)) return;
      const { start, end } = this.parseDates(req);
      const filters = this.enrichFilters(req);
      const data = await reportService.getDailyTripReport(filters, start, end);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async getDailyDistanceReport(req, res, next) {
    try {
      if (await this.guardExpiredSingleVehicle(req, res)) return;
      const { start, end } = this.parseDates(req);
      const filters = this.enrichFilters(req);
      const data = await reportService.getDailyDistanceReport(filters, start, end);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async getVehicleActivityReport(req, res, next) {
    try {
      if (await this.guardExpiredSingleVehicle(req, res)) return;
      const { start, end } = this.parseDates(req);
      const filters = this.enrichFilters(req);
      const data = await reportService.getVehicleActivityReport(filters, start, end);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async getRouteHistoryReport(req, res, next) {
    try {
      const { start, end } = this.parseDates(req);
      const { vehicleId } = req.query;
      if (!vehicleId) throw new Error('vehicleId is required for Route History');
      
      if (req.user?.role === 'customer') {
        const hasAccess = await VehicleModel.belongsToOrg(vehicleId, req.user.orgId, req.user.userId, req.user.role);
        if (!hasAccess) {
          return res.status(403).json({ success: false, error: 'Access denied to vehicle' });
        }
        if (await this.guardExpiredSingleVehicle(req, res, vehicleId)) return;
      }
      
      const data = await reportService.getRouteHistoryReport(vehicleId, start, end);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async getIgnitionReport(req, res, next) {
    try {
      if (await this.guardExpiredSingleVehicle(req, res)) return;
      const { start, end } = this.parseDates(req);
      const filters = this.enrichFilters(req);
      const data = await reportService.getIgnitionReport(filters, start, end);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async getOverspeedingReport(req, res, next) {
    try {
      if (await this.guardExpiredSingleVehicle(req, res)) return;
      const { start, end } = this.parseDates(req);
      const filters = this.enrichFilters(req);
      const speedLimit = req.query.speedLimit ? parseInt(req.query.speedLimit) : 60;
      const data = await reportService.getOverspeedingReport(filters, start, end, speedLimit);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async getStoppagesReport(req, res, next) {
    try {
      if (await this.guardExpiredSingleVehicle(req, res)) return;
      const { start, end } = this.parseDates(req);
      const filters = this.enrichFilters(req);
      const data = await reportService.getStoppagesReport(filters, start, end);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async getConsolidatedReport(req, res, next, includeToday = false) {
    try {
      if (await this.guardExpiredSingleVehicle(req, res)) return;
      const { start, end } = this.parseDates(req);
      // For consolidated report, orgId must be tied to user or selected by superadmin
      const orgId = req.query.orgId || req.user?.orgId;
      if (!orgId && req.user?.role !== 'customer' && req.user?.role !== 'superadmin') throw new Error('orgId is required for Consolidated Report');
      
      const role = req.user?.role;
      const userId = req.user?.userId;
      const vehicleId = req.query.vehicleId || null;
      const groupId = req.query.groupId || null;
      const allowToday = Boolean(includeToday || req.query.includeToday === 'true');
      const groupByDate = req.query.groupByDate === 'true';
      const sensor = (req.query.sensor === '1' || req.query.sensor === '2') ? parseInt(req.query.sensor, 10) : null;

      this.assertRange(start, end, 62);
      const hKey = JSON.stringify(['consolidated', orgId, role, userId, start, end, vehicleId, groupId, allowToday, groupByDate, sensor]);
      const data = await runHeavy(() => (groupByDate
        ? reportService.getConsolidatedDailyBreakdown(orgId, role, userId, start, end, vehicleId, groupId, allowToday, sensor)
        : reportService.getConsolidatedReport(orgId, role, userId, start, end, vehicleId, groupId, allowToday, sensor)), hKey);
      res.json({ success: true, data });
    } catch (err) {
      this.sendHeavyError(err, res, next);
    }
  }

  async getFuelRefillReport(req, res, next) {
    try {
      if (await this.guardExpiredSingleVehicle(req, res)) return;
      const { start, end } = this.parseDates(req);
      const orgId = req.query.orgId || req.user?.orgId;
      if (!orgId && req.user?.role !== 'customer' && req.user?.role !== 'superadmin') {
        throw new Error('orgId is required for Fuel Refill Report');
      }

      const role = req.user?.role;
      const userId = req.user?.userId;
      const vehicleId = req.query.vehicleId || null;
      const groupId = req.query.groupId || null;
      const sensor = (req.query.sensor === '1' || req.query.sensor === '2') ? parseInt(req.query.sensor, 10) : null;

      this.assertRange(start, end);
      const hKey = JSON.stringify(['refill', orgId, role, userId, start, end, vehicleId, groupId, sensor]);
      const data = await runHeavy(() => reportService.getFuelRefillEventsReport(orgId, role, userId, start, end, vehicleId, groupId, sensor), hKey);
      res.json({ success: true, data });
    } catch (err) {
      this.sendHeavyError(err, res, next);
    }
  }

  async getFuelTheftReport(req, res, next) {
    try {
      if (await this.guardExpiredSingleVehicle(req, res)) return;
      const { start, end } = this.parseDates(req);
      const orgId = req.query.orgId || req.user?.orgId;
      if (!orgId && req.user?.role !== 'customer' && req.user?.role !== 'superadmin') {
        throw new Error('orgId is required for Fuel Theft Report');
      }

      const role = req.user?.role;
      const userId = req.user?.userId;
      const vehicleId = req.query.vehicleId || null;
      const groupId = req.query.groupId || null;
      const sensor = (req.query.sensor === '1' || req.query.sensor === '2') ? parseInt(req.query.sensor, 10) : null;

      this.assertRange(start, end);
      const hKey = JSON.stringify(['theft', orgId, role, userId, start, end, vehicleId, groupId, sensor]);
      const data = await runHeavy(() => reportService.getFuelTheftEventsReport(orgId, role, userId, start, end, vehicleId, groupId, sensor), hKey);
      res.json({ success: true, data });
    } catch (err) {
      this.sendHeavyError(err, res, next);
    }
  }

  async getIndividualReport(req, res, next) {
    try {
      const { start, end } = this.parseDates(req);
      const vehicleIdParam = req.query.vehicleIds || req.query.vehicleId;
      let vIds = [];

      if (vehicleIdParam && vehicleIdParam !== 'ALL' && vehicleIdParam !== 'All') {
        vIds = String(vehicleIdParam).split(',').map(id => id.trim()).filter(Boolean);
        if (req.user?.role === 'customer') {
          const activeIds = [];
          for (const vId of vIds) {
            const hasAccess = await VehicleModel.belongsToOrg(vId, req.user.orgId, req.user.userId, req.user.role);
            if (!hasAccess) {
              return res.status(403).json({ success: false, error: `Access denied to vehicle ${vId}` });
            }
            const veh = await VehicleModel.findById(vId);
            if (veh && isVehicleLicenseExpired(veh)) {
              if (vIds.length === 1) {
                return sendLicenseExpiredResponse(res, veh);
              }
              continue;
            }
            activeIds.push(vId);
          }
          vIds = activeIds;
        }
      } else {
        const filters = this.enrichFilters(req);
        vIds = await reportService.resolveVehicles(filters);
      }

      if (vIds.length === 0) {
        return res.json({ success: true, data: { vehicles: [], intervals: [] } });
      }

      const data = await reportService.getIndividualReports(vIds, start, end);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async getDashboardStats(req, res, next) {
    try {
      const orgId = req.user?.role === 'superadmin' ? req.query.orgId : req.user?.orgId;
      const data = await reportService.getDashboardStats(orgId, req.user?.role, req.user?.userId);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async getGeofenceTransitReport(req, res, next) {
    try {
      if (await this.guardExpiredSingleVehicle(req, res)) return;
      const { start, end } = this.parseDates(req);
      const filters = this.enrichFilters(req);
      const data = await geofenceTransitService.getTransitReport(filters, start, end);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }

  async getGeofenceSinglePlaceReport(req, res, next) {
    try {
      if (await this.guardExpiredSingleVehicle(req, res)) return;
      const { start, end } = this.parseDates(req);
      const filters = this.enrichFilters(req);
      if (req.query.geofenceId) {
        filters.geofenceId = req.query.geofenceId;
      }
      const result = await geofenceTransitService.getSinglePlaceActivityReport(filters, start, end);
      res.json({ success: true, data: result.rows, summary: result.summary });
    } catch (err) {
      next(err);
    }
  }

  async getGeofenceOneWayReport(req, res, next) {
    try {
      if (await this.guardExpiredSingleVehicle(req, res)) return;
      const { start, end } = this.parseDates(req);
      const filters = this.enrichFilters(req);
      if (req.query.fromGeofenceId) filters.fromGeofenceId = req.query.fromGeofenceId;
      if (req.query.toGeofenceId) filters.toGeofenceId = req.query.toGeofenceId;

      const result = await geofenceTransitService.getOneWayActivityReport(filters, start, end);
      res.json({ success: true, data: result.rows, summary: result.summary });
    } catch (err) {
      next(err);
    }
  }

  async getGeofenceTwoWayReport(req, res, next) {
    try {
      if (await this.guardExpiredSingleVehicle(req, res)) return;
      const { start, end } = this.parseDates(req);
      const filters = this.enrichFilters(req);
      if (req.query.fromGeofenceId) filters.fromGeofenceId = req.query.fromGeofenceId;
      if (req.query.toGeofenceId) filters.toGeofenceId = req.query.toGeofenceId;

      const result = await geofenceTransitService.getTwoWayActivityReport(filters, start, end);
      res.json({ success: true, data: result.rows, summary: result.summary });
    } catch (err) {
      next(err);
    }
  }

  async getGeofenceRoundTripReport(req, res, next) {
    try {
      if (await this.guardExpiredSingleVehicle(req, res)) return;
      const { start, end } = this.parseDates(req);
      const filters = this.enrichFilters(req);
      if (req.query.geofenceId) filters.geofenceId = req.query.geofenceId;

      const result = await geofenceTransitService.getRoundTripActivityReport(filters, start, end);
      res.json({ success: true, data: result.rows, summary: result.summary });
    } catch (err) {
      next(err);
    }
  }
}

module.exports = new ReportController();
