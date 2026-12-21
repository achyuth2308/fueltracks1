// ============================================================
// VEHICLE COMPLIANCE, TOOLKIT, TYRES, EXPENDITURES & P&L MODEL
// Isolated SQL queries for the fleet operations & expense module
// ============================================================

const db = require('../config/db');

const DEFAULT_SETTINGS = {
  company_name: 'Your Company',
  papers_due_within_days: 30,
  service_due_within_km: 1000,
  tyre_change_alert_pct: 90,
  pod_chase_after_days: 7,
  recent_window_days: 30,
  custom_field_1_label: 'Custom Field 1',
  custom_field_2_label: 'Custom Field 2',
  target_margin_pct: 12,
};

const DEFAULT_LISTS = {
  vehicle_types: [
    'Tempo / pickup',
    'LCV 4-tyre',
    'Truck 6-tyre',
    'Truck 10-tyre',
    'Truck 12-tyre',
    'Truck 14-tyre',
    'Trailer 18-tyre+',
  ],
  service_work_types: [
    'Periodic service',
    'Engine work',
    'Clutch and gearbox',
    'Brakes',
    'Suspension and springs',
    'Electrical',
    'Body and painting',
    'Battery',
    'Other',
  ],
  tyre_positions: [
    'Front left',
    'Front right',
    'Rear 1 left outer',
    'Rear 1 left inner',
    'Rear 1 right inner',
    'Rear 1 right outer',
    'Rear 2 left outer',
    'Rear 2 left inner',
    'Rear 2 right inner',
    'Rear 2 right outer',
    'Spare',
    'Other',
  ],
  paper_types: [
    'Insurance',
    'National permit',
    'State permit',
    'Fitness',
    'PUC',
    'Road tax',
    'Goods authorisation',
  ],
  trip_expense_heads: [
    'Repair on road',
    'Tyre puncture',
    'Parking',
    'Weighbridge',
    'Extra loading',
    'Extra diesel',
    'Other',
  ],
  paid_by_modes: ['Cash', 'UPI', 'Driver advance'],
  crew_roles: ['Driver', 'Helper', 'Driver cum helper'],
  driver_payment_modes: ['Cash', 'UPI', 'Bank transfer', 'Salary cut'],
};

// ── Org Settings & Configurable Lists ─────────────────────────
async function getToolkitSettings(organizationId) {
  if (!organizationId) return { ...DEFAULT_SETTINGS };
  const { rows } = await db.query(
    `SELECT organization_id, company_name, papers_due_within_days, service_due_within_km,
            tyre_change_alert_pct, pod_chase_after_days, recent_window_days,
            custom_field_1_label, custom_field_2_label, target_margin_pct
     FROM org_toolkit_settings
     WHERE organization_id = $1`,
    [organizationId]
  );
  return rows[0] ? { ...DEFAULT_SETTINGS, ...rows[0] } : { ...DEFAULT_SETTINGS, organization_id: organizationId };
}

async function saveToolkitSettings(organizationId, data) {
  if (!organizationId) throw new Error('organization_id is required');
  const { rows } = await db.query(
    `INSERT INTO org_toolkit_settings
      (organization_id, company_name, papers_due_within_days, service_due_within_km,
       tyre_change_alert_pct, pod_chase_after_days, recent_window_days,
       custom_field_1_label, custom_field_2_label, target_margin_pct, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now())
     ON CONFLICT (organization_id) DO UPDATE SET
       company_name = EXCLUDED.company_name,
       papers_due_within_days = EXCLUDED.papers_due_within_days,
       service_due_within_km = EXCLUDED.service_due_within_km,
       tyre_change_alert_pct = EXCLUDED.tyre_change_alert_pct,
       pod_chase_after_days = EXCLUDED.pod_chase_after_days,
       recent_window_days = EXCLUDED.recent_window_days,
       custom_field_1_label = EXCLUDED.custom_field_1_label,
       custom_field_2_label = EXCLUDED.custom_field_2_label,
       target_margin_pct = EXCLUDED.target_margin_pct,
       updated_at = now()
     RETURNING organization_id, company_name, papers_due_within_days, service_due_within_km,
               tyre_change_alert_pct, pod_chase_after_days, recent_window_days,
               custom_field_1_label, custom_field_2_label, target_margin_pct`,
    [
      organizationId,
      data.company_name || DEFAULT_SETTINGS.company_name,
      Number(data.papers_due_within_days ?? DEFAULT_SETTINGS.papers_due_within_days),
      Number(data.service_due_within_km ?? DEFAULT_SETTINGS.service_due_within_km),
      Number(data.tyre_change_alert_pct ?? DEFAULT_SETTINGS.tyre_change_alert_pct),
      Number(data.pod_chase_after_days ?? DEFAULT_SETTINGS.pod_chase_after_days),
      Number(data.recent_window_days ?? DEFAULT_SETTINGS.recent_window_days),
      data.custom_field_1_label || DEFAULT_SETTINGS.custom_field_1_label,
      data.custom_field_2_label || DEFAULT_SETTINGS.custom_field_2_label,
      Number(data.target_margin_pct ?? DEFAULT_SETTINGS.target_margin_pct),
    ]
  );
  return rows[0];
}

async function getToolkitLists(organizationId) {
  if (!organizationId) return { ...DEFAULT_LISTS };
  const { rows } = await db.query(
    `SELECT organization_id, vehicle_types, service_work_types, tyre_positions,
            paper_types, trip_expense_heads, paid_by_modes,
            crew_roles, driver_payment_modes
     FROM org_toolkit_lists
     WHERE organization_id = $1`,
    [organizationId]
  );
  return rows[0] ? { ...DEFAULT_LISTS, ...rows[0] } : { ...DEFAULT_LISTS, organization_id: organizationId };
}

async function saveToolkitLists(organizationId, data) {
  if (!organizationId) throw new Error('organization_id is required');
  const clean = (arr, fallback) =>
    Array.isArray(arr) ? arr.map((s) => String(s).trim()).filter(Boolean) : fallback;

  const { rows } = await db.query(
    `INSERT INTO org_toolkit_lists
      (organization_id, vehicle_types, service_work_types, tyre_positions,
       paper_types, trip_expense_heads, paid_by_modes, crew_roles, driver_payment_modes, updated_at)
     VALUES ($1,$2::jsonb,$3::jsonb,$4::jsonb,$5::jsonb,$6::jsonb,$7::jsonb,$8::jsonb,$9::jsonb,now())
     ON CONFLICT (organization_id) DO UPDATE SET
       vehicle_types = EXCLUDED.vehicle_types,
       service_work_types = EXCLUDED.service_work_types,
       tyre_positions = EXCLUDED.tyre_positions,
       paper_types = EXCLUDED.paper_types,
       trip_expense_heads = EXCLUDED.trip_expense_heads,
       paid_by_modes = EXCLUDED.paid_by_modes,
       crew_roles = EXCLUDED.crew_roles,
       driver_payment_modes = EXCLUDED.driver_payment_modes,
       updated_at = now()
     RETURNING organization_id, vehicle_types, service_work_types, tyre_positions,
               paper_types, trip_expense_heads, paid_by_modes, crew_roles, driver_payment_modes`,
    [
      organizationId,
      JSON.stringify(clean(data.vehicle_types, DEFAULT_LISTS.vehicle_types)),
      JSON.stringify(clean(data.service_work_types, DEFAULT_LISTS.service_work_types)),
      JSON.stringify(clean(data.tyre_positions, DEFAULT_LISTS.tyre_positions)),
      JSON.stringify(clean(data.paper_types, DEFAULT_LISTS.paper_types)),
      JSON.stringify(clean(data.trip_expense_heads, DEFAULT_LISTS.trip_expense_heads)),
      JSON.stringify(clean(data.paid_by_modes, DEFAULT_LISTS.paid_by_modes)),
      JSON.stringify(clean(data.crew_roles, DEFAULT_LISTS.crew_roles)),
      JSON.stringify(clean(data.driver_payment_modes, DEFAULT_LISTS.driver_payment_modes)),
    ]
  );
  return rows[0];
}

