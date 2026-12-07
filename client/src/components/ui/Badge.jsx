const TONE_MAP = {
  success: {
    container: 'bg-success-container text-on-success-container',
    dot: 'bg-success',
  },
  warning: {
    container: 'bg-warning-container text-on-warning-container',
    dot: 'bg-warning',
  },
  error: {
    container: 'bg-error-container text-on-error-container',
    dot: 'bg-error',
  },
  aqua: {
    container: 'bg-aqua-soft text-light-on-primary-container',
    dot: 'bg-aqua-blue',
  },
  teal: {
    container: 'bg-teal-soft text-light-on-secondary-container',
    dot: 'bg-ocean-teal',
  },
  neutral: {
    container: 'bg-light-surface-container text-light-on-surface-variant',
    dot: 'bg-light-outline',
  },
};

export function Badge({
  children,
  tone = 'neutral',
  dot = false,
  variant = 'pill',
  className = '',
  ...rest
}) {
  if (variant === 'numeric') {
    return (
      <span
        data-component-id="badge-numeric"
        data-component-type="badge"
        data-component-variant="numeric"
        className={`inline-flex items-center justify-center min-w-4 h-4 px-1 rounded-full bg-light-primary text-light-on-primary font-label text-label-sm tabular-nums ${className}`}
        {...rest}
      >
        {children}
      </span>
    );
  }

  const palette = TONE_MAP[tone] || TONE_MAP.neutral;

  return (
    <span
      data-component-id={`badge-${tone}`}
      data-component-type="badge"
      data-component-variant={tone}
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full font-label text-label-md ${palette.container} ${className}`}
      {...rest}
    >
      {dot ? (
        <span
          className={`w-1.5 h-1.5 rounded-full ${palette.dot}`}
          aria-hidden="true"
        />
      ) : null}
      {children}
    </span>
  );
}

const STATUS_CONFIG = {
  ONLINE: { tone: 'success', label: 'Online', dot: true },
  CONNECTED: { tone: 'success', label: 'Connected', dot: true },
  OFFLINE: { tone: 'error', label: 'Offline', dot: true },
  DISCONNECTED: { tone: 'error', label: 'Disconnected', dot: true },
  IDLE: { tone: 'neutral', label: 'Idle', dot: false },
  PENDING: { tone: 'warning', label: 'Pending', dot: true },
  RUNNING: { tone: 'aqua', label: 'Running', dot: true },
  COMPLETED: { tone: 'success', label: 'Completed', dot: true },
  FAILED: { tone: 'error', label: 'Failed', dot: true },
  STOPPED: { tone: 'warning', label: 'Stopped', dot: true },
  EXPIRED: { tone: 'neutral', label: 'Expired', dot: true },
  SYNCED: { tone: 'success', label: 'Synced', dot: true },
  PENDING_SYNC: { tone: 'warning', label: 'Pending Sync', dot: true },
};

export function StatusBadge({ status, labelOverride, className = '' }) {
  const normalized = String(status || 'IDLE').toUpperCase();
  const cfg = STATUS_CONFIG[normalized] || {
    tone: 'neutral',
    label: status || 'Unknown',
    dot: false,
  };
  return (
    <Badge tone={cfg.tone} dot={cfg.dot} className={className}>
      {labelOverride || cfg.label}
    </Badge>
  );
}

export default Badge;
