// ============================================================
// DAILY REPORT ROLLUP SERVICE (dailyRollupService.js)
// Production-grade pre-aggregator for vehicle daily metrics.
// Runs every night after midnight (IST) in low-impact micro-batches.
// Pre-calculates distance, run time, fuel, speed, and addresses so
// 30-day and 90-day reports render in < 5ms without raw point scans.
// ============================================================

const { Pool } = require('pg');
const env = require('../config/env');
const geocodeUtils = require('../utils/geocodeUtils');
const fuelDailyService = require('./fuelDailyService');

// Dedicated rollup pool with statement_timeout = 0 — same pattern as the
// archiver jobs. Nightly full-day scans legitimately exceed the API pool's
// 10s statement_timeout for high-frequency vehicles; keeping them off the
// API pool also guarantees zero impact on request latency.
const rollupPool = new Pool({
  host: env.DB_HOST,
  port: env.DB_PORT,
  database: env.DB_NAME,
  user: env.DB_USER,
  password: env.DB_PASS,
  max: 10,
  idleTimeoutMillis: 60000,
  connectionTimeoutMillis: 10000,
  options: '-c timezone=UTC -c statement_timeout=0'
});

async function rollupQuery(text, params) {
  const start = Date.now();
  try {
    const result = await rollupPool.query(text, params);
    const duration = Date.now() - start;
    if (duration > 5000) {
      console.warn(`[ROLLUP-DB] Slow query (${duration}ms)`);
    }
    return result;
  } catch (err) {
    console.error(`[ROLLUP-DB] Query error: ${err.message}`);
    throw err;
  }
}

// PostgreSQL Haversine segment computation with outlier filters
const HAVERSINE_SEGMENT_KM = `
  CASE
    WHEN prev_lat IS NOT NULL AND prev_lng IS NOT NULL
         AND prev_time IS NOT NULL
         AND EXTRACT(EPOCH FROM (device_time - prev_time)) < 600
         AND (6371 * acos(GREATEST(-1.0, LEAST(1.0,
               cos(radians(prev_lat)) * cos(radians(lat)) *
               cos(radians(lng) - radians(prev_lng)) +
               sin(radians(prev_lat)) * sin(radians(lat))
             )))) < 5
    THEN 6371 * acos(GREATEST(-1.0, LEAST(1.0,
           cos(radians(prev_lat)) * cos(radians(lat)) *
           cos(radians(lng) - radians(prev_lng)) +
           sin(radians(prev_lat)) * sin(radians(lat))
         )))
    ELSE 0
  END
`;

class DailyRollupService {
  constructor() {
    this.isRunning = false;
    this.timer = null;
  }

