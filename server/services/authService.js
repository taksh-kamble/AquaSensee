
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { ERROR_CODES } = require('../config/constants');
const { AppError } = require('../utils/apiResponse');

const BCRYPT_SALT_ROUNDS = Number(process.env.BCRYPT_SALT_ROUNDS) || 10;

const DURATION_MULTIPLIERS_MS = Object.freeze({
  ms: 1,
  s: 1000,
  m: 60 * 1000,
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
  w: 7 * 24 * 60 * 60 * 1000,
  y: 365.25 * 24 * 60 * 60 * 1000,
});

function getJwtSecret() {
  const secret = process.env.JWT_SECRET;

  if (!secret || !String(secret).trim()) {
    throw new AppError(
      500,
      'JWT_SECRET is not configured on the server',
      ERROR_CODES.CONFIG_ERROR
    );
  }

  return secret;
}

function getJwtExpiresIn() {
  return process.env.JWT_EXPIRES_IN || '7d';
}

function parseJwtExpiresInMs(expiresIn = getJwtExpiresIn()) {
  if (
    typeof expiresIn === 'number' &&
    Number.isFinite(expiresIn) &&
    expiresIn > 0
  ) {
    return Math.floor(expiresIn * 1000);
  }

  const raw = String(expiresIn).trim();

  if (/^\d+(\.\d+)?$/.test(raw)) {
    const seconds = Number(raw);

    if (seconds > 0) {
      return Math.floor(seconds * 1000);
    }
  }

  const match = raw.match(/^(\d+(?:\.\d+)?)\s*(ms|s|m|h|d|w|y)$/i);

  if (match) {
    const value = Number(match[1]);
    const unit = match[2].toLowerCase();
    const multiplier = DURATION_MULTIPLIERS_MS[unit];

    if (Number.isFinite(value) && value > 0 && multiplier) {
      return Math.floor(value * multiplier);
    }
  }

  throw new AppError(
    500,
    `Invalid JWT_EXPIRES_IN configuration: ${expiresIn}`,
    ERROR_CODES.CONFIG_ERROR
  );
}

async function hashPassword(plainPassword) {
  return bcrypt.hash(plainPassword, BCRYPT_SALT_ROUNDS);
}

async function comparePassword(plainPassword, passwordHash) {
  return bcrypt.compare(plainPassword, passwordHash);
}

function signAuthToken(user) {
  const expiresIn = getJwtExpiresIn();

  parseJwtExpiresInMs(expiresIn);

  return jwt.sign(
    {
      sub: user._id.toString(),
      role: user.role,
    },
    getJwtSecret(),
    {
      expiresIn,
    }
  );
}

function verifyAuthToken(token) {
  return jwt.verify(token, getJwtSecret());
}

// Cookie settings for cross-site frontend/backend communication.
function getAuthCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'none',
    secure: process.env.COOKIE_SECURE === 'true',
    path: '/',
    maxAge: parseJwtExpiresInMs(),
  };
}

// Must match the original cookie attributes when clearing it.
function getClearCookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'none',
    secure: process.env.COOKIE_SECURE === 'true',
    path: '/',
  };
}

module.exports = {
  hashPassword,
  comparePassword,
  signAuthToken,
  verifyAuthToken,
  parseJwtExpiresInMs,
  getAuthCookieOptions,
  getClearCookieOptions,
};
