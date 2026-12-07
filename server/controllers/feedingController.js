const mongoose = require('mongoose');
const FeedingSchedule = require('../models/FeedingSchedule');
const FeedingRecord = require('../models/Feeding');
const {
  APP_TIMEZONE,
  COMMAND_STATUSES,
  ERROR_CODES,
} = require('../config/constants');
const {
  AppError,
  sendSuccess,
  clampPositiveLimit,
} = require('../utils/apiResponse');
const { createAlertIfEnabled } = require('../services/notificationService');
const {
  calculateNextFeeding,
  resolveFeedQuantity,
} = require('../services/feedingService');
const { markDeviceOnline } = require('../services/sensorService');

async function createSchedule(req, res, next) {
  try {
    const {
      label,
      time,
      daysOfWeek,
      portionSize,
      requestedPellets,
      rotations,
      enabled,
    } = req.body || {};

    if (!time) {
      return next(
        new AppError(
          400,
          'Schedule time (HH:MM) is required',
          ERROR_CODES.VALIDATION_ERROR
        )
      );
    }

    const quantity = resolveFeedQuantity({
      requestedPellets,
      rotations,
      portionSize,
      defaultCycles: 1,
    });

    const schedule = await FeedingSchedule.create({
      deviceId: req.device.deviceId,
      userId: req.user._id,
      label: label ? String(label).trim() : 'Scheduled Feed',
      time: String(time).trim(),
      daysOfWeek: Array.isArray(daysOfWeek) ? daysOfWeek : undefined,
      portionSize: quantity.portionSize,
      requestedPellets: quantity.requestedPellets,
      rotations: quantity.cycles,
      enabled: enabled !== undefined ? Boolean(enabled) : true,
      syncStatus: 'PENDING_SYNC',
    });

    return sendSuccess(res, 201, 'Feeding schedule created', {
      schedule,
    });
  } catch (err) {
    return next(err);
  }
}

async function listSchedules(req, res, next) {
  try {
    const schedules = await FeedingSchedule.find({
      deviceId: req.device.deviceId,
    }).sort({ time: 1 });

    const timeZone =
      req.query && req.query.timezone
        ? String(req.query.timezone).trim()
        : APP_TIMEZONE;
    const nextFeeding = calculateNextFeeding(schedules, new Date(), timeZone);

    return sendSuccess(res, 200, 'Feeding schedules retrieved', {
      deviceId: req.device.deviceId,
      nextFeeding,
      schedules,
    });
  } catch (err) {
    return next(err);
  }
}

async function updateSchedule(req, res, next) {
  try {
    const schedule = await FeedingSchedule.findById(req.params.id);
    if (!schedule) {
      return next(
        new AppError(404, 'Feeding schedule not found', ERROR_CODES.NOT_FOUND)
      );
    }
    if (!schedule.userId.equals(req.user._id)) {
      return next(
        new AppError(
          403,
          'You do not have permission to update this schedule',
          ERROR_CODES.FORBIDDEN
        )
      );
    }

    const {
      label,
      time,
      daysOfWeek,
      portionSize,
      requestedPellets,
      rotations,
      enabled,
    } = req.body || {};

    if (label !== undefined) schedule.label = String(label).trim();
    if (time !== undefined) schedule.time = String(time).trim();
    if (daysOfWeek !== undefined) schedule.daysOfWeek = daysOfWeek;
    if (
      requestedPellets !== undefined ||
      rotations !== undefined ||
      portionSize !== undefined
    ) {
      const quantity = resolveFeedQuantity({
        requestedPellets,
        rotations,
        portionSize,
        defaultCycles: schedule.rotations || 1,
      });
      schedule.portionSize = quantity.portionSize;
      schedule.requestedPellets = quantity.requestedPellets;
      schedule.rotations = quantity.cycles;
    }
    if (enabled !== undefined) schedule.enabled = Boolean(enabled);
    schedule.syncStatus = 'PENDING_SYNC';

    await schedule.save();
    return sendSuccess(res, 200, 'Feeding schedule updated', {
      schedule,
    });
  } catch (err) {
    return next(err);
  }
}

async function deleteSchedule(req, res, next) {
  try {
    const schedule = await FeedingSchedule.findById(req.params.id);
    if (!schedule) {
      return next(
        new AppError(404, 'Feeding schedule not found', ERROR_CODES.NOT_FOUND)
      );
    }
    if (!schedule.userId.equals(req.user._id)) {
      return next(
        new AppError(
          403,
          'You do not have permission to delete this schedule',
          ERROR_CODES.FORBIDDEN
        )
      );
    }

    await schedule.deleteOne();
    return sendSuccess(res, 200, 'Feeding schedule deleted', {
      id: req.params.id,
    });
  } catch (err) {
    return next(err);
  }
}

function buildFeedingIdempotencyKey({
  occurrenceId,
  idempotencyKey,
  executionId,
  scheduleId,
  parsedExecutedAt,
  hasExplicitExecutedAt,
}) {
  const rawExplicit =
    occurrenceId !== undefined && occurrenceId !== null
      ? occurrenceId
      : idempotencyKey !== undefined && idempotencyKey !== null
        ? idempotencyKey
        : executionId;

  if (typeof rawExplicit === 'string' && rawExplicit.trim()) {
    return `occ:${rawExplicit.trim()}`;
  }

  if (scheduleId && hasExplicitExecutedAt && parsedExecutedAt) {
    const minuteBucket = parsedExecutedAt.toISOString().slice(0, 16);
    return `sched:${String(scheduleId)}:${minuteBucket}`;
  }

  return null;
}

