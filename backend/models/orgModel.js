// ============================================================
// ORGANIZATION MODEL - SQL queries for organizations table
// ============================================================

const db = require('../config/db');

const OrgModel = {
  /**
   * Find org by ID
   */
  /**
   * Find org by ID
   */
  async findById(orgId) {
    const result = await db.query(
      `SELECT o.*,
              p.name as parent_name,
              (SELECT name FROM users WHERE org_id = o.id ORDER BY created_at ASC LIMIT 1) AS primary_user_name,
              (SELECT phone FROM users WHERE org_id = o.id ORDER BY created_at ASC LIMIT 1) AS primary_user_phone,
              (SELECT email FROM users WHERE org_id = o.id ORDER BY created_at ASC LIMIT 1) AS primary_user_email,
              (SELECT COUNT(DISTINCT v_id)::int FROM (
                 SELECT id AS v_id FROM vehicles WHERE org_id = o.id AND is_active = TRUE
                 UNION
                 SELECT vg.vehicle_id AS v_id FROM vehicle_groups vg
                 JOIN user_groups ug ON vg.group_id = ug.group_id
                 JOIN users u ON ug.user_id = u.id
                 JOIN vehicles v ON vg.vehicle_id = v.id
                 WHERE u.org_id = o.id AND u.is_active = TRUE AND v.is_active = TRUE
               ) sub_v) AS vehicle_count,
              (SELECT COUNT(id)::int FROM users WHERE org_id = o.id AND is_active = TRUE) AS user_count,
              (SELECT COUNT(DISTINCT g_id)::int FROM (
                 SELECT id AS g_id FROM groups WHERE org_id = o.id
                 UNION
                 SELECT ug.group_id AS g_id FROM user_groups ug
                 JOIN users u ON ug.user_id = u.id
                 WHERE u.org_id = o.id AND u.is_active = TRUE
               ) sub_g) AS groups_count,
              (SELECT COUNT(DISTINCT d_id)::int FROM (
                 SELECT id AS d_id FROM devices WHERE org_id = o.id
                 UNION
                 SELECT d.id AS d_id FROM devices d
                 JOIN users u ON d.assigned_user_id = u.id
                 WHERE u.org_id = o.id AND u.is_active = TRUE
                 UNION
                 SELECT d.id AS d_id FROM devices d
                 JOIN user_groups ug ON d.assigned_group_id = ug.group_id
                 JOIN users u ON ug.user_id = u.id
                 WHERE u.org_id = o.id AND u.is_active = TRUE
                 UNION
                 SELECT d.id AS d_id FROM devices d
                 JOIN vehicles v ON (d.device_id = v.imei OR d.vehicle_id = v.id::text)
                 JOIN vehicle_groups vg ON vg.vehicle_id = v.id
                 JOIN user_groups ug ON vg.group_id = ug.group_id
                 JOIN users u ON ug.user_id = u.id
                 WHERE u.org_id = o.id AND u.is_active = TRUE AND v.is_active = TRUE
               ) sub_d) AS devices_count,
              (SELECT COUNT(id)::int FROM users WHERE org_id = o.id AND role = 'superadmin') AS superadmin_count
       FROM organizations o
       LEFT JOIN organizations p ON o.parent_id = p.id
       WHERE o.id = $1`,
      [orgId]
    );
    return result.rows[0] || null;
  },

  /**
   * Get all organizations
   * superadmin: all orgs
   * dealer: own org + child orgs
   */
  async findAll(orgId, role) {
    let whereClause = '';
    const params = [];

    if (role !== 'superadmin') {
      whereClause = 'WHERE (o.id = $1 OR o.parent_id = $1)';
      params.push(orgId);
    }

    const query = `
      WITH primary_users AS (
        SELECT DISTINCT ON (org_id) org_id, name, phone, email
        FROM users
        ORDER BY org_id, created_at ASC
      ),
      user_counts AS (
        SELECT org_id,
               COUNT(*) FILTER (WHERE is_active = TRUE)::int AS user_count,
               COUNT(*) FILTER (WHERE role = 'superadmin')::int AS superadmin_count
        FROM users
        GROUP BY org_id
      ),
      vehicle_counts AS (
        SELECT org_id, COUNT(DISTINCT v_id)::int AS vehicle_count
        FROM (
          SELECT org_id, id AS v_id FROM vehicles WHERE is_active = TRUE
          UNION ALL
          SELECT u.org_id, vg.vehicle_id AS v_id
          FROM vehicle_groups vg
          JOIN user_groups ug ON vg.group_id = ug.group_id
          JOIN users u ON ug.user_id = u.id
          JOIN vehicles v ON vg.vehicle_id = v.id
          WHERE u.is_active = TRUE AND v.is_active = TRUE
        ) sv
        GROUP BY org_id
      ),
      group_counts AS (
        SELECT org_id, COUNT(DISTINCT g_id)::int AS groups_count
        FROM (
          SELECT org_id, id AS g_id FROM groups
          UNION ALL
          SELECT u.org_id, ug.group_id AS g_id
          FROM user_groups ug
          JOIN users u ON ug.user_id = u.id
          WHERE u.is_active = TRUE
        ) sg
        GROUP BY org_id
      ),
      device_counts AS (
        SELECT org_id, COUNT(DISTINCT d_id)::int AS devices_count
        FROM (
          SELECT org_id, id AS d_id FROM devices
          UNION ALL
          SELECT u.org_id, d.id AS d_id
          FROM devices d
          JOIN users u ON d.assigned_user_id = u.id
          WHERE u.is_active = TRUE
          UNION ALL
          SELECT u.org_id, d.id AS d_id
          FROM devices d
          JOIN user_groups ug ON d.assigned_group_id = ug.group_id
          JOIN users u ON ug.user_id = u.id
          WHERE u.is_active = TRUE
          UNION ALL
          SELECT u.org_id, d.id AS d_id
          FROM devices d
          JOIN vehicles v ON (d.device_id = v.imei OR d.vehicle_id = v.id::text)
          JOIN vehicle_groups vg ON vg.vehicle_id = v.id
          JOIN user_groups ug ON vg.group_id = ug.group_id
          JOIN users u ON ug.user_id = u.id
          WHERE u.is_active = TRUE AND v.is_active = TRUE
        ) sd
        GROUP BY org_id
      )
      SELECT o.*,
             p.name AS parent_name,
             pu.name AS primary_user_name,
             pu.phone AS primary_user_phone,
             pu.email AS primary_user_email,
             COALESCE(vc.vehicle_count, 0)::int AS vehicle_count,
             COALESCE(uc.user_count, 0)::int AS user_count,
             COALESCE(gc.groups_count, 0)::int AS groups_count,
             COALESCE(dc.devices_count, 0)::int AS devices_count,
             COALESCE(uc.superadmin_count, 0)::int AS superadmin_count
      FROM organizations o
      LEFT JOIN organizations p ON o.parent_id = p.id
      LEFT JOIN primary_users pu ON pu.org_id = o.id
      LEFT JOIN user_counts uc ON uc.org_id = o.id
      LEFT JOIN vehicle_counts vc ON vc.org_id = o.id
      LEFT JOIN group_counts gc ON gc.org_id = o.id
      LEFT JOIN device_counts dc ON dc.org_id = o.id
      ${whereClause}
      ORDER BY o.type, o.name, o.id
    `;

    const result = await db.query(query, params);
    return result.rows;
  },

  /**
   * Get complete user -> attached groups -> attached vehicles structure for an organization
   */
  async getOrgResources(orgId) {
    const usersRes = await db.query(
      `SELECT u.id, u.name, u.email, u.role, u.phone, u.is_active, u.created_at
       FROM users u
       WHERE u.org_id = $1
       ORDER BY u.name`,
      [orgId]
    );
    const users = usersRes.rows;
    for (const u of users) {
      const groupsRes = await db.query(
        `SELECT g.id, g.name, g.description
         FROM user_groups ug
         JOIN groups g ON ug.group_id = g.id
         WHERE ug.user_id = $1
         ORDER BY g.name`,
        [u.id]
      );
      u.groups = groupsRes.rows;
      for (const g of u.groups) {
        const vehRes = await db.query(
          `SELECT v.id, v.name, v.imei, v.plate, v.model, v.driver_name, v.driver_phone
           FROM vehicle_groups vg
           JOIN vehicles v ON vg.vehicle_id = v.id
           WHERE vg.group_id = $1 AND v.is_active = TRUE
           ORDER BY v.name`,
          [g.id]
        );
        g.vehicles = vehRes.rows;
      }
    }
    return users;
  },


  /**
   * Create organization
   */
  async create({ name, type = 'customer', parentId, address, phone, contactPerson, email, settings = {} }) {
    const cleanParentId = (parentId && typeof parentId === 'string' && parentId.trim()) ? parentId.trim() : null;
    const cleanType = type ? type.toLowerCase() : 'customer';
    const result = await db.query(
      `INSERT INTO organizations (name, type, parent_id, address, phone, contact_person, email, settings)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        name,
        cleanType,
        cleanParentId,
        address || null,
        phone || null,
        contactPerson || null,
        email || null,
        typeof settings === 'string' ? settings : JSON.stringify(settings || {})
      ]
    );
    return result.rows[0];
  },

  /**
   * Update organization
   */
  async update(orgId, { name, type, parentId, address, phone, isActive, contactPerson, email, settings, shiftStart, shiftEnd, emailReportsEnabled }) {
    const fields = [];
    const values = [];
    let paramIndex = 1;

    if (name !== undefined) { fields.push(`name = $${paramIndex++}`); values.push(name); }
    if (type !== undefined) { fields.push(`type = $${paramIndex++}`); values.push(type.toLowerCase()); }
    if (parentId !== undefined) { fields.push(`parent_id = $${paramIndex++}`); values.push(parentId || null); }
    if (address !== undefined) { fields.push(`address = $${paramIndex++}`); values.push(address || null); }
    if (phone !== undefined) { fields.push(`phone = $${paramIndex++}`); values.push(phone || null); }
    if (contactPerson !== undefined) { fields.push(`contact_person = $${paramIndex++}`); values.push(contactPerson || null); }
    if (email !== undefined) { fields.push(`email = $${paramIndex++}`); values.push(email || null); }
    if (isActive !== undefined) { fields.push(`is_active = $${paramIndex++}`); values.push(isActive); }
    if (shiftStart !== undefined) { fields.push(`shift_start = $${paramIndex++}`); values.push(shiftStart || null); }
    if (shiftEnd !== undefined) { fields.push(`shift_end = $${paramIndex++}`); values.push(shiftEnd || null); }
    if (emailReportsEnabled !== undefined) { fields.push(`email_reports_enabled = $${paramIndex++}`); values.push(!!emailReportsEnabled); }
    if (settings !== undefined) { fields.push(`settings = $${paramIndex++}`); values.push(typeof settings === 'string' ? settings : JSON.stringify(settings)); }

    if (fields.length === 0) return null;

    values.push(orgId);
    const result = await db.query(
      `UPDATE organizations SET ${fields.join(', ')} WHERE id = $${paramIndex}
       RETURNING *`,
      values
    );
    return result.rows[0] || null;
  },

  /**
   * Delete organization
   * Proactive Brain Safeguard: Reassign any devices, vehicles, and groups to master FuelTracks Platform 
   * so they are NEVER wiped by PostgreSQL cascade deletion.
   */
  async delete(orgId) {
    const MASTER_ORG_ID = 'a0000000-0000-0000-0000-000000000001';
    // 1. Move any devices in this org to master FuelTracks Platform
    await db.query(
      `UPDATE devices SET org_id = $1 WHERE org_id = $2`,
      [MASTER_ORG_ID, orgId]
    );
    // 2. Move any vehicles in this org to master FuelTracks Platform
    await db.query(
      `UPDATE vehicles SET org_id = $1 WHERE org_id = $2`,
      [MASTER_ORG_ID, orgId]
    );
    // 3. Move any groups in this org to master FuelTracks Platform
    await db.query(
      `UPDATE groups SET org_id = $1 WHERE org_id = $2`,
      [MASTER_ORG_ID, orgId]
    );
    // 4. Safely delete the organization shell
    const result = await db.query(
      `DELETE FROM organizations WHERE id = $1 RETURNING id`,
      [orgId]
    );
    return result.rows[0] || null;
  },
};

module.exports = OrgModel;
