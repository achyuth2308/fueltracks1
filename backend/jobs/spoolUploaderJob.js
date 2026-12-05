// ============================================================
// SPOOL → S3 NIGHTLY UPLOADER (spoolUploaderJob.js)
// Runs nightly at 03:00 IST.
// Uploads raw TCP spool files from /home/ubuntu/spool/ to S3
// then deletes local copies older than 3 days.
// This keeps EC2 disk free while permanently archiving raw packets.
// ============================================================

const fs = require('fs');
const path = require('path');
const { S3Client, PutObjectCommand, HeadObjectCommand } = require('@aws-sdk/client-s3');

const SPOOL_DIR = '/home/ubuntu/spool';
const BUCKET_NAME = process.env.AWS_ARCHIVE_BUCKET || 'fueltracks-telemetry-archive-654059534655';
const S3_PREFIX = 'spool';
const LOCAL_RETAIN_DAYS = 3; // keep last 3 days locally for instant debugging

const s3 = new S3Client({
  region: process.env.AWS_DEFAULT_REGION || 'ap-south-1',
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY
  }
});

async function runSpoolUpload() {
  console.log('[SPOOL-UPLOADER] Starting nightly spool upload job...');

  if (!fs.existsSync(SPOOL_DIR)) {
    console.log('[SPOOL-UPLOADER] Spool directory not found. Nothing to do.');
    return;
  }

  const now = Date.now();
  const retainCutoff = now - (LOCAL_RETAIN_DAYS * 24 * 60 * 60 * 1000);
  const uploadCutoff = now - (1 * 24 * 60 * 60 * 1000); // only upload files older than 1 day (complete)

  let files;
  try {
    files = fs.readdirSync(SPOOL_DIR).filter(f => {
      const fp = path.join(SPOOL_DIR, f);
      try {
        const stat = fs.statSync(fp);
        return stat.isFile() && stat.mtimeMs < uploadCutoff;
      } catch (_) {
        return false;
      }
    });
  } catch (err) {
    console.error('[SPOOL-UPLOADER] Cannot read spool directory:', err.message);
    return;
  }

  if (files.length === 0) {
    console.log('[SPOOL-UPLOADER] No eligible spool files to upload. Done.');
    return;
  }

  console.log(`[SPOOL-UPLOADER] Found ${files.length} spool files to process.`);

  let uploaded = 0;
  let deleted = 0;
  let skipped = 0;

  for (const filename of files) {
    const localPath = path.join(SPOOL_DIR, filename);
    const stat = fs.statSync(localPath);
    const fileDate = new Date(stat.mtimeMs);
    const yyyy = fileDate.getFullYear();
    const mm = String(fileDate.getMonth() + 1).padStart(2, '0');
    const dd = String(fileDate.getDate()).padStart(2, '0');
    const s3Key = `${S3_PREFIX}/${yyyy}/${mm}/${dd}/${filename}`;

    try {
      // Check if already uploaded (idempotent)
      try {
        await s3.send(new HeadObjectCommand({ Bucket: BUCKET_NAME, Key: s3Key }));
        console.log(`[SPOOL-UPLOADER] Already on S3, skipping upload: ${filename}`);
        skipped++;
      } catch (headErr) {
        if (headErr.name !== 'NotFound' && headErr.$metadata?.httpStatusCode !== 404) {
          throw headErr;
        }
        // Not on S3 yet — upload it
        const fileBuffer = fs.readFileSync(localPath);
        await s3.send(new PutObjectCommand({
          Bucket: BUCKET_NAME,
          Key: s3Key,
          Body: fileBuffer,
          ContentType: 'application/octet-stream',
          ServerSideEncryption: 'AES256'
        }));

        // Verify it's on S3
        await s3.send(new HeadObjectCommand({ Bucket: BUCKET_NAME, Key: s3Key }));
        console.log(`[SPOOL-UPLOADER] Uploaded and VERIFIED: ${filename} → s3://${BUCKET_NAME}/${s3Key}`);
        uploaded++;
      }

      // Delete local copy only if older than retain cutoff (3 days)
      if (stat.mtimeMs < retainCutoff) {
        fs.unlinkSync(localPath);
        console.log(`[SPOOL-UPLOADER] Deleted local (>3 days old): ${filename}`);
        deleted++;
      }
    } catch (err) {
      console.error(`[SPOOL-UPLOADER] ERROR processing ${filename}:`, err.message);
      // Continue with next file — never abort the whole job for one bad file
    }
  }

  console.log(`[SPOOL-UPLOADER] Done. Uploaded: ${uploaded}, Already on S3: ${skipped}, Deleted locally: ${deleted}`);
}

// If run directly via node
if (require.main === module) {
  runSpoolUpload().then(() => process.exit(0)).catch(err => {
    console.error('[SPOOL-UPLOADER] Fatal:', err);
    process.exit(1);
  });
}

module.exports = { runSpoolUpload };
