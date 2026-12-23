import * as THREE from 'three';
import type { ColliderBox } from './types';
import { buildArcadeRoom, buildBarberRoom, buildBooksRoom, buildHardwareRoom, buildMarketRoom, buildVinylRoom } from './shopRooms';
export { getShopNpcSpots } from './shopRooms';

export type ShopKind =
  | 'bakery'
  | 'cafe'
  | 'arcade'
  | 'hardware'
  | 'market'
  | 'books'
  | 'barber'
  | 'vinyl';

export interface ShopSpec {
  name: string;
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  mat: THREE.Material;
  awn1: number;
  awn2: number;
  facingSouth: boolean;
}

export interface ShopWorld {
  parent: THREE.Group;
  colliders: ColliderBox[];
  cx: number;
  cz: number;
  sharedMats?: Set<THREE.Material>;
  boxGeo: THREE.BufferGeometry;
  cylGeo: THREE.BufferGeometry;
  sphereGeo: THREE.BufferGeometry;
  matPole: THREE.Material;
  matWood: THREE.Material;
  matStone: THREE.Material;
  matWallWhite: THREE.Material;
  matBrickBrown: THREE.Material;
  matNeonGold: THREE.Material;
}

export interface HollowInfo {
  xL: number;
  xR: number;
  zFront: number;
  zBack: number;
  inward: number;
  out: number;
  zMid: number;
  t: number;
  doorX: number;
  doorW: number;
  doorH: number;
  winL: number;
  winR: number;
  winBot: number;
  winTop: number;
}

const F = 0.24; // interior floor top
const T = 0.32; // wall thickness
const WALL_TOP = F + 3.6; // wall top / ceiling underside

const matCache = new Map<string, THREE.MeshStandardMaterial>();
function sharedMat(
  world: ShopWorld,
  key: string,
  params: THREE.MeshStandardMaterialParameters,
): THREE.MeshStandardMaterial {
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial(params);
    m.userData.shared = true;
    matCache.set(key, m);
    world.sharedMats?.add(m);
  }
  return m;
}
const shopMat = (world: ShopWorld, key: string, color: number, opts?: THREE.MeshStandardMaterialParameters) =>
  sharedMat(world, `shopInt:${key}:${color}`, { color, roughness: 0.8, ...opts });

const glassMat = (world: ShopWorld) =>
  sharedMat(world, 'shopHollow:glass', {
    color: 0xbfe3f5,
    roughness: 0.08,
    metalness: 0.1,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
  });
const ledMat = (world: ShopWorld) =>
  sharedMat(world, 'shopHollow:led', {
    color: 0xfff7db,
    emissive: 0xffe6a0,
    emissiveIntensity: 0.8,
    roughness: 0.5,
  });
const creamWallMat = (world: ShopWorld) =>
  sharedMat(world, 'shopHollow:cream', { color: 0xf3e8d2, roughness: 0.92 });
const doorMatMat = (world: ShopWorld) =>
  sharedMat(world, 'shopHollow:doormat', { color: 0x334155, roughness: 0.95 });
const FLOOR_COLORS: Record<ShopKind, [number, number]> = {
  bakery: [0xf3ead8, 0xd8b98a],
  cafe: [0xe9dcc8, 0x8a5a3c],
  arcade: [0x1b1b2b, 0x4c1d95],
  hardware: [0xd6d3cc, 0xc2712a],
  market: [0xf1e9d2, 0x6aa35a],
  books: [0xe8d9bf, 0x9a6a3f],
  barber: [0xf1f1ef, 0x2b2f36],
  vinyl: [0x2b2440, 0x7c3aed],
};
const hollowFloorMat = (world: ShopWorld, kind: ShopKind, part: 'A' | 'B') => {
  const [a, b] = FLOOR_COLORS[kind];
  const color = part === 'A' ? a : b;
  return sharedMat(world, `shopFloor:${kind}:${part}`, {
    color,
    roughness: part === 'A' ? 0.6 : 0.55,
  });
};

function addPart(
  target: THREE.Object3D,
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
  solid?: { halfW: number; halfD: number; top?: number },
) {
  const m = new THREE.Mesh(geo, mat);
  m.scale.set(sx, sy, sz);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  if (solid) m.userData.solid = solid;
  target.add(m);
  return m;
}

