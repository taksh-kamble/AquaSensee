const { ERROR_CODES } = require('../config/constants');

class AppError extends Error {
  constructor(
    statusCode,
    message,
    code = ERROR_CODES.INTERNAL_ERROR,
    details = []
  ) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.isOperational = true;
  }
}

function sendSuccess(res, statusCode, message, data = {}) {
  return res.status(statusCode).json({
    success: true,
    message,
    data,
  });
}

function sendError(res, statusCode, message, code, details = []) {
  return res.status(statusCode).json({
    success: false,
    message,
    error: {
      code,
      details,
    },
  });
}

function clampPositiveLimit(rawValue, defaultLimit = 50, maxLimit = 200) {
  if (
    rawValue === undefined ||
    rawValue === null ||
    String(rawValue).trim() === ''
  ) {
    return defaultLimit;
  }
  const parsed = Number(rawValue);
  if (!Number.isFinite(parsed)) {
    return defaultLimit;
  }
  return Math.min(maxLimit, Math.max(1, Math.floor(parsed)));
}

module.exports = {
  AppError,
  sendSuccess,
  sendError,
  clampPositiveLimit,
};
