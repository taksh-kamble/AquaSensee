import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { TelemetryAreaChart } from '../components/charts/TelemetryCharts';
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  EmptyState,
  LoadingSkeleton,
  Modal,
  StatusBadge,
} from '../components/ui';
import {
  ALLOWED_FEED_PELLETS,
  PELLETS_PER_CYCLE,
  POLLING_INTERVALS_MS,
} from '../config/constants';
import { useAuth } from '../context/AuthContext';
import { useDevices } from '../context/DeviceContext';
import { useNotifications } from '../context/NotificationContext';
import usePolling from '../hooks/usePolling';
import {
  activityApi,
  feedingApi,
  sensorApi,
  waterApi,
} from '../services/api';
import {
  formatCountdownShort,
  formatRelativeTime,
  formatScheduleOrEventTime,
  formatShortDate,
  getClarityViewModel,
  getFirstName,
  getTemperatureStatus,
  getTimeOfDayGreeting,
  getWaterLevelStatus,
} from '../utils/formatters';

const CATEGORY_DOT = {
  FEEDING: 'bg-success',
  WATER_CHANGE: 'bg-ocean-teal',
  AI_ANALYSIS: 'bg-warning',
  SENSOR_EVENT: 'bg-aqua-blue',
};

export default function Dashboard() {
  const { user } = useAuth();
  const {
    devices,
    activeDeviceId,
    activeDevice,
    devicesLoading,
    deviceError,
    refreshDevices,
  } = useDevices();
  const { notifications, refreshNotifications } = useNotifications();

  const [latest, setLatest] = useState(null);
  const [latestLoading, setLatestLoading] = useState(false);
  const [latestError, setLatestError] = useState('');

  const [history24h, setHistory24h] = useState([]);
  const [history7d, setHistory7d] = useState([]);
  const [chartsLoading, setChartsLoading] = useState(false);
  const [hoveredTempPoint, setHoveredTempPoint] = useState(null);

  const [waterStatus, setWaterStatus] = useState(null);
  const [lastWaterChange, setLastWaterChange] = useState(null);

  const [feedingInfo, setFeedingInfo] = useState({
    nextFeeding: null,
    lastRecord: null,
    enabledCount: 0,
  });

  const [activities, setActivities] = useState([]);

  const [feedModalOpen, setFeedModalOpen] = useState(false);
  const [selectedFeedPellets, setSelectedFeedPellets] = useState(3);
  const [feedSubmitting, setFeedSubmitting] = useState(false);
  const [feedFeedback, setFeedFeedback] = useState(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Reset per-device state immediately on aquarium change to avoid stale display
  useEffect(() => {
    setLatest(null);
    setLatestError('');
    setLatestLoading(Boolean(activeDeviceId));
    setHistory24h([]);
    setHistory7d([]);
    setChartsLoading(Boolean(activeDeviceId));
    setHoveredTempPoint(null);
    setWaterStatus(null);
    setLastWaterChange(null);
    setFeedingInfo({ nextFeeding: null, lastRecord: null, enabledCount: 0 });
    setActivities([]);
    setSelectedFeedPellets(3);
    setFeedFeedback(null);
  }, [activeDeviceId]);

  useEffect(() => {
    if (!feedingInfo.nextFeeding || !feedingInfo.nextFeeding.scheduledFor) {
      return undefined;
    }
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [feedingInfo.nextFeeding]);

  const pollingEnabled = Boolean(user && activeDeviceId);
  const browserTimezone = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
      return 'UTC';
    }
  }, []);

  // 1. Latest sensor readings: 5-second polling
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
          setLatestError(err.message || 'Unable to load latest sensor readings.');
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

  // 3. Water status: 12-second polling (10-15s tier)
  const fetchWater = useCallback(
    async ({ signal, isStale }) => {
      if (!activeDeviceId) return;
      try {
        const [statusRes, histRes] = await Promise.all([
          waterApi.getStatus(activeDeviceId, { signal }),
          waterApi.getHistory(activeDeviceId, 1, { signal }),
        ]);
        if (isStale()) return;
        setWaterStatus(statusRes.data || null);
        const records =
          histRes.data && Array.isArray(histRes.data.records)
            ? histRes.data.records
            : [];
        setLastWaterChange(records[0] || null);
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    },
    [activeDeviceId]
  );

  usePolling(fetchWater, {
    intervalMs: 12000,
    enabled: pollingEnabled,
    deps: [activeDeviceId],
  });

  // 4. Historical charts: fetch on device change & refresh every 30s
  const fetchChartHistories = useCallback(
    async ({ signal, isStale }) => {
      if (!activeDeviceId) return;
      try {
        const [res24h, res7d] = await Promise.all([
          sensorApi.getHistory(activeDeviceId, '24h', { signal }),
          sensorApi.getHistory(activeDeviceId, '7d', { signal }),
        ]);
        if (isStale()) return;
        setHistory24h(
          res24h.data && Array.isArray(res24h.data.readings)
            ? res24h.data.readings
            : []
        );
        setHistory7d(
          res7d.data && Array.isArray(res7d.data.readings)
            ? res7d.data.readings
            : []
        );
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      } finally {
        if (!isStale()) setChartsLoading(false);
      }
    },
    [activeDeviceId]
  );

  usePolling(fetchChartHistories, {
    intervalMs: 30000,
    enabled: pollingEnabled,
    deps: [activeDeviceId],
  });

  // 5. Feeding information: 30-second polling
  const fetchFeeding = useCallback(
    async ({ signal, isStale }) => {
      if (!activeDeviceId) return;
      try {
        const [histRes, schedRes] = await Promise.all([
          feedingApi.getHistory(activeDeviceId, 5, browserTimezone, { signal }),
          feedingApi.listSchedules(activeDeviceId, browserTimezone, { signal }),
        ]);
        if (isStale()) return;
        const records =
          histRes.data && Array.isArray(histRes.data.records)
            ? histRes.data.records
            : [];
        const schedules =
          schedRes.data && Array.isArray(schedRes.data.schedules)
            ? schedRes.data.schedules
            : [];
        const nextFeeding =
          (schedRes.data && schedRes.data.nextFeeding) ||
          (histRes.data && histRes.data.nextFeeding) ||
          null;

        setFeedingInfo({
          nextFeeding,
          lastRecord: records[0] || null,
          enabledCount: schedules.filter((s) => s.enabled).length,
        });
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    },
    [activeDeviceId, browserTimezone]
  );

  const { triggerNow: refetchFeedingNow } = usePolling(fetchFeeding, {
    intervalMs: 30000,
    enabled: pollingEnabled,
    deps: [activeDeviceId],
  });

  // 6. Activity & notifications: 30-second polling
  const fetchActivityAndAlerts = useCallback(
    async ({ signal, isStale }) => {
      if (!activeDeviceId) return;
      try {
        const [actRes] = await Promise.all([
          activityApi.list({ deviceId: activeDeviceId, range: '7d' }, { signal }),
          refreshNotifications(activeDeviceId),
        ]);
        if (isStale()) return;
        const list =
          actRes.data && Array.isArray(actRes.data.activities)
            ? actRes.data.activities
            : [];
        setActivities(list.slice(0, 4));
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    },
    [activeDeviceId, refreshNotifications]
  );

  const { triggerNow: refetchActivityNow } = usePolling(fetchActivityAndAlerts, {
    intervalMs: 30000,
    enabled: pollingEnabled,
    deps: [activeDeviceId],
  });

  async function handleConfirmManualFeed() {
    if (!activeDeviceId) return;
    setFeedSubmitting(true);
    setFeedFeedback(null);
    try {
      await feedingApi.triggerManualFeed(activeDeviceId, selectedFeedPellets);
      setFeedModalOpen(false);
      setFeedFeedback({
        tone: 'success',
        message: `Manual feeding command (${selectedFeedPellets} pellets) queued for ${
          activeDevice ? activeDevice.name : activeDeviceId
        }.`,
      });
      refetchFeedingNow();
      refetchActivityNow();
    } catch (err) {
      setFeedModalOpen(false);
      setFeedFeedback({
        tone: 'error',
        message: err.message || 'Failed to queue manual feeding command.',
      });
    } finally {
      setFeedSubmitting(false);
    }
  }

  if (devicesLoading) {
    return (
      <div className="flex flex-col gap-6">
        <LoadingSkeleton rows={2} className="max-w-md" />
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5">
          {[0, 1, 2, 3].map((i) => (
            <Card key={i} className="p-5">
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
        icon="water_drop"
        title="No aquariums linked to your account"
        description="Provision or register an aquarium device (such as AQUA-01-ESP32) to begin viewing live temperature, water level, clarity telemetry, and feeding schedules."
        action={
          <Link to="/settings">
            <Button variant="primary" icon="settings">
              Open Settings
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
  const lastSeenAt = (latest && latest.lastSeenAt) || activeDevice.lastSeenAt;

  const temperature = reading ? reading.temperature : null;
  const tempStatus = getTemperatureStatus(temperature, activeDevice);
  const firstValidTempPoint = history24h.find(
    (p) => p && p.temperature !== null && p.temperature !== undefined && Number.isFinite(Number(p.temperature))
  );
  const tempDelta24h =
    firstValidTempPoint && temperature !== null && temperature !== undefined
      ? Number((temperature - Number(firstValidTempPoint.temperature)).toFixed(1))
      : null;

  const waterLevel =
    reading && reading.waterLevel !== undefined && reading.waterLevel !== null
      ? reading.waterLevel
      : waterStatus && waterStatus.aquariumLevel !== undefined
        ? waterStatus.aquariumLevel
        : null;
  const waterLevelStatus = getWaterLevelStatus(waterLevel, activeDevice);

  const clarityVm = getClarityViewModel(
    reading,
    latest && latest.calibrationStatus
  );

  const unreadDeviceAlert = notifications.find(
    (n) => n.deviceId === activeDeviceId && !n.read
  );

  const activeTempPoint =
    hoveredTempPoint ||
    (history24h.length > 0 ? history24h[history24h.length - 1] : null);

  return (
    <div className="flex flex-col gap-6">
      {/* Page Greeting Header */}
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="font-headline text-headline-lg text-light-on-surface">
            {getTimeOfDayGreeting()}, {getFirstName(user && user.fullName)}
          </h2>
          <p className="font-body text-body-md text-light-on-surface-variant">
            Here&apos;s what&apos;s happening in your aquarium today.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-light-surface-container-lowest border border-light-outline-variant text-light-on-surface-variant">
            <span
              className="material-symbols-outlined text-[16px]"
              aria-hidden="true"
            >
              calendar_today
            </span>
            <span className="font-label text-label-md tabular-nums">
              {formatShortDate()}
            </span>
          </span>
          <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded bg-light-surface-container-lowest border border-light-outline-variant">
            <span
              className={`w-2 h-2 rounded-full ${
                isOnline ? 'bg-success' : 'bg-error'
              }`}
              aria-hidden="true"
            />
            <span className="font-label text-label-md text-light-on-surface">
              {activeDevice.name} — {isOnline ? 'Connected' : 'Offline'}
            </span>
          </span>
        </div>
      </section>

      {/* Error / Offline / Feed Feedback Banners */}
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
      ) : !latestLoading && (!isOnline || (latest && latest.outdated)) ? (
        <AlertBanner
          tone="warning"
          title="Controller Offline"
          message={`${activeDevice.name} (${activeDeviceId}) has not synced recently. Displayed telemetry may be outdated until the device reconnects.`}
        />
      ) : null}

      {feedFeedback ? (
        <AlertBanner
          tone={feedFeedback.tone}
          message={feedFeedback.message}
          onDismiss={() => setFeedFeedback(null)}
        />
      ) : null}

      {/* Primary Metric Cards (4-column grid) */}
      <section
        aria-label="Primary aquarium metrics"
        className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5 items-stretch"
      >
        {/* Water Temperature */}
        <Card className="h-full p-5 flex flex-col justify-between gap-4">
          <header className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="font-label text-label-md text-light-on-surface-variant">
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
            <span className="inline-flex items-center justify-center w-9 h-9 rounded-md bg-aqua-soft text-light-primary shrink-0">
              <span
                className="material-symbols-outlined text-[20px]"
                aria-hidden="true"
              >
                thermostat
              </span>
            </span>
          </header>
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-light-outline-variant">
            <Badge tone={tempStatus.tone}>{tempStatus.label}</Badge>
            <span className="font-body text-body-sm text-light-secondary inline-flex items-center gap-1 tabular-nums">
              <span
                className="material-symbols-outlined text-[16px]"
                aria-hidden="true"
              >
                {tempDelta24h !== null && tempDelta24h < 0
                  ? 'trending_down'
                  : 'trending_up'}
              </span>
              {tempDelta24h !== null
                ? `${tempDelta24h > 0 ? '+' : ''}${tempDelta24h}°C (24h)`
                : 'No 24h delta'}
            </span>
          </div>
        </Card>

        {/* Water Level */}
        <Card className="h-full p-5 flex flex-col justify-between gap-4">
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
          <div className="flex flex-col gap-2 pt-2 border-t border-light-outline-variant">
            <div
              className="w-full h-2 rounded-full bg-light-surface-container overflow-hidden"
              role="progressbar"
              aria-valuenow={waterLevel !== null ? waterLevel : 0}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={`Water level ${waterLevel ?? 0}%`}
            >
              <div
                className="h-full bg-ocean-teal rounded-full transition-all duration-surface-enter"
                style={{ width: `${waterLevel !== null ? Math.min(100, Math.max(0, waterLevel)) : 0}%` }}
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <Badge tone={waterLevelStatus.tone}>
                {waterLevelStatus.label}
              </Badge>
              <span className="font-body text-body-sm text-light-on-surface-variant tabular-nums">
                Min safe {activeDevice.minSafeLevelPercent ?? 50}%
              </span>
            </div>
          </div>
        </Card>

        {/* Water Clarity (Calibrated % / Pending / Unavailable — never uncalibrated NTU) */}
        <Card className="h-full p-5 flex flex-col justify-between gap-4">
          <header className="flex items-start justify-between gap-3">
            <div className="min-w-0">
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
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-light-outline-variant">
            <Badge tone={clarityVm.badgeTone}>{clarityVm.badgeLabel}</Badge>
            <span className="font-body text-body-sm text-light-on-surface-variant truncate">
              {clarityVm.subText}
            </span>
          </div>
        </Card>

        {/* Device Status */}
        <Card className="h-full p-5 flex flex-col justify-between gap-4">
          <header className="flex items-start justify-between gap-3">
            <div>
              <h3 className="font-title text-title-sm text-light-on-surface-variant">
                Device Status
              </h3>
              <p className="font-display text-display-lg text-light-on-surface mt-1">
                {isOnline ? 'Online' : 'Offline'}
              </p>
            </div>
            <span
              className={`inline-flex items-center justify-center w-10 h-10 rounded-md shrink-0 ${
                isOnline
                  ? 'bg-success-container text-success'
                  : 'bg-error-container text-error'
              }`}
            >
              <span
                className="material-symbols-outlined text-[22px]"
                aria-hidden="true"
              >
                sensors
              </span>
            </span>
          </header>
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-light-outline-variant">
            <StatusBadge status={connectionStatus} />
            <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
              {lastSeenAt ? `Synced ${formatRelativeTime(lastSeenAt)}` : 'Never synced'}
            </span>
          </div>
        </Card>
      </section>

      {/* Charts Row: Temperature History + Water Level History */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        <Card className="lg:col-span-7 p-6 flex flex-col justify-between gap-4">
          <header className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-title text-title-md text-light-on-surface">
                Temperature History
              </h3>
              <p className="font-body text-body-sm text-light-on-surface-variant">
                Last 24 hours — Target range{' '}
                {activeDevice.minTempThreshold ?? 24}°C to{' '}
                {activeDevice.maxTempThreshold ?? 29}°C
              </p>
            </div>
            <div className="flex items-center gap-4">
              <span className="inline-flex items-center gap-1.5 text-body-sm text-light-on-surface-variant">
                <span
                  className="w-2.5 h-2.5 rounded-full bg-aqua-blue"
                  aria-hidden="true"
                />
                <span className="font-label text-label-md">Temp (°C)</span>
              </span>
              <span className="font-mono text-mono-sm px-2.5 py-1 rounded bg-aqua-soft text-light-on-primary-container tabular-nums">
                {activeTempPoint &&
                activeTempPoint.temperature !== null &&
                activeTempPoint.temperature !== undefined
                  ? `${formatScheduleOrEventTime(activeTempPoint.timestamp)} · ${Number(activeTempPoint.temperature).toFixed(1)}°C`
                  : 'No valid reading'}
              </span>
            </div>
          </header>

          {chartsLoading && history24h.length === 0 ? (
            <LoadingSkeleton rows={4} className="py-10" />
          ) : (
            <TelemetryAreaChart
              data={history24h}
              dataKey="temperature"
              unit="°C"
              range="24h"
              stroke="#159BC4"
              onPointHover={setHoveredTempPoint}
              emptyMessage="No temperature readings recorded in the last 24 hours."
              ariaLabel="Temperature history chart over the last 24 hours"
            />
          )}
        </Card>

        <Card className="lg:col-span-5 p-6 flex flex-col justify-between gap-4">
          <header className="flex items-center justify-between gap-3">
            <div>
              <h3 className="font-title text-title-md text-light-on-surface">
                Water Level History
              </h3>
              <p className="font-body text-body-sm text-light-on-surface-variant">
                7-day aquarium reservoir percentage
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5">
              <span
                className="w-2.5 h-2.5 rounded-full bg-ocean-teal"
                aria-hidden="true"
              />
              <span className="font-label text-label-md text-light-on-surface-variant">
                Level (%)
              </span>
            </span>
          </header>

          {chartsLoading && history7d.length === 0 ? (
            <LoadingSkeleton rows={4} className="py-10" />
          ) : (
            <TelemetryAreaChart
              data={history7d}
              dataKey="waterLevel"
              unit="%"
              range="7d"
              stroke="#16A995"
              yDomain={[0, 100]}
              emptyMessage="No water-level readings recorded in the last 7 days."
              ariaLabel="Water level history area chart over 7 days"
            />
          )}
        </Card>
      </section>

      {/* Control & Activity Row */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Feeding Overview */}
        <Card
          variant="action"
          className="lg:col-span-4 h-full p-6 flex flex-col justify-between gap-5"
        >
          <div className="flex flex-col gap-4">
            <header className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex items-center justify-center w-9 h-9 rounded-md bg-aqua-soft text-aqua-blue">
                  <span
                    className="material-symbols-outlined text-[20px]"
                    aria-hidden="true"
                  >
                    restaurant
                  </span>
                </span>
                <h3 className="font-title text-title-md text-light-on-surface">
                  Feeding Overview
                </h3>
              </div>
              <Badge tone={feedingInfo.enabledCount > 0 ? 'success' : 'neutral'}>
                {feedingInfo.enabledCount > 0 ? 'Active' : 'No Schedule'}
              </Badge>
            </header>

            <dl className="grid grid-cols-1 gap-3 pt-1">
              <div className="flex items-center justify-between py-2 border-b border-light-outline-variant">
                <dt className="font-body text-body-sm text-light-on-surface-variant">
                  Last Feeding
                </dt>
                <dd className="font-label text-label-lg text-light-on-surface tabular-nums">
                  {feedingInfo.lastRecord
                    ? formatScheduleOrEventTime(
                        feedingInfo.lastRecord.executedAt ||
                          feedingInfo.lastRecord.createdAt
                      )
                    : 'No records'}
                </dd>
              </div>
              <div className="flex items-center justify-between py-2 border-b border-light-outline-variant">
                <dt className="font-body text-body-sm text-light-on-surface-variant">
                  Next Scheduled
                </dt>
                <dd className="font-label text-label-lg text-light-on-surface tabular-nums">
                  {feedingInfo.nextFeeding
                    ? formatScheduleOrEventTime(feedingInfo.nextFeeding.scheduledFor)
                    : 'None scheduled'}
                </dd>
              </div>
              <div className="flex items-center justify-between py-2">
                <dt className="font-body text-body-sm text-light-on-surface-variant">
                  Next Countdown
                </dt>
                <dd className="font-mono text-mono-sm text-light-primary tabular-nums">
                  {feedingInfo.nextFeeding && feedingInfo.nextFeeding.scheduledFor
                    ? (() => {
                        const sec = Math.ceil(
                          (new Date(feedingInfo.nextFeeding.scheduledFor).getTime() - nowMs) / 1000
                        );
                        return sec <= 0 ? 'Due now' : formatCountdownShort(sec);
                      })()
                    : '—'}
                </dd>
              </div>
            </dl>
          </div>

          <footer className="pt-3 border-t border-light-outline-variant flex items-center justify-between gap-3">
            <Link
              to="/feeding"
              className="text-label-md font-label text-light-primary hover:underline"
            >
              View schedules
            </Link>
            <Button
              variant="primary"
              icon="play_arrow"
              onClick={() => setFeedModalOpen(true)}
            >
              Feed Now
            </Button>
          </footer>
        </Card>

        {/* Water Management Overview */}
        <Card
          variant="action"
          className="lg:col-span-4 h-full p-6 flex flex-col justify-between gap-5"
        >
          <div className="flex flex-col gap-4">
            <header className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex items-center justify-center w-9 h-9 rounded-md bg-teal-soft text-light-secondary">
                  <span
                    className="material-symbols-outlined text-[20px]"
                    aria-hidden="true"
                  >
                    water_drop
                  </span>
                </span>
                <h3 className="font-title text-title-md text-light-on-surface">
                  Water Management
                </h3>
              </div>
              <StatusBadge
                status={(waterStatus && waterStatus.waterChangeStatus) || 'IDLE'}
              />
            </header>

            <div className="flex flex-col gap-3.5 pt-1">
              {(() => {
                const lvl = waterStatus ? waterStatus.aquariumLevel : waterLevel;
                const hasVal = lvl !== null && lvl !== undefined;
                const clamped = hasVal ? Math.min(100, Math.max(0, Number(lvl))) : 0;
                return (
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-body text-body-sm text-light-on-surface-variant">
                        Aquarium Tank (HC-SR04)
                      </span>
                      <span className="font-label text-label-md text-light-on-surface tabular-nums">
                        {hasVal ? `${lvl}%` : '—'}
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-light-surface-container overflow-hidden">
                      <div
                        className="h-full bg-aqua-blue rounded-full transition-all duration-surface-enter"
                        style={{ width: `${clamped}%` }}
                      />
                    </div>
                  </div>
                );
              })()}

              <div className="flex items-center justify-between py-2 border-t border-light-outline-variant">
                <span className="font-body text-body-sm text-light-on-surface-variant">
                  External Buckets
                </span>
                <span className="font-body text-body-sm text-light-on-surface">
                  Manual check (no sensors)
                </span>
              </div>
              <div className="flex items-center justify-between py-1">
                <span className="font-body text-body-sm text-light-on-surface-variant">
                  Auto Water Change
                </span>
                <Badge tone={activeDevice.autoWaterChangeEnabled ? 'warning' : 'neutral'}>
                  {activeDevice.autoWaterChangeEnabled ? 'Enabled' : 'Disabled'}
                </Badge>
              </div>
            </div>
          </div>

          <footer className="pt-3 border-t border-light-outline-variant flex items-center justify-between gap-2">
            <span className="font-body text-body-sm text-light-on-surface-variant tabular-nums">
              {lastWaterChange
                ? `Last: ${formatRelativeTime(lastWaterChange.startedAt)}`
                : 'No water changes yet'}
            </span>
            <Link to="/water">
              <Button variant="secondary">Manage Water</Button>
            </Link>
          </footer>
        </Card>

        {/* Recent Activity & Alerts */}
        <Card className="lg:col-span-4 h-full p-6 flex flex-col justify-between gap-4">
          <div className="flex flex-col gap-4">
            <header className="flex items-center justify-between gap-3">
              <h3 className="font-title text-title-md text-light-on-surface">
                Recent Activity
              </h3>
              <Link
                to="/history"
                className="text-label-md font-label text-light-primary hover:underline"
              >
                View all
              </Link>
            </header>

            {unreadDeviceAlert ? (
              <div
                role="status"
                className="flex items-start gap-2.5 p-3 rounded bg-warning-container/60 border border-warning-container"
              >
                <span
                  className="material-symbols-outlined text-[18px] text-warning shrink-0 mt-0.5"
                  aria-hidden="true"
                >
                  info
                </span>
                <p className="font-body text-body-sm text-on-warning-container">
                  {unreadDeviceAlert.message}
                </p>
              </div>
            ) : null}

            {activities.length === 0 ? (
              <p className="font-body text-body-sm text-light-on-surface-variant py-4">
                No recent events logged for {activeDevice.name} yet.
              </p>
            ) : (
              <ul className="flex flex-col gap-3">
                {activities.map((item) => (
                  <li key={item.id} className="flex items-start gap-3">
                    <span
                      className={`w-2 h-2 rounded-full mt-2 shrink-0 ${
                        CATEGORY_DOT[item.category] || 'bg-aqua-blue'
                      }`}
                      aria-hidden="true"
                    />
                    <div className="flex-1 min-w-0">
                      <p className="font-body text-body-md text-light-on-surface truncate">
                        {item.description}
                      </p>
                      <p className="font-body text-body-sm text-light-on-surface-variant tabular-nums">
                        {formatScheduleOrEventTime(item.timestamp)} · {item.status}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>
      </section>

      {/* Confirmation Dialog for Feed Now */}
      <Modal
        open={feedModalOpen}
        onClose={() => !feedSubmitting && setFeedModalOpen(false)}
        title="Confirm Manual Feeding"
        subtitle={`${activeDevice.name} — Automated Dispenser`}
        variant="standard"
        footer={
          <>
            <Button
              variant="secondary"
              disabled={feedSubmitting}
              onClick={() => setFeedModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={feedSubmitting}
              onClick={handleConfirmManualFeed}
            >
              Dispense Now
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <p className="font-body text-body-md text-light-on-surface-variant">
            Select pellet quantity for{' '}
            <span className="font-label text-light-on-surface">
              {activeDevice.name}
            </span>
            . Each SG90 servo movement dispenses ~3 pellets.
          </p>
          <div className="grid grid-cols-4 gap-2">
            {ALLOWED_FEED_PELLETS.map((pellets) => {
              const selected = selectedFeedPellets === pellets;
              return (
                <button
                  key={pellets}
                  type="button"
                  onClick={() => setSelectedFeedPellets(pellets)}
                  className={`py-2 px-2 rounded border text-label-md font-label tabular-nums transition-colors cursor-pointer ${
                    selected
                      ? 'bg-aqua-soft border-aqua-blue text-light-on-primary-container font-semibold'
                      : 'bg-light-surface border-light-outline-variant text-light-on-surface hover:bg-light-surface-container-low'
                  }`}
                >
                  {pellets} pellets
                </button>
              );
            })}
          </div>
          <p className="font-mono text-mono-sm text-light-primary tabular-nums">
            Executes {Math.round(selectedFeedPellets / PELLETS_PER_CYCLE)} servo{' '}
            {Math.round(selectedFeedPellets / PELLETS_PER_CYCLE) === 1 ? 'movement' : 'movements'}
          </p>
        </div>
      </Modal>
    </div>
  );
}
