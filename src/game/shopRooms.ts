import * as THREE from 'three';
import type { HollowInfo, ShopKind, ShopSpec, ShopWorld } from './shopInteriors';

const F = 0.24;
const WT = F + 3.6;

type Solid = { halfW: number; halfD: number; top?: number };
type PF = (
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  sx: number,
  sy: number,
  sz: number,
  x: number,
  y: number,
  z: number,
  rx?: number,
  ry?: number,
  rz?: number,
  solid?: Solid,
) => void;

const matCache = new Map<string, THREE.MeshStandardMaterial>();
function m(
  w: ShopWorld,
  key: string,
  color: number,
  opts?: THREE.MeshStandardMaterialParameters,
): THREE.MeshStandardMaterial {
  let c = matCache.get(key);
  if (!c) {
    c = new THREE.MeshStandardMaterial({ color, roughness: 0.8, ...opts });
    c.userData.shared = true;
    matCache.set(key, c);
    w.sharedMats?.add(c);
  }
  return c;
}
const glass = (w: ShopWorld) =>
  m(w, 'roomGlass', 0xbfe3f5, { roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.22, depthWrite: false });
const glow = (w: ShopWorld, color: number, strength = 0.85) =>
  m(w, `roomGlow:${color}:${strength}`, color, { emissive: color, emissiveIntensity: strength, roughness: 0.45 });
const FLOORS: Record<string, [number, number]> = {
  arcade: [0x1b1b2b, 0x4c1d95],
  hardware: [0xd6d3cc, 0xc2712a],
  market: [0xf1e9d2, 0x6aa35a],
  books: [0xe8d9bf, 0x9a6a3f],
  barber: [0xf1f1ef, 0x2b2f36],
  vinyl: [0x2b2440, 0x7c3aed],
};
const hash01 = (n: number) => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};
const backRot = (h: HollowInfo) => (h.inward < 0 ? Math.PI : 0);

function addPart(w: ShopWorld, g: THREE.Group, geo: THREE.BufferGeometry, mat: THREE.Material, sx: number, sy: number, sz: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, solid?: Solid) {
  const mesh = new THREE.Mesh(geo, mat);
  mesh.scale.set(sx, sy, sz);
  mesh.position.set(x, y, z);
  mesh.rotation.set(rx, ry, rz);
  if (solid) mesh.userData.solid = solid;
  g.add(mesh);
}

function startRoom(w: ShopWorld, s: ShopSpec, h: HollowInfo, kind: string): { g: THREE.Group; P: PF } {
  const g = new THREE.Group();
  const P: PF = (geo, mat, sx, sy, sz, x, y, z, rx = 0, ry = 0, rz = 0, solid) =>
    addPart(w, g, geo, mat, sx, sy, sz, x, y, z, rx, ry, rz, solid);
  // Checker tiles cover the whole inner floor, flush to the walls (no bare slab border)
  const innerW = s.w - 2 * h.t;
  const innerD = s.d - 2 * h.t;
  const cols = Math.max(1, Math.round(innerW / 2.1));
  const rows = Math.max(1, Math.round(innerD / 2.1));
  const tw = innerW / cols;
  const td = innerD / rows;
  const [colA, colB] = FLOORS[kind] ?? [0xeee5d3, 0x9a7a55];
  const tA = m(w, `roomFloorA:${kind}:${colA}`, colA, { roughness: 0.58 });
  const tB = m(w, `roomFloorB:${kind}:${colB}`, colB, { roughness: 0.55 });
  for (let ix = 0; ix < cols; ix++) {
    for (let iz = 0; iz < rows; iz++) {
      P(w.boxGeo, (ix + iz) % 2 === 0 ? tA : tB, tw, 0.014, td, h.xL + h.t + (ix + 0.5) * tw, F, h.zFront + h.inward * (h.t + (iz + 0.5) * td));
    }
  }
  // Ceiling LED strips
  for (const z of [h.zMid - s.d * 0.26, h.zMid + s.d * 0.06, h.zMid + s.d * 0.3]) {
    P(w.boxGeo, glow(w, 0xfff7db, 0.75), s.w * 0.42, 0.07, 0.5, s.x - s.w * 0.18, WT - 0.045, z);
    P(w.boxGeo, glow(w, 0xfff7db, 0.75), s.w * 0.2, 0.07, 0.5, s.x + s.w * 0.24, WT - 0.045, z);
  }
  return { g, P };
}

function pendant(w: ShopWorld, P: PF, x: number, z: number, shade: THREE.Material) {
  const drop = 0.95;
  P(w.boxGeo, w.matPole, 0.035, drop, 0.035, x, WT - drop / 2, z);
  P(w.cylGeo, shade, 0.34, 0.2, 0.34, x, WT - drop - 0.08, z);
  P(w.sphereGeo, glow(w, 0xfff2c0, 0.8), 0.2, 0.2, 0.2, x, WT - drop - 0.2, z);
}

function register(w: ShopWorld, P: PF, x: number, y: number, z: number, dark: THREE.Material, screen: THREE.Material) {
  P(w.boxGeo, dark, 0.52, 0.34, 0.42, x, y + 0.17, z);
  P(w.boxGeo, dark, 0.44, 0.3, 0.06, x, y + 0.45, z - 0.08, -0.25);
  P(w.boxGeo, screen, 0.36, 0.22, 0.03, x, y + 0.43, z - 0.02, -0.25);
}