async function reportScheduledFeedingExecution(req, res, next) {
  try {
    const {
      scheduleId,
      portionSize,
      requestedPellets,
      cycles,
      rotations,
      status,
      executedAt,
      notes,
      occurrenceId,
      idempotencyKey: bodyIdempotencyKey,
      executionId,
    } = req.body || {};

    const normalizedStatus = status
      ? String(status).trim().toUpperCase()
      : COMMAND_STATUSES.COMPLETED;

    if (!Object.values(COMMAND_STATUSES).includes(normalizedStatus)) {
      return next(
        new AppError(
          400,
          `Invalid feeding status: ${normalizedStatus}`,
          ERROR_CODES.VALIDATION_ERROR
        )
      );
    }

    const quantity = resolveFeedQuantity({
      requestedPellets,
      cycles,
      rotations,
      portionSize,
      defaultCycles: 1,
    });
    const parsedPortion = quantity.portionSize;

    const hasExplicitExecutedAt =
      executedAt !== undefined && executedAt !== null && executedAt !== '';
    let parsedExecutedAt = new Date();
    if (hasExplicitExecutedAt) {
      parsedExecutedAt = new Date(executedAt);
      if (Number.isNaN(parsedExecutedAt.getTime())) {
        return next(
          new AppError(
            400,
            'Invalid executedAt timestamp',
            ERROR_CODES.VALIDATION_ERROR
          )
        );
      }
    }

    let validatedScheduleId = null;
    if (scheduleId !== undefined && scheduleId !== null && scheduleId !== '') {
      if (
        typeof scheduleId !== 'string' ||
        !mongoose.Types.ObjectId.isValid(scheduleId)
      ) {
        return next(
          new AppError(
            400,
            'Invalid scheduleId format',
            ERROR_CODES.VALIDATION_ERROR
          )
        );
      }

      const schedule = await FeedingSchedule.findById(scheduleId);
      if (!schedule) {
        return next(
          new AppError(404, 'Feeding schedule not found', ERROR_CODES.NOT_FOUND)
        );
      }
      if (schedule.deviceId !== req.device.deviceId) {
        return next(
          new AppError(
            403,
            'Feeding schedule does not belong to this device',
            ERROR_CODES.FORBIDDEN
          )
        );
      }
      validatedScheduleId = schedule._id;
    }

    const derivedIdempotencyKey = buildFeedingIdempotencyKey({
      occurrenceId,
      idempotencyKey: bodyIdempotencyKey,
      executionId,
      scheduleId: validatedScheduleId,
      parsedExecutedAt,
      hasExplicitExecutedAt,
    });

    if (derivedIdempotencyKey) {
      const existing = await FeedingRecord.findOne({
        deviceId: req.device.deviceId,
        idempotencyKey: derivedIdempotencyKey,
      });
      if (existing) {
        await markDeviceOnline(req.device);
        return sendSuccess(
          res,
          200,
          'Scheduled feeding execution already recorded',
          {
            record: existing,
            deduplicated: true,
          }
        );
      }
    }

    let record;
    try {
      record = await FeedingRecord.create({
        deviceId: req.device.deviceId,
        userId: req.device.userId,
        scheduleId: validatedScheduleId,
        idempotencyKey: derivedIdempotencyKey,
        feedingType: 'SCHEDULED',
        source: 'ESP32_LOCAL',
        portionSize: parsedPortion,
        requestedPellets: quantity.requestedPellets,
        cycles: quantity.cycles,
        status: normalizedStatus,
        executedAt: parsedExecutedAt,
        notes: notes ? String(notes).trim() : null,
      });
    } catch (createErr) {
      if (createErr && createErr.code === 11000 && derivedIdempotencyKey) {
        const existing = await FeedingRecord.findOne({
          deviceId: req.device.deviceId,
          idempotencyKey: derivedIdempotencyKey,
        });
        if (existing) {
          await markDeviceOnline(req.device);
          return sendSuccess(
            res,
            200,
            'Scheduled feeding execution already recorded',
            {
              record: existing,
              deduplicated: true,
            }
          );
        }
      }
      throw createErr;
    }

    await markDeviceOnline(req.device);

    if (
      [COMMAND_STATUSES.COMPLETED, COMMAND_STATUSES.FAILED].includes(
        normalizedStatus
      )
    ) {
      await createAlertIfEnabled({
        userId: req.device.userId,
        deviceId: req.device.deviceId,
        category: 'FEEDING',
        severity:
          normalizedStatus === COMMAND_STATUSES.FAILED ? 'WARNING' : 'INFO',
        message:
          normalizedStatus === COMMAND_STATUSES.FAILED
            ? `Scheduled feeding failed on ${req.device.deviceId}`
            : `Scheduled feeding completed on ${req.device.deviceId}`,
      });
    }

    return sendSuccess(res, 201, 'Scheduled feeding execution recorded', {
      record,
      deduplicated: false,
    });
  } catch (err) {
    return next(err);
  }
}

async function getFeedingHistory(req, res, next) {
  try {
    const limit = clampPositiveLimit(req.query && req.query.limit, 50, 200);
    const timeZone =
      req.query && req.query.timezone
        ? String(req.query.timezone).trim()
        : APP_TIMEZONE;

    const [records, schedules] = await Promise.all([
      FeedingRecord.find({
        deviceId: req.device.deviceId,
      })
        .sort({ executedAt: -1 })
        .limit(limit),
      FeedingSchedule.find({
        deviceId: req.device.deviceId,
        enabled: true,
      }).sort({ time: 1 }),
    ]);

    const nextFeeding = calculateNextFeeding(schedules, new Date(), timeZone);

    return sendSuccess(res, 200, 'Feeding history retrieved', {
      deviceId: req.device.deviceId,
      nextFeeding,
      records,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  createSchedule,
  listSchedules,
  updateSchedule,
  deleteSchedule,
  reportScheduledFeedingExecution,
  getFeedingHistory,
};
