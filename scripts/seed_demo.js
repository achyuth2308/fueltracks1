'use strict';

/**
 * Fresh Demo Seed Script for FuelTracks
 *
 * Creates ONE isolated demo organization (`FuelTracks Live Demo`) with:
 *   - Fuel sensor vehicles (moving, idle, stopped) with refill & theft history
 *   - Non-sensor standard GPS vehicles (moving, idle, offline)
 *   - 2 days of realistic telemetry (trips, stops, idle, overspeeding, fuel)
 *
 * Usage:
 *   node scripts/seed_demo.js
 *
 * Demo Login Credentials:
 *   Email:    demo@fueltracks.in
 *   Password: FuelDemo@2026
 */

const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });

const pool = new Pool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: parseInt(process.env.DB_PORT || '5432', 10),
  database: process.env.DB_NAME || 'fueltracks',
  user: process.env.DB_USER || 'postgres',
  password: process.env.DB_PASS || 'postgres',
});

const DEMO_WHITELABEL_ORG_ID = '99999999-9999-4999-8999-999999999900';
const DEMO_DEALER_ORG_ID = '99999999-9999-4999-8999-999999999902';
const DEMO_ORG_ID = '99999999-9999-4999-8999-999999999901';

const DEMO_WHITELABEL_USER_ID = '99999999-9999-4999-8999-999999999910';
const DEMO_DEALER_USER_ID = '99999999-9999-4999-8999-999999999912';
const DEMO_USER_ID = '99999999-9999-4999-8999-999999999911';

const DEMO_GROUP_ID = '99999999-9999-4999-8999-999999999999';

const DEMO_WHITELABEL_EMAIL = process.env.DEMO_WHITELABEL_EMAIL || 'whitelabel.demo@fueltracks.in';
const DEMO_DEALER_EMAIL = process.env.DEMO_DEALER_EMAIL || 'dealer.demo@fueltracks.in';
const DEMO_EMAIL = process.env.DEMO_EMAIL || 'demo@fueltracks.in';
const DEMO_PASSWORD = process.env.DEMO_PASSWORD || 'FuelDemo@2026';

const DEMO_VEHICLES = [
  // --- Fuel Sensor Vehicles ---
  {
    id: '99999999-9999-4999-8999-000000000001',
    name: 'DEMO-FUEL-01 (Tata Prima)',
    plate: 'KA01DM1001',
    imei: '869900000001001',
    category: 'truck',
    hasFuel: true,
    tankCapacity: 300,
    initialFuel: 185.0,
    baseLat: 12.9716,
    baseLng: 77.5946,
    baseOdo: 125000,
    liveState: { speed: 58, ignition: true, isOnline: true, minutesAgo: 0 },
  },
  {
    id: '99999999-9999-4999-8999-000000000002',
    name: 'DEMO-FUEL-02 (Ashok Leyland)',
    plate: 'KA01DM1002',
    imei: '869900000001002',
    category: 'truck',
    hasFuel: true,
    tankCapacity: 400,
    initialFuel: 260.0,
    baseLat: 12.9352,
    baseLng: 77.6245,
    baseOdo: 240000,
    liveState: { speed: 0, ignition: true, isOnline: true, minutesAgo: 1 },
  },
  {
    id: '99999999-9999-4999-8999-000000000003',
    name: 'DEMO-FUEL-03 (BharatBenz)',
    plate: 'MH12DM1003',
    imei: '869900000001003',
    category: 'truck',
    hasFuel: true,
    tankCapacity: 350,
    initialFuel: 210.0,
    baseLat: 12.9562,
    baseLng: 77.7010,
    baseOdo: 178500,
    liveState: { speed: 0, ignition: false, isOnline: true, minutesAgo: 2 },
  },
  // --- Non-Sensor / Standard GPS Vehicles ---
  {
    id: '99999999-9999-4999-8999-000000000004',
    name: 'DEMO-GPS-01 (Eicher Van)',
    plate: 'KA01DM2001',
    imei: '869900000002001',
    category: 'van',
    hasFuel: false,
    tankCapacity: 60,
    initialFuel: 0,
    baseLat: 12.9784,
    baseLng: 77.6408,
    baseOdo: 45200,
    liveState: { speed: 64, ignition: true, isOnline: true, minutesAgo: 0 },
  },
  {
    id: '99999999-9999-4999-8999-000000000005',
    name: 'DEMO-GPS-02 (Mahindra Furio)',
    plate: 'DL01DM2002',
    imei: '869900000002002',
    category: 'car',
    hasFuel: false,
    tankCapacity: 65,
    initialFuel: 0,
    baseLat: 12.9141,
    baseLng: 77.6382,
    baseOdo: 88300,
    liveState: { speed: 0, ignition: true, isOnline: true, minutesAgo: 1 },
  },
  {
    id: '99999999-9999-4999-8999-000000000006',
    name: 'DEMO-GPS-03 (Tata Ace)',
    plate: 'TN09DM2003',
    imei: '869900000002003',
    category: 'van',
    hasFuel: false,
    tankCapacity: 45,
    initialFuel: 0,
    baseLat: 13.0206,
    baseLng: 77.6479,
    baseOdo: 62100,
    liveState: { speed: 0, ignition: false, isOnline: false, minutesAgo: 180 },
  },
];

