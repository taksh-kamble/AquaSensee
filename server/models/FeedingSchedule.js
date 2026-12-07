const mongoose = require('mongoose');

const VALID_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const feedingScheduleSchema = new mongoose.Schema(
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
    label: {
      type: String,
      default: 'Scheduled Feed',
      trim: true,
      maxlength: [60, 'Schedule label must not exceed 60 characters'],
    },
    time: {
      type: String,
      required: [true, 'Schedule time (HH:MM) is required'],
      match: [
        /^([01]\d|2[0-3]):[0-5]\d$/,
        'Time must be in 24-hour HH:MM format',
      ],
    },
    daysOfWeek: {
      type: [String],
      enum: VALID_DAYS,
      default: VALID_DAYS,
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length > 0,
        message: 'At least one day of the week must be selected',
      },
    },
    portionSize: {
      type: Number,
      default: 1.5,
      min: [0.1, 'Portion size must be positive'],
      max: [50, 'Portion size exceeds supported maximum'],
    },
    requestedPellets: {
      type: Number,
      default: 3,
      min: [3, 'requestedPellets must be at least 3'],
      max: [30, 'requestedPellets cannot exceed 30'],
    },
    rotations: {
      type: Number,
      default: 1,
      min: [1, 'Rotations must be at least 1'],
      max: [10, 'Rotations cannot exceed 10'],
    },
    enabled: {
      type: Boolean,
      default: true,
    },
    syncStatus: {
      type: String,
      enum: ['PENDING_SYNC', 'SYNCED'],
      default: 'PENDING_SYNC',
    },
    lastSyncedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    collection: 'FeedingSchedules',
  }
);

feedingScheduleSchema.index({ deviceId: 1, enabled: 1, time: 1 });

module.exports = mongoose.model('FeedingSchedule', feedingScheduleSchema);
