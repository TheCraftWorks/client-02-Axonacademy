const mongoose = require('mongoose');
const GameSubject = require('../../models/game/GameSubject');
const GameLevel = require('../../models/game/GameLevel');
const GameLevelProgress = require('../../models/game/GameLevelProgress');
const GameQuestion = require('../../models/game/GameQuestion');
const Program = require('../../models/Program');
const Classroom = require('../../models/Classroom');
const ClassroomFolder = require('../../models/ClassroomFolder');
const ClassroomDocFolder = require('../../models/ClassroomDocFolder');

const SYNC_CACHE_TTL_MS = 60 * 1000;
const _syncCache = new Map();
let _indexMigrationDone = false;

function invalidateSubjectCache(programId = null) {
  if (programId) _syncCache.delete(String(programId));
  else _syncCache.clear();
}

function isGeneralSubjectId(subjectId) {
  return (
    subjectId === null ||
    subjectId === undefined ||
    subjectId === '' ||
    subjectId === 'general' ||
    subjectId === 'null' ||
    subjectId === 'unassigned'
  );
}

/**
 * Converts API subjectId parameter into a strict MongoDB query value.
 * - 'general' / null / '' matches ONLY legacy subjectRef: null (or missing field)
 * - valid ObjectId matches ONLY that exact subjectRef ObjectId
 */
function buildSubjectRefQuery(subjectId) {
  if (isGeneralSubjectId(subjectId)) return { $in: [null] };
  return new mongoose.Types.ObjectId(subjectId);
}

function normalizeSubjectRefStorage(subjectId) {
  if (isGeneralSubjectId(subjectId)) return null;
  return new mongoose.Types.ObjectId(subjectId);
}

/**
 * Safely migrates legacy unique indexes (without subjectRef) to subject-scoped unique indexes.
 * Never drops or modifies any student progress, session, level, or question document.
 */
async function ensureSubjectIndexesMigrated() {
  if (_indexMigrationDone) return;
  _indexMigrationDone = true;
  if (!mongoose.connection || mongoose.connection.readyState !== 1) return;

  try {
    const levelCol = GameLevel.collection;
    if (levelCol && typeof levelCol.indexes === 'function') {
      const lvlIndexes = await levelCol.indexes().catch(() => []);
      for (const idx of lvlIndexes) {
        const k = idx.key || {};
        if (
          idx.unique &&
          k.gameType === 1 &&
          k.program === 1 &&
          k.levelNumber === 1 &&
          k.subjectRef === undefined &&
          idx.name !== '_id_'
        ) {
          await levelCol.dropIndex(idx.name).catch(() => {});
        }
      }
      await levelCol.createIndex(
        { gameType: 1, program: 1, subjectRef: 1, levelNumber: 1 },
        { unique: true, background: true }
      ).catch(() => {});
    }

    const progCol = GameLevelProgress.collection;
    if (progCol && typeof progCol.indexes === 'function') {
      const progIndexes = await progCol.indexes().catch(() => []);
      for (const idx of progIndexes) {
        const k = idx.key || {};
        if (
          idx.unique &&
          k.student === 1 &&
          k.program === 1 &&
          k.gameType === 1 &&
          k.levelNumber === 1 &&
          k.subjectRef === undefined &&
          idx.name !== '_id_'
        ) {
          await progCol.dropIndex(idx.name).catch(() => {});
        }
      }
      await progCol.createIndex(
        { student: 1, program: 1, subjectRef: 1, gameType: 1, levelNumber: 1 },
        { unique: true, background: true }
      ).catch(() => {});
    }
  } catch (err) {
    console.warn('[SubjectMigration] Index migration warning:', err.message);
  }
}

