# AI and IoT-Based Smart Aquarium Management System
## Product Requirements Document (PRD)

**Project Name:** AquaSense â€“ Smart Aquarium Management System
**Document Type:** Product Requirements Document
**Status:** Initial Requirements
**Version:** 1.0

---

# 1. Project Overview

AquaSense is a web-based Smart Aquarium Management System that integrates IoT hardware, a web dashboard, and AI-powered fish disease screening.

The system is designed to help aquarium owners monitor aquarium conditions, manage fish feeding, perform partial water changes, and screen fish images for possible diseases.

The application will communicate with an ESP32 microcontroller that collects sensor readings and controls physical hardware. The web application will provide a dashboard for monitoring and controlling aquarium operations.

The application must also support mock hardware simulation so that frontend and backend development can be completed before the physical ESP32 hardware is available.

## 1.1 Project Objectives

- Monitor aquarium conditions in real time.
- Monitor water temperature, water level, and turbidity.
- Allow manual and scheduled fish feeding.
- Automate partial aquarium water replacement.
- Provide AI-based fish disease screening using uploaded images.
- Display sensor readings and historical information.
- Maintain feeding and water-change records.
- Provide safe communication between the web application and ESP32.
- Support testing without physical hardware using simulated sensor readings.

## 1.2 Main Users

- Aquarium owners.
- Users responsible for aquarium maintenance.
- Project administrators.

---

# 2. Technology Stack

| Component | Technology |
|---|---|
| Frontend | React.js |
| Styling | Tailwind CSS |
| Backend | Node.js |
| Backend Framework | Express.js |
| Backend Module System | CommonJS (`require` and `module.exports`) |
| Database | MongoDB |
| Authentication | JWT (HTTP-only cookies) + bcrypt |
| AI Integration | Gemini API |
| Hardware Controller | ESP32 (with NTP time synchronization) |
| Hardware Communication | HTTP REST APIs |
| Live Updates | Configurable HTTP REST Polling for v1 (5s normal / 2s active water change / 2â€“5s ESP32 commands); Socket.IO future enhancement only |
| Charts | Recharts |

## 2.1 Technology Requirements

- The frontend must be developed using React.
- Tailwind CSS must be used for styling.
- The backend must use Node.js and Express.
- Backend files must use CommonJS syntax, not ES modules.
- MongoDB will store application data with multi-aquarium support per user (`deviceId` association on all device-related records; initial physical device: `AQUA-01-ESP32`).
- Authentication must use JWT stored in HTTP-only cookies, with passwords hashed using `bcrypt`, supporting registration, login, logout, and protected routes.
- Gemini API will be used for fish image analysis, with the model ID and upload size limits configured via backend environment variables.
- The ESP32 will handle sensor readings, local scheduled feeding execution (via NTP), and physical hardware operations.
- HTTP REST APIs and configurable polling will be used for v1 (5 seconds for normal frontend monitoring, 2 seconds for frontend active water-change monitoring, and 2â€“5 seconds for ESP32 command polling). Socket.IO will not be implemented in v1 and is noted only as a possible future enhancement.
- The Gemini API key and device authentication tokens (`x-device-token`) must remain securely on the backend and must never be exposed in frontend code.

---

# 3. Application Modules and Functional Requirements

## 3.1 Dashboard

The dashboard is the main page of the application.

It must display:

- Current water temperature.
- Current aquarium water level.
- Calibrated water clarity (0â€“100%), or an unavailable state if the turbidity sensor is disconnected.
- ESP32 device connection status (`AQUA-01-ESP32` and future configured devices).
- Feeding status.
- Next feeding countdown.
- Water-change status.
- Recent aquarium activity.

It must also provide historical graphs for:

- Water temperature.
- Water-level readings.

The dashboard should retrieve the latest information for the selected aquarium (`deviceId`) from the backend using configurable polling (default 5 seconds during normal monitoring) and update when new sensor readings become available.

## 3.2 Aquarium Monitoring

This module displays sensor information received from the ESP32.

### Supported Sensors

| Sensor | Purpose |
|---|---|
| DS18B20 | Measures water temperature |
| HC-SR04 | Continuous aquarium water-level measurement |
| Turbidity Sensor | Measures raw ADC turbidity readings for configurable calibrated water clarity (0â€“100%) |

