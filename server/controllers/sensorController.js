const SensorReading = require('../models/Sensor');
const { ERROR_CODES } = require('../config/constants');
const { AppError, sendSuccess } = require('../utils/apiResponse');
const {
  classifyTurbidityQuality,
  computeWaterClarity,
  markDeviceOnline,
  syncDeviceConnectionState,
} = require('../services/sensorService');
const {
  emitThresholdAlertIfDue,
  clearThresholdAlertState,
} = require('../services/notificationService');

const RANGE_MS = Object.freeze({
  '1h': 60 * 60 * 1000,
  '24h': 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
});

function parseOptionalBoolean(value, defaultValue) {
  if (value === undefined || value === null) return defaultValue;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true') return true;
    if (normalized === 'false') return false;
  }
  return defaultValue;
}

function parseSensorMetric({ value, connected, min, max, label }) {
  if (!connected) {
    return null;
  }

  if (
    value === undefined ||
    value === null ||
    value === '' ||
    typeof value === 'boolean' ||
    !Number.isFinite(Number(value))
  ) {
    throw new AppError(
      400,
      `Valid numeric ${label} is required when sensor is connected`,
      ERROR_CODES.VALIDATION_ERROR
    );
  }

  const numeric = Number(value);
  if (numeric < min || numeric > max) {
    throw new AppError(
      400,
      `${label} must be between ${min} and ${max}`,
      ERROR_CODES.VALIDATION_ERROR
    );
  }

  return numeric;
}

async function ingestSensorReading(req, res, next) {
  try {
    const {
      temperature,
      waterLevel,
      distanceCm,
      turbidityRaw,
      turbidityQuality: reportedTurbidityQuality,
      turbidityConnected,
      sensorFlags,
      ipAddress,
      timestamp,
    } = req.body || {};

    const dsConnected = parseOptionalBoolean(
      sensorFlags && sensorFlags.ds18b20Connected,
      true
    );
    const hcConnected = parseOptionalBoolean(
      sensorFlags && sensorFlags.hcSr04Connected,
      true
    );
    const rawFlagTurbidity =
      sensorFlags && sensorFlags.turbidityConnected !== undefined
        ? sensorFlags.turbidityConnected
        : turbidityConnected;
    const isTurbidityConnected = parseOptionalBoolean(rawFlagTurbidity, false);

    const parsedTemperature = parseSensorMetric({
      value: temperature,
      connected: dsConnected,
      min: -10,
      max: 85,
      label: 'temperature',
    });
    const parsedWaterLevel = parseSensorMetric({
      value: waterLevel,
      connected: hcConnected,
      min: 0,
      max: 100,
      label: 'waterLevel',
    });

    let parsedTimestamp = new Date();
    if (timestamp !== undefined && timestamp !== null) {
      parsedTimestamp = new Date(timestamp);
      if (Number.isNaN(parsedTimestamp.getTime())) {
        return next(
          new AppError(
            400,
            'Invalid timestamp provided',
            ERROR_CODES.VALIDATION_ERROR
          )
        );
      }
    }

    const rawAdc =
      isTurbidityConnected && turbidityRaw !== undefined && turbidityRaw !== null && turbidityRaw !== ''
        ? Number(turbidityRaw)
        : null;

    if (rawAdc !== null && (!Number.isFinite(rawAdc) || rawAdc < 0)) {
      return next(
        new AppError(
          400,
          'turbidityRaw must be a non-negative number when connected',
          ERROR_CODES.VALIDATION_ERROR
        )
      );
    }

    const parsedDistanceCm =
      hcConnected &&
      distanceCm !== undefined &&
      distanceCm !== null &&
      distanceCm !== '' &&
      Number.isFinite(Number(distanceCm)) &&
      Number(distanceCm) >= 0 &&
      Number(distanceCm) <= 500
        ? Number(distanceCm)
        : null;

    const waterClarity = computeWaterClarity(rawAdc, isTurbidityConnected);
    const turbidityQuality = classifyTurbidityQuality(
      rawAdc,
      isTurbidityConnected,
      reportedTurbidityQuality
    );

    const reading = await SensorReading.create({
      deviceId: req.device.deviceId,
      temperature: parsedTemperature,
      waterLevel: parsedWaterLevel,
      distanceCm: parsedDistanceCm,
      turbidityRaw: rawAdc,
      turbidityQuality,
      waterClarity,
      turbidityConnected: isTurbidityConnected,
      sensorFlags: {
        ds18b20Connected: dsConnected,
        hcSr04Connected: hcConnected,
        turbidityConnected: isTurbidityConnected,
      },
      timestamp: parsedTimestamp,
    });

    req.device.sensorHealth = {
      ds18b20: dsConnected ? 'CONNECTED' : 'DISCONNECTED',
      hcSr04: hcConnected ? 'CONNECTED' : 'DISCONNECTED',
      turbidity: isTurbidityConnected ? 'CONNECTED' : 'DISCONNECTED',
    };
    req.device.waterTanks.aquariumLevel = reading.waterLevel;
    await markDeviceOnline(req.device, ipAddress);

    if (dsConnected && reading.temperature !== null) {
      if (
        reading.temperature < req.device.minTempThreshold ||
        reading.temperature > req.device.maxTempThreshold
      ) {
        await emitThresholdAlertIfDue({
          device: req.device,
          field: 'temperature',
          category: 'TEMPERATURE',
          severity: 'WARNING',
          message: `Temperature ${reading.temperature}°C outside target range (${req.device.minTempThreshold}°C–${req.device.maxTempThreshold}°C) on ${req.device.deviceId}`,
        });
      } else {
        await clearThresholdAlertState({
          deviceId: req.device.deviceId,
          field: 'temperature',
        });
      }
    }

    if (hcConnected && reading.waterLevel !== null) {
      if (reading.waterLevel < req.device.minSafeLevelPercent) {
        await emitThresholdAlertIfDue({
          device: req.device,
          field: 'waterLevel',
          category: 'WATER_LEVEL',
          severity: 'CRITICAL',
          message: `Aquarium water level (${reading.waterLevel}%) dropped below safe threshold (${req.device.minSafeLevelPercent}%) on ${req.device.deviceId}`,
        });
      } else {
        await clearThresholdAlertState({
          deviceId: req.device.deviceId,
          field: 'waterLevel',
        });
      }
    }

    return sendSuccess(res, 201, 'Sensor reading recorded', {
      reading,
    });
  } catch (err) {
    return next(err);
  }
}

