import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Volume2, VolumeX, Pause, Play, Sparkles, Clock, Flame,
  CheckCircle2, XCircle, ChevronLeft, Eye, ArrowRight, ThumbsDown, RefreshCw, SlidersHorizontal
} from 'lucide-react';
import { gameApi, type AnswerSubmitResult, type SafeSessionState, type SessionResultReview } from '@/lib/gameApi';
import { gameAudio } from '@/utils/gameAudio';
import { toast } from 'sonner';

interface Props {
  initialSession: SafeSessionState;
  courseTitle: string;
  subjectName?: string;
  soundEnabled: boolean;
  onToggleSound: () => void;
  reducedMotion: boolean;
  onToggleReducedMotion: () => void;
  onCompleted: (result: SessionResultReview) => void;
  onGoToGames?: () => void;
  onExit: () => void;
}

type FruitType = 'orange' | 'apple' | 'banana' | 'mango';

interface FruitEntity {
  index: number;
  fruitType: FruitType;
  optionId: string;
  displayLabel: 'A' | 'B' | 'C' | 'D';
  text: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  cardW: number;
  cardH: number;
  juiceColor: string;
  sliced: boolean;
}

interface JuiceParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  color: string;
  life: number;
  maxLife: number;
}

type CelebKind = 'confetti' | 'flower' | 'petal' | 'paper' | 'ring';
interface CelebrationParticle {
  kind: CelebKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rotation: number;
  vRot: number;
  swayPhase: number;
  swayAmp: number;
  color: string;
  life: number;
  maxLife: number;
}

interface SlashPoint {
  x: number;
  y: number;
  t: number;
}

const FRUIT_SPECS: Array<{ type: FruitType; juice: string; bg: string; border: string; name: string }> = [
  { type: 'orange', juice: '#F97316', bg: 'from-orange-500/25 to-amber-500/15', border: 'border-orange-400/55', name: 'Orange' },
  { type: 'apple', juice: '#EF4444', bg: 'from-red-500/25 to-rose-500/15', border: 'border-red-400/55', name: 'Apple' },
  { type: 'banana', juice: '#FACC15', bg: 'from-yellow-400/25 to-amber-300/15', border: 'border-yellow-300/60', name: 'Banana' },
  { type: 'mango', juice: '#FB923C', bg: 'from-amber-500/25 to-orange-400/15', border: 'border-amber-300/55', name: 'Mango' },
];

const CELEBRATION_COLORS = [
  '#C5F542', '#F4B400', '#38BDF8', '#FB7185', '#A78BFA', '#34D399', '#F97316', '#FDE047', '#F472B6',
];

// Independent energetic 2D arcade bounce seeds (never moving together in lockstep)
const BOUNCE_SEEDS = [
  { dirX: 1, dirY: -1, spdX: 158, spdY: 132 },
  { dirX: -1, dirY: -1, spdX: 184, spdY: 148 },
  { dirX: 1, dirY: 1, spdX: 146, spdY: 162 },
  { dirX: -1, dirY: 1, spdX: 196, spdY: 124 },
];

function FruitArt({ type, sliced }: { type: FruitType; sliced: boolean }) {
  const splitStyle = sliced ? ' -translate-x-4 -rotate-12 opacity-45 scale-90 transition-all duration-300' : '';
  return (
    <div className={`relative h-14 w-14 sm:h-16 sm:w-16 select-none pointer-events-none ${splitStyle}`}>
      {type === 'orange' && (
        <svg viewBox="0 0 80 80" className="h-full w-full drop-shadow-lg">
          <defs>
            <radialGradient id="og" cx="35%" cy="30%" r="65%">
              <stop offset="0%" stopColor="#FED7AA" />
              <stop offset="45%" stopColor="#F97316" />
              <stop offset="100%" stopColor="#C2410C" />
            </radialGradient>
          </defs>
          <path d="M40 16 C45 6 58 8 54 18 Z" fill="#22C55E" />
          <circle cx="40" cy="44" r="26" fill="url(#og)" />
          <ellipse cx="31" cy="34" rx="7" ry="4" fill="white" fillOpacity="0.3" transform="rotate(-25 31 34)" />
        </svg>
      )}
      {type === 'apple' && (
        <svg viewBox="0 0 80 80" className="h-full w-full drop-shadow-lg">
          <defs>
            <radialGradient id="apg" cx="35%" cy="30%" r="65%">
              <stop offset="0%" stopColor="#FCA5A5" />
              <stop offset="50%" stopColor="#EF4444" />
              <stop offset="100%" stopColor="#991B1B" />
            </radialGradient>
          </defs>
          <path d="M40 12 Q42 20 40 24" stroke="#78350F" strokeWidth="3.5" fill="none" strokeLinecap="round" />
          <path d="M41 18 C50 8 60 12 52 22 Z" fill="#16A34A" />
          <path d="M40 23 C25 20 14 34 18 52 C21 66 33 70 40 66 C47 70 59 66 62 52 C66 34 55 20 40 23 Z" fill="url(#apg)" />
          <ellipse cx="29" cy="36" rx="5" ry="9" fill="white" fillOpacity="0.28" transform="rotate(-15 29 36)" />
        </svg>
      )}
      {type === 'banana' && (
        <svg viewBox="0 0 80 80" className="h-full w-full drop-shadow-lg">
          <defs>
            <linearGradient id="bng" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#FEF08A" />
              <stop offset="60%" stopColor="#FACC15" />
              <stop offset="100%" stopColor="#CA8A04" />
            </linearGradient>
          </defs>
          <path d="M18 50 C26 66 56 62 66 34 C68 28 65 20 60 18 C58 26 50 48 22 46 C18 46 16 48 18 50 Z" fill="url(#bng)" />
          <path d="M22 44 C30 56 52 54 62 28" stroke="#FEF9C3" strokeWidth="3" fill="none" strokeLinecap="round" strokeOpacity="0.65" />
          <rect x="59" y="14" width="5" height="6" rx="2" fill="#78350F" transform="rotate(20 61 17)" />
        </svg>
      )}
      {type === 'mango' && (
        <svg viewBox="0 0 80 80" className="h-full w-full drop-shadow-lg">
          <defs>
            <linearGradient id="mgg" x1="20%" y1="10%" x2="80%" y2="90%">
              <stop offset="0%" stopColor="#FB7185" />
              <stop offset="50%" stopColor="#FB923C" />
              <stop offset="100%" stopColor="#FACC15" />
            </linearGradient>
          </defs>
          <path d="M38 14 C46 7 56 12 48 20 Z" fill="#16A34A" />
          <path d="M42 20 C24 20 18 38 22 54 C26 68 42 70 52 60 C62 50 62 20 42 20 Z" fill="url(#mgg)" />
          <ellipse cx="32" cy="34" rx="5" ry="8" fill="white" fillOpacity="0.28" transform="rotate(-12 32 34)" />
        </svg>
      )}
    </div>
  );
}

