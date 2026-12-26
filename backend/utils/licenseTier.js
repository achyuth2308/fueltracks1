// ============================================================
// VEHICLE LICENSE TIER HELPERS (licenseTier.js)
// Normalizes tier names (Standard, Standard Pro / Starter, Advanced, Premium)
// and swaps device licence_id prefixes cleanly when Super Admin upgrades/changes tier.
// ============================================================

const TIER_TO_PREFIX = {
  'Standard': 'BC',
  'Standard Pro': 'ST',
  'Advanced': 'AD',
  'Premium': 'EN',
};

function normalizeLicenseTier(rawTier) {
  if (!rawTier || typeof rawTier !== 'string') return null;
  const t = rawTier.trim().toLowerCase();
  if (!t) return null;
  if (t === 'standard pro' || t === 'standardpro' || t === 'standard_pro' || t === 'starter' || t === 'st') {
    return 'Standard Pro';
  }
  if (t === 'standard' || t === 'basic' || t === 'bc') {
    return 'Standard';
  }
  if (t === 'advanced' || t === 'advance' || t === 'ad') {
    return 'Advanced';
  }
  if (t === 'premium' || t === 'enterprise' || t === 'en' || t === 'pr') {
    return 'Premium';
  }
  return null;
}

function getTierFromLicenceId(licenceId) {
  if (!licenceId || typeof licenceId !== 'string') return null;
  const clean = licenceId.trim().toUpperCase();
  if (!clean) return null;
  if (clean.startsWith('ST')) return 'Standard Pro';
  if (clean.startsWith('BC')) return 'Standard';
  if (clean.startsWith('AD')) return 'Advanced';
  if (clean.startsWith('EN') || clean.startsWith('PR')) return 'Premium';
  return null;
}

function generateLicenceIdForTier(targetTier) {
  const prefix = TIER_TO_PREFIX[normalizeLicenseTier(targetTier)] || 'ST';
  return `${prefix}${Date.now().toString(36).toUpperCase()}${Math.random().toString(36).substring(2, 6).toUpperCase()}`;
}

/**
 * Replaces the 2-letter tier prefix (BC/ST/AD/EN/PR) on an existing licence ID,
 * or generates a new prefixed ID if none exists.
 */
function swapLicenceIdPrefix(existingLicenceId, targetTier) {
  const canonicalTier = normalizeLicenseTier(targetTier);
  if (!canonicalTier) return existingLicenceId || null;
  const prefix = TIER_TO_PREFIX[canonicalTier];
  const raw = existingLicenceId ? String(existingLicenceId).trim() : '';
  const match = raw.match(/^(BC|ST|AD|EN|PR)(.+)$/i);
  if (match && match[2]) {
    return `${prefix}${match[2].toUpperCase()}`;
  }
  if (raw && !/^(BC|ST|AD|EN|PR)$/i.test(raw)) {
    return `${prefix}${raw.toUpperCase()}`;
  }
  return generateLicenceIdForTier(canonicalTier);
}

/**
 * Resolves and validates a Super Admin-only license tier/ID change request.
 */
function resolveLicenseTierUpdate({
  userRole,
  oldLicenceId,
  oldMetadata,
  requestedLicenceType,
  requestedLicenceId,
}) {
  const oldTier = normalizeLicenseTier(oldMetadata?.licenceType) || getTierFromLicenceId(oldLicenceId);
  const cleanOldId = oldLicenceId ? String(oldLicenceId).trim() : '';

  const normReqTier = normalizeLicenseTier(requestedLicenceType);
  const cleanReqId =
    requestedLicenceId !== undefined && requestedLicenceId !== null
      ? String(requestedLicenceId).trim()
      : null;
  const reqIdTier = cleanReqId ? getTierFromLicenceId(cleanReqId) : null;

  const tierChanged = Boolean(normReqTier && normReqTier !== oldTier);
  const idChanged = Boolean(cleanReqId !== null && cleanReqId !== '' && cleanReqId.toUpperCase() !== cleanOldId.toUpperCase());

  if (!tierChanged && !idChanged) {
    return { changed: false, forbidden: false };
  }

  if (userRole !== 'superadmin') {
    return {
      changed: true,
      forbidden: true,
      error: 'Only Super Admin can change vehicle license type.',
    };
  }

  const nextTier = normReqTier || reqIdTier || oldTier || 'Standard Pro';
  let nextLicenceId;
  if (tierChanged) {
    // If Super Admin chose a new tier in the dropdown, ensure the licenceId prefix matches it
    const baseId = (cleanReqId && cleanReqId !== '') ? cleanReqId : cleanOldId;
    nextLicenceId = reqIdTier === nextTier && cleanReqId
      ? cleanReqId.toUpperCase()
      : swapLicenceIdPrefix(baseId, nextTier);
  } else {
    nextLicenceId = cleanReqId ? cleanReqId.toUpperCase() : swapLicenceIdPrefix(cleanOldId, nextTier);
  }

  return {
    changed: true,
    forbidden: false,
    nextTier,
    nextLicenceId,
    oldTier,
    oldLicenceId: cleanOldId || null,
  };
}

module.exports = {
  TIER_TO_PREFIX,
  normalizeLicenseTier,
  getTierFromLicenceId,
  generateLicenceIdForTier,
  swapLicenceIdPrefix,
  resolveLicenseTierUpdate,
};
