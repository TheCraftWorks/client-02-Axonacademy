import { classroomStore } from '@/lib/classroomStore';

export type GameType = 'fruit_cutter' | 'scoped_shooting' | 'community';

export interface GameCatalogEntry {
  gameType: GameType;
  title: string;
  subtitle: string;
  description: string;
  controlsHint: string;
  enabled: boolean;
  displayOrder: number;
}

export interface GameCourseSummary {
  _id: string;
  title: string;
  category?: string;
  specialty?: string;
  thumbnail?: string | null;
  approvedQuestionCount?: number;
  allowedGames: GameType[];
  rules: {
    questionsPerLevel: number;
    timePerQuestionSec: number;
    passMarkCount: number;
    pointsPerCorrect: number;
    retryAllowed: boolean;
  };
  gameStats: Record<string, {
    completedLevels: number;
    totalLevels?: number;
    readyLevelsCount?: number;
    currentUnlockedLevel: number;
    totalPoints: number;
    bestScore?: number;
    accuracyPercent?: number;
    lastPlayedAt?: string | null;
  }>;
}

export interface GameLevelInfo {
  _id: string;
  levelNumber: number;
  title: string;
  description: string;
  tierLabel: string;
  difficultyFocus: string;
  isActive: boolean;
  displayOrder: number;
  questionsRequired: number;
  timePerQuestionSec: number;
  passMarkCount: number;
  retryAllowed: boolean;
  availableQuestionCount: number;
  pendingApprovalCount?: number;
  courseApprovedCount?: number;
  isContentReady: boolean;
  isPlayable: boolean;
  unlocked: boolean;
  passed: boolean;
  studentState: 'locked' | 'available' | 'in_progress' | 'passed' | 'content_not_ready' | 'inactive';
  activeSessionId?: string | null;
  activeAnsweredCount?: number;
  progress?: {
    attemptsCount: number;
    bestScore: number;
    bestAccuracy: number;
    latestScore: number;
    passed: boolean;
    passedAt?: string | null;
    lastPlayedAt?: string | null;
  } | null;
}

export interface SafeQuestionOption {
  displayLabel: 'A' | 'B' | 'C' | 'D';
  optionId: string;
  text: string;
}

export interface SafeCurrentQuestion {
  index: number;
  totalQuestions: number;
  questionId: string;
  questionText: string;
  language: 'en' | 'ta' | 'bilingual';
  topic: string;
  timeLimitSec: number;
  remainingSec: number;
  questionStartedAt: string;
  creatorSnapshot?: { name: string; loginId: string; role: string } | null;
  options: SafeQuestionOption[];
}

export interface SafeSessionState {
  _id: string;
  program: string;
  gameType: GameType;
  levelNumber: number;
  status: 'in_progress' | 'completed' | 'abandoned' | 'expired';
  settingsSnapshot: {
    questionsPerLevel: number;
    timePerQuestionSec: number;
    passMarkCount: number;
    pointsPerCorrect: number;
    pointsWrongOrTimeout: number;
    retryAllowed: boolean;
    progressionPolicy: 'best' | 'latest';
  };
  currentIndex: number;
  totalQuestions: number;
  answeredCount: number;
  correctCount: number;
  totalPoints: number;
  startedAt: string;
  completedAt?: string | null;
  currentQuestion: SafeCurrentQuestion | null;
}

export interface AnswerSubmitResult {
  success: boolean;
  duplicateReplay?: boolean;
  isCorrect: boolean;
  outcome: 'correct' | 'wrong' | 'timeout';
  pointsAwarded: number;
  selectedOptionId: string | null;
  selectedLabel: string | null;
  correctOptionId: string | null;
  correctLabel: string | null;
  explanation: string;
  sourceRef?: { documentTitle?: string; pageNumber?: number | null; sourceType?: string } | null;
  isLastQuestion: boolean;
  session: SafeSessionState;
}

