// Simulator / Demo Data Seeder for Add-on 05 (Fleet Profit Dashboard & Fixed Costs)
// Run: node fueltracks1/backend/scripts/seedFleetProfitDemo.js

const db = require('../config/db');
const model = require('../models/vehicleComplianceModel');

const ADMIN_ORG_ID = 'a0000000-0000-0000-0000-000000000001'; // FuelTracks Platform (Super Admin org)
const ADMIN_USER_ID = 'b0000000-0000-0000-0000-000000000001';

const DEMO_VEHICLES = [
  {
    id: 'e1000000-0000-4000-8000-000000000001',
    imei: '860000000000101',
    plate: 'MH12FT1001',
    name: 'BharatBenz 2823R',
    vehicle_type: 'Truck 10-tyre',
    driver_name: 'Ramesh Patil',
    profile: 'high_profit',
  },
  {
    id: 'e1000000-0000-4000-8000-000000000002',
    imei: '860000000000102',
    plate: 'KA01FT2002',
    name: 'Tata Prima 5530',
    vehicle_type: 'Trailer 18-tyre+',
    driver_name: 'Suresh Gowda',
    profile: 'steady_profit',
  },
  {
    id: 'e1000000-0000-4000-8000-000000000003',
    imei: '860000000000103',
    plate: 'TN09FT3003',
    name: 'Ashok Leyland 1920',
    vehicle_type: 'Truck 6-tyre',
    driver_name: 'Murugan K',
    profile: 'low_margin',
  },
  {
    id: 'e1000000-0000-4000-8000-000000000004',
    imei: '860000000000104',
    plate: 'GJ05FT4004',
    name: 'Eicher Pro 3015',
    vehicle_type: 'LCV 4-tyre',
    driver_name: 'Vikram Jadeja',
    profile: 'loss_maker',
  },
];

function monthDate(monthsAgo, day) {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth() - monthsAgo, 1);
  const maxDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  const safeDay = Math.min(day, monthsAgo === 0 ? Math.max(1, now.getDate()) : maxDay);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(safeDay).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

