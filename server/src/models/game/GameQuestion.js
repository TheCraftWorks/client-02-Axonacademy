const mongoose = require('mongoose');
const crypto = require('crypto');

const GAME_TYPES = ['fruit_cutter', 'scoped_shooting', 'community'];
const DIFFICULTY_TIERS = ['beginner', 'basic_applied', 'intermediate', 'advanced', 'expert'];
const QUESTION_STATUSES = ['draft', 'pending_review', 'approved', 'published', 'rejected', 'archived'];
const SOURCE_TYPES = ['ai_pdf', 'existing_quiz', 'staff', 'admin', 'student_community', 'manual', 'imported'];

const gameOptionSchema = new mongoose.Schema({
  optionId: { type: String, required: true }, // Opaque server ID (opt_a..opt_d) so position never leaks correctness
  text: { type: String, required: true, trim: true },
  isCorrect: { type: Boolean, default: false },
}, { _id: false });

const questionVersionSchema = new mongoose.Schema({
  version: { type: Number, required: true },
  questionText: { type: String, required: true },
  options: [gameOptionSchema],
  explanation: { type: String, default: '' },
  editedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  editedByName: { type: String, default: '' },
  editedAt: { type: Date, default: Date.now },
  note: { type: String, default: '' },
}, { _id: false });

const gameQuestionSchema = new mongoose.Schema({
  program: { type: mongoose.Schema.Types.ObjectId, ref: 'Program', required: true },
  courseName: { type: String, default: '', trim: true },
  classroom: { type: mongoose.Schema.Types.ObjectId, ref: 'Classroom', default: null },
  subjectRef: { type: mongoose.Schema.Types.ObjectId, ref: 'GameSubject', default: null },
  subject: { type: String, default: '', trim: true },
  topic: { type: String, default: 'General', trim: true },
  subtopic: { type: String, default: '', trim: true },
  moduleTag: { type: String, default: '', trim: true },
  language: { type: String, enum: ['en', 'ta', 'bilingual'], default: 'en' },
  difficulty: { type: String, enum: DIFFICULTY_TIERS, default: 'beginner' },
  suggestedLevel: { type: Number, default: 1, min: 1 },
  allowedGames: {
    type: [String],
    enum: GAME_TYPES,
    default: () => ['fruit_cutter', 'scoped_shooting', 'community'],
  },
  questionText: { type: String, required: true, trim: true },
  options: {
    type: [gameOptionSchema],
    validate: {
      validator(arr) {
        if (!Array.isArray(arr) || arr.length !== 4) return false;
        const correctCount = arr.filter((o) => Boolean(o && o.isCorrect)).length;
        return correctCount === 1 && arr.every((o) => o && typeof o.text === 'string' && o.text.trim().length > 0);
      },
      message: 'Question must have exactly 4 non-empty options and exactly 1 correct option.',
    },
  },
  explanation: { type: String, default: '', trim: true },
  source: {
    type: { type: String, enum: SOURCE_TYPES, default: 'manual' },
    documentId: { type: String, default: null },
    documentTitle: { type: String, default: '' },
    documentUrl: { type: String, default: '' },
    cloudflareKey: { type: String, default: '' },
    classroomId: { type: mongoose.Schema.Types.ObjectId, ref: 'Classroom', default: null },
    quizId: { type: mongoose.Schema.Types.ObjectId, ref: 'Quiz', default: null },
    sourceQuestionId: { type: String, default: '' },
    pageNumber: { type: Number, default: null },
    chunkIndex: { type: Number, default: null },
    quoteSnippet: { type: String, default: '' },
    confidenceScore: { type: Number, default: null },
    needsVerification: { type: Boolean, default: false },
    referenceNote: { type: String, default: '' },
  },
  status: { type: String, enum: QUESTION_STATUSES, default: 'pending_review' },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  creatorSnapshot: {
    name: { type: String, required: true, trim: true },
    loginId: { type: String, required: true, trim: true },
    role: { type: String, required: true, trim: true },
  },
  moderation: {
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reviewerName: { type: String, default: '' },
    reviewedAt: { type: Date, default: null },
    note: { type: String, default: '' },
  },
  version: { type: Number, default: 1 },
  versions: [questionVersionSchema],
  contentHash: { type: String, index: true },
  aiJobId: { type: mongoose.Schema.Types.ObjectId, ref: 'GamePdfExtraction', default: null },
  stats: {
    attempts: { type: Number, default: 0 },
    correctCount: { type: Number, default: 0 },
    wrongCount: { type: Number, default: 0 },
    timeoutCount: { type: Number, default: 0 },
    totalResponseMs: { type: Number, default: 0 },
    reportCount: { type: Number, default: 0 },
    openReportCount: { type: Number, default: 0 },
  },
}, { timestamps: true });

gameQuestionSchema.statics.computeContentHash = function computeContentHash(programId, text) {
  const normText = String(text || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
  return crypto.createHash('sha256').update(`${String(programId || '')}::${normText}`).digest('hex');
};

gameQuestionSchema.statics.difficultyForLevel = function difficultyForLevel(levelNumber) {
  const lvl = Number(levelNumber) || 1;
  if (lvl <= 10) return 'beginner';
  if (lvl <= 20) return 'basic_applied';
  if (lvl <= 30) return 'intermediate';
  if (lvl <= 40) return 'advanced';
  return 'expert';
};

gameQuestionSchema.statics.defaultLevelForDifficulty = function defaultLevelForDifficulty(diff) {
  const map = { beginner: 1, basic_applied: 11, intermediate: 21, advanced: 31, expert: 41 };
  return map[String(diff || '').toLowerCase()] || 1;
};

gameQuestionSchema.pre('save', function preSaveHash(next) {
  if (this.isModified('questionText') || this.isModified('program') || !this.contentHash) {
    this.contentHash = this.constructor.computeContentHash(this.program, this.questionText);
  }
  next();
});

gameQuestionSchema.index({ program: 1, status: 1, allowedGames: 1, suggestedLevel: 1 });
gameQuestionSchema.index({ status: 1, 'source.type': 1, createdAt: -1 });
gameQuestionSchema.index({ createdBy: 1, createdAt: -1 });
gameQuestionSchema.index({ program: 1, subjectRef: 1, status: 1, allowedGames: 1, suggestedLevel: 1 });
gameQuestionSchema.index({ program: 1, topic: 1, difficulty: 1 });

const GameQuestion = mongoose.model('GameQuestion', gameQuestionSchema);
GameQuestion.GAME_TYPES = GAME_TYPES;
GameQuestion.DIFFICULTY_TIERS = DIFFICULTY_TIERS;
GameQuestion.QUESTION_STATUSES = QUESTION_STATUSES;
GameQuestion.SOURCE_TYPES = SOURCE_TYPES;

module.exports = GameQuestion;
