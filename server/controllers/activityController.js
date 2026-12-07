const FeedingRecord = require('../models/Feeding');
const WaterChangeRecord = require('../models/WaterChange');
const AIAnalysis = require('../models/AIAnalysis');
const Notification = require('../models/Notification');
const { sendSuccess } = require('../utils/apiResponse');

const RANGE_DAYS_MS = Object.freeze({
  '7d': 7 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
});

async function getActivityHistory(req, res, next) {
  try {
    const deviceId = req.device.deviceId;
    const category =
      req.query && req.query.category
        ? String(req.query.category).trim().toUpperCase()
        : 'ALL';
    const search =
      req.query && req.query.search
        ? String(req.query.search).trim().toLowerCase()
        : '';
    const range =
      req.query && req.query.range ? String(req.query.range).trim() : '7d';

    const dateFilter =
      RANGE_DAYS_MS[range] !== undefined
        ? { $gte: new Date(Date.now() - RANGE_DAYS_MS[range]) }
        : null;

    const events = [];

    if (category === 'ALL' || category === 'FEEDING') {
      const q = { deviceId };
      if (dateFilter) q.executedAt = dateFilter;
      const feeds = await FeedingRecord.find(q).sort({ executedAt: -1 }).limit(50);
      for (const f of feeds) {
        events.push({
          id: f._id,
          category: 'FEEDING',
          description: `${f.feedingType === 'MANUAL' ? 'Manual' : 'Scheduled'} feeding (${f.portionSize}g)`,
          status: f.status,
          timestamp: f.executedAt || f.createdAt,
          details: f,
        });
      }
    }

    if (category === 'ALL' || category === 'WATER_CHANGE') {
      const q = { deviceId };
      if (dateFilter) q.startedAt = dateFilter;
      const changes = await WaterChangeRecord.find(q)
        .sort({ startedAt: -1 })
        .limit(50);
      for (const wc of changes) {
        events.push({
          id: wc._id,
          category: 'WATER_CHANGE',
          description: `Water change ${wc.percentage}% (${wc.estimatedVolumeLiters ?? '-'} L)`,
          status: wc.status,
          timestamp: wc.startedAt || wc.createdAt,
          details: wc,
        });
      }
    }

    if (category === 'ALL' || category === 'AI_ANALYSIS') {
      const q = { deviceId };
      if (dateFilter) q.createdAt = dateFilter;
      const analyses = await AIAnalysis.find(q).sort({ createdAt: -1 }).limit(50);
      for (const ai of analyses) {
        events.push({
          id: ai._id,
          category: 'AI_ANALYSIS',
          description: `AI screening — ${ai.possibleCondition} (${ai.confidence})`,
          status: ai.uncertain ? 'UNCERTAIN' : 'COMPLETED',
          timestamp: ai.createdAt,
          details: ai,
        });
      }
    }

    if (category === 'ALL' || category === 'SENSOR_EVENT') {
      const q = {
        deviceId,
        category: { $in: ['TEMPERATURE', 'WATER_LEVEL', 'DEVICE_OFFLINE'] },
      };
      if (dateFilter) q.createdAt = dateFilter;
      const alerts = await Notification.find(q).sort({ createdAt: -1 }).limit(50);
      for (const n of alerts) {
        events.push({
          id: n._id,
          category: 'SENSOR_EVENT',
          description: n.message,
          status: n.severity,
          timestamp: n.createdAt,
          details: n,
        });
      }
    }

    const filtered = search
      ? events.filter(
          (e) =>
            e.description.toLowerCase().includes(search) ||
            e.category.toLowerCase().includes(search) ||
            String(e.status).toLowerCase().includes(search)
        )
      : events;

    filtered.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

    return sendSuccess(res, 200, 'Activity history retrieved', {
      deviceId,
      activities: filtered.slice(0, 100),
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getActivityHistory,
};
