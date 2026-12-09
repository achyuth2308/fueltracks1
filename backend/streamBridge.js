/**
 * fueltracks-stream-bridge: copies every Redis pub/sub message the TCP server publishes
 * (tracking, raw_logs, alerts) into durable Redis Streams. Tiny and rarely restarted, so
 * the packet workers/API can be reloaded freely without losing packets.
 * The TCP server is NOT modified.
 */
require('./config/env');
const Redis = require('ioredis');
const { createSubscriber, redis } = require('./config/redis');
const { streamKey } = require('./utils/ingestStream');

const CHANNELS = (process.env.INGEST_CHANNELS || 'tracking,raw_logs,alerts').split(',');
const MAXLEN = {
  tracking: parseInt(process.env.INGEST_MAXLEN_TRACKING, 10) || 400000,   // ~15 min at 450 msg/s (~400 MB)
  raw_logs: parseInt(process.env.INGEST_MAXLEN_RAW, 10) || 400000,        // ~15 min (~420 MB)
  alerts: 20000,
};

const sub = createSubscriber();
const pub = redis.duplicate();
const counts = { tracking: 0, raw_logs: 0, alerts: 0, errors: 0 };

sub.subscribe(...CHANNELS).then(() => console.log('[BRIDGE] subscribed to', CHANNELS.join(',')));
sub.on('message', (channel, message) => {
  pub.xadd(streamKey(channel), 'MAXLEN', '~', MAXLEN[channel] || 100000, '*', 'm', message)
    .then(() => { counts[channel] = (counts[channel] || 0) + 1; })
    .catch((e) => { counts.errors++; if (counts.errors % 100 === 1) console.error('[BRIDGE] xadd failed:', e.message); });
});

setInterval(() => {
  console.log(`[BRIDGE] last 60s: tracking=${counts.tracking} raw_logs=${counts.raw_logs} alerts=${counts.alerts} errors=${counts.errors}`);
  counts.tracking = counts.raw_logs = counts.alerts = counts.errors = 0;
}, 60000);

process.on('SIGINT', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));
