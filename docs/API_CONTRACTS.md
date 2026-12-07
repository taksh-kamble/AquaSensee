# AquaSense API Conventions, Shared Data Contracts & Device Provisioning

This document specifies the verified HTTP REST contracts implemented in `server/`, derived from [prd.md](../prd.md) and [implementation_plan.md](../implementation_plan.md).

---

## 1. API Response Conventions, Headers & Error Codes

### 1.1 Standard Success Envelope
All JSON success responses return:

```json
{
  "success": true,
  "message": "Human-readable status summary",
  "data": {}
}
```

### 1.2 Standard Error Envelope
All validation, authentication, authorization, and server errors return:

```json
{
  "success": false,
  "message": "Clear error description",
  "error": {
    "code": "VALIDATION_ERROR",
    "details": []
  }
}
```

- `error.details` is an array (`[]` by default, or `[{ field, message }]` for Mongoose validation/unique-conflict errors). Rate-limit responses include `{ retryAfterSeconds }` and missing Gemini configuration responses include `{ reason }`.

### 1.3 HTTP Status Codes & Error Codes
- **HTTP Status Codes:**
  - `200 OK` – Successful read, update, acknowledgment, or deduplicated retry replay.
  - `201 Created` – Resource, telemetry reading, analysis, or queued command created.
  - `400 Bad Request` – Malformed JSON, validation error, missing `safetyConfirmed: true`, disconnected `HC-SR04`, or invalid bounds.
  - `401 Unauthorized` – Missing/invalid/expired JWT `token` cookie (`UNAUTHORIZED`) or missing/invalid `x-device-token` (`DEVICE_UNAUTHORIZED`).
  - `403 Forbidden` – User does not own target `deviceId`/resource or `params.id` conflicts with `body.deviceId` (`FORBIDDEN`).
  - `404 Not Found` – Unknown route or missing resource/device (`NOT_FOUND`).
  - `409 Conflict` – Duplicate email, active water-change conflict (`CONFLICT`), or duplicate/terminal command ack (`DUPLICATE_ACK`).
  - `413 Payload Too Large` – Uploaded fish image exceeds `MAX_AI_UPLOAD_MB` (`PAYLOAD_TOO_LARGE`).
  - `429 Too Many Requests` – Auth rate limit (`RATE_LIMITED` on `/api/auth/login` & `/api/auth/register`) or upstream Gemini quota limit.
  - `500 Internal Server Error` – Unexpected server failure (`INTERNAL_ERROR`) or missing mandatory server security config such as `JWT_SECRET` / `DEVICE_TOKEN_PEPPER` (`CONFIG_ERROR`).
  - `502 Bad Gateway` – Malformed, empty, or rejected upstream Gemini response (`UPSTREAM_ERROR`).
  - `503 Service Unavailable` – Missing/placeholder Gemini credentials/model, unsupported model, or upstream network timeout (`AI_UNAVAILABLE`).

