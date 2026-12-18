import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  Crosshair, ChevronLeft, Clock, Volume2, VolumeX, Eye, SlidersHorizontal,
  ZoomIn, ZoomOut, CheckCircle2, ArrowRight, Sparkles, Monitor, Target, RefreshCw, ThumbsDown
} from 'lucide-react';
import {
  gameApi, type SafeSessionState, type SessionResultReview, type AnswerSubmitResult
} from '@/lib/gameApi';
import { gameAudio } from '@/utils/gameAudio';
import { toast } from 'sonner';
import {
  createArenaEnvironment,
  createPlayerCharacter,
  createAnswerBoards3D,
  updateCharacterAnimation,
  updateOutdoorClouds,
  type AnswerBoard3D,
  type CharacterAnimState,
  type Particle3D,
  type PlayerCharacterRig,
  type Projectile3D,
} from './shooting3dScene';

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

type Stage = 'question' | 'intro' | 'aiming' | 'result_cam';
type ScopeMode = 'off' | 'auto' | 'manual';

const AUTO_SCOPE_LEAVE_GRACE_MS = 320;

function getResponsiveFraming(aspect: number) {
  if (aspect < 0.96) {
    return { baseFov: 74, basePos: new THREE.Vector3(0.05, 2.7, 7.6), zoomSlide: 3.4 };
  }
  if (aspect < 1.25) {
    return { baseFov: 64, basePos: new THREE.Vector3(0.25, 2.5, 5.4), zoomSlide: 2.9 };
  }
  return { baseFov: 56, basePos: new THREE.Vector3(0.4, 2.32, 4.15), zoomSlide: 2.6 };
}

