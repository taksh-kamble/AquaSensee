const crypto = require('crypto');
const Command = require('../models/Command');
const Device = require('../models/Device');
const FeedingRecord = require('../models/Feeding');
const WaterChangeRecord = require('../models/WaterChange');
const {
  COMMAND_STATUSES,
  COMMAND_TYPES,
  COMMAND_EXPIRY_MS,
  RUNNING_COMMAND_TIMEOUT_MS,
  ERROR_CODES,
} = require('../config/constants');
const { AppError } = require('../utils/apiResponse');
const { createAlertIfEnabled } = require('./notificationService');

function getRunningCommandTimeoutMs() {
  const configured = Number(process.env.RUNNING_COMMAND_TIMEOUT_MS);
  if (Number.isFinite(configured) && configured > 0) {
    return configured;
  }
  return RUNNING_COMMAND_TIMEOUT_MS;
}

const ALLOWED_ACK_STATUSES = [
  COMMAND_STATUSES.RUNNING,
  COMMAND_STATUSES.COMPLETED,
  COMMAND_STATUSES.FAILED,
  COMMAND_STATUSES.STOPPED,
];

const NON_TERMINAL_STATES = [
  COMMAND_STATUSES.PENDING,
  COMMAND_STATUSES.RUNNING,
];

const TERMINAL_STATES = [
  COMMAND_STATUSES.COMPLETED,
  COMMAND_STATUSES.FAILED,
  COMMAND_STATUSES.STOPPED,
  COMMAND_STATUSES.EXPIRED,
];

function generateCommandId() {
  return `cmd_${crypto.randomBytes(6).toString('hex')}`;
}

async function expireStaleCommands(deviceId) {
  const now = new Date();
  const runningCutoff = new Date(now.getTime() - getRunningCommandTimeoutMs());

  const [stalePendingCommands, staleRunningCommands] = await Promise.all([
    Command.find({
      deviceId,
      status: COMMAND_STATUSES.PENDING,
      expiresAt: { $lte: now },
    }),
    Command.find({
      deviceId,
      status: COMMAND_STATUSES.RUNNING,
      updatedAt: { $lte: runningCutoff },
    }),
  ]);

  const staleCommands = [...stalePendingCommands, ...staleRunningCommands];
  let expiredWaterChange = false;

  if (stalePendingCommands.length > 0) {
    const pendingIds = stalePendingCommands.map((cmd) => cmd._id);
    await Command.updateMany(
      { _id: { $in: pendingIds }, status: COMMAND_STATUSES.PENDING },
      {
        $set: {
          status: COMMAND_STATUSES.EXPIRED,
          failureReason: 'Command expired before device acknowledgment',
        },
      }
    );
  }

  if (staleRunningCommands.length > 0) {
    const runningIds = staleRunningCommands.map((cmd) => cmd._id);
    await Command.updateMany(
      { _id: { $in: runningIds }, status: COMMAND_STATUSES.RUNNING },
      {
        $set: {
          status: COMMAND_STATUSES.EXPIRED,
          failureReason:
            'Running command timed out without completion acknowledgment',
        },
      }
    );
  }

  for (const cmd of staleCommands) {
    const isRunningTimeout = cmd.status === COMMAND_STATUSES.RUNNING;
    const reason = isRunningTimeout
      ? 'Operation timed out in RUNNING state without device completion acknowledgment'
      : 'Command expired before device acknowledgment';

    if (cmd.command === COMMAND_TYPES.FEED && cmd.relatedRecordId) {
      await FeedingRecord.updateOne(
        {
          _id: cmd.relatedRecordId,
          status: { $in: NON_TERMINAL_STATES },
        },
        { $set: { status: COMMAND_STATUSES.EXPIRED } }
      );
    } else if (cmd.command === COMMAND_TYPES.WATER_CHANGE) {
      if (cmd.relatedRecordId) {
        const wcRes = await WaterChangeRecord.updateOne(
          {
            _id: cmd.relatedRecordId,
            status: { $in: NON_TERMINAL_STATES },
          },
          {
            $set: {
              status: COMMAND_STATUSES.EXPIRED,
              currentStep: 'EXPIRED',
              completedAt: now,
              failureReason: reason,
            },
          }
        );
        if (wcRes.modifiedCount > 0) {
          expiredWaterChange = true;
          if (isRunningTimeout) {
            await createAlertIfEnabled({
              userId: cmd.userId,
              deviceId,
              category: 'WATER_CHANGE',
              severity: 'CRITICAL',
              message: `Water change timed out on ${deviceId}: ${reason}`,
            });
          }
        }
      }
      if (!expiredWaterChange) {
        const remainingActive = await WaterChangeRecord.exists({
          deviceId,
          status: { $in: NON_TERMINAL_STATES },
        });
        if (!remainingActive) {
          expiredWaterChange = true;
        }
      }
    }
  }

  // Also recover orphaned RUNNING WaterChangeRecords whose command was absent/expired earlier
  const orphanStaleWc = await WaterChangeRecord.updateMany(
    {
      deviceId,
      status: COMMAND_STATUSES.RUNNING,
      updatedAt: { $lte: runningCutoff },
    },
    {
      $set: {
        status: COMMAND_STATUSES.EXPIRED,
        currentStep: 'EXPIRED',
        completedAt: now,
        failureReason:
          'Water change timed out in RUNNING state without completion update',
      },
    }
  );
  if (orphanStaleWc.modifiedCount > 0) {
    expiredWaterChange = true;
  }

  if (expiredWaterChange) {
    await Device.updateOne(
      {
        deviceId,
        'waterTanks.waterChangeStatus': { $in: NON_TERMINAL_STATES },
      },
      {
        $set: {
          'waterTanks.waterChangeStatus': COMMAND_STATUSES.EXPIRED,
          'waterTanks.currentStep': 'EXPIRED',
          'waterTanks.pump1Status': 'OFF',
          'waterTanks.pump2Status': 'OFF',
          'waterTanks.updatedAt': now,
        },
      }
    );
  }

  return staleCommands.length;
}

