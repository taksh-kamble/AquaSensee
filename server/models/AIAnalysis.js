const mongoose = require('mongoose');

const aiAnalysisSchema = new mongoose.Schema(
  {
    deviceId: {
      type: String,
      required: [true, 'deviceId is required'],
      trim: true,
      uppercase: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'userId is required'],
    },
    possibleCondition: {
      type: String,
      required: [true, 'possibleCondition is required'],
      trim: true,
    },
    matchPercentage: {
      type: Number,
      default: null,
      min: [0, 'matchPercentage cannot be below 0'],
      max: [100, 'matchPercentage cannot exceed 100'],
    },
    confidence: {
      type: String,
      required: [true, 'confidence is required'],
      trim: true,
    },
    observations: {
      type: [String],
      default: [],
    },
    aiAssessment: {
      type: String,
      required: [true, 'aiAssessment is required'],
      trim: true,
    },
    suggestedNextSteps: {
      type: [String],
      default: [],
    },
    uncertain: {
      type: Boolean,
      default: false,
    },
  },
  {
    timestamps: true,
    collection: 'AIAnalyses',
  }
);

aiAnalysisSchema.index({ deviceId: 1, createdAt: -1 });

module.exports = mongoose.model('AIAnalysis', aiAnalysisSchema);
