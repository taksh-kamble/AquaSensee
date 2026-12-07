const { ERROR_CODES } = require('../config/constants');
const { AppError, sendError } = require('../utils/apiResponse');

function notFoundHandler(req, res) {
  return sendError(
    res,
    404,
    `Route not found: ${req.method} ${req.originalUrl}`,
    ERROR_CODES.NOT_FOUND
  );
}

function errorHandler(err, _req, res, _next) {
  if (err instanceof AppError) {
    return sendError(res, err.statusCode, err.message, err.code, err.details);
  }

  if (err && err.type === 'entity.parse.failed') {
    return sendError(
      res,
      400,
      'Malformed JSON request body',
      ERROR_CODES.VALIDATION_ERROR
    );
  }

  if (err && err.name === 'ValidationError') {
    const details = Object.values(err.errors || {}).map((e) => ({
      field: e.path,
      message: e.message,
    }));
    return sendError(
      res,
      400,
      'Validation failed',
      ERROR_CODES.VALIDATION_ERROR,
      details
    );
  }

  if (err && err.name === 'CastError') {
    return sendError(
      res,
      400,
      `Invalid value for ${err.path}`,
      ERROR_CODES.VALIDATION_ERROR
    );
  }

  if (err && err.code === 11000) {
    const fields = Object.keys(err.keyPattern || err.keyValue || {});
    return sendError(
      res,
      409,
      `Duplicate value for unique field(s): ${fields.join(', ') || 'unknown'}`,
      ERROR_CODES.CONFLICT,
      fields.map((field) => ({ field, message: 'Already exists' }))
    );
  }

  if (
    err &&
    (err.name === 'JsonWebTokenError' || err.name === 'TokenExpiredError')
  ) {
    return sendError(
      res,
      401,
      'Authentication token is invalid or expired',
      ERROR_CODES.UNAUTHORIZED
    );
  }

  console.error('Unhandled server error:', err);
  return sendError(
    res,
    500,
    'Internal server error',
    ERROR_CODES.INTERNAL_ERROR
  );
}

module.exports = {
  notFoundHandler,
  errorHandler,
};
