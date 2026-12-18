import { createFileRoute } from '@tanstack/react-router';
import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Gamepad2, Lock, CheckCircle2, Play,
  Volume2, VolumeX, Eye, BarChart3, ChevronLeft, Clock, AlertCircle, RefreshCw, BookOpen, ArrowRight, Flame, Check, XCircle, Layers, ThumbsDown
} from 'lucide-react';
import {
  gameApi, type GameCatalogEntry, type GameCourseSummary, type GameLevelInfo, type GameSubjectSummary,
  type GameType, type SafeSessionState, type SessionResultReview
} from '@/lib/gameApi';
import { useClassroomStore } from '@/lib/classroomStore';
import { GameResultScreen } from '@/components/games/GameResultScreen';
import { FruitCutterLogo, PrecisionShootingLogo, CommunityQuizLogo } from '@/components/games/GameLogos';
import { StudentCourseProgressSection } from '@/components/games/StudentCourseProgressSection';
import { gameAudio } from '@/utils/gameAudio';
import { toast } from 'sonner';

const FruitCutterGame = React.lazy(() =>
  import.meta.env.SSR
    ? Promise.resolve({ default: (() => null) as React.ComponentType<any> })
    : import('@/components/games/FruitCutterGame').then((m) => ({ default: m.FruitCutterGame }))
);
const ScopedShootingGame = React.lazy(() =>
  import.meta.env.SSR
    ? Promise.resolve({ default: (() => null) as React.ComponentType<any> })
    : import('@/components/games/ScopedShootingGame').then((m) => ({ default: m.ScopedShootingGame }))
);
const CommunityQuizPanel = React.lazy(() =>
  import.meta.env.SSR
    ? Promise.resolve({ default: (() => null) as React.ComponentType<any> })
    : import('@/components/games/CommunityQuizPanel').then((m) => ({ default: m.CommunityQuizPanel }))
);

export const Route = createFileRoute('/_student/student/games')({
  component: StudentGameModePage,
});

type PageMode = 'hub' | 'course_select' | 'subject_select' | 'level_map' | 'community_hub' | 'playing' | 'result' | 'my_stats';

function getTierRanges(maxLevel: number) {
  const ranges = [
    { id: 'all', label: `All (1–${maxLevel})`, min: 1, max: maxLevel },
    { id: '1-10', label: '1–10 · Beginner', min: 1, max: 10 },
    { id: '11-20', label: '11–20 · Basic Application', min: 11, max: 20 },
    { id: '21-30', label: '21–30 · Intermediate', min: 21, max: 30 },
    { id: '31-40', label: '31–40 · Advanced', min: 31, max: 40 },
    { id: '41-50', label: '41–50 · Expert', min: 41, max: 50 },
  ];
  if (maxLevel > 50) {
    ranges.push({ id: '51+', label: `51–${maxLevel} · Extension`, min: 51, max: maxLevel });
  }
  return ranges;
}

