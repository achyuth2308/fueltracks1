// ============================================================
// BACKEND API SERVER - FuelTracks
// Express.js REST API + Socket.io Real-time server
// Port 3001
// ============================================================

const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const rateLimit = require('express-rate-limit');

const env = require('./config/env');
const db = require('./config/db');
const redisConfig = require('./config/redis');

// Import routes
const authRoutes = require('./routes/authRoutes');
const vehicleRoutes = require('./routes/vehicleRoutes');
const adminRoutes = require('./routes/adminRoutes');
const auditRoutes = require('./routes/auditRoutes');
const reportRoutes = require('./modules/reports/routes/reportRoutes');
const profileRoutes = require('./modules/profile/routes/profileRoutes');
const billingRoutes = require('./routes/billingRoutes');
const alertsRoutes = require('./routes/alertsRoutes');
const manualFuelRoutes = require('./modules/fuel/routes/manualFuelRoutes');
const tripRoutes = require('./modules/trips/routes/tripRoutes');
const tripController = require('./modules/trips/controllers/tripController');
const miningRegistrationRoutes = require('./routes/miningRegistrationRoutes');
const MiningRegistrationController = require('./controllers/miningRegistrationController');
const path = require('path');
const publicApiRoutes = require('./routes/publicApiRoutes');
const geocodeRoutes = require('./routes/geocodeRoutes');
const { webhookRouter: whatsappWebhookRoutes, apiRouter: whatsappApiRoutes } = require('./routes/whatsappRoutes');
const whatsappWorker = require('./jobs/whatsappWorker');
const documentScanRoutes = require('./routes/documentScanRoutes');
const ticketRoutes = require('./routes/ticketRoutes');

// Import middleware
const { errorHandler, notFoundHandler } = require('./middleware/error');

// Import subscribers & socket manager
const locationSubscriber = require('./subscribers/locationSubscriber');
const alertSubscriber = require('./subscribers/alertSubscriber');
const trackingSocket = require('./sockets/trackingSocket');

const app = express();
app.set('trust proxy', 1);
const server = http.createServer(app);

// ============================================================
// RATE LIMITERS
// ============================================================

const isDev = env.NODE_ENV !== 'production';

// Function to extract real client IP (Cloudflare CF-Connecting-IP > X-Forwarded-For > req.ip)
const getClientIp = (req) => {
  return (
    req.headers['cf-connecting-ip'] ||
    (req.headers['x-forwarded-for'] ? req.headers['x-forwarded-for'].split(',')[0].trim() : null) ||
    req.headers['x-real-ip'] ||
    req.ip ||
    '127.0.0.1'
  );
};

// General API limiter - 50,000 requests in dev, 25,000 in prod per 15 mins per real client IP
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isDev ? 50000 : 25000,
  keyGenerator: (req) => getClientIp(req),
  skip: (req) => req.originalUrl && req.originalUrl.startsWith('/api/webhooks/whatsapp'),
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: 'Too many requests from this IP, please try again after 15 minutes.',
    code: 'RATE_LIMIT_EXCEEDED',
  },
});

// Strict limiter for auth endpoints - 1,000 in dev, 200 in prod per 15 mins
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isDev ? 1000 : 200,
  keyGenerator: (req) => getClientIp(req),
  skip: (req) => req.originalUrl && req.originalUrl.startsWith('/api/webhooks/whatsapp'),
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    error: 'Too many login attempts, please try again after 15 minutes.',
    code: 'AUTH_RATE_LIMIT_EXCEEDED',
  },
});


// ============================================================
// CORS CONFIGURATION
// ============================================================

// Build the CORS origin handler based on CORS_ORIGIN env var
const corsOriginHandler = (() => {
  const origin = env.CORS_ORIGIN;
  if (origin === '*') {
    // Wildcard — accept all (log a warning so operators know)
    console.warn('[SERVER] CORS_ORIGIN=* — all origins accepted. Set to your domain in production.');
    return true; // express/cors accepts `true` as "mirror request origin"
  }
  // Support comma-separated list of allowed origins
  const allowed = (origin || '').split(',').map(o => o.trim()).filter(Boolean);
  return (requestOrigin, callback) => {
    // allow requests with no origin (like mobile apps or curl requests)
    // and allow 'null' origin (local file:// executions for testing)
    if (!requestOrigin || requestOrigin === 'null') {
      return callback(null, true);
    }
    // allow any localhost port (for Flutter web / local dev testing)
    const isLocalhost = /^https?:\/\/localhost(:\d+)?$/.test(requestOrigin);
    // allow any fueltracks domain/subdomain
    const isFueltracks = /^https?:\/\/(?:[a-zA-Z0-9-]+\.)*(?:fueltracks\.in|fueltracks\.com)(?::\d+)?$/i.test(requestOrigin);
    // allow explicitly configured origins in CORS_ORIGIN
    const isExplicitlyAllowed = allowed.some(a => a.toLowerCase() === requestOrigin.toLowerCase());
    // allow any valid white-label dealer domain (e.g. https://gps.smtechnologies.org)
    const isCustomDomain = /^https?:\/\/[a-zA-Z0-9.-]+(?::\d+)?$/i.test(requestOrigin);

    if (isLocalhost || isFueltracks || isExplicitlyAllowed || isCustomDomain) {
      callback(null, true);
    } else {
      callback(new Error(`CORS: origin ${requestOrigin} not allowed`));
    }
  };
})();


