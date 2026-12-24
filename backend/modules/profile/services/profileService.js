const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('../../../config/db');
const profileRepository = require('../repositories/profileRepository');

// Secret for API key encryption (In a real app, this should be in .env)
const rawKey = process.env.ENCRYPTION_KEY || crypto.randomBytes(32).toString('hex').slice(0, 32).padEnd(32, '0');
// Ensure key is exactly 32 bytes for aes-256-cbc
const ENCRYPTION_KEY = Buffer.from(rawKey).length === 32
  ? Buffer.from(rawKey)
  : crypto.createHash('sha256').update(String(rawKey)).digest();
const IV_LENGTH = 16;

class ProfileService {

  encrypt(text) {
    if (!text) return text;
    try {
      let iv = crypto.randomBytes(IV_LENGTH);
      let cipher = crypto.createCipheriv('aes-256-cbc', ENCRYPTION_KEY, iv);
      let encrypted = cipher.update(text);
      encrypted = Buffer.concat([encrypted, cipher.final()]);
      return iv.toString('hex') + ':' + encrypted.toString('hex');
    } catch (e) {
      console.error('Encryption Error:', e.message);
      return '';
    }
  }

  decrypt(text) {
    if (!text) return text;
    try {
      let textParts = text.split(':');
      let iv = Buffer.from(textParts.shift(), 'hex');
      let encryptedText = Buffer.from(textParts.join(':'), 'hex');
      let decipher = crypto.createDecipheriv('aes-256-cbc', ENCRYPTION_KEY, iv);
      let decrypted = decipher.update(encryptedText);
      decrypted = Buffer.concat([decrypted, decipher.final()]);
      return decrypted.toString();
    } catch (e) {
      console.error('Decryption Error:', e.message);
      return ''; // Decryption failed
    }
  }