The turbidity sensor is optional and the application must display an appropriate unavailable state when it is disconnected. Raw turbidity sensor ADC readings must be stored for future calibration, calibrated water clarity is displayed as a percentage (0â€“100%) using a configurable calibration formula and parameters (marked as pending until physical sensor testing is performed, without inventing calibration constants), and uncalibrated readings must never be labeled as actual NTU.

### Functional Requirements

- Receive sensor readings from ESP32 tagged with `deviceId` (initial device: `AQUA-01-ESP32`).
- Validate incoming sensor values.
- Store raw and calibrated readings in MongoDB associated with the appropriate `deviceId`.
- Display the latest readings (including calibrated water clarity as 0â€“100%).
- Display historical sensor readings.
- Show device connection status.
- Handle missing, disconnected, or invalid sensor data with clear unavailable states.
- Indicate when the device is offline or readings are outdated.

### Monitoring Workflow

1. ESP32 collects sensor readings.
2. ESP32 prepares a JSON payload.
3. ESP32 sends an HTTP POST request to Express.
4. Express validates the received values.
5. Express stores the readings in MongoDB.
6. React requests the latest sensor information.
7. React updates dashboard cards and graphs.

## 3.3 Fish Feeding Management

This module manages manual and scheduled fish feeding.

### Functional Requirements

- Allow users to manually feed fish using a Feed Now button.
- Allow users to create feeding schedules.
- Display the next scheduled feeding time.
- Display feeding status (note: feeder hopper level is simulated in mock mode only and must not be claimed as physically measured until dedicated hardware is added).
- Maintain feeding history.
- Display successful and failed feeding operations.

### Manual Feeding Workflow

1. User clicks Feed Now.
2. React sends a request to the Express backend.
3. Backend validates the request.
4. Backend creates a feeding command in MongoDB.
5. ESP32 periodically checks for pending commands.
6. ESP32 receives the command and checks safety conditions.
7. ESP32 activates the servo motor.
8. Servo dispenses food and returns to its resting position.
9. ESP32 sends an execution acknowledgment.
10. Backend updates command status and feeding history.
11. React displays the latest feeding status.

### Scheduled Feeding

The system must support automatic feeding schedules.

- The backend stores feeding schedules per `deviceId` and synchronizes them with the ESP32.
- The ESP32 uses NTP time synchronization and persists schedules locally.
- The ESP32 executes scheduled feedings locally so feeding continues reliably even if the browser or internet connection is unavailable.
- When connected (or upon reconnection), the ESP32 reports scheduled feeding execution results to the backend to keep feeding history up to date.

## 3.4 Water Management

The purpose of this module is to automatically remove a portion of old aquarium water and replace it with prepared freshwater using sensor-based water-level control.

### Hardware

| Hardware | Purpose |
|---|---|
| Pump 1 | Removes aquarium water and transfers it to the wastewater tank |
| Pump 2 | Transfers prepared freshwater into the aquarium |
| HC-SR04 Ultrasonic Sensor | Continuous aquarium water-level measurement |
| Float Switches | Independent physical safety cutoffs (minimum aquarium level, freshwater low-level detection, wastewater overflow prevention) |

Optional flow sensors are excluded from v1 hardware. The architecture must remain extensible to support future flow-sensor integration without breaking v1 contracts.

### Functional Requirements

- Display aquarium water level.
- Display freshwater tank level.
- Display wastewater tank level.
- Display the status of both pumps.
- Allow users to select an allowed water-change percentage: `10%`, `20%`, `25%`, or `30%`.
- Validate the requested percentage against the actual aquarium water level and configured tank capacity, rejecting any request that would violate the minimum safe aquarium water level.
- Allow users to start a water-change operation.
- Allow users to stop an ongoing operation (emergency stop).
- Display operation progress (polled at 2 seconds during active water changes, configurable).
- Maintain water-change history associated with the selected `deviceId`.

### Water-Change Workflow

1. User opens Water Management.
2. User selects the percentage of water to replace.
3. User confirms that the replacement water is prepared and safe.
4. React sends a water-change request to Express for the selected `deviceId`.
5. Express validates the request and creates a command.
6. ESP32 fetches the pending command (via 2â€“5s configurable command polling).
7. ESP32 checks tank levels, float switches, sensor health, and safety conditions.
8. Pump 1 removes water using sensor-based water-level control until the target drain level is reached.
9. Pump 1 stops after the target is reached.
10. Pump 2 adds prepared replacement water using sensor-based water-level control.
11. ESP32 monitors water levels and stops when the target is reached.
12. ESP32 sends live status updates and the final status to the backend.
13. Backend stores the result in MongoDB.
14. React displays the completed or failed operation.