/** PIXEL ARCADE */
export function buildArcadeRoom(w: ShopWorld, s: ShopSpec, h: HollowInfo): THREE.Group {
  const { g, P } = startRoom(w, s, h, 'arcade');
  const { boxGeo, cylGeo, sphereGeo } = w;
  const bx = s.x;
  const bz = s.z;
  const zin = (off: number) => bz + h.inward * off;
  const faceZ = -h.inward;
  const backWallZ = h.zBack - h.inward * (h.t + 0.035);
  const sideLZ = h.xL + h.t + 0.03;
  const sideRZ = h.xR - h.t - 0.03;
  const backPanelZ = backWallZ - h.inward * 0.025;
  const leftPanelX = sideLZ + 0.025;
  const rightPanelX = sideRZ - 0.025;
  const dark = m(w, 'arcadeDark', 0x15131f, { roughness: 0.6 });
  const body = m(w, 'arcadeBody', 0x2a2438, { roughness: 0.6 });
  const panel = m(w, 'arcadePanel', 0x241a3a, { roughness: 0.8 });
  const purple = m(w, 'arcadePurple', 0x7c3aed, { roughness: 0.5 });
  const screenGlass = m(w, 'arcadeScreen', 0x0b1026, { roughness: 0.35 });
  const cyan = glow(w, 0x22d3ee, 0.9);
  const pink = glow(w, 0xf472b6, 0.9);
  const yellow = glow(w, 0xfde047, 0.85);
  const green = glow(w, 0x4ade80, 0.8);
  const red = m(w, 'arcadeRed', 0xef4444, { roughness: 0.5 });
  const blue = m(w, 'arcadeBlue', 0x3b82f6, { roughness: 0.5 });
  const metal = m(w, 'roomMetal', 0xc0c8d0, { roughness: 0.32, metalness: 0.6 });
  const cream = creamMat(w);
  const counterMat = m(w, 'arcadeCounter', 0x3b2a5a, { roughness: 0.7 });
  const glassPane = glass(w);

  // Dark wall panels + neon tubes so the arcade feels like its own room
  P(boxGeo, panel, s.w - 2 * h.t - 0.26, 3.38, 0.05, bx, F + 1.69, backWallZ);
  P(boxGeo, cyan, s.w * 0.48, 0.08, 0.06, bx - s.w * 0.16, 3.55, backPanelZ - h.inward * 0.015);
  P(boxGeo, pink, s.w * 0.28, 0.08, 0.06, bx + s.w * 0.24, 3.55, backPanelZ - h.inward * 0.015);
  P(boxGeo, panel, 0.05, 3.38, s.d - 2 * h.t - 0.1, sideLZ, F + 1.69, bz);
  P(boxGeo, pink, 0.06, 0.08, s.d * 0.5, sideLZ + 0.04, 3.55, bz);
  P(boxGeo, panel, 0.05, 3.38, s.d - 2 * h.t - 0.1, sideRZ, F + 1.69, bz);
  P(boxGeo, cyan, 0.06, 0.08, s.d * 0.5, sideRZ - 0.04, 3.55, bz);

  // Detailed upright cabinet mounted on a wall; local z=0 is the wall face, +z goes into the room
  const mountOnWall = (
    wallX: number,
    wallZ: number,
    faceX: number,
    faceZDir: number,
    col: THREE.Material,
    neon: THREE.Material,
    scr: THREE.Material,
    idx: number,
    halfD: number,
  ) => {
    const root = new THREE.Group();
    root.position.set(wallX + faceX * (0.36 - 0.006), F, wallZ + faceZDir * (0.36 - 0.006));
    root.rotation.y = Math.atan2(faceX, faceZDir);
    root.userData.solid = { halfW: 0.4, halfD, top: 2.2 };
    const cg = new THREE.Group();
    cg.position.z = -0.36;
    root.add(cg);
    g.add(root);
    const C = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      sx: number,
      sy: number,
      sz: number,
      x: number,
      y: number,
      z: number,
      rx = 0,
      ry = 0,
      rz = 0,
    ) => addPart(w, cg, geo, mat, sx, sy, sz, x, y, z, rx, ry, rz);
    // main body, kick plate, side art panels with lit emblems
    C(boxGeo, body, 0.74, 0.94, 0.72, 0, 0.47, 0.36);
    C(boxGeo, dark, 0.78, 0.08, 0.76, 0, 0.04, 0.365);
    for (const sd of [-1, 1]) {
      C(boxGeo, col, 0.024, 0.7, 0.56, sd * 0.372, 0.52, 0.36);
      C(cylGeo, neon, 0.03, 0.15, 0.15, sd * 0.394, 0.63, 0.42, 0, 0, Math.PI / 2);
    }
    // rear riser + sloping screen housing
    C(boxGeo, body, 0.74, 0.72, 0.26, 0, 1.28, 0.13);
    C(boxGeo, body, 0.74, 0.7, 0.26, 0, 1.286, 0.478, -0.349);
    // coin door with two lit slots
    C(boxGeo, dark, 0.22, 0.24, 0.04, 0.14, 0.36, 0.718);
    C(boxGeo, yellow, 0.025, 0.06, 0.012, 0.1, 0.4, 0.741);
    C(boxGeo, yellow, 0.025, 0.06, 0.012, 0.18, 0.4, 0.741);
    // marquee box with a lit title strip
    C(boxGeo, col, 0.76, 0.28, 0.18, 0, 1.7, 0.49);
    C(boxGeo, neon, 0.6, 0.16, 0.02, 0, 1.7, 0.588);
    // screen assembly: bezel, glass and a small pixel sprite resting on it
    const sg = new THREE.Group();
    sg.position.set(0, 1.33, 0.6);
    sg.rotation.x = -0.349;
    cg.add(sg);
    addPart(w, sg, boxGeo, dark, 0.66, 0.5, 0.03, 0, 0, -0.01);
    addPart(w, sg, boxGeo, screenGlass, 0.58, 0.42, 0.02, 0, 0, 0.008);
    const sprite = ['..#..', '.###.', '#####', '#.#.#'];
    const cell = 0.07;
    for (let r = 0; r < sprite.length; r++) {
      for (let c = 0; c < 5; c++) {
        if (sprite[r][c] !== '#') continue;
        addPart(w, sg, boxGeo, idx % 2 === 0 ? scr : yellow, 0.055, 0.055, 0.012, (c - 2) * cell, 0.03 + (1.5 - r) * cell, 0.025);
      }
    }
    addPart(w, sg, boxGeo, neon, 0.44, 0.022, 0.01, 0, -0.16, 0.024);
    // sloped control deck with resting joystick and buttons
    const dg = new THREE.Group();
    dg.position.set(0, 0.94, 0.8);
    dg.rotation.x = 0.22;
    cg.add(dg);
    addPart(w, dg, boxGeo, dark, 0.76, 0.09, 0.46, 0, 0, 0);
    addPart(w, dg, cylGeo, metal, 0.13, 0.03, 0.13, -0.2, 0.06, 0.02);
    addPart(w, dg, cylGeo, metal, 0.028, 0.15, 0.028, -0.2, 0.14, 0.02);
    addPart(w, dg, sphereGeo, red, 0.1, 0.1, 0.1, -0.2, 0.245, 0.02);
    const btnCols = [yellow, cyan, pink];
    for (let b = 0; b < 3; b++) {
      addPart(w, dg, cylGeo, btnCols[(b + idx) % 3], 0.078, 0.034, 0.078, 0.02 + b * 0.13, 0.062, 0.02);
    }
  };

  const cols: [THREE.Material, THREE.Material, THREE.Material][] = [
    [red, pink, cyan],
    [blue, cyan, yellow],
    [yellow, pink, green],
    [purple, cyan, pink],
  ];
  // Row of four cabinets on the back wall
  for (let i = 0; i < 4; i++) {
    const c = cols[i];
    mountOnWall(bx - 5.1 + i * 1.12, backPanelZ, 0, faceZ, c[0], c[1], c[2], i, 0.68);
  }
  // Three cabinets along the left wall
  for (let i = 0; i < 3; i++) {
    const c = cols[(i + 1) % 4];
    mountOnWall(leftPanelX, zin(-2.0 + i * 1.6), 1, 0, c[0], c[1], c[2], i + 4, 0.68);
  }

  // Pinball machine against the right wall (backbox on the wall, playfield toward the room)
  {
    const pinZ = zin(-2.6);
    const root = new THREE.Group();
    root.position.set(rightPanelX - 0.006 - 0.76, F, pinZ);
    root.rotation.y = -Math.PI / 2;
    root.userData.solid = { halfW: 0.42, halfD: 0.8, top: 2.2 };
    const pg = new THREE.Group();
    pg.position.z = -0.76;
    root.add(pg);
    g.add(root);
    const Q = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      sx: number,
      sy: number,
      sz: number,
      x: number,
      y: number,
      z: number,
      rx = 0,
      ry = 0,
      rz = 0,
    ) => addPart(w, pg, geo, mat, sx, sy, sz, x, y, z, rx, ry, rz);
    for (const lx of [-0.31, 0.31]) for (const lz of [0.36, 1.36]) Q(boxGeo, metal, 0.06, 0.62, 0.06, lx, 0.31, lz);
    Q(boxGeo, purple, 0.7, 0.26, 1.3, 0, 0.64, 0.84, 0.1);
    Q(boxGeo, glassPane, 0.62, 0.02, 1.24, 0, 0.779, 0.826, 0.1);
    const inserts: [number, number, THREE.Material][] = [
      [-0.13, 0.56, yellow],
      [0.14, 0.72, cyan],
      [-0.06, 0.98, pink],
    ];
    for (const [ix, iz, im] of inserts) {
      Q(boxGeo, im, 0.11, 0.008, 0.11, ix, 0.789 - 0.1003 * (iz - 0.825) + 0.004, iz, 0.1);
    }
    Q(boxGeo, dark, 0.72, 0.72, 0.26, 0, 1.16, 0.13);
    Q(boxGeo, cyan, 0.6, 0.5, 0.02, 0, 1.16, 0.267);
    Q(sphereGeo, pink, 0.3, 0.3, 0.03, 0, 1.12, 0.281);
    Q(boxGeo, yellow, 0.5, 0.06, 0.02, 0, 1.45, 0.268);
    for (const sd of [-1, 1]) Q(cylGeo, red, 0.03, 0.075, 0.075, sd * 0.36, 0.6, 1.16, 0, 0, Math.PI / 2);
    const cd = new THREE.Group();
    cd.position.set(0, 0.575, 1.487);
    cd.rotation.x = 0.1;
    pg.add(cd);
    addPart(w, cd, boxGeo, dark, 0.26, 0.16, 0.04, 0, 0, 0.005);
    addPart(w, cd, boxGeo, yellow, 0.025, 0.05, 0.012, -0.05, 0.005, 0.028);
    addPart(w, cd, boxGeo, yellow, 0.025, 0.05, 0.012, 0.05, 0.005, 0.028);
  }

  // Prize counter on the right wall with shelves of plush prizes above it
  const pcz = zin(2.3);
  P(boxGeo, counterMat, 1.15, 0.98, 2.6, rightPanelX - 0.545, F + 0.49, pcz, 0, 0, 0, { halfW: 0.64, halfD: 1.38, top: 3 });
  P(boxGeo, cream, 1.2, 0.08, 2.72, rightPanelX - 0.565, F + 1.02, pcz);
  register(w, P, rightPanelX - 0.575, F + 1.06, pcz - 0.85, dark, cyan);
  const toys = [red, yellow, cyan, pink, green];
  for (let i = 0; i < 5; i++) {
    P(sphereGeo, toys[i], 0.3, 0.28, 0.3, rightPanelX - 0.575, F + 1.2, pcz + 0.02 + i * 0.28);
  }
  for (const shy of [F + 1.74, F + 2.24]) {
    P(boxGeo, body, 0.3, 0.05, 2.2, rightPanelX - 0.14, shy, pcz);
    for (let i = 0; i < 5; i++) {
      const zz = pcz - 0.84 + i * 0.42;
      if (i % 2 === 0) {
        P(sphereGeo, toys[(i + 2) % 5], 0.22, 0.22, 0.22, rightPanelX - 0.155, shy + 0.135, zz);
      } else {
        P(boxGeo, i === 1 ? purple : blue, 0.18, 0.2, 0.2, rightPanelX - 0.155, shy + 0.125, zz);
      }
    }
  }

  // Pixel invader neon on the back wall above the cabinet row
  const invader = ['..#..', '.###.', '#####', '#.#.#'];
  const invCell = 0.14;
  const invX = bx + 2.7;
  for (let r = 0; r < invader.length; r++) {
    for (let c = 0; c < 5; c++) {
      if (invader[r][c] !== '#') continue;
      P(boxGeo, r % 2 === 0 ? cyan : pink, 0.125, 0.125, 0.028, invX + (c - 2) * invCell, F + 2.6 + (1.5 - r) * invCell, backPanelZ - h.inward * 0.008);
    }
  }

  // Claw machine near the front window: base, tray liner, stacked balls, glass case and lit canopy
  const clawX = bx - 0.2;
  const clawZ = zin(-s.d / 2 + 1.35);
  const cW = 1.16;
  const cD = 0.92;
  const baseTop = F + 0.86;
  const linerTop = baseTop + 0.05;
  P(boxGeo, pink, cW, 0.86, cD, clawX, F + 0.43, clawZ, 0, 0, 0, { halfW: 0.66, halfD: 0.54, top: 3 });
  P(boxGeo, dark, cW + 0.04, 0.1, cD + 0.04, clawX, F + 0.05, clawZ);
  P(boxGeo, cream, cW + 0.06, 0.07, cD + 0.06, clawX, baseTop - 0.01, clawZ);
  P(boxGeo, m(w, 'arcadeClawLiner', 0x3b2a5a, { roughness: 0.85 }), 1.02, 0.05, 0.78, clawX, baseTop + 0.025, clawZ);
  // decals on the street-facing sides of the base
  P(boxGeo, cyan, 0.46, 0.34, 0.02, clawX, F + 0.48, clawZ - cD / 2 - 0.006);
  P(boxGeo, yellow, 0.02, 0.34, 0.46, clawX - cW / 2 - 0.006, F + 0.48, clawZ);
  P(boxGeo, cyan, 0.16, 0.16, 0.02, clawX + 0.25, F + 0.42, clawZ + cD / 2 + 0.006, 0, 0, Math.PI / 4);
  P(boxGeo, yellow, 0.11, 0.11, 0.02, clawX - 0.25, F + 0.42, clawZ + cD / 2 + 0.006, 0, 0, Math.PI / 4);
  // glass panes, corner posts, top rails and canopy
  const gH = 1.09;
  const gY = baseTop + gH / 2;
  const gTop = baseTop + gH;
  P(boxGeo, glassPane, 0.025, gH, 0.86, clawX + 0.55, gY, clawZ);
  P(boxGeo, glassPane, 0.025, gH, 0.86, clawX - 0.55, gY, clawZ);
  P(boxGeo, glassPane, 1.1, gH, 0.025, clawX, gY, clawZ + 0.43);
  P(boxGeo, glassPane, 1.1, gH, 0.025, clawX, gY, clawZ - 0.43);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) P(boxGeo, metal, 0.06, gH, 0.06, clawX + sx * 0.555, gY, clawZ + sz * 0.435);
  for (const sz of [-1, 1]) P(boxGeo, metal, 1.17, 0.07, 0.07, clawX, gTop + 0.035, clawZ + sz * 0.435);
  for (const sx of [-1, 1]) P(boxGeo, metal, 0.07, 0.07, 0.93, clawX + sx * 0.555, gTop + 0.035, clawZ);
  P(boxGeo, cyan, 1.2, 0.34, 0.96, clawX, gTop + 0.24, clawZ);
  // balls: three on the tray liner, two resting in the gaps between them
  const bR = 0.11;
  const bSize = bR * 2;
  const bX = clawX - 0.1;
  const bGap = 0.225;
  const bY1 = linerTop + bR;
  const bY2 = linerTop + bR + Math.sqrt(bSize * bSize - (bGap / 2) * (bGap / 2));
  for (let i = 0; i < 3; i++) {
    P(sphereGeo, toys[(i + 1) % 5], bSize, bSize, bSize, bX, bY1, clawZ + (i - 1) * bGap);
  }
  for (let i = 0; i < 2; i++) {
    P(sphereGeo, toys[i === 0 ? 3 : 4], bSize, bSize, bSize, bX, bY2, clawZ + (i - 0.5) * bGap);
  }
  // claw: motor hub under the canopy, rod, hub and three open prongs
  const hx = clawX + 0.27;
  const hubY = gTop + 0.07 - 0.515;
  P(cylGeo, metal, 0.16, 0.06, 0.16, hx, gTop + 0.07 - 0.03, clawZ);
  P(cylGeo, metal, 0.035, 0.46, 0.035, hx, gTop + 0.07 - 0.285, clawZ);
  P(boxGeo, body, 0.16, 0.08, 0.16, hx, hubY, clawZ);
  const tilt = 0.5;
  for (let k = 0; k < 3; k++) {
    const a = (k * Math.PI * 2) / 3 + Math.PI / 6;
    const rr = 0.045 + 0.16 * Math.sin(tilt);
    P(boxGeo, metal, 0.04, 0.32, 0.045, hx + Math.cos(a) * rr, hubY - 0.025 - 0.16 * Math.cos(tilt), clawZ + Math.sin(a) * rr, -tilt * Math.sin(a), 0, tilt * Math.cos(a));
  }
  // control console on the +x face: shelf, joystick, buttons, coin plate and prize chute
  const conX = clawX + cW / 2 + 0.11;
  P(boxGeo, dark, 0.24, 0.06, 0.62, conX, F + 0.8, clawZ + 0.05);
  P(cylGeo, metal, 0.13, 0.03, 0.13, conX + 0.01, F + 0.845, clawZ + 0.2);
  P(cylGeo, metal, 0.028, 0.15, 0.028, conX + 0.01, F + 0.935, clawZ + 0.2);
  P(sphereGeo, red, 0.1, 0.1, 0.1, conX + 0.01, F + 1.035, clawZ + 0.2);
  P(cylGeo, yellow, 0.08, 0.035, 0.08, conX + 0.01, F + 0.8475, clawZ + 0.02);
  P(cylGeo, cyan, 0.08, 0.035, 0.08, conX + 0.01, F + 0.8475, clawZ - 0.12);
  P(boxGeo, metal, 0.04, 0.2, 0.24, clawX + cW / 2 + 0.008, F + 0.52, clawZ + 0.22);
  P(boxGeo, yellow, 0.012, 0.05, 0.025, clawX + cW / 2 + 0.032, F + 0.55, clawZ + 0.17);
  P(boxGeo, yellow, 0.012, 0.05, 0.025, clawX + cW / 2 + 0.032, F + 0.55, clawZ + 0.27);
  P(boxGeo, dark, 0.04, 0.26, 0.34, clawX + cW / 2 + 0.008, F + 0.36, clawZ - 0.2);
  P(boxGeo, metal, 0.02, 0.03, 0.16, clawX + cW / 2 + 0.038, F + 0.44, clawZ - 0.2);

  pendant(w, P, bx - 2.8, backPanelZ - 1.0, dark);
  pendant(w, P, bx - 2.8, zin(1.0), dark);
  pendant(w, P, clawX + 2.0, zin(-1.4), pink);
  return g;
}

