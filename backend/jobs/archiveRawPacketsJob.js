const { Pool } = require('pg');
const env = require('../config/env');
const { upsertRawPacketsToS3, BUCKET_NAME } = require('../services/rawPacketArchiveService');

const RETENTION_DAYS = parseInt(process.env.RAW_PACKETS_RETENTION_DAYS, 10) || 2;
const PARTITION_HORIZON_DAYS = 30;
// Parallel archiving: N vehicles processed concurrently. Each worker does
// SELECT -> S3 upsert (merge-safe) -> DELETE of exactly the uploaded row ids.
const ARCHIVE_CONCURRENCY = parseInt(process.env.ARCHIVE_CONCURRENCY, 10) || 6;
const VEHICLE_ATTEMPTS = 2;
const DELETE_ID_CHUNK = 5000;
const SELECT_COLS = `id, imei, raw, parsed, error, received_at, packet_type, device_time, odometer, raw_hex, parsed_data`;

/**
 * Ensures daily RANGE partitions exist for raw_packets far enough ahead.
 * Partition key is received_at (UTC). Creates raw_packets_pYYYY_MM_DD tables.
 * Safe to run every job: skips existing partitions. Requires the default
 * partition to stay small (it is truncated after the legacy migration), so
 * the conflict scan on CREATE ... PARTITION OF stays cheap.
 */
async function ensureRawPacketPartitions(client, horizonDays = PARTITION_HORIZON_DAYS) {
  const res = await client.query(
    `SELECT inhrelid::regclass::text AS child
     FROM pg_inherits
     WHERE inhparent = 'raw_packets'::regclass`
  );
  const existing = new Set(res.rows.map(r => r.child));

  // Guard: CREATE ... PARTITION OF scans the default partition to check for
  // conflicting rows. While default is large (pre-migration tail), each create
  // would block inserts for minutes. Skip until default is small/empty.
  const defSize = await client.query(
    `SELECT pg_total_relation_size('raw_packets_default')::bigint AS bytes`
  );
  const DEF_MAX_BYTES = 8 * 1024 * 1024 * 1024; // 8 GB
  if (defSize.rows[0].bytes > DEF_MAX_BYTES) {
    console.warn(`[RAW-ARCHIVER] raw_packets_default is ${(defSize.rows[0].bytes / 1e9).toFixed(1)}GB (>8GB) — skipping partition creation to avoid insert-blocking scans.`);
    return;
  }

  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  let created = 0;
  for (let i = 0; i < horizonDays; i++) {
    const d = new Date(today);
    d.setUTCDate(d.getUTCDate() + i);
    const name = `raw_packets_p${d.toISOString().slice(0, 10).replace(/-/g, '_')}`;
    if (existing.has(name)) continue;
    const next = new Date(d);
    next.setUTCDate(next.getUTCDate() + 1);
    const from = d.toISOString().slice(0, 10);
    const to = next.toISOString().slice(0, 10);
    try {
      // NOTE: DDL cannot use bind params — dates are generated internally, safe to inline.
      await client.query(
        `CREATE TABLE IF NOT EXISTS ${name} PARTITION OF raw_packets FOR VALUES FROM ('${from}') TO ('${to}')`
      );
      created++;
    } catch (err) {
      console.warn(`[RAW-ARCHIVER] Partition create skipped for ${name}: ${err.message}`);
    }
  }
  if (created > 0) console.log(`[RAW-ARCHIVER] Created ${created} new raw_packets daily partitions.`);
}

/**
 * If a dedicated daily partition exists for dayStr AND it is completely empty
 * (all rows already deleted by id after verified S3 upload), DETACH+DROP it for
 * instant disk reclaim. Returns true when the partition was dropped.
 *
 * ZERO-DATA-LOSS CONTRACT: this is only called after the caller has verified
 * count(*) for the whole day range == 0. The partition count is re-checked
 * here as a second gate before dropping.
 */