// Attach Socket.io
const io = socketIo(server, {
  cors: {
    origin: corsOriginHandler,
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
    credentials: true,
  },
});
app.set('io', io);

// Optional: share socket rooms through Redis so a separate packet-worker process
// (backend/worker.js) can push live updates to browsers connected to this API.
if (process.env.SOCKET_REDIS_ADAPTER === 'true') {
  const { createAdapter } = require('@socket.io/redis-adapter');
  const { redis: _r, createSubscriber: _cs } = require('./config/redis');
  io.adapter(createAdapter(_r.duplicate(), _cs()));
  console.log('[BOOT] Socket.io Redis adapter enabled');
}

// ============================================================
// MIDDLEWARE STACK
// ============================================================

app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" }
})); // Secure HTTP headers

app.use(cors({
  origin: corsOriginHandler,
  credentials: true,
}));

app.use(express.json({
  limit: '1mb',
  verify: (req, res, buf) => {
    req.rawBody = buf;
  }
}));
app.use(morgan(env.NODE_ENV === 'production' ? 'combined' : 'dev')); // HTTP Logging

// Apply global no-cache headers for API routes
app.use('/api', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('Surrogate-Control', 'no-store');
  next();
});

// Apply rate limiters
app.use('/api', apiLimiter);
app.use('/api/auth/login', authLimiter);
app.use('/api/auth/forgot-password', authLimiter);
app.use('/api/auth/reset-password', authLimiter);

// ============================================================
// ROUTES
// ============================================================

const emailRoutes = require('./routes/emailExample.routes');



app.use('/api/auth', authRoutes);
app.use('/api/vehicles', vehicleRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/audit', auditRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/profile', profileRoutes);
app.use('/api/billing', billingRoutes);
app.use('/api/emails', emailRoutes);
app.use('/api/alerts', alertsRoutes);
app.use('/api/fuel/manual', manualFuelRoutes);
app.use('/api/obd-fuel', require('./modules/obdFuel/obdFuelRoutes'));
app.use('/api/vehicle-compliance', require('./routes/vehicleComplianceRoutes'));
app.use('/api/party-ledger', require('./routes/partyLedgerRoutes'));
// app.use('/api/trips', tripRoutes); // Manual trips removed per user request
app.use('/api/mining-registrations', miningRegistrationRoutes);
app.use('/api/tickets', ticketRoutes);

// ─── WhatsApp Webhooks & Management API ───────────────────────
app.use('/api/webhooks/whatsapp', whatsappWebhookRoutes);
app.use('/api/whatsapp', whatsappApiRoutes);

// ─── Third-Party Public API ───────────────────────────────────
// Auth: X-API-Key header (no JWT required)
app.use('/api/v1', publicApiRoutes);
if (env.isScannerEnabled()) {
  app.use('/api/v1/document-scans', documentScanRoutes);
}
app.use('/api/geocode', geocodeRoutes);

const sclenRoutes = require('./routes/sclenRoutes');
app.use('/api', sclenRoutes); // Mounts /api/GET_INFORMATION_BY_RTO


const tunnelService = require('./services/tunnelService');
const { authenticate } = require('./middleware/auth');
const { authorize } = require('./middleware/rbac');

// Dynamic Network Info for QR Code verification
app.get('/api/network-info', authenticate, async (req, res) => {
  try {
    const lanIp = tunnelService.getLanIp();
    const tunnelUrl = await tunnelService.getTunnelUrl(5173);

    res.json({
      success: true,
      lanIp,
      port: 5173,
      lanUrl: `http://${lanIp}:5173`,
      tunnelUrl: tunnelUrl || '',
      prodUrl: 'https://www.fueltracks.in'
    });
  } catch (err) {
    console.error('Error in /api/network-info:', err);
    res.json({
      success: true,
      lanIp: 'localhost',
      port: 5173,
      lanUrl: 'http://localhost:5173',
      tunnelUrl: '',
      prodUrl: 'https://www.fueltracks.in'
    });
  }
});

