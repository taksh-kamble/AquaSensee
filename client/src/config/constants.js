export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '/api';

export const INITIAL_DEVICE_ID =
  import.meta.env.VITE_INITIAL_DEVICE_ID || 'AQUA-01-ESP32';

export const POLLING_INTERVALS_MS = Object.freeze({
  NORMAL_MONITORING: Number(import.meta.env.VITE_POLLING_NORMAL_MS) || 5000,
  ACTIVE_WATER_CHANGE:
    Number(import.meta.env.VITE_POLLING_WATER_CHANGE_MS) || 2000,
});

export const COMMAND_STATUSES = Object.freeze({
  PENDING: 'PENDING',
  RUNNING: 'RUNNING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
  STOPPED: 'STOPPED',
  EXPIRED: 'EXPIRED',
});

export const ALLOWED_WATER_CHANGE_PERCENTAGES = Object.freeze([10, 20, 25, 30]);

export const PELLETS_PER_CYCLE = 3;
export const ALLOWED_FEED_PELLETS = Object.freeze([3, 6, 9, 12, 15, 18, 24, 30]);
