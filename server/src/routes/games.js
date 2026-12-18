const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const multer = require('multer');
const rateLimit = require('express-rate-limit');
const GameConfig = require('../models/game/GameConfig');
const GameLevel = require('../models/game/GameLevel');
const GameQuestion = require('../models/game/GameQuestion');
const GameSubject = require('../models/game/GameSubject');
const GameSession = require('../models/game/GameSession');
const GameLevelProgress = require('../models/game/GameLevelProgress');
const CommunityAttempt = require('../models/game/CommunityAttempt');
const GameReport = require('../models/game/GameReport');
const GamePdfExtraction = require('../models/game/GamePdfExtraction');
const GameAuditLog = require('../models/game/GameAuditLog');
const Classroom = require('../models/Classroom');
const ClassroomAnnouncement = require('../models/ClassroomAnnouncement');
const Program = require('../models/Program');
const Quiz = require('../models/Quiz');
const User = require('../models/User');
const { protect, restrictTo } = require('../middleware/auth');
const {
  isAdminUser,
  isStaffUser,
  getCreatorSnapshot,
  getUserAccessiblePrograms,
  canUserAccessProgram,
  canStaffManageProgram,
  logGameAudit,
} = require('../services/game/gameAccess');
const {
  getOrCreateGameConfig,
  getEffectiveSettings,
  ensureDefaultLevelsSeeded,
  buildLevelsMap,
  buildSafeSessionState,
  startOrResumeSession,
  submitSessionAnswer,
  completeSession,
  formatSessionResultReview,
  invalidateGameConfigCache,
} = require('../services/game/gameEngineService');
const {
  detectLanguage,
  isValidPdfBuffer,
  executePdfExtractionJob,
  importExistingQuizQuestions,
} = require('../services/game/pdfAiService');
const {
  invalidateSubjectCache,
  isGeneralSubjectId,
  buildSubjectRefQuery,
  normalizeSubjectRefStorage,
  syncCourseSubjects,
  listCourseSubjectsWithStats,
  autoAssignQuestionsToSubjects,
} = require('../services/game/subjectService');

const pdfUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
});

const communitySubmitLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  keyGenerator: (req) => (req.user?._id ? `game-sub:${req.user._id}` : req.ip),
  message: { success: false, message: 'Too many question submissions. Please wait a few minutes.' },
});

const reportLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 40,
  keyGenerator: (req) => (req.user?._id ? `game-rep:${req.user._id}` : req.ip),
  message: { success: false, message: 'Too many reports submitted. Please try again later.' },
});

const aiGenLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 25,
  keyGenerator: (req) => (req.user?._id ? `game-ai:${req.user._id}` : req.ip),
  message: { success: false, message: 'AI generation rate limit reached. Please wait briefly.' },
});

function validateGameType(gameType) {
  return GameQuestion.GAME_TYPES.includes(gameType);
}

function validateAndFormatQuestionBody(body) {
  const { questionText, options, correctOptionIndex, explanation, topic, subject, levelNumber, suggestedLevel, difficulty, allowedGames, language } = body || {};
  const cleanText = String(questionText || '').trim();
  if (cleanText.length < 6) {
    return { error: 'Question text must be at least 6 characters.' };
  }
  if (!Array.isArray(options) || options.length !== 4) {
    return { error: 'Exactly 4 options are required.' };
  }
  const optTexts = options.map((o) => String(typeof o === 'string' ? o : (o?.text || '')).trim());
  if (optTexts.some((t) => !t)) {
    return { error: 'All 4 options must be non-empty.' };
  }
  if (new Set(optTexts.map((t) => t.toLowerCase())).size !== 4) {
    return { error: 'All 4 options must be distinct.' };
  }
  const idx = Number(correctOptionIndex);
  if (!Number.isInteger(idx) || idx < 0 || idx > 3) {
    return { error: 'Correct option index must be 0, 1, 2, or 3.' };
  }

  const rawLvl = suggestedLevel || levelNumber;
  const lvl = rawLvl
    ? Math.max(1, Number(rawLvl))
    : GameQuestion.defaultLevelForDifficulty(difficulty);
  const cleanGames = Array.isArray(allowedGames) && allowedGames.length > 0
    ? allowedGames.filter((g) => GameQuestion.GAME_TYPES.includes(g))
    : ['fruit_cutter', 'scoped_shooting', 'community'];

  return {
    data: {
      questionText: cleanText,
      options: optTexts.map((txt, i) => ({
        optionId: `opt_${i}`,
        text: txt,
        isCorrect: i === idx,
      })),
      explanation: String(explanation || '').trim(),
      topic: String(topic || 'General').trim() || 'General',
      subject: String(subject || '').trim(),
      suggestedLevel: lvl,
      difficulty: GameQuestion.difficultyForLevel(lvl),
      allowedGames: cleanGames.length > 0 ? cleanGames : ['community'],
      language: ['en', 'ta', 'bilingual'].includes(language)
        ? language
        : detectLanguage(`${cleanText} ${optTexts.join(' ')}`),
    },
  };
}

function formatLeaderboardName(fullName, loginId, visibility) {
  if (visibility === 'hidden') return 'Academy Learner';
  if (visibility === 'initials_id') {
    const parts = String(fullName || 'Learner').trim().split(/\s+/);
    const initials = parts.map((p) => (p[0] || '').toUpperCase()).join('.');
    return loginId ? `${initials} (${loginId})` : initials;
  }
  return fullName || 'Learner';
}

