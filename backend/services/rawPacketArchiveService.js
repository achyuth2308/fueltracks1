const zlib = require('zlib');
const { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand } = require('@aws-sdk/client-s3');

// Configure S3 client: works with both explicit credentials (.env) and EC2 IAM Instance Profile
const s3Config = {
  region: process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || 'ap-south-1'
};

if (process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY) {
  s3Config.credentials = {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY
  };
}

const s3 = new S3Client(s3Config);
const BUCKET_NAME = process.env.AWS_ARCHIVE_BUCKET || 'fueltracks-telemetry-archive-654059534655';
const S3_PREFIX = 'raw_packets';

/**
 * Returns S3 key path for a given date and vehicle IMEI.
 * Format: raw_packets/YYYY-MM-DD/<imei>.json.gz
 */
function getS3KeyForRawPackets(dateStr, imei) {
  const cleanImei = String(imei).trim();
  return `${S3_PREFIX}/${dateStr}/${cleanImei}.json.gz`;
}

/**
 * Uploads a list of raw packets for a given date and IMEI to S3 as a gzipped JSON file.
 * Verifies upload completion via HeadObject.
 */
async function uploadRawPacketsToS3(dateStr, imei, packets) {
  if (!packets || packets.length === 0) return { uploaded: false, count: 0 };

  const s3Key = getS3KeyForRawPackets(dateStr, imei);
  const jsonStr = JSON.stringify(packets);
  const gzBuffer = zlib.gzipSync(Buffer.from(jsonStr, 'utf8'), { level: 9 });

  await s3.send(new PutObjectCommand({
    Bucket: BUCKET_NAME,
    Key: s3Key,
    Body: gzBuffer,
    ContentType: 'application/json',
    ContentEncoding: 'gzip',
    Metadata: {
      imei: String(imei),
      date: String(dateStr),
      packetCount: String(packets.length)
    }
  }));

  // Verify object existence and size on S3
  const head = await s3.send(new HeadObjectCommand({
    Bucket: BUCKET_NAME,
    Key: s3Key
  }));

  return {
    uploaded: true,
    s3Key,
    count: packets.length,
    rawBytes: Buffer.byteLength(jsonStr, 'utf8'),
    compressedBytes: gzBuffer.length,
    etag: head.ETag
  };
}

/**
 * Merge-aware variant of uploadRawPacketsToS3.
 *
 * If an object already exists at the S3 key (e.g. a previous run archived part
 * of this IMEI-day and late-arriving packets show up later), the existing file
 * is downloaded, merged with the new packets by row id (deduplicated), and
 * re-uploaded — so an overwrite can NEVER shrink the archive.
 *
 * Returns { uploaded, s3Key, count } where count = number of NEW packets
 * supplied by the caller (not the merged total).
 */
async function upsertRawPacketsToS3(dateStr, imei, packets) {
  if (!packets || packets.length === 0) return { uploaded: false, count: 0 };

  const s3Key = getS3KeyForRawPackets(dateStr, imei);
  let merged = packets;

  try {
    const head = await s3.send(new HeadObjectCommand({
      Bucket: BUCKET_NAME,
      Key: s3Key
    }));

    if (head.ContentLength > 0) {
      const got = await s3.send(new GetObjectCommand({
        Bucket: BUCKET_NAME,
        Key: s3Key
      }));
      const gunzip = zlib.createGunzip();
      const chunks = [];
      await new Promise((resolve, reject) => {
        got.Body.pipe(gunzip)
          .on('data', chunk => chunks.push(chunk))
          .on('end', resolve)
          .on('error', reject);
      });
      const existing = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (Array.isArray(existing) && existing.length > 0) {
        const byId = new Map(existing.map(p => [String(p.id), p]));
        for (const p of packets) byId.set(String(p.id), p);
        merged = Array.from(byId.values());
      }
    }
  } catch (err) {
    // NoSuchKey/NotFound => first upload for this IMEI-day, proceed fresh.
    // Any other error (network, permissions, corrupt object) => abort so the
    // caller retries instead of risking a smaller overwrite.
    if (err.name !== 'NoSuchKey' && err.name !== 'NotFound' && err.$metadata?.httpStatusCode !== 404) {
      throw err;
    }
  }

  const jsonStr = JSON.stringify(merged);
  const gzBuffer = zlib.gzipSync(Buffer.from(jsonStr, 'utf8'), { level: 6 });

  await s3.send(new PutObjectCommand({
    Bucket: BUCKET_NAME,
    Key: s3Key,
    Body: gzBuffer,
    ContentType: 'application/json',
    ContentEncoding: 'gzip',
    Metadata: {
      imei: String(imei),
      date: String(dateStr),
      packetCount: String(merged.length)
    }
  }));

  // Verify object existence and size on S3
  const headVerify = await s3.send(new HeadObjectCommand({
    Bucket: BUCKET_NAME,
    Key: s3Key
  }));

  return {
    uploaded: true,
    s3Key,
    count: packets.length,
    mergedCount: merged.length,
    compressedBytes: gzBuffer.length,
    etag: headVerify.ETag
  };
}

/**
 * Fetches and decompresses raw packets from S3 for a given IMEI and date range.
 * Returns array of parsed raw packet records.
 */
async function fetchRawPacketsFromS3(imei, startDateStr, endDateStr) {
  if (!imei || !startDateStr) return [];

  const start = new Date(startDateStr);
  const end = new Date(endDateStr || startDateStr);
  
  if (isNaN(start.getTime()) || isNaN(end.getTime())) return [];

  const allPackets = [];
  const current = new Date(start);

  while (current <= end) {
    const dateStr = current.toISOString().split('T')[0];
    const s3Key = getS3KeyForRawPackets(dateStr, imei);

    try {
      const response = await s3.send(new GetObjectCommand({
        Bucket: BUCKET_NAME,
        Key: s3Key
      }));

      // Stream decompression via gunzip
      const gunzip = zlib.createGunzip();
      const chunks = [];
      
      await new Promise((resolve, reject) => {
        response.Body.pipe(gunzip)
          .on('data', chunk => chunks.push(chunk))
          .on('end', resolve)
          .on('error', reject);
      });

      const decompressedStr = Buffer.concat(chunks).toString('utf8');
      const parsedList = JSON.parse(decompressedStr);

      if (Array.isArray(parsedList)) {
        allPackets.push(...parsedList);
      }
    } catch (err) {
      // If NoSuchKey, file simply doesn't exist for this day (expected for inactive devices)
      if (err.name !== 'NoSuchKey' && err.name !== 'NotFound') {
        console.warn(`[RAW-ARCHIVE-SERVICE] S3 fetch warning for ${s3Key}:`, err.message);
      }
    }

    current.setUTCDate(current.getUTCDate() + 1);
  }

  return allPackets;
}

module.exports = {
  getS3KeyForRawPackets,
  uploadRawPacketsToS3,
  upsertRawPacketsToS3,
  fetchRawPacketsFromS3,
  BUCKET_NAME,
  S3_PREFIX
};