/** ACE HARDWARE */
export function buildHardwareRoom(w: ShopWorld, s: ShopSpec, h: HollowInfo): THREE.Group {
  const { g, P } = startRoom(w, s, h, 'hardware');
  const { boxGeo, cylGeo, sphereGeo } = w;
  const bx = s.x;
  const bz = s.z;
  const zin = (off: number) => bz + h.inward * off;
  const backZ = h.zBack - h.inward * (h.t + 0.42);
  const wood = m(w, 'hardwareWood', 0xb07a3c, { roughness: 0.8 });
  const woodDark = m(w, 'hardwareWoodDark', 0x6b4226, { roughness: 0.82 });
  const steel = m(w, 'hardwareSteel', 0xb8c2cc, { roughness: 0.3, metalness: 0.65 });
  const dark = m(w, 'hardwareDark', 0x1f2937, { roughness: 0.55 });
  const cream = creamMat(w);
  const red = m(w, 'hardwareRed', 0xdc2626, { roughness: 0.55 });
  const blue = m(w, 'hardwareBlue', 0x2563eb, { roughness: 0.55 });
  const yellow = m(w, 'hardwareYellow', 0xfacc15, { roughness: 0.55 });
  const green = m(w, 'hardwareGreen', 0x16a34a, { roughness: 0.55 });
  const orange = m(w, 'hardwareOrange', 0xea580c, { roughness: 0.55 });
  const white = m(w, 'hardwareWhite', 0xf1f5f9, { roughness: 0.6 });
  const screen = glow(w, 0x7dd3fc, 0.6);
  const paintCols = [red, blue, yellow, green, orange, white];

  // Checkout counter at the back-left
  const cX = bx - 4.1;
  const cZ = zin(2.85);
  P(boxGeo, woodDark, 4.6, 0.92, 0.95, cX, F + 0.46, cZ, 0, 0, 0, { halfW: 2.35, halfD: 0.55 });
  P(boxGeo, cream, 4.8, 0.09, 1.05, cX, F + 0.96, cZ);
  register(w, P, cX + 1.2, F + 1.02, cZ - 0.1, dark, screen);
  for (let i = 0; i < 3; i++) {
    P(cylGeo, paintCols[i], 0.26, 0.28, 0.26, cX - 1.4 + i * 0.42, F + 1.15, cZ + 0.15);
    P(cylGeo, steel, 0.27, 0.04, 0.27, cX - 1.4 + i * 0.42, F + 1.31, cZ + 0.15);
  }
  // Back wall shelving with paint cans and boxes
  const bsX = bx - 4.1;
  const bsW = 5.0;
  P(boxGeo, woodDark, bsW, 0.3, 0.5, bsX, F + 0.15, backZ, 0, 0, 0, { halfW: bsW / 2, halfD: 0.3, top: 3 });
  P(boxGeo, woodDark, bsW, 2.4, 0.06, bsX, F + 1.2, backZ + h.inward * 0.22);
  for (const side of [-1, 1]) {
    P(boxGeo, woodDark, 0.1, 2.45, 0.5, bsX + side * (bsW / 2 - 0.05), F + 1.225, backZ);
  }
  P(boxGeo, woodDark, bsW, 0.1, 0.5, bsX, F + 2.4, backZ);
  for (let si = 0; si < 4; si++) {
    const sy = F + 0.55 + si * 0.56;
    P(boxGeo, wood, bsW - 0.16, 0.06, 0.48, bsX, sy, backZ - h.inward * 0.03);
    if (si < 3) {
      for (let k = 0; k < 5; k++) {
        const px = bsX - bsW / 2 + 0.5 + k * 1.0;
        const pm = paintCols[(k + si) % paintCols.length];
        P(cylGeo, pm, 0.3, 0.3, 0.3, px, sy + 0.19, backZ - h.inward * 0.02);
        P(cylGeo, steel, 0.31, 0.04, 0.31, px, sy + 0.35, backZ - h.inward * 0.02);
      }
    } else {
      for (let k = 0; k < 4; k++) {
        const px = bsX - bsW / 2 + 0.65 + k * 1.2;
        P(boxGeo, k % 2 === 0 ? orange : blue, 0.7, 0.34, 0.3, px, sy + 0.2, backZ);
        P(boxGeo, cream, 0.42, 0.1, 0.02, px, sy + 0.2, backZ - h.inward * 0.16);
      }
    }
  }
  // Left wall shelving with tools and boxes
  const lsX = h.xL + h.t + 0.36;
  const lsZ = zin(-0.2);
  P(boxGeo, woodDark, 0.62, 0.28, 5.4, lsX + 0.02, F + 0.14, lsZ, 0, 0, 0, { halfW: 0.38, halfD: 2.75, top: 3 });
  P(boxGeo, woodDark, 0.06, 2.2, 5.4, lsX - 0.27, F + 1.1, lsZ);
  for (const ez of [-2.65, 2.65]) P(boxGeo, woodDark, 0.6, 2.2, 0.1, lsX + 0.02, F + 1.1, lsZ + ez);
  for (let si = 0; si < 4; si++) {
    const sy = F + 0.5 + si * 0.55;
    P(boxGeo, wood, 0.56, 0.06, 5.2, lsX + 0.04, sy, lsZ);
    for (let k = 0; k < 6; k++) {
      const zz = lsZ - 2.2 + k * 0.88;
      if (si === 0) {
        P(boxGeo, paintCols[k % paintCols.length], 0.36, 0.34, 0.5, lsX + 0.16, sy + 0.2, zz);
        P(boxGeo, cream, 0.02, 0.12, 0.3, lsX + 0.35, sy + 0.2, zz);
      } else if (si === 1) {
        P(boxGeo, red, 0.32, 0.18, 0.55, lsX + 0.12, sy + 0.13, zz);
        P(boxGeo, dark, 0.14, 0.08, 0.4, lsX + 0.12, sy + 0.26, zz);
        P(boxGeo, steel, 0.07, 0.06, 0.46, lsX + 0.12, sy + 0.31, zz);
      } else {
        P(boxGeo, (k + si) % 2 === 0 ? wood : woodDark, 0.34, 0.26, 0.44, lsX + 0.12, sy + 0.17, zz, 0, 0.12 * (k - 2));
      }
    }
  }
  // Right wall lumber rack
  const rx = h.xR - h.t - 0.44;
  const rz = zin(1.0);
  P(boxGeo, woodDark, 0.16, 2.35, 0.16, rx, F + 1.18, rz - 2.1);
  P(boxGeo, woodDark, 0.16, 2.35, 0.16, rx, F + 1.18, rz + 2.1);
  for (const sy of [F + 0.35, F + 1.1, F + 1.85]) {
    P(boxGeo, woodDark, 0.5, 0.1, 4.3, rx, sy, rz);
    for (let k = 0; k < 4; k++) {
      P(boxGeo, k % 2 === 0 ? wood : m(w, 'hardwarePlank', 0xd9a05b, { roughness: 0.85 }), 0.42, 0.07, 3.9, rx, sy + 0.1 + k * 0.075, rz + (k % 2) * 0.12);
    }
  }
  // Front workbench display near the window
  const wbX = bx - 2.6;
  const wbZ = zin(-s.d / 2 + 1.2);
  P(boxGeo, wood, 3.5, 0.14, 0.95, wbX, F + 0.86, wbZ);
  P(boxGeo, woodDark, 3.4, 0.78, 0.85, wbX, F + 0.41, wbZ, 0, 0, 0, { halfW: 1.78, halfD: 0.55 });
  // Vise, toolbox and paint cans on the bench
  P(boxGeo, steel, 0.34, 0.26, 0.32, wbX - 1.15, F + 1.06, wbZ);
  P(boxGeo, steel, 0.5, 0.08, 0.1, wbX - 1.15, F + 1.14, wbZ + 0.16);
  P(cylGeo, steel, 0.05, 0.34, 0.05, wbX - 1.15, F + 1.0, wbZ + 0.28, 0, 0, Math.PI / 2);
  P(boxGeo, red, 0.75, 0.32, 0.4, wbX - 0.25, F + 1.09, wbZ);
  P(boxGeo, dark, 0.6, 0.05, 0.06, wbX - 0.25, F + 1.27, wbZ);
  P(boxGeo, dark, 0.1, 0.08, 0.12, wbX - 0.25, F + 1.3, wbZ);
  for (let i = 0; i < 2; i++) {
    P(cylGeo, paintCols[i], 0.28, 0.3, 0.28, wbX + 0.8 + i * 0.42, F + 1.08, wbZ + 0.1);
    P(cylGeo, steel, 0.29, 0.04, 0.29, wbX + 0.8 + i * 0.42, F + 1.25, wbZ + 0.1);
  }
  // Pegboard with hanging tools on the back wall (right of shelves)
  const pegX = bx + 4.2;
  const pegZ = backZ + 0.05;
  P(boxGeo, m(w, 'hardwarePeg', 0xcaa37a, { roughness: 0.9 }), 3.0, 1.5, 0.06, pegX, 2.5, pegZ);
  for (let i = 0; i < 4; i++) {
    const px = pegX - 1.05 + i * 0.7;
    P(boxGeo, woodDark, 0.07, 0.5, 0.06, px, 2.68, pegZ - h.inward * 0.06);
    P(boxGeo, steel, 0.3, 0.11, 0.08, px, 2.95, pegZ - h.inward * 0.06);
    if (i % 2 === 0) P(boxGeo, red, 0.18, 0.6, 0.07, px + 0.28, 2.45, pegZ - h.inward * 0.06, 0, 0, 0.06);
  }
  P(boxGeo, wood, 3.0, 0.5, 0.4, pegX, F + 0.25, pegZ - h.inward * 0.25, 0, 0, 0, { halfW: 1.5, halfD: 0.28, top: 1 });
  for (let i = 0; i < 4; i++) {
    P(cylGeo, paintCols[(i + 2) % 6], 0.3, 0.32, 0.3, pegX - 1.05 + i * 0.7, F + 0.67, pegZ - h.inward * 0.25);
  }
  pendant(w, P, cX, cZ, dark);
  pendant(w, P, wbX, wbZ, dark);
  pendant(w, P, pegX, zin(3.0), dark);
  return g;
}