/** Builds the hollow ground-floor shell (walls, clear storefront window, doorway, floor, ceiling) and replaces the old solid box. */
export function buildHollowShell(world: ShopWorld, s: ShopSpec, bH: number, kind: ShopKind): HollowInfo {
  const { parent, colliders, cx, cz, boxGeo } = world;
  const xL = s.x - s.w / 2;
  const xR = s.x + s.w / 2;
  const zFront = s.facingSouth ? s.z + s.d / 2 : s.z - s.d / 2;
  const zBack = s.facingSouth ? s.z - s.d / 2 : s.z + s.d / 2;
  const inward = s.facingSouth ? -1 : 1;
  const out = -inward;
  const zMid = (zFront + zBack) / 2;
  const wallBottom = 0.15;
  const wallH = WALL_TOP - wallBottom;
  const wallMidY = (wallBottom + WALL_TOP) / 2;
  const doorX = s.x + s.w * 0.28;
  const doorW = 1.9;
  const doorH = 2.65;
  const doorL = doorX - doorW / 2;
  const doorR = doorX + doorW / 2;
  const winL = xL + 0.55;
  const winR = doorX - 1.35;
  const winBot = F + 0.8;
  const winTop = F + 2.85;
  const zFW = zFront + inward * (T / 2);
  const wallMat = s.mat;

  const addW = (
    mat: THREE.Material,
    sx: number,
    sy: number,
    sz: number,
    x: number,
    y: number,
    z: number,
  ) => addPart(parent, boxGeo, mat, sx, sy, sz, x, y, z);

  // Back and side walls
  addW(wallMat, s.w, wallH, T, s.x, wallMidY, zBack - inward * (T / 2));
  addW(wallMat, T, wallH, s.d, xL + T / 2, wallMidY, zMid);
  addW(wallMat, T, wallH, s.d, xR - T / 2, wallMidY, zMid);
  // Front wall around the big clear window and doorway
  addW(wallMat, winL - xL, wallH, T, (xL + winL) / 2, wallMidY, zFW);
  const underH = winBot - wallBottom;
  addW(wallMat, winR - winL, underH, T, (winL + winR) / 2, wallBottom + underH / 2, zFW);
  const aboveH = WALL_TOP - winTop;
  addW(wallMat, winR - winL, aboveH, T, (winL + winR) / 2, winTop + aboveH / 2, zFW);
  addW(wallMat, doorL - winR, wallH, T, (winR + doorL) / 2, wallMidY, zFW);
  addW(wallMat, xR - doorR, wallH, T, (doorR + xR) / 2, wallMidY, zFW);
  const doorTopY = F + doorH;
  const headH = WALL_TOP - doorTopY;
  addW(wallMat, doorR - doorL, headH, T, doorX, doorTopY + headH / 2, zFW);

  // Clear storefront glass + frame
  addPart(parent, boxGeo, glassMat(world), winR - winL, winTop - winBot, 0.06, (winL + winR) / 2, (winBot + winTop) / 2, zFW);
  addW(world.matPole, winR - winL + 0.2, 0.1, 0.2, (winL + winR) / 2, winTop + 0.03, zFW);
  addW(world.matPole, winR - winL + 0.2, 0.1, 0.2, (winL + winR) / 2, winBot - 0.03, zFW);
  for (const mx of [winL - 0.02, winR + 0.02, winL + (winR - winL) / 3, winL + ((winR - winL) * 2) / 3]) {
    addW(world.matPole, 0.1, winTop - winBot + 0.12, 0.2, mx, (winBot + winTop) / 2, zFW);
  }
  // Door frame posts and header (posts overlap the wall cut by 3 cm so no faces sit in one plane)
  addW(world.matPole, 0.15, doorH + 0.12, 0.22, doorL - 0.045, F + doorH / 2 + 0.02, zFW);
  addW(world.matPole, 0.15, doorH + 0.12, 0.22, doorR + 0.045, F + doorH / 2 + 0.02, zFW);
  addW(world.matPole, doorW + 0.24, 0.12, 0.22, doorX, F + doorH + 0.02, zFW);

  // Stone base trim as perimeter strips (not a solid slab) so the doorway stays open
  const trimH = 0.6;
  const trimT = 0.26;
  const trimY = 0.45;
  addW(world.matStone, trimT, trimH, s.d + trimT, xL, trimY, zMid);
  addW(world.matStone, trimT, trimH, s.d + trimT, xR, trimY, zMid);
  addW(world.matStone, s.w + trimT, trimH, trimT, s.x, trimY, zBack);
  const fl0 = xL - trimT / 2;
  const fl1 = doorL - 0.08;
  addW(world.matStone, fl1 - fl0, trimH, trimT, (fl0 + fl1) / 2, trimY, zFront);
  const fr0 = doorR + 0.08;
  const fr1 = xR + trimT / 2;
  addW(world.matStone, fr1 - fr0, trimH, trimT, (fr0 + fr1) / 2, trimY, zFront);

  // Threshold and mats (threshold top sits 5 mm above the tiles; mats rest on the ground and tiles)
  addW(world.matStone, doorW, 0.08, T + 0.24, doorX, 0.212, zFront + inward * 0.06);
  addPart(parent, boxGeo, world.matBrickBrown, 1.6, 0.04, 0.9, doorX, 0.238, zFront + out * 0.75);
  addPart(parent, boxGeo, doorMatMat(world), doorW * 0.92, 0.02, 0.9, doorX, F + 0.017, zFront + inward * 0.75);

  // Floor slab (checker tiles are added later in the interior group)
  addPart(parent, boxGeo, hollowFloorMat(world, kind, 'A'), s.w - 2 * T + 0.04, 0.12, s.d - 2 * T + 0.04, s.x, F - 0.066, zMid);
  // Ceiling slab
  addPart(parent, boxGeo, world.matWallWhite, s.w - 2 * T + 0.04, 0.18, s.d - 2 * T + 0.04, s.x, WALL_TOP + 0.09, zMid);
  // Upper building mass above the shop
  const upperBottom = WALL_TOP + 0.18;
  const upperTop = 0.15 + bH;
  addPart(parent, boxGeo, s.mat, s.w, upperTop - upperBottom, s.d, s.x, (upperBottom + upperTop) / 2, s.z);

  // Warm interior wall linings on back and sides (full height up to the ceiling)
  const linH = WALL_TOP - F;
  const linY = F + linH / 2;
  addPart(parent, boxGeo, creamWallMat(world), s.w - 2 * T - 0.08, linH, 0.04, s.x, linY, zBack - inward * (T + 0.02));
  addPart(parent, boxGeo, creamWallMat(world), 0.04, linH, s.d - 2 * T - 0.08, xL + T + 0.02, linY, zMid);
  addPart(parent, boxGeo, creamWallMat(world), 0.04, linH, s.d - 2 * T - 0.08, xR - T - 0.02, linY, zMid);

  // Hollow wall colliders (doorway stays open)
  const pushCol = (x0: number, x1: number, z0: number, z1: number) =>
    colliders.push({
      minX: cx + Math.min(x0, x1),
      maxX: cx + Math.max(x0, x1),
      minZ: cz + Math.min(z0, z1),
      maxZ: cz + Math.max(z0, z1),
    });
  pushCol(xL, xR, zBack, zBack - inward * T);
  pushCol(xL, xL + T, zBack, zFront);
  pushCol(xR - T, xR, zBack, zFront);
  pushCol(xL, doorL, zFront, zFront + inward * T);
  pushCol(doorR, xR, zFront, zFront + inward * T);

  return { xL, xR, zFront, zBack, inward, out, zMid, t: T, doorX, doorW, doorH, winL, winR, winBot, winTop };
}

/** The striped awning that sits over the storefront (same look as the other shops). */
export function addHollowAwning(world: ShopWorld, s: ShopSpec): void {
  const frontZb = s.facingSouth ? s.z + s.d / 2 : s.z - s.d / 2;
  const outDir = s.facingSouth ? 1 : -1;
  const stripeCount = 6;
  const stripeW = (s.w * 0.86) / stripeCount;
  for (let st = 0; st < stripeCount; st++) {
    const col = st % 2 === 0 ? s.awn1 : s.awn2;
    const mat = sharedMat(world, `shopAwn:${col}`, { color: col, roughness: 0.85 });
    addPart(
      world.parent,
      world.boxGeo,
      mat,
      stripeW,
      0.35,
      1.65,
      s.x - (s.w * 0.86) / 2 + stripeW * (st + 0.5),
      3.15,
      frontZb + outDir * 0.8,
      outDir * 0.22,
    );
  }
}

function addShopTiles(g: THREE.Group, world: ShopWorld, s: ShopSpec, h: HollowInfo, matB: THREE.Material, tileSize: number): void {
  const cols = Math.floor((s.w - 2 * h.t - 0.2) / tileSize);
  const rows = Math.floor((s.d - 2 * h.t - 0.2) / tileSize);
  const sx0 = s.x - ((cols - 1) * tileSize) / 2;
  const sz0 = h.zMid - ((rows - 1) * tileSize) / 2;
  for (let ix = 0; ix < cols; ix++) {
    for (let iz = 0; iz < rows; iz++) {
      if ((ix + iz) % 2 === 0) continue;
      addPart(g, world.boxGeo, matB, tileSize, 0.012, tileSize, sx0 + ix * tileSize, F, sz0 + iz * tileSize);
    }
  }
}

