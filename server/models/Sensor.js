const mongoose = require('mongoose');

const sensorReadingSchema = new mongoose.Schema(
  {
    deviceId: {
      type: String,
      required: [true, 'deviceId is required'],
      trim: true,
      uppercase: true,
    },
    temperature: {
      type: Number,
      default: null,
      min: [-10, 'temperature out of physical sensor bounds'],
      max: [85, 'temperature out of physical sensor bounds'],
    },
    waterLevel: {
      type: Number,
      default: null,
      min: [0, 'waterLevel must be between 0 and 100'],
      max: [100, 'waterLevel must be between 0 and 100'],
    },
    distanceCm: {
      type: Number,
      default: null,
      min: [0, 'distanceCm cannot be negative'],
      max: [500, 'distanceCm exceeds ultrasonic sensor range'],
    },
    turbidityRaw: {
      type: Number,
      default: null,
      min: [0, 'turbidityRaw ADC reading cannot be negative'],
    },
    turbidityQuality: {
      type: String,
      enum: ['GOOD', 'MODERATE', 'POOR', 'DIRTY', 'SENSOR_ERROR', null],
      default: null,
    },
    waterClarity: {
      type: Number,
      default: null,
      min: [0, 'waterClarity must be between 0 and 100'],
      max: [100, 'waterClarity must be between 0 and 100'],
    },
    turbidityConnected: {
      type: Boolean,
      default: false,
    },
    sensorFlags: {
      ds18b20Connected: { type: Boolean, default: true },
      hcSr04Connected: { type: Boolean, default: true },
      turbidityConnected: { type: Boolean, default: false },
    },
    timestamp: {
      type: Date,
      default: Date.now,
      required: true,
    },
  },
  {
    timestamps: true,
    collection: 'SensorReadings',
  }
);

sensorReadingSchema.pre('validate', function validateConnectedMetrics(next) {
  const dsConnected =
    !this.sensorFlags || this.sensorFlags.ds18b20Connected !== false;
  const hcConnected =
    !this.sensorFlags || this.sensorFlags.hcSr04Connected !== false;

  if (
    dsConnected &&
    (this.temperature === null ||
      this.temperature === undefined ||
      !Number.isFinite(this.temperature))
  ) {
    this.invalidate('temperature', 'temperature is required when DS18B20 is connected');
  }

  if (
    hcConnected &&
    (this.waterLevel === null ||
      this.waterLevel === undefined ||
      !Number.isFinite(this.waterLevel))
  ) {
    this.invalidate('waterLevel', 'waterLevel is required when HC-SR04 is connected');
  }

  next();
});

sensorReadingSchema.index({ deviceId: 1, timestamp: -1 });

module.exports = mongoose.model('SensorReading', sensorReadingSchema);
