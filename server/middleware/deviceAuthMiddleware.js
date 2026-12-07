const Device = require('../models/Device');
const { ERROR_CODES } = require('../config/constants');
const { AppError } = require('../utils/apiResponse');
const { verifyDeviceToken } = require('../services/deviceTokenService');

async function deviceAuth(req, _res, next) {
  try {
    const rawToken = req.get('x-device-token');
    if (!rawToken) {
      return next(
        new AppError(
          401,
          'Missing x-device-token header',
          ERROR_CODES.DEVICE_UNAUTHORIZED
        )
      );
    }

    const rawDeviceId =
      req.params.id ||
      req.params.deviceId ||
      (req.body && req.body.deviceId);

    if (!rawDeviceId || typeof rawDeviceId !== 'string') {
      return next(
        new AppError(400, 'deviceId is required', ERROR_CODES.VALIDATION_ERROR)
      );
    }

    const normalizedDeviceId = rawDeviceId.trim().toUpperCase();
    if (
      req.params.id &&
      req.body &&
      req.body.deviceId &&
      req.body.deviceId.trim().toUpperCase() !== normalizedDeviceId
    ) {
      return next(
        new AppError(
          403,
          'Device token scope does not match payload deviceId',
          ERROR_CODES.FORBIDDEN
        )
      );
    }

    const authRecord = await Device.findOne({
      deviceId: normalizedDeviceId,
    })
      .select('_id deviceTokenHash')
      .lean();

    if (!authRecord || !verifyDeviceToken(rawToken, authRecord.deviceTokenHash)) {
      return next(
        new AppError(
          401,
          'Invalid device credentials',
          ERROR_CODES.DEVICE_UNAUTHORIZED
        )
      );
    }

    const device = await Device.findById(authRecord._id);
    if (!device) {
      return next(
        new AppError(
          401,
          'Invalid device credentials',
          ERROR_CODES.DEVICE_UNAUTHORIZED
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
  deviceAuth,
};
