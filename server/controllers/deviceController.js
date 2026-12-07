const Device = require('../models/Device');
const Command = require('../models/Command');
const FeedingRecord = require('../models/Feeding');
const FeedingSchedule = require('../models/FeedingSchedule');
const {
  COMMAND_STATUSES,
  COMMAND_TYPES,
  ERROR_CODES,
  INITIAL_DEVICE_ID,
  PELLETS_PER_CYCLE,
} = require('../config/constants');
const { resolveFeedQuantity } = require('../services/feedingService');
const { AppError, sendSuccess } = require('../utils/apiResponse');
const {
  generateDeviceToken,
  hashDeviceToken,
} = require('../services/deviceTokenService');
const {
  expireStaleCommands,
  createCommand,
  acknowledgeCommand,
} = require('../services/commandService');
const {
  markDeviceOnline,
  syncDeviceConnectionState,
} = require('../services/sensorService');
const { createAlertIfEnabled } = require('../services/notificationService');

function parseFiniteNumber(value, fieldName) {
  if (
    value === null ||
    value === undefined ||
    typeof value === 'boolean' ||
    typeof value === 'object' ||
    (typeof value === 'string' && value.trim() === '')
  ) {
    throw new AppError(
      400,
      `${fieldName} must be a valid finite number`,
      ERROR_CODES.VALIDATION_ERROR
    );
  }
  const num = Number(value);
  if (!Number.isFinite(num)) {
    throw new AppError(
      400,
      `${fieldName} must be a valid finite number`,
      ERROR_CODES.VALIDATION_ERROR
    );
  }
  return num;
}

function validateTemperatureRange(minTemp, maxTemp) {
  if (minTemp < 0 || minTemp > 45) {
    throw new AppError(
      400,
      'minTempThreshold must be between 0°C and 45°C',
      ERROR_CODES.VALIDATION_ERROR
    );
  }
  if (maxTemp < 0 || maxTemp > 45) {
    throw new AppError(
      400,
      'maxTempThreshold must be between 0°C and 45°C',
      ERROR_CODES.VALIDATION_ERROR
    );
  }
  if (minTemp >= maxTemp) {
    throw new AppError(
      400,
      'minTempThreshold must be less than maxTempThreshold',
      ERROR_CODES.VALIDATION_ERROR
    );
  }
}

async function listDevices(req, res, next) {
  try {
    const devices = await Device.find({ userId: req.user._id }).sort({
      createdAt: 1,
    });

    const formatted = await Promise.all(
      devices.map(async (d) => {
        const offline = await syncDeviceConnectionState(d);
        const safe = d.toSafeJSON();
        safe.connectionStatus = offline ? 'OFFLINE' : 'ONLINE';
        return safe;
      })
    );

    return sendSuccess(res, 200, 'Aquariums retrieved successfully', {
      devices: formatted,
    });
  } catch (err) {
    return next(err);
  }
}

