const AIAnalysis = require('../models/AIAnalysis');
const { sendSuccess, clampPositiveLimit } = require('../utils/apiResponse');
const { analyzeFishImage } = require('../services/geminiService');

async function analyzeFish(req, res, next) {
  try {
    const result = await analyzeFishImage({
      buffer: req.file.buffer,
      mimeType: String(req.file.mimetype || '').toLowerCase(),
    });

    const record = await AIAnalysis.create({
      deviceId: req.device.deviceId,
      userId: req.user._id,
      possibleCondition: result.possibleCondition,
      matchPercentage: result.matchPercentage,
      confidence: result.confidence,
      observations: result.observations,
      aiAssessment: result.aiAssessment,
      suggestedNextSteps: result.suggestedNextSteps,
      uncertain: result.uncertain,
    });

    return sendSuccess(res, 201, 'Fish health screening completed', {
      deviceId: req.device.deviceId,
      analysis: {
        id: record._id,
        deviceId: record.deviceId,
        possibleCondition: record.possibleCondition,
        matchPercentage: record.matchPercentage,
        confidence: record.confidence,
        observations: record.observations,
        aiAssessment: record.aiAssessment,
        suggestedNextSteps: record.suggestedNextSteps,
        uncertain: record.uncertain,
        createdAt: record.createdAt,
      },
    });
  } catch (err) {
    return next(err);
  } finally {
    if (req.file && req.file.buffer) {
      req.file.buffer = null;
    }
  }
}

async function getAIHistory(req, res, next) {
  try {
    const limit = clampPositiveLimit(req.query && req.query.limit, 20, 100);
    const analyses = await AIAnalysis.find({
      deviceId: req.device.deviceId,
    })
      .sort({ createdAt: -1 })
      .limit(limit);

    return sendSuccess(res, 200, 'AI analysis history retrieved', {
      deviceId: req.device.deviceId,
      analyses,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  analyzeFish,
  getAIHistory,
};
