// ============================================================
// FUEL DAILY ROLLUP SERVICE (fuelDailyService.js)
// Pre-aggregates per-vehicle per-IST-day fuel metrics by running the
// SAME fuelFilterEngine used by live reports, on the FULL day's raw
// gps_points. Runs nightly inside dailyRollupService and via the
// backfillFuelDaily job. Writes vehicle_fuel_daily so consolidated
// reports never need to scan raw points for closed days.
// Dedicated pool with statement_timeout = 0 (nightly batch work).
// ============================================================

const { Pool } = require('pg');
const env = require('../config/env');
const fuelFilterEngine = require('./fuelFilterEngine');

const fuelPool = new Pool({
  host: env.DB_HOST,
  port: env.DB_PORT,
  database: env.DB_NAME,
  user: env.DB_USER,
  password: env.DB_PASS,
  max: 8,
  idleTimeoutMillis: 60000,
  connectionTimeoutMillis: 10000,
  options: '-c timezone=UTC -c statement_timeout=0'
});

async function fuelQuery(text, params) {
  const start = Date.now();
  try {
    const result = await fuelPool.query(text, params);
    const duration = Date.now() - start;
    if (duration > 10000) {
      console.warn(`[FUEL-DAILY] Slow query (${duration}ms)`);
    }
    return result;
  } catch (err) {
    console.error(`[FUEL-DAILY] Query error: ${err.message}`);
    throw err;
  }
}

// IST day boundaries -> UTC 'YYYY-MM-DD HH:MM:SS' strings (same convention
// as dailyRollupService: IST = UTC+5:30).
function istDayBoundsUtc(dateStr) {
  const istStartMs = Date.parse(`${dateStr}T00:00:00+05:30`);
  const istEndMs = Date.parse(`${dateStr}T23:59:59.999+05:30`);
  return {
    startUtcStr: new Date(istStartMs).toISOString().replace('T', ' ').replace('Z', ''),
    endUtcStr: new Date(istEndMs).toISOString().replace('T', ' ').replace('Z', '')
  };
}

const ZERO_FUEL_ROW = {
  start_fuel: null,
  end_fuel: null,
  consumption: 0,
  total_refill: 0,
  total_theft: 0,
  distance_km: 0,
  engine_hours: 0,
  kmpl: null,
  lph: null,
  refuels: [],
  thefts: [],
  start_lat: null,
  start_lng: null,
  end_lat: null,
  end_lng: null,
  point_count: 0
};

/**
 * Computes fuel metrics for one vehicle on one IST date and upserts
 * vehicle_fuel_daily. Idempotent (safe to re-run / backfill).
 *
 * @param {Object} vehicle { id, name, model, metadata } (metadata may be jsonb object or string)
 * @param {string} dateStr 'YYYY-MM-DD' (IST calendar date)
 * @returns {Promise<{vehicleId, date, status}>}
 */
async function computeFuelDay(vehicle, dateStr) {
  const vehicleId = vehicle.id;
  const { startUtcStr, endUtcStr } = istDayBoundsUtc(dateStr);

  // Parse metadata once for both the capability gate and the engine.
  let meta = vehicle.metadata || {};
  if (typeof meta === 'string') {
    try { meta = JSON.parse(meta); } catch { meta = {}; }
  }
  const veh = { ...vehicle, metadata: meta, vehicle_name: vehicle.name };

  if (!fuelFilterEngine.hasFuelCapability(veh)) {
    return { vehicleId, date: dateStr, status: 'NO_FUEL_CAPABILITY' };
  }

  // Single indexed scan: total points + fuel-bearing points for the day.
  // total=0 -> vehicle offline (no row, matches vehicle_daily_summary NO_DATA).
  // fuel_pts=0 -> explicit zero row so coverage lines up with summary days.
  const cntRes = await fuelQuery(
    `SELECT COUNT(*)::int AS total_pts,
            COUNT(*) FILTER (WHERE fuel IS NOT NULL AND fuel > 0)::int AS fuel_pts
     FROM gps_points
     WHERE vehicle_id = $1
       AND device_time >= $2::timestamp AND device_time <= $3::timestamp`,
    [vehicleId, startUtcStr, endUtcStr]
  );
  const totalPts = cntRes.rows[0]?.total_pts || 0;
  const fuelPts = cntRes.rows[0]?.fuel_pts || 0;

  if (totalPts === 0) {
    return { vehicleId, date: dateStr, status: 'NO_DATA' };
  }

  let row;
  if (fuelPts === 0) {
    row = { ...ZERO_FUEL_ROW };
  } else {
    const ptsRes = await fuelQuery(
      `SELECT device_time, fuel, speed, ignition, lat, lng, odometer
       FROM gps_points
       WHERE vehicle_id = $1
         AND device_time >= $2::timestamp AND device_time <= $3::timestamp
       ORDER BY device_time ASC`,
      [vehicleId, startUtcStr, endUtcStr]
    );
    const out = fuelFilterEngine.processVehicleFuelHistory(ptsRes.rows, veh);
    row = {
      start_fuel: out.start_fuel,
      end_fuel: out.end_fuel,
      consumption: out.consumption || 0,
      total_refill: out.total_refill || 0,
      total_theft: out.total_theft || 0,
      distance_km: out.distance_travelled || 0,
      engine_hours: Math.round(((out.engine_on_seconds || 0) / 3600) * 100) / 100,
      kmpl: out.kmpl,
      lph: out.lph,
      refuels: out.refuels || [],
      thefts: out.thefts || [],
      start_lat: out.start_lat,
      start_lng: out.start_lng,
      end_lat: out.end_lat,
      end_lng: out.end_lng,
      point_count: ptsRes.rows.length
    };
  }

  await fuelQuery(
    `INSERT INTO vehicle_fuel_daily (
      vehicle_id, report_date, start_fuel, end_fuel, consumption,
      total_refill, total_theft, distance_km, engine_hours, kmpl, lph,
      refuels, thefts, start_lat, start_lng, end_lat, end_lng,
      point_count, computed_at
    ) VALUES (
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,NOW()
    )
    ON CONFLICT (vehicle_id, report_date) DO UPDATE SET
      start_fuel = EXCLUDED.start_fuel,
      end_fuel = EXCLUDED.end_fuel,
      consumption = EXCLUDED.consumption,
      total_refill = EXCLUDED.total_refill,
      total_theft = EXCLUDED.total_theft,
      distance_km = EXCLUDED.distance_km,
      engine_hours = EXCLUDED.engine_hours,
      kmpl = EXCLUDED.kmpl,
      lph = EXCLUDED.lph,
      refuels = EXCLUDED.refuels,
      thefts = EXCLUDED.thefts,
      start_lat = EXCLUDED.start_lat,
      start_lng = EXCLUDED.start_lng,
      end_lat = EXCLUDED.end_lat,
      end_lng = EXCLUDED.end_lng,
      point_count = EXCLUDED.point_count,
      computed_at = NOW()`,
    [
      vehicleId, dateStr,
      row.start_fuel, row.end_fuel, row.consumption,
      row.total_refill, row.total_theft, row.distance_km, row.engine_hours,
      row.kmpl, row.lph,
      JSON.stringify(row.refuels || []), JSON.stringify(row.thefts || []),
      row.start_lat, row.start_lng, row.end_lat, row.end_lng,
      row.point_count
    ]
  );

  return { vehicleId, date: dateStr, status: 'FUEL_ROLLED', consumption: row.consumption };
}

module.exports = {
  fuelPool,
  fuelQuery,
  computeFuelDay,
  hasFuelCapability: fuelFilterEngine.hasFuelCapability
};