async function createDevice(req, res, next) {
  try {
    const {
      deviceId,
      name,
      capacityLiters,
      minSafeLevelPercent,
      minTempThreshold,
      maxTempThreshold,
      controllerModel,
      autoWaterChangeEnabled,
    } = req.body || {};

    if (typeof name !== 'string' || !name.trim() || capacityLiters === undefined) {
      return next(
        new AppError(
          400,
          'name and capacityLiters are required',
          ERROR_CODES.VALIDATION_ERROR
        )
      );
    }

    const parsedCapacity = parseFiniteNumber(capacityLiters, 'capacityLiters');
    const parsedMinSafe =
      minSafeLevelPercent !== undefined
        ? parseFiniteNumber(minSafeLevelPercent, 'minSafeLevelPercent')
        : 50;
    const minTemp =
      minTempThreshold !== undefined
        ? parseFiniteNumber(minTempThreshold, 'minTempThreshold')
        : 24.0;
    const maxTemp =
      maxTempThreshold !== undefined
        ? parseFiniteNumber(maxTempThreshold, 'maxTempThreshold')
        : 29.0;

    validateTemperatureRange(minTemp, maxTemp);

    let normalizedDeviceId;
    if (deviceId === undefined) {
      normalizedDeviceId = INITIAL_DEVICE_ID.trim().toUpperCase();
    } else {
      if (typeof deviceId !== 'string' || !deviceId.trim()) {
        return next(
          new AppError(
            400,
            'deviceId must be a non-empty string',
            ERROR_CODES.VALIDATION_ERROR
          )
        );
      }
      normalizedDeviceId = deviceId.trim().toUpperCase();
    }

    const provisionedToken = generateDeviceToken();
    const deviceTokenHash = hashDeviceToken(provisionedToken);

    const device = await Device.create({
      deviceId: normalizedDeviceId,
      userId: req.user._id,
      deviceTokenHash,
      name: name.trim(),
      capacityLiters: parsedCapacity,
      minSafeLevelPercent: parsedMinSafe,
      minTempThreshold: minTemp,
      maxTempThreshold: maxTemp,
      controllerModel: controllerModel
        ? String(controllerModel).trim()
        : 'ESP32-WROOM-32',
      autoWaterChangeEnabled:
        typeof autoWaterChangeEnabled === 'boolean'
          ? autoWaterChangeEnabled
          : false,
    });

    return sendSuccess(
      res,
      201,
      'Aquarium device provisioned. Save the device token securely; it will not be shown again.',
      {
        device: device.toSafeJSON(),
        provisionedToken,
      }
    );
  } catch (err) {
    return next(err);
  }
}

async function getDevice(req, res, next) {
  try {
    const offline = await syncDeviceConnectionState(req.device);
    const safe = req.device.toSafeJSON();
    safe.connectionStatus = offline ? 'OFFLINE' : 'ONLINE';
    return sendSuccess(res, 200, 'Aquarium details retrieved', {
      device: safe,
    });
  } catch (err) {
    return next(err);
  }
}

async function updateDevice(req, res, next) {
  try {
    const {
      name,
      capacityLiters,
      minSafeLevelPercent,
      minTempThreshold,
      maxTempThreshold,
      controllerModel,
      autoWaterChangeEnabled,
    } = req.body || {};

    if (name !== undefined) {
      if (typeof name !== 'string' || !name.trim()) {
        return next(
          new AppError(
            400,
            'name must be a non-empty string',
            ERROR_CODES.VALIDATION_ERROR
          )
        );
      }
      req.device.name = name.trim();
    }
    if (capacityLiters !== undefined) {
      req.device.capacityLiters = parseFiniteNumber(
        capacityLiters,
        'capacityLiters'
      );
    }
    if (minSafeLevelPercent !== undefined) {
      req.device.minSafeLevelPercent = parseFiniteNumber(
        minSafeLevelPercent,
        'minSafeLevelPercent'
      );
    }
    if (minTempThreshold !== undefined) {
      req.device.minTempThreshold = parseFiniteNumber(
        minTempThreshold,
        'minTempThreshold'
      );
    }
    if (maxTempThreshold !== undefined) {
      req.device.maxTempThreshold = parseFiniteNumber(
        maxTempThreshold,
        'maxTempThreshold'
      );
    }
    if (controllerModel !== undefined) {
      if (typeof controllerModel !== 'string' || !controllerModel.trim()) {
        return next(
          new AppError(
            400,
            'controllerModel must be a non-empty string',
            ERROR_CODES.VALIDATION_ERROR
          )
        );
      }
      req.device.controllerModel = controllerModel.trim();
    }
    if (autoWaterChangeEnabled !== undefined) {
      if (typeof autoWaterChangeEnabled !== 'boolean') {
        return next(
          new AppError(
            400,
            'autoWaterChangeEnabled must be a boolean',
            ERROR_CODES.VALIDATION_ERROR
          )
        );
      }
      req.device.autoWaterChangeEnabled = autoWaterChangeEnabled;
    }

    validateTemperatureRange(
      req.device.minTempThreshold,
      req.device.maxTempThreshold
    );

    await req.device.save();
    return sendSuccess(res, 200, 'Aquarium settings updated', {
      device: req.device.toSafeJSON(),
    });
  } catch (err) {
    return next(err);
  }
}

