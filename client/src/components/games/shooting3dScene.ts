import * as THREE from 'three';

export type CharacterAnimState =
  | 'idle'
  | 'ready'
  | 'aiming'
  | 'selecting'
  | 'shooting'
  | 'hit'
  | 'miss'
  | 'complete';

export interface PlayerCharacterRig {
  root: THREE.Group;
  upperBody: THREE.Group;
  head: THREE.Group;
  rightShoulder: THREE.Group;
  leftShoulder: THREE.Group;
  blasterTip: THREE.Object3D;
  muzzleFlash: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
}

export interface AnswerBoard3D {
  index: number;
  label: 'A' | 'B' | 'C' | 'D';
  optionId: string;
  text: string;
  group: THREE.Group;
  hitMesh: THREE.Mesh;
  frameMat: THREE.MeshStandardMaterial;
  faceMat: THREE.MeshBasicMaterial;
  basePos: THREE.Vector3;
  updateState: (state: 'default' | 'hovered' | 'correct' | 'wrong') => void;
}

export interface Projectile3D {
  mesh: THREE.Mesh;
  start: THREE.Vector3;
  end: THREE.Vector3;
  progress: number;
  speed: number;
  onArrive: () => void;
}

export interface Particle3D {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
}

function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines = 4
) {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = w;
      if (lines.length >= maxLines - 1) break;
    } else {
      line = test;
    }
  }
  if (line && lines.length < maxLines) lines.push(line);
  lines.forEach((ln, idx) => ctx.fillText(ln, x, y + idx * lineHeight));
}

