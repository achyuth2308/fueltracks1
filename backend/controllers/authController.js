// ============================================================
// AUTH CONTROLLER
// Handles user authentication, token generation, and me endpoint
// ============================================================

const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const UserModel = require('../models/userModel');
const env = require('../config/env');
const AuditService = require('../services/auditService');
const sendgridService = require('../services/sendgrid.service');
const profileService = require('../modules/profile/services/profileService');
const db = require('../config/db');

const verifyBotSecret = (req) => {
  const expectedSecret = env.WHATSAPP_APP_SECRET;
  if (!expectedSecret) {
    return { ok: false, status: 503, error: 'Bot authentication secret is not configured' };
  }
  const secret = req.headers['x-bot-secret'] || req.query.secret;
  if (!secret || typeof secret !== 'string') {
    return { ok: false, status: 401, error: 'Unauthorized bot access' };
  }
  const a = Buffer.from(secret);
  const b = Buffer.from(String(expectedSecret));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, status: 401, error: 'Unauthorized bot access' };
  }
  return { ok: true };
};

const AuthController = {
  /**
   * Log in user and return JWT
   */
  async login(req, res, next) {
    try {
      const { identifier, password } = req.body;

      if (!identifier || !password) {
        return res.status(400).json({
          success: false,
          error: 'Email/Username and password are required.',
          code: 'VALIDATION_ERROR'
        });
      }

      // Find user
      const user = await UserModel.findByIdentifier(identifier.trim());
      if (!user) {
        return res.status(401).json({
          success: false,
          error: 'Invalid email/username or password.',
          code: 'INVALID_CREDENTIALS'
        });
      }

      // Check password
      const isMatch = await bcrypt.compare(password, user.password);
      if (!isMatch) {
        // Audit: login failed
        try {
          await AuditService.log({
            auditType: 'login',
            entityType: 'User',
            entityId: user.id,
            entityName: user.name || user.email,
            action: 'LOGIN_FAILED',
            newData: { email: user.email, reason: 'Invalid password' },
            performedById: user.id,
            performedByName: user.name,
            performedByEmail: user.email,
            performedByRole: user.role,
            orgId: user.org_id,
            orgName: user.org_name,
            ipAddress: AuditService.getIp(req),
            userAgent: AuditService.getUserAgent(req),
          });
        } catch (auditErr) { console.error('[AUDIT]', auditErr.message); }
        return res.status(401).json({
          success: false,
          error: 'Invalid email/username or password.',
          code: 'INVALID_CREDENTIALS'
        });
      }

      // Check dealer account expiry
      if (user.role === 'dealer' && user.metadata?.dealer_expires_at) {
        if (new Date(user.metadata.dealer_expires_at) < new Date()) {
          return res.status(403).json({
            success: false,
            error: 'Your dealer account has expired. Please contact Super Admin.',
            code: 'DEALER_EXPIRED'
          });
        }
      }

      // Generate JWT — include all display fields so /me never needs a DB query
      const token = jwt.sign(
        {
          userId: user.id,
          role: user.role,
          orgId: user.org_id,
          orgType: user.org_type,
          orgName: user.org_name,
          name: user.name,
          email: user.email,
          phone: user.phone,
          noDataMinutes: user.no_data_minutes !== undefined && user.no_data_minutes !== null ? Number(user.no_data_minutes) : 30
        },
        env.JWT_SECRET,
        { expiresIn: env.JWT_EXPIRES_IN }
      );

      // Update last login
      await UserModel.updateLastLogin(user.id);

      // Audit: login success
      try {
        await AuditService.log({
          auditType: 'login',
          entityType: 'User',
          entityId: user.id,
          entityName: user.name || user.email,
          action: 'LOGIN_SUCCESS',
          newData: { email: user.email, role: user.role },
          performedById: user.id,
          performedByName: user.name,
          performedByEmail: user.email,
          performedByRole: user.role,
          orgId: user.org_id,
          orgName: user.org_name,
          ipAddress: AuditService.getIp(req),
          userAgent: AuditService.getUserAgent(req),
        });
      } catch (auditErr) { console.error('[AUDIT]', auditErr.message); }

      // Fetch org profile for map config
      let mapProvider = null;
      let apiKey = null;
      try {
        if (user.org_id) {
          const orgProfileData = await profileService.getProfile(user.org_id);
          mapProvider = orgProfileData?.profile?.map_provider;
          apiKey = orgProfileData?.profile?.api_key;
        }
      } catch (e) {
        console.error('[AuthController] Failed to fetch profile for map config', e.message);
      }

      res.status(200).json({
        success: true,
        data: {
          accessToken: token,
          user: {
            id: user.id,
            email: user.email,
            role: user.role,
            orgId: user.org_id,
            orgName: user.org_name,
            orgType: user.org_type,
            name: user.name,
            phone: user.phone,
            noDataMinutes: user.no_data_minutes !== undefined && user.no_data_minutes !== null ? Number(user.no_data_minutes) : 30,
            mapProvider: mapProvider,
            apiKey: apiKey
          }
        },
        message: 'Login successful'
      });
    } catch (err) {
      next(err);
    }
  },

  /**
   * Log out user (Client side discards JWT)
   */
  async logout(req, res, next) {
    try {
      // Audit: logout
      try {
        await AuditService.log({
          auditType: 'login',
          entityType: 'User',
          entityId: req.user?.userId,
          action: 'LOGOUT',
          performedById: req.user?.userId,
          performedByRole: req.user?.role,
          orgId: req.user?.orgId,
          ipAddress: AuditService.getIp(req),
          userAgent: AuditService.getUserAgent(req),
        });
      } catch (auditErr) { console.error('[AUDIT]', auditErr.message); }

      res.status(200).json({
        success: true,
        message: 'Logout successful'
      });
    } catch (err) {
      next(err);
    }
  },

  /**
   * Get current authenticated user details
   * FAST PATH: Serves fields from the JWT payload (no DB).
   * FALLBACK: If the token pre-dates the email/name fields (old tokens),
   *           does a single DB query to fill them in.
   * Map config is always fetched (it's on the API pool so it's fine).
   */
  async getMe(req, res, next) {
    try {
      const jwtUser = req.user;
      let name = jwtUser.name;
      let email = jwtUser.email;
      let orgName = jwtUser.orgName;
      let phone = jwtUser.phone;
      let orgId = jwtUser.orgId;
      let role = jwtUser.role;
      let orgType = jwtUser.orgType;
      let noDataMinutes = jwtUser.noDataMinutes !== undefined && jwtUser.noDataMinutes !== null ? Number(jwtUser.noDataMinutes) : 30;

      // Always fetch fresh profile & org details from DB so edits to name/phone/org are immediately live
      try {
        const user = await UserModel.findById(jwtUser.userId);
        if (user) {
          name = user.name || name;
          email = user.email || email;
          orgName = user.org_name || orgName;
          phone = user.phone || phone;
          orgId = user.org_id || orgId;
          role = user.role || role;
          orgType = user.org_type || orgType;
          if (user.no_data_minutes !== undefined && user.no_data_minutes !== null) {
            noDataMinutes = Number(user.no_data_minutes);
          }
        }
      } catch (dbErr) {
        console.warn('[AUTH] getMe DB lookup fallback to JWT:', dbErr.message);
      }

      if (role === 'superadmin') {
        orgId = 'a0000000-0000-0000-0000-000000000001';
        orgName = 'FuelTracks Platform';
      }

      // Fetch map config from org profile
      let mapProvider = null;
      let apiKey = null;
      if (orgId) {
        try {
          const orgProfileData = await profileService.getProfile(orgId);
          mapProvider = orgProfileData?.profile?.map_provider || null;
          apiKey = orgProfileData?.profile?.api_key || null;
        } catch (e) { /* non-critical */ }
      }

      res.status(200).json({
        success: true,
        data: {
          user: {
            id: jwtUser.userId,
            email,
            role,
            orgId,
            orgName,
            orgType,
            name,
            phone,
            noDataMinutes,
            mapProvider,
            apiKey
          }
        }
      });
    } catch (err) {
      next(err);
    }
  },

  /**
   * Forgot password (generates token and sends email)
   */
  async forgotPassword(req, res, next) {
    try {
      const { email } = req.body;
      if (!email) {
        return res.status(400).json({ success: false, error: 'Email is required' });
      }

      const user = await UserModel.findByIdentifier(email.toLowerCase().trim());
      if (!user) {
        // Return 200 to prevent email enumeration
        return res.status(200).json({ success: true, message: 'If the email exists, a reset link has been sent.' });
      }

      const resetToken = crypto.randomBytes(32).toString('hex');
      const expiresAt = new Date(Date.now() + 3600000); // 1 hour

      await UserModel.updateResetToken(user.id, resetToken, expiresAt);

      // Send email
      try {
        const frontendUrl = env.FRONTEND_URL || 'https://app.fueltracks.in';
        const resetLink = `${frontendUrl}/reset-password?token=${resetToken}`;
        await sendgridService.sendForgotPasswordEmail({ 
          email: user.email, 
          resetLink, 
          expiryMinutes: 60 
        });
      } catch (emailErr) {
        console.error('[AuthController] Failed to send password reset email:', emailErr.message);
        // We still return 200 below to prevent email enumeration and handle this gracefully.
        // The admin can check the logs for the reset link if needed.
      }

      // Audit log
      try {
        await AuditService.log({
          auditType: 'user',
          entityType: 'User',
          entityId: user.id,
          action: 'PASSWORD_RESET_REQUESTED',
          performedById: user.id,
          orgId: user.org_id,
          ipAddress: AuditService.getIp(req),
        });
      } catch (err) { console.error('[AUDIT]', err.message); }

      res.status(200).json({ success: true, message: 'If the email exists, a reset link has been sent.' });
    } catch (err) {
      next(err);
    }
  },

  /**
   * Reset password (validates token and updates password)
   */
  async resetPassword(req, res, next) {
    try {
      const { token, newPassword } = req.body;
      
      if (!token || !newPassword) {
        return res.status(400).json({ success: false, error: 'Token and new password are required' });
      }

      if (newPassword.length < 6) {
        return res.status(400).json({ success: false, error: 'Password must be at least 6 characters long' });
      }

      const user = await UserModel.findByResetToken(token);
      if (!user) {
        return res.status(400).json({ success: false, error: 'Invalid or expired reset token' });
      }

      const hashedPassword = await bcrypt.hash(newPassword, 10);
      await UserModel.updatePassword(user.id, hashedPassword);
      await UserModel.clearResetToken(user.id);

      // Audit log
      try {
        await AuditService.log({
          auditType: 'user',
          entityType: 'User',
          entityId: user.id,
          action: 'PASSWORD_RESET_COMPLETED',
          performedById: user.id,
          orgId: user.org_id,
          ipAddress: AuditService.getIp(req),
        });
      } catch (err) { console.error('[AUDIT]', err.message); }

      res.status(200).json({ success: true, message: 'Password has been reset successfully.' });
    } catch (err) {
      next(err);
    }
  },

  async getCustomerCredentialsByPhone(req, res, next) {
    try {
      const authCheck = verifyBotSecret(req);
      if (!authCheck.ok) {
        return res.status(authCheck.status).json({ success: false, error: authCheck.error });
      }

      const rawPhone = req.query.phone;
      if (!rawPhone) {
        return res.status(400).json({ success: false, error: 'Phone number is required' });
      }

      const cleanDigits = String(rawPhone).replace(/\D/g, '');
      const last10 = cleanDigits.slice(-10);
      if (!last10) {
        return res.status(400).json({ success: false, error: 'Invalid phone number' });
      }

      const uRes = await db.query(
        `SELECT id, name, username, email, temp_password, phone
         FROM users
         WHERE regexp_replace(COALESCE(phone, ''), '\\D', '', 'g') LIKE $1
         ORDER BY created_at DESC`,
        [`%${last10}`]
      );

      if (uRes.rows.length === 0) {
        return res.status(404).json({ success: false, error: 'No user found for this phone number' });
      }

      const accounts = uRes.rows.map(u => ({
        id: u.id,
        name: u.name || 'Customer',
        username: u.username || u.email || '—',
        password: u.temp_password || null
      }));

      return res.json({
        success: true,
        data: accounts[0],
        accounts
      });
    } catch (err) {
      next(err);
    }
  },

  async getBotVehicleStatus(req, res, next) {
    try {
      const authCheck = verifyBotSecret(req);
      if (!authCheck.ok) {
        return res.status(authCheck.status).json({ success: false, error: authCheck.error });
      }

      const rawPhone = req.query.phone;
      const searchPlate = req.query.plate || req.query.vehicle;
      if (!rawPhone) {
        return res.status(400).json({ success: false, error: 'Phone number is required' });
      }

      const cleanDigits = String(rawPhone).replace(/\D/g, '');
      const last10 = cleanDigits.slice(-10);

      // Find user by phone
      const uRes = await db.query(
        `SELECT id, name, org_id FROM users
         WHERE regexp_replace(COALESCE(phone, ''), '\\D', '', 'g') LIKE $1
         LIMIT 1`,
        [`%${last10}`]
      );

      if (uRes.rows.length === 0) {
        return res.status(404).json({ success: false, error: 'No user found for this phone' });
      }

      const user = uRes.rows[0];

      let query = `
        SELECT DISTINCT
          v.id,
          v.name,
          v.plate,
          v.imei,
          vls.lat,
          vls.lng,
          vls.speed,
          vls.ignition,
          vls.battery,
          vls.voltage,
          vls.fuel_level,
          vls.fuel_percent,
          vls.last_seen
        FROM vehicles v
        LEFT JOIN vehicle_groups vg ON vg.vehicle_id = v.id
        LEFT JOIN user_groups ug ON ug.group_id = vg.group_id
        LEFT JOIN vehicle_latest_state vls ON vls.vehicle_id = v.id
        WHERE v.is_active = TRUE
          AND (ug.user_id = $1 OR v.org_id = $2)
      `;
      const params = [user.id, user.org_id];

      if (searchPlate) {
        const cleanPlate = String(searchPlate).replace(/[^A-Za-z0-9]/g, '').toUpperCase();
        if (cleanPlate.length >= 4) {
          params.push(`%${cleanPlate}%`);
          query += ` AND regexp_replace(UPPER(COALESCE(v.plate, v.name, '')), '[^A-Z0-9]', '', 'g') LIKE $${params.length}`;
        }
      }

      query += ` ORDER BY vls.last_seen DESC NULLS LAST LIMIT 5`;

      const vRes = await db.query(query, params);

      return res.json({
        success: true,
        count: vRes.rows.length,
        vehicles: vRes.rows
      });
    } catch (err) {
      next(err);
    }
  }
};

module.exports = AuthController;
