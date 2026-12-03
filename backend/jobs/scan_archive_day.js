/**
 * Fast Phase-2 variant: sequential scan of raw_packets_legacy per day,
 * streaming rows into per-IMEI temp JSONL files, then gzip+upload to S3
 * in the SAME format as archiveRawPacketsJob.js (raw_packets/YYYY-MM-DD/<imei>.json.gz).
 *
 * Usage: node scan_archive_day.js YYYY-MM-DD [YYYY-MM-DD ...]
 * Requires: ulimit -n >= 4096 (many concurrent temp-file streams).
 * DOES NOT delete anything.
 */
const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { S3Client, PutObjectCommand, HeadObjectCommand } = require('@aws-sdk/client-s3');
const env = require('../config/env');

const DAYS = process.argv.slice(2).filter(a => !a.startsWith('--'));
if (DAYS.length === 0) { console.error('Usage: node scan_archive_day.js YYYY-MM-DD [...]'); process.exit(1); }

const pool = new Pool({
  host: env.DB_HOST || '127.0.0.1',
  port: parseInt(env.DB_PORT, 10) || 5432,
  database: env.DB_NAME || 'fueltracks_restore_test',
  user: env.DB_USER || 'fuel',
  password: env.DB_PASS,
  max: 1,
  statement_timeout: 0
});

const s3Config = { region: process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || 'ap-south-1' };
if (process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY) {
  s3Config.credentials = { accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY };
}
const s3 = new S3Client(s3Config);
const BUCKET_NAME = process.env.AWS_ARCHIVE_BUCKET || 'fueltracks-telemetry-archive-654059534655';
const WORKDIR = '/home/ubuntu/archwork'; // NOT /tmp — tmpfs is only 7.7G
const FETCH_BATCH = 20000;

const SELECT_COLS = `id, imei, raw, parsed, error, received_at, packet_type, device_time, odometer, raw_hex, parsed_data`;

async function uploadFileToS3(dateStr, imei, filePath) {
  const s3Key = `raw_packets/${dateStr}/${imei}.json.gz`;
  // Per-IMEI day files are bounded (same memory profile as the original archiver).
  const content = fs.readFileSync(filePath, 'utf8');
  const lines = content.split('\n').filter(l => l.length > 0);
  const packets = new Array(lines.length);
  for (let i = 0; i < lines.length; i++) packets[i] = JSON.parse(lines[i]);
  const gzBuffer = zlib.gzipSync(Buffer.from(JSON.stringify(packets), 'utf8'), { level: 9 });
  await s3.send(new PutObjectCommand({
    Bucket: BUCKET_NAME, Key: s3Key, Body: gzBuffer,
    ContentType: 'application/json', ContentEncoding: 'gzip',
    Metadata: { imei: String(imei), date: String(dateStr), packetCount: String(packets.length) }
  }));
  const head = await s3.send(new HeadObjectCommand({ Bucket: BUCKET_NAME, Key: s3Key }));
  return { s3Key, count: packets.length, compressedBytes: gzBuffer.length, etag: head.ETag };
}