### Water Management Safety Requirements

- Enforce minimum aquarium water level (never completely drain the aquarium).
- Prevent overflow of the wastewater tank.
- Detect low freshwater reservoir levels to prevent Pump 2 from running dry.
- Handle sensor failures immediately by halting pump operations.
- Enforce maximum pump run times per phase (kept configurable via backend/device configuration until physical hardware testing establishes safe values).
- Support immediate emergency stop commands from the user/UI.
- Keep filtration and aeration operating throughout the water-change cycle.
- Require manual confirmation until the system is fully tested.

All physical safety interlocks must be enforced directly by the ESP32 independently of the web application and network availability.

## 3.5 AI Fish Disease Detection

This module uses the Gemini API for fish image analysis instead of training a separate machine-learning model.

### Functional Requirements

- Allow users to upload a fish image (with configurable upload size limits).
- Validate the uploaded image (MIME type and size) on the backend.
- Send the image to the configured Gemini model (`GEMINI_MODEL` environment variable) for analysis, keeping `GEMINI_API_KEY` strictly on the backend.
- Initially discard uploaded fish images after analysis (do not retain image files on disk/storage or promise image thumbnails in analysis history while images are not retained).
- Display possible conditions, match percentage, confidence/uncertainty, visible observations, AI assessment, suggested next steps, and the mandatory veterinary disclaimer.
- Store structured AI analysis results in MongoDB (`AIAnalyses`).
- Handle API failures, rate limits, invalid responses, and inconclusive results gracefully.

### AI Analysis Workflow

1. User opens Disease Detection.
2. User uploads a fish image.
3. React sends the image to the Express backend.
4. Express validates the image (type and configurable size limit).
5. Backend sends the image and structured analysis prompt to Gemini, then discards the uploaded image after analysis.
6. Gemini analyzes visible symptoms.
7. Gemini returns structured results matching the agreed response contract.
8. Backend validates and saves the structured analysis result in MongoDB and returns it to React.
9. React displays possible condition, match percentage, confidence, visible observations, AI assessment, suggested next steps, uncertainty state, and mandatory veterinary disclaimer.

### Canonical AI Response Format

```json
{
  "possibleCondition": "Freshwater Ich",
  "matchPercentage": 68,
  "confidence": "moderate",
  "observations": [
    "Small white spots visible on the fish's body and tail fin."
  ],
  "aiAssessment": "Pattern and distribution of pinpoint white cysts are consistent with early-stage freshwater Ich.",
  "suggestedNextSteps": [
    "Consult an aquatic veterinarian for confirmation.",
    "Monitor fish behavior for flashing or rapid gill movement."
  ],
  "uncertain": false
}
```

**Important:** AI output is preliminary screening, not a confirmed veterinary diagnosis. The system must allow uncertain or inconclusive results and always display the veterinary consultation disclaimer.

---

# 4. UI/UX Requirements

The application UI has already been designed using Google Stitch.

The existing Google Stitch designs available in the project workspace must be treated as the visual reference for implementation.

### UI Requirements

- Follow the existing Stitch designs for page layouts and visual styling.
- Maintain consistent navigation and component styling.
- Keep the interface clean, professional, and responsive.
- Ensure dashboard information is easy to understand.
- Use clear status indicators for device connectivity, feeding, pumps, and water changes.
- Display appropriate loading, success, error, and empty states.
- Provide confirmation before important hardware operations.
- Ensure forms and controls are easy to use.
- Maintain a consistent design across all application modules.

### Main Application Screens

1. Login
2. Registration
3. Dashboard
4. Aquarium Monitoring
5. Feeding Management
6. Water Management
7. AI Fish Disease Detection
8. History (Activity History)
9. Settings

The exact layouts, colors, spacing, typography, and component appearance should follow the existing Stitch designs rather than introducing a new design system, with the following v1 scope alignments:

- **Turbidity Display:** Where Stitch mockups display placeholder `NTU` values (such as `320 NTU`), the implementation must display calibrated water clarity as a percentage (`0â€“100%`) or an unavailable state when disconnected, never labeling uncalibrated readings as actual NTU.
- **Forgot Password:** Include the `Forgot password?` UI entry point on Login, while actual email-based password recovery remains outside v1 unless an email service is already available.
- **Notification Bell:** Include persistent notification storage and APIs in v1 for important aquarium alerts (temperature thresholds, water-level alerts, device offline, and operation failures).
- **Profile Photo:** Use a default avatar in v1; profile photo upload may be included only if implemented without introducing unnecessary infrastructure (such as external object storage).
- **AI Analysis History:** While uploaded fish images are discarded after analysis in v1, display structured text summaries in Recent Analysis History without promising retained image thumbnails.
- **Feeder Hopper Level:** Simulate hopper percentage in mock mode without claiming it is physically measured until dedicated hardware is added.

