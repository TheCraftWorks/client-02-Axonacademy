import React from 'react';
import { Play, Trophy, Gamepad2 } from 'lucide-react';
import { type GameType } from '@/lib/gameApi';

export interface CourseWiseGameStat {
  completedLevels: number;
  totalLevels: number;
  currentUnlockedLevel: number;
  totalPoints: number;
  bestScore: number;
  accuracyPercent: number;
  lastPlayedAt?: string | null;
}

export interface CourseWiseProgressRow {
  programId: string;
  courseTitle: string;
  category?: string;
  games: Record<GameType, CourseWiseGameStat>;
}

const GAME_META: Array<{ key: GameType; label: string; bar: string; pill: string }> = [
  { key: 'fruit_cutter', label: 'Fruit Cutter', bar: 'from-orange-400 to-rose-500', pill: 'bg-orange-100 text-orange-800' },
  { key: 'scoped_shooting', label: 'Precision Shooting', bar: 'from-sky-500 to-indigo-600', pill: 'bg-sky-100 text-sky-800' },
  { key: 'community', label: 'Community Quiz', bar: 'from-amber-400 to-orange-500', pill: 'bg-amber-100 text-amber-800' },
];

export function StudentCourseProgressSection({
  courseWiseProgress,
  onLaunchCourseGame,
}: {
  courseWiseProgress: CourseWiseProgressRow[];
  onLaunchCourseGame?: (programId: string, gameType: GameType) => void;
}) {
  if (!courseWiseProgress || courseWiseProgress.length === 0) {
    return (
      <div className="rounded-3xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-500">
        No enrolled courses found for Game Mode yet.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Gamepad2 className="h-5 w-5 text-[#2D9CDB]" />
          <h3 className="font-display text-lg font-extrabold text-[#0B1F3A]">
            Course-Wise Independent Game Progress (Levels 1–50+)
          </h3>
        </div>
        <span className="text-xs text-slate-500">
          {courseWiseProgress.length} Enrolled Course{courseWiseProgress.length === 1 ? '' : 's'} · Separate Tracking per Course &amp; Game
        </span>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {courseWiseProgress.map((course) => {
          const totalPts = GAME_META.reduce((s, gm) => s + (course.games?.[gm.key]?.totalPoints || 0), 0);
          return (
            <div key={course.programId} className="rounded-3xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
              <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
                <div>
                  <h4 className="font-display text-base font-extrabold text-[#0B1F3A]">{course.courseTitle}</h4>
                  <p className="text-xs text-slate-500">{course.category || 'Enrolled Curriculum'}</p>
                </div>
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-3 py-1 text-xs font-extrabold text-amber-800">
                  <Trophy className="h-3.5 w-3.5" /> {totalPts} pts
                </span>
              </div>

              <div className="space-y-3">
                {GAME_META.map((gm) => {
                  const st = course.games?.[gm.key] || {
                    completedLevels: 0,
                    totalLevels: 50,
                    currentUnlockedLevel: 1,
                    totalPoints: 0,
                    bestScore: 0,
                    accuracyPercent: 0,
                    lastPlayedAt: null,
                  };
                  const totalLvls = st.totalLevels || 50;
                  const pct = Math.min(100, Math.round((st.completedLevels / totalLvls) * 100));

                  return (
                    <div key={gm.key} className="rounded-2xl border border-slate-100 bg-slate-50/70 p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${gm.pill}`}>{gm.label}</span>
                          <span className="text-xs font-bold text-slate-700">
                            {st.completedLevels}/{totalLvls} levels
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] font-mono text-slate-500">
                            Unlocked Lvl {st.currentUnlockedLevel}
                          </span>
                          {onLaunchCourseGame && (
                            <button
                              type="button"
                              onClick={() => onLaunchCourseGame(course.programId, gm.key)}
                              className="inline-flex items-center gap-1 rounded-full bg-[#0B1F3A] hover:bg-[#163661] text-white px-2.5 py-1 text-[10px] font-bold cursor-pointer"
                            >
                              <Play className="h-2.5 w-2.5 fill-current" /> Play
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden">
                        <div
                          className={`h-full rounded-full bg-gradient-to-r ${gm.bar} transition-all`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                        <span>Best: <strong className="text-slate-700">{st.bestScore}</strong> · Accuracy: <strong className="text-slate-700">{st.accuracyPercent}%</strong></span>
                        <span>
                          {st.lastPlayedAt
                            ? `Last played: ${new Date(st.lastPlayedAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}`
                            : 'Not played yet'}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
