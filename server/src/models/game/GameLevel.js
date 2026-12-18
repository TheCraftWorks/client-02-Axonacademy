const mongoose = require('mongoose');

const gameLevelSchema = new mongoose.Schema({
  gameType: {
    type: String,
    enum: ['fruit_cutter', 'scoped_shooting', 'community'],
    required: true,
  },
  program: { type: mongoose.Schema.Types.ObjectId, ref: 'Program', required: true },
  subjectRef: { type: mongoose.Schema.Types.ObjectId, ref: 'GameSubject', default: null },
  classroom: { type: mongoose.Schema.Types.ObjectId, ref: 'Classroom', default: null },
  levelNumber: { type: Number, required: true, min: 1 }, // Uncapped: 1..50 and 51+
  title: { type: String, required: true, trim: true },
  description: { type: String, default: '', trim: true },
  tierLabel: { type: String, default: 'Beginner', trim: true },
  difficultyFocus: {
    type: String,
    enum: ['beginner', 'basic_applied', 'intermediate', 'advanced', 'expert'],
    default: 'beginner',
  },
  topicFilter: { type: String, default: '', trim: true },
  mappedQuestions: [{
    question: { type: mongoose.Schema.Types.ObjectId, ref: 'GameQuestion', required: true },
    order: { type: Number, default: 0 },
    weight: { type: Number, default: 1 },
  }],
  // If true, level accepts approved/published questions targeting this level/course when curated pool is below threshold
  useCourseLevelPool: { type: Boolean, default: true },
  configOverrides: {
    questionsPerLevel: { type: Number, default: null, min: 1, max: 50 },
    timePerQuestionSec: { type: Number, default: null, min: 0, max: 300 },
    passMarkCount: { type: Number, default: null, min: 1, max: 50 },
    retryAllowed: { type: Boolean, default: null },
  },
  isActive: { type: Boolean, default: true },
  displayOrder: { type: Number, default: 0 },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
}, { timestamps: true });

gameLevelSchema.index({ gameType: 1, program: 1, subjectRef: 1, levelNumber: 1 }, { unique: true });
gameLevelSchema.index({ program: 1, subjectRef: 1, gameType: 1, displayOrder: 1, levelNumber: 1 });

gameLevelSchema.statics.getDefaultTierMeta = function getDefaultTierMeta(levelNum) {
  const n = Number(levelNum) || 1;
  if (n <= 10) {
    return {
      tierLabel: 'Beginner · Foundations',
      difficultyFocus: 'beginner',
      description: 'Core vocabulary, essential definitions, and foundational recognition.',
    };
  }
  if (n <= 20) {
    return {
      tierLabel: 'Basic Application · Concepts',
      difficultyFocus: 'basic_applied',
      description: 'Core concepts, process ordering, terminology, and direct application.',
    };
  }
  if (n <= 30) {
    return {
      tierLabel: 'Intermediate · Reasoning',
      difficultyFocus: 'intermediate',
      description: 'Applied understanding, clinical comparisons, and multi-step reasoning.',
    };
  }
  if (n <= 40) {
    return {
      tierLabel: 'Advanced · Scenarios',
      difficultyFocus: 'advanced',
      description: 'Diagnostic scenarios, troubleshooting, and decision-making.',
    };
  }
  return {
    tierLabel: n <= 50 ? 'Expert · Scenario Synthesis' : `Extension · Level ${n}`,
    difficultyFocus: 'expert',
    description: 'Expert scenario-based synthesis and comprehensive mastery challenges.',
  };
};

module.exports = mongoose.model('GameLevel', gameLevelSchema);
