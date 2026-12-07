export function FullPageLoader({ message = 'Loading AquaSense...' }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="min-h-screen bg-light-surface flex flex-col items-center justify-center gap-3 p-6"
    >
      <div
        className="w-9 h-9 rounded-full border-2 border-light-primary border-t-transparent animate-spin"
        aria-hidden="true"
      />
      <p className="font-body text-body-sm text-light-on-surface-variant">
        {message}
      </p>
    </div>
  );
}

export function LoadingSkeleton({ rows = 3, className = '' }) {
  return (
    <div
      role="status"
      aria-label="Loading content"
      className={`flex flex-col gap-3 animate-pulse ${className}`}
    >
      {Array.from({ length: rows }).map((_, idx) => (
        <div
          key={idx}
          className="h-4 rounded bg-light-surface-container w-full"
        />
      ))}
    </div>
  );
}

const BANNER_STYLES = {
  error: {
    box: 'bg-error-container/70 border-error/30 text-on-error-container',
    icon: 'error',
    iconColor: 'text-error',
  },
  warning: {
    box: 'bg-warning-container/60 border-warning-container text-on-warning-container',
    icon: 'warning',
    iconColor: 'text-warning',
  },
  success: {
    box: 'bg-success-container/70 border-success/30 text-on-success-container',
    icon: 'check_circle',
    iconColor: 'text-success',
  },
  info: {
    box: 'bg-aqua-soft/70 border-aqua-blue/30 text-light-on-primary-container',
    icon: 'info',
    iconColor: 'text-light-primary',
  },
};

export function AlertBanner({
  tone = 'info',
  title,
  message,
  action,
  onDismiss,
  className = '',
}) {
  if (!message && !title) return null;
  const palette = BANNER_STYLES[tone] || BANNER_STYLES.info;

  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`flex items-start justify-between gap-3 p-3.5 rounded-md border ${palette.box} ${className}`}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <span
          className={`material-symbols-outlined text-[18px] shrink-0 mt-0.5 ${palette.iconColor}`}
          aria-hidden="true"
        >
          {palette.icon}
        </span>
        <div className="flex flex-col gap-0.5 min-w-0">
          {title ? (
            <p className="font-label text-label-md">{title}</p>
          ) : null}
          {message ? (
            <p className="font-body text-body-sm">{message}</p>
          ) : null}
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {action}
        {onDismiss ? (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss notification"
            className="inline-flex items-center justify-center w-6 h-6 rounded hover:bg-black/5"
          >
            <span
              className="material-symbols-outlined text-[16px]"
              aria-hidden="true"
            >
              close
            </span>
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function EmptyState({
  icon = 'water_drop',
  title,
  description,
  action,
  className = '',
}) {
  return (
    <div
      className={`bg-light-surface-container-lowest border border-light-outline-variant rounded-lg p-8 text-center flex flex-col items-center gap-3 ${className}`}
    >
      <span className="inline-flex items-center justify-center w-12 h-12 rounded-md bg-aqua-soft text-aqua-blue">
        <span
          className="material-symbols-outlined text-[24px]"
          aria-hidden="true"
        >
          {icon}
        </span>
      </span>
      <div className="flex flex-col gap-1 max-w-md">
        <h3 className="font-title text-title-md text-light-on-surface">
          {title}
        </h3>
        {description ? (
          <p className="font-body text-body-sm text-light-on-surface-variant">
            {description}
          </p>
        ) : null}
      </div>
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  );
}