export function createBoardTexture(
  label: string,
  optionText: string,
  highlight: 'default' | 'hovered' | 'correct' | 'wrong' = 'default'
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 460;
  const ctx = canvas.getContext('2d')!;

  const bgGrad = ctx.createLinearGradient(0, 0, 0, canvas.height);
  if (highlight === 'correct') {
    bgGrad.addColorStop(0, '#064E3B');
    bgGrad.addColorStop(1, '#022C22');
  } else if (highlight === 'wrong') {
    bgGrad.addColorStop(0, '#7F1D1D');
    bgGrad.addColorStop(1, '#450A0A');
  } else if (highlight === 'hovered') {
    bgGrad.addColorStop(0, '#0C2D5E');
    bgGrad.addColorStop(1, '#071B3B');
  } else {
    bgGrad.addColorStop(0, '#0F1F4A');
    bgGrad.addColorStop(1, '#091330');
  }
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Outer Glow Border
  ctx.strokeStyle =
    highlight === 'correct'
      ? '#4ADE80'
      : highlight === 'wrong'
        ? '#FB7185'
        : highlight === 'hovered'
          ? '#C5F542'
          : '#38BDF8';
  ctx.lineWidth = highlight === 'default' ? 10 : 16;
  ctx.strokeRect(8, 8, canvas.width - 16, canvas.height - 16);

  // Top Header Strip
  ctx.fillStyle = 'rgba(0,0,0,0.42)';
  ctx.fillRect(14, 14, canvas.width - 28, 72);

  // Option Pill Badge
  ctx.fillStyle = highlight === 'correct' ? '#4ADE80' : '#F4B400';
  ctx.beginPath();
  ctx.roundRect(28, 24, 185, 52, 14);
  ctx.fill();

  ctx.fillStyle = '#0B1437';
  ctx.font = '900 30px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`BOARD ${label}`, 120, 51);

  // Bullseye emblem right side of header
  const bx = 685;
  const by = 175;
  [
    { r: 58, col: '#F8FAFC' },
    { r: 42, col: '#0284C7' },
    { r: 26, col: '#F8FAFC' },
    { r: 13, col: '#EF4444' },
  ].forEach((ring) => {
    ctx.beginPath();
    ctx.arc(bx, by, ring.r, 0, Math.PI * 2);
    ctx.fillStyle = ring.col;
    ctx.fill();
  });

  // Status caption
  ctx.fillStyle = highlight === 'hovered' ? '#C5F542' : 'rgba(255,255,255,0.72)';
  ctx.font = '700 22px Inter, system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(
    highlight === 'correct'
      ? 'VERIFIED TARGET MATCH'
      : highlight === 'wrong'
        ? 'INCORRECT SELECTION'
        : highlight === 'hovered'
          ? 'CROSSHAIR LOCKED — CLICK TO FIRE'
          : 'TARGET OPTION',
    232,
    51
  );

  // Main Option Answer Text (clean UTF-8 wrapping for Tamil & English)
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 38px "Noto Sans Tamil", "Latha", Inter, system-ui, sans-serif';
  ctx.textBaseline = 'top';
  drawWrappedText(ctx, optionText, 38, 130, 560, 52, 5);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function createArenaEnvironment(scene: THREE.Scene, highQuality: boolean): THREE.Mesh[] {
  const disposables: THREE.Mesh[] = [];

  // Atmospheric twilight sky dome
  const skyCanvas = document.createElement('canvas');
  skyCanvas.width = 64;
  skyCanvas.height = 512;
  const sCtx = skyCanvas.getContext('2d')!;
  const sg = sCtx.createLinearGradient(0, 0, 0, 512);
  sg.addColorStop(0, '#04091B');
  sg.addColorStop(0.42, '#0B1D47');
  sg.addColorStop(0.75, '#1B3A6B');
  sg.addColorStop(1, '#F59E0B');
  sCtx.fillStyle = sg;
  sCtx.fillRect(0, 0, 64, 512);
  const skyTex = new THREE.CanvasTexture(skyCanvas);
  skyTex.colorSpace = THREE.SRGBColorSpace;

  const skyGeo = new THREE.SphereGeometry(220, 24, 16);
  const skyMat = new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, depthWrite: false });
  const sky = new THREE.Mesh(skyGeo, skyMat);
  scene.add(sky);
  disposables.push(sky);

  // Subtle Grid / Range Terrain Floor
  const floorGeo = new THREE.PlaneGeometry(160, 160, 24, 24);
  const floorMat = new THREE.MeshStandardMaterial({
    color: 0x0f1a36,
    roughness: 0.85,
    metalness: 0.15,
  });
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = highQuality;
  scene.add(floor);
  disposables.push(floor);

  const grid = new THREE.GridHelper(130, 44, 0x2d9cdb, 0x162955);
  grid.position.y = 0.02;
  scene.add(grid);

  // Firing deck platform under character
  const deckGeo = new THREE.BoxGeometry(10, 0.3, 6);
  const deckMat = new THREE.MeshStandardMaterial({ color: 0x1a284e, roughness: 0.4, metalness: 0.6 });
  const deck = new THREE.Mesh(deckGeo, deckMat);
  deck.position.set(0, 0.15, 0.2);
  deck.receiveShadow = highQuality;
  scene.add(deck);
  disposables.push(deck);

  const trimGeo = new THREE.BoxGeometry(10.1, 0.08, 0.16);
  const trimMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
  const trim = new THREE.Mesh(trimGeo, trimMat);
  trim.position.set(0, 0.31, -2.75);
  scene.add(trim);
  disposables.push(trim);

  // Range distance glow bars + lateral boundary pylons for unmistakable depth perspective
  const barMat = new THREE.MeshBasicMaterial({ color: 0xf4b400, transparent: true, opacity: 0.35 });
  [-14, -26, -38, -50].forEach((z) => {
    const line = new THREE.Mesh(new THREE.BoxGeometry(46, 0.04, 0.14), barMat);
    line.position.set(0, 0.05, z);
    scene.add(line);
    disposables.push(line);
  });

  const pylonGeo = new THREE.CylinderGeometry(0.45, 0.6, 12, 8);
  const pylonMat = new THREE.MeshStandardMaterial({ color: 0x152347, roughness: 0.6, metalness: 0.4 });
  const beaconMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
  [-28, 28].forEach((x) => {
    [-16, -34, -52].forEach((z) => {
      const pylon = new THREE.Mesh(pylonGeo, pylonMat);
      pylon.position.set(x, 6, z);
      pylon.castShadow = highQuality;
      scene.add(pylon);
      disposables.push(pylon);

      const beacon = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.35, 1.1), beaconMat);
      beacon.position.set(x, 12.1, z);
      scene.add(beacon);
      disposables.push(beacon);
    });
  });

  // Distant horizon rocky ridge silhouettes
  const hillGeo = new THREE.ConeGeometry(16, 14, 6);
  const hillMat = new THREE.MeshStandardMaterial({ color: 0x0c1632, roughness: 0.95 });
  [-64, -36, -10, 22, 52].forEach((hx, idx) => {
    const hill = new THREE.Mesh(hillGeo, hillMat);
    hill.position.set(hx, 6.5, -82 - (idx % 2) * 14);
    hill.scale.set(1.4 + (idx % 3) * 0.4, 0.8 + (idx % 2) * 0.45, 1.1);
    scene.add(hill);
    disposables.push(hill);
  });

  return disposables;
}

