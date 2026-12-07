const express = require('express');
const {
  ingestSensorReading,
  getLatestReading,
  getSensorHistory,
} = require('../controllers/sensorController');
const {
  requireAuth,
  requireDeviceOwnership,
} = require('../middleware/authMiddleware');
const { deviceAuth } = require('../middleware/deviceAuthMiddleware');

const router = express.Router();

router.post('/', deviceAuth, ingestSensorReading);
router.get('/latest', requireAuth, requireDeviceOwnership, getLatestReading);
router.get('/history', requireAuth, requireDeviceOwnership, getSensorHistory);

module.exports = router;
