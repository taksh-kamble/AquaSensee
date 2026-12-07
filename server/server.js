const net = require('net');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '.env') });

const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const { INITIAL_DEVICE_ID } = require('./config/constants');
const { connectDB, disconnectDB } = require('./config/db');
const {
  notFoundHandler,
  errorHandler,
} = require('./middleware/errorMiddleware');

const authRoutes = require('./routes/authRoutes');
const { aquariumRouter, deviceRouter } = require('./routes/deviceRoutes');
const sensorRoutes = require('./routes/sensorRoutes');
const feedingRoutes = require('./routes/feedingRoutes');
const waterRoutes = require('./routes/waterRoutes');
const notificationRoutes = require('./routes/notificationRoutes');
const activityRoutes = require('./routes/activityRoutes');
const aiRoutes = require('./routes/aiRoutes');

const EXPRESS_TRUST_PROXY_PRESETS = new Set([
  'loopback',
  'linklocal',
  'uniquelocal',
]);

function isValidIpOrCidr(token) {
  if (!token || typeof token !== 'string') return false;
  const slashIdx = token.indexOf('/');
  if (slashIdx === -1) {
    return net.isIP(token) !== 0;
  }
  const ipPart = token.slice(0, slashIdx);
  const maskStr = token.slice(slashIdx + 1);
  if (!/^\d+$/.test(maskStr)) return false;
  const ipVersion = net.isIP(ipPart);
  const mask = Number(maskStr);
  if (ipVersion === 4) return mask >= 0 && mask <= 32;
  if (ipVersion === 6) return mask >= 0 && mask <= 128;
  return false;
}

function parseTrustProxySetting(rawValue = process.env.TRUST_PROXY) {
  if (rawValue === undefined || rawValue === null) {
    return false;
  }
  if (typeof rawValue === 'boolean') {
    return rawValue;
  }

  const trimmed = String(rawValue).trim();
  if (!trimmed) {
    return false;
  }

  const lower = trimmed.toLowerCase();
  if (lower === 'false') {
    return false;
  }
  if (lower === 'true') {
    return true;
  }
  if (/^\d+$/.test(trimmed)) {
    const hops = Number(trimmed);
    return hops === 0 ? false : hops;
  }
  if (EXPRESS_TRUST_PROXY_PRESETS.has(lower)) {
    return lower;
  }

  const parts = trimmed.split(',').map((p) => p.trim());
  if (
    parts.length > 0 &&
    parts.every(
      (part) =>
        part.length > 0 &&
        (EXPRESS_TRUST_PROXY_PRESETS.has(part.toLowerCase()) ||
          isValidIpOrCidr(part))
    )
  ) {
    return parts.length === 1 ? parts[0] : parts;
  }

  throw new Error(
    `Invalid TRUST_PROXY configuration: "${trimmed}". Expected false, true, non-negative integer hop count, loopback/linklocal/uniquelocal, or valid IP/CIDR list.`
  );
}

function applyTrustProxy(targetApp = app, rawValue = process.env.TRUST_PROXY) {
  const parsed = parseTrustProxySetting(rawValue);
  targetApp.set('trust proxy', parsed);
  return parsed;
}

const app = express();
const PORT = Number(process.env.PORT) || 5000;
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN || 'http://localhost:5173';

applyTrustProxy(app, process.env.TRUST_PROXY);

app.use(
  cors({
    origin: CLIENT_ORIGIN,
    credentials: true,
    exposedHeaders: [
      'Retry-After',
      'X-RateLimit-Limit',
      'X-RateLimit-Remaining',
      'X-RateLimit-Reset',
    ],
  })
);
app.use(express.json());
app.use(cookieParser());

app.get('/api/health', (_req, res) => {
  res.status(200).json({
    success: true,
    message: 'AquaSense backend server is running',
    data: {
      service: 'aquasense-server',
      moduleSystem: 'commonjs',
      initialDeviceId: INITIAL_DEVICE_ID,
      timestamp: new Date().toISOString(),
    },
  });
});

app.use('/api/auth', authRoutes);
app.use('/api/devices', aquariumRouter);
app.use('/api/device', deviceRouter);
app.use('/api/sensors', sensorRoutes);
app.use('/api/feeding', feedingRoutes);
app.use('/api/water-change', waterRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/activity', activityRoutes);
app.use('/api/ai', aiRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

let activeServer = null;
let isShuttingDown = false;
let shutdownHandlersRegistered = false;

async function gracefulShutdown(signal, server = activeServer) {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;

  console.log(`Received ${signal}. Shutting down AquaSense server gracefully...`);

  const forceExitTimer = setTimeout(() => {
    console.error('Graceful shutdown timed out; forcing exit.');
    process.exit(1);
  }, 10000);
  forceExitTimer.unref();

  try {
    if (server && server.listening) {
      await new Promise((resolve, reject) => {
        server.close((err) => {
          if (err) return reject(err);
          return resolve();
        });
      });
    }
    await disconnectDB();
    clearTimeout(forceExitTimer);
    if (activeServer === server) {
      activeServer = null;
    }
    isShuttingDown = false;
    process.exit(0);
  } catch (err) {
    clearTimeout(forceExitTimer);
    isShuttingDown = false;
    console.error('Error during graceful shutdown:', err.message);
    process.exit(1);
  }
}

function registerShutdownHandlers(server) {
  if (shutdownHandlersRegistered) {
    return;
  }
  shutdownHandlersRegistered = true;

  process.on('SIGINT', () => {
    gracefulShutdown('SIGINT', server);
  });
  process.on('SIGTERM', () => {
    gracefulShutdown('SIGTERM', server);
  });
}

async function startServer(port = PORT) {
  await connectDB();

  return new Promise((resolve, reject) => {
    const httpServer = app.listen(port);

    const onListening = () => {
      httpServer.off('error', onStartupError);
      httpServer.on('error', (err) => {
        console.error('HTTP server runtime error:', err.message);
      });
      activeServer = httpServer;
      const address = httpServer.address();
      const boundPort = address && typeof address === 'object' ? address.port : port;
      console.log(`AquaSense server listening on port ${boundPort}`);
      resolve(httpServer);
    };

    const onStartupError = async (err) => {
      httpServer.off('listening', onListening);
      if (err && err.code === 'EADDRINUSE') {
        console.error(
          `Failed to start AquaSense server: Port ${port} is already in use (EADDRINUSE).`
        );
      } else {
        console.error('Failed to start HTTP server:', err.message);
      }
      await disconnectDB().catch(() => {});
      reject(err);
    };

    httpServer.once('listening', onListening);
    httpServer.once('error', onStartupError);
  });
}

if (require.main === module) {
  startServer()
    .then((server) => {
      registerShutdownHandlers(server);
    })
    .catch((err) => {
      console.error('Failed to start AquaSense server:', err.message);
      process.exit(1);
    });
}

module.exports = app;
module.exports.startServer = startServer;
module.exports.gracefulShutdown = gracefulShutdown;
module.exports.parseTrustProxySetting = parseTrustProxySetting;
module.exports.applyTrustProxy = applyTrustProxy;