  /**
   * Rolls up metrics for a single vehicle for a specific calendar date (IST).
   * @param {string} vehicleId UUID
   * @param {string} dateStr 'YYYY-MM-DD'
   */
  async rollupVehicleForDate(vehicleId, dateStr, opts = {}) {
    // opts.geocode === false skips reverse-geocoding (fleet-wide nightly path);
    // existing start_address/end_address values are preserved via COALESCE upsert.
    const doGeocode = opts.geocode !== false;
    // IST Day boundaries converted to UTC timestamps (Asia/Kolkata is UTC+5:30)
    // 00:00:00 IST is previous day 18:30:00 UTC
    // 23:59:59 IST is current day 18:29:59.999 UTC
    const istStartMs = Date.parse(`${dateStr}T00:00:00+05:30`);
    const istEndMs = Date.parse(`${dateStr}T23:59:59.999+05:30`);
    const startUtcStr = new Date(istStartMs).toISOString().replace('T', ' ').replace('Z', '');
    const endUtcStr = new Date(istEndMs).toISOString().replace('T', ' ').replace('Z', '');

    // Step 1: Rapidly check if vehicle had any moving or ignition activity on this date
    // (Filtering out stationary parked packets avoids scanning 25,000+ identical points)
    const query = `
      WITH raw AS (
        SELECT
          lat, lng, speed, fuel, ignition, odometer, device_time,
          LAG(lat) OVER (ORDER BY device_time) AS prev_lat,
          LAG(lng) OVER (ORDER BY device_time) AS prev_lng,
          LAG(device_time) OVER (ORDER BY device_time) AS prev_time,
          EXTRACT(EPOCH FROM (device_time - LAG(device_time) OVER (ORDER BY device_time))) AS step_sec
        FROM gps_points
        WHERE vehicle_id = $1
          AND device_time >= $2::timestamp AND device_time <= $3::timestamp
          AND (speed > 0 OR ignition = true)
      ),
      with_segments AS (
        SELECT
          lat, lng, speed, fuel, ignition, odometer, device_time,
          ${HAVERSINE_SEGMENT_KM} AS segment_km,
          CASE WHEN step_sec > 0 AND step_sec < 600 THEN step_sec ELSE 0 END AS valid_step_sec
        FROM raw
      )
      SELECT
        COUNT(*) AS active_point_count,
        -- Metrics aligned with dashboard today_distance / report canon:
        -- distance = Haversine segments >10m counted only when speed>2 OR ignition ON
        -- (filters stationary GPS drift on high-frequency trackers);
        -- Moving = ignition AND speed>5; Idle = ignition AND speed<=5;
        -- Parked = remainder of the 86400s day.
        ROUND(COALESCE(SUM(CASE WHEN (COALESCE(speed, 0) > 2 OR ignition = true) AND segment_km > 0.010 THEN segment_km ELSE 0 END), 0)::numeric, 2) AS total_km,
        ROUND(COALESCE(SUM(CASE WHEN ignition = true AND COALESCE(speed, 0) > 5 THEN valid_step_sec ELSE 0 END), 0)::numeric) AS moving_time_sec,
        ROUND(COALESCE(SUM(CASE WHEN ignition = true AND COALESCE(speed, 0) <= 5 THEN valid_step_sec ELSE 0 END), 0)::numeric) AS idle_time_sec,
        COALESCE(MAX(speed), 0) AS max_speed,
        ROUND(COALESCE(AVG(CASE WHEN ignition = true AND COALESCE(speed, 0) > 5 THEN speed ELSE NULL END), 0)::numeric, 1) AS avg_speed,
        COALESCE((ARRAY_AGG(odometer ORDER BY device_time ASC) FILTER (WHERE odometer IS NOT NULL AND odometer > 0))[1], 0) AS start_odometer,
        COALESCE((ARRAY_AGG(odometer ORDER BY device_time DESC) FILTER (WHERE odometer IS NOT NULL AND odometer > 0))[1], 0) AS end_odometer,
        COALESCE((ARRAY_AGG(fuel ORDER BY device_time ASC) FILTER (WHERE fuel IS NOT NULL AND fuel > 0))[1], 0) AS start_fuel,
        COALESCE((ARRAY_AGG(fuel ORDER BY device_time DESC) FILTER (WHERE fuel IS NOT NULL AND fuel > 0))[1], 0) AS end_fuel,
        (ARRAY_AGG(lat ORDER BY device_time ASC) FILTER (WHERE lat IS NOT NULL AND lat <> 0))[1] AS first_lat,
        (ARRAY_AGG(lng ORDER BY device_time ASC) FILTER (WHERE lng IS NOT NULL AND lng <> 0))[1] AS first_lng,
        (ARRAY_AGG(lat ORDER BY device_time DESC) FILTER (WHERE lat IS NOT NULL AND lat <> 0))[1] AS last_lat,
        (ARRAY_AGG(lng ORDER BY device_time DESC) FILTER (WHERE lng IS NOT NULL AND lng <> 0))[1] AS last_lng,
        COUNT(CASE WHEN speed > 60 THEN 1 ELSE NULL END) AS overspeed_count
      FROM with_segments;
    `;

    try {
      const res = await rollupQuery(query, [vehicleId, startUtcStr, endUtcStr]);
      const r = res.rows[0];

      // Quick check: did vehicle report at all on this day?
      const checkTotalRes = await rollupQuery(
        `SELECT 1 FROM gps_points WHERE vehicle_id = $1 AND device_time >= $2::timestamp AND device_time <= $3::timestamp LIMIT 1`,
        [vehicleId, startUtcStr, endUtcStr]
      );
      const totalPoints = checkTotalRes.rows.length;

      if (totalPoints === 0) {
        return { vehicleId, date: dateStr, status: 'NO_DATA' };
      }

      const totalKm = parseFloat(r?.total_km) || 0;
      const movingTimeSec = parseInt(r?.moving_time_sec, 10) || 0;
      const idleTimeSec = parseInt(r?.idle_time_sec, 10) || 0;
      // Parked time is whatever remaining time in the 86400s day
      const parkedTimeSec = Math.max(0, 86400 - (movingTimeSec + idleTimeSec));
      const maxSpeed = parseFloat(r?.max_speed) || 0;
      const avgSpeed = parseFloat(r?.avg_speed) || 0;
      const startOdo = parseFloat(r?.start_odometer) || null;
      const endOdo = parseFloat(r?.end_odometer) || null;
      const startFuel = parseFloat(r?.start_fuel) || 0;
      const endFuel = parseFloat(r?.end_fuel) || 0;
      const fuelConsumed = startFuel > endFuel ? Math.round((startFuel - endFuel) * 10) / 10 : 0;
      const overspeedCount = parseInt(r?.overspeed_count, 10) || 0;

      // Geocode start/end locations non-blockingly (fails gracefully without stalling rollup)
      let startAddress = null;
      let endAddress = null;
      if (doGeocode) {
        try {
          if (r?.first_lat && r?.first_lng) {
            startAddress = await geocodeUtils.getAddress(r.first_lat, r.first_lng);
          }
          if (r?.last_lat && r?.last_lng) {
            endAddress = await geocodeUtils.getAddress(r.last_lat, r.last_lng);
          }
        } catch (_) {}
      }

      // Idempotent upsert into vehicle_daily_summary
      await rollupQuery(
        `INSERT INTO vehicle_daily_summary (
          vehicle_id, report_date, total_km, moving_time_sec, idle_time_sec,
          parked_time_sec, max_speed, avg_speed, start_odometer, end_odometer,
          start_address, end_address, fuel_consumed_litres, overspeed_count,
          created_at, updated_at
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, NOW(), NOW()
        )
        ON CONFLICT (vehicle_id, report_date) DO UPDATE SET
          total_km = EXCLUDED.total_km,
          moving_time_sec = EXCLUDED.moving_time_sec,
          idle_time_sec = EXCLUDED.idle_time_sec,
          parked_time_sec = EXCLUDED.parked_time_sec,
          max_speed = EXCLUDED.max_speed,
          avg_speed = EXCLUDED.avg_speed,
          start_odometer = EXCLUDED.start_odometer,
          end_odometer = EXCLUDED.end_odometer,
          start_address = COALESCE(EXCLUDED.start_address, vehicle_daily_summary.start_address),
          end_address = COALESCE(EXCLUDED.end_address, vehicle_daily_summary.end_address),
          fuel_consumed_litres = EXCLUDED.fuel_consumed_litres,
          overspeed_count = EXCLUDED.overspeed_count,
          updated_at = NOW();`,
        [
          vehicleId, dateStr, totalKm, movingTimeSec, idleTimeSec,
          parkedTimeSec, maxSpeed, avgSpeed, startOdo, endOdo,
          startAddress, endAddress, fuelConsumed, overspeedCount
        ]
      );

      // Fuel daily pass: run the same fuelFilterEngine used by live reports
      // over the full day's points and store per-day fuel metrics + events in
      // vehicle_fuel_daily. Runs on its own pool; failures never break the
      // summary rollup. Skipped entirely for vehicles without fuel capability
      // or with zero points that day (computeFuelDay handles both).
      let fuelStatus = 'SKIPPED';
      try {
        const vRes = await rollupQuery(
          `SELECT id, name, model, metadata FROM vehicles WHERE id = $1`,
          [vehicleId]
        );
        if (vRes.rows.length > 0) {
          const fuelRes = await fuelDailyService.computeFuelDay(vRes.rows[0], dateStr);
          fuelStatus = fuelRes.status;
        }
      } catch (fuelErr) {
        console.error(`[DAILY-ROLLUP] Fuel pass failed for ${vehicleId} ${dateStr}:`, fuelErr.message);
        fuelStatus = 'FUEL_ERROR';
      }

      return { vehicleId, date: dateStr, status: 'ROLLED_UP', totalKm, fuelStatus };
    } catch (err) {
      console.error(`[DAILY-ROLLUP] Error rolling up vehicle ${vehicleId} for ${dateStr}:`, err.message);
      return { vehicleId, date: dateStr, status: 'ERROR', error: err.message };
    }
  }