export function createPlayerCharacter(highQuality: boolean): PlayerCharacterRig {
  const root = new THREE.Group();
  root.position.set(-0.55, 0.3, 0);

  const suitMat = new THREE.MeshStandardMaterial({ color: 0x1d356b, roughness: 0.45, metalness: 0.35 });
  const accentMat = new THREE.MeshStandardMaterial({ color: 0xf4b400, roughness: 0.3, metalness: 0.65 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.65, metalness: 0.3 });
  const glowMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x38bdf8,
    emissiveIntensity: 1.1,
    roughness: 0.2,
  });

  const makeBox = (w: number, h: number, d: number, mat: THREE.Material) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.castShadow = highQuality;
    return m;
  };

  // Lower body: Boots + Legs
  [-0.18, 0.18].forEach((lx) => {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.095, 0.78, 10), darkMat);
    leg.position.set(lx, 0.44, 0);
    leg.castShadow = highQuality;
    root.add(leg);

    const boot = makeBox(0.19, 0.12, 0.3, accentMat);
    boot.position.set(lx, 0.06, -0.04);
    root.add(boot);
  });

  const pelvis = makeBox(0.48, 0.18, 0.28, darkMat);
  pelvis.position.set(0, 0.88, 0);
  root.add(pelvis);

  // Articulated Upper Body Pivot
  const upperBody = new THREE.Group();
  upperBody.position.set(0, 0.96, 0);
  root.add(upperBody);

  const torso = makeBox(0.54, 0.62, 0.32, suitMat);
  torso.position.set(0, 0.32, 0);
  upperBody.add(torso);

  const chestCrest = makeBox(0.24, 0.22, 0.34, glowMat);
  chestCrest.position.set(0, 0.38, -0.01);
  upperBody.add(chestCrest);

  // Helmeted Head
  const head = new THREE.Group();
  head.position.set(0, 0.72, 0);
  upperBody.add(head);

  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.19, 14, 12), suitMat);
  skull.position.y = 0.14;
  skull.castShadow = highQuality;
  head.add(skull);

  const visor = makeBox(0.28, 0.1, 0.16, glowMat);
  visor.position.set(0, 0.16, -0.14);
  head.add(visor);

  // Left Stabilizing Arm
  const leftShoulder = new THREE.Group();
  leftShoulder.position.set(-0.34, 0.56, 0);
  upperBody.add(leftShoulder);
  const leftArm = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.065, 0.52, 8), suitMat);
  leftArm.rotation.x = Math.PI / 2.5;
  leftArm.position.set(0.08, -0.1, -0.22);
  leftShoulder.add(leftArm);

  // Right Aiming Arm + Stylized Fictional Photon Quiz Blaster
  const rightShoulder = new THREE.Group();
  rightShoulder.position.set(0.35, 0.56, 0);
  upperBody.add(rightShoulder);

  const rightArm = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.07, 0.52, 8), suitMat);
  rightArm.rotation.x = Math.PI / 2;
  rightArm.position.set(0, -0.02, -0.24);
  rightShoulder.add(rightArm);

  const blasterBody = makeBox(0.14, 0.18, 0.72, accentMat);
  blasterBody.position.set(-0.04, 0.02, -0.62);
  rightShoulder.add(blasterBody);

  const blasterCore = makeBox(0.08, 0.08, 0.54, glowMat);
  blasterCore.position.set(-0.04, 0.09, -0.66);
  rightShoulder.add(blasterCore);

  const blasterTip = new THREE.Object3D();
  blasterTip.position.set(-0.04, 0.04, -1.02);
  rightShoulder.add(blasterTip);

  const muzzleFlash = new THREE.Mesh(
    new THREE.SphereGeometry(0.16, 10, 10),
    new THREE.MeshBasicMaterial({ color: 0xc5f542, transparent: true, opacity: 0 })
  );
  muzzleFlash.position.copy(blasterTip.position);
  rightShoulder.add(muzzleFlash);

  return { root, upperBody, head, rightShoulder, leftShoulder, blasterTip, muzzleFlash };
}

