const db = require('../../../config/db');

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
              (g.ignition = true AND COALESCE(g.speed, 0) > 5)  AS is_moving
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
    const res = await db.query(query, [vehicleId, startDate, endDate]);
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
          AND report_date >= DATE($2 AT TIME ZONE 'Asia/Kolkata')
          AND report_date <= DATE($3 AT TIME ZONE 'Asia/Kolkata')
        ORDER BY report_date ASC;
      `;
      const summaryRes = await db.query(summaryQuery, [vehicleId, startDate, endDate]);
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
              lat, lng, device_time, odometer, speed,
              TO_CHAR(device_time AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS date,
              LAG(lat)         OVER (PARTITION BY TO_CHAR(device_time AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD')
                                    ORDER BY device_time) AS prev_lat,
              LAG(lng)         OVER (PARTITION BY TO_CHAR(device_time AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD')
                                    ORDER BY device_time) AS prev_lng,
              LAG(device_time) OVER (PARTITION BY TO_CHAR(device_time AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD')
                                    ORDER BY device_time) AS prev_time
          FROM gps_points
          WHERE vehicle_id = $1
            AND device_time >= ($2 || ' 00:00:00+05:30')::timestamptz - INTERVAL '1 hour'
            AND device_time <= ($3 || ' 23:59:59+05:30')::timestamptz + INTERVAL '1 hour'
            AND TO_CHAR(device_time AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') BETWEEN $2 AND $3
      ),
      with_dist AS (
          SELECT date, odometer, device_time, speed,
              ${HAVERSINE_SEGMENT_KM} AS segment_km
          FROM raw
      )
      SELECT
          date::text AS date,
          ROUND(SUM(CASE WHEN speed > 0 THEN segment_km ELSE 0 END)::numeric, 3) AS distance_travelled,
          COUNT(*)                           AS point_count,
          COALESCE((ARRAY_AGG(odometer ORDER BY device_time ASC)  FILTER (WHERE odometer IS NOT NULL AND odometer > 0))[1], 0) AS start_odometer,
          COALESCE((ARRAY_AGG(odometer ORDER BY device_time DESC) FILTER (WHERE odometer IS NOT NULL AND odometer > 0))[1], 0) AS end_odometer
      FROM with_dist
      GROUP BY date
      HAVING TO_CHAR(MIN(device_time) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') BETWEEN $2 AND $3
      ORDER BY date;
    `;
    const res = await db.query(query, [vehicleId, istStart, istEnd]);
    return res.rows;
  }

  /**
   * Vehicle Activity Report (Running / Idle / Stopped time + distance)
   */
  async getActivity(vehicleId, startDate, endDate) {
    // 1. FAST PATH: Check pre-aggregated daily summaries
    try {
      const summaryQuery = `
        SELECT 
          COALESCE(SUM(moving_time_sec), 0)::integer AS running_seconds,
          COALESCE(SUM(idle_time_sec), 0)::integer AS idle_seconds,
          COALESCE(SUM(parked_time_sec), 0)::integer AS stopped_seconds,
          COALESCE(ROUND(SUM(total_km)::numeric, 2), 0) AS distance_travelled
        FROM vehicle_daily_summary
        WHERE vehicle_id = $1
          AND report_date >= DATE($2 AT TIME ZONE 'Asia/Kolkata')
          AND report_date <= DATE($3 AT TIME ZONE 'Asia/Kolkata');
      `;
      const sRes = await db.query(summaryQuery, [vehicleId, startDate, endDate]);
      if (sRes.rows[0] && (sRes.rows[0].running_seconds > 0 || sRes.rows[0].stopped_seconds > 0 || sRes.rows[0].distance_travelled > 0)) {
        return sRes.rows[0];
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
    const res = await db.query(query, [vehicleId, startDate, endDate]);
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
    const res = await db.query(query, [vehicleId, startDate, endDate]);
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
    const res = await db.query(query, [vehicleId, startDate, endDate]);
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
    const res = await db.query(query, [vehicleId, startDate, endDate, speedLimit]);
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
    const res = await db.query(query, [vehicleId, startDate, endDate]);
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
    const res = await db.query(query, [vehicleId, startDate, endDate]);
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
    return res.rows;
  }

  /**
   * Activity Timeline Intervals (Parked, Idle, Moving) for Consolidated Report
   */
  async getVehicleIntervals(vehicleIds, startDate, endDate) {
    if (!vehicleIds || vehicleIds.length === 0) return {};

    const query = `
      WITH raw AS (
          SELECT
              g.vehicle_id, g.lat, g.lng, g.speed, g.ignition, g.device_time,
              CASE WHEN g.fuel > 0 THEN g.fuel ELSE NULL END AS fuel,
              LAG(g.lat)         OVER (PARTITION BY g.vehicle_id ORDER BY g.device_time) AS prev_lat,
              LAG(g.lng)         OVER (PARTITION BY g.vehicle_id ORDER BY g.device_time) AS prev_lng,
              LAG(g.device_time) OVER (PARTITION BY g.vehicle_id ORDER BY g.device_time) AS prev_time,
              CASE
                -- MOVING:  ignition ON  AND speed > 5 km/h
                WHEN g.ignition = true AND COALESCE(g.speed, 0) > 5 THEN 'Moving'
                -- IDLE:    ignition ON  AND speed <= 5 km/h (key turned, engine on, not driving)
                WHEN g.ignition = true AND COALESCE(g.speed, 0) <= 5 THEN 'Idle'
                -- PARKED:  ignition OFF (speed is irrelevant — GPS drift ignored)
                ELSE 'Parked'
              END AS status
          FROM gps_points g
          WHERE g.vehicle_id = ANY($1::uuid[])
            AND g.device_time BETWEEN $2 AND $3
      ),
      with_dist AS (
          SELECT *,
              ${HAVERSINE_SEGMENT_KM} AS segment_km
          FROM raw
      ),
      state_changes AS (
          SELECT *,
              CASE WHEN status != LAG(status) OVER (PARTITION BY vehicle_id ORDER BY device_time)
                        OR LAG(status) OVER (PARTITION BY vehicle_id ORDER BY device_time) IS NULL
              THEN 1 ELSE 0 END AS is_change
          FROM with_dist
      ),
      islands AS (
          SELECT *, SUM(is_change) OVER (PARTITION BY vehicle_id ORDER BY device_time) AS interval_id
          FROM state_changes
      )
      SELECT
          vehicle_id,
          status,
          MIN(device_time)                                           AS start_time,
          MAX(device_time)                                           AS end_time,
          (ARRAY_AGG(lat ORDER BY device_time ASC) FILTER (WHERE lat IS NOT NULL))[1] AS lat,
          (ARRAY_AGG(lng ORDER BY device_time ASC) FILTER (WHERE lng IS NOT NULL))[1] AS lng,
          ROUND(SUM(segment_km)::numeric, 2)                         AS distance,
          COALESCE(MAX(speed), 0)                                    AS max_speed,
          COALESCE(ROUND(AVG(NULLIF(speed, 0))::numeric, 1), 0)     AS avg_speed,
          ROUND(EXTRACT(EPOCH FROM (MAX(device_time) - MIN(device_time)))) AS duration_seconds,
          (ARRAY_AGG(fuel ORDER BY device_time ASC) FILTER (WHERE fuel IS NOT NULL))[1] AS start_fuel,
          (ARRAY_AGG(fuel ORDER BY device_time DESC) FILTER (WHERE fuel IS NOT NULL))[1] AS end_fuel
      FROM islands
      GROUP BY vehicle_id, interval_id, status
      ORDER BY vehicle_id, start_time;
    `;

    try {
      const rawMap = {};

      // Batch 15 vehicles per query with concurrency=3 to reduce DB round-trips ~10x
      // without triggering large multi-vehicle sort contention or statement timeouts.
      const batchSize = 15;
      const batches = [];
      for (let i = 0; i < vehicleIds.length; i += batchSize) {
        batches.push(vehicleIds.slice(i, i + batchSize));
      }

      const pMap = async (items, fn, concurrency = 3) => {
        const results = [];
        for (let i = 0; i < items.length; i += concurrency) {
          const chunk = items.slice(i, i + concurrency);
          results.push(...(await Promise.all(chunk.map(fn))));
        }
        return results;
      };

      const batchResults = await pMap(batches, async batchIds => {
        const res = await db.query(query, [batchIds, startDate, endDate]);
        return res.rows;
      }, 3);

      for (const rows of batchResults) {
        for (const row of rows) {
          const vId = row.vehicle_id;
          if (!rawMap[vId]) rawMap[vId] = [];
          rawMap[vId].push({
            status: row.status,
            start_time: row.start_time,
            end_time: row.end_time,
            duration_seconds: parseFloat(row.duration_seconds) || 0,
            distance: parseFloat(row.distance) || 0,
            max_speed: parseFloat(row.max_speed) || 0,
            avg_speed: parseFloat(row.avg_speed) || 0,
            lat: row.lat,
            lng: row.lng,
            start_fuel: row.start_fuel != null ? parseFloat(row.start_fuel) : null,
            end_fuel: row.end_fuel != null ? parseFloat(row.end_fuel) : null
          });
        }
      }

      const map = {};
      const startBound = new Date(startDate);
      const endBound = new Date(endDate);

      for (const vId of vehicleIds) {
        const rawList = rawMap[vId] || [];
        if (rawList.length === 0) continue;

        const stitched = [];
        const firstStart = new Date(rawList[0].start_time);

        // Prepend Parked interval if first GPS point starts after startDate
        if (firstStart - startBound > 30000) {
          stitched.push({
            status: 'Parked',
            start_time: startDate,
            end_time: rawList[0].start_time,
            duration_seconds: Math.round((firstStart - startBound) / 1000),
            distance: 0,
            max_speed: 0,
            avg_speed: 0,
            lat: rawList[0].lat,
            lng: rawList[0].lng,
            start_fuel: rawList[0].start_fuel,
            end_fuel: rawList[0].start_fuel
          });
        }

        for (let i = 0; i < rawList.length; i++) {
          const cur = rawList[i];
          const next = rawList[i + 1];
          const curStart = new Date(cur.start_time);
          const effEnd = next ? next.start_time : cur.end_time;
          const durationSec = Math.max(1, Math.round((new Date(effEnd) - curStart) / 1000));

          stitched.push({
            status: cur.status,
            start_time: cur.start_time,
            end_time: effEnd,
            duration_seconds: durationSec,
            distance: cur.distance || 0,
            max_speed: cur.max_speed || 0,
            avg_speed: cur.avg_speed || 0,
            lat: cur.lat,
            lng: cur.lng,
            start_fuel: cur.start_fuel,
            end_fuel: cur.end_fuel
          });
        }

        // Append trailing Parked interval if last GPS point ends before endDate
        const lastItem = stitched[stitched.length - 1];
        const lastEnd = new Date(lastItem.end_time);
        if (endBound - lastEnd > 30000) {
          stitched.push({
            status: 'Parked',
            start_time: lastItem.end_time,
            end_time: endDate,
            duration_seconds: Math.round((endBound - lastEnd) / 1000),
            distance: 0,
            max_speed: 0,
            avg_speed: 0,
            lat: lastItem.lat,
            lng: lastItem.lng,
            start_fuel: lastItem.end_fuel,
            end_fuel: lastItem.end_fuel
          });
        }

        map[vId] = mergeTrafficIdles(stitched, 120);
      }

      return map;
    } catch (err) {
      console.error('[REPORT_REPO] getVehicleIntervals error:', err.message);
      return {};
    }
  }

  /**
   * Fetches raw GPS telemetry points for vehicles within a date range for Filtered Fuel calculation
   */
  async getGpsPointsForVehicles(vehicleIds, startDate, endDate) {
    if (!vehicleIds || vehicleIds.length === 0) return {};
    try {
      const map = {};
      const query = `
        SELECT vehicle_id, device_time, fuel, speed, ignition, lat, lng, odometer
        FROM gps_points
        WHERE vehicle_id = $1 AND device_time BETWEEN $2 AND $3
        ORDER BY device_time ASC
      `;

      const pMap = async (items, fn, concurrency = 4) => {
        const results = [];
        for (let i = 0; i < items.length; i += concurrency) {
          const chunk = items.slice(i, i + concurrency);
          results.push(...(await Promise.all(chunk.map(fn))));
        }
        return results;
      };

      const results = await pMap(vehicleIds, async vId => {
        const res = await db.query(query, [vId, startDate, endDate]);
        return { vId, rows: res.rows };
      }, 4);

      for (const { vId, rows } of results) {
        if (rows.length > 0) {
          map[vId] = rows;
        }
      }
      return map;
    } catch (err) {
      console.error('[REPORT_REPO] getGpsPointsForVehicles error:', err.message);
      return {};
    }
  }

  /**
   * Sub-millisecond pre-aggregated daily summaries from vehicle_daily_summary
   * for closed IST calendar days (startDateStr..endDateStr inclusive).
   */
  async getDailySummariesForVehicles(vehicleIds, startDateStr, endDateStr) {
    if (!vehicleIds || vehicleIds.length === 0) return {};
    try {
      const query = `
        SELECT
          vehicle_id,
          COALESCE(SUM(total_km), 0)             AS total_km,
          COALESCE(SUM(moving_time_sec), 0)      AS moving_time_sec,
          COALESCE(SUM(idle_time_sec), 0)        AS idle_time_sec,
          COALESCE(SUM(parked_time_sec), 0)      AS parked_time_sec,
          COALESCE(MAX(max_speed), 0)            AS max_speed,
          COALESCE(AVG(NULLIF(avg_speed, 0)), 0) AS avg_speed,
          COALESCE(SUM(fuel_consumed_litres), 0) AS fuel_consumed_litres,
          COALESCE(SUM(fuel_refill_litres), 0)   AS fuel_refill_litres,
          COALESCE(SUM(fuel_drain_litres), 0)    AS fuel_drain_litres,
          COUNT(DISTINCT report_date)::int       AS days_covered
        FROM vehicle_daily_summary
        WHERE vehicle_id = ANY($1::uuid[])
          AND report_date >= $2::date
          AND report_date <= $3::date
        GROUP BY vehicle_id;
      `;
      const res = await db.query(query, [vehicleIds, startDateStr, endDateStr]);
      const map = {};
      for (const row of res.rows) {
        map[row.vehicle_id] = {
          total_km: parseFloat(row.total_km) || 0,
          moving_time_sec: parseInt(row.moving_time_sec, 10) || 0,
          idle_time_sec: parseInt(row.idle_time_sec, 10) || 0,
          parked_time_sec: parseInt(row.parked_time_sec, 10) || 0,
          max_speed: parseFloat(row.max_speed) || 0,
          avg_speed: parseFloat(row.avg_speed) || 0,
          fuel_consumed_litres: parseFloat(row.fuel_consumed_litres) || 0,
          fuel_refill_litres: parseFloat(row.fuel_refill_litres) || 0,
          fuel_drain_litres: parseFloat(row.fuel_drain_litres) || 0,
          days_covered: row.days_covered || 0
        };
      }
      return map;
    } catch (err) {
      console.error('[REPORT_REPO] getDailySummariesForVehicles error:', err.message);
      return {};
    }
  }
}

module.exports = new ReportRepository();
