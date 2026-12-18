import { createFileRoute } from '@tanstack/react-router';
import React, { Suspense, useCallback, useEffect, useState } from 'react';
import {
  Gamepad2, BarChart3, CheckSquare, Sparkles, Layers, Flag, Settings,
  Download, RefreshCw, Plus, CheckCircle2, XCircle, AlertTriangle, Edit3,
  FileText, Search, Trash2, Copy, Eye, Send, ShieldCheck
} from 'lucide-react';
import { DarkCard } from '@/components/portal/PortalShell';
import { useClassroomStore } from '@/lib/classroomStore';
import { gameApi, type GameLevelInfo, type GameSubjectSummary, type GameType } from '@/lib/gameApi';
import { toast } from 'sonner';

const AdminGamesAnalyticsCharts = React.lazy(() =>
  import.meta.env.SSR
    ? Promise.resolve({ default: (() => null) as React.ComponentType<any> })
    : import('@/components/games/AdminGamesAnalyticsCharts').then((m) => ({
        default: m.AdminGamesAnalyticsCharts,
      }))
);

export const Route = createFileRoute('/_admin/admin/games')({
  component: AdminGameManagementPage,
});

type AdminGameTab = 'analytics' | 'questions' | 'ai_pipeline' | 'levels' | 'reports' | 'settings';

