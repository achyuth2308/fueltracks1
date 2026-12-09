const db = require('./backend/config/db');

async function test() {
  const res = await db.query(`
    SELECT id, name, plate, metadata
    FROM vehicles
    WHERE name ILIKE '%MVREDDY%' OR plate ILIKE '%TS12UD2790%' OR name ILIKE '%2790%'
  `);
  
  if (res.rows.length === 0) {
    console.log('No vehicle found matching MVREDDY / TS12UD2790');
    const all = await db.query(`SELECT id, name, plate FROM vehicles WHERE is_active = true LIMIT 30`);
    console.table(all.rows);
  } else {
    for (const v of res.rows) {
      console.log(`\n=================== Vehicle: ${v.name} (${v.plate}) [${v.id}] ===================`);
      console.log('metadata.fuelType:', v.metadata?.fuelType);
      console.log('metadata.sensorType:', v.metadata?.sensorType);
      console.log('metadata.sensorNo:', v.metadata?.sensorNo);
      console.log('metadata.fuelCalibration.fuelType:', v.metadata?.fuelCalibration?.fuelType);
      console.log('metadata.fuelCalibration.sensorType:', v.metadata?.fuelCalibration?.sensorType);
      console.log('metadata.fuelCalibration.directSensorType:', v.metadata?.fuelCalibration?.directSensorType);
      console.log('metadata.fuelCalibration.calibrateType:', v.metadata?.fuelCalibration?.calibrateType);
      console.log('metadata.fuelCalibration.tanks:', JSON.stringify(v.metadata?.fuelCalibration?.tanks, null, 2));
      console.log('metadata.fuelConfig:', JSON.stringify(v.metadata?.fuelConfig, null, 2));
    }
  }

  process.exit(0);
}

test().catch(e => { console.error(e); process.exit(1); });
