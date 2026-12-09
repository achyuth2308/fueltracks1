'use strict';
/**
 * Durable ingestion between the TCP server and the packet workers.
 *
 *  TCP server --PUBLISH--> Redis pub/sub (fire and forget, NO backlog: anything published while the
 *  consumer is down/reloading is lost)  ==>  streamBridge.js copies every message into a Redis Stream
 *  (ingest:<channel>)  ==>  the worker reads it with a consumer group, processes, then XACKs.
 *  If the worker is restarted, busy or the DB is slow, packets simply wait in the stream.
 *
 * INGEST_MODE=pubsub (default) keeps the old behaviour: subscribe directly, nothing changes.
 * INGEST_MODE=stream           consume from the streams (use together with the bridge).
 */
const { redis, createSubscriber } = require('../config/redis');

const GROUP = process.env.INGEST_GROUP || 'fueltracks-worker';
const BATCH = Math.max(1, parseInt(process.env.INGEST_BATCH, 10) || 50);
const BLOCK_MS = 2000;
const CLAIM_IDLE_MS = 60000;

const streamKey = (channel) => `ingest:${channel}`;
const isStreamMode = () => process.env.INGEST_MODE === 'stream';

async function ensureGroup(conn, key, startId) {
  try {
    await conn.xgroup('CREATE', key, GROUP, startId, 'MKSTREAM');
  } catch (e) {
    if (!/BUSYGROUP/.test(String(e.message))) throw e;
  }
}

const fieldsToMsg = (fields) => {
  // fields = ['m', '<payload>']
  for (let i = 0; i < fields.length; i += 2) if (fields[i] === 'm') return fields[i + 1];
  return null;
};

/**
 * Attach a handler(channel, message) to one or more channels.
 * Returns a stop() function.
 */
async function attach({ subscriber, channels, handler, name, consumerName }) {
  if (!isStreamMode()) {
    for (const ch of channels) await subscriber.subscribe(ch);
    subscriber.on('message', handler);
    return async () => {};
  }

  const conn = redis.duplicate(); // dedicated connection for blocking reads
  const consumer = consumerName || `${name || 'c'}-${process.pid}`;
  let running = true;
  const keys = channels.map(streamKey);
  const startId = process.env.INGEST_GROUP_START || '0';
  for (const k of keys) await ensureGroup(conn, k, startId);

  const processEntries = async (key, entries) => {
    const channel = key.slice('ingest:'.length);
    const ids = [];
    await Promise.all(entries.map(async ([id, fields]) => {
      const msg = fieldsToMsg(fields);
      try {
        if (msg != null) await handler(channel, msg);
      } catch (err) {
        console.error(`[INGEST:${name}] handler error (acked, same as pub/sub):`, err.message);
      }
      ids.push(id);
    }));
    if (ids.length) await conn.xack(key, GROUP, ...ids);
  };

  const loop = async () => {
    let lastClaim = 0;
    while (running) {
      try {
        // Recover entries a crashed consumer read but never acked
        if (Date.now() - lastClaim > CLAIM_IDLE_MS) {
          lastClaim = Date.now();
          for (const key of keys) {
            let cursor = '0-0';
            for (let i = 0; i < 20; i++) {
              const res = await conn.xautoclaim(key, GROUP, consumer, CLAIM_IDLE_MS, cursor, 'COUNT', BATCH);
              cursor = res[0];
              const claimed = res[1] || [];
              if (claimed.length) await processEntries(key, claimed);
              if (cursor === '0-0' || claimed.length === 0) break;
            }
          }
        }
        const res = await conn.xreadgroup(
          'GROUP', GROUP, consumer, 'COUNT', BATCH, 'BLOCK', BLOCK_MS,
          'STREAMS', ...keys, ...keys.map(() => '>')
        );
        if (!res) continue;
        for (const [key, entries] of res) await processEntries(key, entries);
      } catch (err) {
        if (!running) break;
        console.error(`[INGEST:${name}] loop error, retrying in 1s:`, err.message);
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  };
  loop();
  console.log(`[INGEST:${name}] stream mode: group=${GROUP} consumer=${consumer} streams=${keys.join(',')} batch=${BATCH}`);

  return async () => { running = false; try { conn.disconnect(); } catch (_) {} };
}

module.exports = { attach, streamKey, isStreamMode, GROUP };