app.post('/api/tunnel/restart', authenticate, authorize('superadmin'), async (req, res) => {
  try {
    tunnelService.cleanup();
    const newUrl = await tunnelService.startTunnel(5173);
    res.json({ success: true, tunnelUrl: newUrl });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Public endpoint for certificate verification (no auth required)
app.get('/api/public/certificate/:identifier', async (req, res) => {
  try {
    const { identifier } = req.params;
    if (!identifier) {
      return res.status(400).json({ success: false, message: 'Identifier required' });
    }

    const queryVeh = (req.query.veh || req.query.plate || '').trim();
    const queryImei = (req.query.imei || '').trim();

    // Extract trailing digits if identifier is like FT-GPS-2026-00081 or FT-GPS-2026-81
    const certMatch = identifier.match(/(?:FT-GPS|FT-FC)-\d{4}-(\d+)/i);
    const trailingNum = certMatch ? certMatch[1] : null;
    const trailingInt = trailingNum ? String(parseInt(trailingNum, 10)) : '';

    const query = `
      SELECT v.*, o.name AS org_name
      FROM vehicles v
      LEFT JOIN organizations o ON v.org_id = o.id
      WHERE v.imei = $1 
         OR v.plate ILIKE $1 
         OR v.id::text = $1
         OR v.metadata->>'certSerialNo' = $1
         OR v.metadata->>'registrationNo' ILIKE $1
         OR v.metadata->>'vehicleId' ILIKE $1
         OR ($2 <> '' AND (v.plate ILIKE $2 OR v.metadata->>'registrationNo' ILIKE $2 OR v.name ILIKE $2))
         OR ($3 <> '' AND (v.imei = $3 OR v.metadata->>'imei' = $3))
         OR ($4 <> '' AND (v.id::text ILIKE '%' || $4 OR v.imei ILIKE '%' || $4))
      ORDER BY 
        CASE 
          WHEN v.metadata->>'certSerialNo' = $1 THEN 1
          WHEN v.plate ILIKE $1 THEN 2
          WHEN v.imei = $1 THEN 3
          WHEN v.id::text = $1 THEN 4
          WHEN $2 <> '' AND v.plate ILIKE $2 THEN 5
          ELSE 6
        END
      LIMIT 1
    `;
    const result = await db.query(query, [identifier, queryVeh, queryImei, trailingInt]);

    if (result.rowCount === 0) {
      const miningQuery = `
        SELECT * FROM mining_registrations 
        WHERE imei_number = $1 OR vehicle_number ILIKE $1 
        LIMIT 1
      `;
      const miningResult = await db.query(miningQuery, [identifier]).catch(() => ({ rowCount: 0, rows: [] }));
      
      if (miningResult.rowCount > 0) {
        const m = miningResult.rows[0];
        return res.json({
          success: true,
          data: {
            vehicleNo: m.vehicle_number,
            imei: m.imei_number,
            engineNo: m.engine_number,
            chassisNo: m.chassis_number,
            customerName: m.customer_name,
            phone: m.customer_phone,
            ownerAddress: m.fo_address,
            vltModel: m.device_model,
            certNumber: `FT-FC-2026-${(m.imei_number || '').slice(-5)}`,
            tacNo: 'AL9189'
          }
        });
      }

      return res.status(404).json({ success: false, message: 'Vehicle not found' });
    }

    const veh = result.rows[0];
    const metadata = veh.metadata || {};
    const imei = veh.imei || identifier;
    const now = new Date();
    const oneYearLater = new Date();
    oneYearLater.setFullYear(now.getFullYear() + 1);

    // Auto-save certSerialNo if generated and not yet set
    if (!metadata.certSerialNo && identifier.startsWith('FT-')) {
      metadata.certSerialNo = identifier;
      db.query('UPDATE vehicles SET metadata = $1 WHERE id = $2', [metadata, veh.id]).catch(() => {});
    }

    const formatDate = (d) => {
      if (!d) return '';
      const date = new Date(d);
      if (isNaN(date.getTime())) return String(d);
      return `${String(date.getDate()).padStart(2, '0')}/${String(date.getMonth() + 1).padStart(2, '0')}/${date.getFullYear()}`;
    };

    // Resolve device model from database (Volty, Vamo, Tracknow, etc.)
    const resolveDeviceModel = (v, meta) => {
      const candidate = (
        meta.deviceModel ||
        meta.device_model ||
        v.device_model ||
        v.device_version ||
        meta.deviceVersion ||
        v.server_name ||
        meta.serverName ||
        meta.deviceType ||
        ''
      ).trim();

      if (candidate) return candidate;

      const vm = (v.model || '').trim();
      if (vm && /^(volty|vamo|tracknow|teltonika|queclink|concox|convex|weft|gt06|smart|ft-)/i.test(vm)) {
        return vm;
      }
      return 'Volty GPS Tracker';
    };

    const deviceModelResolved = resolveDeviceModel(veh, metadata);

    return res.json({
      success: true,
      data: {
        certNumber: metadata.certSerialNo || `FT-GPS-${now.getFullYear()}-${String(veh.id || '').replace(/\D/g, '').slice(-5).padStart(5, '0') || imei.slice(-5)}`,
        vehicleNo: veh.plate || veh.name,
        imei: imei,
        sim1: veh.gps_sim_no || metadata.sim1 || metadata.gpsSimNo || metadata.sim || `+91 ${imei.slice(-10)}`,
        installedDate: formatDate(metadata.onboardingDate || metadata.onboardedDate || veh.created_at || veh.licence_issued_date || metadata.installationDate || now),
        installationDate: formatDate(metadata.onboardingDate || metadata.onboardedDate || veh.created_at || veh.licence_issued_date || metadata.installationDate || now),
        activationDate: metadata.activationDate ? formatDate(metadata.activationDate) : formatDate(metadata.onboardingDate || metadata.onboardedDate || veh.created_at || veh.licence_issued_date || now),
        certIssuedDate: formatDate(veh.licence_issued_date || now),
        expiryDate: formatDate(veh.licence_expire_date || oneYearLater),
        customerName: metadata.ownerName || metadata.customerName || veh.driver_name || veh.org_name || 'Fleet Customer',
        phone: metadata.ownerPhone || metadata.customerPhone || veh.driver_phone || '9000666914',
        chassisNo: metadata.chassisNo || metadata.vin || `MB1H3LHD2${imei.slice(-7)}`,
        engineNo: metadata.engineNo || metadata.engine_number || `NMHZ${imei.slice(-6)}`,
        ownerAddress: metadata.ownerAddress || metadata.address || 'Hyderabad, Telangana - 500079',
        deviceModel: deviceModelResolved,
        fitmentLocation: metadata.fitmentLocation || 'Behind Co-driver Dashboard Firewall',
        sealNumber: metadata.sealSerialNo || `FT-SEAL-${imei.slice(-6)}`,
        vehicleMakeModel: metadata.vehicleMakeModel || veh.model || 'Commercial Vehicle',
        rcFrontUrl: metadata.rcFrontUrl || null,
        rcBackUrl: metadata.rcBackUrl || null,
      }
    });
  } catch (err) {
    console.error('Certificate verification error:', err);
    res.status(500).json({ success: false, error: err.message });
  }
});

// Mount Static File Serving for Uploads
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// Health Check
app.get('/health', async (req, res) => {
  try {
    // Check DB status
    await db.query('SELECT 1');
    // Check Redis status
    await redisConfig.redis.ping();

    let whatsappHealth = { enabled: env.WHATSAPP_ENABLED };
    try {
      const { getQueueStatus } = require('./jobs/whatsappWorker');
      whatsappHealth = await getQueueStatus();
    } catch (_) {}

    res.status(200).json({
      success: true,
      status: 'OK',
      services: {
        database: 'connected',
        redis: 'connected',
        whatsapp: whatsappHealth
      },
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      status: 'DEGRADED',
      error: err.message,
    });
  }
});

// 404 Route handler
app.use(notFoundHandler);

// Global Error Handler
app.use(errorHandler);

// Initialize Subscribers and Sockets
async function bootstrap() {
  try {
    // 0. Ensure database tables and columns exist
    try {
      await db.query(`
      ALTER TABLE users ADD COLUMN IF NOT EXISTS username VARCHAR(255);
      ALTER TABLE users ADD COLUMN IF NOT EXISTS location VARCHAR(255);
      ALTER TABLE users ADD COLUMN IF NOT EXISTS aadhar VARCHAR(255);
      ALTER TABLE users ADD COLUMN IF NOT EXISTS no_data_minutes INT DEFAULT 30;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS temp_password VARCHAR(255);
      ALTER TABLE users ADD COLUMN IF NOT EXISTS metadata JSONB DEFAULT '{}'::jsonb;
      ALTER TABLE organizations ADD COLUMN IF NOT EXISTS settings JSONB DEFAULT '{}'::jsonb;
      ALTER TABLE organizations ADD COLUMN IF NOT EXISTS device_limits JSONB DEFAULT '{"Starter":0,"Basic":0,"Advanced":0,"Premium":0}'::jsonb;
      ALTER TABLE organization_profiles ADD COLUMN IF NOT EXISTS brand_name VARCHAR(255);
      ALTER TABLE organization_profiles ADD COLUMN IF NOT EXISTS brand_tagline VARCHAR(255);
      ALTER TABLE organization_profiles ADD COLUMN IF NOT EXISTS primary_color VARCHAR(50) DEFAULT '#FF6A00';
      ALTER TABLE organization_profiles ADD COLUMN IF NOT EXISTS secondary_color VARCHAR(50) DEFAULT '#2E4867';
      ALTER TABLE organization_profiles ADD COLUMN IF NOT EXISTS footer_text TEXT;
      ALTER TABLE organization_profiles ADD COLUMN IF NOT EXISTS support_email VARCHAR(255);
      ALTER TABLE organization_profiles ADD COLUMN IF NOT EXISTS support_phone VARCHAR(100);
      ALTER TABLE organization_profiles ADD COLUMN IF NOT EXISTS pan_number VARCHAR(50);
      ALTER TABLE organization_profiles ADD COLUMN IF NOT EXISTS is_whitelabel_enabled BOOLEAN DEFAULT TRUE;
      ALTER TABLE organization_profiles ADD COLUMN IF NOT EXISTS subdomain VARCHAR(100);
      ALTER TABLE organization_profiles ADD COLUMN IF NOT EXISTS company_name VARCHAR(255);
      ALTER TABLE organization_profiles ADD COLUMN IF NOT EXISTS designation VARCHAR(100);
      ALTER TABLE organization_profiles ADD COLUMN IF NOT EXISTS whatsapp_number VARCHAR(100);

      CREATE TABLE IF NOT EXISTS renewal_plans (
        id SERIAL PRIMARY KEY,
        name VARCHAR(100) NOT NULL,
        duration_months INT NOT NULL,
        price DECIMAL NOT NULL,
        org_id UUID REFERENCES organizations(id),
        user_id UUID REFERENCES users(id),
        group_id UUID REFERENCES groups(id),
        is_active BOOLEAN DEFAULT true,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS renewal_transactions (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        vehicle_id UUID NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
        amount DECIMAL NOT NULL,
        status VARCHAR(50) DEFAULT 'SUCCESS',
        payment_id VARCHAR(255) NOT NULL,
        plan_id INT REFERENCES renewal_plans(id),
        duration_months INT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );

      -- Alerts: add is_read column for read/unread tracking
      ALTER TABLE alerts ADD COLUMN IF NOT EXISTS is_read BOOLEAN DEFAULT FALSE;

      -- Per-user FCM device tokens (supports multiple devices per user)
      CREATE TABLE IF NOT EXISTS user_fcm_tokens (
        id         BIGSERIAL PRIMARY KEY,
        user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        fcm_token  TEXT NOT NULL,
        device_info JSONB DEFAULT '{}',
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW(),
        UNIQUE(user_id, fcm_token)
      );

      -- Per-user alert type preferences
      CREATE TABLE IF NOT EXISTS user_alert_preferences (
        user_id     UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        preferences JSONB NOT NULL DEFAULT '{"sos":true,"panic":true,"crash":true,"accident":true,"tow":true,"power_cut":true,"theft":true,"theft_alarm":true,"overspeed":true,"harsh_braking":true,"harsh_acceleration":true,"geofence_enter":true,"geofence_exit":true,"low_battery":true,"ignition_on":true,"ignition_off":true,"idle":false,"parking":true,"trip_started":true,"trip_ended":true,"route_deviation":true,"stopped":false,"idle_duration_mins":60,"parking_duration_mins":60}',
        updated_at  TIMESTAMP DEFAULT NOW()
      );

      -- Per-user custom vehicle display serial ordering (synced between Web & Mobile)
      CREATE TABLE IF NOT EXISTS user_vehicle_order (
        user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        vehicle_id UUID NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
        serial_no  INTEGER NOT NULL CHECK (serial_no > 0),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (user_id, vehicle_id),
        CONSTRAINT uq_user_vehicle_order_serial UNIQUE (user_id, serial_no) DEFERRABLE INITIALLY DEFERRED
      );
      CREATE INDEX IF NOT EXISTS idx_user_vehicle_order_user_serial ON user_vehicle_order(user_id, serial_no);

      -- Vehicle latest state immobilizer columns
      ALTER TABLE vehicle_latest_state ADD COLUMN IF NOT EXISTS is_immobilized BOOLEAN DEFAULT FALSE;
      ALTER TABLE vehicle_latest_state ADD COLUMN IF NOT EXISTS immobilizer_updated_at TIMESTAMP;
      ALTER TABLE vehicle_latest_state ADD COLUMN IF NOT EXISTS battery SMALLINT;

      -- Today distance tracking (resets each day at midnight IST)
      ALTER TABLE vehicle_latest_state ADD COLUMN IF NOT EXISTS today_distance NUMERIC(10,3) DEFAULT 0;
      ALTER TABLE vehicle_latest_state ADD COLUMN IF NOT EXISTS today_distance_date DATE;
      ALTER TABLE vehicle_latest_state ADD COLUMN IF NOT EXISTS today_start_odometer NUMERIC(15,3);

      -- OBD Telemetry Columns
      ALTER TABLE vehicle_latest_state ADD COLUMN IF NOT EXISTS rpm INTEGER;
      ALTER TABLE vehicle_latest_state ADD COLUMN IF NOT EXISTS coolant_temp SMALLINT;
      ALTER TABLE vehicle_latest_state ADD COLUMN IF NOT EXISTS throttle SMALLINT;
      ALTER TABLE vehicle_latest_state ADD COLUMN IF NOT EXISTS obd_data JSONB DEFAULT '{}'::jsonb;

      ALTER TABLE gps_points ADD COLUMN IF NOT EXISTS rpm INTEGER;
      ALTER TABLE gps_points ADD COLUMN IF NOT EXISTS coolant_temp SMALLINT;
      ALTER TABLE gps_points ADD COLUMN IF NOT EXISTS throttle SMALLINT;
      ALTER TABLE gps_points ADD COLUMN IF NOT EXISTS obd_data JSONB;

      -- Geofences columns and vehicle_geofences mapping table
      ALTER TABLE geofences ADD COLUMN IF NOT EXISTS color VARCHAR(50) DEFAULT '#3B82F6';
      ALTER TABLE geofences ADD COLUMN IF NOT EXISTS alert_on_enter BOOLEAN DEFAULT TRUE;
      ALTER TABLE geofences ADD COLUMN IF NOT EXISTS alert_on_exit BOOLEAN DEFAULT TRUE;
      ALTER TABLE geofences ADD COLUMN IF NOT EXISTS notification_time VARCHAR(50) DEFAULT '00:00';

      CREATE TABLE IF NOT EXISTS vehicle_geofences (
        vehicle_id UUID NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
        geofence_id UUID NOT NULL REFERENCES geofences(id) ON DELETE CASCADE,
        assigned_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (vehicle_id, geofence_id)
      );
      CREATE INDEX IF NOT EXISTS idx_vehicle_geofences_vehicle ON vehicle_geofences(vehicle_id);
      CREATE INDEX IF NOT EXISTS idx_vehicle_geofences_geofence ON vehicle_geofences(geofence_id);

      -- User-defined trips table
      CREATE TABLE IF NOT EXISTS trips (
        id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        vehicle_id    UUID NOT NULL REFERENCES vehicles(id),
        route_id      UUID REFERENCES routes(id),
        created_by    UUID REFERENCES users(id),
        name          VARCHAR(255) NOT NULL,
        origin        VARCHAR(500),
        destination   VARCHAR(500),
        status        VARCHAR(20) DEFAULT 'planned',
        start_time    TIMESTAMPTZ,
        end_time      TIMESTAMPTZ,
        start_lat     NUMERIC(10,7),
        start_lng     NUMERIC(10,7),
        end_lat       NUMERIC(10,7),
        end_lng       NUMERIC(10,7),
        distance_km   NUMERIC(10,3) DEFAULT 0,
        max_speed     SMALLINT DEFAULT 0,
        avg_speed     NUMERIC(5,1) DEFAULT 0,
        duration_secs INTEGER,
        point_count   INTEGER DEFAULT 0,
        notes         TEXT,
        created_at    TIMESTAMPTZ DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_trips_vehicle_id ON trips(vehicle_id);
      CREATE INDEX IF NOT EXISTS idx_trips_status ON trips(status);
      CREATE INDEX IF NOT EXISTS idx_trips_start_time ON trips(start_time);

      -- ── Civil Supply / Third-Party API additions ─────────────────────────────
      CREATE TABLE IF NOT EXISTS api_keys (
        id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        org_id        UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        key_hash      TEXT NOT NULL UNIQUE,
        key_prefix    VARCHAR(12) NOT NULL,
        name          TEXT NOT NULL,
        is_active     BOOLEAN NOT NULL DEFAULT TRUE,
        last_used_at  TIMESTAMPTZ,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        created_by    UUID REFERENCES users(id) ON DELETE SET NULL
      );
      CREATE INDEX IF NOT EXISTS idx_api_keys_key_hash ON api_keys(key_hash);
      CREATE INDEX IF NOT EXISTS idx_api_keys_org_id   ON api_keys(org_id);

      -- Scope an API key to a specific group (NULL = org-wide access, unchanged behaviour)
      ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS group_id UUID REFERENCES groups(id) ON DELETE SET NULL;

      -- Webhook subscriptions: where to push GPS updates for each client
      CREATE TABLE IF NOT EXISTS webhook_subscriptions (
        id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        org_id      UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        group_id    UUID REFERENCES groups(id) ON DELETE SET NULL,
        url         TEXT NOT NULL,
        secret      TEXT,
        label       VARCHAR(255),
        is_active   BOOLEAN NOT NULL DEFAULT TRUE,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_webhook_subs_org   ON webhook_subscriptions(org_id);
      CREATE INDEX IF NOT EXISTS idx_webhook_subs_group ON webhook_subscriptions(group_id);

      -- Delivery log: audit trail for every webhook attempt
      CREATE TABLE IF NOT EXISTS webhook_delivery_log (
        id                BIGSERIAL PRIMARY KEY,
        subscription_id   UUID REFERENCES webhook_subscriptions(id) ON DELETE CASCADE,
        attempt           SMALLINT NOT NULL DEFAULT 1,
        status_code       SMALLINT,
        error             TEXT,
        delivered_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_webhook_log_sub ON webhook_delivery_log(subscription_id);

      -- Vehicle / Mining Registrations multi-step form table
      CREATE TABLE IF NOT EXISTS mining_registrations (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        org_id UUID REFERENCES organizations(id) ON DELETE SET NULL,
        user_id UUID REFERENCES users(id) ON DELETE SET NULL,
        asm_tsl_phone VARCHAR(20) NOT NULL,
        device_model VARCHAR(100) NOT NULL,
        vehicle_number VARCHAR(50) NOT NULL,
        imei_number VARCHAR(20),
        engine_number VARCHAR(100) NOT NULL,
        chassis_number VARCHAR(100) NOT NULL,
        manufacturing_year INT NOT NULL,
        vehicle_manufacturer VARCHAR(100) NOT NULL,
        customer_name VARCHAR(150) NOT NULL,
        customer_phone VARCHAR(20) NOT NULL,
        fo_address TEXT NOT NULL,
        aadhar_number VARCHAR(20) NOT NULL,
        vehicle_number_photo_url TEXT NOT NULL,
        rc_copy_photo_url TEXT NOT NULL,
        aadhar_copy_photo_url TEXT NOT NULL,
        installer_name VARCHAR(150) NOT NULL,
        request_type VARCHAR(100) NOT NULL,
        submitted_by_email VARCHAR(150) NOT NULL,
        send_email_copy BOOLEAN DEFAULT TRUE,
        status VARCHAR(50) DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED', 'IN_REVIEW')),
        admin_notes TEXT,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS idx_mining_reg_org_id ON mining_registrations(org_id);
      CREATE INDEX IF NOT EXISTS idx_mining_reg_user_id ON mining_registrations(user_id);
      CREATE INDEX IF NOT EXISTS idx_mining_reg_status ON mining_registrations(status);
      CREATE INDEX IF NOT EXISTS idx_mining_reg_vehicle_number ON mining_registrations(vehicle_number);
      CREATE INDEX IF NOT EXISTS idx_mining_reg_imei ON mining_registrations(imei_number);
      CREATE INDEX IF NOT EXISTS idx_mining_reg_created_at ON mining_registrations(created_at DESC);
    `);
      console.log('[BOOT] Database tables & migrations verified');
    } catch (migErr) {
      console.warn('[BOOT] Database schema verification warning (non-fatal):', migErr.message);
    }

    // Auto-sync any unprovisioned Google Form registrations into live devices and vehicles
    await MiningRegistrationController.syncUnprovisionedRegistrations();

    // 1. Initialize Socket.io room handlers
    trackingSocket.init(io);
    console.log('[BOOT] Socket.io event handlers configured');

    // Start 24h Support Ticket SLA monitor
    require('./jobs/ticketSlaMonitor').start(io);


    // 2. Start Redis subscribers for background processing
    if (process.env.RUN_SUBSCRIBERS !== 'false') {
      await locationSubscriber.start(io);
      await alertSubscriber.start(io);
      console.log('[BOOT] Redis subscribers started');
    } else {
      console.log('[BOOT] Redis subscribers disabled here (running in fueltracks-worker)');
    }

    // 3. Start Express server
    server.listen(env.API_PORT, '0.0.0.0', () => {
      console.log('============================================================');
      console.log(`  FUELTRACKS BACKEND API`);
      console.log(`  Listening on port ${env.API_PORT}`);
      console.log(`  Environment: ${env.NODE_ENV}`);
      console.log(`  PostgreSQL: ${env.DB_HOST}:${env.DB_PORT}`);
      console.log(`  Redis Cache: ${env.REDIS_HOST}:${env.REDIS_PORT}`);
      console.log(`  Rate limiting: enabled`);
      console.log('============================================================');
      
      // BN-2: Staggered try/catch geofence warmup that never blocks startup
      const warmGeofenceCache = async () => {
        try {
          const GeofenceModel = require('./models/geofenceModel');
          const vehicles = await db.query('SELECT id FROM vehicles WHERE is_active = TRUE');
          for (const v of vehicles.rows) {
            await GeofenceModel.findGeofencesForVehicle(v.id).catch(() => {});
            await new Promise(r => setTimeout(r, 20)); // throttle
          }
          console.log(`[WARMUP] Geofence cache warmed for ${vehicles.rowCount} vehicles.`);
        } catch (err) {
          console.error('[WARMUP] Geofence warmup error:', err.message);
        }
      };
      warmGeofenceCache();
    });

    // 4. Start Background Offline Checker
    setInterval(async () => {
      try {
        const result = await db.query(`
          WITH updated AS (
            UPDATE vehicle_latest_state vls
            SET is_online = FALSE 
            FROM vehicles v
            WHERE vls.vehicle_id = v.id
              AND vls.is_online = TRUE 
              AND vls.last_seen < NOW() - INTERVAL '1 hour'
              AND NOT (
                (vls.ignition = FALSE OR vls.ignition IS NULL)
                AND (vls.speed <= 2.0 OR vls.speed IS NULL)
                AND vls.last_seen >= NOW() - INTERVAL '24 hours'
              )
            RETURNING vls.vehicle_id
          )
          SELECT u.vehicle_id, v.org_id 
          FROM updated u
          JOIN vehicles v ON u.vehicle_id = v.id;
        `);
        if (result.rowCount > 0) {
          console.log(`[CRON] Marked ${result.rowCount} vehicles as OFFLINE due to inactivity.`);
          // Notify connected clients that these vehicles went offline
          result.rows.forEach(row => {
            const payload = {
              vehicleId: row.vehicle_id,
              is_online: false
            };
            if (row.org_id) {
              io.to(`org:${row.org_id}`).emit('fleet:update', payload);
            }
            io.to(`vehicle:${row.vehicle_id}`).emit('fleet:update', payload);
          });
        }
      } catch (err) {
        console.error('[CRON] Offline checker error:', err.message);
      }
    }, 60000); // Run every 60 seconds

    // 4.5 Log DB Pool Stats
    setInterval(() => {
      console.log(`[POOL_STATS] API - Total: ${db.pool.totalCount}, Idle: ${db.pool.idleCount}, Waiting: ${db.pool.waitingCount}`);
      console.log(`[POOL_STATS] GPS - Total: ${db.gpsPool.totalCount}, Idle: ${db.gpsPool.idleCount}, Waiting: ${db.gpsPool.waitingCount}`);
    }, 60000); // Run every 60 seconds

    // 4.6 Midnight Reset for Today Distance on Inactive/Overnight Vehicles
    const resetStaleTodayDistance = async () => {
      try {
        const resetRes = await db.query(`
          UPDATE vehicle_latest_state
          SET today_distance = 0,
              today_distance_date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date
          WHERE today_distance_date IS DISTINCT FROM (NOW() AT TIME ZONE 'Asia/Kolkata')::date
             OR today_distance_date IS NULL
        `);
        if (resetRes.rowCount > 0) {
          console.log(`[CRON] Reset stale today_distance to 0 for ${resetRes.rowCount} vehicles.`);
        }
      } catch (err) {
        console.error('[CRON] Error resetting stale today_distance:', err.message);
      }
    };
    // Run once immediately at startup
    await resetStaleTodayDistance();
    // Run periodically every 60 seconds (catching midnight rollover IST)
    setInterval(resetStaleTodayDistance, 60000);

    // 5b. Flush active trip stats from Redis → DB every 5 minutes (crash safety)
    setInterval(async () => {
      try {
        await tripController.flushActiveTripsToDb();
      } catch (err) {
        console.error('[CRON] Trip flush error:', err.message);
      }
    }, 5 * 60 * 1000);

    // 5c. WhatsApp Outbox Worker (processes queued WhatsApp alert & report messages)
    if (env.WHATSAPP_ENABLED) {
      try {
        whatsappWorker.start(3000);
      } catch (waErr) {
        console.error('[WHATSAPP-WORKER] Startup warning:', waErr.message);
      }
    }

    // 5d. Daily Fleet Pre-Aggregator Rollup Scheduler (triggers at 00:05 IST)
    try {
      const dailyRollupService = require('./services/dailyRollupService');
      dailyRollupService.startScheduler();
    } catch (rollupErr) {
      console.error('[DAILY-ROLLUP] Scheduler startup error:', rollupErr.message);
    }

  } catch (err) {
    console.error('[BOOT] Bootstrap failed:', err);
    process.exit(1);
  }
}

bootstrap();

// Graceful Shutdown
async function shutdown() {
  console.log('\n[SERVER] Shutting down gracefully...');
  server.close(async () => {
    try {
      await locationSubscriber.stop();
      await alertSubscriber.stop();
      try { whatsappWorker.stop(); } catch (_) {}
      await redisConfig.redis.quit();
      await db.pool.end();
      console.log('[SERVER] Connections closed. Exit complete.');
      process.exit(0);
    } catch (err) {
      console.error('[SERVER] Error during shutdown:', err);
      process.exit(1);
    }
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

// ============================================================
// PROCESS-LEVEL ERROR GUARDS
// Catch any exception that escapes a try/catch.
// uncaughtException triggers graceful shutdown so PM2 can restart cleanly.
// unhandledRejection is logged but non-fatal — a single missed .catch()
// should not take down the whole server in production.
// ============================================================
process.on('uncaughtException', (err) => {
  console.error('[SERVER] Uncaught exception — initiating graceful shutdown:', err.stack || err.message);
  shutdown();
});

process.on('unhandledRejection', (reason) => {
  console.error('[SERVER] Unhandled promise rejection (non-fatal, logged for investigation):', reason);
});


const { runDailyEmailReports } = require('./jobs/dailyEmailReportJob');
let _dailyReportRunning = false;
setInterval(() => {
  if (_dailyReportRunning) return;
  _dailyReportRunning = true;
  runDailyEmailReports()
    .catch((err) => console.error('[DAILY-REPORT-SCHEDULER] Error:', err.message))
    .finally(() => { _dailyReportRunning = false; });
}, 60 * 1000);

module.exports = { app, server, io };
