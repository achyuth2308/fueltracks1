const db = require('/home/ubuntu/fueltracks1/backend/config/db');
(async () => {
  const b20 = await db.query(
    "SELECT received_at, imei, packet_type, parsed, error, parsed_data, LEFT(raw_hex, 200) AS hex FROM raw_packets WHERE received_at > NOW() - INTERVAL '2 hours' AND packet_type LIKE 'B20%' ORDER BY received_at DESC LIMIT 25"
  );
  console.log('B20_RECENT:', JSON.stringify(b20.rows, null, 2));
  const imeis = await db.query(
    "SELECT imei, COUNT(*)::int AS cnt, MIN(received_at) AS first_rx, MAX(received_at) AS last_rx FROM raw_packets WHERE received_at > NOW() - INTERVAL '6 hours' AND packet_type LIKE 'B20%' GROUP BY imei ORDER BY last_rx DESC"
  );
  console.log('B20_IMEIS_6H:', JSON.stringify(imeis.rows));
  const v = await db.query("SELECT id, name, imei, device_version FROM vehicles WHERE device_version ILIKE '%B20%' OR metadata->>'deviceModel' ILIKE '%B20%'");
  console.log('B20_VEHICLES:', JSON.stringify(v.rows));
  process.exit(0);
})();

