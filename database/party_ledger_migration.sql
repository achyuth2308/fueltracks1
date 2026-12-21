-- ============================================================
-- PARTY LEDGER & PAYMENTS MIGRATION (Add-on 04 • Transport Toolkit)
-- Multi-tenant (org_id scoped) Accounts Receivable, Bills, Receipts & TDS
-- ============================================================

CREATE TABLE IF NOT EXISTS ledger_settings (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id                UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  company_name          VARCHAR(150) NOT NULL DEFAULT 'Your Company',
  recent_window_days    INTEGER NOT NULL DEFAULT 30 CHECK (recent_window_days BETWEEN 1 AND 365),
  default_gst_pct       NUMERIC(5,2) NOT NULL DEFAULT 5.00 CHECK (default_gst_pct >= 0 AND default_gst_pct <= 100),
  custom_field_1_label  VARCHAR(100) NOT NULL DEFAULT 'Custom Field 1',
  custom_field_2_label  VARCHAR(100) NOT NULL DEFAULT 'Custom Field 2',
  receipt_modes         JSONB NOT NULL DEFAULT '["Bank transfer","UPI","Cheque","Cash"]'::jsonb,
  cities                JSONB NOT NULL DEFAULT '["Ahmedabad","Bhopal","Dewas","Indore","Mumbai","Pithampur","Pune","Surat"]'::jsonb,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (org_id)
);

CREATE TABLE IF NOT EXISTS ledger_parties (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id                UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  party_code            VARCHAR(32) NOT NULL,
  name                  VARCHAR(150) NOT NULL,
  city                  VARCHAR(100),
  phone                 VARCHAR(30),
  credit_days           INTEGER NOT NULL DEFAULT 30 CHECK (credit_days >= 0 AND credit_days <= 365),
  opening_balance       NUMERIC(14,2) NOT NULL DEFAULT 0,
  custom_field_1        VARCHAR(200),
  custom_field_2        VARCHAR(200),
  is_active             BOOLEAN NOT NULL DEFAULT TRUE,
  created_by            UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (org_id, party_code)
);

CREATE TABLE IF NOT EXISTS ledger_bills (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id                UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  party_id              UUID NOT NULL REFERENCES ledger_parties(id) ON DELETE CASCADE,
  bill_no               VARCHAR(50) NOT NULL,
  bill_date             DATE NOT NULL,
  trips_lr              TEXT,
  freight_amount        NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (freight_amount >= 0),
  other_amount          NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (other_amount >= 0),
  gst_pct               NUMERIC(5,2) NOT NULL DEFAULT 5.00 CHECK (gst_pct >= 0 AND gst_pct <= 100),
  bill_total            NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (bill_total >= 0),
  due_date              DATE NOT NULL,
  notes                 TEXT,
  created_by            UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (org_id, bill_no)
);

CREATE TABLE IF NOT EXISTS ledger_receipts (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id                UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  bill_id               UUID NOT NULL REFERENCES ledger_bills(id) ON DELETE CASCADE,
  party_id              UUID NOT NULL REFERENCES ledger_parties(id) ON DELETE CASCADE,
  receipt_date          DATE NOT NULL,
  received_amount       NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (received_amount >= 0),
  tds_cut               NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (tds_cut >= 0),
  credited_amount       NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (credited_amount >= 0),
  mode                  VARCHAR(50) NOT NULL DEFAULT 'Bank transfer',
  reference             VARCHAR(120),
  notes                 TEXT,
  created_by            UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ledger_parties_org_id ON ledger_parties(org_id);
CREATE INDEX IF NOT EXISTS idx_ledger_bills_org_date ON ledger_bills(org_id, bill_date DESC);
CREATE INDEX IF NOT EXISTS idx_ledger_bills_party_id ON ledger_bills(party_id);
CREATE INDEX IF NOT EXISTS idx_ledger_bills_due_date ON ledger_bills(org_id, due_date);
CREATE INDEX IF NOT EXISTS idx_ledger_receipts_org_date ON ledger_receipts(org_id, receipt_date DESC);
CREATE INDEX IF NOT EXISTS idx_ledger_receipts_bill_id ON ledger_receipts(bill_id);
CREATE INDEX IF NOT EXISTS idx_ledger_receipts_party_id ON ledger_receipts(party_id);