---

# 5. Complete System Architecture

The system has three main communication flows.

## 5.1 Monitoring Flow

**ESP32 (`AQUA-01-ESP32`) â†’ Wi-Fi â†’ Express Backend â†’ MongoDB â†’ React Dashboard (5s polling)**

Detailed steps:

1. ESP32 reads sensor values (DS18B20, HC-SR04, optional Turbidity raw reading).
2. ESP32 prepares a JSON payload including `deviceId`.
3. ESP32 sends an HTTP POST request to Express.
4. Express validates the received values and derives/stores calibrated water clarity (%) alongside raw turbidity readings.
5. Express stores the readings in MongoDB associated with `deviceId`.
6. React polls the backend (default 5 seconds for normal monitoring) for the selected aquarium.
7. React updates dashboard cards and graphs.

## 5.2 Hardware Control Flow

**React â†’ Express Backend â†’ MongoDB Command Queue â†’ ESP32 (2â€“5s polling) â†’ Physical Hardware**

Detailed steps:

1. User clicks a control button (on a protected route authenticated via JWT HTTP-only cookie).
2. React sends an API request with the target `deviceId`.
3. Express validates user ownership of the `deviceId` and creates a pending command.
4. ESP32 polls for pending commands (every 2â€“5 seconds, configurable) and synchronizes feeding schedules.
5. ESP32 validates the command and independent local safety interlocks.
6. ESP32 executes the hardware operation (and polls/reports active water-change progress; React polls active water changes every 2 seconds, configurable).
7. ESP32 sends acknowledgment.
8. Backend updates command status and history.
9. React displays the updated status.

Commands and operations must use the standardized status values:

- `PENDING`
- `RUNNING`
- `COMPLETED`
- `FAILED`
- `STOPPED`
- `EXPIRED`

Commands must also include unique command IDs, `deviceId`, expiration times, and duplicate-execution protection.

## 5.3 AI Flow

**React Image Upload â†’ Express Backend â†’ Gemini API â†’ Express â†’ React Result**

This flow is independent of the ESP32.

---

# 6. Data Format Between ESP32 and Backend

Both hardware and web development must follow agreed JSON structures.

These are proposed contracts. Final field names, units, and status values must be agreed upon before hardware integration.

## 6.1 Sensor Data

Example HTTP request:

`POST /api/sensors`

```json
{
  "deviceId": "AQUA-01-ESP32",
  "temperature": 27.4,
  "waterLevel": 85,
  "turbidityRaw": 320,
  "waterClarity": null,
  "turbidityConnected": true,
  "timestamp": "2026-12-06T10:30:00Z"
}
```

*(Note: `turbidityRaw` stores the raw ADC sensor value; `waterClarity` stores the `0â€“100%` calibrated clarity once physical calibration parameters are configured, or `null` while calibration is pending or when `turbidityConnected` is `false`.)*

## 6.2 Water Management and Pump Status

```json
{
  "deviceId": "AQUA-01-ESP32",
  "aquariumLevel": 85,
  "freshTankLevel": 90,
  "wasteTankLevel": 15,
  "pump1Status": "OFF",
  "pump2Status": "OFF",
  "waterChangeStatus": "RUNNING",
  "currentStep": "DRAINING"
}
```

*(Note: Operation/command status values follow `PENDING`, `RUNNING`, `COMPLETED`, `FAILED`, `STOPPED`, `EXPIRED`; when no water change is active, `GET /api/water-change/status` reports an idle/no-active-operation state.)*

## 6.3 Command Format

```json
{
  "commandId": "cmd_101",
  "deviceId": "AQUA-01-ESP32",
  "command": "FEED",
  "status": "PENDING"
}
```

## 6.4 Command Acknowledgment

```json
{
  "commandId": "cmd_101",
  "deviceId": "AQUA-01-ESP32",
  "status": "COMPLETED"
}
```

---

# 7. Backend API Requirements

