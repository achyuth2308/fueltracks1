const db = require('../../../config/db');
const { isVehicleLicenseExpired } = require('../../../utils/licenseExpiry');

// ─── Shared PostgreSQL Haversine expression ───────────────────────────────────
// Computes distance in km between consecutive GPS points using LAG().
// Guards against floating-point domain errors with GREATEST/LEAST clamp.
// Filters out:
//   - segments with time gap > 10 minutes (signal loss / overnight)
//   - segments > 5 km in one step (teleport / GPS corrupt)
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

/**
 * Merges brief traffic halts (<= 120s / 2 min, whether Idle or momentary Parked)
 * into surrounding 'Moving' intervals.
 * If a vehicle was moving, paused (in traffic, stall, key-cycle, or voltage sag <= 2 min),
 * and resumed moving, the pause is absorbed into the continuous moving segment.
 */
function mergeTrafficIdles(intervals, maxHaltSec = 120) {
  if (!intervals || intervals.length <= 1) return intervals;

  const result = [];
  let i = 0;

  while (i < intervals.length) {
    let cur = { ...intervals[i] };

    if (cur.status === 'Moving') {
      let j = i + 1;
      let accumDuration = cur.duration_seconds;
      let accumDistance = cur.distance || 0;
      let maxSpeed = cur.max_speed || 0;
      let speedTimeProduct = (cur.avg_speed || 0) * (cur.duration_seconds || 1);
      let totalTimeForAvg = cur.duration_seconds || 1;
      let lastEndTime = cur.end_time;
      let lastLat = cur.lat;
      let lastLng = cur.lng;

      while (j < intervals.length) {
        let nextMovingIndex = -1;
        let cumulativePauseSec = 0;

        for (let k = j; k < intervals.length; k++) {
          if (intervals[k].status === 'Moving') {
            nextMovingIndex = k;
            break;
          }
          cumulativePauseSec += (intervals[k].duration_seconds || 0);
          if (cumulativePauseSec > maxHaltSec) {
            break;
          }
        }

        if (nextMovingIndex !== -1 && cumulativePauseSec <= maxHaltSec) {
          for (let m = j; m < nextMovingIndex; m++) {
            accumDuration += (intervals[m].duration_seconds || 0);
            lastEndTime = intervals[m].end_time;
            lastLat = intervals[m].lat || lastLat;
            lastLng = intervals[m].lng || lastLng;
          }

          const nextMoving = intervals[nextMovingIndex];
          accumDuration += (nextMoving.duration_seconds || 0);
          accumDistance += (nextMoving.distance || 0);
          maxSpeed = Math.max(maxSpeed, nextMoving.max_speed || 0);
          speedTimeProduct += (nextMoving.avg_speed || 0) * (nextMoving.duration_seconds || 1);
          totalTimeForAvg += (nextMoving.duration_seconds || 1);
          lastEndTime = nextMoving.end_time;
          lastLat = nextMoving.lat || lastLat;
          lastLng = nextMoving.lng || lastLng;

          j = nextMovingIndex + 1;
        } else {
          break;
        }
      }

      cur.duration_seconds = accumDuration;
      cur.end_time = lastEndTime;
      cur.distance = Math.round(accumDistance * 100) / 100;
      cur.max_speed = Math.round(maxSpeed);
      cur.avg_speed = totalTimeForAvg > 0 ? Math.round(speedTimeProduct / totalTimeForAvg) : cur.avg_speed;
      cur.lat = lastLat;
      cur.lng = lastLng;

      result.push(cur);
      i = j;
    } else {
      result.push(cur);
      i++;
    }
  }

  return result;
}

class ReportRepository {
  /**
   * Trip Report
   * Groups consecutive moving points into trips and computes per-trip distance
   * using Haversine (NOT odometer — odometer is null for buffered packets).
   */
  async getTrips(vehicleId, startDate, endDate) {
    const query = `
      WITH raw AS (
          SELECT
              lat, lng, speed, ignition, device_time,
              LAG(lat)         OVER (ORDER BY device_time) AS prev_lat,
              LAG(lng)         OVER (ORDER BY device_time) AS prev_lng,
              LAG(device_time) OVER (ORDER BY device_time) AS prev_time,
              -- MOVING: ignition ON AND speed > 5 km/h (matches live dashboard logic)
              (ignition = true AND COALESCE(speed, 0) > 5)  AS is_moving
          FROM gps_points
          WHERE vehicle_id = $1
            AND device_time BETWEEN $2 AND $3
      ),
      with_dist AS (
          SELECT *,
              ${HAVERSINE_SEGMENT_KM} AS segment_km
          FROM raw
      ),
      state_changes AS (
          SELECT *,
              CASE WHEN is_moving != LAG(is_moving) OVER (ORDER BY device_time)
                        OR LAG(is_moving) OVER (ORDER BY device_time) IS NULL
              THEN 1 ELSE 0 END AS is_change
          FROM with_dist
      ),
      islands AS (
          SELECT *,
              SUM(is_change) OVER (ORDER BY device_time) AS trip_id
          FROM state_changes
      )
      SELECT
          MIN(device_time)                                          AS start_time,
          MAX(device_time)                                          AS end_time,
          (ARRAY_AGG(lat ORDER BY device_time ASC))[1]             AS start_lat,
          (ARRAY_AGG(lng ORDER BY device_time ASC))[1]             AS start_lng,
          (ARRAY_AGG(lat ORDER BY device_time DESC))[1]            AS end_lat,
          (ARRAY_AGG(lng ORDER BY device_time DESC))[1]            AS end_lng,
          MAX(speed)                                                AS max_speed,
          ROUND(AVG(NULLIF(speed, 0))::numeric, 1)                 AS avg_speed,
          ROUND(SUM(segment_km)::numeric, 2)                       AS distance,
          EXTRACT(EPOCH FROM (MAX(device_time) - MIN(device_time))) AS duration_seconds
      FROM islands
      WHERE is_moving = true
      GROUP BY trip_id
      HAVING EXTRACT(EPOCH FROM (MAX(device_time) - MIN(device_time))) >= 60
         AND ROUND(SUM(segment_km)::numeric, 2) >= 0.05
      ORDER BY start_time;
    `;
    const res = await db.reportQuery(query, [vehicleId, startDate, endDate]);
    const rawLegs = res.rows;
    if (!rawLegs || rawLegs.length <= 1) return rawLegs || [];

    // Merge consecutive driving legs separated only by brief traffic pauses (<= 180s / 3 min)
    const merged = [];
    let cur = { ...rawLegs[0] };

    for (let i = 1; i < rawLegs.length; i++) {
      const next = rawLegs[i];
      const gapSeconds = (new Date(next.start_time) - new Date(cur.end_time)) / 1000;

      // Merge if gap <= 180s (e.g. traffic signal, turn, or junction pause without actual parking)
      if (gapSeconds <= 180) {
        cur.end_time = next.end_time;
        cur.end_lat = next.end_lat;
        cur.end_lng = next.end_lng;
        cur.duration_seconds = Math.round((new Date(cur.end_time) - new Date(cur.start_time)) / 1000);
        cur.distance = Math.round(((parseFloat(cur.distance) || 0) + (parseFloat(next.distance) || 0)) * 100) / 100;
        cur.max_speed = Math.max(parseFloat(cur.max_speed) || 0, parseFloat(next.max_speed) || 0);
        cur.avg_speed = cur.duration_seconds > 0
          ? Math.round((cur.distance / (cur.duration_seconds / 3600)) * 10) / 10
          : cur.avg_speed;
      } else {
        merged.push(cur);
        cur = { ...next };
      }
    }
    merged.push(cur);
    return merged;
  }

