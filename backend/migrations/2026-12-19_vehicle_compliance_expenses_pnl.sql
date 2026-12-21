-- Vehicle Compliance (Insurance, Fitness, National Permit), Tyres, Expenditures & Revenues (P&L)
-- Isolated tables linked to vehicles and organizations.

CREATE TABLE IF NOT EXISTS vehicle_documents (
  id                    bigserial PRIMARY KEY,
  vehicle_id            uuid NOT NULL,
  organization_id       uuid,
  doc_type              text NOT NULL CHECK (doc_type IN ('insurance', 'fitness', 'national_permit')),
  document_number       text,
  provider_or_authority text,
  issue_date            date,
  expiry_date           date NOT NULL,
  amount                numeric(12,2) NOT NULL DEFAULT 0,
  file_url              text,
  alert_days_before     int NOT NULL DEFAULT 30,
  notes                 text,
  created_by            uuid,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_vehicle_documents_vehicle ON vehicle_documents (vehicle_id);
CREATE INDEX IF NOT EXISTS idx_vehicle_documents_org ON vehicle_documents (organization_id);
CREATE INDEX IF NOT EXISTS idx_vehicle_documents_expiry ON vehicle_documents (expiry_date);

CREATE TABLE IF NOT EXISTS vehicle_tyres (
  id                    bigserial PRIMARY KEY,
  vehicle_id            uuid NOT NULL,
  organization_id       uuid,
  position              text NOT NULL,
  brand_model           text,
  serial_number         text,
  installed_date        date NOT NULL,
  odometer_at_install   numeric(12,2),
  cost                  numeric(12,2) NOT NULL DEFAULT 0,
  receipt_url           text,
  notes                 text,
  created_by            uuid,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_vehicle_tyres_vehicle ON vehicle_tyres (vehicle_id);
CREATE INDEX IF NOT EXISTS idx_vehicle_tyres_org ON vehicle_tyres (organization_id);

CREATE TABLE IF NOT EXISTS vehicle_expenditures (
  id                    bigserial PRIMARY KEY,
  vehicle_id            uuid NOT NULL,
  organization_id       uuid,
  expense_date          date NOT NULL,
  category              text NOT NULL,
  amount                numeric(12,2) NOT NULL DEFAULT 0,
  payment_mode          text,
  receipt_url           text,
  notes                 text,
  created_by            uuid,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_vehicle_expenditures_vehicle ON vehicle_expenditures (vehicle_id);
CREATE INDEX IF NOT EXISTS idx_vehicle_expenditures_org ON vehicle_expenditures (organization_id);
CREATE INDEX IF NOT EXISTS idx_vehicle_expenditures_date ON vehicle_expenditures (expense_date);

CREATE TABLE IF NOT EXISTS vehicle_revenues (
  id                    bigserial PRIMARY KEY,
  vehicle_id            uuid NOT NULL,
  organization_id       uuid,
  revenue_date          date NOT NULL,
  source                text NOT NULL,
  amount                numeric(12,2) NOT NULL DEFAULT 0,
  notes                 text,
  created_by            uuid,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_vehicle_revenues_vehicle ON vehicle_revenues (vehicle_id);
CREATE INDEX IF NOT EXISTS idx_vehicle_revenues_org ON vehicle_revenues (organization_id);
CREATE INDEX IF NOT EXISTS idx_vehicle_revenues_date ON vehicle_revenues (revenue_date);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'fuel') THEN
    GRANT ALL ON vehicle_documents, vehicle_tyres, vehicle_expenditures, vehicle_revenues TO fuel;
    GRANT USAGE, SELECT ON SEQUENCE vehicle_documents_id_seq, vehicle_tyres_id_seq, vehicle_expenditures_id_seq, vehicle_revenues_id_seq TO fuel;
  END IF;
END $$;
