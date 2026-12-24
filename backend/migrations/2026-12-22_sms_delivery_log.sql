-- ============================================================
-- SMS DELIVERY LOG
-- Tracks SMS alert dispatches, mock sends, and provider errors
-- ============================================================

CREATE TABLE IF NOT EXISTS sms_delivery_log (
  id BIGSERIAL PRIMARY KEY,
  org_id UUID REFERENCES organizations(id) ON DELETE SET NULL,
  vehicle_id UUID REFERENCES vehicles(id) ON DELETE SET NULL,
  alert_type TEXT,
  phone_masked TEXT NOT NULL,
  provider TEXT NOT NULL,
  status TEXT NOT NULL, -- 'sent' | 'failed' | 'mocked'
  provider_msg_id TEXT,
  message_preview TEXT,
  error TEXT,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sms_delivery_log_org_at ON sms_delivery_log (org_id, at DESC);
CREATE INDEX IF NOT EXISTS idx_sms_delivery_log_at ON sms_delivery_log (at DESC);
