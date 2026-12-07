process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/aquasense_phase1_test';
process.env.JWT_SECRET = 'phase1_test_jwt_secret_key_for_isolated_tests_only';
process.env.JWT_EXPIRES_IN = '15m';
process.env.DEVICE_TOKEN_PEPPER = 'phase1_test_device_token_pepper_only';
process.env.APP_TIMEZONE = 'UTC';
process.env.DEVICE_OFFLINE_THRESHOLD_MS = '60000';
process.env.COMMAND_EXPIRY_MS = '300000';
process.env.AUTH_RATE_LIMIT_WINDOW_MS = '60000';
process.env.AUTH_RATE_LIMIT_MAX = '5';
process.env.BCRYPT_SALT_ROUNDS = '4';

const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const {
  startServer,
  parseTrustProxySetting,
  applyTrustProxy,
} = require('../server');
const app = require('../server');
const { disconnectDB } = require('../config/db');
const { ERROR_CODES, COMMAND_STATUSES, COMMAND_TYPES } = require('../config/constants');
const { authRateLimiter } = require('../middleware/rateLimitMiddleware');
const { parseJwtExpiresInMs, getAuthCookieOptions } = require('../services/authService');
const {
  getDeviceTokenPepper,
  hashDeviceToken,
} = require('../services/deviceTokenService');
const { calculateNextFeeding } = require('../services/feedingService');
const { expireStaleCommands } = require('../services/commandService');
const { createMockDeviceSimulator } = require('../mock/mockDevice');

const User = require('../models/User');
const Device = require('../models/Device');
const SensorReading = require('../models/Sensor');
const Command = require('../models/Command');
const FeedingSchedule = require('../models/FeedingSchedule');
const FeedingRecord = require('../models/Feeding');
const WaterChangeRecord = require('../models/WaterChange');
const Notification = require('../models/Notification');
const AIAnalysis = require('../models/AIAnalysis');

let httpServer;
let baseUrl;

function extractTokenCookie(res) {
  const raw = res.headers.get('set-cookie');
  if (!raw) return null;
  const match = raw.match(/token=([^;]+)/);
  return match ? { header: `token=${match[1]}`, raw, value: match[1] } : null;
}

async function apiRequest(path, { method = 'GET', body, cookie, headers = {} } = {}) {
  const requestHeaders = { ...headers };
  if (cookie) {
    requestHeaders.Cookie = cookie;
  }
  let payload;
  if (body !== undefined) {
    requestHeaders['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: requestHeaders,
    body: payload,
  });
  const json = await res.json();
  return { status: res.status, headers: res.headers, json };
}

async function registerAndLogin(email, fullName = 'Test User') {
  const reg = await apiRequest('/api/auth/register', {
    method: 'POST',
    body: {
      fullName,
      email,
      password: 'Password123!',
    },
  });
  assert.equal(reg.status, 201);
  const cookieInfo = extractTokenCookie(reg);
  assert.ok(cookieInfo, 'Expected auth cookie on register');
  return {
    user: reg.json.data.user,
    cookie: cookieInfo.header,
    cookieRaw: cookieInfo.raw,
    jwt: cookieInfo.value,
  };
}

async function createTestDevice(cookie, overrides = {}) {
  const res = await apiRequest('/api/devices', {
    method: 'POST',
    cookie,
    body: {
      deviceId: overrides.deviceId || 'AQUA-TEST-01',
      name: overrides.name || 'Main Tank',
      capacityLiters: overrides.capacityLiters ?? 100,
      minSafeLevelPercent: overrides.minSafeLevelPercent ?? 50,
      minTempThreshold: overrides.minTempThreshold ?? 24,
      maxTempThreshold: overrides.maxTempThreshold ?? 28,
    },
  });
  assert.equal(res.status, 201);
  return {
    device: res.json.data.device,
    deviceToken: res.json.data.provisionedToken,
  };
}

