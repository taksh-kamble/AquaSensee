const mongoose = require('mongoose');
const { COMMAND_STATUSES, COMMAND_TYPES } = require('../config/constants');

const commandSchema = new mongoose.Schema(
  {
    commandId: {
      type: String,
      required: [true, 'commandId is required'],
      unique: true,
      trim: true,
    },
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
    command: {
      type: String,
      enum: Object.values(COMMAND_TYPES),
      required: [true, 'command type is required'],
    },
    payload: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    status: {
      type: String,
      enum: Object.values(COMMAND_STATUSES),
      default: COMMAND_STATUSES.PENDING,
    },
    expiresAt: {
      type: Date,
      required: [true, 'expiresAt is required'],
    },
    acknowledgedAt: {
      type: Date,
      default: null,
    },
    failureReason: {
      type: String,
      default: null,
      trim: true,
    },
    relatedRecordId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
    },
  },
  {
    timestamps: true,
    collection: 'Commands',
  }
);

commandSchema.index({ deviceId: 1, status: 1, createdAt: 1 });
commandSchema.index({ deviceId: 1, status: 1, expiresAt: 1 });
commandSchema.index({ deviceId: 1, status: 1, updatedAt: 1 });

module.exports = mongoose.model('Command', commandSchema);
