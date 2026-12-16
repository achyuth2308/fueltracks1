-- Optional daily shift per organisation (IST wall-clock). NULL = default full day 00:00-24:00.
-- Example: UPDATE organizations SET shift_start='08:00', shift_end='20:00' WHERE id = '<org id>';
ALTER TABLE organizations
  ADD COLUMN IF NOT EXISTS shift_start TIME,
  ADD COLUMN IF NOT EXISTS shift_end TIME;
