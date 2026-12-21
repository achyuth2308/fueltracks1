// ============================================================
// PARTY LEDGER & PAYMENTS ROUTES
// Mounted at: /api/party-ledger
// ============================================================

const express = require('express');
const router = express.Router();
const { authenticate } = require('../middleware/auth');
const ctrl = require('../controllers/partyLedgerController');

router.use(authenticate);

// Executive Dashboard & Settings/Lists
router.get('/dashboard', ctrl.getDashboard);
router.get('/settings', ctrl.getSettings);
router.put('/settings', ctrl.updateSettings);

// Parties
router.get('/parties', ctrl.getParties);
router.post('/parties', ctrl.createParty);
router.put('/parties/:id', ctrl.updateParty);
router.delete('/parties/:id', ctrl.deleteParty);

// Freight Bills
router.get('/bills', ctrl.getBills);
router.post('/bills', ctrl.createBill);
router.put('/bills/:id', ctrl.updateBill);
router.delete('/bills/:id', ctrl.deleteBill);

// Receipts & TDS
router.get('/receipts', ctrl.getReceipts);
router.post('/receipts', ctrl.createReceipt);
router.put('/receipts/:id', ctrl.updateReceipt);
router.delete('/receipts/:id', ctrl.deleteReceipt);

module.exports = router;
