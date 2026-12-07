import { useEffect, useRef, useState } from 'react';
import DeviceProvisionModal from '../components/DeviceProvisionModal';
import {
  AlertBanner,
  Button,
  Card,
  EmptyState,
  InputField,
  StatusBadge,
  ToggleSwitch,
} from '../components/ui';
import { useAuth } from '../context/AuthContext';
import { useDevices } from '../context/DeviceContext';
import { formatScheduleOrEventTime } from '../utils/formatters';

export default function Settings() {
  const { user, updateProfile, logout } = useAuth();
  const {
    devices,
    activeDevice,
    devicesLoading,
    updateDevice,
  } = useDevices();

  // Profile form state
  const [fullName, setFullName] = useState('');
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileBanner, setProfileBanner] = useState(null);

  // Notification preferences state
  const [notifPrefs, setNotifPrefs] = useState({
    temperatureAlerts: true,
    waterLevelAlerts: true,
    deviceOfflineAlerts: true,
    feedingAlerts: false,
  });
  const [notifSavingKey, setNotifSavingKey] = useState(null);
  const [notifBanner, setNotifBanner] = useState(null);

  // Aquarium settings form state
  const [aquariumName, setAquariumName] = useState('');
  const [capacityLiters, setCapacityLiters] = useState('');
  const [minSafeLevelPercent, setMinSafeLevelPercent] = useState('');
  const [minTempThreshold, setMinTempThreshold] = useState('');
  const [maxTempThreshold, setMaxTempThreshold] = useState('');
  const [aquariumSaving, setAquariumSaving] = useState(false);
  const [aquariumErrors, setAquariumErrors] = useState({});
  const [aquariumBanner, setAquariumBanner] = useState(null);

  // Provision / rotate modal
  const [modalState, setModalState] = useState({ open: false, mode: 'create' });

  const lastSyncedUserIdRef = useRef(null);
  const lastSyncedDeviceIdRef = useRef(null);

  const userId = user ? user.id || user._id || null : null;
  const activeDeviceId = activeDevice ? activeDevice.deviceId : null;

  useEffect(() => {
    if (!userId) {
      lastSyncedUserIdRef.current = null;
      setFullName('');
      return;
    }

    if (lastSyncedUserIdRef.current !== userId) {
      lastSyncedUserIdRef.current = userId;
      setFullName(user.fullName || '');
      setProfileBanner(null);
      setNotifBanner(null);
    }
  }, [userId, user]);

  useEffect(() => {
    if (user && user.notificationPreferences) {
      setNotifPrefs({
        temperatureAlerts: Boolean(
          user.notificationPreferences.temperatureAlerts
        ),
        waterLevelAlerts: Boolean(
          user.notificationPreferences.waterLevelAlerts
        ),
        deviceOfflineAlerts: Boolean(
          user.notificationPreferences.deviceOfflineAlerts
        ),
        feedingAlerts: Boolean(user.notificationPreferences.feedingAlerts),
      });
    }
  }, [user?.notificationPreferences]);

  useEffect(() => {
    if (!activeDeviceId || !activeDevice) {
      if (lastSyncedDeviceIdRef.current !== null) {
        lastSyncedDeviceIdRef.current = null;
        setAquariumErrors({});
        setAquariumBanner(null);
      }
      return;
    }

    if (lastSyncedDeviceIdRef.current !== activeDeviceId) {
      lastSyncedDeviceIdRef.current = activeDeviceId;
      setAquariumName(activeDevice.name || '');
      setCapacityLiters(
        activeDevice.capacityLiters !== undefined
          ? String(activeDevice.capacityLiters)
          : '100'
      );
      setMinSafeLevelPercent(
        activeDevice.minSafeLevelPercent !== undefined
          ? String(activeDevice.minSafeLevelPercent)
          : '50'
      );
      setMinTempThreshold(
        activeDevice.minTempThreshold !== undefined
          ? String(activeDevice.minTempThreshold)
          : '24.0'
      );
      setMaxTempThreshold(
        activeDevice.maxTempThreshold !== undefined
          ? String(activeDevice.maxTempThreshold)
          : '29.0'
      );
      setAquariumErrors({});
      setAquariumBanner(null);
    }
  }, [activeDeviceId, activeDevice]);

  async function handleProfileSubmit(event) {
    event.preventDefault();
    setProfileBanner(null);
    const trimmed = fullName.trim();
    if (trimmed.length < 2) {
      setProfileBanner({
        tone: 'error',
        message: 'Full name must be at least 2 characters.',
      });
      return;
    }

    setProfileSaving(true);
    try {
      await updateProfile({ fullName: trimmed });
      setProfileBanner({
        tone: 'success',
        message: 'Profile updated successfully.',
      });
    } catch (err) {
      setProfileBanner({
        tone: 'error',
        message: err.message || 'Failed to update profile.',
      });
    } finally {
      setProfileSaving(false);
    }
  }

  async function handleToggleNotification(key, nextValue) {
    const previous = notifPrefs[key];
    const nextPrefs = { ...notifPrefs, [key]: nextValue };
    setNotifPrefs(nextPrefs);
    setNotifSavingKey(key);
    setNotifBanner(null);

    try {
      await updateProfile({ notificationPreferences: nextPrefs });
      setNotifBanner({
        tone: 'success',
        message: 'Notification preferences saved.',
      });
    } catch (err) {
      setNotifPrefs((curr) => ({ ...curr, [key]: previous }));
      setNotifBanner({
        tone: 'error',
        message: err.message || 'Failed to update notification preferences.',
      });
    } finally {
      setNotifSavingKey(null);
    }
  }

  function validateAquariumForm() {
    const errors = {};
    if (!aquariumName.trim()) {
      errors.aquariumName = 'Aquarium name is required.';
    }
    const cap = Number(capacityLiters);
    if (!Number.isFinite(cap) || cap < 1 || cap > 50000) {
      errors.capacityLiters = 'Capacity must be between 1 and 50,000 liters.';
    }
    const safeLvl = Number(minSafeLevelPercent);
    if (!Number.isFinite(safeLvl) || safeLvl < 10 || safeLvl > 90) {
      errors.minSafeLevelPercent = 'Minimum safe level must be 10% to 90%.';
    }
    const minT = Number(minTempThreshold);
    const maxT = Number(maxTempThreshold);
    if (!Number.isFinite(minT) || minT < 0 || minT > 45) {
      errors.minTempThreshold = 'Min temperature must be 0°C to 45°C.';
    }
    if (!Number.isFinite(maxT) || maxT < 0 || maxT > 45) {
      errors.maxTempThreshold = 'Max temperature must be 0°C to 45°C.';
    }
    if (Number.isFinite(minT) && Number.isFinite(maxT) && minT >= maxT) {
      errors.maxTempThreshold =
        'Max temperature must be greater than min temperature.';
    }
    setAquariumErrors(errors);
    return Object.keys(errors).length === 0;
  }

  async function handleSaveThresholds(event) {
    event.preventDefault();
    if (!activeDevice) return;
    setAquariumBanner(null);
    if (!validateAquariumForm()) return;

    setAquariumSaving(true);
    try {
      await updateDevice(activeDevice.deviceId, {
        name: aquariumName.trim(),
        capacityLiters: Number(capacityLiters),
        minSafeLevelPercent: Number(minSafeLevelPercent),
        minTempThreshold: Number(minTempThreshold),
        maxTempThreshold: Number(maxTempThreshold),
      });
      setAquariumBanner({
        tone: 'success',
        message: `Saved settings and thresholds for ${aquariumName.trim()}.`,
      });
    } catch (err) {
      setAquariumBanner({
        tone: 'error',
        message: err.message || 'Failed to update aquarium settings.',
      });
    } finally {
      setAquariumSaving(false);
    }
  }

  const sensorHealth = (activeDevice && activeDevice.sensorHealth) || {};
  const connectedCount = ['ds18b20', 'hcSr04', 'turbidity'].filter(
    (k) => sensorHealth[k] === 'CONNECTED'
  ).length;
  const isOnline = activeDevice && activeDevice.connectionStatus === 'ONLINE';

  return (
    <div className="flex flex-col gap-6">
      {/* Page Header */}
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="font-headline text-headline-lg text-light-on-surface">
            Settings
          </h2>
          <p className="font-body text-body-md text-light-on-surface-variant">
            Manage your profile, aquarium thresholds, notifications, and ESP32
            hardware.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="primary"
            icon="add"
            onClick={() => setModalState({ open: true, mode: 'create' })}
          >
            Add Aquarium
          </Button>
          <Button variant="secondary" icon="logout" onClick={logout}>
            Log out
          </Button>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Profile Settings (6 cols) */}
        <Card
          as="section"
          variant="action"
          className="lg:col-span-6 p-6 flex flex-col gap-5"
        >
          <header className="border-b border-light-outline-variant pb-3">
            <h3 className="font-title text-title-lg text-light-on-surface">
              Profile Settings
            </h3>
            <p className="font-body text-body-sm text-light-on-surface-variant">
              Update your account identity and view sign-in details.
            </p>
          </header>

          {profileBanner ? (
            <AlertBanner
              tone={profileBanner.tone}
              message={profileBanner.message}
              onDismiss={() => setProfileBanner(null)}
            />
          ) : null}

          <div className="flex items-center gap-4">
            <img
              src="/assets/default-avatar.svg"
              alt={(user && user.fullName) || 'Profile avatar'}
              className="w-16 h-16 rounded-full object-cover border border-light-outline-variant"
            />
            <div className="flex flex-col gap-1">
              <button
                type="button"
                disabled
                title="Default avatar used in v1"
                className="px-3 py-1.5 rounded border border-light-outline-variant bg-light-surface text-label-md font-label text-light-on-surface-variant opacity-60 cursor-not-allowed self-start"
              >
                Change Photo
              </button>
              <span className="font-body text-body-sm text-light-outline">
                Default avatar in v1 (photo upload outside v1 scope)
              </span>
            </div>
          </div>

          <form
            id="profile-settings-form"
            onSubmit={handleProfileSubmit}
            className="grid grid-cols-1 gap-4"
          >
            <InputField
              label="Full Name"
              type="text"
              required
              minLength={2}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
            />

            <InputField
              label="Email Address"
              type="email"
              readOnly
              value={(user && user.email) || ''}
              helperText="Primary login email is read-only in AquaSense v1."
            />
          </form>

          <footer className="pt-3 border-t border-light-outline-variant flex items-center justify-between gap-3">
            <span className="font-body text-body-sm text-light-outline">
              Password changes &amp; account deletion are not enabled in v1.
            </span>
            <Button
              type="submit"
              form="profile-settings-form"
              variant="primary"
              loading={profileSaving}
            >
              Update Profile
            </Button>
          </footer>
        </Card>

        {/* Aquarium Settings (6 cols) */}
        {!devicesLoading && (devices.length === 0 || !activeDevice) ? (
          <div className="lg:col-span-6">
            <EmptyState
              icon="water_drop"
              title="No aquariums provisioned yet"
              description="Provision your first ESP32 controller to generate its x-device-token and configure temperature and safe-level thresholds."
              action={
                <Button
                  variant="primary"
                  icon="add"
                  onClick={() => setModalState({ open: true, mode: 'create' })}
                >
                  Provision First Aquarium
                </Button>
              }
            />
          </div>
        ) : (
          <Card
            as="section"
            variant="action"
            className="lg:col-span-6 p-6 flex flex-col gap-5"
          >
            <header className="border-b border-light-outline-variant pb-3">
              <h3 className="font-title text-title-lg text-light-on-surface">
                Aquarium Settings
              </h3>
              <p className="font-body text-body-sm text-light-on-surface-variant">
                Configure tank capacity, minimum safe water level, and alert
                thresholds.
              </p>
            </header>

            {aquariumBanner ? (
              <AlertBanner
                tone={aquariumBanner.tone}
                message={aquariumBanner.message}
                onDismiss={() => setAquariumBanner(null)}
              />
            ) : null}

            <form
              id="aquarium-settings-form"
              onSubmit={handleSaveThresholds}
              noValidate
              className="grid grid-cols-1 sm:grid-cols-2 gap-4"
            >
              <div className="sm:col-span-2">
                <InputField
                  label="Aquarium Name"
                  type="text"
                  required
                  value={aquariumName}
                  onChange={(e) => {
                    setAquariumName(e.target.value);
                    if (aquariumErrors.aquariumName) {
                      setAquariumErrors((p) => ({ ...p, aquariumName: '' }));
                    }
                  }}
                  error={aquariumErrors.aquariumName}
                />
              </div>

              <InputField
                label="Device ID"
                type="text"
                readOnly
                value={activeDevice ? activeDevice.deviceId : ''}
              />

              <InputField
                label="Capacity (Liters)"
                type="number"
                min="1"
                max="50000"
                value={capacityLiters}
                onChange={(e) => {
                  setCapacityLiters(e.target.value);
                  if (aquariumErrors.capacityLiters) {
                    setAquariumErrors((p) => ({ ...p, capacityLiters: '' }));
                  }
                }}
                error={aquariumErrors.capacityLiters}
              />

              <InputField
                label="Min Temp Alert (°C)"
                type="number"
                min="0"
                max="45"
                step="0.5"
                value={minTempThreshold}
                onChange={(e) => {
                  setMinTempThreshold(e.target.value);
                  if (aquariumErrors.minTempThreshold) {
                    setAquariumErrors((p) => ({ ...p, minTempThreshold: '' }));
                  }
                }}
                error={aquariumErrors.minTempThreshold}
              />

              <InputField
                label="Max Temp Alert (°C)"
                type="number"
                min="0"
                max="45"
                step="0.5"
                value={maxTempThreshold}
                onChange={(e) => {
                  setMaxTempThreshold(e.target.value);
                  if (aquariumErrors.maxTempThreshold) {
                    setAquariumErrors((p) => ({ ...p, maxTempThreshold: '' }));
                  }
                }}
                error={aquariumErrors.maxTempThreshold}
              />

              <div className="sm:col-span-2">
                <InputField
                  label="Min Safe Water Level (%)"
                  type="number"
                  min="10"
                  max="90"
                  value={minSafeLevelPercent}
                  onChange={(e) => {
                    setMinSafeLevelPercent(e.target.value);
                    if (aquariumErrors.minSafeLevelPercent) {
                      setAquariumErrors((p) => ({
                        ...p,
                        minSafeLevelPercent: '',
                      }));
                    }
                  }}
                  error={aquariumErrors.minSafeLevelPercent}
                  helperText="Water changes draining below this threshold are blocked."
                />
              </div>
            </form>

            <footer className="pt-3 border-t border-light-outline-variant flex items-center justify-between gap-3">
              <span className="font-body text-body-sm text-light-outline">
                Device removal is not enabled in v1.
              </span>
              <Button
                type="submit"
                form="aquarium-settings-form"
                variant="secondary"
                loading={aquariumSaving}
              >
                Save Thresholds
              </Button>
            </footer>
          </Card>
        )}

        {/* Notification Settings (6 cols) */}
        <Card
          as="section"
          className="lg:col-span-6 p-6 flex flex-col gap-4"
        >
          <header className="border-b border-light-outline-variant pb-3">
            <h3 className="font-title text-title-lg text-light-on-surface">
              Notification Settings
            </h3>
            <p className="font-body text-body-sm text-light-on-surface-variant">
              Choose which aquarium events create persistent alerts.
            </p>
          </header>

          {notifBanner ? (
            <AlertBanner
              tone={notifBanner.tone}
              message={notifBanner.message}
              onDismiss={() => setNotifBanner(null)}
            />
          ) : null}

          <div className="divide-y divide-light-outline-variant">
            <div className="py-3 flex items-center justify-between gap-4">
              <div>
                <p className="font-title text-title-sm text-light-on-surface">
                  Temperature Alerts
                </p>
                <p className="font-body text-body-sm text-light-on-surface-variant">
                  Notify when water leaves{' '}
                  {activeDevice
                    ? `${activeDevice.minTempThreshold}°C – ${activeDevice.maxTempThreshold}°C`
                    : 'target range'}
                </p>
              </div>
              <ToggleSwitch
                checked={notifPrefs.temperatureAlerts}
                disabled={notifSavingKey === 'temperatureAlerts'}
                ariaLabel="Temperature alerts"
                onChange={(val) =>
                  handleToggleNotification('temperatureAlerts', val)
                }
              />
            </div>

            <div className="py-3 flex items-center justify-between gap-4">
              <div>
                <p className="font-title text-title-sm text-light-on-surface">
                  Water-Level Alerts
                </p>
                <p className="font-body text-body-sm text-light-on-surface-variant">
                  Notify if tank drops below{' '}
                  {activeDevice ? `${activeDevice.minSafeLevelPercent}%` : 'safe threshold'}{' '}
                  or water change fails
                </p>
              </div>
              <ToggleSwitch
                checked={notifPrefs.waterLevelAlerts}
                disabled={notifSavingKey === 'waterLevelAlerts'}
                ariaLabel="Water-level alerts"
                onChange={(val) =>
                  handleToggleNotification('waterLevelAlerts', val)
                }
              />
            </div>

            <div className="py-3 flex items-center justify-between gap-4">
              <div>
                <p className="font-title text-title-sm text-light-on-surface">
                  Device Offline Notifications
                </p>
                <p className="font-body text-body-sm text-light-on-surface-variant">
                  Alert when ESP32 misses sync beyond configured timeout
                </p>
              </div>
              <ToggleSwitch
                checked={notifPrefs.deviceOfflineAlerts}
                disabled={notifSavingKey === 'deviceOfflineAlerts'}
                ariaLabel="Device offline notifications"
                onChange={(val) =>
                  handleToggleNotification('deviceOfflineAlerts', val)
                }
              />
            </div>

            <div className="py-3 flex items-center justify-between gap-4">
              <div>
                <p className="font-title text-title-sm text-light-on-surface">
                  Feeding Notifications
                </p>
                <p className="font-body text-body-sm text-light-on-surface-variant">
                  Confirmations for completed and failed feedings
                </p>
              </div>
              <ToggleSwitch
                checked={notifPrefs.feedingAlerts}
                disabled={notifSavingKey === 'feedingAlerts'}
                ariaLabel="Feeding notifications"
                onChange={(val) =>
                  handleToggleNotification('feedingAlerts', val)
                }
              />
            </div>
          </div>
        </Card>

        {/* Device Settings (ESP32) & Token Rotation (6 cols) */}
        {activeDevice ? (
          <Card
            as="section"
            className="lg:col-span-6 p-6 flex flex-col gap-4"
          >
            <header className="flex items-center justify-between gap-3 border-b border-light-outline-variant pb-3">
              <div>
                <h3 className="font-title text-title-lg text-light-on-surface">
                  Device Settings (ESP32)
                </h3>
                <p className="font-body text-body-sm text-light-on-surface-variant">
                  Controller connectivity, sensor diagnostics, and token
                  security.
                </p>
              </div>
              <StatusBadge status={activeDevice.connectionStatus} />
            </header>

            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="p-3.5 rounded-md bg-light-surface border border-light-outline-variant">
                <dt className="font-label text-label-sm text-light-on-surface-variant">
                  Controller
                </dt>
                <dd className="font-mono text-mono-sm text-light-on-surface mt-1">
                  {activeDevice.controllerModel || 'ESP32-WROOM-32'}
                </dd>
              </div>
              <div className="p-3.5 rounded-md bg-light-surface border border-light-outline-variant">
                <dt className="font-label text-label-sm text-light-on-surface-variant">
                  IP Address
                </dt>
                <dd className="font-mono text-mono-sm text-light-on-surface mt-1 tabular-nums">
                  {activeDevice.ipAddress || 'Not reported yet'}
                </dd>
              </div>
              <div className="p-3.5 rounded-md bg-light-surface border border-light-outline-variant">
                <dt className="font-label text-label-sm text-light-on-surface-variant">
                  Last Synchronization
                </dt>
                <dd className="font-mono text-mono-sm text-light-on-surface mt-1 tabular-nums">
                  {activeDevice.lastSeenAt
                    ? formatScheduleOrEventTime(activeDevice.lastSeenAt)
                    : 'Never synced'}
                </dd>
              </div>
              <div className="p-3.5 rounded-md bg-light-surface border border-light-outline-variant">
                <dt className="font-label text-label-sm text-light-on-surface-variant">
                  Sensor Bus Status
                </dt>
                <dd
                  className={`font-label text-label-md mt-1 ${
                    connectedCount === 3
                      ? 'text-success'
                      : isOnline
                        ? 'text-warning'
                        : 'text-light-on-surface-variant'
                  }`}
                >
                  {connectedCount} / 3 Connected
                </dd>
              </div>
            </dl>

            <div className="p-3.5 rounded-md bg-light-surface-container-low border border-light-outline-variant">
              <p className="font-body text-body-sm text-light-on-surface-variant">
                Raw <code className="font-mono text-mono-sm">x-device-token</code>{' '}
                credentials are hashed on the backend and never exposed on API
                reads. Rotate the token below if provisioning new ESP32
                firmware or replacing a compromised key.
              </p>
            </div>

            <footer className="pt-3 border-t border-light-outline-variant flex items-center justify-end">
              <Button
                variant="secondary"
                icon="key"
                onClick={() => setModalState({ open: true, mode: 'rotate' })}
              >
                Rotate Device Token
              </Button>
            </footer>
          </Card>
        ) : null}
      </div>

      <DeviceProvisionModal
        open={modalState.open}
        mode={modalState.mode}
        targetDevice={activeDevice}
        onClose={() => setModalState({ open: false, mode: 'create' })}
      />
    </div>
  );
}
