const crypto = require('crypto');
const { ERROR_CODES } = require('../config/constants');
const { AppError } = require('../utils/apiResponse');

function getDeviceTokenPepper() {
  const pepper = process.env.DEVICE_TOKEN_PEPPER;
  if (!pepper || typeof pepper !== 'string' || !pepper.trim()) {
    throw new AppError(
      500,
      'DEVICE_TOKEN_PEPPER is not configured on the server',
      ERROR_CODES.CONFIG_ERROR
    );
  }
  return pepper;
}

function generateDeviceToken() {
  return crypto.randomBytes(32).toString('hex');
}

function hashDeviceToken(rawToken) {
  const pepper = getDeviceTokenPepper();
  return crypto
    .createHmac('sha256', pepper)
    .update(String(rawToken))
    .digest('hex');
}

function verifyDeviceToken(rawToken, storedHash) {
  if (!rawToken || !storedHash) {
    return false;
  }

  const candidateHash = hashDeviceToken(rawToken);
  const candidateBuf = Buffer.from(candidateHash, 'utf8');
  const storedBuf = Buffer.from(String(storedHash), 'utf8');

  if (candidateBuf.length !== storedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(candidateBuf, storedBuf);
}

module.exports = {
  getDeviceTokenPepper,
  generateDeviceToken,
  hashDeviceToken,
  verifyDeviceToken,
};
