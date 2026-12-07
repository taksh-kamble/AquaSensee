import { useEffect, useRef, useState } from 'react';
import { useNotifications } from '../../context/NotificationContext';
import { AlertBanner, Badge, LoadingSkeleton } from '../ui';

const SEVERITY_DOT = {
  CRITICAL: 'bg-error',
  WARNING: 'bg-warning',
  INFO: 'bg-aqua-blue',
};

function formatRelativeTime(isoDate) {
  if (!isoDate) return '';
  const diffMs = Date.now() - new Date(isoDate).getTime();
  if (!Number.isFinite(diffMs) || diffMs < 60000) return 'Just now';
  const mins = Math.floor(diffMs / 60000);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export default function NotificationBell() {
  const {
    notifications,
    unreadCount,
    notificationsLoading,
    notificationError,
    refreshNotifications,
    markRead,
    markAllRead,
  } = useNotifications();

  const [open, setOpen] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const containerRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;

    function handleOutsideClick(event) {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target)
      ) {
        setOpen(false);
      }
    }

    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    }

    document.addEventListener('mousedown', handleOutsideClick);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  async function handleToggle() {
    const nextOpen = !open;
    setOpen(nextOpen);
    if (nextOpen) {
      setActionError('');
      await refreshNotifications();
    }
  }

  async function handleMarkRead(id) {
    setActionBusy(true);
    setActionError('');
    try {
      await markRead(id);
    } catch (err) {
      setActionError(err.message || 'Failed to mark notification as read');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleMarkAllRead() {
    setActionBusy(true);
    setActionError('');
    try {
      await markAllRead();
    } catch (err) {
      setActionError(err.message || 'Failed to mark all notifications as read');
    } finally {
      setActionBusy(false);
    }
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={handleToggle}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={
          unreadCount > 0
            ? `${unreadCount} unread notifications`
            : 'Notifications'
        }
        className="relative inline-flex items-center justify-center w-9 h-9 rounded text-light-on-surface-variant hover:bg-light-surface-container-low transition-colors duration-state-change cursor-pointer"
      >
        <span
          className="material-symbols-outlined text-[20px]"
          aria-hidden="true"
        >
          notifications
        </span>
        {unreadCount > 0 ? (
          <Badge
            variant="numeric"
            aria-hidden="true"
            className="absolute -top-0.5 -right-0.5"
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </Badge>
        ) : null}
      </button>

      {open ? (
        <div
          role="dialog"
          aria-label="Recent notifications"
          className="absolute right-0 mt-2 w-80 sm:w-96 rounded-lg bg-light-surface-container-lowest border border-light-outline-variant shadow-xl z-40 overflow-hidden"
        >
          <header className="flex items-center justify-between gap-3 px-4 py-3 border-b border-light-outline-variant bg-light-surface-container-low">
            <div className="flex items-center gap-2">
              <h2 className="font-title text-title-sm text-light-on-surface">
                Notifications
              </h2>
              {unreadCount > 0 ? (
                <Badge tone="aqua">{unreadCount} unread</Badge>
              ) : null}
            </div>
            <button
              type="button"
              onClick={handleMarkAllRead}
              disabled={unreadCount === 0 || actionBusy}
              className="font-label text-label-md text-light-primary hover:underline disabled:opacity-40 disabled:no-underline cursor-pointer disabled:cursor-not-allowed"
            >
              Mark all read
            </button>
          </header>

          <div className="max-h-96 overflow-y-auto divide-y divide-light-outline-variant">
            {actionError || notificationError ? (
              <div className="p-3">
                <AlertBanner
                  tone="error"
                  message={actionError || notificationError}
                  action={
                    <button
                      type="button"
                      onClick={() => refreshNotifications()}
                      className="font-label text-label-sm text-error underline"
                    >
                      Retry
                    </button>
                  }
                />
              </div>
            ) : null}

            {notificationsLoading && notifications.length === 0 ? (
              <div className="p-4">
                <LoadingSkeleton rows={3} />
              </div>
            ) : notifications.length === 0 ? (
              <div className="px-4 py-8 text-center flex flex-col items-center gap-2">
                <span
                  className="material-symbols-outlined text-[24px] text-light-outline"
                  aria-hidden="true"
                >
                  notifications_none
                </span>
                <p className="font-body text-body-sm text-light-on-surface-variant">
                  You&apos;re all caught up. No aquarium alerts yet.
                </p>
              </div>
            ) : (
              notifications.slice(0, 15).map((item) => {
                const dotColor =
                  SEVERITY_DOT[item.severity] || SEVERITY_DOT.INFO;
                return (
                  <div
                    key={item._id}
                    className={`px-4 py-3 flex items-start gap-3 transition-colors duration-state-change ${
                      item.read
                        ? 'bg-light-surface-container-lowest'
                        : 'bg-aqua-soft/25'
                    }`}
                  >
                    <span
                      className={`w-2 h-2 rounded-full mt-2 shrink-0 ${dotColor}`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1 flex flex-col gap-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-mono-sm text-light-primary">
                          {item.deviceId}
                        </span>
                        <span className="font-mono text-mono-sm text-light-outline tabular-nums">
                          {formatRelativeTime(item.createdAt)}
                        </span>
                      </div>
                      <p className="font-body text-body-sm text-light-on-surface">
                        {item.message}
                      </p>
                      {!item.read ? (
                        <div className="pt-0.5">
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() => handleMarkRead(item._id)}
                            className="font-label text-label-sm text-light-primary hover:underline cursor-pointer disabled:opacity-50"
                          >
                            Mark read
                          </button>
                        </div>
                      ) : null}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
