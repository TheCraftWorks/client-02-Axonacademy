const mongoose = require('mongoose');

const gameAuditLogSchema = new mongoose.Schema({
  actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  actorSnapshot: {
    name: { type: String, default: '' },
    loginId: { type: String, default: '' },
    role: { type: String, default: '' },
  },
  action: {
    type: String,
    required: true,
    index: true,
  },
  targetType: { type: String, default: '' },
  targetId: { type: String, default: '' },
  program: { type: mongoose.Schema.Types.ObjectId, ref: 'Program', default: null },
  gameType: { type: String, default: null },
  levelNumber: { type: Number, default: null },
  summary: { type: String, default: '' },
  metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
}, { timestamps: true });

gameAuditLogSchema.index({ createdAt: -1 });
gameAuditLogSchema.index({ program: 1, gameType: 1, createdAt: -1 });
gameAuditLogSchema.index({ actor: 1, createdAt: -1 });

module.exports = mongoose.model('GameAuditLog', gameAuditLogSchema);
