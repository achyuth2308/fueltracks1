/**
 * Sequential, IOPS-friendly archive of ONE raw_packets day partition to S3.
 *
 * Why: archiveRawPacketsJob reads each vehicle's rows with an index lookup. For a leftover day the
 * rows of one vehicle are scattered over the whole partition => ~1 random read per row => it hits the
 * EBS gp3 IOPS cap (3000) and starves the live system. This script reads the partition ONCE in
 * physical order (sequential I/O), spools rows per IMEI to local JSONL files, then uploads each IMEI
 * with the merge-safe upsertRawPacketsToS3 (an existing S3 object can NEVER shrink), and only drops
 * the partition when told to AND every safety check passes.
 *
 * Usage (stages are separate and resumable):
 *   node archive_day_seqscan.js YYYY-MM-DD --scan      # 1. sequential scan -> spool files + manifest
 *   node archive_day_seqscan.js YYYY-MM-DD --upload    # 2. merge-upload each IMEI to S3
 *   node archive_day_seqscan.js YYYY-MM-DD --drop      # 3. verify + DETACH/DROP the partition + remove spool
 *   node archive_day_seqscan.js YYYY-MM-DD --status
 * Env: FETCH_PAUSE_MS (default 15), UPLOAD_CONCURRENCY (default 2), SPOOL_ROOT (default /home/ubuntu/archwork/seq)
 * Run under: ionice -c3 nice -n 19 node --max-old-space-size=3072 ...
 */
const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');
const env = require('../config/env');
const { upsertRawPacketsToS3 } = require('../services/rawPacketArchiveService');

const DAY = process.argv[2];
const MODE = process.argv.find(a => ['--scan', '--upload', '--drop', '--status'].includes(a));
if (!/^\d{4}-\d{2}-\d{2}$/.test(DAY || '') || !MODE) {
  console.error('Usage: node archive_day_seqscan.js YYYY-MM-DD --scan|--upload|--drop|--status');
  process.exit(1);
}

const PART = `raw_packets_p${DAY.replace(/-/g, '_')}`; // validated above: digits only
const SPOOL_ROOT = process.env.SPOOL_ROOT || '/home/ubuntu/archwork/seq';
const DIR = path.join(SPOOL_ROOT, DAY);
const MANIFEST = path.join(DIR, 'manifest.json');
const FETCH = 20000;
const FLUSH_LINES = 100000;
const PAUSE = parseInt(process.env.FETCH_PAUSE_MS || '15', 10);
const UPLOAD_CONC = parseInt(process.env.UPLOAD_CONCURRENCY || '2', 10);
const COLS = `id, imei, raw, parsed, error, received_at, packet_type, device_time, odometer, raw_hex, parsed_data`;

const pool = new Pool({
  host: env.DB_HOST || '127.0.0.1',
  port: parseInt(env.DB_PORT, 10) || 5432,
  database: env.DB_NAME || 'fueltracks_restore_test',
  user: env.DB_USER || 'fuel',
  password: env.DB_PASS,
  max: 2,
  statement_timeout: 0
});

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const readManifest = () => (fs.existsSync(MANIFEST) ? JSON.parse(fs.readFileSync(MANIFEST, 'utf8')) : null);
const writeManifest = (m) => fs.writeFileSync(MANIFEST, JSON.stringify(m));
const log = (...a) => console.log(new Date().toISOString(), '[SEQ-ARCHIVE]', DAY, ...a);

async function stats(client) {
  const r = await client.query(`SELECT count(*)::bigint AS n, coalesce(max(id),0)::text AS max_id, coalesce(min(id),0)::text AS min_id FROM ${PART}`);
  return r.rows[0];
}

async function doScan() {
  fs.mkdirSync(DIR, { recursive: true });
  const client = await pool.connect();
  await client.query('SET statement_timeout = 0'); // server default is 25s; the scan is intentionally long
  try {
    const before = await stats(client);
    log(`partition ${PART}: ${before.n} live rows (id ${before.min_id}..${before.max_id}) - scanning sequentially`);
    await client.query('BEGIN READ ONLY');
    await client.query(`DECLARE seqc NO SCROLL CURSOR FOR SELECT ${COLS} FROM ${PART}`);
    const buf = new Map(); let buffered = 0; let scanned = 0; const perImei = {};
    const flush = () => {
      for (const [imei, lines] of buf) fs.appendFileSync(path.join(DIR, `${imei}.jsonl`), lines.join('\n') + '\n');
      buf.clear(); buffered = 0;
    };
    for (;;) {
      const res = await client.query(`FETCH FORWARD ${FETCH} FROM seqc`);
      if (res.rows.length === 0) break;
      for (const row of res.rows) {
        const imei = String(row.imei || 'unknown').replace(/[^A-Za-z0-9_-]/g, '_');
        let a = buf.get(imei); if (!a) { a = []; buf.set(imei, a); }
        a.push(JSON.stringify(row));
        perImei[imei] = (perImei[imei] || 0) + 1;
        buffered++; scanned++;
      }
      if (buffered >= FLUSH_LINES) flush();
      if (scanned % 1000000 < FETCH) log(`scanned ${scanned}/${before.n}`);
      if (PAUSE) await sleep(PAUSE);
    }
    flush();
    await client.query('CLOSE seqc'); await client.query('COMMIT');
    const after = await stats(client);
    const ok = String(scanned) === String(before.n) && String(after.n) === String(before.n) && after.max_id === before.max_id;
    writeManifest({ day: DAY, part: PART, scanned, countBefore: before.n, countAfter: after.n, maxId: before.max_id, consistent: ok, perImei, uploaded: {}, createdAt: new Date().toISOString() });
    log(`SCAN DONE scanned=${scanned} imeis=${Object.keys(perImei).length} consistent=${ok}`);
    if (!ok) log('WARNING: row count changed during scan - do NOT drop; re-scan');
  } finally { client.release(); }
}

