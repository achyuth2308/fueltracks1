-- Small rolling log: one row per alert push decision (7-day retention, cleaned by the worker).
-- ~3 MB/day at current alert volume; no per-token rows except a few failure details.
CREATE TABLE IF NOT EXISTS push_delivery_log (
  id               bigserial PRIMARY KEY,
  at               timestamptz NOT NULL DEFAULT now(),
  alert_id         text,
  vehicle_id       uuid,
  alert_type       text,
  candidates       int NOT NULL DEFAULT 0,   -- users/tokens considered
  selected         int NOT NULL DEFAULT 0,   -- tokens we tried to send to
  sent             int NOT NULL DEFAULT 0,
  failed           int NOT NULL DEFAULT 0,
  skipped_routine  int NOT NULL DEFAULT 0,   -- routine alert, user has not enabled it
  skipped_optout   int NOT NULL DEFAULT 0,   -- user switched this alert off
  skipped_window   int NOT NULL DEFAULT 0,   -- outside the user's alert time window
  error            text,
  failure_detail   jsonb                     -- at most 10 entries: {code, tokenTail}
);
CREATE INDEX IF NOT EXISTS idx_push_delivery_log_at ON push_delivery_log (at);
GRANT ALL ON push_delivery_log TO fuel;
GRANT USAGE, SELECT ON SEQUENCE push_delivery_log_id_seq TO fuel;
