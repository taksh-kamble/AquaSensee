process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'integration_test_jwt_secret_key_only';
process.env.DEVICE_TOKEN_PEPPER = 'integration_test_device_token_pepper_only';

const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const app = require('../server');
const {
  ERROR_CODES,
  TURBIDITY_QUALITIES,
} = require('../config/constants');
const { resolveFeedQuantity } = require('../services/feedingService');
const { classifyTurbidityQuality } = require('../services/sensorService');
const { generateDeviceToken, hashDeviceToken } = require('../services/deviceTokenService');
const { signAuthToken } = require('../services/authService');

const User = require('../models/User');
const Device = require('../models/Device');
const SensorReading = require('../models/Sensor');
const FeedingRecord = require('../models/Feeding');
const FeedingSchedule = require('../models/FeedingSchedule');
const Command = require('../models/Command');
const WaterChangeRecord = require('../models/WaterChange');
const Notification = require('../models/Notification');

describe('AquaSense Integrated Contract Verification (Simulated HTTP + Services)', () => {
  let httpServer;
  let baseUrl;

  before(async () => {
    httpServer = await new Promise((resolve) => {
      const s = app.listen(0, () => resolve(s));
    });
    baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
  });

  after(async () => {
    if (httpServer && httpServer.listening) {
      await new Promise((resolve) => httpServer.close(resolve));
    }
  });

  it('resolveFeedQuantity enforces multiples of 3 pellets (1 cycle = 3 pellets) and preserves legacy portionSize', () => {
    assert.deepEqual(resolveFeedQuantity({ requestedPellets: 3 }), {
      requestedPellets: 3,
      cycles: 1,
      portionSize: 1.5,
    });
    assert.deepEqual(resolveFeedQuantity({ requestedPellets: 9 }), {
      requestedPellets: 9,
      cycles: 3,
      portionSize: 4.5,
    });
    assert.deepEqual(resolveFeedQuantity({ portionSize: 3.0 }), {
      requestedPellets: 6,
      cycles: 2,
      portionSize: 3.0,
    });
    assert.throws(
      () => resolveFeedQuantity({ requestedPellets: 4 }),
      (err) => err.statusCode === 400 && err.code === ERROR_CODES.VALIDATION_ERROR
    );
    assert.throws(
      () => resolveFeedQuantity({ requestedPellets: 33 }),
      (err) => err.statusCode === 400 && err.code === ERROR_CODES.VALIDATION_ERROR
    );
  });

  it('classifyTurbidityQuality matches ESP32 config.h thresholds and never returns GOOD on sensor error', () => {
    assert.equal(classifyTurbidityQuality(3800, true), TURBIDITY_QUALITIES.GOOD);
    assert.equal(classifyTurbidityQuality(2800, true), TURBIDITY_QUALITIES.MODERATE);
    assert.equal(classifyTurbidityQuality(1800, true), TURBIDITY_QUALITIES.POOR);
    assert.equal(classifyTurbidityQuality(900, true), TURBIDITY_QUALITIES.DIRTY);
    assert.equal(classifyTurbidityQuality(4000, false), TURBIDITY_QUALITIES.SENSOR_ERROR);
    assert.equal(classifyTurbidityQuality(null, true), TURBIDITY_QUALITIES.SENSOR_ERROR);
    assert.equal(classifyTurbidityQuality(3800, true, 'ERROR'), TURBIDITY_QUALITIES.SENSOR_ERROR);
  });

  it('verifies Express HTTP auth, telemetry, pellet FEED command, schedule sync, and autonomous water-change status contracts', async () => {
    const userId = new mongoose.Types.ObjectId();
    const rawDeviceToken = generateDeviceToken();
    const deviceDoc = new Device({
      deviceId: 'AQUA-01-ESP32',
      userId,
      deviceTokenHash: hashDeviceToken(rawDeviceToken),
      name: 'Demo Tank',
      capacityLiters: 40,
      minSafeLevelPercent: 50,
      minTempThreshold: 24,
      maxTempThreshold: 29,
      autoWaterChangeEnabled: false,
    });
    deviceDoc.save = async () => deviceDoc;

    const userDoc = new User({
      _id: userId,
      fullName: 'Student Demo',
      email: 'student@example.com',
      passwordHash: 'hashed',
      role: 'user',
    });
    const jwtCookie = `token=${signAuthToken(userDoc)}`;

    // Stub Mongoose static methods cleanly for DB-free HTTP verification
    const originals = {
      userFindById: User.findById,
      deviceFindOne: Device.findOne,
      deviceFindById: Device.findById,
      deviceUpdateOne: Device.updateOne,
      sensorCreate: SensorReading.create,
      feedCreate: FeedingRecord.create,
      schedFind: FeedingSchedule.find,
      schedUpdateMany: FeedingSchedule.updateMany,
      cmdFind: Command.find,
      cmdCreate: Command.create,
      cmdUpdateOne: Command.updateOne,
      cmdUpdateMany: Command.updateMany,
      cmdFindOneAndUpdate: Command.findOneAndUpdate,
      wcFindOne: WaterChangeRecord.findOne,
      wcCreate: WaterChangeRecord.create,
      wcUpdateMany: WaterChangeRecord.updateMany,
      wcExists: WaterChangeRecord.exists,
      notifCreate: Notification.create,
    };

    const createdCommands = [];
    const createdSensors = [];
    const createdWaterChanges = [];

    User.findById = async (id) => (String(id) === String(userId) ? userDoc : null);
    Device.findOne = (query) => {
      const match = query && query.deviceId === 'AQUA-01-ESP32' ? deviceDoc : null;
      return {
        select: () => ({
          lean: async () =>
            match
              ? { _id: match._id, deviceTokenHash: match.deviceTokenHash }
              : null,
        }),
        then: (resolve, reject) => Promise.resolve(match).then(resolve, reject),
      };
    };
    Device.findById = async (id) =>
      String(id) === String(deviceDoc._id) ? deviceDoc : null;
    Device.updateOne = async () => ({ matchedCount: 1, modifiedCount: 1 });
    SensorReading.create = async (doc) => {
      const model = new SensorReading(doc);
      createdSensors.push(model);
      return model;
    };
    FeedingRecord.create = async (doc) => {
      const rec = new FeedingRecord(doc);
      rec.save = async () => rec;
      return rec;
    };
    FeedingSchedule.find = () => ({
      sort: async () => [
        new FeedingSchedule({
          deviceId: 'AQUA-01-ESP32',
          userId,
          label: 'Morning',
          time: '08:00',
          daysOfWeek: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
          requestedPellets: 6,
          rotations: 2,
          portionSize: 3,
          enabled: true,
        }),
      ],
    });
    FeedingSchedule.updateMany = async () => ({ modifiedCount: 1 });
    Command.find = (query) => {
      const isExpiryQuery = query && (query.expiresAt || query.updatedAt);
      const pendingList = isExpiryQuery
        ? []
        : createdCommands.filter((c) => c.status === 'PENDING');
      return {
        sort: () => ({
          select: async () => pendingList,
        }),
        then: (resolve, reject) => Promise.resolve(pendingList).then(resolve, reject),
      };
    };
    Command.create = async (doc) => {
      const cmd = new Command(doc);
      createdCommands.push(cmd);
      return cmd;
    };
    Command.updateOne = async () => ({ matchedCount: 1, modifiedCount: 1 });
    Command.updateMany = async () => ({ matchedCount: 0, modifiedCount: 0 });
    Command.findOneAndUpdate = async (filter, update) => {
      const target = createdCommands.find((c) => c.commandId === filter.commandId);
      if (!target) return null;
      Object.assign(target, update.$set);
      return target;
    };
    WaterChangeRecord.findOne = async () => null;
    WaterChangeRecord.create = async (doc) => {
      const rec = new WaterChangeRecord(doc);
      rec.save = async () => rec;
      createdWaterChanges.push(rec);
      return rec;
    };
    WaterChangeRecord.updateMany = async () => ({ modifiedCount: 0 });
    WaterChangeRecord.exists = async () => null;
    Notification.create = async (doc) => new Notification(doc);

    try {
      // 1. Invalid device token rejected with 401
      const badAuth = await fetch(`${baseUrl}/api/sensors`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-device-token': 'invalid_token',
        },
        body: JSON.stringify({ deviceId: 'AQUA-01-ESP32', temperature: 26, waterLevel: 80 }),
      });
      assert.equal(badAuth.status, 401);

      // 2. Valid ESP32 telemetry with distanceCm & turbidityQuality
      const telemetryRes = await fetch(`${baseUrl}/api/sensors`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-device-token': rawDeviceToken,
        },
        body: JSON.stringify({
          deviceId: 'AQUA-01-ESP32',
          temperature: 26.8,
          waterLevel: 85,
          distanceCm: 5.1,
          turbidityRaw: 3100,
          turbidityQuality: 'MODERATE',
          turbidityConnected: true,
          sensorFlags: {
            ds18b20Connected: true,
            hcSr04Connected: true,
            turbidityConnected: true,
          },
          ipAddress: '192.168.1.45',
        }),
      });
      assert.equal(telemetryRes.status, 201);
      const telemetryJson = await telemetryRes.json();
      assert.equal(telemetryJson.data.reading.turbidityQuality, 'MODERATE');
      assert.equal(telemetryJson.data.reading.distanceCm, 5.1);

      // 3. Web manual Feed Now (6 pellets -> 2 servo cycles)
      const feedRes = await fetch(`${baseUrl}/api/device/feed`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: jwtCookie,
        },
        body: JSON.stringify({
          deviceId: 'AQUA-01-ESP32',
          requestedPellets: 6,
        }),
      });
      assert.equal(feedRes.status, 201);
      const feedJson = await feedRes.json();
      assert.equal(feedJson.data.command.payload.requestedPellets, 6);
      assert.equal(feedJson.data.command.payload.cycles, 2);

      // 4. ESP32 polls GET /api/device/AQUA-01-ESP32/commands and sees requestedPellets + deviceConfig
      const pollRes = await fetch(`${baseUrl}/api/device/AQUA-01-ESP32/commands`, {
        headers: { 'x-device-token': rawDeviceToken },
      });
      assert.equal(pollRes.status, 200);
      const pollJson = await pollRes.json();
      assert.equal(pollJson.data.deviceConfig.autoWaterChangeEnabled, false);
      assert.equal(pollJson.data.commands.length, 1);
      assert.equal(pollJson.data.commands[0].payload.requestedPellets, 6);

      // 5. ESP32 syncs schedules via GET /api/device/AQUA-01-ESP32/schedules
      const schedRes = await fetch(`${baseUrl}/api/device/AQUA-01-ESP32/schedules`, {
        headers: { 'x-device-token': rawDeviceToken },
      });
      assert.equal(schedRes.status, 200);
      const schedJson = await schedRes.json();
      assert.equal(schedJson.data.schedules[0].requestedPellets, 6);
      assert.equal(schedJson.data.deviceConfig.autoWaterChangeEnabled, false);

      // 6. Enable autoWaterChangeEnabled via PUT /api/devices/AQUA-01-ESP32 & report AUTO_REFILL
      const updateDevRes = await fetch(`${baseUrl}/api/devices/AQUA-01-ESP32`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Cookie: jwtCookie,
        },
        body: JSON.stringify({ autoWaterChangeEnabled: true }),
      });
      assert.equal(updateDevRes.status, 200);
      const updateDevJson = await updateDevRes.json();
      assert.equal(updateDevJson.data.device.autoWaterChangeEnabled, true);

      const autoRefillRes = await fetch(`${baseUrl}/api/water-change/status`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-device-token': rawDeviceToken,
        },
        body: JSON.stringify({
          deviceId: 'AQUA-01-ESP32',
          commandId: 'AUTO-REFILL-12345',
          triggerSource: 'AUTO_REFILL',
          percentage: 0,
          aquariumLevel: 64,
          pump1Status: 'OFF',
          pump2Status: 'ON',
          waterChangeStatus: 'RUNNING',
          currentStep: 'REFILLING',
          progressPercent: 75,
          durationSeconds: 5,
        }),
      });
      assert.equal(autoRefillRes.status, 200);
      assert.equal(createdWaterChanges.length, 1);
      assert.equal(createdWaterChanges[0].triggerSource, 'AUTO_REFILL');
    } finally {
      User.findById = originals.userFindById;
      Device.findOne = originals.deviceFindOne;
      Device.findById = originals.deviceFindById;
      Device.updateOne = originals.deviceUpdateOne;
      SensorReading.create = originals.sensorCreate;
      FeedingRecord.create = originals.feedCreate;
      FeedingSchedule.find = originals.schedFind;
      FeedingSchedule.updateMany = originals.schedUpdateMany;
      Command.find = originals.cmdFind;
      Command.create = originals.cmdCreate;
      Command.updateOne = originals.cmdUpdateOne;
      Command.updateMany = originals.cmdUpdateMany;
      Command.findOneAndUpdate = originals.cmdFindOneAndUpdate;
      WaterChangeRecord.findOne = originals.wcFindOne;
      WaterChangeRecord.create = originals.wcCreate;
      WaterChangeRecord.updateMany = originals.wcUpdateMany;
      WaterChangeRecord.exists = originals.wcExists;
      Notification.create = originals.notifCreate;
    }
  });
});