async function recoverInterruptedWaterChange({
  device,
  activeRecord,
  failureReason = null,
  aquariumLevel = null,
  now = new Date(),
}) {
  const reason =
    (failureReason && String(failureReason).trim()) ||
    'Operation interrupted after ESP32 reboot or reset (device reported IDLE)';

  let transitionedRecord = null;

  if (activeRecord && activeRecord.status === COMMAND_STATUSES.RUNNING) {
    const updateSet = {
      status: COMMAND_STATUSES.FAILED,
      currentStep: 'FAILED',
      completedAt: activeRecord.completedAt || now,
      failureReason: activeRecord.failureReason || reason,
    };
    if (aquariumLevel !== null && Number.isFinite(Number(aquariumLevel))) {
      updateSet.aquariumLevelAfter = Number(aquariumLevel);
    }

    transitionedRecord = await WaterChangeRecord.findOneAndUpdate(
      {
        _id: activeRecord._id,
        status: COMMAND_STATUSES.RUNNING,
      },
      { $set: updateSet },
      { new: true }
    );
  }

  const commandFilter =
    activeRecord && activeRecord.commandId
      ? {
          deviceId: device.deviceId,
          commandId: activeRecord.commandId,
          status: { $in: NON_TERMINAL_STATES },
        }
      : {
          deviceId: device.deviceId,
          command: COMMAND_TYPES.WATER_CHANGE,
          status: COMMAND_STATUSES.RUNNING,
        };

  await Command.updateMany(commandFilter, {
    $set: {
      status: COMMAND_STATUSES.FAILED,
      acknowledgedAt: now,
      failureReason: reason,
    },
  });

  if (transitionedRecord) {
    await createAlertIfEnabled({
      userId: device.userId,
      deviceId: device.deviceId,
      category: 'WATER_CHANGE',
      severity: 'CRITICAL',
      message: `Water change failed on ${device.deviceId}: ${transitionedRecord.failureReason}`,
    });
  }

  return transitionedRecord;
}

async function createCommand({
  deviceId,
  userId,
  command,
  payload = {},
  relatedRecordId = null,
  expiresInMs = COMMAND_EXPIRY_MS,
}) {
  return Command.create({
    commandId: generateCommandId(),
    deviceId,
    userId,
    command,
    payload,
    status: COMMAND_STATUSES.PENDING,
    expiresAt: new Date(Date.now() + expiresInMs),
    relatedRecordId,
  });
}