/** FRESH MARKET */
export function buildMarketRoom(w: ShopWorld, s: ShopSpec, h: HollowInfo): THREE.Group {
  const { g, P } = startRoom(w, s, h, 'market');
  const { boxGeo, cylGeo, sphereGeo } = w;
  const bx = s.x;
  const bz = s.z;
  const zin = (off: number) => bz + h.inward * off;
  const backZ = h.zBack - h.inward * (h.t + 0.4);
  const wood = m(w, 'marketWood', 0xb07a3c, { roughness: 0.8 });
  const woodDark = m(w, 'marketWoodDark', 0x6b4226, { roughness: 0.82 });
  const green = m(w, 'marketGreen', 0x16a34a, { roughness: 0.6 });
  const dark = m(w, 'marketDark', 0x1f2937, { roughness: 0.55 });
  const steel = m(w, 'marketSteel', 0xc0c8d0, { roughness: 0.32, metalness: 0.6 });
  const cream = creamMat(w);
  const screen = glow(w, 0x7dd3fc, 0.6);
  const crate = m(w, 'marketCrate', 0x9a6a3f, { roughness: 0.88 });
  const red = m(w, 'marketRed', 0xdc2626, { roughness: 0.55 });
  const orange = m(w, 'marketOrange', 0xf97316, { roughness: 0.55 });
  const yellow = m(w, 'marketYellow', 0xfacc15, { roughness: 0.55 });
  const leaf = m(w, 'marketLeaf', 0x4f9a52, { roughness: 0.85 });
  const lettuce = m(w, 'marketLettuce', 0x86c95a, { roughness: 0.85 });
  const white = m(w, 'marketWhite', 0xf8fafc, { roughness: 0.6 });

  // Produce stand near the front window: two wooden tiers with crates of fruit and veg
  const psX = bx - 2.5;
  const psZ = zin(-s.d / 2 + 1.45);
  P(boxGeo, woodDark, 5.8, 0.5, 1.5, psX, F + 0.25, psZ, 0, 0, 0, { halfW: 2.95, halfD: 0.82 });
  P(boxGeo, wood, 5.9, 0.08, 1.6, psX, F + 0.54, psZ);
  P(boxGeo, woodDark, 5.8, 0.36, 0.9, psX, F + 0.76, psZ - h.inward * 0.3);
  P(boxGeo, wood, 5.9, 0.07, 1.0, psX, F + 0.98, psZ - h.inward * 0.3);
  const fruit = [red, green, orange, yellow, red, lettuce];
  const addCrate = (cx: number, cy: number, cz: number, crateMat: THREE.Material, fOff: number) => {
    P(boxGeo, crateMat, 1.25, 0.22, 0.72, cx, cy + 0.11, cz);
    P(boxGeo, woodDark, 1.3, 0.05, 0.08, cx, cy + 0.22, cz - 0.34);
    P(boxGeo, woodDark, 1.3, 0.05, 0.08, cx, cy + 0.22, cz + 0.34);
    for (let i = 0; i < 6; i++) {
      const fx = cx - 0.46 + (i % 3) * 0.46;
      const fz = cz - 0.17 + Math.floor(i / 3) * 0.34;
      const fy = cy + 0.3 + (i % 3 === 1 ? 0.05 : 0);
      P(sphereGeo, fruit[(i + fOff) % fruit.length], 0.3, 0.28, 0.3, fx, fy, fz);
    }
  };
  for (let i = 0; i < 4; i++) {
    const cx = psX - 2.15 + i * 1.43;
    addCrate(cx, F + 0.58, psZ + h.inward * 0.28, i % 2 === 0 ? crate : wood, i);
    addCrate(cx, F + 1.0, psZ - h.inward * 0.28, i % 2 === 0 ? wood : crate, i + 2);
  }
  // Front window flower bucket and pumpkin display near the door side
  const flZ = zin(-s.d / 2 + 1.0);
  const flX = bx - 6.1;
  P(cylGeo, woodDark, 0.55, 0.45, 0.55, flX, F + 0.225, flZ);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    P(cylGeo, leaf, 0.05, 0.45, 0.05, flX + Math.cos(a) * 0.12, F + 0.55, flZ + Math.sin(a) * 0.12);
    P(sphereGeo, [red, yellow, m(w, 'marketPink', 0xf472b6, { roughness: 0.6 }), white][i % 4], 0.2, 0.18, 0.2, flX + Math.cos(a) * 0.18, F + 0.8, flZ + Math.sin(a) * 0.18);
  }

  // Checkout counter at back-left with conveyor belt
  const cX = bx - 3.8;
  const cZ = zin(2.85);
  P(boxGeo, woodDark, 4.7, 0.9, 0.95, cX, F + 0.45, cZ, 0, 0, 0, { halfW: 2.4, halfD: 0.55 });
  P(boxGeo, cream, 4.9, 0.09, 1.05, cX, F + 0.945, cZ);
  P(boxGeo, dark, 2.3, 0.06, 0.62, cX - 1.05, F + 1.01, cZ);
  for (let i = 0; i < 6; i++) P(boxGeo, steel, 0.06, 0.035, 0.6, cX - 2.05 + i * 0.4, F + 1.05, cZ);
  register(w, P, cX + 1.45, F + 1.0, cZ - 0.12, dark, screen);
  P(boxGeo, dark, 0.22, 0.1, 0.32, cX + 0.6, F + 1.05, cZ + 0.2, 0, 0, 0.1);
  P(boxGeo, green, 0.34, 0.3, 0.2, cX + 2.05, F + 1.14, cZ + 0.18);
  P(boxGeo, yellow, 0.3, 0.14, 0.42, cX - 2.0, F + 1.07, cZ - 0.05, 0, 0.3);
  P(boxGeo, red, 0.26, 0.12, 0.38, cX - 2.05, F + 1.2, cZ + 0.05, 0, -0.2);

  // Back wall shelf behind the counter with jars and boxes
  const bsX = bx - 3.8;
  for (const y of [F + 1.75, F + 2.3]) {
    P(boxGeo, wood, 4.9, 0.07, 0.4, bsX, y, backZ);
    for (let k = 0; k < 6; k++) {
      const px = bsX - 2.05 + k * 0.82;
      if (k % 2 === 0) {
        P(cylGeo, [red, green, orange, yellow][k % 4], 0.24, 0.3, 0.24, px, y + 0.19, backZ);
        P(cylGeo, steel, 0.25, 0.04, 0.25, px, y + 0.36, backZ);
      } else {
        P(boxGeo, [yellow, red, green, m(w, 'marketBlue', 0x3b82f6, { roughness: 0.55 })][k % 4], 0.36, 0.4, 0.26, px, y + 0.23, backZ);
        P(boxGeo, cream, 0.24, 0.12, 0.02, px, y + 0.25, backZ - h.inward * 0.14);
      }
    }
  }

  // Left wall grocery shelves filled with cans, boxes and bottles
  const lsX = h.xL + h.t + 0.36;
  const lsZ = zin(-0.2);
  P(boxGeo, woodDark, 0.64, 0.28, 5.6, lsX + 0.02, F + 0.14, lsZ, 0, 0, 0, { halfW: 0.38, halfD: 2.85, top: 3 });
  P(boxGeo, woodDark, 0.06, 2.2, 5.6, lsX - 0.27, F + 1.1, lsZ);
  for (const ez of [-2.75, 2.75]) P(boxGeo, woodDark, 0.6, 2.2, 0.1, lsX + 0.02, F + 1.1, lsZ + ez);
  P(boxGeo, woodDark, 0.6, 0.08, 5.6, lsX + 0.02, F + 2.16, lsZ);
  const prodCols = [
    m(w, 'marketProd1', 0xef4444, { roughness: 0.5 }),
    m(w, 'marketProd2', 0xf59e0b, { roughness: 0.5 }),
    m(w, 'marketProd3', 0x3b82f6, { roughness: 0.5 }),
    m(w, 'marketProd4', 0x22c55e, { roughness: 0.5 }),
    m(w, 'marketProd5', 0xa855f7, { roughness: 0.5 }),
    m(w, 'marketProd6', 0xfde047, { roughness: 0.5 }),
  ];
  for (let si = 0; si < 4; si++) {
    const sy = F + 0.48 + si * 0.55;
    P(boxGeo, wood, 0.56, 0.06, 5.4, lsX + 0.04, sy, lsZ);
    for (let k = 0; k < 8; k++) {
      const zz = lsZ - 2.35 + k * 0.67;
      const pm = prodCols[(k * 3 + si * 2) % prodCols.length];
      if (si === 0 || si === 2) {
        P(boxGeo, pm, 0.34, 0.42, 0.42, lsX + 0.14, sy + 0.24, zz);
        P(boxGeo, cream, 0.02, 0.16, 0.32, lsX + 0.32, sy + 0.26, zz);
      } else if (si === 1) {
        P(cylGeo, pm, 0.26, 0.3, 0.26, lsX + 0.14, sy + 0.19, zz);
        P(cylGeo, steel, 0.27, 0.035, 0.27, lsX + 0.14, sy + 0.35, zz);
      } else {
        P(cylGeo, pm, 0.2, 0.4, 0.2, lsX + 0.14, sy + 0.24, zz);
        P(cylGeo, dark, 0.1, 0.08, 0.1, lsX + 0.14, sy + 0.47, zz);
        P(boxGeo, cream, 0.22, 0.14, 0.02, lsX + 0.26, sy + 0.22, zz);
      }
    }
  }

  // Right wall drinks cooler with glass doors
  const coolX = h.xR - h.t - 0.55;
  const coolZ = zin(0.5);
  // Open-front glass cooler shell (room side is -x)
  P(boxGeo, steel, 1.05, 0.24, 4.6, coolX, F + 0.12, coolZ, 0, 0, 0, { halfW: 0.56, halfD: 2.32, top: 3 });
  P(boxGeo, steel, 1.05, 0.14, 4.6, coolX, F + 2.5, coolZ);
  for (const ez of [-2.25, 2.25]) P(boxGeo, steel, 1.05, 2.55, 0.1, coolX, F + 1.275, coolZ + ez);
  P(boxGeo, dark, 0.06, 2.3, 4.4, coolX + 0.48, F + 1.3, coolZ);
  P(boxGeo, glass(w), 0.04, 2.2, 4.3, coolX - 0.53, F + 1.28, coolZ);
  for (const mz of [coolZ, coolZ - 1.45, coolZ + 1.45]) {
    P(boxGeo, steel, 0.07, 2.28, 0.08, coolX - 0.54, F + 1.28, mz);
  }
  for (let si = 0; si < 4; si++) {
    const sy = F + 0.45 + si * 0.5;
    P(boxGeo, steel, 0.72, 0.05, 4.2, coolX - 0.05, sy, coolZ);
    for (let k = 0; k < 10; k++) {
      const zz = coolZ - 1.95 + k * 0.43;
      const pm = prodCols[(k + si) % prodCols.length];
      P(cylGeo, pm, 0.2, 0.36, 0.2, coolX - 0.05, sy + 0.2, zz);
      P(cylGeo, steel, 0.12, 0.05, 0.12, coolX - 0.05, sy + 0.4, zz);
    }
  }
  // Cooler door handles
  for (const dz of [-1.1, 1.1]) P(boxGeo, steel, 0.06, 0.5, 0.08, coolX - 0.58, F + 1.25, coolZ + dz);

  pendant(w, P, cX, cZ, dark);
  pendant(w, P, psX, psZ, dark);
  pendant(w, P, bx - 1.8, zin(0.8), dark);
  return g;
}