  /**
   * Daily Total Trip Report (Full Day Journey from first start to final stop)
   * Collapses intermediate stoppages and summarizes total day journey.
   */
  async getDailyTrips(vehicleId, startDate, endDate) {
    // 1. Fetch all trip segments
    const legs = await this.getTrips(vehicleId, startDate, endDate);
    if (!legs || legs.length === 0) return [];

    // Current date in IST (today is ongoing and not a completed full day)
    const todayIST = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }); // YYYY-MM-DD

    // 2. Group legs by IST date (only completed days, strictly excluding ongoing today)
    const dayGroups = {};
    for (const leg of legs) {
      const legDate = new Date(leg.start_time).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }); // YYYY-MM-DD
      if (legDate >= todayIST) continue; // Exclude incomplete/ongoing today

      if (!dayGroups[legDate]) {
        dayGroups[legDate] = [];
      }
      dayGroups[legDate].push(leg);
    }

    // 3. Aggregate each day's journey
    const dailyJourneys = [];
    for (const [dateStr, dayLegs] of Object.entries(dayGroups)) {
      if (dayLegs.length === 0) continue;

      dayLegs.sort((a, b) => new Date(a.start_time) - new Date(b.start_time));
      const firstLeg = dayLegs[0];
      const lastLeg = dayLegs[dayLegs.length - 1];

      const startTime = firstLeg.start_time;
      const endTime = lastLeg.end_time;
      const startLat = firstLeg.start_lat;
      const startLng = firstLeg.start_lng;
      const endLat = lastLeg.end_lat;
      const endLng = lastLeg.end_lng;

      const totalDistance = Math.round(dayLegs.reduce((sum, l) => sum + (parseFloat(l.distance) || 0), 0) * 100) / 100;
      const drivingSeconds = Math.round(dayLegs.reduce((sum, l) => sum + (parseFloat(l.duration_seconds) || 0), 0));
      const totalSpanSeconds = Math.max(drivingSeconds, Math.round((new Date(endTime) - new Date(startTime)) / 1000));
      const stoppageSeconds = Math.max(0, totalSpanSeconds - drivingSeconds);
      const maxSpeed = Math.max(0, ...dayLegs.map(l => parseFloat(l.max_speed) || 0));
      const avgSpeed = drivingSeconds > 0
        ? Math.round((totalDistance / (drivingSeconds / 3600)) * 10) / 10
        : 0;

      // Build intermediate timeline items (legs + intermediate stops)
      const timeline = [];
      for (let i = 0; i < dayLegs.length; i++) {
        const curLeg = dayLegs[i];
        timeline.push({
          type: 'leg',
          legNumber: i + 1,
          startTime: curLeg.start_time,
          start_time: curLeg.start_time,
          endTime: curLeg.end_time,
          end_time: curLeg.end_time,
          startLat: curLeg.start_lat,
          start_lat: curLeg.start_lat,
          startLng: curLeg.start_lng,
          start_lng: curLeg.start_lng,
          endLat: curLeg.end_lat,
          end_lat: curLeg.end_lat,
          endLng: curLeg.end_lng,
          end_lng: curLeg.end_lng,
          distance: parseFloat(curLeg.distance) || 0,
          distance_km: parseFloat(curLeg.distance) || 0,
          durationSeconds: parseFloat(curLeg.duration_seconds) || 0,
          duration_seconds: parseFloat(curLeg.duration_seconds) || 0,
          maxSpeed: curLeg.max_speed || 0,
          max_speed: curLeg.max_speed || 0,
          avgSpeed: curLeg.avg_speed || 0,
          avg_speed: curLeg.avg_speed || 0
        });

        // If there is a next leg, add the intermediate stop between them
        if (i < dayLegs.length - 1) {
          const nextLeg = dayLegs[i + 1];
          const stopStart = curLeg.end_time;
          const stopEnd = nextLeg.start_time;
          const stopSec = Math.max(0, Math.round((new Date(stopEnd) - new Date(stopStart)) / 1000));
          timeline.push({
            type: 'stop',
            stopNumber: i + 1,
            startTime: stopStart,
            start_time: stopStart,
            endTime: stopEnd,
            end_time: stopEnd,
            lat: curLeg.end_lat,
            start_lat: curLeg.end_lat,
            lng: curLeg.end_lng,
            start_lng: curLeg.end_lng,
            durationSeconds: stopSec,
            duration_seconds: stopSec
          });
        }
      }

      dailyJourneys.push({
        date: dateStr,
        start_time: startTime,
        end_time: endTime,
        start_lat: startLat,
        start_lng: startLng,
        end_lat: endLat,
        end_lng: endLng,
        total_distance: totalDistance,
        driving_seconds: drivingSeconds,
        stoppage_seconds: stoppageSeconds,
        total_span_seconds: totalSpanSeconds,
        stops_count: Math.max(0, dayLegs.length - 1),
        legs_count: dayLegs.length,
        max_speed: maxSpeed,
        avg_speed: avgSpeed,
        timeline
      });
    }

    return dailyJourneys.sort((a, b) => new Date(b.date) - new Date(a.date));
  }

  /**
   * Daily Distance Report
   * Uses Haversine per-point with LAG() partitioned by IST date.
   */
  /**
   * First and last valid GPS point of each IST day (for Daily Distance start/end location).
   * Two index seeks per day via LATERAL; returns { 'YYYY-MM-DD': { start_lat, start_lng, end_lat, end_lng } }.
   */
  async getDailyEndpoints(vehicleId, dates) {
    const out = {};
    if (!dates || dates.length === 0) return out;
    try {
      const res = await db.reportQuery(
        `SELECT d::text AS date, f.lat AS start_lat, f.lng AS start_lng, l.lat AS end_lat, l.lng AS end_lng
         FROM unnest($2::date[]) AS d
         LEFT JOIN LATERAL (
           SELECT lat, lng FROM gps_points
           WHERE vehicle_id = $1 AND lat IS NOT NULL AND lat <> 0
             AND device_time >= (d::text || ' 00:00:00+05:30')::timestamptz
             AND device_time <  ((d + 1)::text || ' 00:00:00+05:30')::timestamptz
           ORDER BY device_time ASC LIMIT 1) f ON true
         LEFT JOIN LATERAL (
           SELECT lat, lng FROM gps_points
           WHERE vehicle_id = $1 AND lat IS NOT NULL AND lat <> 0
             AND device_time >= (d::text || ' 00:00:00+05:30')::timestamptz
             AND device_time <  ((d + 1)::text || ' 00:00:00+05:30')::timestamptz
           ORDER BY device_time DESC LIMIT 1) l ON true`,
        [vehicleId, dates]
      );
      res.rows.forEach(r => {
        if (r.start_lat != null) out[r.date] = {
          start_lat: parseFloat(r.start_lat), start_lng: parseFloat(r.start_lng),
          end_lat: parseFloat(r.end_lat), end_lng: parseFloat(r.end_lng)
        };
      });
    } catch (e) {
      console.warn('[REPORT] getDailyEndpoints failed (locations omitted):', e.message);
    }
    return out;
  }

  async getDailyDistance(vehicleId, startDate, endDate) {
    // 1. FAST PATH: Check pre-aggregated daily summaries first (sub-millisecond read)
    try {
      const summaryQuery = `
        SELECT
          TO_CHAR(report_date, 'YYYY-MM-DD') AS date,
          total_km AS distance_travelled,
          COALESCE(start_odometer, 0) AS start_odometer,
          COALESCE(end_odometer, 0) AS end_odometer
        FROM vehicle_daily_summary
        WHERE vehicle_id = $1
          AND report_date >= DATE($2::timestamptz AT TIME ZONE 'Asia/Kolkata')
          AND report_date <= DATE($3::timestamptz AT TIME ZONE 'Asia/Kolkata')
        ORDER BY report_date ASC;
      `;
      const summaryRes = await db.reportQuery(summaryQuery, [vehicleId, startDate, endDate]);
      if (summaryRes.rows.length > 0) {
        // If today is within range and not yet rolled up, append today's live distance
        const now = new Date();
        const todayIstStr = now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
        const hasToday = summaryRes.rows.some(r => r.date === todayIstStr);
        const endIstStr = new Date(endDate).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

        if (!hasToday && endIstStr >= todayIstStr) {
          const liveRes = await db.query(
            `SELECT today_distance, odometer FROM vehicle_latest_state WHERE vehicle_id = $1`,
            [vehicleId]
          );
          if (liveRes.rows[0]) {
            const todayDist = parseFloat(liveRes.rows[0].today_distance) || 0;
            const curOdo = parseFloat(liveRes.rows[0].odometer) || 0;
            summaryRes.rows.push({
              date: todayIstStr,
              distance_travelled: todayDist,
              start_odometer: Math.max(0, curOdo - todayDist),
              end_odometer: curOdo
            });
          }
        }
        return summaryRes.rows;
      }
    } catch (_) {
      // Fall through gracefully if summary table read fails
    }

    // 2. FALLBACK PATH: Raw point computation
    // Convert JS Date boundaries to IST date strings (YYYY-MM-DD) for filtering.
    // This prevents timezone boundary mismatch where UTC BETWEEN includes/excludes
    // points that belong to a different IST calendar day.
    const toISTDateStr = (d) => {
      const ist = new Date(d.getTime() + (5.5 * 60 * 60 * 1000)); // shift to IST
      return ist.toISOString().slice(0, 10); // YYYY-MM-DD
    };
    const istStart = toISTDateStr(new Date(startDate));
    const istEnd   = toISTDateStr(new Date(endDate));
    const query = `
      WITH raw AS (
          SELECT
              lat, lng, device_time, odometer, speed, ignition,
              TO_CHAR((device_time AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS date,
              LAG(lat)         OVER (PARTITION BY TO_CHAR((device_time AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD')
                                    ORDER BY device_time) AS prev_lat,
              LAG(lng)         OVER (PARTITION BY TO_CHAR((device_time AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD')
                                    ORDER BY device_time) AS prev_lng,
              LAG(device_time) OVER (PARTITION BY TO_CHAR((device_time AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD')
                                    ORDER BY device_time) AS prev_time
          FROM gps_points
          WHERE vehicle_id = $1
            AND device_time >= ($2 || ' 00:00:00+05:30')::timestamptz - INTERVAL '1 hour'
            AND device_time <= ($3 || ' 23:59:59+05:30')::timestamptz + INTERVAL '1 hour'
            AND TO_CHAR((device_time AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') BETWEEN $2 AND $3
      ),
      with_dist AS (
          SELECT date, odometer, device_time, speed, ignition,
              ${HAVERSINE_SEGMENT_KM} AS segment_km
          FROM raw
      )
      SELECT
          date::text AS date,
          -- Same distance rule as vehicle_latest_state.today_distance:
          -- count segments >10m only when speed>2 OR ignition ON (drops parked GPS drift)
          ROUND(SUM(CASE WHEN (COALESCE(speed, 0) > 2 OR ignition = true) AND segment_km > 0.010 THEN segment_km ELSE 0 END)::numeric, 3) AS distance_travelled,
          COUNT(*)                           AS point_count,
          COALESCE((ARRAY_AGG(odometer ORDER BY device_time ASC)  FILTER (WHERE odometer IS NOT NULL AND odometer > 0))[1], 0) AS start_odometer,
          COALESCE((ARRAY_AGG(odometer ORDER BY device_time DESC) FILTER (WHERE odometer IS NOT NULL AND odometer > 0))[1], 0) AS end_odometer
      FROM with_dist
      GROUP BY date
      HAVING TO_CHAR((MIN(device_time) AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') BETWEEN $2 AND $3
      ORDER BY date;
    `;
    const res = await db.reportQuery(query, [vehicleId, istStart, istEnd]);
    return res.rows;
  }

  /**
   * Vehicle Activity Report (Running / Idle / Stopped time + distance)
   */
  async getActivity(vehicleId, startDate, endDate) {
    // 1. FAST PATH: Check pre-aggregated daily summaries
    try {
      const todayIstStr = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      const endIstStr = new Date(endDate).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      const summaryQuery = `
        SELECT 
          COALESCE(SUM(moving_time_sec), 0)::integer AS running_seconds,
          COALESCE(SUM(idle_time_sec), 0)::integer AS idle_seconds,
          COALESCE(SUM(parked_time_sec), 0)::integer AS stopped_seconds,
          COALESCE(ROUND(SUM(total_km)::numeric, 2), 0) AS distance_travelled
        FROM vehicle_daily_summary
        WHERE vehicle_id = $1
          AND report_date >= DATE($2::timestamptz AT TIME ZONE 'Asia/Kolkata')
          AND report_date <= DATE($3::timestamptz AT TIME ZONE 'Asia/Kolkata')
          AND report_date < $4::date;
      `;
      const sRes = await db.reportQuery(summaryQuery, [vehicleId, startDate, endDate, todayIstStr]);
      if (sRes.rows[0] && (sRes.rows[0].running_seconds > 0 || sRes.rows[0].stopped_seconds > 0 || sRes.rows[0].distance_travelled > 0)) {
        const base = { ...sRes.rows[0] };
        if (endIstStr >= todayIstStr) {
          const todayStartIso = new Date(Date.parse(`${todayIstStr}T00:00:00+05:30`)).toISOString();
          const todayRaw = await db.reportQuery(`
            WITH raw AS (
              SELECT lat, lng, speed, ignition, device_time,
                     LAG(lat) OVER (ORDER BY device_time) AS prev_lat,
                     LAG(lng) OVER (ORDER BY device_time) AS prev_lng,
                     LAG(device_time) OVER (ORDER BY device_time) AS prev_time,
                     COALESCE(EXTRACT(EPOCH FROM (LEAD(device_time) OVER (ORDER BY device_time) - device_time)), 0) AS duration_seconds
              FROM gps_points
              WHERE vehicle_id = $1 AND device_time BETWEEN $2 AND $3
            ),
            with_dist AS (SELECT *, ${HAVERSINE_SEGMENT_KM} AS segment_km FROM raw)
            SELECT
              COALESCE(SUM(CASE WHEN ignition = true AND speed > 5 THEN duration_seconds ELSE 0 END), 0)::integer AS running_seconds,
              COALESCE(SUM(CASE WHEN ignition = true AND COALESCE(speed, 0) <= 5 THEN duration_seconds ELSE 0 END), 0)::integer AS idle_seconds,
              COALESCE(SUM(CASE WHEN ignition = false OR ignition IS NULL THEN duration_seconds ELSE 0 END), 0)::integer AS stopped_seconds,
              COALESCE(ROUND(SUM(CASE WHEN ignition = true AND speed > 5 THEN segment_km ELSE 0 END)::numeric, 2), 0) AS distance_travelled
            FROM with_dist;
          `, [vehicleId, todayStartIso, endDate]);
          const t = todayRaw.rows[0];
          if (t) {
            base.running_seconds = (parseInt(base.running_seconds, 10) || 0) + (parseInt(t.running_seconds, 10) || 0);
            base.idle_seconds = (parseInt(base.idle_seconds, 10) || 0) + (parseInt(t.idle_seconds, 10) || 0);
            base.stopped_seconds = (parseInt(base.stopped_seconds, 10) || 0) + (parseInt(t.stopped_seconds, 10) || 0);
            base.distance_travelled = Math.round(((parseFloat(base.distance_travelled) || 0) + (parseFloat(t.distance_travelled) || 0)) * 100) / 100;
          }
        }
        return base;
      }
    } catch (_) {}

    // 2. FALLBACK PATH
    const query = `
      WITH raw AS (
          SELECT
              lat, lng, speed, ignition, device_time,
              LAG(lat)         OVER (ORDER BY device_time) AS prev_lat,
              LAG(lng)         OVER (ORDER BY device_time) AS prev_lng,
              LAG(device_time) OVER (ORDER BY device_time) AS prev_time,
              COALESCE(EXTRACT(EPOCH FROM (
                LEAD(device_time) OVER (ORDER BY device_time) - device_time
              )), 0) AS duration_seconds
          FROM gps_points
          WHERE vehicle_id = $1
            AND device_time BETWEEN $2 AND $3
      ),
      with_dist AS (
          SELECT *,
              ${HAVERSINE_SEGMENT_KM} AS segment_km
          FROM raw
      )
      SELECT
          SUM(CASE WHEN ignition = true AND speed > 5 THEN duration_seconds ELSE 0 END)                              AS running_seconds,
          SUM(CASE WHEN ignition = true AND COALESCE(speed, 0) <= 5 THEN duration_seconds ELSE 0 END)               AS idle_seconds,
          SUM(CASE WHEN ignition = false OR ignition IS NULL THEN duration_seconds ELSE 0 END)                      AS stopped_seconds,
          ROUND(SUM(CASE WHEN ignition = true AND speed > 5 THEN segment_km ELSE 0 END)::numeric, 2)                AS distance_travelled
      FROM with_dist;
    `;
    const res = await db.reportQuery(query, [vehicleId, startDate, endDate]);
    return res.rows[0];
  }

  /**
   * Route History Report (Raw points for map rendering)
   */
  async getRouteHistory(vehicleId, startDate, endDate) {
    const query = `
      SELECT lat, lng, speed, ignition, device_time, odometer
      FROM gps_points
      WHERE vehicle_id = $1 AND device_time BETWEEN $2 AND $3
      ORDER BY device_time
      LIMIT 10000;
    `;
    const res = await db.reportQuery(query, [vehicleId, startDate, endDate]);
    return res.rows;
  }

  /**
   * Ignition Events Report
   */
  async getIgnitionEvents(vehicleId, startDate, endDate) {
    const query = `
      WITH lagged AS (
          SELECT
              device_time, lat, lng, ignition,
              LAG(ignition) OVER (ORDER BY device_time) AS prev_ignition
          FROM gps_points
          WHERE vehicle_id = $1 AND device_time BETWEEN $2 AND $3
      )
      SELECT
          device_time, lat, lng,
          CASE WHEN ignition = true THEN 'ON' ELSE 'OFF' END AS event_type
      FROM lagged
      WHERE ignition IS NOT NULL
        AND (prev_ignition IS NULL OR prev_ignition != ignition)
      ORDER BY device_time;
    `;
    const res = await db.reportQuery(query, [vehicleId, startDate, endDate]);
    const rawEvents = res.rows;
    if (rawEvents.length <= 1) return rawEvents;

    // Filter out momentary electrical bounces (< 3 minutes between OFF and ON or ON and OFF)
    const cleaned = [];
    for (let i = 0; i < rawEvents.length; i++) {
      const cur = rawEvents[i];
      const next = rawEvents[i + 1];

      if (next && cur.event_type !== next.event_type) {
        const diffMs = new Date(next.device_time).getTime() - new Date(cur.device_time).getTime();
        // If state flipped and reverted back within 3 minutes (180s), absorb the electrical bounce
        if (diffMs > 0 && diffMs < 180 * 1000) {
          i++; // Skip both the transient flip and its immediate recovery
          continue;
        }
      }
      cleaned.push(cur);
    }
    return cleaned;
  }

  /**
   * Overspeeding Report
   */
  async getOverspeeding(vehicleId, startDate, endDate, speedLimit = 60) {
    const query = `
      WITH raw AS (
          SELECT lat, lng, speed, device_time,
                 LAG(lat)         OVER (ORDER BY device_time) AS prev_lat,
                 LAG(lng)         OVER (ORDER BY device_time) AS prev_lng,
                 LAG(device_time) OVER (ORDER BY device_time) AS prev_time,
                 (speed > $4) AS is_overspeeding
          FROM gps_points
          WHERE vehicle_id = $1 AND device_time BETWEEN $2 AND $3
      ),
      with_dist AS (
          SELECT *,
              ${HAVERSINE_SEGMENT_KM} AS segment_km
          FROM raw
      ),
      state_changes AS (
          SELECT *,
              CASE WHEN is_overspeeding != LAG(is_overspeeding) OVER (ORDER BY device_time)
                        OR LAG(is_overspeeding) OVER (ORDER BY device_time) IS NULL
              THEN 1 ELSE 0 END AS is_change
          FROM with_dist
      ),
      islands AS (
          SELECT *, SUM(is_change) OVER (ORDER BY device_time) AS event_id
          FROM state_changes
      )
      SELECT
          MIN(device_time)                                           AS start_time,
          MAX(device_time)                                           AS end_time,
          (ARRAY_AGG(lat ORDER BY device_time ASC))[1]              AS lat,
          (ARRAY_AGG(lng ORDER BY device_time ASC))[1]              AS lng,
          MAX(speed)                                                 AS max_speed,
          ROUND(AVG(NULLIF(speed, 0))::numeric, 1)                  AS avg_speed,
          EXTRACT(EPOCH FROM (MAX(device_time) - MIN(device_time))) AS duration_seconds,
          ROUND(SUM(segment_km)::numeric, 2)                        AS distance
      FROM islands
      WHERE is_overspeeding = true
      GROUP BY event_id
      HAVING EXTRACT(EPOCH FROM (MAX(device_time) - MIN(device_time))) > 0
      ORDER BY start_time;
    `;
    const res = await db.reportQuery(query, [vehicleId, startDate, endDate, speedLimit]);
    return res.rows;
  }

  /**
   * Stoppage / Idle / Parked Report
   */
  async getStoppages(vehicleId, startDate, endDate) {
    const query = `
      WITH flagged AS (
          SELECT lat, lng, speed, device_time, ignition,
                 CASE
                   WHEN ignition = true AND COALESCE(speed, 0) > 5 THEN 'Moving'
                   WHEN ignition = true AND COALESCE(speed, 0) <= 5 THEN 'Idle'
                   ELSE 'Parked'
                 END AS status
          FROM gps_points
          WHERE vehicle_id = $1 AND device_time BETWEEN $2 AND $3
          ORDER BY device_time
      ),
      state_changes AS (
          SELECT *,
              CASE WHEN status != LAG(status) OVER (ORDER BY device_time)
                        OR LAG(status) OVER (ORDER BY device_time) IS NULL
              THEN 1 ELSE 0 END AS is_change
          FROM flagged
      ),
      islands AS (
          SELECT *, SUM(is_change) OVER (ORDER BY device_time) AS event_id
          FROM state_changes
      )
      SELECT
          status,
          MIN(device_time)                                           AS start_time,
          MAX(device_time)                                           AS end_time,
          (ARRAY_AGG(lat ORDER BY device_time ASC))[1]              AS lat,
          (ARRAY_AGG(lng ORDER BY device_time ASC))[1]              AS lng,
          EXTRACT(EPOCH FROM (MAX(device_time) - MIN(device_time))) AS duration_seconds
      FROM islands
      GROUP BY event_id, status
      HAVING EXTRACT(EPOCH FROM (MAX(device_time) - MIN(device_time))) >= 60
      ORDER BY start_time;
    `;
    const res = await db.reportQuery(query, [vehicleId, startDate, endDate]);
    const rawStoppages = res.rows;
    if (!rawStoppages || rawStoppages.length <= 1) return rawStoppages || [];

    // Merge consecutive non-moving stoppage intervals occurring at the same location
    const merged = [];
    let current = { ...rawStoppages[0] };

    for (let i = 1; i < rawStoppages.length; i++) {
      const next = rawStoppages[i];
      const gapSeconds = (new Date(next.start_time) - new Date(current.end_time)) / 1000;
      
      const p1 = parseFloat(current.lat);
      const l1 = parseFloat(current.lng);
      const p2 = parseFloat(next.lat);
      const l2 = parseFloat(next.lng);
      
      let distKm = 0;
      if (!isNaN(p1) && !isNaN(l1) && !isNaN(p2) && !isNaN(l2)) {
        const dLat = (p2 - p1) * Math.PI / 180;
        const dLon = (l2 - l1) * Math.PI / 180;
        const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
                  Math.cos(p1 * Math.PI / 180) * Math.cos(p2 * Math.PI / 180) *
                  Math.sin(dLon / 2) * Math.sin(dLon / 2);
        distKm = 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
      }

      // If both events are non-moving (Parked or Idle), location within 150m, and gap <= 180s (jitter), merge them
      const isBothStopped = (current.status !== 'Moving' && next.status !== 'Moving');
      if (isBothStopped && distKm < 0.15 && gapSeconds <= 180) {
        current.end_time = next.end_time;
        current.duration_seconds = Math.round((new Date(current.end_time) - new Date(current.start_time)) / 1000);
        if (current.status === 'Idle' && next.status === 'Parked') {
          current.status = 'Parked';
        }
      } else {
        merged.push(current);
        current = { ...next };
      }
    }
    merged.push(current);
    return merged;
  }

  /**
   * Individual Vehicle Timeline Intervals
   * Chronological sequence of Moving, Idle, Parked, and No Data states.
   */
  async getTimelineIntervals(vehicleId, startDate, endDate) {
    const query = `
      WITH raw AS (
          SELECT
              lat, lng, speed, ignition, device_time,
              LAG(lat)         OVER (ORDER BY device_time) AS prev_lat,
              LAG(lng)         OVER (ORDER BY device_time) AS prev_lng,
              LAG(device_time) OVER (ORDER BY device_time) AS prev_time,
              CASE
                  WHEN ignition = true AND COALESCE(speed, 0) > 5 THEN 'Moving'
                  WHEN ignition = true AND COALESCE(speed, 0) <= 5 THEN 'Idle'
                  ELSE 'Parked'
              END AS status
          FROM gps_points
          WHERE vehicle_id = $1
            AND device_time BETWEEN $2 AND $3
      ),
      with_dist AS (
          SELECT *,
              ${HAVERSINE_SEGMENT_KM} AS segment_km
          FROM raw
      ),
      state_changes AS (
          SELECT *,
              CASE WHEN status != LAG(status) OVER (ORDER BY device_time)
                        OR LAG(status) OVER (ORDER BY device_time) IS NULL
                        OR EXTRACT(EPOCH FROM (device_time - LAG(device_time) OVER (ORDER BY device_time))) > 1800
              THEN 1 ELSE 0 END AS is_change
          FROM with_dist
      ),
      islands AS (
          SELECT *,
              SUM(is_change) OVER (ORDER BY device_time) AS event_id
          FROM state_changes
      )
      SELECT
          status,
          MIN(device_time)                                           AS start_time,
          MAX(device_time)                                           AS end_time,
          (ARRAY_AGG(lat ORDER BY device_time ASC))[1]              AS start_lat,
          (ARRAY_AGG(lng ORDER BY device_time ASC))[1]              AS start_lng,
          (ARRAY_AGG(lat ORDER BY device_time DESC))[1]             AS end_lat,
          (ARRAY_AGG(lng ORDER BY device_time DESC))[1]             AS end_lng,
          MAX(COALESCE(speed, 0))                                    AS max_speed,
          ROUND(AVG(NULLIF(speed, 0))::numeric, 1)                  AS avg_speed,
          ROUND(SUM(segment_km)::numeric, 2)                        AS distance,
          EXTRACT(EPOCH FROM (MAX(device_time) - MIN(device_time)))  AS duration_seconds
      FROM islands
      GROUP BY event_id, status
      ORDER BY start_time;
    `;
    const res = await db.reportQuery(query, [vehicleId, startDate, endDate]);
    const rawEvents = res.rows || [];
    if (rawEvents.length === 0) return [];

    // Post-process to insert 'No Data' gaps > 1800s and ensure clean duration
    const finalIntervals = [];
    for (let i = 0; i < rawEvents.length; i++) {
      const cur = rawEvents[i];
      if (finalIntervals.length > 0) {
        const prev = finalIntervals[finalIntervals.length - 1];
        const gapSec = (new Date(cur.start_time) - new Date(prev.end_time)) / 1000;
        if (gapSec > 1800) {
          finalIntervals.push({
            status: 'No Data',
            start_time: prev.end_time,
            end_time: cur.start_time,
            start_lat: prev.end_lat || prev.start_lat,
            start_lng: prev.end_lng || prev.start_lng,
            end_lat: cur.start_lat,
            end_lng: cur.start_lng,
            max_speed: 0,
            avg_speed: 0,
            distance: 0,
            duration_seconds: Math.round(gapSec)
          });
        }
      }

      let durSec = Math.round(parseFloat(cur.duration_seconds) || 0);
      if (durSec <= 0 && i < rawEvents.length - 1) {
        const diffToNext = (new Date(rawEvents[i + 1].start_time) - new Date(cur.start_time)) / 1000;
        durSec = Math.max(1, Math.min(Math.round(diffToNext), 60));
      } else if (durSec <= 0) {
        durSec = 1;
      }

      finalIntervals.push({
        status: cur.status,
        start_time: cur.start_time,
        end_time: cur.end_time,
        start_lat: cur.start_lat,
        start_lng: cur.start_lng,
        end_lat: cur.end_lat,
        end_lng: cur.end_lng,
        max_speed: Math.round(parseFloat(cur.max_speed) || 0),
        avg_speed: Math.round(parseFloat(cur.avg_speed) || 0),
        distance: Math.round((parseFloat(cur.distance) || 0) * 100) / 100,
        duration_seconds: durSec
      });
    }

    return finalIntervals;
  }

  /**
   * Consolidated Report (Org-level Activity with Haversine distance)
   *
   * FIX 1: LEFT JOIN from vehicles so every vehicle in the org appears,
   *         even those with zero GPS data in the selected period.
   * FIX 2: Returns start_lat/start_lng (first GPS point) and
   *         end_lat/end_lng (last GPS point) so the mobile app can
   *         reverse-geocode the From/To locations.
   */
  async getConsolidatedActivity(orgId, role, userId, startDate, endDate, vehicleId, groupId) {
    let vehicleFilter = 'v.is_active = TRUE';
    const params = [];

    if (vehicleId && vehicleId !== 'ALL' && vehicleId !== 'All') {
      params.push(vehicleId);
      vehicleFilter += ` AND v.id = $${params.length}`;
    } else if (groupId && groupId !== 'All' && groupId !== 'ALL') {
      params.push(groupId);
      vehicleFilter += ` AND v.id IN (
        SELECT vg.vehicle_id 
        FROM vehicle_groups vg 
        WHERE vg.group_id = $${params.length}
      )`;
    } else if (role === 'customer') {
      params.push(userId);
      vehicleFilter += ` AND v.id IN (
        SELECT vg.vehicle_id 
        FROM vehicle_groups vg 
        JOIN user_groups ug ON vg.group_id = ug.group_id
        WHERE ug.user_id = $${params.length}
      )`;
    } else if (orgId) {
      params.push(orgId);
      vehicleFilter += ` AND v.org_id = $${params.length}`;
    }

    const query = `
      SELECT
          v.id AS vehicle_id,
          v.name AS vehicle_name,
          v.plate,
          v.licence_expire_date,
          (SELECT string_agg(g.name, ', ') FROM groups g JOIN vehicle_groups vg ON g.id = vg.group_id WHERE vg.vehicle_id = v.id) AS group_name,
          (SELECT o.name FROM organizations o WHERE o.id = v.org_id) AS org_name,
          v.metadata,
          CASE 
            WHEN (
              COALESCE(v.metadata->>'vehicleCategory', '') ILIKE '%dispenser%'
              OR COALESCE(v.metadata->>'vehicleCategory', '') ILIKE '%bowser%'
              OR COALESCE(v.model, '') ILIKE '%dispenser%'
              OR COALESCE(v.model, '') ILIKE '%bowser%'
              OR COALESCE(v.name, '') ILIKE '%dispenser%'
              OR COALESCE(v.name, '') ILIKE '%bowser%'
              OR COALESCE(v.name, '') ILIKE '%fkpcm%'
            ) THEN 'dispenser'
            WHEN (
              COALESCE(v.metadata->>'vehicleCategory', '') ILIKE '%generator%'
              OR COALESCE(v.metadata->>'modeOfVehicle', '') ILIKE '%generator%'
              OR COALESCE(v.model, '') ILIKE '%generator%'
              OR COALESCE(v.name, '') ILIKE '%generator%'
            ) THEN 'generator'
            WHEN (
              COALESCE(v.metadata->>'vehicleCategory', '') ILIKE '%machinery%'
              OR COALESCE(v.metadata->>'modeOfVehicle', '') ILIKE '%machinery%'
              OR COALESCE(v.name, '') ILIKE '%jcb%'
            ) THEN 'machinery'
            ELSE 'moving'
          END AS vehicle_category,
          (
            COALESCE(v.metadata->>'vehicleCategory', '') ILIKE '%dispenser%'
            OR COALESCE(v.metadata->>'vehicleCategory', '') ILIKE '%bowser%'
            OR COALESCE(v.model, '') ILIKE '%dispenser%'
            OR COALESCE(v.model, '') ILIKE '%bowser%'
            OR COALESCE(v.name, '') ILIKE '%dispenser%'
            OR COALESCE(v.name, '') ILIKE '%bowser%'
            OR COALESCE(v.name, '') ILIKE '%fkpcm%'
          ) AS is_dispenser,
          (
            COALESCE(v.metadata->>'vehicleCategory', '') ILIKE '%generator%'
            OR COALESCE(v.metadata->>'modeOfVehicle', '') ILIKE '%generator%'
            OR COALESCE(v.model, '') ILIKE '%generator%'
            OR COALESCE(v.name, '') ILIKE '%generator%'
          ) AS is_generator,
          0 AS running_seconds,
          0 AS idle_seconds,
          0 AS stopped_seconds,
          0 AS engine_on_seconds,
          0 AS distance_travelled,
          0 AS max_speed,
          0 AS avg_speed,
          NULL::numeric AS start_fuel,
          NULL::numeric AS end_fuel,
          COALESCE(vls.lat, 0) AS start_lat,
          COALESCE(vls.lng, 0) AS start_lng,
          COALESCE(vls.lat, 0) AS end_lat,
          COALESCE(vls.lng, 0) AS end_lng,
          0 AS total_refill,
          0 AS total_dispensed,
          0 AS total_theft,
          0 AS consumption,
          NULL::numeric AS kmpl,
          NULL::numeric AS lph
      FROM vehicles v
      LEFT JOIN vehicle_latest_state vls ON vls.vehicle_id = v.id
      WHERE ${vehicleFilter}
      ORDER BY v.name;
    `;
    const res = await db.query(query, params);
    if (role === 'customer') {
      return res.rows.filter((r) => !isVehicleLicenseExpired(r));
    }
    return res.rows;
  }

  /**
   * Run a per-vehicle async task with bounded concurrency and isolated error handling
   * so one slow/failing vehicle never wipes out the rest of the fleet.
   */
  async _runPerVehicle(vehicleIds, label, fn, concurrency = 4) {
    const results = [];
    for (let i = 0; i < vehicleIds.length; i += concurrency) {
      const chunk = vehicleIds.slice(i, i + concurrency);
      const chunkResults = await Promise.all(chunk.map(async (vId) => {
        try {
          return await fn(vId);
        } catch (err) {
          console.error(`[REPORT_REPO] ${label} vehicle=${vId} error:`, err.message);
          return null;
        }
      }));
      results.push(...chunkResults);
    }
    return results;
  }

  /**
   * Activity Timeline Intervals (Parked, Idle, Moving) for Consolidated Report
   * Uses EXACT SAME getTimelineIntervals method as Individual Report to guarantee 100% identical data.
   */
  async getVehicleIntervals(vehicleIds, startDate, endDate) {
    if (!vehicleIds || vehicleIds.length === 0) return {};
    const map = {};
    // Short-lived shared cache (per vehicle + window) so repeat loads by any
    // user skip the heavy GPS query. Same-moment requests share one in-flight query.
    if (!this._ivCache) this._ivCache = new Map();
    const TTL = 3 * 60 * 1000;
    const now = Date.now();
    const results = await this._runPerVehicle(vehicleIds, 'getVehicleIntervals', async (vId) => {
      const key = vId + '|' + startDate + '|' + endDate;
      const hit = this._ivCache.get(key);
      if (hit && (hit.p || now - hit.t < TTL)) {
        return { vId, intervals: hit.p ? await hit.p : hit.v };
      }
      const p = this.getTimelineIntervals(vId, startDate, endDate);
      this._ivCache.set(key, { t: now, p });
      try {
        const intervals = await p;
        if (this._ivCache.size > 6000) this._ivCache.delete(this._ivCache.keys().next().value);
        this._ivCache.set(key, { t: Date.now(), v: intervals });
        return { vId, intervals };
      } catch (e) {
        this._ivCache.delete(key);
        throw e;
      }
    }, 4);

    for (const item of results) {
      if (item && item.intervals && item.intervals.length > 0) {
        map[item.vId] = item.intervals;
      }
    }
    return map;
  }

  /**
   * Fetches raw GPS telemetry points for vehicles within a date range for Filtered Fuel calculation.
   * For multi-day ranges (> 2 days), uses bucketed downsampling via reportPool (60s timeout)
   * with per-vehicle error isolation so a single vehicle never blanks the entire fleet.
   */
  async getGpsPointsForVehicles(vehicleIds, startDate, endDate) {
    if (!vehicleIds || vehicleIds.length === 0) return {};
    const map = {};
    const maxPoints = 5000;
    const spanMs = Math.max(0, new Date(endDate).getTime() - new Date(startDate).getTime());
    const useBucketSampling = spanMs > 2 * 86400000;
    const shortRangeQuery = `
      WITH ranked AS (
        SELECT vehicle_id, device_time, fuel, obd_data->'tanks' AS tanks, speed, ignition, lat, lng, odometer,
               ROW_NUMBER() OVER (ORDER BY device_time ASC) AS rn,
               COUNT(*) OVER () AS total_cnt
        FROM gps_points
        WHERE vehicle_id = $1 AND device_time BETWEEN $2 AND $3
      )
      SELECT vehicle_id, device_time, fuel, tanks, speed, ignition, lat, lng, odometer
      FROM ranked
      WHERE total_cnt <= $4
         OR rn = 1
         OR rn = total_cnt
         OR rn % GREATEST(1, (total_cnt / $4)) = 0
      ORDER BY device_time ASC
    `;
    const multiDayBucketQuery = `
      WITH req AS (
        SELECT ($2::timestamptz AT TIME ZONE 'UTC') AS req_s,
               ($3::timestamptz AT TIME ZONE 'UTC') AS req_e
      ),
      bounds AS (
        SELECT
          (SELECT p.device_time FROM gps_points p, req WHERE p.vehicle_id = $1 AND p.device_time >= req.req_s AND p.device_time <= req.req_e ORDER BY p.device_time ASC LIMIT 1) AS s_ts,
          (SELECT p.device_time FROM gps_points p, req WHERE p.vehicle_id = $1 AND p.device_time >= req.req_s AND p.device_time <= req.req_e ORDER BY p.device_time DESC LIMIT 1) AS e_ts
      ),
      step_cfg AS (
        SELECT
          s_ts,
          e_ts,
          GREATEST(20, CEIL(EXTRACT(EPOCH FROM (e_ts - s_ts)) / 4800.0))::int AS step_sec
        FROM bounds
        WHERE s_ts IS NOT NULL AND e_ts IS NOT NULL
      ),
      grid AS (
        SELECT gs, step_cfg.e_ts, step_cfg.step_sec
        FROM step_cfg,
             generate_series(step_cfg.s_ts, step_cfg.e_ts, (step_cfg.step_sec || ' seconds')::interval) gs
      ),
      probed AS (
        (SELECT p.vehicle_id, p.device_time, p.fuel, p.obd_data->'tanks' AS tanks, p.speed, p.ignition, p.lat, p.lng, p.odometer
         FROM step_cfg, gps_points p
         WHERE p.vehicle_id = $1 AND p.device_time = step_cfg.s_ts
         LIMIT 1)
        UNION
        (SELECT p.vehicle_id, p.device_time, p.fuel, p.obd_data->'tanks' AS tanks, p.speed, p.ignition, p.lat, p.lng, p.odometer
         FROM grid
         CROSS JOIN LATERAL (
           SELECT vehicle_id, device_time, fuel, obd_data->'tanks' AS tanks, speed, ignition, lat, lng, odometer
           FROM gps_points
           WHERE vehicle_id = $1
             AND device_time >= grid.gs
             AND device_time < LEAST(grid.e_ts + interval '1 millisecond', grid.gs + (grid.step_sec || ' seconds')::interval)
           ORDER BY device_time ASC
           LIMIT 1
         ) p)
        UNION
        (SELECT p.vehicle_id, p.device_time, p.fuel, p.obd_data->'tanks' AS tanks, p.speed, p.ignition, p.lat, p.lng, p.odometer
         FROM step_cfg, gps_points p
         WHERE p.vehicle_id = $1 AND p.device_time = step_cfg.e_ts
         LIMIT 1)
      )
      SELECT vehicle_id, device_time, fuel, tanks, speed, ignition, lat, lng, odometer
      FROM probed
      ORDER BY device_time ASC
    `;

    const results = await this._runPerVehicle(vehicleIds, 'getGpsPointsForVehicles', async (vId) => {
      const res = useBucketSampling
        ? await db.reportQuery(multiDayBucketQuery, [vId, startDate, endDate])
        : await db.reportQuery(shortRangeQuery, [vId, startDate, endDate, maxPoints]);
      return { vId, rows: res.rows };
    }, useBucketSampling ? 8 : 4);

    for (const item of results) {
      if (item && item.rows && item.rows.length > 0) {
        map[item.vId] = item.rows;
      }
    }
    return map;
  }

  /**
   * Sub-millisecond pre-aggregated daily summaries from vehicle_daily_summary
   * for closed IST calendar days (startDateStr..endDateStr inclusive).
   */
  async getDailySummariesForVehicles(vehicleIds, startDateStr, endDateStr) {
    if (!vehicleIds || vehicleIds.length === 0) return { map: {}, rolledDates: new Set() };
    try {
      const [summaryRes, datesRes] = await Promise.all([
        db.reportQuery(`
          SELECT
            vehicle_id,
            COALESCE(SUM(total_km), 0)             AS total_km,
            COALESCE(SUM(moving_time_sec), 0)      AS moving_time_sec,
            COALESCE(SUM(idle_time_sec), 0)        AS idle_time_sec,
            COALESCE(SUM(parked_time_sec), 0)      AS parked_time_sec,
            COALESCE(MAX(max_speed), 0)            AS max_speed,
            COALESCE(
              SUM(CASE WHEN avg_speed > 0 AND moving_time_sec > 0 THEN avg_speed * moving_time_sec ELSE 0 END)
              / NULLIF(SUM(CASE WHEN avg_speed > 0 AND moving_time_sec > 0 THEN moving_time_sec ELSE 0 END), 0),
              AVG(NULLIF(avg_speed, 0)),
              0
            ) AS avg_speed,
            COALESCE((ARRAY_AGG(start_odometer ORDER BY report_date ASC) FILTER (WHERE start_odometer IS NOT NULL AND start_odometer > 0))[1], 0) AS start_odometer,
            COALESCE((ARRAY_AGG(end_odometer ORDER BY report_date DESC) FILTER (WHERE end_odometer IS NOT NULL AND end_odometer > 0))[1], 0) AS end_odometer,
            COALESCE(SUM(fuel_consumed_litres), 0) AS fuel_consumed_litres,
            COALESCE(SUM(fuel_refill_litres), 0)   AS fuel_refill_litres,
            COALESCE(SUM(fuel_drain_litres), 0)    AS fuel_drain_litres,
            COUNT(DISTINCT report_date)::int       AS days_covered
          FROM vehicle_daily_summary
          WHERE vehicle_id = ANY($1::uuid[])
            AND report_date >= $2::date
            AND report_date <= $3::date
          GROUP BY vehicle_id;
        `, [vehicleIds, startDateStr, endDateStr]),
        db.reportQuery(`
          SELECT DISTINCT TO_CHAR(report_date, 'YYYY-MM-DD') AS d
          FROM vehicle_daily_summary
          WHERE report_date >= $1::date
            AND report_date <= $2::date;
        `, [startDateStr, endDateStr])
      ]);

      const map = {};
      for (const row of summaryRes.rows) {
        map[row.vehicle_id] = {
          total_km: parseFloat(row.total_km) || 0,
          moving_time_sec: parseInt(row.moving_time_sec, 10) || 0,
          idle_time_sec: parseInt(row.idle_time_sec, 10) || 0,
          parked_time_sec: parseInt(row.parked_time_sec, 10) || 0,
          max_speed: parseFloat(row.max_speed) || 0,
          avg_speed: parseFloat(row.avg_speed) || 0,
          start_odometer: Math.round(parseFloat(row.start_odometer) || 0),
          end_odometer: Math.round(parseFloat(row.end_odometer) || 0),
          fuel_consumed_litres: parseFloat(row.fuel_consumed_litres) || 0,
          fuel_refill_litres: parseFloat(row.fuel_refill_litres) || 0,
          fuel_drain_litres: parseFloat(row.fuel_drain_litres) || 0,
          days_covered: row.days_covered || 0
        };
      }
      const rolledDates = new Set(datesRes.rows.map(r => r.d));
      return { map, rolledDates };
    } catch (err) {
      console.error('[REPORT_REPO] getDailySummariesForVehicles error:', err.message);
      return { map: {}, rolledDates: new Set() };
    }
  }

  /**
   * Pre-aggregated per-day fuel metrics from vehicle_fuel_daily for closed
   * IST days. Returns per-vehicle merged aggregates plus concatenated
   * refuels[]/thefts[] event arrays (oldest -> newest). Returns empty map
   * if the table does not exist yet (pre-migration) so callers fall back
   * to the legacy raw-points path.
   */
  // Stored per-day fuel rows for ONE vehicle, keyed by IST date (same numbers the report totals use).
  async getFuelDailyRowsForVehicle(vehicleId, startDateStr, endDateStr) {
    try {
      const r = await db.reportQuery(`
        SELECT TO_CHAR(report_date, 'YYYY-MM-DD') AS d, start_fuel, end_fuel, consumption, total_refill, total_theft, engine_hours
        FROM vehicle_fuel_daily
        WHERE vehicle_id = $1::uuid AND report_date >= $2::date AND report_date <= $3::date;
      `, [vehicleId, startDateStr, endDateStr]);
      const out = {};
      for (const x of r.rows) {
        out[x.d] = {
          start_fuel: x.start_fuel != null ? parseFloat(x.start_fuel) : null,
          end_fuel: x.end_fuel != null ? parseFloat(x.end_fuel) : null,
          consumption: parseFloat(x.consumption) || 0,
          total_refill: parseFloat(x.total_refill) || 0,
          total_theft: parseFloat(x.total_theft) || 0,
          engine_hours: parseFloat(x.engine_hours) || 0,
          days_covered: 1, refuels: [], thefts: []
        };
      }
      return out;
    } catch (err) {
      console.error('[REPORT_REPO] getFuelDailyRowsForVehicle error:', err.message);
      return {};
    }
  }

  async getFuelDailyForVehicles(vehicleIds, startDateStr, endDateStr) {
    if (!vehicleIds || vehicleIds.length === 0) return { map: {}, rolledDates: new Set() };
    try {
      const [aggRes, evtRes, datesRes] = await Promise.all([
        db.reportQuery(`
          SELECT
            vehicle_id,
            (ARRAY_AGG(start_fuel ORDER BY report_date ASC) FILTER (WHERE start_fuel IS NOT NULL))[1] AS start_fuel,
            (ARRAY_AGG(end_fuel ORDER BY report_date DESC) FILTER (WHERE end_fuel IS NOT NULL))[1] AS end_fuel,
            COALESCE(SUM(consumption), 0)   AS consumption,
            COALESCE(SUM(total_refill), 0)  AS total_refill,
            COALESCE(SUM(total_theft), 0)   AS total_theft,
            COALESCE(SUM(distance_km), 0)   AS distance_km,
            COALESCE(SUM(engine_hours), 0)  AS engine_hours,
            COUNT(DISTINCT report_date)::int AS days_covered
          FROM vehicle_fuel_daily
          WHERE vehicle_id = ANY($1::uuid[])
            AND report_date >= $2::date
            AND report_date <= $3::date
          GROUP BY vehicle_id;
        `, [vehicleIds, startDateStr, endDateStr]),
        db.reportQuery(`
          SELECT vehicle_id, TO_CHAR(report_date, 'YYYY-MM-DD') AS d, refuels, thefts
          FROM vehicle_fuel_daily
          WHERE vehicle_id = ANY($1::uuid[])
            AND report_date >= $2::date
            AND report_date <= $3::date
            AND (refuels <> '[]'::jsonb OR thefts <> '[]'::jsonb);
        `, [vehicleIds, startDateStr, endDateStr]),
        db.reportQuery(`
          SELECT DISTINCT TO_CHAR(report_date, 'YYYY-MM-DD') AS d
          FROM vehicle_fuel_daily
          WHERE report_date >= $1::date
            AND report_date <= $2::date;
        `, [startDateStr, endDateStr])
      ]);

      const map = {};
      for (const row of aggRes.rows) {
        map[row.vehicle_id] = {
          start_fuel: row.start_fuel != null ? parseFloat(row.start_fuel) : null,
          end_fuel: row.end_fuel != null ? parseFloat(row.end_fuel) : null,
          consumption: parseFloat(row.consumption) || 0,
          total_refill: parseFloat(row.total_refill) || 0,
          total_theft: parseFloat(row.total_theft) || 0,
          distance_km: parseFloat(row.distance_km) || 0,
          engine_hours: parseFloat(row.engine_hours) || 0,
          days_covered: row.days_covered || 0,
          refuels: [],
          thefts: []
        };
      }
      // Merge event arrays per vehicle, ordered by report_date then array order.
      const evtByVehicle = {};
      for (const r of evtRes.rows) {
        (evtByVehicle[r.vehicle_id] = evtByVehicle[r.vehicle_id] || []).push(r);
      }
      for (const [vid, rows] of Object.entries(evtByVehicle)) {
        rows.sort((a, b) => String(a.d).localeCompare(String(b.d)));
        const target = map[vid] || (map[vid] = {
          start_fuel: null, end_fuel: null, consumption: 0, total_refill: 0,
          total_theft: 0, distance_km: 0, engine_hours: 0, days_covered: 0,
          refuels: [], thefts: []
        });
        for (const r of rows) {
          if (Array.isArray(r.refuels)) target.refuels.push(...r.refuels);
          if (Array.isArray(r.thefts)) target.thefts.push(...r.thefts);
        }
      }
      const rolledDates = new Set(datesRes.rows.map(r => r.d));
      return { map, rolledDates };
    } catch (err) {
      console.error('[REPORT_REPO] getFuelDailyForVehicles error:', err.message);
      return { map: {}, rolledDates: new Set() };
    }
  }

  /**
   * Pre-computed refuel/theft events per vehicle per IST day (vehicle_fuel_daily).
   * One indexed read instead of scanning raw gps_points for ~100 vehicles.
   * Returns { rows: [{ vehicle_id, d, refuels, thefts }], coveredDates:Set<'YYYY-MM-DD'>, ok }.
   * ok=false means the query failed (caller must fall back, never treat as "no events").
   */
  async getFuelEventsFromDaily(vehicleIds, startDateStr, endDateStr) {
    if (!vehicleIds || vehicleIds.length === 0) return { rows: [], coveredDates: new Set(), ok: true };
    try {
      const [evtRes, datesRes] = await Promise.all([
        db.reportQuery(`
          SELECT vehicle_id, TO_CHAR(report_date, 'YYYY-MM-DD') AS d, refuels, thefts
          FROM vehicle_fuel_daily
          WHERE vehicle_id = ANY($1::uuid[])
            AND report_date >= $2::date
            AND report_date <= $3::date
            AND (refuels <> '[]'::jsonb OR thefts <> '[]'::jsonb)
          ORDER BY report_date ASC;
        `, [vehicleIds, startDateStr, endDateStr]),
        db.reportQuery(`
          SELECT DISTINCT TO_CHAR(report_date, 'YYYY-MM-DD') AS d
          FROM vehicle_fuel_daily
          WHERE report_date >= $1::date
            AND report_date <= $2::date;
        `, [startDateStr, endDateStr])
      ]);
      return {
        rows: evtRes.rows,
        coveredDates: new Set(datesRes.rows.map(r => r.d)),
        ok: true
      };
    } catch (err) {
      console.error('[REPORT_REPO] getFuelEventsFromDaily error:', err.message);
      return { rows: [], coveredDates: new Set(), ok: false };
    }
  }

  /**
   * Reads per-day pre-aggregated summary rows for a single vehicle cleanly in < 2ms.
   */
  async getDailySummaryRowsForVehicle(vehicleId, startDateStr, endDateStr) {
    if (!vehicleId) return { byDate: {}, rolledDates: new Set() };
    try {
      const [rowsRes, datesRes] = await Promise.all([
        db.reportQuery(`
          SELECT
            TO_CHAR(report_date, 'YYYY-MM-DD') AS date,
            COALESCE(total_km, 0)              AS total_km,
            COALESCE(moving_time_sec, 0)       AS moving_time_sec,
            COALESCE(idle_time_sec, 0)         AS idle_time_sec,
            COALESCE(parked_time_sec, 0)       AS parked_time_sec,
            COALESCE(max_speed, 0)             AS max_speed,
            COALESCE(avg_speed, 0)             AS avg_speed,
            COALESCE(start_odometer, 0)        AS start_odometer,
            COALESCE(end_odometer, 0)          AS end_odometer
          FROM vehicle_daily_summary
          WHERE vehicle_id = $1
            AND report_date >= $2::date
            AND report_date <= $3::date
          ORDER BY report_date DESC;
        `, [vehicleId, startDateStr, endDateStr]),
        db.reportQuery(`
          SELECT DISTINCT TO_CHAR(report_date, 'YYYY-MM-DD') AS d
          FROM vehicle_daily_summary
          WHERE report_date >= $1::date
            AND report_date <= $2::date;
        `, [startDateStr, endDateStr])
      ]);
      const byDate = {};
      for (const r of rowsRes.rows) {
        byDate[r.date] = {
          total_km: parseFloat(r.total_km) || 0,
          moving_time_sec: parseInt(r.moving_time_sec, 10) || 0,
          idle_time_sec: parseInt(r.idle_time_sec, 10) || 0,
          parked_time_sec: parseInt(r.parked_time_sec, 10) || 0,
          max_speed: parseFloat(r.max_speed) || 0,
          avg_speed: parseFloat(r.avg_speed) || 0,
          start_odometer: Math.round(parseFloat(r.start_odometer) || 0),
          end_odometer: Math.round(parseFloat(r.end_odometer) || 0)
        };
      }
      return { byDate, rolledDates: new Set(datesRes.rows.map(r => r.d)) };
    } catch (err) {
      console.error('[REPORT_REPO] getDailySummaryRowsForVehicle error:', err.message);
      return { byDate: {}, rolledDates: new Set() };
    }
  }
}

module.exports = new ReportRepository();
