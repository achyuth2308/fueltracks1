/**
 * One-off Phase-2 migration: archive raw_packets_legacy (detached 163GB table,
 * received_at 2026-11-29 .. 2026-12-02 ~17:30 UTC) plus the Dec-2 remainder now
 * sitting in raw_packets_default to S3, using the SAME per-IMEI-per-day
 * gzipped-JSON format as archiveRawPacketsJob.js.
 *
 * Usage: node archive_legacy_days.js 2026-11-29 2026-11-30 2026-12-01 2026-12-02
 * Writes a JSON summary to /tmp/legacy_archive_summary.json
 * DOES NOT delete anything — verification + drop is a separate manual step.
 */
const { Pool } = require('pg');
const env = require('../config/env');
const { uploadRawPacketsToS3 } = require('../services/rawPacketArchiveService');

const pool = new Pool({
  host: env.DB_HOST || '127.0.0.1',
  port: parseInt(env.DB_PORT, 10) || 5432,
  database: env.DB_NAME || 'fueltracks_restore_test',
  user: env.DB_USER || 'fuel',
  password: env.DB_PASS,
  max: 2,
  statement_timeout: 0
});

const DAYS = process.argv.slice(2).filter(a => !a.startsWith('--'));
const shardArg = process.argv.find(a => a.startsWith('--shard='));
const [SHARD_INDEX, SHARD_COUNT] = shardArg ? shardArg.split('=')[1].split('/').map(Number) : [0, 1];
if (DAYS.length === 0) {
  console.error('Usage: node archive_legacy_days.js YYYY-MM-DD [YYYY-MM-DD ...] [--shard=K/N]');
  process.exit(1);
}

const SELECT_COLS = `id, imei, raw, parsed, error, received_at, packet_type, device_time, odometer, raw_hex, parsed_data`;

async function fetchDayRows(client, table, imei, dayStart, dayEnd) {
  const res = await client.query(
    `SELECT ${SELECT_COLS} FROM ${table}
     WHERE imei = $1 AND received_at >= $2::timestamp AND received_at < $3::timestamp
     ORDER BY received_at ASC, id ASC`,
    [imei, dayStart, dayEnd]
  );
  return res.rows;
}

