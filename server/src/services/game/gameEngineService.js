const mongoose = require('mongoose');
const crypto = require('crypto');
const GameConfig = require('../../models/game/GameConfig');
const GameLevel = require('../../models/game/GameLevel');
const GameQuestion = require('../../models/game/GameQuestion');
const GameSession = require('../../models/game/GameSession');
const GameLevelProgress = require('../../models/game/GameLevelProgress');
const GameSubject = require('../../models/game/GameSubject');
const Program = require('../../models/Program');
const { getCreatorSnapshot, isStaffUser, logGameAudit } = require('./gameAccess');
const {
  isGeneralSubjectId,
  buildSubjectRefQuery,
  normalizeSubjectRefStorage,
  ensureSubjectIndexesMigrated,
} = require('./subjectService');

function shuffleArray(items) {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// Fast in-memory caches (never store sensitive per-student records)
let _cachedGlobalConfig = null;
let _cachedGlobalConfigTs = 0;
const GLOBAL_CONFIG_TTL_MS = 30 * 1000;
const _seededLevelsCache = new Set();

function invalidateGameConfigCache() {
  _cachedGlobalConfig = null;
  _cachedGlobalConfigTs = 0;
  _seededLevelsCache.clear();
}

async function getOrCreateGameConfig() {
  if (_cachedGlobalConfig && Date.now() - _cachedGlobalConfigTs < GLOBAL_CONFIG_TTL_MS) {
    return _cachedGlobalConfig;
  }
  let cfg = await GameConfig.findOne({ key: 'global' });
  if (!cfg) {
    try {
      cfg = await GameConfig.create({ key: 'global', schemaVersion: 2 });
    } catch (err) {
      cfg = await GameConfig.findOne({ key: 'global' });
    }
  }
  // Safe non-destructive migration: upgrade any legacy v1 config (15 levels) to 50 levels automatically
  if (cfg && (cfg.schemaVersion || 1) < 2) {
    cfg.defaults = cfg.defaults || {};
    cfg.defaults.defaultInitialLevels = Math.max(50, Number(cfg.defaults.defaultInitialLevels || 50));
    cfg.schemaVersion = 2;
    await cfg.save().catch(() => {});
    _seededLevelsCache.clear();
  }
  _cachedGlobalConfig = cfg;
  _cachedGlobalConfigTs = Date.now();
  return cfg;
}

function getEffectiveSettings(configDoc, programId, levelDoc = null) {
  const d = configDoc?.defaults || {};
  const overrideMap = configDoc?.courseOverrides;
  const courseOverride = overrideMap && typeof overrideMap.get === 'function'
    ? overrideMap.get(String(programId))
    : (overrideMap ? overrideMap[String(programId)] : null);

  const lvlOverride = levelDoc?.configOverrides || {};

  const questionsPerLevel = Number(
    lvlOverride.questionsPerLevel ?? courseOverride?.questionsPerLevel ?? d.questionsPerLevel ?? 10
  );
  const timePerQuestionSec = Number(
    lvlOverride.timePerQuestionSec ?? courseOverride?.timePerQuestionSec ?? d.timePerQuestionSec ?? 30
  );
  const passMarkCount = Math.min(
    questionsPerLevel,
    Number(lvlOverride.passMarkCount ?? courseOverride?.passMarkCount ?? d.passMarkCount ?? 6)
  );

  return {
    questionsPerLevel: Math.max(1, questionsPerLevel),
    timePerQuestionSec: Math.max(0, timePerQuestionSec),
    passMarkCount: Math.max(1, passMarkCount),
    pointsPerCorrect: Math.max(1, Number(d.pointsPerCorrect ?? 1)),
    pointsWrongOrTimeout: 0,
    retryAllowed: lvlOverride.retryAllowed !== null && lvlOverride.retryAllowed !== undefined
      ? Boolean(lvlOverride.retryAllowed)
      : (d.retryAllowed !== undefined ? Boolean(d.retryAllowed) : true),
    progressionPolicy: d.progressionPolicy || 'best',
    shuffleQuestions: d.shuffleQuestions !== undefined ? Boolean(d.shuffleQuestions) : true,
    shuffleOptions: d.shuffleOptions !== undefined ? Boolean(d.shuffleOptions) : true,
    allowedGamesForCourse: Array.isArray(courseOverride?.allowedGames) && courseOverride.allowedGames.length > 0
      ? courseOverride.allowedGames
      : ['fruit_cutter', 'scoped_shooting', 'community'],
  };
}

/**
 * Ensures initial configured levels (1..50 by default, configurable) exist as database records for (gameType, programId).
 * Preserves existing Level 1-15 rows safely via $setOnInsert and appends Levels 16-50; Admin can add 51+ anytime.
 */
async function ensureDefaultLevelsSeeded(programId, gameType, actorId = null, subjectId = null) {
  if (!mongoose.Types.ObjectId.isValid(programId)) return;
  await ensureSubjectIndexesMigrated();
  const cfg = await getOrCreateGameConfig();
  const subjStorage = normalizeSubjectRefStorage(subjectId);
  const subjQuery = buildSubjectRefQuery(subjectId);
  let subjLevelsOverride = null;
  if (subjStorage) {
    const subjDoc = await GameSubject.findById(subjStorage).select('initialLevels').lean();
    if (subjDoc?.initialLevels) subjLevelsOverride = Number(subjDoc.initialLevels);
  }
  const initialCount = Math.max(1, Number(subjLevelsOverride ?? cfg?.defaults?.defaultInitialLevels ?? 50));
  const seedKey = `${String(programId)}:${subjStorage ? String(subjStorage) : 'general'}:${gameType}:${initialCount}`;
  if (_seededLevelsCache.has(seedKey)) return;

  const existingCount = await GameLevel.countDocuments({
    program: programId,
    subjectRef: subjQuery,
    gameType,
    levelNumber: { $lte: initialCount },
  });
  if (existingCount >= initialCount) {
    _seededLevelsCache.add(seedKey);
    return;
  }

  const ops = [];
  for (let lvl = 1; lvl <= initialCount; lvl++) {
    const meta = GameLevel.getDefaultTierMeta(lvl);
    ops.push({
      updateOne: {
        filter: { program: programId, subjectRef: subjStorage, gameType, levelNumber: lvl },
        update: {
          $setOnInsert: {
            program: programId,
            subjectRef: subjStorage,
            gameType,
            levelNumber: lvl,
            title: `Level ${lvl}`,
            description: meta.description,
            tierLabel: meta.tierLabel,
            difficultyFocus: meta.difficultyFocus,
            mappedQuestions: [],
            useCourseLevelPool: true,
            isActive: true,
            displayOrder: lvl,
            createdBy: actorId || null,
          },
        },
        upsert: true,
      },
    });
  }

  try {
    await GameLevel.bulkWrite(ops, { ordered: false });
    _seededLevelsCache.add(seedKey);
  } catch (err) {
    // Ignore benign concurrent duplicate insert races
    if (err.code !== 11000) {
      console.warn('[ensureDefaultLevelsSeeded]', err.message);
    }
  }
}

/**
 * Returns approved/published eligible questions strictly scoped to (programId, subjectId, gameType, level).
 * Never mixes questions from different subjects and never fabricates data.
 */
async function resolveLevelQuestionPool(programId, gameType, levelDoc, subjectId = null) {
  const effectiveSubj = subjectId !== undefined && subjectId !== null ? subjectId : (levelDoc.subjectRef ?? null);
  const subjQuery = buildSubjectRefQuery(effectiveSubj);
  const mappedIds = Array.isArray(levelDoc.mappedQuestions)
    ? levelDoc.mappedQuestions.map((m) => m.question).filter(Boolean)
    : [];

  let mappedDocs = [];
  if (mappedIds.length > 0) {
    mappedDocs = await GameQuestion.find({
      _id: { $in: mappedIds },
      program: programId,
      subjectRef: subjQuery,
      status: { $in: ['approved', 'published'] },
      allowedGames: gameType,
    }).lean();
  }

  const seenIds = new Set(mappedDocs.map((q) => String(q._id)));

  // Preserve manual ordering for explicitly mapped items
  const mappedOrdered = [];
  const docMap = new Map(mappedDocs.map((d) => [String(d._id), d]));
  (levelDoc.mappedQuestions || []).forEach((m) => {
    const hit = docMap.get(String(m.question));
    if (hit) mappedOrdered.push(hit);
  });

  let poolDocs = [];
  if (levelDoc.useCourseLevelPool !== false) {
    const poolQuery = {
      program: programId,
      subjectRef: subjQuery,
      status: { $in: ['approved', 'published'] },
      allowedGames: gameType,
      suggestedLevel: levelDoc.levelNumber,
      _id: { $nin: Array.from(seenIds) },
    };
    if (levelDoc.topicFilter) {
      poolQuery.topic = new RegExp(levelDoc.topicFilter.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    }
    poolDocs = await GameQuestion.find(poolQuery).sort({ createdAt: -1 }).lean();
  }

  return [...mappedOrdered, ...poolDocs];
}

/**
 * Builds level map (Levels 1..N configured + any extensions added by Admin) scoped strictly to (programId, subjectId, gameType).
 */
async function buildLevelsMap({ user, programId, subjectId = null, gameType }) {
  const subjStorage = normalizeSubjectRefStorage(subjectId);
  const subjQuery = buildSubjectRefQuery(subjectId);
  await ensureDefaultLevelsSeeded(programId, gameType, user._id, subjStorage);
  const config = await getOrCreateGameConfig();

  const [levels, progressList, eligibleQuestions, pendingApprovalCount, inProgressSessions] = await Promise.all([
    GameLevel.find({ program: programId, subjectRef: subjQuery, gameType }).sort({ displayOrder: 1, levelNumber: 1 }).lean(),
    GameLevelProgress.find({ student: user._id, program: programId, subjectRef: subjQuery, gameType }).lean(),
    GameQuestion.find({
      program: programId,
      subjectRef: subjQuery,
      status: { $in: ['approved', 'published'] },
      allowedGames: gameType,
    }).select('_id suggestedLevel topic').lean(),
    GameQuestion.countDocuments({
      program: programId,
      subjectRef: subjQuery,
      status: { $in: ['pending_review', 'draft'] },
    }),
    GameSession.find({
      student: user._id,
      program: programId,
      subjectRef: subjQuery,
      gameType,
      status: 'in_progress',
    }).select('_id levelNumber currentIndex answers').lean(),
  ]);

  const progressMap = new Map(progressList.map((p) => [p.levelNumber, p]));
  const eligibleIdSet = new Set(eligibleQuestions.map((q) => String(q._id)));
  const poolByLevel = new Map();
  eligibleQuestions.forEach((q) => {
    const lvKey = q.suggestedLevel || 1;
    if (!poolByLevel.has(lvKey)) poolByLevel.set(lvKey, []);
    poolByLevel.get(lvKey).push(q);
  });
  const staffBypass = isStaffUser(user);
  const activeSessionMap = new Map(inProgressSessions.map((s) => [s.levelNumber, s]));

  // Ensure Level 1 progress record state is consistent without mutating DB unnecessarily on reads
  return levels.map((lvl) => {
    const eff = getEffectiveSettings(config, programId, lvl);
    const mappedSet = new Set();
    (lvl.mappedQuestions || []).forEach((m) => {
      const qid = String(m.question || '');
      if (qid && eligibleIdSet.has(qid)) mappedSet.add(qid);
    });
    if (lvl.useCourseLevelPool !== false) {
      const topicRegex = lvl.topicFilter
        ? new RegExp(String(lvl.topicFilter).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')
        : null;
      (poolByLevel.get(lvl.levelNumber) || []).forEach((q) => {
        if (!topicRegex || topicRegex.test(String(q.topic || ''))) {
          mappedSet.add(String(q._id));
        }
      });
    }
    const availableQuestionCount = mappedSet.size;
    const isContentReady = availableQuestionCount >= eff.questionsPerLevel;

    const prog = progressMap.get(lvl.levelNumber);
    const prevProg = lvl.levelNumber > 1 ? progressMap.get(lvl.levelNumber - 1) : null;
    const unlocked = lvl.levelNumber === 1 || Boolean(prog?.unlocked) || Boolean(prevProg?.passed) || staffBypass;
    const passed = Boolean(prog?.passed);
    const activeSession = activeSessionMap.get(lvl.levelNumber);

    let studentState = 'locked';
    if (!lvl.isActive) {
      studentState = 'inactive';
    } else if (!isContentReady) {
      studentState = unlocked ? 'content_not_ready' : 'locked';
    } else if (activeSession) {
      studentState = 'in_progress';
    } else if (passed) {
      studentState = 'passed';
    } else if (unlocked) {
      studentState = 'available';
    }

    return {
      _id: lvl._id,
      subjectRef: lvl.subjectRef ? String(lvl.subjectRef) : null,
      levelNumber: lvl.levelNumber,
      title: lvl.title,
      description: lvl.description,
      tierLabel: lvl.tierLabel,
      difficultyFocus: lvl.difficultyFocus,
      isActive: lvl.isActive,
      displayOrder: lvl.displayOrder,
      questionsRequired: eff.questionsPerLevel,
      timePerQuestionSec: eff.timePerQuestionSec,
      passMarkCount: eff.passMarkCount,
      retryAllowed: eff.retryAllowed,
      availableQuestionCount,
      pendingApprovalCount,
      courseApprovedCount: eligibleQuestions.length,
      isContentReady,
      isPlayable: Boolean(lvl.isActive && isContentReady && unlocked),
      unlocked,
      passed,
      studentState,
      activeSessionId: activeSession ? String(activeSession._id) : null,
      activeAnsweredCount: activeSession ? (activeSession.answers || []).length : 0,
      progress: prog
        ? {
            attemptsCount: prog.attemptsCount || 0,
            bestScore: prog.bestScore || 0,
            bestAccuracy: prog.bestAccuracy || 0,
            latestScore: prog.latestScore || 0,
            passed: Boolean(prog.passed),
            passedAt: prog.passedAt || null,
            lastPlayedAt: prog.lastPlayedAt || null,
          }
        : null,
    };
  });
}

/**
 * Security: strip isCorrect & explanation from session payload sent to browser before submission.
 */
function buildSanitizedQuestionPayload(session, qItem) {
  if (!qItem) return null;
  const totalQ = session.questionItems.length;
  const timeLimitSec = session.settingsSnapshot?.timePerQuestionSec ?? 30;
  let remainingSec = timeLimitSec;
  if (timeLimitSec > 0 && session.currentQuestionStartedAt) {
    const elapsed = Math.floor((Date.now() - new Date(session.currentQuestionStartedAt).getTime()) / 1000);
    remainingSec = Math.max(0, timeLimitSec - elapsed);
  }

  return {
    index: session.currentIndex,
    totalQuestions: totalQ,
    questionId: qItem.questionId,
    questionText: qItem.questionText,
    language: qItem.language || 'en',
    topic: qItem.topic || 'General',
    timeLimitSec,
    remainingSec,
    questionStartedAt: session.currentQuestionStartedAt,
    creatorSnapshot: qItem.creatorSnapshot || null,
    options: (qItem.options || []).map((opt) => ({
      displayLabel: opt.displayLabel,
      optionId: opt.optionId,
      text: opt.text,
      // Intentionally NO isCorrect, NO explanation!
    })),
  };
}

function buildSafeSessionState(session) {
  const currentQ = session.questionItems[session.currentIndex] || null;
  return {
    _id: session._id,
    program: session.program,
    subjectRef: session.subjectRef ? String(session.subjectRef) : null,
    subjectName: session.subjectName || '',
    gameType: session.gameType,
    levelNumber: session.levelNumber,
    status: session.status,
    settingsSnapshot: session.settingsSnapshot,
    currentIndex: session.currentIndex,
    totalQuestions: session.questionItems.length,
    answeredCount: (session.answers || []).length,
    correctCount: (session.answers || []).filter((a) => a.isCorrect).length,
    totalPoints: (session.answers || []).reduce((sum, a) => sum + (a.pointsAwarded || 0), 0),
    startedAt: session.startedAt,
    completedAt: session.completedAt || null,
    currentQuestion: session.status === 'in_progress' ? buildSanitizedQuestionPayload(session, currentQ) : null,
  };
}

async function startOrResumeSession({ user, programId, subjectId = null, gameType, levelNumber, forceNew = false }) {
  const subjStorage = normalizeSubjectRefStorage(subjectId);
  const subjQuery = buildSubjectRefQuery(subjectId);
  await ensureDefaultLevelsSeeded(programId, gameType, user._id, subjStorage);

  const [program, subjectDoc, config, levelDoc] = await Promise.all([
    Program.findById(programId).lean(),
    subjStorage ? GameSubject.findOne({ _id: subjStorage, program: programId }).lean() : Promise.resolve(null),
    getOrCreateGameConfig(),
    GameLevel.findOne({ program: programId, subjectRef: subjQuery, gameType, levelNumber }).lean(),
  ]);

  if (!program) {
    const err = new Error('Course not found');
    err.status = 404;
    throw err;
  }
  if (!isGeneralSubjectId(subjectId) && (!subjectDoc || subjectDoc.isActive === false)) {
    const err = new Error('Selected subject is not available in this course');
    err.status = 404;
    throw err;
  }
  if (!levelDoc || !levelDoc.isActive) {
    const err = new Error('Selected level is not available');
    err.status = 404;
    throw err;
  }

  const gameMeta = (config.games || []).find((g) => g.gameType === gameType);
  if (gameMeta && gameMeta.enabled === false) {
    const err = new Error('This game mode is currently disabled by administrator');
    err.status = 403;
    throw err;
  }

  const eff = getEffectiveSettings(config, programId, levelDoc);
  if (!eff.allowedGamesForCourse.includes(gameType)) {
    const err = new Error('This game is restricted for the selected course');
    err.status = 403;
    throw err;
  }

  // Check unlock authorization strictly scoped to (student, course, subject, game, level)
  const staffBypass = isStaffUser(user);
  if (levelNumber > 1 && !staffBypass) {
    const [ownProg, prevProg] = await Promise.all([
      GameLevelProgress.findOne({ student: user._id, program: programId, subjectRef: subjQuery, gameType, levelNumber }).lean(),
      GameLevelProgress.findOne({ student: user._id, program: programId, subjectRef: subjQuery, gameType, levelNumber: levelNumber - 1 }).lean(),
    ]);
    if (!ownProg?.unlocked && !prevProg?.passed) {
      const err = new Error(`Level ${levelNumber} is locked. Complete Level ${levelNumber - 1} with at least ${eff.passMarkCount} correct answers first.`);
      err.status = 403;
      throw err;
    }
  }

  // Check existing in_progress session first unless forceNew explicitly resets/abandons
  const existingSession = await GameSession.findOne({
    student: user._id,
    program: programId,
    subjectRef: subjQuery,
    gameType,
    levelNumber,
    status: 'in_progress',
  });

  if (existingSession && !forceNew) {
    return { resumed: true, session: existingSession };
  }

  if (existingSession && forceNew) {
    existingSession.status = 'abandoned';
    await existingSession.save();
  }

  // Check retry policy if previously passed/attempted
  if (!eff.retryAllowed && !staffBypass) {
    const completedCount = await GameSession.countDocuments({
      student: user._id,
      program: programId,
      subjectRef: subjQuery,
      gameType,
      levelNumber,
      status: 'completed',
    });
    if (completedCount > 0) {
      const err = new Error('Retries are disabled for this level by academy settings.');
      err.status = 403;
      throw err;
    }
  }

  const pool = await resolveLevelQuestionPool(programId, gameType, levelDoc, subjStorage);
  if (pool.length < eff.questionsPerLevel) {
    const err = new Error(`Level ${levelNumber} is not ready yet (${pool.length}/${eff.questionsPerLevel} approved questions available).`);
    err.status = 409;
    err.code = 'CONTENT_NOT_READY';
    throw err;
  }

  const orderedPool = eff.shuffleQuestions ? shuffleArray(pool) : pool;
  const picked = orderedPool.slice(0, eff.questionsPerLevel);

  const labels = ['A', 'B', 'C', 'D'];
  const questionItems = picked.map((q, idx) => {
    const rawOpts = Array.isArray(q.options) ? [...q.options] : [];
    const arrangedOpts = eff.shuffleOptions ? shuffleArray(rawOpts) : rawOpts;
    return {
      order: idx,
      questionId: q._id,
      questionVersion: q.version || 1,
      questionText: q.questionText,
      language: q.language || 'en',
      topic: q.topic || 'General',
      explanation: q.explanation || '',
      sourceRef: {
        documentTitle: q.source?.documentTitle || '',
        pageNumber: q.source?.pageNumber || null,
        sourceType: q.source?.type || '',
      },
      creatorSnapshot: q.creatorSnapshot || {},
      options: arrangedOpts.map((opt, optIdx) => ({
        displayLabel: labels[optIdx] || String(optIdx + 1),
        optionId: String(opt.optionId || `opt_${optIdx}`),
        text: opt.text,
        isCorrect: Boolean(opt.isCorrect),
      })),
    };
  });

  const now = new Date();
  const session = await GameSession.create({
    student: user._id,
    studentSnapshot: {
      name: user.fullName || user.email,
      userId: user.userId || user.email,
      role: user.role,
    },
    program: programId,
    subjectRef: subjStorage,
    subjectName: subjectDoc?.name || 'General Course Bank',
    classroom: levelDoc.classroom || null,
    gameType,
    levelNumber,
    gameLevel: levelDoc._id,
    settingsSnapshot: {
      questionsPerLevel: eff.questionsPerLevel,
      timePerQuestionSec: eff.timePerQuestionSec,
      passMarkCount: eff.passMarkCount,
      pointsPerCorrect: eff.pointsPerCorrect,
      pointsWrongOrTimeout: eff.pointsWrongOrTimeout,
      retryAllowed: eff.retryAllowed,
      progressionPolicy: eff.progressionPolicy,
    },
    status: 'in_progress',
    questionItems,
    currentIndex: 0,
    currentQuestionStartedAt: now,
    answers: [],
    startedAt: now,
  });

  await logGameAudit(user, {
    action: 'session_started',
    targetType: 'GameSession',
    targetId: session._id,
    program: programId,
    gameType,
    levelNumber,
    summary: `Started ${gameType} Level ${levelNumber}`,
  });

  return { resumed: false, session };
}

async function submitSessionAnswer({ user, sessionId, questionId, selectedOptionId, responseTimeMs = 0, idempotencyKey, isTimeout = false }) {
  if (!mongoose.Types.ObjectId.isValid(sessionId) || !mongoose.Types.ObjectId.isValid(questionId)) {
    const err = new Error('Invalid session or question ID');
    err.status = 400;
    throw err;
  }

  const idemKey = String(idempotencyKey || `${sessionId}:${questionId}`).trim();
  const session = await GameSession.findOne({ _id: sessionId, student: user._id });
  if (!session) {
    const err = new Error('Game session not found');
    err.status = 404;
    throw err;
  }

  // Idempotency replay guard
  const existingAnswer = (session.answers || []).find((a) => String(a.questionId) === String(questionId));
  if (existingAnswer) {
    if (existingAnswer.idempotencyKey === idemKey) {
      const qItem = session.questionItems.find((q) => String(q.questionId) === String(questionId));
      return {
        duplicateReplay: true,
        isCorrect: existingAnswer.isCorrect,
        outcome: existingAnswer.outcome,
        pointsAwarded: existingAnswer.pointsAwarded,
        selectedOptionId: existingAnswer.selectedOptionId,
        selectedLabel: existingAnswer.selectedLabel,
        correctOptionId: existingAnswer.correctOptionId,
        correctLabel: existingAnswer.correctLabel,
        explanation: qItem?.explanation || '',
        sourceRef: qItem?.sourceRef || null,
        session: buildSafeSessionState(session),
      };
    }
    const err = new Error('Question already answered in this session');
    err.status = 409;
    throw err;
  }

  if (session.status !== 'in_progress') {
    const err = new Error('This game session has already ended');
    err.status = 400;
    throw err;
  }

  const expectedItem = session.questionItems[session.currentIndex];
  if (!expectedItem || String(expectedItem.questionId) !== String(questionId)) {
    const err = new Error('Question sequence mismatch or already progressed');
    err.status = 409;
    throw err;
  }

  const now = new Date();
  const timeLimitSec = session.settingsSnapshot?.timePerQuestionSec ?? 30;
  const elapsedServerMs = Math.max(
    0,
    now.getTime() - new Date(session.currentQuestionStartedAt || session.startedAt).getTime()
  );

  // Server checks timer expiration with 4s grace window for network transit
  const expiredOnClock = Boolean(
    isTimeout ||
    selectedOptionId === null ||
    selectedOptionId === undefined ||
    (timeLimitSec > 0 && elapsedServerMs > (timeLimitSec + 4) * 1000)
  );

  const correctOption = (expectedItem.options || []).find((o) => o.isCorrect);
  let selectedOption = null;
  if (!expiredOnClock) {
    selectedOption = (expectedItem.options || []).find((o) => String(o.optionId) === String(selectedOptionId));
    if (!selectedOption) {
      const err = new Error('Selected option does not belong to this question');
      err.status = 400;
      throw err;
    }
  }

  const isCorrect = Boolean(!expiredOnClock && selectedOption && selectedOption.isCorrect);
  const outcome = expiredOnClock ? 'timeout' : (isCorrect ? 'correct' : 'wrong');
  const pointsAwarded = isCorrect
    ? (session.settingsSnapshot?.pointsPerCorrect ?? 1)
    : (session.settingsSnapshot?.pointsWrongOrTimeout ?? 0);

  const safeResponseMs = Math.min(
    timeLimitSec > 0 ? timeLimitSec * 1000 : 300000,
    Math.max(0, Number(responseTimeMs) || elapsedServerMs)
  );

  const answerRecord = {
    questionId: expectedItem.questionId,
    questionVersion: expectedItem.questionVersion || 1,
    selectedOptionId: selectedOption ? selectedOption.optionId : null,
    selectedLabel: selectedOption ? selectedOption.displayLabel : null,
    correctOptionId: correctOption ? correctOption.optionId : null,
    correctLabel: correctOption ? correctOption.displayLabel : null,
    outcome,
    isCorrect,
    pointsAwarded,
    responseTimeMs: safeResponseMs,
    idempotencyKey: idemKey,
    answeredAt: now,
  };

  const nextIndex = session.currentIndex + 1;

  // Atomic conditional update ensures concurrent duplicate submits cannot double-insert answers!
  const updatedSession = await GameSession.findOneAndUpdate(
    {
      _id: sessionId,
      student: user._id,
      status: 'in_progress',
      currentIndex: session.currentIndex,
      'answers.questionId': { $ne: expectedItem.questionId },
    },
    {
      $push: { answers: answerRecord },
      $set: {
        currentIndex: nextIndex,
        currentQuestionStartedAt: now,
      },
    },
    { new: true }
  );

  if (!updatedSession) {
    const err = new Error('Duplicate or concurrent answer detected');
    err.status = 409;
    throw err;
  }

  // Update aggregate question difficulty telemetry atomically
  GameQuestion.updateOne(
    { _id: expectedItem.questionId },
    {
      $inc: {
        'stats.attempts': 1,
        'stats.correctCount': isCorrect ? 1 : 0,
        'stats.wrongCount': outcome === 'wrong' ? 1 : 0,
        'stats.timeoutCount': outcome === 'timeout' ? 1 : 0,
        'stats.totalResponseMs': safeResponseMs,
      },
    }
  ).catch(() => {});

  return {
    duplicateReplay: false,
    isCorrect,
    outcome,
    pointsAwarded,
    selectedOptionId: answerRecord.selectedOptionId,
    selectedLabel: answerRecord.selectedLabel,
    correctOptionId: answerRecord.correctOptionId,
    correctLabel: answerRecord.correctLabel,
    explanation: expectedItem.explanation || '',
    sourceRef: expectedItem.sourceRef || null,
    isLastQuestion: nextIndex >= updatedSession.questionItems.length,
    session: buildSafeSessionState(updatedSession),
  };
}

function formatSessionResultReview(session, nextLevelUnlocked = false) {
  const answerMap = new Map((session.answers || []).map((a) => [String(a.questionId), a]));
  const items = (session.questionItems || []).map((q) => {
    const ans = answerMap.get(String(q.questionId));
    const correctOpt = (q.options || []).find((o) => o.isCorrect);
    return {
      order: q.order,
      questionId: q.questionId,
      questionText: q.questionText,
      topic: q.topic,
      language: q.language,
      explanation: q.explanation || '',
      sourceRef: q.sourceRef || null,
      options: (q.options || []).map((o) => ({
        displayLabel: o.displayLabel,
        optionId: o.optionId,
        text: o.text,
        isCorrect: o.isCorrect,
      })),
      selectedOptionId: ans?.selectedOptionId || null,
      selectedLabel: ans?.selectedLabel || null,
      correctOptionId: correctOpt?.optionId || null,
      correctLabel: correctOpt?.displayLabel || null,
      outcome: ans?.outcome || 'timeout',
      isCorrect: Boolean(ans?.isCorrect),
      pointsAwarded: ans?.pointsAwarded || 0,
      responseTimeMs: ans?.responseTimeMs || 0,
    };
  });

  return {
    sessionId: session._id,
    program: session.program,
    subjectRef: session.subjectRef ? String(session.subjectRef) : null,
    subjectName: session.subjectName || '',
    gameType: session.gameType,
    levelNumber: session.levelNumber,
    status: session.status,
    score: session.score,
    settingsSnapshot: session.settingsSnapshot,
    nextLevelUnlocked,
    startedAt: session.startedAt,
    completedAt: session.completedAt,
    reviewItems: items,
  };
}

async function completeSession({ user, sessionId }) {
  if (!mongoose.Types.ObjectId.isValid(sessionId)) {
    const err = new Error('Invalid session ID');
    err.status = 400;
    throw err;
  }

  const existing = await GameSession.findOne({ _id: sessionId, student: user._id });
  if (!existing) {
    const err = new Error('Game session not found');
    err.status = 404;
    throw err;
  }

  const existingSubjStorage = existing.subjectRef ? existing.subjectRef : null;
  const existingSubjQuery = buildSubjectRefQuery(existingSubjStorage);

  if (existing.status === 'completed') {
    const nextProg = await GameLevelProgress.findOne({
      student: user._id,
      program: existing.program,
      subjectRef: existingSubjQuery,
      gameType: existing.gameType,
      levelNumber: existing.levelNumber + 1,
    }).lean();
    return formatSessionResultReview(existing, Boolean(nextProg?.unlocked));
  }

  const answeredSet = new Set((existing.answers || []).map((a) => String(a.questionId)));
  const extraTimeouts = [];
  const now = new Date();

  (existing.questionItems || []).forEach((qItem) => {
    if (!answeredSet.has(String(qItem.questionId))) {
      const correctOpt = (qItem.options || []).find((o) => o.isCorrect);
      extraTimeouts.push({
        questionId: qItem.questionId,
        questionVersion: qItem.questionVersion || 1,
        selectedOptionId: null,
        selectedLabel: null,
        correctOptionId: correctOpt?.optionId || null,
        correctLabel: correctOpt?.displayLabel || null,
        outcome: 'timeout',
        isCorrect: false,
        pointsAwarded: 0,
        responseTimeMs: 0,
        idempotencyKey: `auto-timeout:${existing._id}:${qItem.questionId}`,
        answeredAt: now,
      });
    }
  });

  const allAnswers = [...(existing.answers || []), ...extraTimeouts];
  const totalQuestions = (existing.questionItems || []).length;
  const correctCount = allAnswers.filter((a) => a.isCorrect).length;
  const timeoutCount = allAnswers.filter((a) => a.outcome === 'timeout').length;
  const wrongCount = Math.max(0, totalQuestions - correctCount - timeoutCount);
  const totalPoints = allAnswers.reduce((s, a) => s + (a.pointsAwarded || 0), 0);
  const totalTimeMs = allAnswers.reduce((s, a) => s + (a.responseTimeMs || 0), 0);
  const accuracyPercent = totalQuestions > 0 ? Math.round((correctCount / totalQuestions) * 100) : 0;
  const passMark = existing.settingsSnapshot?.passMarkCount ?? 6;
  const passed = correctCount >= passMark;

  const computedScore = {
    correctCount,
    wrongCount,
    timeoutCount,
    totalQuestions,
    totalPoints,
    accuracyPercent,
    passed,
    totalTimeMs,
  };

  // Atomic transition in_progress -> completed prevents double-scoring race conditions
  const finalized = await GameSession.findOneAndUpdate(
    { _id: existing._id, student: user._id, status: 'in_progress' },
    {
      $set: {
        status: 'completed',
        completedAt: now,
        answers: allAnswers,
        score: computedScore,
      },
    },
    { new: true }
  );

  if (!finalized) {
    // Another request completed concurrently — return stored completed record
    const reload = await GameSession.findById(existing._id);
    const nextProg = await GameLevelProgress.findOne({
      student: user._id,
      program: existing.program,
      subjectRef: existingSubjQuery,
      gameType: existing.gameType,
      levelNumber: existing.levelNumber + 1,
    }).lean();
    return formatSessionResultReview(reload, Boolean(nextProg?.unlocked));
  }

  // Upsert Student Level Progress strictly scoped to (student, course, subject, game, level)
  const prevProgress = await GameLevelProgress.findOne({
    student: user._id,
    program: existing.program,
    subjectRef: existingSubjQuery,
    gameType: existing.gameType,
    levelNumber: existing.levelNumber,
  }).lean();

  const isBestPolicy = (existing.settingsSnapshot?.progressionPolicy || 'best') === 'best';
  const nextPassed = isBestPolicy
    ? Boolean(prevProgress?.passed || passed)
    : Boolean(passed);
  const nextBestScore = Math.max(prevProgress?.bestScore || 0, correctCount);
  const nextBestAccuracy = Math.max(prevProgress?.bestAccuracy || 0, accuracyPercent);

  await GameLevelProgress.findOneAndUpdate(
    {
      student: user._id,
      program: existing.program,
      subjectRef: existingSubjStorage,
      gameType: existing.gameType,
      levelNumber: existing.levelNumber,
    },
    {
      $set: {
        unlocked: true,
        bestScore: nextBestScore,
        bestAccuracy: nextBestAccuracy,
        latestScore: correctCount,
        latestAccuracy: accuracyPercent,
        passed: nextPassed,
        passedAt: nextPassed ? (prevProgress?.passedAt || now) : null,
        lastSessionId: finalized._id,
        lastPlayedAt: now,
      },
      $inc: {
        attemptsCount: 1,
        totalPointsEarned: totalPoints,
        totalTimeMs,
      },
    },
    { upsert: true, new: true }
  );

  // Unlock next level ONLY within the exact same (student, course, subject, game)
  let nextLevelUnlocked = false;
  if (nextPassed) {
    const nextNum = existing.levelNumber + 1;
    await GameLevelProgress.findOneAndUpdate(
      {
        student: user._id,
        program: existing.program,
        subjectRef: existingSubjStorage,
        gameType: existing.gameType,
        levelNumber: nextNum,
      },
      {
        $set: { unlocked: true },
        $setOnInsert: {
          attemptsCount: 0,
          bestScore: 0,
          bestAccuracy: 0,
          latestScore: 0,
          latestAccuracy: 0,
          passed: false,
        },
      },
      { upsert: true }
    );
    nextLevelUnlocked = true;
  }

  await logGameAudit(user, {
    action: nextPassed ? 'level_passed' : 'session_completed',
    targetType: 'GameSession',
    targetId: finalized._id,
    program: existing.program,
    gameType: existing.gameType,
    levelNumber: existing.levelNumber,
    summary: `${existing.gameType} Level ${existing.levelNumber}: ${correctCount}/${totalQuestions} (${nextPassed ? 'PASSED' : 'FAILED'})`,
    metadata: { score: computedScore, nextLevelUnlocked },
  });

  return formatSessionResultReview(finalized, nextLevelUnlocked);
}

module.exports = {
  shuffleArray,
  getOrCreateGameConfig,
  invalidateGameConfigCache,
  getEffectiveSettings,
  ensureDefaultLevelsSeeded,
  resolveLevelQuestionPool,
  buildLevelsMap,
  buildSanitizedQuestionPayload,
  buildSafeSessionState,
  startOrResumeSession,
  submitSessionAnswer,
  completeSession,
  formatSessionResultReview,
};
