const db = require('/home/ubuntu/fueltracks1/backend/config/db');
(async () => {
  const s = await db.query("SELECT report_date, start_fuel, end_fuel, total_refill, total_theft, fuel_consumed FROM vehicle_daily_summary WHERE vehicle_id = '369192fe-68a3-4783-82a7-a699210af6b7' ORDER BY report_date DESC LIMIT 12");
  console.log('SUMMARY:', JSON.stringify(s.rows));
  const c = await db.query("SELECT MIN(fuel)::numeric(8,2) as min_f, MAX(fuel)::numeric(8,2) as max_f FROM gps_points WHERE vehicle_id = '369192fe-68a3-4783-82a7-a699210af6b7' AND device_time >= '2026-12-04 00:00:00' AND device_time <= '2026-12-07 12:00:00'");
  console.log('DEC4_7_MINMAX:', JSON.stringify(c.rows));
  process.exit(0);
})();

