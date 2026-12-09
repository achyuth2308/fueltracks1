const axios = require('axios');

async function probe(imei, label) {
  const payload = {
    latitude: 13.0, longitude: 80.0, signalstrength: 20, speed: 0, odometer: 100, direction: 0,
    isonlinedata: true, isignitionon: true, gpsdevicets: '2026-11-19 17:45:00',
    accelerometer: 0, batterystatustype: 1, batteryvoltage: 4.2, istampered: false,
    extbatteryvoltage: 12.8, mainpowerstatustype: 1, gpsstatus: true, packettype: 'GPS',
    altitude: 20, noofsatellites: 8, operatorname: 'Airtel', servingcellinfo: 'CELL001',
    neighbourcellinfo: 'CELL002', rawdata: 'TEST', isemergency: false, digitalinput: 1,
    digitaloutput: 0, frameno: 1001, analoginput1: 0, analoginput2: 0, imeino: imei
  };

  try {
    const res = await axios.post('https://portal.miningvts.in/cron/vehiclegpsdata.php', payload, { timeout: 5000 });
    console.log(`[${label} - ${imei}] SUCCESS:`, res.status, res.data);
  } catch(e) {
    console.log(`[${label} - ${imei}] ERROR:`, e.response?.status, e.response?.data || e.message);
  }
}

async function run() {
  await probe('861329085368570', '3696');
  await probe('861329087487279', '3631');
  await probe('861329085412899', '8428');
}
run();
