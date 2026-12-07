import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import TankGauge from '../components/TankGauge';
import {
  AlertBanner,
  Badge,
  Button,
  Card,
  EmptyState,
  LoadingSkeleton,
  Modal,
  StatusBadge,
  Table,
  ToggleSwitch,
} from '../components/ui';
import {
  ALLOWED_WATER_CHANGE_PERCENTAGES,
  POLLING_INTERVALS_MS,
} from '../config/constants';
import { useAuth } from '../context/AuthContext';
import { useDevices } from '../context/DeviceContext';
import usePolling from '../hooks/usePolling';
import { waterApi } from '../services/api';
import {
  formatDurationTimer,
  formatDurationVerbose,
  formatScheduleOrEventTime,
  getWaterLevelStatus,
} from '../utils/formatters';

const STEPPER_PILLS = [
  { key: 'IDLE', label: 'Idle' },
  { key: 'PREPARING', label: 'Preparing' },
  { key: 'DRAINING', label: 'Draining' },
  { key: 'REFILLING', label: 'Refilling' },
  { key: 'COMPLETED', label: 'Completed' },
  { key: 'FAILED', label: 'Failed' },
  { key: 'STOPPED', label: 'Stopped' },
];

const HISTORY_COLUMNS = [
  { key: 'datetime', label: 'Date & Time' },
  { key: 'volume', label: 'Volume Replaced' },
  { key: 'duration', label: 'Duration' },
  { key: 'status', label: 'Status' },
];

function resolveActiveStepperKey(waterChangeStatus, currentStep) {
  const status = String(waterChangeStatus || 'IDLE').toUpperCase();
  const step = String(currentStep || '').toUpperCase();

  if (status === 'IDLE') return 'IDLE';
  if (status === 'PENDING') return 'PREPARING';
  if (status === 'RUNNING') {
    if (step.includes('REFILL')) return 'REFILLING';
    if (step.includes('PREPAR')) return 'PREPARING';
    return 'DRAINING';
  }
  if (status === 'COMPLETED') return 'COMPLETED';
  if (status === 'FAILED' || status === 'EXPIRED') return 'FAILED';
  if (status === 'STOPPED') return 'STOPPED';
  return 'IDLE';
}

function formatCurrentStepLabel(waterChangeStatus, currentStep) {
  const status = String(waterChangeStatus || 'IDLE').toUpperCase();
  const step = currentStep ? String(currentStep) : 'NONE';

  if (status === 'IDLE') {
    return 'Awaiting user confirmation';
  }
  if (status === 'PENDING') {
    return `${step} — Queued, awaiting ESP32 acknowledgment`;
  }
  if (status === 'EXPIRED') {
    return 'EXPIRED — Controller did not acknowledge command';
  }
  return step;
}

