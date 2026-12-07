const { ERROR_CODES } = require('../config/constants');
const { AppError } = require('../utils/apiResponse');

function parsePositiveInt(value, fallback) {
  const num = Number(value);
  return Number.isInteger(num) && num > 0 ? num : fallback;
}

function getClientKey(req) {
  const ip =
    req.ip ||
    (req.connection && req.connection.remoteAddress) ||
    (req.socket && req.socket.remoteAddress) ||
    'unknown';
  return String(ip);
}

/**
 * Creates an in-memory fixed-window rate limiter middleware.
 * Uses process env overrides when options are not passed explicitly.
 */
function createRateLimiter(options = {}) {
  const store = new Map();

  function resolveConfig() {
    const windowMs = parsePositiveInt(
      options.windowMs !== undefined
        ? options.windowMs
        : process.env.AUTH_RATE_LIMIT_WINDOW_MS,
      15 * 60 * 1000
    );
    const maxRequests = parsePositiveInt(
      options.maxRequests !== undefined
        ? options.maxRequests
        : process.env.AUTH_RATE_LIMIT_MAX,
      20
    );
    return { windowMs, maxRequests };
  }

  const cleanupInterval = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of store.entries()) {
      if (entry.resetAt <= now) {
        store.delete(key);
      }
    }
  }, 60 * 1000);

  if (typeof cleanupInterval.unref === 'function') {
    cleanupInterval.unref();
  }

  function middleware(req, res, next) {
    const { windowMs, maxRequests } = resolveConfig();
    const now = Date.now();
    const key = getClientKey(req);

    let entry = store.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      store.set(key, entry);
    }

    entry.count += 1;

    const remaining = Math.max(maxRequests - entry.count, 0);
    const retryAfterSeconds = Math.max(
      Math.ceil((entry.resetAt - now) / 1000),
      1
    );

    res.setHeader('X-RateLimit-Limit', String(maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader(
      'X-RateLimit-Reset',
      String(Math.ceil(entry.resetAt / 1000))
    );

    if (entry.count > maxRequests) {
      res.setHeader('Retry-After', String(retryAfterSeconds));
      return next(
        new AppError(
          429,
          options.message ||
            'Too many authentication attempts. Please try again later.',
          ERROR_CODES.RATE_LIMITED,
          { retryAfterSeconds }
        )
      );
    }

    return next();
  }

  middleware.reset = function resetRateLimiter() {
    store.clear();
  };

  middleware.close = function closeRateLimiter() {
    clearInterval(cleanupInterval);
    store.clear();
  };

  return middleware;
}

const authRateLimiter = createRateLimiter();

module.exports = {
  createRateLimiter,
  authRateLimiter,
};