function creamMat(w: ShopWorld) {
  return m(w, 'roomCream', 0xfff6e5, { roughness: 0.72 });
}

/** CHAPTER BOOKS */
export function buildBooksRoom(w: ShopWorld, s: ShopSpec, h: HollowInfo): THREE.Group {
  const { g, P } = startRoom(w, s, h, 'books');
  const { boxGeo, cylGeo, sphereGeo } = w;
  const bx = s.x;
  const bz = s.z;
  const zin = (off: number) => bz + h.inward * off;
  const backZ = h.zBack - h.inward * (h.t + 0.36);
  const wood = m(w, 'booksWood', 0x8a5a2b, { roughness: 0.8 });
  const woodDark = m(w, 'booksWoodDark', 0x4e3320, { roughness: 0.82 });
  const cream = creamMat(w);
  const dark = m(w, 'booksDark', 0x1f2937, { roughness: 0.55 });
  const green = m(w, 'booksGreen', 0x1f6b4a, { roughness: 0.7 });
  const paper = m(w, 'booksPaper', 0xf7f1e3, { roughness: 0.9 });
  const bookCols = [
    m(w, 'bookRed', 0xb23a48, { roughness: 0.65 }),
    m(w, 'bookBlue', 0x2f5d9e, { roughness: 0.65 }),
    m(w, 'bookGreen', 0x3f7d5a, { roughness: 0.65 }),
    m(w, 'bookGold', 0xd9a441, { roughness: 0.65 }),
    m(w, 'bookPurple', 0x6d4c8f, { roughness: 0.65 }),
    m(w, 'bookTeal', 0x2f7f86, { roughness: 0.65 }),
    m(w, 'bookCream', 0xe9dcc4, { roughness: 0.7 }),
    m(w, 'bookBrown', 0x7a4a2a, { roughness: 0.7 }),
  ];
  // Build a bookshelf filled with varied books
  // roomX/roomZ point from the shelf toward the room interior (the wall side is opposite)
  const addShelf = (cx: number, cz: number, width: number, depth: number, alongX: boolean, rows: number, seed: number, roomX: number, roomZ: number) => {
    const sxDim = alongX ? width : depth;
    const szDim = alongX ? depth : width;
    const topY = F + 0.22 + rows * 0.52 + 0.1;
    P(boxGeo, woodDark, sxDim, 0.24, szDim, cx, F + 0.12, cz, 0, 0, 0, { halfW: sxDim / 2 + 0.02, halfD: szDim / 2 + 0.02, top: 3 });
    // Back panel on the wall side + end frames
    const panX = cx - roomX * (depth / 2 - 0.04);
    const panZ = cz - roomZ * (depth / 2 - 0.04);
    P(boxGeo, wood, alongX ? width : 0.05, topY - F - 0.06, alongX ? 0.05 : width, panX, F + (topY - F) / 2, panZ);
    for (const side of [-1, 1]) {
      P(boxGeo, woodDark, alongX ? 0.1 : depth, topY - F, alongX ? depth : 0.1, cx + (alongX ? side * (width / 2 - 0.05) : 0), F + (topY - F) / 2, cz + (alongX ? 0 : side * (width / 2 - 0.05)));
    }
    for (let r = 0; r < rows; r++) {
      const shelfY = F + 0.22 + r * 0.52;
      P(boxGeo, wood, alongX ? width - 0.14 : depth, 0.055, alongX ? depth : width - 0.14, cx, shelfY, cz);
      const top = shelfY + 0.03;
      let pos = -width / 2 + 0.22;
      let k = 0;
      while (pos < width / 2 - 0.24) {
        const hv = hash01(seed * 31 + r * 17 + k * 7);
        const bw = 0.07 + hv * 0.055;
        const bh = 0.26 + hash01(seed * 13 + r * 5 + k * 3) * 0.16;
        const bc = bookCols[Math.floor(hash01(seed + r * 9 + k * 11) * bookCols.length)];
        const bx2 = alongX ? cx + pos : cx + roomX * 0.04;
        const bz2 = alongX ? cz + roomZ * 0.04 : cz + pos;
        P(boxGeo, bc, alongX ? bw : 0.34, bh, alongX ? 0.34 : bw, bx2, top + bh / 2, bz2);
        pos += bw + 0.022;
        k++;
      }
      // Occasional small horizontal stack
      if (hash01(seed * 5 + r * 3) > 0.6) {
        const stX = alongX ? cx + width * 0.28 : cx + roomX * 0.05;
        const stZ = alongX ? cz + roomZ * 0.05 : cz + width * 0.28;
        P(boxGeo, bookCols[(r + seed) % bookCols.length], alongX ? 0.34 : 0.32, 0.055, alongX ? 0.32 : 0.34, stX, top + 0.03, stZ);
        P(boxGeo, bookCols[(r + seed + 3) % bookCols.length], alongX ? 0.3 : 0.27, 0.055, alongX ? 0.27 : 0.3, stX + roomX * 0.03, top + 0.085, stZ + roomZ * 0.03);
      }
    }
  };
  // Back wall, left wall and right wall shelves
  addShelf(bx - 2.8, backZ, 6.4, 0.55, true, 4, 3, 0, -h.inward);
  addShelf(h.xL + h.t + 0.35, zin(-0.7), 5.2, 0.55, false, 4, 7, 1, 0);
  addShelf(h.xR - h.t - 0.35, zin(0.5), 4.6, 0.55, false, 4, 11, -1, 0);
  // Center reading table with open books, lamp and stacked books
  const tX = bx - 2.4;
  const tZ = zin(-0.8);
  P(boxGeo, wood, 2.3, 0.1, 0.9, tX, F + 0.72, tZ);
  P(boxGeo, wood, 2.1, 0.065, 0.7, tX, F + 0.64, tZ);
  for (const dx of [-0.95, 0.95]) for (const dz of [-0.33, 0.33]) P(boxGeo, woodDark, 0.09, 0.68, 0.09, tX + dx, F + 0.34, tZ + dz);
  P(boxGeo, woodDark, 2.0, 0.3, 0.06, tX, F + 0.47, tZ);
  // Pile of solid mesh around table for collision
  for (const dz of [-0.25, 0.25]) {
    P(boxGeo, woodDark, 2.2, 0.01, 0.2, tX, F + 0.02, tZ + dz, 0, 0, 0, { halfW: 1.2, halfD: 0.45, top: 1 });
  }
  for (const [bx0, rot] of [[-0.55, 0.2], [0.5, -0.15]] as [number, number][]) {
    P(boxGeo, paper, 0.46, 0.035, 0.34, tX + bx0, F + 0.79, tZ, 0, rot);
    P(boxGeo, bookCols[(bx0 > 0 ? 2 : 0)], 0.47, 0.03, 0.35, tX + bx0, F + 0.765, tZ, 0, rot);
  }
  P(boxGeo, dark, 0.34, 0.05, 0.26, tX + 0.05, F + 0.8, tZ + 0.24);
  for (let i = 0; i < 3; i++) P(boxGeo, bookCols[i + 2], 0.3, 0.05, 0.22, tX + 0.05, F + 0.83 + i * 0.05, tZ + 0.24, 0, 0.1 * i);
  // Small reading lamp
  P(cylGeo, woodDark, 0.16, 0.03, 0.16, tX - 0.92, F + 0.78, tZ - 0.2);
  P(cylGeo, dark, 0.035, 0.34, 0.035, tX - 0.92, F + 0.96, tZ - 0.2);
  P(cylGeo, green, 0.34, 0.16, 0.34, tX - 0.92, F + 1.18, tZ - 0.2);
  P(sphereGeo, glow(w, 0xfff2c0, 0.8), 0.15, 0.12, 0.15, tX - 0.92, F + 1.1, tZ - 0.2);
  // Stools around table
  for (const [sx0, sz0] of [[-1.5, 0], [1.5, 0]] as [number, number][]) {
    P(cylGeo, wood, 0.44, 0.07, 0.44, tX + sx0, F + 0.46, tZ + sz0);
    P(cylGeo, woodDark, 0.08, 0.44, 0.08, tX + sx0, F + 0.23, tZ + sz0);
    P(cylGeo, woodDark, 0.36, 0.05, 0.36, tX + sx0, F + 0.03, tZ + sz0);
  }
  // Front window display: low table, book stacks and a globe
  const dX = bx - 3.1;
  const dZ = zin(-s.d / 2 + 1.05);
  P(boxGeo, woodDark, 3.4, 0.62, 0.85, dX, F + 0.31, dZ, 0, 0, 0, { halfW: 1.75, halfD: 0.48, top: 2 });
  P(boxGeo, wood, 3.5, 0.08, 0.95, dX, F + 0.66, dZ);
  for (let i = 0; i < 5; i++) {
    const sx0 = dX - 1.35 + i * 0.28;
    const hh = 0.26 + hash01(i * 5 + 2) * 0.1;
    P(boxGeo, bookCols[(i + 1) % bookCols.length], 0.08, hh, 0.34, sx0, F + 0.7 + hh / 2, dZ + 0.12, 0, 0, 0);
  }
  P(boxGeo, bookCols[0], 0.42, 0.07, 0.34, dX + 0.75, F + 0.735, dZ - 0.1);
  P(boxGeo, bookCols[4], 0.38, 0.07, 0.3, dX + 0.78, F + 0.8, dZ - 0.08, 0, 0.2);
  P(boxGeo, bookCols[2], 0.34, 0.07, 0.28, dX + 0.75, F + 0.865, dZ - 0.06, 0, -0.15);
  // Globe
  P(cylGeo, woodDark, 0.3, 0.05, 0.3, dX + 1.45, F + 0.725, dZ);
  P(cylGeo, woodDark, 0.07, 0.14, 0.07, dX + 1.45, F + 0.81, dZ);
  P(sphereGeo, m(w, 'booksGlobeSea', 0x3b82f6, { roughness: 0.55 }), 0.46, 0.46, 0.46, dX + 1.45, F + 1.12, dZ);
  P(sphereGeo, m(w, 'booksGlobeLand', 0x4f9a52, { roughness: 0.7 }), 0.22, 0.28, 0.2, dX + 1.4, F + 1.18, dZ - 0.12, 0.3, 0.4);
  P(sphereGeo, m(w, 'booksGlobeLand', 0x4f9a52, { roughness: 0.7 }), 0.18, 0.2, 0.22, dX + 1.56, F + 1.04, dZ + 0.1, -0.2, 0.2);
  // Front corner checkout desk to the right of the door path
  const ckX = bx + 6.4;
  const ckZ = zin(-s.d / 2 + 1.15);
  P(boxGeo, woodDark, 1.15, 0.88, 1.5, ckX, F + 0.44, ckZ, 0, 0, 0, { halfW: 0.62, halfD: 0.8 });
  P(boxGeo, wood, 1.25, 0.08, 1.6, ckX, F + 0.92, ckZ);
  P(boxGeo, dark, 0.42, 0.32, 0.38, ckX, F + 1.12, ckZ - 0.35);
  P(boxGeo, glow(w, 0x7dd3fc, 0.55), 0.32, 0.2, 0.03, ckX, F + 1.38, ckZ - 0.44, -0.25);
  // Armchair in the back-right reading nook with floor lamp
  const nX = bx + 6.3;
  const nZ = zin(4.4);
  P(boxGeo, green, 0.85, 0.32, 0.85, nX, F + 0.32, nZ, 0, 0, 0, { halfW: 0.5, halfD: 0.5, top: 2 });
  P(boxGeo, green, 0.85, 0.65, 0.2, nX + 0.32, F + 0.85, nZ, 0, 0, 0.08);
  P(boxGeo, green, 0.2, 0.42, 0.7, nX - 0.35, F + 0.65, nZ, 0, 0, 0.06);
  P(cylGeo, dark, 0.05, 1.55, 0.05, nX + 0.72, F + 0.78, nZ + 0.85);
  P(cylGeo, dark, 0.3, 0.04, 0.3, nX + 0.72, F + 0.03, nZ + 0.85);
  P(cylGeo, paper, 0.38, 0.24, 0.38, nX + 0.72, F + 1.65, nZ + 0.85);
  P(sphereGeo, glow(w, 0xfff2c0, 0.75), 0.16, 0.14, 0.16, nX + 0.72, F + 1.56, nZ + 0.85);
  // Open book on the armchair seat
  P(boxGeo, paper, 0.36, 0.03, 0.28, nX - 0.15, F + 0.515, nZ + 0.15, 0, 0.3);
  pendant(w, P, tX, tZ, woodDark);
  pendant(w, P, bx + 0.8, zin(1.8), woodDark);
  return g;
}

