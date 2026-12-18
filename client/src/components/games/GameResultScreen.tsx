import React, { useState } from 'react';
import {
  Trophy, RotateCcw, ArrowRight, CheckCircle2, XCircle,
  Clock, BookOpen, Sparkles, Lock, ChevronLeft, FileText
} from 'lucide-react';
import type { GameLevelInfo, SessionResultReview } from '@/lib/gameApi';

interface Props {
  result: SessionResultReview;
  courseTitle: string;
  subjectName?: string;
  levels: GameLevelInfo[];
  retrying?: boolean;
  onRetry: () => void;
  onNextLevel: (levelNumber: number) => void;
  onBackToMap: () => void;
  onGoToGames: () => void;
}

export function GameResultScreen({
  result,
  courseTitle,
  subjectName,
  levels,
  retrying = false,
  onRetry,
  onNextLevel,
  onBackToMap,
  onGoToGames,
}: Props) {
  const [filter, setFilter] = useState<'all' | 'wrong' | 'correct'>('all');
  const { score } = result;
  const nextLvlNumber = result.levelNumber + 1;
  const nextLvl = levels.find((l) => l.levelNumber === nextLvlNumber);
  const canOpenNext = Boolean((result.nextLevelUnlocked || score.passed) && nextLvl && nextLvl.isActive);
  const nextIsReady = Boolean(nextLvl?.isContentReady);

  const items = result.reviewItems.filter((item) => {
    if (filter === 'wrong') return !item.isCorrect;
    if (filter === 'correct') return item.isCorrect;
    return true;
  });

  const formatTime = (ms: number) => {
    const sec = Math.max(1, Math.round((ms || 0) / 1000));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return m > 0 ? `${m}m ${s}s` : `${s}s`;
  };

  return (
    <div className="space-y-6">
      {/* Hero Summary Card */}
      <div className="relative overflow-hidden rounded-3xl border border-white/10 bg-gradient-to-br from-[#0B1437] via-[#131F4E] to-[#1A1038] p-6 sm:p-8 text-white shadow-2xl">
        <div className="pointer-events-none absolute -top-24 -right-24 h-64 w-64 rounded-full bg-[#F4B400]/15 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 -left-24 h-64 w-64 rounded-full bg-[#2D9CDB]/15 blur-3xl" />

        <div className="relative flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2">
            <div className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-[#F4B400]">
              <Sparkles className="h-3.5 w-3.5" />
              {courseTitle}{subjectName ? ` · ${subjectName}` : ''} · Level {result.levelNumber}
            </div>
            <h2 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight">
              {score.passed ? 'Level Completed!' : 'Level Failed'}
            </h2>
            <p className="text-sm text-white/75 max-w-xl">
              {score.passed
                ? `You scored ${score.correctCount} out of ${score.totalQuestions} (pass criteria: ${result.settingsSnapshot.passMarkCount}/${score.totalQuestions}).${result.nextLevelUnlocked ? ` Level ${nextLvlNumber} is now unlocked!` : ''}`
                : `You scored ${score.correctCount} out of ${score.totalQuestions}. You need at least ${result.settingsSnapshot.passMarkCount} correct answers to pass Level ${result.levelNumber} and unlock Level ${nextLvlNumber}.`}
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 shrink-0">
            <div className="rounded-2xl bg-white/10 border border-white/10 px-4 py-3 text-center">
              <div className="text-[11px] uppercase tracking-wider text-white/60">Total Questions</div>
              <div className="mt-1 font-display text-2xl font-extrabold text-white">
                {score.totalQuestions}
              </div>
            </div>
            <div className="rounded-2xl bg-emerald-500/15 border border-emerald-400/25 px-4 py-3 text-center">
              <div className="text-[11px] uppercase tracking-wider text-emerald-200/80">Correct</div>
              <div className="mt-1 font-display text-2xl font-extrabold text-emerald-300">
                {score.correctCount}
              </div>
            </div>
            <div className="rounded-2xl bg-rose-500/15 border border-rose-400/25 px-4 py-3 text-center">
              <div className="text-[11px] uppercase tracking-wider text-rose-200/80">Incorrect</div>
              <div className="mt-1 font-display text-2xl font-extrabold text-rose-300">
                {score.wrongCount}
              </div>
            </div>
            <div className="rounded-2xl bg-amber-500/15 border border-amber-400/25 px-4 py-3 text-center">
              <div className="text-[11px] uppercase tracking-wider text-amber-200/80">Unanswered</div>
              <div className="mt-1 font-display text-2xl font-extrabold text-amber-300">
                {score.timeoutCount}
              </div>
            </div>
            <div className="rounded-2xl bg-white/10 border border-white/10 px-4 py-3 text-center">
              <div className="text-[11px] uppercase tracking-wider text-white/60">Final Score</div>
              <div className="mt-1 font-display text-2xl font-extrabold text-[#C5F542]">
                {score.correctCount}/{score.totalQuestions}
              </div>
              <div className="text-[10px] text-white/65 font-mono">
                Pass: {result.settingsSnapshot.passMarkCount}/{score.totalQuestions} · {score.totalPoints} pts
              </div>
            </div>
            <div className="rounded-2xl bg-white/10 border border-white/10 px-4 py-3 text-center">
              <div className="text-[11px] uppercase tracking-wider text-white/60">Accuracy</div>
              <div className="mt-1 font-display text-2xl font-extrabold text-[#F4B400]">
                {score.accuracyPercent}%
              </div>
            </div>
            <div className="rounded-2xl bg-white/10 border border-white/10 px-4 py-3 text-center">
              <div className="text-[11px] uppercase tracking-wider text-white/60">Time Taken</div>
              <div className="mt-1 font-display text-xl font-extrabold text-sky-300 flex items-center justify-center gap-1">
                <Clock className="h-4 w-4" /> {formatTime(score.totalTimeMs)}
              </div>
            </div>
            <div className={`rounded-2xl border px-4 py-3 text-center ${score.passed ? 'bg-emerald-500/20 border-emerald-400/40' : 'bg-rose-500/20 border-rose-400/40'}`}>
              <div className="text-[11px] uppercase tracking-wider text-white/75">Status</div>
              <div className={`mt-1 font-display text-base sm:text-lg font-extrabold ${score.passed ? 'text-emerald-300' : 'text-rose-200'}`}>
                {score.passed ? 'LEVEL COMPLETED' : 'LEVEL FAILED'}
              </div>
            </div>
          </div>
        </div>

        <div className="relative mt-6 pt-5 border-t border-white/10 flex flex-wrap items-center gap-3">
          {!score.passed ? (
            <>
              <button
                id="btn-play-again"
                type="button"
                disabled={retrying}
                onClick={onRetry}
                className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 rounded-full bg-[#C5F542] hover:brightness-105 text-[#0B1437] px-7 py-3 text-sm font-black shadow-lg transition-all cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                <RotateCcw className={`h-4 w-4 ${retrying ? 'animate-spin' : ''}`} />
                {retrying ? `STARTING LEVEL ${result.levelNumber}...` : `PLAY AGAIN – LEVEL ${result.levelNumber}`}
              </button>
              <button
                id="btn-go-back-games"
                type="button"
                disabled={retrying}
                onClick={onGoToGames}
                className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 rounded-full bg-white/15 hover:bg-white/25 border border-white/20 text-white px-7 py-3 text-sm font-bold transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                <ChevronLeft className="h-4 w-4" /> GO BACK TO GAMES
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={onBackToMap}
                className="inline-flex items-center gap-2 rounded-full bg-white/10 hover:bg-white/20 px-5 py-2.5 text-sm font-semibold transition-colors cursor-pointer"
              >
                <ChevronLeft className="h-4 w-4" /> Level Map
              </button>

              {result.settingsSnapshot.retryAllowed && (
                <button
                  type="button"
                  onClick={onRetry}
                  className="inline-flex items-center gap-2 rounded-full bg-[#2D9CDB] hover:brightness-110 text-white px-5 py-2.5 text-sm font-bold shadow-lg transition-all cursor-pointer"
                >
                  <RotateCcw className="h-4 w-4" /> Retry Level {result.levelNumber}
                </button>
              )}

              {canOpenNext ? (
                <button
                  id="btn-next-level"
                  type="button"
                  onClick={() => onNextLevel(nextLvlNumber)}
                  className={`inline-flex items-center gap-2 rounded-full px-6 py-2.5 text-sm font-extrabold shadow-lg transition-all cursor-pointer ml-auto ${
                    nextIsReady
                      ? 'bg-[#C5F542] hover:brightness-105 text-[#0B1437]'
                      : 'bg-[#F4B400] hover:brightness-105 text-[#0B1437]'
                  }`}
                >
                  {nextIsReady ? `NEXT LEVEL (Level ${nextLvlNumber})` : `Next Level Info (Level ${nextLvlNumber})`}
                  <ArrowRight className="h-4 w-4" />
                </button>
              ) : (
                <div className="ml-auto inline-flex items-center gap-2 rounded-full bg-amber-500/20 border border-amber-400/30 px-4 py-2 text-xs font-semibold text-amber-200">
                  <Lock className="h-3.5 w-3.5" /> Level {nextLvlNumber} unlocked — check Level Map for details
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Answer Review & Explanations */}
      <div className="rounded-3xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-lg font-bold text-[#0B1F3A] flex items-center gap-2">
              <BookOpen className="h-5 w-5 text-[#2D9CDB]" /> Answer Review & Explanations
            </h3>
            <p className="text-xs text-slate-500">Review every question, correct answer, and verified source reference</p>
          </div>
          <div className="flex rounded-xl bg-slate-100 p-1 text-xs font-semibold">
            {([
              { id: 'all', label: `All (${result.reviewItems.length})` },
              { id: 'wrong', label: `Wrong / Timeout (${result.reviewItems.filter((i) => !i.isCorrect).length})` },
              { id: 'correct', label: `Correct (${result.reviewItems.filter((i) => i.isCorrect).length})` },
            ] as const).map((t) => (
              <button
                key={t.id}
                onClick={() => setFilter(t.id)}
                className={`rounded-lg px-3 py-1.5 transition-colors cursor-pointer ${
                  filter === t.id ? 'bg-[#0B1F3A] text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-4">
          {items.length === 0 && (
            <div className="py-8 text-center text-sm text-slate-500">No questions match this filter.</div>
          )}
          {items.map((item) => (
            <div
              key={item.questionId}
              className={`rounded-2xl border p-4 sm:p-5 space-y-3 ${
                item.isCorrect ? 'border-emerald-200 bg-emerald-50/30' : 'border-rose-200 bg-rose-50/30'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-[#0B1F3A] text-white px-2.5 py-0.5 text-[11px] font-bold">
                      Q{item.order + 1}
                    </span>
                    <span className="rounded-full bg-slate-100 text-slate-700 px-2.5 py-0.5 text-[11px] font-medium">
                      {item.topic}
                    </span>
                    {item.sourceRef?.documentTitle && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 text-sky-700 border border-sky-200 px-2.5 py-0.5 text-[11px] font-medium">
                        <FileText className="h-3 w-3" />
                        {item.sourceRef.documentTitle}
                        {item.sourceRef.pageNumber ? ` · p.${item.sourceRef.pageNumber}` : ''}
                      </span>
                    )}
                  </div>
                  <p className="font-semibold text-slate-900 text-sm sm:text-base leading-relaxed">
                    {item.questionText}
                  </p>
                </div>
                <span className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-bold shrink-0 ${
                  item.isCorrect
                    ? 'bg-emerald-100 text-emerald-700'
                    : item.outcome === 'timeout'
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-rose-100 text-rose-700'
                }`}>
                  {item.isCorrect ? (
                    <><CheckCircle2 className="h-3.5 w-3.5" /> +1 Mark</>
                  ) : item.outcome === 'timeout' ? (
                    <><Clock className="h-3.5 w-3.5" /> Timeout</>
                  ) : (
                    <><XCircle className="h-3.5 w-3.5" /> Wrong</>
                  )}
                </span>
              </div>

              <div className="grid sm:grid-cols-2 gap-2">
                {item.options.map((opt) => {
                  const wasSelected = item.selectedOptionId === opt.optionId;
                  const isRight = opt.isCorrect;
                  return (
                    <div
                      key={opt.optionId}
                      className={`rounded-xl border px-3.5 py-2.5 text-sm flex items-start gap-2.5 ${
                        isRight
                          ? 'border-emerald-400 bg-emerald-50 text-emerald-950 font-semibold'
                          : wasSelected
                            ? 'border-rose-400 bg-rose-50 text-rose-900'
                            : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      <span className={`grid h-6 w-6 place-items-center rounded-full text-xs font-bold shrink-0 ${
                        isRight ? 'bg-emerald-600 text-white' : wasSelected ? 'bg-rose-600 text-white' : 'bg-slate-100 text-slate-700'
                      }`}>
                        {opt.displayLabel}
                      </span>
                      <span className="leading-snug break-words">{opt.text}</span>
                    </div>
                  );
                })}
              </div>

              {item.explanation && (
                <div className="rounded-xl bg-white/80 border border-slate-200 px-4 py-3 text-xs sm:text-sm text-slate-700 leading-relaxed">
                  <strong className="text-[#0B1F3A]">Explanation:</strong> {item.explanation}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