  /**
   * Processes all active fleet vehicles for a date (IST) by delegating to
   * rollupVehicleForDate in small concurrent batches.
   *
   * Replaces the previous gps_points_hourly continuous-aggregate path which
   * (a) rolled up the UTC day instead of the IST day (bucket labels are UTC),
   * (b) missed the last ~1h of the day due to aggregate materialization lag
   *     (rollup fires 00:05 IST, end_offset=1h),
   * (c) used MAX(odometer)-MIN(odometer) per hour instead of Haversine, and
   * (d) classified time in whole-hour buckets producing idle_time_sec=0 for
   *     ~half the fleet. The per-vehicle raw-scan path is the same code that
   *     produced the verified-correct manual backfills.
   *
   * Geocoding is skipped (opts.geocode=false) to keep the fleet run inside the
   * 00:05-00:35 IST window; existing addresses are preserved by the upsert.
   * @param {string} dateStr 'YYYY-MM-DD'
   */
  async rollupAllVehiclesForDate(dateStr) {
    if (this.isRunning) {
      console.warn(`[DAILY-ROLLUP] Rollup already running. Skipping trigger.`);
      return;
    }
    this.isRunning = true;
    const startTime = Date.now();
    console.log(`[DAILY-ROLLUP] Starting daily rollup for date: ${dateStr}`);

    const FLEET_CONCURRENCY = 10;
    const BATCH_LOG_EVERY = 20;

    try {
      const vRes = await rollupQuery(`SELECT id FROM vehicles WHERE is_active = TRUE`);
      const vehicleIds = vRes.rows.map(r => r.id);
      let done = 0;
      let errors = 0;
      let noData = 0;

      for (let i = 0; i < vehicleIds.length; i += FLEET_CONCURRENCY) {
        const batch = vehicleIds.slice(i, i + FLEET_CONCURRENCY);
        await Promise.all(batch.map(async (vid) => {
          try {
            const r = await this.rollupVehicleForDate(vid, dateStr, { geocode: false });
            if (r.status === 'ERROR') errors++;
            else if (r.status === 'NO_DATA') noData++;
          } catch (_) {
            errors++;
          }
          done++;
        }));
        if (Math.floor(done / FLEET_CONCURRENCY) % BATCH_LOG_EVERY === 0) {
          console.log(`[DAILY-ROLLUP] ${dateStr}: ${done}/${vehicleIds.length} vehicles processed (${errors} errors) in ${Date.now() - startTime}ms`);
        }
      }

      const durationMs = Date.now() - startTime;
      console.log(`[DAILY-ROLLUP] Completed fleet rollup for ${dateStr}: ${done} vehicles (${noData} no-data, ${errors} errors) in ${durationMs}ms.`);
    } catch (err) {
      console.error(`[DAILY-ROLLUP] Fatal error during fleet rollup:`, err.message);
    } finally {
      this.isRunning = false;
    }
  }