async function rotateDeviceToken(req, res, next) {
  try {
    const newToken = generateDeviceToken();
    req.device.deviceTokenHash = hashDeviceToken(newToken);
    await req.device.save();

    return sendSuccess(
      res,
      200,
      'Device token rotated. Save the new token securely; it will not be shown again.',
      {
        deviceId: req.device.deviceId,
        provisionedToken: newToken,
      }
    );
  } catch (err) {
    return next(err);
  }
}

async function triggerManualFeed(req, res, next) {
  try {
    const body = req.body || {};
    const { requestedPellets, cycles, portionSize } = resolveFeedQuantity({
      requestedPellets: body.requestedPellets,
      cycles: body.cycles,
      rotations: body.rotations,
      portionSize: body.portionSize,
      defaultCycles: 1,
    });

    const feedingRecord = await FeedingRecord.create({
      deviceId: req.device.deviceId,
      userId: req.user._id,
      feedingType: 'MANUAL',
      source: 'WEB',
      portionSize,
      requestedPellets,
      cycles,
      status: COMMAND_STATUSES.PENDING,
    });

    const command = await createCommand({
      deviceId: req.device.deviceId,
      userId: req.user._id,
      command: COMMAND_TYPES.FEED,
      payload: {
        requestedPellets,
        cycles,
        portionSize,
      },
      relatedRecordId: feedingRecord._id,
    });

    feedingRecord.commandId = command.commandId;
    await feedingRecord.save();

    return sendSuccess(res, 201, 'Manual feeding command queued', {
      command: {
        commandId: command.commandId,
        deviceId: command.deviceId,
        command: command.command,
        payload: command.payload,
        status: command.status,
        expiresAt: command.expiresAt,
      },
      feedingRecord,
    });
  } catch (err) {
    return next(err);
  }
}

async function getPendingCommands(req, res, next) {
  try {
    await expireStaleCommands(req.device.deviceId);
    await markDeviceOnline(req.device);

    const rawCommands = await Command.find({
      deviceId: req.device.deviceId,
      status: COMMAND_STATUSES.PENDING,
    })
      .sort({ createdAt: 1 })
      .select(
        'commandId deviceId command payload relatedRecordId status expiresAt createdAt'
      );

    const suppressedCommandIds = new Set();
    const suppressedRecordIds = new Set();

    for (const cmd of rawCommands) {
      if (cmd.command === COMMAND_TYPES.STOP) {
        if (
          cmd.payload &&
          typeof cmd.payload.targetCommandId === 'string' &&
          cmd.payload.targetCommandId.trim()
        ) {
          suppressedCommandIds.add(cmd.payload.targetCommandId.trim());
        }
        if (cmd.relatedRecordId) {
          suppressedRecordIds.add(String(cmd.relatedRecordId));
        }
      }
    }

    const filteredCommands = rawCommands.filter((cmd) => {
      if (cmd.command !== COMMAND_TYPES.WATER_CHANGE) {
        return true;
      }
      if (suppressedCommandIds.has(cmd.commandId)) {
        return false;
      }
      if (cmd.relatedRecordId && suppressedRecordIds.has(String(cmd.relatedRecordId))) {
        return false;
      }
      return true;
    });

    filteredCommands.sort((a, b) => {
      const priorityA = a.command === COMMAND_TYPES.STOP ? 0 : 1;
      const priorityB = b.command === COMMAND_TYPES.STOP ? 0 : 1;
      if (priorityA !== priorityB) {
        return priorityA - priorityB;
      }
      return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    });

    const commands = filteredCommands.map((cmd) => ({
      _id: cmd._id,
      commandId: cmd.commandId,
      deviceId: cmd.deviceId,
      command: cmd.command,
      payload: cmd.payload,
      status: cmd.status,
      expiresAt: cmd.expiresAt,
      createdAt: cmd.createdAt,
    }));

    return sendSuccess(res, 200, 'Pending commands fetched', {
      deviceId: req.device.deviceId,
      deviceConfig: {
        autoWaterChangeEnabled: Boolean(req.device.autoWaterChangeEnabled),
        minSafeLevelPercent: req.device.minSafeLevelPercent,
      },
      commands,
    });
  } catch (err) {
    return next(err);
  }
}