async function doUpload() {
  const m = readManifest();
  if (!m || !m.consistent) { log('no consistent scan manifest - run --scan first'); process.exit(2); }
  const imeis = Object.keys(m.perImei).filter(i => !m.uploaded[i]);
  log(`uploading ${imeis.length} IMEI files (${Object.keys(m.uploaded).length} already done)`);
  let cursor = 0; let done = 0; let failed = 0;
  const worker = async () => {
    while (cursor < imeis.length) {
      const imei = imeis[cursor++];
      try {
        const lines = fs.readFileSync(path.join(DIR, `${imei}.jsonl`), 'utf8').split('\n').filter(Boolean);
        const rows = lines.map(l => JSON.parse(l));
        if (rows.length !== m.perImei[imei]) throw new Error(`spool count mismatch ${rows.length} != ${m.perImei[imei]}`);
        rows.sort((a, b) => (a.received_at < b.received_at ? -1 : a.received_at > b.received_at ? 1 : 0));
        const up = await upsertRawPacketsToS3(DAY, imei, rows);
        if (!up.uploaded || up.mergedCount < rows.length) throw new Error('S3 upload not verified');
        m.uploaded[imei] = { rows: rows.length, merged: up.mergedCount };
      } catch (e) {
        failed++; log(`IMEI ${imei} FAILED: ${e.message}`);
      }
      done++;
      if (done % 25 === 0 || done === imeis.length) { writeManifest(m); log(`upload progress ${done}/${imeis.length} failed=${failed}`); }
    }
  };
  await Promise.all(Array.from({ length: UPLOAD_CONC }, worker));
  writeManifest(m);
  log(`UPLOAD DONE ok=${Object.keys(m.uploaded).length}/${Object.keys(m.perImei).length} failed=${failed}`);
}

async function doDrop() {
  const m = readManifest();
  if (!m || !m.consistent) { log('no consistent manifest - refusing to drop'); process.exit(2); }
  const missing = Object.keys(m.perImei).filter(i => !m.uploaded[i]);
  if (missing.length) { log(`REFUSING: ${missing.length} IMEIs not uploaded (e.g. ${missing.slice(0, 5).join(',')})`); process.exit(3); }
  const sumUploaded = Object.values(m.uploaded).reduce((s, v) => s + v.rows, 0);
  const client = await pool.connect();
  await client.query('SET statement_timeout = 0'); // server default is 25s; the scan is intentionally long
  try {
    const now = await stats(client);
    if (String(sumUploaded) !== String(m.scanned) || String(now.n) !== String(m.scanned) || now.max_id !== m.maxId) {
      log(`REFUSING: counts differ uploaded=${sumUploaded} scanned=${m.scanned} live=${now.n} maxId=${now.max_id}/${m.maxId} (late rows?)`);
      process.exit(4);
    }
    log(`all checks passed (${m.scanned} rows == live count, all IMEIs uploaded) - DETACH + DROP ${PART}`);
    await client.query(`ALTER TABLE raw_packets DETACH PARTITION ${PART}`);
    await client.query(`DROP TABLE ${PART}`);
    fs.rmSync(DIR, { recursive: true, force: true });
    log('PARTITION DROPPED, spool removed');
  } finally { client.release(); }
}

function doStatus() {
  const m = readManifest();
  if (!m) return log('no manifest');
  log(`scanned=${m.scanned} imeis=${Object.keys(m.perImei).length} uploaded=${Object.keys(m.uploaded).length} consistent=${m.consistent}`);
}

(async () => {
  if (MODE === '--scan') await doScan();
  else if (MODE === '--upload') await doUpload();
  else if (MODE === '--drop') await doDrop();
  else doStatus();
  await pool.end();
  process.exit(0);
})().catch(async (e) => { console.error('[SEQ-ARCHIVE] FATAL', e); try { await pool.end(); } catch (_) {} process.exit(1); });