The following API endpoints are proposed (all device-related endpoints support `deviceId` scoping for multi-aquarium support, starting with `AQUA-01-ESP32`).

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/auth/register` | Register a new user account (bcrypt password hash, JWT HTTP-only cookie) |
| POST | `/api/auth/login` | Authenticate user and set JWT HTTP-only cookie |
| POST | `/api/auth/logout` | Clear JWT HTTP-only cookie |
| GET | `/api/auth/me` | Fetch current authenticated user profile (protected route) |
| GET | `/api/devices` | List aquariums/devices belonging to the authenticated user |
| POST | `/api/devices` | Register/link a new aquarium device for a user |
| PUT | `/api/devices/:id` | Update aquarium name, capacity, and alert thresholds (redacting device secret tokens) |
| POST | `/api/sensors` | Receive ESP32 sensor readings (`x-device-token` authenticated) |
| GET | `/api/sensors/latest` | Fetch latest readings for a `deviceId` |
| GET | `/api/sensors/history` | Fetch sensor history for a `deviceId` |
| POST | `/api/device/feed` | Create manual feeding command for a `deviceId` |
| GET | `/api/device/:id/commands` | ESP32 fetches pending commands (`x-device-token` authenticated) |
| POST | `/api/device/commands/ack` | ESP32 acknowledges command execution (`x-device-token` authenticated) |
| GET | `/api/device/:id/schedules` | ESP32 fetches synchronized feeding schedules (`x-device-token` authenticated) |
| POST | `/api/feeding/schedule` | Create feeding schedule and mark for ESP32 sync |
| GET | `/api/feeding/schedules` | List feeding schedules for a `deviceId` |
| PUT | `/api/feeding/schedule/:id` | Update or toggle a feeding schedule |
| DELETE | `/api/feeding/schedule/:id` | Delete a feeding schedule |
| POST | `/api/feeding/history` | ESP32 reports locally executed scheduled feeding result (`x-device-token` authenticated) |
| GET | `/api/feeding/history` | Fetch feeding history for a `deviceId` |
| POST | `/api/water-change/start` | Request water change (`10%`, `20%`, `25%`, or `30%`) validated against tank level & capacity |
| POST | `/api/water-change/stop` | Request emergency operation stop for a `deviceId` |
| POST | `/api/water-change/status` | ESP32 reports live water-change progress and tank levels (`x-device-token` authenticated) |
| GET | `/api/water-change/status` | Get current water-change status for a `deviceId` |
| GET | `/api/water-change/history` | Get water-change history for a `deviceId` |
| POST | `/api/ai/analyze-fish` | Analyze uploaded fish image via Gemini (discards image after analysis) |
| GET | `/api/ai/history` | Fetch saved AI analysis history for a `deviceId` |
| GET | `/api/notifications` | Fetch persistent aquarium alert notifications for the authenticated user |
| PATCH | `/api/notifications/:id/read` | Mark a notification as read (plus mark-all-read endpoint) |
| GET | `/api/activity` | Fetch unified activity history for a `deviceId` with category, search, and date-range filters |

### API Requirements

- Protect user-facing routes with JWT authentication via HTTP-only cookies.
- Hash and verify user passwords with `bcrypt`.
- Validate incoming requests and enforce user ownership on every `deviceId`.
- Return consistent JSON responses.
- Handle invalid inputs and server errors.
- Authenticate all device-specific endpoints using per-device secret tokens passed via the `x-device-token` HTTP header, stored securely in environment/secret storage, and never exposed to the frontend.
- Restrict commands and schedule syncs to the intended `deviceId`.
- Prevent duplicate command execution.
- Record command acknowledgments, local scheduled feeding executions, and operation results using standardized statuses (`PENDING`, `RUNNING`, `COMPLETED`, `FAILED`, `STOPPED`, `EXPIRED`).

---

# 8. MongoDB Database Requirements

The application will use the following collections, with all device-related records linked by `deviceId` to support multiple aquariums per user (initially configured with `AQUA-01-ESP32`).

| Collection | Purpose |
|---|---|
| Users | Stores user account details, `bcrypt` password hashes, default avatar, and notification preferences |
| Devices | Stores `deviceId` (`AQUA-01-ESP32`, etc.), `userId` owner reference, secure device token hash/reference, aquarium metadata, thresholds, and connection status |
| SensorReadings | Stores `deviceId`, temperature, water level, raw turbidity ADC reading, calibrated clarity (0â€“100% when calibrated), sensor availability flags, and timestamps |
| Commands | Stores `deviceId` and commands with standardized statuses (`PENDING`, `RUNNING`, `COMPLETED`, `FAILED`, `STOPPED`, `EXPIRED`) |
| FeedingSchedules | Stores `deviceId`, scheduled times, days, portion settings, enabled state, and ESP32 sync status |
| FeedingRecords | Stores `deviceId` and manual or ESP32-executed scheduled feeding activity |
| WaterChangeRecords | Stores `deviceId`, requested percentage (`10`, `20`, `25`, `30`), estimated volume (extensible for future flow sensors), duration, date, and standardized status |
| AIAnalyses | Stores `deviceId`, `userId`, structured Gemini screening results (`possibleCondition`, `matchPercentage`, `confidence`, `observations`, `aiAssessment`, `suggestedNextSteps`, `uncertain`), and timestamps (uploaded images discarded after analysis in v1) |
| Notifications | Stores persistent aquarium alerts (`userId`, `deviceId`, severity, category, message, read state, timestamp) for the notification bell |

---

# 9. Suggested Project Structure

The following is a suggested structure. It can be adjusted to match the existing project setup.

```text
SmartAquarium/
â”‚
â”œâ”€â”€ client/
â”‚   â””â”€â”€ src/
â”‚       â”œâ”€â”€ components/
â”‚       â”œâ”€â”€ pages/
â”‚       â”‚   â”œâ”€â”€ Login.jsx
â”‚       â”‚   â”œâ”€â”€ Registration.jsx
â”‚       â”‚   â”œâ”€â”€ Dashboard.jsx
â”‚       â”‚   â”œâ”€â”€ Monitoring.jsx
â”‚       â”‚   â”œâ”€â”€ Feeding.jsx
â”‚       â”‚   â”œâ”€â”€ WaterManagement.jsx
â”‚       â”‚   â”œâ”€â”€ DiseaseDetection.jsx
â”‚       â”‚   â”œâ”€â”€ History.jsx
â”‚       â”‚   â””â”€â”€ Settings.jsx
â”‚       â”œâ”€â”€ services/
â”‚       â”‚   â””â”€â”€ api.js
â”‚       â”œâ”€â”€ hooks/
â”‚       â””â”€â”€ App.jsx
â”‚
â”œâ”€â”€ server/
â”‚   â”œâ”€â”€ models/
â”‚   â”‚   â”œâ”€â”€ User.js
â”‚   â”‚   â”œâ”€â”€ Device.js
â”‚   â”‚   â”œâ”€â”€ Sensor.js
â”‚   â”‚   â”œâ”€â”€ Command.js
â”‚   â”‚   â”œâ”€â”€ Feeding.js
â”‚   â”‚   â”œâ”€â”€ FeedingSchedule.js
â”‚   â”‚   â”œâ”€â”€ WaterChange.js
â”‚   â”‚   â”œâ”€â”€ AIAnalysis.js
â”‚   â”‚   â””â”€â”€ Notification.js
â”‚   â”‚
â”‚   â”œâ”€â”€ routes/
â”‚   â”‚   â”œâ”€â”€ authRoutes.js
â”‚   â”‚   â”œâ”€â”€ sensorRoutes.js
â”‚   â”‚   â”œâ”€â”€ deviceRoutes.js
â”‚   â”‚   â”œâ”€â”€ feedingRoutes.js
â”‚   â”‚   â”œâ”€â”€ waterRoutes.js
â”‚   â”‚   â”œâ”€â”€ aiRoutes.js
â”‚   â”‚   â””â”€â”€ notificationRoutes.js
â”‚   â”‚
â”‚   â”œâ”€â”€ controllers/
â”‚   â”œâ”€â”€ services/
â”‚   â”‚   â””â”€â”€ geminiService.js
â”‚   â”œâ”€â”€ middleware/
â”‚   â”œâ”€â”€ mock/
â”‚   â”‚   â””â”€â”€ mockDevice.js
â”‚   â””â”€â”€ server.js
â”‚
â””â”€â”€ prd.md
```

---

# 10. Development Plan

The web application must be developed independently using mock data before physical ESP32 integration.

## Phase 1: Frontend Development

- Create React project.
- Implement the UI using existing Google Stitch designs.
- Build the dashboard.
- Build monitoring cards and charts.
- Build the feeding page.
- Build the water-management page.
- Build the AI image-upload page.
- Build history views.

## Phase 2: Backend Development

- Set up Express server.
- Connect MongoDB.
- Create sensor APIs.
- Create feeding APIs.
- Create water-change APIs.
- Create command queue APIs.
- Create acknowledgment APIs.

## Phase 3: Mock Hardware Simulation

- Create a mock ESP32 script.
- Generate simulated sensor readings.
- Send readings to Express.
- Simulate command execution.
- Simulate feeding operations.
- Simulate water-management operations.
- Test the dashboard without physical hardware.

## Phase 4: AI Integration

- Connect Gemini API.
- Implement image upload.
- Process and display analysis results.
- Handle API errors.
- Handle uncertain and inconclusive responses.

## Phase 5: Hardware Integration

- Replace mock sensor input with real ESP32 requests.
- Connect real hardware commands.
- Test servo feeding.
- Test pump operation.
- Test water-level monitoring.
- Verify command acknowledgments.
- Verify operation history.

## Phase 6: Final Testing

- Test the complete system.
- Test offline-device handling.
- Test invalid commands.
- Test sensor failures.
- Test water-change safety.
- Test AI image analysis.
- Prepare screenshots, documentation, and demonstration.

---

# 11. Division of Responsibilities

## 11.1 Web Application Developer

Responsible for:

- React frontend.
- Node.js and Express backend.
- MongoDB database.
- Gemini API integration.
- Sensor data APIs.
- Command queue and acknowledgment system.
- Mock ESP32 simulation.
- Dashboard, graphs, and history.
- Final web and hardware integration.

## 11.2 Hardware Developer

Responsible for:

- ESP32 (`AQUA-01-ESP32`) setup, Wi-Fi communication, `x-device-token` provisioning, and NTP time synchronization.
- DS18B20, HC-SR04 (continuous water-level measurement), and optional turbidity sensor (raw ADC reading) integration.
- Servo feeding system and local persistent feeding schedule execution synchronized with the backend.
- Pump and independent float-switch safety cutoffs (optional flow sensors excluded from v1 hardware).
- Independent ESP32 safety interlocks (minimum aquarium level, wastewater overflow prevention, freshwater low-level detection, sensor failure handling, configurable maximum pump runtime, emergency stop, continuous filtration/aeration).
- Sending sensor JSON and water-change status to backend with `x-device-token`.
- Polling pending commands (2â€“5s configurable), executing hardware commands, and returning standardized acknowledgments (`PENDING`, `RUNNING`, `COMPLETED`, `FAILED`, `STOPPED`, `EXPIRED`).
- Hardware safety, sensor calibration, and testing.

## 11.3 Shared Responsibilities

Both developers must agree on:

- API endpoints.
- JSON field names.
- Measurement units.
- Device IDs.
- Command status values.
- Hardware communication behavior.

---

# 12. Security and Safety Requirements

## 12.1 Security

- Implement JWT-based authentication with HTTP-only cookies, `bcrypt` password hashing, and protected routes for registration, login, and logout.
- Keep Gemini API keys, JWT signing secrets, and per-device secret tokens securely on the backend (never exposed to the frontend).
- Authenticate all device-specific endpoints using the `x-device-token` HTTP header mapped to a unique secret token per registered device, with documented device provisioning and token configuration.
- Validate incoming sensor data and API requests, and enforce user ownership per `deviceId`.
- Restrict commands and schedule syncs to the intended device (`AQUA-01-ESP32`, etc.).
- Prevent duplicate command execution.
- Handle failed API requests safely.

## 12.2 Hardware Safety

- Enforce minimum aquarium water level (never allow water changes that violate the minimum safe level or drain the aquarium).
- Prevent wastewater tank overflow via independent float switches.
- Detect low freshwater reservoir levels via independent float switches to prevent Pump 2 from running dry.
- Handle sensor failures immediately by stopping pumps.
- Enforce configurable maximum pump run times until physical hardware testing establishes safe limits.
- Support immediate emergency stop.
- Keep filtration and aeration operating.
- Require manual confirmation until the system is fully tested.
- Ensure the ESP32 performs independent local safety interlocks without relying on the web app or internet connectivity.

## 12.3 AI Safety

- Treat AI output as preliminary screening only.
- Do not present AI results as confirmed veterinary diagnoses.
- Allow uncertain and inconclusive results.
- Display appropriate recommendations to consult an aquatic veterinarian.

---

# 13. Final End-to-End System Flow

1. Aquarium sensors continuously monitor aquarium conditions.
2. ESP32 collects and processes sensor readings.
3. ESP32 sends readings to the backend through Wi-Fi.
4. Express receives and validates the readings.
5. MongoDB stores the readings.
6. React displays live aquarium conditions and historical graphs.
7. User can configure feeding schedules or manually feed fish.
8. Backend sends commands to ESP32.
9. ESP32 operates the servo and returns execution status.
10. User can request a partial water change.
11. ESP32 checks safety conditions and controls the pumps.
12. Backend records the water-change result.
13. User can upload a fish image for Gemini-based disease screening.
14. Gemini returns an analysis through the backend.
15. React displays the result and saves its history.

### Final Architecture

```text
React + Tailwind CSS
         |
         v
