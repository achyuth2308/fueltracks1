const db = require('./config/db');

async function run() {
  const vId = 'ff81bcc1-722b-4cd1-b97a-1ab67ec44acf';
  console.log('Running targeted cleanup of disconnected sensor points for vehicle', vId);
  
  const start = Date.now();
  const res = await db.query(`
    UPDATE gps_points 
    SET fuel = NULL 
    WHERE vehicle_id = $1 
      AND fuel <= 5 
      AND device_time >= '2026-11-18 18:30:00'
  `, [vId]);
  console.log(`Updated ${res.rowCount} rows in ${Date.now() - start}ms`);

  // Verify
  const check = await db.query(`
    SELECT count(*) as count_5
    FROM gps_points
    WHERE vehicle_id = $1 AND fuel <= 5 AND device_time >= '2026-11-18 18:30:00'
  `, [vId]);
  console.log('Remaining fuel <= 5 rows:', check.rows[0].count_5);

  process.exit(0);
}

run().catch(e => { console.error(e); process.exit(1); });