function escapeCsvCell(val) {
  const s = String(val === null || val === undefined ? '' : val).replace(/"/g, '""');
  return `"${s}"`;
}

// All Game endpoints require valid Axon Academy login session & must not be cached in shared CDNs
router.use(protect);
router.use((req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  next();
});

// ─── CATALOG & SHARED QUIZ ENGINE ──────────────────────────────────────────────

// GET /catalog → Courses accessible to user, 3 games & course-wise independent progress summary
router.get('/catalog', async (req, res, next) => {
  try {
    const [config, courses] = await Promise.all([
      getOrCreateGameConfig(),
      getUserAccessiblePrograms(req.user),
    ]);

    const programIds = courses.map((c) => c._id);
    const defaultInitLevels = Math.max(50, Number(config?.defaults?.defaultInitialLevels ?? 50));

    const [myProgress, approvedQuestions, configuredLevels] = await Promise.all([
      GameLevelProgress.find({ student: req.user._id }).lean(),
      programIds.length > 0
        ? GameQuestion.find({
            program: { $in: programIds },
            status: { $in: ['approved', 'published'] },
          }).select('program suggestedLevel allowedGames').lean()
        : [],
      programIds.length > 0
        ? GameLevel.find({ program: { $in: programIds }, isActive: { $ne: false } })
            .select('program gameType levelNumber mappedQuestions useCourseLevelPool configOverrides')
            .lean()
        : [],
    ]);

    const courseSummaries = courses.map((c) => {
      const cid = String(c._id);
      const eff = getEffectiveSettings(config, cid);
      const courseProgress = myProgress.filter((p) => String(p.program) === cid);
      const courseQuestions = approvedQuestions.filter((q) => String(q.program) === cid);

      const gameStats = {};
      (config.games || []).forEach((g) => {
        const gp = courseProgress.filter((p) => p.gameType === g.gameType);
        const completedLevels = gp.filter((p) => p.passed).length;
        const maxUnlocked = gp.reduce((m, p) => (p.unlocked ? Math.max(m, p.levelNumber) : m), 1);
        const totalPoints = gp.reduce((s, p) => s + (p.totalPointsEarned || 0), 0);
        const bestScore = gp.reduce((m, p) => Math.max(m, p.bestScore || 0), 0);
        const accSum = gp.reduce((s, p) => s + (p.bestAccuracy || 0), 0);
        const accuracyPercent = gp.length > 0 ? Math.round(accSum / gp.length) : 0;
        const lastPlayedAt = gp.reduce((latest, p) => {
          if (!p.lastPlayedAt) return latest;
          return !latest || new Date(p.lastPlayedAt) > new Date(latest) ? p.lastPlayedAt : latest;
        }, null);

        // Compute total configured levels & how many levels currently meet question threshold
        const lvlDocs = configuredLevels.filter((l) => String(l.program) === cid && l.gameType === g.gameType);
        const maxLevelFound = lvlDocs.reduce((m, l) => Math.max(m, l.levelNumber || 0), defaultInitLevels);
        const totalLevels = Math.max(defaultInitLevels, lvlDocs.length || maxLevelFound);

        const qByLvl = new Map();
        courseQuestions.forEach((q) => {
          if (Array.isArray(q.allowedGames) && q.allowedGames.includes(g.gameType)) {
            const k = q.suggestedLevel || 1;
            if (!qByLvl.has(k)) qByLvl.set(k, new Set());
            qByLvl.get(k).add(String(q._id));
          }
        });

        let readyLevelsCount = 0;
        for (let lvNum = 1; lvNum <= totalLevels; lvNum++) {
          const customLvl = lvlDocs.find((l) => l.levelNumber === lvNum);
          const reqCount = Number(customLvl?.configOverrides?.questionsPerLevel ?? eff.questionsPerLevel);
          const set = new Set(customLvl?.mappedQuestions?.map((m) => String(m.question)) || []);
          if (!customLvl || customLvl.useCourseLevelPool !== false) {
            (qByLvl.get(lvNum) || []).forEach((id) => set.add(id));
          }
          if (set.size >= reqCount) readyLevelsCount += 1;
        }

        gameStats[g.gameType] = {
          completedLevels,
          totalLevels,
          readyLevelsCount,
          currentUnlockedLevel: Math.max(1, maxUnlocked),
          totalPoints,
          bestScore,
          accuracyPercent,
          lastPlayedAt,
        };
      });

      return {
        _id: c._id,
        title: c.title,
        category: c.category,
        specialty: c.specialty,
        thumbnail: c.image || c.thumbnail || null,
        approvedQuestionCount: courseQuestions.length,
        allowedGames: eff.allowedGamesForCourse,
        rules: {
          questionsPerLevel: eff.questionsPerLevel,
          timePerQuestionSec: eff.timePerQuestionSec,
          passMarkCount: eff.passMarkCount,
          pointsPerCorrect: eff.pointsPerCorrect,
          retryAllowed: eff.retryAllowed,
        },
        gameStats,
      };
    });

    res.json({
      success: true,
      games: [...(config.games || [])].sort((a, b) => a.displayOrder - b.displayOrder),
      defaults: config.defaults,
      courses: courseSummaries,
    });
  } catch (err) {
    next(err);
  }
});

// GET /me/progress → Authenticated student's complete game activity & progression stats
router.get('/me/progress', async (req, res, next) => {
  try {
    const [progressRows, recentSessions, communityCount, communityAttempts, completedSessions, enrolledCourses, cfg] = await Promise.all([
      GameLevelProgress.find({ student: req.user._id }).populate('program', 'title').sort({ lastPlayedAt: -1 }).lean(),
      GameSession.find({ student: req.user._id, status: { $in: ['completed', 'in_progress'] } })
        .populate('program', 'title')
        .select('program subjectRef subjectName gameType levelNumber status score startedAt completedAt currentIndex questionItems')
        .sort({ updatedAt: -1 })
        .limit(20)
        .lean(),
      GameQuestion.countDocuments({ createdBy: req.user._id, status: { $in: ['approved', 'published'] } }),
      CommunityAttempt.find({ user: req.user._id }).lean(),
      GameSession.find({ student: req.user._id, status: 'completed' }).select('gameType score').lean(),
      getUserAccessiblePrograms(req.user),
      getOrCreateGameConfig(),
    ]);

    const byGame = { fruit_cutter: 0, scoped_shooting: 0, community: 0 };
    let totalAttemptedQ = 0;
    let totalCorrect = 0;
    let totalWrong = 0;
    let bestScore = 0;
    let totalPoints = 0;

    completedSessions.forEach((s) => {
      if (byGame[s.gameType] !== undefined) byGame[s.gameType] += 1;
      const sc = s.score || {};
      totalAttemptedQ += sc.totalQuestions || 0;
      totalCorrect += sc.correctCount || 0;
      totalWrong += (sc.wrongCount || 0) + (sc.timeoutCount || 0);
      totalPoints += sc.totalPoints || 0;
      if ((sc.correctCount || 0) > bestScore) bestScore = sc.correctCount || 0;
    });

    communityAttempts.forEach((ca) => {
      totalAttemptedQ += 1;
      if (ca.isCorrect) totalCorrect += 1;
      else totalWrong += 1;
      totalPoints += ca.pointsAwarded || 0;
    });

    const completedLevels = progressRows.filter((p) => p.passed).length;
    const initLvls = Math.max(50, Number(cfg?.defaults?.defaultInitialLevels ?? 50));

    const courseWiseProgress = enrolledCourses.map((c) => {
      const cid = String(c._id);
      const cRows = progressRows.filter((p) => String(p.program?._id || p.program) === cid);
      const gamesSummary = {};
      GameQuestion.GAME_TYPES.forEach((gType) => {
        const gRows = cRows.filter((p) => p.gameType === gType);
        const passedCount = gRows.filter((p) => p.passed).length;
        const unlockedLvl = gRows.reduce((m, p) => (p.unlocked ? Math.max(m, p.levelNumber) : m), 1);
        const pts = gRows.reduce((s, p) => s + (p.totalPointsEarned || 0), 0);
        const bScore = gRows.reduce((m, p) => Math.max(m, p.bestScore || 0), 0);
        const avgAcc = gRows.length > 0 ? Math.round(gRows.reduce((s, p) => s + (p.bestAccuracy || 0), 0) / gRows.length) : 0;
        const lastAt = gRows.reduce((lat, p) => (p.lastPlayedAt && (!lat || new Date(p.lastPlayedAt) > new Date(lat)) ? p.lastPlayedAt : lat), null);
        gamesSummary[gType] = {
          completedLevels: passedCount,
          totalLevels: initLvls,
          currentUnlockedLevel: Math.max(1, unlockedLvl),
          totalPoints: pts,
          bestScore: bScore,
          accuracyPercent: avgAcc,
          lastPlayedAt: lastAt,
        };
      });
      return {
        programId: c._id,
        courseTitle: c.title,
        category: c.category || '',
        games: gamesSummary,
      };
    });

    res.json({
      success: true,
      summary: {
        totalGamesPlayed: completedSessions.length,
        byGame,
        totalQuestionsAttempted: totalAttemptedQ,
        totalCorrect,
        totalWrong,
        totalPoints,
        completedLevels,
        bestScore,
        approvedCommunityContributions: communityCount,
        accuracyPercent: totalAttemptedQ > 0 ? Math.round((totalCorrect / totalAttemptedQ) * 100) : 0,
      },
      courseWiseProgress,
      levelProgress: progressRows,
      recentSessions: recentSessions.map((s) => ({
        sessionId: s._id,
        course: s.program?.title || 'Course',
        programId: s.program?._id || s.program,
        subjectRef: s.subjectRef ? String(s.subjectRef) : null,
        subjectName: s.subjectName || 'General Course Bank',
        gameType: s.gameType,
        levelNumber: s.levelNumber,
        status: s.status,
        score: s.score,
        totalQuestions: (s.questionItems || []).length,
        startedAt: s.startedAt,
        completedAt: s.completedAt,
      })),
    });
  } catch (err) {
    next(err);
  }
});

// GET /leaderboard → Overall, Per-Course, or Weekly privacy-safe leaderboard
router.get('/leaderboard', async (req, res, next) => {
  try {
    const { scope = 'overall', programId } = req.query;
    const config = await getOrCreateGameConfig();
    const visibility = config?.defaults?.leaderboardVisibility || 'full_name';

    if (visibility === 'hidden' && !isStaffUser(req.user)) {
      return res.json({ success: true, visibility, entries: [], myRank: null });
    }

    const matchStage = { status: 'completed' };
    const communityMatch = {};

    if (scope === 'course' && programId && mongoose.Types.ObjectId.isValid(programId)) {
      if (!(await canUserAccessProgram(req.user, programId))) {
        return res.status(403).json({ success: false, message: 'No access to this course' });
      }
      matchStage.program = new mongoose.Types.ObjectId(programId);
      communityMatch.program = new mongoose.Types.ObjectId(programId);
    } else if (scope === 'weekly') {
      const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      matchStage.completedAt = { $gte: weekAgo };
      communityMatch.answeredAt = { $gte: weekAgo };
    }

    const [sessionAgg, communityAgg] = await Promise.all([
      GameSession.aggregate([
        { $match: matchStage },
        {
          $group: {
            _id: '$student',
            points: { $sum: '$score.totalPoints' },
            correct: { $sum: '$score.correctCount' },
            questions: { $sum: '$score.totalQuestions' },
            gamesPlayed: { $sum: 1 },
            passedLevels: { $sum: { $cond: ['$score.passed', 1, 0] } },
          },
        },
      ]),
      CommunityAttempt.aggregate([
        { $match: communityMatch },
        {
          $group: {
            _id: '$user',
            points: { $sum: '$pointsAwarded' },
            correct: { $sum: { $cond: ['$isCorrect', 1, 0] } },
            questions: { $sum: 1 },
          },
        },
      ]),
    ]);

    const userStats = new Map();
    const ensureEntry = (id) => {
      const key = String(id);
      if (!userStats.has(key)) {
        userStats.set(key, { studentId: key, points: 0, correct: 0, questions: 0, gamesPlayed: 0, passedLevels: 0 });
      }
      return userStats.get(key);
    };

    sessionAgg.forEach((s) => {
      const e = ensureEntry(s._id);
      e.points += s.points || 0;
      e.correct += s.correct || 0;
      e.questions += s.questions || 0;
      e.gamesPlayed += s.gamesPlayed || 0;
      e.passedLevels += s.passedLevels || 0;
    });
    communityAgg.forEach((c) => {
      const e = ensureEntry(c._id);
      e.points += c.points || 0;
      e.correct += c.correct || 0;
      e.questions += c.questions || 0;
    });

    const userIds = Array.from(userStats.keys()).filter((id) => mongoose.Types.ObjectId.isValid(id));
    const users = await User.find({ _id: { $in: userIds } }).select('fullName userId avatar role').lean();
    const userMap = new Map(users.map((u) => [String(u._id), u]));

    const ranked = Array.from(userStats.values())
      .map((entry) => {
        const u = userMap.get(entry.studentId);
        const accuracy = entry.questions > 0 ? Math.round((entry.correct / entry.questions) * 100) : 0;
        return {
          ...entry,
          displayName: formatLeaderboardName(u?.fullName, u?.userId, visibility),
          loginId: visibility === 'hidden' ? '' : (u?.userId || ''),
          role: u?.role || 'student',
          avatar: visibility === 'hidden' ? null : (u?.avatar || null),
          accuracy,
        };
      })
      .sort((a, b) => {
        if (b.points !== a.points) return b.points - a.points;
        if (b.passedLevels !== a.passedLevels) return b.passedLevels - a.passedLevels;
        return b.accuracy - a.accuracy;
      })
      .map((entry, idx) => ({ ...entry, rank: idx + 1 }));

    const myRank = ranked.find((r) => r.studentId === String(req.user._id)) || null;
    res.json({ success: true, scope, visibility, entries: ranked.slice(0, 100), myRank });
  } catch (err) {
    next(err);
  }
});

// GET /subjects?programId=...&gameType=... → Dynamic subjects synced from existing course classrooms/folders/syllabus + student progress
router.get('/subjects', async (req, res, next) => {
  try {
    const { programId, gameType = 'fruit_cutter' } = req.query;
    if (!programId || !mongoose.Types.ObjectId.isValid(programId)) {
      return res.status(400).json({ success: false, message: 'Valid programId is required' });
    }
    if (!validateGameType(gameType)) {
      return res.status(400).json({ success: false, message: 'Invalid gameType' });
    }
    if (!(await canUserAccessProgram(req.user, programId))) {
      return res.status(403).json({ success: false, message: 'You are not enrolled in this course' });
    }
    const config = await getOrCreateGameConfig();
    const subjects = await listCourseSubjectsWithStats({
      user: req.user,
      programId,
      gameType,
      config,
      includeInactive: false,
    });
    res.json({ success: true, programId, gameType, subjects });
  } catch (err) {
    next(err);
  }
});

// POST /sessions → Start or resume a server-authoritative game level session (course + subject + game + level)
router.post('/sessions', async (req, res, next) => {
  try {
    const { programId, subjectId = null, gameType, levelNumber, forceNew } = req.body || {};
    if (!validateGameType(gameType)) {
      return res.status(400).json({ success: false, message: 'Invalid gameType' });
    }
    if (!programId || !mongoose.Types.ObjectId.isValid(programId)) {
      return res.status(400).json({ success: false, message: 'Valid programId is required' });
    }
    if (!isGeneralSubjectId(subjectId) && !mongoose.Types.ObjectId.isValid(subjectId)) {
      return res.status(400).json({ success: false, message: 'Invalid subjectId' });
    }
    const lvlNum = Number(levelNumber);
    if (!Number.isInteger(lvlNum) || lvlNum < 1) {
      return res.status(400).json({ success: false, message: 'Valid levelNumber >= 1 is required' });
    }
    if (!(await canUserAccessProgram(req.user, programId))) {
      return res.status(403).json({ success: false, message: 'You do not have access to this course' });
    }

    const { resumed, session } = await startOrResumeSession({
      user: req.user,
      programId,
      subjectId,
      gameType,
      levelNumber: lvlNum,
      forceNew: Boolean(forceNew),
    });

    res.status(resumed ? 200 : 201).json({
      success: true,
      resumed,
      session: buildSafeSessionState(session),
    });
  } catch (err) {
    if (err.status) {
      return res.status(err.status).json({ success: false, code: err.code || undefined, message: err.message });
    }
    next(err);
  }
});

// GET /sessions/:sessionId → Get safe session state (resume or result review)
router.get('/sessions/:sessionId', async (req, res, next) => {
  try {
    const { sessionId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(sessionId)) {
      return res.status(400).json({ success: false, message: 'Invalid session ID' });
    }
    const session = await GameSession.findOne({ _id: sessionId, student: req.user._id }).lean();
    if (!session) {
      return res.status(404).json({ success: false, message: 'Session not found' });
    }

    if (session.status === 'completed') {
      const nextProg = await GameLevelProgress.findOne({
        student: req.user._id,
        program: session.program,
        subjectRef: buildSubjectRefQuery(session.subjectRef || null),
        gameType: session.gameType,
        levelNumber: session.levelNumber + 1,
      }).lean();
      return res.json({
        success: true,
        session: buildSafeSessionState(session),
        result: formatSessionResultReview(session, Boolean(nextProg?.unlocked)),
      });
    }

    res.json({ success: true, session: buildSafeSessionState(session) });
  } catch (err) {
    next(err);
  }
});

// POST /sessions/:sessionId/answer → Validate and score single answer or timeout
router.post('/sessions/:sessionId/answer', async (req, res, next) => {
  try {
    const { questionId, selectedOptionId, responseTimeMs, idempotencyKey, isTimeout } = req.body || {};
    const result = await submitSessionAnswer({
      user: req.user,
      sessionId: req.params.sessionId,
      questionId,
      selectedOptionId: selectedOptionId ?? null,
      responseTimeMs,
      idempotencyKey,
      isTimeout: Boolean(isTimeout),
    });
    res.json({ success: true, ...result });
  } catch (err) {
    if (err.status) {
      return res.status(err.status).json({ success: false, message: err.message });
    }
    next(err);
  }
});

// POST /sessions/:sessionId/complete → Finalize session and compute unlocks
router.post('/sessions/:sessionId/complete', async (req, res, next) => {
  try {
    const result = await completeSession({
      user: req.user,
      sessionId: req.params.sessionId,
    });
    res.json({ success: true, result });
  } catch (err) {
    if (err.status) {
      return res.status(err.status).json({ success: false, message: err.message });
    }
    next(err);
  }
});

// ─── COMMUNITY QUIZ ────────────────────────────────────────────────────────────

// GET /community/questions → Filtered published community feed (never leaks answer before answering!)
router.get('/community/questions', async (req, res, next) => {
  try {
    const { programId, subjectId, level, topic, search, sort = 'latest', scope = 'feed', page = 1, limit = 20 } = req.query;
    const accessibleCourses = await getUserAccessiblePrograms(req.user);
    const allowedProgramIds = accessibleCourses.map((c) => c._id);

    const filter = {};
    if (scope === 'mine') {
      filter.createdBy = req.user._id;
    } else {
      filter.status = { $in: ['published', 'approved'] };
      filter.allowedGames = 'community';
    }

    if (programId && mongoose.Types.ObjectId.isValid(programId)) {
      if (!isAdminUser(req.user) && !allowedProgramIds.some((id) => String(id) === String(programId))) {
        return res.status(403).json({ success: false, message: 'No access to this course' });
      }
      filter.program = new mongoose.Types.ObjectId(programId);
    } else if (!isAdminUser(req.user) && scope !== 'mine') {
      filter.program = { $in: allowedProgramIds };
    }
    if (subjectId && subjectId !== 'all') {
      if (isGeneralSubjectId(subjectId)) filter.subjectRef = { $in: [null] };
      else if (mongoose.Types.ObjectId.isValid(subjectId)) filter.subjectRef = new mongoose.Types.ObjectId(subjectId);
    }

    if (level && Number(level) >= 1) {
      filter.suggestedLevel = Number(level);
    }
    if (topic && String(topic).trim()) {
      filter.topic = new RegExp(String(topic).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    }
    if (search && String(search).trim()) {
      const qRegex = new RegExp(String(search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ questionText: qRegex }, { topic: qRegex }, { subject: qRegex }];
    }

    const pg = Math.max(1, parseInt(page, 10) || 1);
    const lim = Math.min(50, Math.max(1, parseInt(limit, 10) || 20));
    const sortObj = sort === 'popular'
      ? { 'stats.attempts': -1, createdAt: -1 }
      : { createdAt: -1 };

    const [questions, total] = await Promise.all([
      GameQuestion.find(filter).sort(sortObj).skip((pg - 1) * lim).limit(lim).lean(),
      GameQuestion.countDocuments(filter),
    ]);

    const questionIds = questions.map((q) => q._id);
    const myAttempts = await CommunityAttempt.find({
      user: req.user._id,
      question: { $in: questionIds },
    }).lean();
    const attemptMap = new Map(myAttempts.map((a) => [String(a.question), a]));

    const items = questions.map((q) => {
      const myAttempt = attemptMap.get(String(q._id)) || null;
      const isOwn = String(q.createdBy) === String(req.user._id);
      const revealAnswer = Boolean(myAttempt || isOwn || scope === 'mine');

      const correctOpt = revealAnswer ? (q.options || []).find((o) => o.isCorrect) : null;
      return {
        _id: q._id,
        program: q.program,
        courseName: q.courseName,
        subject: q.subject,
        topic: q.topic,
        language: q.language,
        suggestedLevel: q.suggestedLevel,
        difficulty: q.difficulty,
        questionText: q.questionText,
        options: (q.options || []).map((o) => ({
          optionId: o.optionId,
          text: o.text,
          ...(revealAnswer ? { isCorrect: Boolean(o.isCorrect) } : {}),
        })),
        ...(revealAnswer ? { explanation: q.explanation, correctOptionId: correctOpt?.optionId || null } : {}),
        creatorSnapshot: q.creatorSnapshot, // Derived strictly from authenticated DB user
        status: q.status,
        createdAt: q.createdAt,
        stats: {
          attempts: q.stats?.attempts || 0,
          correctCount: q.stats?.correctCount || 0,
        },
        isOwnQuestion: isOwn,
        myAttempt: myAttempt
          ? {
              selectedOptionId: myAttempt.selectedOptionId,
              isCorrect: myAttempt.isCorrect,
              pointsAwarded: myAttempt.pointsAwarded,
              answeredAt: myAttempt.answeredAt,
            }
          : null,
      };
    });

    res.json({
      success: true,
      questions: items,
      pagination: { page: pg, limit: lim, total, pages: Math.ceil(total / lim) },
    });
  } catch (err) {
    next(err);
  }
});

// POST /community/questions → Upload Community Question (server stamps verified identity; students wait approval by default)
router.post('/community/questions', communitySubmitLimiter, async (req, res, next) => {
  try {
    const { programId, subjectId, allowedGames, referenceNote } = req.body || {};
    if (!programId || !mongoose.Types.ObjectId.isValid(programId)) {
      return res.status(400).json({ success: false, message: 'Valid course (programId) is required' });
    }

    const config = await getOrCreateGameConfig();
    const program = await Program.findById(programId).lean();
    if (!program) {
      return res.status(404).json({ success: false, message: 'Course not found' });
    }
    let subjectDoc = null;
    if (!isGeneralSubjectId(subjectId)) {
      if (!mongoose.Types.ObjectId.isValid(subjectId)) {
        return res.status(400).json({ success: false, message: 'Invalid subjectId' });
      }
      subjectDoc = await GameSubject.findOne({ _id: subjectId, program: program._id }).lean();
      if (!subjectDoc) return res.status(404).json({ success: false, message: 'Selected subject not found in this course' });
    }

    const isStaff = isStaffUser(req.user);
    if (!isStaff && config?.defaults?.communityRestrictToEnrolled !== false) {
      if (!(await canUserAccessProgram(req.user, programId))) {
        return res.status(403).json({ success: false, message: 'You can only upload questions for courses you are enrolled in' });
      }
    } else if (req.user.role === 'faculty' && !(await canStaffManageProgram(req.user, programId))) {
      return res.status(403).json({ success: false, message: 'You do not have permission for this course' });
    }

    // Ignore any student-selected games outside community unless staff/admin explicitly allows
    const safeAllowedGames = isStaff && Array.isArray(allowedGames) && allowedGames.length > 0
      ? allowedGames
      : ['community'];

    const validated = validateAndFormatQuestionBody({ ...req.body, allowedGames: safeAllowedGames });
    if (validated.error) {
      return res.status(400).json({ success: false, message: validated.error });
    }

    const hash = GameQuestion.computeContentHash(programId, validated.data.questionText);
    const duplicate = await GameQuestion.findOne({ contentHash: hash }).select('_id').lean();
    if (duplicate) {
      return res.status(409).json({ success: false, message: 'A similar question already exists in this course.' });
    }

    let initialStatus = 'pending_review';
    if (isStaff) {
      initialStatus = req.body.saveAsDraft
        ? 'draft'
        : (config?.defaults?.communityAutoPublishStaffAdmin !== false ? 'published' : 'approved');
    } else if (config?.defaults?.communityAutoPublishStudent) {
      initialStatus = 'published';
    }

    // NEVER trust client-supplied name, userId, or role
    const creatorSnapshot = getCreatorSnapshot(req.user);

    const created = await GameQuestion.create({
      program: program._id,
      courseName: program.title,
      ...validated.data,
      subjectRef: subjectDoc ? subjectDoc._id : null,
      subject: subjectDoc ? subjectDoc.name : validated.data.subject,
      source: {
        type: isStaff ? (req.user.role === 'faculty' ? 'staff' : 'admin') : 'student_community',
        referenceNote: String(referenceNote || '').trim().slice(0, 300),
      },
      status: initialStatus,
      createdBy: req.user._id,
      creatorSnapshot,
      contentHash: hash,
    });

    await logGameAudit(req.user, {
      action: 'community_question_submitted',
      targetType: 'GameQuestion',
      targetId: created._id,
      program: program._id,
      gameType: 'community',
      levelNumber: created.suggestedLevel,
      summary: `Submitted question (${initialStatus}) by ${creatorSnapshot.name} (${creatorSnapshot.loginId})`,
    });

    res.status(201).json({
      success: true,
      message: initialStatus === 'published'
        ? 'Question published to Community Quiz!'
        : 'Question submitted for Staff/Admin approval!',
      question: {
        _id: created._id,
        status: created.status,
        creatorSnapshot: created.creatorSnapshot,
        courseName: created.courseName,
        suggestedLevel: created.suggestedLevel,
      },
    });
  } catch (err) {
    next(err);
  }
});

// POST /community/questions/:id/answer → Answer a published Community Question (1 scored attempt, 0 points on own question)
router.post('/community/questions/:id/answer', async (req, res, next) => {
  try {
    const { id } = req.params;
    const { selectedOptionId, responseTimeMs = 0, idempotencyKey = '' } = req.body || {};
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid question ID' });
    }

    const question = await GameQuestion.findById(id).lean();
    if (!question || !['published', 'approved'].includes(question.status)) {
      return res.status(404).json({ success: false, message: 'Published community question not found' });
    }
    if (!(await canUserAccessProgram(req.user, question.program))) {
      return res.status(403).json({ success: false, message: 'You do not have access to this course question' });
    }

    const selectedOpt = (question.options || []).find((o) => String(o.optionId) === String(selectedOptionId));
    if (!selectedOpt) {
      return res.status(400).json({ success: false, message: 'Invalid option selected' });
    }

    const correctOpt = (question.options || []).find((o) => o.isCorrect);
    const existing = await CommunityAttempt.findOne({ user: req.user._id, question: question._id }).lean();
    if (existing) {
      return res.status(409).json({
        success: false,
        code: 'ALREADY_ATTEMPTED',
        message: 'You have already answered this question (one scored attempt per user per question).',
        attempt: {
          selectedOptionId: existing.selectedOptionId,
          isCorrect: existing.isCorrect,
          pointsAwarded: existing.pointsAwarded,
          correctOptionId: correctOpt?.optionId || null,
          explanation: question.explanation || '',
        },
      });
    }

    const isOwn = String(question.createdBy) === String(req.user._id);
    const isCorrect = Boolean(selectedOpt.isCorrect);
    const pointsAwarded = isOwn ? 0 : (isCorrect ? 1 : 0);

    try {
      await CommunityAttempt.create({
        user: req.user._id,
        question: question._id,
        questionVersion: question.version || 1,
        program: question.program,
        levelNumber: question.suggestedLevel || 1,
        selectedOptionId: selectedOpt.optionId,
        isCorrect,
        isOwnQuestion: isOwn,
        pointsAwarded,
        responseTimeMs: Math.max(0, Number(responseTimeMs) || 0),
        idempotencyKey: String(idempotencyKey || ''),
      });
    } catch (dupErr) {
      if (dupErr.code === 11000) {
        return res.status(409).json({
          success: false,
          code: 'ALREADY_ATTEMPTED',
          message: 'Duplicate attempt blocked: only one attempt per question is allowed.',
        });
      }
      throw dupErr;
    }

    await GameQuestion.updateOne(
      { _id: question._id },
      {
        $inc: {
          'stats.attempts': 1,
          'stats.correctCount': isCorrect ? 1 : 0,
          'stats.wrongCount': !isCorrect ? 1 : 0,
        },
      }
    );

    res.json({
      success: true,
      isCorrect,
      isOwnQuestion: isOwn,
      pointsAwarded,
      selectedOptionId: selectedOpt.optionId,
      correctOptionId: correctOpt?.optionId || null,
      explanation: question.explanation || '',
      message: isOwn
        ? 'No points awarded on your own uploaded question.'
        : (isCorrect ? 'Correct! +1 point added.' : 'Incorrect answer.'),
    });
  } catch (err) {
    next(err);
  }
});

// POST /community/questions/:id/report → Report wrong, duplicate, unclear, or abusive question
router.post('/community/questions/:id/report', reportLimiter, async (req, res, next) => {
  try {
    const { id } = req.params;
    const { reason, details = '' } = req.body || {};
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid question ID' });
    }
    const question = await GameQuestion.findById(id).lean();
    if (!question) {
      return res.status(404).json({ success: false, message: 'Question not found' });
    }

    const validReasons = ['incorrect_answer', 'duplicate', 'unclear_wording', 'offensive_content', 'unrelated_content', 'wrong_course_or_level', 'other'];
    if (!validReasons.includes(reason)) {
      return res.status(400).json({ success: false, message: 'Please choose a valid report reason' });
    }

    const existingOpen = await GameReport.findOne({ question: id, reporter: req.user._id, status: 'open' }).lean();
    if (existingOpen) {
      return res.status(409).json({ success: false, message: 'You already have an open report for this question.' });
    }

    const report = await GameReport.create({
      question: id,
      reporter: req.user._id,
      reporterSnapshot: getCreatorSnapshot(req.user),
      reason,
      details: String(details || '').trim().slice(0, 1000),
      status: 'open',
    });

    await GameQuestion.updateOne(
      { _id: id },
      { $inc: { 'stats.reportCount': 1, 'stats.openReportCount': 1 } }
    );

    res.status(201).json({ success: true, message: 'Report submitted for moderation review.', report });
  } catch (err) {
    next(err);
  }
});