async function ackCommand(req, res, next) {
  try {
    const { commandId, status, failureReason } = req.body || {};
    if (!commandId || !status) {
      return next(
        new AppError(
          400,
          'commandId and status are required',
          ERROR_CODES.VALIDATION_ERROR
        )
      );
    }

    const updated = await acknowledgeCommand({
      commandId: String(commandId).trim(),
      deviceId: req.device.deviceId,
      status: String(status).trim().toUpperCase(),
      failureReason,
    });

    await markDeviceOnline(req.device);

    if (
      updated.command === COMMAND_TYPES.FEED &&
      [COMMAND_STATUSES.COMPLETED, COMMAND_STATUSES.FAILED].includes(
        updated.status
      )
    ) {
      await createAlertIfEnabled({
        userId: req.device.userId,
        deviceId: req.device.deviceId,
        category: 'FEEDING',
        severity: updated.status === COMMAND_STATUSES.FAILED ? 'WARNING' : 'INFO',
        message:
          updated.status === COMMAND_STATUSES.FAILED
            ? `Feeding failed on ${req.device.deviceId}${
                updated.failureReason ? `: ${updated.failureReason}` : ''
              }`
            : `Manual feeding completed on ${req.device.deviceId}`,
      });
    }

    return sendSuccess(res, 200, 'Command acknowledgment recorded', {
      command: {
        commandId: updated.commandId,
        deviceId: updated.deviceId,
        command: updated.command,
        status: updated.status,
        acknowledgedAt: updated.acknowledgedAt,
      },
    });
  } catch (err) {
    return next(err);
  }
}

async function getDeviceSchedulesForSync(req, res, next) {
  try {
    const now = new Date();
    const schedules = await FeedingSchedule.find({
      deviceId: req.device.deviceId,
      enabled: true,
    }).sort({ time: 1 });

    await FeedingSchedule.updateMany(
      { deviceId: req.device.deviceId, enabled: true },
      { $set: { syncStatus: 'SYNCED', lastSyncedAt: now } }
    );

    req.device.lastSeenAt = now;
    req.device.connectionStatus = 'ONLINE';
    req.device.offlineAlertSent = false;
    await req.device.save();

    return sendSuccess(res, 200, 'Device feeding schedules synchronized', {
      deviceId: req.device.deviceId,
      syncedAt: now.toISOString(),
      deviceConfig: {
        autoWaterChangeEnabled: Boolean(req.device.autoWaterChangeEnabled),
        minSafeLevelPercent: req.device.minSafeLevelPercent,
      },
      schedules: schedules.map((s) => {
        const rotations = s.rotations || 1;
        const requestedPellets =
          s.requestedPellets || rotations * PELLETS_PER_CYCLE;
        return {
          scheduleId: s._id,
          label: s.label,
          time: s.time,
          daysOfWeek: s.daysOfWeek,
          requestedPellets,
          portionSize: s.portionSize,
          rotations,
          enabled: s.enabled,
        };
      }),
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  listDevices,
  createDevice,
  getDevice,
  updateDevice,
  rotateDeviceToken,
  triggerManualFeed,
  getPendingCommands,
  ackCommand,
  getDeviceSchedulesForSync,
};
