'use strict';

/**
 * Lightweight bounded in-process TTL cache for worker hot-path lookups
 * (activated only when ENABLE_L1_CACHE=1 so API servers never hold stale state).
 */
function createL1Cache(ttlMs = 10000, maxEntries = 5000) {
  const store = new Map();
  const isEnabled = () => process.env.ENABLE_L1_CACHE === '1';

  return {
    get(key) {
      if (!isEnabled()) return undefined;
      const entry = store.get(key);
      if (!entry) return undefined;
      if (Date.now() > entry.exp) {
        store.delete(key);
        return undefined;
      }
      return entry.val;
    },
    set(key, val) {
      if (!isEnabled()) return;
      if (store.size >= maxEntries) store.clear();
      store.set(key, { val, exp: Date.now() + ttlMs });
    },
  };
}

module.exports = { createL1Cache };
