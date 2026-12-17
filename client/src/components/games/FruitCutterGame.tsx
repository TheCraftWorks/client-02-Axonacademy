import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Volume2, VolumeX, Pause, Play, Sparkles, Clock, Flame,
  CheckCircle2, XCircle, ChevronLeft, Eye, ArrowRight
} from 'lucide-react';
import { gameApi, type AnswerSubmitResult, type SafeSessionState, type SessionResultReview } from '@/lib/gameApi';
import { gameAudio } from '@/utils/gameAudio';
import { toast } from 'sonner';

interface Props {
  initialSession: SafeSessionState;
  courseTitle: string;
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
  angle: number;
  vAngle: number;
  baseY: number;
  juiceColor: string;
  sliced: boolean;
  splitElapsed: number;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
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
  { type: 'orange', juice: '#F97316', bg: 'from-orange-500/25 to-amber-500/15', border: 'border-orange-400/50', name: 'Orange' },
  { type: 'apple', juice: '#EF4444', bg: 'from-red-500/25 to-rose-500/15', border: 'border-red-400/50', name: 'Apple' },
  { type: 'banana', juice: '#FACC15', bg: 'from-yellow-400/25 to-amber-300/15', border: 'border-yellow-300/60', name: 'Banana' },
  { type: 'mango', juice: '#FB923C', bg: 'from-amber-500/25 to-orange-400/15', border: 'border-amber-300/50', name: 'Mango' },
];

// Independent smooth looping up-and-down motion parameters per fruit (staggered speed, peak & phase delay)
const FRUIT_MOTION_PROFILES = [
  { cycleSec: 5.2, delaySec: 0.0, peakFrac: 0.22, swayAmp: 10, swayFreq: 1.05 },
  { cycleSec: 6.4, delaySec: 1.6, peakFrac: 0.29, swayAmp: 12, swayFreq: 0.88 },
  { cycleSec: 5.7, delaySec: 0.85, peakFrac: 0.20, swayAmp: 11, swayFreq: 1.2 },
  { cycleSec: 6.9, delaySec: 2.35, peakFrac: 0.27, swayAmp: 10, swayFreq: 0.82 },
];
const MOBILE_PAIR_CYCLE_SEC = 5.2;
const MOBILE_FRUIT_STAGGER_SEC = 0.65;
const MOBILE_WAVE_TOTAL_SEC = MOBILE_PAIR_CYCLE_SEC + MOBILE_FRUIT_STAGGER_SEC;

