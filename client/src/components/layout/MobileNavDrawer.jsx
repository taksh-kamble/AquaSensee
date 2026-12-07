import { useEffect, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { NAV_ITEMS } from '../../config/navigation';
import { useAuth } from '../../context/AuthContext';
import { useDevices } from '../../context/DeviceContext';

export default function MobileNavDrawer({ open, onClose }) {
  const { user, logout } = useAuth();
  const { activeDevice } = useDevices();
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && onClose) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const isOnline = activeDevice && activeDevice.connectionStatus === 'ONLINE';
  const statusDotClass = !activeDevice
    ? 'bg-light-outline'
    : isOnline
      ? 'bg-success'
      : 'bg-error';
  const statusLabel = !activeDevice
    ? 'No device'
    : isOnline
      ? 'Connected'
      : 'Offline';

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await logout();
      if (onClose) onClose();
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 lg:hidden flex bg-light-on-surface/40"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && onClose) {
          onClose();
        }
      }}
    >
      <div
        id="mobile-nav-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="mobile-nav-title"
        data-component-id="modal-drawer"
        data-component-type="modal"
        data-component-variant="drawer"
        className="w-72 max-w-[85vw] h-full bg-light-surface-container-lowest border-r border-light-outline-variant shadow-xl flex flex-col justify-between"
      >
        <div className="flex flex-col min-h-0 flex-1">
          <header className="flex items-center justify-between px-5 py-4 border-b border-light-outline-variant">
            <span
              id="mobile-nav-title"
              className="font-title text-title-lg text-light-on-surface"
            >
              AquaSense
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close navigation"
              className="inline-flex items-center justify-center w-8 h-8 rounded text-light-outline hover:bg-light-surface-container-low"
            >
              <span
                className="material-symbols-outlined text-[20px]"
                aria-hidden="true"
              >
                close
              </span>
            </button>
          </header>

          <nav
            aria-label="Mobile navigation"
            className="p-4 flex flex-col gap-1 overflow-y-auto"
          >
            {NAV_ITEMS.map((item) => (
              <NavLink
                key={item.path}
                to={item.path}
                onClick={onClose}
                className={({ isActive }) =>
                  `flex items-center gap-3 px-3 py-2.5 rounded transition-colors duration-state-change ${
                    isActive
                      ? 'bg-aqua-soft text-light-on-primary-container font-semibold'
                      : 'text-light-on-surface-variant hover:bg-light-surface-container-low hover:text-light-on-surface'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <span
                      className={`material-symbols-outlined text-[20px] ${
                        isActive ? 'text-aqua-blue' : ''
                      }`}
                      aria-hidden="true"
                    >
                      {item.icon}
                    </span>
                    <span className="font-label text-label-lg">
                      {item.label}
                    </span>
                  </>
                )}
              </NavLink>
            ))}
          </nav>
        </div>

        <footer className="p-4 border-t border-light-outline-variant flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2 px-3 py-2 rounded bg-light-surface-container-low">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${statusDotClass}`}
                aria-hidden="true"
              />
              <span className="font-label text-label-md text-light-on-surface truncate">
                {activeDevice ? activeDevice.name : 'No Aquarium'}
              </span>
            </div>
            <span className="font-label text-label-sm text-light-on-surface-variant shrink-0">
              {statusLabel}
            </span>
          </div>

          <div className="flex items-center gap-3 px-2 py-1">
            <img
              src="/assets/default-avatar.svg"
              alt={(user && user.fullName) || 'User avatar'}
              className="w-8 h-8 rounded-full object-cover border border-light-outline-variant shrink-0"
            />
            <div className="min-w-0 flex-1">
              <p className="font-label text-label-md text-light-on-surface truncate">
                {(user && user.fullName) || 'AquaSense User'}
              </p>
              <p className="font-body text-body-sm text-light-on-surface-variant truncate">
                {(user && user.email) || ''}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleLogout}
            disabled={loggingOut}
            className="flex items-center gap-2.5 px-3 py-2 rounded text-light-on-surface-variant hover:bg-error-container/50 hover:text-error transition-colors duration-state-change disabled:opacity-60 cursor-pointer"
          >
            <span
              className="material-symbols-outlined text-[18px]"
              aria-hidden="true"
            >
              logout
            </span>
            <span className="font-label text-label-md">
              {loggingOut ? 'Logging out...' : 'Log out'}
            </span>
          </button>
        </footer>
      </div>
    </div>
  );
}
