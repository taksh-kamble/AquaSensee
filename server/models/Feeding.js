const mongoose = require('mongoose');
const { COMMAND_STATUSES } = require('../config/constants');

const feedingRecordSchema = new mongoose.Schema(
  {
    deviceId: {
      type: String,
      required: [true, 'deviceId is required'],
      trim: true,
      uppercase: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    scheduleId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'FeedingSchedule',
      default: null,
    },
    commandId: {
      type: String,
      default: null,
      trim: true,
    },
    idempotencyKey: {
      type: String,
      default: null,
      trim: true,
    },
    feedingType: {
      type: String,
      enum: ['MANUAL', 'SCHEDULED'],
      required: [true, 'feedingType is required'],
    },
    source: {
      type: String,
      enum: ['WEB', 'ESP32_LOCAL'],
      default: 'WEB',
    },
    portionSize: {
      type: Number,
      default: 1.5,
      min: [0.1, 'portionSize must be positive'],
    },
    requestedPellets: {
      type: Number,
      default: 3,
      min: [3, 'requestedPellets must be at least 3'],
      max: [30, 'requestedPellets cannot exceed 30'],
    },
    cycles: {
      type: Number,
      default: 1,
      min: [1, 'cycles must be at least 1'],
      max: [10, 'cycles cannot exceed 10'],
    },
    status: {
      type: String,
      enum: Object.values(COMMAND_STATUSES),
      default: COMMAND_STATUSES.PENDING,
    },
    executedAt: {
      type: Date,
      default: Date.now,
    },
    notes: {
      type: String,
      default: null,
      trim: true,
    },
  },
  {
    timestamps: true,
    collection: 'FeedingRecords',
  }
);

feedingRecordSchema.index({ deviceId: 1, executedAt: -1 });
feedingRecordSchema.index(
  { deviceId: 1, idempotencyKey: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: 'string' } },
    name: 'unique_feeding_idempotency_per_device',
  }
);

module.exports = mongoose.model('FeedingRecord', feedingRecordSchema);
