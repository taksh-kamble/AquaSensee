const Device = require('../models/Device');
const WaterChangeRecord = require('../models/WaterChange');
const SensorReading = require('../models/Sensor');
const Command = require('../models/Command');
const {
  ALLOWED_WATER_CHANGE_PERCENTAGES,
  COMMAND_STATUSES,
  COMMAND_TYPES,
  ERROR_CODES,
} = require('../config/constants');
const {
  AppError,
  sendSuccess,
  clampPositiveLimit,
} = require('../utils/apiResponse');
const {
  NON_TERMINAL_STATES,
  TERMINAL_STATES,
  createCommand,
  expireStaleCommands,
  recoverInterruptedWaterChange,
} = require('../services/commandService');
const { markDeviceOnline } = require('../services/sensorService');
const { createAlertIfEnabled } = require('../services/notificationService');

function buildFlatWaterStatus(device) {
  const tanks = device.waterTanks || {};
  return {
    deviceId: device.deviceId,
    aquariumLevel: tanks.aquariumLevel ?? null,
    freshTankLevel: tanks.freshTankLevel ?? null,
    wasteTankLevel: tanks.wasteTankLevel ?? null,
    pump1Status: tanks.pump1Status || 'OFF',
    pump2Status: tanks.pump2Status || 'OFF',
    waterChangeStatus: tanks.waterChangeStatus || 'IDLE',
    currentStep: tanks.currentStep || 'NONE',
    progressPercent: tanks.progressPercent ?? 0,
    durationSeconds: tanks.durationSeconds ?? 0,
    updatedAt: tanks.updatedAt || device.updatedAt || null,
  };
}

async function queueTargetedStopCommand({
  deviceId,
  userId,
  targetRecordId = null,
  targetCommandId = null,
  reason = 'USER_EMERGENCY_STOP',
}) {
  return createCommand({
    deviceId,
    userId,
    command: COMMAND_TYPES.STOP,
    payload: {
      reason,
      targetCommandId,
    },
    relatedRecordId: targetRecordId,
  });
}

async function rollbackWaterChangeInit({ deviceId, userId, record, command }) {
  const cmdFilter = command
    ? { _id: command._id, deviceId }
    : {
        deviceId,
        command: COMMAND_TYPES.WATER_CHANGE,
        relatedRecordId: record._id,
      };

  const deletedPendingCmd = await Command.findOneAndDelete({
    ...cmdFilter,
    status: COMMAND_STATUSES.PENDING,
  });

  if (deletedPendingCmd) {
    await WaterChangeRecord.deleteOne({
      _id: record._id,
      status: COMMAND_STATUSES.PENDING,
    });
    return;
  }

  const existingCmd = await Command.findOne(cmdFilter);
  if (!existingCmd) {
    await WaterChangeRecord.deleteOne({
      _id: record._id,
      status: COMMAND_STATUSES.PENDING,
    });
    return;
  }

  if (existingCmd.status === COMMAND_STATUSES.RUNNING) {
    await WaterChangeRecord.updateOne(
      { _id: record._id, commandId: null },
      { $set: { commandId: existingCmd.commandId } }
    );

    const existingPendingStop = await Command.findOne({
      deviceId,
      command: COMMAND_TYPES.STOP,
      status: COMMAND_STATUSES.PENDING,
      relatedRecordId: record._id,
    });

    if (!existingPendingStop) {
      await queueTargetedStopCommand({
        deviceId,
        userId,
        targetRecordId: record._id,
        targetCommandId: existingCmd.commandId,
        reason: 'USER_EMERGENCY_STOP',
      });
    }
  }
}