// ─── STAFF & ADMIN QUESTION BANK, PDF AI, IMPORT & MODERATION ──────────────────

router.use('/staff', restrictTo('admin', 'superadmin', 'faculty'));

// GET /staff/sources → Inventory existing Classroom PDFs and Quizzes for AI/Import tools
router.get('/staff/sources', async (req, res, next) => {
  try {
    const { programId } = req.query;
    const clsFilter = { status: 'active' };
    if (programId && mongoose.Types.ObjectId.isValid(programId)) {
      if (!(await canStaffManageProgram(req.user, programId))) {
        return res.status(403).json({ success: false, message: 'No access to this course' });
      }
      clsFilter.program = programId;
    } else if (req.user.role === 'faculty') {
      clsFilter.$or = [{ instructors: req.user._id }, { instructors: { $size: 0 } }];
    }

    const classrooms = await Classroom.find(clsFilter).populate('program', 'title').select('name code program').lean();
    const clsIds = classrooms.map((c) => c._id);

    const [announcements, quizzes] = await Promise.all([
      ClassroomAnnouncement.find({ classroom: { $in: clsIds }, 'attachments.0': { $exists: true } })
        .select('classroom content attachments createdAt')
        .sort({ createdAt: -1 })
        .lean(),
      Quiz.find({ classroom: { $in: clsIds } })
        .select('classroom title status totalQuestions createdAt')
        .sort({ createdAt: -1 })
        .lean(),
    ]);

    const clsMap = new Map(classrooms.map((c) => [String(c._id), c]));

    const pdfDocuments = [];
    announcements.forEach((a) => {
      const cls = clsMap.get(String(a.classroom));
      (a.attachments || []).forEach((att, idx) => {
        const url = att.url || '';
        const name = att.name || a.content || `Document_${idx + 1}.pdf`;
        const isPdf = att.type === 'pdf' || name.toLowerCase().endsWith('.pdf') || url.toLowerCase().includes('.pdf');
        if (!isPdf) return;
        pdfDocuments.push({
          announcementId: a._id,
          classroomId: a.classroom,
          classroomName: cls?.name || 'Classroom',
          programId: cls?.program?._id || cls?.program || null,
          programTitle: cls?.program?.title || 'Course',
          title: a.content || name,
          fileName: name,
          url,
          cloudflareKey: att.cloudflareKey || '',
          createdAt: a.createdAt,
        });
      });
    });

    const existingQuizzes = quizzes.map((q) => {
      const cls = clsMap.get(String(q.classroom));
      return {
        quizId: q._id,
        title: q.title,
        status: q.status,
        totalQuestions: q.totalQuestions || 0,
        classroomId: q.classroom,
        classroomName: cls?.name || 'Classroom',
        programId: cls?.program?._id || cls?.program || null,
        programTitle: cls?.program?.title || 'Course',
        createdAt: q.createdAt,
      };
    });

    res.json({ success: true, pdfDocuments, existingQuizzes });
  } catch (err) {
    next(err);
  }
});