  async getProfile(organizationId, currentUser = null) {
    let currentOrgId = organizationId;
    let mapProvider = null;
    let encryptedApiKey = null;

    // Fetch the main profile for the requested org
    let mainProfile = await profileRepository.getProfile(organizationId) || {};

    // Traverse up the organization hierarchy to find the first available map configuration
    while (currentOrgId) {
      const orgProfile = await profileRepository.getProfile(currentOrgId);
      if (orgProfile && orgProfile.map_provider && orgProfile.encrypted_api_key) {
        mapProvider = orgProfile.map_provider;
        encryptedApiKey = orgProfile.encrypted_api_key;
        break; // Found it!
      }

      // Get parent_id
      const res = await db.query('SELECT parent_id FROM organizations WHERE id = $1', [currentOrgId]);
      if (res.rows.length > 0 && res.rows[0].parent_id) {
        currentOrgId = res.rows[0].parent_id;
      } else {
        // Fallback to superadmin if we reach the top without finding one
        if (currentOrgId !== 'a0000000-0000-0000-0000-000000000001') {
          currentOrgId = 'a0000000-0000-0000-0000-000000000001';
        } else {
          break;
        }
      }
    }

    // Apply the inherited map configuration if the main profile doesn't have its own
    mainProfile.map_provider = mainProfile.map_provider || mapProvider;
    mainProfile.encrypted_api_key = mainProfile.encrypted_api_key || encryptedApiKey;

    if (mainProfile.encrypted_api_key) {
      mainProfile.api_key = this.decrypt(mainProfile.encrypted_api_key);
      delete mainProfile.encrypted_api_key;
    }

    // Inherit white-label dealer branding if organization is a sub-account/customer
    try {
      let parentRes = await db.query(
        `SELECT o.id, o.name, o.type, o.parent_id, o.email, o.phone,
                u.email as dealer_email, u.phone as dealer_phone, u.name as dealer_user_name
         FROM organizations o
         LEFT JOIN users u ON u.org_id = o.id AND (u.role = 'dealer' OR u.role = 'admin')
         WHERE o.id = (SELECT parent_id FROM organizations WHERE id = $1)
         ORDER BY (CASE WHEN u.role = 'dealer' THEN 0 ELSE 1 END), u.created_at ASC
         LIMIT 1`,
        [organizationId]
      );

      const isSuperadminParent = parentRes.rows.length > 0 &&
        (parentRes.rows[0].id === 'a0000000-0000-0000-0000-000000000001' || parentRes.rows[0].type === 'super');

      if (mainProfile.org_type === 'dealer') {
        const isCustomerUser = currentUser?.role === 'customer';

        if (isCustomerUser) {
          // A customer created under this dealer viewing their dashboard (e.g. SHEKHAR on gps.smtechnologies.org)
          const dealerEmail = mainProfile.support_email || mainProfile.dealer_user_email || mainProfile.email || mainProfile.org_email || 'info@fueltracks.in';
          const dealerPhone = mainProfile.support_phone || mainProfile.dealer_user_phone || mainProfile.whatsapp_number || mainProfile.mobile || mainProfile.org_phone || '7337433356';
          const dealerName = mainProfile.brand_name || mainProfile.org_name || 'SM Technologies';

          mainProfile.is_dealer = false;
          mainProfile.is_dealer_customer = true;
          mainProfile.is_fueltracks_direct = false;
          mainProfile.dealer_name = dealerName;
          mainProfile.dealer_email = dealerEmail;
          mainProfile.dealer_phone = dealerPhone;
          mainProfile.support_brand = dealerName;
          mainProfile.support_email = dealerEmail;
          mainProfile.support_phone = dealerPhone;
          mainProfile.is_whitelabel_enabled = true;
        } else {
          // Dealer organization viewing their own profile (Dealer Admin)
          mainProfile.is_dealer = true;
          mainProfile.is_dealer_customer = false;
          mainProfile.is_fueltracks_direct = false;
          mainProfile.dealer_name = mainProfile.brand_name || mainProfile.org_name;
          mainProfile.is_whitelabel_enabled = true;
          // Dealer reaches Fueltracks for platform support
          mainProfile.support_brand = 'Fueltracks';
          mainProfile.support_email = 'info@fueltracks.in';
          mainProfile.support_phone = '7337433356';
        }
      } else if (parentRes.rows.length > 0 && !isSuperadminParent) {
        // Customer under a Dealer (e.g. customer under SM Technologies)
        const parentId = parentRes.rows[0].id;
        const parentProfile = await profileRepository.getProfile(parentId);
        const dealerOrg = parentRes.rows[0];

        // Prioritize dealer contact details from the users table as well as organization profile
        const dealerEmail = dealerOrg.dealer_email || parentProfile?.support_email || parentProfile?.email || dealerOrg.email || 'info@fueltracks.in';
        const dealerPhone = dealerOrg.dealer_phone || parentProfile?.support_phone || parentProfile?.whatsapp_number || parentProfile?.mobile || dealerOrg.phone || '7337433356';
        const dealerName = parentProfile?.brand_name || dealerOrg.dealer_user_name || parentProfile?.org_name || dealerOrg.name || 'SM Technologies';

        mainProfile.is_dealer_customer = true;
        mainProfile.dealer_name = dealerName;
        mainProfile.dealer_email = dealerEmail;
        mainProfile.dealer_phone = dealerPhone;

        // Customer organization inherits dealer's branding
        mainProfile.brand_name = parentProfile?.brand_name || dealerName;
        mainProfile.brand_tagline = parentProfile?.brand_tagline || mainProfile.brand_tagline;
        mainProfile.logo_url = parentProfile?.logo_url || mainProfile.logo_url;
        mainProfile.favicon_url = parentProfile?.favicon_url || mainProfile.favicon_url;
        mainProfile.login_background_url = parentProfile?.login_background_url || mainProfile.login_background_url;
        mainProfile.primary_color = parentProfile?.primary_color || mainProfile.primary_color;
        mainProfile.secondary_color = parentProfile?.secondary_color || mainProfile.secondary_color;
        mainProfile.footer_text = parentProfile?.footer_text || mainProfile.footer_text;

        // Support details for dealer customers MUST ALWAYS be the dealer's details!
        mainProfile.support_brand = dealerName;
        mainProfile.support_email = dealerEmail;
        mainProfile.support_phone = dealerPhone;
        mainProfile.is_whitelabel_enabled = true;
        mainProfile.is_fueltracks_direct = false;
      } else {
        // Direct FuelTracks customer or Superadmin organization
        mainProfile.is_dealer_customer = false;
        mainProfile.is_fueltracks_direct = true;
        mainProfile.support_brand = 'Fueltracks';
        mainProfile.support_email = 'info@fueltracks.in';
        mainProfile.support_phone = '7337433356';
      }
    } catch (err) {
      console.error('[ProfileService] Error inheriting parent dealer branding:', err.message);
    }

    // Fetch actual license limits from organization device limits
    const orgRes = await db.query('SELECT device_limits FROM organizations WHERE id = $1', [organizationId]);
    const orgRow = orgRes.rows[0];
    const limits = orgRow?.device_limits || { Starter: 0, Basic: 0, Advanced: 0, Premium: 0 };

    // Fetch actual used counts per tier (based on device licenceId prefixes for this org or its child orgs)
    const usedResult = await db.query(
      `SELECT
         COUNT(*) FILTER (WHERE licence_id LIKE 'ST%') AS "Starter",
         COUNT(*) FILTER (WHERE licence_id LIKE 'BC%') AS "Basic",
         COUNT(*) FILTER (WHERE licence_id LIKE 'AD%') AS "Advanced",
         COUNT(*) FILTER (WHERE licence_id LIKE 'EN%') AS "Premium",
         COUNT(*) AS "TotalUsed"
       FROM devices 
       WHERE org_id = $1 OR org_id IN (SELECT id FROM organizations WHERE parent_id = $1)`,
      [organizationId]
    );

    const used = {
      Starter: parseInt(usedResult.rows[0]?.Starter || 0, 10),
      Basic: parseInt(usedResult.rows[0]?.Basic || 0, 10),
      Advanced: parseInt(usedResult.rows[0]?.Advanced || 0, 10),
      Premium: parseInt(usedResult.rows[0]?.Premium || 0, 10),
    };

    // Calculate total allocated and used devices across all tiers
    const totalAllocated = Object.values(limits).reduce((sum, val) => sum + parseInt(val || 0, 10), 0);
    const calculatedTierUsed = Object.values(used).reduce((sum, val) => sum + val, 0);
    const dbTotalUsed = parseInt(usedResult.rows[0]?.TotalUsed || 0, 10);
    const totalUsed = Math.max(calculatedTierUsed, dbTotalUsed);

    // Determine the active tier (the one with non-zero limit, or default to Basic)
    let activeTier = 'Basic';
    for (const [tier, val] of Object.entries(limits)) {
      if (parseInt(val || 0, 10) > 0) {
        activeTier = tier;
        break;
      }
    }

    const license = {
      type: activeTier,
      total: totalAllocated,
      used: totalUsed,
      available: Math.max(0, totalAllocated - totalUsed),
      limits,
      usedTiers: used
    };

    // Also fetch dealer stats if it's a dealer organization
    const dealerStats = await profileRepository.getDealerStats(organizationId);

    // Check if the organization has any vehicles equipped with fuel sensors / fuel monitoring
    let hasFuelVehicles = (used.Advanced > 0) || (used.Premium > 0);
    if (!hasFuelVehicles && organizationId !== 'a0000000-0000-0000-0000-000000000001') {
      try {
        const fuelVehCheck = await db.query(
          `SELECT 1 FROM vehicles v
           LEFT JOIN devices d ON v.imei = d.device_id
           WHERE (v.org_id = $1 OR v.org_id IN (SELECT id FROM organizations WHERE parent_id = $1))
             AND v.is_active = TRUE
             AND (
               (d.licence_id ILIKE 'AD%' OR d.licence_id ILIKE 'EN%')
               OR (v.metadata->'fuelCalibration' IS NOT NULL AND v.metadata->'fuelCalibration' != '{}'::jsonb)
               OR (v.metadata->>'tankSize' ~ '^[0-9]+(\\.[0-9]+)?$' AND (v.metadata->>'tankSize')::numeric > 0)
               OR (v.metadata->>'tankCapacity' ~ '^[0-9]+(\\.[0-9]+)?$' AND (v.metadata->>'tankCapacity')::numeric > 0)
             )
           LIMIT 1`,
          [organizationId]
        );
        hasFuelVehicles = fuelVehCheck.rows.length > 0;
      } catch (fErr) {
        console.error('[ProfileService] Error checking fuel vehicles:', fErr.message);
        hasFuelVehicles = false;
      }
    } else if (organizationId === 'a0000000-0000-0000-0000-000000000001') {
      hasFuelVehicles = true;
    }
    mainProfile.has_fuel_vehicles = hasFuelVehicles;

    return { profile: mainProfile, license, dealerStats };
  }

