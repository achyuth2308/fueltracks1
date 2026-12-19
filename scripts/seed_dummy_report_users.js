'use strict';

/**
 * Seed script: Creates two dummy customer users (one with fuel vehicles, one with normal GPS vehicles)
 * and populates 2 days of realistic telemetry (trips, stops, idle, overspeeding, fuel consumption,
 * refills, and theft) so every report in the UI can be tested locally.
 *
 * Credentials:
 *   Fuel User:   dummy_fuel@fueltracks.local   / Password@123
 *   Normal User: dummy_normal@fueltracks.local / Password@123
 */

const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });

const pool = new Pool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: parseInt(process.env.DB_PORT || '5432', 10),
  database: process.env.DB_NAME || 'fueltracks',
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASS || 'postgres',
});

const FUEL_ORG_ID = '11111111-1111-4111-8111-111111111101';
const NORMAL_ORG_ID = '22222222-2222-4222-8222-222222222202';

const FUEL_USER_ID = '11111111-1111-4111-8111-111111111111';
const NORMAL_USER_ID = '22222222-2222-4222-8222-222222222222';

const DUMMY_VEHICLES = [
  {
    id: '11111111-1111-4111-8111-000000000001',
    orgId: FUEL_ORG_ID,
    name: 'FUEL-TRUCK-01',
    plate: 'KA01FT1001',
    imei: '860000000001001',
    hasFuel: true,
    tankCapacity: 300,
    initialFuel: 180.0,
    baseLat: 12.9716,
    baseLng: 77.5946,
    baseOdo: 125000,
  },
  {
    id: '11111111-1111-4111-8111-000000000002',
    orgId: FUEL_ORG_ID,
    name: 'FUEL-TRUCK-02',
    plate: 'KA01FT1002',
    imei: '860000000001002',
    hasFuel: true,
    tankCapacity: 400,
    initialFuel: 240.0,
    baseLat: 12.9352,
    baseLng: 77.6245,
    baseOdo: 240000,
  },
  {
    id: '22222222-2222-4222-8222-000000000001',
    orgId: NORMAL_ORG_ID,
    name: 'NORM-CAR-01',
    plate: 'KA01NM2001',
    imei: '860000000002001',
    hasFuel: false,
    tankCapacity: 50,
    initialFuel: 0,
    baseLat: 12.9784,
    baseLng: 77.6408,
    baseOdo: 45000,
  },
  {
    id: '22222222-2222-4222-8222-000000000002',
    orgId: NORMAL_ORG_ID,
    name: 'NORM-VAN-02',
    plate: 'KA01NM2002',
    imei: '860000000002002',
    hasFuel: false,
    tankCapacity: 65,
    initialFuel: 0,
    baseLat: 12.9141,
    baseLng: 77.6382,
    baseOdo: 88000,
  },
];