function segmentIntersectsCircle(x1: number, y1: number, x2: number, y2: number, cx: number, cy: number, r: number) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(cx - x1, cy - y1) <= r;
  let t = ((cx - x1) * dx + (cy - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const nearX = x1 + t * dx;
  const nearY = y1 + t * dy;
  return Math.hypot(cx - nearX, cy - nearY) <= r;
}

function drawFlowerShape(ctx: CanvasRenderingContext2D, r: number, color: string) {
  ctx.fillStyle = color;
  for (let p = 0; p < 5; p++) {
    const a = (Math.PI * 2 * p) / 5;
    ctx.beginPath();
    ctx.ellipse(Math.cos(a) * r * 0.65, Math.sin(a) * r * 0.65, r * 0.52, r * 0.36, a, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#FEF08A';
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.32, 0, Math.PI * 2);
  ctx.fill();
}

export function FruitCutterGame({
  initialSession,
  courseTitle,
  subjectName,
  soundEnabled,
  onToggleSound,
  reducedMotion,
  onToggleReducedMotion,
  onCompleted,
  onGoToGames,
  onExit,
}: Props) {
  const [session, setSession] = useState<SafeSessionState>(initialSession);
  const [paused, setPaused] = useState(false);
  const [combo, setCombo] = useState(0);
  const [scorePop, setScorePop] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<AnswerSubmitResult | null>(null);
  const [shakeWrong, setShakeWrong] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [finalizeError, setFinalizeError] = useState<string | null>(null);
  const [finalizing, setFinalizing] = useState(false);
  const [showAudioPop, setShowAudioPop] = useState(false);
  const [masterVol, setMasterVol] = useState<number>(() => gameAudio.getVolumes().master);
  const [sfxVol, setSfxVol] = useState<number>(() => gameAudio.getVolumes().sfx);
  const [timeLeftSec, setTimeLeftSec] = useState<number>(
    initialSession.currentQuestion?.remainingSec ?? initialSession.settingsSnapshot.timePerQuestionSec
  );
  const [isMobileView, setIsMobileView] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false
  );
  const [mobilePair, setMobilePair] = useState<0 | 1>(0);

  const arenaRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fruitDomRefs = useRef<Array<HTMLDivElement | null>>([null, null, null, null]);
  const entitiesRef = useRef<FruitEntity[]>([]);
  const particlesRef = useRef<JuiceParticle[]>([]);
  const celebParticlesRef = useRef<CelebrationParticle[]>([]);
  const slashPointsRef = useRef<SlashPoint[]>([]);
  const draggingRef = useRef(false);
  const prevPtrRef = useRef<{ x: number; y: number } | null>(null);
  const answerLockRef = useRef(false);
  const questionStartMsRef = useRef<number>(Date.now());
  const pausedRef = useRef(paused);
  const feedbackRef = useRef<AnswerSubmitResult | null>(feedback);
  const mobilePairRef = useRef<0 | 1>(0);
  const isMobileRef = useRef(isMobileView);
  const lastSlicedIdxRef = useRef<number>(-1);
  const advanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scorePopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shakeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  pausedRef.current = paused;
  feedbackRef.current = feedback;
  isMobileRef.current = isMobileView;
  mobilePairRef.current = mobilePair;

  useEffect(() => {
    gameAudio.setVolumes({ master: masterVol, sfx: sfxVol });
  }, [masterVol, sfxVol]);

  useEffect(() => {
    const syncViewport = () => setIsMobileView(window.innerWidth < 640);
    syncViewport();
    window.addEventListener('resize', syncViewport);
    return () => window.removeEventListener('resize', syncViewport);
  }, []);

  // When feedback reveals the correct answer on mobile, show the pair containing the right fruit
  useEffect(() => {
    if (!feedback || !isMobileView || !session.currentQuestion) return;
    const rightIdx = session.currentQuestion.options.findIndex((o) => o.optionId === feedback.correctOptionId);
    if (rightIdx >= 0) {
      const targetPair: 0 | 1 = rightIdx < 2 ? 0 : 1;
      setMobilePair(targetPair);
      mobilePairRef.current = targetPair;
    }
  }, [feedback, isMobileView, session.currentQuestion]);

  const switchMobilePair = useCallback((nextPair: 0 | 1) => {
    setMobilePair(nextPair);
    mobilePairRef.current = nextPair;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (advanceTimerRef.current) clearTimeout(advanceTimerRef.current);
      if (scorePopTimerRef.current) clearTimeout(scorePopTimerRef.current);
      if (shakeTimerRef.current) clearTimeout(shakeTimerRef.current);
    };
  }, []);

  const currentQ = session.currentQuestion;
  const timeLimit = session.settingsSnapshot.timePerQuestionSec;

  const spawnCelebrationBurst = useCallback((originX: number, originY: number) => {
    const arena = arenaRef.current;
    const w = Math.max(300, arena?.clientWidth || 800);
    const h = Math.max(360, arena?.clientHeight || 480);

    const list: CelebrationParticle[] = [];
    // Expanding golden glow ring around the sliced right fruit
    list.push({
      kind: 'ring',
      x: originX,
      y: originY,
      vx: 0,
      vy: 0,
      size: 28,
      rotation: 0,
      vRot: 0,
      swayPhase: 0,
      swayAmp: 0,
      color: '#C5F542',
      life: 0,
      maxLife: 0.72,
    });

    const total = reducedMotion ? 26 : 82;
    for (let i = 0; i < total; i++) {
      const r = i % 10;
      const kind: CelebKind = r < 4 ? 'confetti' : r < 6 ? 'flower' : r < 8 ? 'petal' : 'paper';
      const fromOrigin = i < total * 0.55;
      const sx = fromOrigin ? originX + (Math.random() - 0.5) * 40 : Math.random() * w;
      const sy = fromOrigin ? originY + (Math.random() - 0.5) * 28 : -16 - Math.random() * 90;
      const ang = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.4;
      const spd = fromOrigin ? 150 + Math.random() * 270 : 40 + Math.random() * 80;

      list.push({
        kind,
        x: sx,
        y: sy,
        vx: fromOrigin ? Math.cos(ang) * spd : (Math.random() - 0.5) * 90,
        vy: fromOrigin ? Math.sin(ang) * spd - 60 : 85 + Math.random() * 145,
        size: kind === 'flower' ? 9 + Math.random() * 6 : kind === 'paper' ? 8 + Math.random() * 7 : 6 + Math.random() * 5,
        rotation: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 7.5,
        swayPhase: Math.random() * Math.PI * 2,
        swayAmp: 22 + Math.random() * 34,
        color: CELEBRATION_COLORS[Math.floor(Math.random() * CELEBRATION_COLORS.length)],
        life: 0,
        maxLife: 1.45 + Math.random() * 0.85,
      });
    }
    celebParticlesRef.current = list;
  }, [reducedMotion]);

  const spawnFruitsForQuestion = useCallback(() => {
    if (!currentQ) return;
    const rect = arenaRef.current?.getBoundingClientRect();
    const w = Math.max(300, rect?.width || 800);
    const h = Math.max(360, rect?.height || 480);

    const mobileMode = isMobileRef.current;
    const visibleCount = mobileMode ? 2 : 4;
    const cellW = w / visibleCount;
    const cardW = mobileMode
      ? Math.min(168, Math.max(128, Math.floor(cellW - 14)))
      : Math.min(188, Math.max(98, Math.floor(cellW - 12)));
    const cardH = 122;
    const speedScale = mobileMode ? 0.68 : (w < 900 ? 0.86 : 1.0);
    const bottomLimit = mobileMode ? h - 124 : h - 76;

    entitiesRef.current = currentQ.options.map((opt, idx) => {
      const spec = FRUIT_SPECS[idx % FRUIT_SPECS.length];
      const slot = mobileMode ? idx % 2 : idx;
      const seed = BOUNCE_SEEDS[idx % BOUNCE_SEEDS.length];
      const startX = Math.max(cardW / 2 + 8, Math.min(w - cardW / 2 - 8, slot * cellW + cellW / 2));
      const rowFrac = idx % 2 === 0 ? 0.34 : 0.66;
      const startY = Math.max(76, Math.min(bottomLimit, h * rowFrac));

      return {
        index: idx,
        fruitType: spec.type,
        optionId: opt.optionId,
        displayLabel: opt.displayLabel,
        text: opt.text,
        x: startX,
        y: reducedMotion ? h * (mobileMode ? 0.44 : 0.48) : startY,
        vx: reducedMotion ? 0 : seed.dirX * seed.spdX * speedScale,
        vy: reducedMotion ? 0 : seed.dirY * seed.spdY * speedScale,
        cardW,
        cardH,
        juiceColor: spec.juice,
        sliced: false,
      };
    });

    particlesRef.current = [];
    celebParticlesRef.current = [];
    slashPointsRef.current = [];
    answerLockRef.current = false;
    lastSlicedIdxRef.current = -1;
    setMobilePair(0);
    mobilePairRef.current = 0;
    setShakeWrong(false);
    questionStartMsRef.current = Date.now();
    setFeedback(null);
    setTimeLeftSec(currentQ.remainingSec ?? timeLimit);
  }, [currentQ?.questionId, reducedMotion, timeLimit]);

  useEffect(() => {
    spawnFruitsForQuestion();
  }, [spawnFruitsForQuestion]);

  const finalizeSessionNow = useCallback(async () => {
    setFinalizing(true);
    setFinalizeError(null);
    try {
      const comp = await gameApi.completeSession(session._id);
      if (!mountedRef.current) return;
      gameAudio.levelComplete(soundEnabled, comp.result.score.passed);
      onCompleted(comp.result);
    } catch (compErr: any) {
      if (!mountedRef.current) return;
      const msg = compErr?.message || 'Failed to finalize session';
      setFinalizeError(msg);
      toast.error(msg);
    } finally {
      if (mountedRef.current) setFinalizing(false);
    }
  }, [session._id, soundEnabled, onCompleted]);

  const handleAnswerSubmission = useCallback(async (selectedOptionId: string | null, isTimeout = false) => {
    if (!currentQ || answerLockRef.current) return;
    answerLockRef.current = true;
    setSubmitting(true);
    setFinalizeError(null);

    const responseTimeMs = Math.max(200, Date.now() - questionStartMsRef.current);
    const idemKey = `${session._id}:${currentQ.questionId}`;

    try {
      const res = await gameApi.submitAnswer(session._id, {
        questionId: currentQ.questionId,
        selectedOptionId,
        responseTimeMs,
        idempotencyKey: idemKey,
        isTimeout,
      });

      if (!mountedRef.current) return;
      setFeedback(res);

      // Update live score badge immediately without unmounting currentQ
      setSession((prev) => ({
        ...prev,
        correctCount: res.session.correctCount,
        totalPoints: res.session.totalPoints,
        answeredCount: res.session.answeredCount,
        status: res.session.status,
      }));

      if (res.isCorrect) {
        // Strictly SUCCESS animation: Confetti + Flowers + Petals + Falling Papers + Golden Glow!
        const hitEnt = entitiesRef.current[lastSlicedIdxRef.current];
        const arena = arenaRef.current;
        const bx = hitEnt && hitEnt.x > 0 ? hitEnt.x : (arena?.clientWidth || 600) / 2;
        const by = hitEnt && hitEnt.y > 0 ? hitEnt.y : (arena?.clientHeight || 420) / 2;
        spawnCelebrationBurst(bx, by);

        const nextCombo = combo + 1;
        setCombo(nextCombo);
        setScorePop(`+${res.pointsAwarded}`);
        gameAudio.correctCelebration(soundEnabled, nextCombo);
        if (scorePopTimerRef.current) clearTimeout(scorePopTimerRef.current);
        scorePopTimerRef.current = setTimeout(() => {
          if (mountedRef.current) setScorePop(null);
        }, 1200);
      } else {
        // Strictly WRONG animation: Thumbs down + red flash + brief shake (ZERO confetti/flowers!)
        celebParticlesRef.current = [];
        setCombo(0);
        gameAudio.wrongBuzz(soundEnabled);
        if (!reducedMotion) {
          setShakeWrong(true);
          if (shakeTimerRef.current) clearTimeout(shakeTimerRef.current);
          shakeTimerRef.current = setTimeout(() => {
            if (mountedRef.current) setShakeWrong(false);
          }, 480);
        }
      }

      const advanceAfter = res.isCorrect ? 1750 : 2100;
      if (advanceTimerRef.current) clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = setTimeout(async () => {
        if (!mountedRef.current) return;
        if (res.isLastQuestion || !res.session.currentQuestion) {
          await finalizeSessionNow();
        } else {
          setSession(res.session);
        }
      }, advanceAfter);
    } catch (err: any) {
      if (!mountedRef.current) return;
      toast.error(err?.message || 'Failed to submit answer');
      answerLockRef.current = false;
      const ent = entitiesRef.current[lastSlicedIdxRef.current];
      if (ent) ent.sliced = false;
    } finally {
      if (mountedRef.current) setSubmitting(false);
    }
  }, [currentQ, session._id, combo, soundEnabled, reducedMotion, spawnCelebrationBurst, finalizeSessionNow]);

  // Countdown timer synced to current question
  useEffect(() => {
    if (!currentQ || timeLimit <= 0 || paused || feedback || answerLockRef.current) return;
    const id = setInterval(() => {
      setTimeLeftSec((prev) => {
        if (prev <= 1) {
          clearInterval(id);
          handleAnswerSubmission(null, true);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [currentQ?.questionId, timeLimit, paused, feedback, handleAnswerSubmission]);

  // Trigger slice on a specific active non-sliced fruit index
  const sliceFruit = useCallback((idx: number) => {
    if (answerLockRef.current || pausedRef.current) return;
    const ent = entitiesRef.current[idx];
    if (!ent || ent.sliced || ent.x < -1000) return;

    ent.sliced = true;
    lastSlicedIdxRef.current = idx;
    gameAudio.sliceWhoosh(soundEnabled);

    const burstCount = reducedMotion ? 10 : 26;
    for (let i = 0; i < burstCount; i++) {
      const ang = (Math.PI * 2 * i) / burstCount + (Math.random() - 0.5) * 0.45;
      const spd = 110 + Math.random() * 250;
      particlesRef.current.push({
        x: ent.x,
        y: ent.y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 70,
        r: 4 + Math.random() * 7,
        color: ent.juiceColor,
        life: 0,
        maxLife: 0.7 + Math.random() * 0.3,
      });
    }

    handleAnswerSubmission(ent.optionId, false);
  }, [soundEnabled, reducedMotion, handleAnswerSubmission]);

  // 60fps full-arena 2D bouncing physics + blade trail + confetti/flower/paper celebration renderer
  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();

    const step = (ts: number) => {
      const dt = Math.min(0.05, (ts - lastTs) / 1000);
      lastTs = ts;

      const arena = arenaRef.current;
      const canvas = canvasRef.current;
      if (arena && canvas) {
        const rect = arena.getBoundingClientRect();
        const w = Math.max(300, Math.floor(rect.width));
        const h = Math.max(340, Math.floor(rect.height));
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
          canvas.width = w * dpr;
          canvas.height = h * dpr;
        }

        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          ctx.clearRect(0, 0, w, h);

          if (!pausedRef.current) {
            const mobileMode = isMobileRef.current;
            const visibleCount = mobileMode ? 2 : 4;
            const cellW = w / visibleCount;
            const cardW = mobileMode
              ? Math.min(168, Math.max(128, Math.floor(cellW - 14)))
              : Math.min(188, Math.max(98, Math.floor(cellW - 12)));
            const cardH = mobileMode ? 116 : 124;
            const minX = cardW / 2 + 6;
            const maxX = w - cardW / 2 - 6;
            const minY = cardH / 2 + 10;
            const maxY = mobileMode ? h - 124 : h - cardH / 2 - 12;
            const activePair = mobilePairRef.current;

            const activeFruits: FruitEntity[] = [];

            entitiesRef.current.forEach((ent, i) => {
              const isVisibleNow = !mobileMode || (activePair === 0 ? i < 2 : i >= 2);
              const domNode = fruitDomRefs.current[i];
              ent.cardW = cardW;
              ent.cardH = cardH;

              if (!isVisibleNow) {
                ent.x = -9999;
                ent.y = -9999;
                if (domNode) {
                  domNode.style.visibility = 'hidden';
                  domNode.style.pointerEvents = 'none';
                }
                return;
              }

              // Restore valid position if switched from hidden mobile pair
              if (ent.x < -1000) {
                const slot = mobileMode ? i % 2 : i;
                ent.x = Math.max(minX, Math.min(maxX, slot * cellW + cellW / 2));
                ent.y = Math.max(minY, Math.min(maxY, h * (slot === 0 ? 0.36 : 0.62)));
              }

              if (!feedbackRef.current && !reducedMotion) {
                // True energetic 2D wall-to-wall & ceiling-to-floor bouncing!
                ent.x += ent.vx * dt;
                ent.y += ent.vy * dt;

                if (ent.x <= minX) {
                  ent.x = minX;
                  ent.vx = Math.abs(ent.vx);
                } else if (ent.x >= maxX) {
                  ent.x = maxX;
                  ent.vx = -Math.abs(ent.vx);
                }
                if (ent.y <= minY) {
                  ent.y = minY;
                  ent.vy = Math.abs(ent.vy);
                } else if (ent.y >= maxY) {
                  ent.y = maxY;
                  ent.vy = -Math.abs(ent.vy);
                }
              } else {
                // Keep fruits cleanly inside viewport during feedback / reduced motion
                ent.x = Math.max(minX, Math.min(maxX, ent.x));
                ent.y = Math.max(minY, Math.min(maxY, ent.y));
              }

              activeFruits.push(ent);
            });

            // Gentle elastic push-apart so bouncing fruits stay readable & never stack on top of each other
            if (!feedbackRef.current && !reducedMotion) {
              for (let a = 0; a < activeFruits.length; a++) {
                for (let b = a + 1; b < activeFruits.length; b++) {
                  const fa = activeFruits[a];
                  const fb = activeFruits[b];
                  const dx = fb.x - fa.x;
                  const dy = fb.y - fa.y;
                  const minDistX = cardW * 0.96;
                  const minDistY = cardH * 0.88;
                  if (Math.abs(dx) < minDistX && Math.abs(dy) < minDistY) {
                    const overlapX = minDistX - Math.abs(dx);
                    const overlapY = minDistY - Math.abs(dy);
                    if (overlapX < overlapY) {
                      const sx = dx >= 0 ? 1 : -1;
                      fa.x = Math.max(minX, Math.min(maxX, fa.x - sx * overlapX * 0.5));
                      fb.x = Math.max(minX, Math.min(maxX, fb.x + sx * overlapX * 0.5));
                      const tvx = fa.vx;
                      fa.vx = fb.vx;
                      fb.vx = tvx;
                    } else {
                      const sy = dy >= 0 ? 1 : -1;
                      fa.y = Math.max(minY, Math.min(maxY, fa.y - sy * overlapY * 0.5));
                      fb.y = Math.max(minY, Math.min(maxY, fb.y + sy * overlapY * 0.5));
                      const tvy = fa.vy;
                      fa.vy = fb.vy;
                      fb.vy = tvy;
                    }
                  }
                }
              }
            }

            // Commit positions & lively subtle tilt to DOM cards
            activeFruits.forEach((ent) => {
              const domNode = fruitDomRefs.current[ent.index];
              if (domNode) {
                const tilt = feedbackRef.current || reducedMotion ? 0 : Math.max(-7, Math.min(7, ent.vx * 0.025));
                domNode.style.visibility = 'visible';
                domNode.style.pointerEvents = 'auto';
                domNode.style.width = `${cardW}px`;
                domNode.style.transform = `translate3d(${ent.x}px, ${ent.y}px, 0) translate(-50%, -50%) rotate(${tilt.toFixed(1)}deg)`;
              }
            });

            // 1. Render juice burst droplets
            particlesRef.current = particlesRef.current.filter((p) => {
              p.life += dt;
              if (p.life >= p.maxLife) return false;
              p.vy += 460 * dt;
              p.x += p.vx * dt;
              p.y += p.vy * dt;
              ctx.globalAlpha = 1 - p.life / p.maxLife;
              ctx.fillStyle = p.color;
              ctx.beginPath();
              ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
              ctx.fill();
              return true;
            });

            // 2. Render celebratory confetti, flowers, petals, falling papers & glow ring (decorative only, never hit-tested!)
            celebParticlesRef.current = celebParticlesRef.current.filter((cp) => {
              cp.life += dt;
              if (cp.life >= cp.maxLife) return false;
              const alpha = Math.max(0, 1 - Math.pow(cp.life / cp.maxLife, 1.8));
              ctx.save();
              ctx.globalAlpha = alpha;
              if (cp.kind === 'ring') {
                const rad = cp.size + cp.life * 220;
                ctx.strokeStyle = cp.color;
                ctx.lineWidth = Math.max(1, 10 * alpha);
                ctx.beginPath();
                ctx.arc(cp.x, cp.y, rad, 0, Math.PI * 2);
                ctx.stroke();
              } else {
                cp.vy += (cp.kind === 'petal' || cp.kind === 'flower' ? 140 : 280) * dt;
                cp.x += (cp.vx + Math.sin(cp.life * 4.5 + cp.swayPhase) * cp.swayAmp) * dt;
                cp.y += cp.vy * dt;
                cp.rotation += cp.vRot * dt;
                ctx.translate(cp.x, cp.y);
                ctx.rotate(cp.rotation);
                if (cp.kind === 'confetti') {
                  ctx.fillStyle = cp.color;
                  ctx.fillRect(-cp.size * 0.55, -cp.size * 0.28, cp.size * 1.1, cp.size * 0.56);
                } else if (cp.kind === 'paper') {
                  ctx.fillStyle = cp.color;
                  ctx.fillRect(-cp.size * 0.3, -cp.size * 0.85, cp.size * 0.6, cp.size * 1.7);
                } else if (cp.kind === 'petal') {
                  ctx.fillStyle = cp.color;
                  ctx.beginPath();
                  ctx.ellipse(0, 0, cp.size * 0.72, cp.size * 0.36, 0, 0, Math.PI * 2);
                  ctx.fill();
                } else if (cp.kind === 'flower') {
                  drawFlowerShape(ctx, cp.size * 0.7, cp.color);
                }
              }
              ctx.restore();
              return true;
            });
            ctx.globalAlpha = 1;

            // 3. Render katana blade swipe trail
            const nowMs = performance.now();
            slashPointsRef.current = slashPointsRef.current.filter((pt) => nowMs - pt.t < 190);
            if (slashPointsRef.current.length > 1) {
              ctx.lineCap = 'round';
              ctx.lineJoin = 'round';
              for (let j = 1; j < slashPointsRef.current.length; j++) {
                const p0 = slashPointsRef.current[j - 1];
                const p1 = slashPointsRef.current[j];
                const prog = j / slashPointsRef.current.length;
                ctx.strokeStyle = `rgba(197, 245, 66, ${prog * 0.9})`;
                ctx.lineWidth = 2 + prog * 10;
                ctx.beginPath();
                ctx.moveTo(p0.x, p0.y);
                ctx.lineTo(p1.x, p1.y);
                ctx.stroke();

                ctx.strokeStyle = `rgba(255, 255, 255, ${prog})`;
                ctx.lineWidth = 1 + prog * 3.5;
                ctx.stroke();
              }
            }
          }
        }
      }

      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [reducedMotion]);

  const getArenaCoords = (clientX: number, clientY: number) => {
    const rect = arenaRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return { x: clientX - rect.left, y: clientY - rect.top };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (paused || answerLockRef.current) return;
    draggingRef.current = true;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
    const pt = getArenaCoords(e.clientX, e.clientY);
    prevPtrRef.current = pt;
    slashPointsRef.current.push({ ...pt, t: performance.now() });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current || paused || answerLockRef.current) return;
    const pt = getArenaCoords(e.clientX, e.clientY);
    slashPointsRef.current.push({ ...pt, t: performance.now() });

    const prev = prevPtrRef.current || pt;
    prevPtrRef.current = pt;

    const hitRadius = isMobileRef.current ? 66 : 72;
    for (const ent of entitiesRef.current) {
      if (ent.sliced || ent.x < -1000) continue; // ignore sliced & inactive fruits
      if (segmentIntersectsCircle(prev.x, prev.y, pt.x, pt.y, ent.x, ent.y, hitRadius)) {
        sliceFruit(ent.index);
        break;
      }
      const domNode = fruitDomRefs.current[ent.index];
      const arenaRect = arenaRef.current?.getBoundingClientRect();
      if (domNode && arenaRect) {
        const r = domNode.getBoundingClientRect();
        const cx = r.left - arenaRect.left + r.width / 2;
        const cy = r.top - arenaRect.top + r.height / 2;
        const inside = (x: number, y: number) =>
          x >= cx - r.width / 2 && x <= cx + r.width / 2 && y >= cy - r.height / 2 && y <= cy + r.height / 2;
        if (inside(pt.x, pt.y) || inside((prev.x + pt.x) / 2, (prev.y + pt.y) / 2)) {
          sliceFruit(ent.index);
          break;
        }
      }
    }
  };

  const handlePointerUp = (e?: React.PointerEvent<HTMLDivElement>) => {
    if (e) {
      try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
    }
    draggingRef.current = false;
    prevPtrRef.current = null;
  };

  useEffect(() => {
    if (!currentQ && !finalizing && !finalizeError) {
      finalizeSessionNow();
    }
  }, [currentQ, finalizing, finalizeError, finalizeSessionNow]);

  if (!currentQ) {
    return (
      <div className="rounded-3xl bg-[#0B1437] border border-white/15 p-8 text-center text-white space-y-4">
        <p className="text-sm text-white/80">
          {finalizeError || 'Finalizing Fruit Cutter level results...'}
        </p>
        <div className="flex flex-wrap justify-center gap-3">
          {finalizeError && (
            <button
              type="button"
              disabled={finalizing}
              onClick={finalizeSessionNow}
              className="rounded-full bg-[#C5F542] text-[#0B1437] px-5 py-2.5 text-xs font-extrabold cursor-pointer disabled:opacity-60 inline-flex items-center gap-1.5"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${finalizing ? 'animate-spin' : ''}`} />
              {finalizing ? 'Saving...' : 'Retry Results'}
            </button>
          )}
          <button
            type="button"
            onClick={onGoToGames || onExit}
            className="rounded-full bg-white/15 hover:bg-white/25 text-white px-5 py-2.5 text-xs font-bold cursor-pointer"
          >
            Go Back to Games
          </button>
        </div>
      </div>
    );
  }

  const timerPct = timeLimit > 0 ? Math.max(0, Math.min(100, (timeLeftSec / timeLimit) * 100)) : 100;

  return (
    <div
      className={`rounded-3xl border bg-gradient-to-b from-[#0B1437] via-[#101C48] to-[#081028] text-white shadow-2xl overflow-hidden select-none transition-colors ${
        feedback && !feedback.isCorrect
          ? 'border-rose-500 ring-2 ring-rose-500/40'
          : feedback?.isCorrect
            ? 'border-[#C5F542] ring-2 ring-[#C5F542]/40'
            : 'border-white/15'
      } ${shakeWrong ? 'animate-[axonShake_0.42s_ease-in-out]' : ''}`}
    >
      <style>{`
        @keyframes axonShake {
          0%, 100% { transform: translateX(0); }
          18% { transform: translateX(-8px); }
          36% { transform: translateX(8px); }
          54% { transform: translateX(-6px); }
          72% { transform: translateX(6px); }
          90% { transform: translateX(-3px); }
        }
        @keyframes axonPopIn {
          0% { opacity: 0; transform: scale(0.72) translateY(10px); }
          65% { opacity: 1; transform: scale(1.06) translateY(-2px); }
          100% { opacity: 1; transform: scale(1) translateY(0); }
        }
        @keyframes axonThumbDrop {
          0% { opacity: 0; transform: scale(0.6) translateY(-14px) rotate(-16deg); }
          55% { opacity: 1; transform: scale(1.12) translateY(4px) rotate(8deg); }
          100% { opacity: 1; transform: scale(1) translateY(0) rotate(0deg); }
        }
      `}</style>

      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-6 py-2.5 sm:py-3 bg-black/30 border-b border-white/10">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <button
            onClick={onExit}
            className="rounded-full bg-white/10 hover:bg-white/20 p-1.5 sm:p-2 text-white/80 cursor-pointer"
            title="Save progress & exit to map"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
              <span className="text-[11px] sm:text-xs font-bold text-[#F4B400] uppercase tracking-wider truncate max-w-[160px] sm:max-w-none">
                {courseTitle}{subjectName ? ` · ${subjectName}` : ''}
              </span>
              <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] sm:text-[11px] font-bold whitespace-nowrap">
                Lvl {session.levelNumber}
              </span>
              <span className="text-[11px] sm:text-xs text-white/70 font-mono whitespace-nowrap">
                Q {currentQ.index + 1}/{currentQ.totalQuestions}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2">
          <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-1 text-[11px] sm:text-xs font-extrabold whitespace-nowrap ${
            combo >= 2
              ? 'bg-orange-500/25 border-orange-400/50 text-orange-300 animate-pulse'
              : 'bg-white/10 border-white/15 text-white/80'
          }`}>
            <Flame className="h-3.5 w-3.5" /> {combo}x
          </span>
          <div className="relative rounded-full bg-emerald-500/20 border border-emerald-400/40 px-2.5 sm:px-3 py-1 text-[11px] sm:text-xs font-extrabold text-emerald-300 whitespace-nowrap">
            Score: {session.correctCount}
            {scorePop && (
              <span className="absolute -top-6 left-1/2 -translate-x-1/2 text-sm font-black text-[#C5F542] animate-bounce">
                {scorePop}
              </span>
            )}
          </div>
          {timeLimit > 0 && (
            <div className={`inline-flex items-center gap-1 rounded-full px-2.5 sm:px-3 py-1 text-[11px] sm:text-xs font-mono font-bold border whitespace-nowrap ${
              timeLeftSec <= 7
                ? 'bg-rose-500/25 border-rose-400 text-rose-200 animate-pulse'
                : 'bg-white/10 border-white/15 text-white'
            }`}>
              <Clock className="h-3.5 w-3.5" /> {timeLeftSec}s
            </div>
          )}
          <button
            onClick={() => setShowAudioPop((s) => !s)}
            className="rounded-full bg-white/10 hover:bg-white/20 p-1.5 sm:p-2 text-white cursor-pointer"
            title="Volume settings"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
          </button>
          <button
            onClick={onToggleReducedMotion}
            className={`rounded-full p-1.5 sm:p-2 border cursor-pointer ${
              reducedMotion ? 'bg-[#C5F542] text-[#0B1437] border-[#C5F542]' : 'bg-white/10 border-white/15 text-white/80'
            }`}
            title="Toggle reduced motion (tap-friendly)"
          >
            <Eye className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
          </button>
          <button
            onClick={onToggleSound}
            className="rounded-full bg-white/10 hover:bg-white/20 p-1.5 sm:p-2 text-white cursor-pointer"
            title={soundEnabled ? 'Mute sound' : 'Enable sound'}
          >
            {soundEnabled ? <Volume2 className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-[#C5F542]" /> : <VolumeX className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-white/50" />}
          </button>
          <button
            onClick={() => setPaused((p) => !p)}
            className="rounded-full bg-white/10 hover:bg-white/20 p-1.5 sm:p-2 text-white cursor-pointer"
            title="Pause game"
          >
            {paused ? <Play className="h-3.5 w-3.5 sm:h-4 sm:w-4" /> : <Pause className="h-3.5 w-3.5 sm:h-4 sm:w-4" />}
          </button>
        </div>
      </div>

      {/* Collapsible Audio Volume Controls */}
      {showAudioPop && (
        <div className="px-4 sm:px-6 py-2.5 bg-[#0D1A3D] border-b border-white/10 flex flex-wrap items-center gap-6 text-xs">
          <label className="flex items-center gap-2">
            <span>Master: <strong>{Math.round(masterVol * 100)}%</strong></span>
            <input type="range" min={0} max={1} step={0.05} value={masterVol} onChange={(e) => setMasterVol(Number(e.target.value))} className="accent-[#C5F542]" />
          </label>
          <label className="flex items-center gap-2">
            <span>SFX: <strong>{Math.round(sfxVol * 100)}%</strong></span>
            <input type="range" min={0} max={1} step={0.05} value={sfxVol} onChange={(e) => setSfxVol(Number(e.target.value))} className="accent-[#F4B400]" />
          </label>
        </div>
      )}

      {/* Timer Bar */}
      {timeLimit > 0 && (
        <div className="h-1.5 w-full bg-white/10">
          <div
            className={`h-full transition-all duration-500 ${timeLeftSec <= 7 ? 'bg-rose-500' : 'bg-gradient-to-r from-[#C5F542] to-[#F4B400]'}`}
            style={{ width: `${timerPct}%` }}
          />
        </div>
      )}

      {/* Question Card */}
      <div className="px-3 sm:px-6 pt-3 sm:pt-4 pb-2">
        <div className="rounded-2xl bg-white/8 border border-white/15 p-3 sm:p-4 backdrop-blur-sm">
          <div className="flex items-center justify-between gap-2 mb-1">
            <span className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-sky-300 truncate">{currentQ.topic}</span>
            <span className="text-[10px] sm:text-[11px] text-white/60 shrink-0">
              {reducedMotion ? 'Tap or swipe the right fruit' : 'Swipe across the bouncing fruit'}
            </span>
          </div>
          <h2 className="text-sm sm:text-xl font-bold text-white leading-snug break-words">
            {currentQ.questionText}
          </h2>
        </div>
      </div>

      {/* Play Area */}
      <div
        ref={arenaRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={handlePointerUp}
        className="relative w-full h-[clamp(390px,56dvh,540px)] sm:h-[500px] lg:h-[530px] overflow-hidden touch-none cursor-crosshair"
        style={{
          backgroundImage: 'radial-gradient(circle at 50% 25%, rgba(56,189,248,0.22), transparent 62%), radial-gradient(circle at 80% 80%, rgba(244,180,0,0.12), transparent 50%)',
        }}
      >
        <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 h-full w-full z-20" />

        {currentQ.options.map((opt, idx) => {
          const spec = FRUIT_SPECS[idx % FRUIT_SPECS.length];
          const isSelected = feedback?.selectedOptionId === opt.optionId;
          const isCorrectHighlight = feedback?.correctOptionId === opt.optionId;
          const isWrongHighlight = feedback && isSelected && !feedback.isCorrect;

          return (
            <div
              key={opt.optionId}
              ref={(el) => { fruitDomRefs.current[idx] = el; }}
              data-fruit-index={idx}
              onClick={() => {
                if (reducedMotion && !answerLockRef.current && !paused) {
                  sliceFruit(idx);
                }
              }}
              className="absolute top-0 left-0 z-10 flex flex-col items-center w-[156px] sm:w-[132px] md:w-[164px] lg:w-[188px] will-change-transform"
              style={{ transform: 'translate3d(50%, 100%, 0)' }}
            >
              <div className="relative flex flex-col items-center">
                <FruitArt type={spec.type} sliced={Boolean(feedback && isSelected)} />
                <span className="absolute -top-1 -right-2 grid h-6 w-6 place-items-center rounded-full bg-[#0B1437] border border-white/30 text-xs font-black text-[#F4B400] shadow">
                  {opt.displayLabel}
                </span>
              </div>

              <div
                className={`mt-1.5 w-full rounded-xl border px-1.5 sm:px-2 md:px-2.5 py-1.5 md:py-2 text-center shadow-xl backdrop-blur-md transition-colors ${
                  isCorrectHighlight
                    ? 'bg-emerald-600/95 border-emerald-200 text-white ring-4 ring-[#C5F542]/80 shadow-[#C5F542]/40'
                    : isWrongHighlight
                      ? 'bg-rose-700/95 border-rose-300 text-white ring-2 ring-rose-400'
                      : `bg-gradient-to-b ${spec.bg} bg-[#0F1B3D]/90 ${spec.border} text-white`
                }`}
              >
                <p className="text-[11px] md:text-xs lg:text-sm font-semibold leading-snug break-words line-clamp-3">
                  {opt.text}
                </p>
              </div>
            </div>
          );
        })}

        {/* Mobile 2-Fruit Pair Switcher */}
        {isMobileView && !feedback && !paused && (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
            className="absolute bottom-2.5 inset-x-0 z-30 flex justify-center pointer-events-none"
          >
            <div className="pointer-events-auto inline-flex items-center gap-2 rounded-full bg-black/75 border border-white/20 px-2 py-1 backdrop-blur-md text-[11px] font-bold">
              <button
                type="button"
                id="btn-fruit-pair-ab"
                onClick={() => switchMobilePair(0)}
                className={`rounded-full px-3.5 py-1 transition-colors cursor-pointer ${
                  mobilePair === 0 ? 'bg-[#C5F542] text-[#0B1437]' : 'text-white/75 hover:text-white'
                }`}
              >
                A &amp; B
              </button>
              <button
                type="button"
                id="btn-fruit-pair-cd"
                onClick={() => switchMobilePair(1)}
                className={`rounded-full px-3.5 py-1 transition-colors cursor-pointer ${
                  mobilePair === 1 ? 'bg-[#C5F542] text-[#0B1437]' : 'text-white/75 hover:text-white'
                }`}
              >
                C &amp; D
              </button>
            </div>
          </div>
        )}

        {/* Celebratory CORRECT ANSWER Popup Overlay (non-blocking) */}
        {feedback?.isCorrect && (
          <div
            id="fruit-correct-banner"
            className="pointer-events-none absolute inset-x-0 top-5 z-30 flex justify-center px-4"
          >
            <div className="animate-[axonPopIn_0.38s_ease-out] rounded-2xl border-2 border-[#C5F542] bg-gradient-to-r from-emerald-600/95 via-teal-600/95 to-emerald-600/95 px-6 py-3 shadow-2xl shadow-emerald-950/60 flex items-center gap-3 text-white">
              <div className="grid h-10 w-10 place-items-center rounded-full bg-[#C5F542] text-[#0B1437] shrink-0">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <div>
                <div className="font-display text-lg sm:text-xl font-black tracking-wide text-[#FDE047]">
                  CORRECT ANSWER!
                </div>
                <div className="text-xs font-bold text-white/95">
                  +{feedback.pointsAwarded} Point · Option {feedback.correctLabel}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Animated WRONG ANSWER Thumbs-Down Overlay (visually distinct from success) */}
        {feedback && !feedback.isCorrect && (
          <div
            id="fruit-wrong-banner"
            className="pointer-events-none absolute inset-x-0 top-5 z-30 flex justify-center px-4"
          >
            <div className="animate-[axonPopIn_0.32s_ease-out] rounded-2xl border-2 border-rose-300 bg-gradient-to-r from-rose-700/95 via-red-700/95 to-rose-700/95 px-6 py-3 shadow-2xl shadow-rose-950/70 flex items-center gap-3 text-white">
              <div className="animate-[axonThumbDrop_0.45s_ease-out] grid h-11 w-11 place-items-center rounded-full bg-white text-rose-600 shrink-0 shadow-lg">
                <ThumbsDown className="h-6 w-6 fill-rose-600/20" />
              </div>
              <div>
                <div className="font-display text-lg sm:text-xl font-black tracking-wide text-white">
                  {feedback.outcome === 'timeout' ? "TIME'S UP!" : 'WRONG ANSWER!'}
                </div>
                <div className="text-xs font-semibold text-rose-100">
                  Correct Answer: Option {feedback.correctLabel}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Bottom Explanation / Retry Results Strip */}
        {feedback && (feedback.explanation || finalizeError) && (
          <div className="absolute inset-x-4 bottom-3 z-30 flex justify-center pointer-events-none">
            <div className={`max-w-xl w-full rounded-2xl border px-4 py-2.5 shadow-2xl backdrop-blur-md flex items-center gap-3 pointer-events-auto text-xs sm:text-sm ${
              feedback.isCorrect
                ? 'bg-emerald-950/90 border-emerald-400/60 text-emerald-100'
                : 'bg-rose-950/92 border-rose-400/60 text-rose-100'
            }`}>
              <div className="min-w-0 flex-1">
                {feedback.explanation && <p className="line-clamp-2">{feedback.explanation}</p>}
                {finalizeError && <p className="text-amber-200 mt-1">{finalizeError}</p>}
              </div>
              {finalizeError ? (
                <button
                  type="button"
                  disabled={finalizing}
                  onClick={(e) => { e.stopPropagation(); finalizeSessionNow(); }}
                  className="rounded-full bg-[#F4B400] text-[#0B1437] px-3 py-1.5 text-xs font-extrabold shrink-0 cursor-pointer"
                >
                  {finalizing ? 'Saving...' : 'Retry Results'}
                </button>
              ) : (
                <ArrowRight className="h-4 w-4 opacity-70 shrink-0" />
              )}
            </div>
          </div>
        )}

        {/* Pause Overlay */}
        {paused && (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            onPointerMove={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
            className="absolute inset-0 z-40 flex items-center justify-center bg-[#060B1E]/85 backdrop-blur-md p-4"
          >
            <div className="max-w-xs w-full rounded-3xl bg-[#111C44] border border-white/15 p-6 text-center space-y-4">
              <Sparkles className="h-8 w-8 text-[#F4B400] mx-auto" />
              <h3 className="font-display text-xl font-bold">Game Paused</h3>
              <p className="text-xs text-white/70">Your server progress is safely saved at Question {currentQ.index + 1}.</p>
              <div className="space-y-2.5 pt-2">
                <button
                  onClick={() => setPaused(false)}
                  className="w-full rounded-full bg-[#C5F542] text-[#0B1437] py-2.5 text-sm font-extrabold cursor-pointer"
                >
                  Resume Level
                </button>
                <button
                  onClick={onExit}
                  className="w-full rounded-full bg-white/10 hover:bg-white/20 text-white py-2.5 text-sm font-semibold cursor-pointer"
                >
                  Save & Return to Map
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
