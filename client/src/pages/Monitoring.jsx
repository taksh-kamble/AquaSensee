import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import SparklineChart from '../components/charts/SparklineChart';
import { TelemetryLineChart } from '../components/charts/TelemetryCharts';
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  EmptyState,
  LoadingSkeleton,
  StatusBadge,
} from '../components/ui';
import { POLLING_INTERVALS_MS } from '../config/constants';
import { useAuth } from '../context/AuthContext';
import { useDevices } from '../context/DeviceContext';
import usePolling from '../hooks/usePolling';
import { sensorApi } from '../services/api';
import {
  formatRelativeTime,
  getClarityViewModel,
  getTemperatureStatus,
  getWaterLevelStatus,
} from '../utils/formatters';

const RANGE_OPTIONS = Object.freeze([
  { key: '1h', label: 'Last 1 hour' },
  { key: '24h', label: 'Last 24 hours' },
  { key: '7d', label: 'Last 7 days' },
  { key: '30d', label: 'Last 30 days' },
]);

const PROBE_META = Object.freeze([
  {
    key: 'ds18b20',
    title: 'DS18B20',
    subtitle: 'Waterproof Temp Probe',
  },
  {
    key: 'hcSr04',
    title: 'HC-SR04',
    subtitle: 'Ultrasonic Level Sensor',
  },
  {
    key: 'turbidity',
    title: 'Turbidity Sensor',
    subtitle: 'Optical Clarity Probe',
  },
]);

function getProbeStyle(status) {
  const normalized = String(status || 'UNKNOWN').toUpperCase();
  if (normalized === 'CONNECTED') {
    return {
      iconBox: 'bg-success-container text-success',
      icon: 'check_circle',
      badgeTone: 'success',
      label: 'Connected',
    };
  }
  if (normalized === 'DISCONNECTED') {
    return {
      iconBox: 'bg-error-container text-error',
      icon: 'error',
      badgeTone: 'error',
      label: 'Disconnected',
    };
  }
  return {
    iconBox: 'bg-light-surface-container text-light-outline',
    icon: 'help',
    badgeTone: 'neutral',
    label: 'Unknown',
  };
}

