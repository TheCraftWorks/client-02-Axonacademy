const mongoose = require('mongoose');

const gameLevelProgressSchema = new mongoose.Schema({
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  program: { type: mongoose.Schema.Types.ObjectId, ref: 'Program', required: true },
  subjectRef: { type: mongoose.Schema.Types.ObjectId, ref: 'GameSubject', default: null },
  gameType: {
    type: String,
    enum: ['fruit_cutter', 'scoped_shooting', 'community'],
    required: true,
  },
  levelNumber: { type: Number, required: true, min: 1 },
  unlocked: { type: Boolean, default: false },
  attemptsCount: { type: Number, default: 0 },
  bestScore: { type: Number, default: 0 },
  bestAccuracy: { type: Number, default: 0 },
  latestScore: { type: Number, default: 0 },
  latestAccuracy: { type: Number, default: 0 },
  totalPointsEarned: { type: Number, default: 0 },
  totalTimeMs: { type: Number, default: 0 },
  passed: { type: Boolean, default: false },
  passedAt: { type: Date, default: null },
  lastSessionId: { type: mongoose.Schema.Types.ObjectId, ref: 'GameSession', default: null },
  lastPlayedAt: { type: Date, default: null },
}, { timestamps: true });

gameLevelProgressSchema.index(
  { student: 1, program: 1, subjectRef: 1, gameType: 1, levelNumber: 1 },
  { unique: true }
);
gameLevelProgressSchema.index({ program: 1, subjectRef: 1, gameType: 1, passed: 1 });
gameLevelProgressSchema.index({ student: 1, lastPlayedAt: -1 });

module.exports = mongoose.model('GameLevelProgress', gameLevelProgressSchema);
