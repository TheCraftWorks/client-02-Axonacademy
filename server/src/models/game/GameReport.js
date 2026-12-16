const mongoose = require('mongoose');

const gameReportSchema = new mongoose.Schema({
  question: { type: mongoose.Schema.Types.ObjectId, ref: 'GameQuestion', required: true },
  reporter: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  reporterSnapshot: {
    name: { type: String, default: '' },
    loginId: { type: String, default: '' },
    role: { type: String, default: '' },
  },
  reason: {
    type: String,
    enum: [
      'incorrect_answer',
      'duplicate',
      'unclear_wording',
      'offensive_content',
      'unrelated_content',
      'wrong_course_or_level',
      'other',
    ],
    required: true,
  },
  details: { type: String, default: '', trim: true, maxlength: 1000 },
  status: {
    type: String,
    enum: ['open', 'reviewing', 'resolved_hidden', 'resolved_edited', 'dismissed'],
    default: 'open',
  },
  resolvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  resolverName: { type: String, default: '' },
  resolutionNote: { type: String, default: '' },
  resolvedAt: { type: Date, default: null },
}, { timestamps: true });

gameReportSchema.index({ status: 1, createdAt: -1 });
gameReportSchema.index({ question: 1, reporter: 1, status: 1 });

module.exports = mongoose.model('GameReport', gameReportSchema);