async function acknowledgeCommand({
  commandId,
  deviceId,
  status,
  failureReason = null,
}) {
  if (!ALLOWED_ACK_STATUSES.includes(status)) {
    throw new AppError(
      400,
      `Invalid acknowledgment status: ${status}`,
      ERROR_CODES.VALIDATION_ERROR
    );
  }

  await expireStaleCommands(deviceId);

  const allowedCurrentStates =
    status === COMMAND_STATUSES.RUNNING
      ? [COMMAND_STATUSES.PENDING]
      : NON_TERMINAL_STATES;

  const now = new Date();
  const updateFields = {
    status,
    acknowledgedAt: now,
  };
  if (failureReason) {
    updateFields.failureReason = String(failureReason).trim();
  }

  const updated = await Command.findOneAndUpdate(
    {
      commandId,
      deviceId,
      status: { $in: allowedCurrentStates },
    },
    { $set: updateFields },
    { new: true }
  );

  if (!updated) {
    const existing = await Command.findOne({ commandId });
    if (!existing) {
      throw new AppError(
        404,
        `Command not found: ${commandId}`,
        ERROR_CODES.NOT_FOUND
      );
    }
    if (existing.deviceId !== deviceId) {
      throw new AppError(
        403,
        'Command does not belong to this device',
        ERROR_CODES.FORBIDDEN
      );
    }
    throw new AppError(
      409,
      `Command ${commandId} is already in terminal or duplicate state (${existing.status})`,
      ERROR_CODES.DUPLICATE_ACK
    );
  }

  if (updated.command === COMMAND_TYPES.FEED && updated.relatedRecordId) {
    const feedUpdate = { status: updated.status };
    if (TERMINAL_STATES.includes(updated.status)) {
      feedUpdate.executedAt = now;
    }
    await FeedingRecord.updateOne(
      {
        _id: updated.relatedRecordId,
        status: { $in: NON_TERMINAL_STATES },
      },
      { $set: feedUpdate }
    );
  } else if (
    updated.command === COMMAND_TYPES.WATER_CHANGE &&
    updated.relatedRecordId
  ) {
    const existingRecord = await WaterChangeRecord.findById(
      updated.relatedRecordId
    );
    if (existingRecord && NON_TERMINAL_STATES.includes(existingRecord.status)) {
      existingRecord.status = updated.status;
      if (TERMINAL_STATES.includes(updated.status)) {
        existingRecord.completedAt = existingRecord.completedAt || now;
        if (updated.status === COMMAND_STATUSES.COMPLETED) {
          existingRecord.currentStep = 'COMPLETED';
          if (existingRecord.progressPercent < 100) {
            existingRecord.progressPercent = 100;
          }
        } else if (updated.status === COMMAND_STATUSES.STOPPED) {
          existingRecord.currentStep = 'STOPPED';
        } else if (updated.status === COMMAND_STATUSES.FAILED) {
          existingRecord.currentStep = 'FAILED';
        }
      }
      if (updated.failureReason && !existingRecord.failureReason) {
        existingRecord.failureReason = updated.failureReason;
      }
      await existingRecord.save();
    }

    const deviceUpdate = {
      'waterTanks.waterChangeStatus': updated.status,
      'waterTanks.updatedAt': now,
    };
    if (TERMINAL_STATES.includes(updated.status)) {
      deviceUpdate['waterTanks.pump1Status'] = 'OFF';
      deviceUpdate['waterTanks.pump2Status'] = 'OFF';
      if (updated.status === COMMAND_STATUSES.COMPLETED) {
        deviceUpdate['waterTanks.currentStep'] = 'COMPLETED';
        deviceUpdate['waterTanks.progressPercent'] = 100;
      } else {
        deviceUpdate['waterTanks.currentStep'] = updated.status;
      }
    }

    await Device.updateOne(
      {
        deviceId,
        'waterTanks.waterChangeStatus': { $in: NON_TERMINAL_STATES },
      },
      { $set: deviceUpdate }
    );
  } else if (updated.command === COMMAND_TYPES.STOP) {
    if (
      [COMMAND_STATUSES.COMPLETED, COMMAND_STATUSES.STOPPED].includes(
        updated.status
      )
    ) {
      const targetRecordId = updated.relatedRecordId || null;
      const rawTargetCmdId =
        updated.payload && typeof updated.payload.targetCommandId === 'string'
          ? updated.payload.targetCommandId.trim()
          : '';
      const targetCommandId = rawTargetCmdId || null;

      // Never perform a broad fallback when both exact linkage IDs are absent
      if (targetRecordId || targetCommandId) {
        const stopReason =
          updated.failureReason || 'Stopped by emergency STOP command';

        const lookupFilter = targetRecordId
          ? { _id: targetRecordId, deviceId }
          : { deviceId, commandId: targetCommandId };

        const existingRecord = await WaterChangeRecord.findOne(lookupFilter);
        const alreadyNonStopTerminal =
          existingRecord &&
          TERMINAL_STATES.includes(existingRecord.status) &&
          existingRecord.status !== COMMAND_STATUSES.STOPPED;

        if (!alreadyNonStopTerminal) {
          let transitionedRecord = null;
          if (existingRecord && NON_TERMINAL_STATES.includes(existingRecord.status)) {
            transitionedRecord = await WaterChangeRecord.findOneAndUpdate(
              {
                _id: existingRecord._id,
                deviceId,
                status: { $in: NON_TERMINAL_STATES },
              },
              {
                $set: {
                  status: COMMAND_STATUSES.STOPPED,
                  currentStep: 'STOPPED',
                  completedAt: existingRecord.completedAt || now,
                  failureReason: existingRecord.failureReason || stopReason,
                },
              },
              { new: true }
            );
          }

          const effectiveTargetCmdId =
            targetCommandId ||
            (existingRecord && existingRecord.commandId) ||
            null;
          const cmdOrConditions = [];
          if (effectiveTargetCmdId) {
            cmdOrConditions.push({ commandId: effectiveTargetCmdId });
          }
          if (targetRecordId) {
            cmdOrConditions.push({ relatedRecordId: targetRecordId });
          }

          if (cmdOrConditions.length > 0) {
            const baseCmdFilter = {
              deviceId,
              command: COMMAND_TYPES.WATER_CHANGE,
              $or: cmdOrConditions,
            };

            await Command.updateMany(
              { ...baseCmdFilter, status: COMMAND_STATUSES.PENDING },
              {
                $set: {
                  status: COMMAND_STATUSES.STOPPED,
                  acknowledgedAt: now,
                  failureReason: 'Cancelled by emergency STOP command',
                },
              }
            );
            await Command.updateMany(
              { ...baseCmdFilter, status: COMMAND_STATUSES.RUNNING },
              {
                $set: {
                  status: COMMAND_STATUSES.STOPPED,
                  failureReason: 'Cancelled by emergency STOP command',
                },
              }
            );
          }

          if (transitionedRecord) {
            await createAlertIfEnabled({
              userId: transitionedRecord.userId || updated.userId,
              deviceId,
              category: 'WATER_CHANGE',
              severity: 'WARNING',
              message: `Water change stopped on ${deviceId}: ${
                transitionedRecord.failureReason || stopReason
              }`,
            });
          }

          if (
            transitionedRecord ||
            (existingRecord && existingRecord.status === COMMAND_STATUSES.STOPPED)
          ) {
            await Device.updateOne(
              {
                deviceId,
                'waterTanks.waterChangeStatus': { $in: NON_TERMINAL_STATES },
              },
              {
                $set: {
                  'waterTanks.waterChangeStatus': COMMAND_STATUSES.STOPPED,
                  'waterTanks.currentStep': 'STOPPED',
                  'waterTanks.pump1Status': 'OFF',
                  'waterTanks.pump2Status': 'OFF',
                  'waterTanks.updatedAt': now,
                },
              }
            );
          }
        }
      }
    }
  }

  return updated;
}

module.exports = {
  NON_TERMINAL_STATES,
  TERMINAL_STATES,
  getRunningCommandTimeoutMs,
  expireStaleCommands,
  recoverInterruptedWaterChange,
  createCommand,
  acknowledgeCommand,
};