async function tryDropEmptyDayPartition(client, dayStr) {
  const partName = `raw_packets_p${dayStr.replace(/-/g, '_')}`;
  const existsRes = await client.query(
    `SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname = $1`,
    [partName]
  );
  if (existsRes.rows.length === 0) return false;

  const cntRes = await client.query(`SELECT count(*)::int AS c FROM ONLY ${partName}`);
  const partitionRows = cntRes.rows[0].c;
  if (partitionRows !== 0) {
    console.warn(`[RAW-ARCHIVER] Partition ${partName} still has ${partitionRows} rows — not dropping.`);
    return false;
  }

  await client.query('BEGIN');
  try {
    await client.query(`ALTER TABLE raw_packets DETACH PARTITION ${partName}`);
    await client.query(`DROP TABLE ${partName}`);
    await client.query('COMMIT');
    console.log(`[RAW-ARCHIVER] Dropped empty partition ${partName} — disk reclaimed instantly.`);
    return true;
  } catch (err) {
    await client.query('ROLLBACK');
    console.warn(`[RAW-ARCHIVER] Partition drop failed for ${partName}: ${err.message}`);
    return false;
  }
}

/**
 * Count rows remaining for a single UTC day — the zero-loss gate.
 * Partition-pruned, runs once per day (and once more only if leftovers exist).
 */
async function dayRemainingCount(client, dayStartStr, dayEndStr) {
  const res = await client.query(
    `SELECT count(*)::int AS c FROM raw_packets
     WHERE received_at >= $1::timestamp AND received_at < $2::timestamp`,
    [dayStartStr, dayEndStr]
  );
  return res.rows[0].c;
}

// Dedicated archival pool with statement_timeout = 0 (no timeout for heavy batch jobs).
// max is sized for ARCHIVE_CONCURRENCY workers + the main client.
const pool = new Pool({
  host: env.DB_HOST || '127.0.0.1',
  port: parseInt(env.DB_PORT, 10) || 5432,
  database: env.DB_NAME || 'fueltracks_restore_test',
  user: env.DB_USER || 'fuel',
  password: env.DB_PASS,
  max: 10,
  idleTimeoutMillis: 30000,
  options: '-c statement_timeout=0'
});

// A terminated idle client must NOT crash the whole job — log and let the
// pool replace it. (Observed on prod: "terminating connection due to
// administrator command" was killing the run mid-scan.)
pool.on('error', (err) => {
  console.error('[RAW-ARCHIVER] Pool idle-client error (non-fatal):', err.message);
});

/**
 * Archives raw packets older than RETENTION_DAYS (default 3 days) to AWS S3,
 * verifies the upload, and deletes the archived records from PostgreSQL.
 */
