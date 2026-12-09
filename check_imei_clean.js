const db = require('./backend/config/db');
const axios = require('axios');

async function check() {
  const v = await db.query("SELECT * FROM vehicles WHERE imei = '861329085488790'");
  console.log('Vehicle plate:', v.rows[0]?.plate, 'ID:', v.rows[0]?.id);
  const pt = await db.query("SELECT * FROM gps_points WHERE vehicle_id = $1 ORDER BY device_time DESC LIMIT 1", [v.rows[0]?.id]);
  console.log('Latest point time:', pt.rows[0]?.device_time, 'lat/lng:', pt.rows[0]?.lat, pt.rows[0]?.lng);

  const payload = {
    latitude: Number(pt.rows[0]?.lat) || 12.9716,
    longitude: Number(pt.rows[0]?.lng) || 80.2435,
    signalstrength: 25,
    speed: Math.round(Number(pt.rows[0]?.speed) || 0),
    odometer: Math.round(Number(pt.rows[0]?.odometer) || 1000),
    direction: 90,
    isonlinedata: true,
    isignitionon: pt.rows[0]?.ignition === true,
    gpsdevicets: '2026-11-13 15:50:00',
    accelerometer: 0,
    batterystatustype: 1,
    batteryvoltage: 12.5,
    istampered: false,
    extbatteryvoltage: 12.8,
    mainpowerstatustype: 1,
    gpsstatus: true,
    packettype: 'GPS',
    altitude: 20,
    noofsatellites: 8,
    operatorname: 'Airtel',
    servingcellinfo: 'CELL001',
    neighbourcellinfo: 'CELL002',
    rawdata: 'GPS_PACKET',
    isemergency: false,
    digitalinput: 1,
    digitaloutput: 0,
    frameno: 1001,
    analoginput1: 0,
    analoginput2: 0,
    imeino: '861329085488790'
  };

  try {
    const res = await axios.post('https://portal.miningvts.in/cron/vehiclegpsdata.php', payload, {
      headers: { 'Content-Type': 'application/json', 'Accept': '*/*' }
    });
    console.log('Direct Push Result:', res.data);
  } catch (e) {
    console.log('Direct Push Error:', e.response?.status, e.response?.data);
  }
  process.exit(0);
}
check();
