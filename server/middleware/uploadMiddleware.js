const multer = require('multer');
const { ERROR_CODES } = require('../config/constants');
const { AppError } = require('../utils/apiResponse');

const ALLOWED_MIME_TYPES = Object.freeze([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

function getMaxUploadMb() {
  const configured = Number(process.env.MAX_AI_UPLOAD_MB);
  if (Number.isFinite(configured) && configured > 0) {
    return configured;
  }
  return 5;
}

function matchesImageMagicBytes(buffer, mimeType) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) {
    return false;
  }

  if (mimeType === 'image/jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }

  if (mimeType === 'image/png') {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    );
  }

  if (mimeType === 'image/webp') {
    return (
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }

  return false;
}

function uploadFishImage(req, res, next) {
  const maxMb = getMaxUploadMb();
  const maxBytes = Math.floor(maxMb * 1024 * 1024);

  const uploader = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: maxBytes,
      files: 1,
    },
    fileFilter(_req, file, cb) {
      const normalizedMime = String(file.mimetype || '').toLowerCase();
      if (!ALLOWED_MIME_TYPES.includes(normalizedMime)) {
        return cb(
          new AppError(
            400,
            'Only JPG, JPEG, PNG, and WEBP fish images are supported.',
            ERROR_CODES.VALIDATION_ERROR
          )
        );
      }
      return cb(null, true);
    },
  }).single('image');

  uploader(req, res, (err) => {
    if (err) {
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return next(
            new AppError(
              413,
              `Uploaded fish image exceeds maximum allowed size (${maxMb} MB).`,
              ERROR_CODES.PAYLOAD_TOO_LARGE
            )
          );
        }
        return next(
          new AppError(
            400,
            err.message || 'Invalid file upload request.',
            ERROR_CODES.VALIDATION_ERROR
          )
        );
      }
      return next(err);
    }

    if (!req.file || !req.file.buffer) {
      return next(
        new AppError(
          400,
          'An image file field named "image" is required.',
          ERROR_CODES.VALIDATION_ERROR
        )
      );
    }

    const mime = String(req.file.mimetype || '').toLowerCase();
    if (!matchesImageMagicBytes(req.file.buffer, mime)) {
      req.file.buffer = null;
      return next(
        new AppError(
          400,
          'Uploaded file content does not match a valid JPG, PNG, or WEBP image.',
          ERROR_CODES.VALIDATION_ERROR
        )
      );
    }

    return next();
  });
}

module.exports = {
  ALLOWED_MIME_TYPES,
  getMaxUploadMb,
  matchesImageMagicBytes,
  uploadFishImage,
};