// GET /staff/subjects → List real synced subjects for course (with readiness counts)
router.get('/staff/subjects', async (req, res, next) => {
  try {
    const { programId, gameType = 'fruit_cutter' } = req.query;
    if (!programId || !mongoose.Types.ObjectId.isValid(programId)) {
      return res.status(400).json({ success: false, message: 'Valid programId is required' });
    }
    if (!(await canStaffManageProgram(req.user, programId))) {
      return res.status(403).json({ success: false, message: 'No permission for this course' });
    }
    const config = await getOrCreateGameConfig();
    const subjects = await listCourseSubjectsWithStats({
      user: req.user,
      programId,
      gameType: validateGameType(gameType) ? gameType : 'fruit_cutter',
      config,
      includeInactive: true,
    });
    res.json({ success: true, programId, subjects });
  } catch (err) {
    next(err);
  }
});

// POST /admin/subjects/sync → Force re-sync subjects from ClassroomFolder, ClassroomDocFolder & Program.syllabus
router.post('/admin/subjects/sync', restrictTo('admin', 'superadmin', 'faculty'), async (req, res, next) => {
  try {
    const { programId } = req.body || {};
    if (!programId || !mongoose.Types.ObjectId.isValid(programId)) {
      return res.status(400).json({ success: false, message: 'Valid programId is required' });
    }
    if (!(await canStaffManageProgram(req.user, programId))) {
      return res.status(403).json({ success: false, message: 'No permission for this course' });
    }
    invalidateSubjectCache(programId);
    const synced = await syncCourseSubjects(programId, { force: true, actorId: req.user._id });
    res.json({ success: true, count: synced.length, subjects: synced });
  } catch (err) {
    next(err);
  }
});

// POST /admin/subjects → Create a new subject inside an existing course
router.post('/admin/subjects', restrictTo('admin', 'superadmin'), async (req, res, next) => {
  try {
    const { programId, name, description = '', initialLevels = null } = req.body || {};
    if (!programId || !mongoose.Types.ObjectId.isValid(programId)) {
      return res.status(400).json({ success: false, message: 'Valid programId is required' });
    }
    const cleanName = String(name || '').trim();
    if (cleanName.length < 2) {
      return res.status(400).json({ success: false, message: 'Subject name is required' });
    }
    const normalizedKey = GameSubject.normalizeSubjectKey(cleanName);
    const existing = await GameSubject.findOne({ program: programId, normalizedKey }).lean();
    if (existing) {
      return res.status(409).json({ success: false, message: 'A subject with this name already exists in this course.' });
    }
    const highest = await GameSubject.findOne({ program: programId }).sort({ displayOrder: -1 }).lean();
    const created = await GameSubject.create({
      program: programId,
      name: cleanName,
      normalizedKey,
      description: String(description || '').trim(),
      sourceType: 'admin',
      initialLevels: initialLevels ? Math.max(1, Math.min(200, Number(initialLevels))) : null,
      isActive: true,
      displayOrder: (highest?.displayOrder || 0) + 1,
      createdBy: req.user._id,
    });
    invalidateSubjectCache(programId);
    await logGameAudit(req.user, {
      action: 'admin_subject_created',
      targetType: 'GameSubject',
      targetId: created._id,
      program: programId,
      summary: `Created subject "${created.name}"`,
    });
    res.status(201).json({ success: true, subject: created });
  } catch (err) {
    next(err);
  }
});

// PUT /admin/subjects/:subjectId → Update subject settings (active, initialLevels, name, displayOrder)
router.put('/admin/subjects/:subjectId', restrictTo('admin', 'superadmin'), async (req, res, next) => {
  try {
    const subj = await GameSubject.findById(req.params.subjectId);
    if (!subj) return res.status(404).json({ success: false, message: 'Subject not found' });
    const { name, description, initialLevels, isActive, displayOrder } = req.body || {};
    if (name !== undefined && String(name).trim().length >= 2) {
      subj.name = String(name).trim();
    }
    if (description !== undefined) subj.description = String(description).trim();
    if (initialLevels !== undefined) {
      subj.initialLevels = initialLevels === null || initialLevels === '' ? null : Math.max(1, Math.min(200, Number(initialLevels)));
    }
    if (isActive !== undefined) subj.isActive = Boolean(isActive);
    if (displayOrder !== undefined) subj.displayOrder = Number(displayOrder);
    await subj.save();
    invalidateSubjectCache(subj.program);
    if (typeof invalidateGameConfigCache === 'function') invalidateGameConfigCache();
    await logGameAudit(req.user, {
      action: 'admin_subject_updated',
      targetType: 'GameSubject',
      targetId: subj._id,
      program: subj.program,
      summary: `Updated subject "${subj.name}" (active=${subj.isActive}, initialLevels=${subj.initialLevels ?? 'default'})`,
    });
    res.json({ success: true, subject: subj });
  } catch (err) {
    next(err);
  }
});

