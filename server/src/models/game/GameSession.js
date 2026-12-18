const mongoose = require('mongoose');

const sessionOptionSchema = new mongoose.Schema({
  displayLabel: { type: String, enum: ['A', 'B', 'C', 'D'], required: true },
  optionId: { type: String, required: true },
  text: { type: String, required: true },
  isCorrect: { type: Boolean, required: true },
}, { _id: false });

const sessionQuestionItemSchema = new mongoose.Schema({
  order: { type: Number, required: true },
  questionId: { type: mongoose.Schema.Types.ObjectId, ref: 'GameQuestion', required: true },
  questionVersion: { type: Number, default: 1 },
  questionText: { type: String, required: true },
  language: { type: String, default: 'en' },
  topic: { type: String, default: '' },
  explanation: { type: String, default: '' },
  sourceRef: {
    documentTitle: { type: String, default: '' },
    pageNumber: { type: Number, default: null },
    sourceType: { type: String, default: '' },
  },
  creatorSnapshot: {
    name: { type: String, default: '' },
    loginId: { type: String, default: '' },
    role: { type: String, default: '' },
  },
  options: [sessionOptionSchema],
}, { _id: false });

const sessionAnswerSchema = new mongoose.Schema({
  questionId: { type: mongoose.Schema.Types.ObjectId, ref: 'GameQuestion', required: true },
  questionVersion: { type: Number, default: 1 },
  selectedOptionId: { type: String, default: null },
  selectedLabel: { type: String, default: null },
  correctOptionId: { type: String, default: null },
  correctLabel: { type: String, default: null },
  outcome: { type: String, enum: ['correct', 'wrong', 'timeout'], required: true },
  isCorrect: { type: Boolean, required: true },
  pointsAwarded: { type: Number, required: true, default: 0 },
  responseTimeMs: { type: Number, default: 0 },
  idempotencyKey: { type: String, required: true },
  answeredAt: { type: Date, default: Date.now },
}, { _id: false });

const gameSessionSchema = new mongoose.Schema({
  student: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  studentSnapshot: {
    name: { type: String, default: '' },
    userId: { type: String, default: '' },
    role: { type: String, default: 'student' },
  },
  program: { type: mongoose.Schema.Types.ObjectId, ref: 'Program', required: true },
  subjectRef: { type: mongoose.Schema.Types.ObjectId, ref: 'GameSubject', default: null },
  subjectName: { type: String, default: '', trim: true },
  classroom: { type: mongoose.Schema.Types.ObjectId, ref: 'Classroom', default: null },
  gameType: {
    type: String,
    enum: ['fruit_cutter', 'scoped_shooting', 'community'],
    required: true,
  },
  levelNumber: { type: Number, required: true, min: 1 },
  gameLevel: { type: mongoose.Schema.Types.ObjectId, ref: 'GameLevel', default: null },
  settingsSnapshot: {
    questionsPerLevel: { type: Number, required: true },
    timePerQuestionSec: { type: Number, required: true },
    passMarkCount: { type: Number, required: true },
    pointsPerCorrect: { type: Number, required: true, default: 1 },
    pointsWrongOrTimeout: { type: Number, required: true, default: 0 },
    retryAllowed: { type: Boolean, default: true },
    progressionPolicy: { type: String, enum: ['best', 'latest'], default: 'best' },
  },
  status: {
    type: String,
    enum: ['in_progress', 'completed', 'abandoned', 'expired'],
    default: 'in_progress',
  },
  questionItems: [sessionQuestionItemSchema],
  currentIndex: { type: Number, default: 0 },
  currentQuestionStartedAt: { type: Date, default: Date.now },
  answers: [sessionAnswerSchema],
  score: {
    correctCount: { type: Number, default: 0 },
    wrongCount: { type: Number, default: 0 },
    timeoutCount: { type: Number, default: 0 },
    totalQuestions: { type: Number, default: 0 },
    totalPoints: { type: Number, default: 0 },
    accuracyPercent: { type: Number, default: 0 },
    passed: { type: Boolean, default: false },
    totalTimeMs: { type: Number, default: 0 },
  },
  startedAt: { type: Date, default: Date.now },
  completedAt: { type: Date, default: null },
  completionKey: { type: String, default: null },
}, { timestamps: true });

gameSessionSchema.index({ student: 1, program: 1, subjectRef: 1, gameType: 1, levelNumber: 1, status: 1 });
gameSessionSchema.index({ program: 1, subjectRef: 1, gameType: 1, status: 1, completedAt: -1 });
gameSessionSchema.index({ student: 1, completedAt: -1 });

module.exports = mongoose.model('GameSession', gameSessionSchema);
