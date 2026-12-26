const { test, describe } = require('node:test');
const assert = require('node:assert');
const {
  normalizeLicenseTier,
  getTierFromLicenceId,
  swapLicenceIdPrefix,
  resolveLicenseTierUpdate,
} = require('../utils/licenseTier');

describe('Super Admin Vehicle License Tier Changes', () => {
  test('normalizes Starter alias to Standard Pro and Advance alias to Advanced', () => {
    assert.strictEqual(normalizeLicenseTier('Starter'), 'Standard Pro');
    assert.strictEqual(normalizeLicenseTier('Standard Pro'), 'Standard Pro');
    assert.strictEqual(normalizeLicenseTier('Basic'), 'Standard');
    assert.strictEqual(normalizeLicenseTier('Advance'), 'Advanced');
    assert.strictEqual(normalizeLicenseTier('Advanced'), 'Advanced');
    assert.strictEqual(normalizeLicenseTier('Premium'), 'Premium');
  });

  test('detects tier from licence_id prefixes', () => {
    assert.strictEqual(getTierFromLicenceId('ST1234AB'), 'Standard Pro');
    assert.strictEqual(getTierFromLicenceId('BC9999'), 'Standard');
    assert.strictEqual(getTierFromLicenceId('AD5555'), 'Advanced');
    assert.strictEqual(getTierFromLicenceId('EN7777'), 'Premium');
    assert.strictEqual(getTierFromLicenceId('PR7777'), 'Premium');
  });

  test('swaps Starter (ST) prefix to Advanced (AD) preserving suffix', () => {
    assert.strictEqual(swapLicenceIdPrefix('ST1738ABC1', 'Advanced'), 'AD1738ABC1');
    assert.strictEqual(swapLicenceIdPrefix('BC0009XYZ', 'Premium'), 'EN0009XYZ');
    const generated = swapLicenceIdPrefix('', 'Advanced');
    assert.ok(generated.startsWith('AD'));
  });

  test('forbids non-superadmin (dealer/customer) from changing tier or licenceId', () => {
    const dealerAttempt = resolveLicenseTierUpdate({
      userRole: 'dealer',
      oldLicenceId: 'ST1738ABC1',
      oldMetadata: { licenceType: 'Standard Pro', licenceId: 'ST1738ABC1' },
      requestedLicenceType: 'Advanced',
      requestedLicenceId: 'AD1738ABC1',
    });
    assert.strictEqual(dealerAttempt.changed, true);
    assert.strictEqual(dealerAttempt.forbidden, true);

    const dealerNoChange = resolveLicenseTierUpdate({
      userRole: 'dealer',
      oldLicenceId: 'ST1738ABC1',
      oldMetadata: { licenceType: 'Standard Pro', licenceId: 'ST1738ABC1' },
      requestedLicenceType: 'Standard Pro',
      requestedLicenceId: 'ST1738ABC1',
    });
    assert.strictEqual(dealerNoChange.changed, false);
    assert.strictEqual(dealerNoChange.forbidden, false);
  });

  test('allows superadmin to upgrade Starter -> Advanced cleanly', () => {
    const upgrade = resolveLicenseTierUpdate({
      userRole: 'superadmin',
      oldLicenceId: 'ST1738ABC1',
      oldMetadata: { licenceId: 'ST1738ABC1' },
      requestedLicenceType: 'Advanced',
      requestedLicenceId: 'ST1738ABC1',
    });
    assert.strictEqual(upgrade.changed, true);
    assert.strictEqual(upgrade.forbidden, false);
    assert.strictEqual(upgrade.nextTier, 'Advanced');
    assert.strictEqual(upgrade.nextLicenceId, 'AD1738ABC1');
  });
});
