-- Add-on 06: Dispatch & LR Planner Kit (Integrated into 2. Trip & Freight Register)
-- Adds pre-dispatch booking queue, LR payment type, and delivery milestones for non-GPS/market trucks.

-- 1. Extend vehicle_trips with payment_type, booking_id, delivery_status, delivered_on
ALTER TABLE vehicle_trips ADD COLUMN IF NOT EXISTS payment_type text NOT NULL DEFAULT 'To be billed';
ALTER TABLE vehicle_trips ADD COLUMN IF NOT EXISTS booking_id bigint;
ALTER TABLE vehicle_trips ADD COLUMN IF NOT EXISTS delivery_status text NOT NULL DEFAULT 'Booked';
ALTER TABLE vehicle_trips ADD COLUMN IF NOT EXISTS delivered_on date;

-- 2. Pre-Dispatch Booking Queue (Dispatch Plan)
CREATE TABLE IF NOT EXISTS dispatch_bookings (
  id                    bigserial PRIMARY KEY,
  organization_id       uuid NOT NULL,
  booking_code          text NOT NULL,
  booked_on             date NOT NULL DEFAULT CURRENT_DATE,
  dispatch_on           date NOT NULL,
  party_name            text NOT NULL,
  from_location         text,
  to_location           text,
  material              text,
  weight_tonnes         numeric(10,2) NOT NULL DEFAULT 0,
  vehicle_type          text,
  vehicle_id            uuid,
  driver_name           text,
  estimated_freight     numeric(14,2) NOT NULL DEFAULT 0,
  payment_type          text NOT NULL DEFAULT 'To be billed',
  stage                 text NOT NULL DEFAULT 'Planned',
  trip_id               bigint REFERENCES vehicle_trips(id) ON DELETE SET NULL,
  notes                 text,
  created_by            uuid,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_db_org_dispatch ON dispatch_bookings (organization_id, dispatch_on ASC, id DESC);
CREATE INDEX IF NOT EXISTS idx_db_org_stage ON dispatch_bookings (organization_id, stage);

-- 3. Delivery Milestones (Manual transit log for hired/market or non-GPS trucks)
CREATE TABLE IF NOT EXISTS trip_delivery_milestones (
  id                    bigserial PRIMARY KEY,
  organization_id       uuid NOT NULL,
  trip_id               bigint NOT NULL REFERENCES vehicle_trips(id) ON DELETE CASCADE,
  milestone_date        date NOT NULL DEFAULT CURRENT_DATE,
  status                text NOT NULL,
  place                 text,
  note                  text,
  created_by            uuid,
  created_at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_tdm_trip ON trip_delivery_milestones (trip_id, milestone_date DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_tdm_org ON trip_delivery_milestones (organization_id);
