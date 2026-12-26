'use strict';

const express = require('express');
const router = express.Router();
const { authenticate } = require('../../middleware/auth');
const obdFuelService = require('./obdFuelService');

router.use(authenticate);

const wrap = (fn) => async (req, res) => {
  try {
    const data = await fn(req);
    res.json({ success: true, data });
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) console.error('[OBD-FUEL] API error:', err.message);
    const body = { success: false, error: status >= 500 ? 'OBD fuel request failed.' : err.message };
    if (err.code) body.code = err.code;
    res.status(status).json(body);
  }
};

router.get('/vehicles', wrap((req) => obdFuelService.listVehicles(req.user)));
router.get('/state/:vehicleId', wrap((req) => obdFuelService.getState(req.user, req.params.vehicleId)));
router.post('/setup/:vehicleId', wrap((req) => obdFuelService.setup(req.user, req.params.vehicleId, req.body)));
router.post('/entry/:vehicleId', wrap((req) => obdFuelService.addEntry(req.user, req.params.vehicleId, req.body)));
router.get('/events/:vehicleId', wrap((req) => obdFuelService.getEvents(req.user, req.params.vehicleId, req.query.limit)));

module.exports = router;