function AdminGameManagementPage() {
  const { currentUser } = useClassroomStore();
  const isAdmin = currentUser?.role === 'admin' || currentUser?.role === 'superadmin';
  const [tab, setTab] = useState<AdminGameTab>('analytics');

  // Courses catalog
  const [courses, setCourses] = useState<any[]>([]);

  // Analytics state
  const [analytics, setAnalytics] = useState<any>(null);
  const [loadingAnal, setLoadingAnal] = useState(false);
  const [analProg, setAnalProg] = useState('');
  const [analGame, setAnalGame] = useState('');
  const [analSearch, setAnalSearch] = useState('');
  const [studentModalData, setStudentModalData] = useState<any>(null);

  // Questions Bank state
  const [qList, setQList] = useState<any[]>([]);
  const [qStatusSummary, setQStatusSummary] = useState<Record<string, number>>({});
  const [qFilterProg, setQFilterProg] = useState('');
  const [qFilterSubject, setQFilterSubject] = useState('all');
  const [qSubjects, setQSubjects] = useState<GameSubjectSummary[]>([]);
  const [qFilterStatus, setQFilterStatus] = useState('all');
  const [qFilterSource, setQFilterSource] = useState('all');
  const [qFilterLevel, setQFilterLevel] = useState('');
  const [qSearch, setQSearch] = useState('');
  const [selectedQIds, setSelectedQIds] = useState<string[]>([]);
  const [bulkLevel, setBulkLevel] = useState<number>(1);
  const [bulkSubjectId, setBulkSubjectId] = useState<string>('');
  const [loadingQ, setLoadingQ] = useState(false);
  const [duplicateGroups, setDuplicateGroups] = useState<any[][] | null>(null);

  // Edit / Create Question Modal
  const [editingQ, setEditingQ] = useState<any | null>(null);
  const [qModalOpen, setQModalOpen] = useState(false);
  const [qForm, setQForm] = useState({
    programId: '',
    subjectId: 'general',
    topic: '',
    suggestedLevel: 1,
    questionText: '',
    options: ['', '', '', ''] as [string, string, string, string],
    correctOptionIndex: 0,
    explanation: '',
    status: 'published',
    allowedGames: ['fruit_cutter', 'scoped_shooting', 'community'] as GameType[],
  });
  const [modalSubjects, setModalSubjects] = useState<GameSubjectSummary[]>([]);

  // AI / PDF / Existing Quiz Sources state
  const [sources, setSources] = useState<{ pdfDocuments: any[]; existingQuizzes: any[] }>({
    pdfDocuments: [],
    existingQuizzes: [],
  });
  const [jobs, setJobs] = useState<any[]>([]);
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pdfProgramId, setPdfProgramId] = useState('');
  const [pdfTargetLevel, setPdfTargetLevel] = useState(1);
  const [runningAi, setRunningAi] = useState(false);
  const [importingQuizId, setImportingQuizId] = useState<string | null>(null);

  // Subject-wise Levels state
  const [lvlProgId, setLvlProgId] = useState('');
  const [lvlSubjects, setLvlSubjects] = useState<GameSubjectSummary[]>([]);
  const [lvlSubjectId, setLvlSubjectId] = useState<string>('general');
  const [lvlGame, setLvlGame] = useState<GameType>('fruit_cutter');
  const [levels, setLevels] = useState<GameLevelInfo[]>([]);
  const [loadingLvls, setLoadingLvls] = useState(false);
  const [newLvlNum, setNewLvlNum] = useState<number>(51);
  const [newLvlTitle, setNewLvlTitle] = useState('');
  const [creatingLvl, setCreatingLvl] = useState(false);
  const [newSubjName, setNewSubjName] = useState('');
  const [newSubjLevels, setNewSubjLevels] = useState<number>(50);
  const [busySubjects, setBusySubjects] = useState(false);

  // Reports & Settings & Audit
  const [reports, setReports] = useState<any[]>([]);
  const [config, setConfig] = useState<any>(null);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [savingSettings, setSavingSettings] = useState(false);

  useEffect(() => {
    gameApi.getCatalog()
      .then((res) => {
        const list = res.courses || [];
        setCourses(list);
        if (list.length > 0) {
          setPdfProgramId(list[0]._id);
          setLvlProgId(list[0]._id);
          setQForm((f) => ({ ...f, programId: list[0]._id }));
        }
      })
      .catch(() => {});
  }, []);

  const analInFlightRef = React.useRef<string | null>(null);
  const loadAnalytics = useCallback(async (force = false) => {
    const reqKey = `${analProg}|${analGame}|${analSearch}`;
    if (!force && analInFlightRef.current === reqKey) return;
    analInFlightRef.current = reqKey;
    setLoadingAnal(true);
    try {
      const res = await gameApi.getAnalytics({
        programId: analProg,
        gameType: analGame,
        search: analSearch,
      });
      setAnalytics(res);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to load analytics');
    } finally {
      if (analInFlightRef.current === reqKey) analInFlightRef.current = null;
      setLoadingAnal(false);
    }
  }, [analProg, analGame, analSearch]);

  useEffect(() => {
    if (!qFilterProg) {
      setQSubjects([]);
      setQFilterSubject('all');
      return;
    }
    gameApi.getStaffSubjects(qFilterProg, 'fruit_cutter')
      .then((res) => setQSubjects(res.subjects || []))
      .catch(() => setQSubjects([]));
  }, [qFilterProg]);

  const loadQuestions = useCallback(async () => {
    setLoadingQ(true);
    try {
      const res = await gameApi.getStaffQuestions({
        programId: qFilterProg,
        subjectId: qFilterSubject !== 'all' ? qFilterSubject : undefined,
        status: qFilterStatus,
        sourceType: qFilterSource,
        level: qFilterLevel,
        search: qSearch,
      });
      setQList(res.questions || []);
      setQStatusSummary(res.statusSummary || {});
    } catch (err: any) {
      toast.error(err?.message || 'Failed to load questions');
    } finally {
      setLoadingQ(false);
    }
  }, [qFilterProg, qFilterSubject, qFilterStatus, qFilterSource, qFilterLevel, qSearch]);

  const loadPipeline = useCallback(async () => {
    try {
      const [srcRes, jobsRes] = await Promise.all([
        gameApi.getStaffSources(),
        gameApi.getGenerationJobs(),
      ]);
      setSources({
        pdfDocuments: srcRes.pdfDocuments || [],
        existingQuizzes: srcRes.existingQuizzes || [],
      });
      setJobs(jobsRes.jobs || []);
    } catch (err: any) {
      toast.error(err?.message || 'Could not load PDF sources & jobs');
    }
  }, []);

  const loadLevelSubjects = useCallback(async (progId: string, gType: GameType) => {
    if (!progId) return;
    try {
      const res = await gameApi.getStaffSubjects(progId, gType);
      const list = res.subjects || [];
      setLvlSubjects(list);
      if (list.length > 0 && !list.some((s) => s._id === lvlSubjectId)) {
        setLvlSubjectId(list[0]._id);
      }
    } catch {}
  }, [lvlSubjectId]);

  useEffect(() => {
    if (tab === 'levels' && lvlProgId) {
      loadLevelSubjects(lvlProgId, lvlGame);
    }
  }, [tab, lvlProgId, lvlGame]);

  const loadLevels = useCallback(async () => {
    if (!lvlProgId) return;
    setLoadingLvls(true);
    try {
      const res = await gameApi.getAdminLevels(lvlProgId, lvlGame, lvlSubjectId || 'general');
      const list = res.levels || [];
      setLevels(list);
      const highest = Math.max(50, ...list.map((l) => l.levelNumber));
      setNewLvlNum(highest + 1);
    } catch (err: any) {
      toast.error(err?.message || 'Could not load levels');
    } finally {
      setLoadingLvls(false);
    }
  }, [lvlProgId, lvlGame, lvlSubjectId]);

  const loadReports = useCallback(async () => {
    try {
      const res = await gameApi.getReports('all');
      setReports(res.reports || []);
    } catch (err: any) {
      toast.error(err?.message || 'Could not load reports');
    }
  }, []);

  const loadSettingsAndAudit = useCallback(async () => {
    try {
      const cfgRes = await gameApi.getSettings();
      setConfig(cfgRes.config);
      if (isAdmin) {
        const logRes = await gameApi.getAuditLogs();
        setAuditLogs(logRes.logs || []);
      }
    } catch (err: any) {
      toast.error(err?.message || 'Could not load settings');
    }
  }, [isAdmin]);

  useEffect(() => {
    if (tab === 'analytics') loadAnalytics();
    else if (tab === 'questions') loadQuestions();
    else if (tab === 'ai_pipeline') loadPipeline();
    else if (tab === 'levels') loadLevels();
    else if (tab === 'reports') loadReports();
    else if (tab === 'settings') loadSettingsAndAudit();
  }, [tab, loadAnalytics, loadQuestions, loadPipeline, loadLevels, loadReports, loadSettingsAndAudit]);

  useEffect(() => {
    if (!qModalOpen || !qForm.programId) return;
    gameApi.getStaffSubjects(qForm.programId, 'fruit_cutter')
      .then((res) => setModalSubjects(res.subjects || []))
      .catch(() => setModalSubjects([]));
  }, [qModalOpen, qForm.programId]);

  const openCreateQuestion = () => {
    const prog = qFilterProg || courses[0]?._id || '';
    setEditingQ(null);
    setQForm({
      programId: prog,
      subjectId: qFilterSubject !== 'all' ? qFilterSubject : 'general',
      topic: '',
      suggestedLevel: 1,
      questionText: '',
      options: ['', '', '', ''],
      correctOptionIndex: 0,
      explanation: '',
      status: 'published',
      allowedGames: ['fruit_cutter', 'scoped_shooting', 'community'],
    });
    setQModalOpen(true);
  };

  const openEditQuestion = (q: any) => {
    setEditingQ(q);
    const opts = (q.options || []).map((o: any) => o.text || '');
    while (opts.length < 4) opts.push('');
    const rightIdx = Math.max(0, (q.options || []).findIndex((o: any) => o.isCorrect));
    setQForm({
      programId: q.program,
      subjectId: q.subjectRef ? String(q.subjectRef) : 'general',
      topic: q.topic || 'General',
      suggestedLevel: q.suggestedLevel || 1,
      questionText: q.questionText || '',
      options: [opts[0], opts[1], opts[2], opts[3]],
      correctOptionIndex: rightIdx,
      explanation: q.explanation || '',
      status: q.status || 'published',
      allowedGames: q.allowedGames || ['fruit_cutter', 'scoped_shooting', 'community'],
    });
    setQModalOpen(true);
  };

  const handleSaveQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editingQ) {
        await gameApi.updateStaffQuestion(editingQ._id, qForm);
        toast.success('Question updated (new version archived)');
      } else {
        await gameApi.createStaffQuestion(qForm);
        toast.success('Question created in Question Bank');
      }
      setQModalOpen(false);
      loadQuestions();
    } catch (err: any) {
      toast.error(err?.message || 'Save failed');
    }
  };

  const handleReviewDecision = async (qId: string, decision: string) => {
    try {
      await gameApi.reviewStaffQuestion(qId, { decision });
      toast.success(`Question ${decision}d`);
      loadQuestions();
    } catch (err: any) {
      toast.error(err?.message || 'Action failed');
    }
  };

  const handleBulkDecision = async (decision: string) => {
    if (selectedQIds.length === 0) return toast.error('Select questions first');
    try {
      const res = await gameApi.bulkReviewQuestions({
        questionIds: selectedQIds,
        decision,
        suggestedLevel: bulkLevel,
        ...(bulkSubjectId ? { subjectId: bulkSubjectId } : {}),
      });
      toast.success(`Updated ${res.modifiedCount} questions`);
      setSelectedQIds([]);
      setBulkSubjectId('');
      loadQuestions();
    } catch (err: any) {
      toast.error(err?.message || 'Bulk action failed');
    }
  };

  const handleUploadPdfAi = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pdfFile || !pdfProgramId) return toast.error('Choose a course and a PDF file');
    setRunningAi(true);
    try {
      const fd = new FormData();
      fd.append('file', pdfFile);
      fd.append('programId', pdfProgramId);
      fd.append('documentTitle', pdfFile.name);
      fd.append('targetLevelStart', String(pdfTargetLevel));
      await gameApi.generateFromPdf(fd);
      toast.success('PDF extraction & AI MCQ generation queued!');
      setPdfFile(null);
      loadPipeline();
    } catch (err: any) {
      toast.error(err?.message || 'PDF AI trigger failed');
    } finally {
      setRunningAi(false);
    }
  };

  const handleTriggerExistingPdf = async (doc: any) => {
    if (!doc.programId) return toast.error('This classroom has no linked Course/Program');
    try {
      await gameApi.generateFromPdf({
        programId: doc.programId,
        classroomId: doc.classroomId,
        announcementId: doc.announcementId,
        documentTitle: doc.fileName || doc.title,
        documentUrl: doc.url,
        cloudflareKey: doc.cloudflareKey,
        targetLevelStart: 1,
      });
      toast.success(`AI generation queued for "${doc.fileName}"`);
      loadPipeline();
    } catch (err: any) {
      toast.error(err?.message || 'Could not queue PDF extraction');
    }
  };

  const handleImportQuiz = async (quiz: any) => {
    if (!quiz.programId) return toast.error('Classroom is missing a linked course');
    setImportingQuizId(quiz.quizId);
    try {
      const res = await gameApi.importExistingQuiz({
        quizId: quiz.quizId,
        programId: quiz.programId,
        classroomId: quiz.classroomId,
        targetLevel: 1,
        distributeAcrossLevels: true,
        autoApproveIfClean: false,
      });
      toast.success(res.message);
      loadQuestions();
    } catch (err: any) {
      toast.error(err?.message || 'Import failed');
    } finally {
      setImportingQuizId(null);
    }
  };

  const handleCreateDynamicLevel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lvlProgId) return;
    setCreatingLvl(true);
    try {
      await gameApi.createAdminLevel({
        programId: lvlProgId,
        subjectId: lvlSubjectId || 'general',
        gameType: lvlGame,
        levelNumber: newLvlNum,
        title: newLvlTitle || `Level ${newLvlNum}`,
      });
      toast.success(`Level ${newLvlNum} created dynamically!`);
      setNewLvlTitle('');
      loadLevels();
    } catch (err: any) {
      toast.error(err?.message || 'Could not create level');
    } finally {
      setCreatingLvl(false);
    }
  };

  const handleAutoMapLevels = async () => {
    if (!lvlProgId) return;
    try {
      const res = await gameApi.autoMapLevels(lvlProgId, lvlGame, lvlSubjectId || 'general');
      toast.success(res.message);
      loadLevels();
    } catch (err: any) {
      toast.error(err?.message || 'Auto-map failed');
    }
  };

  const handleSyncCourseSubjects = async () => {
    if (!lvlProgId) return;
    setBusySubjects(true);
    try {
      const res = await gameApi.syncSubjects(lvlProgId);
      toast.success(`Synced ${res.count} subject(s) from existing academic folders & syllabus.`);
      loadLevelSubjects(lvlProgId, lvlGame);
    } catch (err: any) {
      toast.error(err?.message || 'Subject sync failed');
    } finally {
      setBusySubjects(false);
    }
  };

  const handleAutoAssignQuestions = async () => {
    if (!lvlProgId) return;
    setBusySubjects(true);
    try {
      const res = await gameApi.autoAssignQuestionsToSubjects(lvlProgId);
      toast.success(`Assigned ${res.assigned}/${res.scanned} unambiguous question(s). Combined multi-subject tests skipped (${res.skippedMultiMatch}) for manual review.`);
      loadLevelSubjects(lvlProgId, lvlGame);
      loadLevels();
    } catch (err: any) {
      toast.error(err?.message || 'Auto-assign failed');
    } finally {
      setBusySubjects(false);
    }
  };

  const handleCreateSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lvlProgId || !newSubjName.trim()) return;
    setBusySubjects(true);
    try {
      await gameApi.createSubject({
        programId: lvlProgId,
        name: newSubjName.trim(),
        initialLevels: Math.max(1, Number(newSubjLevels) || 50),
      });
      toast.success(`Subject "${newSubjName.trim()}" added.`);
      setNewSubjName('');
      loadLevelSubjects(lvlProgId, lvlGame);
    } catch (err: any) {
      toast.error(err?.message || 'Could not create subject');
    } finally {
      setBusySubjects(false);
    }
  };

  const handleSaveSettings = async () => {
    if (!config) return;
    setSavingSettings(true);
    try {
      await gameApi.updateSettings({
        defaults: config.defaults,
        games: config.games,
      });
      toast.success('Game rules saved cleanly!');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to save settings');
    } finally {
      setSavingSettings(false);
    }
  };

  const tabs: Array<{ id: AdminGameTab; label: string; icon: any; adminOnly?: boolean }> = [
    { id: 'analytics', label: 'Analytics & Reports', icon: BarChart3 },
    { id: 'questions', label: 'Question Bank & Review', icon: CheckSquare },
    { id: 'ai_pipeline', label: 'PDF AI & Quiz Importer', icon: Sparkles },
    { id: 'levels', label: 'Levels (1–50 & 51+)', icon: Layers },
    { id: 'reports', label: 'Moderation Reports', icon: Flag },
    { id: 'settings', label: 'Rules & Audit', icon: Settings, adminOnly: true },
  ];

  return (
    <div className="space-y-6 text-cream">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-lime mb-1">
            <Gamepad2 className="h-4 w-4" /> AxonMIT Games Platform
          </div>
          <h1 className="font-display text-3xl font-bold">Game Management</h1>
          <p className="text-sm text-cream/65 mt-1">
            Real-time student activity analytics, source-traced PDF AI extraction, moderation &amp; 50+ course-wise level control
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => gameApi.downloadCsvExport('/admin/analytics/export', 'axon-game-analytics.csv')}
            className="inline-flex items-center gap-2 rounded-full bg-cream/10 hover:bg-cream/20 border border-cream/15 px-4 py-2 text-xs font-bold cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" /> Export Activity CSV
          </button>
          <button
            onClick={() => gameApi.downloadCsvExport('/staff/questions/export', 'axon-question-bank.csv')}
            className="inline-flex items-center gap-2 rounded-full bg-lime text-plum-dark px-4 py-2 text-xs font-extrabold cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" /> Export Question Bank
          </button>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-cream/10 pb-3">
        {tabs.filter((t) => !t.adminOnly || isAdmin).map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`inline-flex items-center gap-2 rounded-full px-4 py-2 text-xs font-bold transition-colors cursor-pointer ${
              tab === t.id
                ? 'bg-lime text-plum-dark shadow'
                : 'bg-[#1A0F33] border border-cream/10 text-cream/75 hover:text-cream'
            }`}
          >
            <t.icon className="h-3.5 w-3.5" />
            {t.label}
            {t.id === 'questions' && (qStatusSummary.pending_review || 0) > 0 && (
              <span className="rounded-full bg-amber-400 text-slate-900 px-1.5 text-[10px] font-black">
                {qStatusSummary.pending_review}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* ── TAB 1: ANALYTICS & STUDENT REPORTS ───────────────────────────────── */}
      {tab === 'analytics' && (
        <div className="space-y-6">
          {/* Filters */}
          <DarkCard className="p-4">
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-cream/40" />
                <input
                  value={analSearch}
                  onChange={(e) => setAnalSearch(e.target.value)}
                  placeholder="Search student name / login ID..."
                  className="w-full rounded-xl bg-cream/5 border border-cream/15 pl-9 pr-3 py-2 text-xs text-cream outline-none focus:border-lime"
                />
              </div>
              <select
                value={analProg}
                onChange={(e) => setAnalProg(e.target.value)}
                className="rounded-xl bg-white border border-slate-200 px-3 py-2 text-xs font-medium text-[#0B1F3A] outline-none focus:border-[#F4B400] cursor-pointer"
              >
                <option value="">All Courses</option>
                {courses.map((c) => <option key={c._id} value={c._id}>{c.title}</option>)}
              </select>
              <select
                value={analGame}
                onChange={(e) => setAnalGame(e.target.value)}
                className="rounded-xl bg-white border border-slate-200 px-3 py-2 text-xs font-medium text-[#0B1F3A] outline-none focus:border-[#F4B400] cursor-pointer"
              >
                <option value="">All Games</option>
                <option value="fruit_cutter">Fruit Cutter Quiz</option>
                <option value="scoped_shooting">Scoped Shooting Quiz</option>
                <option value="community">Community Quiz</option>
              </select>
              <button
                onClick={() => loadAnalytics(true)}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-lime text-plum-dark font-bold text-xs py-2 cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loadingAnal ? 'animate-spin' : ''}`} /> Refresh Analytics
              </button>
            </div>
          </DarkCard>

          {analytics && (
            <>
              {/* Overview KPIs */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                {[
                  { l: 'Registered Students', v: analytics.overview.totalRegisteredStudents },
                  { l: 'Active Players', v: analytics.overview.totalActivePlayers },
                  { l: 'Completed Games', v: analytics.overview.totalCompletedSessions },
                  { l: 'Points Earned', v: analytics.overview.totalPointsEarned },
                  { l: 'Approved Questions', v: analytics.overview.approvedPublishedQuestions },
                  { l: 'Pending Moderation', v: analytics.overview.pendingReviewQuestions },
                ].map((k) => (
                  <div key={k.l} className="rounded-2xl bg-[#1A0F33] border border-cream/10 p-4">
                    <div className="text-[10px] uppercase tracking-wider text-cream/55">{k.l}</div>
                    <div className="mt-1.5 font-display text-2xl font-bold text-lime">{k.v}</div>
                  </div>
                ))}
              </div>

              {/* Game-wise Analytics Cards */}
              <div className="grid gap-4 md:grid-cols-3">
                {(analytics.gameAnalytics || []).map((g: any) => (
                  <DarkCard key={g.gameType}>
                    <div className="text-xs font-bold uppercase tracking-wider text-lime mb-2">
                      {g.gameType.replace('_', ' ')}
                    </div>
                    <div className="grid grid-cols-2 gap-3 text-xs">
                      <div>Players: <strong>{g.uniqueStudents}</strong></div>
                      <div>Sessions: <strong>{g.totalSessions}</strong></div>
                      <div>Avg Score: <strong>{g.avgScore}</strong></div>
                      <div>Accuracy: <strong>{g.avgAccuracy}%</strong></div>
                      <div>Highest Level: <strong>Lvl {g.highestCompletedLevel || 0}</strong></div>
                      <div>Avg Duration: <strong>{g.avgTimeSec}s</strong></div>
                    </div>
                  </DarkCard>
                ))}
              </div>

              {/* Charts */}
              <Suspense
                fallback={
                  <div className="grid gap-6 lg:grid-cols-2">
                    <DarkCard>
                      <div className="h-56 grid place-items-center text-xs text-cream/50">
                        Loading analytics charts...
                      </div>
                    </DarkCard>
                    <DarkCard>
                      <div className="h-56 grid place-items-center text-xs text-cream/50">
                        Loading game comparison...
                      </div>
                    </DarkCard>
                  </div>
                }
              >
                <AdminGamesAnalyticsCharts
                  dailySeries={analytics.dailySeries || []}
                  gameAnalytics={analytics.gameAnalytics || []}
                />
              </Suspense>

              {/* Searchable Student Activity Table */}
              <DarkCard>
                <h3 className="font-display font-bold text-base mb-4">Student Activity Table (Click Student for History)</h3>
                {analytics.studentRows?.length === 0 ? (
                  <p className="text-xs text-cream/50 py-6">No student game records match current filters.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-cream/10 text-left text-[10px] uppercase tracking-wider text-cream/55">
                          <th className="py-2 pr-3">Student</th>
                          <th className="py-2 pr-3">Course / Subject</th>
                          <th className="py-2 pr-3">Game</th>
                          <th className="py-2 pr-3">Level</th>
                          <th className="py-2 pr-3">Plays</th>
                          <th className="py-2 pr-3">Correct/Wrong</th>
                          <th className="py-2 pr-3">Best</th>
                          <th className="py-2">Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {analytics.studentRows.map((row: any, i: number) => (
                          <tr
                            key={`${row.studentId}-${row.gameType}-${row.levelNumber}-${i}`}
                            onClick={async () => {
                              try {
                                const detail = await gameApi.getStudentAnalyticsDetail(row.studentId);
                                setStudentModalData(detail);
                              } catch {}
                            }}
                            className="border-b border-cream/5 hover:bg-cream/5 cursor-pointer"
                          >
                            <td className="py-2.5 pr-3">
                              <div className="font-semibold">{row.studentName}</div>
                              <div className="font-mono text-[10px] text-cream/50">{row.studentLoginId}</div>
                            </td>
                            <td className="py-2.5 pr-3">
                              <div>{row.course}</div>
                              <div className="text-[10px] text-sky-300">{row.subjectName || 'General Course Bank'}</div>
                            </td>
                            <td className="py-2.5 pr-3 capitalize">{row.gameType.replace('_', ' ')}</td>
                            <td className="py-2.5 pr-3 font-mono">Lvl {row.levelNumber}</td>
                            <td className="py-2.5 pr-3 font-mono">{row.gamesPlayed}</td>
                            <td className="py-2.5 pr-3 font-mono">{row.correctAnswers}/{row.incorrectAnswers}</td>
                            <td className="py-2.5 pr-3 font-mono text-lime">{row.bestScore} ({row.accuracy}%)</td>
                            <td className="py-2.5">
                              <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                row.passed ? 'bg-lime/20 text-lime' : 'bg-amber-400/20 text-amber-300'
                              }`}>
                                {row.status}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </DarkCard>
            </>
          )}
        </div>
      )}

      {/* ── TAB 2: QUESTION BANK & REVIEW QUEUE ──────────────────────────────── */}
      {tab === 'questions' && (
        <div className="space-y-4">
          <DarkCard className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={openCreateQuestion}
                  className="inline-flex items-center gap-1.5 rounded-full bg-lime text-plum-dark px-4 py-2 text-xs font-extrabold cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" /> Add Question
                </button>
                <button
                  onClick={async () => {
                    try {
                      const res = await gameApi.getDuplicateGroups(qFilterProg);
                      setDuplicateGroups(res.duplicateGroups || []);
                      toast.info(`Found ${res.totalGroups} duplicate question group(s)`);
                    } catch {}
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full bg-cream/10 hover:bg-cream/20 px-4 py-2 text-xs font-bold cursor-pointer"
                >
                  <Copy className="h-3.5 w-3.5" /> Detect Duplicates
                </button>
              </div>

              {selectedQIds.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 rounded-full bg-lime/10 border border-lime/30 px-3 py-1.5 text-xs">
                  <span>{selectedQIds.length} selected</span>
                  <input
                    type="number"
                    min={1}
                    value={bulkLevel}
                    onChange={(e) => setBulkLevel(Math.max(1, Number(e.target.value) || 1))}
                    className="w-14 rounded bg-white border border-slate-200 px-2 py-0.5 text-xs font-medium text-[#0B1F3A]"
                    title="Target Level"
                  />
                  <select
                    value={bulkSubjectId}
                    onChange={(e) => setBulkSubjectId(e.target.value)}
                    className="rounded bg-white border border-slate-200 px-2 py-0.5 text-xs font-medium text-[#0B1F3A]"
                    title="Assign Subject"
                  >
                    <option value="">Keep Subject</option>
                    <option value="general">General Course Bank</option>
                    {qSubjects.filter((s) => !s.isGeneral).map((s) => <option key={s._id} value={s._id}>{s.name}</option>)}
                  </select>
                  <button onClick={() => handleBulkDecision('publish')} className="rounded-full bg-lime text-plum-dark px-3 py-1 font-bold cursor-pointer">
                    Bulk Approve & Map
                  </button>
                  <button onClick={() => handleBulkDecision('reject')} className="rounded-full bg-rose-500 text-white px-3 py-1 font-bold cursor-pointer">
                    Bulk Reject
                  </button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
              <input
                value={qSearch}
                onChange={(e) => setQSearch(e.target.value)}
                placeholder="Search question, topic, source PDF..."
                className="rounded-xl bg-cream/5 border border-cream/15 px-3 py-2 text-xs text-cream outline-none"
              />
              <select value={qFilterProg} onChange={(e) => { setQFilterProg(e.target.value); setQFilterSubject('all'); }} className="rounded-xl bg-white border border-slate-200 px-3 py-2 text-xs font-medium text-[#0B1F3A] outline-none focus:border-[#F4B400] cursor-pointer">
                <option value="">All Courses</option>
                {courses.map((c) => <option key={c._id} value={c._id}>{c.title}</option>)}
              </select>
              <select value={qFilterSubject} disabled={!qFilterProg} onChange={(e) => setQFilterSubject(e.target.value)} className="rounded-xl bg-white border border-slate-200 px-3 py-2 text-xs font-medium text-[#0B1F3A] outline-none focus:border-[#F4B400] cursor-pointer disabled:opacity-60">
                <option value="all">All Subjects</option>
                {qSubjects.map((s) => <option key={s._id} value={s._id}>{s.name}</option>)}
              </select>
              <select value={qFilterStatus} onChange={(e) => setQFilterStatus(e.target.value)} className="rounded-xl bg-white border border-slate-200 px-3 py-2 text-xs font-medium text-[#0B1F3A] outline-none focus:border-[#F4B400] cursor-pointer">
                <option value="all">All Statuses</option>
                <option value="pending_review">Pending Review ({qStatusSummary.pending_review || 0})</option>
                <option value="published">Published ({qStatusSummary.published || 0})</option>
                <option value="approved">Approved ({qStatusSummary.approved || 0})</option>
                <option value="rejected">Rejected ({qStatusSummary.rejected || 0})</option>
                <option value="archived">Hidden / Archived ({qStatusSummary.archived || 0})</option>
              </select>
              <select value={qFilterSource} onChange={(e) => setQFilterSource(e.target.value)} className="rounded-xl bg-white border border-slate-200 px-3 py-2 text-xs font-medium text-[#0B1F3A] outline-none focus:border-[#F4B400] cursor-pointer">
                <option value="all">All Sources</option>
                <option value="ai_pdf">AI Generated (PDF)</option>
                <option value="student_community">Student Community</option>
                <option value="existing_quiz">Existing Quiz Import</option>
                <option value="staff">Staff Manual</option>
                <option value="admin">Admin Manual</option>
              </select>
              <input
                type="number"
                min={1}
                value={qFilterLevel}
                onChange={(e) => setQFilterLevel(e.target.value)}
                placeholder="Filter Level #"
                className="rounded-xl bg-cream/5 border border-cream/15 px-3 py-2 text-xs text-cream outline-none"
              />
            </div>
          </DarkCard>

          {duplicateGroups && duplicateGroups.length > 0 && (
            <DarkCard className="border-amber-400/40 bg-amber-950/20">
              <div className="flex items-center justify-between mb-2">
                <div className="text-xs font-bold text-amber-300">Detected {duplicateGroups.length} Duplicate Groups</div>
                <button onClick={() => setDuplicateGroups(null)} className="text-xs text-cream/60 cursor-pointer">Dismiss</button>
              </div>
              {duplicateGroups.slice(0, 5).map((grp, idx) => (
                <div key={idx} className="text-xs border-t border-cream/10 py-2">
                  <strong>Group {idx + 1} ({grp.length} copies):</strong> {grp[0].questionText}
                </div>
              ))}
            </DarkCard>
          )}

          {loadingQ ? (
            <div className="py-12 text-center text-sm text-cream/60">Loading question bank...</div>
          ) : qList.length === 0 ? (
            <DarkCard className="py-10 text-center text-sm text-cream/60">No questions match these filters.</DarkCard>
          ) : (
            <div className="space-y-3">
              {qList.map((q) => (
                <DarkCard key={q._id} className="space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5 flex-1">
                      <input
                        type="checkbox"
                        checked={selectedQIds.includes(q._id)}
                        onChange={(e) => {
                          setSelectedQIds((prev) =>
                            e.target.checked ? [...prev, q._id] : prev.filter((id) => id !== q._id)
                          );
                        }}
                        className="mt-1 accent-lime cursor-pointer"
                      />
                      <div className="space-y-1 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                          <span className="rounded bg-cream/15 px-2 py-0.5 font-bold">{q.courseName}</span>
                          <span className="rounded bg-sky-500/20 text-sky-300 px-2 py-0.5 font-bold">Lvl {q.suggestedLevel} · {q.topic}</span>
                          <span className="rounded bg-purple-500/20 text-purple-200 px-2 py-0.5">{q.source?.type}</span>
                          <span className={`rounded px-2 py-0.5 font-bold uppercase ${
                            q.status === 'published' ? 'bg-lime/20 text-lime' : q.status === 'pending_review' ? 'bg-amber-400/20 text-amber-300' : 'bg-rose-500/20 text-rose-300'
                          }`}>{q.status}</span>
                          {q.source?.needsVerification && (
                            <span className="inline-flex items-center gap-1 rounded bg-amber-500/30 text-amber-200 px-2 py-0.5 font-bold">
                              <AlertTriangle className="h-3 w-3" /> Verify Answer
                            </span>
                          )}
                          <span className="text-cream/45">v{q.version || 1}</span>
                        </div>
                        <div className="text-sm font-semibold text-cream break-words">{q.questionText}</div>
                        <div className="text-[11px] text-cream/60">
                          By: {q.creatorSnapshot?.name} ({q.creatorSnapshot?.loginId})
                          {q.source?.documentTitle && ` · Source: ${q.source.documentTitle}${q.source.pageNumber ? ` (p.${q.source.pageNumber})` : ''}`}
                        </div>
                        {q.source?.quoteSnippet && (
                          <div className="rounded bg-black/25 border border-cream/10 px-2.5 py-1 text-[11px] italic text-cream/70">
                            &ldquo;{q.source.quoteSnippet}&rdquo;
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5 shrink-0">
                      <button
                        onClick={() => openEditQuestion(q)}
                        className="rounded-full bg-cream/10 hover:bg-cream/20 px-3 py-1 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="h-3 w-3" /> Edit
                      </button>
                      {q.status !== 'published' && (
                        <button
                          onClick={() => handleReviewDecision(q._id, 'publish')}
                          className="rounded-full bg-lime text-plum-dark px-3 py-1 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <CheckCircle2 className="h-3 w-3" /> Approve
                        </button>
                      )}
                      {q.status !== 'rejected' && (
                        <button
                          onClick={() => handleReviewDecision(q._id, 'reject')}
                          className="rounded-full bg-rose-500/20 hover:bg-rose-500/40 text-rose-200 px-3 py-1 text-[11px] font-bold cursor-pointer"
                        >
                          Reject
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2 text-xs">
                    {(q.options || []).map((opt: any, i: number) => (
                      <div key={opt.optionId || i} className={`rounded-xl border px-3 py-1.5 ${opt.isCorrect ? 'border-lime/60 bg-lime/10 text-lime font-semibold' : 'border-cream/10 bg-cream/5 text-cream/75'}`}>
                        <span className="font-bold mr-1.5">{['A', 'B', 'C', 'D'][i]}.</span>{opt.text}
                      </div>
                    ))}
                  </div>
                </DarkCard>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ── TAB 3: PDF AI EXTRACTOR & QUIZ IMPORTER ──────────────────────────── */}
      {tab === 'ai_pipeline' && (
        <div className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            {/* Upload New PDF */}
            <DarkCard>
              <h3 className="font-display font-bold text-lg mb-3 flex items-center gap-2">
                <Sparkles className="h-5 w-5 text-lime" /> Upload New Course PDF for AI Extraction
              </h3>
              <p className="text-xs text-cream/65 mb-4">
                Supports searchable PDFs + scanned Tamil/English notes (OCR). Candidates always land in Pending Review first.
              </p>
              <form onSubmit={handleUploadPdfAi} className="space-y-3 text-xs">
                <select
                  value={pdfProgramId}
                  onChange={(e) => setPdfProgramId(e.target.value)}
                  className="w-full rounded-xl bg-white border border-slate-200 px-3 py-2.5 text-xs font-medium text-[#0B1F3A] outline-none focus:border-[#F4B400] cursor-pointer"
                >
                  {courses.map((c) => <option key={c._id} value={c._id}>{c.title}</option>)}
                </select>
                <div className="grid grid-cols-2 gap-3">
                  <input
                    type="file"
                    accept="application/pdf,.pdf"
                    onChange={(e) => setPdfFile(e.target.files?.[0] || null)}
                    className="rounded-xl bg-cream/5 border border-cream/15 px-3 py-2 text-cream"
                  />
                  <input
                    type="number"
                    min={1}
                    value={pdfTargetLevel}
                    onChange={(e) => setPdfTargetLevel(Math.max(1, Number(e.target.value) || 1))}
                    placeholder="Start Level #"
                    className="rounded-xl bg-cream/5 border border-cream/15 px-3 py-2 text-cream"
                  />
                </div>
                <button
                  type="submit"
                  disabled={runningAi || !pdfFile}
                  className="rounded-full bg-lime text-plum-dark px-6 py-2.5 font-extrabold cursor-pointer disabled:opacity-50"
                >
                  {runningAi ? 'Queuing...' : 'Extract & Generate Questions'}
                </button>
              </form>
            </DarkCard>

            {/* Existing Classroom PDFs */}
            <DarkCard>
              <h3 className="font-display font-bold text-lg mb-3 flex items-center gap-2">
                <FileText className="h-5 w-5 text-sky-400" /> Existing Classroom PDFs ({sources.pdfDocuments.length})
              </h3>
              <div className="max-h-56 overflow-y-auto space-y-2 pr-1">
                {sources.pdfDocuments.map((doc, idx) => (
                  <div key={`${doc.announcementId}-${idx}`} className="flex items-center justify-between gap-2 rounded-xl bg-cream/5 border border-cream/10 p-2.5 text-xs">
                    <div className="min-w-0">
                      <div className="font-semibold truncate">{doc.fileName}</div>
                      <div className="text-[10px] text-cream/55 truncate">{doc.programTitle} · {doc.classroomName}</div>
                    </div>
                    <button
                      onClick={() => handleTriggerExistingPdf(doc)}
                      className="rounded-full bg-sky-500 text-white px-3 py-1 font-bold shrink-0 cursor-pointer"
                    >
                      Generate
                    </button>
                  </div>
                ))}
                {sources.pdfDocuments.length === 0 && (
                  <p className="text-xs text-cream/50 py-6 text-center">No classroom PDFs found.</p>
                )}
              </div>
            </DarkCard>
          </div>

          {/* Existing Classroom Quizzes Importer */}
          <DarkCard>
            <h3 className="font-display font-bold text-lg mb-2">Import Verified MCQs from Existing Classroom Quizzes ({sources.existingQuizzes.length})</h3>
            <p className="text-xs text-cream/65 mb-4">
              Imports 4-option bilingual MCQs directly from real Axon quizzes into Pending Review with exact source traceability (zero fabrication).
            </p>
            <div className="max-h-64 overflow-y-auto space-y-2 pr-1">
              {sources.existingQuizzes.map((qz) => (
                <div key={qz.quizId} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-cream/5 border border-cream/10 p-3 text-xs">
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold truncate">{qz.title}</div>
                    <div className="text-[11px] text-cream/55">
                      {qz.programTitle} · {qz.classroomName} · {qz.totalQuestions} questions ({qz.status})
                    </div>
                  </div>
                  <button
                    disabled={importingQuizId === qz.quizId}
                    onClick={() => handleImportQuiz(qz)}
                    className="rounded-full bg-lime text-plum-dark px-4 py-1.5 font-extrabold shrink-0 cursor-pointer disabled:opacity-50"
                  >
                    {importingQuizId === qz.quizId ? 'Importing...' : 'Import MCQs'}
                  </button>
                </div>
              ))}
            </div>
          </DarkCard>

          {/* AI Extraction Jobs Status */}
          <DarkCard>
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-display font-bold text-base">PDF Extraction & AI Generation Jobs</h3>
              <button onClick={loadPipeline} className="text-xs text-lime hover:underline cursor-pointer">Refresh Jobs</button>
            </div>
            {jobs.length === 0 ? (
              <p className="text-xs text-cream/50">No extraction jobs run yet.</p>
            ) : (
              <div className="space-y-2">
                {jobs.map((job) => (
                  <div key={job._id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-cream/5 border border-cream/10 p-3 text-xs">
                    <div>
                      <div className="font-semibold">{job.documentTitle}</div>
                      <div className="text-[11px] text-cream/60">
                        {job.program?.title} · Pages: {job.stats?.totalPages || 0} (OCR: {job.stats?.ocrPages || 0}) · Saved: {job.stats?.savedQuestions || 0} · Flagged: {job.stats?.flaggedForReview || 0} · Dupes skipped: {job.stats?.rejectedDuplicates || 0}
                      </div>
                      {job.error && <div className="text-rose-400 mt-0.5">{job.error}</div>}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={`rounded-full px-2.5 py-0.5 font-bold uppercase ${
                        job.status === 'completed' ? 'bg-lime/20 text-lime' : job.status === 'failed' ? 'bg-rose-500/20 text-rose-300' : 'bg-sky-500/20 text-sky-300'
                      }`}>
                        {job.status} ({job.progressPercent || 0}%)
                      </span>
                      {job.status === 'failed' && (
                        <button
                          onClick={() => gameApi.retryGenerationJob(job._id).then(() => loadPipeline())}
                          className="rounded-full bg-amber-400 text-slate-900 px-3 py-1 font-bold cursor-pointer"
                        >
                          Retry
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </DarkCard>
        </div>
      )}

      {/* ── TAB 4: SUBJECT-WISE DYNAMIC LEVELS (1-50 & 51+ EXTENSION) ─────────── */}
      {tab === 'levels' && (
        <div className="space-y-5">
          {/* Subject Sync & Management Strip */}
          <DarkCard className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-lime uppercase tracking-wider">
                Course Subjects ({lvlSubjects.filter((s) => !s.isGeneral).length} synced)
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busySubjects || !lvlProgId}
                  onClick={handleSyncCourseSubjects}
                  className="rounded-full bg-cream/10 hover:bg-cream/20 border border-cream/15 px-3.5 py-1.5 text-[11px] font-bold cursor-pointer disabled:opacity-50"
                >
                  Sync Subjects from Existing Folders
                </button>
                <button
                  type="button"
                  disabled={busySubjects || !lvlProgId}
                  onClick={handleAutoAssignQuestions}
                  className="rounded-full bg-sky-500 hover:bg-sky-400 text-white px-3.5 py-1.5 text-[11px] font-bold cursor-pointer disabled:opacity-50"
                >
                  Auto-Tag Unambiguous Questions
                </button>
              </div>
            </div>

            {isAdmin && (
              <form onSubmit={handleCreateSubject} className="flex flex-wrap items-center gap-2 pt-1">
                <input
                  value={newSubjName}
                  onChange={(e) => setNewSubjName(e.target.value)}
                  placeholder="Add new subject name..."
                  className="flex-1 min-w-[200px] rounded-xl bg-cream/5 border border-cream/15 px-3 py-1.5 text-xs text-cream"
                />
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={newSubjLevels}
                  onChange={(e) => setNewSubjLevels(Math.max(1, Number(e.target.value) || 50))}
                  className="w-24 rounded-xl bg-cream/5 border border-cream/15 px-3 py-1.5 text-xs text-cream"
                  title="Initial levels count for this subject"
                />
                <button
                  type="submit"
                  disabled={busySubjects || !newSubjName.trim()}
                  className="rounded-full bg-lime text-plum-dark px-4 py-1.5 text-xs font-extrabold cursor-pointer disabled:opacity-50"
                >
                  + Add Subject
                </button>
              </form>
            )}
          </DarkCard>

          <DarkCard className="p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <select
                value={lvlProgId}
                onChange={(e) => setLvlProgId(e.target.value)}
                className="rounded-xl bg-white border border-slate-200 px-3 py-2 text-xs font-medium text-[#0B1F3A] outline-none focus:border-[#F4B400] cursor-pointer"
              >
                {courses.map((c) => <option key={c._id} value={c._id}>{c.title}</option>)}
              </select>
              <select
                value={lvlSubjectId}
                onChange={(e) => setLvlSubjectId(e.target.value)}
                className="rounded-xl bg-white border border-slate-200 px-3 py-2 text-xs font-medium text-[#0B1F3A] outline-none focus:border-[#F4B400] cursor-pointer max-w-[260px]"
              >
                {lvlSubjects.map((s) => (
                  <option key={s._id} value={s._id}>
                    {s.name} ({s.approvedQuestionCount} Qs · {s.readyLevelsCount}/{s.totalLevels})
                  </option>
                ))}
              </select>
              <select
                value={lvlGame}
                onChange={(e) => setLvlGame(e.target.value as GameType)}
                className="rounded-xl bg-white border border-slate-200 px-3 py-2 text-xs font-medium text-[#0B1F3A] outline-none focus:border-[#F4B400] cursor-pointer"
              >
                <option value="fruit_cutter">Fruit Cutter Quiz</option>
                <option value="scoped_shooting">Precision Shooting Quiz (3D)</option>
                <option value="community">Community Quiz</option>
              </select>
              <button
                onClick={handleAutoMapLevels}
                className="rounded-full bg-sky-500 hover:bg-sky-400 text-white px-4 py-2 text-xs font-bold cursor-pointer"
              >
                Auto-Distribute Subject Questions
              </button>
            </div>

            {isAdmin && (
              <form onSubmit={handleCreateDynamicLevel} className="flex flex-wrap items-center gap-2">
                <input
                  type="number"
                  min={1}
                  value={newLvlNum}
                  onChange={(e) => setNewLvlNum(Math.max(1, Number(e.target.value) || 51))}
                  className="w-20 rounded-xl bg-cream/5 border border-cream/15 px-3 py-2 text-xs text-cream"
                  title="New Level Number (51+ supported dynamically)"
                />
                <input
                  value={newLvlTitle}
                  onChange={(e) => setNewLvlTitle(e.target.value)}
                  placeholder={`Title (e.g. Level ${newLvlNum})`}
                  className="rounded-xl bg-cream/5 border border-cream/15 px-3 py-2 text-xs text-cream"
                />
                <button
                  type="submit"
                  disabled={creatingLvl}
                  className="rounded-full bg-lime text-plum-dark px-4 py-2 text-xs font-extrabold cursor-pointer"
                >
                  + Add Level {newLvlNum}
                </button>
              </form>
            )}
          </DarkCard>

          <DarkCard>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <h3 className="font-display font-bold text-base">
                Level Content Readiness Matrix ({levels.length} levels configured)
              </h3>
              <span className="text-xs text-cream/70">
                Ready: <strong className="text-lime">{levels.filter((l) => l.isContentReady).length}</strong> / {levels.length} · Max Target Slots:{' '}
                <strong className="text-cream">{levels.reduce((s, l) => s + (l.questionsRequired || 10), 0)}</strong>
              </span>
            </div>
            {loadingLvls ? (
              <div className="py-8 text-center text-xs text-cream/50">Loading 50+ level matrix...</div>
            ) : (
              <div className="max-h-[600px] overflow-y-auto pr-1">
                <div className="grid sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-3">
                {levels.map((lvl) => (
                  <div
                    key={lvl._id}
                    className={`rounded-2xl border p-3.5 text-xs space-y-2 ${
                      lvl.isContentReady ? 'border-lime/40 bg-lime/5' : 'border-amber-400/25 bg-cream/5'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-display font-bold text-sm">Lvl {lvl.levelNumber}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        lvl.isContentReady ? 'bg-lime text-plum-dark' : 'bg-amber-400/20 text-amber-300'
                      }`}>
                        {lvl.availableQuestionCount}/{lvl.questionsRequired} Qs
                      </span>
                    </div>
                    <div className="font-semibold truncate">{lvl.title}</div>
                    <div className="text-[10px] text-cream/55 truncate">{lvl.tierLabel}</div>
                    {isAdmin && (
                      <button
                        onClick={async () => {
                          await gameApi.updateAdminLevel(lvl._id, { isActive: !lvl.isActive });
                          loadLevels();
                        }}
                        className="text-[10px] underline text-cream/70 hover:text-lime cursor-pointer"
                      >
                        {lvl.isActive ? 'Active (Disable)' : 'Disabled (Enable)'}
                      </button>
                    )}
                  </div>
                ))}
                </div>
              </div>
            )}
          </DarkCard>
        </div>
      )}

      {/* ── TAB 5: COMMUNITY REPORTS MODERATION ──────────────────────────────── */}
      {tab === 'reports' && (
        <DarkCard className="space-y-3">
          <h3 className="font-display font-bold text-lg">Community Question Reports</h3>
          {reports.length === 0 ? (
            <p className="text-xs text-cream/55 py-6">No reports submitted yet.</p>
          ) : (
            reports.map((rep) => (
              <div key={rep._id} className="rounded-2xl bg-cream/5 border border-cream/10 p-4 flex flex-wrap items-start justify-between gap-3 text-xs">
                <div className="space-y-1 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-rose-500/25 text-rose-200 px-2 py-0.5 font-bold uppercase">{rep.reason}</span>
                    <span className="rounded bg-cream/10 px-2 py-0.5">{rep.status}</span>
                    <span className="text-cream/55">By {rep.reporterSnapshot?.name} ({rep.reporterSnapshot?.loginId})</span>
                  </div>
                  <div className="font-semibold text-sm">{rep.question?.questionText || 'Deleted question'}</div>
                  {rep.details && <div className="text-cream/75">{rep.details}</div>}
                </div>
                {rep.status === 'open' && (
                  <div className="flex gap-2">
                    <button
                      onClick={() => gameApi.resolveReport(rep._id, 'hide_question', 'Hidden by moderator').then(() => loadReports())}
                      className="rounded-full bg-rose-600 text-white px-3 py-1.5 font-bold cursor-pointer"
                    >
                      Hide Question
                    </button>
                    <button
                      onClick={() => gameApi.resolveReport(rep._id, 'dismiss', 'Dismissed after check').then(() => loadReports())}
                      className="rounded-full bg-cream/15 text-cream px-3 py-1.5 font-bold cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                )}
              </div>
            ))
          )}
        </DarkCard>
      )}

      {/* ── TAB 6: GLOBAL RULES & AUDIT LOGS (ADMIN ONLY) ───────────────────── */}
      {tab === 'settings' && isAdmin && config && (
        <div className="grid gap-6 lg:grid-cols-2">
          <DarkCard className="space-y-4">
            <h3 className="font-display font-bold text-lg flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-lime" /> Configurable Assessment & Moderation Rules
            </h3>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <label className="space-y-1">
                <span className="text-cream/65 block">Default Initial Levels / Course</span>
                <input
                  type="number" min={1} max={100}
                  value={config.defaults.defaultInitialLevels ?? 50}
                  onChange={(e) => setConfig({ ...config, defaults: { ...config.defaults, defaultInitialLevels: Number(e.target.value) } })}
                  className="w-full rounded-xl bg-cream/5 border border-cream/15 px-3 py-2 text-cream"
                />
              </label>
              <label className="space-y-1">
                <span className="text-cream/65 block">Questions Per Level</span>
                <input
                  type="number" min={1} max={50}
                  value={config.defaults.questionsPerLevel}
                  onChange={(e) => setConfig({ ...config, defaults: { ...config.defaults, questionsPerLevel: Number(e.target.value) } })}
                  className="w-full rounded-xl bg-cream/5 border border-cream/15 px-3 py-2 text-cream"
                />
              </label>
              <label className="space-y-1">
                <span className="text-cream/65 block">Time Per Question (sec, 0=off)</span>
                <input
                  type="number" min={0} max={300}
                  value={config.defaults.timePerQuestionSec}
                  onChange={(e) => setConfig({ ...config, defaults: { ...config.defaults, timePerQuestionSec: Number(e.target.value) } })}
                  className="w-full rounded-xl bg-cream/5 border border-cream/15 px-3 py-2 text-cream"
                />
              </label>
              <label className="space-y-1">
                <span className="text-cream/65 block">Pass Threshold (correct count)</span>
                <input
                  type="number" min={1} max={50}
                  value={config.defaults.passMarkCount}
                  onChange={(e) => setConfig({ ...config, defaults: { ...config.defaults, passMarkCount: Number(e.target.value) } })}
                  className="w-full rounded-xl bg-cream/5 border border-cream/15 px-3 py-2 text-cream"
                />
              </label>
              <label className="space-y-1">
                <span className="text-cream/65 block">Leaderboard Visibility</span>
                <select
                  value={config.defaults.leaderboardVisibility}
                  onChange={(e) => setConfig({ ...config, defaults: { ...config.defaults, leaderboardVisibility: e.target.value } })}
                  className="w-full rounded-xl bg-white border border-slate-200 px-3 py-2 text-xs font-medium text-[#0B1F3A] outline-none focus:border-[#F4B400] cursor-pointer"
                >
                  <option value="full_name">Full Name & Login ID</option>
                  <option value="initials_id">Initials + ID Only (Privacy Safe)</option>
                  <option value="hidden">Hidden</option>
                </select>
              </label>
            </div>

            <div className="space-y-2 text-xs pt-2">
              {[
                { k: 'retryAllowed', label: 'Allow students to retry levels' },
                { k: 'aiAutoPublish', label: 'Auto-publish AI PDF questions (default OFF — moderation recommended)' },
                { k: 'communityAutoPublishStudent', label: 'Auto-publish student Community questions (default OFF)' },
                { k: 'communityRestrictToEnrolled', label: 'Restrict student uploads to enrolled courses only' },
              ].map((sw) => (
                <label key={sw.k} className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(config.defaults[sw.k])}
                    onChange={(e) => setConfig({ ...config, defaults: { ...config.defaults, [sw.k]: e.target.checked } })}
                    className="accent-lime h-4 w-4"
                  />
                  <span>{sw.label}</span>
                </label>
              ))}
            </div>

            <button
              onClick={handleSaveSettings}
              disabled={savingSettings}
              className="rounded-full bg-lime text-plum-dark px-6 py-2.5 text-xs font-extrabold cursor-pointer"
            >
              {savingSettings ? 'Saving...' : 'Save Academy Game Settings'}
            </button>
          </DarkCard>

          <DarkCard>
            <h3 className="font-display font-bold text-lg mb-3">Recent Moderation & Admin Audit Trail</h3>
            <div className="max-h-96 overflow-y-auto space-y-2 pr-1">
              {auditLogs.map((log) => (
                <div key={log._id} className="rounded-xl bg-cream/5 border border-cream/10 p-2.5 text-xs">
                  <div className="flex justify-between gap-2">
                    <span className="font-bold text-lime">{log.action}</span>
                    <span className="text-cream/50 text-[10px]">{new Date(log.createdAt).toLocaleString()}</span>
                  </div>
                  <div className="text-cream/85 mt-0.5">{log.summary}</div>
                  <div className="text-[10px] text-cream/50">By {log.actorSnapshot?.name} ({log.actorSnapshot?.role})</div>
                </div>
              ))}
              {auditLogs.length === 0 && <p className="text-xs text-cream/50">No audit entries recorded yet.</p>}
            </div>
          </DarkCard>
        </div>
      )}

      {/* ── QUESTION CREATE/EDIT MODAL ────────────────────────────────────────── */}
      {qModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 overflow-y-auto">
          <form onSubmit={handleSaveQuestion} className="max-w-xl w-full rounded-3xl bg-[#1A0F33] border border-cream/15 p-6 text-cream space-y-4 shadow-2xl">
            <h3 className="font-display text-lg font-bold">{editingQ ? 'Edit Bank Question' : 'Add Question to Bank'}</h3>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <select
                value={qForm.programId}
                disabled={Boolean(editingQ)}
                onChange={(e) => setQForm({ ...qForm, programId: e.target.value })}
                className="rounded-xl bg-white border border-slate-200 px-3 py-2 text-xs font-medium text-[#0B1F3A] outline-none focus:border-[#F4B400] cursor-pointer"
              >
                {courses.map((c) => <option key={c._id} value={c._id}>{c.title}</option>)}
              </select>
              <select
                value={qForm.subjectId}
                onChange={(e) => setQForm({ ...qForm, subjectId: e.target.value })}
                className="rounded-xl bg-white border border-slate-200 px-3 py-2 text-xs font-medium text-[#0B1F3A] outline-none focus:border-[#F4B400] cursor-pointer"
              >
                <option value="general">General Course Bank</option>
                {modalSubjects.filter((s) => !s.isGeneral).map((s) => <option key={s._id} value={s._id}>{s.name}</option>)}
              </select>
              <input
                required
                value={qForm.topic}
                onChange={(e) => setQForm({ ...qForm, topic: e.target.value })}
                placeholder="Topic"
                className="rounded-xl bg-cream/5 border border-cream/15 px-3 py-2"
              />
              <input
                type="number"
                min={1}
                value={qForm.suggestedLevel}
                onChange={(e) => setQForm({ ...qForm, suggestedLevel: Math.max(1, Number(e.target.value) || 1) })}
                placeholder="Level #"
                className="rounded-xl bg-cream/5 border border-cream/15 px-3 py-2"
              />
            </div>

            <textarea
              required
              rows={3}
              value={qForm.questionText}
              onChange={(e) => setQForm({ ...qForm, questionText: e.target.value })}
              placeholder="Question text (English / Tamil)..."
              className="w-full rounded-xl bg-cream/5 border border-cream/15 px-3 py-2 text-sm"
            />

            <div className="grid sm:grid-cols-2 gap-2.5">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="flex items-center gap-2 rounded-xl bg-cream/5 border border-cream/15 px-3 py-2 text-xs">
                  <input
                    type="radio"
                    checked={qForm.correctOptionIndex === i}
                    onChange={() => setQForm({ ...qForm, correctOptionIndex: i })}
                    className="accent-lime cursor-pointer"
                  />
                  <span>{['A', 'B', 'C', 'D'][i]}</span>
                  <input
                    required
                    value={qForm.options[i]}
                    onChange={(e) => {
                      const next = [...qForm.options] as [string, string, string, string];
                      next[i] = e.target.value;
                      setQForm({ ...qForm, options: next });
                    }}
                    placeholder={`Option ${['A', 'B', 'C', 'D'][i]}`}
                    className="flex-1 bg-transparent outline-none"
                  />
                </div>
              ))}
            </div>

            <textarea
              rows={2}
              value={qForm.explanation}
              onChange={(e) => setQForm({ ...qForm, explanation: e.target.value })}
              placeholder="Explanation (shown after submission)..."
              className="w-full rounded-xl bg-cream/5 border border-cream/15 px-3 py-2 text-xs"
            />

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setQModalOpen(false)} className="rounded-full bg-cream/10 px-4 py-2 text-xs font-bold cursor-pointer">
                Cancel
              </button>
              <button type="submit" className="rounded-full bg-lime text-plum-dark px-5 py-2 text-xs font-extrabold cursor-pointer">
                Save Question
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ── INDIVIDUAL STUDENT HISTORY MODAL ──────────────────────────────────── */}
      {studentModalData && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <DarkCard className="max-w-2xl w-full max-h-[80vh] overflow-y-auto space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-display text-lg font-bold">{studentModalData.student?.fullName}</h3>
                <p className="text-xs text-cream/60">{studentModalData.student?.userId} · {studentModalData.student?.email}</p>
              </div>
              <button onClick={() => setStudentModalData(null)} className="rounded-full bg-cream/10 px-3 py-1 text-xs cursor-pointer">Close</button>
            </div>
            <div className="space-y-2">
              {(studentModalData.sessions || []).map((s: any) => (
                <div key={s._id} className="rounded-xl bg-cream/5 border border-cream/10 p-3 flex justify-between text-xs">
                  <div>
                    <div className="font-semibold">{s.program?.title} · {s.gameType.replace('_', ' ')} (Level {s.levelNumber})</div>
                    <div className="text-cream/50 text-[10px]">{new Date(s.startedAt).toLocaleString()}</div>
                  </div>
                  <div className="text-right font-mono">
                    <div className={s.score?.passed ? 'text-lime' : 'text-amber-300'}>
                      {s.score?.correctCount ?? 0}/{s.score?.totalQuestions ?? 0} ({s.score?.accuracyPercent ?? 0}%)
                    </div>
                    <div className="text-[10px] uppercase">{s.status}</div>
                  </div>
                </div>
              ))}
            </div>
          </DarkCard>
        </div>
      )}
    </div>
  );
}
