-- Multi-tenant performance indexes for dealer org-tree scoping & license usage queries
-- Safe to run multiple times (IF NOT EXISTS).

CREATE INDEX IF NOT EXISTS idx_organizations_parent_id ON organizations (parent_id);
CREATE INDEX IF NOT EXISTS idx_vehicles_org_active ON vehicles (org_id, is_active);
CREATE INDEX IF NOT EXISTS idx_devices_org_licence ON devices (org_id, licence_id);
CREATE INDEX IF NOT EXISTS idx_vehicle_groups_vehicle_group ON vehicle_groups (vehicle_id, group_id);
CREATE INDEX IF NOT EXISTS idx_user_groups_user_group ON user_groups (user_id, group_id);
