import { useEffect, useState } from 'react';
import { ALLOWED_FEED_PELLETS, PELLETS_PER_CYCLE } from '../config/constants';
import { AlertBanner, Button, InputField, Modal, ToggleSwitch } from './ui';

const ALL_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export default function ScheduleFormModal({
  open,
  onClose,
  onSave,
  initialSchedule = null,
  deviceName = '',
  submitting = false,
  apiError = '',
}) {
  const isEditing = Boolean(initialSchedule && initialSchedule._id);

  const [label, setLabel] = useState('Morning Feed');
  const [time, setTime] = useState('08:00');
  const [daysOfWeek, setDaysOfWeek] = useState([...ALL_DAYS]);
  const [requestedPellets, setRequestedPellets] = useState(6);
  const [enabled, setEnabled] = useState(true);
  const [fieldErrors, setFieldErrors] = useState({});

  useEffect(() => {
    if (!open) return;
    if (initialSchedule) {
      setLabel(initialSchedule.label || 'Scheduled Feed');
      setTime(initialSchedule.time || '08:00');
      setDaysOfWeek(
        Array.isArray(initialSchedule.daysOfWeek) &&
          initialSchedule.daysOfWeek.length > 0
          ? [...initialSchedule.daysOfWeek]
          : [...ALL_DAYS]
      );
      const initialPellets =
        Number.isFinite(Number(initialSchedule.requestedPellets)) &&
        Number(initialSchedule.requestedPellets) >= PELLETS_PER_CYCLE
          ? Number(initialSchedule.requestedPellets)
          : Math.max(1, Number(initialSchedule.rotations) || 1) * PELLETS_PER_CYCLE;
      setRequestedPellets(initialPellets);
      setEnabled(
        initialSchedule.enabled !== undefined
          ? Boolean(initialSchedule.enabled)
          : true
      );
    } else {
      setLabel('Morning Feed');
      setTime('08:00');
      setDaysOfWeek([...ALL_DAYS]);
      setRequestedPellets(6);
      setEnabled(true);
    }
    setFieldErrors({});
  }, [open, initialSchedule]);

  function toggleDay(day) {
    setDaysOfWeek((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]
    );
    if (fieldErrors.daysOfWeek) {
      setFieldErrors((prev) => ({ ...prev, daysOfWeek: '' }));
    }
  }

  function validate() {
    const errors = {};
    const trimmedLabel = label.trim();
    if (!trimmedLabel) {
      errors.label = 'Schedule label is required.';
    } else if (trimmedLabel.length > 60) {
      errors.label = 'Label must not exceed 60 characters.';
    }

    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time.trim())) {
      errors.time = 'Valid 24-hour HH:MM time is required.';
    }

    if (daysOfWeek.length === 0) {
      errors.daysOfWeek = 'Select at least one day of the week.';
    }

    const pellets = Number(requestedPellets);
    if (
      !Number.isInteger(pellets) ||
      pellets < PELLETS_PER_CYCLE ||
      pellets > 30 ||
      pellets % PELLETS_PER_CYCLE !== 0
    ) {
      errors.requestedPellets = 'Select a pellet quantity in multiples of 3 (3–30).';
    }

    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  }

  function handleSubmit(event) {
    event.preventDefault();
    if (!validate()) return;

    const pellets = Number(requestedPellets);
    const cycles = pellets / PELLETS_PER_CYCLE;

    onSave({
      label: label.trim(),
      time: time.trim(),
      daysOfWeek: ALL_DAYS.filter((d) => daysOfWeek.includes(d)),
      requestedPellets: pellets,
      rotations: cycles,
      portionSize: Number((cycles * 1.5).toFixed(2)),
      enabled,
    });
  }

  const cycles = Math.max(1, Math.round(Number(requestedPellets) / PELLETS_PER_CYCLE));

  return (
    <Modal
      open={open}
      onClose={() => !submitting && onClose()}
      title={isEditing ? 'Edit Feeding Schedule' : 'Add Feeding Schedule'}
      subtitle={
        deviceName
          ? `${deviceName} — Synced to ESP32 NTP scheduler`
          : 'Synced to ESP32 NTP scheduler'
      }
      maxWidthClass="max-w-lg"
      footer={
        <>
          <Button
            variant="secondary"
            disabled={submitting}
            onClick={onClose}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            form="feeding-schedule-form"
            variant="primary"
            loading={submitting}
          >
            {isEditing ? 'Save Changes' : 'Create Schedule'}
          </Button>
        </>
      }
    >
      <form
        id="feeding-schedule-form"
        onSubmit={handleSubmit}
        noValidate
        className="flex flex-col gap-4"
      >
        <AlertBanner tone="error" message={apiError} />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <InputField
            label="Schedule Label"
            type="text"
            maxLength={60}
            required
            placeholder="e.g. Morning Feed"
            value={label}
            onChange={(e) => {
              setLabel(e.target.value);
              if (fieldErrors.label) {
                setFieldErrors((prev) => ({ ...prev, label: '' }));
              }
            }}
            error={fieldErrors.label}
          />

          <InputField
            label="Feeding Time (24h)"
            type="time"
            required
            value={time}
            onChange={(e) => {
              setTime(e.target.value);
              if (fieldErrors.time) {
                setFieldErrors((prev) => ({ ...prev, time: '' }));
              }
            }}
            error={fieldErrors.time}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="font-label text-label-md text-light-on-surface">
            Days of Week
          </span>
          <div className="flex flex-wrap gap-2">
            {ALL_DAYS.map((day) => {
              const selected = daysOfWeek.includes(day);
              return (
                <button
                  key={day}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => toggleDay(day)}
                  className={`px-3 py-1.5 rounded text-label-md font-label border transition-colors duration-state-change cursor-pointer ${
                    selected
                      ? 'bg-aqua-soft border-aqua-blue text-light-on-primary-container'
                      : 'bg-light-surface border-light-outline-variant text-light-on-surface-variant hover:bg-light-surface-container-low'
                  }`}
                >
                  {day}
                </button>
              );
            })}
          </div>
          {fieldErrors.daysOfWeek ? (
            <span role="alert" className="font-body text-body-sm text-error">
              {fieldErrors.daysOfWeek}
            </span>
          ) : null}
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="schedule-pellets-select"
              className="font-label text-label-md text-light-on-surface"
            >
              Pellet Quantity
            </label>
            <span className="font-mono text-mono-sm text-light-primary tabular-nums">
              {cycles} servo {cycles === 1 ? 'movement' : 'movements'} (~3 pellets/movement)
            </span>
          </div>
          <div className="grid grid-cols-4 gap-2">
            {ALLOWED_FEED_PELLETS.map((pellets) => {
              const selected = Number(requestedPellets) === pellets;
              return (
                <button
                  key={pellets}
                  type="button"
                  onClick={() => {
                    setRequestedPellets(pellets);
                    if (fieldErrors.requestedPellets) {
                      setFieldErrors((prev) => ({ ...prev, requestedPellets: '' }));
                    }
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
          {fieldErrors.requestedPellets ? (
            <span role="alert" className="font-body text-body-sm text-error">
              {fieldErrors.requestedPellets}
            </span>
          ) : null}
        </div>

        <div className="flex items-center justify-between p-3.5 rounded-md bg-light-surface border border-light-outline-variant">
          <div>
            <p className="font-label text-label-md text-light-on-surface">
              Enable Schedule
            </p>
            <p className="font-body text-body-sm text-light-on-surface-variant">
              ESP32 syncs enabled schedules to NVS for local NTP execution.
            </p>
          </div>
          <ToggleSwitch
            checked={enabled}
            onChange={setEnabled}
            ariaLabel="Enable feeding schedule"
          />
        </div>
      </form>
    </Modal>
  );
}
