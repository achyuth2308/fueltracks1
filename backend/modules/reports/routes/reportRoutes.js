const express = require('express');
const router = express.Router();
const Redis = require('ioredis');
const reportController = require('../controllers/reportController');
const { authenticate } = require('../../../middleware/auth'); // Check path
const { getIstYmd } = require('../../../utils/licenseExpiry');

let reportRedis = null;
try {
  reportRedis = new Redis({
    host: process.env.REDIS_HOST || '127.0.0.1',
    port: parseInt(process.env.REDIS_PORT, 10) || 6379,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    lazyConnect: true
  });
  reportRedis.on('error', () => {});
} catch (_) {
  reportRedis = null;
}

const reportCacheMiddleware = async (req, res, next) => {
  if (!reportRedis || req.method !== 'GET' || req.query.nocache === '1') return next();
  const todayIst = getIstYmd(new Date()) || 'na';
  const key = `rep_cache:${req.user?.orgId || 'na'}:${req.user?.userId || 'na'}:${req.user?.role || 'na'}:${todayIst}:${req.originalUrl}`;
  try {
    if (reportRedis.status === 'wait') await reportRedis.connect().catch(() => {});
    if (reportRedis.status === 'ready') {
      const cached = await reportRedis.get(key);
      if (cached) {
        return res.json(JSON.parse(cached));
      }
    }
  } catch (_) {
    // Fail-open: proceed to DB if Redis is unavailable
  }

  const origJson = res.json.bind(res);
  res.json = (body) => {
    try {
      if (reportRedis && reportRedis.status === 'ready' && res.statusCode === 200 && body && body.success !== false) {
        const todayStr = new Date().toISOString().slice(0, 10);
        const endStr = String(req.query.endDate || req.query.to || '').slice(0, 10);
        const ttl = endStr && endStr < todayStr ? 300 : 60;
        reportRedis.set(key, JSON.stringify(body), 'EX', ttl).catch(() => {});
      }
    } catch (_) {}
    return origJson(body);
  };
  next();
};

// Apply auth & fast Redis cache middleware to all report routes
router.use(authenticate);
router.use(reportCacheMiddleware);

router.get('/trip', (req, res, next) => reportController.getTripReport(req, res, next));
router.get('/daily-trip', (req, res, next) => reportController.getDailyTripReport(req, res, next));
router.get('/distance', (req, res, next) => reportController.getDailyDistanceReport(req, res, next));
router.get('/activity', (req, res, next) => reportController.getVehicleActivityReport(req, res, next));
router.get('/route-history', (req, res, next) => reportController.getRouteHistoryReport(req, res, next));
router.get('/ignition', (req, res, next) => reportController.getIgnitionReport(req, res, next));
router.get('/overspeeding', (req, res, next) => reportController.getOverspeedingReport(req, res, next));
router.get('/stoppages', (req, res, next) => reportController.getStoppagesReport(req, res, next));
router.get('/consolidated', (req, res, next) => reportController.getConsolidatedReport(req, res, next, false));
router.get('/fuel-consumption', (req, res, next) => reportController.getConsolidatedReport(req, res, next, true));
router.get('/fuel-refill', (req, res, next) => reportController.getFuelRefillReport(req, res, next));
router.get('/fuel-theft', (req, res, next) => reportController.getFuelTheftReport(req, res, next));
router.get('/fuel-consolidated', (req, res, next) => reportController.getConsolidatedReport(req, res, next, false));
router.get('/kmpl-mileage', (req, res, next) => reportController.getConsolidatedReport(req, res, next, true));
router.get('/lph-burn-rate', (req, res, next) => reportController.getConsolidatedReport(req, res, next, true));
router.get('/consumption', (req, res, next) => reportController.getConsolidatedReport(req, res, next, true));
router.get('/individual', (req, res, next) => reportController.getIndividualReport(req, res, next));
router.get('/dashboard', (req, res, next) => reportController.getDashboardStats(req, res, next));
router.get('/geofence-transit', (req, res, next) => reportController.getGeofenceTransitReport(req, res, next));
router.get('/geofence-single-place', (req, res, next) => reportController.getGeofenceSinglePlaceReport(req, res, next));
router.get('/geofence-one-way', (req, res, next) => reportController.getGeofenceOneWayReport(req, res, next));
router.get('/geofence-two-way', (req, res, next) => reportController.getGeofenceTwoWayReport(req, res, next));
router.get('/geofence-round-trip', (req, res, next) => reportController.getGeofenceRoundTripReport(req, res, next));

module.exports = router;