async function run() {
  console.log('Checking existing vehicles for org:', ADMIN_ORG_ID);

  // Ensure demo vehicles exist
  for (const dv of DEMO_VEHICLES) {
    const existing = await db.query(
      `SELECT id FROM vehicles WHERE org_id = $1 AND (id = $2 OR plate = $3)`,
      [ADMIN_ORG_ID, dv.id, dv.plate]
    );
    let vid = existing.rows[0]?.id;
    if (!vid) {
      const ins = await db.query(
        `INSERT INTO vehicles (id, org_id, imei, plate, name)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (id) DO UPDATE SET plate = EXCLUDED.plate, name = EXCLUDED.name
         RETURNING id`,
        [dv.id, ADMIN_ORG_ID, dv.imei, dv.plate, dv.name]
      );
      vid = ins.rows[0].id;
      console.log(`Created vehicle ${dv.plate} (${vid})`);
    } else {
      console.log(`Found vehicle ${dv.plate} (${vid})`);
    }
    dv.actual_id = vid;

    await model.upsertVehicleProfile(vid, ADMIN_ORG_ID, {
      vehicle_type: dv.vehicle_type,
      ownership_type: 'Own',
      driver_name: dv.driver_name,
      odometer_now: 125000,
    });
  }

  // Support --reset to refresh demo data cleanly
  if (process.argv.includes('--reset')) {
    console.log('Resetting demo data for org:', ADMIN_ORG_ID);
    await db.query(`DELETE FROM vehicle_fixed_costs WHERE organization_id = $1`, [ADMIN_ORG_ID]);
    await db.query(`DELETE FROM vehicle_diesel_logs WHERE organization_id = $1`, [ADMIN_ORG_ID]);
    await db.query(`DELETE FROM vehicle_service_jobs WHERE organization_id = $1`, [ADMIN_ORG_ID]);
    await db.query(`DELETE FROM vehicle_expenditures WHERE organization_id = $1`, [ADMIN_ORG_ID]);
    await db.query(`DELETE FROM vehicle_trips WHERE organization_id = $1`, [ADMIN_ORG_ID]);
  }

  // Check if trips already seeded for this org
  const existingTrips = await db.query(
    `SELECT COUNT(*)::int AS cnt FROM vehicle_trips WHERE organization_id = $1`,
    [ADMIN_ORG_ID]
  );
  if (existingTrips.rows[0].cnt > 0) {
    console.log(`Already has ${existingTrips.rows[0].cnt} trips. Pass --reset to re-seed.`);
    const analytics = await model.getFleetProfitAnalytics({ organizationId: ADMIN_ORG_ID, months: 6 });
    console.log('Current Analytics KPIs:', analytics.kpis);
    process.exit(0);
  }
  await db.query(`DELETE FROM vehicle_fixed_costs WHERE organization_id = $1`, [ADMIN_ORG_ID]);

  // 1. Seed Fixed Costs per Vehicle
  for (const dv of DEMO_VEHICLES) {
    const vid = dv.actual_id;
    const emi = dv.profile === 'high_profit' ? 42000 : dv.profile === 'steady_profit' ? 55000 : dv.profile === 'low_margin' ? 32000 : 38000;
    const salary = dv.profile === 'steady_profit' ? 26000 : 22000;

    await model.createVehicleFixedCost({
      organizationId: ADMIN_ORG_ID,
      createdBy: ADMIN_USER_ID,
      data: { vehicle_id: vid, cost_head: 'Vehicle EMI', billing_cycle: 'monthly', amount: emi, notes: 'Bank loan EMI (Demo)' },
    });
    await model.createVehicleFixedCost({
      organizationId: ADMIN_ORG_ID,
      createdBy: ADMIN_USER_ID,
      data: { vehicle_id: vid, cost_head: 'Driver salary', billing_cycle: 'monthly', amount: salary, notes: 'Fixed monthly pay (Demo)' },
    });
    await model.createVehicleFixedCost({
      organizationId: ADMIN_ORG_ID,
      createdBy: ADMIN_USER_ID,
      data: { vehicle_id: vid, cost_head: 'Insurance', billing_cycle: 'yearly', amount: 48000, notes: 'Comprehensive annual policy ÷ 12 (Demo)' },
    });
    await model.createVehicleFixedCost({
      organizationId: ADMIN_ORG_ID,
      createdBy: ADMIN_USER_ID,
      data: { vehicle_id: vid, cost_head: 'Road tax and permits', billing_cycle: 'yearly', amount: 24000, notes: 'National permit + tax ÷ 12 (Demo)' },
    });
    await model.createVehicleFixedCost({
      organizationId: ADMIN_ORG_ID,
      createdBy: ADMIN_USER_ID,
      data: { vehicle_id: vid, cost_head: 'GPS tracker', billing_cycle: 'monthly', amount: 650, notes: 'FuelTracks subscription (Demo)' },
    });
  }

  // 2. Seed 6 months (monthsAgo = 5..0) of Trips, Diesel, Repairs, Tyres, Other
  for (let m = 5; m >= 0; m--) {
    const scale = m === 0 ? 0.65 : 1; // partial current month
    for (const dv of DEMO_VEHICLES) {
      const vid = dv.actual_id;

      let km = 5200;
      let freight = 245000;
      let dieselAmt = 98000;
      let tollAmt = 14000;
      let bhattaAmt = 12000;
      let repairAmt = 6500;

      if (dv.profile === 'steady_profit') {
        km = 6100;
        freight = 290000;
        dieselAmt = 125000;
        tollAmt = 18000;
        bhattaAmt = 15000;
        repairAmt = 9000;
      } else if (dv.profile === 'low_margin') {
        km = 4200;
        freight = 175000;
        dieselAmt = 84000;
        tollAmt = 11000;
        bhattaAmt = 9500;
        repairAmt = 14000;
      } else if (dv.profile === 'loss_maker') {
        km = 2600;
        freight = 108000;
        dieselAmt = 59000;
        tollAmt = 7500;
        bhattaAmt = 8000;
        repairAmt = m === 2 ? 42000 : 18500; // heavy breakdown month
      }

      const tripDate = monthDate(m, 10);
      const dieselDate = monthDate(m, 12);
      const svcDate = monthDate(m, 15);

      await model.createTrip({
        organization_id: ADMIN_ORG_ID,
        created_by: ADMIN_USER_ID,
        vehicle_id: vid,
        trip_date: tripDate,
        driver_name: dv.driver_name,
        party_name: 'Reliance Retail Logistics',
        from_location: 'Pune',
        to_location: 'Bengaluru',
        material: 'Industrial Goods',
        load_tonnes: 18,
        distance_km: Math.round(km * scale),
        freight_amount: Math.round(freight * scale),
        advance_amount: Math.round(freight * scale * 0.4),
        diesel_amount: 0, // logged separately in diesel_logs to avoid double count
        toll_amount: Math.round(tollAmt * scale),
        bhatta_other_amount: Math.round(bhattaAmt * scale),
        pod_status: m === 0 ? 'Pending' : 'Received',
        payment_type: 'To be billed',
        delivery_status: m === 0 ? 'In Transit' : 'Delivered',
      });

      const litres = Math.round((dieselAmt * scale) / 92);
      await model.createDieselLog({
        organization_id: ADMIN_ORG_ID,
        created_by: ADMIN_USER_ID,
        vehicle_id: vid,
        log_date: dieselDate,
        litres,
        rate_per_litre: 92,
        total_amount: Math.round(dieselAmt * scale),
        odometer: 120000 + (5 - m) * Math.round(km * scale),
        pump_place: 'HPCL Highway Pump',
        notes: 'Demo diesel log',
      });

      const svcTotal = Math.round(repairAmt * scale);
      const partsCost = Math.round(svcTotal * 0.7);
      const labourCost = svcTotal - partsCost;
      await model.createServiceJob({
        organization_id: ADMIN_ORG_ID,
        created_by: ADMIN_USER_ID,
        vehicle_id: vid,
        service_date: svcDate,
        work_type: dv.profile === 'loss_maker' && m === 2 ? 'Engine work' : 'Periodic service',
        garage: 'Highway Fleet Care',
        odometer: 120000 + (5 - m) * Math.round(km * scale),
        parts_cost: partsCost,
        labour_cost: labourCost,
        notes: 'Demo maintenance',
      });

      if (m % 2 === 1) {
        await model.createExpenditure({
          organization_id: ADMIN_ORG_ID,
          created_by: ADMIN_USER_ID,
          vehicle_id: vid,
          expense_date: monthDate(m, 18),
          category: 'Weighbridge & Parking',
          amount: 2400,
          notes: 'Demo misc running expense',
        });
      }
    }
  }

  const analytics = await model.getFleetProfitAnalytics({ organizationId: ADMIN_ORG_ID, months: 6 });
  console.log('Seeded Fleet Profit Demo Data successfully!');
  console.log('KPIs:', analytics.kpis);
  console.log('Insights:', analytics.insights);
  process.exit(0);
}

run().catch((err) => {
  console.error('Seed error:', err);
  process.exit(1);
});