function addBistroSet(
  g: THREE.Group,
  world: ShopWorld,
  tx: number,
  tz: number,
  topMat: THREE.Material,
  seatMat: THREE.Material,
): void {
  addPart(g, world.cylGeo, topMat, 0.8, 0.06, 0.8, tx, F + 0.76, tz, 0, 0, 0, { halfW: 0.72, halfD: 0.72 });
  addPart(g, world.cylGeo, world.matPole, 0.08, 0.72, 0.08, tx, F + 0.36, tz);
  addPart(g, world.cylGeo, world.matPole, 0.5, 0.05, 0.5, tx, F + 0.03, tz);
  for (const czOff of [-0.95, 0.95]) {
    addPart(g, world.boxGeo, seatMat, 0.46, 0.07, 0.46, tx, F + 0.47, tz + czOff);
    addPart(g, world.boxGeo, seatMat, 0.46, 0.5, 0.06, tx, F + 0.72, tz + czOff + (czOff < 0 ? -0.2 : 0.2));
    addPart(g, world.boxGeo, world.matPole, 0.06, 0.45, 0.06, tx - 0.17, F + 0.23, tz + czOff);
    addPart(g, world.boxGeo, world.matPole, 0.06, 0.45, 0.06, tx + 0.17, F + 0.23, tz + czOff);
  }
}

function addPendant(
  g: THREE.Group,
  world: ShopWorld,
  x: number,
  z: number,
  shadeMat: THREE.Material,
): void {
  const drop = 0.95;
  addPart(g, world.boxGeo, world.matPole, 0.035, drop, 0.035, x, WALL_TOP - drop / 2, z);
  addPart(g, world.cylGeo, shadeMat, 0.34, 0.2, 0.34, x, WALL_TOP - drop - 0.08, z);
  addPart(g, world.sphereGeo, ledMat(world), 0.2, 0.2, 0.2, x, WALL_TOP - drop - 0.2, z);
}

function addCeilingLeds(g: THREE.Group, world: ShopWorld, s: ShopSpec, h: HollowInfo): void {
  const zPos = [h.zMid - s.d * 0.26, h.zMid + s.d * 0.06, h.zMid + s.d * 0.3];
  for (const z of zPos) {
    addPart(g, world.boxGeo, ledMat(world), s.w * 0.42, 0.07, 0.5, s.x - s.w * 0.18, WALL_TOP - 0.045, z);
    addPart(g, world.boxGeo, ledMat(world), s.w * 0.2, 0.07, 0.5, s.x + s.w * 0.24, WALL_TOP - 0.045, z);
  }
}

type PartFn = (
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
  solid?: { halfW: number; halfD: number; top?: number },
) => THREE.Mesh;

/** Small detailed bakery / cafe foods, built from the shared box/cylinder/sphere shapes so they batch well. */
function addCroissant(P: PartFn, world: ShopWorld, mat: THREE.Material, x: number, y: number, z: number, ry = 0): void {
  const segs: readonly [number, number, number, number, number][] = [
    [-0.105, 0, 0.075, 0.13, 0.1],
    [0, 0, 0.105, 0.17, 0.135],
    [0.105, 0, 0.07, 0.12, 0.095],
  ];
  const c = Math.cos(ry);
  const sn = Math.sin(ry);
  for (const [lx, lz, sx, sy, sz] of segs) {
    P(
      world.sphereGeo,
      mat,
      sx,
      sy,
      sz,
      x + lx * c - lz * sn,
      y + sy * 0.45,
      z + lx * sn + lz * c,
      0,
      ry + (lx < 0 ? -0.35 : lx > 0 ? 0.35 : 0),
    );
  }
}

function addBreadLoaf(
  P: PartFn,
  world: ShopWorld,
  mat: THREE.Material,
  scoreMat: THREE.Material,
  x: number,
  y: number,
  z: number,
  ry = 0,
): void {
  P(world.sphereGeo, mat, 0.46, 0.27, 0.27, x, y + 0.135, z, 0, ry);
  const c = Math.cos(ry);
  const sn = Math.sin(ry);
  for (const off of [-0.11, 0, 0.11]) {
    P(
      world.boxGeo,
      scoreMat,
      0.035,
      0.04,
      0.19,
      x + off * c,
      y + 0.25,
      z + off * sn,
      0,
      ry + 0.5,
    );
  }
}

function addCinnamonRoll(
  P: PartFn,
  world: ShopWorld,
  matDough: THREE.Material,
  matCream: THREE.Material,
  x: number,
  y: number,
  z: number,
): void {
  P(world.cylGeo, matDough, 0.26, 0.12, 0.26, x, y + 0.06, z);
  P(world.cylGeo, matCream, 0.19, 0.03, 0.19, x, y + 0.13, z);
  P(world.sphereGeo, matDough, 0.06, 0.045, 0.06, x, y + 0.14, z);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.6;
    P(world.sphereGeo, matCream, 0.05, 0.035, 0.05, x + Math.cos(a) * 0.09, y + 0.145, z + Math.sin(a) * 0.09);
  }
}

function addTart(
  P: PartFn,
  world: ShopWorld,
  matCrust: THREE.Material,
  matFill: THREE.Material,
  matBerry: THREE.Material,
  x: number,
  y: number,
  z: number,
): void {
  P(world.cylGeo, matCrust, 0.24, 0.07, 0.24, x, y + 0.035, z);
  P(world.cylGeo, matFill, 0.19, 0.035, 0.19, x, y + 0.085, z);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.4;
    P(world.sphereGeo, matBerry, 0.075, 0.075, 0.075, x + Math.cos(a) * 0.05, y + 0.12, z + Math.sin(a) * 0.05);
  }
}

function addMacaron(
  P: PartFn,
  world: ShopWorld,
  matShell: THREE.Material,
  matCream: THREE.Material,
  x: number,
  y: number,
  z: number,
): void {
  P(world.cylGeo, matShell, 0.17, 0.055, 0.17, x, y + 0.028, z);
  P(world.cylGeo, matCream, 0.145, 0.04, 0.145, x, y + 0.075, z);
  P(world.cylGeo, matShell, 0.17, 0.055, 0.17, x, y + 0.122, z);
}

