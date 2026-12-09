-- vehicle_fuel_daily: per-vehicle per-IST-day fuel metrics pre-aggregated
-- by fuelFilterEngine (same engine as live reports). Lets consolidated
-- reports serve closed days without scanning raw gps_points.
-- Idempotent: safe to re-run.

CREATE TABLE IF NOT EXISTS vehicle_fuel_daily (
  vehicle_id     uuid                     NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  report_date    date                     NOT NULL,
  start_fuel     numeric(10,2),
  end_fuel       numeric(10,2),
  consumption    numeric(10,2)             NOT NULL DEFAULT 0,
  total_refill   numeric(10,2)             NOT NULL DEFAULT 0,
  total_theft    numeric(10,2)             NOT NULL DEFAULT 0,
  distance_km    numeric(10,2)             NOT NULL DEFAULT 0,
  engine_hours   numeric(8,2),
  kmpl           numeric(8,2),
  lph            numeric(8,2),
  refuels        jsonb                    NOT NULL DEFAULT '[]'::jsonb,
  thefts         jsonb                    NOT NULL DEFAULT '[]'::jsonb,
  start_lat      double precision,
  start_lng      double precision,
  end_lat        double precision,
  end_lng        double precision,
  point_count    integer                  NOT NULL DEFAULT 0,
  computed_at    timestamptz              NOT NULL DEFAULT now(),
  PRIMARY KEY (vehicle_id, report_date)
);

CREATE INDEX IF NOT EXISTS idx_vehicle_fuel_daily_date
  ON vehicle_fuel_daily(report_date);
