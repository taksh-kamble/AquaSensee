const express = require('express');
const {
  startWaterChange,
  stopWaterChange,
  reportWaterChangeStatus,
  getWaterChangeStatus,
  getWaterChangeHistory,
} = require('../controllers/waterController');
const {
  requireAuth,
  requireDeviceOwnership,
} = require('../middleware/authMiddleware');
const { deviceAuth } = require('../middleware/deviceAuthMiddleware');

const router = express.Router();

router.post('/start', requireAuth, requireDeviceOwnership, startWaterChange);
router.post('/stop', requireAuth, requireDeviceOwnership, stopWaterChange);
router.post('/status', deviceAuth, reportWaterChangeStatus);
router.get('/status', requireAuth, requireDeviceOwnership, getWaterChangeStatus);
router.get('/history', requireAuth, requireDeviceOwnership, getWaterChangeHistory);

module.exports = router;
