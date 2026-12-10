/**
 * Rebuild gps_points rows that are missing although the raw packet was received and stored.
 * (Happens when the live insert failed under DB load - the packet is in raw_packets but not in gps_points.)
 *
 * Usage:
 *   node repair_gps_from_raw.js --from 2026-12-06 --to 2026-12-10            # DRY RUN: counts only
 *   node repair_gps_from_raw.js --from 2026-12-06 --to 2026-12-10 --apply    # insert the missing points
 *   optional: --imei 861329080900419   --hours 1 (chunk size, default 1)
 * Days are UTC days of raw_packets.received_at (inclusive). Idempotent: ON CONFLICT (vehicle_id, device_time) DO NOTHING.
 * Same validity rules as the live path: inside India bbox, non-zero, not a heartbeat.
 * Run under: ionice -c3 nice -n 19 node ...   (raw_packets is partitioned by received_at day)
 */
const { Pool } = require('pg');
const env = require('../config/env');

const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : null; };
const FROM = arg('--from'); const TO = arg('--to') || FROM;
const APPLY = process.argv.includes('--apply');
const IMEI = arg('--imei');
const HOURS = parseInt(arg('--hours') || '1', 10);
if (!/^\d{4}-\d{2}-\d{2}$/.test(FROM || '') || !/^\d{4}-\d{2}-\d{2}$/.test(TO || '')) {
  console.error('Usage: node repair_gps_from_raw.js --from YYYY-MM-DD [--to YYYY-MM-DD] [--imei X] [--apply]'); process.exit(1);
}

const pool = new Pool({
  host: env.DB_HOST || '127.0.0.1', port: parseInt(env.DB_PORT, 10) || 5432,
  database: env.DB_NAME || 'fueltracks_restore_test', user: env.DB_USER || 'fuel', password: env.DB_PASS,
  max: 1, statement_timeout: 0
});
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const CAND = `
  SELECT DISTINCT ON (v.id, r.device_time)
         v.id AS vid, r.device_time AS dt,
         (r.parsed_data->>'lat')::float8 AS lat, (r.parsed_data->>'lng')::float8 AS lng,
         round(NULLIF(r.parsed_data->>'speed','')::numeric)::int AS speed,
         round(NULLIF(r.parsed_data->>'direction','')::numeric)::int AS direction,
         NULLIF(r.parsed_data->>'fuel','')::numeric AS fuel,
         (r.parsed_data->>'ignition')::boolean AS ignition,
         round(NULLIF(r.parsed_data->>'satellites','')::numeric)::int AS satellites,
         round(NULLIF(r.parsed_data->>'battery','')::numeric)::int AS battery,
         NULLIF(r.parsed_data->>'voltage','')::numeric AS voltage,
         COALESCE((r.parsed_data->>'isLive')::boolean, true) AS is_live
  FROM raw_packets r
  JOIN vehicles v ON v.imei = r.imei
  WHERE r.received_at >= $1 AND r.received_at < $2
    AND r.parsed = true AND r.device_time IS NOT NULL
    AND r.parsed_data ? 'lat' AND r.parsed_data ? 'lng'
    AND COALESCE(r.parsed_data->>'isHeartbeat','false') <> 'true'
    AND (r.parsed_data->>'lat') ~ '^-?[0-9.]+$' AND (r.parsed_data->>'lng') ~ '^-?[0-9.]+$'
    AND (r.parsed_data->>'lat')::float8 BETWEEN 6 AND 38 AND (r.parsed_data->>'lng')::float8 BETWEEN 65 AND 100
    ${IMEI ? "AND r.imei = $3" : ''}
`;

(async () => {
  const client = await pool.connect();
  await client.query("SET statement_timeout = 0");
  let totalMissing = 0, totalInserted = 0;
  const perVeh = new Map();
  try {
    const start = new Date(FROM + 'T00:00:00Z'); const end = new Date(TO + 'T00:00:00Z'); end.setUTCDate(end.getUTCDate() + 1);
    for (let t = new Date(start); t < end; t = new Date(t.getTime() + HOURS * 3600e3)) {
      const t2 = new Date(Math.min(t.getTime() + HOURS * 3600e3, end.getTime()));
      const params = [t.toISOString(), t2.toISOString()]; if (IMEI) params.push(IMEI);
      if (!APPLY) {
        const r = await client.query(`
          WITH c AS (${CAND})
          SELECT c.vid, count(*)::int n FROM c
          WHERE NOT EXISTS (SELECT 1 FROM gps_points g WHERE g.vehicle_id = c.vid AND g.device_time = c.dt)
          GROUP BY c.vid`, params);
        let n = 0; for (const row of r.rows) { n += row.n; perVeh.set(row.vid, (perVeh.get(row.vid) || 0) + row.n); }
        totalMissing += n;
        if (n) console.log(`${t.toISOString()} missing=${n} vehicles=${r.rows.length}`);
      } else {
        const r = await client.query(`
          WITH c AS (${CAND})
          INSERT INTO gps_points (vehicle_id, lat, lng, speed, direction, odometer, fuel, ignition, satellites, battery, voltage, is_live, device_time)
          SELECT vid, lat, lng, speed, direction, NULL, fuel, ignition, satellites, battery, voltage, is_live, dt FROM c
          WHERE NOT EXISTS (SELECT 1 FROM gps_points g WHERE g.vehicle_id = c.vid AND g.device_time = c.dt)
          ON CONFLICT (vehicle_id, device_time) DO NOTHING`, params);
        totalInserted += r.rowCount;
        if (r.rowCount) console.log(`${t.toISOString()} inserted=${r.rowCount}`);
      }
      await sleep(250);
    }
    if (APPLY) console.log(`DONE inserted=${totalInserted}`);
    else console.log(`DRY RUN DONE: missing points=${totalMissing} across ${perVeh.size} vehicles (nothing written)`);
  } finally { client.release(); await pool.end(); }
})().catch((e) => { console.error('REPAIR FATAL', e.message); process.exit(1); });