function StudentGameModePage() {
  const { currentUser } = useClassroomStore();
  const [mode, setMode] = useState<PageMode>('hub');
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [games, setGames] = useState<GameCatalogEntry[]>([]);
  const [courses, setCourses] = useState<GameCourseSummary[]>([]);
  const [selectedCourseId, setSelectedCourseId] = useState<string>('');
  const [subjects, setSubjects] = useState<GameSubjectSummary[]>([]);
  const [loadingSubjects, setLoadingSubjects] = useState(false);
  const [selectedSubjectId, setSelectedSubjectId] = useState<string>('general');
  const [selectedGame, setSelectedGame] = useState<GameType>('fruit_cutter');

  // Levels state
  const [levels, setLevels] = useState<GameLevelInfo[]>([]);
  const [loadingLevels, setLoadingLevels] = useState(false);
  const [tierTab, setTierTab] = useState<string>('all');
  const [briefingLevel, setBriefingLevel] = useState<GameLevelInfo | null>(null);
  const [instructionsState, setInstructionsState] = useState<{ level: GameLevelInfo; forceNew: boolean } | null>(null);
  const [startingSession, setStartingSession] = useState(false);

  // Active gameplay / results state
  const [activeSession, setActiveSession] = useState<SafeSessionState | null>(null);
  const [completedResult, setCompletedResult] = useState<SessionResultReview | null>(null);

  // Student activity & stats
  const [myProgress, setMyProgress] = useState<any>(null);
  const [loadingStats, setLoadingStats] = useState(false);

  // Persistent accessibility preferences
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    return localStorage.getItem('axon_game_sound') !== 'off';
  });
  const [reducedMotion, setReducedMotion] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('axon_game_reduced_motion') === 'on';
  });

  const toggleSound = () => {
    setSoundEnabled((prev) => {
      const next = !prev;
      try { localStorage.setItem('axon_game_sound', next ? 'on' : 'off'); } catch {}
      return next;
    });
  };
  const toggleReducedMotion = () => {
    setReducedMotion((prev) => {
      const next = !prev;
      try { localStorage.setItem('axon_game_reduced_motion', next ? 'on' : 'off'); } catch {}
      return next;
    });
  };

  const loadCatalog = useCallback(async () => {
    setLoadingCatalog(true);
    setCatalogError(null);
    try {
      const res = await gameApi.getCatalog();
      setGames(res.games || []);
      const list = res.courses || [];
      setCourses(list);
      if (list.length > 0 && !list.some((c) => c._id === selectedCourseId)) {
        setSelectedCourseId(list[0]._id);
      }
    } catch (err: any) {
      setCatalogError(err?.message || 'Failed to load Game Mode');
    } finally {
      setLoadingCatalog(false);
    }
  }, [selectedCourseId]);

  useEffect(() => {
    loadCatalog();
  }, []);

  const loadSubjects = useCallback(async (gType: GameType, progId: string): Promise<GameSubjectSummary[]> => {
    if (!progId) return [];
    setLoadingSubjects(true);
    try {
      const res = await gameApi.getSubjects(progId, gType);
      const list = res.subjects || [];
      setSubjects(list);
      return list;
    } catch (err: any) {
      toast.error(err?.message || 'Failed to load course subjects');
      setSubjects([]);
      return [];
    } finally {
      setLoadingSubjects(false);
    }
  }, []);

  const loadLevels = useCallback(async (gType: GameType, progId: string, subjId?: string): Promise<GameLevelInfo[]> => {
    if (!progId) return [];
    const effSubj = subjId ?? selectedSubjectId ?? 'general';
    setLoadingLevels(true);
    try {
      const res = await gameApi.getLevels(gType, progId, effSubj);
      const list = res.levels || [];
      setLevels(list);
      return list;
    } catch (err: any) {
      toast.error(err?.message || 'Failed to load levels');
      return [];
    } finally {
      setLoadingLevels(false);
    }
  }, [selectedSubjectId]);

  const loadMyStats = useCallback(async () => {
    setLoadingStats(true);
    try {
      const res = await gameApi.getMyProgress();
      setMyProgress(res);
    } catch (err: any) {
      toast.error(err?.message || 'Could not load activity history');
    } finally {
      setLoadingStats(false);
    }
  }, []);

  // Flow step 2 -> 3: Selecting a course opens dynamic Subject Selection Screen
  const openCourseSubjects = (gType: GameType, courseId: string) => {
    if (!courseId) {
      toast.error('Please select a course first');
      return;
    }
    setSelectedCourseId(courseId);
    setSelectedGame(gType);
    setSubjects([]);
    setMode('subject_select');
    loadSubjects(gType, courseId);
  };

  // Flow step 3 -> 4: Selecting a subject opens that subject's independent levels (1..N)
  const openGameLevelMap = (gType: GameType, overrideCourseId?: string, overrideSubjectId?: string) => {
    const cid = overrideCourseId || selectedCourseId;
    if (!cid) {
      toast.error('Please select a course first');
      return;
    }
    const sid = overrideSubjectId || selectedSubjectId || 'general';
    setSelectedCourseId(cid);
    setSelectedSubjectId(sid);
    setSelectedGame(gType);
    setTierTab('all');
    setMode('level_map');
    loadLevels(gType, cid, sid);
  };

  // Flow step 1 -> 2: Clicking ANY game opens Enrolled Course Selection Screen first!
  const openGameCard = (gType: GameType) => {
    setSelectedGame(gType);
    setMode('course_select');
  };

  const launchLevelSession = async (lvlNum: number, forceNew = false) => {
    if (!selectedCourseId) return;
    setStartingSession(true);
    try {
      const res = await gameApi.startSession({
        programId: selectedCourseId,
        subjectId: selectedSubjectId || 'general',
        gameType: selectedGame,
        levelNumber: lvlNum,
        forceNew,
      });
      setBriefingLevel(null);
      setInstructionsState(null);
      setCompletedResult(null);
      setActiveSession(res.session);
      setMode('playing');
      if (res.resumed) {
        toast.info(`Resumed your in-progress Level ${lvlNum} session`);
      }
    } catch (err: any) {
      toast.error(err?.message || 'Could not start level');
    } finally {
      setStartingSession(false);
    }
  };

  const openLevelInstructions = (lvl: GameLevelInfo, forceNew = false) => {
    setBriefingLevel(null);
    setInstructionsState({ level: lvl, forceNew });
  };

  const handleOpenNextLevelPopup = async (nextNum: number) => {
    let target = levels.find((l) => l.levelNumber === nextNum && l.unlocked);
    if (!target) {
      const fresh = await loadLevels(selectedGame, selectedCourseId, selectedSubjectId);
      target = fresh.find((l) => l.levelNumber === nextNum);
    }
    setMode('level_map');
    if (target) {
      setBriefingLevel(target);
    } else {
      toast.info(`Level ${nextNum} is not configured yet.`);
    }
  };

  const handleGameCompleted = (result: SessionResultReview) => {
    setActiveSession(null);
    setCompletedResult(result);
    setMode('result');
    loadLevels(selectedGame, selectedCourseId, selectedSubjectId);
    loadSubjects(selectedGame, selectedCourseId);
    loadCatalog();
  };

  const currentCourse = useMemo(
    () => courses.find((c) => c._id === selectedCourseId) || null,
    [courses, selectedCourseId]
  );

  const currentSubject = useMemo(
    () => subjects.find((s) => s._id === selectedSubjectId) || null,
    [subjects, selectedSubjectId]
  );

  const maxLevelNum = useMemo(
    () => Math.max(50, ...levels.map((l) => l.levelNumber)),
    [levels]
  );
  const tierRanges = useMemo(() => getTierRanges(maxLevelNum), [maxLevelNum]);
  const visibleLevels = useMemo(() => {
    const activeTier = tierRanges.find((t) => t.id === tierTab) || tierRanges[0];
    return levels.filter((l) => l.levelNumber >= activeTier.min && l.levelNumber <= activeTier.max);
  }, [levels, tierRanges, tierTab]);

  if (loadingCatalog) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-[210px] sm:h-[224px] rounded-3xl bg-[#0B1437] p-6 sm:p-8 flex flex-col justify-between">
          <div className="space-y-3">
            <div className="h-6 w-56 rounded-full bg-white/10" />
            <div className="h-9 w-80 max-w-full rounded-xl bg-white/15" />
            <div className="h-4 w-96 max-w-full rounded bg-white/10" />
          </div>
          <div className="h-8 w-64 rounded-full bg-white/10" />
        </div>
        <div className="grid gap-6 md:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-[340px] rounded-3xl bg-[#160F38]/90 border border-white/10 p-6 flex flex-col justify-between">
              <div className="space-y-4">
                <div className="h-20 w-20 rounded-2xl bg-white/10" />
                <div className="h-6 w-44 rounded bg-white/15" />
                <div className="h-12 w-full rounded bg-white/10" />
              </div>
              <div className="h-11 w-full rounded-full bg-white/15" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (catalogError) {
    return (
      <div className="rounded-3xl border border-rose-200 bg-white p-10 text-center space-y-3">
        <AlertCircle className="h-10 w-10 text-rose-500 mx-auto" />
        <h2 className="font-display text-lg font-bold text-slate-900">Unable to load Game Mode</h2>
        <p className="text-sm text-slate-500">{catalogError}</p>
        <button
          onClick={loadCatalog}
          className="inline-flex items-center gap-2 rounded-full bg-[#0B1F3A] text-white px-5 py-2 text-xs font-bold cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Retry
        </button>
      </div>
    );
  }

  // ── GAMEPLAY SCREEN (Fruit Cutter, Scoped Shooting, or Community Level Session) ─
  const goToGamesHub = () => {
    setActiveSession(null);
    setCompletedResult(null);
    setBriefingLevel(null);
    setInstructionsState(null);
    setMode('hub');
    loadCatalog();
  };

  if (mode === 'playing' && activeSession) {
    if (selectedGame === 'fruit_cutter') {
      return (
        <Suspense fallback={<div className="rounded-3xl bg-[#0B1437] p-12 text-center text-white text-sm">Loading Fruit Cutter Arena...</div>}>
          <FruitCutterGame
            initialSession={activeSession}
            courseTitle={currentCourse?.title || 'Course'}
            subjectName={currentSubject?.name || activeSession.subjectName}
            soundEnabled={soundEnabled}
            onToggleSound={toggleSound}
            reducedMotion={reducedMotion}
            onToggleReducedMotion={toggleReducedMotion}
            onCompleted={handleGameCompleted}
            onGoToGames={goToGamesHub}
            onExit={() => {
              setActiveSession(null);
              setMode('level_map');
              loadLevels(selectedGame, selectedCourseId, selectedSubjectId);
            }}
          />
        </Suspense>
      );
    }

    if (selectedGame === 'scoped_shooting') {
      return (
        <Suspense fallback={<div className="rounded-3xl bg-[#0B1437] p-12 text-center text-white text-sm">Loading 3D Precision Shooting Arena...</div>}>
          <ScopedShootingGame
            initialSession={activeSession}
            courseTitle={currentCourse?.title || 'Course'}
            subjectName={currentSubject?.name || activeSession.subjectName}
            soundEnabled={soundEnabled}
            onToggleSound={toggleSound}
            reducedMotion={reducedMotion}
            onToggleReducedMotion={toggleReducedMotion}
            onCompleted={handleGameCompleted}
            onGoToGames={goToGamesHub}
            onExit={() => {
              setActiveSession(null);
              setMode('level_map');
              loadLevels(selectedGame, selectedCourseId, selectedSubjectId);
            }}
          />
        </Suspense>
      );
    }

    // Community 50+ Level Mode clean interactive MCQ runner
    return (
      <CommunityLevelRunner
        session={activeSession}
        courseTitle={currentCourse?.title || 'Course'}
        subjectName={currentSubject?.name || activeSession.subjectName}
        soundEnabled={soundEnabled}
        onToggleSound={toggleSound}
        onCompleted={handleGameCompleted}
        onGoToGames={goToGamesHub}
        onExit={() => {
          setActiveSession(null);
          setMode('level_map');
          loadLevels('community', selectedCourseId, selectedSubjectId);
        }}
      />
    );
  }

  // ── RESULT SCREEN ─────────────────────────────────────────────────────────────
  if (mode === 'result' && completedResult) {
    return (
      <GameResultScreen
        result={completedResult}
        courseTitle={currentCourse?.title || 'Course'}
        subjectName={currentSubject?.name || completedResult.subjectName}
        levels={levels}
        retrying={startingSession}
        onRetry={() => {
          // Keep completedResult visible until launchLevelSession succeeds (avoids blank screen on API error)
          launchLevelSession(completedResult.levelNumber, true);
        }}
        onNextLevel={handleOpenNextLevelPopup}
        onBackToMap={() => {
          setCompletedResult(null);
          setMode('level_map');
          loadLevels(selectedGame, selectedCourseId, selectedSubjectId);
        }}
        onGoToGames={goToGamesHub}
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Arena Banner + Controls */}
      <div className="relative overflow-hidden rounded-3xl border border-white/15 bg-gradient-to-br from-[#0B1437] via-[#131F4E] to-[#1B123F] p-6 sm:p-8 text-white shadow-2xl">
        <div className="pointer-events-none absolute -top-24 -right-24 h-64 w-64 rounded-full bg-[#F4B400]/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 left-12 h-56 w-56 rounded-full bg-[#2D9CDB]/20 blur-3xl" />

        <div className="relative flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 rounded-full bg-white/10 border border-white/15 px-3 py-1 text-xs font-bold text-[#C5F542]">
              <Gamepad2 className="h-3.5 w-3.5" /> AxonMIT Game Mode · Multi-Course Learning Arena
            </div>
            <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight">
              Turn Medical Revision Into Play
            </h1>
            <p className="text-xs sm:text-sm text-white/75 max-w-2xl">
              Choose a game, select any of your enrolled courses, and master 50 independent levels per course (pass 6/10 correct by default to unlock the next level).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              onClick={() => {
                setMode('my_stats');
                loadMyStats();
              }}
              className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-bold transition-colors cursor-pointer ${
                mode === 'my_stats' ? 'bg-[#C5F542] text-[#0B1437]' : 'bg-white/15 hover:bg-white/25 text-white'
              }`}
            >
              <BarChart3 className="h-4 w-4" /> Course Game Progress
            </button>
            <button
              onClick={toggleReducedMotion}
              className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold border cursor-pointer ${
                reducedMotion ? 'bg-[#F4B400] text-[#0B1437] border-[#F4B400]' : 'bg-white/10 border-white/20 text-white'
              }`}
              title="Reduced Motion accessibility"
            >
              <Eye className="h-3.5 w-3.5" /> {reducedMotion ? 'Motion: Calm' : 'Motion: Full'}
            </button>
            <button
              onClick={toggleSound}
              className="inline-flex items-center gap-1.5 rounded-full bg-white/10 hover:bg-white/20 border border-white/20 px-3.5 py-2 text-xs font-semibold cursor-pointer"
            >
              {soundEnabled ? <Volume2 className="h-3.5 w-3.5 text-[#C5F542]" /> : <VolumeX className="h-3.5 w-3.5 text-white/50" />}
              {soundEnabled ? 'SFX On' : 'Muted'}
            </button>
          </div>
        </div>

        {/* Context Breadcrumb Strip (visible when inside Course Selection / Level Map / Stats) */}
        {courses.length === 0 ? (
          <div className="relative mt-5 rounded-2xl bg-amber-500/20 border border-amber-400/40 p-4 text-xs sm:text-sm text-amber-100">
            You are not enrolled in any active classrooms yet. Contact your admin to get enrolled in a course to play Game Mode.
          </div>
        ) : (
          <div className="relative mt-5 pt-4 border-t border-white/10 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs text-white/75">
              <span className="rounded-full bg-white/10 px-3 py-1 font-semibold text-white">
                Student: {currentUser?.name || 'Learner'}{currentUser?.userId ? ` (${currentUser.userId})` : ''}
              </span>
              <span className="rounded-full bg-[#2D9CDB]/25 border border-[#2D9CDB]/40 px-3 py-1 font-semibold text-sky-200">
                {courses.length} Enrolled Course{courses.length === 1 ? '' : 's'}
              </span>
              {(mode === 'level_map' || mode === 'subject_select' || mode === 'community_hub') && currentCourse && (
                <span className="rounded-full bg-[#F4B400] text-[#0B1437] px-3 py-1 font-extrabold">
                  Course: {currentCourse.title}
                </span>
              )}
              {mode === 'level_map' && currentSubject && (
                <span className="rounded-full bg-emerald-400/25 border border-emerald-300/40 text-emerald-100 px-3 py-1 font-bold">
                  Subject: {currentSubject.name}
                </span>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {mode === 'level_map' && (
                <button
                  onClick={() => {
                    setMode('subject_select');
                    loadSubjects(selectedGame, selectedCourseId);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white/15 hover:bg-white/25 px-3.5 py-1.5 text-xs font-bold cursor-pointer"
                >
                  <Layers className="h-3.5 w-3.5" /> Switch Subject
                </button>
              )}
              {(mode === 'level_map' || mode === 'subject_select' || mode === 'community_hub') && (
                <button
                  onClick={() => setMode('course_select')}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white/15 hover:bg-white/25 px-3.5 py-1.5 text-xs font-bold cursor-pointer"
                >
                  <BookOpen className="h-3.5 w-3.5" /> Switch Course
                </button>
              )}
              {mode !== 'hub' && (
                <button
                  onClick={() => setMode('hub')}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white/15 hover:bg-white/25 px-4 py-1.5 text-xs font-bold cursor-pointer"
                >
                  <ChevronLeft className="h-3.5 w-3.5" /> All Games
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ── STEP 1: LANDING HUB — 3 DEDICATED GAME APPLICATION LOGOS ────────────── */}
      {mode === 'hub' && (
        <div className="grid gap-6 md:grid-cols-3">
          {games.map((g) => {
            const gType = g.gameType;
            const totalPassedAcrossCourses = courses.reduce(
              (sum, c) => sum + (c.gameStats?.[gType]?.completedLevels || 0),
              0
            );
            const totalLevelsAcrossCourses = courses.reduce(
              (sum, c) => sum + (c.gameStats?.[gType]?.totalLevels || 50),
              0
            );
            const totalPtsAcrossCourses = courses.reduce(
              (sum, c) => sum + (c.gameStats?.[gType]?.totalPoints || 0),
              0
            );

            const theme = gType === 'fruit_cutter'
              ? {
                  grad: 'from-[#160F38] via-[#26164D] to-[#111936]',
                  accent: 'text-[#C5F542]',
                  badgeBg: 'bg-orange-500/20 text-orange-300 border-orange-400/30',
                  btnBg: 'bg-[#C5F542] text-[#0B1437]',
                  logo: <FruitCutterLogo className="h-20 w-20 sm:h-24 sm:w-24 drop-shadow-xl transition-transform duration-300 group-hover:scale-105 group-hover:-rotate-2" />,
                }
              : gType === 'scoped_shooting'
                ? {
                    grad: 'from-[#07193B] via-[#0F2C5E] to-[#08142E]',
                    accent: 'text-[#38BDF8]',
                    badgeBg: 'bg-sky-500/20 text-sky-300 border-sky-400/30',
                    btnBg: 'bg-[#2D9CDB] text-white',
                    logo: <PrecisionShootingLogo className="h-20 w-20 sm:h-24 sm:w-24 drop-shadow-xl transition-transform duration-300 group-hover:scale-105" />,
                  }
                : {
                    grad: 'from-[#1B1242] via-[#2D1B69] to-[#120B30]',
                    accent: 'text-[#F4B400]',
                    badgeBg: 'bg-amber-400/20 text-amber-300 border-amber-400/30',
                    btnBg: 'bg-[#F4B400] text-[#0B1437]',
                    logo: <CommunityQuizLogo className="h-20 w-20 sm:h-24 sm:w-24 drop-shadow-xl transition-transform duration-300 group-hover:scale-105 group-hover:rotate-2" />,
                  };

            return (
              <div
                key={gType}
                onClick={() => g.enabled && courses.length > 0 && openGameCard(gType)}
                className={`group rounded-3xl border border-white/10 bg-gradient-to-br ${theme.grad} p-6 text-white shadow-xl flex flex-col justify-between transition-all duration-200 ${
                  g.enabled && courses.length > 0 ? 'cursor-pointer hover:-translate-y-1.5 hover:shadow-2xl active:scale-[0.99]' : 'opacity-75'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    {theme.logo}
                    <span className={`rounded-full border px-3 py-1 text-[11px] font-bold ${theme.badgeBg}`}>
                      {courses.length} Course{courses.length === 1 ? '' : 's'}
                    </span>
                  </div>

                  <h2 className="mt-5 font-display text-xl sm:text-2xl font-extrabold">
                    {gType === 'scoped_shooting' ? 'Precision Shooting Quiz' : g.title}
                  </h2>
                  <p className="mt-2 text-xs sm:text-sm text-white/75 leading-relaxed">{g.description}</p>

                  <div className="mt-5 grid grid-cols-3 gap-2 rounded-2xl bg-black/25 border border-white/10 p-3 text-center">
                    <div>
                      <div className="text-[10px] uppercase text-white/50">Levels</div>
                      <div className={`font-display text-base font-extrabold ${theme.accent}`}>
                        50 / Course
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase text-white/50">Cleared</div>
                      <div className="font-display text-base font-extrabold text-white">
                        {totalPassedAcrossCourses}/{Math.max(50, totalLevelsAcrossCourses)}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] uppercase text-white/50">Points</div>
                      <div className="font-display text-base font-extrabold text-[#F4B400]">
                        {totalPtsAcrossCourses}
                      </div>
                    </div>
                  </div>
                </div>

                <div className="mt-5 pt-4 border-t border-white/10">
                  {g.enabled && courses.length > 0 ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openGameCard(gType);
                      }}
                      className={`w-full inline-flex items-center justify-center gap-2 rounded-full py-3 px-5 text-sm font-extrabold shadow-lg transition-transform group-hover:scale-[1.02] cursor-pointer ${theme.btnBg}`}
                    >
                      <Play className="h-4 w-4 fill-current" />
                      {gType === 'community' ? 'Play / Upload Questions' : 'Play Now'}
                    </button>
                  ) : (
                    <div className="w-full rounded-full bg-white/10 py-2.5 text-center text-xs font-semibold text-white/60">
                      {courses.length === 0 ? 'Enroll in a course to play' : 'Currently Disabled'}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ── STEP 2: ENROLLED COURSE SELECTION BEFORE GAMEPLAY ─────────────────── */}
      {mode === 'course_select' && (
        <div className="rounded-3xl border border-slate-200 bg-white p-5 sm:p-7 shadow-sm space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
            <div className="flex items-center gap-4">
              {selectedGame === 'fruit_cutter' ? (
                <FruitCutterLogo className="h-14 w-14 shrink-0" />
              ) : selectedGame === 'scoped_shooting' ? (
                <PrecisionShootingLogo className="h-14 w-14 shrink-0" />
              ) : (
                <CommunityQuizLogo className="h-14 w-14 shrink-0" />
              )}
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#2D9CDB]">
                  Step 2 · Choose Your Course
                </div>
                <h2 className="font-display text-xl sm:text-2xl font-extrabold text-[#0B1F3A]">
                  {selectedGame === 'scoped_shooting'
                    ? 'Precision Shooting Quiz'
                    : games.find((g) => g.gameType === selectedGame)?.title}
                </h2>
                <p className="text-xs sm:text-sm text-slate-500">
                  Student: <strong>{currentUser?.name}</strong> — Only your enrolled courses appear below. Progress & questions stay strictly separate per course.
                </p>
              </div>
            </div>
            <button
              onClick={() => setMode('hub')}
              className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 hover:bg-slate-200 px-4 py-2 text-xs font-bold text-slate-700 cursor-pointer"
            >
              <ChevronLeft className="h-4 w-4" /> Choose Another Game
            </button>
          </div>

          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {courses.map((c, idx) => {
              const allowed = c.allowedGames.includes(selectedGame);
              const gs = c.gameStats?.[selectedGame] || {
                completedLevels: 0,
                totalLevels: 50,
                readyLevelsCount: 0,
                currentUnlockedLevel: 1,
                totalPoints: 0,
                bestScore: 0,
                accuracyPercent: 0,
              };
              const totalLvls = gs.totalLevels || 50;
              const pct = Math.min(100, Math.round((gs.completedLevels / totalLvls) * 100));
              const colors = [
                'from-sky-500 to-indigo-600',
                'from-amber-400 to-orange-500',
                'from-emerald-500 to-teal-600',
                'from-fuchsia-500 to-purple-600',
              ];

              return (
                <div
                  key={c._id}
                  className="rounded-2xl border border-slate-200 bg-slate-50/70 hover:bg-white hover:shadow-lg transition-all p-5 flex flex-col justify-between space-y-4"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className={`h-12 w-12 rounded-2xl bg-gradient-to-br ${colors[idx % colors.length]} grid place-items-center text-white font-display font-black text-lg shadow`}>
                        {c.title.slice(0, 2).toUpperCase()}
                      </div>
                      <span className="rounded-full bg-[#0B1F3A] text-[#F4B400] px-3 py-1 text-[11px] font-extrabold">
                        Lvl {gs.currentUnlockedLevel} Unlocked
                      </span>
                    </div>

                    <div>
                      <h3 className="font-display text-lg font-extrabold text-[#0B1F3A]">{c.title}</h3>
                      <p className="text-xs text-slate-500">
                        {c.category || 'Medical Curriculum'} · {c.approvedQuestionCount ?? 0} verified Qs · {gs.readyLevelsCount ?? 0}/{totalLvls} levels ready
                      </p>
                    </div>

                    <div>
                      <div className="flex justify-between text-[11px] font-bold text-slate-600 mb-1">
                        <span>Course Progress</span>
                        <span>{gs.completedLevels} / {totalLvls} Levels</span>
                      </div>
                      <div className="h-2.5 w-full rounded-full bg-slate-200 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-[#2D9CDB] to-emerald-500 transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2 rounded-xl bg-white border border-slate-200 p-2.5 text-center text-xs">
                      <div>
                        <div className="text-[10px] text-slate-400">Ready Lvls</div>
                        <div className="font-bold text-[#0B1F3A]">{gs.readyLevelsCount ?? 0}</div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-400">Best Score</div>
                        <div className="font-bold text-emerald-700">{gs.bestScore ?? 0}/{c.rules.questionsPerLevel}</div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-400">Score Pts</div>
                        <div className="font-bold text-amber-600">{gs.totalPoints}</div>
                      </div>
                    </div>
                  </div>

                  {allowed ? (
                    selectedGame === 'community' ? (
                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <button
                          onClick={() => openCourseSubjects('community', c._id)}
                          className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[#0B1F3A] hover:bg-[#143058] text-white py-2.5 px-3 text-xs font-extrabold cursor-pointer"
                        >
                          <Layers className="h-3.5 w-3.5" /> Select Subject
                        </button>
                        <button
                          onClick={() => {
                            setSelectedCourseId(c._id);
                            setMode('community_hub');
                          }}
                          className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[#F4B400] hover:brightness-105 text-[#0B1437] py-2.5 px-3 text-xs font-extrabold cursor-pointer"
                        >
                          Upload & Feed <ArrowRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : (
                      <button
                        onClick={() => openCourseSubjects(selectedGame, c._id)}
                        className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-[#0B1F3A] hover:bg-[#132C4E] text-white py-3 px-4 text-xs sm:text-sm font-extrabold shadow cursor-pointer"
                      >
                        <Layers className="h-4 w-4 text-[#F4B400]" />
                        Choose Subject
                      </button>
                    )
                  ) : (
                    <div className="rounded-full bg-slate-200 py-2.5 text-center text-xs font-semibold text-slate-500">
                      Not enabled for this course
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── STEP 3: DYNAMIC SUBJECT SELECTION (ACTUAL COURSE SUBJECTS FROM DB) ─── */}
      {mode === 'subject_select' && (
        <div className="rounded-3xl border border-slate-200 bg-white p-5 sm:p-7 shadow-sm space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
            <div className="flex items-center gap-3.5">
              <div className="grid h-12 w-12 place-items-center rounded-2xl bg-[#0B1F3A] text-[#F4B400] shrink-0">
                <Layers className="h-6 w-6" />
              </div>
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#2D9CDB]">
                  Step 3 · Choose a Subject in {currentCourse?.title}
                </div>
                <h2 className="font-display text-xl sm:text-2xl font-extrabold text-[#0B1F3A]">
                  {selectedGame === 'scoped_shooting'
                    ? 'Precision Shooting Quiz'
                    : games.find((g) => g.gameType === selectedGame)?.title}{' '}
                  — Subjects
                </h2>
                <p className="text-xs sm:text-sm text-slate-500">
                  Every subject keeps its own separate levels, questions, and independent progress.
                </p>
              </div>
            </div>
            <button
              onClick={() => setMode('course_select')}
              className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 hover:bg-slate-200 px-4 py-2 text-xs font-bold text-slate-700 cursor-pointer"
            >
              <ChevronLeft className="h-4 w-4" /> Back to Courses
            </button>
          </div>

          {loadingSubjects ? (
            <div className="py-12 text-center text-sm text-slate-500">Loading subjects & level readiness...</div>
          ) : subjects.length === 0 ? (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 p-8 text-center space-y-2">
              <AlertCircle className="h-8 w-8 text-amber-500 mx-auto" />
              <p className="text-sm font-bold text-amber-900">No subjects configured for this course yet.</p>
              <p className="text-xs text-amber-800/80">Ask Staff/Admin to sync subjects from course folders or add subjects in Game Management.</p>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {subjects.map((subj) => {
                const totalLvls = subj.totalLevels || 50;
                const pct = totalLvls > 0 ? Math.min(100, Math.round((subj.completedLevels / totalLvls) * 100)) : 0;
                return (
                  <div
                    key={subj._id}
                    className={`rounded-2xl border p-5 flex flex-col justify-between space-y-4 transition-all hover:shadow-md ${
                      subj.isGeneral
                        ? 'border-[#F4B400]/50 bg-amber-50/40'
                        : 'border-slate-200 bg-slate-50/60 hover:bg-white'
                    }`}
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                          subj.isGeneral
                            ? 'bg-amber-200/70 text-amber-900'
                            : 'bg-sky-100 text-sky-800'
                        }`}>
                          {subj.isGeneral ? 'Existing Course Bank' : 'Subject'}
                        </span>
                        <span className="rounded-full bg-[#0B1F3A] text-[#F4B400] px-2.5 py-0.5 text-[10px] font-extrabold whitespace-nowrap">
                          Lvl {subj.currentUnlockedLevel} Unlocked
                        </span>
                      </div>

                      <div>
                        <h3 className="font-display text-base sm:text-lg font-extrabold text-[#0B1F3A] break-words">
                          {subj.name}
                        </h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {subj.approvedQuestionCount} approved Qs · {subj.readyLevelsCount}/{totalLvls} levels ready
                        </p>
                      </div>

                      <div>
                        <div className="flex justify-between text-[11px] font-bold text-slate-600 mb-1">
                          <span>Subject Progress</span>
                          <span>{subj.completedLevels}/{totalLvls}</span>
                        </div>
                        <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-[#2D9CDB] to-emerald-500 transition-all"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-2 rounded-xl bg-white border border-slate-200 p-2 text-center text-xs">
                        <div>
                          <div className="text-[10px] text-slate-400">Ready</div>
                          <div className="font-bold text-[#0B1F3A]">{subj.readyLevelsCount}</div>
                        </div>
                        <div>
                          <div className="text-[10px] text-slate-400">Best</div>
                          <div className="font-bold text-emerald-700">{subj.bestScore}</div>
                        </div>
                        <div>
                          <div className="text-[10px] text-slate-400">Points</div>
                          <div className="font-bold text-amber-600">{subj.totalPoints}</div>
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => openGameLevelMap(selectedGame, selectedCourseId, subj._id)}
                      className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-[#0B1F3A] hover:bg-[#143058] text-white py-2.5 px-4 text-xs font-extrabold shadow cursor-pointer"
                    >
                      <Play className="h-3.5 w-3.5 fill-[#F4B400] text-[#F4B400]" />
                      View Levels ({totalLvls})
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ── COMMUNITY HUB ─────────────────────────────────────────────────────── */}
      {mode === 'community_hub' && (
        <Suspense fallback={<div className="rounded-3xl bg-white border border-slate-200 p-10 text-center text-sm text-slate-500">Loading Community Quiz Hub...</div>}>
          <CommunityQuizPanel
            courses={courses}
            selectedCourseId={selectedCourseId}
            soundEnabled={soundEnabled}
            onPlayLevelMap={() => openCourseSubjects('community', selectedCourseId)}
          />
        </Suspense>
      )}

      {/* ── DYNAMIC SUBJECT LEVEL MAP (LEVELS 1-50 & 51+) ─────────────────────── */}
      {mode === 'level_map' && (
        <div className="rounded-3xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-xl sm:text-2xl font-bold text-[#0B1F3A]">
                {selectedGame === 'scoped_shooting' ? 'Precision Shooting Quiz' : games.find((g) => g.gameType === selectedGame)?.title} — {currentSubject?.name || 'Subject'} Levels
              </h2>
              <p className="text-xs sm:text-sm text-slate-500">
                {levels.length} configured levels for <strong>{currentCourse?.title}</strong> · <strong>{currentSubject?.name || 'Course Bank'}</strong> ({levels.filter((l) => l.passed).length}/{levels.length} completed ·{' '}
                {levels.filter((l) => l.isContentReady).length} content-ready).
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {tierRanges.map((t) => (
                <button
                  key={t.id}
                  onClick={() => setTierTab(t.id)}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition-colors cursor-pointer ${
                    tierTab === t.id ? 'bg-[#0B1F3A] text-[#F4B400]' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          {loadingLevels ? (
            <div className="py-12 text-center text-slate-500 text-sm">Loading levels 1–50 & readiness status...</div>
          ) : (
            <div className="max-h-[580px] overflow-y-auto pr-1">
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3.5">
                {visibleLevels.map((lvl) => {
                  const isCurrentHighlight = lvl.unlocked && !lvl.passed;
                  const badgeStyle =
                    lvl.studentState === 'passed'
                      ? 'border-emerald-400 bg-emerald-50/70 text-emerald-900'
                      : lvl.studentState === 'in_progress'
                        ? 'border-sky-400 bg-sky-50 text-sky-950 ring-2 ring-sky-300'
                        : lvl.studentState === 'available'
                          ? 'border-[#F4B400] bg-amber-50/80 text-[#0B1F3A] ring-2 ring-[#F4B400]/60 shadow-sm hover:shadow-md'
                          : lvl.studentState === 'content_not_ready'
                            ? 'border-amber-200 bg-amber-50/30 text-slate-600'
                            : 'border-slate-200 bg-slate-100/70 text-slate-400 opacity-80';

                  return (
                    <button
                      key={lvl._id}
                      disabled={!lvl.unlocked && !lvl.passed}
                      onClick={() => setBriefingLevel(lvl)}
                      className={`text-left rounded-2xl border p-4 transition-all flex flex-col justify-between min-h-[138px] ${badgeStyle} ${
                        lvl.unlocked ? 'cursor-pointer hover:-translate-y-0.5' : 'cursor-not-allowed'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <span className="font-display text-lg font-extrabold block">
                            Lvl {lvl.levelNumber}
                          </span>
                          {isCurrentHighlight && lvl.isContentReady && (
                            <span className="inline-block rounded bg-[#F4B400] text-[#0B1437] px-1.5 py-0.5 text-[9px] font-black uppercase">
                              Current
                            </span>
                          )}
                        </div>
                      {lvl.passed ? (
                        <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
                      ) : !lvl.unlocked ? (
                        <Lock className="h-4 w-4 text-slate-400 shrink-0" />
                      ) : lvl.studentState === 'in_progress' ? (
                        <Clock className="h-4 w-4 text-sky-600 shrink-0" />
                      ) : (
                        <Play className="h-4 w-4 text-[#B8870A] fill-current shrink-0" />
                      )}
                      </div>

                      <div className="mt-2 space-y-1">
                        <div className="text-xs font-bold truncate">{lvl.title}</div>
                        {lvl.studentState === 'passed' && lvl.progress && (
                          <div className="text-[11px] font-mono text-emerald-700">
                            Best: {lvl.progress.bestScore}/{lvl.questionsRequired} ({lvl.progress.bestAccuracy}%)
                          </div>
                        )}
                        {lvl.studentState === 'in_progress' && (
                          <div className="text-[11px] font-bold text-sky-700">
                            Resume ({lvl.activeAnsweredCount}/{lvl.questionsRequired})
                          </div>
                        )}
                        {lvl.studentState === 'available' && (
                          <div className="text-[11px] font-semibold text-[#B8870A]">
                            Ready · {lvl.questionsRequired} Qs
                          </div>
                        )}
                        {lvl.studentState === 'content_not_ready' && (
                          <div className="text-[11px] font-medium text-amber-700">
                            Content Not Ready ({lvl.availableQuestionCount}/{lvl.questionsRequired})
                          </div>
                        )}
                        {lvl.studentState === 'locked' && (
                          <div className="text-[11px]">Locked</div>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── MY GAME ACTIVITY STATS ────────────────────────────────────────────── */}
      {mode === 'my_stats' && (
        <div className="space-y-5">
          {loadingStats || !myProgress ? (
            <div className="rounded-3xl bg-white border border-slate-200 p-10 text-center text-sm text-slate-500">
              Loading your game activity...
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
                {[
                  { label: 'Total Games Played', val: myProgress.summary.totalGamesPlayed },
                  { label: 'Completed Levels', val: myProgress.summary.completedLevels },
                  { label: 'Accuracy', val: `${myProgress.summary.accuracyPercent}%` },
                  { label: 'Total Points', val: myProgress.summary.totalPoints },
                  { label: 'Fruit Cutter Played', val: myProgress.summary.byGame?.fruit_cutter || 0 },
                  { label: 'Precision Shooting Played', val: myProgress.summary.byGame?.scoped_shooting || 0 },
                  { label: 'Community Qs Solved', val: myProgress.summary.byGame?.community || 0 },
                  { label: 'Best Score', val: myProgress.summary.bestScore },
                ].map((k) => (
                  <div key={k.label} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
                    <div className="text-[11px] uppercase tracking-wider text-slate-400">{k.label}</div>
                    <div className="mt-1.5 font-display text-2xl font-extrabold text-[#0B1F3A]">{k.val}</div>
                  </div>
                ))}
              </div>

              <StudentCourseProgressSection
                courseWiseProgress={myProgress.courseWiseProgress || []}
                onLaunchCourseGame={(progId, gType) => openGameLevelMap(gType, progId)}
              />

              <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
                <h3 className="font-display text-lg font-bold text-[#0B1F3A]">Recent Game Sessions</h3>
                {myProgress.recentSessions?.length === 0 ? (
                  <p className="text-sm text-slate-500 py-4">No completed or active game sessions yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 text-left text-[11px] uppercase text-slate-500">
                          <th className="py-2 pr-3">Course</th>
                          <th className="py-2 pr-3">Game</th>
                          <th className="py-2 pr-3">Level</th>
                          <th className="py-2 pr-3">Score</th>
                          <th className="py-2">Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {myProgress.recentSessions.map((s: any) => (
                          <tr key={s.sessionId} className="border-b border-slate-100">
                            <td className="py-2.5 pr-3 font-semibold">{s.course}</td>
                            <td className="py-2.5 pr-3 capitalize">{s.gameType.replace('_', ' ')}</td>
                            <td className="py-2.5 pr-3 font-mono">Level {s.levelNumber}</td>
                            <td className="py-2.5 pr-3 font-mono">
                              {s.score?.correctCount ?? 0}/{s.totalQuestions}
                            </td>
                            <td className="py-2.5">
                              <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                                s.status === 'in_progress'
                                  ? 'bg-sky-100 text-sky-700'
                                  : s.score?.passed
                                    ? 'bg-emerald-100 text-emerald-700'
                                    : 'bg-amber-100 text-amber-800'
                              }`}>
                                {s.status === 'in_progress' ? 'In Progress' : s.score?.passed ? 'Passed' : 'Completed'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* ── STEP 4: PRE-PLAY LEVEL INFORMATION POPUP ──────────────────────────── */}
      {briefingLevel && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-sm p-4"
          onClick={() => setBriefingLevel(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-lg w-full max-h-[90vh] overflow-y-auto rounded-3xl bg-[#0B1437] border border-white/15 p-6 text-white shadow-2xl space-y-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-[#F4B400] text-[#0B1437] px-3 py-0.5 text-xs font-black">
                    Level {briefingLevel.levelNumber}
                  </span>
                  <span className="rounded-full bg-white/10 text-sky-200 px-3 py-0.5 text-xs font-bold">
                    {briefingLevel.tierLabel}
                  </span>
                  {briefingLevel.passed && (
                    <span className="rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 px-2.5 py-0.5 text-[11px] font-bold inline-flex items-center gap-1">
                      <CheckCircle2 className="h-3 w-3" /> Passed
                    </span>
                  )}
                </div>
                <h3 className="font-display text-2xl font-extrabold pt-1">{briefingLevel.title}</h3>
                <p className="text-xs sm:text-sm text-white/75">{briefingLevel.description}</p>
              </div>
              <button
                type="button"
                onClick={() => setBriefingLevel(null)}
                className="rounded-full bg-white/10 hover:bg-white/20 px-3 py-1.5 text-white/80 text-xs font-bold cursor-pointer shrink-0"
              >
                Close
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 rounded-2xl bg-white/10 border border-white/10 p-3.5 text-xs">
              <div className="rounded-xl bg-black/20 p-2.5">
                <div className="text-white/55 text-[10px] uppercase tracking-wider">Level Number</div>
                <div className="font-display font-extrabold text-base mt-0.5">#{briefingLevel.levelNumber}</div>
              </div>
              <div className="rounded-xl bg-black/20 p-2.5">
                <div className="text-white/55 text-[10px] uppercase tracking-wider">Difficulty</div>
                <div className="font-bold text-sm mt-0.5 text-sky-200 leading-tight">{briefingLevel.difficultyFocus || briefingLevel.tierLabel}</div>
              </div>
              <div className="rounded-xl bg-black/20 p-2.5">
                <div className="text-white/55 text-[10px] uppercase tracking-wider">Questions</div>
                <div className="font-display font-extrabold text-base mt-0.5">{briefingLevel.questionsRequired}</div>
              </div>
              <div className="rounded-xl bg-black/20 p-2.5">
                <div className="text-white/55 text-[10px] uppercase tracking-wider">Time Limit</div>
                <div className="font-display font-extrabold text-base mt-0.5">
                  {briefingLevel.timePerQuestionSec > 0 ? `${briefingLevel.timePerQuestionSec}s / Q` : 'Untimed'}
                </div>
              </div>
              <div className="rounded-xl bg-black/20 p-2.5 col-span-2 sm:col-span-2">
                <div className="text-white/55 text-[10px] uppercase tracking-wider">Passing Criteria</div>
                <div className="font-display font-extrabold text-base mt-0.5 text-[#C5F542]">
                  {briefingLevel.passMarkCount} / {briefingLevel.questionsRequired} correct to unlock Level {briefingLevel.levelNumber + 1}
                </div>
              </div>
            </div>

            {briefingLevel.progress && briefingLevel.progress.attemptsCount > 0 && (
              <div className="rounded-xl bg-emerald-500/10 border border-emerald-400/25 px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 text-emerald-100">
                <span>
                  Best Score: <strong>{briefingLevel.progress.bestScore}/{briefingLevel.questionsRequired}</strong> ({briefingLevel.progress.bestAccuracy}%)
                </span>
                <span>Attempts: <strong>{briefingLevel.progress.attemptsCount}</strong></span>
              </div>
            )}

            {!briefingLevel.isContentReady && (
              <div className="rounded-xl bg-amber-500/20 border border-amber-400/40 p-3.5 text-xs text-amber-100 space-y-1">
                <div className="font-bold text-amber-300">More Verified Questions Needed</div>
                <p>
                  Level {briefingLevel.levelNumber} requires <strong>{briefingLevel.questionsRequired}</strong> approved questions for{' '}
                  <strong>{currentCourse?.title}</strong> (currently <strong>{briefingLevel.availableQuestionCount}</strong> ready
                  {typeof briefingLevel.pendingApprovalCount === 'number' && briefingLevel.pendingApprovalCount > 0
                    ? ` · ${briefingLevel.pendingApprovalCount} awaiting Staff/Admin approval`
                    : ''}
                  ). Ask your Staff/Admin to approve or import questions from course PDFs.
                </p>
              </div>
            )}

            <div className="pt-2 border-t border-white/10 flex flex-wrap items-center justify-end gap-2.5">
              <button
                id="btn-cancel-level"
                type="button"
                onClick={() => setBriefingLevel(null)}
                className="rounded-full bg-white/10 hover:bg-white/20 text-white px-5 py-3 text-sm font-bold cursor-pointer"
              >
                Cancel / Back
              </button>

              {briefingLevel.isContentReady ? (
                briefingLevel.activeSessionId ? (
                  <>
                    <button
                      id="btn-resume-level"
                      type="button"
                      disabled={startingSession}
                      onClick={() => openLevelInstructions(briefingLevel, false)}
                      className="rounded-full bg-[#2D9CDB] hover:brightness-110 text-white px-5 py-3 text-sm font-extrabold cursor-pointer"
                    >
                      Resume ({briefingLevel.activeAnsweredCount}/{briefingLevel.questionsRequired})
                    </button>
                    <button
                      id="btn-start-playing"
                      type="button"
                      disabled={startingSession}
                      onClick={() => openLevelInstructions(briefingLevel, true)}
                      className="inline-flex items-center justify-center gap-2 rounded-full bg-[#C5F542] hover:brightness-105 text-[#0B1437] px-6 py-3 text-sm font-black shadow-lg cursor-pointer"
                    >
                      <Play className="h-4 w-4 fill-current" /> START PLAYING
                    </button>
                  </>
                ) : (
                  <button
                    id="btn-start-playing"
                    type="button"
                    disabled={startingSession}
                    onClick={() => openLevelInstructions(briefingLevel, false)}
                    className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 rounded-full bg-[#C5F542] hover:brightness-105 text-[#0B1437] px-7 py-3 text-sm font-black shadow-lg cursor-pointer"
                  >
                    <Play className="h-4 w-4 fill-current" /> START PLAYING
                  </button>
                )
              ) : (
                <button
                  id="btn-start-playing"
                  type="button"
                  disabled
                  className="inline-flex items-center justify-center gap-2 rounded-full bg-white/10 text-white/45 px-6 py-3 text-sm font-extrabold cursor-not-allowed"
                >
                  <Lock className="h-4 w-4" /> START PLAYING (Needs {briefingLevel.questionsRequired - briefingLevel.availableQuestionCount} More Qs)
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── STEP 5: GAME INSTRUCTIONS SCREEN (Timer does NOT start yet!) ───────── */}
      {instructionsState && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
          onClick={() => {
            if (!startingSession) setInstructionsState(null);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-lg w-full max-h-[90vh] overflow-y-auto rounded-3xl bg-gradient-to-br from-[#0B1437] via-[#131F4E] to-[#1A1038] border border-white/15 p-6 text-white shadow-2xl space-y-5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="rounded-full bg-sky-500/20 border border-sky-400/35 text-sky-200 px-3 py-1 text-xs font-bold">
                How to Play · Level {instructionsState.level.levelNumber}
              </span>
              <span className="rounded-full bg-white/10 text-[#F4B400] px-3 py-1 text-[11px] font-bold">
                {currentCourse?.title}
              </span>
            </div>

            <div className="flex items-center gap-3.5">
              {selectedGame === 'fruit_cutter' ? (
                <FruitCutterLogo className="h-14 w-14 shrink-0" />
              ) : selectedGame === 'scoped_shooting' ? (
                <PrecisionShootingLogo className="h-14 w-14 shrink-0" />
              ) : (
                <CommunityQuizLogo className="h-14 w-14 shrink-0" />
              )}
              <div>
                <h3 className="font-display text-2xl font-extrabold">
                  {selectedGame === 'fruit_cutter'
                    ? 'Fruit Cutter Quiz Instructions'
                    : selectedGame === 'scoped_shooting'
                      ? 'Precision Shooting Quiz Instructions'
                      : 'Community Quiz Instructions'}
                </h3>
                <p className="text-xs text-white/70 mt-0.5">
                  {instructionsState.level.activeSessionId && !instructionsState.forceNew
                    ? 'Your session resumes right where you left off.'
                    : 'Timer starts only when you click Start Game below.'}
                </p>
              </div>
            </div>

            <ul className="space-y-2.5 text-xs sm:text-sm text-white/90">
              {(selectedGame === 'fruit_cutter'
                ? [
                    'Read the question displayed at the top of the arena.',
                    'Four rising fruits (Orange, Apple, Banana, Mango) carry options A, B, C, and D.',
                    'Swipe with your finger on mobile or drag with your mouse across the correct fruit to slice it.',
                    'Only your first slice counts per question — score +1 for each correct slice.',
                  ]
                : selectedGame === 'scoped_shooting'
                  ? [
                      'Read the question at the top and review the 4 options (A–D) below the 3D arena.',
                      'Aim manually with your mouse (desktop), finger drag or D-pad (mobile), or arrow keys.',
                      'Hovering onto any board auto-zooms the scope smoothly — you can also toggle Scope View manually.',
                      'Auto-scope never shoots for you: tap Fire Shot, click the board, or press Space to fire manually.',
                    ]
                  : [
                      'Each question comes from your selected course’s approved Community & Question Bank pool.',
                      'Read the question carefully and tap or click one option (A, B, C, or D).',
                      'Instant feedback and explanations appear after each answer before moving on.',
                      `Answer at least ${instructionsState.level.passMarkCount}/${instructionsState.level.questionsRequired} correctly to unlock Level ${instructionsState.level.levelNumber + 1}.`,
                    ]
              ).map((tip, idx) => (
                <li key={idx} className="flex items-start gap-2.5 rounded-xl bg-white/8 border border-white/10 px-3.5 py-2.5">
                  <span className="grid h-5 w-5 place-items-center rounded-full bg-[#C5F542] text-[#0B1437] text-[11px] font-black shrink-0 mt-0.5">
                    {idx + 1}
                  </span>
                  <span className="leading-snug">{tip}</span>
                </li>
              ))}
            </ul>

            <div className="rounded-xl bg-amber-500/15 border border-amber-400/30 px-3.5 py-2.5 text-xs text-amber-100 flex items-center gap-2">
              <Clock className="h-4 w-4 text-[#F4B400] shrink-0" />
              <span>
                {instructionsState.level.timePerQuestionSec > 0
                  ? `${instructionsState.level.timePerQuestionSec}s per question · Pass mark: ${instructionsState.level.passMarkCount}/${instructionsState.level.questionsRequired}`
                  : `Untimed · Pass mark: ${instructionsState.level.passMarkCount}/${instructionsState.level.questionsRequired}`}
              </span>
            </div>

            <div className="pt-2 border-t border-white/10 flex flex-wrap items-center justify-end gap-2.5">
              <button
                id="btn-instructions-back"
                type="button"
                disabled={startingSession}
                onClick={() => {
                  const lvl = instructionsState.level;
                  setInstructionsState(null);
                  setBriefingLevel(lvl);
                }}
                className="rounded-full bg-white/10 hover:bg-white/20 text-white px-5 py-3 text-sm font-bold cursor-pointer disabled:opacity-50"
              >
                Back
              </button>
              <button
                id="btn-instructions-start"
                type="button"
                disabled={startingSession}
                onClick={() => launchLevelSession(instructionsState.level.levelNumber, instructionsState.forceNew)}
                className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 rounded-full bg-[#C5F542] hover:brightness-105 text-[#0B1437] px-7 py-3 text-sm font-black shadow-lg cursor-pointer disabled:opacity-60"
              >
                {startingSession ? (
                  <><RefreshCw className="h-4 w-4 animate-spin" /> Starting...</>
                ) : (
                  <><Check className="h-4 w-4" /> Continue &amp; Start Game</>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Clean interactive runner when playing Community Quiz in 50+ Level Mode */
function CommunityLevelRunner({
  session: initSession,
  courseTitle,
  subjectName,
  soundEnabled,
  onToggleSound,
  onCompleted,
  onGoToGames,
  onExit,
}: {
  session: SafeSessionState;
  courseTitle: string;
  subjectName?: string;
  soundEnabled: boolean;
  onToggleSound: () => void;
  onCompleted: (result: SessionResultReview) => void;
  onGoToGames: () => void;
  onExit: () => void;
}) {
  const [session, setSession] = useState(initSession);
  const [feedback, setFeedback] = useState<any>(null);
  const [submitting, setSubmitting] = useState(false);
  const [combo, setCombo] = useState(0);
  const [finalizing, setFinalizing] = useState(false);
  const [finalizeError, setFinalizeError] = useState<string | null>(null);
  const [timeLeft, setTimeLeft] = useState(initSession.currentQuestion?.remainingSec ?? initSession.settingsSnapshot.timePerQuestionSec);
  const lockRef = React.useRef(false);
  const qStartRef = React.useRef(Date.now());
  const mountedRef = React.useRef(true);
  const advanceTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const q = session.currentQuestion;
  const limit = session.settingsSnapshot.timePerQuestionSec;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (advanceTimerRef.current) clearTimeout(advanceTimerRef.current);
    };
  }, []);

  useEffect(() => {
    lockRef.current = false;
    qStartRef.current = Date.now();
    setFeedback(null);
    setSubmitting(false);
    setFinalizeError(null);
    if (q) setTimeLeft(q.remainingSec ?? limit);
  }, [q?.questionId, limit]);

  const finalizeCommunitySession = useCallback(async () => {
    setFinalizing(true);
    setFinalizeError(null);
    try {
      const comp = await gameApi.completeSession(session._id);
      if (!mountedRef.current) return;
      gameAudio.levelComplete(soundEnabled, comp.result.score.passed);
      onCompleted(comp.result);
    } catch (err: any) {
      if (!mountedRef.current) return;
      const msg = err?.message || 'Failed to save level results';
      setFinalizeError(msg);
      toast.error(msg);
    } finally {
      if (mountedRef.current) setFinalizing(false);
    }
  }, [session._id, soundEnabled, onCompleted]);

  const submitOpt = useCallback(async (optId: string | null, isTimeout = false) => {
    if (!q || lockRef.current) return;
    lockRef.current = true;
    setSubmitting(true);
    setFinalizeError(null);
    try {
      const res = await gameApi.submitAnswer(session._id, {
        questionId: q.questionId,
        selectedOptionId: optId,
        responseTimeMs: Math.max(200, Date.now() - qStartRef.current),
        idempotencyKey: `${session._id}:${q.questionId}`,
        isTimeout,
      });
      if (!mountedRef.current) return;
      setFeedback(res);
      if (res.isCorrect) {
        const nextCombo = combo + 1;
        setCombo(nextCombo);
        gameAudio.correctChime(soundEnabled, nextCombo);
      } else {
        setCombo(0);
        gameAudio.wrongBuzz(soundEnabled);
      }
      if (advanceTimerRef.current) clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = setTimeout(async () => {
        if (!mountedRef.current) return;
        if (res.isLastQuestion || !res.session.currentQuestion) {
          await finalizeCommunitySession();
        } else {
          setSession(res.session);
        }
      }, res.isCorrect ? 1300 : 2000);
    } catch (err: any) {
      if (!mountedRef.current) return;
      toast.error(err?.message || 'Error saving answer');
      lockRef.current = false;
    } finally {
      if (mountedRef.current) setSubmitting(false);
    }
  }, [q, session._id, combo, soundEnabled, finalizeCommunitySession]);

  useEffect(() => {
    if (!q || limit <= 0 || feedback || lockRef.current) return;
    const t = setInterval(() => {
      setTimeLeft((prev) => {
        if (prev <= 1) {
          clearInterval(t);
          submitOpt(null, true);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [q?.questionId, limit, feedback, submitOpt]);

  useEffect(() => {
    if (!q && !finalizing && !finalizeError) {
      finalizeCommunitySession();
    }
  }, [q, finalizing, finalizeError, finalizeCommunitySession]);

  if (!q) {
    return (
      <div className="rounded-3xl bg-[#0B1437] border border-white/15 p-8 text-center text-white space-y-4">
        <p className="text-sm text-white/80">
          {finalizeError || 'Finalizing Community Quiz level results...'}
        </p>
        <div className="flex flex-wrap justify-center gap-3">
          {finalizeError && (
            <button
              type="button"
              disabled={finalizing}
              onClick={finalizeCommunitySession}
              className="rounded-full bg-[#C5F542] text-[#0B1437] px-5 py-2.5 text-xs font-extrabold cursor-pointer disabled:opacity-60"
            >
              {finalizing ? 'Saving...' : 'Retry Results'}
            </button>
          )}
          <button
            type="button"
            onClick={onGoToGames}
            className="rounded-full bg-white/15 hover:bg-white/25 text-white px-5 py-2.5 text-xs font-bold cursor-pointer"
          >
            Go Back to Games
          </button>
        </div>
      </div>
    );
  }

  const timerPct = limit > 0 ? Math.max(0, Math.min(100, (timeLeft / limit) * 100)) : 100;

  return (
    <div className="rounded-3xl bg-[#0B1437] border border-white/15 overflow-hidden text-white shadow-2xl">
      <div className="p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button onClick={onExit} className="inline-flex items-center gap-1 rounded-full bg-white/10 hover:bg-white/20 px-3.5 py-1.5 text-xs font-bold cursor-pointer">
            <ChevronLeft className="h-3.5 w-3.5" /> Level Map
          </button>
          <div className="text-xs font-bold text-[#F4B400]">
            {courseTitle}{subjectName ? ` · ${subjectName}` : ''} · Community Level {session.levelNumber} · Q {q.index + 1}/{q.totalQuestions}
            <span className="text-sky-300 ml-2">Left: {Math.max(0, q.totalQuestions - q.index - (feedback ? 1 : 0))}</span>
          </div>
          <div className="flex items-center gap-2">
            <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-extrabold ${
              combo >= 2 ? 'bg-orange-500/25 border-orange-400/50 text-orange-300' : 'bg-white/10 border-white/15 text-white/80'
            }`}>
              <Flame className="h-3.5 w-3.5" /> {combo}x
            </span>
            <span className="rounded-full bg-emerald-500/20 px-3 py-1 text-xs font-bold text-emerald-300">Score: {session.correctCount}</span>
            {limit > 0 && (
              <span className={`rounded-full px-3 py-1 text-xs font-mono font-bold border ${
                timeLeft <= 7 ? 'bg-rose-500/25 border-rose-400 text-rose-200 animate-pulse' : 'bg-white/10 border-white/15'
              }`}>
                {timeLeft}s
              </span>
            )}
            <button onClick={onToggleSound} className="rounded-full bg-white/10 hover:bg-white/20 p-2 cursor-pointer" title={soundEnabled ? 'Mute' : 'Unmute'}>
              {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4 text-white/50" />}
            </button>
          </div>
        </div>

        {limit > 0 && (
          <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
            <div
              className={`h-full transition-all duration-500 ${timeLeft <= 7 ? 'bg-rose-500' : 'bg-gradient-to-r from-[#C5F542] to-[#F4B400]'}`}
              style={{ width: `${timerPct}%` }}
            />
          </div>
        )}

        {q.creatorSnapshot?.name && (
          <div className="text-xs text-white/70">
            Contributed by <strong>{q.creatorSnapshot.name}</strong> ({q.creatorSnapshot.loginId}) · {q.creatorSnapshot.role}
          </div>
        )}

        <h2 className="text-lg sm:text-xl font-bold leading-relaxed break-words">{q.questionText}</h2>

        <div className="grid sm:grid-cols-2 gap-3">
          {q.options.map((opt) => {
            const isPicked = feedback?.selectedOptionId === opt.optionId;
            const isRight = feedback?.correctOptionId === opt.optionId;
            return (
              <button
                key={opt.optionId}
                type="button"
                disabled={Boolean(feedback) || submitting}
                onClick={() => submitOpt(opt.optionId)}
                className={`rounded-2xl border p-4 text-left flex items-start gap-3 transition-all ${
                  feedback
                    ? isRight
                      ? 'border-[#C5F542] bg-emerald-900/60'
                      : isPicked
                        ? 'border-rose-400 bg-rose-900/60'
                        : 'border-white/10 bg-white/5 opacity-60'
                    : 'border-white/15 bg-white/8 hover:border-[#F4B400] hover:bg-white/15 cursor-pointer disabled:opacity-60'
                }`}
              >
                <span className="grid h-7 w-7 place-items-center rounded-full bg-[#F4B400] text-[#0B1437] text-xs font-black shrink-0">
                  {opt.displayLabel}
                </span>
                <span className="text-sm font-medium leading-snug break-words">{opt.text}</span>
              </button>
            );
          })}
        </div>

        {feedback && (
          <div className={`rounded-2xl border p-4 text-xs sm:text-sm flex flex-wrap items-center justify-between gap-3 ${
            feedback.isCorrect ? 'border-emerald-400 bg-emerald-950/70' : 'border-rose-400 bg-rose-950/70'
          }`}>
            <div className="space-y-1 flex-1 min-w-[200px]">
              <div className="font-bold flex items-center gap-2">
                {feedback.isCorrect ? (
                  <><CheckCircle2 className="h-5 w-5 text-[#C5F542]" /> CORRECT ANSWER! +1 Point</>
                ) : (
                  <><ThumbsDown className="h-5 w-5 text-rose-300" /> {feedback.outcome === 'timeout' ? `TIME'S UP! Correct Option: ${feedback.correctLabel}` : `WRONG ANSWER! Correct Option: ${feedback.correctLabel}`}</>
                )}
              </div>
              {feedback.explanation && <p className="opacity-90">{feedback.explanation}</p>}
              {finalizeError && <p className="text-amber-200">{finalizeError}</p>}
            </div>
            {finalizeError && (
              <button
                type="button"
                disabled={finalizing}
                onClick={finalizeCommunitySession}
                className="rounded-full bg-[#F4B400] text-[#0B1437] px-4 py-2 text-xs font-extrabold cursor-pointer shrink-0"
              >
                {finalizing ? 'Saving...' : 'Retry Results'}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
