const db = require('./config/db');

async function check() {
  const g = await db.query("SELECT g.id, g.name, g.org_id, vg.vehicle_id FROM groups g LEFT JOIN vehicle_groups vg ON vg.group_id = g.id WHERE g.id = 'e5e72768-a24a-46ae-853c-ce3af5bc8f93' OR g.name ILIKE '%mines%' OR g.name ILIKE '%mining%'");
  console.log('GROUPS:', JSON.stringify(g.rows, null, 2));

  // Check all vehicle_groups for 8428 vehicle
  const vg = await db.query("SELECT vg.*, g.name as group_name FROM vehicle_groups vg JOIN groups g ON g.id = vg.group_id WHERE vg.vehicle_id = 'c5879e52-ddcc-4edb-8ed6-9bf521a48d1d'");
  console.log('VEHICLE GROUPS FOR 8428:', JSON.stringify(vg.rows, null, 2));

  process.exit(0);
}
check().catch(e => { console.error(e); process.exit(1); });
