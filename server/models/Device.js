const mongoose = require('mongoose');
const { COMMAND_STATUSES } = require('../config/constants');

const deviceSchema = new mongoose.Schema(
  {
    deviceId: {
      type: String,
      required: [true, 'Device ID is required'],
      unique: true,
      trim: true,
      uppercase: true,
      match: [
        /^[A-Z0-9_-]{3,40}$/,
        'Device ID must be 3-40 uppercase alphanumeric, hyphen, or underscore characters',
      ],
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Owner userId is required'],
      index: true,
    },
    deviceTokenHash: {
      type: String,
      required: [true, 'Device token hash is required'],
      select: false,
    },
    name: {
      type: String,
      required: [true, 'Aquarium name is required'],
      trim: true,
      maxlength: [100, 'Aquarium name must not exceed 100 characters'],
    },
    capacityLiters: {
      type: Number,
      required: [true, 'Tank capacity in liters is required'],
      min: [1, 'Tank capacity must be at least 1 liter'],
      max: [50000, 'Tank capacity exceeds supported maximum'],
    },
    minSafeLevelPercent: {
      type: Number,
      default: 50,
      min: [10, 'Minimum safe level cannot be below 10%'],
      max: [90, 'Minimum safe level cannot exceed 90%'],
    },
    minTempThreshold: {
      type: Number,
      default: 24.0,
      min: [0, 'Minimum temperature threshold cannot be below 0°C'],
      max: [45, 'Minimum temperature threshold cannot exceed 45°C'],
    },
    maxTempThreshold: {
      type: Number,
      default: 29.0,
      min: [0, 'Maximum temperature threshold cannot be below 0°C'],
      max: [45, 'Maximum temperature threshold cannot exceed 45°C'],
    },
    controllerModel: {
      type: String,
      default: 'ESP32-WROOM-32',
      trim: true,
    },
    autoWaterChangeEnabled: {
      type: Boolean,
      default: false,
    },
    ipAddress: {
      type: String,
      default: null,
      trim: true,
    },
    connectionStatus: {
      type: String,
      enum: ['ONLINE', 'OFFLINE'],
      default: 'OFFLINE',
    },
    lastSeenAt: {
      type: Date,
      default: null,
    },
    offlineAlertSent: {
      type: Boolean,
      default: false,
      select: false,
    },
    alertState: {
      temperature: {
        active: { type: Boolean, default: false, select: false },
        lastSentAt: { type: Date, default: null, select: false },
      },
      waterLevel: {
        active: { type: Boolean, default: false, select: false },
        lastSentAt: { type: Date, default: null, select: false },
      },
    },
    sensorHealth: {
      ds18b20: {
        type: String,
        enum: ['CONNECTED', 'DISCONNECTED', 'UNKNOWN'],
        default: 'UNKNOWN',
      },
      hcSr04: {
        type: String,
        enum: ['CONNECTED', 'DISCONNECTED', 'UNKNOWN'],
        default: 'UNKNOWN',
      },
      turbidity: {
        type: String,
        enum: ['CONNECTED', 'DISCONNECTED', 'UNKNOWN'],
        default: 'UNKNOWN',
      },
    },
    waterTanks: {
      aquariumLevel: { type: Number, min: 0, max: 100, default: null },
      freshTankLevel: { type: Number, min: 0, max: 100, default: null },
      wasteTankLevel: { type: Number, min: 0, max: 100, default: null },
      pump1Status: { type: String, enum: ['ON', 'OFF'], default: 'OFF' },
      pump2Status: { type: String, enum: ['ON', 'OFF'], default: 'OFF' },
      waterChangeStatus: {
        type: String,
        enum: ['IDLE', ...Object.values(COMMAND_STATUSES)],
        default: 'IDLE',
      },
      currentStep: { type: String, default: 'NONE' },
      progressPercent: { type: Number, min: 0, max: 100, default: 0 },
      durationSeconds: { type: Number, min: 0, default: 0 },
      updatedAt: { type: Date, default: null },
    },
  },
  {
    timestamps: true,
  }
);

deviceSchema.pre('validate', function validateThresholds(next) {
  if (
    Number.isFinite(this.minTempThreshold) &&
    Number.isFinite(this.maxTempThreshold) &&
    this.minTempThreshold >= this.maxTempThreshold
  ) {
    this.invalidate(
      'minTempThreshold',
      'minTempThreshold must be less than maxTempThreshold'
    );
  }
  next();
});

deviceSchema.methods.toSafeJSON = function toSafeJSON() {
  return {
    id: this._id,
    deviceId: this.deviceId,
    userId: this.userId,
    name: this.name,
    capacityLiters: this.capacityLiters,
    minSafeLevelPercent: this.minSafeLevelPercent,
    minTempThreshold: this.minTempThreshold,
    maxTempThreshold: this.maxTempThreshold,
    controllerModel: this.controllerModel,
    autoWaterChangeEnabled: Boolean(this.autoWaterChangeEnabled),
    ipAddress: this.ipAddress,
    connectionStatus: this.connectionStatus,
    lastSeenAt: this.lastSeenAt,
    sensorHealth: this.sensorHealth,
    waterTanks: this.waterTanks,
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

module.exports = mongoose.model('Device', deviceSchema);
