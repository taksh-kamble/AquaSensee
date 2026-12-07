const User = require('../models/User');
const { ERROR_CODES } = require('../config/constants');
const { AppError, sendSuccess } = require('../utils/apiResponse');
const {
  hashPassword,
  comparePassword,
  signAuthToken,
  getAuthCookieOptions,
  getClearCookieOptions,
} = require('../services/authService');

async function register(req, res, next) {
  try {
    const { fullName, email, password } = req.body || {};

    if (
      typeof fullName !== 'string' ||
      typeof email !== 'string' ||
      !fullName.trim() ||
      !email.trim() ||
      !password
    ) {
      return next(
        new AppError(
          400,
          'fullName, email, and password are required',
          ERROR_CODES.VALIDATION_ERROR
        )
      );
    }

    if (typeof password !== 'string' || password.length < 8) {
      return next(
        new AppError(
          400,
          'Password must be at least 8 characters long',
          ERROR_CODES.VALIDATION_ERROR
        )
      );
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const existing = await User.findOne({ email: normalizedEmail });
    if (existing) {
      return next(
        new AppError(
          409,
          'An account with this email already exists',
          ERROR_CODES.CONFLICT
        )
      );
    }

    const passwordHash = await hashPassword(password);
    const user = await User.create({
      fullName: String(fullName).trim(),
      email: normalizedEmail,
      passwordHash,
    });

    const token = signAuthToken(user);
    res.cookie('token', token, getAuthCookieOptions());

    return sendSuccess(res, 201, 'Account registered successfully', {
      user: user.toSafeJSON(),
    });
  } catch (err) {
    return next(err);
  }
}

async function login(req, res, next) {
  try {
    const { email, password } = req.body || {};

    if (typeof email !== 'string' || !email.trim() || typeof password !== 'string' || !password) {
      return next(
        new AppError(
          400,
          'Email and password are required',
          ERROR_CODES.VALIDATION_ERROR
        )
      );
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const user = await User.findOne({ email: normalizedEmail }).select(
      '+passwordHash'
    );

    if (!user || !(await comparePassword(String(password), user.passwordHash))) {
      return next(
        new AppError(
          401,
          'Invalid email or password',
          ERROR_CODES.UNAUTHORIZED
        )
      );
    }

    const token = signAuthToken(user);
    res.cookie('token', token, getAuthCookieOptions());

    return sendSuccess(res, 200, 'Signed in successfully', {
      user: user.toSafeJSON(),
    });
  } catch (err) {
    return next(err);
  }
}

function logout(_req, res) {
  res.clearCookie('token', getClearCookieOptions());
  return sendSuccess(res, 200, 'Logged out successfully', {});
}

function getMe(req, res) {
  return sendSuccess(res, 200, 'Authenticated user retrieved', {
    user: req.user.toSafeJSON(),
  });
}

async function updateMe(req, res, next) {
  try {
    const { fullName, notificationPreferences } = req.body || {};

    if (fullName !== undefined) {
      if (typeof fullName !== 'string') {
        return next(
          new AppError(
            400,
            'fullName must be a string',
            ERROR_CODES.VALIDATION_ERROR
          )
        );
      }
      const trimmed = fullName.trim();
      if (trimmed.length < 2) {
        return next(
          new AppError(
            400,
            'fullName must be at least 2 characters',
            ERROR_CODES.VALIDATION_ERROR
          )
        );
      }
      req.user.fullName = trimmed;
    }

    if (
      notificationPreferences &&
      typeof notificationPreferences === 'object'
    ) {
      const allowedKeys = [
        'temperatureAlerts',
        'waterLevelAlerts',
        'deviceOfflineAlerts',
        'feedingAlerts',
      ];
      for (const key of allowedKeys) {
        if (typeof notificationPreferences[key] === 'boolean') {
          req.user.notificationPreferences[key] = notificationPreferences[key];
        }
      }
    }

    await req.user.save();
    return sendSuccess(res, 200, 'Profile updated successfully', {
      user: req.user.toSafeJSON(),
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  register,
  login,
  logout,
  getMe,
  updateMe,
};
