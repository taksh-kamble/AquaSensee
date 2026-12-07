const express = require('express');
const { analyzeFish, getAIHistory } = require('../controllers/aiController');
const {
  requireAuth,
  requireDeviceOwnership,
} = require('../middleware/authMiddleware');
const { uploadFishImage } = require('../middleware/uploadMiddleware');

const router = express.Router();

router.post(
  '/analyze-fish',
  requireAuth,
  uploadFishImage,
  requireDeviceOwnership,
  analyzeFish
);
router.get('/history', requireAuth, requireDeviceOwnership, getAIHistory);

module.exports = router;
