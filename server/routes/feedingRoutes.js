const express = require('express');
const {
  createSchedule,
  listSchedules,
  updateSchedule,
  deleteSchedule,
  reportScheduledFeedingExecution,
  getFeedingHistory,
} = require('../controllers/feedingController');
const {
  requireAuth,
  requireDeviceOwnership,
} = require('../middleware/authMiddleware');
const { deviceAuth } = require('../middleware/deviceAuthMiddleware');

const router = express.Router();

router.post('/schedule', requireAuth, requireDeviceOwnership, createSchedule);
router.get('/schedules', requireAuth, requireDeviceOwnership, listSchedules);
router.put('/schedule/:id', requireAuth, updateSchedule);
router.delete('/schedule/:id', requireAuth, deleteSchedule);
router.get('/history', requireAuth, requireDeviceOwnership, getFeedingHistory);
router.post('/history', deviceAuth, reportScheduledFeedingExecution);

module.exports = router;
