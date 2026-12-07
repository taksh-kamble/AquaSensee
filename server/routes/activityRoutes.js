const express = require('express');
const { getActivityHistory } = require('../controllers/activityController');
const {
  requireAuth,
  requireDeviceOwnership,
} = require('../middleware/authMiddleware');

const router = express.Router();

router.get('/', requireAuth, requireDeviceOwnership, getActivityHistory);

module.exports = router;
