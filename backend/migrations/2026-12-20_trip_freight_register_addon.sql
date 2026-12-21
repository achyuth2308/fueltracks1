-- Add-on 01: Trip & Freight Register Kit
-- Adds vehicle_trips, vehicle_trip_expenses, and extends vehicle_toolkit_profiles,
-- org_toolkit_settings, and org_toolkit_lists.

-- 1. Extend vehicle_toolkit_profiles with Capacity (t), Own / Attached, Usual Driver
ALTER TABLE vehicle_toolkit_profiles ADD COLUMN IF NOT EXISTS capacity_tonnes numeric(10,2);
ALTER TABLE vehicle_toolkit_profiles ADD COLUMN IF NOT EXISTS ownership_type text NOT NULL DEFAULT 'Own';
ALTER TABLE vehicle_toolkit_profiles ADD COLUMN IF NOT EXISTS usual_driver text;

-- 2. Extend org_toolkit_settings with POD Chase After (days) and Recent Window (days)
ALTER TABLE org_toolkit_settings ADD COLUMN IF NOT EXISTS pod_chase_after_days int NOT NULL DEFAULT 7;
ALTER TABLE org_toolkit_settings ADD COLUMN IF NOT EXISTS recent_window_days int NOT NULL DEFAULT 30;

-- 3. Extend org_toolkit_lists with Trip Expense Heads and Paid By Modes
ALTER TABLE org_toolkit_lists ADD COLUMN IF NOT EXISTS trip_expense_heads jsonb NOT NULL DEFAULT '["Repair on road","Tyre puncture","Parking","Weighbridge","Extra loading","Extra diesel","Other"]'::jsonb;
ALTER TABLE org_toolkit_lists ADD COLUMN IF NOT EXISTS paid_by_modes jsonb NOT NULL DEFAULT '["Cash","UPI","Driver advance"]'::jsonb;

-- 4. Trips Register
CREATE TABLE IF NOT EXISTS vehicle_trips (
  id                    bigserial PRIMARY KEY,
  organization_id       uuid NOT NULL,
  vehicle_id            uuid,
  trip_code             text NOT NULL,
  trip_date             date NOT NULL,
  driver_name           text,
  from_location         text,
  to_location           text,
  distance_km           numeric(12,2) NOT NULL DEFAULT 0,
  party_name            text,
  load_tonnes           numeric(10,2) NOT NULL DEFAULT 0,
  freight_amount        numeric(14,2) NOT NULL DEFAULT 0,
  advance_amount        numeric(14,2) NOT NULL DEFAULT 0,
  diesel_amount         numeric(14,2) NOT NULL DEFAULT 0,
  toll_amount           numeric(14,2) NOT NULL DEFAULT 0,
  bhatta_other_amount   numeric(14,2) NOT NULL DEFAULT 0,
  pod_status            text NOT NULL DEFAULT 'Pending',
  custom_field_1        text,
  custom_field_2        text,
  created_by            uuid,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_vt_org_date ON vehicle_trips (organization_id, trip_date DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_vt_org_vehicle ON vehicle_trips (organization_id, vehicle_id);
CREATE INDEX IF NOT EXISTS idx_vt_org_pod ON vehicle_trips (organization_id, pod_status);

-- 5. Trip Expenses (Extra costs on the road linked to a Trip)
CREATE TABLE IF NOT EXISTS vehicle_trip_expenses (
  id                    bigserial PRIMARY KEY,
  organization_id       uuid NOT NULL,
  trip_id               bigint NOT NULL REFERENCES vehicle_trips(id) ON DELETE CASCADE,
  vehicle_id            uuid,
  expense_date          date NOT NULL,
  expense_head          text NOT NULL,
  amount                numeric(14,2) NOT NULL DEFAULT 0,
  paid_by               text NOT NULL DEFAULT 'Cash',
  note                  text,
  created_by            uuid,
  created_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_vte_org_date ON vehicle_trip_expenses (organization_id, expense_date DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_vte_trip ON vehicle_trip_expenses (trip_id);
