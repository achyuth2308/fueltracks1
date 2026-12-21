-- Add-on 03: Driver Management Kit
-- Strictly additive migration: creates new driver tables and adds optional columns
-- to org_toolkit_lists without modifying or deleting any existing fleet/trip data.

-- 1. Extend org_toolkit_lists with Crew Roles and Driver Payment Modes
ALTER TABLE org_toolkit_lists
  ADD COLUMN IF NOT EXISTS crew_roles jsonb NOT NULL DEFAULT '["Driver","Helper","Driver cum helper"]'::jsonb;
ALTER TABLE org_toolkit_lists
  ADD COLUMN IF NOT EXISTS driver_payment_modes jsonb NOT NULL DEFAULT '["Cash","UPI","Bank transfer","Salary cut"]'::jsonb;

-- 2. Drivers & Crew Master Register
CREATE TABLE IF NOT EXISTS drivers (
  id                bigserial PRIMARY KEY,
  organization_id   uuid NOT NULL,
  driver_code       text NOT NULL,
  name              text NOT NULL,
  role              text NOT NULL DEFAULT 'Driver',
  phone             text,
  licence_no        text,
  licence_valid_till date,
  joined_on         date,
  monthly_salary    numeric(12,2) NOT NULL DEFAULT 0,
  bhatta_per_day    numeric(12,2) NOT NULL DEFAULT 0,
  vehicle_id        uuid,
  custom_field_1    text,
  custom_field_2    text,
  is_active         boolean NOT NULL DEFAULT true,
  created_by        uuid,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_drivers_org ON drivers (organization_id, is_active, id DESC);
CREATE INDEX IF NOT EXISTS idx_drivers_org_licence ON drivers (organization_id, licence_valid_till);

-- 3. Daily Driver Attendance & Bhatta Log
CREATE TABLE IF NOT EXISTS driver_attendance (
  id                bigserial PRIMARY KEY,
  organization_id   uuid NOT NULL,
  driver_id         bigint NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
  attendance_date   date NOT NULL,
  status            text NOT NULL DEFAULT 'On trip',
  vehicle_id        uuid,
  route_work        text,
  bhatta_amount     numeric(12,2) NOT NULL DEFAULT 0,
  note              text,
  created_by        uuid,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (driver_id, attendance_date)
);
CREATE INDEX IF NOT EXISTS idx_da_org_date ON driver_attendance (organization_id, attendance_date DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_da_driver_date ON driver_attendance (driver_id, attendance_date DESC);

-- 4. Driver Advances & Recovery Ledger
CREATE TABLE IF NOT EXISTS driver_advances (
  id                bigserial PRIMARY KEY,
  organization_id   uuid NOT NULL,
  driver_id         bigint NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
  entry_date        date NOT NULL,
  entry_type        text NOT NULL CHECK (entry_type IN ('Advance given', 'Recovered')),
  amount            numeric(12,2) NOT NULL DEFAULT 0,
  payment_mode      text NOT NULL DEFAULT 'Cash',
  note              text,
  salary_id         bigint,
  created_by        uuid,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_dadv_org_date ON driver_advances (organization_id, entry_date DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_dadv_driver ON driver_advances (driver_id, entry_date DESC);

-- 5. Monthly Driver Salary & Payroll Register
CREATE TABLE IF NOT EXISTS driver_salaries (
  id                bigserial PRIMARY KEY,
  organization_id   uuid NOT NULL,
  driver_id         bigint NOT NULL REFERENCES drivers(id) ON DELETE CASCADE,
  salary_month      text NOT NULL,
  base_salary       numeric(12,2) NOT NULL DEFAULT 0,
  absent_days       numeric(6,2) NOT NULL DEFAULT 0,
  absent_deduction  numeric(12,2) NOT NULL DEFAULT 0,
  trip_days         int NOT NULL DEFAULT 0,
  bhatta_total      numeric(12,2) NOT NULL DEFAULT 0,
  incentive         numeric(12,2) NOT NULL DEFAULT 0,
  advance_cut       numeric(12,2) NOT NULL DEFAULT 0,
  net_pay           numeric(12,2) NOT NULL DEFAULT 0,
  status            text NOT NULL DEFAULT 'To pay',
  paid_date         date,
  payment_mode      text,
  note              text,
  created_by        uuid,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (driver_id, salary_month)
);
CREATE INDEX IF NOT EXISTS idx_ds_org_month ON driver_salaries (organization_id, salary_month DESC, id DESC);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fuel') THEN
    GRANT ALL ON drivers, driver_attendance, driver_advances, driver_salaries TO fuel;
    GRANT USAGE, SELECT ON SEQUENCE drivers_id_seq, driver_attendance_id_seq, driver_advances_id_seq, driver_salaries_id_seq TO fuel;
  END IF;
END $$;
