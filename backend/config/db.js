// ============================================================
// POSTGRESQL CONNECTION POOL
// TWO isolated pools:
//   - API pool  (max 15): serves HTTP routes, auth, admin queries
//   - GPS pool  (max 10): serves the location subscriber ONLY
//                         so GPS writes NEVER starve login/API
// Total: 25 connections — safe headroom below Postgres max_connections=50
// ============================================================

const { Pool, types } = require('pg');
const env = require('./env');

// Parse PostgreSQL NUMERIC/DECIMAL column types (OID 1700) as floats in JavaScript
types.setTypeParser(1700, (val) => val === null ? null : parseFloat(val));

// Parse PostgreSQL TIMESTAMP WITHOUT TIME ZONE (OID 1114) as UTC
types.setTypeParser(1114, (val) => val === null ? null : new Date(val + 'Z'));

// ── API Pool (for HTTP routes, auth, admin) ────────────────────────────────
const pool = new Pool({
  host: env.DB_HOST,
  port: env.DB_PORT,
  database: env.DB_NAME,
  user: env.DB_USER,
  password: env.DB_PASS,
  max: parseInt(process.env.DB_POOL_API_MAX, 10) || 35, // default 35 (override per process via DB_POOL_API_MAX); scaled to 35 to prevent queue exhaustion during traffic peaks
  idleTimeoutMillis: 30000,         // Release idle connections after 30s
  connectionTimeoutMillis: 8000,    // 8s timeout to buffer transient traffic spikes
  options: '-c timezone=UTC -c statement_timeout=10000', // Kill runaway queries > 10s to safeguard pool
});

pool.on('connect', () => {
  console.log('[DB] New API client connected to PostgreSQL');
});

pool.on('error', (err) => {
  console.error('[DB] Unexpected API pool error:', err.message);
});

// ── GPS Subscriber Pool (for location subscriber ONLY) ────────────────────
// Isolated so a GPS write backlog can never prevent logins.
const gpsPool = new Pool({
  host: env.DB_HOST,
  port: env.DB_PORT,
  database: env.DB_NAME,
  user: env.DB_USER,
  password: env.DB_PASS,
  max: parseInt(process.env.DB_POOL_GPS_MAX, 10) || 25, // default 25 (DB_POOL_GPS_MAX); 25 connections for high-frequency GPS writes
  idleTimeoutMillis: 60000,         // GPS connections can stay longer
  connectionTimeoutMillis: 8000,    // GPS writes can wait up to 8s
  options: '-c timezone=UTC -c statement_timeout=10000',
});

gpsPool.on('connect', () => {
  console.log('[DB] New GPS subscriber client connected to PostgreSQL');
});

gpsPool.on('error', (err) => {
  console.error('[DB] Unexpected GPS pool error:', err.message);
});

/**
 * Execute a SQL query on the API pool (default)
 */
async function query(text, params) {
  const start = Date.now();
  try {
    const result = await pool.query(text, params);
    const duration = Date.now() - start;
    if (duration > 500) {
      console.warn(`[DB] Slow query (${duration}ms): ${text.substring(0, 100)}`);
    }
    return result;
  } catch (err) {
    console.error(`[DB] Query error: ${err.message}`);
    console.error(`[DB] Query: ${text.substring(0, 200)}`);
    throw err;
  }
}

/**
 * Execute a SQL query on the GPS subscriber pool
 * Use this in locationSubscriber.js for all GPS writes
 */
async function gpsQuery(text, params) {
  const start = Date.now();
  try {
    const result = await gpsPool.query(text, params);
    const duration = Date.now() - start;
    if (duration > 500) {
      console.warn(`[DB] Slow GPS query (${duration}ms): ${text.substring(0, 100)}`);
    }
    return result;
  } catch (err) {
    console.error(`[DB] GPS query error: ${err.message}`);
    console.error(`[DB] GPS query: ${text.substring(0, 200)}`);
    throw err;
  }
}

/**
 * Get a client from the API pool for transactions
 */
async function getClient() {
  return pool.connect();
}


// ── Scanner Worker Pool (max 3 connections, lazy) ────────────────────────
let scannerPool = null;
function getScannerPool() {
  if (!scannerPool) {
    scannerPool = new Pool({
      host: env.DB_HOST,
      port: env.DB_PORT,
      database: env.DB_NAME,
      user: env.DB_USER,
      password: env.DB_PASS,
      max: env.DOCUMENT_SCANNER_WORKERS ? Math.min(3, env.DOCUMENT_SCANNER_WORKERS + 1) : 3,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 3000,
      options: '-c timezone=UTC',
    });
    scannerPool.on('error', (err) => {
      console.error('[DB-SCANNER] Unexpected scanner pool error:', err.message);
    });
  }
  return scannerPool;
}

async function scannerQuery(text, params) {
  const p = getScannerPool();
  return p.query(text, params);
}

// ── Dedicated Report Pool (isolated from OLTP API & GPS pools) ───────────
// Heavy 30-day multi-vehicle queries need >10s headroom without blocking live API.
const reportPool = new Pool({
  host: env.DB_HOST,
  port: env.DB_PORT,
  database: env.DB_NAME,
  user: env.DB_USER,
  password: env.DB_PASS,
  max: parseInt(process.env.DB_POOL_REPORT_MAX, 10) || 15, // DB_POOL_REPORT_MAX
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
  options: '-c timezone=UTC -c statement_timeout=60000',
});

reportPool.on('error', (err) => {
  console.error('[DB-REPORT] Unexpected report pool error:', err.message);
});

async function reportQuery(text, params) {
  const start = Date.now();
  try {
    const result = await reportPool.query(text, params);
    const duration = Date.now() - start;
    if (duration > 2000) {
      console.warn(`[DB-REPORT] Slow report query (${duration}ms): ${text.substring(0, 100)}`);
    }
    return result;
  } catch (err) {
    console.error(`[DB-REPORT] Query error: ${err.message}`);
    throw err;
  }
}

module.exports = { query, gpsQuery, reportQuery, getClient, pool, gpsPool, reportPool, getScannerPool, scannerQuery };