  async getAllDealers() {
    return await profileRepository.getAllDealers();
  }

  async getPublicBranding(identifier) {
    return await profileRepository.getPublicBranding(identifier);
  }

  async updateProfile(organizationId, updateData, user) {
    const oldProfile = await profileRepository.getProfile(organizationId);

    // Validate and sanitize subdomain if provided
    if (updateData.subdomain !== undefined) {
      if (updateData.subdomain) {
        const sanitized = String(updateData.subdomain).toLowerCase().trim().replace(/[^a-z0-9-]/g, '');
        if (sanitized.length < 3) {
          throw new Error('Subdomain must be at least 3 characters long (letters, numbers, hyphens only).');
        }
        // Verify subdomain uniqueness across other organizations
        const duplicateCheck = await db.query(
          'SELECT organization_id FROM organization_profiles WHERE LOWER(subdomain) = $1 AND organization_id != $2',
          [sanitized, organizationId]
        );
        if (duplicateCheck.rows.length > 0) {
          throw new Error(`Subdomain '${sanitized}' is already in use by another dealership. Please choose a unique subdomain slug.`);
        }
        updateData.subdomain = sanitized;
      } else {
        updateData.subdomain = null;
      }
    }

    if (updateData.api_key) {
      updateData.encrypted_api_key = this.encrypt(updateData.api_key);
      delete updateData.api_key;
    }

    // Only target the logged-in user when editing their own organization's profile.
    // When a superadmin/parent edits a dealer's profile, leave targetUserId null so
    // profileRepository updates the dealer's own user in organizationId, never the superadmin.
    const isEditingOwnOrg = !organizationId || (user?.orgId && String(organizationId) === String(user.orgId));
    const targetUserId = isEditingOwnOrg ? (user?.userId || user?.id) : null;
    let oldUser = null;
    if (targetUserId) {
      try {
        const uRes = await db.query('SELECT id, name, email, phone, role FROM users WHERE id = $1', [targetUserId]);
        oldUser = uRes.rows[0] || null;
      } catch (_) { }
    }

    const newProfile = await profileRepository.upsertProfile(organizationId, updateData, targetUserId, user?.role);

    // If user updated their personal details (name/phone), log an explicit USER audit event
    const newName = updateData.name || updateData.contact_person;
    const newPhone = updateData.phone || updateData.mobile;
    if (targetUserId && (newName !== undefined || newPhone !== undefined)) {
      try {
        const AuditService = require('../../../services/auditService');
        const uRes = await db.query('SELECT id, name, email, phone, role FROM users WHERE id = $1', [targetUserId]);
        const updatedUser = uRes.rows[0] || {};
        await AuditService.log({
          auditType: 'user',
          entityType: 'User',
          entityId: targetUserId,
          entityName: updatedUser.name || oldUser?.name || user.email || 'User Profile',
          action: 'UPDATED',
          oldData: oldUser ? { name: oldUser.name, phone: oldUser.phone, email: oldUser.email } : null,
          newData: { name: updatedUser.name || newName, phone: updatedUser.phone || newPhone, email: updatedUser.email || oldUser?.email },
          performedById: targetUserId,
          performedByName: updatedUser.name || user.name || 'User',
          performedByEmail: user.email,
          performedByRole: user.role || 'customer',
          orgId: organizationId,
          ipAddress: user.ip || '0.0.0.0',
          userAgent: user.userAgent || 'FuelTracks Mobile App'
        });
      } catch (auditErr) {
        console.error('[ProfileService] Failed to log user audit:', auditErr.message);
      }
    }

    // Organization Profile Audit Log (only if organization exists)
    if (organizationId) {
      try {
        const orgExists = await db.query('SELECT id FROM organizations WHERE id = $1', [organizationId]);
        if (orgExists.rows.length > 0) {
          await profileRepository.createAuditLog({
            audit_type: 'organization',
            entity_type: 'Profile',
            entity_id: organizationId,
            entity_name: newProfile?.brand_name || oldProfile?.org_name || 'Organization Profile',
            action: 'Profile & White-Labeling Updated',
            old_data: oldProfile,
            new_data: newProfile,
            performed_by_id: user.userId,
            performed_by_name: user.name || 'Admin',
            performed_by_email: user.email,
            performed_by_role: user.role,
            org_id: organizationId,
            ip_address: user.ip || '0.0.0.0',
            user_agent: user.userAgent || 'Unknown'
          });
        }
      } catch (auditErr) {
        console.error('[ProfileService] Failed to log org audit:', auditErr.message);
      }
    }

    return newProfile;
  }

