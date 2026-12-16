import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  Crosshair, ChevronLeft, Clock, Volume2, VolumeX, Eye, SlidersHorizontal,
  ZoomIn, ZoomOut, CheckCircle2, XCircle, Play, ArrowRight, Sparkles, Monitor, Target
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
  type AnswerBoard3D,
  type CharacterAnimState,
  type Particle3D,
  type PlayerCharacterRig,
  type Projectile3D,
} from './shooting3dScene';

interface Props {
  initialSession: SafeSessionState;
  courseTitle: string;
  soundEnabled: boolean;
  onToggleSound: () => void;
  reducedMotion: boolean;
  onToggleReducedMotion: () => void;
  onCompleted: (result: SessionResultReview) => void;
  onExit: () => void;
}

type Stage = 'question' | 'intro' | 'aiming' | 'result_cam';
type ViewMode = 'third_person' | 'scope';

export function ScopedShootingGame({
  initialSession,
  courseTitle,
  soundEnabled,
  onToggleSound,
  reducedMotion,
  onToggleReducedMotion,
  onCompleted,
  onExit,
}: Props) {
  const [session, setSession] = useState<SafeSessionState>(initialSession);
  const currentQ = session.currentQuestion;
  const timeLimit = session.settingsSnapshot.timePerQuestionSec;

  const [stage, setStage] = useState<Stage>('question');
  const [viewMode, setViewMode] = useState<ViewMode>('third_person');
  const [scopeZoom, setScopeZoom] = useState<number>(2.5);
  const [sensitivity, setSensitivity] = useState<number>(1.0);
  const [invertY, setInvertY] = useState<boolean>(false);
  const [highQuality, setHighQuality] = useState<boolean>(true);
  const [showSettings, setShowSettings] = useState<boolean>(false);

  // Audio volume controls
  const [masterVol, setMasterVol] = useState<number>(() => gameAudio.getVolumes().master);
  const [musicVol, setMusicVol] = useState<number>(() => gameAudio.getVolumes().music);
  const [sfxVol, setSfxVol] = useState<number>(() => gameAudio.getVolumes().sfx);

  const [timeLeftSec, setTimeLeftSec] = useState<number>(currentQ?.remainingSec ?? timeLimit);
  const [hoveredBoard, setHoveredBoard] = useState<'A' | 'B' | 'C' | 'D' | null>(null);
  const [missCount, setMissCount] = useState<number>(0);
  const [missBanner, setMissBanner] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<AnswerSubmitResult | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [finalizing, setFinalizing] = useState<boolean>(false);
  const [webglError, setWebglError] = useState<string | null>(null);

  const mountRef = useRef<HTMLDivElement | null>(null);
  const fireShotRef = useRef<() => void>(() => {});
  const answerLockRef = useRef(false);
  const questionStartMsRef = useRef<number>(Date.now());
  const stageRef = useRef<Stage>(stage);
  const viewModeRef = useRef<ViewMode>(viewMode);
  const scopeZoomRef = useRef<number>(scopeZoom);
  const soundEnabledRef = useRef<boolean>(soundEnabled);
  const reducedMotionRef = useRef<boolean>(reducedMotion);
  const sensitivityRef = useRef<number>(sensitivity);
  const invertYRef = useRef<boolean>(invertY);
  stageRef.current = stage;
  viewModeRef.current = viewMode;
  scopeZoomRef.current = scopeZoom;
  soundEnabledRef.current = soundEnabled;
  reducedMotionRef.current = reducedMotion;
  sensitivityRef.current = sensitivity;
  invertYRef.current = invertY;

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
    if (stage !== 'question') {
      if (soundEnabled) gameAudio.startAmbient(true);
      else gameAudio.stopAmbient();
    }
  }, [soundEnabled, stage]);

  // Reset per question -> Question Presentation First!
  useEffect(() => {
    if (!currentQ) return;
    setStage('question');
    setViewMode('third_person');
    setFeedback(null);
    setHoveredBoard(null);
    setMissBanner(false);
    setMissCount(0);
    setTimeLeftSec(currentQ.remainingSec ?? timeLimit);
    answerLockRef.current = false;
    questionStartMsRef.current = Date.now();
    aimYawRef.current = 0;
    aimPitchRef.current = 0.08;
    recoilRef.current = 0;
    animStateRef.current = 'idle';
    introProgressRef.current = 0;
    resultTargetVecRef.current = null;
  }, [currentQ?.questionId, timeLimit]);

  const submitBoardAnswer = useCallback(async (selectedOptionId: string | null, isTimeout = false) => {
    if (!currentQ || answerLockRef.current) return;
    answerLockRef.current = true;
    setSubmitting(true);
    try {
      const res = await gameApi.submitAnswer(session._id, {
        questionId: currentQ.questionId,
        selectedOptionId,
        responseTimeMs: Math.max(250, Date.now() - questionStartMsRef.current),
        idempotencyKey: `${session._id}:${currentQ.questionId}`,
        isTimeout,
      });
      setSession(res.session);
      setFeedback(res);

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
        animStateRef.current = 'hit';
        gameAudio.targetHit(soundEnabledRef.current, true);
        gameAudio.correctChime(soundEnabledRef.current, 2);
      } else {
        animStateRef.current = 'miss';
        gameAudio.wrongBuzz(soundEnabledRef.current);
      }

      setStage('result_cam');
    } catch (err: any) {
      toast.error(err?.message || 'Error validating answer');
      answerLockRef.current = false;
    } finally {
      setSubmitting(false);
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

  // Enter 3D Arena handler
  const handleStartShooting = () => {
    gameAudio.gameStart(soundEnabled);
    gameAudio.startAmbient(soundEnabled);
    gameAudio.cameraTransition(soundEnabled);
    if (reducedMotion) {
      introProgressRef.current = 1;
      animStateRef.current = 'aiming';
      setStage('aiming');
    } else {
      introProgressRef.current = 0;
      introStartMsRef.current = performance.now();
      animStateRef.current = 'ready';
      setStage('intro');
    }
  };

  // Mount & run Three.js WebGL scene cleanly when inside 3D stages
  useEffect(() => {
    const container = mountRef.current;
    if (!container || stage === 'question' || !currentQ) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: highQuality, powerPreference: 'high-performance' });
    } catch {
      setWebglError('WebGL 3D rendering is unavailable in this browser context. Please enable hardware acceleration.');
      return;
    }

    const initW = Math.max(320, container.clientWidth);
    const initH = Math.max(360, container.clientHeight);
    renderer.setSize(initW, initH);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, highQuality ? 2 : 1));
    renderer.shadowMap.enabled = highQuality;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x091330, 0.0082);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(56, initW / initH, 0.1, 320);
    camPosRef.current.set(-6, 9, 18);
    camera.position.copy(camPosRef.current);
    cameraRef.current = camera;

    // Scene Lighting
    const hemi = new THREE.HemisphereLight(0x93c5fd, 0x0f172a, 0.9);
    scene.add(hemi);

    const dir = new THREE.DirectionalLight(0xfff1c9, 1.5);
    dir.position.set(22, 34, 18);
    if (highQuality) {
      dir.castShadow = true;
      dir.shadow.mapSize.set(1024, 1024);
      dir.shadow.camera.near = 5;
      dir.shadow.camera.far = 110;
      dir.shadow.camera.left = -35;
      dir.shadow.camera.right = 35;
      dir.shadow.camera.top = 35;
      dir.shadow.camera.bottom = -15;
    }
    scene.add(dir);

    const rim = new THREE.DirectionalLight(0x38bdf8, 0.75);
    rim.position.set(-20, 14, -20);
    scene.add(rim);

    createArenaEnvironment(scene, highQuality);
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
      const rw = Math.max(320, container.clientWidth);
      const rh = Math.max(360, container.clientHeight);
      camera.aspect = rw / rh;
      camera.updateProjectionMatrix();
      renderer.setSize(rw, rh);
    });
    ro.observe(container);

    const tick = (ts: number) => {
      const dt = Math.min(0.05, (ts - lastTs) / 1000);
      lastTs = ts;
      totalElapsed += dt;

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

      // Camera State Machine (Stages 2, 3, 4, 5)
      if (stageRef.current === 'intro') {
        const elapsedIntro = introStartMsRef.current > 0 ? (performance.now() - introStartMsRef.current) / 1000 : 1;
        introProgressRef.current = Math.min(1, Math.max(introProgressRef.current + dt * 0.9, elapsedIntro / 1.0));
        const tSmooth = 1 - Math.pow(1 - introProgressRef.current, 3);
        const startPos = new THREE.Vector3(-6, 9, 18);
        const endPos = new THREE.Vector3(0.55, 2.35, 3.8);
        camPosRef.current.lerpVectors(startPos, endPos, tSmooth);
        lookPosRef.current.lerpVectors(new THREE.Vector3(0, 3.5, -24), new THREE.Vector3(0, 4.6, -42), tSmooth);
        camFovRef.current = THREE.MathUtils.lerp(66, 56, tSmooth);
        if (introProgressRef.current >= 1) {
          animStateRef.current = 'aiming';
          setStage('aiming');
        }
      } else {
        const isScope = viewModeRef.current === 'scope';
        const targetFov = isScope ? Math.max(12, 56 / scopeZoomRef.current) : 56;
        camFovRef.current = THREE.MathUtils.lerp(camFovRef.current, targetFov, Math.min(1, dt * 9));

        const dist = 42;
        const lookDir = new THREE.Vector3(
          -Math.sin(aimYawRef.current) * Math.cos(aimPitchRef.current),
          Math.sin(aimPitchRef.current),
          -Math.cos(aimYawRef.current) * Math.cos(aimPitchRef.current)
        );

        let desiredCam = isScope
          ? new THREE.Vector3(0.0, 2.02, -0.15)
          : new THREE.Vector3(0.58, 2.32, 3.85);

        if (stageRef.current === 'result_cam' && resultTargetVecRef.current) {
          desiredCam = isScope ? new THREE.Vector3(0, 2.05, -5.0) : new THREE.Vector3(0.4, 2.5, 2.8);
        }

        const origin = isScope ? desiredCam : new THREE.Vector3(0, 2.05, 0);
        const desiredLook = origin.clone().addScaledVector(lookDir, dist);

        camPosRef.current.lerp(desiredCam, Math.min(1, dt * 8));
        lookPosRef.current.lerp(desiredLook, Math.min(1, dt * 18));
        rig.root.visible = !isScope;
      }

      camera.fov = camFovRef.current;
      camera.updateProjectionMatrix();
      camera.position.copy(camPosRef.current);
      camera.position.y += recoilRef.current * 0.08;
      camera.lookAt(lookPosRef.current);

      // Update Articulated 3D Character Animation
      updateCharacterAnimation(rig, animStateRef.current, totalElapsed, aimYawRef.current, aimPitchRef.current, recoilRef.current);

      // True 3D Raycasting along center crosshair (NO auto-aim!)
      if (stageRef.current === 'aiming' && !answerLockRef.current) {
        raycaster.setFromCamera(centerNdc, camera);
        const hits = raycaster.intersectObjects(hitTargets, false);
        const hitIdx = hits.length > 0 ? (hits[0].object.userData.boardIndex as number) : null;

        if (hitIdx !== hoveredIdxRef.current) {
          hoveredIdxRef.current = hitIdx;
          const lbl = hitIdx !== null ? boards[hitIdx].label : null;
          setHoveredBoard(lbl);
          animStateRef.current = hitIdx !== null ? 'selecting' : 'aiming';
          boards.forEach((b, idx) => b.updateState(idx === hitIdx ? 'hovered' : 'default'));
        }
      }

      // Advance Energy Projectiles
      projectilesRef.current = projectilesRef.current.filter((p) => {
        p.progress += p.speed * dt;
        if (p.progress >= 1) {
          scene.remove(p.mesh);
          p.mesh.geometry.dispose();
          (p.mesh.material as THREE.Material).dispose();
          p.onArrive();
          return false;
        }
        p.mesh.position.lerpVectors(p.start, p.end, p.progress);
        return true;
      });

      // Advance 3D Impact Particles
      particlesRef.current = particlesRef.current.filter((pt) => {
        pt.life += dt;
        if (pt.life >= pt.maxLife) {
          scene.remove(pt.mesh);
          pt.mesh.geometry.dispose();
          (pt.mesh.material as THREE.Material).dispose();
          return false;
        }
        pt.vel.y -= 14 * dt;
        pt.mesh.position.addScaledVector(pt.vel, dt);
        (pt.mesh.material as THREE.MeshBasicMaterial).opacity = 1 - pt.life / pt.maxLife;
        return true;
      });

      renderer.render(scene, camera);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      boards.forEach((b) => {
        b.faceMat.map?.dispose();
        b.faceMat.dispose();
        b.frameMat.dispose();
      });
      projectilesRef.current.forEach((p) => {
        p.mesh.geometry.dispose();
        (p.mesh.material as THREE.Material).dispose();
      });
      projectilesRef.current = [];
      particlesRef.current = [];
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [stage === 'question', currentQ?.questionId, highQuality]);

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

  const spawnBurst = (pos: THREE.Vector3, colorHex: number, count = 16) => {
    const scene = sceneRef.current;
    if (!scene) return;
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(
        new THREE.SphereGeometry(0.14, 6, 6),
        new THREE.MeshBasicMaterial({ color: colorHex, transparent: true, opacity: 1 })
      );
      m.position.copy(pos);
      scene.add(m);
      particlesRef.current.push({
        mesh: m,
        vel: new THREE.Vector3((Math.random() - 0.5) * 9, 2 + Math.random() * 6, (Math.random() - 0.5) * 9),
        life: 0,
        maxLife: 0.55 + Math.random() * 0.25,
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
    if (rig && viewModeRef.current === 'third_person') {
      rig.blasterTip.getWorldPosition(startVec);
    } else {
      startVec.copy(camera.position).add(new THREE.Vector3(0, -0.25, -0.5));
    }

    const hitBoard = hits.length > 0 ? boardsRef.current[hits[0].object.userData.boardIndex] : null;
    const endVec = hits.length > 0 ? hits[0].point.clone() : ray.ray.origin.clone().addScaledVector(ray.ray.direction, 65);

    const bolt = new THREE.Mesh(
      new THREE.SphereGeometry(0.18, 8, 8),
      new THREE.MeshBasicMaterial({ color: hitBoard ? 0xc5f542 : 0x38bdf8 })
    );
    bolt.position.copy(startVec);
    scene.add(bolt);

    if (hitBoard) {
      answerLockRef.current = true;
      projectilesRef.current.push({
        mesh: bolt,
        start: startVec,
        end: endVec,
        progress: 0,
        speed: reducedMotionRef.current ? 18 : 6.2,
        onArrive: () => {
          spawnBurst(endVec, 0xc5f542, 22);
          answerLockRef.current = false;
          submitBoardAnswer(hitBoard.optionId, false);
        },
      });
    } else {
      // Off-target miss: impact spark without consuming question attempt!
      projectilesRef.current.push({
        mesh: bolt,
        start: startVec,
        end: endVec,
        progress: 0,
        speed: reducedMotionRef.current ? 18 : 7.5,
        onArrive: () => {
          spawnBurst(endVec, 0x38bdf8, 10);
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
    const next: ViewMode = viewMode === 'scope' ? 'third_person' : 'scope';
    setViewMode(next);
    gameAudio.scopeToggle(soundEnabled, next === 'scope');
  };

  const handleContinueNext = async () => {
    if (!feedback || finalizing) return;
    if (feedback.isLastQuestion || !feedback.session.currentQuestion) {
      setFinalizing(true);
      try {
        const comp = await gameApi.completeSession(session._id);
        gameAudio.stopAmbient();
        gameAudio.levelComplete(soundEnabled, comp.result.score.passed);
        onCompleted(comp.result);
      } catch (err: any) {
        toast.error(err?.message || 'Error finalizing level results');
      } finally {
        setFinalizing(false);
      }
    } else {
      setSession(feedback.session);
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
      const baseMul = (viewMode === 'scope' ? 0.0022 : 0.0038) * sensitivity;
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
      if (viewMode === 'third_person') setViewMode('scope');
      else setScopeZoom((z) => Math.min(4.5, Number((z + 0.5).toFixed(1))));
    } else if (e.deltaY > 0) {
      setScopeZoom((z) => Math.max(2.0, Number((z - 0.5).toFixed(1))));
    }
  };

  if (!currentQ) {
    return (
      <div className="rounded-3xl bg-[#0B1437] p-10 text-center text-white text-sm">
        Preparing 3D arena question...
      </div>
    );
  }

  return (
    <div className="rounded-3xl border border-white/15 bg-[#060D24] text-white shadow-2xl overflow-hidden select-none">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-6 py-3 bg-black/45 border-b border-white/10">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            onClick={() => {
              gameAudio.stopAmbient();
              onExit();
            }}
            className="rounded-full bg-white/10 hover:bg-white/20 p-2 text-white/80 cursor-pointer"
            title="Save progress & return to level map"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-bold text-[#38BDF8] uppercase tracking-wider truncate">{courseTitle}</span>
              <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-bold">
                Precision 3D · Level {session.levelNumber}
              </span>
              <span className="text-xs text-white/75 font-mono">
                Q {currentQ.index + 1}/{currentQ.totalQuestions}
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <span className="rounded-full bg-emerald-500/20 border border-emerald-400/40 px-3 py-1 text-xs font-extrabold text-emerald-300">
            Score: {session.correctCount}
          </span>
          {missCount > 0 && (
            <span className="rounded-full bg-white/10 px-2.5 py-1 text-[11px] text-white/75">
              Misses: {missCount}
            </span>
          )}
          {timeLimit > 0 && (
            <span className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-mono font-bold border ${
              timeLeftSec <= 7
                ? 'bg-rose-500/25 border-rose-400 text-rose-200 animate-pulse'
                : 'bg-white/10 border-white/15 text-white'
            }`}>
              <Clock className="h-3.5 w-3.5" /> {timeLeftSec}s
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

      {/* ── SCREEN 1: QUESTION & OPTIONS PRESENTATION FIRST ──────────────────── */}
      {stage === 'question' ? (
        <div className="p-5 sm:p-8 bg-gradient-to-br from-[#081331] via-[#0E204D] to-[#08122B] space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-500/20 border border-sky-400/30 px-3 py-1 text-xs font-bold text-[#38BDF8]">
              <Target className="h-3.5 w-3.5" /> Stage 1 · Study Question &amp; Options ({currentQ.topic})
            </span>
            <div className="w-36 h-2 rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full bg-[#C5F542]"
                style={{ width: `${Math.round(((currentQ.index + 1) / currentQ.totalQuestions) * 100)}%` }}
              />
            </div>
          </div>

          <div className="rounded-3xl border border-white/15 bg-white/5 p-5 sm:p-7 space-y-5 shadow-xl">
            <h2 className="text-lg sm:text-2xl font-extrabold leading-relaxed break-words">
              {currentQ.questionText}
            </h2>

            <div className="grid sm:grid-cols-2 gap-3.5">
              {currentQ.options.map((opt) => (
                <div
                  key={opt.optionId}
                  className="rounded-2xl border border-white/15 bg-[#0A173B]/90 p-4 flex items-start gap-3"
                >
                  <span className="inline-flex items-center justify-center rounded-xl bg-[#F4B400] text-[#0B1437] font-black text-xs px-2.5 py-1.5 shrink-0">
                    OPTION {opt.displayLabel}
                  </span>
                  <span className="text-sm sm:text-base font-medium leading-snug text-white/95 break-words">
                    {opt.text}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="text-xs sm:text-sm text-white/70">
              Remember which board (<strong>A, B, C, or D</strong>) holds your answer, then click <strong>Start Shooting</strong> to enter the 3D arena!
            </p>
            <button
              id="btn-start-shooting"
              type="button"
              onClick={handleStartShooting}
              className="inline-flex items-center gap-2.5 rounded-full bg-gradient-to-r from-[#C5F542] to-[#F4B400] hover:brightness-105 text-[#0B1437] px-7 py-3.5 text-sm sm:text-base font-black shadow-xl transition-transform hover:scale-105 cursor-pointer"
            >
              <Play className="h-5 w-5 fill-current" />
              Start Shooting in 3D Arena
            </button>
          </div>
        </div>
      ) : (
        /* ── STAGES 2–5: 3D SHOOTING ENVIRONMENT ────────────────────────────── */
        <div className="space-y-0">
          {/* Compact Top Question Reminder Strip */}
          <div className="px-4 sm:px-6 py-2.5 bg-[#091538] border-b border-white/10">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <p className="font-bold text-white/95 line-clamp-2 max-w-4xl">
                <span className="text-[#F4B400] mr-1.5">Q{currentQ.index + 1}:</span>
                {currentQ.questionText}
              </p>
              <div className="flex items-center gap-2 shrink-0">
                <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold">
                  {viewMode === 'scope' ? `Scope View · ${scopeZoom.toFixed(1)}x` : 'Third-Person View'}
                </span>
                {hoveredBoard && stage === 'aiming' && (
                  <span className="rounded-full bg-[#C5F542] text-[#0B1437] px-2.5 py-0.5 text-[11px] font-black">
                    Crosshair on BOARD {hoveredBoard}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* 3D WebGL Arena Viewport */}
          <div className="relative w-full h-[460px] sm:h-[540px] overflow-hidden touch-none cursor-crosshair bg-[#060D24]">
            {webglError ? (
              <div className="h-full grid place-items-center p-6 text-center space-y-4">
                <Monitor className="h-10 w-10 text-sky-400 mx-auto" />
                <p className="text-sm text-white/80 max-w-md">{webglError}</p>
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

            {/* Central Crosshair & Optical Sniper Scope Overlay */}
            {stage !== 'intro' && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center z-10">
                {viewMode === 'scope' ? (
                  <>
                    <div
                      className="absolute inset-0"
                      style={{
                        background:
                          'radial-gradient(circle at center, transparent 175px, rgba(3,8,22,0.92) 195px, rgba(2,5,16,0.98) 100%)',
                      }}
                    />
                    <div className="relative h-[360px] w-[360px] rounded-full border-4 border-[#38BDF8]/80 shadow-[0_0_60px_rgba(56,189,248,0.28)] flex items-center justify-center">
                      <div className="absolute inset-x-4 h-px bg-[#C5F542]/70" />
                      <div className="absolute inset-y-4 w-px bg-[#C5F542]/70" />
                      <div className="h-3 w-3 rounded-full border-2 border-[#C5F542]" />
                      <span className="absolute top-5 rounded bg-black/70 px-2.5 py-0.5 text-[10px] font-mono text-[#C5F542]">
                        OPTIC {scopeZoom.toFixed(1)}X · {hoveredBoard ? `BOARD ${hoveredBoard}` : 'MANUAL AIM'}
                      </span>
                    </div>
                  </>
                ) : (
                  <div className="relative h-10 w-10 flex items-center justify-center">
                    <span className={`absolute h-6 w-px ${hoveredBoard ? 'bg-[#C5F542]' : 'bg-white/80'}`} />
                    <span className={`absolute w-6 h-px ${hoveredBoard ? 'bg-[#C5F542]' : 'bg-white/80'}`} />
                    <span className={`h-2 w-2 rounded-full ${hoveredBoard ? 'bg-[#C5F542] ring-4 ring-[#C5F542]/40' : 'bg-white/80'}`} />
                  </div>
                )}
              </div>
            )}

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
              <div className="sm:hidden absolute bottom-3 left-3 z-20 grid grid-cols-3 gap-1 w-28">
                <div />
                <button
                  type="button"
                  onClick={() => { aimPitchRef.current = THREE.MathUtils.clamp(aimPitchRef.current + 0.06, -0.18, 0.34); }}
                  className="rounded-lg bg-black/65 border border-white/25 py-1.5 text-xs font-bold"
                >▲</button>
                <div />
                <button
                  type="button"
                  onClick={() => { aimYawRef.current = THREE.MathUtils.clamp(aimYawRef.current + 0.09, -0.68, 0.68); }}
                  className="rounded-lg bg-black/65 border border-white/25 py-1.5 text-xs font-bold"
                >◀</button>
                <button
                  type="button"
                  onClick={() => { aimYawRef.current = 0; aimPitchRef.current = 0.08; }}
                  className="rounded-lg bg-black/65 border border-white/25 py-1.5 text-[10px] font-bold"
                >◎</button>
                <button
                  type="button"
                  onClick={() => { aimYawRef.current = THREE.MathUtils.clamp(aimYawRef.current - 0.09, -0.68, 0.68); }}
                  className="rounded-lg bg-black/65 border border-white/25 py-1.5 text-xs font-bold"
                >▶</button>
                <div />
                <button
                  type="button"
                  onClick={() => { aimPitchRef.current = THREE.MathUtils.clamp(aimPitchRef.current - 0.06, -0.18, 0.34); }}
                  className="rounded-lg bg-black/65 border border-white/25 py-1.5 text-xs font-bold"
                >▼</button>
                <div />
              </div>
            )}

            {/* Action Bar: View Toggle, Optical Zoom & Fire */}
            {stage === 'aiming' && (
              <div className="absolute bottom-3 right-3 left-3 sm:left-auto z-20 flex flex-wrap items-center justify-end gap-2">
                {viewMode === 'scope' && (
                  <div className="flex items-center gap-1 rounded-full bg-black/75 border border-white/20 p-1 backdrop-blur-md">
                    <button
                      type="button"
                      onClick={() => setScopeZoom((z) => Math.max(2.0, Number((z - 0.5).toFixed(1))))}
                      className="rounded-full p-2 hover:bg-white/15 cursor-pointer"
                      title="Zoom Out"
                    >
                      <ZoomOut className="h-4 w-4" />
                    </button>
                    <span className="px-2 text-xs font-mono font-bold text-[#C5F542]">{scopeZoom.toFixed(1)}x</span>
                    <button
                      type="button"
                      onClick={() => setScopeZoom((z) => Math.min(4.5, Number((z + 0.5).toFixed(1))))}
                      className="rounded-full p-2 hover:bg-white/15 cursor-pointer"
                      title="Zoom In"
                    >
                      <ZoomIn className="h-4 w-4" />
                    </button>
                  </div>
                )}

                <button
                  id="btn-toggle-scope"
                  type="button"
                  onClick={handleToggleScope}
                  className={`inline-flex items-center gap-1.5 rounded-full px-4 py-2.5 text-xs font-extrabold border shadow-lg cursor-pointer ${
                    viewMode === 'scope'
                      ? 'bg-[#C5F542] text-[#0B1437] border-[#C5F542]'
                      : 'bg-black/75 hover:bg-black/90 text-white border-white/25 backdrop-blur-md'
                  }`}
                >
                  <Crosshair className="h-4 w-4" />
                  {viewMode === 'scope' ? 'Exit Scope (3rd-Person)' : 'Scope View'}
                </button>

                <button
                  id="btn-fire-shot"
                  type="button"
                  disabled={submitting}
                  onClick={fireShot}
                  className="inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-[#2D9CDB] to-indigo-600 hover:brightness-110 text-white px-6 py-2.5 text-xs sm:text-sm font-black shadow-xl cursor-pointer disabled:opacity-60"
                >
                  <Sparkles className="h-4 w-4" />
                  {hoveredBoard ? `Shoot Board ${hoveredBoard}` : 'Fire Shot'}
                </button>
              </div>
            )}

            {/* Result Camera Overlay Feedback */}
            {stage === 'result_cam' && feedback && (
              <div className="absolute inset-x-4 bottom-4 z-30 flex justify-center">
                <div className={`max-w-2xl w-full rounded-2xl border p-4 sm:p-5 shadow-2xl backdrop-blur-md flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                  feedback.isCorrect
                    ? 'bg-emerald-950/92 border-emerald-400 text-emerald-50'
                    : 'bg-rose-950/92 border-rose-400 text-rose-50'
                }`}>
                  <div className="flex items-start gap-3">
                    {feedback.isCorrect ? (
                      <CheckCircle2 className="h-7 w-7 text-[#C5F542] shrink-0 mt-0.5" />
                    ) : (
                      <XCircle className="h-7 w-7 text-rose-400 shrink-0 mt-0.5" />
                    )}
                    <div className="space-y-1">
                      <div className="font-display font-extrabold text-sm sm:text-base">
                        {feedback.isCorrect
                          ? 'CORRECT ANSWER! (+1 Point)'
                          : `INCORRECT ANSWER — Correct Board: ${feedback.correctLabel}`}
                      </div>
                      {feedback.explanation && (
                        <p className="text-xs opacity-90 leading-relaxed">{feedback.explanation}</p>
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
                    {finalizing ? 'Saving Results...' : feedback.isLastQuestion ? 'View Final Score' : 'Continue'}
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Bottom Option Legend Bar for instant visual reference */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 p-3 bg-[#091538] border-t border-white/10 text-[11px]">
            {currentQ.options.map((opt) => {
              const isAimed = hoveredBoard === opt.displayLabel && stage === 'aiming';
              const isRight = feedback?.correctOptionId === opt.optionId;
              return (
                <div
                  key={opt.optionId}
                  className={`rounded-xl border px-2.5 py-2 flex items-start gap-2 transition-colors ${
                    isRight
                      ? 'border-emerald-400 bg-emerald-900/50 text-emerald-100'
                      : isAimed
                        ? 'border-[#C5F542] bg-[#C5F542]/15 text-white'
                        : 'border-white/10 bg-white/5 text-white/80'
                  }`}
                >
                  <span className="font-black text-[#F4B400] shrink-0">{opt.displayLabel}:</span>
                  <span className="line-clamp-2 break-words">{opt.text}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
