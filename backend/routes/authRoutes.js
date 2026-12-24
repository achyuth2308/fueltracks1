// ============================================================
// AUTH ROUTES
// ============================================================

const express = require('express');
const db = require('../config/db');
const AuthController = require('../controllers/authController');
const { authenticate } = require('../middleware/auth');

const router = express.Router();

router.post('/login', AuthController.login);
router.post('/logout', authenticate, AuthController.logout);
router.get('/me', authenticate, AuthController.getMe);
router.post('/forgot-password', AuthController.forgotPassword);
router.post('/reset-password', AuthController.resetPassword);
router.get('/customer-credentials', AuthController.getCustomerCredentialsByPhone);
router.get('/bot-vehicle-status', AuthController.getBotVehicleStatus);

router.get('/shift-report-config', authenticate, async (req, res) => {
  try {
    const orgId = req.user?.orgId || req.user?.org_id || req.user?.organization_id;
    if (!orgId) return res.status(400).json({ error: 'No organization found' });
    const result = await db.query(
      'SELECT shift_start, shift_end, email_reports_enabled FROM organizations WHERE id = $1',
      [orgId]
    );
    const org = result.rows[0] || {};
    return res.json({
      shift_start: org.shift_start ? String(org.shift_start).slice(0, 5) : '08:00',
      shift_end: org.shift_end ? String(org.shift_end).slice(0, 5) : '08:00',
      email_reports_enabled: org.email_reports_enabled === true,
      email: req.user?.email || '',
      phone: req.user?.phone || '',
    });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to load shift report config' });
  }
});

router.put('/shift-report-config', authenticate, async (req, res) => {
  try {
    const orgId = req.user?.orgId || req.user?.org_id || req.user?.organization_id;
    const userId = req.user?.id || req.user?.userId;
    if (!orgId) return res.status(400).json({ error: 'No organization found' });
    const { shift_start, shift_end, daily_report_time, daily_report_channels } = req.body || {};
    await db.query(
      'UPDATE organizations SET shift_start = $1, shift_end = $2, updated_at = NOW() WHERE id = $3',
      [shift_start || '08:00', shift_end || '08:00', orgId]
    );
    if (userId && (daily_report_time || daily_report_channels)) {
      await db.query(
        'UPDATE users SET daily_report_time = COALESCE($1, daily_report_time), daily_report_channels = COALESCE($2, daily_report_channels) WHERE id = $3',
        [daily_report_time || null, daily_report_channels || null, userId]
      );
    }
    return res.json({ success: true, shift_start, shift_end, daily_report_time, daily_report_channels });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to save shift report config' });
  }
});

module.exports = router;
