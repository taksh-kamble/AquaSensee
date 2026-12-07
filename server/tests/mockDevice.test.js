const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createMockDeviceSimulator } = require('../mock/mockDevice');

describe('Mock ESP32 Device Simulator Unit Verification', () => {
  it('fails cleanly when MOCK_DEVICE_TOKEN is missing without exposing secrets', () => {
    const prevMock = process.env.MOCK_DEVICE_TOKEN;
    const prevDev = process.env.DEVICE_TOKEN;
    try {
      delete process.env.MOCK_DEVICE_TOKEN;
      delete process.env.DEVICE_TOKEN;
      assert.throws(
        () => createMockDeviceSimulator({ deviceId: 'AQUA-01-ESP32' }),
        /MOCK_DEVICE_TOKEN is required/
      );
    } finally {
      if (prevMock !== undefined) process.env.MOCK_DEVICE_TOKEN = prevMock;
      if (prevDev !== undefined) process.env.DEVICE_TOKEN = prevDev;
    }
  });

  it('sends telemetry for connected/disconnected sensors, handles HTTP errors safely, and redacts token', async () => {
    const calls = [];
    const logs = [];
    const secretToken = 'super_secret_esp32_token_should_never_log';

    const mockFetch = async (url, init) => {
      calls.push({
        url,
        method: init.method,
        headers: init.headers,
        body: init.body ? JSON.parse(init.body) : null,
      });

      if (url.endsWith('/sensors') && calls.filter((c) => c.url.endsWith('/sensors')).length === 2) {
        return new Response(
          JSON.stringify({
            success: false,
            message: `Rejected request for ${secretToken}`,
          }),
          { status: 500, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/commands')) {
        return new Response(
          JSON.stringify({ success: true, data: { commands: [] } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/schedules')) {
        return new Response(
          JSON.stringify({ success: true, data: { schedules: [] } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({ success: true, data: {} }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const sim = createMockDeviceSimulator({
      apiBaseUrl: 'http://localhost:5099/api',
      deviceId: 'aqua-sim-01',
      deviceToken: secretToken,
      enableDrift: false,
      sensorIntervalMs: 60000,
      commandPollIntervalMs: 60000,
      scheduleSyncIntervalMs: 60000,
      fetchImpl: mockFetch,
      logger: {
        info: (m) => logs.push(m),
        warn: (m) => logs.push(m),
        error: (m) => logs.push(m),
      },
    });

    try {
      const initialState = await sim.start();
      assert.equal(initialState.deviceId, 'AQUA-SIM-01');
      assert.equal(initialState.pumps.pump1Status, 'OFF');
      assert.equal(initialState.pumps.pump2Status, 'OFF');

      // Startup sent IDLE before telemetry/poll
      const wcInit = calls.find((c) => c.url.endsWith('/water-change/status'));
      assert.equal(wcInit.body.waterChangeStatus, 'IDLE');
      assert.equal(wcInit.headers['x-device-token'], secretToken);

      // Connected sensor telemetry
      const firstSensor = calls.find((c) => c.url.endsWith('/sensors'));
      assert.equal(firstSensor.body.temperature, 26.2);
      assert.equal(firstSensor.body.waterLevel, 85);
      assert.equal(firstSensor.body.turbidityRaw, 320);
      assert.equal(firstSensor.body.sensorFlags.ds18b20Connected, true);

      // Second telemetry triggers HTTP 500 -> handled safely without crash, token redacted
      await sim._internals.sendTelemetry();
      assert.ok(sim.getState().lastError.includes('[REDACTED]'));
      assert.ok(!sim.getState().lastError.includes(secretToken));
      assert.ok(!JSON.stringify(sim.getState()).includes(secretToken));
      assert.ok(!logs.join('\n').includes(secretToken));

      // Disconnect DS18B20 & HC-SR04 & Turbidity
      sim.triggerFault({ type: 'ds18b20', connected: false });
      sim.triggerFault({ type: 'hcSr04', connected: false });
      sim.triggerFault({ type: 'turbidity', connected: false });

      await sim._internals.sendTelemetry();
      const faultSensor = calls.filter((c) => c.url.endsWith('/sensors')).at(-1);
      assert.equal(faultSensor.body.temperature, null);
      assert.equal(faultSensor.body.waterLevel, null);
      assert.equal(faultSensor.body.turbidityRaw, null);
      assert.equal(faultSensor.body.turbidityConnected, false);
      assert.deepEqual(faultSensor.body.sensorFlags, {
        ds18b20Connected: false,
        hcSr04Connected: false,
        turbidityConnected: false,
      });
    } finally {
      const stopped = await sim.stop();
      assert.equal(stopped.running, false);
      assert.equal(stopped.activeTimerCount, 0);
    }
  });

  it('prevents duplicate command execution, obeys STOP priority, executes FEED lifecycle, and rejects unsafe water changes', async () => {
    const acks = [];
    const wcStatuses = [];
    const feedReports = [];
    let pendingCommandsQueue = [];
    let schedulesResponse = [
      {
        scheduleId: '507f1f77bcf86cd799439011',
        label: 'Morning',
        time: '08:00',
        daysOfWeek: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
        portionSize: 1.5,
        rotations: 1,
        enabled: true,
      },
    ];

    const mockFetch = async (url, init) => {
      const body = init.body ? JSON.parse(init.body) : null;
      if (url.includes('/commands/ack')) {
        acks.push(body);
      } else if (url.endsWith('/water-change/status')) {
        wcStatuses.push(body);
      } else if (url.endsWith('/feeding/history')) {
        feedReports.push(body);
      } else if (url.includes('/commands')) {
        const current = pendingCommandsQueue;
        pendingCommandsQueue = [];
        return new Response(
          JSON.stringify({ success: true, data: { commands: current } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      } else if (url.includes('/schedules')) {
        return new Response(
          JSON.stringify({ success: true, data: { schedules: schedulesResponse } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({ success: true, data: {} }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    const sim = createMockDeviceSimulator({
      deviceId: 'MOCK-02',
      deviceToken: 'tok_mock_02',
      enableDrift: false,
      sensorIntervalMs: 60000,
      commandPollIntervalMs: 60000,
      scheduleSyncIntervalMs: 60000,
      waterChangeTickMs: 25,
      feedDurationMs: 120,
      aquariumLevel: 60,
      freshTankLevel: 80,
      wasteTankLevel: 20,
      fetchImpl: mockFetch,
      logger: { info: () => {}, warn: () => {}, error: () => {} },
    });

    try {
      await sim.start();

      // 1. FEED command -> RUNNING immediately, COMPLETED only after feedDurationMs
      pendingCommandsQueue = [
        { commandId: 'cmd_feed_1', command: 'FEED', payload: { portionSize: 1.5, rotations: 1 } },
      ];
      await sim._internals.pollCommands();
      assert.equal(acks.some((a) => a.commandId === 'cmd_feed_1' && a.status === 'RUNNING'), true);
      assert.equal(acks.some((a) => a.commandId === 'cmd_feed_1' && a.status === 'COMPLETED'), false);

      await new Promise((r) => setTimeout(r, 170));
      assert.equal(acks.some((a) => a.commandId === 'cmd_feed_1' && a.status === 'COMPLETED'), true);

      // Duplicate cmd_feed_1 poll is ignored
      pendingCommandsQueue = [
        { commandId: 'cmd_feed_1', command: 'FEED', payload: { portionSize: 1.5, rotations: 1 } },
      ];
      await sim._internals.pollCommands();
      assert.equal(acks.filter((a) => a.commandId === 'cmd_feed_1').length, 2);

      // 2. STOP priority over targeted WATER_CHANGE in the same batch
      pendingCommandsQueue = [
        {
          commandId: 'cmd_wc_suppressed',
          command: 'WATER_CHANGE',
          payload: { percentage: 10, minSafeLevelPercent: 50 },
        },
        {
          commandId: 'cmd_stop_sup',
          command: 'STOP',
          payload: { targetCommandId: 'cmd_wc_suppressed' },
        },
      ];
      await sim._internals.pollCommands();
      assert.equal(acks.some((a) => a.commandId === 'cmd_wc_suppressed'), false);
      assert.equal(
        acks.some((a) => a.commandId === 'cmd_stop_sup' && a.status === 'COMPLETED'),
        true
      );

      // 3. Local safety rejection when projected level < minSafeLevelPercent (60 - 20 = 40 < 50)
      pendingCommandsQueue = [
        {
          commandId: 'cmd_wc_unsafe',
          command: 'WATER_CHANGE',
          payload: { percentage: 20, minSafeLevelPercent: 50 },
        },
      ];
      await sim._internals.pollCommands();
      await new Promise((r) => setTimeout(r, 40));
      assert.equal(
        acks.some((a) => a.commandId === 'cmd_wc_unsafe' && a.status === 'FAILED'),
        true
      );
      assert.equal(
        acks.some((a) => a.commandId === 'cmd_wc_unsafe' && a.status === 'COMPLETED'),
        false
      );
      assert.equal(sim.getState().pumps.pump1Status, 'OFF');
      assert.equal(sim.getState().pumps.pump2Status, 'OFF');

      // 4. Mid-run HC-SR04 disconnect aborts water change cleanly with FAILED & pumps OFF
      pendingCommandsQueue = [
        {
          commandId: 'cmd_wc_midfault',
          command: 'WATER_CHANGE',
          payload: { percentage: 10, minSafeLevelPercent: 45 },
        },
      ];
      await sim._internals.pollCommands();
      await new Promise((r) => setTimeout(r, 15));
      sim.triggerFault({ type: 'hcSr04', connected: false });
      await new Promise((r) => setTimeout(r, 80));
      assert.equal(
        acks.some((a) => a.commandId === 'cmd_wc_midfault' && a.status === 'FAILED'),
        true
      );
      assert.equal(
        acks.some((a) => a.commandId === 'cmd_wc_midfault' && a.status === 'COMPLETED'),
        false
      );
      assert.equal(sim.getState().pumps.pump1Status, 'OFF');

      // Reconnect HC-SR04 and verify normal full WATER_CHANGE lifecycle
      sim.triggerFault({ type: 'hcSr04', connected: true });
      sim.triggerFault({ type: 'waterLevel', value: 85 });
      pendingCommandsQueue = [
        {
          commandId: 'cmd_wc_ok',
          command: 'WATER_CHANGE',
          payload: { percentage: 10, minSafeLevelPercent: 50 },
        },
      ];
      await sim._internals.pollCommands();
      await new Promise((r) => setTimeout(r, 250));
      assert.equal(
        acks.some((a) => a.commandId === 'cmd_wc_ok' && a.status === 'COMPLETED'),
        true
      );
      assert.equal(
        wcStatuses.some(
          (s) => s.commandId === 'cmd_wc_ok' && s.currentStep === 'DRAINING' && s.pump1Status === 'ON'
        ),
        true
      );
      assert.equal(
        wcStatuses.some(
          (s) => s.commandId === 'cmd_wc_ok' && s.currentStep === 'REFILLING' && s.pump2Status === 'ON'
        ),
        true
      );
      assert.equal(
        wcStatuses.some(
          (s) =>
            s.commandId === 'cmd_wc_ok' &&
            s.waterChangeStatus === 'COMPLETED' &&
            s.progressPercent === 100 &&
            s.pump1Status === 'OFF' &&
            s.pump2Status === 'OFF'
        ),
        true
      );

      // 5. Autonomous schedules: never fire at non-matching minute; fire once with occurrenceId at matching minute
      await sim._internals.checkAndRunAutonomousSchedules(new Date('2026-12-07T07:59:00.000Z'));
      assert.equal(feedReports.length, 0);

      await sim._internals.checkAndRunAutonomousSchedules(new Date('2026-12-07T08:00:10.000Z'));
      await sim._internals.checkAndRunAutonomousSchedules(new Date('2026-12-07T08:00:40.000Z'));
      assert.equal(feedReports.length, 1);
      assert.equal(feedReports[0].occurrenceId, 'sched_507f1f77bcf86cd799439011_2026-12-07_08:00');

      // 6. Simulate reboot stops timers, resets pumps OFF, and posts fresh IDLE
      wcStatuses.length = 0;
      const rebootedState = await sim.simulateReboot();
      assert.equal(rebootedState.running, true);
      assert.equal(rebootedState.pumps.pump1Status, 'OFF');
      assert.equal(wcStatuses.some((s) => s.waterChangeStatus === 'IDLE'), true);
    } finally {
      const endState = await sim.stop();
      assert.equal(endState.activeTimerCount, 0);
    }
  });
});