export interface SessionResultReview {
  sessionId: string;
  program: string;
  gameType: GameType;
  levelNumber: number;
  status: string;
  score: {
    correctCount: number;
    wrongCount: number;
    timeoutCount: number;
    totalQuestions: number;
    totalPoints: number;
    accuracyPercent: number;
    passed: boolean;
    totalTimeMs: number;
  };
  settingsSnapshot: SafeSessionState['settingsSnapshot'];
  nextLevelUnlocked: boolean;
  startedAt: string;
  completedAt: string;
  reviewItems: Array<{
    order: number;
    questionId: string;
    questionText: string;
    topic: string;
    language: string;
    explanation: string;
    sourceRef?: { documentTitle?: string; pageNumber?: number | null; sourceType?: string } | null;
    options: Array<{ displayLabel: string; optionId: string; text: string; isCorrect: boolean }>;
    selectedOptionId: string | null;
    selectedLabel: string | null;
    correctOptionId: string | null;
    correctLabel: string | null;
    outcome: 'correct' | 'wrong' | 'timeout';
    isCorrect: boolean;
    pointsAwarded: number;
    responseTimeMs: number;
  }>;
}

export interface CommunityQuestionItem {
  _id: string;
  program: string;
  courseName: string;
  subject?: string;
  topic: string;
  language: 'en' | 'ta' | 'bilingual';
  suggestedLevel: number;
  difficulty: string;
  questionText: string;
  options: Array<{ optionId: string; text: string; isCorrect?: boolean }>;
  explanation?: string;
  correctOptionId?: string | null;
  creatorSnapshot: { name: string; loginId: string; role: string };
  status: string;
  createdAt: string;
  stats: { attempts: number; correctCount: number };
  isOwnQuestion: boolean;
  myAttempt: {
    selectedOptionId: string;
    isCorrect: boolean;
    pointsAwarded: number;
    answeredAt: string;
  } | null;
}

export interface LeaderboardRow {
  rank: number;
  studentId: string;
  displayName: string;
  loginId: string;
  role: string;
  avatar?: string | null;
  points: number;
  correct: number;
  questions: number;
  gamesPlayed: number;
  passedLevels: number;
  accuracy: number;
}

function getApiBase(): string {
  const runtimeApiUrl =
    import.meta.env.VITE_API_URL ||
    import.meta.env.BACKEND_URL ||
    (typeof process !== 'undefined' ? process.env.VITE_API_URL || process.env.BACKEND_URL : '');
  return (runtimeApiUrl?.trim() || '/api/v1').replace(/\/+$/, '');
}

function getAuthHeaders(isJson = true): Record<string, string> {
  const savedToken = typeof window !== 'undefined' ? localStorage.getItem('accessToken') : null;
  const accessToken = classroomStore.getState().accessToken || savedToken;
  const headers: Record<string, string> = {};
  if (isJson) headers['Content-Type'] = 'application/json';
  if (accessToken) headers['Authorization'] = `Bearer ${accessToken}`;

  if (!import.meta.env.PROD) {
    const u = classroomStore.getState().currentUser;
    if (u?.email) {
      headers['x-dev-user-email'] = u.email;
      headers['x-dev-user-role'] = u.role;
      headers['x-dev-user-name'] = u.name || 'Dev User';
    }
  }
  return headers;
}

async function gameFetch<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(`${getApiBase()}/games${path}`, {
    credentials: 'include',
    headers: {
      ...getAuthHeaders(!(options.body instanceof FormData)),
      ...(options.headers as Record<string, string> | undefined),
    },
    ...options,
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err: any = new Error(payload?.message || `Request failed (${res.status})`);
    err.status = res.status;
    err.code = payload?.code;
    throw err;
  }
  return payload as T;
}