/** CLASSIC BARBER */
export function buildBarberRoom(w: ShopWorld, s: ShopSpec, h: HollowInfo): THREE.Group {
  const { g, P } = startRoom(w, s, h, 'barber');
  const { boxGeo, cylGeo, sphereGeo } = w;
  const bx = s.x;
  const bz = s.z;
  const zin = (off: number) => bz + h.inward * off;
  const wallLX = h.xL + h.t + 0.03;
  const backZ = h.zBack - h.inward * (h.t + 0.4);
  const wood = m(w, 'barberWood', 0x7a4a2a, { roughness: 0.78 });
  const woodDark = m(w, 'barberWoodDark', 0x3b2a22, { roughness: 0.8 });
  const chrome = m(w, 'barberChrome', 0xd0d6dd, { roughness: 0.22, metalness: 0.75 });
  const red = m(w, 'barberRed', 0xa61d2b, { roughness: 0.55 });
  const dark = m(w, 'barberDark', 0x1f2430, { roughness: 0.6 });
  const white = m(w, 'barberWhite', 0xf4f4f2, { roughness: 0.65 });
  const marble = m(w, 'barberMarble', 0xe8e6e1, { roughness: 0.35 });
  const mirror = m(w, 'barberMirror', 0xb9d4e3, { roughness: 0.08, metalness: 0.85 });
  const blue = m(w, 'barberBlue', 0x2563eb, { roughness: 0.5 });
  const screen = glow(w, 0x7dd3fc, 0.55);
  const towel = m(w, 'barberTowel', 0xf7f3ea, { roughness: 0.95 });
  const tonicCols = [red, blue, m(w, 'barberGreen', 0x2f7d5a, { roughness: 0.45 }), m(w, 'barberAmber', 0xd99a3a, { roughness: 0.45 })];

  // Styling counter along the left wall
  const scX = h.xL + h.t + 0.34;
  const scZ = zin(-0.5);
  P(boxGeo, woodDark, 0.58, 0.84, 6.0, scX, F + 0.42, scZ, 0, 0, 0, { halfW: 0.36, halfD: 3.05 });
  P(boxGeo, marble, 0.66, 0.07, 6.15, scX, F + 0.885, scZ);
  for (let i = 0; i < 3; i++) {
    P(boxGeo, wood, 0.04, 0.6, 1.35, scX + 0.3, F + 0.4, scZ - 1.85 + i * 1.85);
  }
  // Mirrors above the counter with frames and small stations
  for (const off of [-1.85, 0, 1.85]) {
    const mz = zin(-0.5 + off);
    P(boxGeo, mirror, 0.05, 1.5, 1.35, wallLX, 2.35, mz);
    P(boxGeo, woodDark, 0.07, 0.1, 1.55, wallLX, 3.15, mz);
    P(boxGeo, woodDark, 0.07, 0.1, 1.55, wallLX, 1.55, mz);
    P(boxGeo, woodDark, 0.07, 1.6, 0.1, wallLX, 2.35, mz - 0.72);
    P(boxGeo, woodDark, 0.07, 1.6, 0.1, wallLX, 2.35, mz + 0.72);
    // Products on the counter below each mirror
    P(cylGeo, tonicCols[Math.abs(off * 2) % 4 | 0], 0.18, 0.3, 0.18, scX + 0.06, F + 1.07, mz - 0.42);
    P(cylGeo, dark, 0.08, 0.07, 0.08, scX + 0.06, F + 1.25, mz - 0.42);
    P(cylGeo, tonicCols[(Math.abs(off * 2) + 1) % 4 | 0], 0.15, 0.22, 0.15, scX - 0.05, F + 1.03, mz - 0.2);
    P(cylGeo, white, 0.26, 0.12, 0.26, scX + 0.04, F + 0.98, mz + 0.26);
    P(cylGeo, white, 0.26, 0.12, 0.26, scX + 0.04, F + 1.04, mz + 0.26);
    P(boxGeo, chrome, 0.05, 0.06, 0.26, scX + 0.1, F + 0.95, mz + 0.52);
  }
  // Two classic barber chairs facing the mirrors
  const addChair = (czOff: number) => {
    const cx = bx - 4.6;
    const cz = zin(czOff);
    P(cylGeo, chrome, 0.62, 0.07, 0.62, cx, F + 0.035, cz);
    P(cylGeo, chrome, 0.16, 0.28, 0.16, cx, F + 0.21, cz);
    P(cylGeo, dark, 0.34, 0.08, 0.34, cx, F + 0.38, cz);
    P(boxGeo, red, 0.8, 0.2, 0.78, cx, F + 0.58, cz, 0, 0, 0, { halfW: 0.55, halfD: 0.55, top: 3 });
    P(boxGeo, red, 0.16, 0.72, 0.8, cx + 0.38, F + 1.05, cz, 0, 0, 0.08);
    P(boxGeo, red, 0.14, 0.24, 0.42, cx + 0.5, F + 1.5, cz);
    P(boxGeo, chrome, 0.06, 0.34, 0.06, cx + 0.46, F + 1.3, cz);
    for (const sz of [-0.48, 0.48]) {
      P(boxGeo, chrome, 0.62, 0.07, 0.12, cx - 0.02, F + 0.88, cz + sz);
      P(boxGeo, red, 0.5, 0.075, 0.13, cx - 0.02, F + 0.925, cz + sz);
      P(boxGeo, chrome, 0.07, 0.22, 0.07, cx - 0.02, F + 0.77, cz + sz);
    }
    P(boxGeo, chrome, 0.34, 0.06, 0.46, cx - 0.62, F + 0.22, cz);
    P(boxGeo, chrome, 0.06, 0.3, 0.08, cx - 0.52, F + 0.35, cz);
  };
  addChair(-1.85);
  addChair(0);

  // Waiting bench along the right wall with magazines
  const bnX = h.xR - h.t - 0.44;
  const bnZ = zin(0.1);
  P(boxGeo, woodDark, 0.78, 0.42, 3.6, bnX, F + 0.21, bnZ, 0, 0, 0, { halfW: 0.45, halfD: 1.85 });
  P(boxGeo, red, 0.7, 0.16, 3.35, bnX - 0.02, F + 0.5, bnZ);
  P(boxGeo, red, 0.16, 0.85, 3.5, h.xR - h.t - 0.12, F + 0.95, bnZ, 0, 0, 0.06);
  for (let i = 0; i < 3; i++) {
    P(boxGeo, [blue, red, white][i], 0.34, 0.035, 0.42, bnX - 0.03, F + 0.6, bnZ - 1.15 + i * 1.05, 0, 0.18 * (i - 1));
  }
  // Folded towel shelf on the back wall
  const tsX = bx - 2.9;
  const tsW = 5.6;
  for (const y of [F + 0.85, F + 1.45, F + 2.05]) {
    P(boxGeo, wood, tsW, 0.075, 0.48, tsX, y, backZ);
    for (let k = 0; k < 5; k++) {
      const px = tsX - tsW / 2 + 0.55 + k * 1.12;
      if (y < F + 1.2) {
        P(boxGeo, towel, 0.72, 0.13, 0.38, px, y + 0.1, backZ);
        P(boxGeo, towel, 0.68, 0.12, 0.36, px, y + 0.22, backZ);
        P(boxGeo, red, 0.7, 0.08, 0.37, px, y + 0.32, backZ);
      } else if (y < F + 1.8) {
        P(cylGeo, tonicCols[k % 4], 0.24, 0.34, 0.24, px, y + 0.21, backZ);
        P(cylGeo, dark, 0.1, 0.09, 0.1, px, y + 0.42, backZ);
        P(boxGeo, white, 0.16, 0.14, 0.02, px, y + 0.22, backZ - h.inward * 0.13);
      } else {
        P(boxGeo, towel, 0.7, 0.12, 0.36, px, y + 0.1, backZ);
        P(boxGeo, [blue, red][k % 2], 0.68, 0.11, 0.35, px, y + 0.21, backZ);
        P(boxGeo, towel, 0.7, 0.12, 0.36, px, y + 0.32, backZ);
      }
    }
  }
  for (const px of [tsX - tsW / 2, tsX + tsW / 2]) P(boxGeo, woodDark, 0.1, 2.35, 0.5, px, F + 1.18, backZ);
  // Small cash desk in the back-right corner
  const ckX = bx + 6.2;
  const ckZ = zin(4.4);
  P(boxGeo, woodDark, 1.35, 0.9, 0.85, ckX, F + 0.45, ckZ, 0, 0, 0, { halfW: 0.72, halfD: 0.5 });
  P(boxGeo, marble, 1.45, 0.07, 0.95, ckX, F + 0.935, ckZ);
  P(boxGeo, dark, 0.42, 0.32, 0.38, ckX, F + 1.13, ckZ + 0.1);
  P(boxGeo, screen, 0.32, 0.2, 0.03, ckX, F + 1.38, ckZ + 0.02, -0.25);
  // Front window product display table
  const fdX = bx - 2.6;
  const fdZ = zin(-s.d / 2 + 1.05);
  P(boxGeo, woodDark, 3.3, 0.56, 0.82, fdX, F + 0.28, fdZ, 0, 0, 0, { halfW: 1.7, halfD: 0.48, top: 2 });
  P(boxGeo, marble, 3.4, 0.07, 0.92, fdX, F + 0.6, fdZ);
  for (let i = 0; i < 5; i++) {
    const px = fdX - 1.3 + i * 0.62;
    P(cylGeo, tonicCols[i % 4], 0.2, 0.3 + (i % 2) * 0.08, 0.2, px, F + 0.79 + (i % 2) * 0.04, fdZ + 0.08);
    P(cylGeo, dark, 0.09, 0.08, 0.09, px, F + 0.98 + (i % 2) * 0.08, fdZ + 0.08);
    P(boxGeo, [white, towel][i % 2], 0.4, 0.1, 0.26, px - 0.08, F + 0.69, fdZ - 0.2);
  }
  // Barber pole near the front-right corner
  const bpX = bx + 6.4;
  const bpZ = zin(-s.d / 2 + 0.85);
  P(cylGeo, white, 0.26, 2.2, 0.26, bpX, F + 1.1, bpZ, 0, 0, 0, { halfW: 0.2, halfD: 0.2 });
  for (let i = 0; i < 5; i++) {
    const yy = F + 0.35 + i * 0.4;
    P(cylGeo, red, 0.28, 0.14, 0.28, bpX, yy, bpZ, 0, 0, 0.35);
    P(cylGeo, blue, 0.28, 0.14, 0.28, bpX, yy + 0.18, bpZ, 0, 0, -0.35);
  }
  P(cylGeo, chrome, 0.34, 0.12, 0.34, bpX, F + 2.22, bpZ);
  P(cylGeo, chrome, 0.34, 0.12, 0.34, bpX, F + 0.06, bpZ);
  P(sphereGeo, white, 0.26, 0.2, 0.26, bpX, F + 2.36, bpZ);
  pendant(w, P, bx - 2.9, backZ - 1.0, dark);
  pendant(w, P, fdX, fdZ, dark);
  return g;
}

