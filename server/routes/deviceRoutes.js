const express = require('express');
const {
  listDevices,
  createDevice,
  getDevice,
  updateDevice,
  rotateDeviceToken,
  triggerManualFeed,
  getPendingCommands,
  ackCommand,
  getDeviceSchedulesForSync,
} = require('../controllers/deviceController');
const {
  requireAuth,
  requireDeviceOwnership,
} = require('../middleware/authMiddleware');
const { deviceAuth } = require('../middleware/deviceAuthMiddleware');

const aquariumRouter = express.Router();
aquariumRouter.use(requireAuth);
aquariumRouter.get('/', listDevices);
aquariumRouter.post('/', createDevice);
aquariumRouter.get('/:id', requireDeviceOwnership, getDevice);
aquariumRouter.put('/:id', requireDeviceOwnership, updateDevice);
aquariumRouter.post('/:id/rotate-token', requireDeviceOwnership, rotateDeviceToken);

const deviceRouter = express.Router();
deviceRouter.post('/feed', requireAuth, requireDeviceOwnership, triggerManualFeed);
deviceRouter.get('/:id/commands', deviceAuth, getPendingCommands);
deviceRouter.post('/commands/ack', deviceAuth, ackCommand);
deviceRouter.get('/:id/schedules', deviceAuth, getDeviceSchedulesForSync);

module.exports = {
  aquariumRouter,
  deviceRouter,
};
