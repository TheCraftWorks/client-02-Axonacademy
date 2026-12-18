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
  victoryGlowRing: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
  victoryAura: THREE.Mesh<THREE.CylinderGeometry, THREE.MeshBasicMaterial>;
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
  trail?: THREE.Mesh;
  start: THREE.Vector3;
  end: THREE.Vector3;
  progress: number;
  speed: number;
  onArrive: () => void;
}

export interface Particle3D {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  rotVel?: THREE.Vector3;
  gravity?: number;
  swayPhase?: number;
  life: number;
  maxLife: number;
}

export interface CloudCluster {
  group: THREE.Group;
  baseX: number;
  speed: number;
  range: number;
}

const BOARD_ACCENTS: Record<string, { main: string; hex: number; light: string }> = {
  A: { main: '#EA580C', hex: 0xea580c, light: '#FFF7ED' },
  B: { main: '#0284C7', hex: 0x0284c7, light: '#F0F9FF' },
  C: { main: '#059669', hex: 0x059669, light: '#ECFDF5' },
  D: { main: '#7C3AED', hex: 0x7c3aed, light: '#F5F3FF' },
};

function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines = 5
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
  const accent = BOARD_ACCENTS[label] || BOARD_ACCENTS.A;

  // Bright high-contrast outdoor target board card
  const bgGrad = ctx.createLinearGradient(0, 0, 0, canvas.height);
  if (highlight === 'correct') {
    bgGrad.addColorStop(0, '#DCFCE7');
    bgGrad.addColorStop(1, '#BBF7D0');
  } else if (highlight === 'wrong') {
    bgGrad.addColorStop(0, '#FFE4E6');
    bgGrad.addColorStop(1, '#FECDD3');
  } else if (highlight === 'hovered') {
    bgGrad.addColorStop(0, '#FFFFFF');
    bgGrad.addColorStop(1, '#FEF9C3');
  } else {
    bgGrad.addColorStop(0, '#FFFFFF');
    bgGrad.addColorStop(1, accent.light);
  }
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Vivid outer border
  ctx.strokeStyle =
    highlight === 'correct'
      ? '#16A34A'
      : highlight === 'wrong'
        ? '#DC2626'
        : highlight === 'hovered'
          ? '#65A30D'
          : accent.main;
  ctx.lineWidth = highlight === 'default' ? 14 : 20;
  ctx.strokeRect(7, 7, canvas.width - 14, canvas.height - 14);

  // Top Header Banner
  ctx.fillStyle =
    highlight === 'correct'
      ? '#15803D'
      : highlight === 'wrong'
        ? '#BE123C'
        : accent.main;
  ctx.fillRect(14, 14, canvas.width - 28, 78);

  // Board Pill Badge
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.roundRect(28, 25, 190, 56, 14);
  ctx.fill();

  ctx.fillStyle = highlight === 'correct' ? '#15803D' : highlight === 'wrong' ? '#BE123C' : accent.main;
  ctx.font = '900 31px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`BOARD ${label}`, 123, 54);

  // Header status caption
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 22px Inter, system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(
    highlight === 'correct'
      ? 'CORRECT ANSWER!'
      : highlight === 'wrong'
        ? 'WRONG ANSWER!'
        : highlight === 'hovered'
          ? 'LOCKED · READY'
          : 'TARGET OPTION',
    236,
    54
  );

  // Classic red/white arcade bullseye emblem on the right
  const bx = 678;
  const by = 220;
  [
    { r: 62, col: '#DC2626' },
    { r: 46, col: '#FFFFFF' },
    { r: 30, col: '#DC2626' },
    { r: 14, col: '#FACC15' },
  ].forEach((ring) => {
    ctx.beginPath();
    ctx.arc(bx, by, ring.r, 0, Math.PI * 2);
    ctx.fillStyle = ring.col;
    ctx.fill();
  });

  // Main Option Answer Text (bold dark navy for maximum outdoor sunlight contrast, Tamil & English safe)
  ctx.fillStyle = '#0F172A';
  ctx.font = '800 39px "Noto Sans Tamil", "Latha", Inter, system-ui, sans-serif';
  ctx.textBaseline = 'top';
  drawWrappedText(ctx, optionText, 40, 134, 550, 54, 5);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function createGrassTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  // Alternating bright mowed lawn stripes for vivid depth cues
  const stripeH = 64;
  for (let y = 0; y < 512; y += stripeH) {
    ctx.fillStyle = (y / stripeH) % 2 === 0 ? '#4ADE80' : '#22C55E';
    ctx.fillRect(0, y, 512, stripeH);
  }
  // Subtle natural grass blade speckle
  for (let i = 0; i < 1800; i++) {
    ctx.fillStyle = i % 3 === 0 ? 'rgba(22,163,74,0.32)' : 'rgba(187,247,208,0.28)';
    ctx.fillRect(Math.random() * 512, Math.random() * 512, 3, 7);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 16);
  return tex;
}