/** VINYL & MUSIC */
export function buildVinylRoom(w: ShopWorld, s: ShopSpec, h: HollowInfo): THREE.Group {
  const { g, P } = startRoom(w, s, h, 'vinyl');
  const { boxGeo, cylGeo, sphereGeo } = w;
  const bx = s.x;
  const bz = s.z;
  const zin = (off: number) => bz + h.inward * off;
  const backZ = h.zBack - h.inward * (h.t + 0.5);
  const wood = m(w, 'vinylWood', 0x4e3320, { roughness: 0.8 });
  const woodDark = m(w, 'vinylWoodDark', 0x2b1d14, { roughness: 0.82 });
  const black = m(w, 'vinylBlack', 0x141418, { roughness: 0.32 });
  const dark = m(w, 'vinylDark', 0x221c33, { roughness: 0.6 });
  const cream = creamMat(w);
  const metal = m(w, 'vinylMetal', 0xc0c8d0, { roughness: 0.3, metalness: 0.6 });
  const cyan = glow(w, 0x22d3ee, 0.9);
  const pink = glow(w, 0xf472b6, 0.9);
  const screen = glow(w, 0x7dd3fc, 0.55);
  const sleeves = [
    m(w, 'vinylRed', 0xd84a5f, { roughness: 0.6 }),
    m(w, 'vinylOrange', 0xf59e0b, { roughness: 0.6 }),
    m(w, 'vinylCyan', 0x38bdf8, { roughness: 0.6 }),
    m(w, 'vinylGreen', 0x4ade80, { roughness: 0.6 }),
    m(w, 'vinylPurple', 0xa855f7, { roughness: 0.6 }),
    m(w, 'vinylYellow', 0xfde047, { roughness: 0.6 }),
    m(w, 'vinylPink', 0xf472b6, { roughness: 0.6 }),
    m(w, 'vinylCream', 0xf1e3c3, { roughness: 0.65 }),
  ];
  const wallZ = h.zBack - h.inward * (h.t + 0.035);
  // Dark acoustic wall panel + neon sign
  P(boxGeo, dark, s.w - 2 * h.t - 0.1, 3.25, 0.05, bx, F + 1.62, wallZ);
  P(boxGeo, pink, 1.7, 0.1, 0.06, bx - 4.6, 3.5, wallZ - h.inward * 0.04);
  P(boxGeo, cyan, 1.2, 0.1, 0.06, bx - 4.9, 3.28, wallZ - h.inward * 0.04);
  P(boxGeo, pink, 0.9, 0.1, 0.06, bx - 4.1, 3.28, wallZ - h.inward * 0.04);

  const addBin = (cx: number, cz: number, width: number, depth: number, alongX: boolean, sections: number, seed: number) => {
    const sxDim = alongX ? width : depth;
    const szDim = alongX ? depth : width;
    P(boxGeo, woodDark, sxDim, 0.82, szDim, cx, F + 0.41, cz, 0, 0, 0, { halfW: sxDim / 2 + 0.02, halfD: szDim / 2 + 0.02, top: 2 });
    const divider = (t: number) => {
      const px = alongX ? cx - width / 2 + t * width : cx;
      const pz = alongX ? cz : cz - width / 2 + t * width;
      P(boxGeo, wood, alongX ? 0.07 : depth - 0.05, 0.78, alongX ? depth - 0.05 : 0.07, px, F + 0.45, pz);
    };
    for (let i = 0; i <= sections; i++) divider(i / sections);
    for (let sec = 0; sec < sections; sec++) {
      const t0 = (sec + 0.18) / sections;
      const t1 = (sec + 0.88) / sections;
      const n = 5;
      for (let k = 0; k < n; k++) {
        const t = t0 + ((t1 - t0) * k) / n;
        const sw = width / sections / n - 0.04;
        const hv = hash01(seed * 17 + sec * 7 + k * 3);
        const sh = 0.36 + hv * 0.1;
        const px = alongX ? cx - width / 2 + t * width : cx + ((k % 2) - 0.5) * 0.35;
        const pz = alongX ? cz + ((k % 2) - 0.5) * 0.35 : cz - width / 2 + t * width;
        const sm = sleeves[Math.floor(hash01(seed * 5 + sec * 11 + k * 13) * sleeves.length)];
        P(boxGeo, sm, alongX ? sw : depth * 0.72, sh, alongX ? depth * 0.72 : sw, px, F + 0.48 + sh / 2, pz, 0, 0, alongX ? 0.05 * (k % 2 === 0 ? 1 : -1) : 0);
        if (k % 2 === 0) {
          P(cylGeo, black, alongX ? 0.3 : 0.025, alongX ? 0.025 : 0.3, alongX ? 0.3 : 0.3, px, F + 0.48 + sh / 2, pz + (alongX ? 0 : (k % 3 === 0 ? 0.08 : 0.02)));
        }
      }
    }
  };
  // Back wall record bins
  addBin(bx - 2.7, backZ, 6.3, 0.85, true, 4, 5);
  // Left wall record bins
  addBin(h.xL + h.t + 0.5, zin(0.2), 4.8, 0.85, false, 3, 9);
  // Center browsing crate island
  const isX = bx - 2.5;
  const isZ = zin(-1.0);
  addBin(isX, isZ, 2.5, 0.85, true, 2, 13);
  // Listening counter and checkout along the right wall
  const lcX = bx + 6.35;
  const lcZ = zin(0.9);
  P(boxGeo, woodDark, 1.3, 0.94, 3.4, lcX, F + 0.47, lcZ, 0, 0, 0, { halfW: 0.7, halfD: 1.75, top: 3 });
  P(boxGeo, wood, 1.4, 0.08, 3.5, lcX, F + 0.98, lcZ);
  // Turntable
  const ttZ = lcZ - 0.75;
  P(boxGeo, black, 0.62, 0.12, 0.52, lcX, F + 1.08, ttZ);
  P(cylGeo, dark, 0.62, 0.05, 0.62, lcX - 0.03, F + 1.16, ttZ - 0.06);
  P(cylGeo, black, 0.56, 0.02, 0.56, lcX - 0.03, F + 1.19, ttZ - 0.06);
  P(cylGeo, sleeves[0], 0.18, 0.025, 0.18, lcX - 0.03, F + 1.2, ttZ - 0.06);
  P(boxGeo, metal, 0.05, 0.05, 0.36, lcX + 0.25, F + 1.19, ttZ - 0.2, 0, 0.4);
  P(cylGeo, metal, 0.07, 0.04, 0.07, lcX + 0.32, F + 1.2, ttZ - 0.02);
  // Amplifier and two speakers
  const ampZ = lcZ + 0.35;
  P(boxGeo, dark, 0.56, 0.22, 0.5, lcX, F + 1.13, ampZ);
  for (let i = 0; i < 4; i++) P(cylGeo, metal, 0.07, 0.04, 0.07, lcX - 0.05, F + 1.16, ampZ - 0.18 + i * 0.12);
  P(boxGeo, glow(w, 0x4ade80, 0.8), 0.06, 0.04, 0.04, lcX + 0.2, F + 1.13, ampZ - 0.18);
  for (const dz of [-0.42, 0.42]) {
    P(boxGeo, black, 0.46, 0.68, 0.44, lcX, F + 1.38, ampZ + dz);
    P(cylGeo, dark, 0.3, 0.04, 0.3, lcX - 0.24, F + 1.52, ampZ + dz, 0, 0, Math.PI / 2);
    P(cylGeo, dark, 0.16, 0.04, 0.16, lcX - 0.24, F + 1.22, ampZ + dz, 0, 0, Math.PI / 2);
  }
  // Register at the back end of the counter
  const rgZ = lcZ + 1.35;
  P(boxGeo, dark, 0.46, 0.32, 0.4, lcX, F + 1.18, rgZ);
  P(boxGeo, screen, 0.34, 0.2, 0.03, lcX, F + 1.44, rgZ - 0.04, -0.25);
  // Stack of records and headphones on counter front
  for (let i = 0; i < 4; i++) {
    P(cylGeo, sleeves[(i * 2 + 1) % sleeves.length], 0.56, 0.035, 0.56, lcX - 0.02, F + 1.04 + i * 0.04, lcZ - 1.35, 0, 0.2 * i);
  }
  P(boxGeo, black, 0.18, 0.1, 0.24, lcX - 0.2, F + 1.16, lcZ - 1.35);
  P(cylGeo, black, 0.07, 0.08, 0.07, lcX - 0.3, F + 1.24, lcZ - 1.35);
  P(cylGeo, black, 0.07, 0.08, 0.07, lcX - 0.1, F + 1.24, lcZ - 1.35);
  // Display records and posters on the back wall
  for (const [prx, col] of [[bx - 6.1, sleeves[2]], [bx - 4.7, sleeves[0]]] as [number, THREE.Material][]) {
    P(boxGeo, sleeves[4], 1.1, 1.1, 0.06, prx, 2.55, wallZ - h.inward * 0.05);
    P(cylGeo, black, 0.9, 0.035, 0.9, prx, 2.55, wallZ - h.inward * 0.09, Math.PI / 2);
    P(cylGeo, col, 0.3, 0.04, 0.3, prx, 2.55, wallZ - h.inward * 0.115, Math.PI / 2);
  }
  P(boxGeo, sleeves[3], 1.1, 1.3, 0.06, bx - 2.2, 2.5, wallZ - h.inward * 0.05);
  P(boxGeo, pink, 0.6, 0.5, 0.02, bx - 2.2, 2.58, wallZ - h.inward * 0.09);
  P(boxGeo, cyan, 0.36, 0.36, 0.02, bx - 2.32, 2.44, wallZ - h.inward * 0.11);
  // Hanging guitar on the front right wall
  const gx = h.xR - h.t - 0.12;
  const gz = zin(-2.3);
  P(sphereGeo, m(w, 'vinylGuitarBody', 0xc0392b, { roughness: 0.35 }), 0.16, 0.56, 0.42, gx, 2.3, gz);
  P(boxGeo, woodDark, 0.07, 1.05, 0.11, gx, 3.12, gz, 0, 0, 0.08);
  P(boxGeo, dark, 0.09, 0.24, 0.18, gx, 3.68, gz, 0, 0, 0.08);
  P(boxGeo, metal, 0.1, 0.06, 0.24, gx, 2.08, gz);
  for (let i = 0; i < 3; i++) P(boxGeo, metal, 0.03, 0.16, 0.04, gx, 2.36 + i * 0.05, gz - 0.08 + i * 0.08);
  pendant(w, P, isX, isZ, dark);
  pendant(w, P, bx - 2.7, backZ - 1.2, dark);
  pendant(w, P, lcX - 0.2, lcZ - 0.8, pink);
  return g;
}

