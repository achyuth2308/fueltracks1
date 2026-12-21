// Simulator / Verification script for Vehicle Compliance, Tyres, Expenditures & P&L
const fs = require('fs');
const path = require('path');
const db = require('./config/db');
const model = require('./models/vehicleComplianceModel');

async function run() {
  const migrationSql = fs.readFileSync(
    path.join(__dirname, 'migrations', '2026-12-19_vehicle_compliance_expenses_pnl.sql'),
    'utf8'
  );
  await db.query(migrationSql);
  console.log('1. Migration applied successfully.');

  const { rows: vehicles } = await db.query('SELECT id, name, org_id FROM vehicles LIMIT 1');
  if (!vehicles.length) {
    console.log('No vehicles found in DB.');
    process.exit(0);
  }
  const v = vehicles[0];
  console.log('2. Using sample vehicle:', v);

  const today = new Date();
  const in10Days = new Date(today.getTime() + 10 * 86400000).toISOString().slice(0, 10);
  const in60Days = new Date(today.getTime() + 60 * 86400000).toISOString().slice(0, 10);
  const yesterday = new Date(today.getTime() - 86400000).toISOString().slice(0, 10);
  const todayStr = today.toISOString().slice(0, 10);

  const doc1 = await model.createDocument({
    vehicle_id: v.id,
    organization_id: v.org_id,
    doc_type: 'insurance',
    document_number: 'INS-SIM-001',
    provider_or_authority: 'ICICI Lombard',
    issue_date: todayStr,
    expiry_date: in10Days,
    amount: 18500,
    alert_days_before: 15,
  });

  const doc2 = await model.createDocument({
    vehicle_id: v.id,
    organization_id: v.org_id,
    doc_type: 'fitness',
    document_number: 'FC-SIM-002',
    provider_or_authority: 'RTO Hyderabad',
    issue_date: todayStr,
    expiry_date: in60Days,
    amount: 3200,
    alert_days_before: 30,
  });

  const doc3 = await model.createDocument({
    vehicle_id: v.id,
    organization_id: v.org_id,
    doc_type: 'national_permit',
    document_number: 'NP-SIM-003',
    provider_or_authority: 'National Permit',
    issue_date: todayStr,
    expiry_date: yesterday,
    amount: 16500,
    alert_days_before: 30,
  });

  const tyre1 = await model.createTyre({
    vehicle_id: v.id,
    organization_id: v.org_id,
    position: 'Front Left',
    brand_model: 'MRF Steel Muscle',
    serial_number: 'TYR-9988',
    installed_date: todayStr,
    odometer_at_install: 45200,
    cost: 22000,
  });

  const exp1 = await model.createExpenditure({
    vehicle_id: v.id,
    organization_id: v.org_id,
    expense_date: todayStr,
    category: 'Repair',
    amount: 4800,
    payment_mode: 'UPI',
  });

  const rev1 = await model.createRevenue({
    vehicle_id: v.id,
    organization_id: v.org_id,
    revenue_date: todayStr,
    source: 'Trip / Freight',
    amount: 95000,
  });

  console.log('3. Documents status check:');
  const docs = await model.listDocuments({ organizationId: v.org_id, vehicleId: v.id });
  console.table(docs.map((d) => ({ id: d.id, type: d.doc_type, expiry: d.expiry_date, status: d.status, amount: d.amount })));

  console.log('4. Profit & Loss summary:');
  const pnl = await model.getVehiclePnL({ organizationId: v.org_id, vehicleId: v.id });
  console.table(pnl);

  // Clean up dummy records
  await model.deleteDocument(doc1.id, v.org_id);
  await model.deleteDocument(doc2.id, v.org_id);
  await model.deleteDocument(doc3.id, v.org_id);
  await model.deleteTyre(tyre1.id, v.org_id);
  await model.deleteExpenditure(exp1.id, v.org_id);
  await model.deleteRevenue(rev1.id, v.org_id);
  console.log('5. Cleaned up dummy simulator records.');

  process.exit(0);
}

run().catch((err) => {
  console.error('Simulator failed:', err);
  process.exit(1);
});
