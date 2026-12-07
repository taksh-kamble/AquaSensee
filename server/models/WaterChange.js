const mongoose = require('mongoose');
const {
  ALLOWED_WATER_CHANGE_PERCENTAGES,
  COMMAND_STATUSES,
} = require('../config/constants');

const waterChangeRecordSchema = new mongoose.Schema(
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
      required: [true, 'userId is required'],
    },
    commandId: {
      type: String,
      default: null,
      trim: true,
    },
    triggerSource: {
      type: String,
      enum: ['MANUAL', 'AUTO_TURBIDITY', 'AUTO_REFILL'],
      default: 'MANUAL',
    },
    percentage: {
      type: Number,
      required: [true, 'Water replacement percentage is required'],
      validate: {
        validator: function validatePercentage(val) {
          if (this.triggerSource === 'AUTO_REFILL' && val === 0) {
            return true;
          }
          return ALLOWED_WATER_CHANGE_PERCENTAGES.includes(val);
        },
        message: 'Percentage must be one of 10, 20, 25, or 30',
      },
    },
    estimatedVolumeLiters: {
      type: Number,
      default: null,
      min: [0, 'Estimated volume cannot be negative'],
    },
    // Extensible field reserved for future optional flow sensors (excluded in v1)
    flowSensorVolumeLiters: {
      type: Number,
      default: null,
    },
    durationSeconds: {
      type: Number,
      default: 0,
      min: [0, 'Duration cannot be negative'],
    },
    status: {
      type: String,
      enum: Object.values(COMMAND_STATUSES),
      default: COMMAND_STATUSES.PENDING,
    },
    currentStep: {
      type: String,
      default: 'PREPARING',
      trim: true,
    },
    progressPercent: {
      type: Number,
      default: 0,
      min: [0, 'Progress cannot be below 0%'],
      max: [100, 'Progress cannot exceed 100%'],
    },
    safetyConfirmed: {
      type: Boolean,
      required: true,
      validate: {
        validator: (val) => val === true,
        message: 'Replacement water safety confirmation is required',
      },
    },
    aquariumLevelBefore: {
      type: Number,
      default: null,
    },
    aquariumLevelAfter: {
      type: Number,
      default: null,
    },
    startedAt: {
      type: Date,
      default: Date.now,
    },
    completedAt: {
      type: Date,
      default: null,
    },
    failureReason: {
      type: String,
      default: null,
      trim: true,
    },
  },
  {
    timestamps: true,
    collection: 'WaterChangeRecords',
  }
);

waterChangeRecordSchema.index({ deviceId: 1, startedAt: -1 });
waterChangeRecordSchema.index({ commandId: 1 });
waterChangeRecordSchema.index(
  { deviceId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      status: { $in: [COMMAND_STATUSES.PENDING, COMMAND_STATUSES.RUNNING] },
    },
    name: 'unique_active_water_change_per_device',
  }
);

module.exports = mongoose.model('WaterChangeRecord', waterChangeRecordSchema);