export const gameApi = {
  // Catalog & Progress
  getCatalog: () => gameFetch<{ success: boolean; games: GameCatalogEntry[]; defaults: any; courses: GameCourseSummary[] }>('/catalog'),
  getLevels: (gameType: GameType, programId: string) =>
    gameFetch<{ success: boolean; levels: GameLevelInfo[]; totalLevels: number }>(`/${gameType}/levels?programId=${encodeURIComponent(programId)}`),
  getMyProgress: () => gameFetch<any>('/me/progress'),
  getLeaderboard: (scope: 'overall' | 'course' | 'weekly', programId?: string) =>
    gameFetch<{ success: boolean; entries: LeaderboardRow[]; myRank: LeaderboardRow | null; visibility: string }>(
      `/leaderboard?scope=${scope}${programId ? `&programId=${encodeURIComponent(programId)}` : ''}`
    ),

  // Shared Sessions Engine
  startSession: (payload: { programId: string; gameType: GameType; levelNumber: number; forceNew?: boolean }) =>
    gameFetch<{ success: boolean; resumed: boolean; session: SafeSessionState }>('/sessions', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getSession: (sessionId: string) =>
    gameFetch<{ success: boolean; session: SafeSessionState; result?: SessionResultReview }>(`/sessions/${encodeURIComponent(sessionId)}`),
  submitAnswer: (sessionId: string, payload: { questionId: string; selectedOptionId: string | null; responseTimeMs?: number; idempotencyKey: string; isTimeout?: boolean }) =>
    gameFetch<AnswerSubmitResult>(`/sessions/${encodeURIComponent(sessionId)}/answer`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  completeSession: (sessionId: string) =>
    gameFetch<{ success: boolean; result: SessionResultReview }>(`/sessions/${encodeURIComponent(sessionId)}/complete`, {
      method: 'POST',
    }),

  // Community Quiz
  getCommunityQuestions: (params: { programId?: string; level?: string | number; topic?: string; search?: string; sort?: string; scope?: 'feed' | 'mine'; page?: number }) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '' && v !== null) qs.set(k, String(v));
    });
    return gameFetch<{ success: boolean; questions: CommunityQuestionItem[]; pagination: any }>(`/community/questions?${qs.toString()}`);
  },
  submitCommunityQuestion: (payload: {
    programId: string;
    subject?: string;
    topic: string;
    levelNumber: number;
    language?: 'en' | 'ta' | 'bilingual';
    questionText: string;
    options: [string, string, string, string];
    correctOptionIndex: number;
    explanation?: string;
    referenceNote?: string;
    allowedGames?: GameType[];
  }) =>
    gameFetch<{ success: boolean; message: string; question: any }>('/community/questions', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  answerCommunityQuestion: (questionId: string, selectedOptionId: string, responseTimeMs?: number) =>
    gameFetch<any>(`/community/questions/${encodeURIComponent(questionId)}/answer`, {
      method: 'POST',
      body: JSON.stringify({ selectedOptionId, responseTimeMs, idempotencyKey: `comm:${questionId}:${Date.now()}` }),
    }),
  reportCommunityQuestion: (questionId: string, reason: string, details: string) =>
    gameFetch<any>(`/community/questions/${encodeURIComponent(questionId)}/report`, {
      method: 'POST',
      body: JSON.stringify({ reason, details }),
    }),

  // Staff & Admin
  getStaffSources: (programId?: string) =>
    gameFetch<{ success: boolean; pdfDocuments: any[]; existingQuizzes: any[] }>(
      `/staff/sources${programId ? `?programId=${encodeURIComponent(programId)}` : ''}`
    ),
  getStaffQuestions: (params: Record<string, string | number | undefined>) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '' && v !== null) qs.set(k, String(v));
    });
    return gameFetch<any>(`/staff/questions?${qs.toString()}`);
  },
  createStaffQuestion: (payload: any) =>
    gameFetch<any>('/staff/questions', { method: 'POST', body: JSON.stringify(payload) }),
  updateStaffQuestion: (id: string, payload: any) =>
    gameFetch<any>(`/staff/questions/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(payload) }),
  reviewStaffQuestion: (id: string, payload: { decision: string; note?: string; suggestedLevel?: number; allowedGames?: GameType[] }) =>
    gameFetch<any>(`/staff/questions/${encodeURIComponent(id)}/review`, { method: 'POST', body: JSON.stringify(payload) }),
  bulkReviewQuestions: (payload: { questionIds: string[]; decision: string; suggestedLevel?: number; allowedGames?: GameType[] }) =>
    gameFetch<any>('/staff/questions/bulk-review', { method: 'POST', body: JSON.stringify(payload) }),
  getDuplicateGroups: (programId?: string) =>
    gameFetch<any>(`/staff/questions/duplicates${programId ? `?programId=${encodeURIComponent(programId)}` : ''}`),

  generateFromPdf: (formDataOrPayload: FormData | Record<string, any>) => {
    if (formDataOrPayload instanceof FormData) {
      return gameFetch<any>('/staff/documents/generate-from-pdf', { method: 'POST', body: formDataOrPayload });
    }
    return gameFetch<any>('/staff/documents/generate-from-pdf', {
      method: 'POST',
      body: JSON.stringify(formDataOrPayload),
    });
  },
  getGenerationJobs: (programId?: string) =>
    gameFetch<any>(`/staff/generation-jobs${programId ? `?programId=${encodeURIComponent(programId)}` : ''}`),
  getGenerationJobDetail: (jobId: string) =>
    gameFetch<any>(`/staff/generation-jobs/${encodeURIComponent(jobId)}`),
  retryGenerationJob: (jobId: string) =>
    gameFetch<any>(`/staff/generation-jobs/${encodeURIComponent(jobId)}/retry`, { method: 'POST' }),
  importExistingQuiz: (payload: any) =>
    gameFetch<any>('/staff/import-quiz', { method: 'POST', body: JSON.stringify(payload) }),

  getReports: (status = 'open') => gameFetch<any>(`/staff/reports?status=${encodeURIComponent(status)}`),
  resolveReport: (reportId: string, action: 'hide_question' | 'edit_resolved' | 'dismiss', note = '') =>
    gameFetch<any>(`/staff/reports/${encodeURIComponent(reportId)}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ action, note }),
    }),

  // Admin Levels, Settings & Analytics
  getAdminLevels: (programId: string, gameType: GameType) =>
    gameFetch<{ success: boolean; levels: GameLevelInfo[] }>(`/admin/levels?programId=${encodeURIComponent(programId)}&gameType=${gameType}`),
  createAdminLevel: (payload: any) =>
    gameFetch<any>('/admin/levels', { method: 'POST', body: JSON.stringify(payload) }),
  updateAdminLevel: (levelId: string, payload: any) =>
    gameFetch<any>(`/admin/levels/${encodeURIComponent(levelId)}`, { method: 'PUT', body: JSON.stringify(payload) }),
  autoMapLevels: (programId: string, gameType: GameType) =>
    gameFetch<any>('/admin/levels/auto-map', { method: 'POST', body: JSON.stringify({ programId, gameType }) }),
  getSettings: () => gameFetch<any>('/admin/settings'),
  updateSettings: (payload: any) => gameFetch<any>('/admin/settings', { method: 'PUT', body: JSON.stringify(payload) }),
  getAnalytics: (params: Record<string, string | number | undefined>) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '' && v !== null) qs.set(k, String(v));
    });
    return gameFetch<any>(`/admin/analytics?${qs.toString()}`);
  },
  getStudentAnalyticsDetail: (studentId: string) =>
    gameFetch<any>(`/admin/analytics/student/${encodeURIComponent(studentId)}`),
  getAuditLogs: () => gameFetch<any>('/admin/audit-logs'),

  // Export URLs (with auth fetch blob helper for clean download)
  downloadCsvExport: async (endpoint: '/admin/analytics/export' | '/staff/questions/export', filename: string, query?: string) => {
    const res = await fetch(`${getApiBase()}/games${endpoint}${query ? `?${query}` : ''}`, {
      credentials: 'include',
      headers: getAuthHeaders(false),
    });
    if (!res.ok) throw new Error('Failed to export CSV');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
};