export function createArenaEnvironment(scene: THREE.Scene, highQuality: boolean): { clouds: CloudCluster[]; dispose: () => void } {
  const matsToDispose: THREE.Material[] = [];
  const geosToDispose: THREE.BufferGeometry[] = [];
  const texsToDispose: THREE.Texture[] = [];

  const track = <T extends THREE.Mesh>(mesh: T): T => {
    geosToDispose.push(mesh.geometry);
    if (Array.isArray(mesh.material)) matsToDispose.push(...mesh.material);
    else matsToDispose.push(mesh.material);
    return mesh;
  };

  // Bright Light-Blue Daytime Sky Dome with Sun Glow
  const skyCanvas = document.createElement('canvas');
  skyCanvas.width = 64;
  skyCanvas.height = 512;
  const sCtx = skyCanvas.getContext('2d')!;
  const sg = sCtx.createLinearGradient(0, 0, 0, 512);
  sg.addColorStop(0.0, '#0284C7');
  sg.addColorStop(0.32, '#38BDF8');
  sg.addColorStop(0.58, '#BAE6FD');
  sg.addColorStop(0.76, '#E0F2FE');
  sg.addColorStop(0.92, '#FEF9C3');
  sg.addColorStop(1.0, '#86EFAC');
  sCtx.fillStyle = sg;
  sCtx.fillRect(0, 0, 64, 512);
  const skyTex = new THREE.CanvasTexture(skyCanvas);
  skyTex.colorSpace = THREE.SRGBColorSpace;
  texsToDispose.push(skyTex);

  const sky = track(new THREE.Mesh(
    new THREE.SphereGeometry(220, 24, 16),
    new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, depthWrite: false, fog: false })
  ));
  scene.add(sky);

  // Bright radiant sun disc high right-ahead
  const sun = track(new THREE.Mesh(
    new THREE.SphereGeometry(10, 16, 16),
    new THREE.MeshBasicMaterial({ color: 0xfef08a, fog: false })
  ));
  sun.position.set(58, 62, -135);
  scene.add(sun);

  // Fluffy White Drifting Clouds (bright sunlit white on top & underside)
  const cloudMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xe0f2fe,
    emissiveIntensity: 0.72,
    roughness: 0.96,
    metalness: 0.0,
    fog: false,
  });
  matsToDispose.push(cloudMat);
  const puffGeo = new THREE.SphereGeometry(3.4, 10, 8);
  geosToDispose.push(puffGeo);
  const cloudConfigs = [
    { x: -55, y: 34, z: -90, s: 1.4, spd: 0.8 },
    { x: -16, y: 40, z: -105, s: 1.7, spd: 0.55 },
    { x: 24, y: 31, z: -85, s: 1.25, spd: 0.95 },
    { x: 56, y: 38, z: -110, s: 1.6, spd: 0.65 },
    { x: -34, y: 27, z: -72, s: 1.0, spd: 1.1 },
    { x: 10, y: 29, z: -74, s: 0.95, spd: 0.85 },
  ];
  const clouds: CloudCluster[] = (highQuality ? cloudConfigs : cloudConfigs.slice(0, 4)).map((cc) => {
    const cg = new THREE.Group();
    const offsets = [
      [0, 0, 0, 1.1],
      [-3.1, -0.5, 0.4, 0.82],
      [3.1, -0.6, -0.3, 0.88],
      [-1.4, 1.1, -0.2, 0.78],
      [1.6, 0.9, 0.25, 0.76],
    ];
    offsets.forEach(([ox, oy, oz, os]) => {
      const puff = new THREE.Mesh(puffGeo, cloudMat);
      puff.position.set(ox, oy, oz);
      puff.scale.set(os * 1.15, os * 0.75, os);
      cg.add(puff);
    });
    cg.position.set(cc.x, cc.y, cc.z);
    cg.scale.setScalar(cc.s);
    scene.add(cg);
    return { group: cg, baseX: cc.x, speed: cc.spd, range: 28 };
  });

  // Lush Green Mowed Grass Ground Plane
  const grassTex = createGrassTexture();
  texsToDispose.push(grassTex);
  const floor = track(new THREE.Mesh(
    new THREE.PlaneGeometry(240, 240),
    new THREE.MeshStandardMaterial({ map: grassTex, roughness: 0.9, metalness: 0.0 })
  ));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = highQuality;
  scene.add(floor);

  // Subtle dirt/sand target berm ridge behind boards for authentic outdoor range feel
  const bermMat = new THREE.MeshStandardMaterial({ color: 0xd6b888, roughness: 0.96 });
  matsToDispose.push(bermMat);
  const berm = track(new THREE.Mesh(new THREE.BoxGeometry(72, 2.2, 8), bermMat));
  berm.position.set(0, 0.9, -58);
  berm.receiveShadow = highQuality;
  scene.add(berm);

  // Sunlit Wooden & Academy-Striped Firing Platform Deck under player
  const woodMat = new THREE.MeshStandardMaterial({ color: 0xb45309, roughness: 0.72, metalness: 0.05 });
  const deckTrimMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.45 });
  const whiteLineMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const yellowLineMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });
  matsToDispose.push(woodMat, deckTrimMat, whiteLineMat, yellowLineMat);

  const deck = track(new THREE.Mesh(new THREE.BoxGeometry(10.5, 0.34, 6.2), woodMat));
  deck.position.set(0, 0.17, 0.2);
  deck.receiveShadow = highQuality;
  scene.add(deck);

  const trim = track(new THREE.Mesh(new THREE.BoxGeometry(10.6, 0.12, 0.22), deckTrimMat));
  trim.position.set(0, 0.33, -2.85);
  scene.add(trim);

  // Bright outdoor range yard lines (clear distance perspective!)
  [-12, -24, -36, -48].forEach((z, idx) => {
    const lineGeo = new THREE.BoxGeometry(44, 0.04, 0.22);
    geosToDispose.push(lineGeo);
    const bar = new THREE.Mesh(lineGeo, idx % 2 === 0 ? whiteLineMat : yellowLineMat);
    bar.position.set(0, 0.03, z);
    scene.add(bar);
  });

  // Painted Wooden Side Fences & Pennant Posts
  const postMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.65 });
  const capMat = new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.4 });
  const railGeo = new THREE.BoxGeometry(0.16, 0.14, 52);
  const postGeo = new THREE.BoxGeometry(0.32, 1.5, 0.32);
  geosToDispose.push(railGeo, postGeo);
  matsToDispose.push(postMat, capMat);
  [-26, 26].forEach((fx) => {
    const topRail = new THREE.Mesh(railGeo, postMat);
    topRail.position.set(fx, 1.15, -28);
    scene.add(topRail);
    const botRail = new THREE.Mesh(railGeo, postMat);
    botRail.position.set(fx, 0.62, -28);
    scene.add(botRail);
    for (let z = -4; z >= -52; z -= 12) {
      const p = new THREE.Mesh(postGeo, postMat);
      p.position.set(fx, 0.75, z);
      p.castShadow = highQuality;
      scene.add(p);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.18, 0.38), capMat);
      geosToDispose.push(cap.geometry);
      cap.position.set(fx, 1.55, z);
      scene.add(cap);
    }
  });

  // Stylized Colorful Outdoor Trees & Bushes flanking the range (never blocking target boards!)
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x78350f, roughness: 0.9 });
  const leafDark = new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.8 });
  const leafBright = new THREE.MeshStandardMaterial({ color: 0x22c55e, roughness: 0.82 });
  const flowerColors = [0xf43f5e, 0xfacc15, 0xfb923c, 0xa855f7, 0xffffff];
  matsToDispose.push(trunkMat, leafDark, leafBright);

  const treeCoords = [
    [-33, -18, 1.15], [-36, -34, 1.35], [-32, -52, 1.2], [-22, -68, 1.4],
    [33, -20, 1.1], [37, -38, 1.3], [32, -54, 1.25], [24, -70, 1.45],
    [-48, -28, 1.5], [48, -32, 1.45],
  ];
  (highQuality ? treeCoords : treeCoords.slice(0, 6)).forEach(([tx, tz, sc], idx) => {
    const tg = new THREE.Group();
    const trunk = track(new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.55, 3.6, 8), trunkMat));
    trunk.position.y = 1.8;
    trunk.castShadow = highQuality;
    tg.add(trunk);

    const cone1 = track(new THREE.Mesh(new THREE.ConeGeometry(2.6, 4.4, 9), idx % 2 === 0 ? leafDark : leafBright));
    cone1.position.y = 4.9;
    cone1.castShadow = highQuality;
    tg.add(cone1);

    const cone2 = track(new THREE.Mesh(new THREE.ConeGeometry(1.9, 3.6, 9), leafBright));
    cone2.position.y = 7.0;
    tg.add(cone2);

    tg.position.set(tx, 0, tz);
    tg.scale.setScalar(sc);
    scene.add(tg);
  });

  // Scatter colorful outdoor wildflowers near range edges
  const fGeo = new THREE.SphereGeometry(0.22, 6, 6);
  geosToDispose.push(fGeo);
  for (let i = 0; i < (highQuality ? 30 : 12); i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const fx = side * (16 + Math.random() * 14);
    const fz = -6 - Math.random() * 44;
    const fm = new THREE.MeshBasicMaterial({ color: flowerColors[i % flowerColors.length] });
    matsToDispose.push(fm);
    const fl = new THREE.Mesh(fGeo, fm);
    fl.position.set(fx, 0.18, fz);
    scene.add(fl);
  }

  // Rolling Sunlit Green Hills in the background
  const hillMat1 = new THREE.MeshStandardMaterial({ color: 0x16a34a, roughness: 0.94 });
  const hillMat2 = new THREE.MeshStandardMaterial({ color: 0x22c55e, roughness: 0.95 });
  matsToDispose.push(hillMat1, hillMat2);
  [
    [-72, -98, 34, 16, hillMat2],
    [-28, -108, 38, 19, hillMat1],
    [18, -104, 42, 17, hillMat2],
    [68, -96, 36, 15, hillMat1],
  ].forEach(([hx, hz, rx, ry, hm]) => {
    const hill = track(new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10), hm as THREE.Material));
    hill.position.set(hx as number, -1.5, hz as number);
    hill.scale.set(rx as number, ry as number, 22);
    scene.add(hill);
  });

  const dispose = () => {
    geosToDispose.forEach((g) => g.dispose());
    matsToDispose.forEach((m) => m.dispose());
    texsToDispose.forEach((t) => t.dispose());
  };

  return { clouds, dispose };
}

