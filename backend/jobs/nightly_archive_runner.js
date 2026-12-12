#!/usr/bin/env node
/**
 * Nightly raw_packets archiver (safe, one day at a time, quiet-window only).
 *
 * What it does, per old day partition (UTC day, older than HOT_DAYS):
 *   1. scan  -> sequential read of the partition into local spool files   (archive_day_seqscan.js --scan)
 *   2. upload-> merge-safe upload to S3, one file per vehicle              (archive_day_seqscan.js --upload)
 *   3. drop  -> only if every check passes (all vehicles uploaded, row counts equal) DETACH + DROP the partition
 * Each stage is resumable: a day with a consistent manifest skips the scan; uploaded vehicles are skipped.
 *
 * Safety:
 *   - Scan/upload only run inside the quiet window 00:30-05:30 IST (= 19:00-23:59 UTC). Outside it the run exits.
 *   - Runs at nice 19 / ionice idle; waits while the 1-minute load average is high.
 *   - Refuses to start a scan if free disk < partition size * 0.1 + 30 GB (spool is ~1/30 of the partition); a watchdog kills the child if free disk < 25 GB.
 *   - Stops at the first failed stage (never moves on and never drops after a failure).
 *   - Always keeps today and the previous HOT_DAYS-1 days (default HOT_DAYS=2 => today + yesterday).
 *
 * Usage:  node nightly_archive_runner.js --auto            (all eligible old days, oldest first)
 *         node nightly_archive_runner.js 2026-12-06 2026-12-07   (explicit days; still never touches hot days)
 *         add --ignore-window ONLY for a supervised manual run
 * Env: HOT_DAYS (2), MAX_LOAD (7), WORK_DIR (/home/ubuntu/archwork)
 */
const { Pool } = require('pg');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const env = require('../config/env');

const WORK = process.env.WORK_DIR || '/home/ubuntu/archwork';
const SPOOL_ROOT = path.join(WORK, 'seq');
const LOGDIR = path.join(WORK, 'logs');
const HOT_DAYS = parseInt(process.env.HOT_DAYS || '2', 10);
const MAX_LOAD = parseFloat(process.env.MAX_LOAD || '7');
const MIN_FREE_GB_WATCHDOG = 25;
const IGNORE_WINDOW = process.argv.includes('--ignore-window');
const AUTO = process.argv.includes('--auto');
const SEQ = path.join(__dirname, 'archive_day_seqscan.js');

fs.mkdirSync(LOGDIR, { recursive: true });
const LOGFILE = path.join(LOGDIR, `nightly_${new Date().toISOString().slice(0, 10)}.log`);
const log = (...a) => {
  const line = `${new Date().toISOString()} [NIGHTLY-ARCHIVE] ${a.join(' ')}`;
  console.log(line);
  try { fs.appendFileSync(LOGFILE, line + '\n'); } catch (_) {}
};

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const inWindow = () => IGNORE_WINDOW || (new Date().getUTCHours() >= 19); // 19:00-23:59 UTC = 00:30-05:29 IST

function freeGB() {
  const s = fs.statfsSync('/');
  return (s.bavail * s.bsize) / 1e9;
}

function utcDay(offsetDays) {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

const pool = new Pool({
  host: env.DB_HOST || '127.0.0.1',
  port: parseInt(env.DB_PORT, 10) || 5432,
  database: env.DB_NAME || 'fueltracks_restore_test',
  user: env.DB_USER || 'fuel',
  password: env.DB_PASS,
  max: 1
});

async function eligibleDays() {
  const oldestHot = utcDay(-(HOT_DAYS - 1)); // days >= this are hot
  const res = await pool.query(
    `SELECT c.relname AS part, pg_total_relation_size(c.oid)::bigint AS bytes
       FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
      WHERE i.inhparent = 'raw_packets'::regclass AND c.relname ~ '^raw_packets_p[0-9]{4}_[0-9]{2}_[0-9]{2}$'
      ORDER BY c.relname`
  );
  const out = [];
  for (const r of res.rows) {
    const day = r.part.replace('raw_packets_p', '').replace(/_/g, '-');
    if (day >= oldestHot) continue;                 // hot or future partition: never touch
    if (Number(r.bytes) < 5 * 1024 * 1024) continue; // empty / pre-created
    out.push({ day, bytes: Number(r.bytes) });
  }
  return out;
}

async function partitionBytes(day) {
  const part = `raw_packets_p${day.replace(/-/g, '_')}`;
  const r = await pool.query(`SELECT pg_total_relation_size($1::regclass)::bigint AS b`, [part]).catch(() => null);
  return r ? Number(r.rows[0].b) : 0;
}

function manifestOf(day) {
  const f = path.join(SPOOL_ROOT, day, 'manifest.json');
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; }
}

