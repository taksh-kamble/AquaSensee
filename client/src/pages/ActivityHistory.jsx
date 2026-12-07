import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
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
} from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { useDevices } from '../context/DeviceContext';
import { activityApi } from '../services/api';
import { formatScheduleOrEventTime } from '../utils/formatters';

const PAGE_SIZE = 20;

const CATEGORY_TABS = Object.freeze([
  { key: 'ALL', label: 'All Activities' },
  { key: 'FEEDING', label: 'Feeding' },
  { key: 'WATER_CHANGE', label: 'Water Changes' },
  { key: 'AI_ANALYSIS', label: 'AI Analyses' },
  { key: 'SENSOR_EVENT', label: 'Sensor Events' },
]);

const CATEGORY_BADGE = Object.freeze({
  AI_ANALYSIS: { label: 'AI Analysis', tone: 'aqua' },
  FEEDING: { label: 'Feeding', tone: 'teal' },
  WATER_CHANGE: { label: 'Water Change', tone: 'neutral' },
  SENSOR_EVENT: { label: 'Sensor Event', tone: 'warning' },
});

const STATUS_OPTIONS = Object.freeze([
  { key: 'ALL', label: 'All Statuses' },
  { key: 'COMPLETED', label: 'Completed' },
  { key: 'PENDING', label: 'Pending' },
  { key: 'RUNNING', label: 'Running' },
  { key: 'FAILED', label: 'Failed' },
  { key: 'STOPPED', label: 'Stopped' },
  { key: 'EXPIRED', label: 'Expired' },
  { key: 'WARNING', label: 'Warning' },
  { key: 'CRITICAL', label: 'Critical' },
  { key: 'INFO', label: 'Info' },
  { key: 'UNCERTAIN', label: 'Uncertain' },
]);

const RANGE_OPTIONS = Object.freeze([
  { key: '7d', label: 'Last 7 days' },
  { key: '30d', label: 'Last 30 days' },
  { key: 'all', label: 'All time' },
]);

const TABLE_COLUMNS = [
  { key: 'datetime', label: 'Date & Time' },
  { key: 'type', label: 'Activity Type' },
  { key: 'description', label: 'Description' },
  { key: 'status', label: 'Status' },
  { key: 'action', label: 'Action', align: 'right' },
];

function renderActivityStatusBadge(status) {
  const normalized = String(status || '').toUpperCase();
  if (normalized === 'CRITICAL') {
    return (
      <Badge tone="error" dot>
        Critical
      </Badge>
    );
  }
  if (normalized === 'WARNING' || normalized === 'UNCERTAIN') {
    return (
      <Badge tone="warning" dot>
        {normalized === 'UNCERTAIN' ? 'Uncertain' : 'Warning'}
      </Badge>
    );
  }
  if (normalized === 'INFO') {
    return (
      <Badge tone="aqua" dot>
        Info
      </Badge>
    );
  }
  return <StatusBadge status={normalized} />;
}

