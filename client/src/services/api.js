import { API_BASE_URL } from '../config/constants';

export class ApiError extends Error {
  constructor(status, message, code = 'UNKNOWN_ERROR', details = [], retryAfterSeconds = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

let unauthorizedHandler = null;

export function setUnauthorizedHandler(handler) {
  unauthorizedHandler = typeof handler === 'function' ? handler : null;
}

function getNormalizedBaseUrl() {
  return String(API_BASE_URL || '/api').replace(/\/+$/, '');
}

function buildFallbackMessage(status, code) {
  if (status === 401) return 'Authentication required. Please sign in again.';
  if (status === 403) return 'You do not have permission to access this resource.';
  if (status === 404) return 'Requested resource was not found.';
  if (status === 409) return 'This operation conflicts with an existing record or active process.';
  if (status === 429 || code === 'RATE_LIMITED') {
    return 'Too many attempts. Please wait a moment and try again.';
  }
  if (status >= 500) return 'Server error occurred. Please try again shortly.';
  return 'Request failed. Please check your input and try again.';
}

export async function apiRequest(
  path,
  {
    method = 'GET',
    body,
    query,
    headers = {},
    signal,
    suppressUnauthorizedHook = false,
  } = {}
) {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  let url = `${getNormalizedBaseUrl()}${cleanPath}`;

  if (query && typeof query === 'object') {
    const params = new URLSearchParams();
    for (const [key, val] of Object.entries(query)) {
      if (val !== undefined && val !== null && val !== '') {
        params.set(key, String(val));
      }
    }
    const qs = params.toString();
    if (qs) url += `?${qs}`;
  }

  const requestHeaders = { ...headers };
  const fetchOptions = {
    method,
    credentials: 'include',
    headers: requestHeaders,
    signal,
  };

  if (body !== undefined) {
    if (body instanceof FormData) {
      fetchOptions.body = body;
    } else {
      requestHeaders['Content-Type'] = 'application/json';
      fetchOptions.body = JSON.stringify(body);
    }
  }

  let response;
  try {
    response = await fetch(url, fetchOptions);
  } catch (networkErr) {
    if (networkErr && networkErr.name === 'AbortError') {
      throw networkErr;
    }
    throw new ApiError(
      0,
      'Unable to reach the AquaSense server. Check your connection and confirm the backend is running.',
      'NETWORK_ERROR'
    );
  }

  let payload = null;
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    payload = await response.json().catch(() => null);
  }

  if (!response.ok || (payload && payload.success === false)) {
    const status = response.status;
    const errorCode =
      (payload && payload.error && payload.error.code) ||
      (status === 401
        ? 'UNAUTHORIZED'
        : status === 403
          ? 'FORBIDDEN'
          : status === 409
            ? 'CONFLICT'
            : status === 429
              ? 'RATE_LIMITED'
              : status >= 500
                ? 'INTERNAL_ERROR'
                : 'REQUEST_ERROR');

    const details = (payload && payload.error && payload.error.details) || [];
    const retryAfterHeader = response.headers.get('retry-after');
    const retryAfterSeconds =
      (details && typeof details.retryAfterSeconds === 'number' && details.retryAfterSeconds) ||
      (retryAfterHeader && Number.isFinite(Number(retryAfterHeader)) ? Number(retryAfterHeader) : null);

    let message = (payload && payload.message) || buildFallbackMessage(status, errorCode);
    if (status === 429 && retryAfterSeconds) {
      message = `${message} Retry in ${retryAfterSeconds}s.`;
    }

    if (status === 401 && !suppressUnauthorizedHook && unauthorizedHandler) {
      unauthorizedHandler();
    }

    throw new ApiError(status, message, errorCode, details, retryAfterSeconds);
  }

  return {
    success: true,
    message: (payload && payload.message) || 'OK',
    data: (payload && payload.data) || {},
  };
}

export const authApi = {
  register: (body) =>
    apiRequest('/auth/register', {
      method: 'POST',
      body,
      suppressUnauthorizedHook: true,
    }),
  login: (body) =>
    apiRequest('/auth/login', {
      method: 'POST',
      body,
      suppressUnauthorizedHook: true,
    }),
  logout: () =>
    apiRequest('/auth/logout', {
      method: 'POST',
      suppressUnauthorizedHook: true,
    }),
  getMe: () =>
    apiRequest('/auth/me', {
      suppressUnauthorizedHook: true,
    }),
  updateMe: (body) =>
    apiRequest('/auth/me', {
      method: 'PUT',
      body,
    }),
};

export const deviceApi = {
  list: (options = {}) => apiRequest('/devices', { signal: options.signal }),
  create: (body) => apiRequest('/devices', { method: 'POST', body }),
  get: (deviceId, options = {}) =>
    apiRequest(`/devices/${encodeURIComponent(deviceId)}`, {
      signal: options.signal,
    }),
  update: (deviceId, body) =>
    apiRequest(`/devices/${encodeURIComponent(deviceId)}`, {
      method: 'PUT',
      body,
    }),
  rotateToken: (deviceId) =>
    apiRequest(`/devices/${encodeURIComponent(deviceId)}/rotate-token`, {
      method: 'POST',
    }),
};

export const sensorApi = {
  getLatest: (deviceId, options = {}) =>
    apiRequest('/sensors/latest', {
      query: { deviceId },
      signal: options.signal,
    }),
  getHistory: (deviceId, range = '24h', options = {}) =>
    apiRequest('/sensors/history', {
      query: { deviceId, range },
      signal: options.signal,
    }),
};

export const feedingApi = {
  triggerManualFeed: (deviceId, requestedPellets = 3) => {
    const pellets = Number(requestedPellets);
    const body =
      Number.isInteger(pellets) && pellets >= 3 && pellets % 3 === 0
        ? { deviceId, requestedPellets: pellets }
        : { deviceId, portionSize: pellets };
    return apiRequest('/device/feed', {
      method: 'POST',
      body,
    });
  },
  listSchedules: (deviceId, timezone, options = {}) =>
    apiRequest('/feeding/schedules', {
      query: { deviceId, timezone },
      signal: options.signal,
    }),
  createSchedule: (body) =>
    apiRequest('/feeding/schedule', { method: 'POST', body }),
  updateSchedule: (id, body) =>
    apiRequest(`/feeding/schedule/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body,
    }),
  deleteSchedule: (id) =>
    apiRequest(`/feeding/schedule/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  getHistory: (deviceId, limit = 50, timezone, options = {}) =>
    apiRequest('/feeding/history', {
      query: { deviceId, limit, timezone },
      signal: options.signal,
    }),
};

export const waterApi = {
  start: (deviceId, percentage, safetyConfirmed) =>
    apiRequest('/water-change/start', {
      method: 'POST',
      body: { deviceId, percentage, safetyConfirmed },
    }),
  stop: (deviceId) =>
    apiRequest('/water-change/stop', {
      method: 'POST',
      body: { deviceId },
    }),
  getStatus: (deviceId, options = {}) =>
    apiRequest('/water-change/status', {
      query: { deviceId },
      signal: options.signal,
    }),
  getHistory: (deviceId, limit = 50, options = {}) =>
    apiRequest('/water-change/history', {
      query: { deviceId, limit },
      signal: options.signal,
    }),
};

export const notificationApi = {
  list: (deviceId, options = {}) =>
    apiRequest('/notifications', {
      query: deviceId ? { deviceId } : undefined,
      signal: options.signal,
    }),
  markRead: (id) =>
    apiRequest(`/notifications/${encodeURIComponent(id)}/read`, {
      method: 'PATCH',
    }),
  markAllRead: () =>
    apiRequest('/notifications/read-all', {
      method: 'PATCH',
    }),
};

export const activityApi = {
  list: ({ deviceId, category = 'ALL', search = '', range = '7d' }, options = {}) =>
    apiRequest('/activity', {
      query: { deviceId, category, search, range },
      signal: options.signal,
    }),
};

export const aiApi = {
  analyzeFish: (deviceId, file, options = {}) => {
    const formData = new FormData();
    formData.append('deviceId', deviceId);
    formData.append('image', file);
    return apiRequest('/ai/analyze-fish', {
      method: 'POST',
      body: formData,
      signal: options.signal,
    });
  },
  getHistory: (deviceId, limit = 20, options = {}) =>
    apiRequest('/ai/history', {
      query: { deviceId, limit },
      signal: options.signal,
    }),
};
