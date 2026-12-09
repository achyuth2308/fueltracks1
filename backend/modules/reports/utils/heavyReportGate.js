// ============================================================
// Heavy-report gate
// The API runs as ONE Node process (one event loop). A heavy report
// (fleet-wide fuel / consolidated) is CPU-bound and blocks every other
// request while it runs (2026-12-09: pool-timeout storm + 500s for all
// users). This gate limits how many heavy reports compute at once and
// makes extra callers wait briefly, then fail fast with a clean 503
// instead of piling up and freezing the API.
//
// Also provides single-flight: identical concurrent requests share ONE
// computation (e.g. a user pressing "Try Again" repeatedly).
// ============================================================

const MAX_CONCURRENT = Math.max(1, parseInt(process.env.HEAVY_REPORT_MAX_CONCURRENT, 10) || 2);
const MAX_WAIT_MS = Math.max(1000, parseInt(process.env.HEAVY_REPORT_MAX_WAIT_MS, 10) || 20000);

let active = 0;
const waiting = [];
const inflight = new Map();

function busyError() {
  const err = new Error('The server is busy generating other reports. Please try again in a moment.');
  err.statusCode = 503;
  err.code = 'REPORT_BUSY';
  return err;
}

function release() {
  active = Math.max(0, active - 1);
  while (waiting.length > 0 && active < MAX_CONCURRENT) {
    const next = waiting.shift();
    clearTimeout(next.timer);
    active += 1;
    next.resolve();
  }
}

function acquire() {
  if (active < MAX_CONCURRENT) {
    active += 1;
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const entry = { resolve };
    entry.timer = setTimeout(() => {
      const i = waiting.indexOf(entry);
      if (i !== -1) waiting.splice(i, 1);
      reject(busyError());
    }, MAX_WAIT_MS);
    waiting.push(entry);
  });
}

/**
 * Runs fn() under the concurrency gate. If `key` is given, concurrent
 * callers with the same key share one execution (single-flight).
 */
function runHeavy(fn, key = null) {
  if (key !== null && inflight.has(key)) return inflight.get(key);
  const p = (async () => {
    await acquire();
    try {
      return await fn();
    } finally {
      release();
    }
  })();
  if (key !== null) {
    inflight.set(key, p);
    const clear = () => { if (inflight.get(key) === p) inflight.delete(key); };
    p.then(clear, clear);
  }
  return p;
}

function stats() {
  return { active, waiting: waiting.length, inflight: inflight.size, MAX_CONCURRENT, MAX_WAIT_MS };
}

module.exports = { runHeavy, stats, busyError };