export function updateOutdoorClouds(clouds: CloudCluster[], elapsed: number) {
  clouds.forEach((c, idx) => {
    c.group.position.x = c.baseX + Math.sin(elapsed * 0.08 * c.speed + idx * 1.4) * c.range;
  });
}

export function createPlayerCharacter(highQuality: boolean): PlayerCharacterRig {
  const root = new THREE.Group();
  root.position.set(-0.55, 0.34, 0);

  const skinMat = new THREE.MeshStandardMaterial({ color: 0xe6b89c, roughness: 0.6 });
  const hairMat = new THREE.MeshStandardMaterial({ color: 0x271c19, roughness: 0.85 });
  const jerseyMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.45, metalness: 0.1 });
  const jerseyTrimMat = new THREE.MeshStandardMaterial({ color: 0xfacc15, roughness: 0.35, metalness: 0.35 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.65 });
  const shoeMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.5 });
  const blasterShellMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.25, metalness: 0.4 });
  const blasterBlueMat = new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.28, metalness: 0.5 });
  const glowCoreMat = new THREE.MeshStandardMaterial({
    color: 0x84cc16,
    emissive: 0x84cc16,
    emissiveIntensity: 1.0,
    roughness: 0.2,
  });

  // Sneakers + Articulated Legs
  [-0.17, 0.17].forEach((lx) => {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.088, 0.78, 12), pantsMat);
    leg.position.set(lx, 0.47, 0);
    leg.castShadow = highQuality;
    root.add(leg);

    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.12, 0.33), shoeMat);
    shoe.position.set(lx, 0.06, -0.05);
    shoe.castShadow = highQuality;
    root.add(shoe);

    const soleStripe = new THREE.Mesh(new THREE.BoxGeometry(0.195, 0.04, 0.335), jerseyTrimMat);
    soleStripe.position.set(lx, 0.03, -0.05);
    root.add(soleStripe);
  });

  // Hip & Belt
  const pelvis = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.18, 0.28), pantsMat);
  pelvis.position.set(0, 0.89, 0);
  root.add(pelvis);

  const belt = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.06, 0.3), jerseyTrimMat);
  belt.position.set(0, 0.98, 0);
  root.add(belt);

  // Articulated Upper Body Pivot
  const upperBody = new THREE.Group();
  upperBody.position.set(0, 1.01, 0);
  root.add(upperBody);

  // Rounded Sports Jersey Torso with Shoulder Stripe
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.2, 0.62, 12), jerseyMat);
  torso.scale.set(1.15, 1, 0.72);
  torso.position.set(0, 0.31, 0);
  torso.castShadow = highQuality;
  upperBody.add(torso);

  const backStripeTop = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.06, 0.04), shoeMat);
  backStripeTop.position.set(0, 0.49, 0.175);
  upperBody.add(backStripeTop);

  const backBadge = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.18, 0.035), jerseyTrimMat);
  backBadge.position.set(0, 0.34, 0.172);
  upperBody.add(backBadge);

  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.18, 0.08, 12), shoeMat);
  collar.position.set(0, 0.62, 0);
  upperBody.add(collar);

  // Skin-tone Neck & Detailed Stylized Head with Cap
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.095, 0.14, 10), skinMat);
  neck.position.set(0, 0.69, 0);
  upperBody.add(neck);

  const head = new THREE.Group();
  head.position.set(0, 0.76, 0);
  upperBody.add(head);

  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.19, 16, 14), skinMat);
  skull.position.y = 0.15;
  skull.castShadow = highQuality;
  head.add(skull);

  // Hair & Sport Cap facing target boards (-Z)
  const capCrown = new THREE.Mesh(
    new THREE.SphereGeometry(0.205, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.56),
    jerseyTrimMat
  );
  capCrown.position.y = 0.18;
  capCrown.castShadow = highQuality;
  head.add(capCrown);

  const capBackHair = new THREE.Mesh(
    new THREE.SphereGeometry(0.193, 14, 10, Math.PI * 0.15, Math.PI * 0.7, Math.PI * 0.42, Math.PI * 0.42),
    hairMat
  );
  capBackHair.rotation.y = Math.PI;
  capBackHair.position.set(0, 0.15, 0.015);
  head.add(capBackHair);

  const capBrim = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.035, 0.16), jerseyMat);
  capBrim.position.set(0, 0.19, -0.19);
  head.add(capBrim);

  // Expressive front face (-Z) so the player smiles happily when turning to celebrate
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0x0f172a });
  const cheekMat = new THREE.MeshBasicMaterial({ color: 0xfb7185, transparent: true, opacity: 0.45 });
  const smileMat = new THREE.MeshBasicMaterial({ color: 0x991b1b });
  const eyeGeo = new THREE.SphereGeometry(0.023, 8, 8);
  const shineGeo = new THREE.SphereGeometry(0.008, 6, 6);
  [-0.068, 0.068].forEach((ex) => {
    const eye = new THREE.Mesh(eyeGeo, eyeMat);
    eye.position.set(ex, 0.155, -0.172);
    head.add(eye);
    const shine = new THREE.Mesh(shineGeo, shoeMat);
    shine.position.set(ex - 0.006, 0.162, -0.19);
    head.add(shine);
    const cheek = new THREE.Mesh(new THREE.SphereGeometry(0.026, 8, 8), cheekMat);
    cheek.scale.set(1.2, 0.7, 0.4);
    cheek.position.set(ex * 1.45, 0.115, -0.166);
    head.add(cheek);
  });
  const smile = new THREE.Mesh(new THREE.TorusGeometry(0.052, 0.011, 6, 12, Math.PI), smileMat);
  smile.rotation.z = Math.PI;
  smile.position.set(0, 0.11, -0.176);
  head.add(smile);

  // Left Stabilizing Arm + Forearm + Hand (tucked smoothly into torso shoulder socket)
  const leftShoulder = new THREE.Group();
  leftShoulder.position.set(-0.265, 0.51, 0);
  upperBody.add(leftShoulder);
  const leftSleeve = new THREE.Mesh(new THREE.SphereGeometry(0.118, 12, 10), jerseyMat);
  leftSleeve.scale.set(1.0, 0.95, 1.05);
  leftShoulder.add(leftSleeve);
  const leftArm = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.058, 0.54, 10), skinMat);
  leftArm.rotation.x = Math.PI / 2.25;
  leftArm.position.set(0.07, -0.05, -0.24);
  leftArm.castShadow = highQuality;
  leftShoulder.add(leftArm);
  const leftHand = new THREE.Mesh(new THREE.SphereGeometry(0.062, 8, 8), skinMat);
  leftHand.position.set(0.17, -0.07, -0.46);
  leftShoulder.add(leftHand);

  // Right Aiming Arm + Hand + Detailed Fictional Arcade Target Launcher
  const rightShoulder = new THREE.Group();
  rightShoulder.position.set(0.265, 0.51, 0);
  upperBody.add(rightShoulder);
  const rightSleeve = new THREE.Mesh(new THREE.SphereGeometry(0.118, 12, 10), jerseyMat);
  rightSleeve.scale.set(1.0, 0.95, 1.05);
  rightShoulder.add(rightSleeve);

  const rightArm = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.058, 0.52, 10), skinMat);
  rightArm.rotation.x = Math.PI / 2;
  rightArm.position.set(0, -0.02, -0.24);
  rightArm.castShadow = highQuality;
  rightShoulder.add(rightArm);

  const rightHand = new THREE.Mesh(new THREE.SphereGeometry(0.064, 8, 8), skinMat);
  rightHand.position.set(-0.02, -0.02, -0.47);
  rightShoulder.add(rightHand);

  // Sculpted Fictional Sport/Arcade Photon Launcher
  const blasterBody = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.17, 0.72), blasterShellMat);
  blasterBody.position.set(-0.04, 0.02, -0.68);
  blasterBody.castShadow = highQuality;
  rightShoulder.add(blasterBody);

  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.2, 0.11), pantsMat);
  grip.rotation.x = 0.28;
  grip.position.set(-0.04, -0.1, -0.5);
  rightShoulder.add(grip);

  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.068, 0.42, 12), blasterBlueMat);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(-0.04, 0.04, -1.1);
  rightShoulder.add(barrel);

  const coreBand = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.2, 12), glowCoreMat);
  coreBand.rotation.x = Math.PI / 2;
  coreBand.position.set(-0.04, 0.04, -0.82);
  rightShoulder.add(coreBand);

  const opticRail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.07, 0.28), jerseyTrimMat);
  opticRail.position.set(-0.04, 0.14, -0.68);
  rightShoulder.add(opticRail);

  const muzzleRing = new THREE.Mesh(new THREE.TorusGeometry(0.068, 0.016, 8, 16), glowCoreMat);
  muzzleRing.position.set(-0.04, 0.04, -1.31);
  rightShoulder.add(muzzleRing);

  const blasterTip = new THREE.Object3D();
  blasterTip.position.set(-0.04, 0.04, -1.34);
  rightShoulder.add(blasterTip);

  const muzzleFlash = new THREE.Mesh(
    new THREE.SphereGeometry(0.2, 10, 10),
    new THREE.MeshBasicMaterial({ color: 0xfde047, transparent: true, opacity: 0 })
  );
  muzzleFlash.position.copy(blasterTip.position);
  rightShoulder.add(muzzleFlash);

  // Subtle Celebratory Glow Ring & Rising Light Aura under player (hidden until victory)
  const victoryGlowRing = new THREE.Mesh(
    new THREE.RingGeometry(0.45, 1.05, 32),
    new THREE.MeshBasicMaterial({
      color: 0xc5f542,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    })
  );
  victoryGlowRing.rotation.x = -Math.PI / 2;
  victoryGlowRing.position.set(0, 0.04, 0);
  root.add(victoryGlowRing);

  const victoryAura = new THREE.Mesh(
    new THREE.CylinderGeometry(0.72, 0.96, 2.2, 20, 1, true),
    new THREE.MeshBasicMaterial({
      color: 0xfde047,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    })
  );
  victoryAura.position.set(0, 1.1, 0);
  root.add(victoryAura);

  return { root, upperBody, head, rightShoulder, leftShoulder, blasterTip, muzzleFlash, victoryGlowRing, victoryAura };
}