function FruitArt({ type, sliced }: { type: FruitType; sliced: boolean }) {
  const splitStyleLeft = sliced ? ' -translate-x-4 -rotate-12 opacity-60 transition-transform duration-300' : '';
  return (
    <div className={`relative h-14 w-14 sm:h-16 sm:w-16 select-none pointer-events-none ${splitStyleLeft}`}>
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

export function FruitCutterGame({
  initialSession,
  courseTitle,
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
  const [submitting, setSubmitting] = useState(false);
  const [finalizeError, setFinalizeError] = useState<string | null>(null);
  const [finalizing, setFinalizing] = useState(false);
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
  const particlesRef = useRef<Particle[]>([]);
  const slashPointsRef = useRef<SlashPoint[]>([]);
  const draggingRef = useRef(false);
  const prevPtrRef = useRef<{ x: number; y: number } | null>(null);
  const answerLockRef = useRef(false);
  const questionStartMsRef = useRef<number>(Date.now());
  const pausedRef = useRef(paused);
  const feedbackRef = useRef<AnswerSubmitResult | null>(feedback);
  const animTimeRef = useRef(0);
  const pairTimeRef = useRef(0);
  const mobilePairRef = useRef<0 | 1>(0);
  const isMobileRef = useRef(isMobileView);
  const advanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scorePopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  pausedRef.current = paused;
  feedbackRef.current = feedback;
  isMobileRef.current = isMobileView;
  mobilePairRef.current = mobilePair;

  useEffect(() => {
    const syncViewport = () => setIsMobileView(window.innerWidth < 640);
    syncViewport();
    window.addEventListener('resize', syncViewport);
    return () => window.removeEventListener('resize', syncViewport);
  }, []);

  // When feedback reveals the correct answer on mobile, ensure the right fruit pair is shown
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
    pairTimeRef.current = 0;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (advanceTimerRef.current) clearTimeout(advanceTimerRef.current);
      if (scorePopTimerRef.current) clearTimeout(scorePopTimerRef.current);
    };
  }, []);

  const currentQ = session.currentQuestion;
  const timeLimit = session.settingsSnapshot.timePerQuestionSec;

  const spawnFruitsForQuestion = useCallback(() => {
    if (!currentQ) return;
    const rect = arenaRef.current?.getBoundingClientRect();
    const w = Math.max(300, rect?.width || 800);
    const h = Math.max(360, rect?.height || 460);

    const mobileMode = isMobileRef.current;
    const visibleCount = mobileMode ? 2 : 4;
    const cellW = w / visibleCount;

    entitiesRef.current = currentQ.options.map((opt, idx) => {
      const spec = FRUIT_SPECS[idx % FRUIT_SPECS.length];
      const slot = mobileMode ? idx % 2 : idx;
      const centerX = slot * cellW + cellW / 2;
      const bottomY = h - 78;

      return {
        index: idx,
        fruitType: spec.type,
        optionId: opt.optionId,
        displayLabel: opt.displayLabel,
        text: opt.text,
        x: centerX,
        y: reducedMotion ? h * 0.45 : bottomY,
        baseY: h * 0.45,
        vx: 0,
        vy: 0,
        angle: 0,
        vAngle: 0,
        juiceColor: spec.juice,
        sliced: false,
        splitElapsed: 0,
      };
    });

    particlesRef.current = [];
    slashPointsRef.current = [];
    answerLockRef.current = false;
    animTimeRef.current = 0;
    pairTimeRef.current = 0;
    setMobilePair(0);
    mobilePairRef.current = 0;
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
      if (res.isCorrect) {
        const nextCombo = combo + 1;
        setCombo(nextCombo);
        setScorePop(`+${res.pointsAwarded}`);
        gameAudio.correctChime(soundEnabled, nextCombo);
        if (scorePopTimerRef.current) clearTimeout(scorePopTimerRef.current);
        scorePopTimerRef.current = setTimeout(() => {
          if (mountedRef.current) setScorePop(null);
        }, 1000);
      } else {
        setCombo(0);
        gameAudio.wrongBuzz(soundEnabled);
      }

      const advanceAfter = res.isCorrect ? 1350 : 2100;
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
    } finally {
      if (mountedRef.current) setSubmitting(false);
    }
  }, [currentQ, session._id, combo, soundEnabled, finalizeSessionNow]);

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

  // Trigger slice on a specific fruit index
  const sliceFruit = useCallback((idx: number) => {
    if (answerLockRef.current || pausedRef.current) return;
    const ent = entitiesRef.current[idx];
    if (!ent || ent.sliced) return;

    ent.sliced = true;
    gameAudio.sliceWhoosh(soundEnabled);

    // Emit juice burst particles
    const burstCount = reducedMotion ? 10 : 28;
    for (let i = 0; i < burstCount; i++) {
      const ang = (Math.PI * 2 * i) / burstCount + (Math.random() - 0.5) * 0.4;
      const spd = 90 + Math.random() * 240;
      particlesRef.current.push({
        x: ent.x,
        y: ent.y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 60,
        r: 4 + Math.random() * 7,
        color: ent.juiceColor,
        life: 0,
        maxLife: 0.75 + Math.random() * 0.35,
      });
    }

    handleAnswerSubmission(ent.optionId, false);
  }, [soundEnabled, reducedMotion, handleAnswerSubmission]);

  // 60fps physics + blade canvas loop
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
              : Math.min(195, Math.max(96, Math.floor(cellW - 10)));
            const halfCardPad = Math.min(cardW / 2 + 4, cellW * 0.49);
            const activePair = mobilePairRef.current;

            // Advance smooth continuous motion clock only while actively playing (stops during pause & post-answer feedback)
            if (!feedbackRef.current && !reducedMotion) {
              animTimeRef.current += dt;
              if (mobileMode) {
                pairTimeRef.current += dt;
                if (pairTimeRef.current >= MOBILE_WAVE_TOTAL_SEC) {
                  pairTimeRef.current = 0;
                  const nextP: 0 | 1 = activePair === 0 ? 1 : 0;
                  mobilePairRef.current = nextP;
                  setMobilePair(nextP);
                }
              }
            }

            const t = animTimeRef.current;
            const bottomLimit = mobileMode ? h - 122 : h - 82;

            entitiesRef.current.forEach((ent, i) => {
              const slot = mobileMode ? i % 2 : i;
              const centerX = slot * cellW + cellW / 2;
              const isVisibleNow = !mobileMode || (activePair === 0 ? i < 2 : i >= 2);
              const domNode = fruitDomRefs.current[i];

              if (!isVisibleNow) {
                // Keep hidden mobile pair smoothly parked off bottom edge and excluded from swipe hit tests
                ent.x = -9999;
                ent.y = -9999;
                if (domNode) {
                  domNode.style.visibility = 'hidden';
                  domNode.style.pointerEvents = 'none';
                }
                return;
              }

              const profile = FRUIT_MOTION_PROFILES[i % FRUIT_MOTION_PROFILES.length];
              const topLimit = Math.max(82, h * profile.peakFrac);

              if (reducedMotion) {
                ent.x = centerX;
                ent.y = mobileMode ? h * 0.46 : h * 0.44;
              } else if (mobileMode) {
                if (feedbackRef.current) {
                  // Hold visible pair smoothly readable when displaying answer feedback
                  ent.x = centerX;
                  ent.y = ent.y > h - 100 || ent.y < 70 ? h * 0.44 : ent.y;
                } else {
                  // Staggered continuous bottom -> top -> bottom wave per fruit in the active pair
                  const localT = pairTimeRef.current - slot * MOBILE_FRUIT_STAGGER_SEC;
                  const progress = Math.max(0, Math.min(1, localT / MOBILE_PAIR_CYCLE_SEC));
                  const wave = 0.5 - 0.5 * Math.cos(progress * Math.PI * 2);
                  const sway = Math.sin(t * profile.swayFreq + i * 1.3) * Math.min(8, Math.max(0, cellW / 2 - halfCardPad));
                  ent.x = centerX + sway;
                  ent.y = bottomLimit - wave * (bottomLimit - topLimit);
                }
              } else {
                // Tablet & Desktop: all 4 fruits continuously loop smoothly bottom -> top -> bottom
                // with independent speed, peak height, gentle lane sway, and start delay
                const u = ((t + profile.delaySec) % profile.cycleSec) / profile.cycleSec;
                const wave = 0.5 - 0.5 * Math.cos(u * Math.PI * 2);
                const maxSway = Math.max(0, Math.min(profile.swayAmp, cellW / 2 - halfCardPad));
                ent.x = centerX + Math.sin((t + profile.delaySec) * profile.swayFreq) * maxSway;
                ent.y = bottomLimit - wave * (bottomLimit - topLimit);
              }

              if (domNode) {
                domNode.style.visibility = 'visible';
                domNode.style.pointerEvents = 'auto';
                domNode.style.width = `${cardW}px`;
                domNode.style.transform = `translate3d(${ent.x}px, ${ent.y}px, 0) translate(-50%, -50%)`;
              }
            });

            // Update & render juice particles
            particlesRef.current = particlesRef.current.filter((p) => {
              p.life += dt;
              if (p.life >= p.maxLife) return false;
              p.vy += 420 * dt;
              p.x += p.vx * dt;
              p.y += p.vy * dt;
              const alpha = 1 - p.life / p.maxLife;
              ctx.globalAlpha = alpha;
              ctx.fillStyle = p.color;
              ctx.beginPath();
              ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
              ctx.fill();
              return true;
            });
            ctx.globalAlpha = 1;

            // Prune & draw katana blade swipe trail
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

    const hitRadius = isMobileRef.current ? 64 : 70;
    for (const ent of entitiesRef.current) {
      if (ent.x < -1000) continue; // skip inactive mobile pair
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
              className="rounded-full bg-[#C5F542] text-[#0B1437] px-5 py-2.5 text-xs font-extrabold cursor-pointer disabled:opacity-60"
            >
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
    <div className="rounded-3xl border border-white/15 bg-gradient-to-b from-[#0B1437] via-[#101C48] to-[#081028] text-white shadow-2xl overflow-hidden select-none">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-6 py-3 bg-black/30 border-b border-white/10">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <button
            onClick={onExit}
            className="rounded-full bg-white/10 hover:bg-white/20 p-2 text-white/80 cursor-pointer"
            title="Save progress & exit to map"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-bold text-[#F4B400] uppercase tracking-wider truncate">{courseTitle}</span>
              <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-bold">
                Level {session.levelNumber}
              </span>
              <span className="text-xs text-white/70 font-mono">
                Q {currentQ.index + 1}/{currentQ.totalQuestions}
              </span>
              <span className="text-[11px] text-sky-300/90 font-semibold">
                Left: {Math.max(0, currentQ.totalQuestions - currentQ.index - (feedback ? 1 : 0))}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-extrabold ${
            combo >= 2
              ? 'bg-orange-500/25 border-orange-400/50 text-orange-300 animate-pulse'
              : 'bg-white/10 border-white/15 text-white/80'
          }`}>
            <Flame className="h-3.5 w-3.5" /> {combo}x
          </span>
          <div className="relative rounded-full bg-emerald-500/20 border border-emerald-400/40 px-3 py-1 text-xs font-extrabold text-emerald-300 whitespace-nowrap">
            Score: {session.correctCount}
            {scorePop && (
              <span className="absolute -top-6 left-1/2 -translate-x-1/2 text-sm font-black text-[#C5F542] animate-bounce">
                {scorePop}
              </span>
            )}
          </div>
          {timeLimit > 0 && (
            <div className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-mono font-bold border ${
              timeLeftSec <= 7
                ? 'bg-rose-500/25 border-rose-400 text-rose-200 animate-pulse'
                : 'bg-white/10 border-white/15 text-white'
            }`}>
              <Clock className="h-3.5 w-3.5" /> {timeLeftSec}s
            </div>
          )}
          <button
            onClick={onToggleReducedMotion}
            className={`rounded-full px-2.5 py-1.5 text-[11px] font-semibold border cursor-pointer ${
              reducedMotion ? 'bg-[#C5F542] text-[#0B1437] border-[#C5F542]' : 'bg-white/10 border-white/15 text-white/80'
            }`}
            title="Toggle reduced motion (tap-friendly)"
          >
            <Eye className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={onToggleSound}
            className="rounded-full bg-white/10 hover:bg-white/20 p-2 text-white cursor-pointer"
            title={soundEnabled ? 'Mute sound' : 'Enable sound'}
          >
            {soundEnabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4 text-white/50" />}
          </button>
          <button
            onClick={() => setPaused((p) => !p)}
            className="rounded-full bg-white/10 hover:bg-white/20 p-2 text-white cursor-pointer"
            title="Pause game"
          >
            {paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
          </button>
        </div>
      </div>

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
      <div className="px-4 sm:px-6 pt-4 pb-2">
        <div className="rounded-2xl bg-white/8 border border-white/15 p-4 backdrop-blur-sm">
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wider text-sky-300">{currentQ.topic}</span>
            <span className="text-[11px] text-white/60">
              {reducedMotion ? 'Tap or swipe the right fruit' : 'Swipe / drag across the right fruit to slice'}
            </span>
          </div>
          <h2 className="text-base sm:text-xl font-bold text-white leading-relaxed break-words">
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
        className="relative w-full h-[430px] sm:h-[490px] overflow-hidden touch-none cursor-crosshair"
        style={{
          backgroundImage: 'radial-gradient(circle at 50% 20%, rgba(45,156,219,0.16), transparent 60%)',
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
              onClick={() => {
                // Accessibility & reduced-motion direct tap support
                if (reducedMotion && !answerLockRef.current && !paused) {
                  sliceFruit(idx);
                }
              }}
              className="absolute top-0 left-0 z-10 flex flex-col items-center w-[156px] sm:w-[132px] md:w-[168px] lg:w-[195px] will-change-transform"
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
                    ? 'bg-emerald-600/90 border-emerald-300 text-white ring-2 ring-[#C5F542]'
                    : isWrongHighlight
                      ? 'bg-rose-700/90 border-rose-300 text-white'
                      : `bg-gradient-to-b ${spec.bg} bg-[#0F1B3D]/88 ${spec.border} text-white`
                }`}
              >
                <p className="text-[11px] md:text-xs lg:text-sm font-semibold leading-snug break-words line-clamp-4">
                  {opt.text}
                </p>
              </div>
            </div>
          );
        })}

        {/* Mobile 2-Fruit Pair Switcher (always shows 2 spacious fruits at a time on mobile) */}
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
                className={`rounded-full px-3 py-1 transition-colors cursor-pointer ${
                  mobilePair === 0 ? 'bg-[#C5F542] text-[#0B1437]' : 'text-white/75 hover:text-white'
                }`}
              >
                A &amp; B
              </button>
              <button
                type="button"
                id="btn-fruit-pair-cd"
                onClick={() => switchMobilePair(1)}
                className={`rounded-full px-3 py-1 transition-colors cursor-pointer ${
                  mobilePair === 1 ? 'bg-[#C5F542] text-[#0B1437]' : 'text-white/75 hover:text-white'
                }`}
              >
                C &amp; D
              </button>
            </div>
          </div>
        )}

        {/* Feedback Banner */}
        {feedback && (
          <div className="absolute inset-x-4 bottom-4 z-30 flex justify-center pointer-events-none">
            <div className={`max-w-xl w-full rounded-2xl border px-4 py-3 shadow-2xl backdrop-blur-md flex items-center gap-3 pointer-events-auto ${
              feedback.isCorrect
                ? 'bg-emerald-950/90 border-emerald-400/70 text-emerald-100'
                : 'bg-rose-950/90 border-rose-400/70 text-rose-100'
            }`}>
              {feedback.isCorrect ? (
                <CheckCircle2 className="h-7 w-7 text-[#C5F542] shrink-0" />
              ) : (
                <XCircle className="h-7 w-7 text-rose-400 shrink-0" />
              )}
              <div className="min-w-0 flex-1">
                <div className="font-display font-bold text-sm sm:text-base flex items-center gap-2">
                  {feedback.isCorrect
                    ? 'Nice Slice! +1 Point'
                    : feedback.outcome === 'timeout'
                      ? `Time's Up! Correct Answer: Option ${feedback.correctLabel}`
                      : `Wrong Answer! Correct: Option ${feedback.correctLabel}`}
                </div>
                {feedback.explanation && (
                  <p className="text-xs opacity-90 line-clamp-2 mt-0.5">{feedback.explanation}</p>
                )}
                {finalizeError && (
                  <p className="text-xs text-amber-200 mt-1">{finalizeError}</p>
                )}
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
