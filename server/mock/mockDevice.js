const crypto = require('crypto');
const readline = require('readline');
const { INITIAL_DEVICE_ID, APP_TIMEZONE } = require('../config/constants');

function parseEnvBoolean(value, defaultValue) {
  if (value === undefined || value === null || value === '') {
    return defaultValue;
  }
  if (typeof value === 'boolean') {
    return value;
  }
  const normalized = String(value).trim().toLowerCase();
  if (normalized === 'true' || normalized === '1') return true;
  if (normalized === 'false' || normalized === '0') return false;
  return defaultValue;
}

function parsePositiveNumber(value, defaultValue) {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : defaultValue;
}

function parseFinite(value, defaultValue) {
  if (value === undefined || value === null || value === '') {
    return defaultValue;
  }
  const num = Number(value);
  return Number.isFinite(num) ? num : defaultValue;
}

function getDatePartsInTimeZone(date, timeZone) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(date);
  const map = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = part.value;
    }
  }
  return {
    dateIso: `${map.year}-${map.month}-${map.day}`,
    weekday: map.weekday,
    hhmm: `${map.hour}:${map.minute}`,
  };
}

function createMockDeviceSimulator(userConfig = {}) {
  const rawToken =
    userConfig.deviceToken !== undefined
      ? userConfig.deviceToken
      : process.env.MOCK_DEVICE_TOKEN || process.env.DEVICE_TOKEN || '';
  const deviceToken = String(rawToken || '').trim();

  if (!deviceToken) {
    throw new Error(
      '[SIMULATED] MOCK_DEVICE_TOKEN is required to authenticate the mock ESP32 simulator.'
    );
  }

  const deviceId = String(
    userConfig.deviceId || process.env.MOCK_DEVICE_ID || INITIAL_DEVICE_ID
  )
    .trim()
    .toUpperCase();

  const apiBaseUrl = String(
    userConfig.apiBaseUrl ||
      process.env.MOCK_API_BASE_URL ||
      `http://localhost:${process.env.PORT || 5000}/api`
  )
    .trim()
    .replace(/\/+$/, '');

  const timeZone = String(
    userConfig.timeZone || process.env.MOCK_TIMEZONE || APP_TIMEZONE || 'UTC'
  ).trim();

  const intervals = {
    sensorIntervalMs: parsePositiveNumber(
      userConfig.sensorIntervalMs ?? process.env.MOCK_SENSOR_INTERVAL_MS,
      5000
    ),
    commandPollIntervalMs: parsePositiveNumber(
      userConfig.commandPollIntervalMs ?? process.env.MOCK_COMMAND_POLL_MS,
      3000
    ),
    scheduleSyncIntervalMs: parsePositiveNumber(
      userConfig.scheduleSyncIntervalMs ?? process.env.MOCK_SCHEDULE_SYNC_MS,
      30000
    ),
    waterChangeTickMs: parsePositiveNumber(
      userConfig.waterChangeTickMs ?? process.env.MOCK_WC_TICK_MS,
      1000
    ),
    feedDurationMs: parsePositiveNumber(
      userConfig.feedDurationMs ?? process.env.MOCK_FEED_DURATION_MS,
      1500
    ),
    requestTimeoutMs: parsePositiveNumber(
      userConfig.requestTimeoutMs ?? process.env.MOCK_REQUEST_TIMEOUT_MS,
      8000
    ),
  };

  const fetchImpl = userConfig.fetchImpl || global.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new Error('[SIMULATED] Global fetch is unavailable in this Node runtime.');
  }

  const enableDrift =
    userConfig.enableDrift !== undefined
      ? Boolean(userConfig.enableDrift)
      : true;

  const redactSecret = (msg) => {
    const text = String(msg || '');
    return deviceToken ? text.split(deviceToken).join('[REDACTED]') : text;
  };

  const baseLogger = userConfig.logger || {
    info: (msg) => console.log(`[SIMULATED][${deviceId}] ${redactSecret(msg)}`),
    warn: (msg) => console.warn(`[SIMULATED][${deviceId}] ${redactSecret(msg)}`),
    error: (msg) => console.error(`[SIMULATED][${deviceId}] ${redactSecret(msg)}`),
  };

  const log = {
    info: (msg) => baseLogger.info && baseLogger.info(redactSecret(msg)),
    warn: (msg) => baseLogger.warn && baseLogger.warn(redactSecret(msg)),
    error: (msg) => baseLogger.error && baseLogger.error(redactSecret(msg)),
  };

  const state = {
    simulated: true,
    running: false,
    deviceId,
    ipAddress: String(
      userConfig.ipAddress || process.env.MOCK_DEVICE_IP || '192.168.1.99'
    ).trim(),
    temperature: parseFinite(
      userConfig.temperature ?? process.env.MOCK_TEMP,
      26.2
    ),
    aquariumLevel: parseFinite(
      userConfig.aquariumLevel ?? process.env.MOCK_AQUARIUM_LEVEL,
      85
    ),
    freshTankLevel: parseFinite(
      userConfig.freshTankLevel ?? process.env.MOCK_FRESH_LEVEL,
      90
    ),
    wasteTankLevel: parseFinite(
      userConfig.wasteTankLevel ?? process.env.MOCK_WASTE_LEVEL,
      15
    ),
    turbidityRaw: parseFinite(
      userConfig.turbidityRaw ?? process.env.MOCK_TURBIDITY_RAW,
      320
    ),
    sensors: {
      ds18b20Connected: parseEnvBoolean(
        userConfig.ds18b20Connected ?? process.env.MOCK_DS18B20_CONNECTED,
        true
      ),
      hcSr04Connected: parseEnvBoolean(
        userConfig.hcSr04Connected ?? process.env.MOCK_HCSR04_CONNECTED,
        true
      ),
      turbidityConnected: parseEnvBoolean(
        userConfig.turbidityConnected ?? process.env.MOCK_TURBIDITY_CONNECTED,
        true
      ),
    },
    pumps: {
      pump1Status: 'OFF',
      pump2Status: 'OFF',
    },
    waterChange: {
      status: 'IDLE',
      currentStep: 'NONE',
      progressPercent: 0,
      durationSeconds: 0,
      activeCommandId: null,
      stopRequested: false,
      stopReason: null,
    },
    schedules: [],
    lastError: null,
  };

  let epoch = 0;
  let timers = [];
  let activeSleeps = new Set();
  let activeAbortControllers = new Set();
  let inFlightCommands = new Set();
  let handledCommands = new Set();
  let reportedOccurrences = new Set();
  let pollInFlight = false;
  let telemetryInFlight = false;
  let scheduleSyncInFlight = false;
  let feedAbortRequested = false;

  function clearAllTimersAndSleeps() {
    for (const timer of timers) {
      clearInterval(timer);
      clearTimeout(timer);
    }
    timers = [];

    for (const sleepHandle of Array.from(activeSleeps)) {
      sleepHandle.cancel();
    }
    activeSleeps.clear();

    for (const ctrl of Array.from(activeAbortControllers)) {
      ctrl.abort();
    }
    activeAbortControllers.clear();
  }

  function interruptibleWait(ms, currentEpoch) {
    return new Promise((resolve) => {
      if (!state.running || epoch !== currentEpoch) {
        return resolve(false);
      }

      let finished = false;
      const handle = {
        cancel: () => {
          if (finished) return;
          finished = true;
          clearTimeout(timerId);
          activeSleeps.delete(handle);
          resolve(false);
        },
        wake: () => {
          if (finished) return;
          finished = true;
          clearTimeout(timerId);
          activeSleeps.delete(handle);
          resolve(state.running && epoch === currentEpoch);
        },
      };

      const timerId = setTimeout(() => {
        if (finished) return;
        finished = true;
        activeSleeps.delete(handle);
        resolve(state.running && epoch === currentEpoch);
      }, ms);

      activeSleeps.add(handle);
    });
  }

  function wakeActiveSleeps() {
    for (const sleepHandle of Array.from(activeSleeps)) {
      sleepHandle.wake();
    }
  }

  function rememberHandledCommand(commandId) {
    handledCommands.add(commandId);
    if (handledCommands.size > 500) {
      const oldest = handledCommands.values().next().value;
      handledCommands.delete(oldest);
    }
  }

  async function apiRequest(method, path, body = undefined) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), intervals.requestTimeoutMs);
    activeAbortControllers.add(controller);

    const headers = {
      'x-device-token': deviceToken,
      'Content-Type': 'application/json',
    };

    try {
      const res = await fetchImpl(`${apiBaseUrl}${path}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      const payload = await res.json().catch(() => null);
      if (!res.ok) {
        const message =
          (payload && payload.message) || `HTTP ${res.status} on ${method} ${path}`;
        state.lastError = redactSecret(message);
        return { ok: false, status: res.status, data: payload, message };
      }

      state.lastError = null;
      return {
        ok: true,
        status: res.status,
        data: payload && payload.data !== undefined ? payload.data : payload,
      };
    } catch (err) {
      const msg =
        err && err.name === 'AbortError'
          ? `Request aborted/timed out (${method} ${path})`
          : (err && err.message) || String(err);
      state.lastError = redactSecret(msg);
      return { ok: false, status: 0, data: null, message: msg };
    } finally {
      clearTimeout(timeoutId);
      activeAbortControllers.delete(controller);
    }
  }

  function applySimulatedSensorDrift() {
    if (!enableDrift || state.waterChange.activeCommandId) {
      return;
    }
    if (state.sensors.ds18b20Connected && state.temperature !== null) {
      const delta = ((crypto.randomInt(0, 5) - 2) * 0.05);
      const next = Number((state.temperature + delta).toFixed(2));
      state.temperature = Math.max(18, Math.min(34, next));
    }
    if (state.sensors.turbidityConnected && state.turbidityRaw !== null) {
      const delta = crypto.randomInt(-5, 6);
      state.turbidityRaw = Math.max(0, Math.min(1023, state.turbidityRaw + delta));
    }
  }

  async function sendTelemetry() {
    if (!state.running || telemetryInFlight) return null;
    telemetryInFlight = true;
    try {
      applySimulatedSensorDrift();

      const payload = {
        deviceId,
        temperature: state.sensors.ds18b20Connected ? state.temperature : null,
        waterLevel: state.sensors.hcSr04Connected ? state.aquariumLevel : null,
        turbidityRaw: state.sensors.turbidityConnected ? state.turbidityRaw : null,
        turbidityConnected: state.sensors.turbidityConnected,
        sensorFlags: {
          ds18b20Connected: state.sensors.ds18b20Connected,
          hcSr04Connected: state.sensors.hcSr04Connected,
          turbidityConnected: state.sensors.turbidityConnected,
        },
        ipAddress: state.ipAddress,
        timestamp: new Date().toISOString(),
      };

      const res = await apiRequest('POST', '/sensors', payload);
      if (!res.ok) {
        log.warn(`Telemetry rejected (${res.status}): ${res.message}`);
      }
      return res;
    } finally {
      telemetryInFlight = false;
    }
  }

  async function reportWaterStatus({
    commandId = state.waterChange.activeCommandId,
    waterChangeStatus = state.waterChange.status,
    currentStep = state.waterChange.currentStep,
    progressPercent = state.waterChange.progressPercent,
    durationSeconds = state.waterChange.durationSeconds,
    failureReason = undefined,
  } = {}) {
    const body = {
      deviceId,
      aquariumLevel: state.sensors.hcSr04Connected ? state.aquariumLevel : null,
      freshTankLevel: state.freshTankLevel,
      wasteTankLevel: state.wasteTankLevel,
      pump1Status: state.pumps.pump1Status,
      pump2Status: state.pumps.pump2Status,
      waterChangeStatus,
      currentStep,
      progressPercent,
      durationSeconds,
    };
    if (commandId) body.commandId = commandId;
    if (failureReason) body.failureReason = failureReason;

    const res = await apiRequest('POST', '/water-change/status', body);
    if (!res.ok) {
      log.warn(`Water-change status update failed (${res.status}): ${res.message}`);
    }
    return res;
  }

  async function ackCommand(commandId, status, failureReason = undefined) {
    const body = { deviceId, commandId, status };
    if (failureReason) body.failureReason = failureReason;
    const res = await apiRequest('POST', '/device/commands/ack', body);
    if (!res.ok) {
      log.warn(`Command ack failed (${commandId} -> ${status}, HTTP ${res.status}): ${res.message}`);
    }
    return res;
  }

  async function syncSchedules() {
    if (!state.running || scheduleSyncInFlight) return null;
    scheduleSyncInFlight = true;
    try {
      const res = await apiRequest(
        'GET',
        `/device/${encodeURIComponent(deviceId)}/schedules`
      );
      if (res.ok && res.data && Array.isArray(res.data.schedules)) {
        state.schedules = res.data.schedules;
      } else if (!res.ok) {
        log.warn(`Schedule sync failed (${res.status}): ${res.message}`);
      }
      return res;
    } finally {
      scheduleSyncInFlight = false;
    }
  }

  async function checkAndRunAutonomousSchedules(now = new Date()) {
    if (!state.running || !Array.isArray(state.schedules) || state.schedules.length === 0) {
      return;
    }

    const { dateIso, weekday, hhmm } = getDatePartsInTimeZone(now, timeZone);

    for (const schedule of state.schedules) {
      if (!schedule || schedule.enabled === false) continue;
      if (schedule.time !== hhmm) continue;
      if (Array.isArray(schedule.daysOfWeek) && !schedule.daysOfWeek.includes(weekday)) {
        continue;
      }

      const occurrenceId = `sched_${schedule.scheduleId}_${dateIso}_${schedule.time}`;
      if (reportedOccurrences.has(occurrenceId)) {
        continue;
      }
      reportedOccurrences.add(occurrenceId);
      if (reportedOccurrences.size > 500) {
        const oldest = reportedOccurrences.values().next().value;
        reportedOccurrences.delete(oldest);
      }

      log.info(`Executing local scheduled feeding (${schedule.label}, ${occurrenceId})`);
      const requestedPellets =
        Number.isFinite(Number(schedule.requestedPellets)) && Number(schedule.requestedPellets) >= 3
          ? Number(schedule.requestedPellets)
          : Math.max(1, Number(schedule.rotations) || 1) * 3;
      const res = await apiRequest('POST', '/feeding/history', {
        deviceId,
        scheduleId: schedule.scheduleId,
        occurrenceId,
        requestedPellets,
        portionSize: schedule.portionSize || 1.5,
        status: 'COMPLETED',
        executedAt: now.toISOString(),
        notes: `[SIMULATED] Local schedule execution (${schedule.label})`,
      });
      if (!res.ok) {
        reportedOccurrences.delete(occurrenceId);
        log.warn(`Scheduled feeding report failed (${res.status}): ${res.message}`);
      }
    }
  }

  async function executeFeedCommand(cmd, currentEpoch) {
    if (inFlightCommands.has(cmd.commandId) || handledCommands.has(cmd.commandId)) {
      return;
    }
    inFlightCommands.add(cmd.commandId);
    feedAbortRequested = false;

    try {
      const ackRun = await ackCommand(cmd.commandId, 'RUNNING');
      if (!ackRun.ok) {
        if (ackRun.status === 409) {
          rememberHandledCommand(cmd.commandId);
        }
        return;
      }

      const cyclesFromPellets =
        cmd.payload && Number.isFinite(Number(cmd.payload.requestedPellets)) && Number(cmd.payload.requestedPellets) >= 3
          ? Math.max(1, Math.round(Number(cmd.payload.requestedPellets) / 3))
          : null;
      const rotations =
        cyclesFromPellets !== null
          ? cyclesFromPellets
          : cmd.payload && Number.isFinite(Number(cmd.payload.cycles))
            ? Math.max(1, Number(cmd.payload.cycles))
            : cmd.payload && Number.isFinite(Number(cmd.payload.rotations))
              ? Math.max(1, Number(cmd.payload.rotations))
              : 1;
      const waitMs = Math.max(100, Math.round(intervals.feedDurationMs * Math.min(rotations, 3)));
      log.info(`Starting simulated FEED (${cmd.commandId}, duration ${waitMs}ms)`);

      const completedWait = await interruptibleWait(waitMs, currentEpoch);
      if (!state.running || epoch !== currentEpoch) {
        return;
      }

      if (feedAbortRequested) {
        await ackCommand(cmd.commandId, 'STOPPED', '[SIMULATED] Feeding aborted by STOP command');
        rememberHandledCommand(cmd.commandId);
        return;
      }

      if (!completedWait) {
        return;
      }

      await ackCommand(cmd.commandId, 'COMPLETED');
      rememberHandledCommand(cmd.commandId);
      log.info(`Completed simulated FEED (${cmd.commandId})`);
    } finally {
      inFlightCommands.delete(cmd.commandId);
    }
  }

  function validateLocalWaterChangeSafety(pct, minSafe) {
    if (!state.sensors.hcSr04Connected || state.aquariumLevel === null) {
      return 'HC-SR04 water-level sensor is disconnected';
    }
    if (state.aquariumLevel - pct < minSafe) {
      return `Projected aquarium level (${state.aquariumLevel - pct}%) falls below minSafe (${minSafe}%)`;
    }
    if (state.freshTankLevel < pct) {
      return `Freshwater tank level (${state.freshTankLevel}%) is too low for ${pct}% refill`;
    }
    if (state.wasteTankLevel + pct > 95) {
      return `Wastewater tank (${state.wasteTankLevel}%) would overflow during ${pct}% drain`;
    }
    return null;
  }

  async function executeWaterChangeCommand(cmd, currentEpoch) {
    if (
      inFlightCommands.has(cmd.commandId) ||
      handledCommands.has(cmd.commandId) ||
      state.waterChange.activeCommandId
    ) {
      return;
    }

    inFlightCommands.add(cmd.commandId);
    const pct =
      cmd.payload && Number.isFinite(Number(cmd.payload.percentage))
        ? Number(cmd.payload.percentage)
        : 10;
    const minSafe =
      cmd.payload && Number.isFinite(Number(cmd.payload.minSafeLevelPercent))
        ? Number(cmd.payload.minSafeLevelPercent)
        : 50;

    try {
      const initialFault = validateLocalWaterChangeSafety(pct, minSafe);
      if (initialFault) {
        state.pumps.pump1Status = 'OFF';
        state.pumps.pump2Status = 'OFF';
        state.waterChange.status = 'FAILED';
        state.waterChange.currentStep = 'FAILED';
        state.waterChange.progressPercent = 0;

        await ackCommand(cmd.commandId, 'FAILED', `[SIMULATED] ${initialFault}`);
        await reportWaterStatus({
          commandId: cmd.commandId,
          waterChangeStatus: 'FAILED',
          currentStep: 'FAILED',
          progressPercent: 0,
          durationSeconds: 0,
          failureReason: `[SIMULATED] ${initialFault}`,
        });
        rememberHandledCommand(cmd.commandId);
        return;
      }

      const ackRun = await ackCommand(cmd.commandId, 'RUNNING');
      if (!ackRun.ok) {
        if (ackRun.status === 409) {
          rememberHandledCommand(cmd.commandId);
        }
        return;
      }

      const startLevel = state.aquariumLevel;
      const startMs = Date.now();
      state.waterChange = {
        status: 'RUNNING',
        currentStep: 'PREPARING',
        progressPercent: 0,
        durationSeconds: 0,
        activeCommandId: cmd.commandId,
        stopRequested: false,
        stopReason: null,
      };
      state.pumps.pump1Status = 'OFF';
      state.pumps.pump2Status = 'OFF';

      await reportWaterStatus({ commandId: cmd.commandId });

      const drainTarget = Math.max(minSafe, Number((startLevel - pct).toFixed(1)));
      const drainSteps = [15, 30, 50];
      const refillSteps = [65, 80, 95];

      // Stage 1: Drain
      state.pumps.pump1Status = 'ON';
      state.pumps.pump2Status = 'OFF';
      state.waterChange.currentStep = 'DRAINING';

      for (const prog of drainSteps) {
        const cont = await interruptibleWait(intervals.waterChangeTickMs, currentEpoch);
        if (!state.running || epoch !== currentEpoch) {
          state.pumps.pump1Status = 'OFF';
          state.pumps.pump2Status = 'OFF';
          return;
        }
        if (state.waterChange.stopRequested) {
          return finalizeStoppedWaterChange(cmd.commandId);
        }

        const midFault = !state.sensors.hcSr04Connected
          ? 'HC-SR04 disconnected mid-drain'
          : state.wasteTankLevel >= 95
            ? 'Wastewater overflow float triggered'
            : null;
        if (midFault) {
          return failWaterChangeMidRun(cmd.commandId, midFault, startMs);
        }

        const fraction = prog / 50;
        state.aquariumLevel = Number(
          (startLevel - (startLevel - drainTarget) * fraction).toFixed(1)
        );
        state.wasteTankLevel = Number(
          Math.min(98, state.wasteTankLevel + pct / drainSteps.length).toFixed(1)
        );
        state.waterChange.progressPercent = prog;
        state.waterChange.durationSeconds = Math.max(
          1,
          Math.round((Date.now() - startMs) / 1000)
        );
        await reportWaterStatus({ commandId: cmd.commandId });
        if (!cont) return;
      }

      // Stage 2: Refill
      state.pumps.pump1Status = 'OFF';
      state.pumps.pump2Status = 'ON';
      state.waterChange.currentStep = 'REFILLING';

      for (const prog of refillSteps) {
        const cont = await interruptibleWait(intervals.waterChangeTickMs, currentEpoch);
        if (!state.running || epoch !== currentEpoch) {
          state.pumps.pump1Status = 'OFF';
          state.pumps.pump2Status = 'OFF';
          return;
        }
        if (state.waterChange.stopRequested) {
          return finalizeStoppedWaterChange(cmd.commandId);
        }

        const midFault = !state.sensors.hcSr04Connected
          ? 'HC-SR04 disconnected mid-refill'
          : state.freshTankLevel <= 5
            ? 'Freshwater reservoir low float triggered'
            : null;
        if (midFault) {
          return failWaterChangeMidRun(cmd.commandId, midFault, startMs);
        }

        const fraction = (prog - 50) / 50;
        state.aquariumLevel = Number(
          (drainTarget + (startLevel - drainTarget) * fraction).toFixed(1)
        );
        state.freshTankLevel = Number(
          Math.max(0, state.freshTankLevel - pct / refillSteps.length).toFixed(1)
        );
        state.waterChange.progressPercent = prog;
        state.waterChange.durationSeconds = Math.max(
          1,
          Math.round((Date.now() - startMs) / 1000)
        );
        await reportWaterStatus({ commandId: cmd.commandId });
        if (!cont) return;
      }

      if (state.waterChange.stopRequested) {
        return finalizeStoppedWaterChange(cmd.commandId);
      }

      // Final completion step ONLY after refill concludes
      state.pumps.pump1Status = 'OFF';
      state.pumps.pump2Status = 'OFF';
      state.aquariumLevel = startLevel;
      state.waterChange.status = 'COMPLETED';
      state.waterChange.currentStep = 'COMPLETED';
      state.waterChange.progressPercent = 100;
      state.waterChange.durationSeconds = Math.max(
        1,
        Math.round((Date.now() - startMs) / 1000)
      );

      await reportWaterStatus({ commandId: cmd.commandId });
      await ackCommand(cmd.commandId, 'COMPLETED');
      rememberHandledCommand(cmd.commandId);
      log.info(`Completed simulated WATER_CHANGE (${cmd.commandId})`);
    } finally {
      state.pumps.pump1Status = 'OFF';
      state.pumps.pump2Status = 'OFF';
      if (state.waterChange.activeCommandId === cmd.commandId) {
        state.waterChange.activeCommandId = null;
      }
      inFlightCommands.delete(cmd.commandId);
    }
  }

  async function failWaterChangeMidRun(commandId, reason, startMs) {
    state.pumps.pump1Status = 'OFF';
    state.pumps.pump2Status = 'OFF';
    state.waterChange.status = 'FAILED';
    state.waterChange.currentStep = 'FAILED';
    state.waterChange.durationSeconds = Math.max(
      1,
      Math.round((Date.now() - startMs) / 1000)
    );
    const fullReason = `[SIMULATED] ${reason}`;
    await reportWaterStatus({
      commandId,
      failureReason: fullReason,
    });
    await ackCommand(commandId, 'FAILED', fullReason);
    rememberHandledCommand(commandId);
    log.warn(`Water change aborted due to safety fault: ${reason}`);
  }

  async function finalizeStoppedWaterChange(commandId) {
    state.pumps.pump1Status = 'OFF';
    state.pumps.pump2Status = 'OFF';
    state.waterChange.status = 'STOPPED';
    state.waterChange.currentStep = 'STOPPED';
    rememberHandledCommand(commandId);
  }

  async function handleStopCommand(stopCmd) {
    if (inFlightCommands.has(stopCmd.commandId) || handledCommands.has(stopCmd.commandId)) {
      return;
    }
    inFlightCommands.add(stopCmd.commandId);

    try {
      const targetCommandId =
        stopCmd.payload && typeof stopCmd.payload.targetCommandId === 'string'
          ? stopCmd.payload.targetCommandId.trim()
          : null;

      if (targetCommandId) {
        rememberHandledCommand(targetCommandId);
      }

      const matchesActiveWaterChange =
        Boolean(state.waterChange.activeCommandId) &&
        (!targetCommandId || state.waterChange.activeCommandId === targetCommandId);

      if (matchesActiveWaterChange) {
        state.pumps.pump1Status = 'OFF';
        state.pumps.pump2Status = 'OFF';
        state.waterChange.stopRequested = true;
        state.waterChange.stopReason = '[SIMULATED] Emergency STOP received';
        state.waterChange.status = 'STOPPED';
        state.waterChange.currentStep = 'STOPPED';
        wakeActiveSleeps();

        await reportWaterStatus({
          commandId: state.waterChange.activeCommandId,
          waterChangeStatus: 'STOPPED',
          currentStep: 'STOPPED',
          failureReason: '[SIMULATED] Stopped by emergency STOP command',
        });
      } else {
        // Also safely de-energize pumps locally if STOP had no specific target
        if (!targetCommandId) {
          state.pumps.pump1Status = 'OFF';
          state.pumps.pump2Status = 'OFF';
          feedAbortRequested = true;
          wakeActiveSleeps();
        }
      }

      await ackCommand(stopCmd.commandId, 'COMPLETED');
      rememberHandledCommand(stopCmd.commandId);
      log.warn(`Processed emergency STOP command (${stopCmd.commandId})`);
    } finally {
      inFlightCommands.delete(stopCmd.commandId);
    }
  }

  async function pollCommands() {
    if (!state.running || pollInFlight) return null;
    pollInFlight = true;
    const currentEpoch = epoch;

    try {
      const res = await apiRequest(
        'GET',
        `/device/${encodeURIComponent(deviceId)}/commands`
      );
      if (!res.ok) {
        log.warn(`Command poll failed (${res.status}): ${res.message}`);
        return res;
      }

      const commands =
        res.data && Array.isArray(res.data.commands) ? res.data.commands : [];
      if (commands.length === 0) {
        return res;
      }

      // Inspect ENTIRE command batch for STOP commands first
      const stopCommands = commands.filter((c) => c.command === 'STOP');
      const suppressedWaterChangeIds = new Set();

      for (const stopCmd of stopCommands) {
        if (
          stopCmd.payload &&
          typeof stopCmd.payload.targetCommandId === 'string' &&
          stopCmd.payload.targetCommandId.trim()
        ) {
          suppressedWaterChangeIds.add(stopCmd.payload.targetCommandId.trim());
        }
        await handleStopCommand(stopCmd);
      }

      for (const cmd of commands) {
        if (!state.running || epoch !== currentEpoch) break;
        if (cmd.command === 'STOP') continue;
        if (inFlightCommands.has(cmd.commandId) || handledCommands.has(cmd.commandId)) {
          continue;
        }

        if (cmd.command === 'WATER_CHANGE') {
          if (
            suppressedWaterChangeIds.has(cmd.commandId) ||
            (stopCommands.length > 0 && !stopCommands.some((s) => s.payload && s.payload.targetCommandId))
          ) {
            rememberHandledCommand(cmd.commandId);
            continue;
          }
          // Run sequentially in background without blocking subsequent STOP polls
          executeWaterChangeCommand(cmd, currentEpoch).catch((err) => {
            log.error(`Water-change execution error: ${err.message}`);
          });
        } else if (cmd.command === 'FEED') {
          executeFeedCommand(cmd, currentEpoch).catch((err) => {
            log.error(`Feed execution error: ${err.message}`);
          });
        }
      }

      return res;
    } finally {
      pollInFlight = false;
    }
  }

  async function start() {
    if (state.running) {
      return getState();
    }

    epoch += 1;
    const currentEpoch = epoch;
    state.running = true;
    state.pumps.pump1Status = 'OFF';
    state.pumps.pump2Status = 'OFF';
    state.waterChange = {
      status: 'IDLE',
      currentStep: 'NONE',
      progressPercent: 0,
      durationSeconds: 0,
      activeCommandId: null,
      stopRequested: false,
      stopReason: null,
    };

    log.info(`Starting mock ESP32 simulator against ${apiBaseUrl}`);

    // Send startup IDLE status only after local initialization sets pumps OFF
    await reportWaterStatus({
      commandId: null,
      waterChangeStatus: 'IDLE',
      currentStep: 'NONE',
      progressPercent: 0,
      durationSeconds: 0,
    });

    if (!state.running || epoch !== currentEpoch) {
      return getState();
    }

    await Promise.all([sendTelemetry(), syncSchedules()]);

    if (!state.running || epoch !== currentEpoch) {
      return getState();
    }

    await pollCommands();

    const sensorTimer = setInterval(() => {
      sendTelemetry().catch((err) => log.error(`Telemetry tick error: ${err.message}`));
    }, intervals.sensorIntervalMs);

    const pollTimer = setInterval(() => {
      pollCommands().catch((err) => log.error(`Poll tick error: ${err.message}`));
    }, intervals.commandPollIntervalMs);

    const scheduleTimer = setInterval(() => {
      syncSchedules()
        .then(() => checkAndRunAutonomousSchedules(new Date()))
        .catch((err) => log.error(`Schedule tick error: ${err.message}`));
    }, intervals.scheduleSyncIntervalMs);

    timers.push(sensorTimer, pollTimer, scheduleTimer);
    return getState();
  }

  async function stop() {
    epoch += 1;
    state.running = false;
    clearAllTimersAndSleeps();
    state.pumps.pump1Status = 'OFF';
    state.pumps.pump2Status = 'OFF';
    state.waterChange.activeCommandId = null;
    state.waterChange.stopRequested = false;
    inFlightCommands.clear();
    pollInFlight = false;
    telemetryInFlight = false;
    scheduleSyncInFlight = false;
    log.info('Stopped mock ESP32 simulator cleanly');
    return getState();
  }

  async function simulateReboot() {
    log.warn('Simulating ESP32 reboot/power cycle');
    await stop();
    handledCommands.clear();
    reportedOccurrences.clear();
    return start();
  }

  function triggerFault(fault = {}) {
    const type = String(fault.type || '').trim();
    if (type === 'ds18b20') {
      state.sensors.ds18b20Connected = Boolean(fault.connected);
      log.warn(`Simulated fault: ds18b20Connected=${state.sensors.ds18b20Connected}`);
    } else if (type === 'hcSr04') {
      state.sensors.hcSr04Connected = Boolean(fault.connected);
      log.warn(`Simulated fault: hcSr04Connected=${state.sensors.hcSr04Connected}`);
    } else if (type === 'turbidity') {
      state.sensors.turbidityConnected = Boolean(fault.connected);
      log.warn(`Simulated fault: turbidityConnected=${state.sensors.turbidityConnected}`);
    } else if (type === 'temperature' && Number.isFinite(Number(fault.value))) {
      state.temperature = Number(fault.value);
      log.warn(`Simulated temperature set to ${state.temperature}°C`);
    } else if (type === 'waterLevel' && Number.isFinite(Number(fault.value))) {
      state.aquariumLevel = Number(fault.value);
      log.warn(`Simulated aquariumLevel set to ${state.aquariumLevel}%`);
    } else if (type === 'freshTank' && Number.isFinite(Number(fault.value))) {
      state.freshTankLevel = Number(fault.value);
      log.warn(`Simulated freshTankLevel set to ${state.freshTankLevel}%`);
    } else if (type === 'wasteTank' && Number.isFinite(Number(fault.value))) {
      state.wasteTankLevel = Number(fault.value);
      log.warn(`Simulated wasteTankLevel set to ${state.wasteTankLevel}%`);
    }
    return getState();
  }

  function getState() {
    return {
      simulated: true,
      running: state.running,
      deviceId: state.deviceId,
      ipAddress: state.ipAddress,
      temperature: state.sensors.ds18b20Connected ? state.temperature : null,
      aquariumLevel: state.sensors.hcSr04Connected ? state.aquariumLevel : null,
      freshTankLevel: state.freshTankLevel,
      wasteTankLevel: state.wasteTankLevel,
      turbidityRaw: state.sensors.turbidityConnected ? state.turbidityRaw : null,
      sensors: { ...state.sensors },
      pumps: { ...state.pumps },
      waterChange: { ...state.waterChange },
      schedulesCount: state.schedules.length,
      lastError: state.lastError,
      activeTimerCount: timers.length,
    };
  }

  return {
    start,
    stop,
    triggerFault,
    simulateReboot,
    getState,
    // Exposed for deterministic unit/schedule testing without sleeping 60s
    _internals: {
      sendTelemetry,
      pollCommands,
      syncSchedules,
      checkAndRunAutonomousSchedules,
    },
  };
}

function startCli() {
  let simulator;
  try {
    simulator = createMockDeviceSimulator();
  } catch (err) {
    console.error(err.message);
    process.exit(1);
    return;
  }

  let rl = null;
  let shuttingDown = false;

  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n[SIMULATED] Received ${signal}, shutting down...`);
    if (rl) {
      rl.close();
      rl = null;
    }
    await simulator.stop();
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  simulator
    .start()
    .then(() => {
      if (process.stdin.isTTY) {
        rl = readline.createInterface({
          input: process.stdin,
          output: process.stdout,
          prompt: '[SIMULATED]> ',
        });
        console.log(
          '[SIMULATED] Commands: status | reboot | disconnect <ds18b20|hcSr04|turbidity> | reconnect <sensor> | quit'
        );
        rl.prompt();
        rl.on('line', async (line) => {
          const parts = String(line || '').trim().split(/\s+/);
          const cmd = (parts[0] || '').toLowerCase();
          if (cmd === 'status') {
            console.log(JSON.stringify(simulator.getState(), null, 2));
          } else if (cmd === 'reboot') {
            await simulator.simulateReboot();
          } else if (cmd === 'disconnect' && parts[1]) {
            simulator.triggerFault({ type: parts[1], connected: false });
          } else if (cmd === 'reconnect' && parts[1]) {
            simulator.triggerFault({ type: parts[1], connected: true });
          } else if (cmd === 'quit' || cmd === 'exit') {
            await shutdown('CLI_EXIT');
            return;
          }
          if (rl) rl.prompt();
        });
      }
    })
    .catch((err) => {
      console.error(`[SIMULATED] Startup failed: ${err.message}`);
      process.exit(1);
    });
}

if (require.main === module) {
  startCli();
}

module.exports = {
  createMockDeviceSimulator,
};
