// ============================================================
// PARTY LEDGER & PAYMENTS MODEL (Add-on 04 • Transport Toolkit)
// Isolated SQL queries on API pool (never gpsPool)
// ============================================================

const db = require('../config/db');

const DEFAULT_SETTINGS = {
  company_name: 'Your Company',
  recent_window_days: 30,
  default_gst_pct: 5.0,
  custom_field_1_label: 'Custom Field 1',
  custom_field_2_label: 'Custom Field 2',
  receipt_modes: ['Bank transfer', 'UPI', 'Cheque', 'Cash'],
  cities: ['Ahmedabad', 'Bhopal', 'Dewas', 'Indore', 'Mumbai', 'Pithampur', 'Pune', 'Surat'],
};

function sanitizeStringList(list, fallback) {
  if (!Array.isArray(list)) return fallback;
  const cleaned = [...new Set(list.map((v) => String(v || '').trim()).filter(Boolean))];
  return cleaned.length > 0 ? cleaned.slice(0, 100) : fallback;
}

/**
 * Retrieve or initialize ledger settings and dropdown lists for an organization.
 */
async function getSettings(orgId) {
  const { rows } = await db.query(
    `SELECT id, org_id, company_name, recent_window_days, default_gst_pct,
            custom_field_1_label, custom_field_2_label, receipt_modes, cities,
            created_at, updated_at
     FROM ledger_settings
     WHERE org_id = $1
     LIMIT 1`,
    [orgId]
  );

  if (rows.length > 0) {
    return rows[0];
  }

  return {
    org_id: orgId,
    ...DEFAULT_SETTINGS,
  };
}

/**
 * Upsert ledger settings and dropdown lists for an organization.
 */
async function saveSettings(orgId, payload) {
  const current = await getSettings(orgId);
  const companyName = String(payload.company_name ?? current.company_name ?? DEFAULT_SETTINGS.company_name).trim() || DEFAULT_SETTINGS.company_name;
  const recentWindowDays = Math.min(365, Math.max(1, parseInt(payload.recent_window_days ?? current.recent_window_days ?? 30, 10) || 30));
  const defaultGstPct = Math.min(100, Math.max(0, Number(payload.default_gst_pct ?? current.default_gst_pct ?? 5)));
  const custom1 = String(payload.custom_field_1_label ?? current.custom_field_1_label ?? 'Custom Field 1').trim() || 'Custom Field 1';
  const custom2 = String(payload.custom_field_2_label ?? current.custom_field_2_label ?? 'Custom Field 2').trim() || 'Custom Field 2';
  const receiptModes = sanitizeStringList(payload.receipt_modes ?? current.receipt_modes, DEFAULT_SETTINGS.receipt_modes);
  const cities = sanitizeStringList(payload.cities ?? current.cities, DEFAULT_SETTINGS.cities);

  const { rows } = await db.query(
    `INSERT INTO ledger_settings (
       org_id, company_name, recent_window_days, default_gst_pct,
       custom_field_1_label, custom_field_2_label, receipt_modes, cities
     ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb)
     ON CONFLICT (org_id) DO UPDATE SET
       company_name = EXCLUDED.company_name,
       recent_window_days = EXCLUDED.recent_window_days,
       default_gst_pct = EXCLUDED.default_gst_pct,
       custom_field_1_label = EXCLUDED.custom_field_1_label,
       custom_field_2_label = EXCLUDED.custom_field_2_label,
       receipt_modes = EXCLUDED.receipt_modes,
       cities = EXCLUDED.cities,
       updated_at = NOW()
     RETURNING id, org_id, company_name, recent_window_days, default_gst_pct,
               custom_field_1_label, custom_field_2_label, receipt_modes, cities,
               created_at, updated_at`,
    [orgId, companyName, recentWindowDays, defaultGstPct, custom1, custom2, JSON.stringify(receiptModes), JSON.stringify(cities)]
  );

  return rows[0];
}

/**
 * List parties for an organization with computed billed, received+TDS, balance, ageing buckets, and status.
 */
