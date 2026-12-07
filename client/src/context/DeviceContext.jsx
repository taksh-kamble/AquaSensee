import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { INITIAL_DEVICE_ID } from '../config/constants';
import { deviceApi } from '../services/api';
import { useAuth } from './AuthContext';

export const ACTIVE_DEVICE_STORAGE_KEY = 'aquasense_active_device_id';
const DeviceContext = createContext(null);

function resolveActiveDeviceId(list, currentId) {
  if (!Array.isArray(list) || list.length === 0) {
    return null;
  }
  if (currentId && list.some((d) => d.deviceId === currentId)) {
    return currentId;
  }
  const stored =
    typeof window !== 'undefined'
      ? window.localStorage.getItem(ACTIVE_DEVICE_STORAGE_KEY)
      : null;
  if (stored && list.some((d) => d.deviceId === stored)) {
    return stored;
  }
  if (list.some((d) => d.deviceId === INITIAL_DEVICE_ID)) {
    return INITIAL_DEVICE_ID;
  }
  return list[0].deviceId;
}

export function DeviceProvider({ children }) {
  const { user, authLoading } = useAuth();
  const [devices, setDevices] = useState([]);
  const [activeDeviceId, setActiveDeviceId] = useState(null);
  const [devicesLoading, setDevicesLoading] = useState(false);
  const [deviceError, setDeviceError] = useState(null);

  const currentUserId = user ? user.id || user._id || null : null;
  const currentUserIdRef = useRef(currentUserId);
  const previousUserIdRef = useRef(currentUserId);
  const refreshControllerRef = useRef(null);
  const refreshGenerationRef = useRef(0);

  currentUserIdRef.current = currentUserId;

  const selectDevice = useCallback((deviceId) => {
    setActiveDeviceId(deviceId || null);
    if (typeof window !== 'undefined') {
      if (deviceId) {
        window.localStorage.setItem(ACTIVE_DEVICE_STORAGE_KEY, deviceId);
      } else {
        window.localStorage.removeItem(ACTIVE_DEVICE_STORAGE_KEY);
      }
    }
  }, []);

  const refreshDevices = useCallback(
    async ({ silent = false } = {}) => {
      const expectedUserId = currentUserIdRef.current;
      if (!expectedUserId) {
        refreshGenerationRef.current += 1;
        if (refreshControllerRef.current) {
          refreshControllerRef.current.abort();
          refreshControllerRef.current = null;
        }
        setDevices([]);
        setActiveDeviceId(null);
        setDeviceError(null);
        return [];
      }

      if (refreshControllerRef.current) {
        refreshControllerRef.current.abort();
      }
      const controller = new AbortController();
      refreshControllerRef.current = controller;
      const reqGen = ++refreshGenerationRef.current;

      if (!silent) {
        setDevicesLoading(true);
        setDeviceError(null);
      }

      try {
        const response = await deviceApi.list({ signal: controller.signal });
        if (
          controller.signal.aborted ||
          reqGen !== refreshGenerationRef.current ||
          !currentUserIdRef.current ||
          currentUserIdRef.current !== expectedUserId
        ) {
          return [];
        }

        const fetchedDevices = Array.isArray(
          response.data && response.data.devices
        )
          ? response.data.devices
          : [];
        setDevices(fetchedDevices);
        setActiveDeviceId((prev) => {
          const nextId = resolveActiveDeviceId(fetchedDevices, prev);
          if (typeof window !== 'undefined') {
            if (nextId) {
              window.localStorage.setItem(ACTIVE_DEVICE_STORAGE_KEY, nextId);
            } else {
              window.localStorage.removeItem(ACTIVE_DEVICE_STORAGE_KEY);
            }
          }
          return nextId;
        });
        if (silent) {
          setDeviceError(null);
        }
        return fetchedDevices;
      } catch (err) {
        if (err && err.name === 'AbortError') {
          return [];
        }
        if (
          reqGen !== refreshGenerationRef.current ||
          !currentUserIdRef.current ||
          currentUserIdRef.current !== expectedUserId
        ) {
          return [];
        }
        if (!silent) {
          setDeviceError(err.message || 'Failed to load aquarium devices');
        }
        return [];
      } finally {
        if (refreshControllerRef.current === controller) {
          refreshControllerRef.current = null;
        }
        if (!silent && reqGen === refreshGenerationRef.current) {
          setDevicesLoading(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    const prevUserId = previousUserIdRef.current;
    previousUserIdRef.current = currentUserId;

    if (currentUserId) {
      if (prevUserId && prevUserId !== currentUserId) {
        setDevices([]);
        setActiveDeviceId(null);
        setDeviceError(null);
        if (typeof window !== 'undefined') {
          window.localStorage.removeItem(ACTIVE_DEVICE_STORAGE_KEY);
        }
      }
      refreshDevices();
    } else {
      refreshGenerationRef.current += 1;
      if (refreshControllerRef.current) {
        refreshControllerRef.current.abort();
        refreshControllerRef.current = null;
      }
      setDevices([]);
      setActiveDeviceId(null);
      setDeviceError(null);
      setDevicesLoading(false);

      // Clear persisted device selection only once auth initialization confirms user is logged out
      if (!authLoading && typeof window !== 'undefined') {
        window.localStorage.removeItem(ACTIVE_DEVICE_STORAGE_KEY);
      }
    }

    return () => {
      refreshGenerationRef.current += 1;
      if (refreshControllerRef.current) {
        refreshControllerRef.current.abort();
        refreshControllerRef.current = null;
      }
    };
  }, [currentUserId, authLoading, refreshDevices]);

  const createDevice = useCallback(
    async (payload) => {
      const response = await deviceApi.create(payload);
      const createdDevice = response.data && response.data.device;
      const provisionedToken = response.data && response.data.provisionedToken;
      if (createdDevice) {
        setDevices((prev) => [...prev, createdDevice]);
        selectDevice(createdDevice.deviceId);
      }
      return { device: createdDevice, provisionedToken };
    },
    [selectDevice]
  );

  const updateDevice = useCallback(async (deviceId, updates) => {
    const response = await deviceApi.update(deviceId, updates);
    const updatedDevice = response.data && response.data.device;
    if (updatedDevice) {
      setDevices((prev) =>
        prev.map((d) =>
          d.deviceId === updatedDevice.deviceId ? updatedDevice : d
        )
      );
    }
    return updatedDevice;
  }, []);

  const rotateDeviceToken = useCallback(async (deviceId) => {
    const response = await deviceApi.rotateToken(deviceId);
    return {
      deviceId: response.data && response.data.deviceId,
      provisionedToken: response.data && response.data.provisionedToken,
    };
  }, []);

  const activeDevice = useMemo(
    () => devices.find((d) => d.deviceId === activeDeviceId) || null,
    [devices, activeDeviceId]
  );

  const value = useMemo(
    () => ({
      devices,
      activeDeviceId,
      activeDevice,
      devicesLoading,
      deviceError,
      selectDevice,
      refreshDevices,
      createDevice,
      updateDevice,
      rotateDeviceToken,
    }),
    [
      devices,
      activeDeviceId,
      activeDevice,
      devicesLoading,
      deviceError,
      selectDevice,
      refreshDevices,
      createDevice,
      updateDevice,
      rotateDeviceToken,
    ]
  );

  return (
    <DeviceContext.Provider value={value}>{children}</DeviceContext.Provider>
  );
}

export function useDevices() {
  const ctx = useContext(DeviceContext);
  if (!ctx) {
    throw new Error('useDevices must be used within a DeviceProvider');
  }
  return ctx;
}
