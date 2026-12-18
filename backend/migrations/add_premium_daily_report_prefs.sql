-- Per-user preferences for automated daily consolidated report delivery (Premium tier)
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS daily_report_enabled BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS daily_report_time VARCHAR(5) NOT NULL DEFAULT '08:00',
  ADD COLUMN IF NOT EXISTS daily_report_channels VARCHAR(16) NOT NULL DEFAULT 'both';

-- Idempotency log for WhatsApp daily consolidated reports
CREATE TABLE IF NOT EXISTS whatsapp_report_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  report_date DATE NOT NULL,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_whatsapp_report_logs_user_date
  ON whatsapp_report_logs (user_id, report_date);
