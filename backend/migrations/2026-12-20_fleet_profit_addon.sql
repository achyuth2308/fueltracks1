-- Add-on 05: Fleet Profit Dashboard Kit (Integrated into 1. Vehicle Expense & Maintenance)
-- Adds configurable target_margin_pct to org_toolkit_settings and recurring monthly/yearly fixed costs per vehicle.

ALTER TABLE org_toolkit_settings
  ADD COLUMN IF NOT EXISTS target_margin_pct numeric(5,2) NOT NULL DEFAULT 12.00;

CREATE TABLE IF NOT EXISTS vehicle_fixed_costs (
  id                bigserial PRIMARY KEY,
  organization_id   uuid NOT NULL,
  vehicle_id        uuid NOT NULL REFERENCES vehicles(id) ON DELETE CASCADE,
  cost_head         text NOT NULL,
  billing_cycle     text NOT NULL DEFAULT 'monthly',
  amount            numeric(14,2) NOT NULL DEFAULT 0,
  per_month_amount  numeric(14,2) NOT NULL DEFAULT 0,
  effective_from    date,
  effective_to      date,
  is_active         boolean NOT NULL DEFAULT true,
  notes             text,
  created_by        uuid,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_vehicle_fixed_costs_org_veh
  ON vehicle_fixed_costs (organization_id, vehicle_id, is_active);