function addCupcake(
  P: PartFn,
  world: ShopWorld,
  matWrapper: THREE.Material,
  matTop: THREE.Material,
  matCherry: THREE.Material,
  x: number,
  y: number,
  z: number,
): void {
  P(world.cylGeo, matWrapper, 0.2, 0.16, 0.2, x, y + 0.08, z);
  P(world.sphereGeo, matTop, 0.25, 0.19, 0.25, x, y + 0.2, z);
  P(world.sphereGeo, matCherry, 0.07, 0.07, 0.07, x, y + 0.3, z);
}

function addDonut(
  P: PartFn,
  world: ShopWorld,
  matDough: THREE.Material,
  matGlaze: THREE.Material,
  matDot: THREE.Material,
  x: number,
  y: number,
  z: number,
): void {
  P(world.cylGeo, matDough, 0.24, 0.09, 0.24, x, y + 0.045, z);
  P(world.cylGeo, matGlaze, 0.245, 0.035, 0.245, x, y + 0.1, z);
  P(world.cylGeo, matDough, 0.075, 0.02, 0.075, x, y + 0.12, z);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.3;
    P(world.boxGeo, matDot, 0.035, 0.015, 0.015, x + Math.cos(a) * 0.085, y + 0.12, z + Math.sin(a) * 0.085, 0, a);
  }
}

function addLayerCake(
  P: PartFn,
  world: ShopWorld,
  x: number,
  y: number,
  z: number,
  mats: { frost: THREE.Material; sponge: THREE.Material; filling: THREE.Material; berry: THREE.Material; leaf: THREE.Material },
): void {
  const { cylGeo, sphereGeo, boxGeo } = world;
  // Pedestal stand
  P(cylGeo, mats.frost, 0.72, 0.035, 0.72, x, y + 0.018, z);
  P(cylGeo, mats.frost, 0.18, 0.09, 0.18, x, y + 0.08, z);
  P(cylGeo, mats.frost, 0.84, 0.04, 0.84, x, y + 0.145, z);
  const by = y + 0.165;
  // Bottom tier: sponge with thick frosting cap and berry drip ring
  P(cylGeo, mats.sponge, 0.62, 0.2, 0.62, x, by + 0.1, z);
  P(cylGeo, mats.filling, 0.6, 0.045, 0.6, x, by + 0.2, z);
  P(cylGeo, mats.frost, 0.65, 0.05, 0.65, x, by + 0.235, z);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    P(sphereGeo, mats.berry, 0.085, 0.075, 0.085, x + Math.cos(a) * 0.295, by + 0.225, z + Math.sin(a) * 0.295);
  }
  // Middle tier
  P(cylGeo, mats.sponge, 0.44, 0.16, 0.44, x, by + 0.36, z);
  P(cylGeo, mats.filling, 0.42, 0.04, 0.42, x, by + 0.44, z);
  P(cylGeo, mats.frost, 0.47, 0.045, 0.47, x, by + 0.47, z);
  // Top tier
  P(cylGeo, mats.sponge, 0.28, 0.13, 0.28, x, by + 0.57, z);
  P(cylGeo, mats.frost, 0.31, 0.04, 0.31, x, by + 0.64, z);
  // Berries and mint leaves on top
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.25;
    const bx = x + Math.cos(a) * 0.1;
    const bz = z + Math.sin(a) * 0.1;
    P(sphereGeo, mats.berry, 0.085, 0.11, 0.085, bx, by + 0.71, bz);
    P(boxGeo, mats.leaf, 0.06, 0.015, 0.035, bx + Math.cos(a) * 0.035, by + 0.78, bz + Math.sin(a) * 0.035, 0, a);
  }
  P(sphereGeo, mats.berry, 0.09, 0.12, 0.09, x, by + 0.73, z);
  P(boxGeo, mats.leaf, 0.07, 0.015, 0.04, x + 0.045, by + 0.8, z, 0, 0.5);
}

function addMug(
  P: PartFn,
  world: ShopWorld,
  matCup: THREE.Material,
  matLiquid: THREE.Material,
  x: number,
  y: number,
  z: number,
  withCoffee = false,
): void {
  P(world.cylGeo, matCup, 0.22, 0.035, 0.22, x, y + 0.018, z);
  P(world.cylGeo, matCup, 0.18, 0.21, 0.18, x, y + 0.13, z);
  if (withCoffee) P(world.cylGeo, matLiquid, 0.145, 0.02, 0.145, x, y + 0.235, z);
  P(world.boxGeo, matCup, 0.045, 0.11, 0.1, x + 0.115, y + 0.14, z);
}