  /**
   * Helper to rollup yesterday's completed day.
   */
  async rollupYesterday() {
    // Current date minus 1 day in Asia/Kolkata
    const now = new Date();
    const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const dateStr = yesterday.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    await this.rollupAllVehiclesForDate(dateStr);
  }

  /**
   * Starts a non-intrusive scheduler that triggers once a day shortly after midnight IST.
   */
  startScheduler() {
    if (this.timer) return;

    let lastCompletedDate = null;

    this.timer = setInterval(async () => {
      // Check current time in IST.
      // FIX 2026-12-01: compute IST via fixed UTC+5:30 offset instead of
      // toLocaleTimeString — on this Node/ICU build hour12:false returns
      // "24:05:00" at IST midnight, so `hh === 0` was never true and the
      // rollup silently never ran (vehicle_daily_summary stuck at Nov 29).
      const istDate = new Date(Date.now() + (5.5 * 60 * 60 * 1000));
      const hh = istDate.getUTCHours();
      const mm = istDate.getUTCMinutes();
      const istDateStr = istDate.toISOString().slice(0, 10);
      const istTimeStr = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;

      // Run between 00:05 and 00:35 IST
      if (hh === 0 && mm >= 5 && mm <= 35) {
        if (lastCompletedDate !== istDateStr) {
          console.log(`[DAILY-ROLLUP-SCHEDULER] Midnight trigger reached at ${istTimeStr} IST.`);
          lastCompletedDate = istDateStr;
          await this.rollupYesterday();
        }
      }
    }, 60000); // Check every minute

    console.log('[DAILY-ROLLUP] Nightly rollup scheduler armed (triggers daily at 00:05 IST).');
  }

  stopScheduler() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

module.exports = new DailyRollupService();

