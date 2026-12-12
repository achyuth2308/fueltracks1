-- Add per-organization toggle for daily consolidated email reports (OFF by default)
ALTER TABLE organizations
  ADD COLUMN IF NOT EXISTS email_reports_enabled BOOLEAN NOT NULL DEFAULT false;

-- Idempotency log so each org receives at most one daily report email per date
CREATE TABLE IF NOT EXISTS email_report_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  report_date DATE NOT NULL,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (org_id, report_date)
);

-- One email per user per day (each user's report covers only their own vehicles)
ALTER TABLE email_report_logs ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE email_report_logs DROP CONSTRAINT IF EXISTS email_report_logs_org_id_report_date_key;
CREATE UNIQUE INDEX IF NOT EXISTS uq_email_report_logs_user_date ON email_report_logs (user_id, report_date);
