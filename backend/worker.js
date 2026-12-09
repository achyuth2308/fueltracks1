/**
 * fueltracks-worker: runs ONLY the Redis packet subscribers (location + alerts),
 * separate from the web API so report/page load can never starve packet processing
 * (and vice versa). Live updates reach browsers through the Socket.io Redis adapter.
 */
require('./config/env');
const { Emitter } = require('@socket.io/redis-emitter');
const { redis } = require('./config/redis');
const locationSubscriber = require('./subscribers/locationSubscriber');
const alertSubscriber = require('./subscribers/alertSubscriber');

const io = new Emitter(redis.duplicate()); // same .to(room).emit(event, payload) API as a Server

(async () => {
  await locationSubscriber.start(io);
  await alertSubscriber.start(io);
  console.log('[WORKER] location + alert subscribers started');
})().catch((e) => { console.error('[WORKER] fatal', e); process.exit(1); });

async function shutdown() {
  try { await locationSubscriber.stop(); await alertSubscriber.stop(); } catch (_) {}
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
