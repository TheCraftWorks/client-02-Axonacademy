const mongoose = require('mongoose');

const gameCatalogEntrySchema = new mongoose.Schema({
  gameType: {
    type: String,
    enum: ['fruit_cutter', 'scoped_shooting', 'community'],
    required: true,
  },
  title: { type: String, required: true },
  subtitle: { type: String, default: '' },
  description: { type: String, default: '' },
  controlsHint: { type: String, default: '' },
  enabled: { type: Boolean, default: true },
  displayOrder: { type: Number, default: 0 },
}, { _id: false });

const gameConfigSchema = new mongoose.Schema({
  key: { type: String, default: 'global', unique: true },
  schemaVersion: { type: Number, default: 2 },
  games: {
    type: [gameCatalogEntrySchema],
    default: () => [
      {
        gameType: 'fruit_cutter',
        title: 'Fruit Cutter Quiz',
        subtitle: 'Slice the right answer before the clock runs out',
        description: 'Four floating fruits rise carrying answer options. Swipe across the matching fruit to slice and score!',
        controlsHint: 'Swipe with your finger on mobile or drag with mouse across a fruit to slice it.',
        enabled: true,
        displayOrder: 1,
      },
      {
        gameType: 'scoped_shooting',
        title: 'Precision Shooting Quiz',
        subtitle: 'Read the question, enter the 3D arena & strike the right answer board',
        description: 'Cinematic 3D educational target-selection range: study the options first, launch into 3D third-person or optical scope view, aim manually at Board A–D, and shoot!',
        controlsHint: 'Read the question first, click Start Shooting, aim manually in Third-Person or Scope view (zero auto-aim), and fire at Board A–D.',
        enabled: true,
        displayOrder: 2,
      },
      {
        gameType: 'community',
        title: 'Community Quiz',
        subtitle: 'Challenge peers, submit questions & climb the academy leaderboard',
        description: 'Contribute verified course MCQs with your Axon ID, play level-by-level challenges, and learn together.',
        controlsHint: 'Upload questions for review or play level & community feeds to earn leaderboard points.',
        enabled: true,
        displayOrder: 3,
      },
    ],
  },
  defaults: {
    defaultInitialLevels: { type: Number, default: 50, min: 1, max: 200 },
    questionsPerLevel: { type: Number, default: 10, min: 1, max: 50 },
    timePerQuestionSec: { type: Number, default: 30, min: 0, max: 300 },
    passMarkCount: { type: Number, default: 6, min: 1, max: 50 },
    pointsPerCorrect: { type: Number, default: 1, min: 1, max: 100 },
    pointsWrongOrTimeout: { type: Number, default: 0, min: 0, max: 0 },
    retryAllowed: { type: Boolean, default: true },
    progressionPolicy: { type: String, enum: ['best', 'latest'], default: 'best' },
    shuffleQuestions: { type: Boolean, default: true },
    shuffleOptions: { type: Boolean, default: true },
    allowCrossGameReuse: { type: Boolean, default: true },
    aiAutoPublish: { type: Boolean, default: false },
    communityAutoPublishStaffAdmin: { type: Boolean, default: true },
    communityAutoPublishStudent: { type: Boolean, default: false },
    communityOneAttemptPerQuestion: { type: Boolean, default: true },
    communityRestrictToEnrolled: { type: Boolean, default: true },
    leaderboardVisibility: {
      type: String,
      enum: ['full_name', 'initials_id', 'hidden'],
      default: 'full_name',
    },
  },
  // Optional course-level overrides (key = Program ObjectId string)
  courseOverrides: {
    type: Map,
    of: new mongoose.Schema({
      allowedGames: {
        type: [String],
        enum: ['fruit_cutter', 'scoped_shooting', 'community'],
        default: ['fruit_cutter', 'scoped_shooting', 'community'],
      },
      questionsPerLevel: { type: Number, min: 1, max: 50 },
      timePerQuestionSec: { type: Number, min: 0, max: 300 },
      passMarkCount: { type: Number, min: 1, max: 50 },
    }, { _id: false }),
    default: () => ({}),
  },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, { timestamps: true });

module.exports = mongoose.model('GameConfig', gameConfigSchema);
