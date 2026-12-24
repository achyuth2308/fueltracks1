// ============================================================
// TICKET ATTACHMENT UPLOAD MIDDLEWARE
// Supports images (JPG, PNG, WEBP, HEIC) and videos (MP4, MOV, WEBM, 3GP)
// Max 50MB per file, up to 5 files per request.
// Stored OUTSIDE express.static under backend/storage/tickets/
// and served only via authenticated /api/tickets/:id/attachments/:attachmentId.
// ============================================================

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');

const UPLOAD_DIR = path.join(__dirname, '..', 'storage', 'tickets');

if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true, mode: 0o700 });
}

const IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

const VIDEO_MIMES = new Set([
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/x-msvideo',
  'video/3gpp',
  'video/x-matroska',
]);

const IMAGE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.heic', '.heif']);
const VIDEO_EXTS = new Set(['.mp4', '.mov', '.webm', '.avi', '.3gp', '.mkv']);

const ALLOWED_MIMES = new Set([...IMAGE_MIMES, ...VIDEO_MIMES]);
const ALLOWED_EXTS = new Set([...IMAGE_EXTS, ...VIDEO_EXTS]);

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, UPLOAD_DIR);
  },
  filename: (req, file, cb) => {
    const rawExt = path.extname(file.originalname || '').toLowerCase();
    const safeExt = ALLOWED_EXTS.has(rawExt) ? rawExt : '.bin';
    const prefix = VIDEO_MIMES.has((file.mimetype || '').toLowerCase()) ? 'vid' : 'img';
    const uniqueId = crypto.randomBytes(8).toString('hex');
    cb(null, `ticket_${prefix}_${Date.now()}_${uniqueId}${safeExt}`);
  },
});

const fileFilter = (req, file, cb) => {
  const mime = (file.mimetype || '').toLowerCase();
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (ALLOWED_MIMES.has(mime) && ALLOWED_EXTS.has(ext)) {
    cb(null, true);
  } else {
    cb(
      new Error(
        `Unsupported file type (${file.mimetype}, ${ext || 'no ext'}). Allowed: JPG, PNG, WEBP, MP4, MOV, WEBM.`
      )
    );
  }
};

const upload = multer({
  storage,
  limits: {
    fileSize: 50 * 1024 * 1024, // 50 MB max per file
    files: 5,
  },
  fileFilter,
}).array('attachments', 5);

function verifyMagicBytes(filePath, mimeType = '') {
  try {
    const fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(16);
    const bytesRead = fs.readSync(fd, buf, 0, 16, 0);
    fs.closeSync(fd);
    if (bytesRead < 4) return false;

    const mime = mimeType.toLowerCase();
    // JPEG: FF D8 FF
    if (mime === 'image/jpeg' || mime === 'image/jpg') {
      return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    }
    // PNG: 89 50 4E 47
    if (mime === 'image/png') {
      return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
    }
    // WEBP: RIFF....WEBP
    if (mime === 'image/webp') {
      return (
        buf.toString('ascii', 0, 4) === 'RIFF' &&
        bytesRead >= 12 &&
        buf.toString('ascii', 8, 12) === 'WEBP'
      );
    }
    // HEIC / HEIF / MP4 / MOV / 3GP: ISO Base Media ('ftyp' at offset 4)
    if (
      mime === 'image/heic' ||
      mime === 'image/heif' ||
      mime === 'video/mp4' ||
      mime === 'video/quicktime' ||
      mime === 'video/3gpp'
    ) {
      return bytesRead >= 8 && buf.toString('ascii', 4, 8) === 'ftyp';
    }
    // WEBM / MKV: EBML header 1A 45 DF A3
    if (mime === 'video/webm' || mime === 'video/x-matroska') {
      return buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
    }
    // AVI: RIFF....AVI
    if (mime === 'video/x-msvideo') {
      return (
        buf.toString('ascii', 0, 4) === 'RIFF' &&
        bytesRead >= 12 &&
        buf.toString('ascii', 8, 11) === 'AVI'
      );
    }
    return false;
  } catch (_) {
    return false;
  }
}

function uploadTicketAttachments(req, res, next) {
  upload(req, res, (err) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({
          success: false,
          error: 'Attachment exceeds the 50 MB limit per file.',
          code: 'FILE_TOO_LARGE',
        });
      }
      if (err.code === 'LIMIT_FILE_COUNT') {
        return res.status(400).json({
          success: false,
          error: 'Maximum 5 attachments allowed per submission.',
          code: 'TOO_MANY_FILES',
        });
      }
      return res.status(400).json({
        success: false,
        error: err.message,
        code: 'UPLOAD_ERROR',
      });
    }
    if (err) {
      return res.status(400).json({
        success: false,
        error: err.message,
        code: 'INVALID_FILE',
      });
    }

    const uploaded = req.files || [];
    for (const file of uploaded) {
      if (!verifyMagicBytes(file.path, file.mimetype)) {
        for (const f of uploaded) {
          if (f?.path) fs.unlink(f.path, () => {});
        }
        return res.status(400).json({
          success: false,
          error: `File "${file.originalname}" failed content verification. Please upload a valid image or video.`,
          code: 'INVALID_FILE_SIGNATURE',
        });
      }
    }

    next();
  });
}

function classifyFileType(mimeType = '') {
  return VIDEO_MIMES.has(mimeType.toLowerCase()) ? 'video' : 'image';
}

module.exports = {
  uploadTicketAttachments,
  classifyFileType,
  UPLOAD_DIR,
};
