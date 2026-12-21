-- Transport Toolkit (Vehicle Expense & Maintenance Kit) Upgrade
-- Extends existing vehicle compliance tables and adds Vehicles Profile,
-- Diesel Log, Service & Repairs, Org Settings, and Configurable Lists.

-- 1. Relax vehicle_documents doc_type check so all paper types from Lists work
ALTER TABLE vehicle_documents DROP CONSTRAINT IF EXISTS vehicle_documents_doc_type_check;
ALTER TABLE vehicle_documents ADD COLUMN IF NOT EXISTS valid_months int;

-- 2. Extend vehicle_tyres with Type (New / Retread) and Expected Life (km)
ALTER TABLE vehicle_tyres ADD COLUMN IF NOT EXISTS tyre_type text NOT NULL DEFAULT 'New';
ALTER TABLE vehicle_tyres ADD COLUMN IF NOT EXISTS expected_life_km numeric(12,2) NOT NULL DEFAULT 90000;

-- 3. Per-vehicle Toolkit Profile (Type, Model Year, Odometer Now, Service Every km, Custom Fields)
CREATE TABLE IF NOT EXISTS vehicle_toolkit_profiles (
  vehicle_id            uuid PRIMARY KEY,
  organization_id       uuid,
  vehicle_type          text,
  model_year            int,
  odometer_now          numeric(12,2) NOT NULL DEFAULT 0,
  service_interval_km   numeric(12,2) NOT NULL DEFAULT 25000,
  custom_field_1        text,
  custom_field_2        text,
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_vtp_org ON vehicle_toolkit_profiles (organization_id);

-- 4. Diesel Log (Date, Vehicle, Odometer, Litres, Rate ₹/L, Amount ₹, Pump/Place, Km Since Last Fill, Mileage km/L)
CREATE TABLE IF NOT EXISTS vehicle_diesel_logs (
  id                    bigserial PRIMARY KEY,
  vehicle_id            uuid NOT NULL,
  organization_id       uuid,
  log_date              date NOT NULL,
  odometer              numeric(12,2) NOT NULL,
  litres                numeric(12,2) NOT NULL,
  rate_per_litre        numeric(12,2) NOT NULL DEFAULT 0,
  total_amount          numeric(12,2) NOT NULL DEFAULT 0,
  pump_place            text,
  km_since_last_fill    numeric(12,2),
  mileage_kmpl          numeric(10,2),
  notes                 text,
  created_by            uuid,
  created_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_vdl_vehicle_date ON vehicle_diesel_logs (vehicle_id, log_date DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_vdl_org_date ON vehicle_diesel_logs (organization_id, log_date DESC);

-- 5. Service & Repairs Job Cards (Date, Vehicle, Odometer, Work, Garage, Parts ₹, Labour ₹, Total ₹)
CREATE TABLE IF NOT EXISTS vehicle_service_jobs (
  id                    bigserial PRIMARY KEY,
  vehicle_id            uuid NOT NULL,
  organization_id       uuid,
  service_date          date NOT NULL,
  odometer              numeric(12,2),
  work_type             text NOT NULL,
  garage                text,
  parts_cost            numeric(12,2) NOT NULL DEFAULT 0,
  labour_cost           numeric(12,2) NOT NULL DEFAULT 0,
  total_cost            numeric(12,2) NOT NULL DEFAULT 0,
  receipt_url           text,
  notes                 text,
  created_by            uuid,
  created_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_vsj_vehicle_date ON vehicle_service_jobs (vehicle_id, service_date DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_vsj_org_date ON vehicle_service_jobs (organization_id, service_date DESC);

-- 6. Organization Toolkit Settings (As-on thresholds & custom field headings)
CREATE TABLE IF NOT EXISTS org_toolkit_settings (
  organization_id         uuid PRIMARY KEY,
  company_name            text,
  papers_due_within_days  int NOT NULL DEFAULT 30,
  service_due_within_km   numeric(12,2) NOT NULL DEFAULT 1000,
  tyre_change_alert_pct   numeric(5,2) NOT NULL DEFAULT 90,
  custom_field_1_label    text NOT NULL DEFAULT 'Custom Field 1',
  custom_field_2_label    text NOT NULL DEFAULT 'Custom Field 2',
  updated_at              timestamptz NOT NULL DEFAULT now()
);

-- 7. Organization Configurable Dropdown Lists (Vehicle types, Service work types, Tyre positions, Papers)
CREATE TABLE IF NOT EXISTS org_toolkit_lists (
  organization_id       uuid PRIMARY KEY,
  vehicle_types         jsonb NOT NULL DEFAULT '["Tempo / pickup","LCV 4-tyre","Truck 6-tyre","Truck 10-tyre","Truck 12-tyre","Truck 14-tyre","Trailer 18-tyre+"]'::jsonb,
  service_work_types    jsonb NOT NULL DEFAULT '["Periodic service","Engine work","Clutch and gearbox","Brakes","Suspension and springs","Electrical","Body and painting","Battery","Other"]'::jsonb,
  tyre_positions        jsonb NOT NULL DEFAULT '["Front left","Front right","Rear 1 left outer","Rear 1 left inner","Rear 1 right inner","Rear 1 right outer","Rear 2 left outer","Rear 2 left inner","Rear 2 right inner","Rear 2 right outer","Spare","Other"]'::jsonb,
  paper_types           jsonb NOT NULL DEFAULT '["Insurance","National permit","State permit","Fitness","PUC","Road tax","Goods authorisation"]'::jsonb,
  updated_at            timestamptz NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fuel') THEN
    GRANT ALL ON vehicle_toolkit_profiles, vehicle_diesel_logs, vehicle_service_jobs, org_toolkit_settings, org_toolkit_lists TO fuel;
    GRANT USAGE, SELECT ON SEQUENCE vehicle_diesel_logs_id_seq, vehicle_service_jobs_id_seq TO fuel;
  END IF;
END $$;