// POST /admin/subjects/auto-assign-questions → Conservatively assign unambiguous single-subject legacy questions
router.post('/admin/subjects/auto-assign-questions', restrictTo('admin', 'superadmin', 'faculty'), async (req, res, next) => {
  try {
    const { programId } = req.body || {};
    if (!programId || !mongoose.Types.ObjectId.isValid(programId)) {
      return res.status(400).json({ success: false, message: 'Valid programId is required' });
    }
    if (!(await canStaffManageProgram(req.user, programId))) {
      return res.status(403).json({ success: false, message: 'No permission for this course' });
    }
    const result = await autoAssignQuestionsToSubjects(programId, req.user._id);
    await logGameAudit(req.user, {
      action: 'subjects_auto_assigned',
      targetType: 'GameSubject',
      program: programId,
      summary: `Auto-assigned ${result.assigned}/${result.scanned} unassigned questions (multi-match skipped: ${result.skippedMultiMatch})`,
      metadata: result,
    });
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
});

// GET /staff/questions → List questions with moderation, source tracing, subject, and duplicate filters
router.get('/staff/questions', async (req, res, next) => {
  try {
    const { programId, subjectId, status, sourceType, gameType, level, topic, search, page = 1, limit = 30 } = req.query;
    const filter = {};

    if (programId && mongoose.Types.ObjectId.isValid(programId)) {
      if (!(await canStaffManageProgram(req.user, programId))) {
        return res.status(403).json({ success: false, message: 'No permission for this course' });
      }
      filter.program = programId;
    } else if (!isAdminUser(req.user)) {
      const allowedPrograms = await getUserAccessiblePrograms(req.user);
      filter.program = { $in: allowedPrograms.map((p) => p._id) };
    }
    if (subjectId && subjectId !== 'all') {
      if (isGeneralSubjectId(subjectId)) filter.subjectRef = { $in: [null] };
      else if (mongoose.Types.ObjectId.isValid(subjectId)) filter.subjectRef = new mongoose.Types.ObjectId(subjectId);
    }

    if (status && status !== 'all') filter.status = status;
    if (sourceType && sourceType !== 'all') filter['source.type'] = sourceType;
    if (gameType && validateGameType(gameType)) filter.allowedGames = gameType;
    if (level && Number(level) >= 1) filter.suggestedLevel = Number(level);
    if (topic && String(topic).trim()) {
      filter.topic = new RegExp(String(topic).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    }
    if (search && String(search).trim()) {
      const re = new RegExp(String(search).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ questionText: re }, { topic: re }, { 'source.documentTitle': re }];
    }

    const pg = Math.max(1, parseInt(page, 10) || 1);
    const lim = Math.min(100, Math.max(1, parseInt(limit, 10) || 30));

    const [questions, total, statusCounts] = await Promise.all([
      GameQuestion.find(filter).sort({ createdAt: -1 }).skip((pg - 1) * lim).limit(lim).lean(),
      GameQuestion.countDocuments(filter),
      GameQuestion.aggregate([
        ...(filter.program ? [{ $match: { program: new mongoose.Types.ObjectId(filter.program) } }] : []),
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
    ]);

    res.json({
      success: true,
      questions,
      statusSummary: statusCounts.reduce((acc, s) => { acc[s._id] = s.count; return acc; }, {}),
      pagination: { page: pg, limit: lim, total, pages: Math.ceil(total / lim) },
    });
  } catch (err) {
    next(err);
  }
});

// POST /staff/questions → Staff/Admin directly creates verified question in Question Bank
router.post('/staff/questions', async (req, res, next) => {
  try {
    const { programId, subjectId, status } = req.body || {};
    if (!programId || !mongoose.Types.ObjectId.isValid(programId)) {
      return res.status(400).json({ success: false, message: 'Valid programId is required' });
    }
    if (!(await canStaffManageProgram(req.user, programId))) {
      return res.status(403).json({ success: false, message: 'No permission for this course' });
    }
    const program = await Program.findById(programId).lean();
    if (!program) return res.status(404).json({ success: false, message: 'Course not found' });

    let subjDoc = null;
    if (!isGeneralSubjectId(subjectId) && mongoose.Types.ObjectId.isValid(subjectId)) {
      subjDoc = await GameSubject.findOne({ _id: subjectId, program: program._id }).lean();
    }

    const validated = validateAndFormatQuestionBody(req.body);
    if (validated.error) return res.status(400).json({ success: false, message: validated.error });

    const hash = GameQuestion.computeContentHash(programId, validated.data.questionText);
    const dup = await GameQuestion.findOne({ contentHash: hash }).select('_id').lean();
    if (dup) return res.status(409).json({ success: false, message: 'Duplicate question detected in this course.' });

    const targetStatus = ['draft', 'pending_review', 'approved', 'published'].includes(status) ? status : 'published';
    const doc = await GameQuestion.create({
      program: program._id,
      courseName: program.title,
      ...validated.data,
      subjectRef: subjDoc ? subjDoc._id : null,
      subject: subjDoc ? subjDoc.name : validated.data.subject,
      source: {
        type: isAdminUser(req.user) ? 'admin' : 'staff',
        referenceNote: String(req.body.referenceNote || '').trim(),
      },
      status: targetStatus,
      createdBy: req.user._id,
      creatorSnapshot: getCreatorSnapshot(req.user),
      contentHash: hash,
    });

    await logGameAudit(req.user, {
      action: 'staff_question_created',
      targetType: 'GameQuestion',
      targetId: doc._id,
      program: program._id,
      levelNumber: doc.suggestedLevel,
      summary: `Created bank question (${doc.status}) for ${program.title}`,
    });

    res.status(201).json({ success: true, question: doc });
  } catch (err) {
    next(err);
  }
});

// PUT /staff/questions/:id → Edit question + append immutable version snapshot
router.put('/staff/questions/:id', async (req, res, next) => {
  try {
    const q = await GameQuestion.findById(req.params.id);
    if (!q) return res.status(404).json({ success: false, message: 'Question not found' });
    if (!(await canStaffManageProgram(req.user, q.program))) {
      return res.status(403).json({ success: false, message: 'No permission for this course' });
    }

    // Snapshot previous state before mutating
    q.versions.push({
      version: q.version || 1,
      questionText: q.questionText,
      options: q.options.map((o) => ({ optionId: o.optionId, text: o.text, isCorrect: o.isCorrect })),
      explanation: q.explanation,
      editedBy: req.user._id,
      editedByName: req.user.fullName || req.user.email,
      editedAt: new Date(),
      note: String(req.body.editNote || 'Edited by reviewer').trim(),
    });

    const merged = {
      questionText: req.body.questionText ?? q.questionText,
      options: req.body.options ?? q.options.map((o) => o.text),
      correctOptionIndex: req.body.correctOptionIndex !== undefined
        ? req.body.correctOptionIndex
        : Math.max(0, q.options.findIndex((o) => o.isCorrect)),
      explanation: req.body.explanation ?? q.explanation,
      topic: req.body.topic ?? q.topic,
      subject: req.body.subject ?? q.subject,
      suggestedLevel: req.body.suggestedLevel ?? q.suggestedLevel,
      allowedGames: req.body.allowedGames ?? q.allowedGames,
      language: req.body.language ?? q.language,
    };

    const validated = validateAndFormatQuestionBody(merged);
    if (validated.error) return res.status(400).json({ success: false, message: validated.error });

    if (req.body.subjectId !== undefined) {
      if (isGeneralSubjectId(req.body.subjectId)) {
        q.subjectRef = null;
        q.subject = '';
      } else if (mongoose.Types.ObjectId.isValid(req.body.subjectId)) {
        const sDoc = await GameSubject.findOne({ _id: req.body.subjectId, program: q.program }).lean();
        if (sDoc) {
          q.subjectRef = sDoc._id;
          q.subject = sDoc.name;
        }
      }
    }
    q.questionText = validated.data.questionText;
    q.options = validated.data.options;
    q.explanation = validated.data.explanation;
    q.topic = validated.data.topic;
    if (req.body.subjectId === undefined) q.subject = validated.data.subject;
    q.suggestedLevel = validated.data.suggestedLevel;
    q.difficulty = validated.data.difficulty;
    q.allowedGames = validated.data.allowedGames;
    q.language = validated.data.language;
    q.version = (q.version || 1) + 1;
    if (q.source) q.source.needsVerification = false;
    await q.save();

    await logGameAudit(req.user, {
      action: 'question_edited',
      targetType: 'GameQuestion',
      targetId: q._id,
      program: q.program,
      levelNumber: q.suggestedLevel,
      summary: `Edited question v${q.version}`,
    });

    res.json({ success: true, question: q });
  } catch (err) {
    next(err);
  }
});

// POST /staff/questions/:id/review → Approve, publish, reject, request revision, or archive
router.post('/staff/questions/:id/review', async (req, res, next) => {
  try {
    const { decision, note = '', suggestedLevel, allowedGames } = req.body || {};
    const q = await GameQuestion.findById(req.params.id);
    if (!q) return res.status(404).json({ success: false, message: 'Question not found' });
    if (!(await canStaffManageProgram(req.user, q.program))) {
      return res.status(403).json({ success: false, message: 'No permission for this course' });
    }

    // Question creators cannot self-approve their own submission unless superadmin override
    if (['approve', 'publish'].includes(decision) && String(q.createdBy) === String(req.user._id) && !isAdminUser(req.user)) {
      return res.status(403).json({ success: false, message: 'Question owners cannot approve their own question.' });
    }

    const decisionToStatus = {
      approve: 'published',
      publish: 'published',
      approve_only: 'approved',
      reject: 'rejected',
      request_changes: 'draft',
      hide: 'archived',
    };
    const nextStatus = decisionToStatus[decision];
    if (!nextStatus) {
      return res.status(400).json({ success: false, message: 'Invalid review decision' });
    }

    const cfg = await getOrCreateGameConfig();
    q.status = nextStatus;
    if (suggestedLevel && Number(suggestedLevel) >= 1) {
      q.suggestedLevel = Number(suggestedLevel);
      q.difficulty = GameQuestion.difficultyForLevel(q.suggestedLevel);
    }
    if (Array.isArray(allowedGames) && allowedGames.length > 0) {
      q.allowedGames = allowedGames.filter((g) => GameQuestion.GAME_TYPES.includes(g));
    } else if (
      ['approve', 'publish'].includes(decision) &&
      q.source?.type === 'student_community' &&
      cfg?.defaults?.allowCrossGameReuse !== false
    ) {
      q.allowedGames = ['fruit_cutter', 'scoped_shooting', 'community'];
    }
    if (q.source && ['approve', 'publish'].includes(decision)) {
      q.source.needsVerification = false;
    }
    q.moderation = {
      reviewedBy: req.user._id,
      reviewerName: req.user.fullName || req.user.email,
      reviewedAt: new Date(),
      note: String(note || '').trim(),
    };
    await q.save();

    // Recalculate affected level readiness dynamically (never modifies other students' level progress!)
    const levelPoolCount = await GameQuestion.countDocuments({
      program: q.program,
      suggestedLevel: q.suggestedLevel,
      status: { $in: ['approved', 'published'] },
    });
    const eff = getEffectiveSettings(cfg, q.program);

    await logGameAudit(req.user, {
      action: `question_${decision}`,
      targetType: 'GameQuestion',
      targetId: q._id,
      program: q.program,
      levelNumber: q.suggestedLevel,
      summary: `Moderation ${decision} -> ${nextStatus} (pool Lvl ${q.suggestedLevel}: ${levelPoolCount}/${eff.questionsPerLevel})`,
      metadata: { note, allowedGames: q.allowedGames },
    });

    res.json({
      success: true,
      question: q,
      levelReadiness: {
        programId: q.program,
        levelNumber: q.suggestedLevel,
        availableQuestionCount: levelPoolCount,
        questionsRequired: eff.questionsPerLevel,
        isContentReady: levelPoolCount >= eff.questionsPerLevel,
      },
    });
  } catch (err) {
    next(err);
  }
});

// POST /staff/questions/bulk-review → Bulk approve/publish/reject/map level & games
router.post('/staff/questions/bulk-review', async (req, res, next) => {
  try {
    const { questionIds, decision, suggestedLevel, allowedGames, subjectId } = req.body || {};
    if (!Array.isArray(questionIds) || questionIds.length === 0) {
      return res.status(400).json({ success: false, message: 'Select at least one question' });
    }
    const statusMap = { approve: 'published', publish: 'published', reject: 'rejected', hide: 'archived' };
    const nextStatus = statusMap[decision];
    if (!nextStatus) return res.status(400).json({ success: false, message: 'Invalid bulk decision' });

    const validIds = questionIds.filter((id) => mongoose.Types.ObjectId.isValid(id));
    const filter = { _id: { $in: validIds } };
    if (!isAdminUser(req.user)) {
      const allowedPrograms = await getUserAccessiblePrograms(req.user);
      filter.program = { $in: allowedPrograms.map((p) => p._id) };
      if (['approve', 'publish'].includes(decision)) {
        filter.createdBy = { $ne: req.user._id }; // Prevent self-approval by non-admins
      }
    }

    const updateSet = {
      status: nextStatus,
      'moderation.reviewedBy': req.user._id,
      'moderation.reviewerName': req.user.fullName || req.user.email,
      'moderation.reviewedAt': new Date(),
    };
    if (['approve', 'publish'].includes(decision)) {
      updateSet['source.needsVerification'] = false;
    }
    if (suggestedLevel && Number(suggestedLevel) >= 1) {
      updateSet.suggestedLevel = Number(suggestedLevel);
      updateSet.difficulty = GameQuestion.difficultyForLevel(Number(suggestedLevel));
    }
    if (Array.isArray(allowedGames) && allowedGames.length > 0) {
      updateSet.allowedGames = allowedGames.filter((g) => GameQuestion.GAME_TYPES.includes(g));
    }
    if (subjectId !== undefined && subjectId !== '') {
      if (isGeneralSubjectId(subjectId)) {
        updateSet.subjectRef = null;
        updateSet.subject = '';
      } else if (mongoose.Types.ObjectId.isValid(subjectId)) {
        const sDoc = await GameSubject.findById(subjectId).lean();
        if (sDoc) {
          updateSet.subjectRef = sDoc._id;
          updateSet.subject = sDoc.name;
        }
      }
    }

    const cfg = await getOrCreateGameConfig();
    const result = await GameQuestion.updateMany(filter, { $set: updateSet });
    if (
      ['approve', 'publish'].includes(decision) &&
      (!Array.isArray(allowedGames) || allowedGames.length === 0) &&
      cfg?.defaults?.allowCrossGameReuse !== false
    ) {
      await GameQuestion.updateMany(
        { ...filter, 'source.type': 'student_community' },
        { $set: { allowedGames: ['fruit_cutter', 'scoped_shooting', 'community'] } }
      );
    }
    const modified = result.modifiedCount ?? result.nModified ?? 0;
    await logGameAudit(req.user, {
      action: `bulk_question_${decision}`,
      targetType: 'GameQuestion',
      summary: `Bulk ${decision} applied to ${modified} questions`,
      metadata: { count: modified, suggestedLevel, allowedGames },
    });

    res.json({ success: true, modifiedCount: modified });
  } catch (err) {
    next(err);
  }
});

// GET /staff/questions/duplicates → Detect duplicate or near-duplicate questions in Question Bank
router.get('/staff/questions/duplicates', async (req, res, next) => {
  try {
    const { programId } = req.query;
    const match = { status: { $ne: 'archived' } };
    if (programId && mongoose.Types.ObjectId.isValid(programId)) {
      if (!(await canStaffManageProgram(req.user, programId))) {
        return res.status(403).json({ success: false, message: 'No permission for this course' });
      }
      match.program = new mongoose.Types.ObjectId(programId);
    }
    const questions = await GameQuestion.find(match)
      .select('program courseName questionText topic suggestedLevel status contentHash source createdAt creatorSnapshot')
      .sort({ createdAt: -1 })
      .limit(1000)
      .lean();

    const byNorm = new Map();
    questions.forEach((q) => {
      const norm = String(q.questionText || '')
        .normalize('NFKC')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();
      if (!norm) return;
      const key = `${q.program}:${norm}`;
      if (!byNorm.has(key)) byNorm.set(key, []);
      byNorm.get(key).push(q);
    });

    const duplicateGroups = Array.from(byNorm.values()).filter((g) => g.length > 1);
    res.json({ success: true, duplicateGroups, totalGroups: duplicateGroups.length });
  } catch (err) {
    next(err);
  }
});

// GET /staff/questions/export → Export filtered question bank to CSV (with UTF-8 BOM for Tamil support)
router.get('/staff/questions/export', async (req, res, next) => {
  try {
    const { programId, status } = req.query;
    const filter = {};
    if (programId && mongoose.Types.ObjectId.isValid(programId)) {
      if (!(await canStaffManageProgram(req.user, programId))) {
        return res.status(403).json({ success: false, message: 'No permission for this course' });
      }
      filter.program = programId;
    } else if (!isAdminUser(req.user)) {
      const allowedPrograms = await getUserAccessiblePrograms(req.user);
      filter.program = { $in: allowedPrograms.map((p) => p._id) };
    }
    if (status && status !== 'all') filter.status = status;

    const questions = await GameQuestion.find(filter).sort({ suggestedLevel: 1, createdAt: -1 }).limit(3000).lean();
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="axon-game-question-bank.csv"');

    const lines = ['ID,Course,Level,Difficulty,Topic,Language,Status,Question,Option A,Option B,Option C,Option D,Correct Option,Explanation,Source Type,Source Document,Source Page,Uploaded By'];
    questions.forEach((q) => {
      const opts = q.options || [];
      const correctIdx = opts.findIndex((o) => o.isCorrect);
      const correctLabel = ['A', 'B', 'C', 'D'][correctIdx] || '';
      lines.push([
        escapeCsvCell(q._id),
        escapeCsvCell(q.courseName),
        escapeCsvCell(q.suggestedLevel),
        escapeCsvCell(q.difficulty),
        escapeCsvCell(q.topic),
        escapeCsvCell(q.language),
        escapeCsvCell(q.status),
        escapeCsvCell(q.questionText),
        escapeCsvCell(opts[0]?.text || ''),
        escapeCsvCell(opts[1]?.text || ''),
        escapeCsvCell(opts[2]?.text || ''),
        escapeCsvCell(opts[3]?.text || ''),
        escapeCsvCell(correctLabel),
        escapeCsvCell(q.explanation || ''),
        escapeCsvCell(q.source?.type || ''),
        escapeCsvCell(q.source?.documentTitle || ''),
        escapeCsvCell(q.source?.pageNumber || ''),
        escapeCsvCell(q.creatorSnapshot?.name ? `${q.creatorSnapshot.name} (${q.creatorSnapshot.loginId})` : ''),
      ].join(','));
    });

    res.send('\uFEFF' + lines.join('\n'));
  } catch (err) {
    next(err);
  }
});

// POST /staff/documents/generate-from-pdf → Trigger AI generation from uploaded PDF OR existing Classroom PDF
router.post('/staff/documents/generate-from-pdf', aiGenLimiter, pdfUpload.single('file'), async (req, res, next) => {
  try {
    const { programId, classroomId, announcementId, documentTitle, documentUrl, cloudflareKey, targetLevelStart = 1, sync = false } = req.body || {};
    if (!programId || !mongoose.Types.ObjectId.isValid(programId)) {
      return res.status(400).json({ success: false, message: 'Valid programId is required' });
    }
    if (!(await canStaffManageProgram(req.user, programId))) {
      return res.status(403).json({ success: false, message: 'No permission for this course' });
    }
    if (!req.file && !cloudflareKey && !documentUrl) {
      return res.status(400).json({ success: false, message: 'Provide a PDF file or select a classroom PDF document' });
    }
    if (req.file && !isValidPdfBuffer(req.file.buffer)) {
      return res.status(400).json({ success: false, message: 'Invalid PDF file format' });
    }

    let parsedTargetGames = ['fruit_cutter', 'scoped_shooting', 'community'];
    if (req.body.targetGames) {
      try {
        const gArr = typeof req.body.targetGames === 'string' ? JSON.parse(req.body.targetGames) : req.body.targetGames;
        if (Array.isArray(gArr) && gArr.length > 0) {
          parsedTargetGames = gArr.filter((g) => GameQuestion.GAME_TYPES.includes(g));
        }
      } catch (_) {}
    }

    const job = await GamePdfExtraction.create({
      sourceType: req.file ? 'uploaded_pdf' : 'classroom_announcement',
      program: programId,
      classroom: classroomId && mongoose.Types.ObjectId.isValid(classroomId) ? classroomId : null,
      announcementId: announcementId && mongoose.Types.ObjectId.isValid(announcementId) ? announcementId : null,
      documentTitle: String(documentTitle || req.file?.originalname || 'Course Document.pdf').trim(),
      documentUrl: String(documentUrl || ''),
      cloudflareKey: String(cloudflareKey || ''),
      targetGames: parsedTargetGames,
      targetLevelStart: Math.max(1, Number(targetLevelStart) || 1),
      status: 'queued',
      startedBy: req.user._id,
    });

    await logGameAudit(req.user, {
      action: 'ai_generation_started',
      targetType: 'GamePdfExtraction',
      targetId: job._id,
      program: programId,
      summary: `Queued AI MCQ generation for "${job.documentTitle}"`,
    });

    if (sync === true || sync === 'true') {
      const doneJob = await executePdfExtractionJob(job._id, { buffer: req.file?.buffer });
      return res.status(201).json({ success: true, job: doneJob });
    }

    const uploadedBuf = req.file?.buffer;
    setImmediate(() => {
      executePdfExtractionJob(job._id, { buffer: uploadedBuf }).catch((err) => {
        console.error('[AI Job Background Failure]', job._id, err.message);
      });
    });

    res.status(202).json({
      success: true,
      message: 'PDF extraction & AI generation started in background.',
      job,
    });
  } catch (err) {
    next(err);
  }
});

// GET /staff/generation-jobs → View recent AI/PDF extraction jobs
router.get('/staff/generation-jobs', async (req, res, next) => {
  try {
    const { programId } = req.query;
    const filter = {};
    if (programId && mongoose.Types.ObjectId.isValid(programId)) filter.program = programId;
    const jobs = await GamePdfExtraction.find(filter)
      .select('-pages.text -chunks.text')
      .populate('program', 'title')
      .populate('startedBy', 'fullName userId')
      .sort({ createdAt: -1 })
      .limit(30)
      .lean();
    res.json({ success: true, jobs });
  } catch (err) {
    next(err);
  }
});

// GET /staff/generation-jobs/:id → Inspect job details & generated questions
router.get('/staff/generation-jobs/:id', async (req, res, next) => {
  try {
    const job = await GamePdfExtraction.findById(req.params.id).populate('program', 'title').lean();
    if (!job) return res.status(404).json({ success: false, message: 'Job not found' });
    const questions = await GameQuestion.find({ aiJobId: job._id }).lean();
    res.json({ success: true, job, questions });
  } catch (err) {
    next(err);
  }
});

// POST /staff/generation-jobs/:id/retry → Retry failed PDF extraction job
router.post('/staff/generation-jobs/:id/retry', aiGenLimiter, async (req, res, next) => {
  try {
    const job = await GamePdfExtraction.findById(req.params.id);
    if (!job) return res.status(404).json({ success: false, message: 'Job not found' });
    if (!job.cloudflareKey && !job.documentUrl) {
      return res.status(400).json({ success: false, message: 'Uploaded PDF buffer cannot be re-run without stored source key. Re-upload the PDF.' });
    }
    job.status = 'queued';
    job.error = '';
    await job.save();
    setImmediate(() => {
      executePdfExtractionJob(job._id).catch(() => {});
    });
    res.json({ success: true, message: 'Job re-queued', job });
  } catch (err) {
    next(err);
  }
});

// POST /staff/import-quiz → Import existing verified MCQs from a Classroom Quiz into the Game Question Bank
router.post('/staff/import-quiz', async (req, res, next) => {
  try {
    const { quizId, programId, subjectId, classroomId, targetLevel = 1, distributeAcrossLevels = true, allowedGames, autoApproveIfClean = false } = req.body || {};
    if (!quizId || !mongoose.Types.ObjectId.isValid(quizId) || !programId || !mongoose.Types.ObjectId.isValid(programId)) {
      return res.status(400).json({ success: false, message: 'Valid quizId and programId are required' });
    }
    if (!(await canStaffManageProgram(req.user, programId))) {
      return res.status(403).json({ success: false, message: 'No permission for this course' });
    }
    let subjDoc = null;
    if (!isGeneralSubjectId(subjectId) && mongoose.Types.ObjectId.isValid(subjectId)) {
      subjDoc = await GameSubject.findOne({ _id: subjectId, program: programId }).lean();
    }

    const summary = await importExistingQuizQuestions({
      quizId,
      programId,
      subjectId: subjDoc ? String(subjDoc._id) : null,
      subjectName: subjDoc ? subjDoc.name : '',
      classroomId,
      targetLevel: Number(targetLevel) || 1,
      distributeAcrossLevels: Boolean(distributeAcrossLevels),
      allowedGames: Array.isArray(allowedGames) && allowedGames.length > 0 ? allowedGames : ['fruit_cutter', 'scoped_shooting', 'community'],
      autoApproveIfClean: Boolean(autoApproveIfClean && isAdminUser(req.user)),
      user: req.user,
    });

    res.json({
      success: true,
      message: `Imported ${summary.imported} questions (${summary.flaggedForReview} awaiting explanation check, ${summary.skippedDuplicate} duplicates skipped).`,
      ...summary,
    });
  } catch (err) {
    next(err);
  }
});

// GET /staff/reports → View community question reports (faculty scoped to assigned courses)
router.get('/staff/reports', async (req, res, next) => {
  try {
    const { status = 'open' } = req.query;
    const filter = status === 'all' ? {} : { status };
    if (!isAdminUser(req.user)) {
      const allowedPrograms = await getUserAccessiblePrograms(req.user);
      const allowedQIds = await GameQuestion.find({ program: { $in: allowedPrograms.map((p) => p._id) } }).select('_id').lean();
      filter.question = { $in: allowedQIds.map((q) => q._id) };
    }
    const reports = await GameReport.find(filter)
      .populate('question')
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    res.json({ success: true, reports });
  } catch (err) {
    next(err);
  }
});

// POST /staff/reports/:reportId/resolve → Hide/Archive or Dismiss report
router.post('/staff/reports/:reportId/resolve', async (req, res, next) => {
  try {
    const { action = 'dismiss', note = '' } = req.body || {};
    const report = await GameReport.findById(req.params.reportId);
    if (!report) return res.status(404).json({ success: false, message: 'Report not found' });
    if (!isAdminUser(req.user)) {
      const reportedQ = await GameQuestion.findById(report.question).select('program').lean();
      if (!reportedQ || !(await canStaffManageProgram(req.user, reportedQ.program))) {
        return res.status(403).json({ success: false, message: 'No permission to moderate reports for this course.' });
      }
    }

    const resolutionMap = {
      hide_question: 'resolved_hidden',
      edit_resolved: 'resolved_edited',
      dismiss: 'dismissed',
    };
    const nextStatus = resolutionMap[action];
    if (!nextStatus) return res.status(400).json({ success: false, message: 'Invalid report resolution action' });

    report.status = nextStatus;
    report.resolvedBy = req.user._id;
    report.resolverName = req.user.fullName || req.user.email;
    report.resolutionNote = String(note || '').trim();
    report.resolvedAt = new Date();
    await report.save();

    if (action === 'hide_question') {
      await GameQuestion.updateOne(
        { _id: report.question },
        {
          $set: { status: 'archived', 'moderation.note': note || 'Hidden following moderation report' },
          $inc: { 'stats.openReportCount': -1 },
        }
      );
    } else {
      await GameQuestion.updateOne({ _id: report.question }, { $inc: { 'stats.openReportCount': -1 } });
    }

    await logGameAudit(req.user, {
      action: `report_${action}`,
      targetType: 'GameReport',
      targetId: report._id,
      summary: `Resolved report (${action})`,
    });

    res.json({ success: true, report });
  } catch (err) {
    next(err);
  }
});

// ─── ADMIN GAME MANAGEMENT, UNLIMITED LEVELS (51+), SETTINGS & ANALYTICS ─────

// GET /admin/levels → Full content readiness matrix scoped to (programId, subjectId, gameType)
router.get('/admin/levels', restrictTo('admin', 'superadmin', 'faculty'), async (req, res, next) => {
  try {
    const { programId, subjectId = null, gameType = 'fruit_cutter' } = req.query;
    if (!programId || !mongoose.Types.ObjectId.isValid(programId) || !validateGameType(gameType)) {
      return res.status(400).json({ success: false, message: 'Valid programId and gameType are required' });
    }
    if (!(await canStaffManageProgram(req.user, programId))) {
      return res.status(403).json({ success: false, message: 'No permission for this course' });
    }
    const levels = await buildLevelsMap({ user: req.user, programId, subjectId, gameType });
    res.json({ success: true, levels });
  } catch (err) {
    next(err);
  }
});

// POST /admin/levels → Dynamically create Level 51, 52, ... 100+ scoped to (programId, subjectId, gameType)
router.post('/admin/levels', restrictTo('admin', 'superadmin'), async (req, res, next) => {
  try {
    const { programId, subjectId = null, gameType, levelNumber, title, description, topicFilter, duplicateFromLevelNumber, configOverrides } = req.body || {};
    if (!programId || !mongoose.Types.ObjectId.isValid(programId) || !validateGameType(gameType)) {
      return res.status(400).json({ success: false, message: 'Valid programId and gameType are required' });
    }
    const subjStorage = normalizeSubjectRefStorage(subjectId);
    const subjQuery = buildSubjectRefQuery(subjectId);
    const cfg = await getOrCreateGameConfig();
    await ensureDefaultLevelsSeeded(programId, gameType, req.user._id, subjStorage);

    let nextNum = Number(levelNumber);
    if (!nextNum || nextNum < 1) {
      const highest = await GameLevel.findOne({ program: programId, subjectRef: subjQuery, gameType }).sort({ levelNumber: -1 }).lean();
      nextNum = (highest?.levelNumber || Number(cfg?.defaults?.defaultInitialLevels || 50)) + 1;
    }

    const exists = await GameLevel.findOne({ program: programId, subjectRef: subjQuery, gameType, levelNumber: nextNum }).lean();
    if (exists) {
      return res.status(409).json({ success: false, message: `Level ${nextNum} already exists for this subject & game.` });
    }

    let sourceDoc = null;
    if (duplicateFromLevelNumber) {
      sourceDoc = await GameLevel.findOne({
        program: programId,
        subjectRef: subjQuery,
        gameType,
        levelNumber: Number(duplicateFromLevelNumber),
      }).lean();
    }

    const tierMeta = GameLevel.getDefaultTierMeta(nextNum);
    const created = await GameLevel.create({
      program: programId,
      subjectRef: subjStorage,
      gameType,
      levelNumber: nextNum,
      title: String(title || `Level ${nextNum}`).trim(),
      description: String(description || sourceDoc?.description || tierMeta.description).trim(),
      tierLabel: tierMeta.tierLabel,
      difficultyFocus: tierMeta.difficultyFocus,
      topicFilter: String(topicFilter || '').trim(),
      mappedQuestions: sourceDoc?.mappedQuestions || [],
      useCourseLevelPool: true,
      configOverrides: configOverrides || sourceDoc?.configOverrides || {},
      isActive: true,
      displayOrder: nextNum,
      createdBy: req.user._id,
    });

    await logGameAudit(req.user, {
      action: 'admin_level_created',
      targetType: 'GameLevel',
      targetId: created._id,
      program: programId,
      gameType,
      levelNumber: nextNum,
      summary: `Created dynamic Level ${nextNum} (${gameType})`,
    });

    res.status(201).json({ success: true, level: created });
  } catch (err) {
    next(err);
  }
});

// PUT /admin/levels/:levelId → Edit level config, active state, title, or question mappings
router.put('/admin/levels/:levelId', restrictTo('admin', 'superadmin', 'faculty'), async (req, res, next) => {
  try {
    const lvl = await GameLevel.findById(req.params.levelId);
    if (!lvl) return res.status(404).json({ success: false, message: 'Level not found' });
    if (!(await canStaffManageProgram(req.user, lvl.program))) {
      return res.status(403).json({ success: false, message: 'No permission for this course' });
    }

    const { title, description, isActive, displayOrder, configOverrides, mappedQuestionIds, useCourseLevelPool, topicFilter } = req.body || {};
    if (title !== undefined) lvl.title = String(title).trim();
    if (description !== undefined) lvl.description = String(description).trim();
    if (topicFilter !== undefined) lvl.topicFilter = String(topicFilter).trim();
    if (useCourseLevelPool !== undefined) lvl.useCourseLevelPool = Boolean(useCourseLevelPool);
    if (isAdminUser(req.user)) {
      if (isActive !== undefined) lvl.isActive = Boolean(isActive);
      if (displayOrder !== undefined) lvl.displayOrder = Number(displayOrder);
      if (configOverrides && typeof configOverrides === 'object') {
        lvl.configOverrides = { ...lvl.configOverrides, ...configOverrides };
      }
    }
    if (Array.isArray(mappedQuestionIds)) {
      lvl.mappedQuestions = mappedQuestionIds
        .filter((id) => mongoose.Types.ObjectId.isValid(id))
        .map((id, idx) => ({ question: id, order: idx + 1, weight: 1 }));
    }

    await lvl.save();
    await logGameAudit(req.user, {
      action: 'level_updated',
      targetType: 'GameLevel',
      targetId: lvl._id,
      program: lvl.program,
      gameType: lvl.gameType,
      levelNumber: lvl.levelNumber,
      summary: `Updated Level ${lvl.levelNumber} configuration`,
    });

    res.json({ success: true, level: lvl });
  } catch (err) {
    next(err);
  }
});

// POST /admin/levels/auto-map → Distribute approved unmapped questions cleanly within the selected (programId, subjectId, gameType)
router.post('/admin/levels/auto-map', restrictTo('admin', 'superadmin', 'faculty'), async (req, res, next) => {
  try {
    const { programId, subjectId = null, gameType = 'fruit_cutter' } = req.body || {};
    if (!programId || !mongoose.Types.ObjectId.isValid(programId) || !validateGameType(gameType)) {
      return res.status(400).json({ success: false, message: 'Valid programId and gameType are required' });
    }
    if (!(await canStaffManageProgram(req.user, programId))) {
      return res.status(403).json({ success: false, message: 'No permission for this course' });
    }
    const subjStorage = normalizeSubjectRefStorage(subjectId);
    const subjQuery = buildSubjectRefQuery(subjectId);

    await ensureDefaultLevelsSeeded(programId, gameType, req.user._id, subjStorage);
    const config = await getOrCreateGameConfig();
    const [levels, approvedQuestions] = await Promise.all([
      GameLevel.find({ program: programId, subjectRef: subjQuery, gameType, isActive: true }).sort({ levelNumber: 1 }),
      GameQuestion.find({
        program: programId,
        subjectRef: subjQuery,
        status: { $in: ['approved', 'published'] },
        allowedGames: gameType,
      }).sort({ suggestedLevel: 1, createdAt: 1 }).lean(),
    ]);

    const alreadyMappedIds = new Set();
    levels.forEach((lvl) => {
      (lvl.mappedQuestions || []).forEach((m) => {
        if (m.question) alreadyMappedIds.add(String(m.question));
      });
    });

    const freeQuestions = approvedQuestions.filter((q) => !alreadyMappedIds.has(String(q._id)));
    let cursor = 0;
    let mappedCount = 0;
    let updatedLevels = 0;

    for (const lvl of levels) {
      if (cursor >= freeQuestions.length) break;
      const eff = getEffectiveSettings(config, programId, lvl);
      const currentLen = (lvl.mappedQuestions || []).length;
      const needed = Math.max(0, eff.questionsPerLevel - currentLen);
      if (needed === 0) continue;

      const slice = freeQuestions.slice(cursor, cursor + needed);
      if (slice.length === 0) break;
      cursor += slice.length;

      slice.forEach((q, idx) => {
        lvl.mappedQuestions.push({ question: q._id, order: currentLen + idx + 1, weight: 1 });
        mappedCount += 1;
      });
      await lvl.save();
      updatedLevels += 1;
    }

    await logGameAudit(req.user, {
      action: 'levels_auto_mapped',
      targetType: 'GameLevel',
      program: programId,
      gameType,
      summary: `Distributed ${mappedCount} approved questions across ${updatedLevels} levels (${gameType})`,
    });

    res.json({
      success: true,
      mappedCount,
      updatedLevels,
      remainingUnmapped: Math.max(0, freeQuestions.length - cursor),
      message: `Mapped ${mappedCount} approved questions into ${updatedLevels} levels.`,
    });
  } catch (err) {
    next(err);
  }
});

// GET /admin/settings & PUT /admin/settings → Global & per-course configurable rules
router.get('/admin/settings', restrictTo('admin', 'superadmin', 'faculty'), async (req, res, next) => {
  try {
    const config = await getOrCreateGameConfig();
    res.json({ success: true, config });
  } catch (err) {
    next(err);
  }
});

router.put('/admin/settings', restrictTo('admin', 'superadmin'), async (req, res, next) => {
  try {
    const config = await getOrCreateGameConfig();
    const { defaults, games, courseOverrides } = req.body || {};

    if (defaults && typeof defaults === 'object') {
      const allowedKeys = [
        'defaultInitialLevels', 'questionsPerLevel', 'timePerQuestionSec', 'passMarkCount',
        'pointsPerCorrect', 'retryAllowed', 'progressionPolicy',
        'shuffleQuestions', 'shuffleOptions', 'allowCrossGameReuse',
        'aiAutoPublish', 'communityAutoPublishStaffAdmin', 'communityAutoPublishStudent',
        'communityOneAttemptPerQuestion', 'communityRestrictToEnrolled', 'leaderboardVisibility',
      ];
      allowedKeys.forEach((k) => {
        if (defaults[k] !== undefined) config.defaults[k] = defaults[k];
      });
    }

    if (Array.isArray(games)) {
      games.forEach((g) => {
        const target = config.games.find((existing) => existing.gameType === g.gameType);
        if (target) {
          if (g.title !== undefined) target.title = g.title;
          if (g.description !== undefined) target.description = g.description;
          if (g.enabled !== undefined) target.enabled = Boolean(g.enabled);
          if (g.displayOrder !== undefined) target.displayOrder = Number(g.displayOrder);
        }
      });
    }

    if (courseOverrides && typeof courseOverrides === 'object') {
      Object.entries(courseOverrides).forEach(([progId, ov]) => {
        if (mongoose.Types.ObjectId.isValid(progId) && ov) {
          config.courseOverrides.set(progId, ov);
        }
      });
    }

    config.updatedBy = req.user._id;
    await config.save();
    if (typeof invalidateGameConfigCache === 'function') invalidateGameConfigCache();

    await logGameAudit(req.user, {
      action: 'admin_settings_updated',
      targetType: 'GameConfig',
      targetId: config._id,
      summary: 'Updated global academy game rules and moderation settings',
    });

    res.json({ success: true, message: 'Game settings saved', config });
  } catch (err) {
    next(err);
  }
});

// GET /admin/analytics → Real database-backed analytics across games, courses, levels & students
router.get('/admin/analytics', restrictTo('admin', 'superadmin', 'faculty'), async (req, res, next) => {
  try {
    const { programId, subjectId, gameType, level, search, startDate, endDate, status } = req.query;

    const sessionFilter = {};
    if (programId && mongoose.Types.ObjectId.isValid(programId)) {
      sessionFilter.program = new mongoose.Types.ObjectId(programId);
    } else if (!isAdminUser(req.user)) {
      const allowedPrograms = await getUserAccessiblePrograms(req.user);
      sessionFilter.program = { $in: allowedPrograms.map((p) => p._id) };
    }
    if (subjectId && subjectId !== 'all') {
      if (isGeneralSubjectId(subjectId)) sessionFilter.subjectRef = { $in: [null] };
      else if (mongoose.Types.ObjectId.isValid(subjectId)) sessionFilter.subjectRef = new mongoose.Types.ObjectId(subjectId);
    }
    if (gameType && validateGameType(gameType)) sessionFilter.gameType = gameType;
    if (level && Number(level) >= 1) sessionFilter.levelNumber = Number(level);
    if (status && ['in_progress', 'completed', 'abandoned'].includes(status)) sessionFilter.status = status;
    if (startDate || endDate) {
      sessionFilter.startedAt = {};
      if (startDate) sessionFilter.startedAt.$gte = new Date(startDate);
      if (endDate) sessionFilter.startedAt.$lte = new Date(endDate);
    }

    const qBankFilter = sessionFilter.program ? { program: sessionFilter.program } : {};

    const [
      totalStudentsCount,
      allSessions,
      qBankCounts,
      programs,
      openReportsCount,
    ] = await Promise.all([
      User.countDocuments({ role: 'student', isActive: { $ne: false } }),
      GameSession.find(sessionFilter)
        .populate('student', 'fullName userId email')
        .populate('program', 'title')
        .sort({ startedAt: -1 })
        .limit(1000)
        .lean(),
      GameQuestion.aggregate([
        { $match: qBankFilter },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      Program.find().select('title').lean(),
      GameReport.countDocuments({ status: 'open' }),
    ]);

    const completedSessions = allSessions.filter((s) => s.status === 'completed');
    const uniquePlayerIds = new Set(allSessions.map((s) => String(s.student?._id || s.student)));

    let totalQuestionsAttempted = 0;
    let totalPointsEarned = 0;
    const perGameStats = {};
    GameQuestion.GAME_TYPES.forEach((gt) => {
      perGameStats[gt] = {
        gameType: gt,
        players: new Set(),
        sessions: 0,
        completed: 0,
        passedCount: 0,
        failedCount: 0,
        totalAccuracySum: 0,
        totalScoreSum: 0,
        totalTimeMs: 0,
        highestLevel: 0,
        levelCompletedCounts: {},
      };
    });

    const dailyMap = new Map();
    const courseActivityMap = new Map();
    const studentTableMap = new Map();

    completedSessions.forEach((s) => {
      const sc = s.score || {};
      totalQuestionsAttempted += sc.totalQuestions || 0;
      totalPointsEarned += sc.totalPoints || 0;

      const sId = String(s.student?._id || s.student || '');
      const progId = String(s.program?._id || s.program || '');
      const progTitle = s.program?.title || 'Course';

      const gStat = perGameStats[s.gameType];
      if (gStat) {
        gStat.completed += 1;
        gStat.players.add(sId);
        if (sc.passed) {
          gStat.passedCount += 1;
          gStat.highestLevel = Math.max(gStat.highestLevel, s.levelNumber);
          gStat.levelCompletedCounts[s.levelNumber] = (gStat.levelCompletedCounts[s.levelNumber] || 0) + 1;
        } else {
          gStat.failedCount += 1;
        }
        gStat.totalAccuracySum += sc.accuracyPercent || 0;
        gStat.totalScoreSum += sc.correctCount || 0;
        gStat.totalTimeMs += sc.totalTimeMs || 0;
      }

      const dayKey = new Date(s.completedAt || s.startedAt).toISOString().slice(0, 10);
      if (!dailyMap.has(dayKey)) dailyMap.set(dayKey, { date: dayKey, sessions: 0, passed: 0, avgAccuracySum: 0 });
      const d = dailyMap.get(dayKey);
      d.sessions += 1;
      if (sc.passed) d.passed += 1;
      d.avgAccuracySum += sc.accuracyPercent || 0;

      if (!courseActivityMap.has(progId)) {
        courseActivityMap.set(progId, { programId: progId, title: progTitle, sessions: 0, points: 0 });
      }
      const ca = courseActivityMap.get(progId);
      ca.sessions += 1;
      ca.points += sc.totalPoints || 0;

      const rowKey = `${sId}:${progId}:${s.subjectRef || 'general'}:${s.gameType}:${s.levelNumber}`;
      if (!studentTableMap.has(rowKey)) {
        studentTableMap.set(rowKey, {
          studentId: sId,
          studentName: s.student?.fullName || s.studentSnapshot?.name || 'Student',
          studentLoginId: s.student?.userId || s.studentSnapshot?.userId || '',
          course: progTitle,
          programId: progId,
          subjectRef: s.subjectRef ? String(s.subjectRef) : null,
          subjectName: s.subjectName || 'General Course Bank',
          gameType: s.gameType,
          levelNumber: s.levelNumber,
          gamesPlayed: 0,
          questionsAttempted: 0,
          correctAnswers: 0,
          incorrectAnswers: 0,
          bestScore: 0,
          accuracySum: 0,
          lastPlayed: s.completedAt || s.startedAt,
          passed: false,
        });
      }
      const row = studentTableMap.get(rowKey);
      row.gamesPlayed += 1;
      row.questionsAttempted += sc.totalQuestions || 0;
      row.correctAnswers += sc.correctCount || 0;
      row.incorrectAnswers += (sc.wrongCount || 0) + (sc.timeoutCount || 0);
      row.bestScore = Math.max(row.bestScore, sc.correctCount || 0);
      row.accuracySum += sc.accuracyPercent || 0;
      if (sc.passed) row.passed = true;
      if (new Date(s.completedAt || s.startedAt) > new Date(row.lastPlayed)) {
        row.lastPlayed = s.completedAt || s.startedAt;
      }
    });

    allSessions.forEach((s) => {
      const gStat = perGameStats[s.gameType];
      if (gStat) gStat.sessions += 1;
    });

    const gameAnalytics = Object.values(perGameStats).map((g) => {
      const topLvlEntry = Object.entries(g.levelCompletedCounts).sort((a, b) => b[1] - a[1])[0];
      return {
        gameType: g.gameType,
        uniqueStudents: g.players.size,
        totalSessions: g.sessions,
        completedSessions: g.completed,
        passedCount: g.passedCount,
        failedCount: g.failedCount,
        avgScore: g.completed > 0 ? Number((g.totalScoreSum / g.completed).toFixed(1)) : 0,
        avgAccuracy: g.completed > 0 ? Math.round(g.totalAccuracySum / g.completed) : 0,
        avgTimeSec: g.completed > 0 ? Math.round((g.totalTimeMs / g.completed) / 1000) : 0,
        highestCompletedLevel: g.highestLevel,
        mostCompletedLevel: topLvlEntry ? Number(topLvlEntry[0]) : null,
      };
    });

    const qStatusMap = qBankCounts.reduce((acc, s) => { acc[s._id] = s.count; return acc; }, {});
    let studentRows = Array.from(studentTableMap.values()).map((r) => ({
      ...r,
      accuracy: r.gamesPlayed > 0 ? Math.round(r.accuracySum / r.gamesPlayed) : 0,
      status: r.passed ? 'passed' : 'attempted',
    }));

    if (search && String(search).trim()) {
      const q = String(search).trim().toLowerCase();
      studentRows = studentRows.filter((r) =>
        r.studentName.toLowerCase().includes(q) ||
        r.studentLoginId.toLowerCase().includes(q) ||
        r.course.toLowerCase().includes(q) ||
        String(r.subjectName || '').toLowerCase().includes(q)
      );
    }

    const mostPlayedGame = [...gameAnalytics].sort((a, b) => b.totalSessions - a.totalSessions)[0]?.gameType || null;
    const courseBreakdown = Array.from(courseActivityMap.values()).sort((a, b) => b.sessions - a.sessions);
    const dailySeries = Array.from(dailyMap.values())
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-30)
      .map((d) => ({
        date: d.date,
        sessions: d.sessions,
        passed: d.passed,
        avgAccuracy: d.sessions > 0 ? Math.round(d.avgAccuracySum / d.sessions) : 0,
      }));

    res.json({
      success: true,
      overview: {
        totalRegisteredStudents: totalStudentsCount,
        totalActivePlayers: uniquePlayerIds.size,
        totalSessions: allSessions.length,
        totalCompletedSessions: completedSessions.length,
        totalQuestionsAttempted,
        totalPointsEarned,
        mostPlayedGame,
        pendingReviewQuestions: qStatusMap.pending_review || 0,
        approvedPublishedQuestions: (qStatusMap.approved || 0) + (qStatusMap.published || 0),
        rejectedQuestions: qStatusMap.rejected || 0,
        openReportsCount,
      },
      gameAnalytics,
      courseBreakdown,
      dailySeries,
      studentRows: studentRows.slice(0, 200),
      programs,
    });
  } catch (err) {
    next(err);
  }
});

// GET /admin/analytics/student/:studentId → Detailed individual student game history (faculty scoped to assigned courses)
router.get('/admin/analytics/student/:studentId', restrictTo('admin', 'superadmin', 'faculty'), async (req, res, next) => {
  try {
    const { studentId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(studentId)) {
      return res.status(400).json({ success: false, message: 'Invalid studentId' });
    }
    const scopeFilter = { student: studentId };
    if (!isAdminUser(req.user)) {
      const allowedPrograms = await getUserAccessiblePrograms(req.user);
      scopeFilter.program = { $in: allowedPrograms.map((p) => p._id) };
    }
    const [student, sessions, levelProgress] = await Promise.all([
      User.findById(studentId).select('fullName userId email role').lean(),
      GameSession.find(scopeFilter).populate('program', 'title').sort({ startedAt: -1 }).limit(50).lean(),
      GameLevelProgress.find(scopeFilter).populate('program', 'title').lean(),
    ]);
    if (!student) return res.status(404).json({ success: false, message: 'Student not found' });

    res.json({ success: true, student, sessions, levelProgress });
  } catch (err) {
    next(err);
  }
});

// GET /admin/analytics/export → Export real filtered CSV report (faculty scoped to assigned courses)
router.get('/admin/analytics/export', restrictTo('admin', 'superadmin', 'faculty'), async (req, res, next) => {
  try {
    const exportFilter = { status: 'completed' };
    if (!isAdminUser(req.user)) {
      const allowedPrograms = await getUserAccessiblePrograms(req.user);
      exportFilter.program = { $in: allowedPrograms.map((p) => p._id) };
    }
    const sessions = await GameSession.find(exportFilter)
      .populate('student', 'fullName userId')
      .populate('program', 'title')
      .sort({ completedAt: -1 })
      .limit(2000)
      .lean();

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="axon-game-analytics.csv"');

    const lines = ['Student Name,Student ID,Course,Game,Level,Correct,Total Questions,Accuracy %,Passed,Completed At'];
    sessions.forEach((s) => {
      const sc = s.score || {};
      lines.push([
        escapeCsvCell(s.student?.fullName || s.studentSnapshot?.name || 'Student'),
        escapeCsvCell(s.student?.userId || s.studentSnapshot?.userId || ''),
        escapeCsvCell(s.program?.title || 'Course'),
        escapeCsvCell(s.gameType),
        escapeCsvCell(s.levelNumber),
        escapeCsvCell(sc.correctCount || 0),
        escapeCsvCell(sc.totalQuestions || 0),
        escapeCsvCell(sc.accuracyPercent || 0),
        escapeCsvCell(sc.passed ? 'Yes' : 'No'),
        escapeCsvCell(s.completedAt ? new Date(s.completedAt).toISOString() : ''),
      ].join(','));
    });

    res.send('\uFEFF' + lines.join('\n'));
  } catch (err) {
    next(err);
  }
});

// GET /admin/audit-logs → Admin-only moderation & system audit log
router.get('/admin/audit-logs', restrictTo('admin', 'superadmin'), async (req, res, next) => {
  try {
    const logs = await GameAuditLog.find()
      .populate('program', 'title')
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    res.json({ success: true, logs });
  } catch (err) {
    next(err);
  }
});

// GET /:gameType/levels?programId=...&subjectId=... → Level map strictly scoped to (programId, subjectId, gameType)
// Kept after static /admin/* and /staff/* routes so literal prefixes never get shadowed by :gameType.
router.get('/:gameType/levels', async (req, res, next) => {
  try {
    const { gameType } = req.params;
    const { programId, subjectId = null } = req.query;
    if (!validateGameType(gameType)) {
      return res.status(400).json({ success: false, message: 'Invalid gameType' });
    }
    if (!programId || !mongoose.Types.ObjectId.isValid(programId)) {
      return res.status(400).json({ success: false, message: 'Valid programId is required' });
    }
    if (!isGeneralSubjectId(subjectId) && !mongoose.Types.ObjectId.isValid(subjectId)) {
      return res.status(400).json({ success: false, message: 'Invalid subjectId' });
    }
    if (!(await canUserAccessProgram(req.user, programId))) {
      return res.status(403).json({ success: false, message: 'You are not enrolled in this course' });
    }

    const levels = await buildLevelsMap({ user: req.user, programId, subjectId, gameType });
    res.json({ success: true, gameType, programId, subjectId: subjectId || 'general', totalLevels: levels.length, levels });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
