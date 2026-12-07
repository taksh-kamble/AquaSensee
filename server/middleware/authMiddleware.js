const User = require('../models/User');
const Device = require('../models/Device');
const { ERROR_CODES } = require('../config/constants');
const { AppError } = require('../utils/apiResponse');
const { verifyAuthToken } = require('../services/authService');

async function requireAuth(req, _res, next) {
  try {
    const token = req.cookies && req.cookies.token;
    if (!token) {
      return next(
        new AppError(401, 'Authentication required', ERROR_CODES.UNAUTHORIZED)
      );
    }

    const decoded = verifyAuthToken(token);
    const user = await User.findById(decoded.sub);
    if (!user) {
      return next(
        new AppError(
          401,
          'Authenticated user no longer exists',
          ERROR_CODES.UNAUTHORIZED
        )
      );
    }

    req.user = user;
    return next();
  } catch (err) {
    return next(err);
  }
}

async function requireDeviceOwnership(req, _res, next) {
  try {
    const rawDeviceId =
      req.params.deviceId ||
      req.params.id ||
      (req.body && req.body.deviceId) ||
      (req.query && req.query.deviceId);

    if (!rawDeviceId || typeof rawDeviceId !== 'string') {
      return next(
        new AppError(400, 'deviceId is required', ERROR_CODES.VALIDATION_ERROR)
      );
    }

    const normalizedDeviceId = rawDeviceId.trim().toUpperCase();
    const device = await Device.findOne({ deviceId: normalizedDeviceId });
    if (!device) {
      return next(
        new AppError(
          404,
          `Device not found: ${normalizedDeviceId}`,
          ERROR_CODES.NOT_FOUND
        )
      );
    }

    if (!device.userId.equals(req.user._id)) {
      return next(
        new AppError(
          403,
          'You do not have permission to access this device',
          ERROR_CODES.FORBIDDEN
        )
      );
    }

    req.device = device;
    return next();
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  requireAuth,
  requireDeviceOwnership,
};