export interface RoomNpcSpot {
  x: number;
  z: number;
  rot: number;
  style: number;
}
/** Safe walkable NPC spots inside each shop room, clear of props, counters and the door path. */
export function getShopNpcSpots(kind: ShopKind, s: ShopSpec, h: HollowInfo): RoomNpcSpot[] {
  const bx = s.x;
  const zin = (off: number) => s.z + h.inward * off;
  const br = backRot(h);
  const fr = h.inward < 0 ? 0 : Math.PI;
  switch (kind) {
    case 'bakery':
      return [{ x: bx + 1.8, z: zin(-1.8), rot: 2.6, style: 2 }];
    case 'cafe':
      return [
        { x: bx + 0.6, z: zin(2.2), rot: 2.4, style: 4 },
        { x: bx - 3.4, z: zin(4.5), rot: 0, style: 3 },
      ];
    case 'arcade':
      return [
        { x: bx - 2.9, z: zin(3.6), rot: br, style: 2 },
        { x: bx - 1.0, z: zin(1.7), rot: 2.6, style: 4 },
      ];
    case 'hardware':
      return [
        { x: bx - 2.0, z: zin(0.2), rot: 0.6, style: 2 },
        { x: bx - 4.1, z: zin(4.15), rot: br, style: 5 },
      ];
    case 'market':
      return [
        { x: bx - 2.6, z: zin(0.9), rot: 2.8, style: 4 },
        { x: bx - 3.8, z: zin(4.15), rot: br, style: 1 },
      ];
    case 'books':
      return [
        { x: bx - 2.4, z: zin(0.3), rot: fr, style: 3 },
        { x: bx - 1.2, z: zin(3.55), rot: br, style: 0 },
      ];
    case 'barber':
      return [
        { x: bx - 6.1, z: zin(1.3), rot: fr, style: 5 },
        { x: bx + 5.6, z: zin(-1.6), rot: 2.8, style: 4 },
      ];
    default:
      return [
        { x: bx - 2.6, z: zin(3.55), rot: br, style: 1 },
        { x: bx - 5.3, z: zin(0.9), rot: -Math.PI / 2, style: 3 },
      ];
  }
}