export default function WaterManagement() {
  const { user } = useAuth();
  const {
    devices,
    activeDeviceId,
    activeDevice,
    devicesLoading,
    deviceError,
    refreshDevices,
    updateDevice,
  } = useDevices();

  const [waterStatus, setWaterStatus] = useState(null);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(false);
  const [statusError, setStatusError] = useState('');

  const [selectedPct, setSelectedPct] = useState(20);
  const [safetyConfirmed, setSafetyConfirmed] = useState(false);
  const [startModalOpen, setStartModalOpen] = useState(false);
  const [stopModalOpen, setStopModalOpen] = useState(false);
  const [startSubmitting, setStartSubmitting] = useState(false);
  const [stopSubmitting, setStopSubmitting] = useState(false);
  const [autoToggleSaving, setAutoToggleSaving] = useState(false);
  const [autoEnableModalOpen, setAutoEnableModalOpen] = useState(false);
  const [queuedStopCmdId, setQueuedStopCmdId] = useState(null);
  const [banner, setBanner] = useState(null);

  useEffect(() => {
    setWaterStatus(null);
    setHistory([]);
    setStatusError('');
    setLoading(Boolean(activeDeviceId));
    setSafetyConfirmed(false);
    setSelectedPct(20);
    setStartModalOpen(false);
    setStopModalOpen(false);
    setAutoEnableModalOpen(false);
    setQueuedStopCmdId(null);
    setBanner(null);
  }, [activeDeviceId]);

  const currentOpStatus = String(
    (waterStatus && waterStatus.waterChangeStatus) || 'IDLE'
  ).toUpperCase();
  const isActiveOperation = ['PENDING', 'RUNNING'].includes(currentOpStatus);
  const pollingEnabled = Boolean(user && activeDeviceId);

  // Clear pending-STOP banner once backend transitions out of active state or reports STOPPED
  useEffect(() => {
    if (queuedStopCmdId && !isActiveOperation) {
      setQueuedStopCmdId(null);
    }
  }, [queuedStopCmdId, isActiveOperation]);

  // 1. Live water status: 2s polling during active operation (or queued stop), 10s when idle
  const fetchWaterStatus = useCallback(
    async ({ signal, isStale }) => {
      if (!activeDeviceId) return;
      try {
        const res = await waterApi.getStatus(activeDeviceId, { signal });
        if (isStale()) return;
        setWaterStatus(res.data || null);
        setStatusError('');
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        if (!isStale()) {
          setStatusError(
            err.message || 'Unable to fetch water-change status.'
          );
        }
      } finally {
        if (!isStale()) setLoading(false);
      }
    },
    [activeDeviceId]
  );

  const { triggerNow: refetchStatusNow } = usePolling(fetchWaterStatus, {
    intervalMs:
      isActiveOperation || queuedStopCmdId
        ? POLLING_INTERVALS_MS.ACTIVE_WATER_CHANGE
        : 10000,
    enabled: pollingEnabled,
    deps: [activeDeviceId],
  });

  // 2. Water-change history: 5s while active, 15s when idle
  const fetchWaterHistory = useCallback(
    async ({ signal, isStale }) => {
      if (!activeDeviceId) return;
      try {
        const res = await waterApi.getHistory(activeDeviceId, 50, { signal });
        if (isStale()) return;
        setHistory(
          res.data && Array.isArray(res.data.records) ? res.data.records : []
        );
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    },
    [activeDeviceId]
  );

  const { triggerNow: refetchHistoryNow } = usePolling(fetchWaterHistory, {
    intervalMs: isActiveOperation ? 5000 : 15000,
    enabled: pollingEnabled,
    deps: [activeDeviceId],
  });

  // 3. Background device health / connectivity refresh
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

  async function handleConfirmStart() {
    if (!activeDeviceId) return;
    setStartSubmitting(true);
    setBanner(null);
    try {
      const res = await waterApi.start(
        activeDeviceId,
        selectedPct,
        safetyConfirmed
      );
      const cmdId =
        res.data && res.data.command ? res.data.command.commandId : '';
      setStartModalOpen(false);
      setSafetyConfirmed(false);
      setBanner({
        tone: 'info',
        message: `Water-change command (${selectedPct}%${
          cmdId ? ` · ${cmdId}` : ''
        }) queued as PENDING. Pumps remain inactive until the ESP32 acknowledges and starts the cycle.`,
      });
      await Promise.all([refetchStatusNow(), refetchHistoryNow()]);
    } catch (err) {
      setStartModalOpen(false);
      setBanner({
        tone: 'error',
        message: err.message || 'Unable to start water-change operation.',
      });
    } finally {
      setStartSubmitting(false);
    }
  }

  async function handleToggleAutoWaterChange(nextEnabled) {
    if (!activeDeviceId) return;
    if (nextEnabled) {
      setAutoEnableModalOpen(true);
      return;
    }
    setAutoToggleSaving(true);
    setBanner(null);
    try {
      await updateDevice(activeDeviceId, { autoWaterChangeEnabled: false });
      setBanner({
        tone: 'info',
        message: 'Automatic water change disabled for this aquarium.',
      });
    } catch (err) {
      setBanner({
        tone: 'error',
        message: err.message || 'Failed to disable automatic water change.',
      });
    } finally {
      setAutoToggleSaving(false);
    }
  }

  async function handleConfirmEnableAutoWaterChange() {
    if (!activeDeviceId) return;
    setAutoToggleSaving(true);
    setBanner(null);
    try {
      await updateDevice(activeDeviceId, { autoWaterChangeEnabled: true });
      setAutoEnableModalOpen(false);
      setBanner({
        tone: 'warning',
        title: 'Automatic Water Change Preference Enabled',
        message:
          'Backend preference saved. Firmware still requires ENABLE_WATER_PUMPS = true and TURBIDITY_THRESHOLDS_VERIFIED = true in config.h after physical hardware safety verification.',
      });
    } catch (err) {
      setAutoEnableModalOpen(false);
      setBanner({
        tone: 'error',
        message: err.message || 'Failed to enable automatic water change.',
      });
    } finally {
      setAutoToggleSaving(false);
    }
  }

  async function handleConfirmEmergencyStop() {
    if (!activeDeviceId) return;
    setStopSubmitting(true);
    setBanner(null);
    try {
      const res = await waterApi.stop(activeDeviceId);
      const cmdId =
        res.data && res.data.command ? res.data.command.commandId : 'STOP';
      setStopModalOpen(false);
      setQueuedStopCmdId(cmdId);
      setBanner({
        tone: 'warning',
        title: 'Emergency Stop Queued',
        message: `Stop command (${cmdId}) queued and awaiting ESP32 acknowledgment. Pump telemetry reflects the latest reported device status until acknowledged.`,
      });
      await Promise.all([refetchStatusNow(), refetchHistoryNow()]);
    } catch (err) {
      setStopModalOpen(false);
      setBanner({
        tone: 'error',
        message: err.message || 'Failed to queue emergency stop command.',
      });
    } finally {
      setStopSubmitting(false);
    }
  }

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
        icon="water_drop"
        title="No aquarium device selected"
        description="Provision or select an aquarium controller in Settings to monitor tank levels and control automated water replacement."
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

  const isOnline = activeDevice.connectionStatus === 'ONLINE';
  const hcDisconnected =
    activeDevice.sensorHealth &&
    activeDevice.sensorHealth.hcSr04 === 'DISCONNECTED';

  const aquariumLevel = waterStatus ? waterStatus.aquariumLevel : null;

  const aquariumStatus = getWaterLevelStatus(aquariumLevel, activeDevice);
  const aquariumLiters =
    aquariumLevel !== null &&
    aquariumLevel !== undefined &&
    Number.isFinite(activeDevice.capacityLiters)
      ? Math.round((Number(aquariumLevel) * activeDevice.capacityLiters) / 100)
      : null;

  const minSafe = activeDevice.minSafeLevelPercent ?? 50;
  const hasAquariumLevel =
    aquariumLevel !== null &&
    aquariumLevel !== undefined &&
    Number.isFinite(Number(aquariumLevel));
  const projectedLevel = hasAquariumLevel
    ? Number(aquariumLevel) - selectedPct
    : null;
  const projectedUnsafe =
    projectedLevel !== null && projectedLevel < minSafe;
  const estimatedVolume = Number.isFinite(activeDevice.capacityLiters)
    ? ((activeDevice.capacityLiters * selectedPct) / 100).toFixed(1)
    : null;

  const activeStepperKey = resolveActiveStepperKey(
    currentOpStatus,
    waterStatus && waterStatus.currentStep
  );
  const progressPercent =
    waterStatus && Number.isFinite(Number(waterStatus.progressPercent))
      ? Math.min(100, Math.max(0, Number(waterStatus.progressPercent)))
      : 0;
  const pump1On = waterStatus && waterStatus.pump1Status === 'ON';
  const pump2On = waterStatus && waterStatus.pump2Status === 'ON';
  const latestRecord = history[0] || null;

  return (
    <div className="flex flex-col gap-6">
      {/* Page Header */}
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="font-headline text-headline-lg text-light-on-surface">
            Water Management
          </h2>
          <p className="font-body text-body-md text-light-on-surface-variant">
            Monitor tank levels and manage controlled water replacement.
          </p>
        </div>
        <StatusBadge status={activeDevice.connectionStatus} />
      </section>

      {/* Offline / Sensor Disconnect / Error / Status Banners */}
      {!isOnline ? (
        <AlertBanner
          tone="warning"
          title="Controller Offline"
          message={`${activeDevice.name} (${activeDeviceId}) is offline. Queued commands cannot begin until the ESP32 reconnects, and tank gauges show the last reported telemetry.`}
        />
      ) : null}

      {hcDisconnected ? (
        <AlertBanner
          tone="error"
          title="HC-SR04 Level Sensor Disconnected"
          message="Continuous ultrasonic level feedback is disconnected. Automated water changes are unsafe and disabled at the controller interlock until resolved."
        />
      ) : null}

      {statusError ? (
        <AlertBanner
          tone="error"
          message={statusError}
          action={
            <Button size="sm" variant="secondary" onClick={refetchStatusNow}>
              Retry
            </Button>
          }
        />
      ) : null}

      {banner ? (
        <AlertBanner
          tone={banner.tone}
          title={banner.title}
          message={banner.message}
          onDismiss={() => setBanner(null)}
        />
      ) : null}

      {/* Aquarium Level Gauge + External Bucket Safety Notices + Auto Mode */}
      <section
        aria-label="Tank level and bucket safety status"
        className="grid grid-cols-1 md:grid-cols-3 gap-5 items-stretch"
      >
        <TankGauge
          subtitle="HC-SR04 Ultrasonic Sensor"
          title="Aquarium Tank"
          level={aquariumLevel}
          badgeTone={aquariumStatus.tone}
          badgeLabel={
            aquariumLiters !== null
              ? `${aquariumStatus.label} · ${aquariumLiters}L`
              : aquariumStatus.label
          }
          fillClass="bg-aqua-blue/85"
        />

        <Card className="p-5 flex flex-col justify-between gap-4">
          <header className="flex items-start justify-between gap-2">
            <div>
              <p className="font-label text-label-sm text-light-on-surface-variant">
                External Buckets (No Float Sensors)
              </p>
              <h3 className="font-title text-title-md text-light-on-surface mt-0.5">
                Prototype Safety Limits
              </h3>
            </div>
            <Badge tone="warning">Manual Check</Badge>
          </header>
          <p className="font-body text-body-sm text-light-on-surface-variant">
            This prototype measures only the main aquarium level via HC-SR04. It
            cannot detect whether the prepared refill bucket is empty or the
            waste bucket is full.
          </p>
          <div className="pt-2 border-t border-light-outline-variant font-body text-body-sm text-light-on-surface">
            Protected by max pump runtime, stall detection, and sequential
            single-pump interlocks.
          </div>
        </Card>

        <Card className="p-5 flex flex-col justify-between gap-4">
          <header className="flex items-start justify-between gap-3">
            <div>
              <p className="font-label text-label-sm text-light-on-surface-variant">
                Turbidity &amp; Evaporation Rules
              </p>
              <h3 className="font-title text-title-md text-light-on-surface mt-0.5">
                Automatic Water Change
              </h3>
            </div>
            <ToggleSwitch
              checked={Boolean(activeDevice.autoWaterChangeEnabled)}
              disabled={autoToggleSaving}
              ariaLabel="Enable automatic water changes"
              onChange={handleToggleAutoWaterChange}
            />
          </header>
          <p className="font-body text-body-sm text-light-on-surface-variant">
            {activeDevice.autoWaterChangeEnabled
              ? 'Enabled: ESP32 may trigger 10% change on sustained POOR/DIRTY turbidity (if thresholds verified) or refill-only on evaporation.'
              : 'Disabled (recommended until pump hardware, bucket capacity, and turbidity calibration are physically verified).'}
          </p>
          <div className="pt-2 border-t border-light-outline-variant flex items-center justify-between">
            <Badge tone={activeDevice.autoWaterChangeEnabled ? 'warning' : 'neutral'}>
              {activeDevice.autoWaterChangeEnabled ? 'Auto Armed' : 'Auto Off'}
            </Badge>
            <span className="font-mono text-mono-sm text-light-on-surface-variant">
              Min safe: {minSafe}%
            </span>
          </div>
        </Card>
      </section>

      {/* Water-Change Control Card + Live Operation Status Panel */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Water-Change Control Card (6 cols) */}
        <Card
          variant="action"
          className="lg:col-span-6 p-6 flex flex-col justify-between gap-5"
        >
          <div className="flex flex-col gap-5">
            <header className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-title text-title-lg text-light-on-surface">
                  Start Water Change
                </h3>
                <p className="font-body text-body-sm text-light-on-surface-variant mt-0.5">
                  Select replacement volume and confirm safety checks before
                  queuing pumps.
                </p>
              </div>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-warning-container text-on-warning-container shrink-0">
                <span
                  className="material-symbols-outlined text-[15px]"
                  aria-hidden="true"
                >
                  shield
                </span>
                <span className="font-label text-label-sm">
                  Safety Interlock
                </span>
              </span>
            </header>

            {/* Volume Selector (strictly 10, 20, 25, 30) */}
            <fieldset className="flex flex-col gap-2">
              <legend className="font-label text-label-md text-light-on-surface">
                Water Replacement Percentage
              </legend>
              <div className="grid grid-cols-4 gap-2.5">
                {ALLOWED_WATER_CHANGE_PERCENTAGES.map((pct) => (
                  <label key={pct} className="cursor-pointer">
                    <input
                      type="radio"
                      name="wc-pct"
                      value={pct}
                      checked={selectedPct === pct}
                      disabled={isActiveOperation}
                      onChange={() => setSelectedPct(pct)}
                      className="sr-only peer"
                    />
                    <div className="py-2.5 text-center rounded border border-light-outline-variant bg-light-surface text-label-lg font-label text-light-on-surface peer-checked:bg-aqua-soft peer-checked:border-aqua-blue peer-checked:text-light-on-primary-container peer-disabled:opacity-60 tabular-nums transition-colors duration-state-change">
                      {pct}%
                    </div>
                  </label>
                ))}
              </div>
              <p className="font-body text-body-sm text-light-on-surface-variant tabular-nums">
                Estimated replacement:{' '}
                <span className="font-label text-light-on-surface">
                  {estimatedVolume ? `${estimatedVolume} L` : '—'}
                </span>{' '}
                · Min safe level:{' '}
                <span className="font-label text-light-on-surface">
                  {minSafe}%
                </span>
              </p>
            </fieldset>

            {/* Projected Safety Validation Notice */}
            {!hasAquariumLevel ? (
              <AlertBanner
                tone="warning"
                message="An active HC-SR04 aquarium water-level reading is required by the backend before starting a water change."
              />
            ) : projectedUnsafe ? (
              <AlertBanner
                tone="error"
                message={`Selecting ${selectedPct}% from ${aquariumLevel}% projects ${projectedLevel}%, which falls below your minimum safe threshold (${minSafe}%). Choose a smaller percentage.`}
              />
            ) : null}

            {/* Safety Confirmation Checkbox */}
            <label className="flex items-start gap-3 p-3.5 rounded-md bg-light-surface border border-light-outline-variant cursor-pointer">
              <input
                id="wc-safety-check"
                type="checkbox"
                checked={safetyConfirmed}
                disabled={isActiveOperation}
                onChange={(e) => setSafetyConfirmed(e.target.checked)}
                className="mt-0.5 rounded border-light-outline-variant text-light-primary focus:ring-aqua-blue"
              />
              <span className="font-body text-body-md text-light-on-surface">
                I confirm the prepared water bucket has sufficient clean water
                and the waste bucket has enough empty space.
              </span>
            </label>
          </div>

          <footer className="pt-3 border-t border-light-outline-variant flex flex-wrap items-center justify-between gap-3">
            <Button
              variant="destructive"
              icon="stop_circle"
              disabled={stopSubmitting}
              onClick={() => setStopModalOpen(true)}
            >
              Stop Operation
            </Button>

            <Button
              variant="primary"
              icon="play_arrow"
              disabled={
                !safetyConfirmed || isActiveOperation || startSubmitting
              }
              onClick={() => setStartModalOpen(true)}
            >
              Start Water Change
            </Button>
          </footer>
        </Card>

        {/* Live Operation Status Panel (6 cols) */}
        <Card className="lg:col-span-6 p-6 flex flex-col justify-between gap-5">
          <div className="flex flex-col gap-4">
            <header className="flex items-center justify-between gap-3">
              <div>
                <h3 className="font-title text-title-lg text-light-on-surface">
                  Live Operation Status
                </h3>
                <p className="font-body text-body-sm text-light-on-surface-variant">
                  Real-time pump telemetry and state machine (
                  {isActiveOperation || queuedStopCmdId ? '2s poll' : '10s poll'})
                </p>
              </div>
              <StatusBadge status={currentOpStatus} />
            </header>

            {queuedStopCmdId ? (
              <AlertBanner
                tone="warning"
                message={`STOP command ${queuedStopCmdId} queued — waiting for ESP32 acknowledgment.`}
              />
            ) : null}

            {/* 7-State Stepper Pills */}
            <div
              className="flex flex-wrap items-center gap-1.5"
              aria-label="Operation states"
            >
              {STEPPER_PILLS.map((step) => {
                const isCurrent = activeStepperKey === step.key;
                let pillClass =
                  'bg-light-surface text-light-outline';
                if (isCurrent) {
                  if (step.key === 'FAILED') {
                    pillClass =
                      'bg-error-container text-on-error-container font-semibold';
                  } else if (step.key === 'STOPPED') {
                    pillClass =
                      'bg-warning-container text-on-warning-container font-semibold';
                  } else if (step.key === 'COMPLETED') {
                    pillClass =
                      'bg-success-container text-on-success-container font-semibold';
                  } else {
                    pillClass =
                      'bg-aqua-soft text-light-on-primary-container font-semibold';
                  }
                }
                return (
                  <span
                    key={step.key}
                    aria-current={isCurrent ? 'step' : undefined}
                    className={`font-label text-label-sm px-2.5 py-1 rounded-full ${pillClass}`}
                  >
                    {step.label}
                  </span>
                );
              })}
            </div>

            {/* Backend Progress Bar */}
            <div className="flex flex-col gap-1.5 p-4 rounded-md bg-light-surface border border-light-outline-variant">
              <div className="flex items-center justify-between gap-2">
                <span className="font-label text-label-md text-light-on-surface">
                  Current Step:{' '}
                  {loading && !waterStatus
                    ? 'Loading...'
                    : formatCurrentStepLabel(
                        currentOpStatus,
                        waterStatus && waterStatus.currentStep
                      )}
                </span>
                <span className="font-mono text-mono-sm text-light-on-surface tabular-nums shrink-0">
                  {progressPercent}%
                </span>
              </div>
              <div
                className="w-full h-2 rounded-full bg-light-surface-container overflow-hidden"
                role="progressbar"
                aria-valuenow={progressPercent}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label={`Water change progress ${progressPercent}%`}
              >
                <div
                  className={`h-full rounded-full transition-all duration-surface-enter ${
                    currentOpStatus === 'FAILED'
                      ? 'bg-error'
                      : currentOpStatus === 'COMPLETED'
                        ? 'bg-success'
                        : 'bg-aqua-blue'
                  }`}
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
            </div>

            {['FAILED', 'EXPIRED'].includes(currentOpStatus) &&
            latestRecord &&
            latestRecord.failureReason ? (
              <AlertBanner
                tone="error"
                message={latestRecord.failureReason}
              />
            ) : null}

            {/* Pump & Duration Grid */}
            <dl className="grid grid-cols-3 gap-3">
              <div className="p-3 rounded-md bg-light-surface border border-light-outline-variant">
                <dt className="font-label text-label-sm text-light-on-surface-variant">
                  Pump 1 (Drain)
                </dt>
                <dd
                  className={`font-label text-label-lg mt-1 ${
                    pump1On ? 'text-aqua-blue' : 'text-light-on-surface'
                  }`}
                >
                  {pump1On ? 'Running (ON)' : 'Off (Standby)'}
                </dd>
              </div>
              <div className="p-3 rounded-md bg-light-surface border border-light-outline-variant">
                <dt className="font-label text-label-sm text-light-on-surface-variant">
                  Pump 2 (Refill)
                </dt>
                <dd
                  className={`font-label text-label-lg mt-1 ${
                    pump2On ? 'text-ocean-teal' : 'text-light-on-surface'
                  }`}
                >
                  {pump2On ? 'Running (ON)' : 'Off (Standby)'}
                </dd>
              </div>
              <div className="p-3 rounded-md bg-light-surface border border-light-outline-variant">
                <dt className="font-label text-label-sm text-light-on-surface-variant">
                  Duration
                </dt>
                <dd className="font-mono text-mono-sm text-light-on-surface mt-1 tabular-nums">
                  {formatDurationTimer(
                    waterStatus ? waterStatus.durationSeconds : 0
                  )}
                </dd>
              </div>
            </dl>
          </div>
        </Card>
      </section>

      {/* Water-Change History Table */}
      <section className="flex flex-col gap-3">
        <h3 className="font-title text-title-lg text-light-on-surface">
          Water-Change History
        </h3>
        <Table
          columns={HISTORY_COLUMNS}
          loading={loading && history.length === 0}
          isEmpty={!loading && history.length === 0}
          emptyMessage={`No water-change operations recorded for ${activeDevice.name} yet.`}
        >
          {history.map((rec) => (
            <tr key={rec._id} className="hover:bg-light-surface-container-low">
              <td className="px-5 py-4 tabular-nums">
                <span className="font-body text-body-md">
                  {formatScheduleOrEventTime(rec.startedAt || rec.createdAt)}
                </span>
              </td>
              <td className="px-5 py-4 tabular-nums">
                <span className="font-body text-body-md">
                  {rec.percentage}% (
                  {rec.estimatedVolumeLiters !== null &&
                  rec.estimatedVolumeLiters !== undefined
                    ? `${rec.estimatedVolumeLiters} L`
                    : '—'}
                  )
                </span>
              </td>
              <td className="px-5 py-4 tabular-nums">
                <span className="font-mono text-mono-sm">
                  {formatDurationVerbose(rec.durationSeconds)}
                </span>
              </td>
              <td className="px-5 py-4">
                <div className="flex flex-col gap-1 items-start">
                  <StatusBadge status={rec.status} />
                  {rec.failureReason ? (
                    <span className="font-body text-body-sm text-light-on-surface-variant">
                      {rec.failureReason}
                    </span>
                  ) : null}
                </div>
              </td>
            </tr>
          ))}
        </Table>
      </section>

      {/* Safety Confirmation Dialog for Water Change */}
      <Modal
        open={startModalOpen}
        onClose={() => !startSubmitting && setStartModalOpen(false)}
        title="Confirm Water Replacement"
        variant="alert"
        icon="warning"
        iconTone="warning"
        footer={
          <>
            <Button
              variant="secondary"
              disabled={startSubmitting}
              onClick={() => setStartModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={startSubmitting}
              onClick={handleConfirmStart}
            >
              Confirm &amp; Start
            </Button>
          </>
        }
      >
        <p className="font-body text-body-md text-light-on-surface-variant">
          Queue a{' '}
          <span className="font-label text-light-on-surface">
            {selectedPct}% ({estimatedVolume || '—'} L)
          </span>{' '}
          water replacement on {activeDevice.name}? Pump 1 (GPIO 25) will drain
          into your external waste bucket, then Pump 2 (GPIO 26) will refill from
          your prepared water bucket using HC-SR04 level monitoring and pump
          runtime limits (no float switches are installed on external buckets).
        </p>
      </Modal>

      {/* Enable Auto Water Change Warning Modal */}
      <Modal
        open={autoEnableModalOpen}
        onClose={() => !autoToggleSaving && setAutoEnableModalOpen(false)}
        title="Enable Automatic Water Changes?"
        variant="alert"
        icon="warning"
        iconTone="warning"
        footer={
          <>
            <Button
              variant="secondary"
              disabled={autoToggleSaving}
              onClick={() => setAutoEnableModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={autoToggleSaving}
              onClick={handleConfirmEnableAutoWaterChange}
            >
              Enable Auto Mode
            </Button>
          </>
        }
      >
        <p className="font-body text-body-md text-light-on-surface-variant">
          Because external refill and waste buckets do not have float switches in
          this prototype, unattended automatic water changes carry overflow and
          dry-run risks. Only enable this after verifying bucket capacities,
          hardware pump drivers, and turbidity calibration.
        </p>
      </Modal>

      {/* Emergency Stop Confirmation Dialog */}
      <Modal
        open={stopModalOpen}
        onClose={() => !stopSubmitting && setStopModalOpen(false)}
        title="Emergency Stop Pumps?"
        variant="alert"
        icon="stop_circle"
        iconTone="error"
        footer={
          <>
            <Button
              variant="secondary"
              disabled={stopSubmitting}
              onClick={() => setStopModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              loading={stopSubmitting}
              onClick={handleConfirmEmergencyStop}
            >
              Stop All Pumps
            </Button>
          </>
        }
      >
        <p className="font-body text-body-md text-light-on-surface-variant">
          This queues a high-priority STOP command to halt Pump 1 and Pump 2 and
          abort any active water-change sequence on {activeDevice.name}.
        </p>
      </Modal>
    </div>
  );
}
