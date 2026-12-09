const axios = require('axios');

async function test(imei) {
  const payload = {
    latitude: 12.9716,
    longitude: 80.2435,
    signalstrength: 25,
    speed: 0,
    odometer: 1000,
    direction: 90,
    isonlinedata: true,
    isignitionon: true,
    gpsdevicets: '2026-11-13 15:55:00',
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
    imeino: imei
  };

  try {
    const res = await axios.post('https://portal.miningvts.in/cron/vehiclegpsdata.php', payload, {
      headers: { 'Content-Type': 'application/json', 'Accept': '*/*' },
      timeout: 10000
    });
    console.log('IMEI ' + imei + ' -> SUCCESS:', res.data);
  } catch (err) {
    console.log('IMEI ' + imei + ' -> ERROR ' + err.response?.status + ':', err.response?.data);
  }
}

async function run() {
  await test('861329087506714'); // returned 403
  await test('861329087486784'); // returned 500
}
run();
