# Implementation Plan: AquaSense â€“ AI and IoT-Based Smart Aquarium Management System

**Source Documents Analyzed:**
- [prd.md](file:///c:/Users/Admin/Projects/SmartAquarium/prd.md) (AquaSense PRD v1.0)
- [design preference/stitch_aquasense_smart_aquarium_platform](file:///c:/Users/Admin/Projects/SmartAquarium/design%20preference/stitch_aquasense_smart_aquarium_platform) (`aquasense_design_system.md` and 9 screen designs: `login`, `registration`, `dashboard`, `aquarium_monitoring`, `feeding_management`, `water_management`, `ai_disease_detection`, `activity_history`, `settings`)

---

## 1. Architecture & Technical Baseline

### 1.1 Fixed Technology Stack (Per PRD)
- **Frontend:** React.js + Tailwind CSS + Recharts using HTTP REST APIs and configurable polling in v1 (**5s** normal monitoring, **2s** active water-change monitoring; Socket.IO is not implemented in v1 and remains a future enhancement only).
- **Backend:** Node.js + Express.js using **CommonJS** (`require` / `module.exports` exclusively; no ES modules).
- **Database:** MongoDB (designed for multi-aquarium support per user with all device-related records linked by `deviceId`; initial physical device: `AQUA-01-ESP32`).
- **Authentication:** JWT stored in HTTP-only cookies + `bcrypt` password hashing for users (registration, login, logout, protected routes); per-device secret tokens via `x-device-token` HTTP header for ESP32 endpoints.
- **AI Screening:** Google Gemini API accessed solely from the Express backend (`geminiService.js`) with `GEMINI_MODEL` and upload size limits configured via backend environment variables; API key never exposed to the client; uploaded images discarded after analysis in v1.
- **Hardware & Simulation:** ESP32 (`AQUA-01-ESP32`) with NTP time synchronization over Wi-Fi using HTTP REST JSON APIs and configurable **2â€“5s** command polling (using `DS18B20`, `HC-SR04`, float switches, optional turbidity; flow sensors excluded from v1 hardware), preceded by a Node.js mock hardware simulator (`server/mock/mockDevice.js`).

### 1.2 UI/UX Baseline (Per Google Stitch Designs)
- **Theme & Tokens (`aquasense_design_system.md`):** Light-mode SaaS theme (`#F7FAFC` canvas, `#FFFFFF` card surfaces, `#E2E8F0` hairline borders, `#006480` primary, `#159BC4` aqua blue, `#16A995` ocean teal, semantic success/warning/error containers).
- **Typography & Icons:** `Inter` for UI/headings, `JetBrains Mono` for device IDs/timestamps/readouts (`tabular-nums` on all numeric metrics), and `Material Symbols Outlined` for iconography.
- **Application Shell:** Persistent `260px` left sidebar on desktop (collapsing into a `<dialog>` slide-over drawer on mobile/tablet), sticky `64px` top bar (breadcrumbs, aquarium selector dropdown, online status pill, notification bell with numeric badge, profile avatar), and a `1440px` max-width 12-column responsive grid.
- **v1 Design & Scope Alignments:**
  - **Turbidity Display:** Where Stitch mockups display placeholder `NTU` values (`320 NTU`), display calibrated water clarity as `0â€“100%` (using configurable calibration parameters pending physical testing) or an unavailable state when disconnected, never labeling uncalibrated readings as actual NTU.
  - **Forgot Password:** Include the `Forgot password?` UI entry point on Login; email-based recovery is outside v1 unless an email service is already available.
  - **Notification Bell:** Include persistent notification storage (`Notifications`) and APIs in v1 for important aquarium alerts.
  - **Profile Photo:** Use a default avatar in v1 (include upload only if possible without extra storage infrastructure).
  - **AI Analysis History:** Since uploaded images are discarded after analysis in v1, render structured text history cards without promising retained image thumbnails.
  - **Feeder Hopper Level:** Simulate hopper percentage in mock mode only; do not claim physical measurement until dedicated hardware is added.
- **Screens Covered by Stitch (9 total):**
  1. **Login** (`login/code.html`) â€“ Split brand/aquarium visual panel + email/password sign-in card.
  2. **Registration** (`registration/code.html`) â€“ Split brand/aquarium visual panel + full name/email/password registration card.
  3. **Dashboard** (`dashboard/code.html`) â€“ 4 primary metric cards, 24h Temperature & 7-day Water Level charts, Feeding Overview card (with `Feed Now` confirmation modal), Water Management Overview card, and Recent Activity & Alert banner.
  4. **Aquarium Monitoring** (`aquarium_monitoring/code.html`) â€“ 3 live sensor cards with sparklines, Detailed Environmental Analytics (3 charts with `1h / 24h / 7d / 30d` range tabs), and Sensor Health & Hardware Diagnostics (`DS18B20`, `HC-SR04`, `Turbidity Sensor`) + fault handling banner.
  5. **Feeding Management** (`feeding_management/code.html`) â€“ Manual Feeding card (status badge, execution progress, `Feed Now` modal), Next Scheduled Feeding countdown card, Feeding Schedules list (add/edit/delete/enable toggle + days of week), and Feeding History table (with `Details` and `Retry` actions).
  6. **Water Management** (`water_management/code.html`) â€“ 3 vertical tank level gauges (`Aquarium Tank`, `Freshwater Tank`, `Wastewater Tank`), Start Water Change card (`10% / 20% / 25% / 30%` selector, mandatory safety confirmation checkbox, `Stop Operation` emergency modal, `Start Water Change` confirmation modal), Live Operation Status card (7-state stepper: `Idle`, `Preparing`, `Draining`, `Refilling`, `Completed`, `Failed`, `Stopped`, progress bar, Pump 1/Pump 2 status, duration), and Water-Change History table.
  7. **AI Disease Detection** (`ai_disease_detection/code.html`) â€“ Drag-and-drop/file upload & image preview (`JPG, JPEG, PNG, WEBP`), `Analyze Fish` action, structured AI Screening Result card (possible condition, match badge, confidence pill, visible observations, AI assessment, suggested next steps, mandatory veterinary disclaimer), and Recent Analysis History grid.
  8. **Activity History** (`activity_history/code.html`) â€“ Category filter tabs (`All Activities`, `Feeding`, `Water Changes`, `AI Analyses`, `Sensor Events`), search input, date-range selector (`Last 7 days`, `Last 30 days`, `All time`), and Activity Data Table with `Details` action.
  9. **Settings** (`settings/code.html`) â€“ Profile Settings (photo, name, email), Aquarium Settings (name, readonly Device ID, capacity in liters, min/max temp thresholds), Notification Settings (4 toggle switches), and Device Settings (controller model, IP address, last sync, sensor bus status).

---

## 2. Finalized Decisions & Hardware-Dependent Pending Items

### 2.1 Finalized Technical & Architectural Decisions (Incorporated into Plan)
- **Authentication:** JWT-based user auth using HTTP-only cookies, `bcrypt` password hashing, registration, login, logout, and protected routes.
- **ESP32 Device Authentication:** Unique secret token per registered device transmitted via `x-device-token` HTTP header, validated on all device-specific endpoints, stored securely on backend/device, never exposed to frontend, with documented provisioning.
- **Device ID:** `AQUA-01-ESP32` standardized as the initial device ID across MongoDB, APIs, `mockDevice.js`, and ESP32 firmware.
- **Feeding Schedule Execution:** Backend stores and synchronizes schedules with the ESP32; ESP32 uses NTP time synchronization and executes schedules locally so feeding continues without browser or internet connectivity.
- **Turbidity Sensor Calibration:** Store raw ADC readings, display calibrated water clarity as `0â€“100%`, keep calibration formula/parameters configurable without inventing constants (calibration marked pending until physical testing), and show an unavailable state when disconnected.
- **Water Management & Limits:** Sensor-based control (`HC-SR04` continuous level + independent float-switch cutoffs; optional flow sensors excluded from v1 hardware, architecture kept extensible). Allowed water-change selections: `10%`, `20%`, `25%`, `30%`, validated against actual tank level and capacity to never violate minimum safe aquarium level; max pump runtime kept configurable until physical testing; independent ESP32 interlocks + continuous filtration/aeration.
- **Multiple Aquariums:** Database and backend support multiple aquariums per user via `deviceId` association on all device-related records; only one physical ESP32 (`AQUA-01-ESP32`) configured and tested initially.
- **Command & Operation Statuses:** Standardized across MongoDB, APIs, mock hardware, and ESP32 as `PENDING`, `RUNNING`, `COMPLETED`, `FAILED`, `STOPPED`, and `EXPIRED`.
- **Gemini AI & Image Retention:** `GEMINI_MODEL` and upload size limits configurable via backend env vars; `GEMINI_API_KEY` backend-only; uploaded images discarded after analysis (no thumbnails promised in history); structured MongoDB storage using canonical 7-field response (`possibleCondition`, `matchPercentage`, `confidence`, `observations[]`, `aiAssessment`, `suggestedNextSteps[]`, `uncertain`) + mandatory veterinary disclaimer + graceful failure/inconclusive handling.
- **Polling & Socket.IO:** HTTP REST APIs with configurable polling for v1 (**5s** frontend normal, **2s** frontend active water change, **2â€“5s** ESP32 commands); Socket.IO excluded from v1 (future enhancement only).
- **Secondary Stitch Features:** `Forgot password?` UI entry point (email recovery outside v1 unless email service exists), persistent Notification Bell storage/APIs in v1, default avatar in v1 (upload only if zero extra infra), and mock-only simulated feeder hopper level.

### 2.2 Remaining Decisions Requiring Physical Hardware Testing
These hardware-dependent constants must remain configurable in software and cannot be locked until physical assembly and bench/wet testing are performed:
1. **Turbidity Calibration Formula & Parameters:** Exact constants mapping raw turbidity ADC values to calibrated `0â€“100%` water clarity.
2. **DS18B20 & HC-SR04 Calibration Offsets:** Physical tank depth/height distance-to-percentage mapping and sensor offset tuning.
3. **Maximum Pump Runtime & Float-Switch Geometry:** Safe maximum pump runtime durations (seconds) and exact minimum aquarium / overflow / freshwater low-level float-switch positions.
4. **Servo Portion Calibration:** Physical servo rotation duration/angle per feeding portion.

*(Stitch packaging note: `aquasense_design_system.md` references `@components/*.html`, which are embedded inline in each screen's `code.html`; external `lh3.googleusercontent.com` sample image URLs will be replaced with local assets in Phase 0.)*

---

## 3. Recommended Implementation Order & Dependencies

The plan follows the PRD's 6-phase progression while adding an upfront **Phase 0 (Contract & Workspace Setup)** so frontend, backend, mock hardware, and ESP32 teams build against identical contracts.

```text
[Phase 0: Scaffolding & Contract Alignment]
       â”‚
       â”œâ”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”
       â–¼                          â–¼
[Phase 1: Backend & MongoDB]   [Phase 2: Frontend UI (Stitch)]
       â”‚                          â”‚
       â””â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”¬â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”˜
                  â–¼
[Phase 3: Mock Hardware Simulation & Web E2E Integration]
                  â”‚
                  â–¼
[Phase 4: Gemini AI Fish Disease Detection Integration]
                  â”‚
                  â–¼
[Phase 5: Physical ESP32 Hardware Integration]
                  â”‚
                  â–¼
[Phase 6: System-Wide Testing, Safety Audit & Acceptance]
```

**Critical Path:** Phase 0 â†’ Phase 1 (Core APIs & Schemas) + Phase 2 (Stitch UI Shell & Pages, in parallel once contracts are frozen) â†’ Phase 3 (Mock ESP32 wires real UI to real Backend/MongoDB) â†’ Phase 4 (Gemini AI service & upload pipeline) â†’ Phase 5 (Swap mock device for physical ESP32 with hardware safety interlocks) â†’ Phase 6 (Full end-to-end verification).

---

## 4. Detailed Phase-by-Phase Implementation Plan

### Phase 0: Project Scaffolding & Contract Alignment
**Goal:** Establish the `SmartAquarium/` workspace structure (`client/`, `server/`), freeze v1 API/JSON contracts, document device provisioning (`x-device-token`), and lock Tailwind design tokens from Stitch.
**Depends On:** None (all software architectural decisions are finalized; hardware-dependent calibration/runtime values remain configurable per Section 2.2).

| Task ID | Layer | Task Description | Dependencies |
|---|---|---|---|
| **P0.1** | Shared / Docs | Lock v1 API & JSON contract specification: `AQUA-01-ESP32` initial device ID, `x-device-token` device auth header, standardized statuses (`PENDING`, `RUNNING`, `COMPLETED`, `FAILED`, `STOPPED`, `EXPIRED`), allowed water-change options (`10`, `20`, `25`, `30`), 7-field canonical AI JSON schema, configurable polling intervals (5s / 2s / 2â€“5s), and device provisioning/token configuration guide. | None |
| **P0.2** | Backend | Initialize `server/` Node.js project (`package.json` without `"type": "module"` to enforce CommonJS), install Express/Mongoose/`bcrypt`/`jsonwebtoken`/`cookie-parser`/`multer`, configure `.env.example` (`PORT`, `MONGODB_URI`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `MAX_AI_UPLOAD_MB`, `JWT_SECRET`, `COOKIE_SECURE`, `INITIAL_DEVICE_ID=AQUA-01-ESP32`, `MAX_PUMP_RUNTIME_SEC`, `TURBIDITY_CALIBRATION_CONFIG`), and create the folder tree (`models/`, `routes/`, `controllers/`, `services/`, `middleware/`, `mock/`). | P0.1 |
| **P0.3** | Frontend | Initialize `client/` React project (`client/src/components/`, `pages/`, `services/`, `hooks/`), install Tailwind CSS and Recharts, configure configurable polling constants (`5000ms` normal / `2000ms` active water change), and configure `tailwind.config.js` using the exact tokens from Stitch (`colors`, `fontFamily`, `fontSize`, `spacing`, `borderRadius`, `transitionDuration`, `transitionTimingFunction`). | None |
| **P0.4** | Frontend | Configure global fonts (`Inter`, `JetBrains Mono`) and `Material Symbols Outlined` icons, and replace external Stitch placeholder URLs with local placeholder assets in `client/public/` or `client/src/assets/`. | P0.3 |
| **P0.5** | Testing | Validate baseline builds: confirm `client/` dev server renders styled Tailwind tokens and `server/` boots cleanly with CommonJS `require`/`module.exports`. | P0.2, P0.3 |

---

### Phase 1: Backend Core & MongoDB Database Layer
**Goal:** Build the Express REST API, MongoDB schemas, validation, command queue with duplicate-execution protection, and auth/settings foundation.
**Depends On:** Phase 0 (`P0.1`, `P0.2`).

#### 1A. Database Tasks (MongoDB)
| Task ID | Task Description | Dependencies |
|---|---|---|
| **P1.D1** | Configure MongoDB connection manager in `server/` with clean startup error handling and index initialization. | P0.2 |
| **P1.D2** | Implement `User.js` model (full name, unique email, `bcrypt` password hash, default avatar reference, notification preferences, role) per PRD Section 8 & Stitch Settings/Registration. | P1.D1 |
| **P1.D3** | Implement `Device.js` model supporting multiple aquariums per user (`userId` reference, unique `deviceId` seeded/tested with `AQUA-01-ESP32`, hashed/securely stored device secret token, `name`, `capacityLiters`, `minSafeLevelPercent`, `minTempThreshold`, `maxTempThreshold`, `controllerModel`, `ipAddress`, `connectionStatus`, `lastSeenAt`, `sensorHealth` for DS18B20/HC-SR04/Turbidity). | P1.D1 |
| **P1.D4** | Implement `Sensor.js` (`SensorReadings` collection: `deviceId`, `temperature`, `waterLevel`, `turbidityRaw` ADC reading, `waterClarity` 0â€“100% or `null` while calibration is pending/disconnected, `turbidityConnected`, `sensorFlags`, `timestamp`) with compound index on `(deviceId, timestamp)` for fast `1h / 24h / 7d / 30d` queries. | P1.D1 |
| **P1.D5** | Implement `Command.js` (`Commands` collection: `commandId`, `deviceId`, `commandType`, `payload`, `status` enum [`PENDING`, `RUNNING`, `COMPLETED`, `FAILED`, `STOPPED`, `EXPIRED`], `expiresAt`, `acknowledgedAt`, `idempotencyKey`/`executionLock`) to enforce single-execution and expiration per `deviceId`. | P1.D1 |
| **P1.D6** | Implement `Feeding.js` (`FeedingRecords` collection linked to `deviceId`, covering manual and ESP32-executed scheduled runs with standardized statuses) and `FeedingSchedule.js` (`deviceId`, `time`, `label`, `daysOfWeek`, `portionSize`, `enabled`, `syncStatus`, `updatedAt`) for backend storage and ESP32 synchronization. | P1.D1 |
| **P1.D7** | Implement `WaterChange.js` (`WaterChangeRecords` collection: `deviceId`, `percentage` enum [`10`, `20`, `25`, `30`], `estimatedVolumeLiters` extensible for future flow sensors, `durationSeconds`, `status` enum [`PENDING`, `RUNNING`, `COMPLETED`, `FAILED`, `STOPPED`, `EXPIRED`], `currentStep`, `startedAt`, `completedAt`, `safetyConfirmed`). | P1.D1 |
| **P1.D8** | Implement `AIAnalysis.js` (`AIAnalyses` collection: `deviceId`, `userId`, `possibleCondition`, `matchPercentage`, `confidence`, `observations[]`, `aiAssessment`, `suggestedNextSteps[]`, `uncertain`, `createdAt` â€” without retained image paths in v1). | P1.D1 |
| **P1.D9** | Implement `Notification.js` (`Notifications` collection: `userId`, `deviceId`, `severity`, `category`, `message`, `read`, `createdAt`) for persistent Notification Bell alerts. | P1.D1 |

#### 1B. Backend API & Security Tasks (Express + CommonJS)
| Task ID | Task Description | Dependencies |
|---|---|---|
| **P1.B1** | Implement core middleware: JSON parsing, `cookie-parser`, CORS with `credentials: true`, centralized error handler, request validation helper, `requireAuth` middleware (verifying JWT from HTTP-only cookie), `requireDeviceOwnership` middleware (verifying authenticated user owns target `deviceId`), and `deviceAuth` middleware (validating per-device secret token in `x-device-token` HTTP header against secure backend storage and binding `deviceId`). | P0.2 |
| **P1.B2** | Implement Auth (`authRoutes.js`: `POST /api/auth/register` with `bcrypt` hashing, `POST /api/auth/login` issuing JWT HTTP-only cookie, `POST /api/auth/logout` clearing cookie, `GET /api/auth/me` protected route) and multi-aquarium Device/Settings endpoints (`GET /api/devices`, `POST /api/devices` with one-time/documented provisioning token workflow, `PUT /api/devices/:id` always redacting secret tokens from responses, plus profile/notification updates). | P1.D2, P1.D3, P1.B1 |
| **P1.B3** | Implement Sensor Telemetry API (`sensorRoutes.js` + controller): `POST /api/sensors` (`x-device-token` protected; validate bounds, store raw ADC `turbidityRaw`, compute `waterClarity` 0â€“100% only via configurable calibration parameters or `null` when pending/disconnected, update `Device.lastSeenAt`), `GET /api/sensors/latest?deviceId=...` (include offline/stale flag and turbidity unavailable state), and `GET /api/sensors/history?deviceId=...` (`1h`, `24h`, `7d`, `30d` + averages/deltas). | P1.D3, P1.D4, P1.B1 |
| **P1.B4** | Implement Command Queue & Device Polling API (`deviceRoutes.js`, `x-device-token` protected): `GET /api/device/:id/commands` (auto-expire stale commands to `EXPIRED`, return `PENDING` commands restricted to `:id`), `POST /api/device/commands/ack` (atomic transition across standardized statuses preventing duplicate acknowledgment, update linked Feeding or WaterChange record). | P1.D3, P1.D5, P1.B1 |
| **P1.B5** | Implement Feeding & Schedule Sync API (`feedingRoutes.js`): `POST /api/device/feed` (create `FEED` command + `FeedingRecord`), `GET /api/feeding/history?deviceId=...`, `POST /api/feeding/history` (`x-device-token` protected for ESP32-executed NTP scheduled feedings), Schedule CRUD (`POST /api/feeding/schedule`, `GET /api/feeding/schedules?deviceId=...`, `PUT /api/feeding/schedule/:id`, `DELETE /api/feeding/schedule/:id`), `GET /api/device/:id/schedules` (`x-device-token` protected sync endpoint), and next-feeding countdown calculation. | P1.D5, P1.D6, P1.B4 |
| **P1.B6** | Implement Water Management API (`waterRoutes.js`): `POST /api/water-change/start` (verify `safetyConfirmed === true`, restrict percentage to `10`, `20`, `25`, or `30`, validate requested percentage against current `HC-SR04` water level and tank capacity so minimum safe aquarium level cannot be violated, reject concurrent active runs, enqueue command), `POST /api/water-change/stop` (enqueue high-priority `STOP` command), `POST /api/water-change/status` (`x-device-token` protected ESP32 status/tank-level updates using standardized statuses), `GET /api/water-change/status?deviceId=...`, and `GET /api/water-change/history?deviceId=...`. | P1.D5, P1.D7, P1.B4 |
| **P1.B7** | Implement Notification Bell APIs (`notificationRoutes.js`: `GET /api/notifications`, `PATCH /api/notifications/:id/read`, mark-all-read, alert triggers for temp/water-level/offline/failures) and unified Activity History endpoint (`GET /api/activity?deviceId=...` aggregating Feeding, WaterChange, AIAnalysis, and Sensor/Alert events with category, search, and date-range filters). | P1.D4, P1.D6, P1.D7, P1.D8, P1.D9 |

#### 1C. Phase 1 Testing & Validation
| Task ID | Task Description | Dependencies |
|---|---|---|
| **P1.T1** | Unit & API integration tests for all routes: registration/login/logout, `bcrypt` verification, JWT HTTP-only cookie flags, `401` protected route guards, user `deviceId` ownership isolation, `x-device-token` rejection on missing/invalid/mismatched-device tokens, secret token redaction from frontend responses, raw ADC turbidity storage & pending/disconnected clarity handling, water-change `10/20/25/30%` and minimum-level rejection, standardized command status transitions (`PENDING`, `RUNNING`, `COMPLETED`, `FAILED`, `STOPPED`, `EXPIRED`), schedule sync, and persistent notifications. | P1.B1â€“P1.B7 |

---

### Phase 2: Frontend Development (React + Tailwind CSS + Recharts)
**Goal:** Build the complete React UI matching all 9 Google Stitch designs, initially powered by clean API service wrappers and fallback/empty/loading states.
**Depends On:** Phase 0 (`P0.3`, `P0.4`) and agreed API contracts (`P0.1`). Can run in parallel with Phase 1.

#### 2A. Design System, Layout Shell & Shared Components
| Task ID | Task Description | Dependencies |
|---|---|---|
| **P2.C1** | Build reusable UI primitives matching Stitch `data-component-id` patterns: `Button` (primary, secondary, destructive, disabled, with-icon), `Card` (elevated, action), `Badge` (status dot, numeric), `InputField` (text, icon), `Modal` (`standard`, `alert` confirmation, mobile `drawer`), `Table` (`standard`, `interactive`), and `ToggleSwitch`. | P0.3 |
| **P2.C2** | Build the persistent App Shell (`Sidebar` `260px` with active route highlighting + device status footer + user profile + logout; `MobileNavDrawer`; `TopBar` `64px` with breadcrumbs, aquarium selector, online status pill, persistent Notification Bell popover/mark-read controls, default avatar link). | P2.C1 |
| **P2.C3** | Set up client-side routing with protected route guards across all 9 Stitch views (`Dashboard`, `Aquarium Monitoring`, `Feeding Management`, `Water Management`, `AI Disease Detection`, `Activity History`, `Settings`, plus public `Login` and `Registration`), API client layer (`client/src/services/api.js` using `credentials: 'include'` for HTTP-only cookies, never handling device tokens), active `deviceId` context (defaulting to `AQUA-01-ESP32`), and configurable HTTP REST polling hook (`client/src/hooks/` defaulting to 5s normal / 2s active water change; no Socket.IO in v1). | P2.C2, P0.1 |

#### 2B. Screen Implementation Tasks
| Task ID | Screen | Task Description | Dependencies |
|---|---|---|---|
| **P2.S1** | Login & Registration | Implement `Login` and `Registration` split-layout pages matching Stitch `login/code.html` and `registration/code.html`, wired to JWT HTTP-only cookie login/register/logout flows, including `Forgot password?` UI entry point (with outside-v1 notice unless email service exists), client-side form validation (`minlength="8"`, email format), and API error feedback. | P2.C1, P2.C3 |
| **P2.S2** | Dashboard (`Dashboard.jsx`) | Implement greeting header, 4 metric cards (`Water Temperature`, `Water Level` with progress bar, `Water Clarity` showing calibrated `0â€“100%` or unavailable/pending-calibration state without uncalibrated NTU labels, `Device Status` with sync timestamp), Recharts 24h Temperature line/area chart & 7-day Water Level area chart, Feeding Overview card + `Confirm Manual Feeding` modal, Water Management Overview card (3 tank progress bars), and Recent Activity + alert banner. | P2.C2, P2.C3 |
| **P2.S3** | Aquarium Monitoring (`Monitoring.jsx`) | Implement 3 live sensor cards with mini trend sparklines (`Water Clarity` in `0â€“100%` or clear disconnected/pending state), Detailed Environmental Analytics panel with `Last 1h / 24h / 7d / 30d` filter tabs and 3 Recharts charts (handling disconnected turbidity sensor gracefully), plus Sensor Health & Hardware Diagnostics (`DS18B20`, `HC-SR04`, `Turbidity Sensor`) and fault warning note. | P2.C2, P2.C3 |
| **P2.S4** | Feeding Management (`Feeding.jsx`) | Implement Manual Feeding card (hopper badge clearly marked as simulated in mock mode, execution progress bar, `Feed Now` confirmation modal), Next Scheduled Feeding live countdown card, Feeding Schedules list with `Add Schedule` modal/form + enable toggle + edit + delete (with ESP32 sync status indicator), and Feeding History table with standardized status pills and `Details`/`Retry` actions. | P2.C2, P2.C3 |
| **P2.S5** | Water Management (`WaterManagement.jsx`) | Implement 3 vertical tank level gauges (`Aquarium Tank`, `Freshwater Tank`, `Wastewater Tank`), Start Water Change card (`10% / 20% / 25% / 30%` radio cards validated against current water level & minimum safe threshold, safety confirmation checkbox gating the start button, `Confirm Water Replacement` alert modal, `Emergency Stop Pumps?` alert modal), Live Operation Status card (7-state stepper mapped to standardized statuses, progress bar, Pump 1/2 states, duration timer, polling accelerated to 2s when active), and Water-Change History table. | P2.C2, P2.C3 |
| **P2.S6** | AI Disease Detection (`DiseaseDetection.jsx`) | Implement Fish Image Screening upload zone (drag-and-drop, file picker, `JPG/JPEG/PNG/WEBP` & configurable size validation, transient client preview, `Replace Image`/`Remove`, `Analyze Fish` loading state), structured AI Screening Result panel displaying all 7 canonical fields (`possibleCondition`, `matchPercentage`, `confidence`, `observations[]`, `aiAssessment`, `suggestedNextSteps[]`, `uncertain`) + inconclusive/error states + mandatory veterinary disclaimer, and Recent Analysis History grid displaying structured text summaries (no retained image thumbnails promised in v1). | P2.C2, P2.C3 |
| **P2.S7** | Activity History (`History.jsx`) | Implement category filter tabs (`All Activities`, `Feeding`, `Water Changes`, `AI Analyses`, `Sensor Events`), search bar, date-range selector (`Last 7 days`, `Last 30 days`, `All time`), interactive Activity Data Table, and row `Details` modal/drawer. | P2.C2, P2.C3 |
| **P2.S8** | Settings (`Settings.jsx`) | Implement Profile Settings card (default avatar in v1, full name, email; optional photo upload only if zero extra infra required), Aquarium Settings card (name, readonly Device ID, capacity, min/max temp thresholds), Notification Settings card (4 toggles), and Device Settings (ESP32) read-only diagnostics card (never exposing `x-device-token`). | P2.C2, P2.C3 |

#### 2C. Phase 2 Testing & Validation
| Task ID | Task Description | Dependencies |
|---|---|---|
| **P2.T1** | Visual & responsive QA against every Stitch `code.html` file (desktop `1440px`, tablet, mobile drawer, `tabular-nums`, accessible labels/dialogs, loading/empty/error states). | P2.S1â€“P2.S8 |
| **P2.T2** | Component & UI interaction tests: protected route redirects on unauthenticated visits, logout clearing session, safety checkbox gating `Start Water Change`, confirmation modals on `Feed Now` / `Water Change` / `Stop Operation`, polling switch (5s normal vs. 2s active water change), turbidity disconnected unavailable state, chart time-range switching, and form validation. | P2.S1â€“P2.S8 |

---

### Phase 3: Mock Hardware Simulation & Web E2E Integration
**Goal:** Build `server/mock/mockDevice.js` and connect the React frontend, Express backend, and MongoDB end-to-end without physical ESP32 hardware.
**Depends On:** Phase 1 and Phase 2.

| Task ID | Layer | Task Description | Dependencies |
|---|---|---|---|
| **P3.1** | Mock Hardware | Build `server/mock/mockDevice.js` configurable CLI/runner that authenticates as `AQUA-01-ESP32` via `x-device-token` and periodically `POST`s realistic DS18B20 temperature, HC-SR04 water level, and optional raw ADC turbidity + simulated clarity readings to `/api/sensors`, while also simulating feeder hopper percentage in mock mode. | P1.B3 |
| **P3.2** | Mock Hardware | Add command polling loop (configurable `2â€“5s`) and schedule-sync loop in `mockDevice.js` (`GET /api/device/AQUA-01-ESP32/commands`, `GET /api/device/AQUA-01-ESP32/schedules`): simulate `FEED` servo execution (manual commands + local schedule triggers reporting to `/api/feeding/history`), and simulate the HC-SR04 + float-switch water-change state machine (`10/20/25/30%` using standardized statuses `PENDING`, `RUNNING`, `COMPLETED`, `FAILED`, `STOPPED`, `EXPIRED`) pushing live progress to `/api/water-change/status`. | P1.B4, P1.B5, P1.B6 |
| **P3.3** | Mock Hardware | Add fault-injection modes to `mockDevice.js`: simulate device going offline, disconnected turbidity sensor (`turbidityConnected: false`), out-of-range temperature spike, minimum aquarium level breach, low freshwater float trigger, wastewater overflow float trigger, max pump runtime timeout, and command failure (`FAILED`/`EXPIRED`) to test UI/backend safety & notification responses. | P3.1, P3.2 |
| **P3.4** | Frontend + Backend | Connect all protected React pages (except AI endpoint) to live Express + MongoDB APIs with configurable HTTP REST polling (5s normal, 2s during active water change; no Socket.IO), verify Recharts updates as simulated telemetry arrives, and verify Notification Bell alerts and countdown/progress/history synchronization for `AQUA-01-ESP32`. | P1.B1â€“P1.B7, P2.S1â€“P2.S8, P3.1, P3.2 |
| **P3.T1** | Testing | End-to-end integration tests with `mockDevice.js` running: verify JWT auth flow, `x-device-token` enforcement, full Monitoring flow (5s polling), Manual & Synchronized Scheduled Feeding flow, Water-Change start (`10/20/25/30%`)/progress (2s polling)/emergency-stop (`STOPPED`) flow, Notification Bell persistence, Offline-device detection, and Turbidity-disconnected unavailable state. | P3.3, P3.4 |

---

### Phase 4: Gemini AI Fish Disease Detection Integration
**Goal:** Integrate the Google Gemini API on the backend to analyze uploaded fish images transiently, discard images after inference, return the 7-field structured response, and persist results.
**Depends On:** Phase 1 (`P1.D8`, `P1.B1`) and Phase 2 (`P2.S6`).

| Task ID | Layer | Task Description | Dependencies |
|---|---|---|---|
| **P4.1** | Backend / AI | Implement transient file-upload middleware (e.g., `multer` memory storage with strict MIME `image/jpeg`, `image/png`, `image/webp` and configurable `MAX_AI_UPLOAD_MB` validation), ensuring uploaded fish images are discarded immediately after analysis. | P1.B1 |
| **P4.2** | Backend / AI | Implement `server/services/geminiService.js`: load `GEMINI_API_KEY` and configurable `GEMINI_MODEL` from backend env, construct a constrained aquatic-screening prompt requesting strict JSON output (`possibleCondition`, `matchPercentage`, `confidence`, `observations[]`, `aiAssessment`, `suggestedNextSteps[]`, `uncertain`), and parse/validate the response safely. | P0.2 |
| **P4.3** | Backend / AI | Implement `POST /api/ai/analyze-fish` and `GET /api/ai/history` endpoints: validate image, call `geminiService`, discard image buffer after analysis, handle Gemini API failures/rate-limits/malformed outputs gracefully, return `uncertain: true` when inconclusive, and save structured results to `AIAnalyses` (without promising image thumbnails). | P4.1, P4.2, P1.D8 |
| **P4.4** | Frontend | Wire `DiseaseDetection.jsx` to `POST /api/ai/analyze-fish` and `GET /api/ai/history`, rendering loading states, all 7 structured result fields, inconclusive/error banners, mandatory veterinary disclaimer, and text-based `Recent Analysis History` cards. | P2.S6, P4.3 |
| **P4.T1** | Testing | AI integration & edge-case tests: valid fish images (clear & symptomatic), non-fish/blurry image (`uncertain: true`), invalid MIME type & configurable upload-size rejection, Gemini API failure/rate-limit/invalid-JSON fallback, verification that images are not retained on disk/DB, and verification that `GEMINI_API_KEY` never appears in client bundle or network responses. | P4.4 |

---

### Phase 5: Physical ESP32 Hardware Integration
**Goal:** Replace `mockDevice.js` with real ESP32 firmware (`AQUA-01-ESP32`) communicating over Wi-Fi with `x-device-token`, enforcing all physical safety interlocks locally without flow sensors.
**Depends On:** Phase 3 (verified backend contracts) and physical hardware assembly.

| Task ID | Layer | Task Description | Dependencies |
|---|---|---|---|
| **P5.1** | ESP32 Firmware | Configure ESP32 firmware with device ID `AQUA-01-ESP32`, documented `x-device-token` secret provisioning (stored securely in firmware config/NVS), Wi-Fi connection manager with auto-reconnect, NTP time synchronization (for timestamps & local feeding schedules), and JSON HTTP client (`HTTPClient` + `ArduinoJson`). | P0.1 |
| **P5.2** | ESP32 Firmware | Implement sensor drivers & filtering: `DS18B20` (OneWire temperature with disconnect/invalid `-127Â°C` detection), `HC-SR04` (ultrasonic median-filtered continuous water-level measurement), optional `Turbidity` raw ADC read (with disconnect detection and raw-value reporting; calibration formula kept configurable pending testing), and independent tank float-switch safety inputs (minimum aquarium level, freshwater low-level, wastewater full-level; no flow sensors in v1). | P5.1 |
| **P5.3** | ESP32 Firmware | Implement telemetry reporting loop (`POST /api/sensors` with `x-device-token`, `deviceId: "AQUA-01-ESP32"`, raw ADC turbidity, and `turbidityConnected` status) and water/pump status reporting (`POST /api/water-change/status`), reporting sensor health flags (`3/3 Connected` or specific fault). | P5.2, P1.B3 |
| **P5.4** | ESP32 Firmware | Implement configurable `2â€“5s` command polling (`GET /api/device/AQUA-01-ESP32/commands` with `x-device-token`), local command-ID deduplication/expiration checks, and standardized acknowledgment reporting (`POST /api/device/commands/ack` using `PENDING`, `RUNNING`, `COMPLETED`, `FAILED`, `STOPPED`, `EXPIRED`). | P5.1, P1.B4 |
| **P5.5** | ESP32 Firmware | Implement feeding actuator control & local scheduler: servo sweep/rotation calibration, jam/timeout detection, schedule sync from `GET /api/device/AQUA-01-ESP32/schedules`, NVS/flash persistence, and autonomous NTP-triggered local execution so feeding continues even if the browser or internet connection drops (reporting results to `/api/feeding/history` when online). | P5.4, P1.B5 |
| **P5.6** | ESP32 Firmware | Implement `HC-SR04` + float-switch Water Management state machine (`10/20/25/30%` mapped via standardized statuses) and **mandatory independent local safety interlocks** directly on the ESP32: enforce minimum aquarium level, prevent wastewater overflow, detect low freshwater level, halt pumps immediately on sensor failure, enforce configurable maximum pump runtime timers, handle emergency stop (`STOPPED`), and keep filtration and aeration running continuously. | P5.2, P5.4, P1.B6 |
| **P5.T1** | Hardware Testing | Bench & wet-test validation on `AQUA-01-ESP32`: dry-run (LEDs/relays without water) followed by controlled bucket/tank test to establish turbidity calibration parameters, HC-SR04 tank offsets, servo portion calibration, safe max pump runtime values, offline NTP scheduled feeding with Wi-Fi disabled, all 6 safety interlocks, Wi-Fi drop recovery, and real-time dashboard sync. | P5.3â€“P5.6 |

---

### Phase 6: Final System-Wide Testing, Hardening & Acceptance
**Goal:** Verify every requirement in `prd.md` Section 14 and all Stitch UI behaviors end-to-end under normal and fault conditions.
**Depends On:** Phases 3, 4, and 5.

| Task ID | Layer | Task Description | Dependencies |
|---|---|---|---|
| **P6.1** | Full System | **Fault & Resilience Testing:** Verify ESP32 offline detection (dashboard badges, alert notifications, command expiration to `EXPIRED`, continued local ESP32 feeding), invalid/duplicate command rejection, DS18B20/HC-SR04/Turbidity disconnect handling (unavailable clarity state), and Pump emergency stop (`STOPPED`) latency. | P5.T1 |
| **P6.2** | Full System | **Security & Privacy Audit:** Confirm JWT HTTP-only cookies, `bcrypt` password hashing, protected route enforcement, user `deviceId` ownership isolation, `x-device-token` validation and non-exposure to frontend, `GEMINI_API_KEY` kept backend-only, and uploaded AI images discarded after analysis. | P4.T1, P5.T1 |
| **P6.3** | Full System | **UI/UX & Stitch Parity Review:** Audit all 9 pages against Stitch `code.html` layouts, `aquasense_design_system.md` tokens, calibrated `0â€“100%` clarity display (no uncalibrated NTU labels), v1 scope items (Forgot Password entry, Notification Bell, default avatar, simulated hopper note, text-only AI history), mobile drawer navigation, and accessibility. | P2.T1, P4.4, P5.T1 |
| **P6.4** | Documentation | Verify all 18 Acceptance Criteria in `prd.md` Section 14 pass, document finalized hardware calibration constants from `P5.T1`, capture final screenshots/demo flow, and document setup/provisioning/run instructions for both Mock Mode and Physical ESP32 (`AQUA-01-ESP32`) Mode. | P6.1â€“P6.3 |

---

## 5. Testing & Validation Summary Matrix

| Scope | Method / Tooling | Key Verification Targets |
|---|---|---|
| **Backend & DB (Phase 1)** | API & integration test suite against test MongoDB | JWT HTTP-only cookies, `bcrypt`, `x-device-token` auth & redaction, `deviceId` ownership, raw ADC + clarity %, `10/20/25/30%` bounds, standardized statuses, Notifications |
| **Frontend UI (Phase 2)** | Component/UI tests + manual responsive check vs. Stitch | All 9 screens, protected routes, 5s/2s configurable polling (no Socket.IO), clarity `%` & unavailable state, safety checkbox & modals, Notification Bell |
| **Mock Integration (Phase 3)** | `mockDevice.js` (`AQUA-01-ESP32`) + live Backend + live React | End-to-end polling updates, simulated hopper %, schedule sync, feeding & water-change workflows, fault injection (offline, disconnected turbidity) |
| **Gemini AI (Phase 4)** | Upload integration tests + mocked/live Gemini calls | Configurable `GEMINI_MODEL` & upload limits, immediate image discard, 7-field JSON validation, inconclusive/error handling, disclaimer visibility, no key leakage |
| **ESP32 & Safety (Phase 5â€“6)** | Bench relay tests + controlled wet tests + fault injection | `x-device-token` provisioning, physical sensor calibration, NTP offline feeding continuity, `HC-SR04` + float-switch control, all 6 ESP32 interlocks, continuous filtration/aeration |