describe('AquaSense Phase 1 Hardening Verification', () => {
  before(async () => {
    httpServer = await startServer(0);
    const addr = httpServer.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
    await mongoose.connection.dropDatabase();
    await Promise.all(
      Object.values(mongoose.models).map((model) => model.createIndexes())
    );
  });

  after(async () => {
    authRateLimiter.close();
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.dropDatabase();
    }
    if (httpServer && httpServer.listening) {
      await new Promise((resolve) => httpServer.close(resolve));
    }
    await disconnectDB();
  });

  beforeEach(async () => {
    authRateLimiter.reset();
    process.env.JWT_EXPIRES_IN = '15m';
    process.env.DEVICE_TOKEN_PEPPER = 'phase1_test_device_token_pepper_only';
    process.env.DEVICE_OFFLINE_THRESHOLD_MS = '60000';
    process.env.AUTH_RATE_LIMIT_MAX = '5';
    await Promise.all([
      User.deleteMany({}),
      Device.deleteMany({}),
      SensorReading.deleteMany({}),
      Command.deleteMany({}),
      FeedingSchedule.deleteMany({}),
      FeedingRecord.deleteMany({}),
      WaterChangeRecord.deleteMany({}),
      Notification.deleteMany({}),
      AIAnalysis.deleteMany({}),
    ]);
  });

  it('Fix 7: fails closed with 500 CONFIG_ERROR when DEVICE_TOKEN_PEPPER is missing or blank', async () => {
    const savedPepper = process.env.DEVICE_TOKEN_PEPPER;
    try {
      delete process.env.DEVICE_TOKEN_PEPPER;
      assert.throws(
        () => getDeviceTokenPepper(),
        (err) => err.statusCode === 500 && err.code === ERROR_CODES.CONFIG_ERROR
      );
      assert.throws(
        () => hashDeviceToken('sample-token'),
        (err) => err.statusCode === 500 && err.code === ERROR_CODES.CONFIG_ERROR
      );

      process.env.DEVICE_TOKEN_PEPPER = '   ';
      const { cookie } = await registerAndLogin('pepper-test@example.com');
      const res = await apiRequest('/api/devices', {
        method: 'POST',
        cookie,
        body: { deviceId: 'PEPPER-01', name: 'Tank', capacityLiters: 50 },
      });
      assert.equal(res.status, 500);
      assert.equal(res.json.error.code, ERROR_CODES.CONFIG_ERROR);
    } finally {
      process.env.DEVICE_TOKEN_PEPPER = savedPepper;
    }
  });

  it('Fix 8: aligns cookie Max-Age with JWT_EXPIRES_IN across formats and rejects invalid config', async () => {
    assert.equal(parseJwtExpiresInMs('15m'), 15 * 60 * 1000);
    assert.equal(parseJwtExpiresInMs('2h'), 2 * 60 * 60 * 1000);
    assert.equal(parseJwtExpiresInMs('7d'), 7 * 24 * 60 * 60 * 1000);
    assert.equal(parseJwtExpiresInMs('3600'), 3600 * 1000);
    assert.throws(
      () => parseJwtExpiresInMs('invalid-duration'),
      (err) => err.statusCode === 500 && err.code === ERROR_CODES.CONFIG_ERROR
    );

    process.env.JWT_EXPIRES_IN = '15m';
    const cookieOpts = getAuthCookieOptions();
    assert.equal(cookieOpts.maxAge, 900000);
    assert.equal(cookieOpts.httpOnly, true);

    const { cookieRaw, jwt } = await registerAndLogin('jwt-cookie@example.com');
    assert.match(cookieRaw, /HttpOnly/i);
    assert.match(cookieRaw, /Max-Age=900\b/i);

    const payload = JSON.parse(
      Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8')
    );
    assert.equal(payload.exp - payload.iat, 900);
  });

  it('Fix 10: rate-limits only /api/auth/login and /api/auth/register with 429 RATE_LIMITED', async () => {
    process.env.AUTH_RATE_LIMIT_MAX = '3';
    await registerAndLogin('rate@example.com');

    // Attempt #2 and #3 succeed/fail with 401; attempt #4 is rate-limited
    const a2 = await apiRequest('/api/auth/login', {
      method: 'POST',
      body: { email: 'rate@example.com', password: 'wrong' },
    });
    assert.equal(a2.status, 401);

    const a3 = await apiRequest('/api/auth/login', {
      method: 'POST',
      body: { email: 'rate@example.com', password: 'wrong' },
    });
    assert.equal(a3.status, 401);

    const a4 = await apiRequest('/api/auth/login', {
      method: 'POST',
      body: { email: 'rate@example.com', password: 'wrong' },
    });
    assert.equal(a4.status, 429);
    assert.equal(a4.json.success, false);
    assert.equal(a4.json.error.code, ERROR_CODES.RATE_LIMITED);
    assert.ok(a4.headers.get('retry-after'));

    // Unrelated endpoints such as /api/health remain unaffected
    const health = await apiRequest('/api/health');
    assert.equal(health.status, 200);
  });

  it('Fix 12: validates numeric/temperature thresholds strictly and hides sensitive hashes', async () => {
    const { cookie } = await registerAndLogin('temp@example.com');

    for (const badBody of [
      { deviceId: 'BAD-1', name: 'T', capacityLiters: 50, minTempThreshold: 'hot', maxTempThreshold: 28 },
      { deviceId: 'BAD-2', name: 'T', capacityLiters: 50, minTempThreshold: '', maxTempThreshold: 28 },
      { deviceId: 'BAD-3', name: 'T', capacityLiters: 50, minTempThreshold: null, maxTempThreshold: 28 },
      { deviceId: 'BAD-4', name: 'T', capacityLiters: 50, minTempThreshold: true, maxTempThreshold: 28 },
      { deviceId: 'BAD-5', name: 'T', capacityLiters: 50, minTempThreshold: 28, maxTempThreshold: 26 },
      { deviceId: 'BAD-6', name: 'T', capacityLiters: 50, minTempThreshold: 26, maxTempThreshold: 26 },
      { deviceId: 'BAD-7', name: 'T', capacityLiters: 50, minTempThreshold: -2, maxTempThreshold: 26 },
      { deviceId: 'BAD-8', name: 'T', capacityLiters: 50, minTempThreshold: 24, maxTempThreshold: 49 },
    ]) {
      const bad = await apiRequest('/api/devices', {
        method: 'POST',
        cookie,
        body: badBody,
      });
      assert.equal(bad.status, 400);
      assert.equal(bad.json.error.code, ERROR_CODES.VALIDATION_ERROR);
    }

    const { device } = await createTestDevice(cookie, { deviceId: 'GOOD-01' });
    assert.equal(device.deviceTokenHash, undefined);
    assert.equal(device.passwordHash, undefined);

    const badUpdate = await apiRequest(`/api/devices/${device.deviceId}`, {
      method: 'PUT',
      cookie,
      body: { minTempThreshold: 29, maxTempThreshold: 27 },
    });
    assert.equal(badUpdate.status, 400);

    const badNaNUpdate = await apiRequest(`/api/devices/${device.deviceId}`, {
      method: 'PUT',
      cookie,
      body: { maxTempThreshold: 'NaN' },
    });
    assert.equal(badNaNUpdate.status, 400);
  });

  it('Fix 11: enforces ownership and existence on GET /api/notifications?deviceId=...', async () => {
    const userA = await registerAndLogin('owner-a@example.com');
    const userB = await registerAndLogin('owner-b@example.com');
    await createTestDevice(userA.cookie, { deviceId: 'OWN-A1' });
    await createTestDevice(userB.cookie, { deviceId: 'OWN-B1' });

    await Notification.create({
      userId: userA.user.id,
      deviceId: 'OWN-A1',
      category: 'FEEDING',
      severity: 'INFO',
      message: 'A notification',
    });

    const ownRes = await apiRequest('/api/notifications?deviceId=OWN-A1', {
      cookie: userA.cookie,
    });
    assert.equal(ownRes.status, 200);
    assert.equal(ownRes.json.data.notifications.length, 1);

    const crossUserRes = await apiRequest('/api/notifications?deviceId=OWN-A1', {
      cookie: userB.cookie,
    });
    assert.equal(crossUserRes.status, 403);
    assert.equal(crossUserRes.json.error.code, ERROR_CODES.FORBIDDEN);

    const missingRes = await apiRequest('/api/notifications?deviceId=NOPE-99', {
      cookie: userA.cookie,
    });
    assert.equal(missingRes.status, 404);
    assert.equal(missingRes.json.error.code, ERROR_CODES.NOT_FOUND);
  });

  it('Fix 9: validates scheduleId format, existence, and device ownership on POST /api/feeding/history', async () => {
    const userA = await registerAndLogin('feed-a@example.com');
    const userB = await registerAndLogin('feed-b@example.com');
    const devA = await createTestDevice(userA.cookie, { deviceId: 'FEED-A1' });
    const devB = await createTestDevice(userB.cookie, { deviceId: 'FEED-B1' });

    const schedA = await apiRequest('/api/feeding/schedule', {
      method: 'POST',
      cookie: userA.cookie,
      body: {
        deviceId: 'FEED-A1',
        label: 'Morning',
        time: '08:00',
        daysOfWeek: ['Mon', 'Tue'],
      },
    });
    assert.equal(schedA.status, 201);
    const schedAId = schedA.json.data.schedule._id;

    // Invalid ObjectId -> 400
    const badId = await apiRequest('/api/feeding/history', {
      method: 'POST',
      headers: { 'x-device-token': devA.deviceToken },
      body: { deviceId: 'FEED-A1', scheduleId: 'not-an-id', status: 'COMPLETED' },
    });
    assert.equal(badId.status, 400);

    // Non-existent schedule -> 404
    const missingId = await apiRequest('/api/feeding/history', {
      method: 'POST',
      headers: { 'x-device-token': devA.deviceToken },
      body: {
        deviceId: 'FEED-A1',
        scheduleId: new mongoose.Types.ObjectId().toString(),
        status: 'COMPLETED',
      },
    });
    assert.equal(missingId.status, 404);

    // Cross-device schedule -> 403
    const crossDev = await apiRequest('/api/feeding/history', {
      method: 'POST',
      headers: { 'x-device-token': devB.deviceToken },
      body: { deviceId: 'FEED-B1', scheduleId: schedAId, status: 'COMPLETED' },
    });
    assert.equal(crossDev.status, 403);

    // Valid owning device -> 201
    const ok = await apiRequest('/api/feeding/history', {
      method: 'POST',
      headers: { 'x-device-token': devA.deviceToken },
      body: { deviceId: 'FEED-A1', scheduleId: schedAId, status: 'COMPLETED', portionSize: 2 },
    });
    assert.equal(ok.status, 201);
    assert.equal(ok.json.data.record.scheduleId, schedAId);
  });

  it('Fix 4: computes timezone-aware next-feeding countdown across midnight and disabled schedules', async () => {
    // 2026-12-07 is Monday
    const refLateMonday = new Date('2026-12-07T23:55:00.000Z');
    const nextCrossMidnight = calculateNextFeeding(
      [
        {
          _id: 's1',
          label: 'Early Tuesday',
          time: '00:10',
          daysOfWeek: ['Tue'],
          portionSize: 1.5,
          rotations: 1,
          enabled: true,
        },
      ],
      refLateMonday,
      'UTC'
    );
    assert.ok(nextCrossMidnight);
    assert.equal(nextCrossMidnight.scheduledFor, '2026-12-08T00:10:00.000Z');
    assert.equal(nextCrossMidnight.countdownSeconds, 15 * 60);

    // Week wrap-around + disabled filter + timezone conversion
    const refTuesday = new Date('2026-12-08T02:00:00.000Z'); // 07:30 in Asia/Kolkata
    const tzNext = calculateNextFeeding(
      [
        { _id: 'disabled', label: 'Off', time: '08:00', daysOfWeek: ['Tue'], portionSize: 1, rotations: 1, enabled: false },
        { _id: 'next', label: 'IST Breakfast', time: '08:30', daysOfWeek: ['Tue'], portionSize: 2, rotations: 1, enabled: true },
      ],
      refTuesday,
      'Asia/Kolkata'
    );
    assert.equal(tzNext.scheduleId, 'next');
    assert.equal(tzNext.scheduledFor, '2026-12-08T03:00:00.000Z');
    assert.equal(tzNext.countdownSeconds, 3600);

    // No enabled schedules -> null
    assert.equal(
      calculateNextFeeding(
        [{ label: 'Disabled', time: '09:00', daysOfWeek: ['Mon'], enabled: false }],
        refTuesday,
        'UTC'
      ),
      null
    );

    // Verify controller returns nextFeeding on GET /api/feeding/schedules & history
    const { cookie } = await registerAndLogin('sched-ctrl@example.com');
    await createTestDevice(cookie, { deviceId: 'SCHED-01' });
    await apiRequest('/api/feeding/schedule', {
      method: 'POST',
      cookie,
      body: {
        deviceId: 'SCHED-01',
        label: 'Daily Noon',
        time: '12:00',
        daysOfWeek: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
      },
    });
    const listRes = await apiRequest(
      '/api/feeding/schedules?deviceId=SCHED-01&timezone=Asia/Kolkata',
      { cookie }
    );
    assert.equal(listRes.status, 200);
    assert.ok(listRes.json.data.nextFeeding);
    assert.equal(listRes.json.data.nextFeeding.timeZone, 'Asia/Kolkata');

    const histRes = await apiRequest('/api/feeding/history?deviceId=SCHED-01', {
      cookie,
    });
    assert.equal(histRes.status, 200);
    assert.ok(histRes.json.data.nextFeeding);
  });

  it('Fix 5: emits deduplicated DEVICE_OFFLINE alerts and resets on online heartbeat', async () => {
    const { cookie } = await registerAndLogin('offline@example.com');
    const { deviceToken } = await createTestDevice(cookie, { deviceId: 'OFF-01' });

    // Never connected yet -> OFFLINE, no offline alert
    const initial = await apiRequest('/api/devices/OFF-01', { cookie });
    assert.equal(initial.status, 200);
    assert.equal(initial.json.data.device.connectionStatus, 'OFFLINE');
    assert.equal(await Notification.countDocuments({ deviceId: 'OFF-01', category: 'DEVICE_OFFLINE' }), 0);

    // Heartbeat brings online
    const ingest = await apiRequest('/api/sensors', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: { deviceId: 'OFF-01', temperature: 26, waterLevel: 80 },
    });
    assert.equal(ingest.status, 201);

    const onlineGet = await apiRequest('/api/devices/OFF-01', { cookie });
    assert.equal(onlineGet.json.data.device.connectionStatus, 'ONLINE');

    // Simulate timeout elapsed
    await Device.updateOne(
      { deviceId: 'OFF-01' },
      { $set: { lastSeenAt: new Date(Date.now() - 5 * 60 * 1000) } }
    );

    // Multiple reads should produce exactly ONE DEVICE_OFFLINE notification
    const p1 = await apiRequest('/api/devices/OFF-01', { cookie });
    const p2 = await apiRequest('/api/sensors/latest?deviceId=OFF-01', { cookie });
    const p3 = await apiRequest('/api/devices', { cookie });
    assert.equal(p1.json.data.device.connectionStatus, 'OFFLINE');
    assert.equal(p2.json.data.connectionStatus, 'OFFLINE');
    assert.equal(p3.json.data.devices[0].connectionStatus, 'OFFLINE');
    assert.equal(
      await Notification.countDocuments({ deviceId: 'OFF-01', category: 'DEVICE_OFFLINE' }),
      1
    );

    // New heartbeat restores ONLINE and resets deduplication for a future episode
    await apiRequest('/api/sensors', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: { deviceId: 'OFF-01', temperature: 26, waterLevel: 82 },
    });
    const backOnline = await apiRequest('/api/devices/OFF-01', { cookie });
    assert.equal(backOnline.json.data.device.connectionStatus, 'ONLINE');

    await Device.updateOne(
      { deviceId: 'OFF-01' },
      { $set: { lastSeenAt: new Date(Date.now() - 5 * 60 * 1000) } }
    );
    await apiRequest('/api/devices/OFF-01', { cookie });
    assert.equal(
      await Notification.countDocuments({ deviceId: 'OFF-01', category: 'DEVICE_OFFLINE' }),
      2
    );
  });

  it('Fix 1: expires stale FEED/WATER_CHANGE commands + records, handles missing records, and unblocks future water changes', async () => {
    const { cookie, user } = await registerAndLogin('expire@example.com');
    const { deviceToken } = await createTestDevice(cookie, {
      deviceId: 'EXP-01',
      capacityLiters: 100,
      minSafeLevelPercent: 50,
    });

    await apiRequest('/api/sensors', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: { deviceId: 'EXP-01', temperature: 26, waterLevel: 85 },
    });

    const feedRes = await apiRequest('/api/device/feed', {
      method: 'POST',
      cookie,
      body: { deviceId: 'EXP-01', portionSize: 2 },
    });
    assert.equal(feedRes.status, 201);
    const feedCmdId = feedRes.json.data.command.commandId;
    const feedRecId = feedRes.json.data.feedingRecord._id;

    const wcRes = await apiRequest('/api/water-change/start', {
      method: 'POST',
      cookie,
      body: { deviceId: 'EXP-01', percentage: 20, safetyConfirmed: true },
    });
    assert.equal(wcRes.status, 201);
    const wcCmdId = wcRes.json.data.command.commandId;
    const wcRecId = wcRes.json.data.waterChange._id;

    // Also insert an orphan expired WATER_CHANGE command with no relatedRecordId to ensure safe handling
    await Command.create({
      commandId: 'cmd_orphan_exp',
      deviceId: 'EXP-01',
      userId: user.id,
      command: COMMAND_TYPES.WATER_CHANGE,
      status: COMMAND_STATUSES.PENDING,
      expiresAt: new Date(Date.now() - 1000),
      relatedRecordId: null,
    });

    // Force feedCmd and wcCmd into expired state
    await Command.updateMany(
      { commandId: { $in: [feedCmdId, wcCmdId] } },
      { $set: { expiresAt: new Date(Date.now() - 1000) } }
    );

    const expiredCount = await expireStaleCommands('EXP-01');
    assert.equal(expiredCount, 3);

    const [feedCmdDoc, feedRecDoc, wcCmdDoc, wcRecDoc, deviceDoc] = await Promise.all([
      Command.findOne({ commandId: feedCmdId }),
      FeedingRecord.findById(feedRecId),
      Command.findOne({ commandId: wcCmdId }),
      WaterChangeRecord.findById(wcRecId),
      Device.findOne({ deviceId: 'EXP-01' }),
    ]);

    assert.equal(feedCmdDoc.status, COMMAND_STATUSES.EXPIRED);
    assert.equal(feedRecDoc.status, COMMAND_STATUSES.EXPIRED);
    assert.equal(wcCmdDoc.status, COMMAND_STATUSES.EXPIRED);
    assert.equal(wcRecDoc.status, COMMAND_STATUSES.EXPIRED);
    assert.equal(deviceDoc.waterTanks.waterChangeStatus, COMMAND_STATUSES.EXPIRED);

    // Subsequent start MUST succeed because expired operation no longer blocks
    const nextStart = await apiRequest('/api/water-change/start', {
      method: 'POST',
      cookie,
      body: { deviceId: 'EXP-01', percentage: 10, safetyConfirmed: true },
    });
    assert.equal(nextStart.status, 201);
  });

  it('Fix 2: STOP command ack stops active water change without overwriting already terminal records', async () => {
    const { cookie } = await registerAndLogin('stop@example.com');
    const { deviceToken } = await createTestDevice(cookie, { deviceId: 'STOP-01' });

    await apiRequest('/api/sensors', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: { deviceId: 'STOP-01', temperature: 26, waterLevel: 90 },
    });

    const startRes = await apiRequest('/api/water-change/start', {
      method: 'POST',
      cookie,
      body: { deviceId: 'STOP-01', percentage: 20, safetyConfirmed: true },
    });
    assert.equal(startRes.status, 201);
    const wcRecId = startRes.json.data.waterChange._id;

    // Simulate device transitioning water change to RUNNING
    await apiRequest('/api/water-change/status', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: {
        deviceId: 'STOP-01',
        waterChangeStatus: 'RUNNING',
        currentStep: 'DRAINING',
        progressPercent: 40,
        pump1Status: 'ON',
      },
    });

    // Queue STOP command
    const stopRes = await apiRequest('/api/water-change/stop', {
      method: 'POST',
      cookie,
      body: { deviceId: 'STOP-01' },
    });
    assert.equal(stopRes.status, 201);
    const stopCmdId = stopRes.json.data.command.commandId;

    // Device acks STOP command as COMPLETED
    const ackRes = await apiRequest('/api/device/commands/ack', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: { deviceId: 'STOP-01', commandId: stopCmdId, status: 'COMPLETED' },
    });
    assert.equal(ackRes.status, 200);

    const wcDoc = await WaterChangeRecord.findById(wcRecId);
    const devDoc = await Device.findOne({ deviceId: 'STOP-01' });
    assert.equal(wcDoc.status, COMMAND_STATUSES.STOPPED);
    assert.ok(wcDoc.completedAt);
    assert.equal(devDoc.waterTanks.waterChangeStatus, COMMAND_STATUSES.STOPPED);
    assert.equal(devDoc.waterTanks.pump1Status, 'OFF');
    assert.equal(devDoc.waterTanks.pump2Status, 'OFF');

    // Now test terminal protection: if a STOP command is queued and acked when linked record is already COMPLETED
    await WaterChangeRecord.updateOne(
      { _id: wcRecId },
      { $set: { status: COMMAND_STATUSES.COMPLETED, currentStep: 'COMPLETED' } }
    );
    await Device.updateOne(
      { deviceId: 'STOP-01' },
      { $set: { 'waterTanks.waterChangeStatus': COMMAND_STATUSES.COMPLETED } }
    );

    const lateStop = await apiRequest('/api/water-change/stop', {
      method: 'POST',
      cookie,
      body: { deviceId: 'STOP-01' },
    });
    const lateStopAck = await apiRequest('/api/device/commands/ack', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: {
        deviceId: 'STOP-01',
        commandId: lateStop.json.data.command.commandId,
        status: 'COMPLETED',
      },
    });
    assert.equal(lateStopAck.status, 200);

    const unchangedRec = await WaterChangeRecord.findById(wcRecId);
    const unchangedDev = await Device.findOne({ deviceId: 'STOP-01' });
    assert.equal(unchangedRec.status, COMMAND_STATUSES.COMPLETED);
    assert.equal(unchangedDev.waterTanks.waterChangeStatus, COMMAND_STATUSES.COMPLETED);
  });

  it('Fix 3 & Fix 6: syncs water-change regardless of status/ack order and returns flat Section 3.2 contract', async () => {
    const { cookie } = await registerAndLogin('wcsync@example.com');
    const { deviceToken } = await createTestDevice(cookie, { deviceId: 'SYNC-01' });

    await apiRequest('/api/sensors', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: { deviceId: 'SYNC-01', temperature: 26, waterLevel: 90 },
    });

    // Ordering A: status COMPLETED before ack COMPLETED
    const startA = await apiRequest('/api/water-change/start', {
      method: 'POST',
      cookie,
      body: { deviceId: 'SYNC-01', percentage: 20, safetyConfirmed: true },
    });
    const cmdA = startA.json.data.command.commandId;
    const recAId = startA.json.data.waterChange._id;

    const postStatusA = await apiRequest('/api/water-change/status', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: {
        deviceId: 'SYNC-01',
        aquariumLevel: 72,
        freshTankLevel: 68,
        wasteTankLevel: 32,
        pump1Status: 'OFF',
        pump2Status: 'OFF',
        waterChangeStatus: 'COMPLETED',
        currentStep: 'COMPLETED',
        progressPercent: 100,
        durationSeconds: 47,
      },
    });
    assert.equal(postStatusA.status, 200);
    assert.equal(postStatusA.json.data.waterTanks, undefined);
    assert.equal(postStatusA.json.data.waterChangeStatus, 'COMPLETED');
    assert.equal(postStatusA.json.data.durationSeconds, 47);

    const ackA = await apiRequest('/api/device/commands/ack', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: { deviceId: 'SYNC-01', commandId: cmdA, status: 'COMPLETED' },
    });
    assert.equal(ackA.status, 200);

    // Duplicate ack rejected cleanly with 409 DUPLICATE_ACK
    const dupAckA = await apiRequest('/api/device/commands/ack', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: { deviceId: 'SYNC-01', commandId: cmdA, status: 'COMPLETED' },
    });
    assert.equal(dupAckA.status, 409);
    assert.equal(dupAckA.json.error.code, ERROR_CODES.DUPLICATE_ACK);

    const recADoc = await WaterChangeRecord.findById(recAId);
    assert.equal(recADoc.status, COMMAND_STATUSES.COMPLETED);
    assert.equal(recADoc.progressPercent, 100);
    assert.equal(recADoc.durationSeconds, 47);
    assert.equal(recADoc.aquariumLevelAfter, 72);

    // Ordering B: ack COMPLETED arrives BEFORE final status COMPLETED (and late stale RUNNING packet must not overwrite)
    const startB = await apiRequest('/api/water-change/start', {
      method: 'POST',
      cookie,
      body: { deviceId: 'SYNC-01', percentage: 10, safetyConfirmed: true },
    });
    const cmdB = startB.json.data.command.commandId;
    const recBId = startB.json.data.waterChange._id;

    const ackB = await apiRequest('/api/device/commands/ack', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: { deviceId: 'SYNC-01', commandId: cmdB, status: 'COMPLETED' },
    });
    assert.equal(ackB.status, 200);

    // Out-of-order stale RUNNING report should not regress COMPLETED
    await apiRequest('/api/water-change/status', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: {
        deviceId: 'SYNC-01',
        waterChangeStatus: 'RUNNING',
        currentStep: 'REFILLING',
        progressPercent: 75,
        durationSeconds: 30,
      },
    });
    const getMid = await apiRequest('/api/water-change/status?deviceId=SYNC-01', {
      cookie,
    });
    assert.equal(getMid.json.data.waterChangeStatus, 'COMPLETED');

    // Final COMPLETED status report enriches durationSeconds & aquariumLevelAfter
    await apiRequest('/api/water-change/status', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: {
        deviceId: 'SYNC-01',
        commandId: cmdB,
        aquariumLevel: 89,
        freshTankLevel: 55,
        wasteTankLevel: 45,
        waterChangeStatus: 'COMPLETED',
        currentStep: 'COMPLETED',
        progressPercent: 100,
        durationSeconds: 53,
      },
    });

    const recBDoc = await WaterChangeRecord.findById(recBId);
    assert.equal(recBDoc.status, COMMAND_STATUSES.COMPLETED);
    assert.equal(recBDoc.durationSeconds, 53);
    assert.equal(recBDoc.aquariumLevelAfter, 89);

    // Verify GET /api/water-change/status flat shape matches docs/API_CONTRACTS.md 3.2
    const getFlat = await apiRequest('/api/water-change/status?deviceId=SYNC-01', {
      cookie,
    });
    assert.equal(getFlat.status, 200);
    assert.deepEqual(
      Object.keys(getFlat.json.data).sort(),
      [
        'aquariumLevel',
        'currentStep',
        'deviceId',
        'durationSeconds',
        'freshTankLevel',
        'progressPercent',
        'pump1Status',
        'pump2Status',
        'updatedAt',
        'wasteTankLevel',
        'waterChangeStatus',
      ].sort()
    );
    assert.equal(getFlat.json.data.durationSeconds, 53);
    assert.equal(getFlat.json.data.aquariumLevel, 89);
  });

  it('Milestone 5 AI: validates upload MIME, magic bytes, MAX_AI_UPLOAD_MB, ownership, missing config, upstream errors, and persistence', async () => {
    const owner = await registerAndLogin('ai-owner@example.com');
    const other = await registerAndLogin('ai-other@example.com');
    await createTestDevice(owner.cookie, { deviceId: 'AI-TEST-01', name: 'Reef Tank' });

    const validPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64'
    );

    async function sendMultipart({ cookie, deviceId, fileBuffer, fileMime, fileName }) {
      const form = new FormData();
      if (deviceId) {
        form.append('deviceId', deviceId);
      }
      if (fileBuffer !== undefined) {
        form.append('image', new Blob([fileBuffer], { type: fileMime }), fileName);
      }
      const headers = {};
      if (cookie) headers.Cookie = cookie;
      const res = await fetch(`${baseUrl}/api/ai/analyze-fish`, {
        method: 'POST',
        headers,
        body: form,
      });
      const json = await res.json();
      return { status: res.status, json };
    }

    // 1. Unauthenticated -> 401
    const unauth = await sendMultipart({
      deviceId: 'AI-TEST-01',
      fileBuffer: validPng,
      fileMime: 'image/png',
      fileName: 'fish.png',
    });
    assert.equal(unauth.status, 401);

    // 2. Missing image -> 400 VALIDATION_ERROR
    const missingImg = await sendMultipart({
      cookie: owner.cookie,
      deviceId: 'AI-TEST-01',
    });
    assert.equal(missingImg.status, 400);
    assert.equal(missingImg.json.error.code, ERROR_CODES.VALIDATION_ERROR);

    // 3. Invalid MIME type -> 400 VALIDATION_ERROR
    const badMime = await sendMultipart({
      cookie: owner.cookie,
      deviceId: 'AI-TEST-01',
      fileBuffer: Buffer.from('plain text payload not an image'),
      fileMime: 'text/plain',
      fileName: 'notes.txt',
    });
    assert.equal(badMime.status, 400);
    assert.equal(badMime.json.error.code, ERROR_CODES.VALIDATION_ERROR);

    // 4. Spoofed MIME with bad magic bytes -> 400 VALIDATION_ERROR
    const badMagic = await sendMultipart({
      cookie: owner.cookie,
      deviceId: 'AI-TEST-01',
      fileBuffer: Buffer.from('not-actually-a-png-header-bytes'),
      fileMime: 'image/png',
      fileName: 'spoof.png',
    });
    assert.equal(badMagic.status, 400);
    assert.equal(badMagic.json.error.code, ERROR_CODES.VALIDATION_ERROR);

    // 5. Oversized file (> default 5 MB) -> 413 PAYLOAD_TOO_LARGE
    const oversizedBuf = Buffer.alloc(5 * 1024 * 1024 + 512, 0);
    validPng.copy(oversizedBuf, 0);
    const oversized = await sendMultipart({
      cookie: owner.cookie,
      deviceId: 'AI-TEST-01',
      fileBuffer: oversizedBuf,
      fileMime: 'image/png',
      fileName: 'huge.png',
    });
    assert.equal(oversized.status, 413);
    assert.equal(oversized.json.error.code, ERROR_CODES.PAYLOAD_TOO_LARGE);

    // 6. Cross-user device ownership -> 403 FORBIDDEN
    const forbidden = await sendMultipart({
      cookie: other.cookie,
      deviceId: 'AI-TEST-01',
      fileBuffer: validPng,
      fileMime: 'image/png',
      fileName: 'fish.png',
    });
    assert.equal(forbidden.status, 403);
    assert.equal(forbidden.json.error.code, ERROR_CODES.FORBIDDEN);

    // 7. Missing / placeholder GEMINI config -> 503 AI_UNAVAILABLE without DB record
    const prevKey = process.env.GEMINI_API_KEY;
    const prevModel = process.env.GEMINI_MODEL;
    const originalFetch = global.fetch;

    try {
      delete process.env.GEMINI_API_KEY;
      delete process.env.GEMINI_MODEL;
      const missingKeyRes = await sendMultipart({
        cookie: owner.cookie,
        deviceId: 'AI-TEST-01',
        fileBuffer: validPng,
        fileMime: 'image/png',
        fileName: 'fish.png',
      });
      assert.equal(missingKeyRes.status, 503);
      assert.equal(missingKeyRes.json.error.code, ERROR_CODES.AI_UNAVAILABLE);
      assert.equal(await AIAnalysis.countDocuments({ deviceId: 'AI-TEST-01' }), 0);

      process.env.GEMINI_API_KEY = 'your_gemini_api_key_here';
      process.env.GEMINI_MODEL = 'gemini-2.5-flash';
      const placeholderRes = await sendMultipart({
        cookie: owner.cookie,
        deviceId: 'AI-TEST-01',
        fileBuffer: validPng,
        fileMime: 'image/png',
        fileName: 'fish.png',
      });
      assert.equal(placeholderRes.status, 503);
      assert.equal(placeholderRes.json.error.code, ERROR_CODES.AI_UNAVAILABLE);

      // 8. Mocked Gemini upstream: 429 rate limit -> 429 RATE_LIMITED & secret never leaked
      const testSecret = 'SECRET_TEST_GEMINI_KEY_DO_NOT_LEAK';
      process.env.GEMINI_API_KEY = testSecret;
      process.env.GEMINI_MODEL = 'gemini-2.5-flash';

      let lastGeminiUrl = '';
      let lastGeminiHeaders = null;

      global.fetch = async (url, init) => {
        const target = String(url);
        if (!target.includes('generativelanguage.googleapis.com')) {
          return originalFetch(url, init);
        }
        lastGeminiUrl = target;
        lastGeminiHeaders = init && init.headers ? init.headers : {};
        return new Response(JSON.stringify({ error: { message: 'Quota exceeded' } }), {
          status: 429,
          headers: { 'Content-Type': 'application/json' },
        });
      };

      const rateLimitedRes = await sendMultipart({
        cookie: owner.cookie,
        deviceId: 'AI-TEST-01',
        fileBuffer: validPng,
        fileMime: 'image/png',
        fileName: 'fish.png',
      });
      assert.equal(rateLimitedRes.status, 429);
      assert.equal(rateLimitedRes.json.error.code, ERROR_CODES.RATE_LIMITED);
      assert.ok(!lastGeminiUrl.includes(testSecret), 'API key must not be in query URL');
      assert.equal(lastGeminiHeaders['x-goog-api-key'], testSecret);
      assert.ok(!JSON.stringify(rateLimitedRes.json).includes(testSecret));
      assert.equal(await AIAnalysis.countDocuments({ deviceId: 'AI-TEST-01' }), 0);

      // 9. Mocked Gemini malformed JSON -> 502 UPSTREAM_ERROR
      global.fetch = async (url, init) => {
        if (!String(url).includes('generativelanguage.googleapis.com')) {
          return originalFetch(url, init);
        }
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: '{not-valid-json' }] } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      };

      const malformedRes = await sendMultipart({
        cookie: owner.cookie,
        deviceId: 'AI-TEST-01',
        fileBuffer: validPng,
        fileMime: 'image/png',
        fileName: 'fish.png',
      });
      assert.equal(malformedRes.status, 502);
      assert.equal(malformedRes.json.error.code, ERROR_CODES.UPSTREAM_ERROR);
      assert.equal(await AIAnalysis.countDocuments({ deviceId: 'AI-TEST-01' }), 0);

      // 10. Mocked Gemini valid 7-field JSON -> 201, persisted in AIAnalyses, returned by GET /api/ai/history
      global.fetch = async (url, init) => {
        if (!String(url).includes('generativelanguage.googleapis.com')) {
          return originalFetch(url, init);
        }
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        possibleCondition: 'Ich (White Spot Disease)',
                        matchPercentage: 84,
                        confidence: 'moderate',
                        observations: [
                          'Small white salt-like cysts visible along dorsal fin',
                          'Mild fin clamping compared to baseline posture',
                        ],
                        aiAssessment:
                          'Preliminary visual signs resemble early Ichthyophthirius multifiliis spots; confirm via microscopic gill/mucus check.',
                        suggestedNextSteps: [
                          'Isolate affected fish if quarantine tank is ready.',
                          'Verify water temperature and ammonia stability.',
                          'Consult an aquatic veterinarian before dosing medication.',
                        ],
                        uncertain: false,
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      };

      const okRes = await sendMultipart({
        cookie: owner.cookie,
        deviceId: 'AI-TEST-01',
        fileBuffer: validPng,
        fileMime: 'image/png',
        fileName: 'fish.png',
      });
      assert.equal(okRes.status, 201);
      assert.equal(okRes.json.data.deviceId, 'AI-TEST-01');
      assert.equal(okRes.json.data.analysis.possibleCondition, 'Ich (White Spot Disease)');
      assert.equal(okRes.json.data.analysis.matchPercentage, 84);
      assert.equal(okRes.json.data.analysis.confidence, 'moderate');
      assert.equal(okRes.json.data.analysis.observations.length, 2);
      assert.equal(okRes.json.data.analysis.uncertain, false);
      assert.ok(!JSON.stringify(okRes.json).includes(testSecret));

      const historyRes = await apiRequest('/api/ai/history?deviceId=AI-TEST-01', {
        cookie: owner.cookie,
      });
      assert.equal(historyRes.status, 200);
      assert.equal(historyRes.json.data.analyses.length, 1);
      assert.equal(
        historyRes.json.data.analyses[0].possibleCondition,
        'Ich (White Spot Disease)'
      );
    } finally {
      global.fetch = originalFetch;
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
      if (prevModel === undefined) delete process.env.GEMINI_MODEL;
      else process.env.GEMINI_MODEL = prevModel;
    }
  });

  it('Phase 2 Step 1: handles disconnected DS18B20/HC-SR04 telemetry, sensorHealth, strict booleans, averages, and water-change interlock', async () => {
    const { cookie } = await registerAndLogin('sensor-fault@example.com');
    const { deviceToken } = await createTestDevice(cookie, {
      deviceId: 'FAULT-01',
      minSafeLevelPercent: 50,
      minTempThreshold: 24,
      maxTempThreshold: 28,
    });

    // 1. Valid baseline reading with string "false" turbidityConnected must parse as false (not true)
    const baseline = await apiRequest('/api/sensors', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: {
        deviceId: 'FAULT-01',
        temperature: 26,
        waterLevel: 86,
        turbidityRaw: 512,
        turbidityConnected: 'false',
      },
    });
    assert.equal(baseline.status, 201);
    assert.equal(baseline.json.data.reading.turbidityConnected, false);
    assert.equal(baseline.json.data.reading.turbidityRaw, null);

    // 2. DS18B20 disconnected (sentinel -127 normalized to null) while HC-SR04 healthy
    const dsFault = await apiRequest('/api/sensors', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: {
        deviceId: 'FAULT-01',
        temperature: -127,
        waterLevel: 82,
        turbidityConnected: false,
        sensorFlags: {
          ds18b20Connected: false,
          hcSr04Connected: true,
        },
      },
    });
    assert.equal(dsFault.status, 201);
    assert.equal(dsFault.json.data.reading.temperature, null);
    assert.equal(dsFault.json.data.reading.waterLevel, 82);
    assert.equal(dsFault.json.data.reading.sensorFlags.ds18b20Connected, false);

    // Device stays ONLINE with accurate sensorHealth and NO spurious null-coerced temperature alert
    const latestAfterDsFault = await apiRequest('/api/sensors/latest?deviceId=FAULT-01', {
      cookie,
    });
    assert.equal(latestAfterDsFault.status, 200);
    assert.equal(latestAfterDsFault.json.data.connectionStatus, 'ONLINE');
    assert.equal(latestAfterDsFault.json.data.sensorHealth.ds18b20, 'DISCONNECTED');
    assert.equal(latestAfterDsFault.json.data.sensorHealth.hcSr04, 'CONNECTED');
    assert.equal(latestAfterDsFault.json.data.sensorHealth.turbidity, 'DISCONNECTED');
    assert.equal(latestAfterDsFault.json.data.reading.temperature, null);

    // History averages must exclude null samples instead of dividing by total count
    const histAfterDsFault = await apiRequest(
      '/api/sensors/history?deviceId=FAULT-01&range=24h',
      { cookie }
    );
    assert.equal(histAfterDsFault.status, 200);
    assert.equal(histAfterDsFault.json.data.summary.count, 2);
    assert.equal(histAfterDsFault.json.data.summary.avgTemperature, 26);
    assert.equal(histAfterDsFault.json.data.summary.avgWaterLevel, 84);

    // 3. Disconnected HC-SR04 clears cached aquariumLevel and blocks water-change start
    const hcFault = await apiRequest('/api/sensors', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: {
        deviceId: 'FAULT-01',
        temperature: 25.5,
        waterLevel: null,
        sensorFlags: {
          ds18b20Connected: true,
          hcSr04Connected: false,
        },
      },
    });
    assert.equal(hcFault.status, 201);
    assert.equal(hcFault.json.data.reading.waterLevel, null);

    const updatedDevice = await Device.findOne({ deviceId: 'FAULT-01' });
    assert.equal(updatedDevice.connectionStatus, 'ONLINE');
    assert.equal(updatedDevice.sensorHealth.ds18b20, 'CONNECTED');
    assert.equal(updatedDevice.sensorHealth.hcSr04, 'DISCONNECTED');
    assert.equal(updatedDevice.waterTanks.aquariumLevel, null);

    const notifs = await Notification.find({
      deviceId: 'FAULT-01',
      category: { $in: ['TEMPERATURE', 'WATER_LEVEL'] },
    });
    assert.equal(notifs.length, 0);

    const blockedWaterChange = await apiRequest('/api/water-change/start', {
      method: 'POST',
      cookie,
      body: { deviceId: 'FAULT-01', percentage: 10, safetyConfirmed: true },
    });
    assert.equal(blockedWaterChange.status, 400);
    assert.equal(blockedWaterChange.json.error.code, ERROR_CODES.VALIDATION_ERROR);

    // 4. Connected (omitted sensorFlags) still strictly rejects missing or out-of-range values
    const missingWhenConnected = await apiRequest('/api/sensors', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: {
        deviceId: 'FAULT-01',
        temperature: null,
        waterLevel: 80,
      },
    });
    assert.equal(missingWhenConnected.status, 400);
    assert.equal(missingWhenConnected.json.error.code, ERROR_CODES.VALIDATION_ERROR);
  });

  it('Phase 2 Step 2: recovers stale RUNNING commands and ESP32 reboot/IDLE water changes idempotently without blocking future starts', async () => {
    const { cookie } = await registerAndLogin('reboot-wc@example.com');
    const { deviceToken } = await createTestDevice(cookie, { deviceId: 'REBOOT-01' });

    await apiRequest('/api/sensors', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: { deviceId: 'REBOOT-01', temperature: 26, waterLevel: 90 },
    });

    // Scenario 1, 3, 4, 5: ESP32 reboots mid-RUNNING water change and reports IDLE repeatedly
    const start1 = await apiRequest('/api/water-change/start', {
      method: 'POST',
      cookie,
      body: { deviceId: 'REBOOT-01', percentage: 20, safetyConfirmed: true },
    });
    assert.equal(start1.status, 201);
    const cmd1Id = start1.json.data.command.commandId;
    const rec1Id = start1.json.data.waterChange._id;

    // Pre-pickup IDLE report while still PENDING must NOT falsely abort queued operation
    const prePickupIdle = await apiRequest('/api/water-change/status', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: {
        deviceId: 'REBOOT-01',
        waterChangeStatus: 'IDLE',
        currentStep: 'NONE',
        pump1Status: 'OFF',
        pump2Status: 'OFF',
      },
    });
    assert.equal(prePickupIdle.status, 200);
    assert.equal(prePickupIdle.json.data.waterChangeStatus, 'PENDING');

    // ESP32 picks up command, acks RUNNING, and streams progress
    const ackRun1 = await apiRequest('/api/device/commands/ack', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: { deviceId: 'REBOOT-01', commandId: cmd1Id, status: 'RUNNING' },
    });
    assert.equal(ackRun1.status, 200);

    await apiRequest('/api/water-change/status', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: {
        deviceId: 'REBOOT-01',
        waterChangeStatus: 'RUNNING',
        currentStep: 'DRAINING',
        progressPercent: 45,
        durationSeconds: 22,
        pump1Status: 'ON',
        pump2Status: 'OFF',
      },
    });

    // ESP32 crashes/reboots and reports IDLE on startup without commandId
    const rebootIdle1 = await apiRequest('/api/water-change/status', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: {
        deviceId: 'REBOOT-01',
        aquariumLevel: 81,
        waterChangeStatus: 'IDLE',
        currentStep: 'NONE',
        progressPercent: 0,
        durationSeconds: 0,
        pump1Status: 'OFF',
        pump2Status: 'OFF',
      },
    });
    assert.equal(rebootIdle1.status, 200);
    assert.equal(rebootIdle1.json.data.waterChangeStatus, 'IDLE');
    assert.equal(rebootIdle1.json.data.pump1Status, 'OFF');
    assert.equal(rebootIdle1.json.data.pump2Status, 'OFF');

    const cmd1After = await Command.findOne({ commandId: cmd1Id });
    const rec1After = await WaterChangeRecord.findById(rec1Id);
    assert.equal(cmd1After.status, COMMAND_STATUSES.FAILED);
    assert.ok(cmd1After.failureReason);
    assert.equal(rec1After.status, COMMAND_STATUSES.FAILED);
    assert.equal(rec1After.progressPercent, 45);
    assert.equal(rec1After.durationSeconds, 22);
    assert.equal(rec1After.aquariumLevelAfter, 81);
    assert.ok(rec1After.completedAt);
    assert.ok(rec1After.failureReason);

    const firstCompletedAt = rec1After.completedAt.getTime();
    const firstFailureReason = rec1After.failureReason;

    // Repeated IDLE packets after reboot must remain idempotent (no duplicate alerts or corrupted metrics)
    await apiRequest('/api/water-change/status', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: {
        deviceId: 'REBOOT-01',
        waterChangeStatus: 'IDLE',
        currentStep: 'NONE',
        progressPercent: 0,
        durationSeconds: 0,
      },
    });
    await apiRequest('/api/water-change/status', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: {
        deviceId: 'REBOOT-01',
        waterChangeStatus: 'IDLE',
        currentStep: 'NONE',
      },
    });

    const rec1Repeated = await WaterChangeRecord.findById(rec1Id);
    assert.equal(rec1Repeated.status, COMMAND_STATUSES.FAILED);
    assert.equal(rec1Repeated.progressPercent, 45);
    assert.equal(rec1Repeated.durationSeconds, 22);
    assert.equal(rec1Repeated.completedAt.getTime(), firstCompletedAt);
    assert.equal(rec1Repeated.failureReason, firstFailureReason);
    assert.equal(
      await Notification.countDocuments({ deviceId: 'REBOOT-01', category: 'WATER_CHANGE' }),
      1
    );

    // Must not auto-restart old command on next ESP32 /commands poll
    const cmdsAfterReboot = await apiRequest('/api/device/REBOOT-01/commands', {
      headers: { 'x-device-token': deviceToken },
    });
    assert.equal(cmdsAfterReboot.status, 200);
    assert.equal(cmdsAfterReboot.json.data.commands.length, 0);

    // Scenario 2 & 5: Stale RUNNING command timeout (FEED + WATER_CHANGE) & subsequent recovery
    const prevRunningTimeout = process.env.RUNNING_COMMAND_TIMEOUT_MS;
    try {
      process.env.RUNNING_COMMAND_TIMEOUT_MS = '50';

      // New water change allowed after reboot recovery
      const start2 = await apiRequest('/api/water-change/start', {
        method: 'POST',
        cookie,
        body: { deviceId: 'REBOOT-01', percentage: 10, safetyConfirmed: true },
      });
      assert.equal(start2.status, 201);
      const cmd2Id = start2.json.data.command.commandId;
      const rec2Id = start2.json.data.waterChange._id;

      await apiRequest('/api/device/commands/ack', {
        method: 'POST',
        headers: { 'x-device-token': deviceToken },
        body: { deviceId: 'REBOOT-01', commandId: cmd2Id, status: 'RUNNING' },
      });
      await apiRequest('/api/water-change/status', {
        method: 'POST',
        headers: { 'x-device-token': deviceToken },
        body: {
          deviceId: 'REBOOT-01',
          waterChangeStatus: 'RUNNING',
          currentStep: 'REFILLING',
          progressPercent: 70,
          durationSeconds: 31,
          pump2Status: 'ON',
        },
      });

      const feedRun = await apiRequest('/api/device/feed', {
        method: 'POST',
        cookie,
        body: { deviceId: 'REBOOT-01', portionSize: 1.5 },
      });
      const feedCmd2Id = feedRun.json.data.command.commandId;
      const feedRec2Id = feedRun.json.data.feedingRecord._id;
      await apiRequest('/api/device/commands/ack', {
        method: 'POST',
        headers: { 'x-device-token': deviceToken },
        body: { deviceId: 'REBOOT-01', commandId: feedCmd2Id, status: 'RUNNING' },
      });

      // Backdate RUNNING updatedAt past timeout cutoff
      const past = new Date(Date.now() - 5000);
      await Command.updateMany(
        { commandId: { $in: [cmd2Id, feedCmd2Id] } },
        { $set: { updatedAt: past } },
        { timestamps: false }
      );
      await WaterChangeRecord.updateOne(
        { _id: rec2Id },
        { $set: { updatedAt: past } },
        { timestamps: false }
      );

      const statusAfterTimeout = await apiRequest(
        '/api/water-change/status?deviceId=REBOOT-01',
        { cookie }
      );
      assert.equal(statusAfterTimeout.status, 200);
      assert.equal(statusAfterTimeout.json.data.waterChangeStatus, COMMAND_STATUSES.EXPIRED);
      assert.equal(statusAfterTimeout.json.data.pump1Status, 'OFF');
      assert.equal(statusAfterTimeout.json.data.pump2Status, 'OFF');

      const [cmd2Exp, rec2Exp, feedCmd2Exp, feedRec2Exp] = await Promise.all([
        Command.findOne({ commandId: cmd2Id }),
        WaterChangeRecord.findById(rec2Id),
        Command.findOne({ commandId: feedCmd2Id }),
        FeedingRecord.findById(feedRec2Id),
      ]);
      assert.equal(cmd2Exp.status, COMMAND_STATUSES.EXPIRED);
      assert.equal(rec2Exp.status, COMMAND_STATUSES.EXPIRED);
      assert.equal(rec2Exp.progressPercent, 70);
      assert.equal(rec2Exp.durationSeconds, 31);
      assert.ok(rec2Exp.completedAt);
      assert.ok(rec2Exp.failureReason);
      assert.equal(feedCmd2Exp.status, COMMAND_STATUSES.EXPIRED);
      assert.equal(feedRec2Exp.status, COMMAND_STATUSES.EXPIRED);
    } finally {
      if (prevRunningTimeout === undefined) {
        delete process.env.RUNNING_COMMAND_TIMEOUT_MS;
      } else {
        process.env.RUNNING_COMMAND_TIMEOUT_MS = prevRunningTimeout;
      }
    }

    // Scenario 6: New water change allowed & completes normally after recovery
    const start3 = await apiRequest('/api/water-change/start', {
      method: 'POST',
      cookie,
      body: { deviceId: 'REBOOT-01', percentage: 10, safetyConfirmed: true },
    });
    assert.equal(start3.status, 201);
    const cmd3Id = start3.json.data.command.commandId;
    const rec3Id = start3.json.data.waterChange._id;

    await apiRequest('/api/device/commands/ack', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: { deviceId: 'REBOOT-01', commandId: cmd3Id, status: 'RUNNING' },
    });
    await apiRequest('/api/water-change/status', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: {
        deviceId: 'REBOOT-01',
        aquariumLevel: 90,
        waterChangeStatus: 'COMPLETED',
        currentStep: 'COMPLETED',
        progressPercent: 100,
        durationSeconds: 40,
      },
    });
    const ackDone3 = await apiRequest('/api/device/commands/ack', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: { deviceId: 'REBOOT-01', commandId: cmd3Id, status: 'COMPLETED' },
    });
    assert.equal(ackDone3.status, 200);

    const rec3Final = await WaterChangeRecord.findById(rec3Id);
    assert.equal(rec3Final.status, COMMAND_STATUSES.COMPLETED);
    assert.equal(rec3Final.progressPercent, 100);
    assert.equal(rec3Final.durationSeconds, 40);
  });

  it('Phase 2 Step 3: STOP transitions linked PENDING/RUNNING WATER_CHANGE command, prioritizes & suppresses polling, stays idempotent, and protects unrelated operations', async () => {
    const { cookie, user } = await registerAndLogin('stop-hardening@example.com');
    const { deviceToken } = await createTestDevice(cookie, { deviceId: 'STOPH-01' });

    await apiRequest('/api/sensors', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: { deviceId: 'STOPH-01', temperature: 26, waterLevel: 90 },
    });

    // Scenario 1, 3, 4, 5: WATER_CHANGE still PENDING when STOP is queued and acked
    const feedQueue = await apiRequest('/api/device/feed', {
      method: 'POST',
      cookie,
      body: { deviceId: 'STOPH-01', portionSize: 1.5 },
    });
    assert.equal(feedQueue.status, 201);

    const start1 = await apiRequest('/api/water-change/start', {
      method: 'POST',
      cookie,
      body: { deviceId: 'STOPH-01', percentage: 20, safetyConfirmed: true },
    });
    assert.equal(start1.status, 201);
    const wcCmd1Id = start1.json.data.command.commandId;
    const wcRec1Id = start1.json.data.waterChange._id;

    const stop1 = await apiRequest('/api/water-change/stop', {
      method: 'POST',
      cookie,
      body: { deviceId: 'STOPH-01' },
    });
    assert.equal(stop1.status, 201);
    const stopCmd1Id = stop1.json.data.command.commandId;

    // While both STOP and WATER_CHANGE are PENDING, /commands prioritizes STOP first and suppresses targeted WATER_CHANGE
    const pollBeforeAck = await apiRequest('/api/device/STOPH-01/commands', {
      headers: { 'x-device-token': deviceToken },
    });
    assert.equal(pollBeforeAck.status, 200);
    assert.equal(pollBeforeAck.json.data.commands[0].command, COMMAND_TYPES.STOP);
    assert.equal(pollBeforeAck.json.data.commands[0].commandId, stopCmd1Id);
    assert.equal(
      pollBeforeAck.json.data.commands.some((c) => c.commandId === wcCmd1Id),
      false
    );
    assert.equal(
      pollBeforeAck.json.data.commands.some((c) => c.command === COMMAND_TYPES.FEED),
      true
    );

    // Acknowledge STOP -> linked PENDING WATER_CHANGE command & record must become STOPPED
    const stopAck1 = await apiRequest('/api/device/commands/ack', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: { deviceId: 'STOPH-01', commandId: stopCmd1Id, status: 'COMPLETED' },
    });
    assert.equal(stopAck1.status, 200);

    const [wcCmd1Doc, wcRec1Doc, devDoc1] = await Promise.all([
      Command.findOne({ commandId: wcCmd1Id }),
      WaterChangeRecord.findById(wcRec1Id),
      Device.findOne({ deviceId: 'STOPH-01' }),
    ]);
    assert.equal(wcCmd1Doc.status, COMMAND_STATUSES.STOPPED);
    assert.ok(wcCmd1Doc.acknowledgedAt);
    assert.ok(wcCmd1Doc.failureReason);
    assert.equal(wcRec1Doc.status, COMMAND_STATUSES.STOPPED);
    assert.ok(wcRec1Doc.completedAt);
    assert.equal(devDoc1.waterTanks.waterChangeStatus, COMMAND_STATUSES.STOPPED);
    assert.equal(devDoc1.waterTanks.pump1Status, 'OFF');
    assert.equal(devDoc1.waterTanks.pump2Status, 'OFF');

    // Subsequent command polling must NEVER return wcCmd1Id
    const pollAfterAck = await apiRequest('/api/device/STOPH-01/commands', {
      headers: { 'x-device-token': deviceToken },
    });
    assert.equal(pollAfterAck.status, 200);
    assert.equal(
      pollAfterAck.json.data.commands.some((c) => c.commandId === wcCmd1Id),
      false
    );

    // Repeated ack on same STOP -> 409 DUPLICATE_ACK; follow-up STOPPED status + extra STOP -> 0 duplicate alerts
    const dupStopAck = await apiRequest('/api/device/commands/ack', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: { deviceId: 'STOPH-01', commandId: stopCmd1Id, status: 'COMPLETED' },
    });
    assert.equal(dupStopAck.status, 409);

    await apiRequest('/api/water-change/status', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: {
        deviceId: 'STOPH-01',
        waterChangeStatus: 'STOPPED',
        currentStep: 'STOPPED',
        pump1Status: 'OFF',
        pump2Status: 'OFF',
      },
    });
    const extraStop = await apiRequest('/api/water-change/stop', {
      method: 'POST',
      cookie,
      body: { deviceId: 'STOPH-01' },
    });
    await apiRequest('/api/device/commands/ack', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: {
        deviceId: 'STOPH-01',
        commandId: extraStop.json.data.command.commandId,
        status: 'COMPLETED',
      },
    });
    assert.equal(
      await Notification.countDocuments({
        deviceId: 'STOPH-01',
        category: 'WATER_CHANGE',
      }),
      1
    );

    // Scenario 2: STOP acknowledgement while original WATER_CHANGE command is RUNNING
    const start2 = await apiRequest('/api/water-change/start', {
      method: 'POST',
      cookie,
      body: { deviceId: 'STOPH-01', percentage: 10, safetyConfirmed: true },
    });
    assert.equal(start2.status, 201);
    const wcCmd2Id = start2.json.data.command.commandId;
    const wcRec2Id = start2.json.data.waterChange._id;

    await apiRequest('/api/device/commands/ack', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: { deviceId: 'STOPH-01', commandId: wcCmd2Id, status: 'RUNNING' },
    });

    const stop2 = await apiRequest('/api/water-change/stop', {
      method: 'POST',
      cookie,
      body: { deviceId: 'STOPH-01' },
    });
    await apiRequest('/api/device/commands/ack', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: {
        deviceId: 'STOPH-01',
        commandId: stop2.json.data.command.commandId,
        status: 'STOPPED',
      },
    });

    const [wcCmd2Doc, wcRec2Doc] = await Promise.all([
      Command.findOne({ commandId: wcCmd2Id }),
      WaterChangeRecord.findById(wcRec2Id),
    ]);
    assert.equal(wcCmd2Doc.status, COMMAND_STATUSES.STOPPED);
    assert.equal(wcRec2Doc.status, COMMAND_STATUSES.STOPPED);

    // Scenario 6: Missing/unlinked STOP (no relatedRecordId/targetCommandId) or already-terminal target
    // must NOT cancel a newer unrelated WATER_CHANGE operation
    const unlinkedStop = await Command.create({
      commandId: 'cmd_unlinked_stop',
      deviceId: 'STOPH-01',
      userId: user.id,
      command: COMMAND_TYPES.STOP,
      payload: { reason: 'NO_TARGET' },
      status: COMMAND_STATUSES.PENDING,
      expiresAt: new Date(Date.now() + 60000),
      relatedRecordId: null,
    });

    const start3 = await apiRequest('/api/water-change/start', {
      method: 'POST',
      cookie,
      body: { deviceId: 'STOPH-01', percentage: 10, safetyConfirmed: true },
    });
    assert.equal(start3.status, 201);
    const wcCmd3Id = start3.json.data.command.commandId;
    const wcRec3Id = start3.json.data.waterChange._id;

    // Acking unlinkedStop must NOT affect wcCmd3Id or wcRec3Id
    const ackUnlinked = await apiRequest('/api/device/commands/ack', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: {
        deviceId: 'STOPH-01',
        commandId: unlinkedStop.commandId,
        status: 'COMPLETED',
      },
    });
    assert.equal(ackUnlinked.status, 200);

    const [wcCmd3Unchanged, wcRec3Unchanged] = await Promise.all([
      Command.findOne({ commandId: wcCmd3Id }),
      WaterChangeRecord.findById(wcRec3Id),
    ]);
    assert.equal(wcCmd3Unchanged.status, COMMAND_STATUSES.PENDING);
    assert.equal(wcRec3Unchanged.status, COMMAND_STATUSES.PENDING);

    // Scenario 7: Normal completion of start3 proceeds unaffected
    await apiRequest('/api/device/commands/ack', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: { deviceId: 'STOPH-01', commandId: wcCmd3Id, status: 'RUNNING' },
    });
    await apiRequest('/api/water-change/status', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: {
        deviceId: 'STOPH-01',
        aquariumLevel: 88,
        waterChangeStatus: 'COMPLETED',
        currentStep: 'COMPLETED',
        progressPercent: 100,
        durationSeconds: 38,
      },
    });
    const ackDone3 = await apiRequest('/api/device/commands/ack', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: { deviceId: 'STOPH-01', commandId: wcCmd3Id, status: 'COMPLETED' },
    });
    assert.equal(ackDone3.status, 200);

    const wcRec3Final = await WaterChangeRecord.findById(wcRec3Id);
    assert.equal(wcRec3Final.status, COMMAND_STATUSES.COMPLETED);
  });

  it('Phase 2 Step 4: deduplicates TEMPERATURE/WATER_LEVEL alerts with configurable cooldowns, recovery, independence, disconnect safety, and concurrency protection', async () => {
    const { cookie } = await registerAndLogin('alert-cooldown@example.com');
    const { deviceToken } = await createTestDevice(cookie, {
      deviceId: 'ALERT-01',
      minTempThreshold: 24,
      maxTempThreshold: 28,
      minSafeLevelPercent: 50,
    });

    const prevCooldown = process.env.ALERT_COOLDOWN_MS;
    try {
      process.env.ALERT_COOLDOWN_MS = '60000';

      // Scenario 8 & 1: Concurrent abnormal temperature requests via Promise.all create ONLY 1 notification
      const concurrentTemp = await Promise.all(
        Array.from({ length: 5 }, () =>
          apiRequest('/api/sensors', {
            method: 'POST',
            headers: { 'x-device-token': deviceToken },
            body: { deviceId: 'ALERT-01', temperature: 31.2, waterLevel: 85 },
          })
        )
      );
      assert.ok(concurrentTemp.every((r) => r.status === 201));

      // Repeated abnormal temp readings within cooldown do NOT create extra notifications
      await apiRequest('/api/sensors', {
        method: 'POST',
        headers: { 'x-device-token': deviceToken },
        body: { deviceId: 'ALERT-01', temperature: 31.8, waterLevel: 85 },
      });
      assert.equal(
        await Notification.countDocuments({
          deviceId: 'ALERT-01',
          category: 'TEMPERATURE',
        }),
        1
      );

      // Verify alertState is NOT exposed on public GET /api/devices
      const devListRes = await apiRequest('/api/devices', { cookie });
      assert.equal(devListRes.status, 200);
      assert.equal(devListRes.json.data.devices[0].alertState, undefined);

      // Scenario 2 & 5: Repeated abnormal water-level readings create ONLY 1 CRITICAL alert independently
      await Promise.all([
        apiRequest('/api/sensors', {
          method: 'POST',
          headers: { 'x-device-token': deviceToken },
          body: { deviceId: 'ALERT-01', temperature: 31.5, waterLevel: 42 },
        }),
        apiRequest('/api/sensors', {
          method: 'POST',
          headers: { 'x-device-token': deviceToken },
          body: { deviceId: 'ALERT-01', temperature: 31.6, waterLevel: 40 },
        }),
      ]);
      const waterAlerts = await Notification.find({
        deviceId: 'ALERT-01',
        category: 'WATER_LEVEL',
      });
      assert.equal(waterAlerts.length, 1);
      assert.equal(waterAlerts[0].severity, 'CRITICAL');
      assert.equal(
        await Notification.countDocuments({
          deviceId: 'ALERT-01',
          category: 'TEMPERATURE',
        }),
        1
      );

      // Scenario 6: Disconnected DS18B20 does NOT generate alerts OR clear active temperature alertState
      await apiRequest('/api/sensors', {
        method: 'POST',
        headers: { 'x-device-token': deviceToken },
        body: {
          deviceId: 'ALERT-01',
          temperature: -127,
          waterLevel: 41,
          sensorFlags: { ds18b20Connected: false, hcSr04Connected: true },
        },
      });
      // Reconnect while still abnormal within cooldown -> active stayed true -> still 1 temp alert
      await apiRequest('/api/sensors', {
        method: 'POST',
        headers: { 'x-device-token': deviceToken },
        body: {
          deviceId: 'ALERT-01',
          temperature: 30.5,
          waterLevel: 41,
          sensorFlags: { ds18b20Connected: true, hcSr04Connected: true },
        },
      });
      assert.equal(
        await Notification.countDocuments({
          deviceId: 'ALERT-01',
          category: 'TEMPERATURE',
        }),
        1
      );

      // Scenario 5 & 4: Temperature recovers independently (waterLevel stays low) -> new temp breach alerts immediately within cooldown
      await apiRequest('/api/sensors', {
        method: 'POST',
        headers: { 'x-device-token': deviceToken },
        body: { deviceId: 'ALERT-01', temperature: 26.0, waterLevel: 41 },
      });
      assert.equal(
        await Notification.countDocuments({
          deviceId: 'ALERT-01',
          category: 'WATER_LEVEL',
        }),
        1
      );

      await apiRequest('/api/sensors', {
        method: 'POST',
        headers: { 'x-device-token': deviceToken },
        body: { deviceId: 'ALERT-01', temperature: 29.5, waterLevel: 41 },
      });
      const tempAlertsAfterRecovery = await Notification.find({
        deviceId: 'ALERT-01',
        category: 'TEMPERATURE',
      });
      assert.equal(tempAlertsAfterRecovery.length, 2);
      assert.equal(tempAlertsAfterRecovery[0].severity, 'WARNING');
      assert.equal(
        await Notification.countDocuments({
          deviceId: 'ALERT-01',
          category: 'WATER_LEVEL',
        }),
        1
      );

      // Scenario 3: Short cooldown expiry allows a new alert while condition persists
      process.env.ALERT_COOLDOWN_MS = '40';
      await new Promise((resolve) => setTimeout(resolve, 60));

      await apiRequest('/api/sensors', {
        method: 'POST',
        headers: { 'x-device-token': deviceToken },
        body: { deviceId: 'ALERT-01', temperature: 30.1, waterLevel: 39 },
      });
      assert.equal(
        await Notification.countDocuments({
          deviceId: 'ALERT-01',
          category: 'TEMPERATURE',
        }),
        3
      );
      assert.equal(
        await Notification.countDocuments({
          deviceId: 'ALERT-01',
          category: 'WATER_LEVEL',
        }),
        2
      );

      // Scenario 7: Unrelated notification category (FEEDING / WATER_CHANGE / DEVICE_OFFLINE) remains unaffected
      const devAfterAlerts = await Device.findOne({ deviceId: 'ALERT-01' });
      const { createAlertIfEnabled } = require('../services/notificationService');
      await createAlertIfEnabled({
        userId: devAfterAlerts.userId,
        deviceId: 'ALERT-01',
        category: 'WATER_CHANGE',
        severity: 'WARNING',
        message: 'Unrelated water-change notification check',
      });
      assert.equal(
        await Notification.countDocuments({
          deviceId: 'ALERT-01',
          category: 'WATER_CHANGE',
        }),
        1
      );
    } finally {
      if (prevCooldown === undefined) {
        delete process.env.ALERT_COOLDOWN_MS;
      } else {
        process.env.ALERT_COOLDOWN_MS = prevCooldown;
      }
    }
  });

  it('Phase 2 Step 5: enforces scheduled feeding idempotency and atomic partial-index water-change concurrency lock', async () => {
    const { cookie } = await registerAndLogin('idemp-lock@example.com');
    const { deviceToken } = await createTestDevice(cookie, {
      deviceId: 'IDEMP-01',
      minSafeLevelPercent: 50,
    });

    await apiRequest('/api/sensors', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: { deviceId: 'IDEMP-01', temperature: 26, waterLevel: 90 },
    });

    const schedRes = await apiRequest('/api/feeding/schedule', {
      method: 'POST',
      cookie,
      body: {
        deviceId: 'IDEMP-01',
        label: 'Morning Feed',
        time: '08:00',
        daysOfWeek: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
        portionSize: 1.5,
      },
    });
    assert.equal(schedRes.status, 201);
    const scheduleId = schedRes.json.data.schedule._id;

    // 1. Repeated scheduled feeding report (same occurrenceId) creates only 1 FeedingRecord and 1 alert
    const firstReport = await apiRequest('/api/feeding/history', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: {
        deviceId: 'IDEMP-01',
        scheduleId,
        occurrenceId: 'occ-2026-12-07-morning',
        portionSize: 1.5,
        status: 'COMPLETED',
        executedAt: '2026-12-07T08:00:05.000Z',
      },
    });
    assert.equal(firstReport.status, 201);
    assert.equal(firstReport.json.data.deduplicated, false);

    const retryReport = await apiRequest('/api/feeding/history', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: {
        deviceId: 'IDEMP-01',
        scheduleId,
        occurrenceId: 'occ-2026-12-07-morning',
        portionSize: 1.5,
        status: 'COMPLETED',
        executedAt: '2026-12-07T08:00:09.000Z',
      },
    });
    assert.equal(retryReport.status, 200);
    assert.equal(retryReport.json.data.deduplicated, true);
    assert.equal(retryReport.json.data.record._id, firstReport.json.data.record._id);

    // 2. Concurrent duplicate scheduled feeding reports (via scheduleId + same minute executedAt) create only 1 record
    const concurrentFeedReports = await Promise.all(
      Array.from({ length: 4 }, (_, idx) =>
        apiRequest('/api/feeding/history', {
          method: 'POST',
          headers: { 'x-device-token': deviceToken },
          body: {
            deviceId: 'IDEMP-01',
            scheduleId,
            portionSize: 1.5,
            status: 'COMPLETED',
            executedAt: `2026-12-08T08:00:0${idx}.000Z`,
          },
        })
      )
    );
    assert.equal(concurrentFeedReports.filter((r) => r.status === 201).length, 1);
    assert.equal(concurrentFeedReports.filter((r) => r.status === 200).length, 3);

    // 3. Different scheduled occurrence (different minute/day) creates separate record
    const nextDayReport = await apiRequest('/api/feeding/history', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: {
        deviceId: 'IDEMP-01',
        scheduleId,
        portionSize: 1.5,
        status: 'COMPLETED',
        executedAt: '2026-12-09T08:00:00.000Z',
      },
    });
    assert.equal(nextDayReport.status, 201);

    assert.equal(
      await FeedingRecord.countDocuments({
        deviceId: 'IDEMP-01',
        feedingType: 'SCHEDULED',
      }),
      3
    );

    // 4. Manual feedings remain unaffected (multiple MANUAL records allowed cleanly)
    const manual1 = await apiRequest('/api/device/feed', {
      method: 'POST',
      cookie,
      body: { deviceId: 'IDEMP-01', portionSize: 1.5 },
    });
    const manual2 = await apiRequest('/api/device/feed', {
      method: 'POST',
      cookie,
      body: { deviceId: 'IDEMP-01', portionSize: 2.0 },
    });
    assert.equal(manual1.status, 201);
    assert.equal(manual2.status, 201);
    assert.equal(
      await FeedingRecord.countDocuments({
        deviceId: 'IDEMP-01',
        feedingType: 'MANUAL',
      }),
      2
    );

    // 7. Existing safety validations must fail with 400 and leave NO active lock
    const badSafety = await apiRequest('/api/water-change/start', {
      method: 'POST',
      cookie,
      body: { deviceId: 'IDEMP-01', percentage: 20, safetyConfirmed: false },
    });
    assert.equal(badSafety.status, 400);

    const badPct = await apiRequest('/api/water-change/start', {
      method: 'POST',
      cookie,
      body: { deviceId: 'IDEMP-01', percentage: 15, safetyConfirmed: true },
    });
    assert.equal(badPct.status, 400);

    // Lower reading to 55% -> 10% projected drop = 45% < 50% minSafeLevelPercent -> 400, no lock
    await apiRequest('/api/sensors', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: { deviceId: 'IDEMP-01', temperature: 26, waterLevel: 55 },
    });
    const belowSafe = await apiRequest('/api/water-change/start', {
      method: 'POST',
      cookie,
      body: { deviceId: 'IDEMP-01', percentage: 10, safetyConfirmed: true },
    });
    assert.equal(belowSafe.status, 400);
    assert.equal(
      await WaterChangeRecord.countDocuments({ deviceId: 'IDEMP-01' }),
      0
    );

    // Restore safe level = 90%
    await apiRequest('/api/sensors', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: { deviceId: 'IDEMP-01', temperature: 26, waterLevel: 90 },
    });

    // 5. Two concurrent POST /api/water-change/start requests -> exactly 1 succeeds (201), 1 rejected (409 CONFLICT)
    const concurrentStarts = await Promise.all([
      apiRequest('/api/water-change/start', {
        method: 'POST',
        cookie,
        body: { deviceId: 'IDEMP-01', percentage: 20, safetyConfirmed: true },
      }),
      apiRequest('/api/water-change/start', {
        method: 'POST',
        cookie,
        body: { deviceId: 'IDEMP-01', percentage: 20, safetyConfirmed: true },
      }),
    ]);
    assert.equal(concurrentStarts.filter((r) => r.status === 201).length, 1);
    assert.equal(concurrentStarts.filter((r) => r.status === 409).length, 1);
    const rejectedStart = concurrentStarts.find((r) => r.status === 409);
    assert.equal(rejectedStart.json.error.code, ERROR_CODES.CONFLICT);

    assert.equal(
      await WaterChangeRecord.countDocuments({
        deviceId: 'IDEMP-01',
        status: { $in: ['PENDING', 'RUNNING'] },
      }),
      1
    );
    assert.equal(
      await Command.countDocuments({
        deviceId: 'IDEMP-01',
        command: COMMAND_TYPES.WATER_CHANGE,
      }),
      1
    );

    // 6. Once the active operation becomes terminal, a new water change is allowed
    const winningCmdId = concurrentStarts.find((r) => r.status === 201).json.data
      .command.commandId;
    await apiRequest('/api/device/commands/ack', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: { deviceId: 'IDEMP-01', commandId: winningCmdId, status: 'COMPLETED' },
    });

    const afterTerminalStart = await apiRequest('/api/water-change/start', {
      method: 'POST',
      cookie,
      body: { deviceId: 'IDEMP-01', percentage: 10, safetyConfirmed: true },
    });
    assert.equal(afterTerminalStart.status, 201);
  });

  it('Phase 2 Step 5 rollback: cleans PENDING commands cleanly, preserves RUNNING lock + queues targeted STOP, and isolates unrelated records', async () => {
    const { cookie } = await registerAndLogin('rbk-main@example.com');
    const otherUser = await registerAndLogin('rbk-other@example.com');
    const { deviceToken } = await createTestDevice(cookie, {
      deviceId: 'RBK-01',
      name: 'Rollback Primary Tank',
      capacityLiters: 120,
    });
    const otherDev = await createTestDevice(otherUser.cookie, {
      deviceId: 'RBK-OTHER',
      name: 'Other Tank',
    });

    await Promise.all([
      apiRequest('/api/sensors', {
        method: 'POST',
        headers: { 'x-device-token': deviceToken },
        body: { deviceId: 'RBK-01', temperature: 26, waterLevel: 90 },
      }),
      apiRequest('/api/sensors', {
        method: 'POST',
        headers: { 'x-device-token': otherDev.deviceToken },
        body: { deviceId: 'RBK-OTHER', temperature: 26, waterLevel: 90 },
      }),
    ]);

    // Unrelated commands & operations that must NEVER be touched by RBK-01 rollbacks
    const unrelatedFeed = await apiRequest('/api/device/feed', {
      method: 'POST',
      cookie,
      body: { deviceId: 'RBK-01', portionSize: 1.5 },
    });
    assert.equal(unrelatedFeed.status, 201);
    const unrelatedFeedCmdId = unrelatedFeed.json.data.command.commandId;

    const unrelatedWc = await apiRequest('/api/water-change/start', {
      method: 'POST',
      cookie: otherUser.cookie,
      body: { deviceId: 'RBK-OTHER', percentage: 10, safetyConfirmed: true },
    });
    assert.equal(unrelatedWc.status, 201);

    const originalDeviceUpdateOne = Device.updateOne.bind(Device);
    try {
      // Case 1: Failure after createCommand while command is still PENDING
      Device.updateOne = async (filter, update, options) => {
        if (
          update &&
          update.$set &&
          update.$set['waterTanks.waterChangeStatus'] === COMMAND_STATUSES.PENDING
        ) {
          throw new Error('Simulated Device.updateOne failure while PENDING');
        }
        return originalDeviceUpdateOne(filter, update, options);
      };

      const failPending = await apiRequest('/api/water-change/start', {
        method: 'POST',
        cookie,
        body: { deviceId: 'RBK-01', percentage: 20, safetyConfirmed: true },
      });
      assert.equal(failPending.status, 500);

      assert.equal(
        await Command.countDocuments({
          deviceId: 'RBK-01',
          command: COMMAND_TYPES.WATER_CHANGE,
        }),
        0
      );
      assert.equal(
        await WaterChangeRecord.countDocuments({ deviceId: 'RBK-01' }),
        0
      );

      const pollAfterPendingRollback = await apiRequest('/api/device/RBK-01/commands', {
        headers: { 'x-device-token': deviceToken },
      });
      assert.equal(pollAfterPendingRollback.status, 200);
      assert.equal(pollAfterPendingRollback.json.data.commands.length, 1);
      assert.equal(
        pollAfterPendingRollback.json.data.commands[0].commandId,
        unrelatedFeedCmdId
      );

      // Case 2: Failure after the command transitioned to RUNNING before Device.updateOne finished
      Device.updateOne = async (filter, update, options) => {
        if (
          update &&
          update.$set &&
          update.$set['waterTanks.waterChangeStatus'] === COMMAND_STATUSES.PENDING
        ) {
          await Command.findOneAndUpdate(
            {
              deviceId: 'RBK-01',
              command: COMMAND_TYPES.WATER_CHANGE,
              status: COMMAND_STATUSES.PENDING,
            },
            {
              $set: {
                status: COMMAND_STATUSES.RUNNING,
                acknowledgedAt: new Date(),
              },
            }
          );
          throw new Error('Simulated Device.updateOne failure after RUNNING ack');
        }
        return originalDeviceUpdateOne(filter, update, options);
      };

      const failRunning = await apiRequest('/api/water-change/start', {
        method: 'POST',
        cookie,
        body: { deviceId: 'RBK-01', percentage: 20, safetyConfirmed: true },
      });
      assert.equal(failRunning.status, 500);
    } finally {
      Device.updateOne = originalDeviceUpdateOne;
    }

    // Record & RUNNING command must be preserved (NOT falsely marked STOPPED/FAILED before ack), and targeted STOP queued
    const activeRec = await WaterChangeRecord.findOne({ deviceId: 'RBK-01' });
    assert.ok(activeRec);
    assert.equal(activeRec.status, COMMAND_STATUSES.PENDING);

    const runningCmd = await Command.findOne({
      deviceId: 'RBK-01',
      command: COMMAND_TYPES.WATER_CHANGE,
    });
    assert.ok(runningCmd);
    assert.equal(runningCmd.status, COMMAND_STATUSES.RUNNING);
    assert.equal(activeRec.commandId, runningCmd.commandId);

    // Active lock remains intact -> concurrent start rejected with 409 CONFLICT
    const blockedRetry = await apiRequest('/api/water-change/start', {
      method: 'POST',
      cookie,
      body: { deviceId: 'RBK-01', percentage: 10, safetyConfirmed: true },
    });
    assert.equal(blockedRetry.status, 409);

    // Polling returns targeted STOP first; acking STOP transitions RUNNING command & record to STOPPED cleanly
    const pollRunningRollback = await apiRequest('/api/device/RBK-01/commands', {
      headers: { 'x-device-token': deviceToken },
    });
    assert.equal(pollRunningRollback.status, 200);
    const stopCmd = pollRunningRollback.json.data.commands.find(
      (c) => c.command === COMMAND_TYPES.STOP
    );
    assert.ok(stopCmd);
    assert.equal(stopCmd.payload.targetCommandId, runningCmd.commandId);

    const ackRollbackStop = await apiRequest('/api/device/commands/ack', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: { deviceId: 'RBK-01', commandId: stopCmd.commandId, status: 'COMPLETED' },
    });
    assert.equal(ackRollbackStop.status, 200);

    const [stoppedCmd, stoppedRec] = await Promise.all([
      Command.findOne({ commandId: runningCmd.commandId }),
      WaterChangeRecord.findById(activeRec._id),
    ]);
    assert.equal(stoppedCmd.status, COMMAND_STATUSES.STOPPED);
    assert.equal(stoppedRec.status, COMMAND_STATUSES.STOPPED);

    // Verify unrelated records & Device metadata fields remain intact
    const unrelatedFeedDoc = await Command.findOne({ commandId: unrelatedFeedCmdId });
    const otherWcDoc = await WaterChangeRecord.findById(
      unrelatedWc.json.data.waterChange._id
    );
    assert.equal(unrelatedFeedDoc.status, COMMAND_STATUSES.PENDING);
    assert.equal(otherWcDoc.status, COMMAND_STATUSES.PENDING);

    // Case 4: Normal successful start works & preserves unrelated Device fields
    const normalStart = await apiRequest('/api/water-change/start', {
      method: 'POST',
      cookie,
      body: { deviceId: 'RBK-01', percentage: 10, safetyConfirmed: true },
    });
    assert.equal(normalStart.status, 201);
    const rbkDev = await Device.findOne({ deviceId: 'RBK-01' });
    assert.equal(rbkDev.name, 'Rollback Primary Tank');
    assert.equal(rbkDev.capacityLiters, 120);
    assert.equal(rbkDev.waterTanks.waterChangeStatus, COMMAND_STATUSES.PENDING);
  });

  it('Phase 2 Step 6 E2E: mockDevice.js executes telemetry, FEED, WATER_CHANGE, STOP, and reboot recovery over real HTTP API', async () => {
    const { cookie } = await registerAndLogin('mock-e2e@example.com');
    const { deviceToken } = await createTestDevice(cookie, {
      deviceId: 'MOCK-E2E-01',
      capacityLiters: 100,
      minSafeLevelPercent: 50,
    });

    const sim = createMockDeviceSimulator({
      apiBaseUrl: `${baseUrl}/api`,
      deviceId: 'MOCK-E2E-01',
      deviceToken,
      enableDrift: false,
      sensorIntervalMs: 60000,
      commandPollIntervalMs: 60000,
      scheduleSyncIntervalMs: 60000,
      waterChangeTickMs: 25,
      feedDurationMs: 100,
      logger: { info: () => {}, warn: () => {}, error: () => {} },
    });

    try {
      await sim.start();

      // Verify telemetry recorded via real HTTP POST /api/sensors
      const latest = await apiRequest('/api/sensors/latest?deviceId=MOCK-E2E-01', { cookie });
      assert.equal(latest.status, 200);
      assert.equal(latest.json.data.connectionStatus, 'ONLINE');
      assert.equal(latest.json.data.reading.temperature, 26.2);

      async function waitUntil(checkFn, timeoutMs = 3000) {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
          if (await checkFn()) return;
          await new Promise((r) => setTimeout(r, 25));
        }
        throw new Error(`Condition not met within ${timeoutMs}ms`);
      }

      // Manual FEED command executed end-to-end
      const feedRes = await apiRequest('/api/device/feed', {
        method: 'POST',
        cookie,
        body: { deviceId: 'MOCK-E2E-01', portionSize: 1.5 },
      });
      assert.equal(feedRes.status, 201);
      const feedCmdId = feedRes.json.data.command.commandId;
      await sim._internals.pollCommands();
      await waitUntil(async () => {
        const doc = await Command.findOne({ commandId: feedCmdId });
        return doc && doc.status === COMMAND_STATUSES.COMPLETED;
      });
      const feedCmdDoc = await Command.findOne({ commandId: feedCmdId });
      assert.equal(feedCmdDoc.status, COMMAND_STATUSES.COMPLETED);

      // Full WATER_CHANGE executed end-to-end over HTTP
      const wcRes = await apiRequest('/api/water-change/start', {
        method: 'POST',
        cookie,
        body: { deviceId: 'MOCK-E2E-01', percentage: 10, safetyConfirmed: true },
      });
      assert.equal(wcRes.status, 201);
      const wcCmdId = wcRes.json.data.command.commandId;
      const wcRecId = wcRes.json.data.waterChange._id;
      await sim._internals.pollCommands();
      await waitUntil(async () => {
        const doc = await Command.findOne({ commandId: wcCmdId });
        return doc && doc.status === COMMAND_STATUSES.COMPLETED;
      });
      const [wcCmdDoc, wcRecDoc] = await Promise.all([
        Command.findOne({ commandId: wcCmdId }),
        WaterChangeRecord.findById(wcRecId),
      ]);
      assert.equal(wcCmdDoc.status, COMMAND_STATUSES.COMPLETED);
      assert.equal(wcRecDoc.status, COMMAND_STATUSES.COMPLETED);
      assert.equal(wcRecDoc.progressPercent, 100);

      // Start second WATER_CHANGE, wait for RUNNING, interrupt mid-run via simulateReboot()
      const wc2Res = await apiRequest('/api/water-change/start', {
        method: 'POST',
        cookie,
        body: { deviceId: 'MOCK-E2E-01', percentage: 10, safetyConfirmed: true },
      });
      const wc2CmdId = wc2Res.json.data.command.commandId;
      const wc2RecId = wc2Res.json.data.waterChange._id;
      await sim._internals.pollCommands();
      await waitUntil(async () => {
        const doc = await Command.findOne({ commandId: wc2CmdId });
        return doc && doc.status === COMMAND_STATUSES.RUNNING;
      });

      await sim.simulateReboot();
      const [wc2CmdAfterReboot, wc2RecAfterReboot] = await Promise.all([
        Command.findOne({ commandId: wc2CmdId }),
        WaterChangeRecord.findById(wc2RecId),
      ]);
      assert.equal(wc2CmdAfterReboot.status, COMMAND_STATUSES.FAILED);
      assert.equal(wc2RecAfterReboot.status, COMMAND_STATUSES.FAILED);

      // Start third WATER_CHANGE, wait for RUNNING, & interrupt via STOP command
      const wc3Res = await apiRequest('/api/water-change/start', {
        method: 'POST',
        cookie,
        body: { deviceId: 'MOCK-E2E-01', percentage: 10, safetyConfirmed: true },
      });
      const wc3CmdId = wc3Res.json.data.command.commandId;
      const wc3RecId = wc3Res.json.data.waterChange._id;
      await sim._internals.pollCommands();
      await waitUntil(async () => {
        const doc = await Command.findOne({ commandId: wc3CmdId });
        return doc && doc.status === COMMAND_STATUSES.RUNNING;
      });

      await apiRequest('/api/water-change/stop', {
        method: 'POST',
        cookie,
        body: { deviceId: 'MOCK-E2E-01' },
      });
      await sim._internals.pollCommands();
      await waitUntil(async () => {
        const doc = await Command.findOne({ commandId: wc3CmdId });
        return doc && doc.status === COMMAND_STATUSES.STOPPED;
      });
      const [wc3CmdStopped, wc3RecStopped] = await Promise.all([
        Command.findOne({ commandId: wc3CmdId }),
        WaterChangeRecord.findById(wc3RecId),
      ]);
      assert.equal(wc3CmdStopped.status, COMMAND_STATUSES.STOPPED);
      assert.equal(wc3RecStopped.status, COMMAND_STATUSES.STOPPED);
    } finally {
      const endState = await sim.stop();
      assert.equal(endState.activeTimerCount, 0);
    }
  });

  it('Phase 2 Step 7: validates TRUST_PROXY parsing, enforces proxy isolation on rate limits, and exposes CORS rate-limit headers', async () => {
    // 1. Validate parseTrustProxySetting strict parsing
    assert.equal(parseTrustProxySetting(undefined), false);
    assert.equal(parseTrustProxySetting('false'), false);
    assert.equal(parseTrustProxySetting('true'), true);
    assert.equal(parseTrustProxySetting('0'), false);
    assert.equal(parseTrustProxySetting('1'), 1);
    assert.equal(parseTrustProxySetting('loopback'), 'loopback');
    assert.equal(parseTrustProxySetting('127.0.0.1'), '127.0.0.1');
    assert.deepEqual(parseTrustProxySetting('10.0.0.0/8, 192.168.0.0/16'), [
      '10.0.0.0/8',
      '192.168.0.0/16',
    ]);
    assert.throws(() => parseTrustProxySetting('invalid_proxy_value'), /Invalid TRUST_PROXY/);
    assert.throws(() => parseTrustProxySetting('-1'), /Invalid TRUST_PROXY/);
    assert.throws(() => parseTrustProxySetting('999.999.999.999'), /Invalid TRUST_PROXY/);

    const savedMax = process.env.AUTH_RATE_LIMIT_MAX;
    const savedTrustProxy = process.env.TRUST_PROXY;
    try {
      process.env.AUTH_RATE_LIMIT_MAX = '2';

      // 2. TRUST_PROXY=false ignores spoofed X-Forwarded-For headers (all requests share socket IP bucket)
      applyTrustProxy(app, 'false');
      authRateLimiter.reset();

      const spoof1 = await apiRequest('/api/auth/login', {
        method: 'POST',
        headers: { 'X-Forwarded-For': '203.0.113.10' },
        body: { email: 'missing@example.com', password: 'wrong' },
      });
      const spoof2 = await apiRequest('/api/auth/login', {
        method: 'POST',
        headers: { 'X-Forwarded-For': '203.0.113.11' },
        body: { email: 'missing@example.com', password: 'wrong' },
      });
      const spoof3 = await apiRequest('/api/auth/login', {
        method: 'POST',
        headers: {
          'X-Forwarded-For': '203.0.113.12',
          Origin: 'http://localhost:5173',
        },
        body: { email: 'missing@example.com', password: 'wrong' },
      });
      assert.equal(spoof1.status, 401);
      assert.equal(spoof2.status, 401);
      assert.equal(spoof3.status, 429);

      // Verify CORS exposes Retry-After and X-RateLimit-* headers
      const exposed = String(
        spoof3.headers.get('access-control-expose-headers') || ''
      ).toLowerCase();
      assert.ok(exposed.includes('retry-after'));
      assert.ok(exposed.includes('x-ratelimit-limit'));
      assert.ok(exposed.includes('x-ratelimit-remaining'));
      assert.ok(exposed.includes('x-ratelimit-reset'));
      assert.ok(spoof3.headers.get('retry-after'));

      // 3. TRUST_PROXY=1 isolates rate-limit buckets by forwarded client IP
      applyTrustProxy(app, '1');
      authRateLimiter.reset();

      const clientA1 = await apiRequest('/api/auth/login', {
        method: 'POST',
        headers: { 'X-Forwarded-For': '198.51.100.1' },
        body: { email: 'missing@example.com', password: 'wrong' },
      });
      const clientA2 = await apiRequest('/api/auth/login', {
        method: 'POST',
        headers: { 'X-Forwarded-For': '198.51.100.1' },
        body: { email: 'missing@example.com', password: 'wrong' },
      });
      const clientA3 = await apiRequest('/api/auth/login', {
        method: 'POST',
        headers: { 'X-Forwarded-For': '198.51.100.1' },
        body: { email: 'missing@example.com', password: 'wrong' },
      });
      const clientB1 = await apiRequest('/api/auth/login', {
        method: 'POST',
        headers: { 'X-Forwarded-For': '198.51.100.2' },
        body: { email: 'missing@example.com', password: 'wrong' },
      });
      assert.equal(clientA1.status, 401);
      assert.equal(clientA2.status, 401);
      assert.equal(clientA3.status, 429);
      assert.equal(clientB1.status, 401);
    } finally {
      applyTrustProxy(app, savedTrustProxy);
      if (savedMax === undefined) delete process.env.AUTH_RATE_LIMIT_MAX;
      else process.env.AUTH_RATE_LIMIT_MAX = savedMax;
    }
  });

  it('Phase 2 Step 8 Group 1: covers auth lifecycle, profile updates, health check, 404, and malformed JSON', async () => {
    process.env.AUTH_RATE_LIMIT_MAX = '50';

    // Invalid register inputs
    const missingReg = await apiRequest('/api/auth/register', {
      method: 'POST',
      body: { fullName: 'Only Name' },
    });
    assert.equal(missingReg.status, 400);

    const shortPwdReg = await apiRequest('/api/auth/register', {
      method: 'POST',
      body: { fullName: 'Short Pass', email: 'short@example.com', password: '123' },
    });
    assert.equal(shortPwdReg.status, 400);

    const badEmailReg = await apiRequest('/api/auth/register', {
      method: 'POST',
      body: { fullName: 'Bad Email', email: 'not-an-email', password: 'Password123!' },
    });
    assert.equal(badEmailReg.status, 400);

    // Valid register + duplicate email 409
    const regUser = await registerAndLogin('group1@example.com', 'Group One');
    const dupEmail = await apiRequest('/api/auth/register', {
      method: 'POST',
      body: { fullName: 'Dup', email: 'GROUP1@example.com', password: 'Password123!' },
    });
    assert.equal(dupEmail.status, 409);
    assert.equal(dupEmail.json.error.code, ERROR_CODES.CONFLICT);

    // Login happy path + bad password + missing fields
    const badLogin = await apiRequest('/api/auth/login', {
      method: 'POST',
      body: { email: 'group1@example.com', password: 'WrongPassword!' },
    });
    assert.equal(badLogin.status, 401);

    const missingLogin = await apiRequest('/api/auth/login', {
      method: 'POST',
      body: { email: 'group1@example.com' },
    });
    assert.equal(missingLogin.status, 400);

    const goodLogin = await apiRequest('/api/auth/login', {
      method: 'POST',
      body: { email: 'group1@example.com', password: 'Password123!' },
    });
    assert.equal(goodLogin.status, 200);
    const loginCookie = extractTokenCookie(goodLogin).header;

    // GET /api/auth/me with valid, tampered, missing, and deleted user
    const meOk = await apiRequest('/api/auth/me', { cookie: loginCookie });
    assert.equal(meOk.status, 200);
    assert.equal(meOk.json.data.user.email, 'group1@example.com');
    assert.equal(meOk.json.data.user.passwordHash, undefined);

    const meUnauth = await apiRequest('/api/auth/me');
    assert.equal(meUnauth.status, 401);

    const meTampered = await apiRequest('/api/auth/me', { cookie: 'token=invalid.jwt.value' });
    assert.equal(meTampered.status, 401);

    // PUT /api/auth/me validation & updates (disallowed email/role ignored)
    const badName = await apiRequest('/api/auth/me', {
      method: 'PUT',
      cookie: loginCookie,
      body: { fullName: 'A' },
    });
    assert.equal(badName.status, 400);

    const updateMeOk = await apiRequest('/api/auth/me', {
      method: 'PUT',
      cookie: loginCookie,
      body: {
        fullName: 'Updated Name',
        email: 'hacker@example.com',
        role: 'admin',
        notificationPreferences: { feedingAlerts: true, temperatureAlerts: false },
      },
    });
    assert.equal(updateMeOk.status, 200);
    assert.equal(updateMeOk.json.data.user.fullName, 'Updated Name');
    assert.equal(updateMeOk.json.data.user.email, 'group1@example.com');
    assert.equal(updateMeOk.json.data.user.role, 'owner');
    assert.equal(updateMeOk.json.data.user.notificationPreferences.feedingAlerts, true);
    assert.equal(updateMeOk.json.data.user.notificationPreferences.temperatureAlerts, false);

    // POST /api/auth/logout clears cookie
    const logoutRes = await apiRequest('/api/auth/logout', {
      method: 'POST',
      cookie: loginCookie,
    });
    assert.equal(logoutRes.status, 200);
    const logoutSetCookie = logoutRes.headers.get('set-cookie') || '';
    assert.ok(logoutSetCookie.includes('token=;'));

    // Deleted user JWT rejected
    await User.deleteOne({ email: 'group1@example.com' });
    const meDeleted = await apiRequest('/api/auth/me', { cookie: loginCookie });
    assert.equal(meDeleted.status, 401);

    // Health, unknown route 404, malformed JSON 400
    const health = await apiRequest('/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.json.data.moduleSystem, 'commonjs');

    const notFound = await apiRequest('/api/does-not-exist');
    assert.equal(notFound.status, 404);
    assert.equal(notFound.json.error.code, ERROR_CODES.NOT_FOUND);

    const malformedJson = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"email": "broken',
    });
    assert.equal(malformedJson.status, 400);
    const malformedBody = await malformedJson.json();
    assert.equal(malformedBody.error.code, ERROR_CODES.VALIDATION_ERROR);
  });

  it('Phase 2 Step 8 Group 2: covers device listing, updates, validation guards, token rotation, and deviceAuth', async () => {
    const userA = await registerAndLogin('dev-a@example.com');
    const userB = await registerAndLogin('dev-b@example.com');

    // Validation guard: non-string or blank deviceId on POST /api/devices returns 400 (never 500)
    for (const badId of [12345, { id: 'X' }, '   ', '']) {
      const badCreate = await apiRequest('/api/devices', {
        method: 'POST',
        cookie: userA.cookie,
        body: { deviceId: badId, name: 'Bad ID Tank', capacityLiters: 50 },
      });
      assert.equal(badCreate.status, 400);
      assert.equal(badCreate.json.error.code, ERROR_CODES.VALIDATION_ERROR);
    }

    const devA = await createTestDevice(userA.cookie, { deviceId: 'DEV-A1', name: 'Tank Alpha' });
    await createTestDevice(userB.cookie, { deviceId: 'DEV-B1', name: 'Tank Beta' });

    // GET /api/devices returns only owned devices and omits sensitive fields
    const listA = await apiRequest('/api/devices', { cookie: userA.cookie });
    assert.equal(listA.status, 200);
    assert.equal(listA.json.data.devices.length, 1);
    assert.equal(listA.json.data.devices[0].deviceId, 'DEV-A1');
    assert.equal(listA.json.data.devices[0].deviceTokenHash, undefined);
    assert.equal(listA.json.data.devices[0].alertState, undefined);
    assert.equal(listA.json.data.devices[0].offlineAlertSent, undefined);

    // GET /api/devices/:id ownership & 404
    const getOwn = await apiRequest('/api/devices/DEV-A1', { cookie: userA.cookie });
    assert.equal(getOwn.status, 200);
    const getOther = await apiRequest('/api/devices/DEV-A1', { cookie: userB.cookie });
    assert.equal(getOther.status, 403);
    const getMissing = await apiRequest('/api/devices/NO-DEV', { cookie: userA.cookie });
    assert.equal(getMissing.status, 404);

    // PUT /api/devices/:id updates + validation guard on empty controllerModel / name / bounds
    const emptyModel = await apiRequest('/api/devices/DEV-A1', {
      method: 'PUT',
      cookie: userA.cookie,
      body: { controllerModel: '   ' },
    });
    assert.equal(emptyModel.status, 400);
    assert.equal(emptyModel.json.error.code, ERROR_CODES.VALIDATION_ERROR);

    const emptyName = await apiRequest('/api/devices/DEV-A1', {
      method: 'PUT',
      cookie: userA.cookie,
      body: { name: '' },
    });
    assert.equal(emptyName.status, 400);

    const validUpdate = await apiRequest('/api/devices/DEV-A1', {
      method: 'PUT',
      cookie: userA.cookie,
      body: {
        name: 'Tank Alpha Renamed',
        capacityLiters: 150,
        minSafeLevelPercent: 45,
        controllerModel: 'ESP32-S3',
      },
    });
    assert.equal(validUpdate.status, 200);
    assert.equal(validUpdate.json.data.device.name, 'Tank Alpha Renamed');
    assert.equal(validUpdate.json.data.device.capacityLiters, 150);
    assert.equal(validUpdate.json.data.device.minSafeLevelPercent, 45);
    assert.equal(validUpdate.json.data.device.controllerModel, 'ESP32-S3');

    // deviceAuth edge checks
    const missingToken = await apiRequest('/api/sensors', {
      method: 'POST',
      body: { deviceId: 'DEV-A1', temperature: 26, waterLevel: 80 },
    });
    assert.equal(missingToken.status, 401);
    assert.equal(missingToken.json.error.code, ERROR_CODES.DEVICE_UNAUTHORIZED);

    const wrongToken = await apiRequest('/api/sensors', {
      method: 'POST',
      headers: { 'x-device-token': 'totally-wrong-token' },
      body: { deviceId: 'DEV-A1', temperature: 26, waterLevel: 80 },
    });
    assert.equal(wrongToken.status, 401);

    const missingDevId = await apiRequest('/api/sensors', {
      method: 'POST',
      headers: { 'x-device-token': devA.deviceToken },
      body: { temperature: 26, waterLevel: 80 },
    });
    assert.equal(missingDevId.status, 400);

    const { deviceAuth } = require('../middleware/deviceAuthMiddleware');
    const crossDeviceGet = await apiRequest('/api/device/DEV-B1/commands', {
      headers: { 'x-device-token': devA.deviceToken },
    });
    assert.equal(crossDeviceGet.status, 401);

    let middlewareErr = null;
    await deviceAuth(
      {
        params: { id: 'DEV-A1' },
        body: { deviceId: 'DEV-B1' },
        get: (h) => (h.toLowerCase() === 'x-device-token' ? devA.deviceToken : undefined),
      },
      {},
      (err) => {
        middlewareErr = err;
      }
    );
    assert.ok(middlewareErr);
    assert.equal(middlewareErr.statusCode, 403);
    assert.equal(middlewareErr.code, ERROR_CODES.FORBIDDEN);

    // Token rotation invalidates old token and activates new token
    const forbiddenRotate = await apiRequest('/api/devices/DEV-A1/rotate-token', {
      method: 'POST',
      cookie: userB.cookie,
    });
    assert.equal(forbiddenRotate.status, 403);

    const rotateRes = await apiRequest('/api/devices/DEV-A1/rotate-token', {
      method: 'POST',
      cookie: userA.cookie,
    });
    assert.equal(rotateRes.status, 200);
    const rotatedToken = rotateRes.json.data.provisionedToken;
    assert.ok(rotatedToken && rotatedToken !== devA.deviceToken);

    const oldTokenRejected = await apiRequest('/api/sensors', {
      method: 'POST',
      headers: { 'x-device-token': devA.deviceToken },
      body: { deviceId: 'DEV-A1', temperature: 26, waterLevel: 85 },
    });
    assert.equal(oldTokenRejected.status, 401);

    const newTokenAccepted = await apiRequest('/api/sensors', {
      method: 'POST',
      headers: { 'x-device-token': rotatedToken },
      body: { deviceId: 'DEV-A1', temperature: 26, waterLevel: 85 },
    });
    assert.equal(newTokenAccepted.status, 201);
  });

  it('Phase 2 Step 8 Group 3: covers empty sensor latest state, turbidity calibration, input validation, and history ranges', async () => {
    const { cookie } = await registerAndLogin('sensor-hist@example.com');
    const { deviceToken } = await createTestDevice(cookie, { deviceId: 'SEN-01' });

    // Empty reading before first telemetry
    const emptyLatest = await apiRequest('/api/sensors/latest?deviceId=SEN-01', { cookie });
    assert.equal(emptyLatest.status, 200);
    assert.equal(emptyLatest.json.data.connectionStatus, 'OFFLINE');
    assert.equal(emptyLatest.json.data.reading, null);

    // Invalid timestamp & negative turbidityRaw
    const badTs = await apiRequest('/api/sensors', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: { deviceId: 'SEN-01', temperature: 26, waterLevel: 80, timestamp: 'not-a-date' },
    });
    assert.equal(badTs.status, 400);

    const negTurb = await apiRequest('/api/sensors', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: {
        deviceId: 'SEN-01',
        temperature: 26,
        waterLevel: 80,
        turbidityConnected: true,
        turbidityRaw: -10,
      },
    });
    assert.equal(negTurb.status, 400);

    // Calibrated waterClarity calculation
    const savedMode = process.env.TURBIDITY_CALIBRATION_MODE;
    const savedMin = process.env.TURBIDITY_ADC_MIN;
    const savedMax = process.env.TURBIDITY_ADC_MAX;
    try {
      process.env.TURBIDITY_CALIBRATION_MODE = 'calibrated';
      process.env.TURBIDITY_ADC_MIN = '100';
      process.env.TURBIDITY_ADC_MAX = '900';

      const calRes = await apiRequest('/api/sensors', {
        method: 'POST',
        headers: { 'x-device-token': deviceToken },
        body: {
          deviceId: 'SEN-01',
          temperature: 26,
          waterLevel: 80,
          turbidityConnected: true,
          turbidityRaw: 500,
          timestamp: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
        },
      });
      assert.equal(calRes.status, 201);
      assert.equal(calRes.json.data.reading.waterClarity, 50);

      // Clamped high ADC reading (10 days ago -> included in 30d, excluded from 1h/24h/7d)
      const oldRes = await apiRequest('/api/sensors', {
        method: 'POST',
        headers: { 'x-device-token': deviceToken },
        body: {
          deviceId: 'SEN-01',
          temperature: 24,
          waterLevel: 90,
          turbidityConnected: true,
          turbidityRaw: 1200,
          timestamp: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString(),
        },
      });
      assert.equal(oldRes.status, 201);
      assert.equal(oldRes.json.data.reading.waterClarity, 100);

      const h1 = await apiRequest('/api/sensors/history?deviceId=SEN-01&range=1h', { cookie });
      const h24 = await apiRequest('/api/sensors/history?deviceId=SEN-01&range=24h', { cookie });
      const h7 = await apiRequest('/api/sensors/history?deviceId=SEN-01&range=7d', { cookie });
      const h30 = await apiRequest('/api/sensors/history?deviceId=SEN-01&range=30d', { cookie });
      assert.equal(h1.json.data.summary.count, 1);
      assert.equal(h24.json.data.summary.count, 1);
      assert.equal(h7.json.data.summary.count, 1);
      assert.equal(h30.json.data.summary.count, 2);
      assert.equal(h30.json.data.summary.avgWaterClarity, 75);
    } finally {
      if (savedMode === undefined) delete process.env.TURBIDITY_CALIBRATION_MODE;
      else process.env.TURBIDITY_CALIBRATION_MODE = savedMode;
      if (savedMin === undefined) delete process.env.TURBIDITY_ADC_MIN;
      else process.env.TURBIDITY_ADC_MIN = savedMin;
      if (savedMax === undefined) delete process.env.TURBIDITY_ADC_MAX;
      else process.env.TURBIDITY_ADC_MAX = savedMax;
    }
  });

  it('Phase 2 Step 8 Group 4: covers feeding schedule CRUD, ESP32 sync, manual feed bounds, and limit clamping', async () => {
    const owner = await registerAndLogin('feed-crud@example.com');
    const other = await registerAndLogin('feed-other@example.com');
    const { deviceToken } = await createTestDevice(owner.cookie, { deviceId: 'FD-01' });

    // Schedule creation validation
    const badSched = await apiRequest('/api/feeding/schedule', {
      method: 'POST',
      cookie: owner.cookie,
      body: { deviceId: 'FD-01', time: '25:99' },
    });
    assert.equal(badSched.status, 400);

    const sEnabled = await apiRequest('/api/feeding/schedule', {
      method: 'POST',
      cookie: owner.cookie,
      body: {
        deviceId: 'FD-01',
        label: 'Morning',
        time: '08:00',
        daysOfWeek: ['Mon', 'Wed', 'Fri'],
        portionSize: 2.0,
        rotations: 2,
        enabled: true,
      },
    });
    assert.equal(sEnabled.status, 201);
    const schedId = sEnabled.json.data.schedule._id;

    await apiRequest('/api/feeding/schedule', {
      method: 'POST',
      cookie: owner.cookie,
      body: {
        deviceId: 'FD-01',
        label: 'Paused Evening',
        time: '19:00',
        enabled: false,
      },
    });

    const listRes = await apiRequest('/api/feeding/schedules?deviceId=FD-01', {
      cookie: owner.cookie,
    });
    assert.equal(listRes.status, 200);
    assert.equal(listRes.json.data.schedules.length, 2);
    assert.ok(listRes.json.data.nextFeeding);

    // Update + ownership + 404
    const updateOther = await apiRequest(`/api/feeding/schedule/${schedId}`, {
      method: 'PUT',
      cookie: other.cookie,
      body: { portionSize: 3.0 },
    });
    assert.equal(updateOther.status, 403);

    const updateMissing = await apiRequest(
      `/api/feeding/schedule/${new mongoose.Types.ObjectId().toString()}`,
      { method: 'PUT', cookie: owner.cookie, body: { portionSize: 3.0 } }
    );
    assert.equal(updateMissing.status, 404);

    // Sync to ESP32 marks enabled schedules SYNCED and excludes disabled ones
    const syncRes = await apiRequest('/api/device/FD-01/schedules', {
      headers: { 'x-device-token': deviceToken },
    });
    assert.equal(syncRes.status, 200);
    assert.equal(syncRes.json.data.schedules.length, 1);
    assert.equal(syncRes.json.data.schedules[0].label, 'Morning');

    const syncedDoc = await FeedingSchedule.findById(schedId);
    assert.equal(syncedDoc.syncStatus, 'SYNCED');
    assert.ok(syncedDoc.lastSyncedAt);

    // Updating resets syncStatus back to PENDING_SYNC
    const updateOk = await apiRequest(`/api/feeding/schedule/${schedId}`, {
      method: 'PUT',
      cookie: owner.cookie,
      body: { portionSize: 2.5 },
    });
    assert.equal(updateOk.status, 200);
    assert.equal(updateOk.json.data.schedule.syncStatus, 'PENDING_SYNC');

    // Manual feed validation bounds + ack FAILED/COMPLETED alerts
    const badFeed = await apiRequest('/api/device/feed', {
      method: 'POST',
      cookie: owner.cookie,
      body: { deviceId: 'FD-01', portionSize: 60 },
    });
    assert.equal(badFeed.status, 400);

    const feed1 = await apiRequest('/api/device/feed', {
      method: 'POST',
      cookie: owner.cookie,
      body: { deviceId: 'FD-01', portionSize: 1.5 },
    });
    assert.equal(feed1.status, 201);
    assert.equal(feed1.json.data.command.command, COMMAND_TYPES.FEED);
    await apiRequest('/api/device/commands/ack', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: {
        deviceId: 'FD-01',
        commandId: feed1.json.data.command.commandId,
        status: 'FAILED',
        failureReason: 'Servo jam',
      },
    });

    const feed2 = await apiRequest('/api/device/feed', {
      method: 'POST',
      cookie: owner.cookie,
      body: { deviceId: 'FD-01', portionSize: 1.5 },
    });
    await apiRequest('/api/device/commands/ack', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: {
        deviceId: 'FD-01',
        commandId: feed2.json.data.command.commandId,
        status: 'COMPLETED',
      },
    });

    // Limit clamping guard: ?limit=-5 clamps cleanly to 1 record
    const clampedFeedHist = await apiRequest('/api/feeding/history?deviceId=FD-01&limit=-5', {
      cookie: owner.cookie,
    });
    assert.equal(clampedFeedHist.status, 200);
    assert.equal(clampedFeedHist.json.data.records.length, 1);

    // Delete schedule + 403/404
    const delOther = await apiRequest(`/api/feeding/schedule/${schedId}`, {
      method: 'DELETE',
      cookie: other.cookie,
    });
    assert.equal(delOther.status, 403);
    const delOk = await apiRequest(`/api/feeding/schedule/${schedId}`, {
      method: 'DELETE',
      cookie: owner.cookie,
    });
    assert.equal(delOk.status, 200);
  });

  it('Phase 2 Step 8 Group 5, 6 & 7: covers water history/interlocks, notification read & preference suppression, and unified activity filtering', async () => {
    const owner = await registerAndLogin('full-suite@example.com');
    const other = await registerAndLogin('other-suite@example.com');
    const { deviceToken } = await createTestDevice(owner.cookie, {
      deviceId: 'SUITE-01',
      capacityLiters: 100,
      minSafeLevelPercent: 50,
      minTempThreshold: 24,
      maxTempThreshold: 28,
    });

    // Water-change fails without sensor reading
    const wcNoSensor = await apiRequest('/api/water-change/start', {
      method: 'POST',
      cookie: owner.cookie,
      body: { deviceId: 'SUITE-01', percentage: 10, safetyConfirmed: true },
    });
    assert.equal(wcNoSensor.status, 400);

    // Send baseline healthy telemetry
    await apiRequest('/api/sensors', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: { deviceId: 'SUITE-01', temperature: 26, waterLevel: 90 },
    });

    // Invalid waterChangeStatus rejected with 400
    const badWcStatus = await apiRequest('/api/water-change/status', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: { deviceId: 'SUITE-01', waterChangeStatus: 'BOGUS_STATE' },
    });
    assert.equal(badWcStatus.status, 400);

    // Start 2 water changes sequentially (with MAX_PUMP_RUNTIME_SEC check): 1st FAILED, 2nd COMPLETED
    const prevPumpSec = process.env.MAX_PUMP_RUNTIME_SEC;
    let wc1CmdId;
    let wc2CmdId;
    try {
      process.env.MAX_PUMP_RUNTIME_SEC = '180';
      const wc1 = await apiRequest('/api/water-change/start', {
        method: 'POST',
        cookie: owner.cookie,
        body: { deviceId: 'SUITE-01', percentage: 10, safetyConfirmed: true },
      });
      assert.equal(wc1.status, 201);
      wc1CmdId = wc1.json.data.command.commandId;
      const wc1CmdDoc = await Command.findOne({ commandId: wc1CmdId });
      assert.equal(wc1CmdDoc.payload.maxPumpRuntimeSec, 180);
    } finally {
      if (prevPumpSec === undefined) delete process.env.MAX_PUMP_RUNTIME_SEC;
      else process.env.MAX_PUMP_RUNTIME_SEC = prevPumpSec;
    }

    // Report FAILED twice -> emits only 1 CRITICAL WATER_CHANGE alert
    await apiRequest('/api/water-change/status', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: {
        deviceId: 'SUITE-01',
        commandId: wc1CmdId,
        waterChangeStatus: 'FAILED',
        currentStep: 'FAILED',
        failureReason: 'Float fault',
      },
    });
    await apiRequest('/api/water-change/status', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: {
        deviceId: 'SUITE-01',
        commandId: wc1CmdId,
        waterChangeStatus: 'FAILED',
        currentStep: 'FAILED',
      },
    });
    assert.equal(
      await Notification.countDocuments({
        deviceId: 'SUITE-01',
        category: 'WATER_CHANGE',
      }),
      1
    );

    const wc2 = await apiRequest('/api/water-change/start', {
      method: 'POST',
      cookie: owner.cookie,
      body: { deviceId: 'SUITE-01', percentage: 20, safetyConfirmed: true },
    });
    wc2CmdId = wc2.json.data.command.commandId;
    await apiRequest('/api/device/commands/ack', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: { deviceId: 'SUITE-01', commandId: wc2CmdId, status: 'COMPLETED' },
    });

    // GET /api/water-change/history + limit=0 clamp guard
    const wcHistAll = await apiRequest('/api/water-change/history?deviceId=SUITE-01', {
      cookie: owner.cookie,
    });
    assert.equal(wcHistAll.status, 200);
    assert.equal(wcHistAll.json.data.records.length, 2);

    const wcHistClamped = await apiRequest('/api/water-change/history?deviceId=SUITE-01&limit=0', {
      cookie: owner.cookie,
    });
    assert.equal(wcHistClamped.status, 200);
    assert.equal(wcHistClamped.json.data.records.length, 1);

    // Notification preferences suppression (turn off all 4 toggleable categories)
    await apiRequest('/api/auth/me', {
      method: 'PUT',
      cookie: owner.cookie,
      body: {
        notificationPreferences: {
          temperatureAlerts: false,
          waterLevelAlerts: false,
          deviceOfflineAlerts: false,
          feedingAlerts: false,
        },
      },
    });

    // Breach temp & waterLevel + complete FEED + trigger offline -> 0 new alerts for suppressed categories
    await apiRequest('/api/sensors', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: { deviceId: 'SUITE-01', temperature: 32, waterLevel: 30 },
    });
    const feedSup = await apiRequest('/api/device/feed', {
      method: 'POST',
      cookie: owner.cookie,
      body: { deviceId: 'SUITE-01', portionSize: 1.5 },
    });
    await apiRequest('/api/device/commands/ack', {
      method: 'POST',
      headers: { 'x-device-token': deviceToken },
      body: {
        deviceId: 'SUITE-01',
        commandId: feedSup.json.data.command.commandId,
        status: 'COMPLETED',
      },
    });
    await Device.updateOne(
      { deviceId: 'SUITE-01' },
      { $set: { lastSeenAt: new Date(Date.now() - 10 * 60 * 1000) } }
    );
    await apiRequest('/api/sensors/latest?deviceId=SUITE-01', { cookie: owner.cookie });

    assert.equal(
      await Notification.countDocuments({
        deviceId: 'SUITE-01',
        category: { $in: ['TEMPERATURE', 'WATER_LEVEL', 'DEVICE_OFFLINE', 'FEEDING'] },
      }),
      0
    );

    // Seed sensor & AI records for activity & mark-read checks
    const sensorNotif = await Notification.create({
      userId: owner.user.id,
      deviceId: 'SUITE-01',
      category: 'TEMPERATURE',
      severity: 'WARNING',
      message: 'Seeded temp alert for read & activity tests',
    });
    await AIAnalysis.create({
      deviceId: 'SUITE-01',
      userId: owner.user.id,
      possibleCondition: 'Fin Rot',
      matchPercentage: 70,
      confidence: 'moderate',
      observations: ['Frayed caudal edges'],
      aiAssessment: 'Preliminary visual signs of fin erosion.',
      suggestedNextSteps: ['Consult an aquatic veterinarian.'],
      uncertain: false,
    });

    // Mark notification read (ownership + 404) & mark all read
    const readOther = await apiRequest(`/api/notifications/${sensorNotif._id}/read`, {
      method: 'PATCH',
      cookie: other.cookie,
    });
    assert.equal(readOther.status, 403);

    const readMissing = await apiRequest(
      `/api/notifications/${new mongoose.Types.ObjectId().toString()}/read`,
      { method: 'PATCH', cookie: owner.cookie }
    );
    assert.equal(readMissing.status, 404);

    const readOne = await apiRequest(`/api/notifications/${sensorNotif._id}/read`, {
      method: 'PATCH',
      cookie: owner.cookie,
    });
    assert.equal(readOne.status, 200);
    assert.equal(readOne.json.data.notification.read, true);

    const readAll = await apiRequest('/api/notifications/read-all', {
      method: 'PATCH',
      cookie: owner.cookie,
    });
    assert.equal(readAll.status, 200);
    const afterReadAll = await apiRequest('/api/notifications?deviceId=SUITE-01', {
      cookie: owner.cookie,
    });
    assert.equal(afterReadAll.json.data.unreadCount, 0);

    // Unified /api/activity aggregation & filters
    const actAll = await apiRequest('/api/activity?deviceId=SUITE-01&category=ALL&range=7d', {
      cookie: owner.cookie,
    });
    assert.equal(actAll.status, 200);
    const categoriesSeen = new Set(actAll.json.data.activities.map((a) => a.category));
    assert.ok(categoriesSeen.has('FEEDING'));
    assert.ok(categoriesSeen.has('WATER_CHANGE'));
    assert.ok(categoriesSeen.has('AI_ANALYSIS'));
    assert.ok(categoriesSeen.has('SENSOR_EVENT'));

    const actSearch = await apiRequest(
      '/api/activity?deviceId=SUITE-01&category=AI_ANALYSIS&search=fin%20rot',
      { cookie: owner.cookie }
    );
    assert.equal(actSearch.status, 200);
    assert.equal(actSearch.json.data.activities.length, 1);

    const actForbidden = await apiRequest('/api/activity?deviceId=SUITE-01', {
      cookie: other.cookie,
    });
    assert.equal(actForbidden.status, 403);
  });

  it('Phase 2 Step 8 Group 8: covers JPEG/WEBP AI uploads, 401/404/network upstream errors, uncertain normalization, and history limit clamp', async () => {
    const owner = await registerAndLogin('ai-ext@example.com');
    const other = await registerAndLogin('ai-ext-other@example.com');
    await createTestDevice(owner.cookie, { deviceId: 'AI-EXT-01' });

    const validJpeg = Buffer.from([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01,
    ]);
    const validWebp = Buffer.concat([
      Buffer.from('RIFF', 'ascii'),
      Buffer.from([0x24, 0x00, 0x00, 0x00]),
      Buffer.from('WEBP', 'ascii'),
      Buffer.from([0x56, 0x50, 0x38, 0x20]),
    ]);

    async function sendAiUpload(fileBuf, mime, name) {
      const form = new FormData();
      form.append('deviceId', 'AI-EXT-01');
      form.append('image', new Blob([fileBuf], { type: mime }), name);
      const res = await fetch(`${baseUrl}/api/ai/analyze-fish`, {
        method: 'POST',
        headers: { Cookie: owner.cookie },
        body: form,
      });
      return { status: res.status, json: await res.json() };
    }

    const prevKey = process.env.GEMINI_API_KEY;
    const prevModel = process.env.GEMINI_MODEL;
    const originalFetch = global.fetch;

    try {
      process.env.GEMINI_API_KEY = 'test-gemini-key-ext';
      process.env.GEMINI_MODEL = 'gemini-3.5-flash-lite';

      // JPEG + uncertain/inconclusive payload forces matchPercentage: null
      global.fetch = async (url, init) => {
        if (!String(url).includes('generativelanguage.googleapis.com')) {
          return originalFetch(url, init);
        }
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        possibleCondition: 'Inconclusive',
                        matchPercentage: 55,
                        confidence: 'inconclusive',
                        observations: ['Glare on tank glass'],
                        aiAssessment: 'Blurry subject.',
                        suggestedNextSteps: [],
                        uncertain: true,
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      };
      const jpegRes = await sendAiUpload(validJpeg, 'image/jpeg', 'fish.jpg');
      assert.equal(jpegRes.status, 201);
      assert.equal(jpegRes.json.data.analysis.uncertain, true);
      assert.equal(jpegRes.json.data.analysis.matchPercentage, null);
      assert.ok(jpegRes.json.data.analysis.suggestedNextSteps.length >= 1);

      // WEBP valid upload
      const webpRes = await sendAiUpload(validWebp, 'image/webp', 'fish.webp');
      assert.equal(webpRes.status, 201);

      // Clamped limit=-2 on GET /api/ai/history returns 1 record cleanly + 403 cross-user
      const clampedHist = await apiRequest('/api/ai/history?deviceId=AI-EXT-01&limit=-2', {
        cookie: owner.cookie,
      });
      assert.equal(clampedHist.status, 200);
      assert.equal(clampedHist.json.data.analyses.length, 1);

      const histOther = await apiRequest('/api/ai/history?deviceId=AI-EXT-01', {
        cookie: other.cookie,
      });
      assert.equal(histOther.status, 403);

      // Upstream 401 -> 503 AI_UNAVAILABLE
      global.fetch = async (url, init) => {
        if (!String(url).includes('generativelanguage.googleapis.com')) {
          return originalFetch(url, init);
        }
        return new Response(JSON.stringify({ error: { message: 'Invalid API key' } }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      };
      const authFail = await sendAiUpload(validJpeg, 'image/jpeg', 'fish.jpg');
      assert.equal(authFail.status, 503);
      assert.equal(authFail.json.error.code, ERROR_CODES.AI_UNAVAILABLE);

      // Upstream 404 model not found -> 503 AI_UNAVAILABLE
      global.fetch = async (url, init) => {
        if (!String(url).includes('generativelanguage.googleapis.com')) {
          return originalFetch(url, init);
        }
        return new Response(
          JSON.stringify({ error: { message: 'Model not found or unsupported' } }),
          { status: 404, headers: { 'Content-Type': 'application/json' } }
        );
      };
      const modelMissing = await sendAiUpload(validJpeg, 'image/jpeg', 'fish.jpg');
      assert.equal(modelMissing.status, 503);
      assert.equal(modelMissing.json.error.code, ERROR_CODES.AI_UNAVAILABLE);

      // Network failure -> 503 AI_UNAVAILABLE
      global.fetch = async (url, init) => {
        if (!String(url).includes('generativelanguage.googleapis.com')) {
          return originalFetch(url, init);
        }
        throw new Error('ECONNRESET');
      };
      const netFail = await sendAiUpload(validJpeg, 'image/jpeg', 'fish.jpg');
      assert.equal(netFail.status, 503);
      assert.equal(netFail.json.error.code, ERROR_CODES.AI_UNAVAILABLE);
    } finally {
      global.fetch = originalFetch;
      if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevKey;
      if (prevModel === undefined) delete process.env.GEMINI_MODEL;
      else process.env.GEMINI_MODEL = prevModel;
    }
  });
});