export function updateCharacterAnimation(
  rig: PlayerCharacterRig,
  state: CharacterAnimState,
  elapsed: number,
  aimYaw: number,
  aimPitch: number,
  recoilAmt: number,
  dt = 0.016,
  celebrateElapsed = 0,
  reducedMotion = false
) {
  const breathe = Math.sin(elapsed * 2.4) * 0.018;
  rig.upperBody.position.y = 1.01 + breathe;

  if (state === 'hit' || state === 'complete') {
    // Smoothly turn around to face the celebration camera with a bright smile & raised victory arms
    rig.root.rotation.y = reducedMotion
      ? Math.PI
      : THREE.MathUtils.lerp(rig.root.rotation.y, Math.PI, Math.min(1, dt * 10));
    rig.upperBody.rotation.y = Math.sin(celebrateElapsed * 6) * 0.08;

    // Energetic joyful jump arcs with squash/stretch rhythm
    const jumpCycle = Math.abs(Math.sin(celebrateElapsed * 5.8));
    const jumpHeight = reducedMotion ? 0.06 : jumpCycle * 0.62;
    rig.root.position.y = 0.34 + jumpHeight;
    const stretch = reducedMotion ? 1 : 1 + (jumpCycle - 0.35) * 0.09;
    rig.upperBody.scale.set(1 / Math.sqrt(Math.max(0.85, stretch)), stretch, 1 / Math.sqrt(Math.max(0.85, stretch)));

    // Both arms open wide in a joyful V celebration pose (clear smiling face & cap!)
    const wave = reducedMotion ? 0 : Math.sin(celebrateElapsed * 12) * 0.14;
    rig.rightShoulder.rotation.set(1.05 + wave, -0.55, -0.55);
    rig.leftShoulder.rotation.set(1.05 - wave, 0.55, 0.55);
    rig.head.rotation.set(0.06, Math.sin(celebrateElapsed * 5) * 0.1, 0);

    // Pulse golden-lime celebratory glow ring flat on the deck beneath the jumping player
    const pulse = 0.65 + Math.sin(celebrateElapsed * 8) * 0.22;
    rig.victoryGlowRing.material.opacity = pulse;
    rig.victoryGlowRing.position.y = 0.05 - jumpHeight;
    const ringScale = 1.05 + (reducedMotion ? 0 : Math.sin(celebrateElapsed * 6) * 0.2);
    rig.victoryGlowRing.scale.setScalar(ringScale);
    rig.victoryAura.material.opacity = 0.08 + Math.sin(celebrateElapsed * 7) * 0.025;
  } else if (state === 'miss') {
    rig.root.rotation.y = reducedMotion ? 0 : THREE.MathUtils.lerp(rig.root.rotation.y, 0, Math.min(1, dt * 10));
    rig.upperBody.scale.set(1, 1, 1);
    rig.upperBody.rotation.y = THREE.MathUtils.clamp(aimYaw * 0.45, -0.6, 0.6);
    rig.root.position.y = 0.34;
    rig.head.rotation.set(-0.1, Math.sin(elapsed * 12) * 0.26, 0);
    rig.rightShoulder.rotation.set(-0.22, 0, 0);
    rig.leftShoulder.rotation.set(-0.12, 0, 0);
    rig.victoryGlowRing.material.opacity = 0;
    rig.victoryAura.material.opacity = 0;
  } else {
    rig.root.rotation.y = reducedMotion ? 0 : THREE.MathUtils.lerp(rig.root.rotation.y, 0, Math.min(1, dt * 12));
    rig.upperBody.scale.set(1, 1, 1);
    rig.upperBody.rotation.y = THREE.MathUtils.clamp(aimYaw * 0.45, -0.6, 0.6);
    rig.root.position.y = 0.34;
    rig.head.rotation.set(aimPitch * 0.5, aimYaw * 0.25, 0);
    const kick = recoilAmt * 0.34;
    const sway = Math.sin(elapsed * 1.4) * 0.008;
    const readyPitch = (state === 'idle' ? -0.18 : aimPitch) + sway;
    rig.rightShoulder.rotation.set(readyPitch + kick, aimYaw * 0.35, 0);
    rig.leftShoulder.rotation.set(readyPitch * 0.72 + kick * 0.35, aimYaw * 0.22, 0);
    rig.victoryGlowRing.material.opacity = 0;
    rig.victoryAura.material.opacity = 0;
  }
}