async function getLatestReading(req, res, next) {
  try {
    const latest = await SensorReading.findOne({
      deviceId: req.device.deviceId,
    }).sort({ timestamp: -1 });

    const offline = await syncDeviceConnectionState(req.device);

    const calibrationStatus =
      process.env.TURBIDITY_CALIBRATION_MODE || 'pending_physical_testing';
    const latestTurbidityQuality = latest
      ? latest.turbidityQuality ||
        classifyTurbidityQuality(latest.turbidityRaw, latest.turbidityConnected)
      : null;

    return sendSuccess(res, 200, 'Latest sensor readings retrieved', {
      deviceId: req.device.deviceId,
      connectionStatus: offline ? 'OFFLINE' : 'ONLINE',
      outdated: offline,
      lastSeenAt: req.device.lastSeenAt,
      sensorHealth: req.device.sensorHealth,
      calibrationStatus,
      turbidityThresholdsProvisional:
        calibrationStatus === 'pending_physical_testing',
      reading: latest
        ? {
            temperature: latest.temperature,
            waterLevel: latest.waterLevel,
            distanceCm: latest.distanceCm ?? null,
            turbidityRaw: latest.turbidityRaw,
            turbidityQuality: latestTurbidityQuality,
            waterClarity: latest.waterClarity,
            turbidityConnected: latest.turbidityConnected,
            turbidityUnavailable:
              !latest.turbidityConnected || latest.waterClarity === null,
            sensorFlags: latest.sensorFlags || {
              ds18b20Connected: latest.temperature !== null,
              hcSr04Connected: latest.waterLevel !== null,
              turbidityConnected: Boolean(latest.turbidityConnected),
            },
            timestamp: latest.timestamp,
          }
        : null,
    });
  } catch (err) {
    return next(err);
  }
}

async function getSensorHistory(req, res, next) {
  try {
    const rangeKey =
      req.query && RANGE_MS[req.query.range] ? req.query.range : '24h';
    const since = new Date(Date.now() - RANGE_MS[rangeKey]);

    const readings = await SensorReading.find({
      deviceId: req.device.deviceId,
      timestamp: { $gte: since },
    })
      .sort({ timestamp: 1 })
      .select(
        'temperature waterLevel distanceCm turbidityRaw turbidityQuality waterClarity turbidityConnected sensorFlags timestamp'
      );

    let tempSum = 0;
    let tempCount = 0;
    let levelSum = 0;
    let levelCount = 0;
    let claritySum = 0;
    let clarityCount = 0;

    for (const r of readings) {
      if (r.temperature !== null && r.temperature !== undefined) {
        tempSum += r.temperature;
        tempCount += 1;
      }
      if (r.waterLevel !== null && r.waterLevel !== undefined) {
        levelSum += r.waterLevel;
        levelCount += 1;
      }
      if (r.waterClarity !== null && r.waterClarity !== undefined) {
        claritySum += r.waterClarity;
        clarityCount += 1;
      }
    }

    const count = readings.length;
    const summary = {
      count,
      avgTemperature: tempCount ? Number((tempSum / tempCount).toFixed(2)) : null,
      avgWaterLevel: levelCount ? Number((levelSum / levelCount).toFixed(1)) : null,
      avgWaterClarity: clarityCount
        ? Number((claritySum / clarityCount).toFixed(1))
        : null,
    };

    return sendSuccess(res, 200, 'Sensor history retrieved', {
      deviceId: req.device.deviceId,
      range: rangeKey,
      summary,
      readings,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  ingestSensorReading,
  getLatestReading,
  getSensorHistory,
};
