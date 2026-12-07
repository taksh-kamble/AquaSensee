import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import ScheduleFormModal from '../components/ScheduleFormModal';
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
  ALLOWED_FEED_PELLETS,
  PELLETS_PER_CYCLE,
  POLLING_INTERVALS_MS,
} from '../config/constants';
import { useAuth } from '../context/AuthContext';
import { useDevices } from '../context/DeviceContext';
import usePolling from '../hooks/usePolling';
import { feedingApi } from '../services/api';
import {
  formatCountdownShort,
  formatPelletsSummary,
  formatScheduleOrEventTime,
  formatShortDate,
  formatTime24to12,
  formatTimeOnly,
} from '../utils/formatters';

const HISTORY_COLUMNS = [
  { key: 'date', label: 'Date' },
  { key: 'time', label: 'Time' },
  { key: 'type', label: 'Feeding Type' },
  { key: 'status', label: 'Status' },
  { key: 'action', label: 'Action', align: 'right' },
];

function getExecutionSummary(latestRecord) {
  if (!latestRecord) {
    return {
      status: 'IDLE',
      label: 'Idle — No feeding runs recorded yet',
      barWidth: '0%',
      barClass: 'bg-light-outline',
    };
  }

  const st = String(latestRecord.status || 'IDLE').toUpperCase();
  const when = formatTimeOnly(
    latestRecord.executedAt || latestRecord.createdAt
  );

  const qtySummary = formatPelletsSummary(latestRecord);

  if (st === 'PENDING') {
    return {
      status: st,
      label: `Queued (${qtySummary}) — awaiting ESP32 acknowledgment`,
      barWidth: '0%',
      barClass: 'bg-warning',
    };
  }
  if (st === 'RUNNING') {
    return {
      status: st,
      label: `Running (${qtySummary}) — SG90 servo active, awaiting completion`,
      barWidth: '0%',
      barClass: 'bg-aqua-blue',
    };
  }
  if (st === 'COMPLETED') {
    return {
      status: st,
      label: `Dispensed ${qtySummary} · Completed at ${when}`,
      barWidth: '100%',
      barClass: 'bg-aqua-blue',
    };
  }
  if (st === 'FAILED') {
    return {
      status: st,
      label: `Failed at ${when} — controller reported an execution failure`,
      barWidth: '0%',
      barClass: 'bg-error',
    };
  }
  if (st === 'EXPIRED') {
    return {
      status: st,
      label: `Expired (${when}) — controller did not acknowledge in time`,
      barWidth: '0%',
      barClass: 'bg-light-outline',
    };
  }
  return {
    status: st,
    label: `Stopped at ${when}`,
    barWidth: '0%',
    barClass: 'bg-warning',
  };
}

