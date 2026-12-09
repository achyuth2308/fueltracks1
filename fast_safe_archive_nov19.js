const { Pool } = require("pg");
const zlib = require("zlib");
const { S3Client, PutObjectCommand, HeadObjectCommand } = require("@aws-sdk/client-s3");
const env = require("/home/ubuntu/fueltracks1/backend/config/env");

const BUCKET_NAME = process.env.S3_RAW_ARCHIVE_BUCKET || "fueltracks-telemetry-archive-654059534655";
const S3_REGION = process.env.AWS_REGION || "ap-south-1";
const s3 = new S3Client({ region: S3_REGION });

const pool = new Pool({
  host: env.DB_HOST || "127.0.0.1",
  port: parseInt(env.DB_PORT, 10) || 5432,
  database: env.DB_NAME || "fueltracks_restore_test",
  user: env.DB_USER || "fuel",
  password: env.DB_PASS,
  max: 25,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
  options: "-c statement_timeout=0"
});

const TARGET_DATE = "2026-11-19";
const DAY_START = "2026-11-19 00:00:00";
const DAY_END = "2026-11-20 00:00:00";
const CONCURRENCY = 20;

async function uploadToS3(imei, packets) {
  if (!packets || packets.length === 0) return { uploaded: false, count: 0, bytes: 0 };
  const s3Key = `raw_packets/${TARGET_DATE}/${imei}.json.gz`;
  const jsonStr = JSON.stringify(packets);
  const gzBuffer = zlib.gzipSync(Buffer.from(jsonStr, "utf8"), { level: 6 });

  await s3.send(new PutObjectCommand({
    Bucket: BUCKET_NAME,
    Key: s3Key,
    Body: gzBuffer,
    ContentType: "application/json",
    ContentEncoding: "gzip",
    Metadata: {
      imei: String(imei),
      date: String(TARGET_DATE),
      packetCount: String(packets.length)
    }
  }));

  const head = await s3.send(new HeadObjectCommand({
    Bucket: BUCKET_NAME,
    Key: s3Key
  }));

  return { uploaded: true, count: packets.length, bytes: head.ContentLength || gzBuffer.length };
}

async function runTurboArchiveNov19() {
  console.log("================================================================");
  console.log(`[TURBO-ARCHIVE] Target: ${TARGET_DATE}`);
  console.log(`[TURBO-ARCHIVE] Table: raw_packets_2026_11_19`);
  console.log(`[TURBO-ARCHIVE] Destination: s3://${BUCKET_NAME}/raw_packets/${TARGET_DATE}/`);
  console.log(`[TURBO-ARCHIVE] Concurrency: ${CONCURRENCY} parallel streams`);
  console.log("================================================================");

  const mainClient = await pool.connect();
  const startTime = Date.now();

  try {
    console.log("[TURBO-ARCHIVE] Fetching active IMEIs from database...");
    const vehRes = await mainClient.query(
      `SELECT DISTINCT imei FROM vehicles WHERE imei IS NOT NULL AND TRIM(imei) != '' ORDER BY imei`
    );
    const imeis = vehRes.rows.map(r => String(r.imei).trim());
    console.log(`[TURBO-ARCHIVE] Processing ${imeis.length} registered vehicles across ${CONCURRENCY} workers...`);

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
            const res = await client.query(
              `SELECT id, imei, raw, parsed, error, received_at, packet_type, device_time, odometer, raw_hex, parsed_data
               FROM raw_packets_2026_11_19
               WHERE imei = $1 AND received_at >= $2::timestamp AND received_at < $3::timestamp
               ORDER BY received_at ASC, id ASC`,
              [imei, DAY_START, DAY_END]
            );

            if (res.rows.length > 0) {
              const up = await uploadToS3(imei, res.rows);
              if (up.uploaded) {
                totalUploadedVehicles++;
                totalUploadedPackets += up.count;
                totalCompressedBytes += up.bytes;
              }
            }
          } catch (err) {
            console.error(`[Worker ${workerId}] Error on IMEI ${imei}:`, err.message);
          }

          processedCount++;
          if (processedCount % 50 === 0 || processedCount === imeis.length) {
            const pct = ((processedCount / imeis.length) * 100).toFixed(1);
            const mb = (totalCompressedBytes / (1024 * 1024)).toFixed(2);
            const elapsed = ((Date.now() - startTime) / 1000).toFixed(0);
            console.log(`[TURBO-ARCHIVE] Progress: ${processedCount}/${imeis.length} (${pct}%) | Archived: ${totalUploadedVehicles} vehicles, ${totalUploadedPackets} packets (${mb} MB) | Elapsed: ${elapsed}s`);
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

    const totalTimeSec = ((Date.now() - startTime) / 1000).toFixed(1);
    const totalMb = (totalCompressedBytes / (1024 * 1024)).toFixed(2);
    console.log("================================================================");
    console.log(`[TURBO-ARCHIVE] STEP 1 COMPLETE!`);
    console.log(`[TURBO-ARCHIVE] Uploaded: ${totalUploadedVehicles} vehicles, ${totalUploadedPackets} packets (${totalMb} MB) in ${totalTimeSec}s`);
    console.log("================================================================");
  } catch (err) {
    console.error("[TURBO-ARCHIVE] Fatal error:", err);
    process.exit(1);
  } finally {
    mainClient.release();
    await pool.end();
  }
}

runTurboArchiveNov19().then(() => {
  console.log("[TURBO-ARCHIVE] Finished successfully.");
  process.exit(0);
}).catch(err => {
  console.error("[TURBO-ARCHIVE] Failed:", err);
  process.exit(1);
});