async function scanDay(client, dayStr) {
  const d = new Date(dayStr + 'T00:00:00Z');
  const next = new Date(d); next.setUTCDate(next.getUTCDate() + 1);
  const dayEnd = next.toISOString().slice(0, 10);
  const dayDir = path.join(WORKDIR, dayStr);
  fs.mkdirSync(dayDir, { recursive: true });

  // Merge legacy + current default partition rows for this day (Dec-2 tail).
  // UNION ALL keeps it one cursor; order doesn't matter (grouped by imei anyway).
  await client.query('BEGIN');
  await client.query('SET LOCAL statement_timeout = 0');
  const unionSql = `
    SELECT ${SELECT_COLS} FROM raw_packets_legacy
      WHERE received_at >= $1::timestamp AND received_at < $2::timestamp
    UNION ALL
    SELECT ${SELECT_COLS} FROM raw_packets_default
      WHERE received_at >= $1::timestamp AND received_at < $2::timestamp`;
  await client.query(`DECLARE daycur NO SCROLL CURSOR FOR ${unionSql}`, [dayStr, dayEnd]);

  const streams = new Map(); // imei -> WriteStream
  const counts = new Map();
  let total = 0, batchNum = 0;
  const t0 = Date.now();

  while (true) {
    const res = await client.query(`FETCH FORWARD ${FETCH_BATCH} FROM daycur`);
    if (res.rows.length === 0) break;
    batchNum++;
    for (const row of res.rows) {
      const imei = (row.imei === null || row.imei === undefined || String(row.imei).trim() === '')
        ? '__null_imei__' : String(row.imei).trim();
      let ws = streams.get(imei);
      if (!ws) {
        ws = fs.createWriteStream(path.join(dayDir, `${imei}.jsonl`), { flags: 'a' });
        streams.set(imei, ws);
        counts.set(imei, 0);
      }
      ws.write(JSON.stringify(row) + '\n');
      counts.set(imei, counts.get(imei) + 1);
      total++;
    }
    if (batchNum % 5 === 0) {
      const elapsed = ((Date.now() - t0) / 1000).toFixed(0);
      console.log(`[SCAN] ${dayStr}: ${total} rows scanned, ${streams.size} imei files, ${elapsed}s`);
    }
  }
  await client.query('CLOSE daycur');
  await client.query('COMMIT');

  // Flush/close all streams
  await Promise.all(Array.from(streams.values()).map(ws => new Promise(r => ws.end(r))));
  console.log(`[SCAN] ${dayStr}: scan complete — ${total} rows, ${streams.size} imei files in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
  return { dayDir, counts, total };
}

async function uploadDay(dayStr, dayDir, counts) {
  const files = fs.readdirSync(dayDir).filter(f => f.endsWith('.jsonl'));
  let uploaded = 0, packets = 0, errors = 0;
  const CONCURRENCY = 12;
  for (let i = 0; i < files.length; i += CONCURRENCY) {
    const chunk = files.slice(i, i + CONCURRENCY);
    await Promise.all(chunk.map(async f => {
      const imei = f.replace(/\.jsonl$/, '');
      try {
        const up = await uploadFileToS3(dayStr, imei, path.join(dayDir, f));
        uploaded++; packets += up.count;
      } catch (e) {
        errors++;
        console.error(`[UPLOAD] ${dayStr}/${imei}: ${e.message}`);
      }
    }));
    if ((i / CONCURRENCY) % 20 === 0) console.log(`[UPLOAD] ${dayStr}: ${Math.min(i + CONCURRENCY, files.length)}/${files.length} files, ${packets} packets`);
  }
  console.log(`[UPLOAD] ${dayStr} DONE: ${uploaded} files, ${packets} packets, ${errors} errors`);
  return { uploaded, packets, errors };
}

async function main() {
  const client = await pool.connect();
  const summary = {};
  try {
    fs.mkdirSync(WORKDIR, { recursive: true });
    for (const dayStr of DAYS) {
      console.log(`\n===== ${dayStr} =====`);
      const { dayDir, counts, total } = await scanDay(client, dayStr);
      const up = await uploadDay(dayStr, dayDir, counts);
      summary[dayStr] = { scannedRows: total, imeiFiles: counts.size, ...up };
      // Free temp files after successful upload of this day
      fs.rmSync(dayDir, { recursive: true, force: true });
      console.log(`[SCAN] ${dayStr} temp files cleaned.`);
    }
    const sp = `/tmp/scan_archive_summary_${DAYS.join('_')}.json`;
    fs.writeFileSync(sp, JSON.stringify(summary, null, 2));
    console.log(`[SCAN] Summary: ${sp}`);
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch(e => { console.error('[SCAN] FATAL', e); process.exit(1); });
