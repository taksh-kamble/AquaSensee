export function getTimeOfDayGreeting(date = new Date()) {
  const hour = date.getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

export function getFirstName(fullName, fallback = 'Aquarist') {
  if (!fullName || typeof fullName !== 'string') return fallback;
  const first = fullName.trim().split(/\s+/)[0];
  return first || fallback;
}

export function formatShortDate(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: '2-digit',
    year: 'numeric',
  });
}

export function formatRelativeTime(isoDate, neverLabel = 'Never synced') {
  if (!isoDate) return neverLabel;
  const ms = new Date(isoDate).getTime();
  if (Number.isNaN(ms)) return neverLabel;
  const diffMs = Date.now() - ms;
  if (diffMs < 60000) return 'Just now';
  const mins = Math.floor(diffMs / 60000);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function formatScheduleOrEventTime(isoDate) {
  if (!isoDate) return '—';
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return '—';

  const now = new Date();
  const isToday =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  const timeStr = date.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
  });

  if (isToday) {
    return `Today, ${timeStr}`;
  }

  const dayStr = date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
  return `${dayStr}, ${timeStr}`;
}

export function formatChartAxisTime(isoDate, range = '24h') {
  if (!isoDate) return '';
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return '';
  if (range === '7d' || range === '30d') {
    return date.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
    });
  }
  return date.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function formatCountdownShort(countdownSeconds) {
  if (!Number.isFinite(countdownSeconds) || countdownSeconds < 0) return '—';
  const totalMins = Math.floor(countdownSeconds / 60);
  if (totalMins < 1) return '< 1m';
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hours === 0) return `${String(mins).padStart(2, '0')}m`;
  return `${String(hours).padStart(2, '0')}h ${String(mins).padStart(2, '0')}m`;
}

export function getTemperatureStatus(temperature, device) {
  if (temperature === null || temperature === undefined || !Number.isFinite(Number(temperature))) {
    return { label: 'Unavailable', tone: 'neutral' };
  }
  const minT = device && Number.isFinite(device.minTempThreshold) ? device.minTempThreshold : 24;
  const maxT = device && Number.isFinite(device.maxTempThreshold) ? device.maxTempThreshold : 29;
  if (temperature < minT) return { label: 'Low', tone: 'warning' };
  if (temperature > maxT) return { label: 'High', tone: 'error' };
  return { label: 'Normal', tone: 'success' };
}

export function getWaterLevelStatus(waterLevel, device) {
  if (waterLevel === null || waterLevel === undefined || !Number.isFinite(Number(waterLevel))) {
    return { label: 'Unavailable', tone: 'neutral' };
  }
  const minSafe = device && Number.isFinite(device.minSafeLevelPercent) ? device.minSafeLevelPercent : 50;
  if (waterLevel < minSafe) return { label: 'Critical Low', tone: 'error' };
  if (waterLevel < minSafe + 10) return { label: 'Low Margin', tone: 'warning' };
  return { label: 'Optimal', tone: 'success' };
}

export function formatPelletsSummary(recordOrSchedule) {
  if (!recordOrSchedule) return '—';
  const pellets = Number(recordOrSchedule.requestedPellets);
  if (Number.isFinite(pellets) && pellets > 0) {
    const cycles = Math.max(1, Math.round(pellets / 3));
    return `${pellets} pellets (${cycles} ${cycles === 1 ? 'cycle' : 'cycles'})`;
  }
  if (recordOrSchedule.portionSize !== undefined && recordOrSchedule.portionSize !== null) {
    return `${recordOrSchedule.portionSize}g`;
  }
  return '—';
}

const TURBIDITY_CATEGORY_META = Object.freeze({
  GOOD: { tone: 'success', subText: 'Clear water (provisional ADC range)' },
  MODERATE: { tone: 'warning', subText: 'Moderate particles (provisional ADC range)' },
  POOR: { tone: 'warning', subText: 'Poor clarity (provisional ADC range)' },
  DIRTY: { tone: 'error', subText: 'High turbidity (provisional ADC range)' },
});

/**
 * Derives unified Water Quality / Clarity presentation matching ESP32 & backend
 * without introducing UNCAL into the UI or claiming scientific calibration.
 */
export function getClarityViewModel(reading, calibrationStatus = 'pending_physical_testing') {
  if (
    !reading ||
    !reading.turbidityConnected ||
    reading.turbidityQuality === 'SENSOR_ERROR'
  ) {
    return {
      state: 'unavailable',
      displayValue: 'Sensor Error',
      unit: '',
      badgeLabel: 'Disconnected',
      badgeTone: 'error',
      subText: 'Turbidity sensor disconnected or faulted',
    };
  }

  const quality = reading.turbidityQuality
    ? String(reading.turbidityQuality).toUpperCase()
    : null;
  const isProvisional = calibrationStatus === 'pending_physical_testing';

  if (quality && TURBIDITY_CATEGORY_META[quality]) {
    const meta = TURBIDITY_CATEGORY_META[quality];
    const hasCalibratedPct =
      !isProvisional &&
      reading.waterClarity !== null &&
      reading.waterClarity !== undefined;

    return {
      state: hasCalibratedPct ? 'ready' : 'provisional',
      displayValue: quality,
      unit: hasCalibratedPct ? ` · ${reading.waterClarity}%` : '',
      badgeLabel: isProvisional ? 'Provisional ADC' : quality,
      badgeTone: meta.tone,
      subText:
        reading.turbidityRaw !== null && reading.turbidityRaw !== undefined
          ? `Raw ADC ${reading.turbidityRaw} · ${isProvisional ? 'Not scientifically calibrated' : meta.subText}`
          : meta.subText,
    };
  }

  if (reading.waterClarity === null || reading.waterClarity === undefined) {
    const rawText =
      reading.turbidityRaw !== null && reading.turbidityRaw !== undefined
        ? `Raw ADC ${reading.turbidityRaw} · Not calibrated`
        : 'Awaiting reading';
    return {
      state: 'pending',
      displayValue: 'MODERATE',
      unit: '',
      badgeLabel: 'Provisional ADC',
      badgeTone: 'warning',
      subText: rawText,
    };
  }

  const clarity = Number(reading.waterClarity);
  const derivedLabel =
    clarity >= 75 ? 'GOOD' : clarity >= 50 ? 'MODERATE' : clarity >= 25 ? 'POOR' : 'DIRTY';
  return {
    state: 'ready',
    displayValue: derivedLabel,
    unit: ` · ${clarity}%`,
    badgeLabel: derivedLabel,
    badgeTone: clarity >= 75 ? 'success' : clarity >= 25 ? 'warning' : 'error',
    subText: clarity >= 75 ? 'Clear visibility' : 'Suspended particles detected',
  };
}

export function formatTime24to12(hhmm) {
  if (!hhmm || typeof hhmm !== 'string') return '—';
  const match = hhmm.trim().match(/^(\d{2}):(\d{2})$/);
  if (!match) return hhmm;
  const hour24 = Number(match[1]);
  const minute = match[2];
  const period = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${String(hour12).padStart(2, '0')}:${minute} ${period}`;
}

export function formatTimeOnly(isoDate) {
  if (!isoDate) return '—';
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDurationTimer(durationSeconds) {
  if (!Number.isFinite(durationSeconds) || durationSeconds < 0) return '00:00';
  const total = Math.floor(durationSeconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatDurationVerbose(durationSeconds) {
  if (!Number.isFinite(durationSeconds) || durationSeconds < 0) return '—';
  const total = Math.floor(durationSeconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
}
