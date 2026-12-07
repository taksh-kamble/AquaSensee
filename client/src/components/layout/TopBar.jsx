import { Link, useLocation } from 'react-router-dom';
import { getRouteMeta } from '../../config/navigation';
import { useAuth } from '../../context/AuthContext';
import { useDevices } from '../../context/DeviceContext';
import { Badge } from '../ui';
import NotificationBell from './NotificationBell';

export default function TopBar({ onOpenMobileNav }) {
  const { pathname } = useLocation();
  const { user } = useAuth();
  const {
    devices,
    activeDeviceId,
    activeDevice,
    devicesLoading,
    selectDevice,
  } = useDevices();

  const routeMeta = getRouteMeta(pathname);
  const hasDevice = Boolean(activeDevice);
  const isOnline =
    activeDevice && activeDevice.connectionStatus === 'ONLINE';

  return (
    <header className="h-16 bg-light-surface-container-lowest border-b border-light-outline-variant px-3 sm:px-4 lg:px-8 flex items-center justify-between gap-2 sm:gap-4 sticky top-0 z-20">
      <div className="flex items-center gap-2 sm:gap-3 min-w-0">
        <button
          type="button"
          onClick={onOpenMobileNav}
          aria-label="Open navigation menu"
          className="lg:hidden inline-flex items-center justify-center w-9 h-9 rounded text-light-on-surface-variant hover:bg-light-surface-container-low cursor-pointer"
        >
          <span
            className="material-symbols-outlined text-[22px]"
            aria-hidden="true"
          >
            menu
          </span>
        </button>

        <div className="flex flex-col min-w-0">
          <nav
            aria-label="Breadcrumb"
            className="hidden sm:flex items-center gap-1.5 text-light-outline"
          >
            <span className="font-label text-label-md">AquaSense</span>
            <span
              className="material-symbols-outlined text-[14px]"
              aria-hidden="true"
            >
              chevron_right
            </span>
            <span className="font-label text-label-md text-light-on-surface">
              {routeMeta.label}
            </span>
          </nav>
          <h1 className="font-title text-title-md text-light-on-surface sm:hidden truncate">
            {routeMeta.label}
          </h1>
        </div>
      </div>

      <div className="flex items-center gap-2 sm:gap-3 shrink-0">
        {/* Aquarium Selector */}
        <div className="relative">
          <label htmlFor="aquarium-select" className="sr-only">
            Select aquarium
          </label>
          <select
            id="aquarium-select"
            value={activeDeviceId || ''}
            disabled={devicesLoading || devices.length === 0}
            onChange={(e) => selectDevice(e.target.value)}
            className="h-9 truncate pl-2.5 sm:pl-3 pr-7 sm:pr-8 py-1.5 rounded bg-light-surface-container-low border border-light-outline-variant text-label-md font-label text-light-on-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus:border-aqua-blue disabled:opacity-60 max-w-[130px] sm:max-w-[240px]"
          >
            {devicesLoading ? (
              <option value="">Loading aquariums...</option>
            ) : devices.length === 0 ? (
              <option value="">No aquariums linked</option>
            ) : (
              devices.map((dev) => (
                <option key={dev.deviceId} value={dev.deviceId}>
                  {dev.name} ({dev.deviceId})
                </option>
              ))
            )}
          </select>
        </div>

        {/* Online Status Pill */}
        <Badge
          role="status"
          tone={!hasDevice ? 'neutral' : isOnline ? 'success' : 'error'}
          dot={hasDevice}
          className="hidden md:inline-flex py-1"
        >
          {!hasDevice ? 'No Device' : isOnline ? 'Online' : 'Offline'}
        </Badge>

        {/* Notification Bell */}
        <NotificationBell />

        {/* User Profile Avatar */}
        <Link
          to="/settings"
          aria-label="User profile settings"
          className="flex items-center gap-2 pl-1"
        >
          <img
            src="/assets/default-avatar.svg"
            alt={(user && user.fullName) || 'User profile'}
            className="w-8 h-8 rounded-full object-cover border border-light-outline-variant"
          />
        </Link>
      </div>
    </header>
  );
}