async function ensureDemoOrgAndUser() {
  // 1. Whitelabel parent org (dealer tier)
  await pool.query(
    `INSERT INTO organizations (id, name, type, parent_id)
     VALUES ($1, 'FuelTracks Demo Whitelabel', 'dealer', NULL)
     ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, type = 'dealer'`,
    [DEMO_WHITELABEL_ORG_ID]
  );

  // 2. Dealer org under Whitelabel
  await pool.query(
    `INSERT INTO organizations (id, name, type, parent_id)
     VALUES ($1, 'FuelTracks Demo Dealer', 'dealer', $2)
     ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, type = 'dealer', parent_id = EXCLUDED.parent_id`,
    [DEMO_DEALER_ORG_ID, DEMO_WHITELABEL_ORG_ID]
  );

  // 3. Customer org under Dealer (holds the 6 demo vehicles)
  await pool.query(
    `INSERT INTO organizations (id, name, type, parent_id)
     VALUES ($1, 'FuelTracks Live Demo', 'customer', $2)
     ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, type = 'customer', parent_id = EXCLUDED.parent_id`,
    [DEMO_ORG_ID, DEMO_DEALER_ORG_ID]
  );

  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);

  // Whitelabel demo login
  await pool.query(
    `INSERT INTO users (id, org_id, name, email, password, role, is_active)
     VALUES ($1, $2, 'Whitelabel Demo', $3, $4, 'dealer', true)
     ON CONFLICT (email) DO UPDATE
       SET org_id = EXCLUDED.org_id,
           name = EXCLUDED.name,
           password = EXCLUDED.password,
           role = 'dealer',
           is_active = true`,
    [DEMO_WHITELABEL_USER_ID, DEMO_WHITELABEL_ORG_ID, DEMO_WHITELABEL_EMAIL, passwordHash]
  );

  // Dealer demo login
  await pool.query(
    `INSERT INTO users (id, org_id, name, email, password, role, is_active)
     VALUES ($1, $2, 'Dealer Demo', $3, $4, 'dealer', true)
     ON CONFLICT (email) DO UPDATE
       SET org_id = EXCLUDED.org_id,
           name = EXCLUDED.name,
           password = EXCLUDED.password,
           role = 'dealer',
           is_active = true`,
    [DEMO_DEALER_USER_ID, DEMO_DEALER_ORG_ID, DEMO_DEALER_EMAIL, passwordHash]
  );

  // Customer demo login
  await pool.query(
    `INSERT INTO users (id, org_id, name, email, password, role, is_active)
     VALUES ($1, $2, 'Demo User', $3, $4, 'customer', true)
     ON CONFLICT (email) DO UPDATE
       SET org_id = EXCLUDED.org_id,
           name = EXCLUDED.name,
           password = EXCLUDED.password,
           role = 'customer',
           is_active = true`,
    [DEMO_USER_ID, DEMO_ORG_ID, DEMO_EMAIL, passwordHash]
  );

  await pool.query(
    `INSERT INTO groups (id, org_id, name, description)
     VALUES ($1, $2, 'Demo Fleet', 'Mixed fuel-sensor and standard GPS demo vehicles')
     ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`,
    [DEMO_GROUP_ID, DEMO_ORG_ID]
  );

  await pool.query(
    `INSERT INTO user_groups (user_id, group_id)
     VALUES ($1, $2)
     ON CONFLICT DO NOTHING`,
    [DEMO_USER_ID, DEMO_GROUP_ID]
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
    : {
        fuel_sensor_enabled: false,
        speed_limit: 80,
      };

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
    [v.id, DEMO_ORG_ID, v.imei, v.name, v.plate, v.category, JSON.stringify(metadata)]
  );

  const licenceId = v.hasFuel ? `EN-DEMO-${v.imei.slice(-3)}` : `BA-DEMO-${v.imei.slice(-3)}`;
  await pool.query(
    `INSERT INTO devices (org_id, device_id, device_type, vehicle_id, licence_id)
     VALUES ($1, $2, 'concox', $3, $4)
     ON CONFLICT (device_id) DO UPDATE
       SET vehicle_id = EXCLUDED.vehicle_id,
           org_id = EXCLUDED.org_id,
           licence_id = EXCLUDED.licence_id`,
    [DEMO_ORG_ID, v.imei, v.id, licenceId]
  );

  await pool.query(
    `INSERT INTO vehicle_groups (vehicle_id, group_id)
     VALUES ($1, $2)
     ON CONFLICT DO NOTHING`,
    [v.id, DEMO_GROUP_ID]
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
  const endTime = new Date(Date.now() - v.liveState.minutesAgo * 60 * 1000);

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
      currentLat += 0.0022;
      currentLng += 0.0018;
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

    // Inject realistic fuel refill & fuel theft events for fuel-sensor vehicles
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

  const lastSeen = new Date(Date.now() - v.liveState.minutesAgo * 60 * 1000);
  await pool.query(
    `INSERT INTO vehicle_latest_state (vehicle_id, lat, lng, speed, ignition, odometer, fuel, is_online, last_seen, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
     ON CONFLICT (vehicle_id) DO UPDATE
       SET lat = EXCLUDED.lat,
           lng = EXCLUDED.lng,
           speed = EXCLUDED.speed,
           ignition = EXCLUDED.ignition,
           odometer = EXCLUDED.odometer,
           fuel = EXCLUDED.fuel,
           is_online = EXCLUDED.is_online,
           last_seen = EXCLUDED.last_seen,
           updated_at = NOW()`,
    [
      v.id,
      currentLat,
      currentLng,
      v.liveState.speed,
      v.liveState.ignition,
      currentOdo,
      v.hasFuel ? Number(currentFuel.toFixed(2)) : null,
      v.liveState.isOnline,
      lastSeen,
    ]
  );

  return points.length;
}

async function main() {
  console.log('Seeding fresh FuelTracks Live Demo organization...');
  await ensureDemoOrgAndUser();

  for (const v of DEMO_VEHICLES) {
    await ensureVehicleAndDevice(v);
    const count = await seedTelemetry(v);
    console.log(
      `  [OK] ${v.name} | IMEI: ${v.imei} | fuel_sensor=${v.hasFuel} | online=${v.liveState.isOnline} | ${count} pts`
    );
  }

  console.log('\nFresh demo accounts ready!');
  console.log('  URL:        https://app.fueltracks.in');
  console.log(`  Whitelabel: ${DEMO_WHITELABEL_EMAIL} / ${DEMO_PASSWORD}`);
  console.log(`  Dealer:     ${DEMO_DEALER_EMAIL} / ${DEMO_PASSWORD}`);
  console.log(`  Customer:   ${DEMO_EMAIL} / ${DEMO_PASSWORD}`);
  await pool.end();
}

main().catch((err) => {
  console.error('Demo seed failed:', err);
  process.exit(1);
});
