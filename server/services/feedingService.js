const {
  APP_TIMEZONE,
  ERROR_CODES,
  MAX_FEED_CYCLES,
  MAX_FEED_PELLETS,
  PELLETS_PER_CYCLE,
} = require('../config/constants');
const { AppError } = require('../utils/apiResponse');

function resolveFeedQuantity({
  requestedPellets,
  cycles,
  rotations,
  portionSize,
  defaultCycles = 1,
} = {}) {
  const hasPellets =
    requestedPellets !== undefined && requestedPellets !== null && requestedPellets !== '';
  const rawCycles = cycles !== undefined ? cycles : rotations;
  const hasCycles = rawCycles !== undefined && rawCycles !== null && rawCycles !== '';
  const hasPortion = portionSize !== undefined && portionSize !== null && portionSize !== '';

  let resolvedCycles = defaultCycles;
  let resolvedPellets = defaultCycles * PELLETS_PER_CYCLE;
  let resolvedPortion = Number((defaultCycles * 1.5).toFixed(2));

  if (hasPortion) {
    const p = Number(portionSize);
    if (!Number.isFinite(p) || p <= 0 || p > 50) {
      throw new AppError(
        400,
        'portionSize must be between 0.1 and 50 grams',
        ERROR_CODES.VALIDATION_ERROR
      );
    }
    resolvedPortion = p;
  }

  if (hasPellets) {
    const pellets = Number(requestedPellets);
    if (
      !Number.isInteger(pellets) ||
      pellets < PELLETS_PER_CYCLE ||
      pellets > MAX_FEED_PELLETS ||
      pellets % PELLETS_PER_CYCLE !== 0
    ) {
      throw new AppError(
        400,
        `requestedPellets must be a multiple of ${PELLETS_PER_CYCLE} between ${PELLETS_PER_CYCLE} and ${MAX_FEED_PELLETS}`,
        ERROR_CODES.VALIDATION_ERROR
      );
    }
    resolvedPellets = pellets;
    resolvedCycles = pellets / PELLETS_PER_CYCLE;
    if (!hasPortion) {
      resolvedPortion = Number((resolvedCycles * 1.5).toFixed(2));
    }
  } else if (hasCycles) {
    const c = Number(rawCycles);
    if (!Number.isInteger(c) || c < 1 || c > MAX_FEED_CYCLES) {
      throw new AppError(
        400,
        `rotations/cycles must be an integer between 1 and ${MAX_FEED_CYCLES}`,
        ERROR_CODES.VALIDATION_ERROR
      );
    }
    resolvedCycles = c;
    resolvedPellets = c * PELLETS_PER_CYCLE;
    if (!hasPortion) {
      resolvedPortion = Number((resolvedCycles * 1.5).toFixed(2));
    }
  } else if (hasPortion) {
    resolvedCycles = Math.max(
      1,
      Math.min(MAX_FEED_CYCLES, Math.round(resolvedPortion / 1.5))
    );
    resolvedPellets = resolvedCycles * PELLETS_PER_CYCLE;
  }

  return {
    requestedPellets: resolvedPellets,
    cycles: resolvedCycles,
    portionSize: resolvedPortion,
  };
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function validateTimeZone(timeZone) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date());
    return timeZone;
  } catch (_err) {
    throw new AppError(
      400,
      `Invalid timezone: ${timeZone}`,
      ERROR_CODES.VALIDATION_ERROR
    );
  }
}

function getZonedParts(date, timeZone) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
    hourCycle: 'h23',
  });

  const parts = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== 'literal') {
      parts[part.type] = part.value;
    }
  }

  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    second: Number(parts.second),
    weekday: parts.weekday,
  };
}

function zonedDateTimeToUtcMs(year, month, day, hour, minute, timeZone) {
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const zonedAtGuess = getZonedParts(new Date(utcGuess), timeZone);
  const asUtcAtGuess = Date.UTC(
    zonedAtGuess.year,
    zonedAtGuess.month - 1,
    zonedAtGuess.day,
    zonedAtGuess.hour,
    zonedAtGuess.minute,
    zonedAtGuess.second,
    0
  );
  const offsetMs = asUtcAtGuess - utcGuess;
  return utcGuess - offsetMs;
}

function calculateNextFeeding(
  schedules,
  referenceDate = new Date(),
  timeZone = APP_TIMEZONE
) {
  const validTz = validateTimeZone(timeZone);
  const enabledSchedules = (schedules || []).filter(
    (s) =>
      s &&
      s.enabled === true &&
      typeof s.time === 'string' &&
      Array.isArray(s.daysOfWeek) &&
      s.daysOfWeek.length > 0
  );

  if (enabledSchedules.length === 0) {
    return null;
  }

  const nowMs = referenceDate.getTime();
  const nowParts = getZonedParts(referenceDate, validTz);

  let bestTargetMs = null;
  let bestSchedule = null;

  for (let dayOffset = 0; dayOffset <= 7; dayOffset += 1) {
    const candidateUtcDay = new Date(
      Date.UTC(nowParts.year, nowParts.month - 1, nowParts.day + dayOffset)
    );
    const y = candidateUtcDay.getUTCFullYear();
    const m = candidateUtcDay.getUTCMonth() + 1;
    const d = candidateUtcDay.getUTCDate();
    const weekday = WEEKDAYS[candidateUtcDay.getUTCDay()];

    for (const schedule of enabledSchedules) {
      if (!schedule.daysOfWeek.includes(weekday)) {
        continue;
      }

      const [hourStr, minuteStr] = schedule.time.split(':');
      const hour = Number(hourStr);
      const minute = Number(minuteStr);
      if (!Number.isFinite(hour) || !Number.isFinite(minute)) {
        continue;
      }

      const targetMs = zonedDateTimeToUtcMs(y, m, d, hour, minute, validTz);
      if (targetMs > nowMs && (bestTargetMs === null || targetMs < bestTargetMs)) {
        bestTargetMs = targetMs;
        bestSchedule = schedule;
      }
    }
  }

  if (bestTargetMs === null || !bestSchedule) {
    return null;
  }

  const countdownMs = Math.max(0, bestTargetMs - nowMs);
  return {
    scheduleId: bestSchedule._id || bestSchedule.scheduleId || null,
    label: bestSchedule.label,
    time: bestSchedule.time,
    portionSize: bestSchedule.portionSize,
    requestedPellets:
      bestSchedule.requestedPellets ||
      (bestSchedule.rotations || 1) * PELLETS_PER_CYCLE,
    rotations: bestSchedule.rotations,
    scheduledFor: new Date(bestTargetMs).toISOString(),
    countdownMs,
    countdownSeconds: Math.ceil(countdownMs / 1000),
    timeZone: validTz,
  };
}

module.exports = {
  calculateNextFeeding,
  resolveFeedQuantity,
};