async function startWaterChange(req, res, next) {
  try {
    const { percentage, safetyConfirmed } = req.body || {};

    if (safetyConfirmed !== true) {
      return next(
        new AppError(
          400,
          'Replacement water safety confirmation (safetyConfirmed: true) is required',
          ERROR_CODES.VALIDATION_ERROR
        )
      );
    }

    const pct = Number(percentage);
    if (!ALLOWED_WATER_CHANGE_PERCENTAGES.includes(pct)) {
      return next(
        new AppError(
          400,
          'percentage must be one of 10, 20, 25, or 30',
          ERROR_CODES.VALIDATION_ERROR
        )
      );
    }

    await expireStaleCommands(req.device.deviceId);

    const activeOperation = await WaterChangeRecord.findOne({
      deviceId: req.device.deviceId,
      status: { $in: NON_TERMINAL_STATES },
    });

    if (activeOperation) {
      return next(
        new AppError(
          409,
          'A water-change operation is already pending or running for this aquarium',
          ERROR_CODES.CONFLICT
        )
      );
    }

    const latestSensor = await SensorReading.findOne({
      deviceId: req.device.deviceId,
    }).sort({ timestamp: -1 });

    const isHcSr04Disconnected =
      (req.device.sensorHealth && req.device.sensorHealth.hcSr04 === 'DISCONNECTED') ||
      Boolean(
        latestSensor &&
          latestSensor.sensorFlags &&
          latestSensor.sensorFlags.hcSr04Connected === false
      );

    if (isHcSr04Disconnected) {
      return next(
        new AppError(
          400,
          'Cannot start water change while HC-SR04 water-level sensor is disconnected',
          ERROR_CODES.VALIDATION_ERROR
        )
      );
    }

    const currentLevel = latestSensor
      ? Number.isFinite(latestSensor.waterLevel)
        ? latestSensor.waterLevel
        : null
      : req.device.waterTanks && req.device.waterTanks.aquariumLevel;

    if (currentLevel === null || currentLevel === undefined) {
      return next(
        new AppError(
          400,
          'Cannot start water change without an active HC-SR04 aquarium water-level reading',
          ERROR_CODES.VALIDATION_ERROR
        )
      );
    }

    const projectedLevel = currentLevel - pct;
    if (projectedLevel < req.device.minSafeLevelPercent) {
      return next(
        new AppError(
          400,
          `Requested ${pct}% water change from ${currentLevel}% would drop below minimum safe level (${req.device.minSafeLevelPercent}%)`,
          ERROR_CODES.VALIDATION_ERROR
        )
      );
    }

    const estimatedVolumeLiters = Number(
      ((req.device.capacityLiters * pct) / 100).toFixed(2)
    );

    const parsedMaxRuntime = Number(process.env.MAX_PUMP_RUNTIME_SEC);
    const maxPumpRuntimeSec =
      Number.isFinite(parsedMaxRuntime) && parsedMaxRuntime > 0
        ? parsedMaxRuntime
        : null;

    let record;
    try {
      record = await WaterChangeRecord.create({
        deviceId: req.device.deviceId,
        userId: req.user._id,
        percentage: pct,
        estimatedVolumeLiters,
        status: COMMAND_STATUSES.PENDING,
        currentStep: 'PREPARING',
        progressPercent: 0,
        safetyConfirmed: true,
        aquariumLevelBefore: currentLevel,
      });
    } catch (createErr) {
      if (createErr && createErr.code === 11000) {
        return next(
          new AppError(
            409,
            'A water-change operation is already pending or running for this aquarium',
            ERROR_CODES.CONFLICT
          )
        );
      }
      throw createErr;
    }

    let command = null;
    try {
      command = await createCommand({
        deviceId: req.device.deviceId,
        userId: req.user._id,
        command: COMMAND_TYPES.WATER_CHANGE,
        payload: {
          percentage: pct,
          estimatedVolumeLiters,
          minSafeLevelPercent: req.device.minSafeLevelPercent,
          maxPumpRuntimeSec,
        },
        relatedRecordId: record._id,
      });

      record.commandId = command.commandId;
      await record.save();

      const now = new Date();
      const deviceUpdate = await Device.updateOne(
        { _id: req.device._id },
        {
          $set: {
            'waterTanks.waterChangeStatus': COMMAND_STATUSES.PENDING,
            'waterTanks.currentStep': 'PREPARING',
            'waterTanks.progressPercent': 0,
            'waterTanks.updatedAt': now,
          },
        }
      );

      if (!deviceUpdate || deviceUpdate.matchedCount !== 1) {
        throw new AppError(
          404,
          `Aquarium device not found: ${req.device.deviceId}`,
          ERROR_CODES.NOT_FOUND
        );
      }
    } catch (postCreateErr) {
      try {
        await rollbackWaterChangeInit({
          deviceId: req.device.deviceId,
          userId: req.user._id,
          record,
          command,
        });
      } catch (rollbackErr) {
        console.error(
          `Water-change initialization rollback failed for ${req.device.deviceId}:`,
          rollbackErr
        );
        postCreateErr.rollbackError = rollbackErr;
      }
      throw postCreateErr;
    }

    return sendSuccess(res, 201, 'Water-change command queued', {
      command: {
        commandId: command.commandId,
        deviceId: command.deviceId,
        command: command.command,
        status: command.status,
      },
      waterChange: record,
    });
  } catch (err) {
    return next(err);
  }
}