- **Canonical `ERROR_CODES` (`server/config/constants.js`):**
  `VALIDATION_ERROR`, `UNAUTHORIZED`, `DEVICE_UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `DUPLICATE_ACK`, `RATE_LIMITED`, `PAYLOAD_TOO_LARGE`, `AI_UNAVAILABLE`, `UPSTREAM_ERROR`, `INTERNAL_ERROR`, `CONFIG_ERROR`.

### 1.4 CORS, Proxy Trust & Rate-Limit Headers
- CORS allows configured `CLIENT_ORIGIN` with `credentials: true` and exposes `Retry-After`, `X-RateLimit-Limit`, `X-RateLimit-Remaining`, and `X-RateLimit-Reset`.
- `TRUST_PROXY` defaults to `false` (ignoring spoofed `X-Forwarded-For` headers on direct LAN setups) and validates `true`, integer hop counts, `loopback`/`linklocal`/`uniquelocal`, or IP/CIDR lists at startup.

---

## 2. Shared Constants, Enumerations & Timing Defaults

- **Initial Device ID:** `AQUA-01-ESP32` (`INITIAL_DEVICE_ID`; all device-scoped records keyed by uppercase `deviceId`).
- **Command & Operation Statuses (`COMMAND_STATUSES`):** `PENDING`, `RUNNING`, `COMPLETED`, `FAILED`, `STOPPED`, `EXPIRED`. (`waterTanks.waterChangeStatus` also supports `'IDLE'`.)
- **Command Types (`COMMAND_TYPES`):** `FEED`, `WATER_CHANGE`, `STOP`.
- **Allowed Water-Change Percentages:** `10`, `20`, `25`, `30`.
- **Operational Timeouts & Cooldowns (v1 HTTP REST only; no Socket.IO):**
  - Frontend normal polling: `5000` ms (`5s`); active water-change polling: `2000` ms (`2s`).
  - ESP32 command polling default: `2000–5000` ms (`ESP32_COMMAND_POLL_MIN_MS` / `ESP32_COMMAND_POLL_MAX_MS`).
  - `DEVICE_OFFLINE_THRESHOLD_MS`: `120000` ms (2 minutes).
  - `COMMAND_EXPIRY_MS`: `300000` ms (5 minutes for `PENDING` commands).
  - `RUNNING_COMMAND_TIMEOUT_MS`: `900000` ms (15 minutes without active progress/ack updates).
  - `ALERT_COOLDOWN_MS`: `900000` ms (15 minutes per threshold alert type per device).
  - `MAX_AI_UPLOAD_MB`: `5` MB (default memory upload cap).

---

## 3. Endpoint Contracts

### 3.1 Health & Authentication (`/api/health`, `/api/auth/*`)
- **`GET /api/health`** *(Public)* → `200` `{ service, moduleSystem: "commonjs", initialDeviceId, timestamp }`.
- **`POST /api/auth/register`** *(Public, rate-limited)* → Body `{ fullName, email, password (min 8) }`. Sets HTTP-only `token` cookie (`SameSite=Lax`, `Max-Age` aligned to `JWT_EXPIRES_IN`). Returns `201` `{ user }` (or `409` duplicate email).
- **`POST /api/auth/login`** *(Public, rate-limited)* → Body `{ email, password }`. Sets HTTP-only `token` cookie. Returns `200` `{ user }` (`401` invalid credentials, `429` rate limit).
- **`POST /api/auth/logout`** *(Public)* → Clears `token` cookie; returns `200` `{}`.
- **`GET /api/auth/me`** *(User JWT)* → `200` `{ user }` (`id`, `fullName`, `email`, `avatarUrl`, `role`, `notificationPreferences`, timestamps).
- **`PUT /api/auth/me`** *(User JWT)* → Body `{ fullName?, notificationPreferences?: { temperatureAlerts?, waterLevelAlerts?, deviceOfflineAlerts?, feedingAlerts? } }`. Returns `200` `{ user }` (`email` and `role` cannot be changed here).

### 3.2 Aquarium Devices & Provisioning (`/api/devices*`)
- **`GET /api/devices`** *(User JWT)* → Syncs connection status and returns `200` `{ devices }` (redacts `deviceTokenHash`, `offlineAlertSent`, `alertState`).
- **`POST /api/devices`** *(User JWT)* → Body `{ deviceId? (non-empty string, defaults to INITIAL_DEVICE_ID), name, capacityLiters (1..50000), minSafeLevelPercent? (10..90), minTempThreshold? (0..45), maxTempThreshold? (0..45, > min), controllerModel? }`. Returns `201` `{ device, provisionedToken }` (`provisionedToken` returned **once only**).
- **`GET /api/devices/:id`** *(User JWT + Owner)* → Syncs online/offline state and returns `200` `{ device }`.
- **`PUT /api/devices/:id`** *(User JWT + Owner)* → Updates `{ name, capacityLiters, minSafeLevelPercent, minTempThreshold, maxTempThreshold, controllerModel, autoWaterChangeEnabled }` (`controllerModel` must be non-empty if supplied; `autoWaterChangeEnabled` must be boolean). Returns `200` `{ device }`.
- **`POST /api/devices/:id/rotate-token`** *(User JWT + Owner)* → Replaces `deviceTokenHash` immediately (invalidating previous token) and returns `200` `{ deviceId, provisionedToken }`.

### 3.3 Sensor Telemetry & Monitoring (`/api/sensors*`)
- **`POST /api/sensors`** *(Device `x-device-token`)*:
  - Updates `lastSeenAt`, `connectionStatus: "ONLINE"`, `sensorHealth`, `waterTanks.aquariumLevel`, and optional `ipAddress`.
  - When `sensorFlags.ds18b20Connected` is not `false`, `temperature` (`-10..85`) is required; when `false`, stored `temperature` is normalized to `null` (same for `sensorFlags.hcSr04Connected` and `waterLevel` `0..100`, with optional `distanceCm` `0..500`).
  - `turbidityQuality` (`GOOD | MODERATE | POOR | DIRTY | SENSOR_ERROR`) is classified consistently across ESP32 and backend using shared provisional ADC thresholds (`TURBIDITY_CLEAN_THRESHOLD=3500`, `TURBIDITY_MODERATE_THRESHOLD=2500`, `TURBIDITY_POOR_THRESHOLD=1500`, `TURBIDITY_DIRTY_WHEN_HIGH=false`); disconnected/error sensors always map to `SENSOR_ERROR`. `waterClarity` (`0–100`) is computed server-side from `turbidityRaw` only when `turbidityConnected` is `true` and calibration mode is configured (`pending_physical_testing` forces `waterClarity: null`; uncalibrated ADC is never labeled NTU or claimed scientifically calibrated).
  - Emits deduplicated `TEMPERATURE` (`WARNING`) and `WATER_LEVEL` (`CRITICAL`) alerts honoring `ALERT_COOLDOWN_MS`, recovery resets, and user `notificationPreferences`. Disconnected probes never emit threshold alerts or clear alert state.

  ```json
  {
    "deviceId": "AQUA-01-ESP32",
    "temperature": 27.4,
    "waterLevel": 85,
    "distanceCm": 5.1,
    "turbidityRaw": 3200,
    "turbidityQuality": "MODERATE",
    "turbidityConnected": true,
    "sensorFlags": {
      "ds18b20Connected": true,
      "hcSr04Connected": true,
      "turbidityConnected": true
    },
    "ipAddress": "192.168.1.99",
    "timestamp": "2026-12-07T10:30:00Z"
  }
  ```

- **`GET /api/sensors/latest?deviceId=`** *(User JWT + Owner)* → Returns `200` `{ deviceId, connectionStatus, outdated, lastSeenAt, sensorHealth, calibrationStatus, reading }` (`reading` is `null` if no telemetry exists).
- **`GET /api/sensors/history?deviceId=&range=1h|24h|7d|30d`** *(User JWT + Owner)* → Returns `200` `{ deviceId, range, summary: { count, avgTemperature, avgWaterLevel, avgWaterClarity }, readings }` (averages exclude `null` samples).

### 3.4 Commands, Manual Feed & Schedule Synchronization (`/api/device/*`, `/api/feeding/*`)
- **`POST /api/device/feed`** *(User JWT + Owner)* → Body `{ deviceId, requestedPellets? (multiple of 3, 3..30), cycles? (1..10), portionSize? (>0 and <=50) }`. Resolves `cycles = requestedPellets / 3` (since 1 SG90 servo movement drops ~3 pellets). Creates `FeedingRecord` (`MANUAL`, `WEB`) and `FEED` command (`payload: { requestedPellets, cycles, portionSize }`). Returns `201` `{ command, feedingRecord }`.
- **`GET /api/device/:id/commands`** *(Device `x-device-token`)* → Expires stale `PENDING` and `RUNNING` commands first, marks device online, prioritizes `STOP` ahead of other commands, and suppresses any `PENDING` `WATER_CHANGE` targeted by a `PENDING` `STOP`. Returns `200`:

  ```json
  {
    "deviceId": "AQUA-01-ESP32",
    "deviceConfig": {
      "autoWaterChangeEnabled": false,
      "minSafeLevelPercent": 50
    },
    "commands": [
      {
        "_id": "675...",
        "commandId": "cmd_a1b2c3d4e5f6",
        "deviceId": "AQUA-01-ESP32",
        "command": "FEED",
        "payload": { "requestedPellets": 6, "cycles": 2, "portionSize": 3 },
        "status": "PENDING",
        "expiresAt": "2026-12-07T10:35:00.000Z",
        "createdAt": "2026-12-07T10:30:00.000Z"
      }
    ]
  }
  ```

- **`POST /api/device/commands/ack`** *(Device `x-device-token`)* → Body `{ deviceId, commandId, status ("RUNNING"|"COMPLETED"|"FAILED"|"STOPPED"), failureReason? }`. Rejects duplicate/terminal transitions with `409 DUPLICATE_ACK`. On `STOP` `COMPLETED`/`STOPPED`, atomically stops only the exact linked `WATER_CHANGE` command and `WaterChangeRecord` (if non-terminal) and sets pumps `OFF`. Returns `200` `{ command }`.
- **`GET /api/device/:id/schedules`** *(Device `x-device-token`)* → Returns enabled schedules (`syncStatus` updated to `"SYNCED"`, `lastSyncedAt` set) plus `deviceConfig` (`autoWaterChangeEnabled`, `minSafeLevelPercent`) as `200` `{ deviceId, syncedAt, deviceConfig, schedules }`.
- **Schedule CRUD *(User JWT + Owner)*:**
  - `POST /api/feeding/schedule`: `{ deviceId, label?, time ("HH:MM"), daysOfWeek?, requestedPellets? (multiple of 3, 3..30), portionSize? (0.1..50), rotations? (1..10), enabled? }` → `201` `{ schedule }`.
  - `GET /api/feeding/schedules?deviceId=&timezone=` → `200` `{ deviceId, nextFeeding, schedules }`.
  - `PUT /api/feeding/schedule/:id` → `200` `{ schedule }` (resets `syncStatus: "PENDING_SYNC"`).
  - `DELETE /api/feeding/schedule/:id` → `200` `{ id }`.
- **`POST /api/feeding/history`** *(Device `x-device-token`)* → ESP32 autonomous schedule execution report `{ deviceId, scheduleId?, occurrenceId? | idempotencyKey? | executionId?, requestedPellets?, portionSize? (default 1.5, >0 and <=50), status?, executedAt?, notes? }`. Deduplicates by `(deviceId, idempotencyKey)` returning `201` (`deduplicated: false`) on first insert or `200` (`deduplicated: true`) on retries/races.
- **`GET /api/feeding/history?deviceId=&limit=&timezone=`** *(User JWT + Owner)* → `limit` clamped to `[1, 200]` (default `50`). Returns `200` `{ deviceId, nextFeeding, records }`.

### 3.5 Water Management & Pump Safety (`/api/water-change/*`)
- Flow sensors and external bucket float switches are excluded from the current prototype hardware; continuous tank level relies strictly on `HC-SR04` in the main aquarium, and safety relies on software max runtime, stall detection, single-pump mutual exclusion, and manual bucket inspection.
- **`POST /api/water-change/start`** *(User JWT + Owner)* → Body `{ deviceId, percentage (10|20|25|30), safetyConfirmed: true }`. Enforces active `HC-SR04` connection, non-null level, `currentLevel - percentage >= minSafeLevelPercent`, `maxPumpRuntimeSec` (if configured), and an atomic partial unique index allowing at most one `PENDING`/`RUNNING` water change per `deviceId` (`409 CONFLICT` otherwise). Returns `201` `{ command, waterChange }`.
- **`POST /api/water-change/stop`** *(User JWT + Owner)* → Enqueues targeted `STOP` command (`relatedRecordId` + `payload.targetCommandId`) and returns `201` `{ command }`.
- **`POST /api/water-change/status`** *(Device `x-device-token`)* → Flat status payload (`commandId?`, `triggerSource? ("MANUAL"|"AUTO_TURBIDITY"|"AUTO_REFILL")`, `percentage?`, `aquariumLevel?`, `freshTankLevel?`, `wasteTankLevel?`, `pump1Status?`, `pump2Status?`, `waterChangeStatus?`, `currentStep?`, `progressPercent?`, `durationSeconds?`, `failureReason?`). Supports autonomous ESP32 `AUTO-*` operation creation when `autoWaterChangeEnabled` is true. If `"IDLE"` arrives while a `RUNNING` operation exists, performs idempotent reboot recovery (`WaterChangeRecord` and linked `WATER_CHANGE` `Command` -> `FAILED`, preserving progress/duration). Terminal states are protected against stale out-of-order `RUNNING` packets. Returns `200` flat status object:

  ```json
  {
    "deviceId": "AQUA-01-ESP32",
    "aquariumLevel": 85,
    "freshTankLevel": 90,
    "wasteTankLevel": 15,
    "pump1Status": "OFF",
    "pump2Status": "OFF",
    "waterChangeStatus": "RUNNING",
    "currentStep": "DRAINING",
    "progressPercent": 35,
    "durationSeconds": 45,
    "updatedAt": "2026-12-07T10:31:00.000Z"
  }
  ```

- **`GET /api/water-change/status?deviceId=`** *(User JWT + Owner)* → Expires stale `PENDING`/`RUNNING` operations and returns `200` flat status object above.
- **`GET /api/water-change/history?deviceId=&limit=`** *(User JWT + Owner)* → `limit` clamped to `[1, 200]` (default `50`). Returns `200` `{ deviceId, records }`.

### 3.6 AI Fish Health Screening (`/api/ai/*`)
- **`POST /api/ai/analyze-fish`** *(User JWT + Owner, `multipart/form-data`)* → Accepts `deviceId` and `image` (`image/jpeg`, `image/png`, `image/webp` validated by MIME + file header magic bytes, max `MAX_AI_UPLOAD_MB` MB). Buffer is cleared in `finally` immediately after Gemini inference (zero retained image files).
  - Returns `201` `{ deviceId, analysis }` where `analysis` contains `id`, `deviceId`, `createdAt`, and the 7 canonical fields (`possibleCondition`, `matchPercentage`, `confidence`, `observations`, `aiAssessment`, `suggestedNextSteps`, `uncertain`).
- **`GET /api/ai/history?deviceId=&limit=`** *(User JWT + Owner)* → `limit` clamped to `[1, 100]` (default `20`). Returns `200` `{ deviceId, analyses }` (text summaries only).

### 3.7 Notifications & Activity History (`/api/notifications/*`, `/api/activity`)
- **`GET /api/notifications?deviceId=`** *(User JWT, optional `deviceId` ownership check)* → Returns `200` `{ unreadCount, notifications }` (up to 50 most recent).
- **`PATCH /api/notifications/:id/read`** *(User JWT + Owner)* → Marks single alert read (`200` `{ notification }`).
- **`PATCH /api/notifications/read-all`** *(User JWT)* → Marks all user notifications read (`200` `{}`).
- **`GET /api/activity?deviceId=&category=&search=&range=7d|30d|all`** *(User JWT + Owner)* → Aggregates `FEEDING`, `WATER_CHANGE`, `AI_ANALYSIS`, and `SENSOR_EVENT` notifications (`TEMPERATURE`, `WATER_LEVEL`, `DEVICE_OFFLINE`), returning `200` `{ deviceId, activities }` (capped at 100 items).

---

## 4. Device Provisioning & `x-device-token` Security

1. **Token Generation & Rotation:** Provisioning (`POST /api/devices`) and rotation (`POST /api/devices/:id/rotate-token`) generate 32-byte random hex tokens returned once in `provisionedToken`.
2. **Backend Storage:** Only an HMAC-SHA256 hash keyed with `DEVICE_TOKEN_PEPPER` is stored in `Devices.deviceTokenHash` (`select: false`, `timingSafeEqual` verification). Raw tokens are never stored in MongoDB, browser storage, or `GET /api/devices` responses.
3. **Device / Mock Configuration:** ESP32 firmware (NVS/config) or `server/mock/mockDevice.js` (`MOCK_DEVICE_TOKEN`) attaches the raw token in the `x-device-token` header on every device request without exposing it in URLs or logs.
4. **Scope Isolation:** `deviceAuth` enforces exact `deviceId` matching between `x-device-token` credentials, route `:id`, and request `body.deviceId`, rejecting invalid credentials with `401` and scope mismatches with `403`.
