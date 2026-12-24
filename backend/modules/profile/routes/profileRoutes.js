const express = require('express');
const router = express.Router();
const profileController = require('../controllers/profileController');
const { authenticate } = require('../../../middleware/auth');
const { authorize } = require('../../../middleware/rbac');
const multer = require('multer');
const path = require('path');
const fs = require('fs');

// Ensure upload directory exists
const uploadDir = path.join(__dirname, '../../../uploads/profile');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

// Configure multer for image uploads
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, uploadDir);
  },
  filename: function (req, file, cb) {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, file.fieldname + '-' + uniqueSuffix + path.extname(file.originalname));
  }
});

const fileFilter = (req, file, cb) => {
  const allowedMimes = ['image/jpeg', 'image/png', 'image/jpg', 'image/svg+xml', 'image/x-icon', 'image/vnd.microsoft.icon'];
  if (allowedMimes.includes(file.mimetype) || file.originalname.endsWith('.ico')) {
    cb(null, true);
  } else {
    cb(new Error('Invalid file type. Only JPEG, PNG, JPG, SVG, and ICO are allowed.'));
  }
};

const upload = multer({ 
  storage: storage,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB limit
  fileFilter: fileFilter 
});

// Public branding endpoint (no auth needed)
router.get('/public/:identifier', (req, res, next) => profileController.getPublicBranding(req, res, next));

// Apply auth middleware to all remaining profile routes
router.use(authenticate);

// Dealers list (for superadmin switcher)
router.get('/dealers', authorize('superadmin'), (req, res, next) => profileController.getAllDealers(req, res, next));

// Profile data
router.get('/', (req, res, next) => profileController.getProfile(req, res, next));
router.put('/', (req, res, next) => profileController.updateProfile(req, res, next));

// Image uploads
router.post('/logo', upload.single('logo'), (req, res, next) => profileController.uploadLogo(req, res, next));
router.post('/favicon', upload.single('favicon'), (req, res, next) => profileController.uploadFavicon(req, res, next));
router.post('/background', upload.single('background'), (req, res, next) => profileController.uploadBackground(req, res, next));

// Security
router.post('/change-password', (req, res, next) => profileController.changePassword(req, res, next));

// Audit
router.get('/audit', (req, res, next) => profileController.getAuditHistory(req, res, next));

// Daily Consolidated Report delivery preferences (Premium tier)
router.get('/daily-report-settings', (req, res, next) => profileController.getDailyReportSettings(req, res, next));
router.put('/daily-report-settings', (req, res, next) => profileController.updateDailyReportSettings(req, res, next));

module.exports = router;