async function stopWaterChange(req, res, next) {
  try {
    await expireStaleCommands(req.device.deviceId);

    const activeOperation = await WaterChangeRecord.findOne({
      deviceId: req.device.deviceId,
      status: { $in: NON_TERMINAL_STATES },
    }).sort({ startedAt: -1 });

    let targetCommandId =
      activeOperation && activeOperation.commandId
        ? activeOperation.commandId
        : null;

    if (!targetCommandId && activeOperation) {
      const linkedCmd = await Command.findOne({
        deviceId: req.device.deviceId,
        command: COMMAND_TYPES.WATER_CHANGE,
        relatedRecordId: activeOperation._id,
        status: { $in: NON_TERMINAL_STATES },
      }).sort({ createdAt: -1 });
      if (linkedCmd) {
        targetCommandId = linkedCmd.commandId;
      }
    }

    const command = await queueTargetedStopCommand({
      deviceId: req.device.deviceId,
      userId: req.user._id,
      targetRecordId: activeOperation ? activeOperation._id : null,
      targetCommandId,
      reason: 'USER_EMERGENCY_STOP',
    });

    return sendSuccess(res, 201, 'Emergency stop command queued', {
      command: {
        commandId: command.commandId,
        deviceId: command.deviceId,
        command: command.command,
        status: command.status,
      },
    });
  } catch (err) {
    return next(err);
  }
}

