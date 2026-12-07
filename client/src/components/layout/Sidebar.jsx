import { useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { NAV_ITEMS } from '../../config/navigation';
import { useAuth } from '../../context/AuthContext';
import { useDevices } from '../../context/DeviceContext';

export default function Sidebar() {
  const { user, logout } = useAuth();
  const { activeDevice } = useDevices();
  const [loggingOut, setLoggingOut] = useState(false);

  const isOnline = activeDevice && activeDevice.connectionStatus === 'ONLINE';
  const statusDotClass = !activeDevice
    ? 'bg-light-outline'
    : isOnline
      ? 'bg-success'
      : 'bg-error';
  const statusTextClass = !activeDevice
    ? 'text-light-on-surface-variant'
    : isOnline
      ? 'text-success'
      : 'text-error';
  const statusLabel = !activeDevice
    ? 'No device'
    : isOnline
      ? 'Connected'
      : 'Offline';

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await logout();
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <aside className="hidden lg:flex lg:flex-col lg:w-[260px] lg:shrink-0 min-h-screen bg-light-surface-container-lowest border-r border-light-outline-variant justify-between">
      <div className="flex flex-col gap-6 p-5">
        {/* Brand Identity */}
        <Link to="/dashboard" className="flex items-center gap-3 px-2 py-1">
          <div className="w-9 h-9 rounded-md bg-aqua-soft flex items-center justify-center shrink-0">
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M12 2.5C12 2.5 5.5 10.1 5.5 14.8C5.5 18.5 8.4 21.5 12 21.5C15.6 21.5 18.5 18.5 18.5 14.8C18.5 10.1 12 2.5 12 2.5Z"
                stroke="#159BC4"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d="M8.5 15.2C9.5 16.4 10.9 16.8 12.2 16.2C13.5 15.6 14.8 15.8 15.6 16.8"
                stroke="#16A995"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
            </svg>
          </div>
          <div className="flex flex-col">
            <span className="font-title text-title-md text-light-on-surface tracking-tight">
              AquaSense
            </span>
            <span className="font-label text-label-sm text-light-outline">
              Smart Aquarium
            </span>
          </div>
        </Link>

        {/* Primary Navigation */}
        <nav aria-label="Main navigation" className="flex flex-col gap-1">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.path}
              to={item.path}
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
                  <span className="font-label text-label-lg">{item.label}</span>
                </>
              )}
            </NavLink>
          ))}
        </nav>
      </div>

      {/* Sidebar Footer: Device Status + User Profile + Logout */}
      <div className="p-4 border-t border-light-outline-variant flex flex-col gap-3">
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
          <span
            className={`font-label text-label-sm shrink-0 ${statusTextClass}`}
          >
            {statusLabel}
          </span>
        </div>

        <Link
          to="/settings"
          className="flex items-center gap-3 px-2 py-1 rounded hover:bg-light-surface-container-low transition-colors duration-state-change"
        >
          <img
            src="/assets/default-avatar.svg"
            alt={(user && user.fullName) || 'User avatar'}
            className="w-9 h-9 rounded-full object-cover border border-light-outline-variant shrink-0"
          />
          <div className="min-w-0 flex-1">
            <p className="font-label text-label-lg text-light-on-surface truncate">
              {(user && user.fullName) || 'AquaSense User'}
            </p>
            <p className="font-body text-body-sm text-light-on-surface-variant truncate">
              {(user && user.email) || ''}
            </p>
          </div>
        </Link>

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
      </div>
    </aside>
  );
}
