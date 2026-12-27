/**
 * fueltracks-raw-worker: processes ONLY the 'raw_logs' Redis stream (raw_packets DB
 * inserts and live Admin Terminal raw:update emissions) so raw packet logging never
 * steals CPU or Postgres connections from live GPS/fuel tracking in fueltracks-worker.
 */
require('./config/env');
const { Emitter } = require('@socket.io/redis-emitter');
const { redis } = require('./config/redis');
const locationSubscriber = require('./subscribers/locationSubscriber');

const io = new Emitter(redis.duplicate());

(async () => {
  await locationSubscriber.start(io, { channels: ['raw_logs'], name: 'raw' });
  console.log('[RAW-WORKER] raw_logs subscriber started');
})().catch((e) => { console.error('[RAW-WORKER] fatal', e); process.exit(1); });

async function shutdown() {
  try { await locationSubscriber.stop(); } catch (_) {}
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
