// ============================================================
// DRIVER MANAGEMENT KIT MODEL (Add-on 03)
// Isolated SQL queries for drivers, attendance, advances, and salaries
// ============================================================

const db = require('../config/db');
const { getToolkitSettings } = require('./vehicleComplianceModel');

// ── Drivers Master ────────────────────────────────────────────
async function listDrivers({ organizationId }) {
  const settings = await getToolkitSettings(organizationId);
  const dueWindow = Number(settings.papers_due_within_days || 30);

  const params = [dueWindow];
  const where = [];
  if (organizationId) {
    params.push(organizationId);
    where.push(`d.organization_id = $${params.length}`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const { rows } = await db.query(
    `WITH month_att AS (
       SELECT driver_id,
              COUNT(*) FILTER (WHERE status = 'On trip')::int AS trip_days_this_month,
              COALESCE(SUM(bhatta_amount), 0) AS bhatta_this_month
       FROM driver_attendance
       WHERE date_trunc('month', attendance_date) = date_trunc('month', CURRENT_DATE)
       GROUP BY driver_id
     ),
     today_att AS (
       SELECT DISTINCT ON (driver_id) driver_id, status AS today_status
       FROM driver_attendance
       WHERE attendance_date = CURRENT_DATE
       ORDER BY driver_id, id DESC
     ),
     adv_bal AS (
       SELECT driver_id,
              COALESCE(SUM(CASE WHEN entry_type = 'Advance given' THEN amount ELSE -amount END), 0) AS advance_balance
       FROM driver_advances
       GROUP BY driver_id
     )
     SELECT d.id, d.organization_id, d.driver_code, d.name, d.role, d.phone,
            d.licence_no, d.licence_valid_till, d.joined_on,
            d.monthly_salary, d.bhatta_per_day, d.vehicle_id,
            COALESCE(NULLIF(v.plate, ''), v.name, '') AS vehicle_number,
            d.custom_field_1, d.custom_field_2, d.is_active,
            COALESCE(ma.trip_days_this_month, 0) AS trip_days_this_month,
            COALESCE(ma.bhatta_this_month, 0) AS bhatta_this_month,
            COALESCE(ta.today_status, 'Not marked') AS today_status,
            COALESCE(ab.advance_balance, 0) AS advance_balance,
            CASE
              WHEN d.licence_valid_till IS NULL THEN NULL
              ELSE (d.licence_valid_till - CURRENT_DATE)::int
            END AS days_to_expiry,
            CASE
              WHEN d.licence_valid_till IS NULL THEN 'unknown'
              WHEN d.licence_valid_till < CURRENT_DATE THEN 'expired'
              WHEN d.licence_valid_till <= CURRENT_DATE + ($1 || ' days')::interval THEN 'expiring_soon'
              ELSE 'active'
            END AS licence_status
     FROM drivers d
     LEFT JOIN vehicles v ON v.id = d.vehicle_id
     LEFT JOIN month_att ma ON ma.driver_id = d.id
     LEFT JOIN today_att ta ON ta.driver_id = d.id
     LEFT JOIN adv_bal ab ON ab.driver_id = d.id
     ${whereSql}
     ORDER BY d.is_active DESC, d.driver_code ASC, d.id ASC`,
    params
  );
  return rows;
}

async function createDriver(data) {
  let code = (data.driver_code || '').trim();
  if (!code) {
    const { rows: seqRows } = await db.query(
      `SELECT COUNT(*)::int AS cnt FROM drivers WHERE organization_id = $1`,
      [data.organization_id]
    );
    const nextNum = Number(seqRows[0]?.cnt || 0) + 1;
    code = `DRV-${String(nextNum).padStart(2, '0')}`;
  }

  const { rows } = await db.query(
    `INSERT INTO drivers
      (organization_id, driver_code, name, role, phone, licence_no, licence_valid_till,
       joined_on, monthly_salary, bhatta_per_day, vehicle_id, custom_field_1, custom_field_2,
       is_active, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
     RETURNING *`,
    [
      data.organization_id,
      code,
      String(data.name).trim(),
      data.role || 'Driver',
      data.phone || null,
      data.licence_no || null,
      data.licence_valid_till || null,
      data.joined_on || null,
      Number(data.monthly_salary || 0),
      Number(data.bhatta_per_day || 0),
      data.vehicle_id || null,
      data.custom_field_1 || null,
      data.custom_field_2 || null,
      data.is_active !== false,
      data.created_by || null,
    ]
  );
  return rows[0];
}

async function updateDriver(id, organizationId, data) {
  const params = [id];
  const orgSql = organizationId ? `AND organization_id = $2` : '';
  if (organizationId) params.push(organizationId);

  const fields = [];
  const allowed = [
    ['driver_code', (v) => String(v).trim()],
    ['name', (v) => String(v).trim()],
    ['role', (v) => v || 'Driver'],
    ['phone', (v) => v || null],
    ['licence_no', (v) => v || null],
    ['licence_valid_till', (v) => v || null],
    ['joined_on', (v) => v || null],
    ['monthly_salary', (v) => Number(v || 0)],
    ['bhatta_per_day', (v) => Number(v || 0)],
    ['vehicle_id', (v) => v || null],
    ['custom_field_1', (v) => v || null],
    ['custom_field_2', (v) => v || null],
    ['is_active', (v) => Boolean(v)],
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
    `UPDATE drivers SET ${fields.join(', ')}
     WHERE id = $1 ${orgSql}
     RETURNING *`,
    params
  );
  return rows[0] || null;
}

async function deleteDriver(id, organizationId) {
  const params = [id];
  const orgSql = organizationId ? 'AND organization_id = $2' : '';
  if (organizationId) params.push(organizationId);
  const { rowCount } = await db.query(`DELETE FROM drivers WHERE id = $1 ${orgSql}`, params);
  return rowCount > 0;
}

// ── Attendance & Bhatta Log ───────────────────────────────────
async function listAttendance({ organizationId, driverId, fromDate, toDate }) {
  const params = [];
  const where = [];
  if (organizationId) {
    params.push(organizationId);
    where.push(`a.organization_id = $${params.length}`);
  }
  if (driverId) {
    params.push(driverId);
    where.push(`a.driver_id = $${params.length}`);
  }
  if (fromDate) {
    params.push(fromDate);
    where.push(`a.attendance_date >= $${params.length}`);
  }
  if (toDate) {
    params.push(toDate);
    where.push(`a.attendance_date <= $${params.length}`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const { rows } = await db.query(
    `SELECT a.id, a.organization_id, a.driver_id, d.driver_code, d.name AS driver_name,
            d.role AS driver_role, a.attendance_date, a.status, a.vehicle_id,
            COALESCE(NULLIF(v.plate, ''), v.name, '') AS vehicle_number,
            a.route_work, a.bhatta_amount, a.note, a.created_at
     FROM driver_attendance a
     JOIN drivers d ON d.id = a.driver_id
     LEFT JOIN vehicles v ON v.id = a.vehicle_id
     ${whereSql}
     ORDER BY a.attendance_date DESC, a.id DESC
     LIMIT 300`,
    params
  );
  return rows;
}

async function upsertAttendance(data) {
  const { rows: drvRows } = await db.query(
    `SELECT id, organization_id, bhatta_per_day, vehicle_id FROM drivers WHERE id = $1`,
    [data.driver_id]
  );
  const drv = drvRows[0];
  if (!drv) throw new Error('Driver not found');

  const status = data.status || 'On trip';
  let bhatta = data.bhatta_amount !== undefined && data.bhatta_amount !== '' && data.bhatta_amount !== null
    ? Number(data.bhatta_amount)
    : (status === 'On trip' ? Number(drv.bhatta_per_day || 0) : 0);

  const vehicleId = data.vehicle_id || drv.vehicle_id || null;

  const { rows } = await db.query(
    `INSERT INTO driver_attendance
      (organization_id, driver_id, attendance_date, status, vehicle_id, route_work, bhatta_amount, note, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT (driver_id, attendance_date) DO UPDATE SET
       status = EXCLUDED.status,
       vehicle_id = EXCLUDED.vehicle_id,
       route_work = EXCLUDED.route_work,
       bhatta_amount = EXCLUDED.bhatta_amount,
       note = EXCLUDED.note,
       updated_at = now()
     RETURNING *`,
    [
      data.organization_id || drv.organization_id,
      data.driver_id,
      data.attendance_date,
      status,
      vehicleId,
      data.route_work || null,
      bhatta,
      data.note || null,
      data.created_by || null,
    ]
  );
  return rows[0];
}

async function deleteAttendance(id, organizationId) {
  const params = [id];
  const orgSql = organizationId ? 'AND organization_id = $2' : '';
  if (organizationId) params.push(organizationId);
  const { rowCount } = await db.query(`DELETE FROM driver_attendance WHERE id = $1 ${orgSql}`, params);
  return rowCount > 0;
}

// ── Advances & Recovery Ledger ────────────────────────────────
async function listAdvances({ organizationId, driverId, fromDate, toDate }) {
  const params = [];
  const where = [];
  if (organizationId) {
    params.push(organizationId);
    where.push(`adv.organization_id = $${params.length}`);
  }
  if (driverId) {
    params.push(driverId);
    where.push(`adv.driver_id = $${params.length}`);
  }
  if (fromDate) {
    params.push(fromDate);
    where.push(`adv.entry_date >= $${params.length}`);
  }
  if (toDate) {
    params.push(toDate);
    where.push(`adv.entry_date <= $${params.length}`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const { rows } = await db.query(
    `SELECT adv.id, adv.organization_id, adv.driver_id, d.driver_code, d.name AS driver_name,
            adv.entry_date, adv.entry_type, adv.amount, adv.payment_mode, adv.note, adv.salary_id,
            SUM(CASE WHEN adv.entry_type = 'Advance given' THEN adv.amount ELSE -adv.amount END)
              OVER (PARTITION BY adv.driver_id ORDER BY adv.entry_date ASC, adv.id ASC) AS running_balance,
            adv.created_at
     FROM driver_advances adv
     JOIN drivers d ON d.id = adv.driver_id
     ${whereSql}
     ORDER BY adv.entry_date DESC, adv.id DESC
     LIMIT 300`,
    params
  );
  return rows;
}

async function createAdvance(data) {
  const { rows: drvRows } = await db.query(`SELECT organization_id FROM drivers WHERE id = $1`, [data.driver_id]);
  if (!drvRows[0]) throw new Error('Driver not found');

  const { rows } = await db.query(
    `INSERT INTO driver_advances
      (organization_id, driver_id, entry_date, entry_type, amount, payment_mode, note, salary_id, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     RETURNING *`,
    [
      data.organization_id || drvRows[0].organization_id,
      data.driver_id,
      data.entry_date,
      data.entry_type,
      Number(data.amount || 0),
      data.payment_mode || 'Cash',
      data.note || null,
      data.salary_id || null,
      data.created_by || null,
    ]
  );
  return rows[0];
}

async function deleteAdvance(id, organizationId) {
  const params = [id];
  const orgSql = organizationId ? 'AND organization_id = $2' : '';
  if (organizationId) params.push(organizationId);
  const { rowCount } = await db.query(`DELETE FROM driver_advances WHERE id = $1 ${orgSql}`, params);
  return rowCount > 0;
}

// ── Monthly Salary & Payroll ──────────────────────────────────
async function listSalaries({ organizationId, salaryMonth }) {
  const month = salaryMonth || new Date().toISOString().slice(0, 7);
  const params = [month];
  const where = [];
  if (organizationId) {
    params.push(organizationId);
    where.push(`d.organization_id = $${params.length}`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const { rows } = await db.query(
    `WITH month_stats AS (
       SELECT driver_id,
              COUNT(*) FILTER (WHERE status = 'On trip')::int AS att_trip_days,
              COUNT(*) FILTER (WHERE status = 'Absent')::int AS att_absent_days,
              COALESCE(SUM(bhatta_amount), 0) AS att_bhatta_total
       FROM driver_attendance
       WHERE to_char(attendance_date, 'YYYY-MM') = $1
       GROUP BY driver_id
     ),
     adv_bal AS (
       SELECT driver_id,
              COALESCE(SUM(CASE WHEN entry_type = 'Advance given' THEN amount ELSE -amount END), 0) AS advance_balance
       FROM driver_advances
       GROUP BY driver_id
     )
     SELECT d.id AS driver_id, d.driver_code, d.name AS driver_name, d.role,
            d.monthly_salary AS default_salary, d.bhatta_per_day,
            $1::text AS salary_month,
            s.id AS salary_id,
            COALESCE(s.base_salary, d.monthly_salary, 0) AS base_salary,
            COALESCE(s.absent_days, ms.att_absent_days, 0) AS absent_days,
            COALESCE(s.absent_deduction, ROUND((COALESCE(d.monthly_salary, 0) / 30.0) * COALESCE(ms.att_absent_days, 0), 2)) AS absent_deduction,
            COALESCE(s.trip_days, ms.att_trip_days, 0) AS trip_days,
            COALESCE(s.bhatta_total, ms.att_bhatta_total, 0) AS bhatta_total,
            COALESCE(s.incentive, 0) AS incentive,
            COALESCE(s.advance_cut, 0) AS advance_cut,
            COALESCE(
              s.net_pay,
              ROUND(
                COALESCE(d.monthly_salary, 0)
                - ((COALESCE(d.monthly_salary, 0) / 30.0) * COALESCE(ms.att_absent_days, 0))
                + COALESCE(ms.att_bhatta_total, 0),
                2
              )
            ) AS net_pay,
            COALESCE(s.status, 'To pay') AS status,
            s.paid_date, s.payment_mode, s.note,
            COALESCE(ab.advance_balance, 0) AS current_advance_balance
     FROM drivers d
     LEFT JOIN driver_salaries s ON s.driver_id = d.id AND s.salary_month = $1
     LEFT JOIN month_stats ms ON ms.driver_id = d.id
     LEFT JOIN adv_bal ab ON ab.driver_id = d.id
     ${whereSql}
     ORDER BY d.is_active DESC, d.driver_code ASC, d.id ASC`,
    params
  );
  return rows;
}

async function saveSalary(data) {
  const { rows: drvRows } = await db.query(
    `SELECT id, organization_id, monthly_salary FROM drivers WHERE id = $1`,
    [data.driver_id]
  );
  const drv = drvRows[0];
  if (!drv) throw new Error('Driver not found');

  const baseSalary = Number(data.base_salary ?? drv.monthly_salary ?? 0);
  const absentDays = Number(data.absent_days ?? 0);
  const absentDeduction = Math.round(((baseSalary / 30.0) * absentDays) * 100) / 100;
  const tripDays = Number(data.trip_days ?? 0);
  const bhattaTotal = Number(data.bhatta_total ?? 0);
  const incentive = Number(data.incentive ?? 0);
  const advanceCut = Number(data.advance_cut ?? 0);
  const netPay = Math.round((baseSalary - absentDeduction + bhattaTotal + incentive - advanceCut) * 100) / 100;
  const status = data.status || 'To pay';

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `INSERT INTO driver_salaries
        (organization_id, driver_id, salary_month, base_salary, absent_days, absent_deduction,
         trip_days, bhatta_total, incentive, advance_cut, net_pay, status, paid_date, payment_mode, note, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
       ON CONFLICT (driver_id, salary_month) DO UPDATE SET
         base_salary = EXCLUDED.base_salary,
         absent_days = EXCLUDED.absent_days,
         absent_deduction = EXCLUDED.absent_deduction,
         trip_days = EXCLUDED.trip_days,
         bhatta_total = EXCLUDED.bhatta_total,
         incentive = EXCLUDED.incentive,
         advance_cut = EXCLUDED.advance_cut,
         net_pay = EXCLUDED.net_pay,
         status = EXCLUDED.status,
         paid_date = EXCLUDED.paid_date,
         payment_mode = EXCLUDED.payment_mode,
         note = EXCLUDED.note,
         updated_at = now()
       RETURNING *`,
      [
        data.organization_id || drv.organization_id,
        data.driver_id,
        data.salary_month,
        baseSalary,
        absentDays,
        absentDeduction,
        tripDays,
        bhattaTotal,
        incentive,
        advanceCut,
        netPay,
        status,
        status === 'Paid' ? (data.paid_date || new Date().toISOString().slice(0, 10)) : null,
        data.payment_mode || 'Bank transfer',
        data.note || null,
        data.created_by || null,
      ]
    );
    const saved = rows[0];

    // Auto-sync Salary cut into driver_advances when Paid and advance_cut > 0
    if (status === 'Paid' && advanceCut > 0) {
      const existing = await client.query(
        `SELECT id FROM driver_advances WHERE salary_id = $1 LIMIT 1`,
        [saved.id]
      );
      if (existing.rows.length === 0) {
        await client.query(
          `INSERT INTO driver_advances
            (organization_id, driver_id, entry_date, entry_type, amount, payment_mode, note, salary_id, created_by)
           VALUES ($1,$2,$3,'Recovered',$4,'Salary cut',$5,$6,$7)`,
          [
            saved.organization_id,
            saved.driver_id,
            saved.paid_date || new Date().toISOString().slice(0, 10),
            advanceCut,
            `Auto-recovered from ${saved.salary_month} salary`,
            saved.id,
            data.created_by || null,
          ]
        );
      }
    }

    await client.query('COMMIT');
    return saved;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// ── Driver Dashboard ──────────────────────────────────────────
async function getDriverDashboard({ organizationId }) {
  const settings = await getToolkitSettings(organizationId);
  const drivers = await listDrivers({ organizationId });
  const currentMonth = new Date().toISOString().slice(0, 7);
  const salaries = await listSalaries({ organizationId, salaryMonth: currentMonth });

  const activeDrivers = drivers.filter((d) => d.is_active !== false);
  const onTripToday = activeDrivers.filter((d) => d.today_status === 'On trip').length;
  const leaveAbsentToday = activeDrivers.filter(
    (d) => d.today_status === 'Leave' || d.today_status === 'Absent'
  ).length;
  const licenceDue = activeDrivers.filter(
    (d) => d.licence_status === 'expired' || d.licence_status === 'expiring_soon'
  );
  const totalAdvanceBalance = activeDrivers.reduce((s, d) => s + Number(d.advance_balance || 0), 0);
  const totalPayrollNet = salaries.reduce((s, r) => s + Number(r.net_pay || 0), 0);
  const unpaidCount = salaries.filter((r) => r.status !== 'Paid').length;

  // 7-day attendance trend + calendar
  const params = [];
  const orgWhere = organizationId ? `AND organization_id = $1` : '';
  if (organizationId) params.push(organizationId);

  const { rows: att7d } = await db.query(
    `SELECT attendance_date::text AS day, driver_id, status
     FROM driver_attendance
     WHERE attendance_date >= CURRENT_DATE - INTERVAL '6 days'
       AND attendance_date <= CURRENT_DATE
       ${orgWhere}
     ORDER BY attendance_date ASC`,
    params
  );

  const days7 = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    days7.push(d.toISOString().slice(0, 10));
  }

  const dailySeries = days7.map((day) => {
    const dayRows = att7d.filter((r) => r.day === day);
    return {
      day: day.slice(5),
      fullDate: day,
      on_trip: dayRows.filter((r) => r.status === 'On trip').length,
      standby: dayRows.filter((r) => r.status === 'Standby / Yard').length,
      leave_absent: dayRows.filter((r) => r.status === 'Leave' || r.status === 'Absent').length,
    };
  });

  const statusCountsMap = {};
  for (const d of activeDrivers) {
    const st = d.today_status || 'Not marked';
    statusCountsMap[st] = (statusCountsMap[st] || 0) + 1;
  }
  const todayBreakdown = Object.entries(statusCountsMap).map(([name, value]) => ({ name, value }));

  const advanceByDriver = activeDrivers
    .filter((d) => Number(d.advance_balance || 0) !== 0)
    .sort((a, b) => Number(b.advance_balance) - Number(a.advance_balance))
    .slice(0, 8)
    .map((d) => ({
      name: `${d.driver_code} ${d.name}`.trim(),
      balance: Number(d.advance_balance || 0),
    }));

  const licenceRenewals = activeDrivers
    .filter((d) => d.licence_valid_till)
    .sort((a, b) => Number(a.days_to_expiry ?? 9999) - Number(b.days_to_expiry ?? 9999))
    .slice(0, 10);

  const dutyCalendar = activeDrivers.slice(0, 12).map((drv) => {
    const cells = {};
    for (const day of days7) {
      const hit = att7d.find((r) => String(r.driver_id) === String(drv.id) && r.day === day);
      cells[day] = hit ? hit.status : '—';
    }
    return {
      driver_id: drv.id,
      driver_code: drv.driver_code,
      name: drv.name,
      role: drv.role,
      cells,
    };
  });

  const insights = [];
  const expiredCount = licenceDue.filter((d) => d.licence_status === 'expired').length;
  if (expiredCount > 0) {
    insights.push(`${expiredCount} driver licence(s) have already expired and need immediate renewal.`);
  }
  const soonCount = licenceDue.filter((d) => d.licence_status === 'expiring_soon').length;
  if (soonCount > 0) {
    insights.push(`${soonCount} driver licence(s) are due within ${settings.papers_due_within_days || 30} days.`);
  }
  if (advanceByDriver.length > 0 && advanceByDriver[0].balance > 0) {
    insights.push(`Highest outstanding advance: ${advanceByDriver[0].name} (₹${advanceByDriver[0].balance.toLocaleString('en-IN')}).`);
  }
  if (unpaidCount > 0) {
    insights.push(`${unpaidCount} crew member(s) have pending salary for ${currentMonth}.`);
  }

  return {
    settings,
    kpis: {
      total_crew: activeDrivers.length,
      on_trip_today: onTripToday,
      leave_absent_today: leaveAbsentToday,
      licence_due_count: licenceDue.length,
      total_advance_balance: totalAdvanceBalance,
      monthly_payroll_total: totalPayrollNet,
      unpaid_salaries_count: unpaidCount,
    },
    dailySeries,
    todayBreakdown,
    advanceByDriver,
    licenceRenewals,
    days7,
    dutyCalendar,
    insights,
  };
}

module.exports = {
  listDrivers,
  createDriver,
  updateDriver,
  deleteDriver,
  listAttendance,
  upsertAttendance,
  deleteAttendance,
  listAdvances,
  createAdvance,
  deleteAdvance,
  listSalaries,
  saveSalary,
  getDriverDashboard,
};