function buildBakeryRoom(world: ShopWorld, s: ShopSpec, h: HollowInfo): THREE.Group {
  const g = new THREE.Group();
  const { boxGeo, cylGeo, sphereGeo, matPole } = world;
  const bx = s.x;
  const bz = s.z;
  addShopTiles(g, world, s, h, hollowFloorMat(world, 'bakery', 'B'), 2.1);
  addCeilingLeds(g, world, s, h);
  const P = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    sx: number, sy: number, sz: number,
    x: number, y: number, z: number,
    rx = 0, ry = 0, rz = 0,
    solid?: { halfW: number; halfD: number; top?: number },
  ) => addPart(g, geo, mat, sx, sy, sz, x, y, z, rx, ry, rz, solid);

  const wood = shopMat(world, 'wood', 0x8a5a2b, { roughness: 0.78 });
  const woodDark = shopMat(world, 'woodDark', 0x5b3a1e, { roughness: 0.82 });
  const crust = shopMat(world, 'crust', 0xc98a45, { roughness: 0.85 });
  const crustLight = shopMat(world, 'crustLight', 0xe0b077, { roughness: 0.85 });
  const cream = shopMat(world, 'cream', 0xfff6e5, { roughness: 0.72 });
  const choc = shopMat(world, 'choc', 0x5b3620, { roughness: 0.7 });
  const berry = shopMat(world, 'berry', 0xd84a5f, { roughness: 0.6 });
  const ovenMat = shopMat(world, 'oven', 0x8a4a34, { roughness: 0.9 });
  const ovenGlow = shopMat(world, 'ovenGlow', 0xff9a3c, { roughness: 0.4, emissive: 0xff7a1a, emissiveIntensity: 0.85 });
  const metal = shopMat(world, 'metal', 0xc0c8d0, { roughness: 0.32, metalness: 0.6 });
  const dark = shopMat(world, 'dark', 0x1f2937, { roughness: 0.5 });
  const screenGlow = shopMat(world, 'screen', 0x7dd3fc, { emissive: 0x38bdf8, emissiveIntensity: 0.6, roughness: 0.4 });
  const shade = shopMat(world, 'shade', 0x3b2a22, { roughness: 0.6 });
  const chalk = shopMat(world, 'chalk', 0x27321f, { roughness: 0.9 });
  const filling = shopMat(world, 'filling', 0xd9a05b, { roughness: 0.62 });
  const leaf = shopMat(world, 'leaf', 0x4f9a52, { roughness: 0.85 });
  const glazePink = shopMat(world, 'glazePink', 0xf472b6, { roughness: 0.45 });
  const glazeChoc = shopMat(world, 'glazeChoc', 0x6b3c22, { roughness: 0.45 });
  const sprinkle = shopMat(world, 'sprinkle', 0xfef08a, { roughness: 0.5 });
  const wrapper = shopMat(world, 'wrapper', 0xb45309, { roughness: 0.7 });

  // Main service counter along the back with register, cake stand, bread basket and croissant tray
  const counterZ = bz - 2.8;
  const topY = F + 0.99;
  P(boxGeo, wood, 8.2, 0.9, 0.92, bx - 2.2, F + 0.45, counterZ, 0, 0, 0, { halfW: 4.2, halfD: 0.56 });
  P(boxGeo, cream, 8.5, 0.09, 1.02, bx - 2.2, F + 0.945, counterZ);
  for (let i = 0; i < 7; i++) {
    P(boxGeo, woodDark, 0.1, 0.62, 0.05, bx - 6.0 + i * 1.25, F + 0.42, counterZ + 0.48);
  }
  // Register
  P(boxGeo, dark, 0.52, 0.34, 0.42, bx + 1.0, topY + 0.17, counterZ - 0.12);
  P(boxGeo, dark, 0.44, 0.3, 0.06, bx + 1.0, topY + 0.45, counterZ - 0.2, -0.25);
  P(boxGeo, screenGlow, 0.36, 0.22, 0.03, bx + 1.0, topY + 0.43, counterZ - 0.14, -0.25);
  // Layered cake on a pedestal stand
  addLayerCake(P, world, bx - 0.6, topY, counterZ, {
    frost: cream,
    sponge: crustLight,
    filling,
    berry,
    leaf,
  });
  // Cupcake tray next to the cake
  P(boxGeo, metal, 1.25, 0.05, 0.72, bx - 1.85, topY + 0.025, counterZ);
  [-0.4, 0, 0.4].forEach((cx0, ci) => {
    addCupcake(
      P,
      world,
      wrapper,
      ci === 1 ? glazePink : cream,
      berry,
      bx - 1.85 + cx0,
      topY + 0.05,
      counterZ + (ci % 2 === 0 ? -0.15 : 0.15),
    );
  });
  // Bread basket with scored loaves
  P(boxGeo, woodDark, 1.15, 0.2, 0.72, bx - 3.2, topY + 0.1, counterZ);
  P(boxGeo, woodDark, 1.2, 0.05, 0.08, bx - 3.2, topY + 0.22, counterZ - 0.35);
  P(boxGeo, woodDark, 1.2, 0.05, 0.08, bx - 3.2, topY + 0.22, counterZ + 0.35);
  P(boxGeo, woodDark, 0.08, 0.05, 0.76, bx - 3.76, topY + 0.22, counterZ);
  P(boxGeo, woodDark, 0.08, 0.05, 0.76, bx - 2.64, topY + 0.22, counterZ);
  addBreadLoaf(P, world, crust, crustLight, bx - 3.46, topY + 0.16, counterZ - 0.11, 0.25);
  addBreadLoaf(P, world, crustLight, cream, bx - 3.2, topY + 0.18, counterZ + 0.13, -0.2);
  addBreadLoaf(P, world, crust, cream, bx - 2.94, topY + 0.16, counterZ - 0.1, 0.15);
  // Croissant tray with crescent pastries
  P(boxGeo, metal, 1.45, 0.05, 0.78, bx - 4.7, topY + 0.025, counterZ);
  for (const ox of [-0.42, 0, 0.42]) {
    for (const oz of [-0.17, 0.17]) {
      addCroissant(P, world, crustLight, bx - 4.7 + ox, topY + 0.05, counterZ + oz, ox > 0 ? 0.2 : ox < 0 ? -0.2 : 0);
    }
  }

  // Brick oven against the back wall
  const ox0 = bx - 5.6;
  const oz0 = h.zBack + 0.9;
  P(boxGeo, ovenMat, 2.4, 2.1, 0.95, ox0, F + 1.05, oz0, 0, 0, 0, { halfW: 1.25, halfD: 0.52 });
  P(boxGeo, dark, 1.9, 1.45, 0.06, ox0, F + 1.1, oz0 + 0.5);
  P(boxGeo, ovenGlow, 1.25, 0.8, 0.04, ox0, F + 1.15, oz0 + 0.545);
  P(boxGeo, matPole, 1.6, 0.07, 0.07, ox0, F + 1.72, oz0 + 0.55);
  for (const kx of [-0.6, 0, 0.6]) {
    P(cylGeo, metal, 0.09, 0.05, 0.09, ox0 + kx, F + 1.95, oz0 + 0.55, Math.PI / 2);
  }
  P(boxGeo, metal, 0.45, 1.45, 0.45, ox0, 3.06, oz0 - 0.1);

  // Bread rack along the left wall
  const rackX = h.xL + h.t + 0.26;
  const rackZ = bz - 0.2;
  for (const pz of [-2.35, -0.8, 0.8, 2.35]) {
    P(boxGeo, woodDark, 0.09, 2.1, 0.09, rackX, F + 1.05, rackZ + pz);
  }
  for (let si = 0; si < 3; si++) {
    const sy = F + 0.55 + si * 0.65;
    P(
      boxGeo, wood, 0.5, 0.07, 4.8, rackX, sy, rackZ,
      0, 0, 0,
      si === 0 ? { halfW: 0.26, halfD: 2.4, top: 3 } : undefined,
    );
    for (let k = 0; k < 6; k++) {
      const iz = rackZ - 1.95 + k * 0.78;
      if ((k + si) % 2 === 0) {
        addBreadLoaf(P, world, (k + si) % 4 === 0 ? crust : crustLight, cream, rackX, sy + 0.04, iz, Math.PI / 2 + (k % 2 === 0 ? 0.12 : -0.1));
      } else {
        addCroissant(P, world, crustLight, rackX, sy + 0.04, iz, Math.PI / 2 + 0.25);
        addCinnamonRoll(P, world, crust, cream, rackX + 0.02, sy + 0.04, iz - 0.36);
      }
    }
  }

  // Glass pastry display case inside the big storefront window
  const caseX = bx - 2.2;
  const caseZ = h.zFront + h.inward * 1.05;
  P(boxGeo, wood, 6.2, 0.76, 0.92, caseX, F + 0.38, caseZ, 0, 0, 0, { halfW: 3.16, halfD: 0.52 });
  P(boxGeo, glassMat(world), 6.1, 0.62, 0.88, caseX, F + 1.075, caseZ);
  // Glass shelf dividing the case into two display levels
  P(boxGeo, cream, 5.95, 0.035, 0.68, caseX, F + 1.08, caseZ);
  // Lower level: croissants, cinnamon rolls and tarts
  for (let tx = -2.35; tx <= 2.35; tx += 0.94) {
    addCroissant(P, world, crustLight, caseX + tx, F + 0.79, caseZ - 0.16, 0.15);
    if (Math.round(tx * 10) % 3 === 0) addTart(P, world, crust, cream, berry, caseX + tx, F + 0.79, caseZ + 0.17);
    else addCinnamonRoll(P, world, crust, cream, caseX + tx, F + 0.79, caseZ + 0.17);
  }
  // Upper level: glazed donuts, macarons and cupcakes
  for (let i = 0; i < 7; i++) {
    const tx = caseX - 2.45 + i * 0.82;
    if (i % 3 === 0) addDonut(P, world, crustLight, glazePink, sprinkle, tx, F + 1.1, caseZ);
    else if (i % 3 === 1) addDonut(P, world, crustLight, glazeChoc, cream, tx, F + 1.1, caseZ);
    else addMacaron(P, world, i % 2 === 0 ? berry : cream, choc, tx, F + 1.1, caseZ);
  }

  // Two small bistro tables on the right side, clear of the door path
  addBistroSet(g, world, bx + 6.4, bz + 3.4, wood, woodDark);
  addBistroSet(g, world, bx + 6.4, bz - 0.6, wood, woodDark);

  // Menu board on the back wall
  const boardX = bx - 2.2;
  const boardZ = h.zBack + h.t + 0.045;
  P(boxGeo, chalk, 4.8, 1.05, 0.05, boardX, 3.08, boardZ);
  P(boxGeo, woodDark, 4.96, 0.08, 0.09, boardX, 3.63, boardZ + 0.01);
  P(boxGeo, woodDark, 4.96, 0.08, 0.09, boardX, 2.53, boardZ + 0.01);
  const lines: [number, number][] = [
    [3.32, 3.4],
    [3.15, 2.6],
    [2.98, 3.0],
    [2.81, 1.9],
  ];
  const boardLeft = boardX - 2.4;
  for (const [ly, lw] of lines) {
    P(boxGeo, cream, lw, 0.07, 0.02, boardLeft + 0.45 + lw / 2, ly, boardZ + 0.04);
  }

  // Pendant lights
  addPendant(g, world, bx - 4.2, counterZ, shade);
  addPendant(g, world, bx - 0.4, counterZ, shade);
  addPendant(g, world, bx + 6.4, bz + 3.4, shade);
  addPendant(g, world, bx + 6.4, bz - 0.6, shade);
  void matPole;
  return g;
}

