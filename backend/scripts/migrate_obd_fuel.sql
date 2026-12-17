-- OBD Fuel module: isolated and additive only. Does not touch any existing table.
-- Safe to run more than once (IF NOT EXISTS everywhere).

CREATE TABLE IF NOT EXISTS obd_fuel_configs (
    vehicle_id UUID PRIMARY KEY REFERENCES vehicles(id) ON DELETE CASCADE,
    org_id UUID,
    fuel_type VARCHAR(20) NOT NULL DEFAULT 'Diesel',
    tank_capacity NUMERIC(8,2) NOT NULL CHECK (tank_capacity > 0),
    low_alert_litres NUMERIC(8,2) NOT NULL DEFAULT 10,
    critical_alert_litres NUMERIC(8,2) NOT NULL DEFAULT 5,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS obd_fuel_states (
    vehicle_id UUID PRIMARY KEY REFERENCES vehicles(id) ON DELETE CASCADE,
    level_litres NUMERIC(8,2) NOT NULL,
    anchor_level_litres NUMERIC(8,2) NOT NULL,        -- level at setup / last confirmed entry
    anchor_time TIMESTAMPTZ NOT NULL,                 -- packets older than this are never counted
    used_since_anchor_litres NUMERIC(10,3) NOT NULL DEFAULT 0,
    total_used_litres NUMERIC(12,3) NOT NULL DEFAULT 0,
    last_packet_time TIMESTAMPTZ,
    last_source VARCHAR(12),                          -- counter | distance | none
    last_confirmed_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS obd_fuel_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    vehicle_id UUID NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
    event_type VARCHAR(20) NOT NULL,                  -- SETUP | REFILL | FULL | LEVEL
    litres_entered NUMERIC(8,2),
    level_before NUMERIC(8,2),                        -- our estimate just before the entry
    level_after NUMERIC(8,2) NOT NULL,
    difference_litres NUMERIC(8,2),                   -- entered level minus our estimate (FULL / LEVEL only)
    remarks TEXT,
    created_by UUID,
    created_by_name VARCHAR(100),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_obd_fuel_events_vehicle_time ON obd_fuel_events(vehicle_id, created_at DESC);
