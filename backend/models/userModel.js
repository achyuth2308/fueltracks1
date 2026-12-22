// ============================================================
// USER MODEL - SQL queries for users table
// ============================================================

const db = require('../config/db');

const UserModel = {
  /**
   * Find user by email or username (for login)
   */
  async findByIdentifier(identifier) {
    if (!identifier) return null;
    const cleanId = String(identifier).trim();
    const lowerId = cleanId.toLowerCase();
    const result = await db.query(
      `SELECT u.*, o.name as org_name, o.type as org_type
       FROM users u
       JOIN organizations o ON u.org_id = o.id
       WHERE (
         u.email = $1
         OR u.username = $1
         OR LOWER(u.username) = $2
         OR LOWER(u.email) = $2
         OR u.phone = $1
         OR REPLACE(u.phone, ' ', '') = REPLACE($1, ' ', '')
       ) AND u.is_active = TRUE
       LIMIT 1`,
      [cleanId, lowerId]

    );
    return result.rows[0] || null;
  },

  /**
   * Find user by ID
   */
  async findById(userId) {
    const result = await db.query(
      `SELECT u.id, u.org_id, u.email, u.username, u.role, u.name, u.phone,
              u.no_data_minutes,
              u.is_active, u.last_login, u.created_at,
              o.name as org_name, o.type as org_type, o.parent_id as org_parent_id,
              o.device_limits as device_limits
       FROM users u
       JOIN organizations o ON u.org_id = o.id
       WHERE u.id = $1`,
      [userId]
    );
    return result.rows[0] || null;
  },

  /**
   * Get all users (filtered by org for dealers)
   */
  async findAll(orgId, role) {
    let whereClause = '';
    const params = [];

    if (role !== 'superadmin') {
      whereClause = `WHERE (u.org_id = $1 OR u.org_id IN (SELECT id FROM organizations WHERE parent_id = $1))`;
      params.push(orgId);
    }

    // Use LEFT JOIN + string_agg instead of a correlated subquery per user row
    const query = `
      SELECT u.id, u.org_id, u.email, u.username, u.role, u.name, u.phone, u.temp_password,
             u.no_data_minutes, u.metadata,
             u.is_active, u.last_login, u.created_at,
             o.name as org_name,
             o.device_limits as device_limits,
             string_agg(g.name, ', ' ORDER BY g.name) as group_names,
             COALESCE(
               json_agg(
                 json_build_object('id', g.id, 'name', g.name)
               ) FILTER (WHERE g.id IS NOT NULL),
               '[]'::json
             ) as groups
      FROM users u
      JOIN organizations o ON u.org_id = o.id
      LEFT JOIN user_groups ug ON u.id = ug.user_id
      LEFT JOIN groups g ON ug.group_id = g.id
      ${whereClause}
      GROUP BY u.id, u.org_id, u.email, u.username, u.role, u.name, u.phone, u.temp_password,
               u.no_data_minutes, u.metadata,
               u.is_active, u.last_login, u.created_at, o.name, o.device_limits
      ORDER BY u.created_at DESC
    `;

    const result = await db.query(query, params);
    return result.rows;
  },

  /**
   * Create a new user
   */
  async create({ orgId, email, username, password, role, name, phone, tempPassword, noDataMinutes }) {
    const result = await db.query(
      `INSERT INTO users (org_id, email, username, password, role, name, phone, temp_password, no_data_minutes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id, org_id, email, username, role, name, phone, temp_password, no_data_minutes, is_active, created_at`,
      [orgId, email, username || null, password, role, name, phone, tempPassword || null, parseInt(noDataMinutes, 10) || 30]
    );
    return result.rows[0];
  },

  /**
   * Update user
   */
  async update(userId, { email, username, role, name, phone, isActive, orgId, noDataMinutes }) {
    const fields = [];
    const values = [];
    let paramIndex = 1;

    if (email !== undefined) { fields.push(`email = $${paramIndex++}`); values.push(email); }
    if (username !== undefined) { fields.push(`username = $${paramIndex++}`); values.push(username || null); }
    if (role !== undefined) { fields.push(`role = $${paramIndex++}`); values.push(role); }
    if (name !== undefined) { fields.push(`name = $${paramIndex++}`); values.push(name); }
    if (phone !== undefined) { fields.push(`phone = $${paramIndex++}`); values.push(phone); }
    if (isActive !== undefined) { fields.push(`is_active = $${paramIndex++}`); values.push(isActive); }
    if (orgId !== undefined) { fields.push(`org_id = $${paramIndex++}`); values.push(orgId); }
    if (noDataMinutes !== undefined) { fields.push(`no_data_minutes = $${paramIndex++}`); values.push(parseInt(noDataMinutes, 10) || 30); }

    if (fields.length === 0) return null;

    values.push(userId);
    const result = await db.query(
      `UPDATE users SET ${fields.join(', ')} WHERE id = $${paramIndex}
       RETURNING id, org_id, email, role, name, phone, no_data_minutes, is_active`,
      values
    );
    return result.rows[0] || null;
  },

  /**
   * Update last login timestamp
   */
  async updateLastLogin(userId) {
    await db.query(
      `UPDATE users SET last_login = NOW() WHERE id = $1`,
      [userId]
    );
  },

  /**
   * Update password
   */
  async updatePassword(userId, hashedPassword, tempPassword = null) {
    if (tempPassword) {
      await db.query(
        `UPDATE users SET password = $1, temp_password = $2, updated_at = NOW() WHERE id = $3`,
        [hashedPassword, tempPassword, userId]
      );
    } else {
      await db.query(
        `UPDATE users SET password = $1, temp_password = NULL, updated_at = NOW() WHERE id = $2`,
        [hashedPassword, userId]
      );
    }
  },

  /**
   * Delete user (soft delete - set is_active = false)
   */
  async delete(userId) {
    const result = await db.query(
      `DELETE FROM users WHERE id = $1 RETURNING id`,
      [userId]
    );
    return result.rows[0] || null;
  },

  /**
   * Update reset token for forgot password
   */
  async updateResetToken(userId, token, expiresAt) {
    await db.query(
      `UPDATE users SET reset_token = $1, reset_token_expires = $2 WHERE id = $3`,
      [token, expiresAt, userId]
    );
  },

  /**
   * Find user by valid reset token
   */
  async findByResetToken(token) {
    const result = await db.query(
      `SELECT * FROM users WHERE reset_token = $1 AND reset_token_expires > NOW()`,
      [token]
    );
    return result.rows[0] || null;
  },

  /**
   * Clear reset token after successful reset
   */
  async clearResetToken(userId) {
    await db.query(
      `UPDATE users SET reset_token = NULL, reset_token_expires = NULL WHERE id = $1`,
      [userId]
    );
  }
};

module.exports = UserModel;