function buildCafeRoom(world: ShopWorld, s: ShopSpec, h: HollowInfo): THREE.Group {
  const g = new THREE.Group();
  const { boxGeo, cylGeo, sphereGeo, matPole } = world;
  const bx = s.x;
  const bz = s.z;
  addShopTiles(g, world, s, h, hollowFloorMat(world, 'cafe', 'B'), 2.1);
  addCeilingLeds(g, world, s, h);
  const P = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    sx: number, sy: number, sz: number,
    x: number, y: number, z: number,
    rx = 0, ry = 0, rz = 0,
    solid?: { halfW: number; halfD: number; top?: number },
  ) => addPart(g, geo, mat, sx, sy, sz, x, y, z, rx, ry, rz, solid);

  const wood = shopMat(world, 'wood', 0x6b4226, { roughness: 0.78 });
  const woodDark = shopMat(world, 'woodDark', 0x3f2a1c, { roughness: 0.82 });
  const cream = shopMat(world, 'cream', 0xfff6e5, { roughness: 0.72 });
  const metal = shopMat(world, 'metal', 0xc0c8d0, { roughness: 0.32, metalness: 0.6 });
  const dark = shopMat(world, 'dark', 0x1f2937, { roughness: 0.5 });
  const crust = shopMat(world, 'crust', 0xc98a45, { roughness: 0.85 });
  const choc = shopMat(world, 'choc', 0x5b3620, { roughness: 0.7 });
  const berry = shopMat(world, 'berry', 0xd84a5f, { roughness: 0.6 });
  const crustLight = shopMat(world, 'crustLight', 0xe0b077, { roughness: 0.85 });
  const cup = shopMat(world, 'cup', 0xf8fafc, { roughness: 0.55 });
  const coffee = shopMat(world, 'coffee', 0x4a2c1a, { roughness: 0.7 });
  const bagMat = [
    shopMat(world, 'bagBrown', 0x7a5230, { roughness: 0.88 }),
    shopMat(world, 'bagCream', 0xe8d6b3, { roughness: 0.88 }),
    shopMat(world, 'bagGreen', 0x3f6b4a, { roughness: 0.88 }),
    shopMat(world, 'bagRed', 0x9b3a2f, { roughness: 0.88 }),
  ];
  const plantGreen = shopMat(world, 'plant', 0x3f8f4a, { roughness: 0.9 });
  const pot = shopMat(world, 'pot', 0x9a5b3c, { roughness: 0.85 });
  const leather = shopMat(world, 'leather', 0x3b2a22, { roughness: 0.7 });
  const screenGlow = shopMat(world, 'screen', 0x7dd3fc, { emissive: 0x38bdf8, emissiveIntensity: 0.6, roughness: 0.4 });
  const shade = shopMat(world, 'shade', 0x2b2320, { roughness: 0.6 });
  const chalk = shopMat(world, 'chalk', 0x1f2a24, { roughness: 0.9 });
  const filling = shopMat(world, 'filling', 0xd9a05b, { roughness: 0.62 });
  const glazePink = shopMat(world, 'glazePink', 0xf472b6, { roughness: 0.45 });
  const glazeChoc = shopMat(world, 'glazeChoc', 0x6b3c22, { roughness: 0.45 });
  const sprinkle = shopMat(world, 'sprinkle', 0xfef08a, { roughness: 0.5 });
  const wrapper = shopMat(world, 'wrapper', 0xb45309, { roughness: 0.7 });
  const leaf = shopMat(world, 'leaf', 0x4f9a52, { roughness: 0.85 });
  const syrupMats = [
    shopMat(world, 'syrupAmber', 0xc97a2b, { roughness: 0.3 }),
    shopMat(world, 'syrupRed', 0xb23a48, { roughness: 0.3 }),
    shopMat(world, 'syrupGreen', 0x4d9a5b, { roughness: 0.3 }),
    shopMat(world, 'syrupCream', 0xf1e3c3, { roughness: 0.3 }),
  ];

  // Long coffee counter along the back
  const counterCX = bx - 2.6;
  const counterZ = bz - 3.1;
  const topY = F + 1.05;
  P(boxGeo, woodDark, 7.8, 0.96, 0.96, counterCX, F + 0.48, counterZ, 0, 0, 0, { halfW: 4.0, halfD: 0.56 });
  P(boxGeo, cream, 8.0, 0.09, 1.04, counterCX, F + 1.005, counterZ);
  for (let i = 0; i < 5; i++) {
    P(boxGeo, wood, 1.25, 0.62, 0.04, counterCX - 2.9 + i * 1.45, F + 0.42, counterZ + 0.49);
  }
  // Espresso machine
  const ex = counterCX - 2.0;
  P(boxGeo, metal, 1.55, 0.72, 0.68, ex, topY + 0.36, counterZ - 0.06);
  P(boxGeo, dark, 1.6, 0.06, 0.72, ex, topY + 0.75, counterZ - 0.06);
  P(boxGeo, dark, 1.35, 0.18, 0.05, ex, topY + 0.45, counterZ + 0.295);
  for (const gx of [-0.36, 0.36]) {
    P(cylGeo, dark, 0.16, 0.14, 0.16, ex + gx, topY + 0.27, counterZ + 0.31);
    P(boxGeo, dark, 0.08, 0.08, 0.32, ex + gx, topY + 0.2, counterZ + 0.46);
  }
  P(boxGeo, metal, 1.4, 0.05, 0.3, ex, topY + 0.03, counterZ + 0.34);
  P(boxGeo, metal, 0.05, 0.5, 0.05, ex + 0.72, topY + 0.42, counterZ + 0.32, 0, 0, 0.2);
  P(boxGeo, metal, 0.05, 0.42, 0.05, ex - 0.72, topY + 0.44, counterZ + 0.32, 0, 0, -0.2);
  // Pressure gauge and dials on the machine front
  P(cylGeo, cream, 0.2, 0.05, 0.2, ex, topY + 0.55, counterZ + 0.31, Math.PI / 2);
  P(cylGeo, dark, 0.23, 0.03, 0.23, ex, topY + 0.55, counterZ + 0.3, Math.PI / 2);
  P(boxGeo, berry, 0.03, 0.11, 0.02, ex, topY + 0.58, counterZ + 0.34, 0, 0, -0.6);
  for (const dx of [-0.42, 0.42]) {
    P(cylGeo, metal, 0.1, 0.05, 0.1, ex + dx, topY + 0.58, counterZ + 0.31, Math.PI / 2);
  }
  // Cup warmer with stacked cups on top of the machine
  P(boxGeo, metal, 1.5, 0.04, 0.5, ex, topY + 0.8, counterZ - 0.06);
  for (const cx0 of [-0.45, -0.15, 0.15, 0.45]) {
    P(cylGeo, cup, 0.14, 0.16, 0.14, ex + cx0, topY + 0.9, counterZ - 0.14);
  }
  // Milk pitcher beside the machine
  P(cylGeo, metal, 0.2, 0.24, 0.2, ex + 0.98, topY + 0.12, counterZ + 0.08);
  P(cylGeo, cup, 0.15, 0.2, 0.15, ex - 0.98, topY + 0.1, counterZ + 0.12);
  // Coffee grinder
  const grX = counterCX - 2.95;
  P(boxGeo, dark, 0.36, 0.55, 0.36, grX, topY + 0.275, counterZ - 0.08);
  P(cylGeo, glassMat(world), 0.24, 0.4, 0.24, grX, topY + 0.75, counterZ - 0.08);
  P(cylGeo, coffee, 0.17, 0.2, 0.17, grX, topY + 0.66, counterZ - 0.08);
  P(cylGeo, dark, 0.3, 0.06, 0.3, grX, topY + 0.98, counterZ - 0.08);
  // Pastry display case on the counter with two detailed shelves
  const px = counterCX + 1.3;
  P(boxGeo, cream, 2.6, 0.12, 0.82, px, topY + 0.06, counterZ);
  P(boxGeo, glassMat(world), 2.5, 0.7, 0.76, px, topY + 0.47, counterZ);
  P(boxGeo, cream, 2.42, 0.035, 0.68, px, topY + 0.4, counterZ);
  const lowerY = topY + 0.12;
  const upperY = topY + 0.42;
  // Lower shelf: croissants, cinnamon roll, tart
  addCroissant(P, world, crustLight, px - 0.9, lowerY, counterZ - 0.14, 0.2);
  addCroissant(P, world, crust, px - 0.9, lowerY, counterZ + 0.14, -0.2);
  addCinnamonRoll(P, world, crust, cream, px - 0.25, lowerY, counterZ);
  addTart(P, world, crust, filling, berry, px + 0.35, lowerY, counterZ);
  addCupcake(P, world, wrapper, cream, berry, px + 0.92, lowerY, counterZ);
  // Upper shelf: donuts, macarons, small tart
  addDonut(P, world, crustLight, glazePink, sprinkle, px - 0.85, upperY, counterZ);
  addMacaron(P, world, berry, cream, px - 0.3, upperY, counterZ - 0.05);
  addMacaron(P, world, cream, choc, px + 0.1, upperY, counterZ + 0.07);
  addDonut(P, world, crustLight, glazeChoc, cream, px + 0.62, upperY, counterZ);
  // Two mugs of coffee ready to serve
  addMug(P, world, cup, coffee, counterCX + 2.15, topY, counterZ + 0.28, true);
  addMug(P, world, cup, coffee, counterCX + 2.45, topY, counterZ + 0.12, true);
  // Register
  P(boxGeo, dark, 0.52, 0.34, 0.42, counterCX + 3.1, topY + 0.17, counterZ - 0.12);
  P(boxGeo, dark, 0.44, 0.3, 0.06, counterCX + 3.1, topY + 0.45, counterZ - 0.2, -0.25);
  P(boxGeo, screenGlow, 0.36, 0.22, 0.03, counterCX + 3.1, topY + 0.43, counterZ - 0.14, -0.25);

  // Back bar shelf unit against the back wall
  const shelfCX = counterCX;
  const shelfZ = h.zBack + h.t + 0.22;
  for (const pz of [shelfZ]) {
    for (const ox of [-3.55, 0, 3.55]) {
      P(boxGeo, woodDark, 0.08, 2.5, 0.34, shelfCX + ox, F + 1.3, pz);
    }
  }
  const shelfYs = [F + 1.0, F + 1.5, F + 2.0, F + 2.5];
  for (let si = 0; si < shelfYs.length; si++) {
    const sy = shelfYs[si];
    P(
      boxGeo, wood, 7.2, 0.07, 0.38, shelfCX, sy, shelfZ,
      0, 0, 0,
      si === 0 ? { halfW: 3.6, halfD: 0.2, top: 3 } : undefined,
    );
    const top = sy + 0.035;
    if (si === 2) {
      // Syrup bottles with labels and caps
      for (let k = 0; k < 8; k++) {
        const bxp = shelfCX - 2.8 + k * 0.8;
        P(cylGeo, syrupMats[k % syrupMats.length], 0.16, 0.32, 0.16, bxp, top + 0.16, shelfZ + 0.03);
        P(boxGeo, cream, 0.12, 0.12, 0.02, bxp, top + 0.15, shelfZ + 0.115);
        P(cylGeo, dark, 0.09, 0.08, 0.09, bxp, top + 0.36, shelfZ + 0.03);
      }
    } else if (si === 0) {
      for (let k = 0; k < 5; k++) {
        const col = bagMat[(k + si) % bagMat.length];
        P(boxGeo, col, 0.3, 0.38, 0.2, shelfCX - 2.7 + k * 1.35, top + 0.19, shelfZ + 0.03, 0, k * 0.2 - 0.3);
        P(boxGeo, cream, 0.18, 0.12, 0.02, shelfCX - 2.7 + k * 1.35, top + 0.2, shelfZ + 0.14);
      }
    } else {
      for (let k = 0; k < 7; k++) {
        addMug(P, world, cup, coffee, shelfCX - 2.7 + k * 0.9, top, shelfZ + 0.06, false);
      }
    }
  }

  // Chalk menu board on the back wall above the shelves
  const boardX = shelfCX;
  const boardZ = h.zBack + h.t + 0.045;
  P(boxGeo, chalk, 5.8, 0.85, 0.05, boardX, 3.15, boardZ);
  P(boxGeo, wood, 5.96, 0.08, 0.09, boardX, 3.61, boardZ + 0.01);
  P(boxGeo, wood, 5.96, 0.08, 0.09, boardX, 2.69, boardZ + 0.01);
  const lines: [number, number][] = [
    [3.42, 4.2],
    [3.26, 3.0],
    [3.1, 3.6],
    [2.94, 2.2],
  ];
  const boardLeft = boardX - 2.9;
  for (const [ly, lw] of lines) {
    P(boxGeo, cream, lw, 0.06, 0.02, boardLeft + 0.45 + lw / 2, ly, boardZ + 0.04);
  }

  // Shelves on the right wall with mugs, plants and coffee bags
  const rwX = h.xR - h.t - 0.26;
  const rwZ = bz - 1.6;
  for (const oz of [-2.15, 0, 2.15]) {
    P(boxGeo, woodDark, 0.08, 2.2, 0.08, rwX, F + 1.1, rwZ + oz);
  }
  const rwYs = [F + 0.95, F + 1.55, F + 2.15];
  for (let si = 0; si < rwYs.length; si++) {
    const sy = rwYs[si];
    P(
      boxGeo, wood, 0.4, 0.07, 4.4, rwX, sy, rwZ,
      0, 0, 0,
      si === 0 ? { halfW: 0.22, halfD: 2.25, top: 3 } : undefined,
    );
    const top = sy + 0.035;
    if (si === 0) {
      for (let k = 0; k < 6; k++) {
        addMug(P, world, cup, coffee, rwX + 0.06, top, rwZ - 1.75 + k * 0.7, false);
      }
    } else if (si === 1) {
      for (let k = 0; k < 3; k++) {
        P(cylGeo, pot, 0.16, 0.2, 0.16, rwX + 0.02, top + 0.1, rwZ - 1.4 + k * 1.4);
        P(sphereGeo, plantGreen, 0.26, 0.24, 0.26, rwX + 0.02, top + 0.3, rwZ - 1.4 + k * 1.4);
        P(sphereGeo, leaf, 0.14, 0.1, 0.14, rwX + 0.14, top + 0.34, rwZ - 1.28 + k * 1.4);
      }
    } else {
      for (let k = 0; k < 5; k++) {
        P(boxGeo, bagMat[(k + 1) % bagMat.length], 0.3, 0.38, 0.2, rwX + 0.03, top + 0.19, rwZ - 1.6 + k * 0.8);
        P(boxGeo, cream, 0.18, 0.12, 0.02, rwX - 0.08, top + 0.2, rwZ - 1.6 + k * 0.8);
      }
    }
  }

  // Seating tables, clear of the door path and counter
  addBistroSet(g, world, bx - 5.4, bz + 3.0, wood, leather);
  addBistroSet(g, world, bx - 2.0, bz + 3.0, wood, leather);
  addBistroSet(g, world, bx + 1.4, bz - 0.2, wood, leather);

  // Coffee sacks in the back-right corner
  const sacX = h.xR - h.t - 0.6;
  const sacZ = h.zBack + h.t + 0.6;
  P(sphereGeo, bagMat[0], 0.55, 0.62, 0.55, sacX, F + 0.31, sacZ, 0, 0, 0, { halfW: 0.32, halfD: 0.32, top: 1 });
  P(sphereGeo, bagMat[1], 0.5, 0.56, 0.5, sacX - 0.45, F + 0.28, sacZ + 0.55);
  P(boxGeo, bagMat[0], 0.46, 0.16, 0.38, sacX, F + 0.63, sacZ);

  // Pendant lights
  addPendant(g, world, counterCX - 2.3, counterZ, shade);
  addPendant(g, world, counterCX, counterZ, shade);
  addPendant(g, world, counterCX + 2.3, counterZ, shade);
  addPendant(g, world, bx - 5.4, bz + 3.0, shade);
  addPendant(g, world, bx - 2.0, bz + 3.0, shade);
  void matPole;
  return g;
}

export function buildShopInterior(world: ShopWorld, kind: ShopKind, s: ShopSpec, h: HollowInfo): THREE.Group {
  switch (kind) {
    case 'bakery':
      return buildBakeryRoom(world, s, h);
    case 'cafe':
      return buildCafeRoom(world, s, h);
    case 'arcade':
      return buildArcadeRoom(world, s, h);
    case 'hardware':
      return buildHardwareRoom(world, s, h);
    case 'market':
      return buildMarketRoom(world, s, h);
    case 'books':
      return buildBooksRoom(world, s, h);
    case 'barber':
      return buildBarberRoom(world, s, h);
    default:
      return buildVinylRoom(world, s, h);
  }
}
