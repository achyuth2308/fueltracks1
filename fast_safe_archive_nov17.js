const { Pool } = require('pg');
const env = require('/home/ubuntu/fueltracks1/backend/config/env');
const { uploadRawPacketsToS3, BUCKET_NAME } = require('/home/ubuntu/fueltracks1/backend/services/rawPacketArchiveService');

const pool = new Pool({
  host: env.DB_HOST || '127.0.0.1',
  port: parseInt(env.DB_PORT, 10) || 5432,
  database: env.DB_NAME || 'fueltracks_restore_test',
  user: env.DB_USER || 'fuel',
  password: env.DB_PASS,
  max: 12,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
  options: '-c statement_timeout=0'
});

const TARGET_DATE = '2026-11-17';
const DAY_START = '2026-11-17 00:00:00';
const DAY_END = '2026-11-18 00:00:00';
const START_ID = 539965553;
const END_ID = 555283682;
const CONCURRENCY = 10;
const DELETE_CHUNK_SIZE = 50000;

async function runFastArchiveAndPrune() {
  console.log('================================================================');
  console.log(`[FAST-ARCHIVE] Target: ${TARGET_DATE} (Start ID: ${START_ID}, End ID: ${END_ID})`);
  console.log(`[FAST-ARCHIVE] Destination: s3://${BUCKET_NAME}/raw_packets/${TARGET_DATE}/`);
  console.log('================================================================');

  const mainClient = await pool.connect();
  const startTime = Date.now();

  try {
    // 1. Get all vehicle IMEIs
    console.log('[FAST-ARCHIVE] Fetching vehicle IMEIs...');
    const vehRes = await mainClient.query(
      `SELECT DISTINCT imei FROM vehicles WHERE imei IS NOT NULL AND TRIM(imei) != ''`
    );
    const imeis = vehRes.rows.map(r => String(r.imei).trim());
    console.log(`[FAST-ARCHIVE] Found ${imeis.length} registered vehicles to process.`);

    // 2. Parallel S3 Archival
    console.log(`\n[FAST-ARCHIVE] Starting parallel S3 upload (Concurrency: ${CONCURRENCY})...`);
    let totalUploadedVehicles = 0;
    let totalUploadedPackets = 0;
    let totalCompressedBytes = 0;
    let processedCount = 0;
    let queueIdx = 0;

    async function worker(workerId) {
      const client = await pool.connect();
      try {
        while (queueIdx < imeis.length) {
          const idx = queueIdx++;
          const imei = imeis[idx];

          try {
            const packetsRes = await client.query(
              `SELECT id, imei, raw, parsed, error, received_at, packet_type, device_time, odometer, raw_hex, parsed_data
               FROM raw_packets
               WHERE imei = $1 AND received_at >= $2::timestamp AND received_at < $3::timestamp
               ORDER BY received_at ASC, id ASC`,
              [imei, DAY_START, DAY_END]
            );

            if (packetsRes.rows.length > 0) {
              const res = await uploadRawPacketsToS3(TARGET_DATE, imei, packetsRes.rows);
              if (res.uploaded) {
                totalUploadedVehicles++;
                totalUploadedPackets += res.count;
                totalCompressedBytes += res.compressedBytes;
              }
            }
          } catch (err) {
            console.error(`[FAST-ARCHIVE] [Worker ${workerId}] Error on IMEI ${imei}:`, err.message);
          }

          processedCount++;
          if (processedCount % 100 === 0 || processedCount === imeis.length) {
            const pct = ((processedCount / imeis.length) * 100).toFixed(1);
            const mb = (totalCompressedBytes / (1024 * 1024)).toFixed(2);
            console.log(`[FAST-ARCHIVE] Progress: ${processedCount}/${imeis.length} vehicles (${pct}%) | Archived: ${totalUploadedVehicles} vehicles, ${totalUploadedPackets} packets (${mb} MB)`);
          }
        }
      } finally {
        client.release();
      }
    }

    const workers = [];
    for (let w = 0; w < CONCURRENCY; w++) {
      workers.push(worker(w));
    }
    await Promise.all(workers);

    const uploadElapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`\n================================================================`);
    console.log(`[FAST-ARCHIVE] S3 UPLOAD COMPLETE in ${uploadElapsed}s!`);
    console.log(`[FAST-ARCHIVE] Vehicles Archived: ${totalUploadedVehicles}`);
    console.log(`[FAST-ARCHIVE] Packets Uploaded: ${totalUploadedPackets}`);
    console.log(`[FAST-ARCHIVE] S3 Compressed Data: ${(totalCompressedBytes / (1024 * 1024)).toFixed(2)} MB`);
    console.log(`================================================================`);

    if (totalUploadedPackets === 0) {
      console.warn('[FAST-ARCHIVE] WARNING: 0 packets were uploaded! Aborting pruning to prevent data loss.');
      return;
    }

    // 3. Fast Surgical ID-Windowed Prune
    console.log(`\n[FAST-ARCHIVE] Starting high-speed surgical prune for ${TARGET_DATE}...`);
    console.log(`[FAST-ARCHIVE] Range: ID [${START_ID} .. ${END_ID}] in chunks of ${DELETE_CHUNK_SIZE}`);

    let currentId = START_ID;
    let totalDeleted = 0;
    const pruneStart = Date.now();

    while (currentId < END_ID) {
      const nextId = Math.min(currentId + DELETE_CHUNK_SIZE, END_ID);

      const delRes = await mainClient.query(
        `DELETE FROM raw_packets
         WHERE id >= $1 AND id < $2
           AND received_at < $3::timestamp`,
        [currentId, nextId, DAY_END]
      );

      const deleted = delRes.rowCount || 0;
      totalDeleted += deleted;

      if (totalDeleted % 500000 === 0 || currentId + DELETE_CHUNK_SIZE >= END_ID) {
        const pct = (((currentId - START_ID) / (END_ID - START_ID)) * 100).toFixed(1);
        const delElapsed = ((Date.now() - pruneStart) / 1000).toFixed(1);
        console.log(`[FAST-ARCHIVE] Pruned [${currentId}..${nextId}] | Total deleted: ${totalDeleted} rows (${pct}%, ${delElapsed}s)`);
      }

      currentId = nextId;
      // Gentle pause to release locks and allow live GPS traffic
      await new Promise(r => setTimeout(r, 30));
    }

    const totalPruneSec = ((Date.now() - pruneStart) / 1000).toFixed(1);
    console.log(`\n[FAST-ARCHIVE] PRUNING COMPLETE! Removed ${totalDeleted} rows in ${totalPruneSec}s.`);

    // 4. Run VACUUM ANALYZE to reclaim space
    console.log('\n[FAST-ARCHIVE] Running VACUUM (ANALYZE) raw_packets to release internal space...');
    await mainClient.query('VACUUM (ANALYZE) raw_packets');
    console.log('[FAST-ARCHIVE] VACUUM complete! Free space is now available for new incoming packets.');

    const totalTimeSec = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`\n[FAST-ARCHIVE] SUCCESS! Entire archival and cleanup finished in ${totalTimeSec} seconds.`);

  } catch (err) {
    console.error('[FAST-ARCHIVE] Fatal error:', err);
  } finally {
    mainClient.release();
    await pool.end();
  }
}

runFastArchiveAndPrune().then(() => {
  console.log('[FAST-ARCHIVE] Process finished cleanly.');
  process.exit(0);
}).catch(err => {
  console.error('[FAST-ARCHIVE] Process failed:', err);
  process.exit(1);
});