export function ScopedShootingGame({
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
  const currentQ = session.currentQuestion;
  const timeLimit = session.settingsSnapshot.timePerQuestionSec;

  const [stage, setStage] = useState<Stage>('aiming');
  const [scopeMode, setScopeMode] = useState<ScopeMode>('off');
  const [scopeZoom, setScopeZoom] = useState<number>(2.5);
  const [sensitivity, setSensitivity] = useState<number>(1.0);
  const [invertY, setInvertY] = useState<boolean>(false);
  const [highQuality, setHighQuality] = useState<boolean>(true);
  const [showSettings, setShowSettings] = useState<boolean>(false);
  const [sceneRetryKey, setSceneRetryKey] = useState<number>(0);

  // Audio volume controls
  const [masterVol, setMasterVol] = useState<number>(() => gameAudio.getVolumes().master);
  const [musicVol, setMusicVol] = useState<number>(() => gameAudio.getVolumes().music);
  const [sfxVol, setSfxVol] = useState<number>(() => gameAudio.getVolumes().sfx);

  const [timeLeftSec, setTimeLeftSec] = useState<number>(currentQ?.remainingSec ?? timeLimit);
  const [hoveredBoard, setHoveredBoard] = useState<'A' | 'B' | 'C' | 'D' | null>(null);
  const [missCount, setMissCount] = useState<number>(0);
  const [missBanner, setMissBanner] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<AnswerSubmitResult | null>(null);
  const [celebrating, setCelebrating] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [finalizing, setFinalizing] = useState<boolean>(false);
  const [finalizeError, setFinalizeError] = useState<string | null>(null);
  const [loadTimedOut, setLoadTimedOut] = useState<boolean>(false);
  const [webglError, setWebglError] = useState<string | null>(null);

  const isScopeActive = scopeMode !== 'off';

  const mountRef = useRef<HTMLDivElement | null>(null);
  const mountedRef = useRef<boolean>(true);
  const pendingNextSessionRef = useRef<SafeSessionState | null>(null);
  const fireShotRef = useRef<() => void>(() => {});
  const answerLockRef = useRef(false);
  const questionStartMsRef = useRef<number>(Date.now());
  const stageRef = useRef<Stage>(stage);
  const scopeModeRef = useRef<ScopeMode>(scopeMode);
  const manualScopeRef = useRef<boolean>(false);
  const autoScopeActiveRef = useRef<boolean>(false);
  const autoScopeLeaveMsRef = useRef<number>(0);
  const autoScopeSuppressedBoardRef = useRef<number | null>(null);
  const scopeBlendRef = useRef<number>(0);
  const scopeZoomRef = useRef<number>(scopeZoom);
  const soundEnabledRef = useRef<boolean>(soundEnabled);
  const reducedMotionRef = useRef<boolean>(reducedMotion);
  const sensitivityRef = useRef<number>(sensitivity);
  const invertYRef = useRef<boolean>(invertY);
  const highQualityRef = useRef<boolean>(highQuality);
  const celebratingRef = useRef<boolean>(celebrating);
  const celebrateStartMsRef = useRef<number>(0);
  const celebrateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const aspectRef = useRef<number>(1.6);
  stageRef.current = stage;
  scopeModeRef.current = scopeMode;
  scopeZoomRef.current = scopeZoom;
  soundEnabledRef.current = soundEnabled;
  reducedMotionRef.current = reducedMotion;
  sensitivityRef.current = sensitivity;
  invertYRef.current = invertY;
  highQualityRef.current = highQuality;
  celebratingRef.current = celebrating;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (celebrateTimerRef.current) clearTimeout(celebrateTimerRef.current);
    };
  }, []);

  // Imperative 3D engine state refs
  const aimYawRef = useRef<number>(0);
  const aimPitchRef = useRef<number>(0.07);
  const keysHeldRef = useRef<Set<string>>(new Set());
  const dragPtrRef = useRef<{ x: number; y: number; startX: number; startY: number; moved: boolean } | null>(null);
  const recoilRef = useRef<number>(0);
  const animStateRef = useRef<CharacterAnimState>('idle');
  const introProgressRef = useRef<number>(0);
  const introStartMsRef = useRef<number>(0);
  const camFovRef = useRef<number>(56);
  const camPosRef = useRef<THREE.Vector3>(new THREE.Vector3(-6, 9, 18));
  const lookPosRef = useRef<THREE.Vector3>(new THREE.Vector3(0, 4.5, -42));
  const boardsRef = useRef<AnswerBoard3D[]>([]);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const rigRef = useRef<PlayerCharacterRig | null>(null);
  const projectilesRef = useRef<Projectile3D[]>([]);
  const particlesRef = useRef<Particle3D[]>([]);
  const hoveredIdxRef = useRef<number | null>(null);
  const resultTargetVecRef = useRef<THREE.Vector3 | null>(null);

  // Stop ambient audio on unmount
  useEffect(() => {
    return () => {
      gameAudio.stopAmbient();
    };
  }, []);

  // Sync audio mixer volumes cleanly
  useEffect(() => {
    gameAudio.setVolumes({ master: masterVol, music: musicVol, sfx: sfxVol });
  }, [masterVol, musicVol, sfxVol]);

  useEffect(() => {
    if (soundEnabled) gameAudio.startAmbient(true);
    else gameAudio.stopAmbient();
  }, [soundEnabled]);

  // Reset per question directly inside the unified single-screen 3D arena
  useEffect(() => {
    if (!currentQ) return;
    setStage('aiming');
    setScopeMode('off');
    manualScopeRef.current = false;
    autoScopeActiveRef.current = false;
    autoScopeLeaveMsRef.current = 0;
    autoScopeSuppressedBoardRef.current = null;
    scopeBlendRef.current = 0;
    pendingNextSessionRef.current = null;
    if (celebrateTimerRef.current) {
      clearTimeout(celebrateTimerRef.current);
      celebrateTimerRef.current = null;
    }
    setCelebrating(false);
    celebratingRef.current = false;
    setFeedback(null);
    setFinalizeError(null);
    setHoveredBoard(null);
    setMissBanner(false);
    setMissCount(0);
    setLoadTimedOut(false);
    setTimeLeftSec(currentQ.remainingSec ?? timeLimit);
    answerLockRef.current = false;
    questionStartMsRef.current = Date.now();
    aimYawRef.current = 0;
    aimPitchRef.current = 0.08;
    recoilRef.current = 0;
    animStateRef.current = 'aiming';
    introProgressRef.current = 1;
    hoveredIdxRef.current = null;
    resultTargetVecRef.current = null;
  }, [currentQ?.questionId, timeLimit]);

  const finalizeSessionNow = useCallback(async () => {
    if (finalizing) return;
    setFinalizing(true);
    setFinalizeError(null);
    try {
      const comp = await gameApi.completeSession(session._id);
      if (!mountedRef.current) return;
      gameAudio.stopAmbient();
      gameAudio.levelComplete(soundEnabledRef.current, comp.result.score.passed);
      onCompleted(comp.result);
    } catch (err: any) {
      if (!mountedRef.current) return;
      const msg = err?.message || 'Error finalizing level results';
      setFinalizeError(msg);
      toast.error(msg);
    } finally {
      if (mountedRef.current) setFinalizing(false);
    }
  }, [session._id, finalizing, onCompleted]);

  // Safety recovery: if currentQuestion is missing on mount/resume, finalize immediately (never strand user!)
  useEffect(() => {
    if (currentQ) {
      setLoadTimedOut(false);
      return;
    }
    const timer = setTimeout(() => {
      if (mountedRef.current) setLoadTimedOut(true);
    }, 6000);
    if (!finalizing && !finalizeError) {
      finalizeSessionNow();
    }
    return () => clearTimeout(timer);
  }, [currentQ, finalizing, finalizeError, finalizeSessionNow]);

  const submitBoardAnswer = useCallback(async (selectedOptionId: string | null, isTimeout = false) => {
    if (!currentQ || answerLockRef.current) return;
    answerLockRef.current = true;
    setSubmitting(true);
    setFinalizeError(null);
    try {
      const res = await gameApi.submitAnswer(session._id, {
        questionId: currentQ.questionId,
        selectedOptionId,
        responseTimeMs: Math.max(250, Date.now() - questionStartMsRef.current),
        idempotencyKey: `${session._id}:${currentQ.questionId}`,
        isTimeout,
      });
      if (!mountedRef.current) return;

      // CRITICAL FIX: Keep currentQuestion mounted while showing result_cam / View Final Score!
      // On Question 10, res.session.currentQuestion is null — replacing session immediately caused
      // the permanent "Preparing 3D arena question..." screen before completeSession() could run.
      pendingNextSessionRef.current = res.session;
      setSession((prev) => ({
        ...prev,
        correctCount: res.session.correctCount,
        totalPoints: res.session.totalPoints,
        answeredCount: res.session.answeredCount,
        status: res.session.status,
      }));
      setFeedback(res);

      // Immediately exit & smoothly clear scope overlay after answer validation
      manualScopeRef.current = false;
      autoScopeActiveRef.current = false;
      autoScopeSuppressedBoardRef.current = null;
      setScopeMode('off');

      // Update 3D boards & character animation on result camera
      boardsRef.current.forEach((b) => {
        if (b.optionId === res.correctOptionId) b.updateState('correct');
        else if (b.optionId === selectedOptionId && !res.isCorrect) b.updateState('wrong');
        else b.updateState('default');
        if (b.optionId === res.correctOptionId) {
          resultTargetVecRef.current = b.basePos.clone();
        }
      });

      if (res.isCorrect) {
        // Controlled Victory Celebration Sequence:
        // Scope exits -> Camera swings to joyful player -> Highlight glow -> Happy jump -> 3D confetti burst -> Auto-advance!
        animStateRef.current = 'hit';
        celebrateStartMsRef.current = performance.now();
        setCelebrating(true);
        celebratingRef.current = true;
        gameAudio.targetHit(soundEnabledRef.current, true);
        gameAudio.correctCelebration(soundEnabledRef.current, 2);
        spawnCharacterConfetti(highQualityRef.current ? 74 : 34);

        const celebrateDurationMs = reducedMotionRef.current ? 1100 : 2500;
        if (celebrateTimerRef.current) clearTimeout(celebrateTimerRef.current);
        celebrateTimerRef.current = setTimeout(async () => {
          if (!mountedRef.current) return;
          setCelebrating(false);
          celebratingRef.current = false;
          if (res.isLastQuestion || !res.session.currentQuestion) {
            await finalizeSessionNow();
          } else {
            const nextSess = pendingNextSessionRef.current || res.session;
            pendingNextSessionRef.current = null;
            setSession(nextSess);
          }
        }, celebrateDurationMs);
      } else {
        // Wrong answer: ZERO victory jump, ZERO glow, ZERO confetti!
        setCelebrating(false);
        celebratingRef.current = false;
        animStateRef.current = 'miss';
        gameAudio.wrongBuzz(soundEnabledRef.current);
      }

      setStage('result_cam');
    } catch (err: any) {
      if (!mountedRef.current) return;
      toast.error(err?.message || 'Error validating answer');
      answerLockRef.current = false;
    } finally {
      if (mountedRef.current) setSubmitting(false);
    }
  }, [currentQ, session._id]);

  // Countdown timer across active question lifecycle (pauses during brief 3D camera intro)
  useEffect(() => {
    if (!currentQ || timeLimit <= 0 || feedback || answerLockRef.current || stage === 'intro') return;
    const id = setInterval(() => {
      setTimeLeftSec((prev) => {
        if (prev <= 1) {
          clearInterval(id);
          submitBoardAnswer(null, true);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [currentQ?.questionId, timeLimit, feedback, stage, submitBoardAnswer]);

  // Mount & run Three.js WebGL scene continuously on the unified gameplay screen
  useEffect(() => {
    const container = mountRef.current;
    if (!container || !currentQ) return;

    setWebglError(null);
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: highQuality, powerPreference: 'high-performance' });
    } catch {
      setWebglError('WebGL 3D rendering is unavailable in this browser context. Tap Retry 3D Arena to try Lite Graphics mode.');
      return;
    }

    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      if (mountedRef.current) {
        setWebglError('The 3D graphics context was lost. Tap Retry 3D Arena to reload.');
      }
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);

    const initW = Math.max(280, container.clientWidth);
    const initH = Math.max(320, container.clientHeight);
    const initAspect = initW / initH;
    aspectRef.current = initAspect;
    const initFrame = getResponsiveFraming(initAspect);
    renderer.setSize(initW, initH);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, highQuality ? 2 : 1));
    renderer.shadowMap.enabled = highQuality;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xbae6fd);
    scene.fog = new THREE.Fog(0xdbeafe, 68, 195);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(initFrame.baseFov, initAspect, 0.1, 320);
    camFovRef.current = initFrame.baseFov;
    camPosRef.current.copy(initFrame.basePos);
    camera.position.copy(camPosRef.current);
    cameraRef.current = camera;

    // Bright Natural Outdoor Daylight Lighting
    const hemi = new THREE.HemisphereLight(0xe0f2fe, 0x4d7c0f, 1.15);
    scene.add(hemi);

    const sunLight = new THREE.DirectionalLight(0xfffbeb, 1.75);
    sunLight.position.set(28, 42, 22);
    if (highQuality) {
      sunLight.castShadow = true;
      sunLight.shadow.mapSize.set(1024, 1024);
      sunLight.shadow.camera.near = 5;
      sunLight.shadow.camera.far = 130;
      sunLight.shadow.camera.left = -45;
      sunLight.shadow.camera.right = 45;
      sunLight.shadow.camera.top = 35;
      sunLight.shadow.camera.bottom = -20;
    }
    scene.add(sunLight);

    const skyFill = new THREE.DirectionalLight(0x7dd3fc, 0.55);
    skyFill.position.set(-22, 16, -24);
    scene.add(skyFill);

    const env = createArenaEnvironment(scene, highQuality);
    const rig = createPlayerCharacter(highQuality);
    scene.add(rig.root);
    rigRef.current = rig;

    const boards = createAnswerBoards3D(scene, currentQ.options, highQuality);
    boardsRef.current = boards;

    // Restore board highlight colors if returning/re-rendering during result camera
    if (feedback) {
      boards.forEach((b) => {
        if (b.optionId === feedback.correctOptionId) b.updateState('correct');
        else if (b.optionId === feedback.selectedOptionId && !feedback.isCorrect) b.updateState('wrong');
      });
    }

    const raycaster = new THREE.Raycaster();
    const hitTargets = boards.map((b) => b.hitMesh);
    const centerNdc = new THREE.Vector2(0, 0);

    let rafId = 0;
    let lastTs = performance.now();
    let totalElapsed = 0;

    const ro = new ResizeObserver(() => {
      if (!container) return;
      const rw = Math.max(280, container.clientWidth);
      const rh = Math.max(320, container.clientHeight);
      aspectRef.current = rw / rh;
      camera.aspect = aspectRef.current;
      camera.updateProjectionMatrix();
      renderer.setSize(rw, rh);
    });
    ro.observe(container);

    const tick = (ts: number) => {
      const dt = Math.min(0.05, (ts - lastTs) / 1000);
      lastTs = ts;
      totalElapsed += dt;
      const nowMs = performance.now();

      // Keyboard manual camera movement
      const speed = 0.9 * sensitivityRef.current * dt;
      const ySign = invertYRef.current ? -1 : 1;
      if (keysHeldRef.current.has('ArrowLeft') || keysHeldRef.current.has('KeyA')) aimYawRef.current += speed;
      if (keysHeldRef.current.has('ArrowRight') || keysHeldRef.current.has('KeyD')) aimYawRef.current -= speed;
      if (keysHeldRef.current.has('ArrowUp') || keysHeldRef.current.has('KeyW')) aimPitchRef.current += speed * ySign;
      if (keysHeldRef.current.has('ArrowDown') || keysHeldRef.current.has('KeyS')) aimPitchRef.current -= speed * ySign;
      aimYawRef.current = THREE.MathUtils.clamp(aimYawRef.current, -0.68, 0.68);
      aimPitchRef.current = THREE.MathUtils.clamp(aimPitchRef.current, -0.18, 0.34);

      recoilRef.current = Math.max(0, recoilRef.current - dt * 4.5);
      rig.muzzleFlash.material.opacity = recoilRef.current * 0.85;

      const framing = getResponsiveFraming(aspectRef.current);
      const lookDir = new THREE.Vector3(
        -Math.sin(aimYawRef.current) * Math.cos(aimPitchRef.current),
        Math.sin(aimPitchRef.current),
        -Math.cos(aimYawRef.current) * Math.cos(aimPitchRef.current)
      );

      // Smooth zero-parallax optical zoom: slides strictly along lookDir so the crosshair NEVER drifts off the board edge!
      const isVictoryView = stageRef.current === 'result_cam' && celebratingRef.current;
      const wantScope = stageRef.current === 'aiming'
        ? (manualScopeRef.current || autoScopeActiveRef.current)
        : false;
      const blendSpeed = wantScope ? 7.5 : (stageRef.current === 'result_cam' ? 12.0 : 5.0);
      if (reducedMotionRef.current) {
        scopeBlendRef.current = wantScope ? 1 : 0;
      } else {
        scopeBlendRef.current = THREE.MathUtils.lerp(scopeBlendRef.current, wantScope ? 1 : 0, Math.min(1, dt * blendSpeed));
      }

      const targetFov = isVictoryView
        ? (aspectRef.current < 0.96 ? 56 : 48)
        : THREE.MathUtils.lerp(
            framing.baseFov,
            Math.max(18, framing.baseFov / scopeZoomRef.current),
            scopeBlendRef.current
          );
      camFovRef.current = THREE.MathUtils.lerp(camFovRef.current, targetFov, reducedMotionRef.current ? 1 : Math.min(1, dt * 8));

      const origin = framing.basePos.clone();
      let desiredCam = origin.clone().addScaledVector(lookDir, framing.zoomSlide * scopeBlendRef.current);
      let desiredLook = origin.clone().addScaledVector(lookDir, 42);
      if (isVictoryView) {
        // Celebration Camera: clean headroom so banner sits above cap even at peak jump height!
        const celebZ = aspectRef.current < 0.96 ? 5.65 : (aspectRef.current < 1.25 ? 4.85 : 4.35);
        desiredCam = new THREE.Vector3(-0.35, aspectRef.current < 0.96 ? 2.1 : 1.96, celebZ);
        desiredLook = new THREE.Vector3(-0.55, 1.88, 0);
      } else if (stageRef.current === 'result_cam' && resultTargetVecRef.current) {
        desiredCam.lerp(new THREE.Vector3(0.4, 2.5, 3.6), 0.28);
      }

      camPosRef.current.lerp(desiredCam, reducedMotionRef.current ? 1 : Math.min(1, dt * (isVictoryView ? 7.5 : 12)));
      lookPosRef.current.lerp(desiredLook, reducedMotionRef.current ? 1 : Math.min(1, dt * (isVictoryView ? 9.5 : 20)));
      rig.root.visible = isVictoryView || scopeBlendRef.current < 0.38;

      camera.fov = camFovRef.current;
      camera.updateProjectionMatrix();
      camera.position.copy(camPosRef.current);
      camera.position.y += recoilRef.current * 0.08;
      camera.lookAt(lookPosRef.current);

      // Update Articulated 3D Human Character & Drifting Outdoor Clouds
      const celebrateElapsed = isVictoryView ? Math.max(0, (nowMs - celebrateStartMsRef.current) / 1000) : 0;
      updateOutdoorClouds(env.clouds, totalElapsed);
      updateCharacterAnimation(
        rig,
        animStateRef.current,
        totalElapsed,
        aimYawRef.current,
        aimPitchRef.current,
        recoilRef.current,
        dt,
        celebrateElapsed,
        reducedMotionRef.current
      );

      // True 3D Raycasting along center crosshair (NO auto-aim, NO auto-fire!)
      if (stageRef.current === 'aiming' && !answerLockRef.current) {
        raycaster.setFromCamera(centerNdc, camera);
        const hits = raycaster.intersectObjects(hitTargets, false);
        const hitIdx = hits.length > 0 ? (hits[0].object.userData.boardIndex as number) : null;

        if (hitIdx !== hoveredIdxRef.current) {
          // Leaving suppressed board re-arms automatic scope cleanly
          if (autoScopeSuppressedBoardRef.current !== null && hitIdx !== autoScopeSuppressedBoardRef.current) {
            autoScopeSuppressedBoardRef.current = null;
          }
          hoveredIdxRef.current = hitIdx;
          const lbl = hitIdx !== null ? boards[hitIdx].label : null;
          setHoveredBoard(lbl);
          animStateRef.current = hitIdx !== null ? 'selecting' : 'aiming';
          boards.forEach((b, idx) => b.updateState(idx === hitIdx ? 'hovered' : 'default'));
        }

        // Automatic Scope Activation on board hover (with 320ms leave grace delay to prevent flickering)
        if (!manualScopeRef.current) {
          if (hitIdx !== null) {
            if (autoScopeSuppressedBoardRef.current !== hitIdx) {
              autoScopeLeaveMsRef.current = nowMs;
              if (!autoScopeActiveRef.current) {
                autoScopeActiveRef.current = true;
                setScopeMode('auto');
                gameAudio.scopeToggle(soundEnabledRef.current, true);
              }
            }
          } else if (autoScopeActiveRef.current) {
            if (nowMs - autoScopeLeaveMsRef.current >= AUTO_SCOPE_LEAVE_GRACE_MS) {
              autoScopeActiveRef.current = false;
              setScopeMode('off');
              gameAudio.scopeToggle(soundEnabledRef.current, false);
            }
          }
        }
      }

      // Advance Stylized Energy Projectiles + Trailing Streak
      projectilesRef.current = projectilesRef.current.filter((p) => {
        p.progress += p.speed * dt;
        if (p.progress >= 1) {
          scene.remove(p.mesh);
          p.mesh.geometry.dispose();
          (p.mesh.material as THREE.Material).dispose();
          if (p.trail) {
            scene.remove(p.trail);
            p.trail.geometry.dispose();
            (p.trail.material as THREE.Material).dispose();
          }
          p.onArrive();
          return false;
        }
        p.mesh.position.lerpVectors(p.start, p.end, p.progress);
        if (p.trail) {
          const tailProgress = Math.max(0, p.progress - 0.14);
          const tailPos = new THREE.Vector3().lerpVectors(p.start, p.end, tailProgress);
          p.trail.position.copy(p.mesh.position).add(tailPos).multiplyScalar(0.5);
          p.trail.lookAt(p.mesh.position);
        }
        return true;
      });

      // Advance 3D Impact Particles & Tumbling Victory Confetti
      particlesRef.current = particlesRef.current.filter((pt) => {
        pt.life += dt;
        if (pt.life >= pt.maxLife) {
          scene.remove(pt.mesh);
          pt.mesh.geometry.dispose();
          (pt.mesh.material as THREE.Material).dispose();
          return false;
        }
        pt.vel.y -= (pt.gravity ?? 14) * dt;
        pt.mesh.position.addScaledVector(pt.vel, dt);
        if (pt.swayPhase !== undefined) {
          pt.mesh.position.x += Math.sin(pt.life * 4.2 + pt.swayPhase) * 0.65 * dt;
        }
        if (pt.rotVel) {
          pt.mesh.rotation.x += pt.rotVel.x * dt;
          pt.mesh.rotation.y += pt.rotVel.y * dt;
          pt.mesh.rotation.z += pt.rotVel.z * dt;
        }
        (pt.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - Math.pow(pt.life / pt.maxLife, 1.8));
        return true;
      });

      renderer.render(scene, camera);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      env.dispose();
      boards.forEach((b) => {
        b.faceMat.map?.dispose();
        b.faceMat.dispose();
        b.frameMat.dispose();
      });
      projectilesRef.current.forEach((p) => {
        p.mesh.geometry.dispose();
        (p.mesh.material as THREE.Material).dispose();
        if (p.trail) {
          p.trail.geometry.dispose();
          (p.trail.material as THREE.Material).dispose();
        }
      });
      projectilesRef.current = [];
      particlesRef.current.forEach((pt) => {
        pt.mesh.geometry.dispose();
        (pt.mesh.material as THREE.Material).dispose();
      });
      particlesRef.current = [];
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [currentQ?.questionId, highQuality, sceneRetryKey]);

  // Keyboard bindings for desktop accessibility (uses ref so listener attaches once)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      keysHeldRef.current.add(e.code);
      if (stageRef.current === 'aiming' && (e.code === 'Space' || e.code === 'KeyF')) {
        e.preventDefault();
        fireShotRef.current();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => keysHeldRef.current.delete(e.code);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  const spawnCharacterConfetti = (count = 72) => {
    const scene = sceneRef.current;
    const rig = rigRef.current;
    if (!scene || !rig) return;
    const center = new THREE.Vector3(rig.root.position.x, 1.65, rig.root.position.z);
    const palette = [0xc5f542, 0xfacc15, 0x38bdf8, 0xfb7185, 0xa855f7, 0xf97316, 0x34d399, 0xf472b6];
    for (let i = 0; i < count; i++) {
      const isPaper = i % 3 === 0;
      const geo = new THREE.PlaneGeometry(isPaper ? 0.24 : 0.16, isPaper ? 0.12 : 0.09);
      const mat = new THREE.MeshBasicMaterial({
        color: palette[i % palette.length],
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 1,
      });
      const mesh = new THREE.Mesh(geo, mat);
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
      const radialSpeed = 1.6 + Math.random() * 2.8;
      mesh.position.set(
        center.x + (Math.random() - 0.5) * 0.55,
        center.y + (Math.random() - 0.35) * 0.65,
        center.z + (Math.random() - 0.5) * 0.55
      );
      mesh.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
      scene.add(mesh);
      particlesRef.current.push({
        mesh,
        vel: new THREE.Vector3(
          Math.cos(angle) * radialSpeed,
          3.2 + Math.random() * 3.8,
          Math.sin(angle) * radialSpeed * 0.85
        ),
        rotVel: new THREE.Vector3(
          (Math.random() - 0.5) * 9,
          (Math.random() - 0.5) * 11,
          (Math.random() - 0.5) * 8
        ),
        gravity: 4.8 + Math.random() * 2.1,
        swayPhase: Math.random() * Math.PI * 2,
        life: 0,
        maxLife: 1.9 + Math.random() * 0.9,
      });
    }
  };

  const spawnBurst = (pos: THREE.Vector3, _colorHex: number, count = 18, colorful = false) => {
    const scene = sceneRef.current;
    if (!scene) return;
    const palette = colorful
      ? [0x22c55e, 0xfacc15, 0x38bdf8, 0xf43f5e, 0xa855f7, 0xf97316]
      : [_colorHex, 0xffffff];
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(
        new THREE.SphereGeometry(colorful ? 0.19 : 0.14, 6, 6),
        new THREE.MeshBasicMaterial({ color: palette[i % palette.length], transparent: true, opacity: 1 })
      );
      m.position.copy(pos);
      scene.add(m);
      particlesRef.current.push({
        mesh: m,
        vel: new THREE.Vector3((Math.random() - 0.5) * 11, 2.5 + Math.random() * 7.5, (Math.random() - 0.5) * 11),
        life: 0,
        maxLife: 0.65 + Math.random() * 0.35,
      });
    }
  };

  const fireShot = useCallback(() => {
    if (stageRef.current !== 'aiming' || answerLockRef.current || submitting) return;
    const scene = sceneRef.current;
    const camera = cameraRef.current;
    const rig = rigRef.current;
    if (!scene || !camera) return;

    recoilRef.current = 1.0;
    animStateRef.current = 'shooting';
    gameAudio.fireShot(soundEnabledRef.current);

    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(0, 0), camera);
    const hitTargets = boardsRef.current.map((b) => b.hitMesh);
    const hits = ray.intersectObjects(hitTargets, false);

    const startVec = new THREE.Vector3();
    if (rig && scopeBlendRef.current < 0.35) {
      rig.blasterTip.getWorldPosition(startVec);
    } else {
      startVec.copy(camera.position).add(new THREE.Vector3(0, -0.25, -0.5));
    }

    const hitBoard = hits.length > 0 ? boardsRef.current[hits[0].object.userData.boardIndex] : null;
    const endVec = hits.length > 0 ? hits[0].point.clone() : ray.ray.origin.clone().addScaledVector(ray.ray.direction, 65);

    const bolt = new THREE.Mesh(
      new THREE.SphereGeometry(0.24, 10, 10),
      new THREE.MeshBasicMaterial({ color: hitBoard ? 0xfacc15 : 0x0ea5e9 })
    );
    bolt.position.copy(startVec);
    scene.add(bolt);

    const trailGeo = new THREE.CylinderGeometry(0.05, 0.14, 2.2, 8);
    trailGeo.rotateX(Math.PI / 2);
    const trail = new THREE.Mesh(
      trailGeo,
      new THREE.MeshBasicMaterial({ color: hitBoard ? 0x84cc16 : 0x38bdf8, transparent: true, opacity: 0.72 })
    );
    trail.position.copy(startVec);
    scene.add(trail);

    if (hitBoard) {
      answerLockRef.current = true;
      projectilesRef.current.push({
        mesh: bolt,
        trail,
        start: startVec,
        end: endVec,
        progress: 0,
        speed: reducedMotionRef.current ? 18 : 6.0,
        onArrive: () => {
          spawnBurst(endVec, 0x84cc16, 26, true);
          answerLockRef.current = false;
          submitBoardAnswer(hitBoard.optionId, false);
        },
      });
    } else {
      // Off-target miss: impact spark without consuming question attempt!
      projectilesRef.current.push({
        mesh: bolt,
        trail,
        start: startVec,
        end: endVec,
        progress: 0,
        speed: reducedMotionRef.current ? 18 : 7.5,
        onArrive: () => {
          spawnBurst(endVec, 0xf8fafc, 12, false);
          gameAudio.targetMiss(soundEnabledRef.current);
          animStateRef.current = 'miss';
          setTimeout(() => {
            if (!answerLockRef.current) animStateRef.current = 'aiming';
          }, 550);
          setMissCount((c) => c + 1);
          setMissBanner(true);
          setTimeout(() => setMissBanner(false), 1100);
        },
      });
    }
  }, [submitting, submitBoardAnswer]);
  fireShotRef.current = fireShot;

  const handleToggleScope = () => {
    if (scopeMode === 'off') {
      manualScopeRef.current = true;
      autoScopeSuppressedBoardRef.current = null;
      setScopeMode('manual');
      gameAudio.scopeToggle(soundEnabled, true);
    } else {
      manualScopeRef.current = false;
      autoScopeActiveRef.current = false;
      autoScopeSuppressedBoardRef.current = hoveredIdxRef.current;
      setScopeMode('off');
      gameAudio.scopeToggle(soundEnabled, false);
    }
  };

  const handleContinueNext = async () => {
    if (!feedback || finalizing) return;
    if (feedback.isLastQuestion || !feedback.session.currentQuestion) {
      await finalizeSessionNow();
    } else {
      const nextSess = pendingNextSessionRef.current || feedback.session;
      pendingNextSessionRef.current = null;
      setSession(nextSess);
    }
  };

  // Pointer aiming: cursor position maps cleanly on mouse + smooth relative drag on touch!
  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (stage !== 'aiming') return;
    dragPtrRef.current = { x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY, moved: false };
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (stage !== 'aiming') return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const ySign = invertY ? -1 : 1;
    if (e.pointerType === 'touch' && dragPtrRef.current) {
      const dx = e.clientX - dragPtrRef.current.x;
      const dy = e.clientY - dragPtrRef.current.y;
      if (Math.hypot(e.clientX - dragPtrRef.current.startX, e.clientY - dragPtrRef.current.startY) > 7) {
        dragPtrRef.current.moved = true;
      }
      const baseMul = (scopeModeRef.current !== 'off' ? 0.0022 : 0.0038) * sensitivity;
      aimYawRef.current = THREE.MathUtils.clamp(aimYawRef.current - dx * baseMul, -0.68, 0.68);
      aimPitchRef.current = THREE.MathUtils.clamp(aimPitchRef.current - dy * baseMul * ySign, -0.18, 0.34);
      dragPtrRef.current.x = e.clientX;
      dragPtrRef.current.y = e.clientY;
    } else if (e.pointerType === 'mouse') {
      if (dragPtrRef.current && (e.buttons & 1)) {
        const distMoved = Math.hypot(e.clientX - dragPtrRef.current.startX, e.clientY - dragPtrRef.current.startY);
        if (distMoved > 8) dragPtrRef.current.moved = true;
      }
      const nx = (e.clientX - rect.left) / rect.width - 0.5; // -0.5..+0.5
      const ny = (e.clientY - rect.top) / rect.height - 0.5;
      const yawRange = 1.24 * Math.min(1.4, Math.max(0.75, sensitivity));
      const pitchRange = 0.44 * Math.min(1.4, Math.max(0.75, sensitivity));
      aimYawRef.current = THREE.MathUtils.clamp(-nx * yawRange, -0.68, 0.68);
      aimPitchRef.current = THREE.MathUtils.clamp(0.08 - ny * pitchRange * ySign, -0.18, 0.34);
    }
  };

  const handleCanvasPointerUp = () => {
    const wasTap = dragPtrRef.current && !dragPtrRef.current.moved;
    dragPtrRef.current = null;
    if (wasTap && stage === 'aiming') {
      fireShot();
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (stage !== 'aiming') return;
    if (e.deltaY < 0) {
      if (scopeMode === 'off') {
        manualScopeRef.current = true;
        autoScopeSuppressedBoardRef.current = null;
        setScopeMode('manual');
      } else {
        setScopeZoom((z) => Math.min(4.5, Number((z + 0.5).toFixed(1))));
      }
    } else if (e.deltaY > 0) {
      setScopeZoom((z) => Math.max(2.0, Number((z - 0.5).toFixed(1))));
    }
  };

  if (!currentQ) {
    return (
      <div className="rounded-3xl bg-[#0B1437] border border-white/15 p-8 sm:p-10 text-center text-white space-y-4">
        <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-white/10">
          {finalizeError || loadTimedOut ? (
            <Monitor className="h-6 w-6 text-amber-300" />
          ) : (
            <RefreshCw className="h-6 w-6 text-[#38BDF8] animate-spin" />
          )}
        </div>
        <h3 className="font-display text-lg font-extrabold">
          {finalizeError
            ? 'Could Not Load Level Results'
            : loadTimedOut
              ? 'Loading Took Longer Than Expected'
              : 'Finalizing Level Results...'}
        </h3>
        <p className="text-xs sm:text-sm text-white/75 max-w-md mx-auto">
          {finalizeError ||
            (loadTimedOut
              ? 'We could not display the next question right now. Retry saving your level results or return to Game Mode.'
              : `Wrapping up Level ${session.levelNumber} and checking your score...`)}
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
          <button
            id="btn-retry-results"
            type="button"
            disabled={finalizing}
            onClick={finalizeSessionNow}
            className="inline-flex items-center gap-2 rounded-full bg-[#C5F542] text-[#0B1437] px-6 py-2.5 text-xs sm:text-sm font-black cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${finalizing ? 'animate-spin' : ''}`} />
            {finalizing ? 'Checking Results...' : 'Retry Results'}
          </button>
          <button
            id="btn-go-back-games"
            type="button"
            onClick={onGoToGames || onExit}
            className="inline-flex items-center gap-2 rounded-full bg-white/15 hover:bg-white/25 text-white px-6 py-2.5 text-xs sm:text-sm font-bold cursor-pointer"
          >
            <ChevronLeft className="h-4 w-4" /> GO BACK TO GAMES
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-3xl border border-white/15 bg-[#060D24] text-white shadow-2xl overflow-hidden select-none">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2 px-3 sm:px-6 py-2 sm:py-3 bg-black/45 border-b border-white/10">
        <div className="flex items-center gap-2 min-w-0">
          <button
            onClick={() => {
              gameAudio.stopAmbient();
              onExit();
            }}
            className="rounded-full bg-white/10 hover:bg-white/20 p-1.5 sm:p-2 text-white/80 cursor-pointer"
            title="Save progress & return to level map"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
              <span className="text-[11px] sm:text-xs font-bold text-[#38BDF8] uppercase tracking-wider truncate">
                {courseTitle}{subjectName ? ` · ${subjectName}` : ''}
              </span>
              <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] sm:text-[11px] font-bold whitespace-nowrap">
                Lvl {session.levelNumber}
              </span>
              <span className="text-[11px] sm:text-xs text-white/75 font-mono whitespace-nowrap">
                Q {currentQ.index + 1}/{currentQ.totalQuestions}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
          <span className="rounded-full bg-emerald-500/20 border border-emerald-400/40 px-2.5 py-0.5 sm:px-3 sm:py-1 text-[11px] sm:text-xs font-extrabold text-emerald-300 whitespace-nowrap">
            Score: {session.correctCount}
          </span>
          {missCount > 0 && (
            <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] sm:text-[11px] text-white/75 whitespace-nowrap">
              Miss: {missCount}
            </span>
          )}
          {timeLimit > 0 && (
            <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 sm:px-3 sm:py-1 text-[11px] sm:text-xs font-mono font-bold border whitespace-nowrap ${
              timeLeftSec <= 7
                ? 'bg-rose-500/25 border-rose-400 text-rose-200 animate-pulse'
                : 'bg-white/10 border-white/15 text-white'
            }`}>
              <Clock className="h-3 w-3 sm:h-3.5 sm:w-3.5" /> {timeLeftSec}s
            </span>
          )}
          <button
            onClick={() => setShowSettings((s) => !s)}
            className={`rounded-full p-2 border cursor-pointer ${
              showSettings ? 'bg-[#38BDF8] text-[#07193B] border-[#38BDF8]' : 'bg-white/10 border-white/15 text-white'
            }`}
            title="Aim Sensitivity, Audio Mixer & Graphics Settings"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={onToggleReducedMotion}
            className={`rounded-full px-2.5 py-1.5 text-[11px] font-bold border cursor-pointer ${
              reducedMotion ? 'bg-[#C5F542] text-[#0B1437] border-[#C5F542]' : 'bg-white/10 border-white/15 text-white/80'
            }`}
            title="Reduced camera transitions"
          >
            <Eye className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={onToggleSound}
            className="rounded-full bg-white/10 hover:bg-white/20 p-2 text-white cursor-pointer"
            title={soundEnabled ? 'Mute Game Audio' : 'Enable Game Audio'}
          >
            {soundEnabled ? <Volume2 className="h-4 w-4 text-[#C5F542]" /> : <VolumeX className="h-4 w-4 text-white/50" />}
          </button>
        </div>
      </div>

      {/* Collapsible Audio & 3D Control Settings Bar */}
      {showSettings && (
        <div className="px-4 sm:px-6 py-3 bg-[#0D1A3D] border-b border-white/10 grid sm:grid-cols-3 lg:grid-cols-5 gap-4 text-xs">
          <label className="flex flex-col gap-1">
            <span>Aim Sensitivity: <strong>{sensitivity.toFixed(1)}x</strong></span>
            <input
              type="range" min={0.4} max={2.0} step={0.1} value={sensitivity}
              onChange={(e) => setSensitivity(Number(e.target.value))}
              className="accent-[#38BDF8] cursor-pointer"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span>Master Volume: <strong>{Math.round(masterVol * 100)}%</strong></span>
            <input
              type="range" min={0} max={1} step={0.05} value={masterVol}
              onChange={(e) => setMasterVol(Number(e.target.value))}
              className="accent-[#C5F542] cursor-pointer"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span>Ambient Music: <strong>{Math.round(musicVol * 100)}%</strong></span>
            <input
              type="range" min={0} max={1} step={0.05} value={musicVol}
              onChange={(e) => setMusicVol(Number(e.target.value))}
              className="accent-[#F4B400] cursor-pointer"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span>SFX Volume: <strong>{Math.round(sfxVol * 100)}%</strong></span>
            <input
              type="range" min={0} max={1} step={0.05} value={sfxVol}
              onChange={(e) => setSfxVol(Number(e.target.value))}
              className="accent-[#C5F542] cursor-pointer"
            />
          </label>
          <div className="flex items-center gap-3">
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={invertY} onChange={(e) => setInvertY(e.target.checked)} className="accent-[#38BDF8]" />
              <span>Invert Y</span>
            </label>
            <button
              type="button"
              onClick={() => setHighQuality((q) => !q)}
              className="rounded-lg bg-white/10 px-2.5 py-1 text-[11px] font-bold cursor-pointer"
            >
              {highQuality ? 'Graphics: High' : 'Graphics: Lite'}
            </button>
          </div>
        </div>
      )}

      {/* ── UNIFIED SINGLE-SCREEN 3D SHOOTING LAYOUT ──────────────────────── */}
      <div className="space-y-0">
        {/* TOP SECTION — Compact Prominent Question Always Visible */}
        <div className="px-3 sm:px-6 py-2 sm:py-3 bg-gradient-to-r from-[#091538] via-[#0F2052] to-[#091538] border-b border-white/10">
          <div className="flex flex-wrap items-center justify-between gap-1.5 mb-1">
            <div className="flex flex-wrap items-center gap-1.5 text-[10px] sm:text-[11px]">
              <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/20 border border-sky-400/35 px-2 py-0.5 font-bold text-[#38BDF8] whitespace-nowrap">
                <Target className="h-3 w-3" /> Q{currentQ.index + 1}/{currentQ.totalQuestions}
              </span>
              <span className="rounded-full bg-white/10 px-2 py-0.5 font-semibold text-white/75 uppercase tracking-wider truncate max-w-[140px] sm:max-w-none">
                {currentQ.topic}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0 text-[10px] sm:text-[11px]">
              <span className={`rounded-full px-2 py-0.5 font-semibold whitespace-nowrap ${
                isScopeActive ? 'bg-[#C5F542]/20 text-[#C5F542] border border-[#C5F542]/40' : 'bg-white/10 text-white/85'
              }`}>
                {scopeMode === 'auto'
                  ? `Auto Scope · ${scopeZoom.toFixed(1)}x`
                  : scopeMode === 'manual'
                    ? `Scope · ${scopeZoom.toFixed(1)}x`
                    : 'Normal View'}
              </span>
              {hoveredBoard && stage === 'aiming' && (
                <span className="rounded-full bg-[#C5F542] text-[#0B1437] px-2 py-0.5 font-black whitespace-nowrap">
                  BOARD {hoveredBoard}
                </span>
              )}
            </div>
          </div>
          <h2 className="text-[13px] sm:text-base lg:text-lg font-extrabold text-white leading-snug break-words">
            {currentQ.questionText}
          </h2>
          <div className="mt-1.5 h-1 w-full rounded-full bg-white/10 overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-[#38BDF8] to-[#C5F542] transition-all duration-300"
              style={{ width: `${Math.round(((currentQ.index + 1) / currentQ.totalQuestions) * 100)}%` }}
            />
          </div>
        </div>

        {/* MIDDLE SECTION — Bright Outdoor Taller Responsive 3D WebGL Arena Viewport */}
        <div className="relative w-full h-[clamp(370px,54dvh,510px)] sm:h-[430px] lg:h-[470px] overflow-hidden touch-none cursor-crosshair bg-sky-200">
            {webglError ? (
              <div className="h-full grid place-items-center p-6 text-center">
                <div className="max-w-md space-y-4">
                  <Monitor className="h-10 w-10 text-amber-300 mx-auto" />
                  <p className="text-sm text-white/85">{webglError}</p>
                  <div className="flex flex-wrap justify-center gap-2.5">
                    <button
                      id="btn-retry-3d"
                      type="button"
                      onClick={() => {
                        setHighQuality(false);
                        setWebglError(null);
                        setSceneRetryKey((k) => k + 1);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#C5F542] text-[#0B1437] px-5 py-2 text-xs font-black cursor-pointer"
                    >
                      <RefreshCw className="h-3.5 w-3.5" /> Retry 3D Arena
                    </button>
                    <button
                      type="button"
                      onClick={onGoToGames || onExit}
                      className="rounded-full bg-white/15 hover:bg-white/25 text-white px-5 py-2 text-xs font-bold cursor-pointer"
                    >
                      Go Back to Games
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div
                ref={mountRef}
                onPointerDown={handleCanvasPointerDown}
                onPointerMove={handleCanvasPointerMove}
                onPointerUp={handleCanvasPointerUp}
                onPointerCancel={() => { dragPtrRef.current = null; }}
                onWheel={handleWheel}
                className="absolute inset-0 w-full h-full touch-none"
              />
            )}

            {/* Central Crosshair & Smooth Automatic/Manual Optical Scope Overlay */}
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center z-10 overflow-hidden">
              <div
                id="scope-overlay-ring"
                data-scope-mode={scopeMode}
                className={`relative h-[230px] w-[230px] sm:h-[310px] sm:w-[310px] lg:h-[350px] lg:w-[350px] rounded-full border-4 border-[#38BDF8]/90 flex items-center justify-center transition-all duration-300 ease-out ${
                  isScopeActive ? 'opacity-100 scale-100' : 'opacity-0 scale-125'
                }`}
                style={{ boxShadow: '0 0 0 9999px rgba(2, 5, 16, 0.72), 0 0 46px rgba(56, 189, 248, 0.4)' }}
              >
                <div className="absolute inset-x-3 h-px bg-[#C5F542]/80" />
                <div className="absolute inset-y-3 w-px bg-[#C5F542]/80" />
                <div className="h-3.5 w-3.5 rounded-full border-2 border-[#C5F542] shadow-[0_0_10px_#C5F542]" />
                <span className="absolute top-3 sm:top-5 rounded-full bg-black/80 border border-[#C5F542]/35 px-2.5 py-0.5 text-[9px] sm:text-[10px] font-mono font-bold text-[#C5F542] whitespace-nowrap">
                  {scopeMode === 'auto' ? 'AUTO SCOPE' : 'OPTIC'} {scopeZoom.toFixed(1)}X · {hoveredBoard ? `BOARD ${hoveredBoard}` : 'MANUAL AIM'}
                </span>
              </div>

              {!isScopeActive && stage === 'aiming' && (
                <div className="absolute flex items-center justify-center">
                  <div className="relative h-10 w-10 flex items-center justify-center">
                    <span className={`absolute h-6 w-px ${hoveredBoard ? 'bg-[#C5F542]' : 'bg-white/85'}`} />
                    <span className={`absolute w-6 h-px ${hoveredBoard ? 'bg-[#C5F542]' : 'bg-white/85'}`} />
                    <span className={`h-2 w-2 rounded-full ${hoveredBoard ? 'bg-[#C5F542] ring-4 ring-[#C5F542]/40' : 'bg-white/85'}`} />
                  </div>
                </div>
              )}
            </div>

            {/* Intro Camera Label */}
            {stage === 'intro' && (
              <div className="pointer-events-none absolute bottom-6 inset-x-0 flex justify-center z-20">
                <div className="rounded-full bg-black/70 border border-sky-400/40 px-4 py-1.5 text-xs font-bold text-sky-200 backdrop-blur-md">
                  Entering 3D Arena · Locking onto target boards A–D...
                </div>
              </div>
            )}

            {/* Miss Toast Overlay */}
            {missBanner && (
              <div className="pointer-events-none absolute top-4 left-1/2 -translate-x-1/2 z-20 rounded-full bg-amber-500/90 text-[#0B1437] px-4 py-1.5 text-xs font-black shadow-lg">
                Shot Missed Boards — Aim directly at Board A, B, C, or D!
              </div>
            )}

            {/* Mobile/Accessibility Manual Directional Aim D-Pad */}
            {stage === 'aiming' && (
              <div className="sm:hidden absolute bottom-2.5 left-2.5 z-20 grid grid-cols-3 gap-1 w-24">
                <div />
                <button
                  type="button"
                  onClick={() => { aimPitchRef.current = THREE.MathUtils.clamp(aimPitchRef.current + 0.06, -0.18, 0.34); }}
                  className="rounded-lg bg-black/65 border border-white/25 py-1 text-[11px] font-bold"
                >▲</button>
                <div />
                <button
                  type="button"
                  onClick={() => { aimYawRef.current = THREE.MathUtils.clamp(aimYawRef.current + 0.09, -0.68, 0.68); }}
                  className="rounded-lg bg-black/65 border border-white/25 py-1 text-[11px] font-bold"
                >◀</button>
                <button
                  type="button"
                  onClick={() => { aimYawRef.current = 0; aimPitchRef.current = 0.08; }}
                  className="rounded-lg bg-black/65 border border-white/25 py-1 text-[10px] font-bold"
                >◎</button>
                <button
                  type="button"
                  onClick={() => { aimYawRef.current = THREE.MathUtils.clamp(aimYawRef.current - 0.09, -0.68, 0.68); }}
                  className="rounded-lg bg-black/65 border border-white/25 py-1 text-[11px] font-bold"
                >▶</button>
                <div />
                <button
                  type="button"
                  onClick={() => { aimPitchRef.current = THREE.MathUtils.clamp(aimPitchRef.current - 0.06, -0.18, 0.34); }}
                  className="rounded-lg bg-black/65 border border-white/25 py-1 text-[11px] font-bold"
                >▼</button>
                <div />
              </div>
            )}

            {/* Action Bar: View Toggle, Optical Zoom & Fire */}
            {stage === 'aiming' && (
              <div className="absolute bottom-2.5 right-2.5 sm:bottom-3 sm:right-3 z-20 flex flex-col sm:flex-row items-end sm:items-center justify-end gap-1.5 sm:gap-2">
                {isScopeActive && (
                  <div className="flex items-center gap-1 rounded-full bg-black/75 border border-white/20 p-1 backdrop-blur-md">
                    <button
                      type="button"
                      onClick={() => setScopeZoom((z) => Math.max(2.0, Number((z - 0.5).toFixed(1))))}
                      className="rounded-full p-1.5 sm:p-2 hover:bg-white/15 cursor-pointer"
                      title="Zoom Out"
                    >
                      <ZoomOut className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                    </button>
                    <span className="px-1.5 sm:px-2 text-[11px] sm:text-xs font-mono font-bold text-[#C5F542]">{scopeZoom.toFixed(1)}x</span>
                    <button
                      type="button"
                      onClick={() => setScopeZoom((z) => Math.min(4.5, Number((z + 0.5).toFixed(1))))}
                      className="rounded-full p-1.5 sm:p-2 hover:bg-white/15 cursor-pointer"
                      title="Zoom In"
                    >
                      <ZoomIn className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                    </button>
                  </div>
                )}

                <button
                  id="btn-toggle-scope"
                  type="button"
                  onClick={handleToggleScope}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 sm:px-4 sm:py-2.5 text-[11px] sm:text-xs font-extrabold border shadow-lg cursor-pointer whitespace-nowrap ${
                    isScopeActive
                      ? 'bg-[#C5F542] text-[#0B1437] border-[#C5F542]'
                      : 'bg-black/75 hover:bg-black/90 text-white border-white/25 backdrop-blur-md'
                  }`}
                >
                  <Crosshair className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                  {isScopeActive ? 'Exit Scope' : 'Scope View'}
                </button>

                <button
                  id="btn-fire-shot"
                  type="button"
                  disabled={submitting}
                  onClick={fireShot}
                  className="inline-flex items-center gap-1.5 sm:gap-2 rounded-full bg-gradient-to-r from-[#2D9CDB] to-indigo-600 hover:brightness-110 text-white px-4 py-2 sm:px-6 sm:py-2.5 text-xs sm:text-sm font-black shadow-xl cursor-pointer disabled:opacity-60 whitespace-nowrap"
                >
                  <Sparkles className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
                  {hoveredBoard ? `Shoot Board ${hoveredBoard}` : 'Fire Shot'}
                </button>
              </div>
            )}

            {/* Result Camera Overlay Feedback */}
            {stage === 'result_cam' && feedback && feedback.isCorrect && (
              <>
                <div
                  id="shooting-victory-banner"
                  className="pointer-events-none absolute inset-x-3 top-2 sm:top-2.5 z-30 flex justify-center"
                >
                  <div className="rounded-2xl border-2 border-[#C5F542] bg-gradient-to-r from-emerald-600/95 via-teal-600/95 to-emerald-600/95 px-4 py-1.5 sm:px-5 sm:py-2 shadow-2xl flex items-center gap-2.5 text-white">
                    <div className="grid h-9 w-9 place-items-center rounded-full bg-[#C5F542] text-[#0B1437] shrink-0">
                      <CheckCircle2 className="h-5 w-5" />
                    </div>
                    <div>
                      <div className="font-display font-black text-base sm:text-lg tracking-wide text-[#FDE047]">
                        CORRECT ANSWER! (+{feedback.pointsAwarded} Point)
                      </div>
                      <div className="text-[11px] sm:text-xs font-semibold text-white/95">
                        {feedback.isLastQuestion
                          ? 'Finishing celebration & checking final score...'
                          : 'Awesome shot! Next question starts shortly...'}
                      </div>
                    </div>
                  </div>
                </div>

                {(!celebrating || finalizeError) && (
                  <div className="absolute inset-x-4 bottom-3 z-30 flex justify-center">
                    <div className="max-w-xl w-full rounded-2xl border border-emerald-400 bg-emerald-950/92 px-4 py-3 shadow-2xl backdrop-blur-md flex items-center justify-between gap-3 text-emerald-50">
                      <p className="text-xs leading-relaxed line-clamp-2">
                        {finalizeError || feedback.explanation || 'Great accuracy!'}
                      </p>
                      <button
                        id="btn-continue-next"
                        type="button"
                        disabled={finalizing}
                        onClick={handleContinueNext}
                        className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[#F4B400] hover:brightness-105 text-[#0B1437] px-4 py-2 text-xs font-black shrink-0 cursor-pointer disabled:opacity-60"
                      >
                        {finalizing
                          ? 'Saving...'
                          : finalizeError
                            ? 'Retry Results'
                            : feedback.isLastQuestion
                              ? 'View Final Score'
                              : 'Continue'}
                        <ArrowRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}

            {stage === 'result_cam' && feedback && !feedback.isCorrect && (
              <div className="absolute inset-x-4 bottom-4 z-30 flex justify-center">
                <div className="max-w-2xl w-full rounded-2xl border border-rose-400 bg-rose-950/92 p-4 sm:p-5 shadow-2xl backdrop-blur-md flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-rose-50">
                  <div className="flex items-start gap-3">
                    <div className="grid h-10 w-10 place-items-center rounded-full bg-white text-rose-600 shrink-0">
                      <ThumbsDown className="h-5 w-5" />
                    </div>
                    <div className="space-y-1">
                      <div className="font-display font-extrabold text-sm sm:text-base">
                        WRONG ANSWER! — Correct Board: {feedback.correctLabel}
                      </div>
                      {feedback.explanation && (
                        <p className="text-xs opacity-90 leading-relaxed">{feedback.explanation}</p>
                      )}
                      {finalizeError && (
                        <p className="text-xs text-amber-200 font-semibold">{finalizeError}</p>
                      )}
                    </div>
                  </div>
                  <button
                    id="btn-continue-next"
                    type="button"
                    disabled={finalizing}
                    onClick={handleContinueNext}
                    className="inline-flex items-center justify-center gap-1.5 rounded-full bg-[#F4B400] hover:brightness-105 text-[#0B1437] px-5 py-2.5 text-xs sm:text-sm font-black shrink-0 cursor-pointer disabled:opacity-60"
                  >
                    {finalizing
                      ? 'Saving Results...'
                      : finalizeError
                        ? 'Retry Results'
                        : feedback.isLastQuestion
                          ? 'View Final Score'
                          : 'Continue'}
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* BOTTOM SECTION — 2×2 Grid on Mobile/Tablet, 4-Column Row on Desktop */}
          <div
            id="shooting-options-grid"
            className="grid grid-cols-2 lg:grid-cols-4 gap-1.5 sm:gap-2.5 p-2 sm:p-3 lg:p-4 bg-[#091538] border-t border-white/10"
          >
            {currentQ.options.map((opt) => {
              const isAimed = hoveredBoard === opt.displayLabel && stage === 'aiming';
              const isRight = feedback?.correctOptionId === opt.optionId;
              const isWrongPicked = feedback && feedback.selectedOptionId === opt.optionId && !feedback.isCorrect;
              return (
                <div
                  key={opt.optionId}
                  className={`rounded-xl border px-2 py-2 sm:px-3 sm:py-2.5 flex items-start gap-1.5 sm:gap-2.5 min-w-0 transition-colors ${
                    isRight
                      ? 'border-emerald-400 bg-emerald-900/55 text-emerald-50 ring-1 ring-[#C5F542]'
                      : isWrongPicked
                        ? 'border-rose-400 bg-rose-900/55 text-rose-100'
                        : isAimed
                          ? 'border-[#C5F542] bg-[#C5F542]/15 text-white ring-1 ring-[#C5F542]/60'
                          : 'border-white/15 bg-white/6 text-white/90'
                  }`}
                >
                  <span className="inline-flex h-5 min-w-5 sm:h-6 sm:min-w-6 items-center justify-center rounded-md sm:rounded-lg bg-[#F4B400] text-[#0B1437] font-black text-[10px] sm:text-xs px-1 sm:px-1.5 shrink-0">
                    {opt.displayLabel}
                  </span>
                  <span className="text-[11px] sm:text-[13px] font-medium leading-tight sm:leading-snug break-words min-w-0">{opt.text}</span>
                </div>
              );
            })}
          </div>
      </div>
    </div>
  );
}
