const mongoose = require('mongoose');

const sourceRefSchema = new mongoose.Schema({
  kind: {
    type: String,
    enum: ['classroom_folder', 'doc_folder', 'program_syllabus', 'question_bank', 'admin'],
    required: true,
  },
  refId: { type: mongoose.Schema.Types.ObjectId, default: null },
  classroomId: { type: mongoose.Schema.Types.ObjectId, ref: 'Classroom', default: null },
  name: { type: String, default: '' },
}, { _id: false });

const gameSubjectSchema = new mongoose.Schema({
  program: { type: mongoose.Schema.Types.ObjectId, ref: 'Program', required: true },
  name: { type: String, required: true, trim: true },
  normalizedKey: { type: String, required: true, trim: true },
  description: { type: String, default: '', trim: true },
  sourceType: {
    type: String,
    enum: ['classroom_folder', 'doc_folder', 'program_syllabus', 'question_bank', 'admin'],
    default: 'classroom_folder',
  },
  sourceRefs: { type: [sourceRefSchema], default: [] },
  // Optional subject-specific level count override (null = use academy defaultInitialLevels, e.g., 50)
  initialLevels: { type: Number, default: null, min: 1, max: 200 },
  isActive: { type: Boolean, default: true },
  displayOrder: { type: Number, default: 0 },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
}, { timestamps: true });

gameSubjectSchema.statics.normalizeSubjectKey = function normalizeSubjectKey(rawName) {
  return String(rawName || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s*[-–—]+\s*(demo|notes?|revision|part\s*\d+|unit\s*\d+|\d+)\s*$/i, '')
    .replace(/\s*\(\s*demo\s*\)\s*$/i, '')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
};

gameSubjectSchema.index({ program: 1, normalizedKey: 1 }, { unique: true });
gameSubjectSchema.index({ program: 1, isActive: 1, displayOrder: 1, name: 1 });

module.exports = mongoose.model('GameSubject', gameSubjectSchema);