/** Run archive_day_seqscan.js for one stage, with watchdogs. Resolves exit code. */
function runStage(day, stage) {
  return new Promise((resolve) => {
    const args = ['-c3', 'nice', '-n', '19', 'node', '--max-old-space-size=3072', SEQ, day, stage];
    const child = spawn('ionice', args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, FETCH_PAUSE_MS: process.env.FETCH_PAUSE_MS || '25', UPLOAD_CONCURRENCY: process.env.UPLOAD_CONCURRENCY || '2', SPOOL_ROOT } });
    let killedFor = null;
    const pipeOut = (d) => d.toString().split('\n').filter(Boolean).forEach(l => log(`  | ${l}`));
    child.stdout.on('data', pipeOut);
    child.stderr.on('data', pipeOut);
    const wd = setInterval(() => {
      if (stage !== '--drop' && !inWindow()) killedFor = 'quiet window ended';
      else if (freeGB() < MIN_FREE_GB_WATCHDOG) killedFor = `free disk below ${MIN_FREE_GB_WATCHDOG} GB`;
      if (killedFor) { log(`STOPPING ${stage}: ${killedFor}`); child.kill('SIGTERM'); clearInterval(wd); }
    }, 20000);
    child.on('close', (code) => { clearInterval(wd); resolve(killedFor ? 99 : code); });
  });
}

async function waitForLoad() {
  while (os.loadavg()[0] > MAX_LOAD) {
    if (!inWindow()) return false;
    log(`load ${os.loadavg()[0].toFixed(1)} > ${MAX_LOAD}, waiting 60s`);
    await sleep(60000);
  }
  return true;
}

async function archiveDay(day) {
  log(`=== ${day} === free disk ${freeGB().toFixed(0)} GB`);
  let m = manifestOf(day);
  const needScan = !(m && m.consistent);

  if (needScan) {
    const bytes = await partitionBytes(day);
    // The spool is the gzip'd per-IMEI copy: a full day (48 GB in Postgres) is only ~1.6 GB in S3 (measured 5 Dec),
    // so 10% of the partition size + 30 GB headroom is generous. (Old rule 130% + 30 GB would deadlock the archiver
    // as soon as free space fell below ~92 GB, i.e. exactly when it is needed.)
    const need = (bytes * 0.1) / 1e9 + 30;
    if (freeGB() < need) { log(`REFUSING scan: free ${freeGB().toFixed(0)} GB < needed ${need.toFixed(0)} GB`); return false; }
    // an unfinished spool is only a derived copy: safe to remove before re-scanning
    fs.rmSync(path.join(SPOOL_ROOT, day), { recursive: true, force: true });
    if (!inWindow()) { log('outside quiet window, not starting scan'); return false; }
    if (!(await waitForLoad())) return false;
    const code = await runStage(day, '--scan');
    if (code !== 0) { log(`scan failed/stopped (code ${code}); partition untouched`); return false; }
    m = manifestOf(day);
    if (!m || !m.consistent) { log('scan not consistent (rows changed during scan); will retry another night'); return false; }
  } else {
    log('consistent scan manifest found, skipping scan');
  }

  const pending = () => { const mm = manifestOf(day); return mm ? Object.keys(mm.perImei).filter(i => !mm.uploaded[i]).length : -1; };
  let attempts = 0;
  while (pending() !== 0 && attempts < 3) {
    attempts++;
    if (!inWindow()) { log('outside quiet window, upload paused (resumes next night)'); return false; }
    if (!(await waitForLoad())) return false;
    log(`upload attempt ${attempts}, ${pending()} vehicles pending`);
    const code = await runStage(day, '--upload');
    if (code === 99) return false;
  }
  if (pending() !== 0) { log(`upload incomplete (${pending()} pending); NOT dropping`); return false; }

  const before = freeGB();
  const dcode = await runStage(day, '--drop');
  if (dcode !== 0) { log(`drop refused/failed (code ${dcode}); partition kept`); return false; }
  log(`DONE ${day}: freed ${(freeGB() - before).toFixed(0)} GB, free now ${freeGB().toFixed(0)} GB`);
  return true;
}

(async () => {
  let days;
  if (AUTO) days = (await eligibleDays()).map(d => d.day);
  else days = process.argv.slice(2).filter(a => /^\d{4}-\d{2}-\d{2}$/.test(a));
  const oldestHot = utcDay(-(HOT_DAYS - 1));
  days = days.filter(d => { if (d >= oldestHot) { log(`skip ${d}: hot day`); return false; } return true; }).sort();
  log(`start: days=[${days.join(', ')}] window=${inWindow() ? 'open' : 'closed'} free=${freeGB().toFixed(0)} GB load=${os.loadavg()[0].toFixed(1)}`);
  if (!days.length) { log('nothing to archive'); await pool.end(); return; }
  if (!inWindow()) { log('quiet window closed (runs 19:00-23:59 UTC); exiting'); await pool.end(); return; }
  for (const day of days) {
    const ok = await archiveDay(day);
    if (!ok) { log(`stopped at ${day}; later days not attempted`); break; }
  }
  log(`finished. free disk ${freeGB().toFixed(0)} GB`);
  await pool.end();
})().catch(async (e) => { log('FATAL', e.stack || e.message); try { await pool.end(); } catch (_) {} process.exit(1); });
