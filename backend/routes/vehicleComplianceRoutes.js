// ============================================================
// VEHICLE COMPLIANCE, TOOLKIT, TYRES, EXPENDITURES & P&L ROUTES
// Mounted at: /api/vehicle-compliance
// ============================================================

const express = require('express');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const router = express.Router();
const { authenticate } = require('../middleware/auth');
const ctrl = require('../controllers/vehicleComplianceController');
const driverCtrl = require('../controllers/driverManagementController');

const uploadDir = path.join(__dirname, '..', 'uploads', 'compliance');
fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (_req, file, cb) => {
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    cb(null, `${Date.now()}_${safeName}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
});

router.use(authenticate);

// Fleet Cost Dashboard, Settings & Configurable Lists
router.get('/dashboard', ctrl.getDashboard);
router.get('/onboarding-status', ctrl.getOnboardingStatus);
router.get('/settings', ctrl.getSettings);
router.put('/settings', ctrl.updateSettings);
router.get('/lists', ctrl.getLists);
router.put('/lists', ctrl.updateLists);

// Vehicles Master & Toolkit Profile
router.get('/vehicles-summary', ctrl.getVehiclesSummary);
router.put('/vehicles/:vehicleId/profile', ctrl.saveVehicleProfile);

// Diesel Log
router.get('/diesel-logs', ctrl.getDieselLogs);
router.post('/diesel-logs', ctrl.addDieselLog);
router.delete('/diesel-logs/:id', ctrl.removeDieselLog);

// Service & Repairs (Job Cards)
router.get('/services', ctrl.getServiceJobs);
router.post('/services', upload.single('file'), ctrl.addServiceJob);
router.delete('/services/:id', ctrl.removeServiceJob);

// Documents (Compliance & Renewal Tracker)
router.get('/documents', ctrl.getDocuments);
router.post('/documents', upload.single('file'), ctrl.addDocument);
router.delete('/documents/:id', ctrl.removeDocument);

// Tyres
router.get('/tyres', ctrl.getTyres);
router.post('/tyres', upload.single('file'), ctrl.addTyre);
router.delete('/tyres/:id', ctrl.removeTyre);

// Expenditures
router.get('/expenditures', ctrl.getExpenditures);
router.post('/expenditures', upload.single('file'), ctrl.addExpenditure);
router.delete('/expenditures/:id', ctrl.removeExpenditure);

// Revenues
router.get('/revenues', ctrl.getRevenues);
router.post('/revenues', ctrl.addRevenue);
router.delete('/revenues/:id', ctrl.removeRevenue);

// Profit & Loss + Fleet Profit Analytics & Fixed Costs (Add-on 05)
router.get('/pnl', ctrl.getPnL);
router.get('/profit-analytics', ctrl.getProfitAnalytics);
router.get('/fixed-costs', ctrl.getFixedCosts);
router.post('/fixed-costs', ctrl.addFixedCost);
router.put('/fixed-costs/:id', ctrl.editFixedCost);
router.delete('/fixed-costs/:id', ctrl.removeFixedCost);

// Trips & Freight Register (Add-on 01)
router.get('/trips', ctrl.getTrips);
router.post('/trips', ctrl.addTrip);
router.put('/trips/:id', ctrl.editTrip);
router.delete('/trips/:id', ctrl.removeTrip);

router.get('/trip-expenses', ctrl.getTripExpenses);
router.post('/trip-expenses', ctrl.addTripExpense);
router.delete('/trip-expenses/:id', ctrl.removeTripExpense);

router.get('/trip-dashboard', ctrl.getTripDashboard);

// Dispatch Plan & Delivery Milestones (Add-on 06)
router.get('/dispatch-bookings', ctrl.getDispatchBookings);
router.post('/dispatch-bookings', ctrl.addDispatchBooking);
router.put('/dispatch-bookings/:id', ctrl.editDispatchBooking);
router.delete('/dispatch-bookings/:id', ctrl.removeDispatchBooking);
router.post('/dispatch-bookings/:id/convert', ctrl.convertDispatchBooking);

router.get('/trips/:id/milestones', ctrl.getTripMilestones);
router.post('/trips/:id/milestones', ctrl.addTripMilestone);
router.delete('/trip-milestones/:milestoneId', ctrl.removeTripMilestone);

// Driver Management Kit (Add-on 03)
router.get('/driver-dashboard', driverCtrl.getDriverDashboard);
router.get('/drivers', driverCtrl.getDrivers);
router.post('/drivers', driverCtrl.addDriver);
router.put('/drivers/:id', driverCtrl.editDriver);
router.delete('/drivers/:id', driverCtrl.removeDriver);

router.get('/driver-attendance', driverCtrl.getAttendance);
router.post('/driver-attendance', driverCtrl.saveAttendance);
router.delete('/driver-attendance/:id', driverCtrl.removeAttendance);

router.get('/driver-advances', driverCtrl.getAdvances);
router.post('/driver-advances', driverCtrl.addAdvance);
router.delete('/driver-advances/:id', driverCtrl.removeAdvance);

router.get('/driver-salaries', driverCtrl.getSalaries);
router.post('/driver-salaries', driverCtrl.saveSalary);

module.exports = router;