// ── Vehicles Master & Toolkit Profile ─────────────────────────
async function listVehiclesSummary({ organizationId, vehicleId }) {
  const settings = await getToolkitSettings(organizationId);
  const papersWindow = Number(settings.papers_due_within_days || 30);
  const serviceWindow = Number(settings.service_due_within_km || 1000);

  const params = [papersWindow];
  const where = [];
  if (organizationId) {
    params.push(organizationId);
    where.push(`v.org_id = $${params.length}`);
  }
  if (vehicleId) {
    params.push(vehicleId);
    where.push(`v.id = $${params.length}`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const { rows } = await db.query(
    `WITH diesel_agg AS (
       SELECT vehicle_id, COALESCE(SUM(total_amount), 0)::numeric(12,2) AS diesel_cost
       FROM vehicle_diesel_logs
       GROUP BY vehicle_id
     ),
     service_agg AS (
       SELECT vehicle_id, COALESCE(SUM(total_cost), 0)::numeric(12,2) AS service_cost
       FROM vehicle_service_jobs
       GROUP BY vehicle_id
     ),
     last_periodic AS (
       SELECT DISTINCT ON (vehicle_id) vehicle_id, odometer AS last_service_km, service_date AS last_service_date
       FROM vehicle_service_jobs
       WHERE LOWER(work_type) = 'periodic service' AND odometer IS NOT NULL
       ORDER BY vehicle_id, service_date DESC, id DESC
     ),
     tyre_agg AS (
       SELECT vehicle_id, COALESCE(SUM(cost), 0)::numeric(12,2) AS tyre_cost
       FROM vehicle_tyres
       GROUP BY vehicle_id
     ),
     doc_agg AS (
       SELECT vehicle_id,
              COUNT(*) FILTER (WHERE expiry_date <= CURRENT_DATE + ($1 || ' days')::interval)::int AS papers_due_count
       FROM vehicle_documents
       GROUP BY vehicle_id
     ),
     trip_extra_agg AS (
       SELECT trip_id, COALESCE(SUM(amount), 0)::numeric(14,2) AS extra_amount
       FROM vehicle_trip_expenses
       GROUP BY trip_id
     ),
     trip_agg AS (
       SELECT vt.vehicle_id,
              COUNT(*)::int AS trip_count,
              COALESCE(SUM(vt.distance_km), 0)::numeric(14,2) AS trip_km,
              COALESCE(SUM(vt.freight_amount), 0)::numeric(14,2) AS trip_freight,
              COALESCE(SUM(vt.diesel_amount + vt.toll_amount + vt.bhatta_other_amount + COALESCE(tea.extra_amount, 0)), 0)::numeric(14,2) AS trip_expenses
       FROM vehicle_trips vt
       LEFT JOIN trip_extra_agg tea ON tea.trip_id = vt.id
       GROUP BY vt.vehicle_id
     )
     SELECT
       v.id AS vehicle_id,
       COALESCE(v.plate, v.name) AS vehicle_number,
       v.name AS vehicle_name,
       v.model AS vehicle_model,
       COALESCE(p.vehicle_type, v.model, '') AS vehicle_type,
       p.model_year,
       p.capacity_tonnes,
       COALESCE(p.ownership_type, 'Own') AS ownership_type,
       p.usual_driver,
       COALESCE(p.odometer_now, 0)::numeric(12,2) AS odometer_now,
       COALESCE(p.service_interval_km, 25000)::numeric(12,2) AS service_interval_km,
       p.custom_field_1,
       p.custom_field_2,
       COALESCE(d.diesel_cost, 0)::numeric(12,2) AS diesel_cost,
       COALESCE(s.service_cost, 0)::numeric(12,2) AS service_cost,
       COALESCE(t.tyre_cost, 0)::numeric(12,2) AS tyre_cost,
       lp.last_service_km,
       lp.last_service_date,
       COALESCE(da.papers_due_count, 0)::int AS papers_due_count,
       COALESCE(ta.trip_count, 0)::int AS trip_count,
       COALESCE(ta.trip_km, 0)::numeric(14,2) AS trip_km,
       COALESCE(ta.trip_freight, 0)::numeric(14,2) AS trip_freight,
       COALESCE(ta.trip_expenses, 0)::numeric(14,2) AS trip_expenses
     FROM vehicles v
     LEFT JOIN vehicle_toolkit_profiles p ON p.vehicle_id = v.id
     LEFT JOIN diesel_agg d ON d.vehicle_id = v.id
     LEFT JOIN service_agg s ON s.vehicle_id = v.id
     LEFT JOIN last_periodic lp ON lp.vehicle_id = v.id
     LEFT JOIN tyre_agg t ON t.vehicle_id = v.id
     LEFT JOIN doc_agg da ON da.vehicle_id = v.id
     LEFT JOIN trip_agg ta ON ta.vehicle_id = v.id
     ${whereSql}
     ORDER BY COALESCE(v.plate, v.name) ASC
     LIMIT 500`,
    params
  );

  return rows.map((r) => {
    const odo = Number(r.odometer_now || 0);
    const interval = Number(r.service_interval_km || 25000);
    const lastSvc = r.last_service_km !== null && r.last_service_km !== undefined ? Number(r.last_service_km) : null;
    const nextSvc = lastSvc !== null ? lastSvc + interval : null;
    const kmToService = nextSvc !== null ? nextSvc - odo : null;
    const diesel = Number(r.diesel_cost || 0);
    const service = Number(r.service_cost || 0);
    const tyres = Number(r.tyre_cost || 0);
    const totalSpent = diesel + service + tyres;
    const papersDue = Number(r.papers_due_count || 0);
    const tripCount = Number(r.trip_count || 0);
    const tripKm = Number(r.trip_km || 0);
    const tripFreight = Number(r.trip_freight || 0);
    const tripExpenses = Number(r.trip_expenses || 0);
    const tripProfit = tripFreight - tripExpenses;
    const tripProfitPerKm = tripKm > 0 ? Number((tripProfit / tripKm).toFixed(2)) : null;
    const tripStatus = tripCount === 0 ? 'No trips yet' : tripProfit >= 0 ? 'In profit' : 'Loss so far';

    let status = 'OK';
    if (kmToService === null) {
      status = 'Log a Periodic service';
    } else if (kmToService <= 0) {
      status = 'Service now';
    } else if (kmToService <= serviceWindow) {
      status = `Service in ${Math.round(kmToService).toLocaleString('en-IN')} km`;
    } else if (papersDue > 0) {
      status = 'Papers due';
    }

    return {
      ...r,
      capacity_tonnes: r.capacity_tonnes !== null && r.capacity_tonnes !== undefined ? Number(r.capacity_tonnes) : null,
      odometer_now: odo,
      service_interval_km: interval,
      diesel_cost: diesel,
      service_cost: service,
      tyre_cost: tyres,
      total_spent: totalSpent,
      last_service_km: lastSvc,
      next_service_km: nextSvc,
      km_to_service: kmToService,
      papers_due_count: papersDue,
      status,
      trip_count: tripCount,
      trip_km: tripKm,
      trip_freight: tripFreight,
      trip_expenses: tripExpenses,
      trip_profit: tripProfit,
      trip_profit_per_km: tripProfitPerKm,
      trip_status: tripStatus,
    };
  });
}

async function upsertVehicleProfile(vehicleId, organizationId, data) {
  const { rows } = await db.query(
    `INSERT INTO vehicle_toolkit_profiles
      (vehicle_id, organization_id, vehicle_type, model_year, capacity_tonnes,
       ownership_type, usual_driver, odometer_now, service_interval_km,
       custom_field_1, custom_field_2, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,now())
     ON CONFLICT (vehicle_id) DO UPDATE SET
       organization_id = COALESCE(EXCLUDED.organization_id, vehicle_toolkit_profiles.organization_id),
       vehicle_type = EXCLUDED.vehicle_type,
       model_year = EXCLUDED.model_year,
       capacity_tonnes = EXCLUDED.capacity_tonnes,
       ownership_type = EXCLUDED.ownership_type,
       usual_driver = EXCLUDED.usual_driver,
       odometer_now = EXCLUDED.odometer_now,
       service_interval_km = EXCLUDED.service_interval_km,
       custom_field_1 = EXCLUDED.custom_field_1,
       custom_field_2 = EXCLUDED.custom_field_2,
       updated_at = now()
     RETURNING vehicle_id, organization_id, vehicle_type, model_year, capacity_tonnes,
               ownership_type, usual_driver, odometer_now, service_interval_km,
               custom_field_1, custom_field_2`,
    [
      vehicleId,
      organizationId || null,
      data.vehicle_type || null,
      data.model_year ? Number(data.model_year) : null,
      data.capacity_tonnes !== undefined && data.capacity_tonnes !== '' && data.capacity_tonnes !== null ? Number(data.capacity_tonnes) : null,
      data.ownership_type || 'Own',
      data.usual_driver || null,
      Number(data.odometer_now || 0),
      Number(data.service_interval_km || 25000),
      data.custom_field_1 || null,
      data.custom_field_2 || null,
    ]
  );
  return rows[0];
}

// ── Diesel Log ────────────────────────────────────────────────
async function listDieselLogs({ organizationId, vehicleId, fromDate, toDate }) {
  const params = [];
  const where = [];
  if (organizationId) {
    params.push(organizationId);
    where.push(`d.organization_id = $${params.length}`);
  }
  if (vehicleId) {
    params.push(vehicleId);
    where.push(`d.vehicle_id = $${params.length}`);
  }
  if (fromDate) {
    params.push(fromDate);
    where.push(`d.log_date >= $${params.length}`);
  }
  if (toDate) {
    params.push(toDate);
    where.push(`d.log_date <= $${params.length}`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const { rows } = await db.query(
    `SELECT d.id, d.vehicle_id, d.organization_id, d.log_date, d.odometer, d.litres,
            d.rate_per_litre, d.total_amount, d.pump_place, d.km_since_last_fill,
            d.mileage_kmpl, d.notes, d.created_at,
            COALESCE(v.plate, v.name) AS vehicle_number, v.name AS vehicle_name
     FROM vehicle_diesel_logs d
     LEFT JOIN vehicles v ON v.id = d.vehicle_id
     ${whereSql}
     ORDER BY d.log_date DESC, d.id DESC
     LIMIT 500`,
    params
  );
  return rows;
}

async function createDieselLog(data) {
  const odometer = Number(data.odometer || 0);
  const litres = Number(data.litres || 0);
  const rate = Number(data.rate_per_litre || 0);
  const totalAmount =
    data.total_amount !== undefined && data.total_amount !== ''
      ? Number(data.total_amount)
      : Number((litres * rate).toFixed(2));

  // Find previous diesel log for this vehicle to compute Km Since Last Fill & Mileage km/L
  const prevRes = await db.query(
    `SELECT odometer
     FROM vehicle_diesel_logs
     WHERE vehicle_id = $1 AND (log_date < $2 OR (log_date = $2))
     ORDER BY log_date DESC, id DESC
     LIMIT 1`,
    [data.vehicle_id, data.log_date]
  );

  let kmSinceLastFill = null;
  let mileageKmpl = null;
  if (prevRes.rows[0] && odometer > Number(prevRes.rows[0].odometer)) {
    kmSinceLastFill = Number((odometer - Number(prevRes.rows[0].odometer)).toFixed(2));
    if (litres > 0) {
      mileageKmpl = Number((kmSinceLastFill / litres).toFixed(2));
    }
  }

  const { rows } = await db.query(
    `INSERT INTO vehicle_diesel_logs
      (vehicle_id, organization_id, log_date, odometer, litres, rate_per_litre,
       total_amount, pump_place, km_since_last_fill, mileage_kmpl, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     RETURNING *`,
    [
      data.vehicle_id,
      data.organization_id || null,
      data.log_date,
      odometer,
      litres,
      rate,
      totalAmount,
      data.pump_place || null,
      kmSinceLastFill,
      mileageKmpl,
      data.notes || null,
      data.created_by || null,
    ]
  );

  // Sync odometer_now upward if toolkit profile exists or create it
  if (odometer > 0) {
    await db.query(
      `INSERT INTO vehicle_toolkit_profiles (vehicle_id, organization_id, odometer_now, updated_at)
       VALUES ($1, $2, $3, now())
       ON CONFLICT (vehicle_id) DO UPDATE SET
         odometer_now = GREATEST(vehicle_toolkit_profiles.odometer_now, EXCLUDED.odometer_now),
         updated_at = now()`,
      [data.vehicle_id, data.organization_id || null, odometer]
    );
  }

  return rows[0];
}

async function deleteDieselLog(id, organizationId) {
  const params = [id];
  let where = 'id = $1';
  if (organizationId) {
    params.push(organizationId);
    where += ' AND organization_id = $2';
  }
  const { rowCount } = await db.query(`DELETE FROM vehicle_diesel_logs WHERE ${where}`, params);
  return rowCount > 0;
}

// ── Service & Repairs (Job Cards) ─────────────────────────────
async function listServiceJobs({ organizationId, vehicleId, fromDate, toDate }) {
  const params = [];
  const where = [];
  if (organizationId) {
    params.push(organizationId);
    where.push(`s.organization_id = $${params.length}`);
  }
  if (vehicleId) {
    params.push(vehicleId);
    where.push(`s.vehicle_id = $${params.length}`);
  }
  if (fromDate) {
    params.push(fromDate);
    where.push(`s.service_date >= $${params.length}`);
  }
  if (toDate) {
    params.push(toDate);
    where.push(`s.service_date <= $${params.length}`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const { rows } = await db.query(
    `SELECT s.id, s.vehicle_id, s.organization_id, s.service_date, s.odometer, s.work_type,
            s.garage, s.parts_cost, s.labour_cost, s.total_cost, s.receipt_url, s.notes,
            COALESCE(v.plate, v.name) AS vehicle_number, v.name AS vehicle_name
     FROM vehicle_service_jobs s
     LEFT JOIN vehicles v ON v.id = s.vehicle_id
     ${whereSql}
     ORDER BY s.service_date DESC, s.id DESC
     LIMIT 500`,
    params
  );
  return rows;
}

async function createServiceJob(data) {
  const parts = Number(data.parts_cost || 0);
  const labour = Number(data.labour_cost || 0);
  const total = Number((parts + labour).toFixed(2));
  const odo = data.odometer !== undefined && data.odometer !== '' ? Number(data.odometer) : null;

  const { rows } = await db.query(
    `INSERT INTO vehicle_service_jobs
      (vehicle_id, organization_id, service_date, odometer, work_type, garage,
       parts_cost, labour_cost, total_cost, receipt_url, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     RETURNING *`,
    [
      data.vehicle_id,
      data.organization_id || null,
      data.service_date,
      odo,
      data.work_type,
      data.garage || null,
      parts,
      labour,
      total,
      data.receipt_url || null,
      data.notes || null,
      data.created_by || null,
    ]
  );

  if (odo !== null && odo > 0) {
    await db.query(
      `INSERT INTO vehicle_toolkit_profiles (vehicle_id, organization_id, odometer_now, updated_at)
       VALUES ($1, $2, $3, now())
       ON CONFLICT (vehicle_id) DO UPDATE SET
         odometer_now = GREATEST(vehicle_toolkit_profiles.odometer_now, EXCLUDED.odometer_now),
         updated_at = now()`,
      [data.vehicle_id, data.organization_id || null, odo]
    );
  }

  return rows[0];
}

async function deleteServiceJob(id, organizationId) {
  const params = [id];
  let where = 'id = $1';
  if (organizationId) {
    params.push(organizationId);
    where += ' AND organization_id = $2';
  }
  const { rowCount } = await db.query(`DELETE FROM vehicle_service_jobs WHERE ${where}`, params);
  return rowCount > 0;
}

// ── Documents (Compliance & Renewal Tracker) ──────────────────
async function listDocuments({ organizationId, vehicleId, docType }) {
  const params = [];
  const where = [];
  if (organizationId) {
    params.push(organizationId);
    where.push(`d.organization_id = $${params.length}`);
  }
  if (vehicleId) {
    params.push(vehicleId);
    where.push(`d.vehicle_id = $${params.length}`);
  }
  if (docType) {
    params.push(docType);
    where.push(`d.doc_type = $${params.length}`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const { rows } = await db.query(
    `SELECT d.id, d.vehicle_id, d.organization_id, d.doc_type, d.document_number,
            d.provider_or_authority, d.issue_date, d.expiry_date, d.valid_months,
            d.amount, d.file_url, d.alert_days_before, d.notes,
            COALESCE(v.plate, v.name) AS vehicle_number, v.name AS vehicle_name,
            (d.expiry_date - CURRENT_DATE)::int AS days_left,
            CASE
              WHEN d.expiry_date < CURRENT_DATE THEN 'expired'
              WHEN d.expiry_date <= CURRENT_DATE + (d.alert_days_before || ' days')::interval THEN 'expiring_soon'
              ELSE 'active'
            END AS status
     FROM vehicle_documents d
     LEFT JOIN vehicles v ON v.id = d.vehicle_id
     ${whereSql}
     ORDER BY d.expiry_date ASC
     LIMIT 500`,
    params
  );
  return rows;
}

async function createDocument(data) {
  let expiryDate = data.expiry_date;
  const validMonths =
    data.valid_months !== undefined && data.valid_months !== '' ? Number(data.valid_months) : null;

  if (!expiryDate && data.issue_date && validMonths) {
    const dt = new Date(data.issue_date);
    dt.setMonth(dt.getMonth() + validMonths);
    expiryDate = dt.toISOString().slice(0, 10);
  }

  const { rows } = await db.query(
    `INSERT INTO vehicle_documents
      (vehicle_id, organization_id, doc_type, document_number, provider_or_authority,
       issue_date, expiry_date, valid_months, amount, file_url, alert_days_before, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
     RETURNING *`,
    [
      data.vehicle_id,
      data.organization_id || null,
      data.doc_type,
      data.document_number || null,
      data.provider_or_authority || null,
      data.issue_date || null,
      expiryDate,
      validMonths,
      Number(data.amount || 0),
      data.file_url || null,
      Number(data.alert_days_before || 30),
      data.notes || null,
      data.created_by || null,
    ]
  );
  return rows[0];
}

async function deleteDocument(id, organizationId) {
  const params = [id];
  let where = 'id = $1';
  if (organizationId) {
    params.push(organizationId);
    where += ' AND organization_id = $2';
  }
  const { rowCount } = await db.query(`DELETE FROM vehicle_documents WHERE ${where}`, params);
  return rowCount > 0;
}

// ── Tyres (Lifecycle & Cost per km) ───────────────────────────
async function listTyres({ organizationId, vehicleId }) {
  const settings = await getToolkitSettings(organizationId);
  const changeAlertPct = Number(settings.tyre_change_alert_pct || 90);

  const params = [];
  const where = [];
  if (organizationId) {
    params.push(organizationId);
    where.push(`t.organization_id = $${params.length}`);
  }
  if (vehicleId) {
    params.push(vehicleId);
    where.push(`t.vehicle_id = $${params.length}`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const { rows } = await db.query(
    `SELECT t.id, t.vehicle_id, t.organization_id, t.position, t.tyre_type,
            t.brand_model, t.serial_number, t.installed_date, t.odometer_at_install,
            t.expected_life_km, t.cost, t.receipt_url, t.notes,
            COALESCE(v.plate, v.name) AS vehicle_number, v.name AS vehicle_name,
            COALESCE(p.odometer_now, 0)::numeric(12,2) AS odometer_now
     FROM vehicle_tyres t
     LEFT JOIN vehicles v ON v.id = t.vehicle_id
     LEFT JOIN vehicle_toolkit_profiles p ON p.vehicle_id = t.vehicle_id
     ${whereSql}
     ORDER BY t.installed_date DESC, t.id DESC
     LIMIT 500`,
    params
  );

  return rows.map((t) => {
    const odoNow = Number(t.odometer_now || 0);
    const installOdo = t.odometer_at_install !== null && t.odometer_at_install !== undefined ? Number(t.odometer_at_install) : null;
    const expectedLife = Number(t.expected_life_km || 90000);
    const cost = Number(t.cost || 0);
    const kmRun = installOdo !== null && odoNow > 0 ? Math.max(0, odoNow - installOdo) : null;
    const lifeUsedPct = kmRun !== null && expectedLife > 0 ? Number(((kmRun / expectedLife) * 100).toFixed(1)) : null;
    const kmLeft = kmRun !== null && expectedLife > 0 ? Math.max(0, expectedLife - kmRun) : null;
    const costPerKm = expectedLife > 0 ? Number((cost / expectedLife).toFixed(2)) : null;

    let status = 'Good';
    if (lifeUsedPct !== null) {
      if (lifeUsedPct >= changeAlertPct) status = 'Change soon';
      else if (lifeUsedPct >= 75) status = 'Check often';
    }

    return {
      ...t,
      expected_life_km: expectedLife,
      km_run: kmRun,
      life_used_pct: lifeUsedPct,
      km_left: kmLeft,
      cost_per_km: costPerKm,
      status,
    };
  });
}

async function createTyre(data) {
  const { rows } = await db.query(
    `INSERT INTO vehicle_tyres
      (vehicle_id, organization_id, position, tyre_type, brand_model, serial_number,
       installed_date, odometer_at_install, expected_life_km, cost, receipt_url, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
     RETURNING *`,
    [
      data.vehicle_id,
      data.organization_id || null,
      data.position,
      data.tyre_type || 'New',
      data.brand_model || null,
      data.serial_number || null,
      data.installed_date,
      data.odometer_at_install !== undefined && data.odometer_at_install !== '' ? Number(data.odometer_at_install) : null,
      Number(data.expected_life_km || 90000),
      Number(data.cost || 0),
      data.receipt_url || null,
      data.notes || null,
      data.created_by || null,
    ]
  );
  return rows[0];
}

async function deleteTyre(id, organizationId) {
  const params = [id];
  let where = 'id = $1';
  if (organizationId) {
    params.push(organizationId);
    where += ' AND organization_id = $2';
  }
  const { rowCount } = await db.query(`DELETE FROM vehicle_tyres WHERE ${where}`, params);
  return rowCount > 0;
}

// ── Expenditures ──────────────────────────────────────────────
async function listExpenditures({ organizationId, vehicleId, fromDate, toDate }) {
  const params = [];
  const where = [];
  if (organizationId) {
    params.push(organizationId);
    where.push(`e.organization_id = $${params.length}`);
  }
  if (vehicleId) {
    params.push(vehicleId);
    where.push(`e.vehicle_id = $${params.length}`);
  }
  if (fromDate) {
    params.push(fromDate);
    where.push(`e.expense_date >= $${params.length}`);
  }
  if (toDate) {
    params.push(toDate);
    where.push(`e.expense_date <= $${params.length}`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const { rows } = await db.query(
    `SELECT e.id, e.vehicle_id, e.organization_id, e.expense_date, e.category,
            e.amount, e.payment_mode, e.receipt_url, e.notes,
            COALESCE(v.plate, v.name) AS vehicle_number, v.name AS vehicle_name
     FROM vehicle_expenditures e
     LEFT JOIN vehicles v ON v.id = e.vehicle_id
     ${whereSql}
     ORDER BY e.expense_date DESC, e.id DESC
     LIMIT 500`,
    params
  );
  return rows;
}

async function createExpenditure(data) {
  const { rows } = await db.query(
    `INSERT INTO vehicle_expenditures
      (vehicle_id, organization_id, expense_date, category, amount,
       payment_mode, receipt_url, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     RETURNING *`,
    [
      data.vehicle_id,
      data.organization_id || null,
      data.expense_date,
      data.category,
      Number(data.amount || 0),
      data.payment_mode || null,
      data.receipt_url || null,
      data.notes || null,
      data.created_by || null,
    ]
  );
  return rows[0];
}

async function deleteExpenditure(id, organizationId) {
  const params = [id];
  let where = 'id = $1';
  if (organizationId) {
    params.push(organizationId);
    where += ' AND organization_id = $2';
  }
  const { rowCount } = await db.query(`DELETE FROM vehicle_expenditures WHERE ${where}`, params);
  return rowCount > 0;
}

// ── Revenues (for Profit & Loss) ──────────────────────────────
async function listRevenues({ organizationId, vehicleId, fromDate, toDate }) {
  const params = [];
  const where = [];
  if (organizationId) {
    params.push(organizationId);
    where.push(`r.organization_id = $${params.length}`);
  }
  if (vehicleId) {
    params.push(vehicleId);
    where.push(`r.vehicle_id = $${params.length}`);
  }
  if (fromDate) {
    params.push(fromDate);
    where.push(`r.revenue_date >= $${params.length}`);
  }
  if (toDate) {
    params.push(toDate);
    where.push(`r.revenue_date <= $${params.length}`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const { rows } = await db.query(
    `SELECT r.id, r.vehicle_id, r.organization_id, r.revenue_date, r.source, r.amount, r.notes,
            COALESCE(v.plate, v.name) AS vehicle_number, v.name AS vehicle_name
     FROM vehicle_revenues r
     LEFT JOIN vehicles v ON v.id = r.vehicle_id
     ${whereSql}
     ORDER BY r.revenue_date DESC, r.id DESC
     LIMIT 500`,
    params
  );
  return rows;
}

async function createRevenue(data) {
  const { rows } = await db.query(
    `INSERT INTO vehicle_revenues
      (vehicle_id, organization_id, revenue_date, source, amount, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     RETURNING *`,
    [
      data.vehicle_id,
      data.organization_id || null,
      data.revenue_date,
      data.source,
      Number(data.amount || 0),
      data.notes || null,
      data.created_by || null,
    ]
  );
  return rows[0];
}

async function deleteRevenue(id, organizationId) {
  const params = [id];
  let where = 'id = $1';
  if (organizationId) {
    params.push(organizationId);
    where += ' AND organization_id = $2';
  }
  const { rowCount } = await db.query(`DELETE FROM vehicle_revenues WHERE ${where}`, params);
  return rowCount > 0;
}

// ── Profit & Loss Aggregation ─────────────────────────────────
async function getVehiclePnL({ organizationId, vehicleId, fromDate, toDate }) {
  const params = [];
  const vWhere = [];
  if (organizationId) {
    params.push(organizationId);
    vWhere.push(`v.org_id = $${params.length}`);
  }
  if (vehicleId) {
    params.push(vehicleId);
    vWhere.push(`v.id = $${params.length}`);
  }
  const vWhereSql = vWhere.length ? `WHERE ${vWhere.join(' AND ')}` : '';

  const dateFilter = (col) => {
    const parts = [];
    if (fromDate) {
      params.push(fromDate);
      parts.push(`${col} >= $${params.length}`);
    }
    if (toDate) {
      params.push(toDate);
      parts.push(`${col} <= $${params.length}`);
    }
    return parts.length ? `WHERE ${parts.join(' AND ')}` : '';
  };

  const docWhere = dateFilter('d.issue_date');
  const tyreWhere = dateFilter('t.installed_date');
  const expWhere = dateFilter('e.expense_date');
  const revWhere = dateFilter('r.revenue_date');
  const dieselWhere = dateFilter('dl.log_date');
  const svcWhere = dateFilter('sj.service_date');
  const tripWhere = dateFilter('vt.trip_date');

  const { rows } = await db.query(
    `WITH
       rev_agg AS (
         SELECT r.vehicle_id, SUM(r.amount)::numeric(14,2) AS amt
         FROM vehicle_revenues r ${revWhere}
         GROUP BY r.vehicle_id
       ),
       trip_agg AS (
         SELECT vt.vehicle_id,
                COALESCE(SUM(vt.freight_amount), 0)::numeric(14,2) AS freight,
                COALESCE(SUM(vt.diesel_amount), 0)::numeric(14,2) AS trip_diesel,
                COALESCE(SUM(vt.toll_amount), 0)::numeric(14,2) AS toll,
                COALESCE(SUM(vt.bhatta_other_amount), 0)::numeric(14,2) AS bhatta
         FROM vehicle_trips vt ${tripWhere}
         GROUP BY vt.vehicle_id
       ),
       te_agg AS (
         SELECT vt.vehicle_id, COALESCE(SUM(vte.amount), 0)::numeric(14,2) AS amt
         FROM vehicle_trip_expenses vte
         JOIN vehicle_trips vt ON vt.id = vte.trip_id
         ${tripWhere}
         GROUP BY vt.vehicle_id
       ),
       dl_agg AS (
         SELECT dl.vehicle_id, SUM(dl.total_amount)::numeric(14,2) AS amt
         FROM vehicle_diesel_logs dl ${dieselWhere}
         GROUP BY dl.vehicle_id
       ),
       svc_agg AS (
         SELECT sj.vehicle_id, SUM(sj.total_cost)::numeric(14,2) AS amt
         FROM vehicle_service_jobs sj ${svcWhere}
         GROUP BY sj.vehicle_id
       ),
       doc_agg AS (
         SELECT d.vehicle_id, SUM(d.amount)::numeric(14,2) AS amt
         FROM vehicle_documents d ${docWhere}
         GROUP BY d.vehicle_id
       ),
       tyre_agg AS (
         SELECT t.vehicle_id, SUM(t.cost)::numeric(14,2) AS amt
         FROM vehicle_tyres t ${tyreWhere}
         GROUP BY t.vehicle_id
       ),
       exp_agg AS (
         SELECT e.vehicle_id, SUM(e.amount)::numeric(14,2) AS amt
         FROM vehicle_expenditures e ${expWhere}
         GROUP BY e.vehicle_id
       )
     SELECT
       v.id AS vehicle_id,
       COALESCE(v.plate, v.name) AS vehicle_number,
       v.name AS vehicle_name,
       COALESCE(rev.amt, 0)::numeric(14,2) AS other_revenue,
       COALESCE(tr.freight, 0)::numeric(14,2) AS trip_revenue,
       (COALESCE(rev.amt, 0) + COALESCE(tr.freight, 0))::numeric(14,2) AS total_revenue,
       (COALESCE(dl.amt, 0) + COALESCE(tr.trip_diesel, 0))::numeric(14,2) AS diesel_cost,
       COALESCE(svc.amt, 0)::numeric(14,2) AS service_cost,
       COALESCE(doc.amt, 0)::numeric(14,2) AS compliance_cost,
       COALESCE(ty.amt, 0)::numeric(14,2) AS tyre_cost,
       (COALESCE(tr.toll, 0) + COALESCE(tr.bhatta, 0))::numeric(14,2) AS toll_bhatta_cost,
       (COALESCE(exp.amt, 0) + COALESCE(te.amt, 0))::numeric(14,2) AS other_expenditure
     FROM vehicles v
     LEFT JOIN rev_agg rev ON rev.vehicle_id = v.id
     LEFT JOIN trip_agg tr ON tr.vehicle_id = v.id
     LEFT JOIN te_agg te ON te.vehicle_id = v.id
     LEFT JOIN dl_agg dl ON dl.vehicle_id = v.id
     LEFT JOIN svc_agg svc ON svc.vehicle_id = v.id
     LEFT JOIN doc_agg doc ON doc.vehicle_id = v.id
     LEFT JOIN tyre_agg ty ON ty.vehicle_id = v.id
     LEFT JOIN exp_agg exp ON exp.vehicle_id = v.id
     ${vWhereSql}
     ORDER BY COALESCE(v.plate, v.name) ASC
     LIMIT 500`,
    params
  );

  // Prorate active fixed costs across [fromDate, toDate] (or current month-to-date when no date range is chosen)
  const fixedRows = await listVehicleFixedCosts({ organizationId, vehicleId });
  const ist = getTodayISTParts();
  const rangeStart = fromDate || `${ist.year}-${String(ist.month).padStart(2, '0')}-01`;
  const rangeEnd = toDate || ist.todayStr;
  const fixedByVehicle = new Map();
  for (const fc of fixedRows) {
    if (!fc.is_active) continue;
    const perDay = Number(fc.per_month_amount || 0) / 30;
    const effStart = fc.effective_from ? String(fc.effective_from).slice(0, 10) : rangeStart;
    const effEnd = fc.effective_to ? String(fc.effective_to).slice(0, 10) : rangeEnd;
    const ovStart = effStart > rangeStart ? effStart : rangeStart;
    const ovEnd = effEnd < rangeEnd ? effEnd : rangeEnd;
    if (ovEnd >= ovStart) {
      const days = countInclusiveDays(ovStart, ovEnd);
      fixedByVehicle.set(fc.vehicle_id, (fixedByVehicle.get(fc.vehicle_id) || 0) + perDay * days);
    }
  }

  return rows.map((row) => {
    const revenue = Number(row.total_revenue || 0);
    const diesel = Number(row.diesel_cost || 0);
    const service = Number(row.service_cost || 0);
    const compliance = Number(row.compliance_cost || 0);
    const tyres = Number(row.tyre_cost || 0);
    const tollBhatta = Number(row.toll_bhatta_cost || 0);
    const other = Number(row.other_expenditure || 0);
    const fixed = Number((fixedByVehicle.get(row.vehicle_id) || 0).toFixed(2));
    const totalExpense = Number((diesel + service + compliance + tyres + tollBhatta + other + fixed).toFixed(2));
    return {
      ...row,
      total_revenue: revenue,
      diesel_cost: diesel,
      service_cost: service,
      compliance_cost: compliance,
      tyre_cost: tyres,
      toll_bhatta_cost: tollBhatta,
      other_expenditure: other,
      fixed_cost: fixed,
      total_expense: totalExpense,
      net_profit: Number((revenue - totalExpense).toFixed(2)),
    };
  });
}

// ── Fleet Cost Dashboard Aggregation ──────────────────────────
async function getFleetCostDashboard({ organizationId, vehicleId }) {
  const [settings, lists, vehiclesSummary, docs] = await Promise.all([
    getToolkitSettings(organizationId),
    getToolkitLists(organizationId),
    listVehiclesSummary({ organizationId, vehicleId }),
    listDocuments({ organizationId, vehicleId }),
  ]);

  const params = [];
  const whereOrgVeh = (alias) => {
    const w = [];
    if (organizationId) {
      params.push(organizationId);
      w.push(`${alias}.organization_id = $${params.length}`);
    }
    if (vehicleId) {
      params.push(vehicleId);
      w.push(`${alias}.vehicle_id = $${params.length}`);
    }
    return w.length ? `WHERE ${w.join(' AND ')}` : '';
  };

  // 30-day Diesel & Mileage + 6-month rolling series
  const dWhere = whereOrgVeh('dl');
  const dieselStatsPromise = db.query(
    `SELECT
       COALESCE(SUM(dl.total_amount) FILTER (WHERE dl.log_date >= CURRENT_DATE - INTERVAL '30 days'), 0)::numeric(12,2) AS diesel_30d,
       COALESCE(SUM(dl.litres) FILTER (WHERE dl.log_date >= CURRENT_DATE - INTERVAL '30 days'), 0)::numeric(12,2) AS litres_30d,
       COALESCE(SUM(dl.km_since_last_fill) FILTER (WHERE dl.log_date >= CURRENT_DATE - INTERVAL '30 days' AND dl.km_since_last_fill IS NOT NULL), 0)::numeric(12,2) AS km_30d,
       COALESCE(SUM(dl.litres) FILTER (WHERE dl.log_date >= CURRENT_DATE - INTERVAL '30 days' AND dl.km_since_last_fill IS NOT NULL), 0)::numeric(12,2) AS mileage_litres_30d,
       COALESCE(SUM(dl.total_amount), 0)::numeric(12,2) AS diesel_all
     FROM vehicle_diesel_logs dl
     ${dWhere}`,
    params.slice()
  );

  const dieselMonthlyPromise = db.query(
    `SELECT to_char(date_trunc('month', dl.log_date), 'YYYY-MM') AS ym,
            COALESCE(SUM(dl.total_amount), 0)::numeric(12,2) AS amount
     FROM vehicle_diesel_logs dl
     ${dWhere ? `${dWhere} AND` : 'WHERE'} dl.log_date >= date_trunc('month', CURRENT_DATE) - INTERVAL '5 months'
     GROUP BY 1`,
    params.slice()
  );

  // Reset params for service queries
  const sParams = [];
  const sWhereParts = [];
  if (organizationId) {
    sParams.push(organizationId);
    sWhereParts.push(`sj.organization_id = $${sParams.length}`);
  }
  if (vehicleId) {
    sParams.push(vehicleId);
    sWhereParts.push(`sj.vehicle_id = $${sParams.length}`);
  }
  const sWhere = sWhereParts.length ? `WHERE ${sWhereParts.join(' AND ')}` : '';

  const serviceStatsPromise = db.query(
    `SELECT
       COALESCE(SUM(sj.total_cost) FILTER (WHERE sj.service_date >= CURRENT_DATE - INTERVAL '30 days'), 0)::numeric(12,2) AS repairs_30d,
       COALESCE(SUM(sj.total_cost), 0)::numeric(12,2) AS repairs_all
     FROM vehicle_service_jobs sj
     ${sWhere}`,
    sParams
  );

  const serviceMonthlyPromise = db.query(
    `SELECT to_char(date_trunc('month', sj.service_date), 'YYYY-MM') AS ym,
            COALESCE(SUM(sj.total_cost), 0)::numeric(12,2) AS amount
     FROM vehicle_service_jobs sj
     ${sWhere ? `${sWhere} AND` : 'WHERE'} sj.service_date >= date_trunc('month', CURRENT_DATE) - INTERVAL '5 months'
     GROUP BY 1`,
    sParams
  );

  const repairsByWorkPromise = db.query(
    `SELECT sj.work_type,
            COUNT(*)::int AS job_count,
            COALESCE(SUM(sj.parts_cost), 0)::numeric(12,2) AS parts_cost,
            COALESCE(SUM(sj.labour_cost), 0)::numeric(12,2) AS labour_cost,
            COALESCE(SUM(sj.total_cost), 0)::numeric(12,2) AS total_cost
     FROM vehicle_service_jobs sj
     ${sWhere}
     GROUP BY sj.work_type
     ORDER BY total_cost DESC`,
    sParams
  );

  const tParams = [];
  const tWhereParts = [];
  if (organizationId) {
    tParams.push(organizationId);
    tWhereParts.push(`t.organization_id = $${tParams.length}`);
  }
  if (vehicleId) {
    tParams.push(vehicleId);
    tWhereParts.push(`t.vehicle_id = $${tParams.length}`);
  }
  const tWhere = tWhereParts.length ? `WHERE ${tWhereParts.join(' AND ')}` : '';

  const tyreMonthlyPromise = db.query(
    `SELECT to_char(date_trunc('month', t.installed_date), 'YYYY-MM') AS ym,
            COALESCE(SUM(t.cost), 0)::numeric(12,2) AS amount
     FROM vehicle_tyres t
     ${tWhere ? `${tWhere} AND` : 'WHERE'} t.installed_date >= date_trunc('month', CURRENT_DATE) - INTERVAL '5 months'
     GROUP BY 1`,
    tParams
  );

  const [dStats, dMonthly, sStats, sMonthly, workRes, tMonthly] = await Promise.all([
    dieselStatsPromise,
    dieselMonthlyPromise,
    serviceStatsPromise,
    serviceMonthlyPromise,
    repairsByWorkPromise,
    tyreMonthlyPromise,
  ]);

  const dRow = dStats.rows[0] || {};
  const sRow = sStats.rows[0] || {};
  const km30 = Number(dRow.km_30d || 0);
  const ml30 = Number(dRow.mileage_litres_30d || 0);
  const fleetMileage30d = ml30 > 0 ? Number((km30 / ml30).toFixed(2)) : 0;

  const tyresAll = vehiclesSummary.reduce((sum, v) => sum + Number(v.tyre_cost || 0), 0);
  const serviceDueCount = vehiclesSummary.filter(
    (v) => v.km_to_service !== null && v.km_to_service <= Number(settings.service_due_within_km || 1000)
  ).length;
  const papersDueCount = docs.filter((d) => d.status === 'expired' || d.status === 'expiring_soon').length;

  // Build 6-month rolling series
  const dMap = Object.fromEntries(dMonthly.rows.map((r) => [r.ym, Number(r.amount || 0)]));
  const sMap = Object.fromEntries(sMonthly.rows.map((r) => [r.ym, Number(r.amount || 0)]));
  const tMap = Object.fromEntries(tMonthly.rows.map((r) => [r.ym, Number(r.amount || 0)]));

  const monthlySeries = [];
  const now = new Date();
  for (let i = 5; i >= 0; i--) {
    const dt = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const ym = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
    const label = dt.toLocaleString('en-IN', { month: 'short', year: '2-digit' });
    const diesel = dMap[ym] || 0;
    const repairs = sMap[ym] || 0;
    const tyres = tMap[ym] || 0;
    monthlySeries.push({
      ym,
      label,
      diesel,
      repairs,
      tyres,
      total: Number((diesel + repairs + tyres).toFixed(2)),
    });
  }

  // Papers Board matrix (vehicles x paper_types)
  const docLookup = {};
  for (const d of docs) {
    const key = `${d.vehicle_id}::${String(d.doc_type).toLowerCase()}`;
    if (!docLookup[key] || new Date(d.expiry_date) > new Date(docLookup[key].expiry_date)) {
      docLookup[key] = d;
    }
  }

  const papersBoard = vehiclesSummary.map((v) => {
    const cells = {};
    for (const pt of lists.paper_types || DEFAULT_LISTS.paper_types) {
      const match = docLookup[`${v.vehicle_id}::${pt.toLowerCase()}`];
      cells[pt] = match
        ? { status: match.status, days_left: match.days_left, expiry_date: match.expiry_date }
        : null;
    }
    return {
      vehicle_id: v.vehicle_id,
      vehicle_number: v.vehicle_number,
      cells,
    };
  });

  return {
    settings,
    lists,
    kpis: {
      diesel_30d: Number(dRow.diesel_30d || 0),
      litres_30d: Number(dRow.litres_30d || 0),
      repairs_30d: Number(sRow.repairs_30d || 0),
      fleet_mileage_30d: fleetMileage30d,
      tyres_all: tyresAll,
      diesel_all: Number(dRow.diesel_all || 0),
      repairs_all: Number(sRow.repairs_all || 0),
      service_due_count: serviceDueCount,
      papers_due_count: papersDueCount,
      vehicle_count: vehiclesSummary.length,
    },
    monthlySeries,
    byVehicle: vehiclesSummary,
    repairsByWork: workRes.rows,
    nextRenewals: docs.slice(0, 15),
    papersBoard,
  };
}

// ── Trips & Freight Register (Add-on 01) ──────────────────────
async function listTrips({ organizationId, vehicleId, fromDate, toDate, podStatus, paymentType }) {
  const settings = await getToolkitSettings(organizationId);
  const chaseDays = Number(settings.pod_chase_after_days || 7);

  const params = [];
  const where = [];
  if (organizationId) {
    params.push(organizationId);
    where.push(`vt.organization_id = $${params.length}`);
  }
  if (vehicleId) {
    params.push(vehicleId);
    where.push(`vt.vehicle_id = $${params.length}`);
  }
  if (fromDate) {
    params.push(fromDate);
    where.push(`vt.trip_date >= $${params.length}`);
  }
  if (toDate) {
    params.push(toDate);
    where.push(`vt.trip_date <= $${params.length}`);
  }
  if (podStatus) {
    params.push(podStatus);
    where.push(`vt.pod_status = $${params.length}`);
  }
  if (paymentType) {
    params.push(paymentType);
    where.push(`vt.payment_type = $${params.length}`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const { rows } = await db.query(
    `WITH extra_agg AS (
       SELECT trip_id, COALESCE(SUM(amount), 0)::numeric(14,2) AS extra_log_amount
       FROM vehicle_trip_expenses
       GROUP BY trip_id
     ),
     milestone_agg AS (
       SELECT
         trip_id,
         COUNT(*)::int AS milestone_count,
         (ARRAY_AGG(place ORDER BY milestone_date DESC, id DESC))[1] AS latest_milestone_place,
         (ARRAY_AGG(milestone_date ORDER BY milestone_date DESC, id DESC))[1] AS latest_milestone_date
       FROM trip_delivery_milestones
       GROUP BY trip_id
     )
     SELECT
       vt.id, vt.organization_id, vt.vehicle_id,
       COALESCE(v.plate, v.name, 'Unassigned') AS vehicle_number,
       vt.trip_code, vt.trip_date, vt.driver_name,
       vt.from_location, vt.to_location,
       vt.distance_km::numeric(12,2) AS distance_km,
       vt.party_name,
       vt.load_tonnes::numeric(10,2) AS load_tonnes,
       vt.freight_amount::numeric(14,2) AS freight_amount,
       vt.advance_amount::numeric(14,2) AS advance_amount,
       vt.diesel_amount::numeric(14,2) AS diesel_amount,
       vt.toll_amount::numeric(14,2) AS toll_amount,
       vt.bhatta_other_amount::numeric(14,2) AS bhatta_other_amount,
       COALESCE(ea.extra_log_amount, 0)::numeric(14,2) AS extra_log_amount,
       vt.pod_status,
       vt.payment_type,
       vt.booking_id,
       vt.delivery_status,
       vt.delivered_on,
       COALESCE(ma.milestone_count, 0)::int AS milestone_count,
       ma.latest_milestone_place,
       ma.latest_milestone_date,
       CASE
         WHEN vt.delivered_on IS NOT NULL THEN GREATEST(0, (vt.delivered_on - vt.trip_date))::int
         ELSE NULL
       END AS transit_days,
       vt.custom_field_1, vt.custom_field_2,
       GREATEST(0, (CURRENT_DATE - vt.trip_date))::int AS days_since_trip,
       vt.created_at
     FROM vehicle_trips vt
     LEFT JOIN vehicles v ON v.id = vt.vehicle_id
     LEFT JOIN extra_agg ea ON ea.trip_id = vt.id
     LEFT JOIN milestone_agg ma ON ma.trip_id = vt.id
     ${whereSql}
     ORDER BY vt.trip_date DESC, vt.id DESC
     LIMIT 500`,
    params
  );

  return rows.map((r) => {
    const freight = Number(r.freight_amount || 0);
    const advance = Number(r.advance_amount || 0);
    const diesel = Number(r.diesel_amount || 0);
    const toll = Number(r.toll_amount || 0);
    const bhatta = Number(r.bhatta_other_amount || 0);
    const extraLog = Number(r.extra_log_amount || 0);
    const totalExpenses = diesel + toll + bhatta + extraLog;
    const profit = freight - totalExpenses;
    const toCollect = freight - advance;
    const daysSince = Number(r.days_since_trip || 0);
    const isPodChase = r.pod_status === 'Pending' && daysSince > chaseDays;
    const statusLabel = isPodChase
      ? `Chase POD (${daysSince} days)`
      : r.pod_status === 'Received'
        ? (toCollect > 0 ? 'POD OK · Balance due' : 'Settled')
        : r.pod_status;

    return {
      ...r,
      distance_km: Number(r.distance_km || 0),
      load_tonnes: Number(r.load_tonnes || 0),
      freight_amount: freight,
      advance_amount: advance,
      diesel_amount: diesel,
      toll_amount: toll,
      bhatta_other_amount: bhatta,
      extra_log_amount: extraLog,
      total_expenses: totalExpenses,
      profit,
      to_collect: toCollect,
      is_pod_chase: isPodChase,
      status_label: statusLabel,
    };
  });
}

async function createTrip(data) {
  let tripCode = (data.trip_code || '').trim();
  if (!tripCode) {
    const { rows: seqRows } = await db.query(
      `SELECT COUNT(*)::int AS cnt FROM vehicle_trips WHERE organization_id = $1`,
      [data.organization_id]
    );
    const nextNum = 1001 + Number(seqRows[0]?.cnt || 0);
    tripCode = `TR-${nextNum}`;
  }

  const { rows } = await db.query(
    `INSERT INTO vehicle_trips
      (organization_id, vehicle_id, trip_code, trip_date, driver_name,
       from_location, to_location, distance_km, party_name, load_tonnes,
       freight_amount, advance_amount, diesel_amount, toll_amount, bhatta_other_amount,
       pod_status, payment_type, booking_id, delivery_status, delivered_on,
       custom_field_1, custom_field_2, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)
     RETURNING id, organization_id, vehicle_id, trip_code, trip_date, driver_name,
               from_location, to_location, distance_km, party_name, load_tonnes,
               freight_amount, advance_amount, diesel_amount, toll_amount, bhatta_other_amount,
               pod_status, payment_type, booking_id, delivery_status, delivered_on,
               custom_field_1, custom_field_2, created_at`,
    [
      data.organization_id,
      data.vehicle_id || null,
      tripCode,
      data.trip_date,
      data.driver_name || null,
      data.from_location || null,
      data.to_location || null,
      Number(data.distance_km || 0),
      data.party_name || null,
      Number(data.load_tonnes || 0),
      Number(data.freight_amount || 0),
      Number(data.advance_amount || 0),
      Number(data.diesel_amount || 0),
      Number(data.toll_amount || 0),
      Number(data.bhatta_other_amount || 0),
      data.pod_status || 'Pending',
      data.payment_type || 'To be billed',
      data.booking_id || null,
      data.delivery_status || 'Booked',
      data.delivered_on || null,
      data.custom_field_1 || null,
      data.custom_field_2 || null,
      data.created_by || null,
    ]
  );
  return rows[0];
}

async function updateTrip(id, organizationId, data) {
  const params = [id];
  const orgSql = organizationId ? `AND organization_id = $2` : '';
  if (organizationId) params.push(organizationId);

  const fields = [];
  const allowed = [
    ['vehicle_id', (v) => v || null],
    ['trip_code', (v) => v],
    ['trip_date', (v) => v],
    ['driver_name', (v) => v || null],
    ['from_location', (v) => v || null],
    ['to_location', (v) => v || null],
    ['distance_km', (v) => Number(v || 0)],
    ['party_name', (v) => v || null],
    ['load_tonnes', (v) => Number(v || 0)],
    ['freight_amount', (v) => Number(v || 0)],
    ['advance_amount', (v) => Number(v || 0)],
    ['diesel_amount', (v) => Number(v || 0)],
    ['toll_amount', (v) => Number(v || 0)],
    ['bhatta_other_amount', (v) => Number(v || 0)],
    ['pod_status', (v) => v || 'Pending'],
    ['payment_type', (v) => v || 'To be billed'],
    ['delivery_status', (v) => v || 'Booked'],
    ['delivered_on', (v) => v || null],
    ['custom_field_1', (v) => v || null],
    ['custom_field_2', (v) => v || null],
  ];

  for (const [col, transform] of allowed) {
    if (data[col] !== undefined) {
      params.push(transform(data[col]));
      fields.push(`${col} = $${params.length}`);
    }
  }
  if (!fields.length) return null;
  fields.push('updated_at = now()');

  const { rows } = await db.query(
    `UPDATE vehicle_trips SET ${fields.join(', ')}
     WHERE id = $1 ${orgSql}
     RETURNING id, organization_id, vehicle_id, trip_code, trip_date, pod_status, payment_type, delivery_status, delivered_on, updated_at`,
    params
  );
  return rows[0] || null;
}

async function deleteTrip(id, organizationId) {
  const params = [id];
  const orgSql = organizationId ? 'AND organization_id = $2' : '';
  if (organizationId) params.push(organizationId);
  const { rowCount } = await db.query(`DELETE FROM vehicle_trips WHERE id = $1 ${orgSql}`, params);
  return rowCount > 0;
}

async function listTripExpenses({ organizationId, vehicleId, tripId, fromDate, toDate }) {
  const params = [];
  const where = [];
  if (organizationId) {
    params.push(organizationId);
    where.push(`vte.organization_id = $${params.length}`);
  }
  if (vehicleId) {
    params.push(vehicleId);
    where.push(`COALESCE(vte.vehicle_id, vt.vehicle_id) = $${params.length}`);
  }
  if (tripId) {
    params.push(tripId);
    where.push(`vte.trip_id = $${params.length}`);
  }
  if (fromDate) {
    params.push(fromDate);
    where.push(`vte.expense_date >= $${params.length}`);
  }
  if (toDate) {
    params.push(toDate);
    where.push(`vte.expense_date <= $${params.length}`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const { rows } = await db.query(
    `SELECT
       vte.id, vte.organization_id, vte.trip_id,
       vt.trip_code, vt.from_location, vt.to_location,
       COALESCE(vte.vehicle_id, vt.vehicle_id) AS vehicle_id,
       COALESCE(v.plate, v.name, 'Unassigned') AS vehicle_number,
       vte.expense_date, vte.expense_head,
       vte.amount::numeric(14,2) AS amount,
       vte.paid_by, vte.note,
       TO_CHAR(vte.expense_date, 'Mon YYYY') AS month_label,
       vte.created_at
     FROM vehicle_trip_expenses vte
     JOIN vehicle_trips vt ON vt.id = vte.trip_id
     LEFT JOIN vehicles v ON v.id = COALESCE(vte.vehicle_id, vt.vehicle_id)
     ${whereSql}
     ORDER BY vte.expense_date DESC, vte.id DESC
     LIMIT 500`,
    params
  );

  return rows.map((r) => ({ ...r, amount: Number(r.amount || 0) }));
}

async function createTripExpense(data) {
  let vehicleId = data.vehicle_id || null;
  if (!vehicleId && data.trip_id) {
    const { rows: tRows } = await db.query(`SELECT vehicle_id FROM vehicle_trips WHERE id = $1`, [data.trip_id]);
    vehicleId = tRows[0]?.vehicle_id || null;
  }

  const { rows } = await db.query(
    `INSERT INTO vehicle_trip_expenses
      (organization_id, trip_id, vehicle_id, expense_date, expense_head, amount, paid_by, note, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     RETURNING id, organization_id, trip_id, vehicle_id, expense_date, expense_head, amount, paid_by, note, created_at`,
    [
      data.organization_id,
      data.trip_id,
      vehicleId,
      data.expense_date,
      data.expense_head,
      Number(data.amount || 0),
      data.paid_by || 'Cash',
      data.note || null,
      data.created_by || null,
    ]
  );
  return rows[0];
}

async function deleteTripExpense(id, organizationId) {
  const params = [id];
  const orgSql = organizationId ? 'AND organization_id = $2' : '';
  if (organizationId) params.push(organizationId);
  const { rowCount } = await db.query(`DELETE FROM vehicle_trip_expenses WHERE id = $1 ${orgSql}`, params);
  return rowCount > 0;
}

async function getTripDashboard({ organizationId, vehicleId }) {
  const settings = await getToolkitSettings(organizationId);
  const lists = await getToolkitLists(organizationId);
  const recentDays = Number(settings.recent_window_days || 30);
  const chaseDays = Number(settings.pod_chase_after_days || 7);

  const [allTrips, allExpenses, vehiclesSummary] = await Promise.all([
    listTrips({ organizationId, vehicleId }),
    listTripExpenses({ organizationId, vehicleId }),
    listVehiclesSummary({ organizationId, vehicleId }),
  ]);

  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const cutoff = new Date(now);
  cutoff.setDate(cutoff.getDate() - recentDays);

  const recentTrips = allTrips.filter((t) => new Date(t.trip_date) >= cutoff);

  const sum = (arr, fn) => arr.reduce((acc, x) => acc + fn(x), 0);
  const recentFreight = sum(recentTrips, (t) => t.freight_amount);
  const recentProfit = sum(recentTrips, (t) => t.profit);
  const recentKm = sum(recentTrips, (t) => t.distance_km);
  const recentProfitPct = recentFreight > 0 ? Number(((recentProfit / recentFreight) * 100).toFixed(1)) : 0;
  const recentProfitPerKm = recentKm > 0 ? Number((recentProfit / recentKm).toFixed(2)) : 0;

  const totalToCollect = sum(allTrips, (t) => Math.max(0, t.to_collect));
  const podPending = allTrips
    .filter((t) => t.pod_status !== 'Received')
    .sort((a, b) => new Date(a.trip_date) - new Date(b.trip_date));
  const podChaseCount = podPending.filter((t) => t.pod_status === 'Pending' && t.days_since_trip > chaseDays).length;

  const diesel30 = sum(recentTrips, (t) => t.diesel_amount);
  const toll30 = sum(recentTrips, (t) => t.toll_amount);
  const bhatta30 = sum(recentTrips, (t) => t.bhatta_other_amount);
  const extra30 = sum(recentTrips, (t) => t.extra_log_amount);
  const freightBreakdown = [
    { name: 'Diesel', amount: diesel30 },
    { name: 'Toll', amount: toll30 },
    { name: 'Bhatta & other', amount: bhatta30 },
    { name: 'Extra road costs', amount: extra30 },
    { name: 'Profit', amount: Math.max(0, recentProfit) },
  ].map((item) => ({
    ...item,
    pct: recentFreight > 0 ? Number(((item.amount / recentFreight) * 100).toFixed(1)) : 0,
  }));

  const startOfWeek = (d) => {
    const dt = new Date(d);
    dt.setHours(0, 0, 0, 0);
    const day = dt.getDay();
    const diff = day === 0 ? -6 : 1 - day;
    dt.setDate(dt.getDate() + diff);
    return dt;
  };
  const thisMonday = startOfWeek(now);
  const weeklySeries = [];
  for (let i = 5; i >= 0; i--) {
    const wkStart = new Date(thisMonday);
    wkStart.setDate(wkStart.getDate() - i * 7);
    const wkEnd = new Date(wkStart);
    wkEnd.setDate(wkEnd.getDate() + 6);
    const wkTrips = allTrips.filter((t) => {
      const td = new Date(t.trip_date);
      return td >= wkStart && td <= wkEnd;
    });
    const label = wkStart.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
    weeklySeries.push({
      week: label,
      trips: wkTrips.length,
      km: sum(wkTrips, (t) => t.distance_km),
      freight: sum(wkTrips, (t) => t.freight_amount),
      expenses: sum(wkTrips, (t) => t.total_expenses),
      profit: sum(wkTrips, (t) => t.profit),
    });
  }

  const thisSunday = new Date(now);
  thisSunday.setDate(now.getDate() - now.getDay());
  const calStart = new Date(thisSunday);
  calStart.setDate(calStart.getDate() - 35);
  const countsByDate = new Map();
  for (const t of allTrips) {
    const key = String(t.trip_date).slice(0, 10);
    countsByDate.set(key, (countsByDate.get(key) || 0) + 1);
  }
  const calendarWeeks = [];
  for (let w = 0; w < 6; w++) {
    const days = [];
    for (let d = 0; d < 7; d++) {
      const dt = new Date(calStart);
      dt.setDate(calStart.getDate() + w * 7 + d);
      const iso = dt.toISOString().slice(0, 10);
      days.push({
        date: iso,
        dayNum: dt.getDate(),
        count: countsByDate.get(iso) || 0,
        isToday: iso === now.toISOString().slice(0, 10),
      });
    }
    calendarWeeks.push({
      label: `${days[0].date.slice(5)}`,
      days,
    });
  }

  const recentExp = allExpenses.filter((e) => new Date(e.expense_date) >= cutoff);
  const tripExpensesSummary = {
    entries_30d: recentExp.length,
    amount_30d: sum(recentExp, (e) => e.amount),
    road_repairs_all: sum(allExpenses.filter((e) => e.expense_head === 'Repair on road'), (e) => e.amount),
    punctures_count_all: allExpenses.filter((e) => e.expense_head === 'Tyre puncture').length,
    driver_advance_all: sum(allExpenses.filter((e) => e.paid_by === 'Driver advance'), (e) => e.amount),
    all_time_amount: sum(allExpenses, (e) => e.amount),
    all_time_count: allExpenses.length,
  };

  const insights = [];
  if (podChaseCount > 0) {
    insights.push(`${podChaseCount} trip(s) have POD Pending for more than ${chaseDays} days — chase party/driver.`);
  }
  if (totalToCollect > 0) {
    insights.push(`₹${Math.round(totalToCollect).toLocaleString('en-IN')} total freight balance is pending collection across all trips.`);
  }
  const topVehicle = [...vehiclesSummary].sort((a, b) => b.trip_profit - a.trip_profit)[0];
  if (topVehicle && topVehicle.trip_count > 0) {
    insights.push(`Top earner: ${topVehicle.vehicle_number} with ₹${Math.round(topVehicle.trip_profit).toLocaleString('en-IN')} profit across ${topVehicle.trip_count} trip(s).`);
  }

  return {
    settings,
    lists,
    kpis: {
      trips_30d: recentTrips.length,
      freight_30d: recentFreight,
      profit_30d: recentProfit,
      profit_pct_30d: recentProfitPct,
      profit_per_km_30d: recentProfitPerKm,
      to_collect_all: totalToCollect,
      pod_pending_count: podPending.length,
      pod_chase_count: podChaseCount,
    },
    weeklySeries,
    byVehicle: vehiclesSummary.filter((v) => v.trip_count > 0 || v.vehicle_number),
    freightBreakdown,
    podPending: podPending.slice(0, 20),
    calendarWeeks,
    tripExpensesSummary,
    insights,
  };
}

// ── Dispatch Plan & Delivery Milestones (Add-on 06) ──────────────────────
async function listDispatchBookings({ organizationId, stage }) {
  const params = [];
  const where = [];
  if (organizationId) {
    params.push(organizationId);
    where.push(`dbk.organization_id = $${params.length}`);
  }
  if (stage) {
    params.push(stage);
    where.push(`dbk.stage = $${params.length}`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const { rows } = await db.query(
    `SELECT
       dbk.*,
       COALESCE(v.plate, v.name, '') AS vehicle_number,
       vt.trip_code AS converted_trip_code,
       (dbk.dispatch_on - CURRENT_DATE)::int AS days_to_dispatch
     FROM dispatch_bookings dbk
     LEFT JOIN vehicles v ON v.id = dbk.vehicle_id
     LEFT JOIN vehicle_trips vt ON vt.id = dbk.trip_id
     ${whereSql}
     ORDER BY
       CASE WHEN dbk.stage IN ('Dispatched','Delivered','Cancelled') THEN 1 ELSE 0 END,
       dbk.dispatch_on ASC,
       dbk.id DESC
     LIMIT 500`,
    params
  );
  return rows.map((r) => ({
    ...r,
    weight_tonnes: Number(r.weight_tonnes || 0),
    estimated_freight: Number(r.estimated_freight || 0),
  }));
}

async function createDispatchBooking(data) {
  let bookingCode = (data.booking_code || '').trim();
  if (!bookingCode) {
    const { rows: seqRows } = await db.query(
      `SELECT COUNT(*)::int AS cnt FROM dispatch_bookings WHERE organization_id = $1`,
      [data.organization_id]
    );
    const nextNum = 1001 + Number(seqRows[0]?.cnt || 0);
    bookingCode = `BK-${nextNum}`;
  }

  const { rows } = await db.query(
    `INSERT INTO dispatch_bookings
      (organization_id, booking_code, booked_on, dispatch_on, party_name,
       from_location, to_location, material, weight_tonnes, vehicle_type,
       vehicle_id, driver_name, estimated_freight, payment_type, stage, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
     RETURNING *`,
    [
      data.organization_id,
      bookingCode,
      data.booked_on || new Date().toISOString().slice(0, 10),
      data.dispatch_on,
      data.party_name,
      data.from_location || null,
      data.to_location || null,
      data.material || null,
      Number(data.weight_tonnes || 0),
      data.vehicle_type || null,
      data.vehicle_id || null,
      data.driver_name || null,
      Number(data.estimated_freight || 0),
      data.payment_type || 'To be billed',
      data.stage || (data.vehicle_id ? 'Assigned' : 'Planned'),
      data.notes || null,
      data.created_by || null,
    ]
  );
  return rows[0];
}

async function updateDispatchBooking(id, organizationId, data) {
  const params = [id];
  const orgSql = organizationId ? `AND organization_id = $2` : '';
  if (organizationId) params.push(organizationId);

  const fields = [];
  const allowed = [
    ['booked_on', (v) => v],
    ['dispatch_on', (v) => v],
    ['party_name', (v) => v],
    ['from_location', (v) => v || null],
    ['to_location', (v) => v || null],
    ['material', (v) => v || null],
    ['weight_tonnes', (v) => Number(v || 0)],
    ['vehicle_type', (v) => v || null],
    ['vehicle_id', (v) => v || null],
    ['driver_name', (v) => v || null],
    ['estimated_freight', (v) => Number(v || 0)],
    ['payment_type', (v) => v || 'To be billed'],
    ['stage', (v) => v || 'Planned'],
    ['notes', (v) => v || null],
  ];

  for (const [col, transform] of allowed) {
    if (data[col] !== undefined) {
      params.push(transform(data[col]));
      fields.push(`${col} = $${params.length}`);
    }
  }
  if (!fields.length) return null;
  fields.push('updated_at = now()');

  const { rows } = await db.query(
    `UPDATE dispatch_bookings SET ${fields.join(', ')}
     WHERE id = $1 ${orgSql}
     RETURNING *`,
    params
  );
  return rows[0] || null;
}

async function deleteDispatchBooking(id, organizationId) {
  const params = [id];
  const orgSql = organizationId ? 'AND organization_id = $2' : '';
  if (organizationId) params.push(organizationId);
  const { rowCount } = await db.query(`DELETE FROM dispatch_bookings WHERE id = $1 ${orgSql}`, params);
  return rowCount > 0;
}

async function convertBookingToTrip(bookingId, organizationId, userId, overrides = {}) {
  const params = [bookingId];
  const orgSql = organizationId ? 'AND organization_id = $2' : '';
  if (organizationId) params.push(organizationId);

  const { rows: bRows } = await db.query(
    `SELECT * FROM dispatch_bookings WHERE id = $1 ${orgSql}`,
    params
  );
  const booking = bRows[0];
  if (!booking) return null;
  if (booking.trip_id) {
    return { alreadyConverted: true, trip_id: booking.trip_id, booking };
  }

  const trip = await createTrip({
    organization_id: booking.organization_id,
    vehicle_id: overrides.vehicle_id || booking.vehicle_id || null,
    trip_code: overrides.trip_code || '',
    trip_date: overrides.trip_date || booking.dispatch_on || new Date().toISOString().slice(0, 10),
    driver_name: overrides.driver_name || booking.driver_name || null,
    from_location: booking.from_location || null,
    to_location: booking.to_location || null,
    distance_km: overrides.distance_km || 0,
    party_name: booking.party_name || null,
    load_tonnes: booking.weight_tonnes || 0,
    freight_amount: overrides.freight_amount ?? booking.estimated_freight ?? 0,
    advance_amount: overrides.advance_amount || 0,
    pod_status: 'Pending',
    payment_type: overrides.payment_type || booking.payment_type || 'To be billed',
    booking_id: booking.id,
    delivery_status: 'Loaded',
    custom_field_1: booking.material || null,
    custom_field_2: `Booking ${booking.booking_code}`,
    created_by: userId || null,
  });

  const { rows: updatedBookings } = await db.query(
    `UPDATE dispatch_bookings
     SET stage = 'Dispatched', trip_id = $2, updated_at = now()
     WHERE id = $1
     RETURNING *`,
    [booking.id, trip.id]
  );

  return { trip, booking: updatedBookings[0] };
}

async function listTripMilestones(tripId, organizationId) {
  const params = [tripId];
  const orgSql = organizationId ? 'AND organization_id = $2' : '';
  if (organizationId) params.push(organizationId);
  const { rows } = await db.query(
    `SELECT * FROM trip_delivery_milestones
     WHERE trip_id = $1 ${orgSql}
     ORDER BY milestone_date DESC, id DESC`,
    params
  );
  return rows;
}

async function createTripMilestone({ trip_id, organization_id, milestone_date, status, place, note, created_by }) {
  const mDate = milestone_date || new Date().toISOString().slice(0, 10);
  const { rows } = await db.query(
    `INSERT INTO trip_delivery_milestones
      (organization_id, trip_id, milestone_date, status, place, note, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     RETURNING *`,
    [organization_id, trip_id, mDate, status, place || null, note || null, created_by || null]
  );

  // Sync latest delivery_status (and delivered_on if Delivered) back to vehicle_trips
  if (status === 'Delivered') {
    await db.query(
      `UPDATE vehicle_trips
       SET delivery_status = $2, delivered_on = $3, updated_at = now()
       WHERE id = $1 AND organization_id = $4`,
      [trip_id, status, mDate, organization_id]
    );
  } else {
    await db.query(
      `UPDATE vehicle_trips
       SET delivery_status = $2, updated_at = now()
       WHERE id = $1 AND organization_id = $3`,
      [trip_id, status, organization_id]
    );
  }

  return rows[0];
}

async function deleteTripMilestone(milestoneId, organizationId) {
  const params = [milestoneId];
  const orgSql = organizationId ? 'AND organization_id = $2' : '';
  if (organizationId) params.push(organizationId);
  const { rowCount } = await db.query(
    `DELETE FROM trip_delivery_milestones WHERE id = $1 ${orgSql}`,
    params
  );
  return rowCount > 0;
}

// ── Add-on 05: Vehicle Fixed Costs & Fleet Profit Analytics ───
const FIXED_COST_HEADS = [
  'Vehicle EMI',
  'Insurance',
  'Road tax and permits',
  'Driver salary',
  'Helper salary',
  'Parking',
  'Office share',
  'GPS tracker',
  'Other',
];

function computePerMonthAmount(amount, billingCycle) {
  const num = Number(amount || 0);
  if (!Number.isFinite(num) || num < 0) return 0;
  return billingCycle === 'yearly' ? Number((num / 12).toFixed(2)) : Number(num.toFixed(2));
}

async function listVehicleFixedCosts({ organizationId, vehicleId }) {
  const params = [];
  const where = [];
  if (organizationId) {
    params.push(organizationId);
    where.push(`vfc.organization_id = $${params.length}`);
  }
  if (vehicleId) {
    params.push(vehicleId);
    where.push(`vfc.vehicle_id = $${params.length}`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const { rows } = await db.query(
    `SELECT
       vfc.*,
       COALESCE(v.plate, v.name) AS vehicle_number,
       v.name AS vehicle_name
     FROM vehicle_fixed_costs vfc
     JOIN vehicles v ON v.id = vfc.vehicle_id
     ${whereSql}
     ORDER BY COALESCE(v.plate, v.name) ASC, vfc.is_active DESC, vfc.id DESC`,
    params
  );
  return rows;
}

async function createVehicleFixedCost({ organizationId, createdBy, data }) {
  const cycle = data.billing_cycle === 'yearly' ? 'yearly' : 'monthly';
  const amount = Number(data.amount || 0);
  const perMonth = computePerMonthAmount(amount, cycle);
  const { rows } = await db.query(
    `INSERT INTO vehicle_fixed_costs
      (organization_id, vehicle_id, cost_head, billing_cycle, amount, per_month_amount,
       effective_from, effective_to, is_active, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
     RETURNING *`,
    [
      organizationId,
      data.vehicle_id,
      data.cost_head || 'Other',
      cycle,
      amount,
      perMonth,
      data.effective_from || null,
      data.effective_to || null,
      data.is_active !== false,
      data.notes || null,
      createdBy || null,
    ]
  );
  return rows[0];
}

async function updateVehicleFixedCost({ organizationId, id, data }) {
  const cycle = data.billing_cycle === 'yearly' ? 'yearly' : 'monthly';
  const amount = Number(data.amount || 0);
  const perMonth = computePerMonthAmount(amount, cycle);
  const params = [
    data.vehicle_id,
    data.cost_head || 'Other',
    cycle,
    amount,
    perMonth,
    data.effective_from || null,
    data.effective_to || null,
    data.is_active !== false,
    data.notes || null,
    id,
  ];
  let orgSql = '';
  if (organizationId) {
    params.push(organizationId);
    orgSql = `AND organization_id = $${params.length}`;
  }
  const { rows } = await db.query(
    `UPDATE vehicle_fixed_costs
     SET vehicle_id = $1,
         cost_head = $2,
         billing_cycle = $3,
         amount = $4,
         per_month_amount = $5,
         effective_from = $6,
         effective_to = $7,
         is_active = $8,
         notes = $9,
         updated_at = now()
     WHERE id = $10 ${orgSql}
     RETURNING *`,
    params
  );
  return rows[0] || null;
}

async function deleteVehicleFixedCost({ organizationId, id }) {
  const params = [id];
  let orgSql = '';
  if (organizationId) {
    params.push(organizationId);
    orgSql = `AND organization_id = $2`;
  }
  const { rowCount } = await db.query(
    `DELETE FROM vehicle_fixed_costs WHERE id = $1 ${orgSql}`,
    params
  );
  return rowCount > 0;
}

function getTodayISTParts() {
  // Shift UTC by +05:30 (IST) so midnight rollovers match Indian fleet operations
  const ist = new Date(Date.now() + 330 * 60 * 1000);
  const year = ist.getUTCFullYear();
  const month = ist.getUTCMonth() + 1;
  const day = ist.getUTCDate();
  const todayStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return { year, month, day, todayStr };
}

function countInclusiveDays(startIso, endIso) {
  const s = new Date(`${startIso}T00:00:00Z`).getTime();
  const e = new Date(`${endIso}T00:00:00Z`).getTime();
  if (e < s) return 0;
  return Math.floor((e - s) / 86400000) + 1;
}

function buildMonthWindow(monthsCount = 6) {
  const count = Math.min(Math.max(Number(monthsCount) || 6, 1), 12);
  const { year: curYear, month: curMonth } = getTodayISTParts();
  const { day: elapsedDays } = getTodayISTParts();
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const result = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(curYear, curMonth - 1 - i, 1));
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth() + 1;
    const key = `${y}-${String(m).padStart(2, '0')}`;
    const label = `${monthNames[m - 1]} ${String(y).slice(-2)}`;
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const isCurrent = y === curYear && m === curMonth;
    const elapsed = isCurrent ? elapsedDays : daysInMonth;
    result.push({
      key,
      label,
      start_date: `${key}-01`,
      end_date: `${key}-${String(daysInMonth).padStart(2, '0')}`,
      elapsed_end_date: `${key}-${String(elapsed).padStart(2, '0')}`,
      days_in_month: daysInMonth,
      elapsed_days: elapsed,
      is_current: isCurrent,
      proration_factor: isCurrent ? elapsed / daysInMonth : 1,
    });
  }
  return result;
}

async function getFleetProfitAnalytics({ organizationId, vehicleId, months = 6 }) {
  const settings = await getToolkitSettings(organizationId);
  const targetMarginPct = Number(settings.target_margin_pct ?? 12);
  const monthBuckets = buildMonthWindow(months);
  const startDate = monthBuckets[0].start_date;
  const endDate = monthBuckets[monthBuckets.length - 1].end_date;

  // 1. Vehicles list
  const vParams = [];
  const vWhere = [];
  if (organizationId) {
    vParams.push(organizationId);
    vWhere.push(`v.org_id = $${vParams.length}`);
  }
  if (vehicleId) {
    vParams.push(vehicleId);
    vWhere.push(`v.id = $${vParams.length}`);
  }
  const vWhereSql = vWhere.length ? `WHERE ${vWhere.join(' AND ')}` : '';
  const { rows: vehicles } = await db.query(
    `SELECT v.id AS vehicle_id, COALESCE(v.plate, v.name) AS vehicle_number, v.name AS vehicle_name,
            vp.vehicle_type, v.driver_name
     FROM vehicles v
     LEFT JOIN vehicle_toolkit_profiles vp ON vp.vehicle_id = v.id
     ${vWhereSql}
     ORDER BY COALESCE(v.plate, v.name) ASC
     LIMIT 500`,
    vParams
  );

  // 2. Fixed costs per vehicle
  const fixedRows = await listVehicleFixedCosts({ organizationId, vehicleId });

  // 3. Monthly running revenues & expenses across all source tables
  const buildQueryFilter = (alias, colOrg = 'organization_id') => {
    const params = [startDate, endDate];
    const parts = [];
    if (organizationId) {
      params.push(organizationId);
      parts.push(`${alias}.${colOrg} = $${params.length}`);
    }
    if (vehicleId) {
      params.push(vehicleId);
      parts.push(`${alias}.vehicle_id = $${params.length}`);
    }
    return {
      sql: parts.length ? `AND ${parts.join(' AND ')}` : '',
      params,
    };
  };

  const revF = buildQueryFilter('r');
  const dlF = buildQueryFilter('dl');
  const sjF = buildQueryFilter('sj');
  const tyF = buildQueryFilter('t');
  const docF = buildQueryFilter('d');
  const expF = buildQueryFilter('e');
  const tripF = buildQueryFilter('vt');
  const teF = buildQueryFilter('vt');

  const [revRes, dlRes, sjRes, tyRes, docRes, expRes, tripRes, teRes] = await Promise.all([
    db.query(
      `SELECT r.vehicle_id, to_char(r.revenue_date, 'YYYY-MM') AS mkey, SUM(r.amount)::numeric(14,2) AS amt
       FROM vehicle_revenues r
       WHERE r.revenue_date >= $1 AND r.revenue_date <= $2 ${revF.sql}
       GROUP BY r.vehicle_id, mkey`,
      revF.params
    ),
    db.query(
      `SELECT dl.vehicle_id, to_char(dl.log_date, 'YYYY-MM') AS mkey, SUM(dl.total_amount)::numeric(14,2) AS amt
       FROM vehicle_diesel_logs dl
       WHERE dl.log_date >= $1 AND dl.log_date <= $2 ${dlF.sql}
       GROUP BY dl.vehicle_id, mkey`,
      dlF.params
    ),
    db.query(
      `SELECT sj.vehicle_id, to_char(sj.service_date, 'YYYY-MM') AS mkey, SUM(sj.total_cost)::numeric(14,2) AS amt
       FROM vehicle_service_jobs sj
       WHERE sj.service_date >= $1 AND sj.service_date <= $2 ${sjF.sql}
       GROUP BY sj.vehicle_id, mkey`,
      sjF.params
    ),
    db.query(
      `SELECT t.vehicle_id, to_char(t.installed_date, 'YYYY-MM') AS mkey, SUM(t.cost)::numeric(14,2) AS amt
       FROM vehicle_tyres t
       WHERE t.installed_date >= $1 AND t.installed_date <= $2 ${tyF.sql}
       GROUP BY t.vehicle_id, mkey`,
      tyF.params
    ),
    db.query(
      `SELECT d.vehicle_id, to_char(d.issue_date, 'YYYY-MM') AS mkey, SUM(d.amount)::numeric(14,2) AS amt
       FROM vehicle_documents d
       WHERE d.issue_date >= $1 AND d.issue_date <= $2 ${docF.sql}
       GROUP BY d.vehicle_id, mkey`,
      docF.params
    ),
    db.query(
      `SELECT e.vehicle_id, to_char(e.expense_date, 'YYYY-MM') AS mkey, SUM(e.amount)::numeric(14,2) AS amt
       FROM vehicle_expenditures e
       WHERE e.expense_date >= $1 AND e.expense_date <= $2 ${expF.sql}
       GROUP BY e.vehicle_id, mkey`,
      expF.params
    ),
    db.query(
      `SELECT vt.vehicle_id, to_char(vt.trip_date, 'YYYY-MM') AS mkey,
              COUNT(*)::int AS trips,
              COALESCE(SUM(vt.distance_km), 0)::numeric(14,2) AS km_run,
              COALESCE(SUM(vt.freight_amount), 0)::numeric(14,2) AS freight,
              COALESCE(SUM(vt.diesel_amount), 0)::numeric(14,2) AS diesel,
              COALESCE(SUM(vt.toll_amount), 0)::numeric(14,2) AS toll,
              COALESCE(SUM(vt.bhatta_other_amount), 0)::numeric(14,2) AS bhatta
       FROM vehicle_trips vt
       WHERE vt.trip_date >= $1 AND vt.trip_date <= $2 ${tripF.sql}
       GROUP BY vt.vehicle_id, mkey`,
      tripF.params
    ),
    db.query(
      `SELECT vt.vehicle_id, to_char(vt.trip_date, 'YYYY-MM') AS mkey, COALESCE(SUM(vte.amount), 0)::numeric(14,2) AS amt
       FROM vehicle_trip_expenses vte
       JOIN vehicle_trips vt ON vt.id = vte.trip_id
       WHERE vt.trip_date >= $1 AND vt.trip_date <= $2 ${teF.sql}
       GROUP BY vt.vehicle_id, mkey`,
      teF.params
    ),
  ]);

  const cellMap = new Map();
  const getCell = (vid, mkey) => {
    const k = `${vid}__${mkey}`;
    if (!cellMap.has(k)) {
      cellMap.set(k, {
        km_run: 0,
        trips: 0,
        revenue: 0,
        diesel: 0,
        toll: 0,
        bhatta: 0,
        repairs_tyres: 0,
        other_running: 0,
        fixed_cost: 0,
      });
    }
    return cellMap.get(k);
  };

  for (const r of revRes.rows) getCell(r.vehicle_id, r.mkey).revenue += Number(r.amt || 0);
  for (const r of dlRes.rows) getCell(r.vehicle_id, r.mkey).diesel += Number(r.amt || 0);
  for (const r of sjRes.rows) getCell(r.vehicle_id, r.mkey).repairs_tyres += Number(r.amt || 0);
  for (const r of tyRes.rows) getCell(r.vehicle_id, r.mkey).repairs_tyres += Number(r.amt || 0);
  for (const r of docRes.rows) getCell(r.vehicle_id, r.mkey).other_running += Number(r.amt || 0);
  for (const r of expRes.rows) getCell(r.vehicle_id, r.mkey).other_running += Number(r.amt || 0);
  for (const r of teRes.rows) getCell(r.vehicle_id, r.mkey).other_running += Number(r.amt || 0);
  for (const r of tripRes.rows) {
    const c = getCell(r.vehicle_id, r.mkey);
    c.trips += Number(r.trips || 0);
    c.km_run += Number(r.km_run || 0);
    c.revenue += Number(r.freight || 0);
    c.diesel += Number(r.diesel || 0);
    c.toll += Number(r.toll || 0);
    c.bhatta += Number(r.bhatta || 0);
  }

  // Allocate active fixed costs per vehicle per month (exact day-level overlap with effective_from / effective_to)
  const { todayStr } = getTodayISTParts();
  const monthlyFixedByVehicle = new Map();
  for (const fc of fixedRows) {
    if (!fc.is_active) continue;
    const perMonth = Number(fc.per_month_amount || 0);
    const effFrom = fc.effective_from ? String(fc.effective_from).slice(0, 10) : null;
    const effTo = fc.effective_to ? String(fc.effective_to).slice(0, 10) : null;
    if ((!effFrom || effFrom <= todayStr) && (!effTo || effTo >= todayStr)) {
      monthlyFixedByVehicle.set(fc.vehicle_id, (monthlyFixedByVehicle.get(fc.vehicle_id) || 0) + perMonth);
    }
    for (const mb of monthBuckets) {
      const ovStart = effFrom && effFrom > mb.start_date ? effFrom : mb.start_date;
      const ovEnd = effTo && effTo < mb.elapsed_end_date ? effTo : mb.elapsed_end_date;
      if (ovEnd >= ovStart) {
        const activeDays = countInclusiveDays(ovStart, ovEnd);
        getCell(fc.vehicle_id, mb.key).fixed_cost += perMonth * (activeDays / mb.days_in_month);
      }
    }
  }

  // Aggregate Month-by-Month
  const monthsSummary = monthBuckets.map((mb) => {
    const agg = {
      key: mb.key,
      label: mb.label,
      days_in_month: mb.days_in_month,
      elapsed_days: mb.elapsed_days,
      is_current: mb.is_current,
      km_run: 0,
      trips: 0,
      revenue: 0,
      diesel: 0,
      toll: 0,
      bhatta: 0,
      repairs_tyres: 0,
      other_running: 0,
      fixed_cost: 0,
    };
    for (const v of vehicles) {
      const c = getCell(v.vehicle_id, mb.key);
      agg.km_run += c.km_run;
      agg.trips += c.trips;
      agg.revenue += c.revenue;
      agg.diesel += c.diesel;
      agg.toll += c.toll;
      agg.bhatta += c.bhatta;
      agg.repairs_tyres += c.repairs_tyres;
      agg.other_running += c.other_running;
      agg.fixed_cost += c.fixed_cost;
    }
    const totalCost = agg.diesel + agg.toll + agg.bhatta + agg.repairs_tyres + agg.other_running + agg.fixed_cost;
    const netProfit = agg.revenue - totalCost;
    const marginPct = agg.revenue > 0 ? (netProfit / agg.revenue) * 100 : 0;
    const profitPerKm = agg.km_run > 0 ? netProfit / agg.km_run : 0;
    return {
      ...agg,
      fixed_cost: Number(agg.fixed_cost.toFixed(2)),
      total_cost: Number(totalCost.toFixed(2)),
      net_profit: Number(netProfit.toFixed(2)),
      margin_pct: Number(marginPct.toFixed(1)),
      profit_per_km: Number(profitPerKm.toFixed(2)),
      status: mb.is_current
        ? `So far: ${mb.elapsed_days} of ${mb.days_in_month} days`
        : netProfit >= 0
          ? 'Profit'
          : 'Loss',
    };
  });

  // Aggregate Vehicle Leaderboard & Heatmap
  const heatmapRows = [];
  const vehicleRows = vehicles.map((v) => {
    let km = 0;
    let trips = 0;
    let revenue = 0;
    let diesel = 0;
    let toll = 0;
    let bhatta = 0;
    let repairsTyres = 0;
    let otherRunning = 0;
    let fixedCost = 0;
    const cells = {};

    for (const mb of monthBuckets) {
      const c = getCell(v.vehicle_id, mb.key);
      km += c.km_run;
      trips += c.trips;
      revenue += c.revenue;
      diesel += c.diesel;
      toll += c.toll;
      bhatta += c.bhatta;
      repairsTyres += c.repairs_tyres;
      otherRunning += c.other_running;
      fixedCost += c.fixed_cost;
      const mCost = c.diesel + c.toll + c.bhatta + c.repairs_tyres + c.other_running + c.fixed_cost;
      cells[mb.key] = Number((c.revenue - mCost).toFixed(2));
    }

    const totalCost = diesel + toll + bhatta + repairsTyres + otherRunning + fixedCost;
    const netProfit = revenue - totalCost;
    const marginPct = revenue > 0 ? (netProfit / revenue) * 100 : 0;
    const profitPerKm = km > 0 ? netProfit / km : 0;
    let status = 'No Activity';
    if (revenue > 0 || totalCost > 0) {
      if (netProfit < 0) status = 'Loss';
      else if (marginPct >= targetMarginPct) status = 'On Target';
      else status = 'Below Target';
    }

    heatmapRows.push({
      vehicle_id: v.vehicle_id,
      vehicle_number: v.vehicle_number,
      cells,
      total_profit: Number(netProfit.toFixed(2)),
    });

    return {
      vehicle_id: v.vehicle_id,
      vehicle_number: v.vehicle_number,
      vehicle_name: v.vehicle_name,
      vehicle_type: v.vehicle_type,
      driver_name: v.driver_name,
      monthly_fixed_cost: Number((monthlyFixedByVehicle.get(v.vehicle_id) || 0).toFixed(2)),
      km_run: Number(km.toFixed(1)),
      trips,
      revenue: Number(revenue.toFixed(2)),
      diesel: Number(diesel.toFixed(2)),
      toll: Number(toll.toFixed(2)),
      bhatta: Number(bhatta.toFixed(2)),
      repairs_tyres: Number(repairsTyres.toFixed(2)),
      other_running: Number(otherRunning.toFixed(2)),
      fixed_cost: Number(fixedCost.toFixed(2)),
      total_cost: Number(totalCost.toFixed(2)),
      net_profit: Number(netProfit.toFixed(2)),
      profit_per_km: Number(profitPerKm.toFixed(2)),
      margin_pct: Number(marginPct.toFixed(1)),
      status,
    };
  });

  vehicleRows.sort((a, b) => b.net_profit - a.net_profit);
  heatmapRows.sort((a, b) => b.total_profit - a.total_profit);

  // Totals & KPIs
  const totals = monthsSummary.reduce(
    (acc, m) => {
      acc.revenue += m.revenue;
      acc.diesel += m.diesel;
      acc.toll += m.toll;
      acc.bhatta += m.bhatta;
      acc.repairs_tyres += m.repairs_tyres;
      acc.other_running += m.other_running;
      acc.fixed_cost += m.fixed_cost;
      acc.total_cost += m.total_cost;
      acc.net_profit += m.net_profit;
      acc.km_run += m.km_run;
      return acc;
    },
    {
      revenue: 0,
      diesel: 0,
      toll: 0,
      bhatta: 0,
      repairs_tyres: 0,
      other_running: 0,
      fixed_cost: 0,
      total_cost: 0,
      net_profit: 0,
      km_run: 0,
    }
  );

  const curMonth = monthsSummary[monthsSummary.length - 1] || {};
  const lastMonth = monthsSummary.length >= 2 ? monthsSummary[monthsSummary.length - 2] : null;
  const activeVehicles = vehicleRows.filter((v) => v.revenue > 0 || v.total_cost > 0);
  const bestVehicle = activeVehicles[0] || null;

  const costBreakdownRaw = [
    { key: 'diesel', label: 'Diesel', amount: totals.diesel, color: '#2563eb' },
    { key: 'fixed_cost', label: 'Fixed Costs', amount: totals.fixed_cost, color: '#7c3aed' },
    { key: 'repairs_tyres', label: 'Repairs & Tyres', amount: totals.repairs_tyres, color: '#f59e0b' },
    { key: 'toll', label: 'Toll', amount: totals.toll, color: '#06b6d4' },
    { key: 'bhatta', label: 'Bhatta / Crew', amount: totals.bhatta, color: '#10b981' },
    { key: 'other_running', label: 'Other Running', amount: totals.other_running, color: '#64748b' },
  ];
  const costBreakdown = costBreakdownRaw.map((item) => ({
    ...item,
    amount: Number(item.amount.toFixed(2)),
    pct: totals.total_cost > 0 ? Number(((item.amount / totals.total_cost) * 100).toFixed(1)) : 0,
  }));

  // Auto-Insights (up to 5)
  const insights = [];
  if (bestVehicle && bestVehicle.net_profit > 0) {
    insights.push(
      `Top earner: ${bestVehicle.vehicle_number} generated ₹${bestVehicle.net_profit.toLocaleString('en-IN')} profit (${bestVehicle.margin_pct}% margin).`
    );
  }
  const lossVehicles = activeVehicles.filter((v) => v.net_profit < 0);
  if (lossVehicles.length > 0) {
    insights.push(
      `${lossVehicles.length} vehicle${lossVehicles.length > 1 ? 's are' : ' is'} running at a net loss over this period (${lossVehicles.map((v) => v.vehicle_number).slice(0, 3).join(', ')}).`
    );
  }
  const topCost = [...costBreakdown].sort((a, b) => b.amount - a.amount)[0];
  if (topCost && topCost.amount > 0) {
    insights.push(
      `Largest cost head is ${topCost.label} at ${topCost.pct}% of total costs (₹${topCost.amount.toLocaleString('en-IN')}).`
    );
  }
  if (totals.fixed_cost === 0 && vehicles.length > 0) {
    insights.push('No monthly fixed costs (EMI, insurance, driver salary) logged yet — add them in Fixed Costs for true net profit.');
  } else if (curMonth.is_current && totals.fixed_cost > 0) {
    insights.push(
      `Current month (${curMonth.label}) includes ${curMonth.elapsed_days} of ${curMonth.days_in_month} days of prorated fixed costs.`
    );
  }
  const overallMargin = totals.revenue > 0 ? (totals.net_profit / totals.revenue) * 100 : 0;
  if (totals.revenue > 0) {
    insights.push(
      overallMargin >= targetMarginPct
        ? `Fleet margin (${overallMargin.toFixed(1)}%) is beating your ${targetMarginPct}% target.`
        : `Fleet margin (${overallMargin.toFixed(1)}%) is below your ${targetMarginPct}% target.`
    );
  }

  return {
    target_margin_pct: targetMarginPct,
    fixed_cost_heads: FIXED_COST_HEADS,
    kpis: {
      total_revenue: Number(totals.revenue.toFixed(2)),
      total_cost: Number(totals.total_cost.toFixed(2)),
      running_cost: Number((totals.total_cost - totals.fixed_cost).toFixed(2)),
      fixed_cost: Number(totals.fixed_cost.toFixed(2)),
      net_profit: Number(totals.net_profit.toFixed(2)),
      total_km: Number(totals.km_run.toFixed(1)),
      profit_per_km: totals.km_run > 0 ? Number((totals.net_profit / totals.km_run).toFixed(2)) : 0,
      margin_pct: Number(overallMargin.toFixed(1)),
      last_month_label: lastMonth ? lastMonth.label : null,
      last_month_profit: lastMonth ? lastMonth.net_profit : 0,
      current_month_label: curMonth.label || null,
      current_month_profit: curMonth.net_profit || 0,
      current_month_days_elapsed: curMonth.elapsed_days || 0,
      current_month_days_total: curMonth.days_in_month || 0,
      best_vehicle: bestVehicle
        ? {
            vehicle_id: bestVehicle.vehicle_id,
            vehicle_number: bestVehicle.vehicle_number,
            net_profit: bestVehicle.net_profit,
            margin_pct: bestVehicle.margin_pct,
          }
        : null,
    },
    months: monthsSummary,
    vehicles: vehicleRows,
    cost_breakdown: costBreakdown,
    heatmap: {
      months: monthBuckets.map((m) => ({ key: m.key, label: m.label })),
      rows: heatmapRows,
    },
    insights: insights.slice(0, 5),
  };
}

async function getOnboardingStatus(organizationId) {
  if (!organizationId) {
    return { fixed_costs_count: 0, drivers_count: 0, parties_count: 0, trips_count: 0 };
  }
  const { rows } = await db.query(
    `SELECT
       (SELECT COUNT(*)::int FROM vehicle_fixed_costs WHERE organization_id = $1) AS fixed_costs_count,
       (SELECT COUNT(*)::int FROM drivers WHERE organization_id = $1) AS drivers_count,
       (SELECT COUNT(*)::int FROM ledger_parties WHERE org_id = $1) AS parties_count,
       (SELECT COUNT(*)::int FROM vehicle_trips WHERE organization_id = $1) AS trips_count`,
    [organizationId]
  );
  return rows[0] || { fixed_costs_count: 0, drivers_count: 0, parties_count: 0, trips_count: 0 };
}

module.exports = {
  getToolkitSettings,
  saveToolkitSettings,
  getToolkitLists,
  saveToolkitLists,
  listVehiclesSummary,
  upsertVehicleProfile,
  listDieselLogs,
  createDieselLog,
  deleteDieselLog,
  listServiceJobs,
  createServiceJob,
  deleteServiceJob,
  listDocuments,
  createDocument,
  deleteDocument,
  listTyres,
  createTyre,
  deleteTyre,
  listExpenditures,
  createExpenditure,
  deleteExpenditure,
  listRevenues,
  createRevenue,
  deleteRevenue,
  getVehiclePnL,
  getFleetCostDashboard,
  listTrips,
  createTrip,
  updateTrip,
  deleteTrip,
  listTripExpenses,
  createTripExpense,
  deleteTripExpense,
  getTripDashboard,
  listDispatchBookings,
  createDispatchBooking,
  updateDispatchBooking,
  deleteDispatchBooking,
  convertBookingToTrip,
  listTripMilestones,
  createTripMilestone,
  deleteTripMilestone,
  FIXED_COST_HEADS,
  listVehicleFixedCosts,
  createVehicleFixedCost,
  updateVehicleFixedCost,
  deleteVehicleFixedCost,
  getFleetProfitAnalytics,
  getOnboardingStatus,
};