export default function Feeding() {
  const { user } = useAuth();
  const {
    devices,
    activeDeviceId,
    activeDevice,
    devicesLoading,
    deviceError,
    refreshDevices,
  } = useDevices();

  const [schedules, setSchedules] = useState([]);
  const [nextFeeding, setNextFeeding] = useState(null);
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState('');

  // 1-second local clock tick for live next-feeding countdown
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Manual feeding modal & state
  const [feedModalOpen, setFeedModalOpen] = useState(false);
  const [pelletInput, setPelletInput] = useState(3);
  const [pelletError, setPelletError] = useState('');
  const [feedSubmitting, setFeedSubmitting] = useState(false);

  // Schedule CRUD modals & state
  const [scheduleModalOpen, setScheduleModalOpen] = useState(false);
  const [editingSchedule, setEditingSchedule] = useState(null);
  const [scheduleSaving, setScheduleSaving] = useState(false);
  const [scheduleModalError, setScheduleModalError] = useState('');
  const [togglingId, setTogglingId] = useState(null);

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  // History details modal & action banner
  const [detailsRecord, setDetailsRecord] = useState(null);
  const [banner, setBanner] = useState(null);

  const browserTimezone = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
      return 'UTC';
    }
  }, []);

  useEffect(() => {
    setSchedules([]);
    setNextFeeding(null);
    setRecords([]);
    setFetchError('');
    setLoading(Boolean(activeDeviceId));
    setBanner(null);
    setFeedModalOpen(false);
    setScheduleModalOpen(false);
    setDeleteTarget(null);
    setDetailsRecord(null);
  }, [activeDeviceId]);

  useEffect(() => {
    if (!nextFeeding || !nextFeeding.scheduledFor) return undefined;
    setNowMs(Date.now());
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [nextFeeding]);

  const latestRecord = records[0] || null;
  const hasActiveFeedCommand = Boolean(
    latestRecord && ['PENDING', 'RUNNING'].includes(latestRecord.status)
  );
  const pollingEnabled = Boolean(user && activeDeviceId);

  const fetchFeedingData = useCallback(
    async ({ signal, isStale }) => {
      if (!activeDeviceId) return;
      try {
        const [schedRes, histRes] = await Promise.all([
          feedingApi.listSchedules(activeDeviceId, browserTimezone, { signal }),
          feedingApi.getHistory(activeDeviceId, 50, browserTimezone, { signal }),
        ]);
        if (isStale()) return;

        const schedList =
          schedRes.data && Array.isArray(schedRes.data.schedules)
            ? schedRes.data.schedules
            : [];
        const histList =
          histRes.data && Array.isArray(histRes.data.records)
            ? histRes.data.records
            : [];
        const nextInfo =
          (schedRes.data && schedRes.data.nextFeeding) ||
          (histRes.data && histRes.data.nextFeeding) ||
          null;

        setSchedules(schedList);
        setRecords(histList);
        setNextFeeding(nextInfo);
        setFetchError('');
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        if (!isStale()) {
          setFetchError(
            err.message || 'Unable to load feeding schedules and history.'
          );
        }
      } finally {
        if (!isStale()) setLoading(false);
      }
    },
    [activeDeviceId, browserTimezone]
  );

  const { triggerNow: refetchFeedingNow } = usePolling(fetchFeedingData, {
    intervalMs: hasActiveFeedCommand
      ? POLLING_INTERVALS_MS.NORMAL_MONITORING
      : 15000,
    enabled: pollingEnabled,
    deps: [activeDeviceId],
  });

  // Keep device online status fresh in background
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

  function openManualFeedModal(defaultPellets = 3) {
    const num = Number(defaultPellets);
    const valid =
      Number.isInteger(num) && num >= PELLETS_PER_CYCLE && num <= 30 && num % PELLETS_PER_CYCLE === 0
        ? num
        : 3;
    setPelletInput(valid);
    setPelletError('');
    setFeedModalOpen(true);
  }

  async function handleConfirmFeed() {
    if (!activeDeviceId) return;
    const pellets = Number(pelletInput);
    if (
      !Number.isInteger(pellets) ||
      pellets < PELLETS_PER_CYCLE ||
      pellets > 30 ||
      pellets % PELLETS_PER_CYCLE !== 0
    ) {
      setPelletError('Pellet quantity must be a multiple of 3 (3 to 30 pellets).');
      return;
    }

    const cycles = pellets / PELLETS_PER_CYCLE;
    setFeedSubmitting(true);
    setBanner(null);
    try {
      await feedingApi.triggerManualFeed(activeDeviceId, pellets);
      setFeedModalOpen(false);
      setBanner({
        tone: 'success',
        message: `Manual feeding command (${pellets} pellets · ${cycles} ${
          cycles === 1 ? 'servo movement' : 'servo movements'
        }) queued for ${
          activeDevice ? activeDevice.name : activeDeviceId
        }. Status remains PENDING until ESP32 acknowledges execution.`,
      });
      await refetchFeedingNow();
    } catch (err) {
      setFeedModalOpen(false);
      setBanner({
        tone: 'error',
        message: err.message || 'Failed to queue manual feeding command.',
      });
    } finally {
      setFeedSubmitting(false);
    }
  }

  async function handleSaveSchedule(payload) {
    if (!activeDeviceId) return;
    setScheduleSaving(true);
    setScheduleModalError('');
    try {
      if (editingSchedule && editingSchedule._id) {
        await feedingApi.updateSchedule(editingSchedule._id, payload);
        setBanner({
          tone: 'success',
          message: `Updated feeding schedule "${payload.label}". Marked PENDING_SYNC for ESP32.`,
        });
      } else {
        await feedingApi.createSchedule({
          deviceId: activeDeviceId,
          ...payload,
        });
        setBanner({
          tone: 'success',
          message: `Created feeding schedule "${payload.label}". Marked PENDING_SYNC for ESP32.`,
        });
      }
      setScheduleModalOpen(false);
      setEditingSchedule(null);
      await refetchFeedingNow();
    } catch (err) {
      setScheduleModalError(
        err.message || 'Failed to save feeding schedule.'
      );
    } finally {
      setScheduleSaving(false);
    }
  }

  async function handleToggleSchedule(schedule, nextEnabled) {
    setTogglingId(schedule._id);
    setBanner(null);
    try {
      await feedingApi.updateSchedule(schedule._id, { enabled: nextEnabled });
      await refetchFeedingNow();
    } catch (err) {
      setBanner({
        tone: 'error',
        message: err.message || 'Failed to update schedule toggle.',
      });
    } finally {
      setTogglingId(null);
    }
  }

  async function handleConfirmDeleteSchedule() {
    if (!deleteTarget) return;
    setDeleting(true);
    setBanner(null);
    try {
      await feedingApi.deleteSchedule(deleteTarget._id);
      setBanner({
        tone: 'success',
        message: `Deleted feeding schedule "${deleteTarget.label}".`,
      });
      setDeleteTarget(null);
      await refetchFeedingNow();
    } catch (err) {
      setBanner({
        tone: 'error',
        message: err.message || 'Failed to delete feeding schedule.',
      });
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  }

  if (devicesLoading) {
    return (
      <div className="flex flex-col gap-6">
        <LoadingSkeleton rows={2} className="max-w-md" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <Card className="lg:col-span-7 p-6">
            <LoadingSkeleton rows={4} />
          </Card>
          <Card className="lg:col-span-5 p-6">
            <LoadingSkeleton rows={4} />
          </Card>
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
        icon="restaurant"
        title="No aquarium device selected"
        description="Provision or link an aquarium device in Settings to configure automatic NTP feeding schedules and manual feed commands."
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
  const execSummary = getExecutionSummary(latestRecord);

  // Live 1s countdown calculation from nextFeeding.scheduledFor
  let countdownDisplay = '—';
  if (nextFeeding && nextFeeding.scheduledFor) {
    const remainingSec = Math.ceil(
      (new Date(nextFeeding.scheduledFor).getTime() - nowMs) / 1000
    );
    countdownDisplay =
      remainingSec <= 0 ? 'Due now' : formatCountdownShort(remainingSec);
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Page Header */}
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="font-headline text-headline-lg text-light-on-surface">
            Feeding Management
          </h2>
          <p className="font-body text-body-md text-light-on-surface-variant">
            Manage automatic and manual feeding schedules.
          </p>
        </div>
        <StatusBadge status={activeDevice.connectionStatus} />
      </section>

      {!isOnline ? (
        <AlertBanner
          tone="warning"
          title="Controller Offline"
          message={`${activeDevice.name} (${activeDeviceId}) is offline. Queued manual feeding commands remain PENDING until the controller connects or expire if unclaimed; local ESP32 schedules continue running via NTP.`}
        />
      ) : null}

      {fetchError ? (
        <AlertBanner
          tone="error"
          message={fetchError}
          action={
            <Button size="sm" variant="secondary" onClick={refetchFeedingNow}>
              Retry
            </Button>
          }
        />
      ) : null}

      {banner ? (
        <AlertBanner
          tone={banner.tone}
          message={banner.message}
          onDismiss={() => setBanner(null)}
        />
      ) : null}

      {/* Top Row: Manual Feeding Card + Next Feeding Countdown Card */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Manual Feeding Card (7 cols) */}
        <Card
          variant="action"
          className="lg:col-span-7 p-6 flex flex-col justify-between gap-5"
        >
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <span className="inline-flex items-center justify-center w-11 h-11 rounded-md bg-aqua-soft text-aqua-blue shrink-0">
                <span
                  className="material-symbols-outlined text-[24px]"
                  aria-hidden="true"
                >
                  restaurant
                </span>
              </span>
              <div>
                <h3 className="font-title text-title-lg text-light-on-surface">
                  Manual Feeding
                </h3>
                <p className="font-body text-body-md text-light-on-surface-variant mt-0.5">
                  Queue an immediate dispenser command for {activeDevice.name}.
                </p>
              </div>
            </div>

            <Badge
              tone={hasActiveFeedCommand ? 'warning' : 'neutral'}
              className="self-start shrink-0"
            >
              {hasActiveFeedCommand
                ? `${latestRecord.status} · Hopper Not Measured (v1)`
                : 'Ready · Hopper Not Measured (v1)'}
            </Badge>
          </div>

          {/* Execution Status (No fabricated percentage for PENDING/RUNNING) */}
          <div className="p-4 rounded-md bg-light-surface border border-light-outline-variant flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-label text-label-md text-light-on-surface-variant">
                Execution Status
              </span>
              <div className="flex items-center gap-2">
                <StatusBadge status={execSummary.status} />
                <span className="font-mono text-mono-sm text-light-on-surface tabular-nums">
                  {loading && !latestRecord ? 'Loading...' : execSummary.label}
                </span>
              </div>
            </div>
            <div className="w-full h-2 rounded-full bg-light-surface-container overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-surface-enter ${execSummary.barClass}`}
                style={{ width: execSummary.barWidth }}
              />
            </div>
          </div>

          <footer className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-light-outline-variant">
            <span className="font-body text-body-sm text-light-on-surface-variant">
              SG90 servo drops ~3 pellets per movement
            </span>
            <Button
              variant="primary"
              size="lg"
              icon="play_arrow"
              disabled={feedSubmitting}
              onClick={() => openManualFeedModal(3)}
            >
              Feed Now
            </Button>
          </footer>
        </Card>

        {/* Next Scheduled Feeding Card (5 cols) */}
        <Card className="lg:col-span-5 p-6 flex flex-col justify-between gap-4">
          <header className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h3 className="font-title text-title-md text-light-on-surface">
                Next Scheduled Feeding
              </h3>
              <p className="font-body text-body-sm text-light-on-surface-variant truncate">
                {nextFeeding ? nextFeeding.label : 'No active schedules'}
              </p>
            </div>
            <span className="inline-flex items-center justify-center w-10 h-10 rounded-md bg-teal-soft text-ocean-teal shrink-0">
              <span
                className="material-symbols-outlined text-[22px]"
                aria-hidden="true"
              >
                schedule
              </span>
            </span>
          </header>

          <div className="p-4 rounded-md bg-aqua-soft/50 border border-aqua-soft flex flex-col gap-1">
            <span className="font-label text-label-md text-light-on-primary-container">
              Countdown Timer
            </span>
            <p className="font-display text-display-lg text-light-primary tabular-nums">
              {loading && !nextFeeding ? '—' : countdownDisplay}
            </p>
          </div>

          <dl className="grid grid-cols-2 gap-3 pt-2 border-t border-light-outline-variant">
            <div>
              <dt className="font-body text-body-sm text-light-on-surface-variant">
                Scheduled Time
              </dt>
              <dd className="font-label text-label-lg text-light-on-surface tabular-nums mt-0.5">
                {nextFeeding
                  ? formatScheduleOrEventTime(nextFeeding.scheduledFor)
                  : 'None scheduled'}
              </dd>
            </div>
            <div>
              <dt className="font-body text-body-sm text-light-on-surface-variant">
                Quantity
              </dt>
              <dd className="font-label text-label-lg text-light-on-surface tabular-nums mt-0.5">
                {nextFeeding ? formatPelletsSummary(nextFeeding) : '—'}
              </dd>
            </div>
          </dl>
        </Card>
      </section>

      {/* Feeding Schedules Section */}
      <Card as="section" className="p-6 flex flex-col gap-5">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="font-title text-title-lg text-light-on-surface">
              Feeding Schedules
            </h3>
            <p className="font-body text-body-sm text-light-on-surface-variant">
              Automated daily dispenser routines synced to {activeDevice.name}
            </p>
          </div>
          <Button
            variant="primary"
            icon="add"
            onClick={() => {
              setEditingSchedule(null);
              setScheduleModalError('');
              setScheduleModalOpen(true);
            }}
          >
            Add Schedule
          </Button>
        </header>

        {loading && schedules.length === 0 ? (
          <LoadingSkeleton rows={3} />
        ) : schedules.length === 0 ? (
          <div className="p-6 rounded-md bg-light-surface border border-dashed border-light-outline-variant text-center flex flex-col items-center gap-2">
            <p className="font-title text-title-sm text-light-on-surface">
              No feeding schedules configured
            </p>
            <p className="font-body text-body-sm text-light-on-surface-variant">
              Create a schedule to sync automated feeding times to {activeDeviceId}.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {schedules.map((sched, index) => (
              <div
                key={sched._id}
                className="p-4 rounded-md bg-light-surface border border-light-outline-variant flex items-center justify-between gap-4"
              >
                <div className="flex flex-col gap-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-headline text-headline-md text-light-on-surface tabular-nums">
                      {formatTime24to12(sched.time)}
                    </span>
                    <Badge tone={index % 2 === 0 ? 'aqua' : 'teal'}>
                      {sched.label}
                    </Badge>
                    <StatusBadge status={sched.syncStatus} />
                  </div>
                  <p className="font-body text-body-sm text-light-on-surface-variant">
                    {(sched.daysOfWeek || []).join(', ')} · {formatPelletsSummary(sched)}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <ToggleSwitch
                    checked={sched.enabled}
                    disabled={togglingId === sched._id}
                    ariaLabel={`Toggle ${formatTime24to12(sched.time)} ${sched.label} schedule`}
                    onChange={(nextVal) => handleToggleSchedule(sched, nextVal)}
                  />
                  <button
                    type="button"
                    aria-label={`Edit ${sched.label} schedule`}
                    onClick={() => {
                      setEditingSchedule(sched);
                      setScheduleModalError('');
                      setScheduleModalOpen(true);
                    }}
                    className="w-8 h-8 inline-flex items-center justify-center rounded text-light-on-surface-variant hover:bg-light-surface-container cursor-pointer"
                  >
                    <span
                      className="material-symbols-outlined text-[18px]"
                      aria-hidden="true"
                    >
                      edit
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${sched.label} schedule`}
                    onClick={() => setDeleteTarget(sched)}
                    className="w-8 h-8 inline-flex items-center justify-center rounded text-light-on-surface-variant hover:bg-error-container hover:text-error cursor-pointer"
                  >
                    <span
                      className="material-symbols-outlined text-[18px]"
                      aria-hidden="true"
                    >
                      delete
                    </span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Feeding History Table */}
      <section className="flex flex-col gap-3">
        <h3 className="font-title text-title-lg text-light-on-surface">
          Feeding History
        </h3>
        <Table
          columns={HISTORY_COLUMNS}
          loading={loading && records.length === 0}
          isEmpty={!loading && records.length === 0}
          emptyMessage={`No feeding history recorded for ${activeDevice.name} yet.`}
        >
          {records.map((rec) => {
            const eventTime = rec.executedAt || rec.createdAt;
            const canRetry = ['FAILED', 'EXPIRED'].includes(
              String(rec.status || '').toUpperCase()
            );
            return (
              <tr
                key={rec._id}
                className="hover:bg-light-surface-container-low"
              >
                <td className="px-5 py-4 tabular-nums">
                  <span className="font-body text-body-md">
                    {formatShortDate(eventTime)}
                  </span>
                </td>
                <td className="px-5 py-4 tabular-nums">
                  <span className="font-body text-body-md">
                    {formatTimeOnly(eventTime)}
                  </span>
                </td>
                <td className="px-5 py-4">
                  <span className="font-body text-body-md">
                    {rec.feedingType === 'MANUAL' ? 'Manual' : 'Scheduled'} (
                    {formatPelletsSummary(rec)})
                  </span>
                </td>
                <td className="px-5 py-4">
                  <StatusBadge status={rec.status} />
                </td>
                <td className="px-5 py-4 text-right">
                  {canRetry ? (
                    <button
                      type="button"
                      onClick={() =>
                        openManualFeedModal(rec.requestedPellets || 3)
                      }
                      className="text-light-primary hover:underline font-label text-label-md cursor-pointer"
                    >
                      Retry
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setDetailsRecord(rec)}
                      className="text-light-primary hover:underline font-label text-label-md cursor-pointer"
                    >
                      Details
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </Table>
      </section>

      {/* Manual Feed Confirmation Modal */}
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
              onClick={handleConfirmFeed}
            >
              Confirm &amp; Feed
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <p className="font-body text-body-md text-light-on-surface-variant">
            This queues a feeding command for {activeDevice.name}. Each SG90
            servo movement drops approximately 3 pellets. The record stays{' '}
            <span className="font-label">PENDING</span> until the ESP32
            acknowledges physical servo execution.
          </p>
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="font-label text-label-md text-light-on-surface">
                Select Pellet Quantity
              </span>
              <span className="font-mono text-mono-sm text-light-primary tabular-nums">
                {Math.max(1, Math.round(Number(pelletInput) / PELLETS_PER_CYCLE))}{' '}
                servo{' '}
                {Math.round(Number(pelletInput) / PELLETS_PER_CYCLE) === 1
                  ? 'movement'
                  : 'movements'}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-2">
              {ALLOWED_FEED_PELLETS.map((pellets) => {
                const selected = Number(pelletInput) === pellets;
                return (
                  <button
                    key={pellets}
                    type="button"
                    onClick={() => {
                      setPelletInput(pellets);
                      if (pelletError) setPelletError('');
                    }}
                    className={`py-2 px-2.5 rounded border text-label-md font-label tabular-nums transition-colors duration-state-change cursor-pointer ${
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
            {pelletError ? (
              <span role="alert" className="font-body text-body-sm text-error">
                {pelletError}
              </span>
            ) : null}
          </div>
        </div>
      </Modal>

      {/* Create / Edit Schedule Modal */}
      <ScheduleFormModal
        open={scheduleModalOpen}
        onClose={() => {
          setScheduleModalOpen(false);
          setEditingSchedule(null);
        }}
        onSave={handleSaveSchedule}
        initialSchedule={editingSchedule}
        deviceName={activeDevice.name}
        submitting={scheduleSaving}
        apiError={scheduleModalError}
      />

      {/* Delete Schedule Confirmation Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => !deleting && setDeleteTarget(null)}
        title="Delete Feeding Schedule?"
        variant="alert"
        icon="delete"
        iconTone="error"
        footer={
          <>
            <Button
              variant="secondary"
              disabled={deleting}
              onClick={() => setDeleteTarget(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              loading={deleting}
              onClick={handleConfirmDeleteSchedule}
            >
              Delete Schedule
            </Button>
          </>
        }
      >
        <p className="font-body text-body-md text-light-on-surface-variant">
          Remove{' '}
          <span className="font-label text-light-on-surface">
            {deleteTarget ? `${deleteTarget.label} (${formatTime24to12(deleteTarget.time)})` : ''}
          </span>{' '}
          from {activeDevice.name}?
        </p>
      </Modal>

      {/* Record Details Modal */}
      <Modal
        open={Boolean(detailsRecord)}
        onClose={() => setDetailsRecord(null)}
        title="Feeding Record Details"
        subtitle={activeDevice.name}
        footer={
          <Button variant="primary" onClick={() => setDetailsRecord(null)}>
            Close
          </Button>
        }
      >
        {detailsRecord ? (
          <dl className="grid grid-cols-2 gap-4 text-body-sm">
            <div>
              <dt className="font-label text-label-sm text-light-on-surface-variant">
                Type &amp; Source
              </dt>
              <dd className="font-body text-body-md text-light-on-surface mt-0.5">
                {detailsRecord.feedingType} ({detailsRecord.source})
              </dd>
            </div>
            <div>
              <dt className="font-label text-label-sm text-light-on-surface-variant">
                Status
              </dt>
              <dd className="mt-1">
                <StatusBadge status={detailsRecord.status} />
              </dd>
            </div>
            <div>
              <dt className="font-label text-label-sm text-light-on-surface-variant">
                Quantity Dispensed
              </dt>
              <dd className="font-mono text-mono-sm text-light-on-surface mt-0.5 tabular-nums">
                {formatPelletsSummary(detailsRecord)}
              </dd>
            </div>
            <div>
              <dt className="font-label text-label-sm text-light-on-surface-variant">
                Timestamp
              </dt>
              <dd className="font-mono text-mono-sm text-light-on-surface mt-0.5 tabular-nums">
                {formatScheduleOrEventTime(
                  detailsRecord.executedAt || detailsRecord.createdAt
                )}
              </dd>
            </div>
            <div className="col-span-2">
              <dt className="font-label text-label-sm text-light-on-surface-variant">
                Command ID
              </dt>
              <dd className="font-mono text-mono-sm text-light-primary mt-0.5">
                {detailsRecord.commandId || 'ESP32 local NTP execution'}
              </dd>
            </div>
            {detailsRecord.notes ? (
              <div className="col-span-2">
                <dt className="font-label text-label-sm text-light-on-surface-variant">
                  Notes
                </dt>
                <dd className="font-body text-body-sm text-light-on-surface mt-0.5">
                  {detailsRecord.notes}
                </dd>
              </div>
            ) : null}
          </dl>
        ) : null}
      </Modal>
    </div>
  );
}
