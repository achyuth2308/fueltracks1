const db = require('./config/db');

async function run() {
  const vId = 'ff81bcc1-722b-4cd1-b97a-1ab67ec44acf';
  const r = await db.query(`
    SELECT min(device_time) as first_5, max(device_time) as last_5, count(*) as count_5
    FROM gps_points
    WHERE vehicle_id = $1 AND fuel <= 10 AND device_time >= '2026-11-18 18:30:00'
  `, [vId]);
  console.log('Low fuel points in DB:', r.rows[0]);

  const ranges = await db.query(`
    SELECT device_time, fuel, speed, ignition 
    FROM (
      SELECT device_time, fuel, speed, ignition, lag(fuel) over (order by device_time) as prev_f
      FROM gps_points
      WHERE vehicle_id = $1 AND device_time >= '2026-11-18 18:30:00'
    ) t
    WHERE (fuel <= 10 AND prev_f > 10) OR (fuel > 10 AND prev_f <= 10)
    ORDER BY device_time ASC
  `, [vId]);
  console.log('Transitions between normal fuel and low fuel in DB:', ranges.rows);

  process.exit(0);
}

run().catch(e => { console.error(e); process.exit(1); });