async function listParties(orgId, { search = '', limit = 500, offset = 0 } = {}) {
  const safeLimit = Math.min(1000, Math.max(1, parseInt(limit, 10) || 500));
  const safeOffset = Math.max(0, parseInt(offset, 10) || 0);
  const params = [orgId];
  let searchClause = '';
  if (search && String(search).trim()) {
    params.push(`%${String(search).trim()}%`);
    searchClause = `AND (p.party_code ILIKE $${params.length} OR p.name ILIKE $${params.length} OR COALESCE(p.city, '') ILIKE $${params.length})`;
  }
  params.push(safeLimit, safeOffset);

  const { rows } = await db.query(
    `WITH bill_paid AS (
       SELECT b.id, b.party_id, b.bill_date, b.bill_total,
              GREATEST(0, b.bill_total - COALESCE(SUM(r.credited_amount), 0)) AS unpaid_amount,
              (CURRENT_DATE - b.bill_date) AS age_days
       FROM ledger_bills b
       LEFT JOIN ledger_receipts r ON r.bill_id = b.id
       WHERE b.org_id = $1
       GROUP BY b.id
     ),
     party_aggs AS (
       SELECT party_id,
              COALESCE(SUM(bill_total), 0) AS total_billed,
              COALESCE(SUM(CASE WHEN age_days <= 30 THEN unpaid_amount ELSE 0 END), 0) AS age_0_30,
              COALESCE(SUM(CASE WHEN age_days BETWEEN 31 AND 60 THEN unpaid_amount ELSE 0 END), 0) AS age_31_60,
              COALESCE(SUM(CASE WHEN age_days BETWEEN 61 AND 90 THEN unpaid_amount ELSE 0 END), 0) AS age_61_90,
              COALESCE(SUM(CASE WHEN age_days > 90 THEN unpaid_amount ELSE 0 END), 0) AS age_over_90
       FROM bill_paid
       GROUP BY party_id
     ),
     party_rcpt AS (
       SELECT party_id, COALESCE(SUM(credited_amount), 0) AS total_received_tds
       FROM ledger_receipts
       WHERE org_id = $1
       GROUP BY party_id
     )
     SELECT p.id, p.org_id, p.party_code, p.name, p.city, p.phone,
            p.credit_days, p.opening_balance, p.custom_field_1, p.custom_field_2,
            p.is_active, p.created_at, p.updated_at,
            COALESCE(pa.total_billed, 0) AS billed,
            COALESCE(pr.total_received_tds, 0) AS received_tds,
            (p.opening_balance + COALESCE(pa.total_billed, 0) - COALESCE(pr.total_received_tds, 0)) AS balance,
            COALESCE(pa.age_0_30, 0) AS age_0_30,
            COALESCE(pa.age_31_60, 0) AS age_31_60,
            COALESCE(pa.age_61_90, 0) AS age_61_90,
            COALESCE(pa.age_over_90, 0) AS age_over_90
     FROM ledger_parties p
     LEFT JOIN party_aggs pa ON pa.party_id = p.id
     LEFT JOIN party_rcpt pr ON pr.party_id = p.id
     WHERE p.org_id = $1 ${searchClause}
     ORDER BY balance DESC, p.party_code ASC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  return rows.map((row) => {
    const balance = Number(row.balance || 0);
    const oldBills = Number(row.age_31_60 || 0) + Number(row.age_61_90 || 0) + Number(row.age_over_90 || 0);
    let status = 'Clear';
    if (oldBills > 0) status = 'Old bills open';
    else if (balance > 0) status = 'To collect';
    return { ...row, status };
  });
}

async function getPartyById(orgId, id) {
  const { rows } = await db.query(
    `SELECT id, org_id, party_code, name, city, phone, credit_days, opening_balance,
            custom_field_1, custom_field_2, is_active, created_at, updated_at
     FROM ledger_parties
     WHERE org_id = $1 AND id = $2
     LIMIT 1`,
    [orgId, id]
  );
  return rows[0] || null;
}

async function createParty(orgId, userId, payload) {
  let partyCode = String(payload.party_code || '').trim();
  if (!partyCode) {
    const { rows: countRows } = await db.query(
      `SELECT COUNT(*)::int AS cnt FROM ledger_parties WHERE org_id = $1`,
      [orgId]
    );
    partyCode = `PT-${String((countRows[0]?.cnt || 0) + 1).padStart(2, '0')}`;
  }

  const { rows } = await db.query(
    `INSERT INTO ledger_parties (
       org_id, party_code, name, city, phone, credit_days, opening_balance,
       custom_field_1, custom_field_2, created_by
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING id, org_id, party_code, name, city, phone, credit_days, opening_balance,
               custom_field_1, custom_field_2, is_active, created_at, updated_at`,
    [
      orgId,
      partyCode,
      String(payload.name || '').trim(),
      payload.city ? String(payload.city).trim() : null,
      payload.phone ? String(payload.phone).trim() : null,
      Math.max(0, parseInt(payload.credit_days ?? 30, 10) || 0),
      Number(payload.opening_balance ?? 0),
      payload.custom_field_1 ? String(payload.custom_field_1).trim() : null,
      payload.custom_field_2 ? String(payload.custom_field_2).trim() : null,
      userId,
    ]
  );
  return rows[0];
}

async function updateParty(orgId, id, payload) {
  const existing = await getPartyById(orgId, id);
  if (!existing) return null;

  const { rows } = await db.query(
    `UPDATE ledger_parties
     SET party_code = $3,
         name = $4,
         city = $5,
         phone = $6,
         credit_days = $7,
         opening_balance = $8,
         custom_field_1 = $9,
         custom_field_2 = $10,
         is_active = $11,
         updated_at = NOW()
     WHERE org_id = $1 AND id = $2
     RETURNING id, org_id, party_code, name, city, phone, credit_days, opening_balance,
               custom_field_1, custom_field_2, is_active, created_at, updated_at`,
    [
      orgId,
      id,
      String(payload.party_code ?? existing.party_code).trim(),
      String(payload.name ?? existing.name).trim(),
      payload.city !== undefined ? (payload.city ? String(payload.city).trim() : null) : existing.city,
      payload.phone !== undefined ? (payload.phone ? String(payload.phone).trim() : null) : existing.phone,
      payload.credit_days !== undefined ? Math.max(0, parseInt(payload.credit_days, 10) || 0) : existing.credit_days,
      payload.opening_balance !== undefined ? Number(payload.opening_balance) : existing.opening_balance,
      payload.custom_field_1 !== undefined ? (payload.custom_field_1 ? String(payload.custom_field_1).trim() : null) : existing.custom_field_1,
      payload.custom_field_2 !== undefined ? (payload.custom_field_2 ? String(payload.custom_field_2).trim() : null) : existing.custom_field_2,
      payload.is_active !== undefined ? Boolean(payload.is_active) : existing.is_active,
    ]
  );
  return rows[0] || null;
}

async function deleteParty(orgId, id) {
  const { rows } = await db.query(
    `DELETE FROM ledger_parties WHERE org_id = $1 AND id = $2
     RETURNING id, org_id, party_code, name`,
    [orgId, id]
  );
  return rows[0] || null;
}

/**
 * List bills for an organization with computed received_tds, balance, age_days, and status.
 */
async function listBills(orgId, { partyId = null, status = '', search = '', limit = 500, offset = 0 } = {}) {
  const safeLimit = Math.min(1000, Math.max(1, parseInt(limit, 10) || 500));
  const safeOffset = Math.max(0, parseInt(offset, 10) || 0);
  const params = [orgId];
  const conditions = ['b.org_id = $1'];

  if (partyId) {
    params.push(partyId);
    conditions.push(`b.party_id = $${params.length}`);
  }
  if (search && String(search).trim()) {
    params.push(`%${String(search).trim()}%`);
    conditions.push(`(b.bill_no ILIKE $${params.length} OR p.name ILIKE $${params.length} OR p.party_code ILIKE $${params.length} OR COALESCE(b.trips_lr, '') ILIKE $${params.length})`);
  }

  params.push(safeLimit, safeOffset);

  const { rows } = await db.query(
    `SELECT b.id, b.org_id, b.party_id, p.party_code, p.name AS party_name, p.credit_days,
            b.bill_no, b.bill_date, b.trips_lr, b.freight_amount, b.other_amount,
            b.gst_pct, b.bill_total, b.due_date, b.notes, b.created_at, b.updated_at,
            COALESCE(SUM(r.credited_amount), 0) AS received_tds,
            GREATEST(0, b.bill_total - COALESCE(SUM(r.credited_amount), 0)) AS balance,
            (CURRENT_DATE - b.bill_date)::int AS age_days,
            (b.due_date - CURRENT_DATE)::int AS days_until_due
     FROM ledger_bills b
     JOIN ledger_parties p ON p.id = b.party_id
     LEFT JOIN ledger_receipts r ON r.bill_id = b.id
     WHERE ${conditions.join(' AND ')}
     GROUP BY b.id, p.id
     ORDER BY b.bill_date DESC, b.bill_no DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );

  const enriched = rows.map((row) => {
    const balance = Number(row.balance || 0);
    const receivedTds = Number(row.received_tds || 0);
    const daysLeft = Number(row.days_until_due ?? 0);
    let billStatus = 'Paid';
    if (balance > 0) {
      if (daysLeft < 0) billStatus = 'Due date passed';
      else if (daysLeft === 0) billStatus = 'Due today';
      else if (receivedTds > 0) billStatus = `Part paid, ${daysLeft} days left`;
      else billStatus = `Due in ${daysLeft} days`;
    }
    return { ...row, status: billStatus };
  });

  if (status === 'unpaid') return enriched.filter((b) => Number(b.balance) > 0);
  if (status === 'overdue') return enriched.filter((b) => b.status === 'Due date passed');
  if (status === 'paid') return enriched.filter((b) => Number(b.balance) <= 0);
  return enriched;
}

async function getBillById(orgId, id) {
  const { rows } = await db.query(
    `SELECT id, org_id, party_id, bill_no, bill_date, trips_lr, freight_amount,
            other_amount, gst_pct, bill_total, due_date, notes, created_at, updated_at
     FROM ledger_bills
     WHERE org_id = $1 AND id = $2
     LIMIT 1`,
    [orgId, id]
  );
  return rows[0] || null;
}

async function createBill(orgId, userId, payload) {
  const party = await getPartyById(orgId, payload.party_id);
  if (!party) {
    const err = new Error('Selected party not found in your organization');
    err.status = 404;
    throw err;
  }

  let billNo = String(payload.bill_no || '').trim();
  if (!billNo) {
    const { rows: countRows } = await db.query(
      `SELECT COUNT(*)::int AS cnt FROM ledger_bills WHERE org_id = $1`,
      [orgId]
    );
    billNo = `FB-${String(201 + (countRows[0]?.cnt || 0)).padStart(4, '0')}`;
  }

  const freight = Math.max(0, Number(payload.freight_amount || 0));
  const other = Math.max(0, Number(payload.other_amount || 0));
  const gstPct = Math.min(100, Math.max(0, Number(payload.gst_pct ?? 5)));
  const billTotal = Number(((freight + other) * (1 + gstPct / 100)).toFixed(2));
  const billDate = payload.bill_date;

  const { rows } = await db.query(
    `INSERT INTO ledger_bills (
       org_id, party_id, bill_no, bill_date, trips_lr, freight_amount,
       other_amount, gst_pct, bill_total, due_date, notes, created_by
     ) VALUES (
       $1, $2, $3, $4::date, $5, $6, $7, $8, $9,
       ($4::date + ($10::int * INTERVAL '1 day'))::date, $11, $12
     )
     RETURNING id, org_id, party_id, bill_no, bill_date, trips_lr, freight_amount,
               other_amount, gst_pct, bill_total, due_date, notes, created_at, updated_at`,
    [
      orgId,
      party.id,
      billNo,
      billDate,
      payload.trips_lr ? String(payload.trips_lr).trim() : null,
      freight,
      other,
      gstPct,
      billTotal,
      party.credit_days || 30,
      payload.notes ? String(payload.notes).trim() : null,
      userId,
    ]
  );
  return rows[0];
}

async function updateBill(orgId, id, payload) {
  const existing = await getBillById(orgId, id);
  if (!existing) return null;

  const partyId = payload.party_id || existing.party_id;
  const party = await getPartyById(orgId, partyId);
  if (!party) {
    const err = new Error('Selected party not found in your organization');
    err.status = 404;
    throw err;
  }

  const freight = payload.freight_amount !== undefined ? Math.max(0, Number(payload.freight_amount)) : Number(existing.freight_amount);
  const other = payload.other_amount !== undefined ? Math.max(0, Number(payload.other_amount)) : Number(existing.other_amount);
  const gstPct = payload.gst_pct !== undefined ? Math.min(100, Math.max(0, Number(payload.gst_pct))) : Number(existing.gst_pct);
  const billTotal = Number(((freight + other) * (1 + gstPct / 100)).toFixed(2));
  const billDate = payload.bill_date || existing.bill_date;

  const { rows } = await db.query(
    `UPDATE ledger_bills
     SET party_id = $3,
         bill_no = $4,
         bill_date = $5::date,
         trips_lr = $6,
         freight_amount = $7,
         other_amount = $8,
         gst_pct = $9,
         bill_total = $10,
         due_date = ($5::date + ($11::int * INTERVAL '1 day'))::date,
         notes = $12,
         updated_at = NOW()
     WHERE org_id = $1 AND id = $2
     RETURNING id, org_id, party_id, bill_no, bill_date, trips_lr, freight_amount,
               other_amount, gst_pct, bill_total, due_date, notes, created_at, updated_at`,
    [
      orgId,
      id,
      party.id,
      String(payload.bill_no ?? existing.bill_no).trim(),
      billDate,
      payload.trips_lr !== undefined ? (payload.trips_lr ? String(payload.trips_lr).trim() : null) : existing.trips_lr,
      freight,
      other,
      gstPct,
      billTotal,
      party.credit_days || 30,
      payload.notes !== undefined ? (payload.notes ? String(payload.notes).trim() : null) : existing.notes,
    ]
  );
  return rows[0] || null;
}

async function deleteBill(orgId, id) {
  const { rows } = await db.query(
    `DELETE FROM ledger_bills WHERE org_id = $1 AND id = $2
     RETURNING id, org_id, bill_no, party_id`,
    [orgId, id]
  );
  return rows[0] || null;
}

/**
 * List receipts for an organization.
 */
async function listReceipts(orgId, { partyId = null, billId = null, mode = '', limit = 500, offset = 0 } = {}) {
  const safeLimit = Math.min(1000, Math.max(1, parseInt(limit, 10) || 500));
  const safeOffset = Math.max(0, parseInt(offset, 10) || 0);
  const params = [orgId];
  const conditions = ['r.org_id = $1'];

  if (partyId) {
    params.push(partyId);
    conditions.push(`r.party_id = $${params.length}`);
  }
  if (billId) {
    params.push(billId);
    conditions.push(`r.bill_id = $${params.length}`);
  }
  if (mode && String(mode).trim()) {
    params.push(String(mode).trim());
    conditions.push(`r.mode = $${params.length}`);
  }
  params.push(safeLimit, safeOffset);

  const { rows } = await db.query(
    `SELECT r.id, r.org_id, r.bill_id, b.bill_no, r.party_id, p.party_code, p.name AS party_name,
            r.receipt_date, r.received_amount, r.tds_cut, r.credited_amount,
            r.mode, r.reference, r.notes, r.created_at, r.updated_at
     FROM ledger_receipts r
     JOIN ledger_bills b ON b.id = r.bill_id
     JOIN ledger_parties p ON p.id = r.party_id
     WHERE ${conditions.join(' AND ')}
     ORDER BY r.receipt_date DESC, r.created_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );
  return rows;
}

async function getReceiptById(orgId, id) {
  const { rows } = await db.query(
    `SELECT id, org_id, bill_id, party_id, receipt_date, received_amount, tds_cut,
            credited_amount, mode, reference, notes, created_at, updated_at
     FROM ledger_receipts
     WHERE org_id = $1 AND id = $2
     LIMIT 1`,
    [orgId, id]
  );
  return rows[0] || null;
}

async function createReceipt(orgId, userId, payload) {
  const bill = await getBillById(orgId, payload.bill_id);
  if (!bill) {
    const err = new Error('Selected bill not found in your organization');
    err.status = 404;
    throw err;
  }

  const received = Math.max(0, Number(payload.received_amount || 0));
  const tdsCut = Math.max(0, Number(payload.tds_cut || 0));
  const credited = Number((received + tdsCut).toFixed(2));

  const { rows } = await db.query(
    `INSERT INTO ledger_receipts (
       org_id, bill_id, party_id, receipt_date, received_amount, tds_cut,
       credited_amount, mode, reference, notes, created_by
     ) VALUES ($1, $2, $3, $4::date, $5, $6, $7, $8, $9, $10, $11)
     RETURNING id, org_id, bill_id, party_id, receipt_date, received_amount, tds_cut,
               credited_amount, mode, reference, notes, created_at, updated_at`,
    [
      orgId,
      bill.id,
      bill.party_id,
      payload.receipt_date,
      received,
      tdsCut,
      credited,
      String(payload.mode || 'Bank transfer').trim(),
      payload.reference ? String(payload.reference).trim() : null,
      payload.notes ? String(payload.notes).trim() : null,
      userId,
    ]
  );
  return rows[0];
}

async function updateReceipt(orgId, id, payload) {
  const existing = await getReceiptById(orgId, id);
  if (!existing) return null;

  const billId = payload.bill_id || existing.bill_id;
  const bill = await getBillById(orgId, billId);
  if (!bill) {
    const err = new Error('Selected bill not found in your organization');
    err.status = 404;
    throw err;
  }

  const received = payload.received_amount !== undefined ? Math.max(0, Number(payload.received_amount)) : Number(existing.received_amount);
  const tdsCut = payload.tds_cut !== undefined ? Math.max(0, Number(payload.tds_cut)) : Number(existing.tds_cut);
  const credited = Number((received + tdsCut).toFixed(2));

  const { rows } = await db.query(
    `UPDATE ledger_receipts
     SET bill_id = $3,
         party_id = $4,
         receipt_date = $5::date,
         received_amount = $6,
         tds_cut = $7,
         credited_amount = $8,
         mode = $9,
         reference = $10,
         notes = $11,
         updated_at = NOW()
     WHERE org_id = $1 AND id = $2
     RETURNING id, org_id, bill_id, party_id, receipt_date, received_amount, tds_cut,
               credited_amount, mode, reference, notes, created_at, updated_at`,
    [
      orgId,
      id,
      bill.id,
      bill.party_id,
      payload.receipt_date || existing.receipt_date,
      received,
      tdsCut,
      credited,
      String(payload.mode ?? existing.mode).trim(),
      payload.reference !== undefined ? (payload.reference ? String(payload.reference).trim() : null) : existing.reference,
      payload.notes !== undefined ? (payload.notes ? String(payload.notes).trim() : null) : existing.notes,
    ]
  );
  return rows[0] || null;
}

async function deleteReceipt(orgId, id) {
  const { rows } = await db.query(
    `DELETE FROM ledger_receipts WHERE org_id = $1 AND id = $2
     RETURNING id, org_id, bill_id, party_id`,
    [orgId, id]
  );
  return rows[0] || null;
}

/**
 * Compute executive dashboard KPIs, 6-month chart, ageing breakdown, mode breakdown, and insights.
 */
async function getDashboard(orgId) {
  const settings = await getSettings(orgId);
  const recentDays = settings.recent_window_days || 30;
  const parties = await listParties(orgId, { limit: 500 });

  const { rows: billStatsRows } = await db.query(
    `WITH bill_bal AS (
       SELECT b.id, b.bill_date, b.due_date, b.freight_amount, b.other_amount, b.bill_total,
              GREATEST(0, b.bill_total - COALESCE(SUM(r.credited_amount), 0)) AS unpaid
       FROM ledger_bills b
       LEFT JOIN ledger_receipts r ON r.bill_id = b.id
       WHERE b.org_id = $1
       GROUP BY b.id
     )
     SELECT
       COALESCE(SUM(bill_total), 0) AS total_billed,
       COUNT(*)::int AS total_bills_count,
       COALESCE(SUM(bill_total - (freight_amount + other_amount)), 0) AS total_gst,
       COALESCE(SUM(CASE WHEN bill_date >= CURRENT_DATE - ($2::int * INTERVAL '1 day') THEN bill_total ELSE 0 END), 0) AS recent_billed,
       COUNT(CASE WHEN bill_date >= CURRENT_DATE - ($2::int * INTERVAL '1 day') THEN 1 END)::int AS recent_bills_count,
       COALESCE(SUM(unpaid), 0) AS unpaid_bills_total,
       COUNT(CASE WHEN unpaid > 0 THEN 1 END)::int AS unpaid_bills_count,
       COALESCE(SUM(CASE WHEN unpaid > 0 AND due_date BETWEEN CURRENT_DATE AND CURRENT_DATE + INTERVAL '7 days' THEN unpaid ELSE 0 END), 0) AS due_in_7_days,
       COALESCE(SUM(CASE WHEN unpaid > 0 AND (CURRENT_DATE - bill_date) > 30 THEN unpaid ELSE 0 END), 0) AS over_30_days
     FROM bill_bal`,
    [orgId, recentDays]
  );

  const { rows: receiptStatsRows } = await db.query(
    `SELECT
       COALESCE(SUM(credited_amount), 0) AS total_received_tds,
       COALESCE(SUM(received_amount), 0) AS total_received_cash,
       COALESCE(SUM(tds_cut), 0) AS total_tds_cut,
       COUNT(*)::int AS total_receipts_count,
       COALESCE(SUM(CASE WHEN receipt_date >= CURRENT_DATE - ($2::int * INTERVAL '1 day') THEN credited_amount ELSE 0 END), 0) AS recent_received,
       COUNT(CASE WHEN receipt_date >= CURRENT_DATE - ($2::int * INTERVAL '1 day') THEN 1 END)::int AS recent_receipts_count
     FROM ledger_receipts
     WHERE org_id = $1`,
    [orgId, recentDays]
  );

  const { rows: monthlyRows } = await db.query(
    `WITH months AS (
       SELECT DATE_TRUNC('month', CURRENT_DATE) - (n * INTERVAL '1 month') AS m_start
       FROM generate_series(5, 0, -1) AS n
     ),
     m_bills AS (
       SELECT DATE_TRUNC('month', bill_date) AS m, COALESCE(SUM(bill_total), 0) AS billed
       FROM ledger_bills WHERE org_id = $1 GROUP BY 1
     ),
     m_rcpts AS (
       SELECT DATE_TRUNC('month', receipt_date) AS m, COALESCE(SUM(credited_amount), 0) AS received
       FROM ledger_receipts WHERE org_id = $1 GROUP BY 1
     )
     SELECT TO_CHAR(months.m_start, 'Mon-YY') AS month_label,
            COALESCE(mb.billed, 0) AS billed,
            COALESCE(mr.received, 0) AS received
     FROM months
     LEFT JOIN m_bills mb ON mb.m = months.m_start
     LEFT JOIN m_rcpts mr ON mr.m = months.m_start
     ORDER BY months.m_start ASC`,
    [orgId]
  );

  const { rows: modeRows } = await db.query(
    `SELECT mode, COUNT(*)::int AS count, COALESCE(SUM(credited_amount), 0) AS total
     FROM ledger_receipts
     WHERE org_id = $1
     GROUP BY mode
     ORDER BY total DESC`,
    [orgId]
  );

  const bs = billStatsRows[0] || {};
  const rs = receiptStatsRows[0] || {};

  const openingTotal = parties.reduce((acc, p) => acc + Number(p.opening_balance || 0), 0);
  const age0_30 = parties.reduce((acc, p) => acc + Number(p.age_0_30 || 0), 0);
  const age31_60 = parties.reduce((acc, p) => acc + Number(p.age_31_60 || 0), 0);
  const age61_90 = parties.reduce((acc, p) => acc + Number(p.age_61_90 || 0), 0);
  const ageOver90 = parties.reduce((acc, p) => acc + Number(p.age_over_90 || 0), 0);
  const totalOutstanding = parties.reduce((acc, p) => acc + Number(p.balance || 0), 0);

  const biggestBalances = parties
    .filter((p) => Number(p.balance) > 0)
    .sort((a, b) => Number(b.balance) - Number(a.balance))
    .slice(0, 8)
    .map((p) => ({
      id: p.id,
      party_code: p.party_code,
      name: p.name,
      balance: Number(p.balance),
    }));

  const outstandingByAge = [
    { bucket: 'Opening balances', amount: openingTotal },
    { bucket: '0-30 days', amount: age0_30 },
    { bucket: '31-60 days', amount: age31_60 },
    { bucket: '61-90 days', amount: age61_90 },
    { bucket: 'Over 90 days', amount: ageOver90 },
  ];

  const insights = [];
  if (biggestBalances.length > 0) {
    insights.push(`Top receivable: ${biggestBalances[0].name} (${biggestBalances[0].party_code}) owes ₹${Math.round(biggestBalances[0].balance).toLocaleString('en-IN')}.`);
  }
  if (Number(bs.due_in_7_days || 0) > 0) {
    insights.push(`₹${Math.round(Number(bs.due_in_7_days)).toLocaleString('en-IN')} is due within the next 7 days.`);
  }
  if (Number(bs.over_30_days || 0) > 0) {
    insights.push(`₹${Math.round(Number(bs.over_30_days)).toLocaleString('en-IN')} in unpaid bills is over 30 days old.`);
  }
  if (Number(rs.total_tds_cut || 0) > 0) {
    insights.push(`Total TDS deducted across all receipts: ₹${Math.round(Number(rs.total_tds_cut)).toLocaleString('en-IN')}.`);
  }

  return {
    settings,
    kpis: {
      billed: Number(bs.total_billed || 0),
      received: Number(rs.total_received_tds || 0),
      outstanding: totalOutstanding,
      due_in_7_days: Number(bs.due_in_7_days || 0),
      over_30_days: Number(bs.over_30_days || 0),
      tds_cut: Number(rs.total_tds_cut || 0),
      party_count: parties.length,
      recent_billed: Number(bs.recent_billed || 0),
      recent_bills_count: bs.recent_bills_count || 0,
      unpaid_bills_total: Number(bs.unpaid_bills_total || 0),
      unpaid_bills_count: bs.unpaid_bills_count || 0,
      total_gst: Number(bs.total_gst || 0),
      total_bills_count: bs.total_bills_count || 0,
      recent_received: Number(rs.recent_received || 0),
      recent_receipts_count: rs.recent_receipts_count || 0,
      total_receipts_count: rs.total_receipts_count || 0,
    },
    billed_vs_received: monthlyRows,
    biggest_balances: biggestBalances,
    outstanding_by_age: outstandingByAge,
    received_by_mode: modeRows,
    party_ageing_heatmap: parties.slice(0, 20),
    insights,
  };
}

module.exports = {
  getSettings,
  saveSettings,
  listParties,
  getPartyById,
  createParty,
  updateParty,
  deleteParty,
  listBills,
  getBillById,
  createBill,
  updateBill,
  deleteBill,
  listReceipts,
  getReceiptById,
  createReceipt,
  updateReceipt,
  deleteReceipt,
  getDashboard,
};
