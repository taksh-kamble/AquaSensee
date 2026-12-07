const Device = require('../models/Device');
const {
  DEVICE_OFFLINE_THRESHOLD_MS,
  TURBIDITY_QUALITIES,
  TURBIDITY_THRESHOLDS,
} = require('../config/constants');
const { createAlertIfEnabled } = require('./notificationService');

function getOfflineThresholdMs() {
  const configured = Number(process.env.DEVICE_OFFLINE_THRESHOLD_MS);
  if (Number.isFinite(configured) && configured > 0) {
    return configured;
  }
  return DEVICE_OFFLINE_THRESHOLD_MS;
}

function classifyTurbidityQuality(turbidityRaw, turbidityConnected, reportedQuality = null) {
  if (
    !turbidityConnected ||
    turbidityRaw === null ||
    turbidityRaw === undefined ||
    !Number.isFinite(Number(turbidityRaw))
  ) {
    return TURBIDITY_QUALITIES.SENSOR_ERROR;
  }

  if (
    typeof reportedQuality === 'string' &&
    ['ERROR', 'SENSOR_ERROR'].includes(reportedQuality.trim().toUpperCase())
  ) {
    return TURBIDITY_QUALITIES.SENSOR_ERROR;
  }

  const raw = Number(turbidityRaw);
  const { CLEAN, MODERATE, POOR, DIRTY_WHEN_HIGH } = TURBIDITY_THRESHOLDS;

  if (DIRTY_WHEN_HIGH) {
    if (raw <= CLEAN) return TURBIDITY_QUALITIES.GOOD;
    if (raw <= MODERATE) return TURBIDITY_QUALITIES.MODERATE;
    if (raw <= POOR) return TURBIDITY_QUALITIES.POOR;
    return TURBIDITY_QUALITIES.DIRTY;
  }

  if (raw >= CLEAN) return TURBIDITY_QUALITIES.GOOD;
  if (raw >= MODERATE) return TURBIDITY_QUALITIES.MODERATE;
  if (raw >= POOR) return TURBIDITY_QUALITIES.POOR;
  return TURBIDITY_QUALITIES.DIRTY;
}

function computeWaterClarity(turbidityRaw, turbidityConnected) {
  if (!turbidityConnected || turbidityRaw === null || turbidityRaw === undefined) {
    return null;
  }

  const mode = process.env.TURBIDITY_CALIBRATION_MODE || 'pending_physical_testing';
  if (mode === 'pending_physical_testing') {
    return null;
  }

  const adcMin = Number(process.env.TURBIDITY_ADC_MIN);
  const adcMax = Number(process.env.TURBIDITY_ADC_MAX);
  if (
    !Number.isFinite(adcMin) ||
    !Number.isFinite(adcMax) ||
    adcMin === adcMax
  ) {
    return null;
  }

  const rawRatio = (Number(turbidityRaw) - adcMin) / (adcMax - adcMin);
  const clamped = Math.max(0, Math.min(1, rawRatio));
  return Math.round(clamped * 100);
}

function isDeviceOffline(device) {
  if (!device || !device.lastSeenAt) {
    return true;
  }
  return Date.now() - new Date(device.lastSeenAt).getTime() > getOfflineThresholdMs();
}

async function markDeviceOnline(device, ipAddress = null) {
  if (!device) return device;
  device.lastSeenAt = new Date();
  device.connectionStatus = 'ONLINE';
  device.offlineAlertSent = false;
  if (ipAddress) {
    device.ipAddress = String(ipAddress).trim();
  }
  await device.save();
  return device;
}

async function syncDeviceConnectionState(device) {
  if (!device) {
    return true;
  }

  const offline = isDeviceOffline(device);
  if (!offline) {
    if (device.connectionStatus !== 'ONLINE') {
      device.connectionStatus = 'ONLINE';
      await Device.updateOne(
        { _id: device._id },
        { $set: { connectionStatus: 'ONLINE' } }
      );
    }
    return false;
  }

  // Only trigger an offline alert if the device has previously connected (lastSeenAt !== null)
  // and has not already triggered an alert for the current offline episode.
  if (device.lastSeenAt !== null) {
    const claimed = await Device.findOneAndUpdate(
      { _id: device._id, offlineAlertSent: { $ne: true } },
      { $set: { offlineAlertSent: true, connectionStatus: 'OFFLINE' } },
      { new: true }
    );

    if (claimed) {
      await createAlertIfEnabled({
        userId: device.userId,
        deviceId: device.deviceId,
        category: 'DEVICE_OFFLINE',
        severity: 'CRITICAL',
        message: `Device ${device.deviceId} is offline (no sync received within configured timeout)`,
      });
    } else if (device.connectionStatus !== 'OFFLINE') {
      await Device.updateOne(
        { _id: device._id },
        { $set: { connectionStatus: 'OFFLINE' } }
      );
    }
  }

  device.connectionStatus = 'OFFLINE';
  return true;
}

module.exports = {
  getOfflineThresholdMs,
  classifyTurbidityQuality,
  computeWaterClarity,
  isDeviceOffline,
  markDeviceOnline,
  syncDeviceConnectionState,
};