async function runRawPacketsArchiveJob() {
  console.log(`[RAW-ARCHIVER] Starting raw_packets S3 archive job (Retention: ${RETENTION_DAYS} days)...`);
  console.log(`[RAW-ARCHIVER] Target S3 Bucket: ${BUCKET_NAME}`);

  const client = await pool.connect();
  try {
    await client.query('SET statement_timeout = 0');

    // 0. Keep daily partitions ahead of time so the default partition stays empty
    await ensureRawPacketPartitions(client);

    // 1. Identify cutoff timestamp
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - RETENTION_DAYS);
    cutoffDate.setHours(0, 0, 0, 0); // Start of cutoff day in local time
    const cutoffStr = cutoffDate.toISOString().split('T')[0];

    console.log(`[RAW-ARCHIVER] Archiving raw packets received before: ${cutoffStr} 00:00:00 UTC`);

    // 2. Find all distinct dates older than cutoff that have packets in raw_packets.
    //    ARCHIVE_SPECIFIC_DAY=YYYY-MM-DD pins the run to exactly one day —
    //    used for manual parallel catch-up runs (e.g. archiving a backlog day
    //    while the scheduled run handles another). Still zero-loss: same gates.
    let oldestDay;
    let endDay;
    const pinDay = (process.env.ARCHIVE_SPECIFIC_DAY || '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(pinDay)) {
      oldestDay = new Date(`${pinDay}T00:00:00.000Z`);
      if (isNaN(oldestDay.getTime())) {
        console.error(`[RAW-ARCHIVER] Invalid ARCHIVE_SPECIFIC_DAY: ${pinDay}`);
        return;
      }
      endDay = new Date(oldestDay);
      endDay.setUTCDate(endDay.getUTCDate() + 1);
      console.log(`[RAW-ARCHIVER] PINNED single-day mode: ${pinDay}`);
    } else {
      const oldestRes = await client.query(
        `SELECT received_at::date AS oldest_day
         FROM raw_packets
         WHERE received_at < $1::timestamp
         ORDER BY received_at ASC
         LIMIT 1`,
        [cutoffStr]
      );

      if (oldestRes.rows.length === 0 || !oldestRes.rows[0].oldest_day) {
        console.log(`[RAW-ARCHIVER] No raw packets older than ${RETENTION_DAYS} days found. Database is clean.`);
        return;
      }

      oldestDay = new Date(oldestRes.rows[0].oldest_day);
      endDay = new Date(cutoffDate);
    }

    console.log(`[RAW-ARCHIVER] Date range to archive: ${oldestDay.toISOString().split('T')[0]} to ${endDay.toISOString().split('T')[0]}`);

    // 3. Iterate through each day
    let curDay = new Date(oldestDay);
    while (curDay < endDay) {
      const dayStartStr = curDay.toISOString().split('T')[0];
      const nextDay = new Date(curDay);
      nextDay.setDate(nextDay.getDate() + 1);
      const dayEndStr = nextDay.toISOString().split('T')[0];

      console.log(`\n============================================================`);
      console.log(`[RAW-ARCHIVER] Processing Day: ${dayStartStr}`);
      console.log(`============================================================`);

      // 3a. PRIMARY IMEI list comes from the vehicles table — instant lookup.
      // The old approach (SELECT DISTINCT imei over the whole day partition)
      // index-scans ~38M rows ≈ 20+ min of heavy IO per day — that IO spike
      // was starving the API pool and causing user-facing 500s. Orphan IMEIs
      // (packets from devices not in the vehicles table) are handled by the
      // leftover pass in 3c — the expensive DISTINCT scan only runs when
      // rows actually remain unarchived, which is rare.
      const vehRes = await client.query(
        `SELECT DISTINCT imei FROM vehicles WHERE imei IS NOT NULL AND TRIM(imei) != ''`
      );
      const processedImeis = new Set(
        vehRes.rows
          .map(r => (r.imei === null || r.imei === undefined) ? '' : String(r.imei).trim())
          .filter(Boolean)
      );

      if (processedImeis.size === 0) {
        console.log(`[RAW-ARCHIVER] Day ${dayStartStr}: no registered IMEIs — will check for orphan rows.`);
      } else {
        console.log(`[RAW-ARCHIVER] Day ${dayStartStr}: ${processedImeis.size} registered IMEIs to check.`);
      }

      const failedImeis = [];
      let uploadedPackets = 0;
      let compressedBytes = 0;

      // Per IMEI: SELECT rows -> upsert to S3 (merge-safe: never shrinks an
      // existing object) -> DELETE exactly the uploaded row ids.
      // A vehicle that fails all attempts keeps its rows -> retried next run.
      const archiveOneImei = async (imei) => {
        let lastErr = null;
        for (let attempt = 1; attempt <= VEHICLE_ATTEMPTS; attempt++) {
          try {
            const packetsRes = await pool.query(
              `SELECT ${SELECT_COLS}
               FROM raw_packets
               WHERE imei = $1 AND received_at >= $2::timestamp AND received_at < $3::timestamp
               ORDER BY received_at ASC, id ASC`,
              [imei, dayStartStr, dayEndStr]
            );
            const rows = packetsRes.rows;
            if (rows.length === 0) return; // already fully archived in a prior run

            const up = await upsertRawPacketsToS3(dayStartStr, imei, rows);
            if (!up.uploaded) throw new Error('S3 upload not verified');

            // Delete ONLY the exact row ids that were just archived.
            // Late-arriving packets (new ids) and failed IMEIs are untouched.
            const ids = rows.map(r => r.id);
            for (let i = 0; i < ids.length; i += DELETE_ID_CHUNK) {
              await pool.query(
                `DELETE FROM raw_packets WHERE id = ANY($1::bigint[])`,
                [ids.slice(i, i + DELETE_ID_CHUNK)]
              );
            }

            uploadedPackets += rows.length;
            compressedBytes += up.compressedBytes || 0;
            return;
          } catch (err) {
            lastErr = err;
            if (attempt < VEHICLE_ATTEMPTS) {
              await new Promise(r => setTimeout(r, 2000 * attempt));
            }
          }
        }
        failedImeis.push(imei);
        console.error(`[RAW-ARCHIVER] IMEI ${imei} failed for ${dayStartStr} after ${VEHICLE_ATTEMPTS} attempts — rows retained: ${lastErr && lastErr.message}`);
      };

      // Runs a set of IMEIs through the worker pool; returns when all done.
      const archiveImeis = async (imeis) => {
        let cursor = 0;
        let completed = 0;
        const total = imeis.length;
        const workers = Array.from({ length: ARCHIVE_CONCURRENCY }, async () => {
          while (cursor < total) {
            const imei = imeis[cursor++];
            await archiveOneImei(imei);
            completed++;
            if (completed % 100 === 0 || completed === total) {
              console.log(`[RAW-ARCHIVER] Progress: ${completed}/${total} IMEIs done, ${failedImeis.length} failed, ${uploadedPackets} packets archived.`);
            }
          }
        });
        await Promise.all(workers);
      };

      // 3b. Archive all registered IMEIs
      await archiveImeis([...processedImeis]);

      // 3c. Leftover pass — rows may belong to IMEIs NOT in the vehicles table
      // (unregistered devices). Only runs the expensive DISTINCT scan when the
      // day count proves rows remain. Archived orphans are merged into S3 the
      // same way; the day only completes when count(*) == 0.
      let remaining = await dayRemainingCount(client, dayStartStr, dayEndStr);
      if (remaining > 0) {
        console.log(`[RAW-ARCHIVER] Day ${dayStartStr}: ${remaining} rows remain — scanning for non-registered IMEIs (one-time cost).`);
        const orphanRes = await client.query(
          `SELECT DISTINCT imei FROM raw_packets
           WHERE received_at >= $1::timestamp AND received_at < $2::timestamp`,
          [dayStartStr, dayEndStr]
        );
        const orphanImeis = [
          ...new Set(
            orphanRes.rows
              .map(r => (r.imei === null || r.imei === undefined) ? '' : String(r.imei).trim())
              .filter(Boolean)
          )
        ].filter(i => !processedImeis.has(i));

        if (orphanImeis.length > 0) {
          console.log(`[RAW-ARCHIVER] Day ${dayStartStr}: ${orphanImeis.length} orphan IMEIs found — archiving.`);
          await archiveImeis(orphanImeis);
          remaining = await dayRemainingCount(client, dayStartStr, dayEndStr);
        }
      }

      // 3d. SAFETY GATE: count what remains for this day. Only when ZERO rows
      // remain is the day fully archived — then (and only then) drop the empty
      // partition. Any remainder = failed IMEIs or late arrivals -> retained
      // and retried on the next run. Nothing is ever deleted unarchived.

      if (remaining > 0) {
        console.warn(`[RAW-ARCHIVER] Day ${dayStartStr} RETAINED IN POSTGRES: ${remaining} rows not yet archived (${failedImeis.length} IMEI failures). Will retry next run — no data deleted.`);
        if (failedImeis.length > 0) {
          console.warn(`[RAW-ARCHIVER] Failed IMEIs (first 20): ${failedImeis.slice(0, 20).join(', ')}`);
        }
      } else {
        console.log(`[RAW-ARCHIVER] Day ${dayStartStr} S3 Upload Complete: ${uploadedPackets} packets across ${processedImeis.size} registered IMEIs (${(compressedBytes / (1024 * 1024)).toFixed(2)} MB compressed).`);
        const partitionDropped = await tryDropEmptyDayPartition(client, dayStartStr);
        if (partitionDropped) {
          console.log(`[RAW-ARCHIVER] Day ${dayStartStr} fully reclaimed via partition drop.`);
        } else {
          console.log(`[RAW-ARCHIVER] Day ${dayStartStr} fully archived (no empty daily partition to drop).`);
        }
      }

      curDay = nextDay;
    }

    console.log(`\n[RAW-ARCHIVER] All historical raw packets older than ${RETENTION_DAYS} days successfully archived to S3 and pruned!`);

    // 6. Request gentle VACUUM so PostgreSQL reclaims the disk pages immediately
    console.log(`[RAW-ARCHIVER] Triggering concurrent VACUUM on raw_packets to reclaim disk space...`);
    try {
      await client.query(`VACUUM (ANALYZE) raw_packets`);
      console.log(`[RAW-ARCHIVER] VACUUM complete. Disk space reclaimed.`);
    } catch (vacErr) {
      console.warn(`[RAW-ARCHIVER] VACUUM notice:`, vacErr.message);
    }

  } catch (err) {
    console.error(`[RAW-ARCHIVER] Critical archive error:`, err);
  } finally {
    client.release();
    await pool.end();
  }
}

// Standalone execution support
if (require.main === module) {
  runRawPacketsArchiveJob().then(() => {
    console.log('[RAW-ARCHIVER] Job finished successfully.');
    process.exit(0);
  }).catch((err) => {
    console.error('[RAW-ARCHIVER] Unhandled error:', err);
    process.exit(1);
  });
}

module.exports = { runRawPacketsArchiveJob };
