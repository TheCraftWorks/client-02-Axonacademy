import React, { useCallback, useEffect, useState } from 'react';
import {
  Upload, MessageSquarePlus, Trophy, Flag, Search, Filter, CheckCircle2,
  XCircle, UserCheck, ShieldCheck, Crown, Medal, Play, Sparkles, Clock
} from 'lucide-react';
import {
  gameApi, type CommunityQuestionItem, type GameCourseSummary, type GameSubjectSummary, type LeaderboardRow
} from '@/lib/gameApi';
import { useClassroomStore } from '@/lib/classroomStore';
import { gameAudio } from '@/utils/gameAudio';
import { toast } from 'sonner';

interface Props {
  courses: GameCourseSummary[];
  selectedCourseId: string;
  soundEnabled: boolean;
  onPlayLevelMap: () => void;
}

type CommunityTab = 'answer' | 'upload' | 'mine' | 'leaderboard';

export function CommunityQuizPanel({ courses, selectedCourseId, soundEnabled, onPlayLevelMap }: Props) {
  const { currentUser } = useClassroomStore();
  const [tab, setTab] = useState<CommunityTab>('answer');

  // Feed filters
  const [filterProgram, setFilterProgram] = useState<string>(selectedCourseId || '');
  const [filterSubject, setFilterSubject] = useState<string>('all');
  const [feedSubjects, setFeedSubjects] = useState<GameSubjectSummary[]>([]);
  const [filterLevel, setFilterLevel] = useState<string>('');
  const [filterTopic, setFilterTopic] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sortBy, setSortBy] = useState<'latest' | 'popular'>('latest');

  const [questions, setQuestions] = useState<CommunityQuestionItem[]>([]);
  const [loadingFeed, setLoadingFeed] = useState(false);
  const [answeringId, setAnsweringId] = useState<string | null>(null);
  const [answerResults, setAnswerResults] = useState<Record<string, any>>({});

  // Upload form
  const [upProgramId, setUpProgramId] = useState<string>(selectedCourseId || courses[0]?._id || '');
  const [upSubjectId, setUpSubjectId] = useState<string>('general');
  const [upSubjects, setUpSubjects] = useState<GameSubjectSummary[]>([]);
  const [upSubject, setUpSubject] = useState('');
  const [upTopic, setUpTopic] = useState('');
  const [upLevel, setUpLevel] = useState<number>(1);
  const [upLang, setUpLang] = useState<'en' | 'ta' | 'bilingual'>('en');
  const [upText, setUpText] = useState('');
  const [upOpts, setUpOpts] = useState<[string, string, string, string]>(['', '', '', '']);
  const [upCorrectIdx, setUpCorrectIdx] = useState<number>(0);
  const [upExplanation, setUpExplanation] = useState('');
  const [upReference, setUpReference] = useState('');
  const [submittingUpload, setSubmittingUpload] = useState(false);

  // Report Modal
  const [reportTargetId, setReportTargetId] = useState<string | null>(null);
  const [reportReason, setReportReason] = useState('incorrect_answer');
  const [reportDetails, setReportDetails] = useState('');
  const [submittingReport, setSubmittingReport] = useState(false);

  // Leaderboard
  const [lbScope, setLbScope] = useState<'overall' | 'course' | 'weekly'>('overall');
  const [lbProgramId, setLbProgramId] = useState<string>(selectedCourseId || courses[0]?._id || '');
  const [lbRows, setLbRows] = useState<LeaderboardRow[]>([]);
  const [lbMyRank, setLbMyRank] = useState<LeaderboardRow | null>(null);
  const [loadingLb, setLoadingLb] = useState(false);

  useEffect(() => {
    if (selectedCourseId) {
      setFilterProgram(selectedCourseId);
      setUpProgramId(selectedCourseId);
      setLbProgramId(selectedCourseId);
    }
  }, [selectedCourseId]);

  useEffect(() => {
    if (!filterProgram) {
      setFeedSubjects([]);
      setFilterSubject('all');
      return;
    }
    gameApi.getSubjects(filterProgram, 'community')
      .then((res) => setFeedSubjects(res.subjects || []))
      .catch(() => setFeedSubjects([]));
  }, [filterProgram]);

  useEffect(() => {
    if (!upProgramId) {
      setUpSubjects([]);
      setUpSubjectId('general');
      return;
    }
    gameApi.getSubjects(upProgramId, 'community')
      .then((res) => {
        const list = res.subjects || [];
        setUpSubjects(list);
        const firstReal = list.find((s) => !s.isGeneral);
        setUpSubjectId(firstReal ? firstReal._id : 'general');
        setUpSubject(firstReal ? firstReal.name : '');
      })
      .catch(() => setUpSubjects([]));
  }, [upProgramId]);

  const loadFeed = useCallback(async (scopeMode: 'feed' | 'mine' = 'feed') => {
    setLoadingFeed(true);
    try {
      const res = await gameApi.getCommunityQuestions({
        programId: scopeMode === 'mine' ? '' : filterProgram,
        subjectId: scopeMode === 'mine' ? '' : (filterSubject !== 'all' ? filterSubject : ''),
        level: filterLevel,
        topic: filterTopic,
        search: searchQuery,
        sort: sortBy,
        scope: scopeMode,
      });
      setQuestions(res.questions || []);
    } catch (err: any) {
      toast.error(err?.message || 'Could not load community questions');
    } finally {
      setLoadingFeed(false);
    }
  }, [filterProgram, filterSubject, filterLevel, filterTopic, searchQuery, sortBy]);

  const loadLeaderboard = useCallback(async () => {
    setLoadingLb(true);
    try {
      const res = await gameApi.getLeaderboard(lbScope, lbScope === 'course' ? lbProgramId : undefined);
      setLbRows(res.entries || []);
      setLbMyRank(res.myRank || null);
    } catch (err: any) {
      toast.error(err?.message || 'Could not load leaderboard');
    } finally {
      setLoadingLb(false);
    }
  }, [lbScope, lbProgramId]);

  useEffect(() => {
    if (tab === 'answer') loadFeed('feed');
    else if (tab === 'mine') loadFeed('mine');
    else if (tab === 'leaderboard') loadLeaderboard();
  }, [tab, loadFeed, loadLeaderboard]);

  const handleAnswer = async (qId: string, optionId: string) => {
    if (answeringId) return;
    setAnsweringId(qId);
    try {
      const res = await gameApi.answerCommunityQuestion(qId, optionId);
      setAnswerResults((prev) => ({ ...prev, [qId]: res }));
      if (res.isCorrect) {
        gameAudio.correctChime(soundEnabled, 1);
        toast.success(res.message);
      } else {
        gameAudio.wrongBuzz(soundEnabled);
        toast.error(res.message);
      }
      // Update item locally so re-renders preserve answered state
      setQuestions((prev) =>
        prev.map((q) =>
          q._id === qId
            ? {
                ...q,
                correctOptionId: res.correctOptionId,
                explanation: res.explanation,
                myAttempt: {
                  selectedOptionId: optionId,
                  isCorrect: res.isCorrect,
                  pointsAwarded: res.pointsAwarded,
                  answeredAt: new Date().toISOString(),
                },
              }
            : q
        )
      );
    } catch (err: any) {
      toast.error(err?.message || 'Could not submit answer');
    } finally {
      setAnsweringId(null);
    }
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!upProgramId) return toast.error('Select a course first');
    setSubmittingUpload(true);
    try {
      const res = await gameApi.submitCommunityQuestion({
        programId: upProgramId,
        subjectId: upSubjectId !== 'general' ? upSubjectId : undefined,
        subject: upSubject,
        topic: upTopic || upSubject || 'General',
        levelNumber: Number(upLevel) || 1,
        language: upLang,
        questionText: upText,
        options: upOpts,
        correctOptionIndex: upCorrectIdx,
        explanation: upExplanation,
        referenceNote: upReference,
      });
      toast.success(res.message);
      setUpText('');
      setUpOpts(['', '', '', '']);
      setUpExplanation('');
      setUpReference('');
      setTab('mine');
    } catch (err: any) {
      toast.error(err?.message || 'Upload failed');
    } finally {
      setSubmittingUpload(false);
    }
  };

  const handleReportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportTargetId) return;
    setSubmittingReport(true);
    try {
      const res = await gameApi.reportCommunityQuestion(reportTargetId, reportReason, reportDetails);
      toast.success(res.message || 'Reported for moderation');
      setReportTargetId(null);
      setReportDetails('');
    } catch (err: any) {
      toast.error(err?.message || 'Could not submit report');
    } finally {
      setSubmittingReport(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Community Header & Two Clear Primary Actions */}
      <div className="rounded-3xl border border-white/10 bg-gradient-to-br from-[#0B1437] via-[#13224E] to-[#0D193C] p-5 sm:p-6 text-white shadow-xl">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full bg-amber-400/20 border border-amber-300/30 px-3 py-1 text-xs font-bold text-[#F4B400] mb-2">
              <Sparkles className="h-3.5 w-3.5" /> Peer-Powered Assessment
            </div>
            <h2 className="font-display text-2xl sm:text-3xl font-extrabold">Community Quiz Hub</h2>
            <p className="text-xs sm:text-sm text-white/75 mt-1">
              Upload course MCQs (identity automatically linked to your Axon ID), answer peers' questions (+1 pt, once per question), or play 50+ Levels.
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5 shrink-0">
            <button
              id="btn-comm-upload"
              onClick={() => setTab('upload')}
              className={`inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-extrabold transition-all cursor-pointer ${
                tab === 'upload'
                  ? 'bg-[#C5F542] text-[#0B1437] shadow-lg'
                  : 'bg-[#F4B400] hover:brightness-110 text-[#0B1437]'
              }`}
            >
              <Upload className="h-4 w-4" /> Upload Question
            </button>
            <button
              id="btn-comm-answer"
              onClick={() => setTab('answer')}
              className={`inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-sm font-bold transition-all cursor-pointer ${
                tab === 'answer'
                  ? 'bg-[#2D9CDB] text-white shadow-lg ring-2 ring-white/40'
                  : 'bg-white/15 hover:bg-white/25 text-white'
              }`}
            >
              <MessageSquarePlus className="h-4 w-4" /> Answer Questions
            </button>
            <button
              onClick={onPlayLevelMap}
              className="inline-flex items-center gap-2 rounded-full bg-emerald-500 hover:bg-emerald-400 text-[#0B1437] px-5 py-2.5 text-sm font-extrabold transition-all cursor-pointer"
            >
              <Play className="h-4 w-4 fill-current" /> 50+ Level Mode
            </button>
          </div>
        </div>

        {/* Sub-nav Pills */}
        <div className="mt-5 pt-4 border-t border-white/10 flex flex-wrap gap-2">
          {[
            { id: 'answer', label: 'Published Feed' },
            { id: 'upload', label: 'Upload Form' },
            { id: 'mine', label: 'My Contributions' },
            { id: 'leaderboard', label: 'Leaderboard' },
          ].map((item) => (
            <button
              key={item.id}
              onClick={() => setTab(item.id as CommunityTab)}
              className={`rounded-full px-4 py-1.5 text-xs font-bold transition-colors cursor-pointer ${
                tab === item.id ? 'bg-white text-[#0B1437]' : 'bg-white/10 text-white/80 hover:bg-white/20'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1 & 3: ANSWER QUESTIONS FEED / MY CONTRIBUTIONS */}
      {(tab === 'answer' || tab === 'mine') && (
        <div className="space-y-4">
          {tab === 'answer' && (
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
              <div className="relative lg:col-span-2">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search questions or topics..."
                  className="w-full rounded-xl border border-slate-200 pl-9 pr-3 py-2 text-sm outline-none focus:border-[#2D9CDB]"
                />
              </div>
              <select
                value={filterProgram}
                onChange={(e) => {
                  setFilterProgram(e.target.value);
                  setFilterSubject('all');
                }}
                className="rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-[#2D9CDB]"
              >
                <option value="">All My Courses</option>
                {courses.map((c) => (
                  <option key={c._id} value={c._id}>{c.title}</option>
                ))}
              </select>
              <select
                value={filterSubject}
                onChange={(e) => setFilterSubject(e.target.value)}
                disabled={!filterProgram}
                className="rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-[#2D9CDB] disabled:bg-slate-50 disabled:text-slate-400"
              >
                <option value="all">All Subjects</option>
                {feedSubjects.map((s) => (
                  <option key={s._id} value={s._id}>{s.name}</option>
                ))}
              </select>
              <input
                type="number"
                min={1}
                placeholder="Level (e.g. 1)"
                value={filterLevel}
                onChange={(e) => setFilterLevel(e.target.value)}
                className="rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-[#2D9CDB]"
              />
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as 'latest' | 'popular')}
                className="rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-[#2D9CDB]"
              >
                <option value="latest">Newest First</option>
                <option value="popular">Most Popular</option>
              </select>
            </div>
          )}

          {loadingFeed ? (
            <div className="py-12 text-center text-slate-500 text-sm">Loading questions...</div>
          ) : questions.length === 0 ? (
            <div className="rounded-3xl border border-slate-200 bg-white p-12 text-center space-y-3">
              <Filter className="h-10 w-10 text-slate-300 mx-auto" />
              <p className="text-slate-600 font-semibold text-sm">
                {tab === 'mine' ? 'You have not uploaded any questions yet.' : 'No published community questions match these filters yet.'}
              </p>
              <button
                onClick={() => setTab('upload')}
                className="rounded-full bg-[#0B1F3A] text-white px-5 py-2 text-xs font-bold cursor-pointer"
              >
                Upload the First Question
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {questions.map((q) => {
                const attempt = q.myAttempt;
                const localRes = answerResults[q._id];
                const isDone = Boolean(attempt || localRes);
                const revealedCorrectId = q.correctOptionId || localRes?.correctOptionId;

                return (
                  <div key={q._id} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="rounded-full bg-[#0B1F3A] text-white px-2.5 py-0.5 font-bold">
                            {q.courseName || 'Course'}
                          </span>
                          <span className="rounded-full bg-sky-50 text-sky-700 border border-sky-200 px-2.5 py-0.5 font-semibold">
                            Level {q.suggestedLevel} · {q.topic}
                          </span>
                          {q.isOwnQuestion && (
                            <span className="rounded-full bg-amber-100 text-amber-800 px-2.5 py-0.5 font-bold">
                              Your Question (0 pts practice)
                            </span>
                          )}
                          {tab === 'mine' && (
                            <span className={`rounded-full px-2.5 py-0.5 font-bold capitalize ${
                              q.status === 'published' || q.status === 'approved'
                                ? 'bg-emerald-100 text-emerald-700'
                                : q.status === 'rejected'
                                  ? 'bg-rose-100 text-rose-700'
                                  : 'bg-amber-100 text-amber-800'
                            }`}>
                              {q.status.replace('_', ' ')}
                            </span>
                          )}
                        </div>
                        {/* Authenticated Uploader Attribution */}
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 pt-1">
                          <UserCheck className="h-3.5 w-3.5 text-[#2D9CDB]" />
                          <span>
                            Uploaded by <strong className="text-slate-800">{q.creatorSnapshot?.name}</strong>{' '}
                            (<span className="font-mono">{q.creatorSnapshot?.loginId}</span>) —{' '}
                            <span className="capitalize font-semibold">{q.creatorSnapshot?.role}</span>
                          </span>
                          <span>· {new Date(q.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</span>
                        </div>
                      </div>

                      {!q.isOwnQuestion && (
                        <button
                          onClick={() => setReportTargetId(q._id)}
                          className="inline-flex items-center gap-1 rounded-full border border-slate-200 hover:border-rose-300 hover:text-rose-600 px-3 py-1 text-xs text-slate-500 transition-colors cursor-pointer"
                        >
                          <Flag className="h-3 w-3" /> Report
                        </button>
                      )}
                    </div>

                    <h3 className="font-semibold text-base sm:text-lg text-slate-900 leading-relaxed break-words">
                      {q.questionText}
                    </h3>

                    <div className="grid sm:grid-cols-2 gap-2.5">
                      {q.options.map((opt, idx) => {
                        const letter = ['A', 'B', 'C', 'D'][idx];
                        const isPicked = attempt?.selectedOptionId === opt.optionId;
                        const isRightOpt = Boolean(opt.isCorrect || (revealedCorrectId && revealedCorrectId === opt.optionId));

                        return (
                          <button
                            key={opt.optionId}
                            disabled={isDone || Boolean(answeringId)}
                            onClick={() => handleAnswer(q._id, opt.optionId)}
                            className={`text-left rounded-xl border px-3.5 py-2.5 text-sm flex items-start gap-2.5 transition-all ${
                              isDone
                                ? isRightOpt
                                  ? 'border-emerald-500 bg-emerald-50 text-emerald-950 font-semibold'
                                  : isPicked
                                    ? 'border-rose-400 bg-rose-50 text-rose-900'
                                    : 'border-slate-200 bg-slate-50 text-slate-600'
                                : 'border-slate-200 hover:border-[#2D9CDB] hover:bg-sky-50/40 text-slate-800 cursor-pointer'
                            }`}
                          >
                            <span className={`grid h-6 w-6 place-items-center rounded-full text-xs font-bold shrink-0 ${
                              isDone && isRightOpt
                                ? 'bg-emerald-600 text-white'
                                : isDone && isPicked
                                  ? 'bg-rose-600 text-white'
                                  : 'bg-[#0B1F3A] text-[#F4B400]'
                            }`}>
                              {letter}
                            </span>
                            <span className="leading-snug break-words">{opt.text}</span>
                          </button>
                        );
                      })}
                    </div>

                    {isDone && (
                      <div className={`rounded-xl border px-4 py-3 text-xs sm:text-sm space-y-1 ${
                        attempt?.isCorrect ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-slate-200 bg-slate-50 text-slate-800'
                      }`}>
                        {attempt && (
                          <div className="font-bold flex items-center gap-1.5">
                            {attempt.isCorrect ? (
                              <><CheckCircle2 className="h-4 w-4 text-emerald-600" /> Correct! {q.isOwnQuestion ? 'Own question (0 pts)' : `+${attempt.pointsAwarded} pt`}</>
                            ) : (
                              <><XCircle className="h-4 w-4 text-rose-600" /> Incorrect — Correct Answer Revealed Above</>
                            )}
                          </div>
                        )}
                        {q.explanation && (
                          <p className="leading-relaxed"><strong>Explanation:</strong> {q.explanation}</p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: UPLOAD COMMUNITY QUESTION */}
      {tab === 'upload' && (
        <form onSubmit={handleUploadSubmit} className="rounded-3xl border border-slate-200 bg-white p-5 sm:p-7 shadow-sm space-y-5">
          <div className="rounded-2xl bg-[#0B1F3A] text-white p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <ShieldCheck className="h-6 w-6 text-[#C5F542] shrink-0" />
              <div className="text-xs sm:text-sm">
                <div className="font-bold">Verified Uploader Identity (Auto-Attached by Server)</div>
                <div className="text-white/75">
                  {currentUser?.name} ({currentUser?.userId || currentUser?.email}) · Role:{' '}
                  <span className="uppercase font-bold text-[#F4B400]">{currentUser?.role}</span>
                </div>
              </div>
            </div>
            <span className="rounded-full bg-white/15 px-3 py-1 text-[11px] font-semibold">
              {currentUser?.role === 'student' ? 'Reviewed by Staff/Admin before publish' : 'Publishes immediately'}
            </span>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1">Course *</label>
              <select
                required
                value={upProgramId}
                onChange={(e) => setUpProgramId(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-[#2D9CDB]"
              >
                {courses.map((c) => (
                  <option key={c._id} value={c._id}>{c.title}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1">Subject *</label>
              <select
                value={upSubjectId}
                onChange={(e) => {
                  const id = e.target.value;
                  setUpSubjectId(id);
                  const found = upSubjects.find((s) => s._id === id);
                  setUpSubject(found && !found.isGeneral ? found.name : '');
                }}
                className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-[#2D9CDB]"
              >
                <option value="general">General Course Bank</option>
                {upSubjects.filter((s) => !s.isGeneral).map((s) => (
                  <option key={s._id} value={s._id}>{s.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1">Topic *</label>
              <input
                required
                value={upTopic}
                onChange={(e) => setUpTopic(e.target.value)}
                placeholder="Enter topic name"
                className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-[#2D9CDB]"
              />
            </div>
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1">Level (1–50+) *</label>
              <input
                type="number"
                min={1}
                required
                value={upLevel}
                onChange={(e) => setUpLevel(Math.max(1, Number(e.target.value) || 1))}
                className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-[#2D9CDB]"
              />
            </div>
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1">Language</label>
              <select
                value={upLang}
                onChange={(e) => setUpLang(e.target.value as 'en' | 'ta' | 'bilingual')}
                className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-[#2D9CDB]"
              >
                <option value="en">English</option>
                <option value="ta">Tamil</option>
                <option value="bilingual">Bilingual (Tamil + English)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1">Question Text *</label>
            <textarea
              required
              rows={3}
              value={upText}
              onChange={(e) => setUpText(e.target.value)}
              placeholder="Write a clear medical / curriculum question in English or Tamil..."
              className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-[#2D9CDB]"
            />
          </div>

          <div className="space-y-2.5">
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-500">
              Four Answer Options & Correct Answer Selection *
            </label>
            <div className="grid sm:grid-cols-2 gap-3">
              {[0, 1, 2, 3].map((i) => (
                <div
                  key={i}
                  className={`flex items-center gap-2 rounded-xl border p-2.5 ${
                    upCorrectIdx === i ? 'border-emerald-500 bg-emerald-50/50' : 'border-slate-200'
                  }`}
                >
                  <input
                    type="radio"
                    name="correctOpt"
                    checked={upCorrectIdx === i}
                    onChange={() => setUpCorrectIdx(i)}
                    className="h-4 w-4 accent-emerald-600 cursor-pointer"
                    title="Mark as correct option"
                  />
                  <span className="font-bold text-xs text-slate-500 w-5">{['A', 'B', 'C', 'D'][i]}</span>
                  <input
                    required
                    value={upOpts[i]}
                    onChange={(e) => {
                      const next = [...upOpts] as [string, string, string, string];
                      next[i] = e.target.value;
                      setUpOpts(next);
                    }}
                    placeholder={`Option ${['A', 'B', 'C', 'D'][i]} text`}
                    className="flex-1 bg-transparent text-sm outline-none"
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1">Explanation</label>
              <textarea
                rows={2}
                value={upExplanation}
                onChange={(e) => setUpExplanation(e.target.value)}
                placeholder="Explain why the marked option is correct..."
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-[#2D9CDB]"
              />
            </div>
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1">Optional Textbook / PDF Reference</label>
              <input
                value={upReference}
                onChange={(e) => setUpReference(e.target.value)}
                placeholder="e.g. Gunapadam Part 1, p.42"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-[#2D9CDB]"
              />
              <input
                value={upSubject}
                onChange={(e) => setUpSubject(e.target.value)}
                placeholder="Optional Subject Tag"
                className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-[#2D9CDB]"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submittingUpload}
              className="rounded-full bg-[#0B1F3A] hover:bg-[#16345E] text-[#F4B400] px-7 py-3 text-sm font-extrabold shadow-lg transition-all cursor-pointer disabled:opacity-50"
            >
              {submittingUpload ? 'Submitting...' : 'Submit Question'}
            </button>
          </div>
        </form>
      )}

      {/* TAB 4: LEADERBOARD */}
      {tab === 'leaderboard' && (
        <div className="rounded-3xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-display text-lg font-bold text-[#0B1F3A] flex items-center gap-2">
              <Trophy className="h-5 w-5 text-[#F4B400]" /> Academy Games Leaderboard
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              {(['overall', 'course', 'weekly'] as const).map((sc) => (
                <button
                  key={sc}
                  onClick={() => setLbScope(sc)}
                  className={`rounded-full px-4 py-1.5 text-xs font-bold capitalize cursor-pointer ${
                    lbScope === sc ? 'bg-[#0B1F3A] text-white' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {sc === 'weekly' ? 'This Week' : sc === 'course' ? 'Per Course' : 'Overall'}
                </button>
              ))}
              {lbScope === 'course' && (
                <select
                  value={lbProgramId}
                  onChange={(e) => setLbProgramId(e.target.value)}
                  className="rounded-full border border-slate-200 px-3 py-1.5 text-xs font-semibold outline-none"
                >
                  {courses.map((c) => (
                    <option key={c._id} value={c._id}>{c.title}</option>
                  ))}
                </select>
              )}
            </div>
          </div>

          {lbMyRank && (
            <div className="rounded-2xl bg-[#0B1437] text-white px-5 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="text-sm font-semibold">
                Your Rank: <span className="text-[#C5F542] font-black text-lg">#{lbMyRank.rank}</span>
              </div>
              <div className="flex items-center gap-4 text-xs">
                <span>Points: <strong className="text-[#F4B400]">{lbMyRank.points}</strong></span>
                <span>Levels Cleared: <strong>{lbMyRank.passedLevels}</strong></span>
                <span>Accuracy: <strong>{lbMyRank.accuracy}%</strong></span>
              </div>
            </div>
          )}

          {loadingLb ? (
            <div className="py-10 text-center text-slate-500 text-sm">Loading rankings...</div>
          ) : lbRows.length === 0 ? (
            <div className="py-10 text-center text-slate-500 text-sm">No scores recorded in this leaderboard window yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-[11px] uppercase tracking-wider text-slate-500">
                    <th className="py-2.5 pr-3">Rank</th>
                    <th className="py-2.5 pr-3">Learner</th>
                    <th className="py-2.5 pr-3">Levels Passed</th>
                    <th className="py-2.5 pr-3">Accuracy</th>
                    <th className="py-2.5 text-right">Points</th>
                  </tr>
                </thead>
                <tbody>
                  {lbRows.map((r) => (
                    <tr key={r.studentId} className="border-b border-slate-100 hover:bg-slate-50">
                      <td className="py-3 pr-3 font-bold">
                        {r.rank === 1 ? (
                          <span className="inline-flex items-center gap-1 text-amber-500"><Crown className="h-4 w-4" /> 1</span>
                        ) : r.rank <= 3 ? (
                          <span className="inline-flex items-center gap-1 text-slate-600"><Medal className="h-4 w-4" /> {r.rank}</span>
                        ) : (
                          `#${r.rank}`
                        )}
                      </td>
                      <td className="py-3 pr-3">
                        <div className="font-semibold text-slate-900">{r.displayName}</div>
                        {r.loginId && <div className="text-[11px] font-mono text-slate-400">{r.loginId}</div>}
                      </td>
                      <td className="py-3 pr-3 font-mono">{r.passedLevels}</td>
                      <td className="py-3 pr-3 font-mono">{r.accuracy}%</td>
                      <td className="py-3 text-right font-display font-bold text-[#0B1F3A]">{r.points}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Report Modal */}
      {reportTargetId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <form onSubmit={handleReportSubmit} className="max-w-md w-full rounded-3xl bg-white p-6 space-y-4 shadow-2xl">
            <h3 className="font-display text-lg font-bold text-[#0B1F3A] flex items-center gap-2">
              <Flag className="h-5 w-5 text-rose-500" /> Report Question
            </h3>
            <div>
              <label className="block text-xs font-bold uppercase text-slate-500 mb-1">Reason</label>
              <select
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none"
              >
                <option value="incorrect_answer">Incorrect Answer Key</option>
                <option value="duplicate">Duplicate Question</option>
                <option value="unclear_wording">Unclear / Incomplete Wording</option>
                <option value="offensive_content">Offensive or Inappropriate</option>
                <option value="unrelated_content">Unrelated to Course</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold uppercase text-slate-500 mb-1">Details (Optional)</label>
              <textarea
                rows={3}
                value={reportDetails}
                onChange={(e) => setReportDetails(e.target.value)}
                placeholder="Share page citation or why this needs review..."
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setReportTargetId(null)}
                className="rounded-full px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingReport}
                className="rounded-full bg-rose-600 text-white px-5 py-2 text-xs font-bold cursor-pointer"
              >
                {submittingReport ? 'Sending...' : 'Submit Report'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