function cleanDisplayName(raw) {
  return String(raw || '')
    .replace(/\s*\(\s*demo\s*\)\s*/gi, '')
    .replace(/\s*[-–—]+\s*demo\s*$/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Discovers real subjects for a course from existing academic records:
 * 1. Program.syllabus[].moduleTitle
 * 2. ClassroomFolder (video subject folders across active classrooms in this course)
 * 3. ClassroomDocFolder (document subject folders across active classrooms in this course)
 * 4. Distinct non-empty GameQuestion.subject values for this course
 * Zero hardcoded course or subject names; merges duplicates by normalizedKey.
 */
async function syncCourseSubjects(programId, { force = false, actorId = null } = {}) {
  if (!programId || !mongoose.Types.ObjectId.isValid(programId)) return [];
  await ensureSubjectIndexesMigrated();

  const pidKey = String(programId);
  const cachedTs = _syncCache.get(pidKey);
  if (!force && cachedTs && Date.now() - cachedTs < SYNC_CACHE_TTL_MS) {
    return GameSubject.find({ program: programId }).sort({ displayOrder: 1, name: 1 }).lean();
  }

  const pid = new mongoose.Types.ObjectId(programId);
  const [programDoc, classrooms, existingSubjects] = await Promise.all([
    Program.findById(pid).select('title syllabus').lean(),
    Classroom.find({ program: pid, status: 'active' }).select('_id name').lean(),
    GameSubject.find({ program: pid }).lean(),
  ]);
  if (!programDoc) return [];

  const clsIds = classrooms.map((c) => c._id);
  const safeList = (q) => Promise.resolve(q).catch(() => []);
  const [videoFolders, docFolders, qSubjects] = await Promise.all([
    clsIds.length > 0 && ClassroomFolder?.find
      ? safeList(ClassroomFolder.find({ classroom: { $in: clsIds } }).sort({ order: 1, name: 1 }).lean())
      : [],
    clsIds.length > 0 && ClassroomDocFolder?.find
      ? safeList(ClassroomDocFolder.find({ classroom: { $in: clsIds } }).sort({ order: 1, name: 1 }).lean())
      : [],
    safeList(
      GameQuestion.find({ program: pid, subject: { $exists: true, $nin: ['', null] } })
        .select('subject')
        .lean()
    ),
  ]);

  const discovered = new Map();
  const addCandidate = (rawName, kind, refId = null, classroomId = null, orderHint = 999) => {
    const cleaned = cleanDisplayName(rawName);
    if (!cleaned || cleaned.length < 2) return;
    const key = GameSubject.normalizeSubjectKey(cleaned);
    if (!key || key.length < 2) return;

    if (!discovered.has(key)) {
      discovered.set(key, {
        name: cleaned,
        normalizedKey: key,
        sourceType: kind,
        orderHint,
        sourceRefs: [],
      });
    }
    const entry = discovered.get(key);
    if (cleaned.length < entry.name.length && cleaned.length >= 3) {
      entry.name = cleaned;
    }
    const refExists = entry.sourceRefs.some(
      (r) => r.kind === kind && String(r.refId || '') === String(refId || '') && r.name === String(rawName || '')
    );
    if (!refExists) {
      entry.sourceRefs.push({
        kind,
        refId: refId || null,
        classroomId: classroomId || null,
        name: String(rawName || '').trim(),
      });
    }
  };

  (programDoc.syllabus || []).forEach((mod, idx) => {
    if (mod?.moduleTitle) addCandidate(mod.moduleTitle, 'program_syllabus', null, null, idx);
  });
  (videoFolders || []).forEach((f, idx) => {
    if (f?.name) addCandidate(f.name, 'classroom_folder', f._id, f.classroom, f.order ?? idx + 10);
  });
  (docFolders || []).forEach((f, idx) => {
    if (f?.name) addCandidate(f.name, 'doc_folder', f._id, f.classroom, f.order ?? idx + 50);
  });
  (qSubjects || []).forEach((q) => {
    if (q?.subject) addCandidate(q.subject, 'question_bank', null, null, 200);
  });

  const existingByKey = new Map(existingSubjects.map((s) => [s.normalizedKey, s]));
  const ops = [];
  let nextOrder = existingSubjects.reduce((m, s) => Math.max(m, s.displayOrder || 0), 0) + 1;

  for (const cand of discovered.values()) {
    const existing = existingByKey.get(cand.normalizedKey);
    if (!existing) {
      ops.push({
        updateOne: {
          filter: { program: pid, normalizedKey: cand.normalizedKey },
          update: {
            $setOnInsert: {
              program: pid,
              name: cand.name,
              normalizedKey: cand.normalizedKey,
              sourceType: cand.sourceType,
              sourceRefs: cand.sourceRefs,
              initialLevels: null,
              isActive: true,
              displayOrder: nextOrder++,
              createdBy: actorId || null,
            },
          },
          upsert: true,
        },
      });
    } else if (existing.sourceType !== 'admin' && cand.sourceRefs.length > (existing.sourceRefs?.length || 0)) {
      ops.push({
        updateOne: {
          filter: { _id: existing._id },
          update: { $set: { sourceRefs: cand.sourceRefs } },
        },
      });
    }
  }

  if (ops.length > 0 && GameSubject.bulkWrite) {
    await GameSubject.bulkWrite(ops, { ordered: false }).catch((err) => {
      if (err.code !== 11000) console.warn('[syncCourseSubjects] bulkWrite warning:', err.message);
    });
  }

  _syncCache.set(pidKey, Date.now());
  return GameSubject.find({ program: pid }).sort({ displayOrder: 1, name: 1 }).lean();
}

/**
 * Returns real subjects + optional legacy unassigned course bank entry with independent student progress & readiness.
 */
async function listCourseSubjectsWithStats({ user, programId, gameType, config, includeInactive = false }) {
  await syncCourseSubjects(programId, { actorId: user?._id });

  const pid = new mongoose.Types.ObjectId(programId);
  const subjectFilter = { program: pid };
  if (!includeInactive) subjectFilter.isActive = { $ne: false };

  const defaultInitLevels = Math.max(50, Number(config?.defaults?.defaultInitialLevels ?? 50));
  const d = config?.defaults || {};
  const overrideMap = config?.courseOverrides;
  const courseOverride = overrideMap && typeof overrideMap.get === 'function'
    ? overrideMap.get(String(programId))
    : (overrideMap ? overrideMap[String(programId)] : null);
  const reqPerLevelDefault = Math.max(1, Number(courseOverride?.questionsPerLevel ?? d.questionsPerLevel ?? 10));

  const [subjects, progressRows, approvedQs, levelsRows] = await Promise.all([
    GameSubject.find(subjectFilter).sort({ displayOrder: 1, name: 1 }).lean(),
    GameLevelProgress.find({ student: user._id, program: pid, gameType }).lean(),
    GameQuestion.find({
      program: pid,
      status: { $in: ['approved', 'published'] },
      allowedGames: gameType,
    }).select('_id subjectRef suggestedLevel').lean(),
    GameLevel.find({ program: pid, gameType, isActive: { $ne: false } })
      .select('subjectRef levelNumber mappedQuestions useCourseLevelPool configOverrides')
      .lean(),
  ]);

  const makeStatsForRef = (refKey, totalConfiguredDefault) => {
    const isGen = refKey === 'general';
    const matchRef = (doc) => {
      const hasRef = doc.subjectRef !== null && doc.subjectRef !== undefined;
      if (isGen) return !hasRef;
      return hasRef && String(doc.subjectRef) === refKey;
    };

    const gProg = progressRows.filter(matchRef);
    const gQs = approvedQs.filter(matchRef);
    const gLvls = levelsRows.filter(matchRef);

    const completedLevels = gProg.filter((p) => p.passed).length;
    const maxUnlocked = gProg.reduce((m, p) => (p.unlocked ? Math.max(m, p.levelNumber) : m), 1);
    const totalPoints = gProg.reduce((s, p) => s + (p.totalPointsEarned || 0), 0);
    const bestScore = gProg.reduce((m, p) => Math.max(m, p.bestScore || 0), 0);
    const accuracyPercent = gProg.length > 0
      ? Math.round(gProg.reduce((s, p) => s + (p.bestAccuracy || 0), 0) / gProg.length)
      : 0;
    const lastPlayedAt = gProg.reduce((lat, p) => {
      if (!p.lastPlayedAt) return lat;
      return !lat || new Date(p.lastPlayedAt) > new Date(lat) ? p.lastPlayedAt : lat;
    }, null);

    const maxLevelFound = gLvls.reduce((m, l) => Math.max(m, l.levelNumber || 0), totalConfiguredDefault);
    const totalLevels = Math.max(totalConfiguredDefault, gLvls.length || maxLevelFound);

    const qByLvl = new Map();
    gQs.forEach((q) => {
      const lv = q.suggestedLevel || 1;
      if (!qByLvl.has(lv)) qByLvl.set(lv, new Set());
      qByLvl.get(lv).add(String(q._id));
    });

    const eligibleIdSet = new Set(gQs.map((q) => String(q._id)));
    let readyLevelsCount = 0;
    for (let lvNum = 1; lvNum <= totalLevels; lvNum++) {
      const customLvl = gLvls.find((l) => l.levelNumber === lvNum);
      const reqCount = Math.max(1, Number(customLvl?.configOverrides?.questionsPerLevel ?? reqPerLevelDefault));
      const set = new Set();
      (customLvl?.mappedQuestions || []).forEach((m) => {
        const qid = String(m.question || '');
        if (qid && eligibleIdSet.has(qid)) set.add(qid);
      });
      if (!customLvl || customLvl.useCourseLevelPool !== false) {
        (qByLvl.get(lvNum) || []).forEach((id) => set.add(id));
      }
      if (set.size >= reqCount) readyLevelsCount += 1;
    }

    return {
      approvedQuestionCount: gQs.length,
      totalLevels,
      readyLevelsCount,
      completedLevels,
      currentUnlockedLevel: Math.max(1, maxUnlocked),
      totalPoints,
      bestScore,
      accuracyPercent,
      lastPlayedAt,
      hasLegacyProgress: gProg.length > 0,
    };
  };

  const result = subjects.map((subj) => {
    const initLvls = Number(subj.initialLevels || defaultInitLevels);
    const stats = makeStatsForRef(String(subj._id), initLvls);
    return {
      _id: String(subj._id),
      name: subj.name,
      description: subj.description || '',
      sourceType: subj.sourceType,
      isActive: subj.isActive !== false,
      isGeneral: false,
      initialLevels: initLvls,
      displayOrder: subj.displayOrder || 0,
      ...stats,
    };
  });

  // Preserve access to existing pre-subject-migration course bank & completed student progress
  const genStats = makeStatsForRef('general', defaultInitLevels);
  if (genStats.approvedQuestionCount > 0 || genStats.hasLegacyProgress || result.length === 0) {
    result.unshift({
      _id: 'general',
      name: result.length > 0 ? 'General Course Bank (All Unassigned)' : 'General Course Bank',
      description: 'Existing course-level questions and preserved historical progress not yet assigned to a single subject.',
      sourceType: 'legacy_pool',
      isActive: true,
      isGeneral: true,
      initialLevels: defaultInitLevels,
      displayOrder: 0,
      ...genStats,
    });
  }

  return result;
}

/**
 * Conservatively tags unassigned questions ONLY when their metadata unambiguously matches
 * a single real GameSubject of the same course. Multi-subject combined test titles stay unassigned.
 */
async function autoAssignQuestionsToSubjects(programId, actorId = null) {
  const subjects = await syncCourseSubjects(programId, { force: true, actorId });
  if (subjects.length === 0) {
    return { scanned: 0, assigned: 0, skippedMultiMatch: 0, skippedNoMatch: 0, perSubjectCounts: {} };
  }

  const normalizedMatchers = subjects
    .map((s) => ({
      id: s._id,
      name: s.name,
      key: s.normalizedKey,
    }))
    .filter((s) => s.key.length >= 3);

  const unassigned = await GameQuestion.find({
    program: programId,
    subjectRef: { $in: [null] },
  }).select('_id subject topic source.documentTitle').lean();

  let assigned = 0;
  let skippedMultiMatch = 0;
  let skippedNoMatch = 0;
  const perSubjectCounts = {};
  const bulkOps = [];

  for (const q of unassigned) {
    const haystackRaw = `${q.subject || ''} ${q.topic || ''} ${q.source?.documentTitle || ''}`;
    const haystackNorm = GameSubject.normalizeSubjectKey(haystackRaw);
    if (!haystackNorm) {
      skippedNoMatch += 1;
      continue;
    }

    const padded = ` ${haystackNorm} `;
    const matches = normalizedMatchers.filter((m) => padded.includes(` ${m.key} `));
    if (matches.length === 1) {
      const winner = matches[0];
      bulkOps.push({
        updateOne: {
          filter: { _id: q._id },
          update: { $set: { subjectRef: winner.id, subject: winner.name } },
        },
      });
      assigned += 1;
      perSubjectCounts[winner.name] = (perSubjectCounts[winner.name] || 0) + 1;
    } else if (matches.length > 1) {
      skippedMultiMatch += 1;
    } else {
      skippedNoMatch += 1;
    }
  }

  if (bulkOps.length > 0 && GameQuestion.bulkWrite) {
    await GameQuestion.bulkWrite(bulkOps, { ordered: false });
  }

  return {
    scanned: unassigned.length,
    assigned,
    skippedMultiMatch,
    skippedNoMatch,
    perSubjectCounts,
  };
}

module.exports = {
  invalidateSubjectCache,
  isGeneralSubjectId,
  buildSubjectRefQuery,
  normalizeSubjectRefStorage,
  ensureSubjectIndexesMigrated,
  syncCourseSubjects,
  listCourseSubjectsWithStats,
  autoAssignQuestionsToSubjects,
};
