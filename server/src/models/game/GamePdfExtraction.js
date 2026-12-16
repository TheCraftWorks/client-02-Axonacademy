const mongoose = require('mongoose');

const extractedPageSchema = new mongoose.Schema({
  pageNumber: { type: Number, required: true },
  text: { type: String, default: '' },
  extractionMethod: { type: String, enum: ['pdf_text', 'ocr_gemini', 'empty'], default: 'pdf_text' },
  charCount: { type: Number, default: 0 },
}, { _id: false });

const documentChunkSchema = new mongoose.Schema({
  chunkIndex: { type: Number, required: true },
  startPage: { type: Number, required: true },
  endPage: { type: Number, required: true },
  heading: { type: String, default: '' },
  text: { type: String, required: true },
}, { _id: false });

const gamePdfExtractionSchema = new mongoose.Schema({
  sourceType: {
    type: String,
    enum: ['classroom_announcement', 'uploaded_pdf', 'existing_quiz'],
    required: true,
  },
  program: { type: mongoose.Schema.Types.ObjectId, ref: 'Program', required: true },
  classroom: { type: mongoose.Schema.Types.ObjectId, ref: 'Classroom', default: null },
  announcementId: { type: mongoose.Schema.Types.ObjectId, default: null },
  documentTitle: { type: String, required: true, trim: true },
  documentUrl: { type: String, default: '' },
  cloudflareKey: { type: String, default: '' },
  fileSizeBytes: { type: Number, default: 0 },
  fileHash: { type: String, default: '' },
  status: {
    type: String,
    enum: ['queued', 'extracting', 'generating', 'verifying', 'completed', 'failed'],
    default: 'queued',
  },
  progressPercent: { type: Number, default: 0 },
  retryCount: { type: Number, default: 0 },
  maxRetries: { type: Number, default: 3 },
  modelVersion: { type: String, default: 'gemini-2.5-flash' },
  ocrUsed: { type: Boolean, default: false },
  languageDetected: { type: String, enum: ['en', 'ta', 'bilingual'], default: 'en' },
  targetGames: {
    type: [String],
    enum: ['fruit_cutter', 'scoped_shooting', 'community'],
    default: () => ['fruit_cutter', 'scoped_shooting', 'community'],
  },
  targetLevelStart: { type: Number, default: 1 },
  pages: [extractedPageSchema],
  chunks: [documentChunkSchema],
  stats: {
    totalPages: { type: Number, default: 0 },
    ocrPages: { type: Number, default: 0 },
    totalChunks: { type: Number, default: 0 },
    extractedCandidates: { type: Number, default: 0 },
    savedQuestions: { type: Number, default: 0 },
    flaggedForReview: { type: Number, default: 0 },
    rejectedDuplicates: { type: Number, default: 0 },
    rejectedInvalid: { type: Number, default: 0 },
    autoPublishedCount: { type: Number, default: 0 },
  },
  generatedQuestionIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'GameQuestion' }],
  error: { type: String, default: '' },
  startedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  startedAt: { type: Date, default: null },
  completedAt: { type: Date, default: null },
}, { timestamps: true });

gamePdfExtractionSchema.index({ program: 1, createdAt: -1 });
gamePdfExtractionSchema.index({ classroom: 1, createdAt: -1 });
gamePdfExtractionSchema.index({ status: 1, createdAt: -1 });

module.exports = mongoose.model('GamePdfExtraction', gamePdfExtractionSchema);
