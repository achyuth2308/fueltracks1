const db = require('/home/ubuntu/fueltracks1/backend/config/db');
(async () => {
  const c = await db.query("SELECT date_trunc('day', device_time) AS d, MIN(fuel)::numeric(8,2) AS min_f, MAX(fuel)::numeric(8,2) AS max_f, COUNT(*)::int AS pts FROM gps_points WHERE vehicle_id = '369192fe-68a3-4783-82a7-a699210af6b7' AND device_time >= '2026-11-25 00:00:00' AND device_time <= '2026-12-07 12:00:00' GROUP BY 1 ORDER BY 1 DESC");
  console.log('GP_DAYS:', JSON.stringify(c.rows));
  process.exit(0);
})();

