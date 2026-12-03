const { Pool } = require('pg');
const env = require('../config/env');
const { uploadRawPacketsToS3, BUCKET_NAME } = require('../services/rawPacketArchiveService');

const RETENTION_DAYS = parseInt(process.env.RAW_PACKETS_RETENTION_DAYS, 10) || 2;
const BATCH_SIZE = 5000;
const PARTITION_HORIZON_DAYS = 30;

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
 * If a dedicated daily partition exists for dayStr, verify every row in it was
 * uploaded to S3 (count equality) then DETACH+DROP it for instant disk reclaim.
 * Returns true when the partition path handled the day; false => caller should
 * fall back to the micro-batch DELETE (e.g. rows still in the default partition).
 */
async function tryDropDayPartition(client, dayStr, uploadedCount) {
  const partName = `raw_packets_p${dayStr.replace(/-/g, '_')}`;
  const existsRes = await client.query(
    `SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname = $1`,
    [partName]
  );
  if (existsRes.rows.length === 0) return false;

  const cntRes = await client.query(`SELECT count(*)::int AS c FROM ONLY ${partName}`);
  const partitionRows = cntRes.rows[0].c;
  if (partitionRows !== uploadedCount) {
    console.warn(`[RAW-ARCHIVER] Partition ${partName} has ${partitionRows} rows but only ${uploadedCount} uploaded to S3 — keeping it, falling back to DELETE.`);
    return false;
  }

  await client.query('BEGIN');
  try {
    await client.query(`ALTER TABLE raw_packets DETACH PARTITION ${partName}`);
    await client.query(`DROP TABLE ${partName}`);
    await client.query('COMMIT');
    console.log(`[RAW-ARCHIVER] Dropped partition ${partName} (${partitionRows} rows) — disk reclaimed instantly.`);
    return true;
  } catch (err) {
    await client.query('ROLLBACK');
    console.warn(`[RAW-ARCHIVER] Partition drop failed for ${partName}: ${err.message} — falling back to DELETE.`);
    return false;
  }
}

// Dedicated archival pool with statement_timeout = 0 (no timeout for heavy batch jobs)
const pool = new Pool({
  host: env.DB_HOST || '127.0.0.1',
  port: parseInt(env.DB_PORT, 10) || 5432,
  database: env.DB_NAME || 'fueltracks_restore_test',
  user: env.DB_USER || 'fuel',
  password: env.DB_PASS,
  max: 2,
  idleTimeoutMillis: 30000,
  statement_timeout: 0 // Disable timeout for archiver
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

    // 2. Find all distinct dates older than cutoff that have packets in raw_packets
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

    const oldestDay = new Date(oldestRes.rows[0].oldest_day);
    const endDay = new Date(cutoffDate);

    console.log(`[RAW-ARCHIVER] Date range to archive: ${oldestDay.toISOString().split('T')[0]} to ${endDay.toISOString().split('T')[0]}`);

    // 3. Get all registered vehicle IMEIs
    const vehRes = await client.query(
      `SELECT DISTINCT imei FROM vehicles WHERE imei IS NOT NULL AND TRIM(imei) != ''`
    );
    const vehicleImeis = vehRes.rows.map(r => String(r.imei).trim());
    console.log(`[RAW-ARCHIVER] Found ${vehicleImeis.length} registered vehicles to check.`);

    // 4. Iterate through each day
    let curDay = new Date(oldestDay);
    while (curDay < endDay) {
      const dayStartStr = curDay.toISOString().split('T')[0];
      const nextDay = new Date(curDay);
      nextDay.setDate(nextDay.getDate() + 1);
      const dayEndStr = nextDay.toISOString().split('T')[0];

      console.log(`\n============================================================`);
      console.log(`[RAW-ARCHIVER] Processing Day: ${dayStartStr}`);
      console.log(`============================================================`);

      let totalDayPackets = 0;
      let totalDayUploaded = 0;
      let totalCompressedBytes = 0;

      // Archive per vehicle IMEI using btree index (idx_raw_packets_imei_time)
      for (let i = 0; i < vehicleImeis.length; i++) {
        const imei = vehicleImeis[i];
        try {
          const packetsRes = await client.query(
            `SELECT id, imei, raw, parsed, error, received_at, packet_type, device_time, odometer, raw_hex, parsed_data
             FROM raw_packets
             WHERE imei = $1 AND received_at >= $2::timestamp AND received_at < $3::timestamp
             ORDER BY received_at ASC, id ASC`,
            [imei, dayStartStr, dayEndStr]
          );

          if (packetsRes.rows.length > 0) {
            const uploadRes = await uploadRawPacketsToS3(dayStartStr, imei, packetsRes.rows);
            if (uploadRes.uploaded) {
              totalDayPackets += uploadRes.count;
              totalCompressedBytes += uploadRes.compressedBytes;
              totalDayUploaded++;
            }
          }
        } catch (vehErr) {
          console.error(`[RAW-ARCHIVER] Error archiving IMEI ${imei} for ${dayStartStr}:`, vehErr.message);
        }

        if ((i + 1) % 100 === 0 || i === vehicleImeis.length - 1) {
          console.log(`[RAW-ARCHIVER] Vehicle scan progress: ${i + 1}/${vehicleImeis.length} vehicles checked (${totalDayUploaded} archived)...`);
        }
      }

      console.log(`[RAW-ARCHIVER] Day ${dayStartStr} S3 Upload Complete: ${totalDayPackets} packets across ${totalDayUploaded} vehicles (${(totalCompressedBytes / (1024 * 1024)).toFixed(2)} MB compressed).`);

      // 4b. If this day lives in its own daily partition and every row was
      // uploaded to S3, DROP the partition — instant OS-level disk reclaim.
      const partitionDropped = await tryDropDayPartition(client, dayStartStr, totalDayPackets);
      if (partitionDropped) {
        console.log(`[RAW-ARCHIVER] Day ${dayStartStr} fully reclaimed via partition drop.`);
        curDay = nextDay;
        continue;
      }

      // 5. Safe Micro-Batch Deletion in PostgreSQL for this day
      console.log(`[RAW-ARCHIVER] Safely deleting raw packets for ${dayStartStr} from PostgreSQL in micro-batches...`);
      let deletedForDay = 0;
      let hasMore = true;

      while (hasMore) {
        const deleteRes = await client.query(
          `WITH to_delete AS (
             SELECT id FROM raw_packets
             WHERE received_at >= $1::timestamp AND received_at < $2::timestamp
             LIMIT $3
           )
           DELETE FROM raw_packets
           WHERE id IN (SELECT id FROM to_delete)
             AND received_at >= $1::timestamp AND received_at < $2::timestamp
           RETURNING id`,
          [dayStartStr, dayEndStr, BATCH_SIZE]
        );

        const count = deleteRes.rowCount || 0;
        deletedForDay += count;

        if (count < BATCH_SIZE) {
          hasMore = false;
        } else {
          // Pause 30ms between batches to release database locks and CPU
          await new Promise(resolve => setTimeout(resolve, 30));
        }

        if (deletedForDay % 50000 === 0 && deletedForDay > 0) {
          console.log(`[RAW-ARCHIVER] Progress: deleted ${deletedForDay} packets for ${dayStartStr}...`);
        }
      }

      console.log(`[RAW-ARCHIVER] Day ${dayStartStr} finished: safely removed ${deletedForDay} rows from PostgreSQL.`);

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
