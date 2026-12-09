const db = require('/home/ubuntu/fueltracks1/backend/config/db');
const { parseCodec8Packet } = require('/home/ubuntu/fueltracks1/tcp-server/parser/fmb920Parser');
(async () => {
  // 1. Check AKSHAYA_TG12F5479
  const aVls = await db.query("SELECT * FROM vehicle_latest_state WHERE vehicle_id = 'ade63155-e964-4430-9586-0766ed6407c4'");
  const aRaw = await db.query("SELECT received_at, raw_hex FROM raw_packets WHERE imei = '353691846321684' ORDER BY received_at DESC LIMIT 2");
  console.log('AKSHAYA_VLS:', JSON.stringify(aVls.rows, null, 2));
  if (aRaw.rows[0]) {
    const p = parseCodec8Packet(Buffer.from(aRaw.rows[0].raw_hex, 'hex'));
    console.log('AKSHAYA_IO:', JSON.stringify(p?.records?.[0]?.ioMap));
  }
  // 2. Check JAGAN5075 gps_points daily summary over last 7 days
  const jGp = await db.query("SELECT date_trunc('day', device_time) AS day, MIN(fuel)::numeric(8,2) AS min_f, MAX(fuel)::numeric(8,2) AS max_f, COUNT(*)::int AS pts FROM gps_points WHERE vehicle_id = '369192fe-68a3-4783-82a7-a699210af6b7' AND device_time > NOW() - INTERVAL '10 days' GROUP BY 1 ORDER BY 1 DESC");
  console.log('JAGAN_GP_DAILY:', JSON.stringify(jGp.rows));
  process.exit(0);
})();