  async updateLogo(organizationId, fieldName, fileUrl, user) {
    const oldProfile = await profileRepository.getProfile(organizationId);

    const updateData = {};
    updateData[fieldName] = fileUrl;

    const newProfile = await profileRepository.upsertProfile(organizationId, updateData);

    // Audit Log
    await profileRepository.createAuditLog({
      audit_type: 'organization',
      entity_type: 'Profile',
      entity_id: organizationId,
      entity_name: newProfile?.brand_name || oldProfile?.org_name || 'Organization Profile',
      action: `${fieldName} Asset Updated`,
      old_data: oldProfile,
      new_data: newProfile,
      performed_by_id: user.userId,
      performed_by_name: user.name || 'Admin',
      performed_by_email: user.email,
      performed_by_role: user.role,
      org_id: organizationId,
      ip_address: user.ip || '0.0.0.0',
      user_agent: user.userAgent || 'Unknown'
    });

    return newProfile;
  }

  async changePassword({ targetOrgId, targetUserId, currentPassword, newPassword, userContext }) {
    if (!newPassword || typeof newPassword !== 'string' || newPassword.length < 8) {
      throw new Error('New password must be at least 8 characters long');
    }

    let user = null;
    const isSuperAdmin = userContext.role === 'superadmin';

    // If Super Admin is managing a specific dealer org, find that dealer's primary admin user
    if (isSuperAdmin && targetOrgId && targetOrgId !== userContext.orgId) {
      const res = await db.query(
        'SELECT id, name, email, password FROM users WHERE org_id = $1 AND role = \'dealer\' ORDER BY created_at ASC LIMIT 1',
        [targetOrgId]
      );
      if (res.rows.length === 0) {
        // Fallback: any user in that org
        const fallback = await db.query('SELECT id, name, email, password FROM users WHERE org_id = $1 ORDER BY created_at ASC LIMIT 1', [targetOrgId]);
        user = fallback.rows[0];
      } else {
        user = res.rows[0];
      }
    } else if (targetUserId) {
      const res = await db.query('SELECT id, name, email, password FROM users WHERE id = $1', [targetUserId]);
      user = res.rows[0];
    } else {
      const res = await db.query('SELECT id, name, email, password FROM users WHERE id = $1', [userContext.userId]);
      user = res.rows[0];
    }

    if (!user) throw new Error('Target user account not found');

    // Only require and check current password if a non-superadmin user is changing their own personal password
    const isSelfChange = user.id === userContext.userId;
    if (isSelfChange && !isSuperAdmin) {
      if (!currentPassword) throw new Error('Current password is required');
      if (user.password) {
        const isMatch = await bcrypt.compare(String(currentPassword), String(user.password));
        if (!isMatch) throw new Error('Incorrect current password');
      }
    }

    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(String(newPassword), salt);

    await db.query('UPDATE users SET password = $1, updated_at = NOW() WHERE id = $2', [hashedPassword, user.id]);

    // Audit Log
    await profileRepository.createAuditLog({
      audit_type: 'user',
      entity_type: 'User',
      entity_id: user.id,
      entity_name: `Dealer User (${user.email})`,
      action: isSuperAdmin && !isSelfChange ? 'Dealer Password Reset by Superadmin' : 'Password Changed',
      old_data: null,
      new_data: null,
      performed_by_id: userContext.userId,
      performed_by_name: userContext.name || 'Admin',
      performed_by_email: userContext.email,
      performed_by_role: userContext.role,
      org_id: targetOrgId || userContext.orgId,
      ip_address: userContext.ip || '0.0.0.0',
      user_agent: userContext.userAgent || 'Unknown'
    });

    return true;
  }

  async getAuditLogs(organizationId) {
    return await profileRepository.getAuditLogs(organizationId);
  }
}

module.exports = new ProfileService();