async function main() {
  const client = await pool.connect();
  const summary = {};
  try {
    await client.query('SET statement_timeout = 0');

    const vehRes = await client.query(
      `SELECT DISTINCT imei FROM vehicles WHERE imei IS NOT NULL AND TRIM(imei) != ''`
    );
    const imeis = vehRes.rows.map(r => String(r.imei).trim());
    console.log(`[LEGACY-ARCHIVE] ${imeis.length} registered IMEIs, days: ${DAYS.join(', ')}`);

    // Also capture IMEIs present in legacy that are NOT in vehicles table,
    // so no row is silently skipped (uploaded under its own imei key).
    const legacyImeiRes = await client.query(
      `SELECT DISTINCT imei FROM raw_packets_legacy WHERE imei IS NOT NULL AND TRIM(imei) != ''`
    );
    const defImeiRes = await client.query(
      `SELECT DISTINCT imei FROM raw_packets_default WHERE imei IS NOT NULL AND TRIM(imei) != ''`
    );
    const allImeis = new Set(imeis);
    for (const r of legacyImeiRes.rows) allImeis.add(String(r.imei).trim());
    for (const r of defImeiRes.rows) allImeis.add(String(r.imei).trim());
    const imeiList = Array.from(allImeis).sort();
    const shardImeis = imeiList.filter((_, idx) => idx % SHARD_COUNT === SHARD_INDEX);
    console.log(`[LEGACY-ARCHIVE] shard ${SHARD_INDEX}/${SHARD_COUNT}: ${shardImeis.length} of ${imeiList.length} IMEIs, days: ${DAYS.join(', ')}`);

    let dayIdx = 0;
    for (const dayStr of DAYS) {
      dayIdx++;
      const d = new Date(dayStr + 'T00:00:00Z');
      const next = new Date(d); next.setUTCDate(next.getUTCDate() + 1);
      const dayStart = dayStr;
      const dayEnd = next.toISOString().slice(0, 10);
      summary[dayStr] = { uploadedPackets: 0, uploadedImeis: 0, imeiCounts: {}, errors: [] };
      console.log(`\n=== Day ${dayStr} (${dayStart} -> ${dayEnd}) ===`);

      let i = 0;
      for (const imei of shardImeis) {
        i++;
        try {
          // Merge rows from legacy table and current default partition (Dec-2 tail)
          let rows = await fetchDayRows(client, 'raw_packets_legacy', imei, dayStart, dayEnd);
          const defRows = await fetchDayRows(client, 'raw_packets_default', imei, dayStart, dayEnd);
          if (defRows.length > 0) {
            rows = rows.concat(defRows).sort((a, b) =>
              new Date(a.received_at) - new Date(b.received_at) || (a.id - b.id));
          }
          if (rows.length === 0) continue;

          const up = await uploadRawPacketsToS3(dayStr, imei, rows);
          if (up.uploaded) {
            summary[dayStr].uploadedPackets += up.count;
            summary[dayStr].uploadedImeis++;
            summary[dayStr].imeiCounts[imei] = up.count;
          }
        } catch (err) {
          summary[dayStr].errors.push({ imei, error: err.message });
          console.error(`[LEGACY-ARCHIVE] ${dayStr} imei ${imei}: ${err.message}`);
        }
        if (i % 100 === 0) console.log(`[LEGACY-ARCHIVE] ${dayStr}: ${i}/${shardImeis.length} imeis scanned, ${summary[dayStr].uploadedPackets} packets uploaded`);
      }
      console.log(`[LEGACY-ARCHIVE] Day ${dayStr} DONE: ${summary[dayStr].uploadedPackets} packets, ${summary[dayStr].uploadedImeis} imeis, ${summary[dayStr].errors.length} errors`);
    }

    // DB-side row counts per day for verification (both sources)
    for (const dayStr of DAYS) {
      const d = new Date(dayStr + 'T00:00:00Z');
      const next = new Date(d); next.setUTCDate(next.getUTCDate() + 1);
      const leg = await client.query(
        `SELECT count(*)::bigint AS c FROM raw_packets_legacy WHERE received_at >= $1::timestamp AND received_at < $2::timestamp`,
        [dayStr, next.toISOString().slice(0, 10)]
      );
      const def = await client.query(
        `SELECT count(*)::bigint AS c FROM raw_packets_default WHERE received_at >= $1::timestamp AND received_at < $2::timestamp`,
        [dayStr, next.toISOString().slice(0, 10)]
      );
      summary[dayStr].dbRowsLegacy = parseInt(leg.rows[0].c);
      summary[dayStr].dbRowsDefault = parseInt(def.rows[0].c);
      summary[dayStr].dbRowsTotal = summary[dayStr].dbRowsLegacy + summary[dayStr].dbRowsDefault;
      console.log(`[LEGACY-ARCHIVE] Day ${dayStr} DB rows: legacy=${summary[dayStr].dbRowsLegacy} default=${summary[dayStr].dbRowsDefault} total=${summary[dayStr].dbRowsTotal} uploaded=${summary[dayStr].uploadedPackets}`);
    }

    const summaryPath = `/tmp/legacy_archive_summary_${DAYS.join('_')}_shard${SHARD_INDEX}of${SHARD_COUNT}.json`;
    require('fs').writeFileSync(summaryPath, JSON.stringify(summary, null, 2));
    console.log(`[LEGACY-ARCHIVE] Summary written to ${summaryPath}`);
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch(e => { console.error('[LEGACY-ARCHIVE] FATAL', e); process.exit(1); });