Node.js + Express
         |
         v
      MongoDB

ESP32 <----> Node.js + Express

Node.js + Express <----> Gemini API
```

The ESP32 remains responsible for physical hardware and independent safety controls. The backend manages communication, data, and commands. React provides the user interface, and Gemini provides AI image analysis.

The entire web application can be developed and tested using mock hardware data before the actual ESP32 is ready.

---

# 14. Acceptance Criteria

The project will be considered functionally complete when:

1. Users can register, sign in, sign out, and access protected routes via JWT HTTP-only cookie authentication with `bcrypt` password hashing.
2. The dashboard displays the latest available aquarium readings for the selected `deviceId` (initially `AQUA-01-ESP32`) using configurable polling (5s normal / 2s active water change).
3. Raw turbidity ADC readings are stored, calibrated water clarity is displayed as 0â€“100% using configurable calibration parameters (pending physical sensor testing), uncalibrated values are never labeled as NTU, and disconnected sensors show an unavailable state.
4. Temperature and water-level history can be viewed.
5. The application handles unavailable or invalid sensor readings.
6. Users can manually trigger fish feeding.
7. Feeding schedules can be configured, synchronized with the ESP32, and executed locally by the ESP32 using NTP even when offline.
8. Feeding operations are recorded in history.
9. Users can request `10%`, `20%`, `25%`, or `30%` partial water changes validated against current tank level and capacity, and emergency-stop active operations using HC-SR04 water-level control and independent float switches.
10. Water-change status and progress are displayed using standardized statuses (`PENDING`, `RUNNING`, `COMPLETED`, `FAILED`, `STOPPED`, `EXPIRED`).
11. Independent water-management safety interlocks (minimum aquarium level, wastewater overflow prevention, freshwater low-level detection, sensor failure handling, configurable maximum pump runtime, emergency stop, continuous filtration/aeration) are enforced by the ESP32.
12. Fish images (within configurable size limits) can be uploaded for Gemini analysis using a backend-configured `GEMINI_MODEL`, and uploaded images are discarded after analysis in v1.
13. AI results display `possibleCondition`, `matchPercentage`, `confidence`, `observations[]`, `aiAssessment`, `suggestedNextSteps[]`, `uncertain`, and the mandatory veterinary disclaimer.
14. Structured AI analysis history and persistent alert notifications can be stored and viewed per `deviceId` / user.
15. Mock hardware (`AQUA-01-ESP32`) can simulate readings, feeder hopper percentage, schedule sync, and commands without physical ESP32 hardware.
16. Backend and device communication uses `x-device-token` authentication, multi-aquarium database associations, standardized statuses, and configurable HTTP REST polling (5s / 2s / 2â€“5s) without Socket.IO in v1.
17. Device disconnection, command failures, and sensor failures are handled safely.
18. The application follows the existing Google Stitch UI designs (with v1 scope rules for Forgot Password, Notifications, and default avatar/optional lightweight profile photo).

---

# 15. Open Decisions / Hardware-Dependent TBD

The following details genuinely require physical hardware assembly and sensor testing before final constants are locked (and must remain configurable in software until tested):

- **Turbidity Calibration Formula & Parameters:** Exact mapping constants from raw turbidity ADC readings to calibrated 0â€“100% water clarity (marked as pending until physical sensor testing is performed; do not invent constants).
- **DS18B20 & HC-SR04 Physical Calibration Offsets:** Tank height distance-to-percentage calibration constants for the target physical aquarium and reservoirs.
- **Maximum Pump Runtime & Tank Geometry Limits:** Exact safe maximum pump runtime durations (seconds) and physical float-switch trigger heights established during bench/wet testing.
- **Physical Servo Portion Calibration:** Exact servo rotation angle/count corresponding to standard feeding portions.

Unknown hardware constants must remain configurable and marked as pending physical testing rather than being hardcoded or silently assumed.