async function ensureOrg(id, name) {
  await pool.query(
    `INSERT INTO organizations (id, name, type)
     VALUES ($1, $2, 'customer')
     ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
    [id, name]
  );
}

async function ensureUser(id, orgId, name, email, passwordHash) {
  await pool.query(
    `INSERT INTO users (id, org_id, name, email, password, role, is_active)
     VALUES ($1, $2, $3, $4, $5, 'customer', true)
     ON CONFLICT (email) DO UPDATE
       SET org_id = EXCLUDED.org_id,
           name = EXCLUDED.name,
           password = EXCLUDED.password,
           is_active = true`,
    [id, orgId, name, email, passwordHash]
  );
}

async function ensureVehicleAndDevice(v) {
  const metadata = v.hasFuel
    ? {
        fuel_sensor_enabled: true,
        tankSize: v.tankCapacity,
        tank_size: v.tankCapacity,
        fuelType: 'Diesel',
        fuel_type: 'Diesel',
        speed_limit: 80,
      }
    : { fuel_sensor_enabled: false, speed_limit: 80 };

  await pool.query(
    `INSERT INTO vehicles (id, org_id, imei, name, plate, category, metadata, is_active)
     VALUES ($1, $2, $3, $4, $5, $6, $7, true)
     ON CONFLICT (id) DO UPDATE
       SET org_id = EXCLUDED.org_id,
           imei = EXCLUDED.imei,
           name = EXCLUDED.name,
           plate = EXCLUDED.plate,
           category = EXCLUDED.category,
           metadata = EXCLUDED.metadata,
           is_active = true`,
    [v.id, v.orgId, v.imei, v.name, v.plate, v.hasFuel ? 'truck' : 'car', JSON.stringify(metadata)]
  );

  const licenceId = v.hasFuel ? `EN-DUMMY-${v.imei.slice(-3)}` : `BA-DUMMY-${v.imei.slice(-3)}`;
  await pool.query(
    `INSERT INTO devices (org_id, device_id, device_type, vehicle_id, licence_id)
     VALUES ($1, $2, 'concox', $3, $4)
     ON CONFLICT (device_id) DO UPDATE
       SET vehicle_id = EXCLUDED.vehicle_id,
           org_id = EXCLUDED.org_id,
           licence_id = EXCLUDED.licence_id`,
    [v.orgId, v.imei, v.id, licenceId]
  );
}

async function seedTelemetry(v) {
  const twoDaysAgo = new Date(Date.now() - 48 * 3600 * 1000);
  await pool.query(
    'DELETE FROM gps_points WHERE vehicle_id = $1 AND device_time >= $2',
    [v.id, twoDaysAgo]
  );

  const startEpoch = new Date();
  startEpoch.setDate(startEpoch.getDate() - 1);
  startEpoch.setHours(6, 0, 0, 0);
  const endTime = new Date();

  let currentTime = new Date(startEpoch.getTime());
  let currentFuel = v.initialFuel;
  let currentOdo = v.baseOdo;
  let currentLat = v.baseLat;
  let currentLng = v.baseLng;

  const points = [];
  let stepIdx = 0;

  while (currentTime <= endTime) {
    // 20-min cycle: 10 min moving (with brief overspeed), 4 min idle, 6 min parked
    const phase = stepIdx % 20;
    let speed = 0;
    let ignition = false;

    if (phase < 10) {
      ignition = true;
      speed = phase === 5 ? 92 : 45 + (phase % 3) * 10; // includes overspeed > 80
      currentLat += 0.0025;
      currentLng += 0.002;
      currentOdo += Math.round((speed * 1000) / 60);
      if (v.hasFuel) currentFuel = Math.max(20, currentFuel - 0.35);
    } else if (phase < 14) {
      ignition = true;
      speed = 0; // idle
      if (v.hasFuel) currentFuel = Math.max(20, currentFuel - 0.08);
    } else {
      ignition = false;
      speed = 0; // parked/stopped
    }

    // Inject a fuel refill at step 35 and a fuel theft at step 75 for fuel vehicles
    if (v.hasFuel && stepIdx === 35) {
      currentFuel = Math.min(v.tankCapacity, currentFuel + 85.0);
    }
    if (v.hasFuel && stepIdx === 75 && !ignition) {
      currentFuel = Math.max(15, currentFuel - 28.0);
    }

    points.push([
      v.id,
      currentLat,
      currentLng,
      speed,
      ignition,
      currentOdo,
      v.hasFuel ? Number(currentFuel.toFixed(2)) : null,
      new Date(currentTime.getTime()),
    ]);

    currentTime = new Date(currentTime.getTime() + 60 * 1000);
    stepIdx += 1;
  }

  // Batch insert
  const batchSize = 500;
  for (let i = 0; i < points.length; i += batchSize) {
    const slice = points.slice(i, i + batchSize);
    const values = [];
    const placeholders = slice
      .map((row, idx) => {
        const base = idx * 8;
        values.push(...row);
        return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8})`;
      })
      .join(', ');

    await pool.query(
      `INSERT INTO gps_points (vehicle_id, lat, lng, speed, ignition, odometer, fuel, device_time)
       VALUES ${placeholders}`,
      values
    );
  }

  return points.length;
}

async function main() {
  console.log('Seeding dummy organizations, users, vehicles, and 2-day telemetry...');
  const passwordHash = await bcrypt.hash('Password@123', 10);

  await ensureOrg(FUEL_ORG_ID, 'Dummy Fuel Fleet Org');
  await ensureOrg(NORMAL_ORG_ID, 'Dummy Normal Fleet Org');

  await ensureUser(FUEL_USER_ID, FUEL_ORG_ID, 'Dummy Fuel User', 'dummy_fuel@fueltracks.local', passwordHash);
  await ensureUser(NORMAL_USER_ID, NORMAL_ORG_ID, 'Dummy Normal User', 'dummy_normal@fueltracks.local', passwordHash);

  const fuelGroupId = '11111111-1111-4111-8111-111111111199';
  const normGroupId = '22222222-2222-4222-8222-222222222299';
  await pool.query(
    `INSERT INTO groups (id, org_id, name) VALUES ($1, $2, 'Default Fuel Group') ON CONFLICT (id) DO NOTHING`,
    [fuelGroupId, FUEL_ORG_ID]
  );
  await pool.query(
    `INSERT INTO groups (id, org_id, name) VALUES ($1, $2, 'Default Normal Group') ON CONFLICT (id) DO NOTHING`,
    [normGroupId, NORMAL_ORG_ID]
  );
  await pool.query(
    `INSERT INTO user_groups (user_id, group_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
    [FUEL_USER_ID, fuelGroupId]
  );
  await pool.query(
    `INSERT INTO user_groups (user_id, group_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
    [NORMAL_USER_ID, normGroupId]
  );

  for (const v of DUMMY_VEHICLES) {
    await ensureVehicleAndDevice(v);
    const gid = v.hasFuel ? fuelGroupId : normGroupId;
    await pool.query(
      `INSERT INTO vehicle_groups (vehicle_id, group_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [v.id, gid]
    );
    const count = await seedTelemetry(v);
    await pool.query(
      `INSERT INTO vehicle_latest_state (vehicle_id, lat, lng, speed, ignition, odometer, fuel, last_seen)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
       ON CONFLICT (vehicle_id) DO UPDATE SET last_seen = NOW()`,
      [v.id, v.baseLat, v.baseLng, v.hasFuel ? 48 : 0, v.hasFuel, v.baseOdo + 350, v.hasFuel ? v.initialFuel : null]
    );
    console.log(`  Seeded ${count} GPS points for ${v.name} (IMEI ${v.imei}, hasFuel=${v.hasFuel})`);
  }

  console.log('\nDone! Dummy credentials:');
  console.log('  Fuel User:   dummy_fuel@fueltracks.local   / Password@123');
  console.log('  Normal User: dummy_normal@fueltracks.local / Password@123');
  await pool.end();
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