async function reportWaterChangeStatus(req, res, next) {
  try {
    const {
      commandId,
      triggerSource,
      percentage,
      aquariumLevel,
      freshTankLevel,
      wasteTankLevel,
      pump1Status,
      pump2Status,
      waterChangeStatus,
      currentStep,
      progressPercent,
      durationSeconds,
      failureReason,
    } = req.body || {};

    const normalizedStatus = waterChangeStatus
      ? String(waterChangeStatus).trim().toUpperCase()
      : 'IDLE';

    const validStatuses = ['IDLE', ...Object.values(COMMAND_STATUSES)];
    if (!validStatuses.includes(normalizedStatus)) {
      return next(
        new AppError(
          400,
          `Invalid waterChangeStatus: ${normalizedStatus}`,
          ERROR_CODES.VALIDATION_ERROR
        )
      );
    }

    await expireStaleCommands(req.device.deviceId);

    const now = new Date();
    if (aquariumLevel !== undefined && Number.isFinite(Number(aquariumLevel))) {
      req.device.waterTanks.aquariumLevel = Number(aquariumLevel);
    }
    if (freshTankLevel !== undefined && Number.isFinite(Number(freshTankLevel))) {
      req.device.waterTanks.freshTankLevel = Number(freshTankLevel);
    }
    if (wasteTankLevel !== undefined && Number.isFinite(Number(wasteTankLevel))) {
      req.device.waterTanks.wasteTankLevel = Number(wasteTankLevel);
    }
    if (pump1Status === 'ON' || pump1Status === 'OFF') {
      req.device.waterTanks.pump1Status = pump1Status;
    }
    if (pump2Status === 'ON' || pump2Status === 'OFF') {
      req.device.waterTanks.pump2Status = pump2Status;
    }

    let targetRecord = null;
    if (commandId) {
      targetRecord = await WaterChangeRecord.findOne({
        deviceId: req.device.deviceId,
        commandId: String(commandId).trim(),
      });

      const normalizedTrigger = triggerSource
        ? String(triggerSource).trim().toUpperCase()
        : null;
      if (
        !targetRecord &&
        String(commandId).trim().startsWith('AUTO-') &&
        ['AUTO_TURBIDITY', 'AUTO_REFILL'].includes(normalizedTrigger) &&
        normalizedStatus === COMMAND_STATUSES.RUNNING &&
        req.device.autoWaterChangeEnabled
      ) {
        const existingActive = await WaterChangeRecord.findOne({
          deviceId: req.device.deviceId,
          status: { $in: NON_TERMINAL_STATES },
        });
        if (!existingActive) {
          const pct =
            normalizedTrigger === 'AUTO_REFILL'
              ? 0
              : ALLOWED_WATER_CHANGE_PERCENTAGES.includes(Number(percentage))
                ? Number(percentage)
                : 10;
          const levelBefore =
            aquariumLevel !== undefined && Number.isFinite(Number(aquariumLevel))
              ? Number(aquariumLevel)
              : req.device.waterTanks && req.device.waterTanks.aquariumLevel;
          targetRecord = await WaterChangeRecord.create({
            deviceId: req.device.deviceId,
            userId: req.device.userId,
            commandId: String(commandId).trim(),
            triggerSource: normalizedTrigger,
            percentage: pct,
            estimatedVolumeLiters: Number(
              ((req.device.capacityLiters * pct) / 100).toFixed(2)
            ),
            status: COMMAND_STATUSES.RUNNING,
            currentStep: currentStep ? String(currentStep).trim() : 'PREPARING',
            progressPercent: Number.isFinite(Number(progressPercent))
              ? Number(progressPercent)
              : 0,
            safetyConfirmed: true,
            aquariumLevelBefore: levelBefore ?? null,
          });
          await createAlertIfEnabled({
            userId: req.device.userId,
            deviceId: req.device.deviceId,
            category: 'WATER_CHANGE',
            severity: 'INFO',
            message:
              normalizedTrigger === 'AUTO_REFILL'
                ? `Automatic evaporation refill started on ${req.device.deviceId}`
                : `Automatic ${pct}% water change started on ${req.device.deviceId}`,
          });
        }
      }
    } else {
      targetRecord = await WaterChangeRecord.findOne({
        deviceId: req.device.deviceId,
        status: { $in: NON_TERMINAL_STATES },
      }).sort({ startedAt: -1 });

      if (!targetRecord && TERMINAL_STATES.includes(normalizedStatus)) {
        targetRecord = await WaterChangeRecord.findOne({
          deviceId: req.device.deviceId,
          status: normalizedStatus,
        }).sort({ startedAt: -1 });
      }
    }

    const currentDeviceStatus = req.device.waterTanks.waterChangeStatus || 'IDLE';
    const isDeviceTerminalWithoutActive =
      TERMINAL_STATES.includes(currentDeviceStatus) &&
      (!targetRecord || TERMINAL_STATES.includes(targetRecord.status));
    const isIncomingNonTerminal = NON_TERMINAL_STATES.includes(normalizedStatus);

    const hasInterruptedRunning =
      normalizedStatus === 'IDLE' &&
      ((targetRecord && targetRecord.status === COMMAND_STATUSES.RUNNING) ||
        currentDeviceStatus === COMMAND_STATUSES.RUNNING);

    if (hasInterruptedRunning) {
      await recoverInterruptedWaterChange({
        device: req.device,
        activeRecord: targetRecord,
        failureReason,
        aquariumLevel,
        now,
      });

      req.device.waterTanks.waterChangeStatus = 'IDLE';
      req.device.waterTanks.currentStep =
        currentStep !== undefined ? String(currentStep).trim() : 'NONE';
      req.device.waterTanks.progressPercent = 0;
      req.device.waterTanks.durationSeconds = 0;
      req.device.waterTanks.pump1Status = 'OFF';
      req.device.waterTanks.pump2Status = 'OFF';
      req.device.waterTanks.updatedAt = now;
      await markDeviceOnline(req.device);

      return sendSuccess(
        res,
        200,
        'Water-change status updated',
        buildFlatWaterStatus(req.device)
      );
    }

    const preservePendingQueueOnIdle =
      normalizedStatus === 'IDLE' &&
      currentDeviceStatus === COMMAND_STATUSES.PENDING &&
      targetRecord &&
      targetRecord.status === COMMAND_STATUSES.PENDING;

    if (
      !preservePendingQueueOnIdle &&
      !(isDeviceTerminalWithoutActive && isIncomingNonTerminal)
    ) {
      req.device.waterTanks.waterChangeStatus = normalizedStatus;
      if (currentStep !== undefined) {
        req.device.waterTanks.currentStep = String(currentStep).trim();
      }
      if (
        progressPercent !== undefined &&
        Number.isFinite(Number(progressPercent))
      ) {
        req.device.waterTanks.progressPercent = Number(progressPercent);
      } else if (normalizedStatus === COMMAND_STATUSES.COMPLETED) {
        req.device.waterTanks.progressPercent = 100;
      }
      if (
        durationSeconds !== undefined &&
        Number.isFinite(Number(durationSeconds))
      ) {
        req.device.waterTanks.durationSeconds = Number(durationSeconds);
      }
    }

    if (
      normalizedStatus === 'IDLE' ||
      (TERMINAL_STATES.includes(normalizedStatus) && !isIncomingNonTerminal)
    ) {
      if (pump1Status === undefined) req.device.waterTanks.pump1Status = 'OFF';
      if (pump2Status === undefined) req.device.waterTanks.pump2Status = 'OFF';
    }

    req.device.waterTanks.updatedAt = now;
    await markDeviceOnline(req.device);

    if (
      normalizedStatus === COMMAND_STATUSES.RUNNING &&
      targetRecord &&
      targetRecord.commandId
    ) {
      await Command.updateOne(
        {
          deviceId: req.device.deviceId,
          commandId: targetRecord.commandId,
          status: COMMAND_STATUSES.RUNNING,
        },
        { $currentDate: { updatedAt: true } }
      );
    }

    if (targetRecord && normalizedStatus !== 'IDLE') {
      const previousRecordStatus = targetRecord.status;
      const wasTerminal = TERMINAL_STATES.includes(previousRecordStatus);

      if (!wasTerminal) {
        targetRecord.status = normalizedStatus;
        if (currentStep !== undefined) {
          targetRecord.currentStep = String(currentStep).trim();
        }
        if (TERMINAL_STATES.includes(normalizedStatus)) {
          targetRecord.completedAt = targetRecord.completedAt || now;
        }
      }

      if (!wasTerminal || previousRecordStatus === normalizedStatus) {
        if (
          progressPercent !== undefined &&
          Number.isFinite(Number(progressPercent))
        ) {
          targetRecord.progressPercent = Number(progressPercent);
        }
        if (
          durationSeconds !== undefined &&
          Number.isFinite(Number(durationSeconds))
        ) {
          targetRecord.durationSeconds = Number(durationSeconds);
        }
        if (
          aquariumLevel !== undefined &&
          Number.isFinite(Number(aquariumLevel))
        ) {
          targetRecord.aquariumLevelAfter = Number(aquariumLevel);
        }
        if (failureReason && !targetRecord.failureReason) {
          targetRecord.failureReason = String(failureReason).trim();
        }
        await targetRecord.save();
      }

      if (
        !wasTerminal &&
        [COMMAND_STATUSES.FAILED, COMMAND_STATUSES.STOPPED].includes(
          normalizedStatus
        )
      ) {
        await createAlertIfEnabled({
          userId: req.device.userId,
          deviceId: req.device.deviceId,
          category: 'WATER_CHANGE',
          severity:
            normalizedStatus === COMMAND_STATUSES.FAILED ? 'CRITICAL' : 'WARNING',
          message: `Water change ${normalizedStatus.toLowerCase()} on ${req.device.deviceId}${
            failureReason ? `: ${failureReason}` : ''
          }`,
        });
      }
    }

    return sendSuccess(
      res,
      200,
      'Water-change status updated',
      buildFlatWaterStatus(req.device)
    );
  } catch (err) {
    return next(err);
  }
}

async function getWaterChangeStatus(req, res, next) {
  try {
    const expiredCount = await expireStaleCommands(req.device.deviceId);
    const device =
      expiredCount > 0 ? await Device.findById(req.device._id) : req.device;

    return sendSuccess(
      res,
      200,
      'Water-change status retrieved',
      buildFlatWaterStatus(device)
    );
  } catch (err) {
    return next(err);
  }
}

async function getWaterChangeHistory(req, res, next) {
  try {
    const limit = clampPositiveLimit(req.query && req.query.limit, 50, 200);
    const records = await WaterChangeRecord.find({
      deviceId: req.device.deviceId,
    })
      .sort({ startedAt: -1 })
      .limit(limit);

    return sendSuccess(res, 200, 'Water-change history retrieved', {
      deviceId: req.device.deviceId,
      records,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  startWaterChange,
  stopWaterChange,
  reportWaterChangeStatus,
  getWaterChangeStatus,
  getWaterChangeHistory,
};
