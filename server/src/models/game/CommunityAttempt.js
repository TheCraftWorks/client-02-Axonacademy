const mongoose = require('mongoose');

const communityAttemptSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  question: { type: mongoose.Schema.Types.ObjectId, ref: 'GameQuestion', required: true },
  questionVersion: { type: Number, default: 1 },
  program: { type: mongoose.Schema.Types.ObjectId, ref: 'Program', required: true },
  levelNumber: { type: Number, default: 1, min: 1 },
  selectedOptionId: { type: String, required: true },
  isCorrect: { type: Boolean, required: true },
  isOwnQuestion: { type: Boolean, default: false },
  pointsAwarded: { type: Number, required: true, default: 0 },
  responseTimeMs: { type: Number, default: 0 },
  idempotencyKey: { type: String, default: '' },
  answeredAt: { type: Date, default: Date.now },
}, { timestamps: true });

// Strictly enforce one scored attempt per user per question at database level
communityAttemptSchema.index({ user: 1, question: 1 }, { unique: true });
communityAttemptSchema.index({ program: 1, answeredAt: -1 });
communityAttemptSchema.index({ user: 1, answeredAt: -1 });

module.exports = mongoose.model('CommunityAttempt', communityAttemptSchema);
