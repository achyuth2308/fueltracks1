const db = require('./config/db');
const m = require('./models/vehicleComplianceModel');

(async () => {
  const { rows } = await db.query(
    "SELECT id, name, org_id FROM vehicles WHERE org_id = '70de7141-41ce-405b-8867-236b76b127df' LIMIT 2"
  );
  if (!rows.length) {
    console.log('No vehicles found for org');
    process.exit(1);
  }
  const v1 = rows[0];
  const v2 = rows[1] || rows[0];
  const t = new Date();
  const d = (off) => new Date(t.getTime() + off * 86400000).toISOString().slice(0, 10);

  await m.createDocument({
    vehicle_id: v1.id,
    organization_id: v1.org_id,
    doc_type: 'insurance',
    document_number: 'INS-2026-001',
    provider_or_authority: 'ICICI Lombard',
    issue_date: d(-350),
    expiry_date: d(10),
    amount: 18500,
    alert_days_before: 15,
  });
  await m.createDocument({
    vehicle_id: v1.id,
    organization_id: v1.org_id,
    doc_type: 'fitness',
    document_number: 'FC-2026-002',
    provider_or_authority: 'RTO Hyderabad',
    issue_date: d(-100),
    expiry_date: d(60),
    amount: 3200,
    alert_days_before: 30,
  });
  await m.createDocument({
    vehicle_id: v2.id,
    organization_id: v2.org_id,
    doc_type: 'national_permit',
    document_number: 'NP-2026-003',
    provider_or_authority: 'National Permit',
    issue_date: d(-365),
    expiry_date: d(-2),
    amount: 16500,
    alert_days_before: 30,
  });
  await m.createTyre({
    vehicle_id: v1.id,
    organization_id: v1.org_id,
    position: 'Front Left',
    brand_model: 'MRF Steel Muscle',
    serial_number: 'TYR-9988',
    installed_date: d(-5),
    odometer_at_install: 45200,
    cost: 22000,
  });
  await m.createExpenditure({
    vehicle_id: v1.id,
    organization_id: v1.org_id,
    expense_date: d(-3),
    category: 'Repair',
    amount: 4800,
    payment_mode: 'UPI',
    notes: 'Brake pad replacement',
  });
  await m.createRevenue({
    vehicle_id: v1.id,
    organization_id: v1.org_id,
    revenue_date: d(-1),
    source: 'Trip / Freight',
    amount: 95000,
    notes: 'Hyderabad to Bangalore',
  });

  console.log('Seeded dummy data for:', v1.name, 'and', v2.name);
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