export function createAnswerBoards3D(
  scene: THREE.Scene,
  options: Array<{ displayLabel: 'A' | 'B' | 'C' | 'D'; optionId: string; text: string }>,
  highQuality: boolean
): AnswerBoard3D[] {
  const slots = [
    new THREE.Vector3(-15.5, 4.1, -34),
    new THREE.Vector3(-5.2, 5.4, -44),
    new THREE.Vector3(5.6, 4.4, -40),
    new THREE.Vector3(16.2, 5.8, -48),
  ];

  const poleMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.45, metalness: 0.2 });
  const baseMat = new THREE.MeshStandardMaterial({ color: 0x92400e, roughness: 0.85 });

  return options.map((opt, idx) => {
    const pos = slots[idx] || slots[0];
    const accent = BOARD_ACCENTS[opt.displayLabel] || BOARD_ACCENTS.A;
    const group = new THREE.Group();
    group.position.copy(pos);
    group.lookAt(0, pos.y, 0);

    // Painted wooden/steel support legs
    [-2.5, 2.5].forEach((px) => {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, pos.y + 1.4, 8), poleMat);
      pole.position.set(px, -pos.y / 2 - 0.5, -0.2);
      pole.castShadow = highQuality;
      group.add(pole);
    });

    const pad = new THREE.Mesh(new THREE.BoxGeometry(7.0, 0.34, 2.2), baseMat);
    pad.position.set(0, -pos.y + 0.17, -0.2);
    group.add(pad);

    // Small colorful arcade pennant flag on top-right corner of each board
    const flagPole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.3, 6), poleMat);
    flagPole.position.set(3.4, 3.0, 0);
    group.add(flagPole);
    const flagMat = new THREE.MeshStandardMaterial({ color: accent.hex, roughness: 0.5 });
    const flag = new THREE.Mesh(new THREE.ConeGeometry(0.45, 1.1, 3), flagMat);
    flag.rotation.z = -Math.PI / 2;
    flag.position.set(3.95, 3.45, 0);
    group.add(flag);

    // Colorful Backing Frame
    const frameMat = new THREE.MeshStandardMaterial({
      color: accent.hex,
      emissive: accent.hex,
      emissiveIntensity: 0.15,
      roughness: 0.35,
      metalness: 0.25,
    });
    const frame = new THREE.Mesh(new THREE.BoxGeometry(8.05, 4.95, 0.36), frameMat);
    frame.castShadow = highQuality;
    group.add(frame);

    // Bright High-Contrast Option Face (Raycaster Hit Surface)
    const initialTex = createBoardTexture(opt.displayLabel, opt.text, 'default');
    const faceMat = new THREE.MeshBasicMaterial({ map: initialTex });
    const hitMesh = new THREE.Mesh(new THREE.PlaneGeometry(7.55, 4.55), faceMat);
    hitMesh.position.z = 0.195;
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
        frameMat.color.setHex(0x16a34a);
        frameMat.emissive.setHex(0x22c55e);
        frameMat.emissiveIntensity = 0.75;
      } else if (next === 'wrong') {
        frameMat.color.setHex(0xdc2626);
        frameMat.emissive.setHex(0xef4444);
        frameMat.emissiveIntensity = 0.65;
      } else if (next === 'hovered') {
        frameMat.color.setHex(0x84cc16);
        frameMat.emissive.setHex(0xa3e635);
        frameMat.emissiveIntensity = 0.7;
      } else {
        frameMat.color.setHex(accent.hex);
        frameMat.emissive.setHex(accent.hex);
        frameMat.emissiveIntensity = 0.15;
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
