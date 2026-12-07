const Notification = require('../models/Notification');
const User = require('../models/User');
const Device = require('../models/Device');
const { ALERT_COOLDOWN_MS } = require('../config/constants');

const PREF_KEY_BY_CATEGORY = Object.freeze({
  TEMPERATURE: 'temperatureAlerts',
  WATER_LEVEL: 'waterLevelAlerts',
  DEVICE_OFFLINE: 'deviceOfflineAlerts',
  FEEDING: 'feedingAlerts',
});

const ALLOWED_THRESHOLD_FIELDS = Object.freeze(['temperature', 'waterLevel']);

function getAlertCooldownMs() {
  const configured = Number(process.env.ALERT_COOLDOWN_MS);
  if (Number.isFinite(configured) && configured >= 0) {
    return configured;
  }
  return ALERT_COOLDOWN_MS;
}

async function isAlertEnabledForUser(userId, category) {
  const prefKey = PREF_KEY_BY_CATEGORY[category];
  if (!prefKey) {
    return true;
  }
  const user = await User.findById(userId).select('notificationPreferences');
  if (!user) return false;
  if (
    user.notificationPreferences &&
    user.notificationPreferences[prefKey] === false
  ) {
    return false;
  }
  return true;
}

async function createAlertIfEnabled({
  userId,
  deviceId,
  category,
  severity = 'WARNING',
  message,
}) {
  if (!userId || !deviceId || !category || !message) {
    return null;
  }

  const enabled = await isAlertEnabledForUser(userId, category);
  if (!enabled) {
    return null;
  }

  return Notification.create({
    userId,
    deviceId,
    category,
    severity,
    message,
  });
}

async function emitThresholdAlertIfDue({
  device,
  field,
  category,
  severity = 'WARNING',
  message,
  cooldownMs,
}) {
  if (
    !device ||
    !device._id ||
    !device.userId ||
    !device.deviceId ||
    !ALLOWED_THRESHOLD_FIELDS.includes(field) ||
    !category ||
    !message
  ) {
    return null;
  }

  const enabled = await isAlertEnabledForUser(device.userId, category);
  if (!enabled) {
    return null;
  }

  const effectiveCooldownMs =
    Number.isFinite(Number(cooldownMs)) && Number(cooldownMs) >= 0
      ? Number(cooldownMs)
      : getAlertCooldownMs();
  const now = new Date();
  const cooldownCutoff = new Date(now.getTime() - effectiveCooldownMs);

  const activePath = `alertState.${field}.active`;
  const lastSentPath = `alertState.${field}.lastSentAt`;

  const claimed = await Device.findOneAndUpdate(
    {
      _id: device._id,
      $or: [
        { [activePath]: { $ne: true } },
        { [lastSentPath]: null },
        { [lastSentPath]: { $lte: cooldownCutoff } },
      ],
    },
    {
      $set: {
        [activePath]: true,
        [lastSentPath]: now,
      },
    },
    { new: true }
  );

  if (!claimed) {
    return null;
  }

  return Notification.create({
    userId: device.userId,
    deviceId: device.deviceId,
    category,
    severity,
    message,
  });
}

async function clearThresholdAlertState({ deviceId, field }) {
  if (!deviceId || !ALLOWED_THRESHOLD_FIELDS.includes(field)) {
    return null;
  }

  const normalizedDeviceId = String(deviceId).trim().toUpperCase();
  const activePath = `alertState.${field}.active`;

  return Device.updateOne(
    {
      deviceId: normalizedDeviceId,
      [activePath]: true,
    },
    {
      $set: {
        [activePath]: false,
      },
    }
  );
}

module.exports = {
  getAlertCooldownMs,
  createAlertIfEnabled,
  emitThresholdAlertIfDue,
  clearThresholdAlertState,
};