export default function Monitoring() {
  const { user } = useAuth();
  const {
    devices,
    activeDeviceId,
    activeDevice,
    devicesLoading,
    deviceError,
    refreshDevices,
  } = useDevices();

  const [range, setRange] = useState('24h');
  const [latest, setLatest] = useState(null);
  const [latestLoading, setLatestLoading] = useState(false);
  const [latestError, setLatestError] = useState('');

  const [history, setHistory] = useState([]);
  const [summary, setSummary] = useState(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');

  useEffect(() => {
    setLatest(null);
    setLatestError('');
    setLatestLoading(Boolean(activeDeviceId));
    setHistory([]);
    setSummary(null);
    setHistoryError('');
    setHistoryLoading(Boolean(activeDeviceId));
  }, [activeDeviceId]);

  useEffect(() => {
    if (activeDeviceId) {
      setHistoryLoading(true);
      setHistoryError('');
    }
  }, [range, activeDeviceId]);

  const pollingEnabled = Boolean(user && activeDeviceId);

  // 1. Live latest telemetry: 5-second polling
  const fetchLatest = useCallback(
    async ({ signal, isStale }) => {
      if (!activeDeviceId) return;
      try {
        const res = await sensorApi.getLatest(activeDeviceId, { signal });
        if (isStale()) return;
        setLatest(res.data);
        setLatestError('');
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        if (!isStale()) {
          setLatestError(err.message || 'Failed to fetch latest sensor readings.');
        }
      } finally {
        if (!isStale()) setLatestLoading(false);
      }
    },
    [activeDeviceId]
  );

  const { triggerNow: refetchLatestNow } = usePolling(fetchLatest, {
    intervalMs: POLLING_INTERVALS_MS.NORMAL_MONITORING,
    enabled: pollingEnabled,
    deps: [activeDeviceId],
  });

  // 2. Device status: 10-second silent refresh
  const fetchDevicesSilent = useCallback(
    async ({ isStale }) => {
      if (isStale()) return;
      await refreshDevices({ silent: true });
    },
    [refreshDevices]
  );

  usePolling(fetchDevicesSilent, {
    intervalMs: 10000,
    enabled: pollingEnabled,
    deps: [activeDeviceId],
  });

  // 3. Detailed analytics history: fetch immediately on range/device change + 30s refresh
  const fetchHistory = useCallback(
    async ({ signal, isStale }) => {
      if (!activeDeviceId) return;
      try {
        const res = await sensorApi.getHistory(activeDeviceId, range, {
          signal,
        });
        if (isStale()) return;
        setHistory(
          res.data && Array.isArray(res.data.readings)
            ? res.data.readings
            : []
        );
        setSummary((res.data && res.data.summary) || null);
        setHistoryError('');
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        if (!isStale()) {
          setHistoryError(err.message || 'Failed to load sensor history.');
        }
      } finally {
        if (!isStale()) setHistoryLoading(false);
      }
    },
    [activeDeviceId, range]
  );

  const { triggerNow: refetchHistoryNow } = usePolling(fetchHistory, {
    intervalMs: 30000,
    enabled: pollingEnabled,
    deps: [activeDeviceId, range],
  });

  if (devicesLoading) {
    return (
      <div className="flex flex-col gap-6">
        <LoadingSkeleton rows={2} className="max-w-md" />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {[0, 1, 2].map((i) => (
            <Card key={i} className="p-6">
              <LoadingSkeleton rows={3} />
            </Card>
          ))}
        </div>
      </div>
    );
  }

  if (deviceError) {
    return (
      <AlertBanner
        tone="error"
        title="Unable to load aquariums"
        message={deviceError}
        action={
          <Button size="sm" variant="secondary" onClick={() => refreshDevices()}>
            Retry
          </Button>
        }
      />
    );
  }

  if (devices.length === 0 || !activeDevice) {
    return (
      <EmptyState
        icon="monitoring"
        title="No aquarium device selected"
        description="Connect or provision an aquarium controller in Settings to view live DS18B20 temperature, HC-SR04 level, turbidity clarity, and diagnostics."
        action={
          <Link to="/settings">
            <Button variant="primary" icon="settings">
              Go to Settings
            </Button>
          </Link>
        }
      />
    );
  }

  const reading = latest && latest.reading ? latest.reading : null;
  const connectionStatus =
    (latest && latest.connectionStatus) || activeDevice.connectionStatus || 'OFFLINE';
  const isOnline = connectionStatus === 'ONLINE';
  const outdated = Boolean(latest && latest.outdated) || !isOnline;

  const temperature = reading ? reading.temperature : null;
  const tempStatus = getTemperatureStatus(temperature, activeDevice);

  const waterLevel = reading ? reading.waterLevel : null;
  const levelStatus = getWaterLevelStatus(waterLevel, activeDevice);

  const clarityVm = getClarityViewModel(
    reading,
    latest && latest.calibrationStatus
  );

  const sparklineSlice = history.slice(-24);
  const hasCalibratedClarityHistory =
    summary && summary.avgWaterClarity !== null && summary.avgWaterClarity !== undefined;
  const hasRawTurbidityHistory = history.some(
    (item) => item.turbidityConnected && item.turbidityRaw !== null && item.turbidityRaw !== undefined
  );

  const sensorHealth =
    (latest && latest.sensorHealth) || activeDevice.sensorHealth || {};

  return (
    <div className="flex flex-col gap-6">
      {/* Page Header */}
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="font-headline text-headline-lg text-light-on-surface">
            Aquarium Monitoring
          </h2>
          <p className="font-body text-body-md text-light-on-surface-variant">
            Monitor your aquarium&apos;s environmental conditions.
          </p>
        </div>

        <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded bg-light-surface-container-lowest border border-light-outline-variant self-start sm:self-auto">
          <span
            className={`w-2 h-2 rounded-full ${
              isOnline ? 'bg-success' : 'bg-error'
            }`}
            aria-hidden="true"
          />
          <span className="font-label text-label-md text-light-on-surface">
            ESP32 Telemetry · {isOnline ? 'Connected' : 'Offline'}
          </span>
        </span>
      </section>

      {/* Error / Offline Stale Alerts */}
      {latestError ? (
        <AlertBanner
          tone="error"
          message={latestError}
          action={
            <Button size="sm" variant="secondary" onClick={refetchLatestNow}>
              Retry
            </Button>
          }
        />
      ) : !latestLoading && outdated ? (
        <AlertBanner
          tone="warning"
          title="Telemetry Outdated / Device Offline"
          message={`Last telemetry packet from ${activeDeviceId} was received ${formatRelativeTime(
            (latest && latest.lastSeenAt) || activeDevice.lastSeenAt,
            'never'
          )}. Live readings may be outdated until the ESP32 reconnects.`}
        />
      ) : null}

      {/* 3 Live Sensor Cards */}
      <section
        aria-label="Live sensor readings"
        className="grid grid-cols-1 md:grid-cols-3 gap-5 items-stretch"
      >
        {/* Water Temperature */}
        <Card className="h-full p-6 flex flex-col justify-between gap-4">
          <header className="flex items-start justify-between gap-3">
            <div>
              <h3 className="font-title text-title-sm text-light-on-surface-variant">
                Water Temperature
              </h3>
              <p className="font-display text-display-lg text-light-on-surface tabular-nums mt-1">
                {latestLoading
                  ? '—'
                  : temperature !== null
                    ? `${Number(temperature).toFixed(1)}°C`
                    : '—'}
              </p>
            </div>
            <span className="inline-flex items-center justify-center w-10 h-10 rounded-md bg-aqua-soft text-aqua-blue shrink-0">
              <span
                className="material-symbols-outlined text-[22px]"
                aria-hidden="true"
              >
                thermostat
              </span>
            </span>
          </header>

          <SparklineChart
            data={sparklineSlice}
            dataKey="temperature"
            stroke="#159BC4"
            ariaLabel="Temperature mini trend"
          />

          <footer className="flex items-center justify-between gap-2 pt-2 border-t border-light-outline-variant">
            <Badge tone={tempStatus.tone}>{tempStatus.label}</Badge>
            <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
              {reading
                ? `Updated ${formatRelativeTime(reading.timestamp)}`
                : 'No readings'}
            </span>
          </footer>
        </Card>

        {/* Water Level */}
        <Card className="h-full p-6 flex flex-col justify-between gap-4">
          <header className="flex items-start justify-between gap-3">
            <div>
              <h3 className="font-title text-title-sm text-light-on-surface-variant">
                Water Level
              </h3>
              <p className="font-display text-display-lg text-light-on-surface tabular-nums mt-1">
                {latestLoading
                  ? '—'
                  : waterLevel !== null
                    ? `${waterLevel}%`
                    : '—'}
              </p>
              {reading && reading.distanceCm !== null && reading.distanceCm !== undefined ? (
                <p className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums mt-0.5">
                  HC-SR04 distance: {Number(reading.distanceCm).toFixed(1)} cm
                </p>
              ) : null}
            </div>
            <span className="inline-flex items-center justify-center w-10 h-10 rounded-md bg-teal-soft text-ocean-teal shrink-0">
              <span
                className="material-symbols-outlined text-[22px]"
                aria-hidden="true"
              >
                water_drop
              </span>
            </span>
          </header>

          <SparklineChart
            data={sparklineSlice}
            dataKey="waterLevel"
            stroke="#16A995"
            ariaLabel="Water level mini trend"
          />

          <footer className="flex items-center justify-between gap-2 pt-2 border-t border-light-outline-variant">
            <Badge tone={levelStatus.tone}>{levelStatus.label}</Badge>
            <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
              {reading
                ? `Updated ${formatRelativeTime(reading.timestamp)}`
                : 'No readings'}
            </span>
          </footer>
        </Card>

        {/* Water Clarity (Calibrated % / Calibration Pending / Disconnected — never NTU) */}
        <Card className="h-full p-6 flex flex-col justify-between gap-4">
          <header className="flex items-start justify-between gap-3">
            <div>
              <h3 className="font-title text-title-sm text-light-on-surface-variant">
                Water Clarity
              </h3>
              <p
                className={`${
                  clarityVm.state === 'ready'
                    ? 'font-display text-display-lg'
                    : 'font-headline text-headline-lg'
                } text-light-on-surface tabular-nums mt-1`}
              >
                {latestLoading ? '—' : clarityVm.displayValue}
                {clarityVm.unit ? (
                  <span className="text-title-md text-light-on-surface-variant font-normal">
                    {clarityVm.unit}
                  </span>
                ) : null}
              </p>
            </div>
            <span className="inline-flex items-center justify-center w-10 h-10 rounded-md bg-aqua-soft text-aqua-blue shrink-0">
              <span
                className="material-symbols-outlined text-[22px]"
                aria-hidden="true"
              >
                opacity
              </span>
            </span>
          </header>

          {clarityVm.state === 'unavailable' ? (
            <div className="w-full h-11 flex items-center justify-center rounded bg-light-surface-container-low/60 border border-dashed border-light-outline-variant">
              <span className="font-mono text-mono-sm text-light-outline">
                Probe unavailable / disconnected
              </span>
            </div>
          ) : (
            <SparklineChart
              data={sparklineSlice}
              dataKey={clarityVm.state === 'ready' ? 'waterClarity' : 'turbidityRaw'}
              stroke="#006480"
              ariaLabel="Water clarity mini trend"
            />
          )}

          <footer className="flex items-center justify-between gap-2 pt-2 border-t border-light-outline-variant">
            <Badge tone={clarityVm.badgeTone}>{clarityVm.badgeLabel}</Badge>
            <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums truncate">
              {clarityVm.state === 'provisional' || clarityVm.state === 'pending'
                ? clarityVm.subText
                : reading
                  ? `Updated ${formatRelativeTime(reading.timestamp)}`
                  : 'No readings'}
            </span>
          </footer>
        </Card>
      </section>

      {/* Detailed Environmental Analytics Section */}
      <Card className="p-6 flex flex-col gap-6">
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h3 className="font-title text-title-lg text-light-on-surface">
              Detailed Environmental Analytics
            </h3>
            <p className="font-body text-body-sm text-light-on-surface-variant">
              Historical telemetry across temperature, water level, and optical clarity probes
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Time range filter"
            className="inline-flex flex-wrap items-center gap-1 p-1 rounded bg-light-surface-container-low border border-light-outline-variant"
          >
            {RANGE_OPTIONS.map((option) => {
              const selected = range === option.key;
              return (
                <button
                  key={option.key}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setRange(option.key)}
                  className={`px-3 py-1.5 rounded-sm text-label-md font-label transition-colors duration-state-change cursor-pointer ${
                    selected
                      ? 'bg-light-surface-container-lowest text-light-primary shadow-sm'
                      : 'text-light-on-surface-variant hover:text-light-on-surface'
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </header>

        {historyError ? (
          <AlertBanner
            tone="error"
            message={historyError}
            action={
              <Button size="sm" variant="secondary" onClick={refetchHistoryNow}>
                Retry
              </Button>
            }
          />
        ) : historyLoading && history.length === 0 ? (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="p-4 rounded-md bg-light-surface border border-light-outline-variant"
              >
                <LoadingSkeleton rows={4} />
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Temperature Analytics */}
            <div className="flex flex-col gap-2 p-4 rounded-md bg-light-surface border border-light-outline-variant">
              <div className="flex items-center justify-between gap-2">
                <span className="font-title text-title-sm text-light-on-surface">
                  Temperature (°C)
                </span>
                <span className="font-mono text-mono-sm text-light-primary tabular-nums">
                  {summary && summary.avgTemperature !== null
                    ? `Avg ${summary.avgTemperature}°C`
                    : 'No avg'}
                </span>
              </div>
              <TelemetryLineChart
                data={history}
                dataKey="temperature"
                unit="°C"
                range={range}
                stroke="#159BC4"
                heightClass="h-36"
                emptyMessage="No temperature data in this range."
                ariaLabel="Temperature analytics chart"
              />
            </div>

            {/* Water Level Analytics */}
            <div className="flex flex-col gap-2 p-4 rounded-md bg-light-surface border border-light-outline-variant">
              <div className="flex items-center justify-between gap-2">
                <span className="font-title text-title-sm text-light-on-surface">
                  Water Level (%)
                </span>
                <span className="font-mono text-mono-sm text-light-secondary tabular-nums">
                  {summary && summary.avgWaterLevel !== null
                    ? `Avg ${summary.avgWaterLevel}%`
                    : 'No avg'}
                </span>
              </div>
              <TelemetryLineChart
                data={history}
                dataKey="waterLevel"
                unit="%"
                range={range}
                stroke="#16A995"
                yDomain={[0, 100]}
                heightClass="h-36"
                emptyMessage="No water-level data in this range."
                ariaLabel="Water level analytics chart"
              />
            </div>

            {/* Water Clarity / Raw ADC Analytics (never labeled NTU) */}
            <div className="flex flex-col gap-2 p-4 rounded-md bg-light-surface border border-light-outline-variant">
              <div className="flex items-center justify-between gap-2">
                <span className="font-title text-title-sm text-light-on-surface">
                  {hasCalibratedClarityHistory
                    ? 'Water Clarity (%)'
                    : hasRawTurbidityHistory
                      ? 'Turbidity Raw (ADC)'
                      : 'Water Clarity (%)'}
                </span>
                <span className="font-mono text-mono-sm text-light-primary tabular-nums">
                  {hasCalibratedClarityHistory
                    ? `Avg ${summary.avgWaterClarity}%`
                    : hasRawTurbidityHistory
                      ? 'Calibration pending'
                      : 'Unavailable'}
                </span>
              </div>
              <TelemetryLineChart
                data={history}
                dataKey={
                  hasCalibratedClarityHistory ? 'waterClarity' : 'turbidityRaw'
                }
                unit={hasCalibratedClarityHistory ? '%' : ' ADC'}
                range={range}
                stroke="#006480"
                yDomain={hasCalibratedClarityHistory ? [0, 100] : ['auto', 'auto']}
                heightClass="h-36"
                emptyMessage="Turbidity sensor disconnected or calibration pending without raw data."
                ariaLabel="Water clarity analytics chart"
              />
            </div>
          </div>
        )}
      </Card>

      {/* Sensor Health & Hardware Diagnostics */}
      <Card className="p-6 flex flex-col gap-4">
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="font-title text-title-lg text-light-on-surface">
              Sensor Health &amp; Hardware Diagnostics
            </h3>
            <p className="font-body text-body-sm text-light-on-surface-variant">
              Real-time probe connectivity on ESP32 Controller ({activeDeviceId})
            </p>
          </div>
        </header>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {PROBE_META.map((probe) => {
            const rawStatus = sensorHealth[probe.key] || 'UNKNOWN';
            const style = getProbeStyle(rawStatus);
            return (
              <div
                key={probe.key}
                className="flex items-center justify-between gap-3 p-4 rounded-md bg-light-surface border border-light-outline-variant"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className={`inline-flex items-center justify-center w-9 h-9 rounded shrink-0 ${style.iconBox}`}
                  >
                    <span
                      className="material-symbols-outlined text-[20px]"
                      aria-hidden="true"
                    >
                      {style.icon}
                    </span>
                  </span>
                  <div className="min-w-0">
                    <p className="font-title text-title-sm text-light-on-surface">
                      {probe.title}
                    </p>
                    <p className="font-body text-body-sm text-light-on-surface-variant truncate">
                      {probe.subtitle}
                    </p>
                  </div>
                </div>
                <StatusBadge
                  status={rawStatus}
                  labelOverride={style.label}
                  className="shrink-0"
                />
              </div>
            );
          })}
        </div>

        {/* Warning Note for Disconnected / Malfunctioning Sensors */}
        <div
          role="note"
          className="flex items-start gap-3 p-4 rounded-md bg-warning-container/50 border border-warning-container"
        >
          <span
            className="material-symbols-outlined text-[20px] text-warning shrink-0 mt-0.5"
            aria-hidden="true"
          >
            warning
          </span>
          <div className="flex flex-col gap-0.5">
            <p className="font-label text-label-lg text-on-warning-container">
              Sensor Disconnect &amp; Fault Handling
            </p>
            <p className="font-body text-body-sm text-on-warning-container">
              If any probe loses signal or reports out-of-range readings,
              automated water changes pause immediately and an alert is
              dispatched. Verify GPIO wiring or recalibrate in Settings.
            </p>
          </div>
        </div>
      </Card>
    </div>
  );
}
