const Notification = require('../models/Notification');
const Device = require('../models/Device');
const { ERROR_CODES } = require('../config/constants');
const { AppError, sendSuccess } = require('../utils/apiResponse');

async function listNotifications(req, res, next) {
  try {
    const filter = { userId: req.user._id };
    if (req.query && req.query.deviceId) {
      const deviceId = String(req.query.deviceId).trim().toUpperCase();
      const device = await Device.findOne({ deviceId });
      if (!device) {
        return next(
          new AppError(
            404,
            `Aquarium device not found: ${deviceId}`,
            ERROR_CODES.NOT_FOUND
          )
        );
      }
      if (!device.userId.equals(req.user._id)) {
        return next(
          new AppError(
            403,
            'You do not have permission to access notifications for this device',
            ERROR_CODES.FORBIDDEN
          )
        );
      }
      filter.deviceId = deviceId;
    }

    const notifications = await Notification.find(filter)
      .sort({ createdAt: -1 })
      .limit(50);

    const unreadCount = await Notification.countDocuments({
      ...filter,
      read: false,
    });

    return sendSuccess(res, 200, 'Notifications retrieved', {
      unreadCount,
      notifications,
    });
  } catch (err) {
    return next(err);
  }
}

async function markNotificationRead(req, res, next) {
  try {
    const notification = await Notification.findById(req.params.id);
    if (!notification) {
      return next(
        new AppError(404, 'Notification not found', ERROR_CODES.NOT_FOUND)
      );
    }
    if (!notification.userId.equals(req.user._id)) {
      return next(
        new AppError(
          403,
          'You do not have permission to update this notification',
          ERROR_CODES.FORBIDDEN
        )
      );
    }

    notification.read = true;
    await notification.save();

    return sendSuccess(res, 200, 'Notification marked as read', {
      notification,
    });
  } catch (err) {
    return next(err);
  }
}

async function markAllNotificationsRead(req, res, next) {
  try {
    await Notification.updateMany(
      { userId: req.user._id, read: false },
      { $set: { read: true } }
    );

    return sendSuccess(res, 200, 'All notifications marked as read', {});
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  listNotifications,
  markNotificationRead,
  markAllNotificationsRead,
};