export default function ActivityHistory() {
  const { user } = useAuth();
  const {
    devices,
    activeDeviceId,
    activeDevice,
    devicesLoading,
    deviceError,
    refreshDevices,
  } = useDevices();

  const [category, setCategory] = useState('ALL');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [range, setRange] = useState('7d');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [page, setPage] = useState(1);

  const [activities, setActivities] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selectedActivity, setSelectedActivity] = useState(null);

  // Debounce search text
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  // Reset pagination when any filter or device changes
  useEffect(() => {
    setPage(1);
  }, [activeDeviceId, category, debouncedSearch, range, statusFilter]);

  // Clear stale rows immediately on aquarium switch
  useEffect(() => {
    setActivities([]);
    setError('');
    setSelectedActivity(null);
  }, [activeDeviceId]);

  const fetchActivities = useCallback(
    async (signal) => {
      if (!user || !activeDeviceId) return;
      setLoading(true);
      setError('');
      try {
        const res = await activityApi.list(
          {
            deviceId: activeDeviceId,
            category,
            search: debouncedSearch,
            range,
          },
          { signal }
        );
        const list =
          res.data && Array.isArray(res.data.activities)
            ? res.data.activities
            : [];
        setActivities(list);
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        setError(err.message || 'Failed to load activity history.');
      } finally {
        if (!signal || !signal.aborted) {
          setLoading(false);
        }
      }
    },
    [user, activeDeviceId, category, debouncedSearch, range]
  );

  useEffect(() => {
    if (!user || !activeDeviceId) return undefined;
    const controller = new AbortController();
    fetchActivities(controller.signal);
    return () => controller.abort();
  }, [user, activeDeviceId, fetchActivities]);

  const filteredActivities = useMemo(() => {
    if (statusFilter === 'ALL') return activities;
    return activities.filter(
      (item) => String(item.status || '').toUpperCase() === statusFilter
    );
  }, [activities, statusFilter]);

  const totalItems = filteredActivities.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const startIndex = (safePage - 1) * PAGE_SIZE;
  const pagedActivities = filteredActivities.slice(
    startIndex,
    startIndex + PAGE_SIZE
  );

  function resetFilters() {
    setCategory('ALL');
    setSearchInput('');
    setDebouncedSearch('');
    setRange('7d');
    setStatusFilter('ALL');
    setPage(1);
  }

  if (devicesLoading) {
    return (
      <div className="flex flex-col gap-6">
        <LoadingSkeleton rows={2} className="max-w-md" />
        <Card className="p-5">
          <LoadingSkeleton rows={4} />
        </Card>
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
        icon="history"
        title="No aquarium device selected"
        description="Provision or select an aquarium device in Settings to view feeding, water-change, sensor, and AI screening activity logs."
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

  const hasActiveFilters =
    category !== 'ALL' ||
    Boolean(searchInput.trim()) ||
    range !== '7d' ||
    statusFilter !== 'ALL';

  return (
    <div className="flex flex-col gap-6">
      {/* Page Header */}
      <section className="flex flex-col gap-1">
        <h2 className="font-headline text-headline-lg text-light-on-surface">
          Activity History
        </h2>
        <p className="font-body text-body-md text-light-on-surface-variant">
          Review your aquarium&apos;s previous activities for {activeDevice.name}.
        </p>
      </section>

      {/* Filter Tabs + Search, Status & Date-Range Filters */}
      <Card as="section" className="p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div
            role="tablist"
            aria-label="Activity categories"
            className="inline-flex flex-wrap items-center gap-1 p-1 rounded bg-light-surface-container-low border border-light-outline-variant"
          >
            {CATEGORY_TABS.map((tab) => {
              const selected = category === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setCategory(tab.key)}
                  className={`px-3 py-1.5 rounded-sm text-label-md font-label transition-colors duration-state-change cursor-pointer ${
                    selected
                      ? 'bg-light-surface-container-lowest text-light-primary shadow-sm'
                      : 'text-light-on-surface-variant hover:text-light-on-surface'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-3 w-full xl:w-auto">
            <div className="relative flex-1 sm:w-56">
              <span
                className="material-symbols-outlined text-[18px] text-light-outline absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              >
                search
              </span>
              <input
                type="search"
                aria-label="Search activities"
                placeholder="Search logs..."
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                className="w-full pl-9 pr-3 py-2 rounded bg-light-surface border border-light-outline-variant text-body-sm font-body text-light-on-surface placeholder:text-light-outline focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus:border-aqua-blue"
              />
            </div>

            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="pl-3 pr-8 py-2 rounded bg-light-surface border border-light-outline-variant text-body-sm font-body text-light-on-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus:border-aqua-blue"
            >
              {STATUS_OPTIONS.map((opt) => (
                <option key={opt.key} value={opt.key}>
                  {opt.label}
                </option>
              ))}
            </select>

            <select
              aria-label="Date range"
              value={range}
              onChange={(e) => setRange(e.target.value)}
              className="pl-3 pr-8 py-2 rounded bg-light-surface border border-light-outline-variant text-body-sm font-body text-light-on-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus:border-aqua-blue"
            >
              {RANGE_OPTIONS.map((opt) => (
                <option key={opt.key} value={opt.key}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </Card>

      {error ? (
        <AlertBanner
          tone="error"
          message={error}
          action={
            <Button
              size="sm"
              variant="secondary"
              onClick={() => fetchActivities()}
            >
              Retry
            </Button>
          }
        />
      ) : null}

      {/* Activity Data Table */}
      <section className="flex flex-col gap-3">
        <Table
          variant="interactive"
          columns={TABLE_COLUMNS}
          minWidthClass="min-w-[720px]"
          loading={loading}
          isEmpty={!loading && pagedActivities.length === 0}
          emptyMessage={
            hasActiveFilters
              ? 'No activity records match your current filters.'
              : `No activity events recorded for ${activeDevice.name} yet.`
          }
        >
          {pagedActivities.map((item) => {
            const catMeta = CATEGORY_BADGE[item.category] || {
              label: item.category,
              tone: 'neutral',
            };
            return (
              <tr
                key={`${item.category}-${item.id}`}
                className="hover:bg-light-surface-container-low"
              >
                <td className="px-5 py-4 tabular-nums">
                  <span className="font-body text-body-md">
                    {formatScheduleOrEventTime(item.timestamp)}
                  </span>
                </td>
                <td className="px-5 py-4">
                  <Badge tone={catMeta.tone}>{catMeta.label}</Badge>
                </td>
                <td className="px-5 py-4">
                  <span className="font-body text-body-md text-light-on-surface">
                    {item.description}
                  </span>
                </td>
                <td className="px-5 py-4">
                  {renderActivityStatusBadge(item.status)}
                </td>
                <td className="px-5 py-4 text-right">
                  <button
                    type="button"
                    onClick={() => setSelectedActivity(item)}
                    className="text-light-primary hover:underline font-label text-label-md cursor-pointer"
                  >
                    Details
                  </button>
                </td>
              </tr>
            );
          })}
        </Table>

        {/* Empty filter reset helper + Client Pagination Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-1">
          <div className="flex items-center gap-3">
            <span className="font-body text-body-sm text-light-on-surface-variant tabular-nums">
              {totalItems === 0
                ? 'Showing 0 records'
                : `Showing ${startIndex + 1}–${Math.min(
                    startIndex + PAGE_SIZE,
                    totalItems
                  )} of ${totalItems} records`}
            </span>
            {hasActiveFilters ? (
              <button
                type="button"
                onClick={resetFilters}
                className="font-label text-label-md text-light-primary hover:underline cursor-pointer"
              >
                Clear filters
              </button>
            ) : null}
          </div>

          {totalPages > 1 ? (
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Previous
              </Button>
              <span className="font-mono text-mono-sm text-light-on-surface px-2 tabular-nums">
                Page {safePage} of {totalPages}
              </span>
              <Button
                size="sm"
                variant="secondary"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Next
              </Button>
            </div>
          ) : null}
        </div>
      </section>

      {/* Activity Details Modal */}
      <Modal
        open={Boolean(selectedActivity)}
        onClose={() => setSelectedActivity(null)}
        title="Activity Event Details"
        subtitle={activeDevice.name}
        maxWidthClass="max-w-lg"
        footer={
          <Button variant="primary" onClick={() => setSelectedActivity(null)}>
            Close
          </Button>
        }
      >
        {selectedActivity ? (
          <div className="flex flex-col gap-4">
            <dl className="grid grid-cols-2 gap-4 text-body-sm">
              <div>
                <dt className="font-label text-label-sm text-light-on-surface-variant">
                  Category
                </dt>
                <dd className="mt-1">
                  <Badge
                    tone={
                      (CATEGORY_BADGE[selectedActivity.category] &&
                        CATEGORY_BADGE[selectedActivity.category].tone) ||
                      'neutral'
                    }
                  >
                    {(CATEGORY_BADGE[selectedActivity.category] &&
                      CATEGORY_BADGE[selectedActivity.category].label) ||
                      selectedActivity.category}
                  </Badge>
                </dd>
              </div>
              <div>
                <dt className="font-label text-label-sm text-light-on-surface-variant">
                  Status
                </dt>
                <dd className="mt-1">
                  {renderActivityStatusBadge(selectedActivity.status)}
                </dd>
              </div>
              <div className="col-span-2">
                <dt className="font-label text-label-sm text-light-on-surface-variant">
                  Timestamp
                </dt>
                <dd className="font-mono text-mono-sm text-light-on-surface mt-0.5 tabular-nums">
                  {formatScheduleOrEventTime(selectedActivity.timestamp)}
                </dd>
              </div>
              <div className="col-span-2">
                <dt className="font-label text-label-sm text-light-on-surface-variant">
                  Summary
                </dt>
                <dd className="font-body text-body-md text-light-on-surface mt-0.5">
                  {selectedActivity.description}
                </dd>
              </div>
            </dl>

            {selectedActivity.details ? (
              <div className="p-3.5 rounded-md bg-light-surface border border-light-outline-variant">
                <p className="font-label text-label-sm text-light-on-surface-variant mb-2">
                  Event Metadata
                </p>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-body-sm">
                  {Object.entries(selectedActivity.details)
                    .filter(
                      ([k, v]) =>
                        ![
                          '_id',
                          '__v',
                          'userId',
                          'createdAt',
                          'updatedAt',
                        ].includes(k) &&
                        v !== null &&
                        v !== undefined &&
                        v !== ''
                    )
                    .map(([key, val]) => (
                      <div key={key} className="min-w-0">
                        <dt className="font-mono text-mono-sm text-light-outline truncate">
                          {key}
                        </dt>
                        <dd className="font-body text-body-sm text-light-on-surface break-words">
                          {Array.isArray(val)
                            ? val.join('; ')
                            : typeof val === 'object'
                              ? JSON.stringify(val)
                              : String(val)}
                        </dd>
                      </div>
                    ))}
                </dl>
              </div>
            ) : null}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