export function updateCharacterAnimation(
  rig: PlayerCharacterRig,
  state: CharacterAnimState,
  elapsed: number,
  aimYaw: number,
  aimPitch: number,
  recoilAmt: number
) {
  const breathe = Math.sin(elapsed * 2.2) * 0.015;
  rig.upperBody.position.y = 0.96 + breathe;
  rig.upperBody.rotation.y = THREE.MathUtils.clamp(aimYaw * 0.45, -0.6, 0.6);

  if (state === 'hit' || state === 'complete') {
    const bounce = Math.abs(Math.sin(elapsed * 7)) * 0.12;
    rig.root.position.y = 0.3 + bounce;
    rig.rightShoulder.rotation.set(0.65, 0, -0.25);
    rig.leftShoulder.rotation.set(0.55, 0, 0.25);
    rig.head.rotation.set(0.1, 0, 0);
  } else if (state === 'miss') {
    rig.root.position.y = 0.3;
    rig.head.rotation.set(-0.1, Math.sin(elapsed * 11) * 0.24, 0);
    rig.rightShoulder.rotation.set(-0.25, 0, 0);
    rig.leftShoulder.rotation.set(-0.15, 0, 0);
  } else {
    rig.root.position.y = 0.3;
    rig.head.rotation.set(aimPitch * 0.5, aimYaw * 0.25, 0);
    const kick = recoilAmt * 0.32;
    const readyPitch = state === 'idle' ? -0.18 : aimPitch;
    rig.rightShoulder.rotation.set(readyPitch + kick, aimYaw * 0.35, 0);
    rig.leftShoulder.rotation.set(readyPitch * 0.75 + kick * 0.4, aimYaw * 0.2, 0);
  }
}

export function createAnswerBoards3D(
  scene: THREE.Scene,
  options: Array<{ displayLabel: 'A' | 'B' | 'C' | 'D'; optionId: string; text: string }>,
  highQuality: boolean
): AnswerBoard3D[] {
  // Staggered long-range positions (clearly visible without overlapping in both 3rd-person and scope view)
  const slots = [
    new THREE.Vector3(-15.5, 4.1, -34),
    new THREE.Vector3(-5.2, 5.4, -44),
    new THREE.Vector3(5.6, 4.4, -40),
    new THREE.Vector3(16.2, 5.8, -48),
  ];

  const poleMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.5, metalness: 0.7 });
  const baseMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.8 });

  return options.map((opt, idx) => {
    const pos = slots[idx] || slots[0];
    const group = new THREE.Group();
    group.position.copy(pos);
    // Slightly angle outer boards inward toward the shooter deck
    group.lookAt(0, pos.y, 0);

    // Support pillars
    [-2.4, 2.4].forEach((px) => {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, pos.y + 1.4, 8), poleMat);
      pole.position.set(px, -pos.y / 2 - 0.5, -0.2);
      pole.castShadow = highQuality;
      group.add(pole);
    });

    const pad = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.3, 2.2), baseMat);
    pad.position.set(0, -pos.y + 0.15, -0.2);
    group.add(pad);

    // Metallic Backing Frame
    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      emissive: 0x1e3a8a,
      emissiveIntensity: 0.3,
      roughness: 0.35,
      metalness: 0.65,
    });
    const frame = new THREE.Mesh(new THREE.BoxGeometry(7.9, 4.85, 0.35), frameMat);
    frame.castShadow = highQuality;
    group.add(frame);

    // Textured Option Target Face (Raycaster Hit Surface)
    const initialTex = createBoardTexture(opt.displayLabel, opt.text, 'default');
    const faceMat = new THREE.MeshBasicMaterial({ map: initialTex });
    const hitMesh = new THREE.Mesh(new THREE.PlaneGeometry(7.5, 4.5), faceMat);
    hitMesh.position.z = 0.19;
    hitMesh.userData = { boardIndex: idx, optionId: opt.optionId, label: opt.displayLabel };
    group.add(hitMesh);

    scene.add(group);

    let currentState: 'default' | 'hovered' | 'correct' | 'wrong' = 'default';
    const updateState = (next: 'default' | 'hovered' | 'correct' | 'wrong') => {
      if (next === currentState) return;
      currentState = next;
      const oldTex = faceMat.map;
      faceMat.map = createBoardTexture(opt.displayLabel, opt.text, next);
      faceMat.needsUpdate = true;
      oldTex?.dispose();

      if (next === 'correct') {
        frameMat.emissive.setHex(0x22c55e);
        frameMat.emissiveIntensity = 1.2;
      } else if (next === 'wrong') {
        frameMat.emissive.setHex(0xef4444);
        frameMat.emissiveIntensity = 1.0;
      } else if (next === 'hovered') {
        frameMat.emissive.setHex(0xc5f542);
        frameMat.emissiveIntensity = 0.85;
      } else {
        frameMat.emissive.setHex(0x1e3a8a);
        frameMat.emissiveIntensity = 0.3;
      }
    };

    return {
      index: idx,
      label: opt.displayLabel,
      optionId: opt.optionId,
      text: opt.text,
      group,
      hitMesh,
      frameMat,
      faceMat,
      basePos: pos.clone(),
      updateState,
    };
  });
}
