import * as THREE from 'three';
import { addSeatedBenchPerson, buildPedestrianMesh } from './characters';
import type { SharedAssets } from './materials';
import { createRectSignTexture } from './textures';
import {
  STORE_ITEMS,
  type Biome,
  type Butterfly,
  type CityPigeon,
  type ChimneySource,
  type ChunkRecord,
  type ColliderBox,
  type HomeResident,
  type HomeResidentActivity,
  type ItemId,
  type LawnSprinkler,
  type NpcIdleKind,
  type PerchSpot,
  type PorchFlag,
  type SeatedBenchNpc,
  type SpeedBumpRecord,
  type SuburbEventKind,
  type SuburbEventRecord,
  type SwayingTree,
  type SwingingSeat,
  type TrafficSignalRecord,
  type WorldInteractable,
} from './types';
import { buildTrafficMesh } from './vehicles';
import {
  addHollowAwning,
  buildHollowShell,
  buildShopInterior,
  getShopNpcSpots,
  type HollowInfo,
  type ShopKind,
  type ShopSpec,
  type ShopWorld,
} from './shopInteriors';
import { CITY_NAME } from './types';
import {
  BLOCK_SIZE,
  LOT_HALF,
  ROAD_WIDTH,
  SIDEWALK_WIDTH,
  CITY_GATEWAY_GX,
  blockHash,
  getCellRoadMask,
  getCityBorderGz,
  getEdgePresence,
} from './worldLogic';

/**
 * Unit cube with merged draw groups for signs. It has the same vertices, UVs
 * and normals as BoxGeometry, but the flat side faces share one group, so a
 * sign board costs 2 draw calls instead of 6. Shared by all chunks.
 */
function makeSignBoxGeo(
  groups: readonly [start: number, count: number, materialIndex: number][],
): THREE.BoxGeometry {
  const geo = new THREE.BoxGeometry(1, 1, 1);
  geo.clearGroups();
  for (const [start, count, materialIndex] of groups) {
    geo.addGroup(start, count, materialIndex);
  }
  geo.userData.shared = true;
  return geo;
}
// BoxGeometry face order: +x, -x, +y, -y, +z, -z (6 indices each)
const signBoardGeo = makeSignBoxGeo([[0, 24, 0], [24, 12, 1]]); // sides, then +z/-z face
const signPlateGeo = makeSignBoxGeo([[0, 24, 0], [24, 6, 1], [30, 6, 0]]); // one textured +z face
const signGantryGeo = makeSignBoxGeo([[0, 24, 0], [24, 6, 1], [30, 6, 2]]); // +z and -z faces

const sharedStdMatCache = new Map<string, THREE.MeshStandardMaterial>();
/** Shared, never-disposed material for repeated props (identical params = identical look). */
function sharedStdMat(
  key: string,
  params: THREE.MeshStandardMaterialParameters,
  sharedMats?: Set<THREE.Material>,
): THREE.MeshStandardMaterial {
  let m = sharedStdMatCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial(params);
    m.userData.shared = true;
    sharedStdMatCache.set(key, m);
    sharedMats?.add(m);
  }
  return m;
}
/** Shared tyre torus for parked bicycles (not disposed with chunks). */
let parkedBikeWheelGeoCache: THREE.TorusGeometry | null = null;
function getParkedBikeWheelGeo(): THREE.TorusGeometry {
  if (!parkedBikeWheelGeoCache) {
    parkedBikeWheelGeoCache = new THREE.TorusGeometry(0.31, 0.045, 6, 14);
    parkedBikeWheelGeoCache.rotateY(Math.PI / 2);
    parkedBikeWheelGeoCache.userData.shared = true;
  }
  return parkedBikeWheelGeoCache;
}
const CURVE_LOT_CORNER_R = 1.3; // matches inner curved sidewalk inner radius
interface CurveLotCut {
  dx: number;
  dz: number;
  px: number;
  pz: number;
}
/** Lot corners that face into the inside of a curved road node need a rounded cut to match the inner curved sidewalk. */
function getCurveLotCuts(bx: number, bz: number): CurveLotCut[] {
  const cuts: CurveLotCut[] = [];
  const nodes: readonly [number, number, number, number][] = [
    [bx, bz, -1, -1],
    [bx + 1, bz, 1, -1],
    [bx, bz + 1, -1, 1],
    [bx + 1, bz + 1, 1, 1],
  ];
  for (const [ngx, ngz, dx, dz] of nodes) {
    const nm = getCellRoadMask(ngx, ngz);
    const perp =
      nm.armCount === 2 &&
      ((nm.nodeN && nm.nodeE) ||
        (nm.nodeN && nm.nodeW) ||
        (nm.nodeS && nm.nodeE) ||
        (nm.nodeS && nm.nodeW));
    if (!perp) continue;
    const sx = nm.nodeE ? 1 : -1;
    const sz = nm.nodeS ? 1 : -1;
    const insideGx = ngx + (sx > 0 ? 0 : -1);
    const insideGz = ngz + (sz > 0 ? 0 : -1);
    if (insideGx !== bx || insideGz !== bz) continue;
    cuts.push({
      dx,
      dz,
      px: dx * (LOT_HALF - CURVE_LOT_CORNER_R),
      pz: dz * (LOT_HALF - CURVE_LOT_CORNER_R),
    });
  }
  return cuts;
}
const lotShapeGeoCache = new Map<string, THREE.BufferGeometry>();
/** Flat-topped lot slab with rounded concave corners matching curved inner sidewalks. */
function getRoundedLotGeo(half: number, cuts: CurveLotCut[]): THREE.BufferGeometry {
  const key = `${half}:${cuts
    .map((c) => `${c.dx},${c.dz}`)
    .sort()
    .join(';')}`;
  let geo = lotShapeGeoCache.get(key);
  if (geo) return geo;
  const pts: [number, number][] = [];
  const seq: readonly [number, number][] = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  for (const [dx, dz] of seq) {
    const cut = cuts.find((c) => c.dx === dx && c.dz === dz);
    if (!cut) {
      pts.push([dx * half, dz * half]);
      continue;
    }
    const ax = cut.px;
    const az = dz * half;
    const bx2 = dx * half;
    const bz2 = cut.pz;
    const a0 = Math.atan2(az - cut.pz, ax - cut.px);
    let da = Math.atan2(bz2 - cut.pz, bx2 - cut.px) - a0;
    while (da > Math.PI) da -= Math.PI * 2;
    while (da < -Math.PI) da += Math.PI * 2;
    const steps = 10;
    for (let i = 0; i <= steps; i++) {
      const a = a0 + (da * i) / steps;
      pts.push([cut.px + Math.cos(a) * CURVE_LOT_CORNER_R, cut.pz + Math.sin(a) * CURVE_LOT_CORNER_R]);
    }
  }
  const shape = new THREE.Shape();
  shape.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i][0], pts[i][1]);
  shape.closePath();
  geo = new THREE.ExtrudeGeometry(shape, { depth: 0.18, bevelEnabled: false });
  geo.rotateX(Math.PI / 2);
  lotShapeGeoCache.set(key, geo);
  return geo;
}
function makeLotMesh(half: number, cuts: CurveLotCut[], mat: THREE.Material): THREE.Mesh | null {
  if (cuts.length === 0) return null;
  const m = new THREE.Mesh(getRoundedLotGeo(half, cuts), mat);
  m.position.y = 0.18;
  return m;
}
const signFaceMatCache = new Map<string, THREE.MeshStandardMaterial>();
const streetSignMatCache = new Map<string, THREE.MeshStandardMaterial>();
/** Build (or reuse) the framed text face material for a shop/station sign board. */
function getShopSignFaceMat(
  label: string,
  bgHex: string,
  fgHex: string,
  borderHex: string,
  w: number,
  h: number,
  maxAnisotropy: number,
  sharedMats?: Set<THREE.Material>,
): THREE.MeshStandardMaterial {
  const cacheKey = `${label}|${bgHex}|${fgHex}|${borderHex}|${w}|${h}|${maxAnisotropy}`;
  let faceMat = signFaceMatCache.get(cacheKey);
  if (!faceMat) {
    const tex = createRectSignTexture(
      w,
      h,
      (c, cw, ch) => {
        c.fillStyle = bgHex;
        c.fillRect(0, 0, cw, ch);
        const minSide = Math.min(cw, ch);
        const strokeW = Math.max(4, Math.round(minSide * 0.08));
        c.strokeStyle = borderHex;
        c.lineWidth = strokeW;
        const inset = Math.round(strokeW * 0.75);
        c.strokeRect(inset, inset, cw - inset * 2, ch - inset * 2);
        c.fillStyle = fgHex;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        const lines = label.split('\n');
        const padX = Math.max(16, inset * 2 + 12);
        const maxTextW = Math.max(32, cw - padX * 2);
        const maxLineH = (ch - inset * 2 - 10) / lines.length;
        let fontSize = Math.floor(maxLineH * (lines.length === 1 ? 0.68 : 0.76));
        fontSize = Math.max(16, fontSize);
        c.font = `bold ${fontSize}px sans-serif`;
        let widest = 0;
        for (const line of lines) {
          const mw = c.measureText(line).width;
          if (mw > widest) widest = mw;
        }
        if (widest > maxTextW && widest > 0) {
          fontSize = Math.max(14, Math.floor((fontSize * maxTextW) / widest));
          c.font = `bold ${fontSize}px sans-serif`;
        }
        if (lines.length === 1) {
          c.fillText(lines[0], cw / 2, ch / 2 + 1);
        } else {
          const lineStep = fontSize * 1.12;
          const startY = ch / 2 - ((lines.length - 1) * lineStep) / 2;
          for (let li = 0; li < lines.length; li++) {
            c.fillText(lines[li], cw / 2, startY + li * lineStep);
          }
        }
      },
      maxAnisotropy,
    );
    tex.userData.shared = true;
    faceMat = new THREE.MeshStandardMaterial({
      map: tex,
      emissive: new THREE.Color(bgHex),
      emissiveIntensity: 0.25,
      roughness: 0.5,
    });
    faceMat.userData.shared = true;
    signFaceMatCache.set(cacheKey, faceMat);
    sharedMats?.add(faceMat);
  }
  return faceMat;
}

/** Build (or reuse) the green street-name blade material. */
function getStreetSignMat(
  label: string,
  maxAnisotropy: number,
  sharedMats?: Set<THREE.Material>,
): THREE.MeshStandardMaterial {
  const cacheKey = `street|${label}|${maxAnisotropy}`;
  let mat = streetSignMatCache.get(cacheKey);
  if (!mat) {
    const tex = createRectSignTexture(
      1.75,
      0.36,
      (c, cw, ch) => {
        c.fillStyle = '#14532d';
        c.fillRect(0, 0, cw, ch);
        c.strokeStyle = '#f8fafc';
        c.lineWidth = Math.max(5, Math.round(ch * 0.07));
        c.strokeRect(8, 8, cw - 16, ch - 16);
        c.fillStyle = '#f8fafc';
        let fontSize = Math.round(ch * 0.56);
        c.font = `bold ${fontSize}px sans-serif`;
        const maxW = cw - 36;
        const m = c.measureText(label);
        if (m.width > maxW && m.width > 0) {
          fontSize = Math.max(18, Math.floor((fontSize * maxW) / m.width));
          c.font = `bold ${fontSize}px sans-serif`;
        }
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(label, cw / 2, ch / 2 + 2);
      },
      maxAnisotropy,
    );
    tex.userData.shared = true;
    mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5 });
    mat.userData.shared = true;
    streetSignMatCache.set(cacheKey, mat);
    sharedMats?.add(mat);
  }
  return mat;
}

type CitySignSpec = readonly [label: string, bgHex: string, fgHex: string, borderHex: string, w: number, h: number];
// Sign boards that city blocks (gas station, shops, hospital, cafe, border arch) can create.
const CITY_SIGN_PREWARM: readonly CitySignSpec[] = [
  ["FUEL\n24 HRS", "#b91c1c", "#fef08a", "#facc15", 3.8, 3],
  ["REG $3.49\nDSL $3.69", "#0f172a", "#4ade80", "#22c55e", 3.6, 2.2],
  ["QUICK\nMART", "#15803d", "#fef08a", "#22c55e", 3.4, 1.4],
  ["CEDAR HOLLOW FUEL", "#b91c1c", "#fff7ed", "#facc15", 13, 1.35],
  ["GAS · DIESEL · MART", "#0f172a", "#fef08a", "#22c55e", 11, 1.15],
  ["FUEL\nEXPRESS", "#b91c1c", "#fff7ed", "#facc15", 6.2, 1.25],
  ["1", "#1d4ed8", "#ffffff", "#93c5fd", 0.92, 0.92],
  ["2", "#1d4ed8", "#ffffff", "#93c5fd", 0.92, 0.92],
  ["3", "#1d4ed8", "#ffffff", "#93c5fd", 0.92, 0.92],
  ["4", "#1d4ed8", "#ffffff", "#93c5fd", 0.92, 0.92],
  ["5", "#1d4ed8", "#ffffff", "#93c5fd", 0.92, 0.92],
  ["6", "#1d4ed8", "#ffffff", "#93c5fd", 0.92, 0.92],
  ["7", "#1d4ed8", "#ffffff", "#93c5fd", 0.92, 0.92],
  ["8", "#1d4ed8", "#ffffff", "#93c5fd", 0.92, 0.92],
  ["QUICK MART", "#15803d", "#fef08a", "#22c55e", 12.2, 2.1],
  ["OPEN 24 HRS", "#0f172a", "#4ade80", "#22c55e", 4.2, 1.05],
  ["FRESH COFFEE", "#78350f", "#fef3c7", "#f59e0b", 4.4, 1.05],
  ["AUTOMATIC\nENTRANCE", "#0f172a", "#fef08a", "#22c55e", 3.8, 0.75],
  ["ICE", "#0369a1", "#ffffff", "#7dd3fc", 1.5, 0.68],
  ["PROPANE", "#f59e0b", "#0f172a", "#fef08a", 1.7, 0.5],
  ["AIR", "#1d4ed8", "#ffffff", "#93c5fd", 0.7, 0.45],
  ["CHECKOUT", "#15803d", "#fef08a", "#22c55e", 3.4, 0.8],
  ["ICE COLD DRINKS", "#0369a1", "#e0f2fe", "#38bdf8", 9.2, 0.95],
  ["WATER $1", "#0c4a6e", "#f0f9ff", "#38bdf8", 1.65, 0.34],
  ["SODA $2", "#0c4a6e", "#f0f9ff", "#38bdf8", 1.65, 0.34],
  ["ENERGY $3", "#0c4a6e", "#f0f9ff", "#38bdf8", 1.65, 0.34],
  ["MILK $3", "#0c4a6e", "#f0f9ff", "#38bdf8", 1.65, 0.34],
  ["TEA $2", "#0c4a6e", "#f0f9ff", "#38bdf8", 1.65, 0.34],
  ["RESTROOMS", "#1e293b", "#f8fafc", "#94a3b8", 2.4, 0.62],
  ["COFFEE", "#7c2d12", "#fef3c7", "#f59e0b", 0.95, 0.28],
  ["SLUSH", "#7c2d12", "#fef3c7", "#f59e0b", 0.95, 0.28],
  ["HOT DOG", "#7c2d12", "#fef3c7", "#f59e0b", 0.95, 0.28],
  ["PIZZA", "#7c2d12", "#fef3c7", "#f59e0b", 0.95, 0.28],
  ["BURRITO", "#7c2d12", "#fef3c7", "#f59e0b", 0.95, 0.28],
  ["COFFEE · HOT FOOD", "#78350f", "#fef3c7", "#f59e0b", 6.4, 0.85],
  ["SNACKS", "#1e293b", "#fef08a", "#22c55e", 2.4, 0.68],
  ["CHIPS", "#1e293b", "#fef08a", "#22c55e", 2.4, 0.68],
  ["AUTO", "#1e293b", "#fef08a", "#22c55e", 2.4, 0.68],
  ["ICE CREAM", "#0369a1", "#e0f2fe", "#7dd3fc", 1.8, 0.48],
  ["CANDY · DONUTS", "#7c2d12", "#fef3c7", "#facc15", 1.55, 0.34],
  ["CHIPS · PRETZELS", "#1e3a8a", "#fef08a", "#60a5fa", 1.65, 0.34],
  ["ATM", "#1d4ed8", "#ffffff", "#93c5fd", 0.9, 0.46],
  ["BASKETS", "#b91c1c", "#ffffff", "#fca5a5", 1.05, 0.28],
  ["CITY HOSPITAL", "#0f172a", "#f8fafc", "#ef4444", 7.6, 1.3],
  ["CITY BANK", "#1e293b", "#fbbf24", "#f59e0b", 9.5, 1.6],
  ["SUNRISE\nBAKERY", "#b45309", "#fef9c3", "#f59e0b", 9.92, 1.85],
  ["SUNRISE\nBAKERY", "#b45309", "#fef9c3", "#f59e0b", 2.3, 1.15],
  ["PAINT\n& TOOLS", "#6b4f3a", "#e7d9c4", "#8a6a4f", 4.6, 2.3],
  ["BEAN &\nBREW CAFE", "#14532d", "#dcfce7", "#4ade80", 9.92, 1.85],
  ["BEAN &\nBREW CAFE", "#14532d", "#dcfce7", "#4ade80", 2.3, 1.15],
  ["PIXEL\nARCADE", "#701a75", "#38bdf8", "#f43f5e", 9.92, 1.85],
  ["PIXEL\nARCADE", "#701a75", "#38bdf8", "#f43f5e", 2.3, 1.15],
  ["ACE\nHARDWARE", "#991b1b", "#ffffff", "#facc15", 9.92, 1.85],
  ["ACE\nHARDWARE", "#991b1b", "#ffffff", "#facc15", 2.3, 1.15],
  ["FRESH\nMARKET", "#166534", "#fef08a", "#4ade80", 9.92, 1.85],
  ["FRESH\nMARKET", "#166534", "#fef08a", "#4ade80", 2.3, 1.15],
  ["SODA\n5¢", "#6b4f3a", "#e7d9c4", "#8a6a4f", 4.6, 2.3],
  ["CHAPTER\nBOOKS", "#1e3a8a", "#fef3c7", "#60a5fa", 9.92, 1.85],
  ["CHAPTER\nBOOKS", "#1e3a8a", "#fef3c7", "#60a5fa", 2.3, 1.15],
  ["CLASSIC\nBARBER", "#0f172a", "#f8fafc", "#ef4444", 9.92, 1.85],
  ["CLASSIC\nBARBER", "#0f172a", "#f8fafc", "#ef4444", 2.3, 1.15],
  ["VINYL &\nMUSIC", "#581c87", "#fde047", "#e879f9", 9.92, 1.85],
  ["VINYL &\nMUSIC", "#581c87", "#fde047", "#e879f9", 2.3, 1.15],
  ["OLD MILL\nFLOUR", "#6b4f3a", "#e7d9c4", "#8a6a4f", 4.6, 2.3],
  ["CITY\nPRINT CO", "#6b4f3a", "#e7d9c4", "#8a6a4f", 4.6, 2.3],
  ["FRESH\nBREAD", "#6b4f3a", "#e7d9c4", "#8a6a4f", 4.6, 2.3],
  ["PARK & GO\nCAFE", "#78350f", "#fef3c7", "#f59e0b", 6.8, 1.7],
  ["P", "#1d4ed8", "#ffffff", "#93c5fd", 1.9, 1.9],
  ["WELCOME TO\nCEDAR HOLLOW", "#0284c7", "#fef08a", "#38bdf8", 8.5, 3.8],
];
const STREET_SIGN_PREWARM: readonly string[] = [
  'MAPLE ST',
  'BIRCH DR',
  'OAK AVE',
  'WILLOW CT',
  'PINE LN',
  'ASPEN ST',
];

/** Pre-create the reusable city sign textures up front so the first gas station or shop block does not hitch. */
export function prewarmCitySigns(maxAnisotropy: number, sharedMats?: Set<THREE.Material>): void {
  for (const [label, bgHex, fgHex, borderHex, w, h] of CITY_SIGN_PREWARM) {
    getShopSignFaceMat(label, bgHex, fgHex, borderHex, w, h, maxAnisotropy, sharedMats);
  }
  for (const label of STREET_SIGN_PREWARM) {
    getStreetSignMat(label, maxAnisotropy, sharedMats);
  }
}
const tintedBatchMatCache = new Map<string, THREE.MeshStandardMaterial>();
/** Shared white material with exact roughness/metalness for color-batched InstancedMeshes. */
function getTintedBatchMat(
  roughness: number,
  metalness: number,
  sharedMats?: Set<THREE.Material>,
): THREE.MeshStandardMaterial {
  const key = `${roughness.toFixed(3)}:${metalness.toFixed(3)}`;
  let m = tintedBatchMatCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness, metalness });
    m.userData.shared = true;
    tintedBatchMatCache.set(key, m);
    sharedMats?.add(m);
  }
  return m;
}

export interface WorldBuilderContext {
  assets: SharedAssets;
  sharedMats?: Set<THREE.Material>;
  deferredBuilds?: (() => void)[];
  swayingTrees: SwayingTree[];
  seatedBenchNpcs: SeatedBenchNpc[];
  citySignalMeshes: TrafficSignalRecord[];
  swingingSeats: SwingingSeat[];
  interactables?: WorldInteractable[];
  sprinklers: LawnSprinkler[];
  porchFlags: PorchFlag[];
  chimneys: ChimneySource[];
  butterflies: Butterfly[];
  pigeons?: CityPigeon[];
  speedBumps: SpeedBumpRecord[];
  perchSpots?: PerchSpot[];
  homeResidents?: HomeResident[];
  suburbEvents?: SuburbEventRecord[];
  resolvedEventIds?: Set<string>;
}

export function createChunk(
  ctx: WorldBuilderContext,
  gx: number,
  gz: number,
  biome: Biome,
): ChunkRecord {
  const {
    assets,
    swayingTrees,
    seatedBenchNpcs,
    citySignalMeshes,
    swingingSeats,
    interactables,
    sprinklers,
    porchFlags,
    chimneys,
    butterflies,
    pigeons,
    speedBumps,
    perchSpots,
    homeResidents,
    suburbEvents,
    resolvedEventIds,
  } = ctx;
  const {
    boxGeo,
    cylGeo,
    coneGeo,
    sphereGeo,
    octagonGeo,
    matAsphalt,
    matSidewalk,
    matCurb,
    matGrass,
    matCityPlaza,
    matYellowLine,
    matWhiteLine,
    matWallWhite,
    matWood,
    matFoliage1,
    matFoliage2,
    matBrickRed,
    matBrickBrown,
    matStone,
    matSlateRoof,
    matGlassLit,
    matNeonPink,
    matNeonCyan,
    matNeonGold,
    matHydrant,
    matPole,
    matLampBulb,
    matPorchLight,
    matShopWindowGlow,
    matWater,
    matDriveway,
    matSoil,
    matMulch,
    matLeafDark,
    matLeafAutumn,
    matRoofBrown,
    matRoofTerracotta,
    matStopFace,
    matSignBack,
    matSpeedLimit,
    matPedCross,
    matSignalRedOn,
    matSignalRedOff,
    matSignalGreenOn,
    matSignalGreenOff,
    matSignalAmberOn,
    matSignalAmberOff,
    matPedWalkOn,
    matPedDontWalkOn,
    matPedOff,
    wheelMat,
    polBlack,
    matLampPool,
    matStringLight,
    matSprinklerWater,
    matSolarPanel,
    maxAnisotropy,
  } = assets;

  const startTrees = swayingTrees.length;
  const startNpcs = seatedBenchNpcs.length;
  const startSignals = citySignalMeshes.length;
  const startSwings = swingingSeats.length;
  const startSprinklers = sprinklers.length;
  const startFlags = porchFlags.length;
  const startButterflies = butterflies.length;
  const startChimneys = chimneys.length;
  const startSpeedBumps = speedBumps.length;
  const startPerchSpots = perchSpots ? perchSpots.length : 0;
  const startResidents = homeResidents ? homeResidents.length : 0;
  const startEvents = suburbEvents ? suburbEvents.length : 0;
  const chunkWorldX = gx * BLOCK_SIZE;
  const chunkWorldZ = gz * BLOCK_SIZE;

  function addTree(parent: THREE.Group, x: number, z: number, scale: number, variant: number) {
    const treeKind = variant % 3;
    const trunk = new THREE.Mesh(cylGeo, matWood);
    trunk.scale.set(0.45 * scale, 2.4 * scale, 0.45 * scale);
    trunk.position.set(x, 1.2 * scale, z);
    trunk.userData.solid = { halfW: 0.34 * scale, halfD: 0.34 * scale, walkThru: true };
    parent.add(trunk);
    // Low soil pit under the trunk
    const pit = new THREE.Mesh(boxGeo, matMulch);
    pit.scale.set(1.3 * scale, 0.3, 1.3 * scale);
    pit.position.set(x, 0.14, z);
    parent.add(pit);

    const foliageGroup = new THREE.Group();
    foliageGroup.position.set(x, 2.2 * scale, z);
    if (treeKind === 0) {
      const canopyMat = variant % 2 === 0 ? matFoliage1 : matLeafDark;
      const crown1 = new THREE.Mesh(coneGeo, canopyMat);
      crown1.scale.set(2.8 * scale, 3.4 * scale, 2.8 * scale);
      crown1.position.set(0, 1.3 * scale, 0);
      foliageGroup.add(crown1);
      const crown2 = new THREE.Mesh(coneGeo, canopyMat);
      crown2.scale.set(2.1 * scale, 2.6 * scale, 2.1 * scale);
      crown2.position.set(0, 2.9 * scale, 0);
      foliageGroup.add(crown2);
    } else if (treeKind === 1) {
      const canopyMat = variant % 4 === 1 ? matFoliage2 : matLeafDark;
      const mainCrown = new THREE.Mesh(sphereGeo, canopyMat);
      mainCrown.scale.set(3.4 * scale, 2.7 * scale, 3.4 * scale);
      mainCrown.position.set(0, 1.4 * scale, 0);
      foliageGroup.add(mainCrown);
      const subCrown1 = new THREE.Mesh(sphereGeo, matFoliage1);
      subCrown1.scale.set(2.3 * scale, 2 * scale, 2.3 * scale);
      subCrown1.position.set(0.85 * scale, 1 * scale, 0.55 * scale);
      foliageGroup.add(subCrown1);
      const subCrown2 = new THREE.Mesh(sphereGeo, canopyMat);
      subCrown2.scale.set(2.1 * scale, 1.9 * scale, 2.1 * scale);
      subCrown2.position.set(-0.8 * scale, 1.15 * scale, -0.5 * scale);
      foliageGroup.add(subCrown2);
    } else {
      const blossomMat =
        variant % 2 === 0
          ? matLeafAutumn
          : new THREE.MeshStandardMaterial({ color: 16020150, roughness: 0.88 });
      const crown = new THREE.Mesh(sphereGeo, blossomMat);
      crown.scale.set(2.7 * scale, 2.3 * scale, 2.7 * scale);
      crown.position.set(0, 1 * scale, 0);
      foliageGroup.add(crown);
    }
    parent.add(foliageGroup);
    swayingTrees.push({
      crown: foliageGroup,
      baseX: x,
      baseZ: z,
      phase: (x * 0.37 + z * 0.53 + variant) % (Math.PI * 2),
    });
  }

  function addGrassTuft(parent: THREE.Group, x: number, z: number) {
    const patch = new THREE.Group();
    patch.position.set(x, 0.2, z);
    const blades: readonly [number, number, number, number][] = [
      [0, 0, 0.42, 0.52],
      [0.24, 0.14, 0.34, 0.42],
      [-0.22, 0.18, 0.36, 0.46],
      [0.12, -0.22, 0.32, 0.38],
    ];
    blades.forEach(([bx, bz, bw, bh], i) => {
      const blade = new THREE.Mesh(coneGeo, i % 2 === 0 ? matFoliage2 : matFoliage1);
      blade.scale.set(bw, bh, bw);
      blade.position.set(bx, bh * 0.5, bz);
      patch.add(blade);
    });
    parent.add(patch);
  }

  function addFlowerBed(parent: THREE.Group, x: number, z: number, w: number, d: number, seed: number) {
    const bed = new THREE.Group();
    bed.position.set(x, 0.21, z);
    const border = new THREE.Mesh(boxGeo, matStone);
    border.scale.set(w + 0.28, 0.22, d + 0.28);
    border.position.set(0, 0.11, 0);
    bed.add(border);
    const soil = new THREE.Mesh(boxGeo, matMulch);
    soil.scale.set(w, 0.22, d);
    soil.position.set(0, 0.1, 0);
    bed.add(soil);
    const palette = [16007006, 16436245, 11032055, 16347926, 3718648, 15485081];
    const cols = Math.max(2, Math.floor(w / 0.55));
    const rows = Math.max(2, Math.floor(d / 0.55));
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const fx = -w * 0.4 + (c / Math.max(1, cols - 1)) * w * 0.8;
        const fz = -d * 0.4 + (r / Math.max(1, rows - 1)) * d * 0.8;
        const stem = new THREE.Mesh(cylGeo, matFoliage1);
        stem.scale.set(0.08, 0.28, 0.08);
        stem.position.set(fx, 0.28, fz);
        bed.add(stem);
        const colorHex = palette[Math.floor((seed * 19 + r * 3 + c * 5) % palette.length)];
        const bloom = new THREE.Mesh(
          sphereGeo,
          new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.8 }),
        );
        bloom.scale.set(0.26, 0.2, 0.26);
        bloom.position.set(fx, 0.44, fz);
        bed.add(bloom);
      }
    }
    // Occasional fluttering butterflies drifting above suburban flower beds
    if (seed > 0.35) {
      const bfColors = [16766720, 16748544, 16777215, 11788031, 16750016];
      const bfCount = seed > 0.72 ? 2 : 1;
      for (let bi = 0; bi < bfCount; bi++) {
        const bfGroup = new THREE.Group();
        const wingMat = new THREE.MeshBasicMaterial({
          color: bfColors[Math.floor((seed * 13 + bi * 3) % bfColors.length)],
          side: THREE.DoubleSide,
        });
        const lWing = new THREE.Mesh(boxGeo, wingMat);
        lWing.scale.set(0.16, 0.01, 0.12);
        lWing.position.set(-0.08, 0, 0);
        bfGroup.add(lWing);
        const rWing = new THREE.Mesh(boxGeo, wingMat);
        rWing.scale.set(0.16, 0.01, 0.12);
        rWing.position.set(0.08, 0, 0);
        bfGroup.add(rWing);
        const bx = (bi === 0 ? -0.25 : 0.35) * Math.min(1, w * 0.5);
        const bz = (bi === 0 ? 0.15 : -0.2) * Math.min(1, d * 0.5);
        const by = 0.85 + bi * 0.22;
        bfGroup.position.set(bx, by, bz);
        bed.add(bfGroup);
        butterflies.push({
          group: bfGroup,
          leftWing: lWing,
          rightWing: rWing,
          baseX: bx,
          baseY: by,
          baseZ: bz,
          phase: seed * 10 + bi * 2.4,
          speed: 1.5 + bi * 0.35,
        });
      }
    }
    parent.add(bed);
  }

  function addVegetableGarden(parent: THREE.Group, x: number, z: number, seed: number) {
    const garden = new THREE.Group();
    garden.position.set(x, 0.21, z);
    garden.userData.solid = { halfW: 1.7, halfD: 1.2, top: 0.85, walkThru: true };
    const frame = new THREE.Mesh(boxGeo, matWood);
    frame.scale.set(3.4, 0.32, 2.4);
    frame.position.set(0, 0.14, 0);
    garden.add(frame);
    const dirt = new THREE.Mesh(boxGeo, matSoil);
    dirt.scale.set(3.15, 0.34, 2.15);
    dirt.position.set(0, 0.15, 0);
    garden.add(dirt);
    const cropColors = [4906624, 16347926, 15680580];
    for (let row = -1; row <= 1; row++) {
      for (let col = -2; col <= 2; col++) {
        const px = col * 0.55;
        const pz = row * 0.62;
        const leaf = new THREE.Mesh(sphereGeo, matFoliage2);
        leaf.scale.set(0.36, 0.28, 0.36);
        leaf.position.set(px, 0.38, pz);
        garden.add(leaf);
        if (row === 1 || (seed > 0.5 && row === 0)) {
          const stake = new THREE.Mesh(cylGeo, matWood);
          stake.scale.set(0.05, 0.85, 0.05);
          stake.position.set(px, 0.62, pz);
          garden.add(stake);
          const fruit = new THREE.Mesh(
            sphereGeo,
            new THREE.MeshStandardMaterial({
              color: cropColors[(row + 1) % cropColors.length],
              roughness: 0.75,
            }),
          );
          fruit.scale.set(0.16, 0.16, 0.16);
          fruit.position.set(px + 0.08, 0.56, pz);
          garden.add(fruit);
        }
      }
    }
    parent.add(garden);
  }

  function addLawnStatue(parent: THREE.Group, x: number, z: number, variant: number) {
    const statue = new THREE.Group();
    statue.position.set(x, 0.21, z);
    statue.userData.solid = { halfW: 0.62, halfD: 0.62, walkThru: true };
    if (variant % 3 === 0) {
      const base = new THREE.Mesh(cylGeo, matStone);
      base.scale.set(0.65, 0.18, 0.65);
      base.position.set(0, 0.09, 0);
      statue.add(base);
      const pedestal = new THREE.Mesh(cylGeo, matStone);
      pedestal.scale.set(0.24, 0.82, 0.24);
      pedestal.position.set(0, 0.52, 0);
      statue.add(pedestal);
      const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.32, 0.22, 12), matStone);
      bowl.position.set(0, 0.98, 0);
      statue.add(bowl);
      const bathWater = new THREE.Mesh(new THREE.CylinderGeometry(0.54, 0.54, 0.05, 12), matWater);
      bathWater.position.set(0, 1.08, 0);
      statue.add(bathWater);
    } else if (variant % 3 === 1) {
      const plinth = new THREE.Mesh(cylGeo, matStone);
      plinth.scale.set(0.5, 0.16, 0.5);
      plinth.position.set(0, 0.08, 0);
      statue.add(plinth);
      const coat = new THREE.Mesh(cylGeo, new THREE.MeshStandardMaterial({ color: 2450411, roughness: 0.8 }));
      coat.scale.set(0.34, 0.45, 0.34);
      coat.position.set(0, 0.38, 0);
      statue.add(coat);
      const beard = new THREE.Mesh(sphereGeo, matWallWhite);
      beard.scale.set(0.28, 0.26, 0.26);
      beard.position.set(0, 0.64, 0.04);
      statue.add(beard);
      const hat = new THREE.Mesh(coneGeo, matHydrant);
      hat.scale.set(0.32, 0.48, 0.32);
      hat.position.set(0, 0.94, 0);
      statue.add(hat);
    } else {
      const pedestal = new THREE.Mesh(boxGeo, matStone);
      pedestal.scale.set(0.52, 0.78, 0.52);
      pedestal.position.set(0, 0.39, 0);
      statue.add(pedestal);
      const globe = new THREE.Mesh(
        sphereGeo,
        new THREE.MeshStandardMaterial({
          color: 3718648,
          emissive: 165063,
          emissiveIntensity: 0.25,
          roughness: 0.3,
        }),
      );
      globe.scale.set(0.46, 0.46, 0.46);
      globe.position.set(0, 0.98, 0);
      statue.add(globe);
    }
    parent.add(statue);
  }

  function addParkedDrivewayCar(parent: THREE.Group, x: number, z: number, rotY: number, seed: number) {
    const parkedColors = [2450411, 16317180, 4674921, 366185, 14251782, 8141549, 959977];
    const col = parkedColors[Math.floor(seed * parkedColors.length) % parkedColors.length];
    const car = buildTrafficMesh(assets, seed > 0.55 ? 'pickup' : 'sedan', col, Math.floor(seed * 10)).group;
    car.scale.setScalar(0.92);
    car.position.set(x, 0.21, z);
    car.rotation.y = rotY;
    car.userData.solid = { halfW: 1.2, halfD: 2.35 };
    parent.add(car);
  }

  function addSuburbanPond(parent: THREE.Group, x: number, z: number, rx: number, rz: number) {
    const pond = new THREE.Group();
    pond.position.set(x, 0.2, z);
    pond.userData.solid = { halfW: rx + 0.45, halfD: rz + 0.45 };
    const bank = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.16, 18), matStone);
    bank.scale.set(rx + 0.55, 1, rz + 0.55);
    bank.position.set(0, 0.06, 0);
    pond.add(bank);
    const water = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.18, 18), matWater);
    water.scale.set(rx, 1, rz);
    water.position.set(0, 0.08, 0);
    pond.add(water);
    for (let i = 0; i < 6; i++) {
      const ang = (i / 6) * Math.PI * 2 + 0.3;
      const boulder = new THREE.Mesh(sphereGeo, matStone);
      boulder.scale.set(0.75 + (i % 2) * 0.35, 0.45, 0.65);
      boulder.position.set(Math.cos(ang) * (rx + 0.25), 0.2, Math.sin(ang) * (rz + 0.25));
      pond.add(boulder);
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.04, 10), matFoliage2);
      pad.position.set(Math.cos(ang + 0.4) * (rx * 0.55), 0.18, Math.sin(ang + 0.4) * (rz * 0.55));
      pond.add(pad);
    }
    parent.add(pond);
  }

  function addParkBench(
    parent: THREE.Group,
    x: number,
    z: number,
    rotY: number,
    withNpc = true,
    seed = 0.5,
    baseY = 0.2,
  ) {
    const bench = new THREE.Group();
    bench.position.set(x, baseY, z);
    bench.rotation.y = rotY;
    bench.userData.solid = { halfW: 1.1, halfD: 0.42, top: 0.95, walkThru: true };
    if (interactables) {
      const marker = new THREE.Group();
      marker.userData.keep = true;
      // Sit on the free side of the bench, away from the NPC
      marker.position.set(withNpc ? (seed > 0.5 ? -0.62 : 0.62) : 0, 0.48, 0.02);
      bench.add(marker);
      interactables.push({ kind: 'bench', marker, label: 'Sit on bench' });
    }
    const seat = new THREE.Mesh(boxGeo, matWood);
    seat.scale.set(2.1, 0.12, 0.62);
    seat.position.set(0, 0.48, 0);
    bench.add(seat);
    const back = new THREE.Mesh(boxGeo, matWood);
    back.scale.set(2.1, 0.45, 0.1);
    back.position.set(0, 0.78, -0.26);
    back.rotation.x = -0.18;
    bench.add(back);
    for (const lx of [-0.85, 0.85]) {
      const leg = new THREE.Mesh(boxGeo, matPole);
      leg.scale.set(0.12, 0.48, 0.56);
      leg.position.set(lx, 0.24, 0);
      bench.add(leg);
    }
    parent.add(bench);
    if (withNpc) {
      const seatShift = seed > 0.5 ? 0.42 : -0.42;
      addSeatedBenchPerson(
        assets,
        seatedBenchNpcs,
        parent,
        x + Math.cos(rotY) * seatShift,
        z - Math.sin(rotY) * seatShift,
        rotY,
        seed,
        baseY,
      );
    }
  }

  function addBushCluster(parent: THREE.Group, x: number, z: number, seed: number) {
    const bush = new THREE.Group();
    bush.position.set(x, 0.2, z);
    bush.userData.solid = { halfW: 0.95, halfD: 0.85, top: 1.05, walkThru: true };
    const offsets: readonly [number, number, number][] = [
      [0, 0, 1.15],
      [0.65, 0.25, 0.88],
      [-0.58, 0.32, 0.92],
      [0.15, -0.52, 0.82],
    ];
    offsets.forEach(([bx, bz, sc], idx) => {
      const shrub = new THREE.Mesh(sphereGeo, idx % 2 === 0 ? matFoliage1 : matFoliage2);
      shrub.scale.set(sc * 1.25, sc * 0.95, sc * 1.25);
      shrub.position.set(bx, sc * 0.42, bz);
      bush.add(shrub);
    });
    if (seed > 0.55) {
      addFlowerBed(parent, x + 1.4, z + 0.8, 1.6, 0.9, seed);
    }
    parent.add(bush);
  }

  const swingXConst = -2.2;

  function addSuburbanPlayground(parent: THREE.Group, x: number, z: number, seed: number) {
    const pg = new THREE.Group();
    pg.position.set(x, 0.2, z);
    // Only the swing frames and the tower block you; the pad and slide stay open
    for (const [sx, sz, hw, hd, wt] of [
      [swingXConst - 1.7, -1.2, 0.3, 0.85, true],
      [swingXConst + 1.7, -1.2, 0.3, 0.85, true],
      [2.1, 0.6, 0.95, 0.95, false],
    ] as const) {
      const marker = new THREE.Group();
      marker.position.set(sx, 0, sz);
      marker.userData.solid = { halfW: hw, halfD: hd, walkThru: wt };
      pg.add(marker);
    }
    const pad = new THREE.Mesh(boxGeo, matMulch);
    pad.scale.set(9.2, 0.08, 7.6);
    pad.position.set(0, 0.04, 0);
    pg.add(pad);
    const swingX = -2.2;
    const topBar = new THREE.Mesh(cylGeo, matHydrant);
    topBar.rotation.z = Math.PI / 2;
    topBar.scale.set(0.14, 3.6, 0.14);
    topBar.position.set(swingX, 2.75, -1.2);
    pg.add(topBar);
    for (const endX of [swingX - 1.7, swingX + 1.7]) {
      for (const sZ of [-0.32, 0.32]) {
        const leg = new THREE.Mesh(cylGeo, matPole);
        leg.scale.set(0.11, 2.9, 0.11);
        leg.position.set(endX, 1.4, -1.2 + sZ);
        leg.rotation.x = sZ > 0 ? -0.22 : 0.22;
        pg.add(leg);
      }
    }
    for (let si = 0; si < 2; si++) {
      const seatOff = si === 0 ? -0.7 : 0.7;
      const swingPivot = new THREE.Group();
      swingPivot.position.set(swingX + seatOff, 2.75, -1.2);
      const chain1 = new THREE.Mesh(cylGeo, matPole);
      chain1.scale.set(0.03, 1.95, 0.03);
      chain1.position.set(-0.22, -1.0, 0);
      swingPivot.add(chain1);
      const chain2 = new THREE.Mesh(cylGeo, matPole);
      chain2.scale.set(0.03, 1.95, 0.03);
      chain2.position.set(0.22, -1.0, 0);
      swingPivot.add(chain2);
      const seat = new THREE.Mesh(boxGeo, matNeonGold);
      seat.scale.set(0.55, 0.08, 0.26);
      seat.position.set(0, -1.97, 0);
      swingPivot.add(seat);
      pg.add(swingPivot);
      const seatRec: SwingingSeat = {
        pivot: swingPivot,
        phase: seed * Math.PI * 2 + si * 1.9,
        amp: 0.22 + (si % 2) * 0.08,
        speed: 1.65 + (si % 2) * 0.22,
      };
      swingingSeats.push(seatRec);
      if (interactables) {
        const seatMarker = new THREE.Group();
        seatMarker.userData.keep = true;
        seatMarker.position.set(swingX + seatOff, 0.95, -1.2);
        pg.add(seatMarker);
        interactables.push({ kind: 'swing', marker: seatMarker, swing: seatRec, label: 'Ride the swing' });
      }
    }
    const towerX = 2.1;
    const towerZ = 0.6;
    const platform = new THREE.Mesh(boxGeo, matWood);
    platform.scale.set(1.8, 0.16, 1.8);
    platform.position.set(towerX, 1.65, towerZ);
    pg.add(platform);
    for (const px of [-0.8, 0.8]) {
      for (const pz of [-0.8, 0.8]) {
        const post = new THREE.Mesh(boxGeo, matWood);
        post.scale.set(0.16, 2.9, 0.16);
        post.position.set(towerX + px, 1.45, towerZ + pz);
        pg.add(post);
      }
    }
    const canopy = new THREE.Mesh(coneGeo, seed > 0.5 ? matHydrant : matNeonCyan);
    canopy.scale.set(2.4, 1.05, 2.4);
    canopy.position.set(towerX, 3.35, towerZ);
    pg.add(canopy);
    const chute = new THREE.Mesh(boxGeo, new THREE.MeshStandardMaterial({ color: 16436245, roughness: 0.45 }));
    chute.scale.set(0.85, 0.14, 2.9);
    chute.position.set(towerX, 0.84, towerZ + 1.9);
    chute.rotation.x = 0.54;
    pg.add(chute);
    parent.add(pg);
  }

  function fillSuburbanGreenSpace(
    parent: THREE.Group,
    colliders: ColliderBox[],
    cx: number,
    cz: number,
    lx: number,
    lz: number,
    seed: number,
    variantIdx: number,
  ) {
    const featureType = variantIdx % 3;
    if (featureType === 0) {
      addSuburbanPond(parent, lx - 1.5, lz - 1, 4.4, 3.3);
      addParkBench(parent, lx + 4.4, lz + 2.2, -0.5, true, seed);
      addBushCluster(parent, lx + 4.8, lz - 3.6, seed);
      addTree(parent, lx - 6.8, lz + 4.6, 1.15, variantIdx);
      addTree(parent, lx + 6.4, lz - 5.2, 1.05, variantIdx + 1);
      addGrassTuft(parent, lx - 5.2, lz - 5.5);
      addGrassTuft(parent, lx + 2.4, lz + 5.6);
      colliders.push({
        minX: cx + lx - 5.6,
        maxX: cx + lx + 2.8,
        minZ: cz + lz - 4.2,
        maxZ: cz + lz + 2.4,
      });
    } else if (featureType === 1) {
      addSuburbanPlayground(parent, lx, lz, seed);
      addParkBench(parent, lx - 5.8, lz + 3.4, 0.45, true, 1 - seed);
      addBushCluster(parent, lx + 5.8, lz - 3.4, seed);
      addTree(parent, lx - 6.4, lz - 4.8, 1.1, variantIdx + 2);
      addTree(parent, lx + 6.2, lz + 4.8, 0.98, variantIdx);
      addGrassTuft(parent, lx + 0.5, lz - 5.6);
      colliders.push({
        minX: cx + lx - 4.4,
        maxX: cx + lx + 4.4,
        minZ: cz + lz - 3.6,
        maxZ: cz + lz + 3.6,
      });
    } else {
      const groveOffsets: readonly [number, number, number][] = [
        [-5.2, -4.5, 1.25],
        [4.8, -4.2, 1.15],
        [-4.6, 4.6, 1.05],
        [5.1, 4.4, 1.2],
        [0.2, -1.2, 1.3],
        [-1.8, 2.4, 0.95],
      ];
      groveOffsets.forEach(([ox, oz, sc], idx) => {
        addTree(parent, lx + ox, lz + oz, sc, variantIdx + idx);
      });
      addBushCluster(parent, lx + 2.6, lz + 1.4, seed);
      addBushCluster(parent, lx - 2.8, lz - 2.2, 1 - seed);
      addFlowerBed(parent, lx + 0.8, lz + 5.2, 3, 1.2, seed);
      addPicnicTable(parent, lx - 0.4, lz + 2.6, (seed - 0.5) * 0.8, seed > 0.45);
      addGrassTuft(parent, lx - 5.8, lz + 0.4);
      addGrassTuft(parent, lx + 5.8, lz - 0.6);
    }
  }

  function addBackyardPool(parent: THREE.Group, x: number, z: number) {
    const pool = new THREE.Group();
    pool.position.set(x, 0.21, z);
    pool.userData.solid = { halfW: 2.4, halfD: 1.55 };
    const coping = new THREE.Mesh(boxGeo, matStone);
    coping.scale.set(4.8, 0.14, 3.1);
    coping.position.set(0, 0.05, 0);
    pool.add(coping);
    const water = new THREE.Mesh(boxGeo, matWater);
    water.scale.set(4.1, 0.16, 2.4);
    water.position.set(0, 0.06, 0);
    pool.add(water);
    // Two little poolside lounge chairs
    const chairMat = new THREE.MeshStandardMaterial({ color: 16119285, roughness: 0.7 });
    const towelMat = new THREE.MeshStandardMaterial({ color: 16347926, roughness: 0.85 });
    for (const cx of [-1.2, 0.9]) {
      const chair = new THREE.Mesh(boxGeo, chairMat);
      chair.scale.set(0.75, 0.18, 1.45);
      chair.position.set(cx, 0.22, -2.15);
      pool.add(chair);
      const back = new THREE.Mesh(boxGeo, towelMat);
      back.scale.set(0.68, 0.12, 0.58);
      back.position.set(cx, 0.42, -2.6);
      back.rotation.x = 0.62;
      pool.add(back);
    }
    parent.add(pool);
  }

  function addPatioDeckPergola(parent: THREE.Group, x: number, z: number) {
    const deck = new THREE.Group();
    deck.position.set(x, 0.21, z);
    deck.userData.solid = { halfW: 2.35, halfD: 1.65 };
    const floor = new THREE.Mesh(boxGeo, matWood);
    floor.scale.set(4.6, 0.18, 3.2);
    floor.position.set(0, 0.08, 0);
    deck.add(floor);
    for (const px of [-2.0, 2.0]) {
      for (const pz of [-1.3, 1.3]) {
        const post = new THREE.Mesh(boxGeo, matWood);
        post.scale.set(0.16, 2.45, 0.16);
        post.position.set(px, 1.3, pz);
        deck.add(post);
      }
    }
    for (const bz of [-1.3, 1.3]) {
      const beam = new THREE.Mesh(boxGeo, matWood);
      beam.scale.set(4.6, 0.16, 0.18);
      beam.position.set(0, 2.55, bz);
      deck.add(beam);
    }
    for (let s = -1.8; s <= 1.8; s += 0.6) {
      const slat = new THREE.Mesh(boxGeo, matWood);
      slat.scale.set(0.12, 0.1, 3.0);
      slat.position.set(s, 2.68, 0);
      deck.add(slat);
    }
    const table = new THREE.Mesh(boxGeo, matStone);
    table.scale.set(1.4, 0.12, 0.9);
    table.position.set(0, 0.78, 0);
    deck.add(table);
    const tLeg = new THREE.Mesh(cylGeo, matPole);
    tLeg.scale.set(0.16, 0.66, 0.16);
    tLeg.position.set(0, 0.44, 0);
    deck.add(tLeg);
    // Warm string lights draped overhead across the pergola (glows at sunset & night)
    for (const sz of [-1.05, -0.35, 0.35, 1.05]) {
      const wire = new THREE.Mesh(cylGeo, polBlack);
      wire.rotation.z = Math.PI / 2;
      wire.scale.set(0.018, 4.0, 0.018);
      wire.position.set(0, 2.48, sz);
      deck.add(wire);
      for (let bx = -1.6; bx <= 1.6; bx += 0.8) {
        const sag = (1 - (bx * bx) / 3.2) * 0.18;
        const bulb = new THREE.Mesh(sphereGeo, matStringLight);
        bulb.scale.set(0.1, 0.12, 0.1);
        bulb.position.set(bx, 2.44 - sag, sz);
        deck.add(bulb);
      }
    }
    // Classic backyard dome kettle grill beside the patio deck
    const grill = new THREE.Group();
    grill.position.set(2.05, 0.18, 0.95);
    for (let li = 0; li < 3; li++) {
      const ang = (li * Math.PI * 2) / 3;
      const gLeg = new THREE.Mesh(cylGeo, matPole);
      gLeg.scale.set(0.04, 0.65, 0.04);
      gLeg.position.set(Math.cos(ang) * 0.22, 0.32, Math.sin(ang) * 0.22);
      gLeg.rotation.z = -Math.cos(ang) * 0.18;
      gLeg.rotation.x = Math.sin(ang) * 0.18;
      grill.add(gLeg);
    }
    const kettle = new THREE.Mesh(sphereGeo, polBlack);
    kettle.scale.set(0.62, 0.56, 0.62);
    kettle.position.set(0, 0.72, 0);
    grill.add(kettle);
    const rimRing = new THREE.Mesh(cylGeo, matStone);
    rimRing.scale.set(0.64, 0.04, 0.64);
    rimRing.position.set(0, 0.72, 0);
    grill.add(rimRing);
    const handle = new THREE.Mesh(boxGeo, matWood);
    handle.scale.set(0.24, 0.05, 0.06);
    handle.position.set(0, 1.02, 0);
    grill.add(handle);
    deck.add(grill);
    parent.add(deck);
  }

  function addLawnSprinkler(parent: THREE.Group, x: number, z: number, seed: number) {
    const sp = new THREE.Group();
    sp.position.set(x, 0.21, z);
    const base = new THREE.Mesh(cylGeo, matFoliage1);
    base.scale.set(0.28, 0.06, 0.28);
    base.position.set(0, 0.03, 0);
    sp.add(base);
    const head = new THREE.Group();
    head.position.set(0, 0.14, 0);
    const riser = new THREE.Mesh(cylGeo, matNeonGold);
    riser.scale.set(0.06, 0.18, 0.06);
    head.add(riser);
    const jetGroup = new THREE.Group();
    for (const side of [-1, 1]) {
      const nozzle = new THREE.Mesh(boxGeo, matNeonGold);
      nozzle.scale.set(0.18, 0.05, 0.05);
      nozzle.position.set(side * 0.08, 0.06, 0);
      head.add(nozzle);
      // Translucent arcing water spray droplets
      for (let d = 1; d <= 5; d++) {
        const drop = new THREE.Mesh(sphereGeo, matSprinklerWater);
        const t = d / 5;
        drop.scale.set(0.09 + t * 0.12, 0.06 + t * 0.06, 0.09 + t * 0.12);
        drop.position.set(side * (0.28 + t * 2.15), 0.1 + Math.sin(t * Math.PI) * 0.92, 0);
        jetGroup.add(drop);
      }
    }
    head.add(jetGroup);
    sp.add(head);
    parent.add(sp);
    sprinklers.push({
      head,
      jetGroup,
      phase: seed * Math.PI * 2,
      speed: 2.3 + (seed % 0.4) * 1.6,
    });
  }

  function addPicnicTable(parent: THREE.Group, x: number, z: number, rotY: number, withUmbrella: boolean) {
    const pt = new THREE.Group();
    pt.position.set(x, 0.21, z);
    pt.rotation.y = rotY;
    pt.userData.solid = { halfW: 1.15, halfD: 1.05, top: 0.95, walkThru: true };
    const top = new THREE.Mesh(boxGeo, matWood);
    top.scale.set(2.2, 0.09, 0.95);
    top.position.set(0, 0.72, 0);
    pt.add(top);
    const cloth = new THREE.Mesh(
      boxGeo,
      new THREE.MeshStandardMaterial({ color: 14427686, roughness: 0.85 }),
    );
    cloth.scale.set(1.5, 0.11, 1.0);
    cloth.position.set(0, 0.72, 0);
    pt.add(cloth);
    for (const bz of [-0.72, 0.72]) {
      const bench = new THREE.Mesh(boxGeo, matWood);
      bench.scale.set(2.15, 0.08, 0.34);
      bench.position.set(0, 0.42, bz);
      pt.add(bench);
    }
    for (const lx of [-0.78, 0.78]) {
      const leg = new THREE.Mesh(boxGeo, matWood);
      leg.scale.set(0.12, 0.72, 1.0);
      leg.position.set(lx, 0.36, 0);
      pt.add(leg);
      const brace = new THREE.Mesh(boxGeo, matWood);
      brace.scale.set(0.1, 0.08, 1.62);
      brace.position.set(lx, 0.34, 0);
      pt.add(brace);
    }
    if (withUmbrella) {
      const uPole = new THREE.Mesh(cylGeo, matPole);
      uPole.scale.set(0.06, 2.2, 0.06);
      uPole.position.set(0, 1.15, 0);
      pt.add(uPole);
      const canopy = new THREE.Mesh(
        coneGeo,
        new THREE.MeshStandardMaterial({ color: 16436245, roughness: 0.75 }),
      );
      canopy.scale.set(2.8, 0.65, 2.8);
      canopy.position.set(0, 2.35, 0);
      pt.add(canopy);
    }
    parent.add(pt);
  }

  function addGarageSaleTable(parent: THREE.Group, x: number, z: number, rotY: number, seed: number) {
    const gs = new THREE.Group();
    gs.position.set(x, 0.21, z);
    gs.rotation.y = rotY;
    gs.userData.solid = { halfW: 1.1, halfD: 0.6, top: 0.9, walkThru: true };
    const clothColors = [16436245, 3900150, 15485081, 16317180];
    const tCloth = new THREE.Mesh(
      boxGeo,
      new THREE.MeshStandardMaterial({
        color: clothColors[Math.floor(seed * clothColors.length) % clothColors.length],
        roughness: 0.85,
      }),
    );
    tCloth.scale.set(2.1, 0.08, 0.9);
    tCloth.position.set(0, 0.76, 0);
    gs.add(tCloth);
    for (const [lx, lz] of [
      [-0.92, -0.34],
      [0.92, -0.34],
      [-0.92, 0.34],
      [0.92, 0.34],
    ] as const) {
      const leg = new THREE.Mesh(cylGeo, matPole);
      leg.scale.set(0.04, 0.74, 0.04);
      leg.position.set(lx, 0.37, lz);
      gs.add(leg);
    }
    // Cardboard box, stack of books, and vintage lamp on table
    const boxMat = new THREE.MeshStandardMaterial({ color: 13275743, roughness: 0.92 });
    const cBox = new THREE.Mesh(boxGeo, boxMat);
    cBox.scale.set(0.5, 0.3, 0.42);
    cBox.position.set(-0.62, 0.95, 0.04);
    gs.add(cBox);
    const books = new THREE.Mesh(
      boxGeo,
      new THREE.MeshStandardMaterial({ color: 2450411, roughness: 0.85 }),
    );
    books.scale.set(0.32, 0.16, 0.24);
    books.position.set(0.06, 0.88, -0.05);
    gs.add(books);
    const lampBase = new THREE.Mesh(cylGeo, matNeonGold);
    lampBase.scale.set(0.14, 0.32, 0.14);
    lampBase.position.set(0.65, 0.96, 0);
    gs.add(lampBase);
    const lampShade = new THREE.Mesh(
      coneGeo,
      new THREE.MeshStandardMaterial({ color: 16708551, roughness: 0.75 }),
    );
    lampShade.scale.set(0.36, 0.24, 0.36);
    lampShade.position.set(0.65, 1.2, 0);
    gs.add(lampShade);
    parent.add(gs);
  }

  function addPorchCat(parent: THREE.Group, x: number, y: number, z: number, seed: number) {
    const catColors = [14842178, 2236962, 10256734, 15263976];
    const catMat = new THREE.MeshStandardMaterial({
      color: catColors[Math.floor(seed * catColors.length) % catColors.length],
      roughness: 0.9,
    });
    const cat = new THREE.Group();
    cat.position.set(x, y, z);
    cat.rotation.y = (seed - 0.5) * 2.2;
    const body = new THREE.Mesh(sphereGeo, catMat);
    body.scale.set(0.36, 0.2, 0.28);
    body.position.set(0, 0.08, 0);
    cat.add(body);
    const cHead = new THREE.Mesh(sphereGeo, catMat);
    cHead.scale.set(0.18, 0.16, 0.18);
    cHead.position.set(0.18, 0.16, 0.04);
    cat.add(cHead);
    for (const ez of [-0.04, 0.1]) {
      const ear = new THREE.Mesh(coneGeo, catMat);
      ear.scale.set(0.06, 0.09, 0.05);
      ear.position.set(0.18, 0.26, ez);
      cat.add(ear);
    }
    const tail = new THREE.Mesh(cylGeo, catMat);
    tail.scale.set(0.05, 0.26, 0.05);
    tail.rotation.z = Math.PI / 2;
    tail.rotation.y = 0.5;
    tail.position.set(-0.22, 0.08, -0.06);
    cat.add(tail);
    parent.add(cat);
  }

  function addTrampoline(parent: THREE.Group, x: number, z: number) {
    const tramp = new THREE.Group();
    tramp.position.set(x, 0.21, z);
    tramp.userData.solid = { halfW: 1.6, halfD: 1.6, top: 0.85, walkThru: true };
    const padMat = new THREE.MeshStandardMaterial({ color: 2450411, roughness: 0.75 });
    const mat = new THREE.Mesh(new THREE.CylinderGeometry(1.45, 1.45, 0.08, 16), polBlack);
    mat.position.set(0, 0.72, 0);
    tramp.add(mat);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.48, 0.14, 6, 18), padMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(0, 0.72, 0);
    tramp.add(ring);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const leg = new THREE.Mesh(cylGeo, matPole);
      leg.scale.set(0.08, 0.72, 0.08);
      leg.position.set(Math.cos(a) * 1.38, 0.36, Math.sin(a) * 1.38);
      tramp.add(leg);
    }
    parent.add(tramp);
  }

  function addCurbBins(parent: THREE.Group, x: number, z: number) {
    const bins = new THREE.Group();
    bins.position.set(x, 0.2, z);
    bins.userData.solid = { halfW: 0.68, halfD: 0.42, top: 0.95, walkThru: true };
    const binConfigs: readonly [number, number, number][] = [
      [0, 0, 2962235], // charcoal trash
      [0.62, 0.06, 2450411], // blue recycling
    ];
    for (const [bx, bz, col] of binConfigs) {
      const bMat = new THREE.MeshStandardMaterial({ color: col, roughness: 0.72 });
      const body = new THREE.Mesh(boxGeo, bMat);
      body.scale.set(0.46, 0.78, 0.48);
      body.position.set(bx, 0.39, bz);
      bins.add(body);
      const lid = new THREE.Mesh(boxGeo, bMat);
      lid.scale.set(0.5, 0.09, 0.52);
      lid.position.set(bx, 0.82, bz);
      bins.add(lid);
    }
    parent.add(bins);
  }

  function addPicketFenceRun(
    parent: THREE.Group,
    x: number,
    z: number,
    length: number,
    rotY: number,
    fenceMat: THREE.MeshStandardMaterial,
  ) {
    const run = new THREE.Group();
    run.position.set(x, 0.2, z);
    run.rotation.y = rotY;
    run.userData.solid = { halfW: length / 2 + 0.05, halfD: 0.16, top: 0.95 };
    const postCount = Math.max(2, Math.round(length / 1.4) + 1);
    for (let i = 0; i < postCount; i++) {
      const px = -length / 2 + (i / (postCount - 1)) * length;
      const post = new THREE.Mesh(boxGeo, fenceMat);
      post.scale.set(0.14, 1.05, 0.14);
      post.position.set(px, 0.52, 0);
      run.add(post);
    }
    for (const ry of [0.34, 0.78]) {
      const rail = new THREE.Mesh(boxGeo, fenceMat);
      rail.scale.set(length, 0.1, 0.07);
      rail.position.set(0, ry, 0);
      run.add(rail);
    }
    const picketCount = Math.max(4, Math.floor(length / 0.45));
    for (let p = 0; p < picketCount; p++) {
      const px = -length / 2 + ((p + 0.5) / picketCount) * length;
      const picket = new THREE.Mesh(boxGeo, fenceMat);
      picket.scale.set(0.11, 0.88, 0.05);
      picket.position.set(px, 0.48, 0.04);
      run.add(picket);
    }
    parent.add(run);
  }

  function addLeafPatch(parent: THREE.Group, x: number, z: number, seed: number) {
    const palette = [14251782, 16096779, 12802079, 15246874];
    for (let i = 0; i < 9; i++) {
      const ang = (i / 9) * Math.PI * 2 + seed * 4;
      const rad = 0.25 + ((i * 37) % 10) * 0.14;
      const leaf = new THREE.Mesh(
        boxGeo,
        new THREE.MeshStandardMaterial({ color: palette[i % palette.length], roughness: 0.92 }),
      );
      leaf.scale.set(0.26, 0.025, 0.18);
      leaf.position.set(x + Math.cos(ang) * rad, 0.196, z + Math.sin(ang) * rad);
      leaf.rotation.y = ang;
      parent.add(leaf);
    }
  }

  function addLemonadeStand(parent: THREE.Group, x: number, z: number, rotY: number) {
    const stand = new THREE.Group();
    stand.position.set(x, 0.2, z);
    stand.rotation.y = rotY;
    stand.userData.solid = { halfW: 1.05, halfD: 0.55 };
    if (interactables) {
      const marker = new THREE.Group();
      marker.userData.keep = true;
      marker.position.set(0, 0.25, 0.95);
      stand.add(marker);
      interactables.push({ kind: 'stand', marker, label: 'Buy lemonade ($2)' });
    }
    // Kid running the stand, standing behind the counter and waving
    const kid = buildPedestrianMesh(assets, 3 + (Math.abs(Math.floor(x * 7 + z * 13)) % 6), { isChild: true });
    kid.group.position.set(0, 0, -0.78);
    kid.group.userData.keep = true;
    stand.add(kid.group);
    if (seatedBenchNpcs) {
      seatedBenchNpcs.push({
        mesh: kid.group,
        head: kid.head,
        rightArm: kid.rightArm,
        offsetX: 0,
        offsetZ: 0,
        rotY: 0,
        phase: 0.4 + (Math.abs(x + z) % 3),
      });
    }
    const base = new THREE.Mesh(boxGeo, matWood);
    base.scale.set(1.9, 0.9, 0.85);
    base.position.set(0, 0.45, 0);
    stand.add(base);
    const counter = new THREE.Mesh(boxGeo, matWallWhite);
    counter.scale.set(2.05, 0.09, 0.95);
    counter.position.set(0, 0.94, 0);
    stand.add(counter);
    const signTex = createRectSignTexture(
      1.65,
      0.45,
      (ctx, cw, ch) => {
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(0, 0, cw, ch);
        ctx.strokeStyle = '#713f12';
        ctx.lineWidth = Math.max(6, Math.round(ch * 0.08));
        ctx.strokeRect(8, 8, cw - 16, ch - 16);
        ctx.fillStyle = '#713f12';
        ctx.font = `bold ${Math.round(ch * 0.42)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('LEMONADE · $2', cw / 2, ch / 2 + 2, cw - 40);
      },
      maxAnisotropy,
    );
    const signMat = new THREE.MeshStandardMaterial({ map: signTex, roughness: 0.65 });
    const frontSign = new THREE.Mesh(boxGeo, signMat);
    frontSign.scale.set(1.65, 0.45, 0.05);
    frontSign.position.set(0, 0.52, 0.44);
    stand.add(frontSign);
    for (const px of [-0.88, 0.88]) {
      const post = new THREE.Mesh(boxGeo, matWood);
      post.scale.set(0.1, 2.05, 0.1);
      post.position.set(px, 1.05, -0.32);
      stand.add(post);
    }
    const awningMat = new THREE.MeshStandardMaterial({ color: 16498468, roughness: 0.72 });
    const awning = new THREE.Mesh(boxGeo, awningMat);
    awning.scale.set(2.1, 0.14, 1.15);
    awning.position.set(0, 2.05, 0.08);
    awning.rotation.x = 0.22;
    stand.add(awning);
    const pitcher = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.14, 0.28, 10),
      new THREE.MeshStandardMaterial({ color: 16769024, roughness: 0.25 }),
    );
    pitcher.position.set(-0.32, 1.12, 0.05);
    stand.add(pitcher);
    for (const cx of [0.15, 0.42]) {
      const cup = new THREE.Mesh(cylGeo, matWallWhite);
      cup.scale.set(0.12, 0.14, 0.12);
      cup.position.set(cx, 1.05, 0.12);
      stand.add(cup);
    }
    parent.add(stand);
  }

  function addLittleLibrary(parent: THREE.Group, x: number, z: number, rotY: number) {
    const lib = new THREE.Group();
    lib.position.set(x, 0.2, z);
    lib.rotation.y = rotY;
    lib.userData.solid = { halfW: 0.42, halfD: 0.42, walkThru: true };
    if (interactables) {
      const marker = new THREE.Group();
      marker.userData.keep = true;
      marker.position.set(0, 0.25, 0.85);
      lib.add(marker);
      interactables.push({ kind: 'library', marker, label: 'Read a free book' });
    }
    const post = new THREE.Mesh(boxGeo, matWood);
    post.scale.set(0.14, 1.15, 0.14);
    post.position.set(0, 0.58, 0);
    lib.add(post);
    const boxMat = new THREE.MeshStandardMaterial({ color: 3718648, roughness: 0.75 });
    const cab = new THREE.Mesh(boxGeo, boxMat);
    cab.scale.set(0.72, 0.62, 0.48);
    cab.position.set(0, 1.42, 0);
    lib.add(cab);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(0.58, 0.34, 4), matRoofBrown);
    roof.rotation.y = Math.PI / 4;
    roof.scale.set(1.1, 1, 0.85);
    roof.position.set(0, 1.88, 0);
    lib.add(roof);
    const booksColors = [15680580, 16498468, 2278750, 14870768];
    for (let i = 0; i < 4; i++) {
      const book = new THREE.Mesh(
        boxGeo,
        new THREE.MeshStandardMaterial({ color: booksColors[i], roughness: 0.8 }),
      );
      book.scale.set(0.11, 0.32, 0.28);
      book.position.set(-0.2 + i * 0.13, 1.38, 0.14);
      lib.add(book);
    }
    parent.add(lib);
  }

  function addStreetNameSign(parent: THREE.Group, x: number, z: number, nsName: string, ewName: string) {
    const post = new THREE.Mesh(cylGeo, matPole);
    post.scale.set(0.1, 3.1, 0.1);
    post.position.set(x, 1.55, z);
    post.userData.solid = { halfW: 0.24, halfD: 0.24, walkThru: true };
    parent.add(post);
    const nsMat = getStreetSignMat(nsName, maxAnisotropy, ctx.sharedMats);
    const ewMat = getStreetSignMat(ewName, maxAnisotropy, ctx.sharedMats);
    const blade1 = new THREE.Mesh(boxGeo, nsMat);
    blade1.scale.set(1.75, 0.36, 0.06);
    blade1.position.set(x, 3.05, z);
    parent.add(blade1);
    const blade2 = new THREE.Mesh(boxGeo, ewMat);
    blade2.scale.set(0.06, 0.36, 1.75);
    blade2.position.set(x, 2.68, z);
    parent.add(blade2);
    if (perchSpots && biome === 'suburbs') {
      perchSpots.push({
        owner: parent,
        x: chunkWorldX + x,
        y: 3.31,
        z: chunkWorldZ + z,
        rotY: 0,
      });
    }
  }

  function addUtilityPoleRun(
    parent: THREE.Group,
    x: number,
    zStart: number,
    zEnd: number,
    alongZ: boolean,
  ) {
    const span = 26;
    const steps = Math.max(1, Math.round(Math.abs(zEnd - zStart) / span));
    const pts: [number, number][] = [];
    for (let i = 0; i <= steps; i++) {
      const coord = zStart + ((zEnd - zStart) * i) / steps;
      const px = alongZ ? x : coord;
      const pz = alongZ ? coord : x;
      pts.push([px, pz]);
      const pole = new THREE.Mesh(cylGeo, matWood);
      pole.scale.set(0.24, 7.6, 0.24);
      pole.position.set(px, 3.8, pz);
      pole.userData.solid = { halfW: 0.36, halfD: 0.36, walkThru: true };
      parent.add(pole);
      const crossbar = new THREE.Mesh(boxGeo, matWood);
      crossbar.scale.set(alongZ ? 2.1 : 0.16, 0.16, alongZ ? 0.16 : 2.1);
      crossbar.position.set(px, 7.05, pz);
      parent.add(crossbar);
      if (perchSpots && biome === 'suburbs' && i % 2 === 0) {
        perchSpots.push({
          owner: parent,
          x: chunkWorldX + px + (alongZ ? 0.65 : 0),
          y: 7.21,
          z: chunkWorldZ + pz + (alongZ ? 0 : 0.65),
          rotY: alongZ ? Math.PI / 2 : 0,
        });
      }
    }
    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, z1] = pts[i];
      const [x2, z2] = pts[i + 1];
      for (const off of [-0.75, 0.75]) {
        const ax = alongZ ? x1 + off : x1;
        const az = alongZ ? z1 : z1 + off;
        const bx = alongZ ? x2 + off : x2;
        const bz = alongZ ? z2 : z2 + off;
        const curve = new THREE.QuadraticBezierCurve3(
          new THREE.Vector3(ax, 7.05, az),
          new THREE.Vector3((ax + bx) * 0.5, 6.2, (az + bz) * 0.5),
          new THREE.Vector3(bx, 7.05, bz),
        );
        const wireGeo = new THREE.TubeGeometry(curve, 8, 0.032, 4, false);
        const wire = new THREE.Mesh(wireGeo, polBlack);
        parent.add(wire);
      }
    }
  }

  function addSpeedBump(parent: THREE.Group, x: number, z: number, acrossZ: boolean) {
    const bump = new THREE.Mesh(boxGeo, matAsphalt);
    bump.scale.set(acrossZ ? ROAD_WIDTH - 1.2 : 1.35, 0.1, acrossZ ? 1.35 : ROAD_WIDTH - 1.2);
    bump.position.set(x, 0.03, z);
    parent.add(bump);
    for (let s = -4.2; s <= 4.2; s += 2.1) {
      const stripe = new THREE.Mesh(boxGeo, matYellowLine);
      stripe.scale.set(acrossZ ? 0.65 : 1.2, 0.025, acrossZ ? 1.2 : 0.65);
      stripe.position.set(acrossZ ? x + s : x, 0.088, acrossZ ? z : z + s);
      parent.add(stripe);
    }
    speedBumps.push({
      owner: parent,
      x: gx * BLOCK_SIZE + x,
      z: gz * BLOCK_SIZE + z,
      acrossZ,
      halfWidth: (acrossZ ? ROAD_WIDTH - 1.2 : 1.35) * 0.5,
      halfDepth: (acrossZ ? 1.35 : ROAD_WIDTH - 1.2) * 0.5,
    });
  }

  function buildSuburbanHouse(
    parent: THREE.Group,
    colliders: ColliderBox[],
    worldX: number,
    worldZ: number,
    localX: number,
    localZ: number,
    facingRotY: number,
    seed: number,
    variantIdx: number,
  ) {
    const style = variantIdx % 4;
    const sidingPalettes = [
      [14870768, 16708551, 14412542, 15857145],
      [13761253, 16639626, 14739455, 16574451],
      [16701354, 14870768, 13358561, 16707722],
      [10371896, 8014650, 11817737, 8917815],
    ];
    const palette = sidingPalettes[style];
    const wallColor = palette[Math.floor(seed * palette.length) % palette.length];
    const wallMat = new THREE.MeshStandardMaterial({ color: wallColor, roughness: 0.9 });
    const roofMats = [matSlateRoof, matRoofBrown, matSlateRoof, matRoofTerracotta];
    const roofMat = roofMats[style];
    const trimMat = new THREE.MeshStandardMaterial({ color: 16317180, roughness: 0.85 });

    const houseGroup = new THREE.Group();
    houseGroup.position.set(localX, 0, localZ);
    houseGroup.rotation.y = facingRotY;

    let w = 9;
    let d = 7.4;
    let h = 3.8;
    const garageSide = seed > 0.5 ? 1 : -1;

    if (style === 0) {
      w = 8.6 + (seed % 0.2) * 5;
      d = 7.2;
      h = 6.2;
      const body = new THREE.Mesh(boxGeo, wallMat);
      body.scale.set(w, h, d);
      body.position.set(-garageSide * 1.1, h / 2 + 0.16, -0.4);
      houseGroup.add(body);
      const roof = new THREE.Mesh(new THREE.ConeGeometry(Math.max(w, d) * 0.76, 2.5, 4), roofMat);
      roof.rotation.y = Math.PI / 4;
      roof.scale.set(w / Math.max(w, d), 1, d / Math.max(w, d));
      roof.position.set(-garageSide * 1.1, h + 1.35, -0.4);
      houseGroup.add(roof);
      const chimney = new THREE.Mesh(boxGeo, matBrickRed);
      chimney.scale.set(0.85, h + 2.8, 0.85);
      const chX = -garageSide * (1.1 + w * 0.44);
      chimney.position.set(chX, (h + 2.8) / 2 + 0.16, -0.6);
      houseGroup.add(chimney);
      const chCos = Math.cos(facingRotY);
      const chSin = Math.sin(facingRotY);
      chimneys.push({
        owner: houseGroup,
        x: worldX + chX * chCos + -0.6 * chSin,
        y: h + 3.05,
        z: worldZ - chX * chSin + -0.6 * chCos,
        phase: seed * Math.PI * 2,
      });
      for (const floorY of [2, 4.5]) {
        for (const wx of [-w * 0.3, 0, w * 0.3]) {
          if (floorY < 3 && Math.abs(wx) < 0.5) continue;
          const win = new THREE.Mesh(boxGeo, matGlassLit);
          win.scale.set(1.15, 1.15, 0.15);
          win.position.set(-garageSide * 1.1 + wx, floorY, d / 2 - 0.34);
          houseGroup.add(win);
        }
      }
      const porchDeck = new THREE.Mesh(boxGeo, matStone);
      porchDeck.scale.set(3.2, 0.24, 1.6);
      porchDeck.position.set(-garageSide * 1.1, 0.28, d / 2 + 0.35);
      houseGroup.add(porchDeck);
      const porticoRoof = new THREE.Mesh(coneGeo, roofMat);
      porticoRoof.scale.set(2.4, 0.9, 1.5);
      porticoRoof.position.set(-garageSide * 1.1, 3.15, d / 2 + 0.35);
      houseGroup.add(porticoRoof);
      for (const colX of [-1.25, 1.25]) {
        const col = new THREE.Mesh(cylGeo, trimMat);
        col.scale.set(0.16, 2.4, 0.16);
        col.position.set(-garageSide * 1.1 + colX, 1.55, d / 2 + 0.9);
        houseGroup.add(col);
      }
      const door = new THREE.Mesh(boxGeo, matHydrant);
      door.scale.set(1.05, 2.1, 0.16);
      door.position.set(-garageSide * 1.1, 1.35, d / 2 - 0.34);
      houseGroup.add(door);
    } else if (style === 1) {
      w = 11.2;
      d = 6.8;
      h = 3.5;
      const body = new THREE.Mesh(boxGeo, wallMat);
      body.scale.set(w, h, d);
      body.position.set(-garageSide * 0.8, h / 2 + 0.16, -0.5);
      houseGroup.add(body);
      const roof = new THREE.Mesh(new THREE.ConeGeometry(Math.max(w, d) * 0.75, 2.1, 4), roofMat);
      roof.rotation.y = Math.PI / 4;
      roof.scale.set(w / Math.max(w, d), 1, d / Math.max(w, d));
      roof.position.set(-garageSide * 0.8, h + 1.15, -0.5);
      houseGroup.add(roof);
      const veranda = new THREE.Mesh(boxGeo, matWood);
      veranda.scale.set(w * 0.65, 0.22, 1.7);
      veranda.position.set(-garageSide * 1.5, 0.27, d / 2 + 0.3);
      houseGroup.add(veranda);
      const awning = new THREE.Mesh(boxGeo, roofMat);
      awning.scale.set(w * 0.66, 0.18, 1.85);
      awning.position.set(-garageSide * 1.5, 2.85, d / 2 + 0.35);
      awning.rotation.x = 0.12;
      houseGroup.add(awning);
      for (let p = -2; p <= 2; p++) {
        const post = new THREE.Mesh(boxGeo, trimMat);
        post.scale.set(0.14, 2.5, 0.14);
        post.position.set(-garageSide * 1.5 + p * 1.55, 1.55, d / 2 + 1);
        houseGroup.add(post);
      }
      const door = new THREE.Mesh(boxGeo, matWood);
      door.scale.set(1.05, 2.05, 0.15);
      door.position.set(-garageSide * 1.5, 1.32, d / 2 - 0.44);
      houseGroup.add(door);
      for (const wx of [-2.4, 2.2]) {
        const bayWin = new THREE.Mesh(boxGeo, matGlassLit);
        bayWin.scale.set(2.1, 1.35, 0.24);
        bayWin.position.set(-garageSide * 1.5 + wx, 1.85, d / 2 - 0.42);
        houseGroup.add(bayWin);
      }
    } else if (style === 2) {
      w = 10.4;
      d = 7.4;
      h = 5.4;
      const tallWing = new THREE.Mesh(boxGeo, wallMat);
      tallWing.scale.set(5.4, h, d);
      tallWing.position.set(-garageSide * 2.4, h / 2 + 0.16, -0.4);
      houseGroup.add(tallWing);
      const tallRoof = new THREE.Mesh(new THREE.ConeGeometry(5.6, 2.1, 4), roofMat);
      tallRoof.rotation.y = Math.PI / 4;
      tallRoof.scale.set(0.95, 1, 1.25);
      tallRoof.position.set(-garageSide * 2.4, h + 1.15, -0.4);
      houseGroup.add(tallRoof);
      const midWing = new THREE.Mesh(boxGeo, wallMat);
      midWing.scale.set(5.2, 4.1, d * 0.94);
      midWing.position.set(garageSide * 2.3, 2.2, -0.5);
      houseGroup.add(midWing);
      const midRoof = new THREE.Mesh(new THREE.ConeGeometry(5.4, 1.8, 4), roofMat);
      midRoof.rotation.y = Math.PI / 4;
      midRoof.scale.set(0.95, 1, 1.2);
      midRoof.position.set(garageSide * 2.3, 5.05, -0.5);
      houseGroup.add(midRoof);
      const door = new THREE.Mesh(boxGeo, matWood);
      door.scale.set(1.05, 2.05, 0.15);
      door.position.set(-garageSide * 1.15, 1.25, d / 2 - 0.34);
      houseGroup.add(door);
      const midFrontZ = -0.5 + (d * 0.94) / 2;
      for (const [wx, wy, wz] of [
        [-garageSide * 3.05, 4.1, d / 2 - 0.34],
        [-garageSide * 1.55, 4.1, d / 2 - 0.34],
        [-garageSide * 3.05, 1.85, d / 2 - 0.34],
        [garageSide * 1.8, 2.8, midFrontZ + 0.06],
      ]) {
        const win = new THREE.Mesh(boxGeo, matGlassLit);
        win.scale.set(1.35, 1.1, 0.16);
        win.position.set(wx, wy, wz);
        houseGroup.add(win);
      }
    } else {
      w = 8.4;
      d = 7;
      h = 4.2;
      const body = new THREE.Mesh(boxGeo, wallMat);
      body.scale.set(w, h, d);
      body.position.set(-garageSide * 1.1, h / 2 + 0.16, -0.4);
      houseGroup.add(body);
      const roof = new THREE.Mesh(new THREE.ConeGeometry(Math.max(w, d) * 0.78, 3.1, 4), roofMat);
      roof.rotation.y = Math.PI / 4;
      roof.scale.set(w / Math.max(w, d), 1, d / Math.max(w, d));
      roof.position.set(-garageSide * 1.1, h + 1.65, -0.4);
      houseGroup.add(roof);
      for (const dx of [-1.8, 1.8]) {
        const dormer = new THREE.Mesh(boxGeo, trimMat);
        dormer.scale.set(1.3, 1.35, 1.6);
        dormer.position.set(-garageSide * 1.1 + dx, h + 1, d * 0.25);
        houseGroup.add(dormer);
        const dWin = new THREE.Mesh(boxGeo, matGlassLit);
        dWin.scale.set(0.85, 0.85, 0.1);
        dWin.position.set(-garageSide * 1.1 + dx, h + 1, d * 0.25 + 0.82);
        houseGroup.add(dWin);
      }
      const door = new THREE.Mesh(boxGeo, matWood);
      door.scale.set(1.05, 2.1, 0.16);
      door.position.set(-garageSide * 1.1, 1.25, d / 2 - 0.34);
      houseGroup.add(door);
      for (const wx of [-2.4, 2.4]) {
        const win = new THREE.Mesh(boxGeo, matGlassLit);
        win.scale.set(1.35, 1.2, 0.15);
        win.position.set(-garageSide * 1.1 + wx, 2.05, d / 2 - 0.34);
        houseGroup.add(win);
        const wBox = new THREE.Mesh(boxGeo, matWood);
        wBox.scale.set(1.45, 0.25, 0.34);
        wBox.position.set(-garageSide * 1.1 + wx, 1.35, d / 2 - 0.2);
        houseGroup.add(wBox);
        const wBlooms = new THREE.Mesh(
          boxGeo,
          new THREE.MeshStandardMaterial({ color: 16007006, roughness: 0.85 }),
        );
        wBlooms.scale.set(1.35, 0.22, 0.28);
        wBlooms.position.set(-garageSide * 1.1 + wx, 1.54, d / 2 - 0.2);
        houseGroup.add(wBlooms);
      }
    }

    const garageX = garageSide * (w * 0.36 + 1.45);
    const garageZ = -0.3;

    // Stone/brick foundation skirt under house and garage
    const foundation = new THREE.Mesh(boxGeo, matBrickRed);
    foundation.scale.set(w + 0.22, 0.46, d + 0.22);
    foundation.position.set(-garageSide * (style === 1 ? 0.8 : 1.1), 0.34, -0.45);
    houseGroup.add(foundation);
    const shutterColors = [2450411, 4674921, 2976302, 10371896];
    const shutterMat = new THREE.MeshStandardMaterial({
      color: shutterColors[variantIdx % shutterColors.length],
      roughness: 0.82,
    });
    const wallFrontZ = style === 1 ? d / 2 - 0.5 : d / 2 - 0.4;
    if (style === 0) {
      for (const wx of [-w * 0.3, w * 0.3]) {
        for (const side of [-0.74, 0.74]) {
          const shutter = new THREE.Mesh(boxGeo, shutterMat);
          shutter.scale.set(0.28, 1.18, 0.08);
          shutter.position.set(-garageSide * 1.1 + wx + side, 2.0, wallFrontZ + 0.06);
          houseGroup.add(shutter);
        }
      }
    } else if (style === 1) {
      for (const wx of [-2.4, 2.2]) {
        for (const side of [-1.22, 1.22]) {
          const shutter = new THREE.Mesh(boxGeo, shutterMat);
          shutter.scale.set(0.28, 1.32, 0.08);
          shutter.position.set(-garageSide * 1.5 + wx + side, 1.85, wallFrontZ + 0.06);
          houseGroup.add(shutter);
        }
      }
    } else if (style === 2) {
      for (const side of [-0.82, 0.82]) {
        const shutter = new THREE.Mesh(boxGeo, shutterMat);
        shutter.scale.set(0.28, 1.16, 0.08);
        shutter.position.set(-garageSide * 3.05 + side, 1.85, wallFrontZ + 0.06);
        houseGroup.add(shutter);
      }
    } else {
      for (const wx of [-2.4, 2.4]) {
        for (const side of [-0.82, 0.82]) {
          const shutter = new THREE.Mesh(boxGeo, shutterMat);
          shutter.scale.set(0.28, 1.22, 0.08);
          shutter.position.set(-garageSide * 1.1 + wx + side, 2.05, wallFrontZ + 0.06);
          houseGroup.add(shutter);
        }
      }
    }
    // Rooftop skylight & vent pipe detail
    if (seed > 0.38) {
      const vent = new THREE.Mesh(cylGeo, matPole);
      vent.scale.set(0.18, 0.95, 0.18);
      vent.position.set(-garageSide * 0.6, h + 1.55, -1.6);
      houseGroup.add(vent);
    }
    if (seed < 0.62) {
      const skylight = new THREE.Mesh(boxGeo, matGlassLit);
      skylight.scale.set(1.25, 0.14, 1.05);
      skylight.position.set(-garageSide * 1.3, h + 1.32, 0.9);
      skylight.rotation.x = 0.42;
      houseGroup.add(skylight);
    }
    // Cozy brick chimneys on additional house styles for curling smoke
    if (style !== 0 && seed > 0.28) {
      const chX = garageSide * (style === 1 ? 2.4 : 1.9);
      const chZ = -1.4;
      const chTopY = h + 2.6;
      const chimneyExtra = new THREE.Mesh(boxGeo, matBrickRed);
      chimneyExtra.scale.set(0.75, chTopY, 0.75);
      chimneyExtra.position.set(chX, chTopY / 2 + 0.16, chZ);
      houseGroup.add(chimneyExtra);
      const chCos = Math.cos(facingRotY);
      const chSin = Math.sin(facingRotY);
      chimneys.push({
        owner: houseGroup,
        x: worldX + chX * chCos + chZ * chSin,
        y: chTopY + 0.28,
        z: worldZ - chX * chSin + chZ * chCos,
        phase: seed * Math.PI * 2 + style,
      });
    }
    // Rooftop solar panel array on ~35% of suburban homes
    if ((variantIdx + Math.floor(seed * 10)) % 3 === 0) {
      const solarGroup = new THREE.Group();
      solarGroup.position.set(-garageSide * (style === 1 ? 1.8 : 0.9), h + 1.38, 0.55);
      solarGroup.rotation.x = 0.36;
      for (const sx of [-0.75, 0.75]) {
        const panel = new THREE.Mesh(boxGeo, matSolarPanel);
        panel.scale.set(1.32, 0.06, 0.92);
        panel.position.set(sx, 0, 0);
        solarGroup.add(panel);
        const frame = new THREE.Mesh(boxGeo, matStone);
        frame.scale.set(1.38, 0.06, 0.98);
        frame.position.set(sx, -0.02, 0);
        solarGroup.add(frame);
      }
      houseGroup.add(solarGroup);
    }
    // Rooftop satellite dish on ~40% of suburban homes
    if (seed > 0.6) {
      const dishGroup = new THREE.Group();
      dishGroup.position.set(garageSide * (style === 1 ? 1.6 : 0.8), h + 1.25, -1.35);
      const dMast = new THREE.Mesh(cylGeo, matPole);
      dMast.scale.set(0.06, 0.78, 0.06);
      dishGroup.add(dMast);
      const dish = new THREE.Mesh(cylGeo, matStone);
      dish.scale.set(0.68, 0.08, 0.68);
      dish.position.set(0, 0.44, 0.08);
      dish.rotation.x = Math.PI * 0.34;
      dishGroup.add(dish);
      houseGroup.add(dishGroup);
    }

    const garage = new THREE.Mesh(boxGeo, wallMat);
    garage.scale.set(3.6, 3.2, 5.4);
    garage.position.set(garageX, 1.76, garageZ);
    houseGroup.add(garage);
    const garageRoof = new THREE.Mesh(new THREE.ConeGeometry(3.8, 1.35, 4), roofMat);
    garageRoof.rotation.y = Math.PI / 4;
    garageRoof.scale.set(0.85, 1, 1.2);
    garageRoof.position.set(garageX, 3.98, garageZ);
    houseGroup.add(garageRoof);
    const gDoor = new THREE.Mesh(boxGeo, trimMat);
    gDoor.scale.set(2.85, 2.35, 0.14);
    gDoor.position.set(garageX, 1.35, garageZ + 2.72);
    houseGroup.add(gDoor);
    // Framed garage door panel seams & frosted top windows
    for (const py of [0.75, 1.35, 1.9]) {
      const seam = new THREE.Mesh(boxGeo, matCurb);
      seam.scale.set(2.75, 0.045, 0.04);
      seam.position.set(garageX, py, garageZ + 2.8);
      houseGroup.add(seam);
    }
    for (const gxOff of [-0.9, -0.3, 0.3, 0.9]) {
      const pane = new THREE.Mesh(boxGeo, matGlassLit);
      pane.scale.set(0.45, 0.28, 0.04);
      pane.position.set(garageX + gxOff, 2.22, garageZ + 2.8);
      houseGroup.add(pane);
    }

    const driveLen = 6.2;
    const driveway = new THREE.Mesh(boxGeo, matDriveway);
    driveway.scale.set(3.2, 0.06, driveLen);
    driveway.position.set(garageX, 0.195, garageZ + 2.7 + driveLen / 2);
    houseGroup.add(driveway);

    // Alternating solid or stepping-stone front walkway
    if (variantIdx % 2 === 0) {
      const walkPath = new THREE.Mesh(boxGeo, matDriveway);
      walkPath.scale.set(1.25, 0.06, 4.4);
      walkPath.position.set(-garageSide * 1.1, 0.195, d / 2 + 2.1);
      houseGroup.add(walkPath);
    } else {
      for (let step = 0; step < 5; step++) {
        const stone = new THREE.Mesh(boxGeo, matStone);
        stone.scale.set(1.05, 0.07, 0.58);
        stone.position.set(-garageSide * 1.1, 0.195, d / 2 + 0.8 + step * 0.85);
        houseGroup.add(stone);
      }
    }

    // Trimmed front-yard hedges flanking walkway
    for (const hSide of [-1.25, 1.25]) {
      const hedge = new THREE.Mesh(boxGeo, matLeafDark);
      hedge.scale.set(1.6, 0.72, 0.68);
      hedge.position.set(-garageSide * 1.1 + hSide * 1.55, 0.52, d / 2 + 0.55);
      houseGroup.add(hedge);
    }

    if (seed > 0.22) {
      addParkedDrivewayCar(
        houseGroup,
        garageX,
        garageZ + 4.9,
        seed > 0.6 ? 0 : Math.PI,
        seed + variantIdx * 0.17,
      );
    }

    if (seed > 0.45) {
      addCurbBins(houseGroup, garageX - garageSide * 2.05, garageZ + 6.9);
    }

    if ((variantIdx + Math.floor(seed * 10)) % 2 === 0) {
      const hoopX = garageX + garageSide * 1.85;
      const hoopZ = garageZ + 4.4;
      const bPole = new THREE.Mesh(cylGeo, matPole);
      bPole.scale.set(0.11, 3.3, 0.11);
      bPole.position.set(hoopX, 1.8, hoopZ);
      houseGroup.add(bPole);
      const backboard = new THREE.Mesh(boxGeo, trimMat);
      backboard.scale.set(0.12, 0.85, 1.15);
      backboard.position.set(hoopX - garageSide * 0.22, 3.25, hoopZ);
      houseGroup.add(backboard);
      const rim = new THREE.Mesh(
        new THREE.TorusGeometry(0.24, 0.03, 6, 12),
        new THREE.MeshStandardMaterial({ color: 16347926, roughness: 0.6 }),
      );
      rim.rotation.x = Math.PI / 2;
      rim.position.set(hoopX - garageSide * 0.5, 2.95, hoopZ);
      houseGroup.add(rim);
    }

    addFlowerBed(houseGroup, -garageSide * 2.6, d / 2 + 1.25, 2.5, 1, seed);
    if (seed > 0.35) {
      addLawnStatue(houseGroup, -garageSide * 3.8, d / 2 + 2.8, variantIdx + Math.floor(seed * 5));
    }

    const doorX =
      style === 1 ? -garageSide * 1.5 : style === 2 ? -garageSide * 1.15 : -garageSide * 1.1;
    const midWingFrontZ = -0.5 + (d * 0.94) / 2;
    const porchTopY = style === 0 ? 0.4 : style === 1 ? 0.38 : 0.39;
    // Neat front stoop/step under the front door on styles 2 & 3 so door & cat are grounded
    if (style === 2 || style === 3) {
      const stoop = new THREE.Mesh(boxGeo, matStone);
      stoop.scale.set(2.2, 0.22, 0.95);
      stoop.position.set(doorX, 0.28, wallFrontZ + 0.45);
      houseGroup.add(stoop);
    }

    const porchLampX =
      style === 2
        ? -garageSide * 0.25
        : style === 1
          ? doorX + garageSide * 0.86
          : doorX + garageSide * 0.92;
    const porchLampZ = wallFrontZ;
    const lampBracket = new THREE.Mesh(boxGeo, polBlack);
    lampBracket.scale.set(0.14, 0.24, 0.18);
    lampBracket.position.set(porchLampX, 2.15, porchLampZ + 0.09);
    houseGroup.add(lampBracket);
    const porchLantern = new THREE.Mesh(sphereGeo, matPorchLight);
    porchLantern.scale.set(0.24, 0.28, 0.24);
    porchLantern.position.set(porchLampX, 2.0, porchLampZ + 0.15);
    houseGroup.add(porchLantern);
    // Warm porch light pool glowing on front steps at sunset/night
    const porchPoolGeo = new THREE.PlaneGeometry(4.2, 4.2);
    porchPoolGeo.rotateX(-Math.PI / 2);
    const porchPool = new THREE.Mesh(porchPoolGeo, matLampPool);
    porchPool.position.set(porchLampX - 0.3, 0.26, porchLampZ + 1.45);
    houseGroup.add(porchPool);

    // Breezy porch flag mounted with a flush wall bracket & hinged onto the pole tip
    if (seed > 0.4) {
      const flagColors = [14427686, 2450411, 16436245, 2976302];
      const flagX =
        style === 2
          ? -garageSide * 4.45
          : style === 1
            ? doorX - garageSide * 0.86
            : doorX - garageSide * 0.92;
      const flagY = style === 1 ? 2.24 : 2.38;
      const flagMount = new THREE.Group();
      flagMount.position.set(flagX, flagY, wallFrontZ);
      const fBracket = new THREE.Mesh(boxGeo, polBlack);
      fBracket.scale.set(0.14, 0.22, 0.08);
      fBracket.position.set(0, 0, 0.04);
      flagMount.add(fBracket);
      const poleGroup = new THREE.Group();
      poleGroup.position.set(0, 0.02, 0.07);
      poleGroup.rotation.x = 0.62;
      const fPole = new THREE.Mesh(cylGeo, matWood);
      fPole.scale.set(0.036, 1.25, 0.036);
      fPole.position.set(0, 0.625, 0);
      poleGroup.add(fPole);
      const finial = new THREE.Mesh(sphereGeo, matNeonGold);
      finial.scale.set(0.085, 0.085, 0.085);
      finial.position.set(0, 1.26, 0);
      poleGroup.add(finial);
      const flagPivot = new THREE.Group();
      flagPivot.position.set(0, 0.96, 0);
      const fCloth = new THREE.Mesh(
        boxGeo,
        new THREE.MeshStandardMaterial({
          color: flagColors[variantIdx % flagColors.length],
          roughness: 0.85,
        }),
      );
      // Hoist edge sits right against the pole while fluttering around flagPivot.y
      fCloth.scale.set(0.028, 0.44, 0.62);
      fCloth.position.set(0, 0, 0.32);
      flagPivot.add(fCloth);
      poleGroup.add(flagPivot);
      flagMount.add(poleGroup);
      houseGroup.add(flagMount);
      porchFlags.push({
        cloth: flagPivot,
        baseRotY: 0,
        phase: seed * Math.PI * 2 + variantIdx,
      });
    }
    // Swaying hanging flower basket attached via a wall iron bracket & chain
    if (variantIdx % 2 === 1) {
      const bX =
        style === 2
          ? garageSide * 3.85
          : style === 3
            ? doorX + garageSide * 3.7
            : doorX + garageSide * 0.95;
      const bZ = style === 2 ? midWingFrontZ : wallFrontZ;
      const bY = style === 1 ? 2.66 : 2.74;
      const bMount = new THREE.Group();
      bMount.position.set(bX, bY, bZ);
      const armBar = new THREE.Mesh(boxGeo, polBlack);
      armBar.scale.set(0.06, 0.06, 0.56);
      armBar.position.set(0, 0, 0.28);
      bMount.add(armBar);
      const brace = new THREE.Mesh(boxGeo, polBlack);
      brace.scale.set(0.05, 0.05, 0.36);
      brace.position.set(0, -0.11, 0.14);
      brace.rotation.x = -0.68;
      bMount.add(brace);
      const basketPivot = new THREE.Group();
      basketPivot.position.set(0, 0, 0.5);
      const chain = new THREE.Mesh(cylGeo, polBlack);
      chain.scale.set(0.024, 0.42, 0.024);
      chain.position.set(0, -0.21, 0);
      basketPivot.add(chain);
      const basket = new THREE.Mesh(sphereGeo, matFoliage2);
      basket.scale.set(0.42, 0.32, 0.42);
      basket.position.set(0, -0.44, 0);
      basketPivot.add(basket);
      const bloomDot = new THREE.Mesh(sphereGeo, matNeonPink);
      bloomDot.scale.set(0.18, 0.14, 0.18);
      bloomDot.position.set(0.08, 0.08, 0.12);
      basket.add(bloomDot);
      bMount.add(basketPivot);
      houseGroup.add(bMount);
      porchFlags.push({
        cloth: basketPivot,
        baseRotY: 0,
        phase: seed * Math.PI * 2 + 1.4,
        isBasket: true,
      });
    }
    // Sunbathing cat curled up on the front porch/stoop beside the door
    if (seed > 0.62) {
      const catX =
        style === 2
          ? doorX + garageSide * 0.68
          : doorX - garageSide * 0.72;
      addPorchCat(houseGroup, catX, porchTopY, wallFrontZ + 0.48, seed);
    }
    // Animated rotating lawn sprinkler in select front yards
    if (seed < 0.32) {
      addLawnSprinkler(houseGroup, -garageSide * 2.8, d / 2 + 3.4, seed);
    }
    // Occasional weekend garage-sale table near the front driveway edge
    if ((variantIdx + Math.floor(seed * 17)) % 8 === 0) {
      addGarageSaleTable(houseGroup, -garageSide * 3.1, d / 2 + 3.9, (seed - 0.5) * 0.35, seed);
    }

    if ((variantIdx + Math.floor(seed * 7)) % 3 !== 0) {
      const kidBike = new THREE.Group();
      kidBike.position.set(-garageSide * 3.1, 0.2, d / 2 + 1.85);
      kidBike.rotation.y = (seed - 0.5) * 1.4;
      kidBike.rotation.z = 0.22;
      const kbColor = [15680580, 3900150, 2278750, 16096779, 15485081][variantIdx % 5];
      const kbFrameMat = new THREE.MeshStandardMaterial({ color: kbColor, roughness: 0.45 });
      const kbWheelGeo = new THREE.TorusGeometry(0.22, 0.04, 6, 12);
      kbWheelGeo.rotateY(Math.PI / 2);
      for (const wz of [-0.36, 0.36]) {
        const kw = new THREE.Mesh(kbWheelGeo, wheelMat);
        kw.position.set(0, 0.24, wz);
        kidBike.add(kw);
      }
      const bar1 = new THREE.Mesh(cylGeo, kbFrameMat);
      bar1.scale.set(0.05, 0.62, 0.05);
      bar1.position.set(0, 0.36, 0);
      bar1.rotation.x = Math.PI / 2.4;
      kidBike.add(bar1);
      const seatPost = new THREE.Mesh(cylGeo, kbFrameMat);
      seatPost.scale.set(0.045, 0.36, 0.045);
      seatPost.position.set(0, 0.42, -0.14);
      kidBike.add(seatPost);
      const saddle = new THREE.Mesh(boxGeo, polBlack);
      saddle.scale.set(0.14, 0.06, 0.22);
      saddle.position.set(0, 0.6, -0.15);
      kidBike.add(saddle);
      const handleStem = new THREE.Mesh(cylGeo, matPole);
      handleStem.scale.set(0.045, 0.42, 0.045);
      handleStem.position.set(0, 0.46, 0.28);
      kidBike.add(handleStem);
      const handleBar = new THREE.Mesh(boxGeo, matPole);
      handleBar.scale.set(0.42, 0.04, 0.04);
      handleBar.position.set(0, 0.66, 0.28);
      kidBike.add(handleBar);
      houseGroup.add(kidBike);
    }

    // Varied lived-in backyard feature
    const backyardKind = (variantIdx + Math.floor(seed * 4)) % 4;
    if (backyardKind === 0) {
      addBackyardPool(houseGroup, -garageSide * 0.4, -d / 2 - 2.3);
    } else if (backyardKind === 1) {
      addPatioDeckPergola(houseGroup, -garageSide * 0.6, -d / 2 - 2.1);
    } else if (backyardKind === 2) {
      addTrampoline(houseGroup, -garageSide * 1.1, -d / 2 - 2.3);
    } else {
      addVegetableGarden(houseGroup, -garageSide * 1.4, -d / 2 - 2.3, seed);
    }

    const mbPost = new THREE.Mesh(boxGeo, matWood);
    mbPost.scale.set(0.14, 1.1, 0.14);
    mbPost.position.set(garageX + garageSide * 1.9, 0.72, garageZ + 7.6);
    houseGroup.add(mbPost);
    const mbBox = new THREE.Mesh(boxGeo, matHydrant);
    mbBox.scale.set(0.28, 0.26, 0.52);
    mbBox.position.set(garageX + garageSide * 1.9, 1.32, garageZ + 7.6);
    houseGroup.add(mbBox);
    if (perchSpots && seed > 0.35) {
      const mbLocalX = garageX + garageSide * 1.9;
      const mbLocalZ = garageZ + 7.6;
      const mbCos = Math.cos(facingRotY);
      const mbSin = Math.sin(facingRotY);
      perchSpots.push({
        owner: houseGroup,
        x: worldX + mbLocalX * mbCos + mbLocalZ * mbSin,
        y: 1.56,
        z: worldZ - mbLocalX * mbSin + mbLocalZ * mbCos,
        rotY: facingRotY,
      });
    }

    // Rare (~5%) interactive suburban neighbor event on this house's front yard
    const eventId = `${gx},${gz},${variantIdx}`;
    const eventRoll = blockHash(gx * 73 + variantIdx * 19, gz * 59 + variantIdx * 31, 913);
    const hasActiveOrResolvedEvent = Boolean(suburbEvents && eventRoll < 0.015);
    if (suburbEvents && eventRoll < 0.015 && !resolvedEventIds?.has(eventId)) {
      const evSeedIdx = Math.abs(Math.imul(gx * 43 + gz * 29 + variantIdx * 13, 1597334677)) % 97;
      const evKindIdx = (variantIdx + Math.floor(eventRoll * 1000)) % 4;
      const kind: SuburbEventKind =
        evKindIdx === 0
          ? 'cat_tree'
          : evKindIdx === 1
            ? 'dropped_groceries'
            : evKindIdx === 2
              ? 'lost_dog'
              : 'blown_mail';
      const evBuilt = buildPedestrianMesh(assets, evSeedIdx);
      const evLocalX = -garageSide * 2.7;
      const evLocalZ = d / 2 + 4.2;
      const evCos = Math.cos(facingRotY);
      const evSin = Math.sin(facingRotY);
      const evWorldX = worldX + evLocalX * evCos + evLocalZ * evSin;
      const evWorldZ = worldZ - evLocalX * evSin + evLocalZ * evCos;

      // Bold glowing 3D exclamation mark ("!") badge floating right over the neighbor's head
      const beacon = new THREE.Group();
      const rimMat = new THREE.MeshStandardMaterial({
        color: 16498490,
        emissive: 16498490,
        emissiveIntensity: 0.78,
        roughness: 0.3,
      });
      const discMat = new THREE.MeshStandardMaterial({
        color: 1054250,
        emissive: 1054250,
        emissiveIntensity: 0.2,
        roughness: 0.65,
      });
      const exclMat = new THREE.MeshStandardMaterial({
        color: 16766564,
        emissive: 16766564,
        emissiveIntensity: 0.92,
        roughness: 0.2,
      });
      const rim = new THREE.Mesh(cylGeo, rimMat);
      rim.rotation.x = Math.PI / 2;
      rim.scale.set(0.64, 0.06, 0.64);
      rim.position.set(0, 0, -0.02);
      beacon.add(rim);
      const disc = new THREE.Mesh(cylGeo, discMat);
      disc.rotation.x = Math.PI / 2;
      disc.scale.set(0.54, 0.07, 0.54);
      disc.position.set(0, 0, 0.01);
      beacon.add(disc);
      const bar = new THREE.Mesh(boxGeo, exclMat);
      bar.scale.set(0.2, 0.54, 0.1);
      bar.position.set(0, 0.14, 0.07);
      beacon.add(bar);
      const dot = new THREE.Mesh(sphereGeo, exclMat);
      dot.scale.set(0.13, 0.13, 0.09);
      dot.position.set(0, -0.28, 0.07);
      beacon.add(dot);
      beacon.position.set(evLocalX, 3.15, evLocalZ);
      houseGroup.add(beacon);

      let title = 'Cat stuck in a tree';
      let prompt = 'Rescue cat';
      let doneMessage = 'Cat rescued! +$25';
      let reward = 25;
      let resX = evLocalX;
      let resZ = evLocalZ;
      let baseRotY = 0;
      const subject = new THREE.Group();
      let subStartX = evLocalX;
      let subStartY = 0.2;
      let subStartZ = evLocalZ;
      let subEndX = evLocalX;
      let subEndY = 0.2;
      let subEndZ = evLocalZ;

      let goal = 1;
      let pickupItems: SuburbEventRecord['pickupItems'];
      let coaxBar: SuburbEventRecord['coaxBar'];
      let homeRing: THREE.Mesh | undefined;
      const toWorld = (lx: number, lz: number) => ({
        x: worldX + lx * evCos + lz * evSin,
        z: worldZ - lx * evSin + lz * evCos,
      });

      if (kind === 'cat_tree') {
        goal = 3;
        // Older lady with soft grey hair bun beneath a front-yard tree looking up at her cat
        const hairMat = new THREE.MeshStandardMaterial({ color: 13882323, roughness: 0.92 });
        const hairCap = new THREE.Mesh(sphereGeo, hairMat);
        hairCap.scale.set(0.34, 0.2, 0.34);
        hairCap.position.set(0, 0.14, -0.02);
        evBuilt.head.add(hairCap);
        const bun = new THREE.Mesh(sphereGeo, hairMat);
        bun.scale.set(0.14, 0.14, 0.14);
        bun.position.set(0, 0.18, -0.2);
        evBuilt.head.add(bun);

        const treeX = -garageSide * 4.35;
        const treeZ = d / 2 + 4.95;
        addTree(houseGroup, treeX, treeZ, 0.96, variantIdx + 1);
        // Sturdy branch sticking out toward the resident so the cat is clearly perched on wood
        const branch = new THREE.Mesh(cylGeo, matWood);
        branch.scale.set(0.11, 1.35, 0.11);
        branch.rotation.z = garageSide > 0 ? -Math.PI / 2.3 : Math.PI / 2.3;
        branch.position.set(treeX + garageSide * 0.58, 2.52, treeZ);
        houseGroup.add(branch);

        // Bright orange tabby cat perched nervously on the branch
        const catMat = new THREE.MeshStandardMaterial({ color: 15568955, roughness: 0.85 });
        const whiteMat = new THREE.MeshStandardMaterial({ color: 16250871, roughness: 0.85 });
        const cBody = new THREE.Mesh(sphereGeo, catMat);
        cBody.scale.set(0.26, 0.22, 0.42);
        cBody.position.set(0, 0.16, 0);
        subject.add(cBody);
        const cHead = new THREE.Mesh(sphereGeo, catMat);
        cHead.scale.set(0.19, 0.17, 0.19);
        cHead.position.set(0, 0.3, 0.24);
        subject.add(cHead);
        const cChest = new THREE.Mesh(sphereGeo, whiteMat);
        cChest.scale.set(0.14, 0.12, 0.1);
        cChest.position.set(0, 0.16, 0.25);
        subject.add(cChest);
        for (const ex of [-0.07, 0.07]) {
          const ear = new THREE.Mesh(coneGeo, catMat);
          ear.scale.set(0.06, 0.1, 0.05);
          ear.position.set(ex, 0.42, 0.24);
          subject.add(ear);
        }
        const cTail = new THREE.Mesh(cylGeo, catMat);
        cTail.scale.set(0.045, 0.36, 0.045);
        cTail.position.set(0, 0.28, -0.26);
        cTail.rotation.x = -0.55;
        subject.add(cTail);

        subStartX = treeX + garageSide * 0.92;
        subStartY = 2.62;
        subStartZ = treeZ;
        resX = evLocalX;
        resZ = evLocalZ;
        baseRotY = Math.atan2(subStartX - resX, subStartZ - resZ);
        subEndX = resX + Math.sin(baseRotY) * 0.65;
        subEndY = 0.22;
        subEndZ = resZ + Math.cos(baseRotY) * 0.65;

        // Diegetic 3D coax timing bar floating right above the neighbor & cat (billboarded in engine)
        const barGroup = new THREE.Group();
        const barBgMat = new THREE.MeshStandardMaterial({
          color: 1054250,
          emissive: 1054250,
          emissiveIntensity: 0.2,
          roughness: 0.6,
        });
        const barBorderMat = new THREE.MeshStandardMaterial({
          color: 14805486,
          emissive: 14805486,
          emissiveIntensity: 0.22,
          roughness: 0.4,
        });
        const zoneMat = new THREE.MeshStandardMaterial({
          color: 3463065,
          emissive: 3463065,
          emissiveIntensity: 0.85,
          roughness: 0.25,
        });
        const cursorMat = new THREE.MeshStandardMaterial({
          color: 16766564,
          emissive: 16766564,
          emissiveIntensity: 1.0,
          roughness: 0.15,
        });
        const barBorder = new THREE.Mesh(boxGeo, barBorderMat);
        barBorder.scale.set(2.38, 0.36, 0.08);
        barBorder.position.set(0, 0, -0.02);
        barGroup.add(barBorder);
        const barBg = new THREE.Mesh(boxGeo, barBgMat);
        barBg.scale.set(2.24, 0.26, 0.09);
        barGroup.add(barBg);
        const zone = new THREE.Mesh(boxGeo, zoneMat);
        zone.scale.set(2.24 * 0.34, 0.26, 0.11);
        zone.position.set(0, 0, 0.02);
        barGroup.add(zone);
        const cursor = new THREE.Mesh(boxGeo, cursorMat);
        cursor.scale.set(0.14, 0.46, 0.14);
        cursor.position.set(0, 0, 0.06);
        barGroup.add(cursor);
        barGroup.position.set((resX + subStartX) * 0.5, 3.85, (resZ + subStartZ) * 0.5);
        barGroup.visible = false;
        houseGroup.add(barGroup);
        coaxBar = {
          group: barGroup,
          cursor,
          zone,
          pos: 0.5,
          dir: 1,
          zoneCenter: 0.5,
          zoneHalf: 0.17,
        };
      } else if (kind === 'dropped_groceries') {
        title = 'Spilled groceries';
        prompt = 'Pick up groceries';
        doneMessage = 'Groceries gathered! +$15';
        reward = 15;
        const bagMat = new THREE.MeshStandardMaterial({ color: 12095092, roughness: 0.92 });
        const orangeMat = new THREE.MeshStandardMaterial({ color: 16288035, roughness: 0.65 });
        const appleMat = new THREE.MeshStandardMaterial({ color: 14826554, roughness: 0.55 });
        const lettuceMat = new THREE.MeshStandardMaterial({ color: 6008132, roughness: 0.8 });
        const milkMat = new THREE.MeshStandardMaterial({ color: 15857145, roughness: 0.4 });
        const ringMat = new THREE.MeshStandardMaterial({
          color: 16498490,
          emissive: 16498490,
          emissiveIntensity: 0.65,
          roughness: 0.35,
          transparent: true,
          opacity: 0.72,
        });
        resX = evLocalX + garageSide * 0.45;
        resZ = evLocalZ - 0.55;
        subStartX = evLocalX - garageSide * 0.55;
        subStartY = 0.2;
        subStartZ = evLocalZ + 0.35;
        baseRotY = Math.atan2(subStartX - resX, subStartZ - resZ);
        subEndX = resX;
        subEndY = 0.2;
        subEndZ = resZ;

        // 6 individual spread-out 3D items right on the neighbor's front lawn
        const defs: [number, number, string, THREE.Material][] = [
          [-1.35, 0.55, 'bag', bagMat],
          [-0.55, 1.55, 'orange', orangeMat],
          [0.45, 1.65, 'apple', appleMat],
          [1.25, 0.95, 'milk', milkMat],
          [-0.1, 0.75, 'lettuce', lettuceMat],
          [0.65, -0.1, 'orange', orangeMat],
        ];
        pickupItems = [];
        goal = defs.length;
        defs.forEach(([ox, oz, shape, mat], idx) => {
          const itemGrp = new THREE.Group();
          const ix = subStartX + ox;
          const iz = subStartZ + oz;
          itemGrp.position.set(ix, 0.2, iz);
          if (shape === 'bag') {
            const b = new THREE.Mesh(boxGeo, mat);
            b.scale.set(0.42, 0.52, 0.28);
            b.position.set(0, 0.26, 0);
            itemGrp.add(b);
          } else if (shape === 'milk') {
            const m = new THREE.Mesh(boxGeo, mat);
            m.scale.set(0.28, 0.44, 0.28);
            m.position.set(0, 0.22, 0);
            itemGrp.add(m);
            const cap = new THREE.Mesh(cylGeo, matHydrant);
            cap.scale.set(0.08, 0.08, 0.08);
            cap.position.set(0, 0.47, 0);
            itemGrp.add(cap);
          } else {
            const s = new THREE.Mesh(sphereGeo, mat);
            s.scale.set(0.24, 0.22, 0.24);
            s.position.set(0, 0.2, 0);
            itemGrp.add(s);
          }
          const glowRing = new THREE.Mesh(assets.cylGeo, ringMat);
          glowRing.scale.set(0.44, 0.02, 0.44);
          glowRing.position.set(0, 0.03, 0);
          itemGrp.add(glowRing);
          houseGroup.add(itemGrp);
          const wp = toWorld(ix, iz);
          pickupItems!.push({
            mesh: itemGrp,
            collected: false,
            baseX: ix,
            baseY: 0.2,
            baseZ: iz,
            phase: idx * 1.1,
            worldX: wp.x,
            worldZ: wp.z,
          });
        });
      } else if (kind === 'lost_dog') {
        title = 'Lost puppy';
        prompt = 'Call puppy over';
        doneMessage = 'Pup reunited! +$20';
        reward = 20;
        goal = 1;
        const furMat = new THREE.MeshStandardMaterial({ color: 14132086, roughness: 0.88 });
        const earMat = new THREE.MeshStandardMaterial({ color: 9855552, roughness: 0.9 });
        const dBody = new THREE.Mesh(boxGeo, furMat);
        dBody.scale.set(0.28, 0.24, 0.48);
        dBody.position.set(0, 0.24, 0);
        subject.add(dBody);
        const dHead = new THREE.Mesh(boxGeo, furMat);
        dHead.scale.set(0.22, 0.2, 0.22);
        dHead.position.set(0, 0.36, 0.26);
        subject.add(dHead);
        for (const ex of [-0.11, 0.11]) {
          const ear = new THREE.Mesh(boxGeo, earMat);
          ear.scale.set(0.06, 0.14, 0.1);
          ear.position.set(ex, 0.34, 0.24);
          subject.add(ear);
        }
        const collar = new THREE.Mesh(boxGeo, matHydrant);
        collar.scale.set(0.24, 0.05, 0.24);
        collar.position.set(0, 0.31, 0.2);
        subject.add(collar);
        for (const lx of [-0.09, 0.09]) {
          for (const lz of [-0.15, 0.15]) {
            const leg = new THREE.Mesh(cylGeo, furMat);
            leg.scale.set(0.055, 0.2, 0.055);
            leg.position.set(lx, 0.1, lz);
            subject.add(leg);
          }
        }
        const tail = new THREE.Mesh(cylGeo, furMat);
        tail.scale.set(0.045, 0.24, 0.045);
        tail.position.set(0, 0.34, -0.26);
        tail.rotation.x = -0.7;
        subject.add(tail);

        resX = evLocalX + garageSide * 0.45;
        resZ = evLocalZ - 0.55;
        subStartX = -garageSide * 5.2;
        subStartY = 0.2;
        subStartZ = d / 2 + 6.4;
        baseRotY = Math.atan2(subStartX - resX, subStartZ - resZ);
        subEndX = resX + Math.sin(baseRotY) * 0.72;
        subEndY = 0.2;
        subEndZ = resZ + Math.cos(baseRotY) * 0.72;

        // Soft glowing ground ring at the owner's feet showing where to guide the puppy
        const ringMat = new THREE.MeshStandardMaterial({
          color: 3463065,
          emissive: 3463065,
          emissiveIntensity: 0.75,
          roughness: 0.3,
          transparent: true,
          opacity: 0.62,
        });
        homeRing = new THREE.Mesh(cylGeo, ringMat);
        homeRing.scale.set(1.65, 0.03, 1.65);
        homeRing.position.set(resX, 0.22, resZ);
        homeRing.visible = false;
        houseGroup.add(homeRing);
      } else {
        title = 'Blown-away mail';
        prompt = 'Catch the mail';
        doneMessage = 'Mail returned! +$10';
        reward = 10;
        const parcelMat = new THREE.MeshStandardMaterial({ color: 12947548, roughness: 0.9 });
        const stripeMat = new THREE.MeshStandardMaterial({ color: 3900150, roughness: 0.6 });
        resX = evLocalX + garageSide * 0.42;
        resZ = evLocalZ - 0.6;
        subStartX = evLocalX - garageSide * 0.68;
        subStartY = 0.2;
        subStartZ = evLocalZ + 0.42;
        baseRotY = Math.atan2(subStartX - resX, subStartZ - resZ);
        subEndX = resX;
        subEndY = 0.2;
        subEndZ = resZ;

        // 5 individual fluttering 3D envelopes/parcel swirling over the neighbor's lawn
        const mailDefs: [number, number, boolean][] = [
          [-1.6, 0.9, false],
          [0.2, 2.0, false],
          [1.4, 0.6, false],
          [-0.9, 2.2, false],
          [0.8, 1.4, true],
        ];
        pickupItems = [];
        goal = mailDefs.length;
        mailDefs.forEach(([ox, oz, isParcel], idx) => {
          const itemGrp = new THREE.Group();
          const ix = subStartX + ox;
          const iz = subStartZ + oz;
          itemGrp.position.set(ix, 0.85, iz);
          if (isParcel) {
            const p = new THREE.Mesh(boxGeo, parcelMat);
            p.scale.set(0.46, 0.34, 0.36);
            itemGrp.add(p);
          } else {
            const env = new THREE.Mesh(boxGeo, matWallWhite);
            env.scale.set(0.48, 0.05, 0.32);
            itemGrp.add(env);
            const strip = new THREE.Mesh(boxGeo, stripeMat);
            strip.scale.set(0.14, 0.06, 0.1);
            strip.position.set(0.14, 0.02, -0.08);
            itemGrp.add(strip);
          }
          houseGroup.add(itemGrp);
          const wp = toWorld(ix, iz);
          pickupItems!.push({
            mesh: itemGrp,
            collected: false,
            baseX: ix,
            baseY: isParcel ? 0.78 : 0.92,
            baseZ: iz,
            phase: idx * 1.35,
            worldX: wp.x,
            worldZ: wp.z,
          });
        });
      }

      evBuilt.group.position.set(resX, 0.2, resZ);
      evBuilt.group.rotation.y = baseRotY;
      houseGroup.add(evBuilt.group);

      subject.position.set(subStartX, subStartY, subStartZ);
      subject.rotation.y = kind === 'lost_dog' ? baseRotY + Math.PI : 0;
      houseGroup.add(subject);

      beacon.position.set(resX, 3.15, resZ);
      const resWorld = toWorld(resX, resZ);
      const pupWorld = kind === 'lost_dog' ? toWorld(subStartX, subStartZ) : undefined;

      suburbEvents.push({
        id: eventId,
        owner: houseGroup,
        kind,
        title,
        prompt,
        doneMessage,
        reward,
        worldX: resWorld.x,
        worldZ: resWorld.z,
        resolved: false,
        resolveAnim: 0,
        resident: evBuilt.group,
        head: evBuilt.head,
        leftArm: evBuilt.leftArm,
        rightArm: evBuilt.rightArm,
        leftLeg: evBuilt.leftLeg,
        rightLeg: evBuilt.rightLeg,
        baseRotY,
        phase: eventRoll * Math.PI * 20,
        subject,
        subjectStartX: subStartX,
        subjectStartY: subStartY,
        subjectStartZ: subStartZ,
        subjectEndX: subEndX,
        subjectEndY: subEndY,
        subjectEndZ: subEndZ,
        beacon,
        active: false,
        progress: 0,
        goal,
        pickupItems,
        coaxBar,
        homeRing,
        pupWorldX: pupWorld?.x,
        pupWorldZ: pupWorld?.z,
        houseWorldX: worldX,
        houseWorldZ: worldZ,
        houseCos: evCos,
        houseSin: evSin,
      });
    }

    // Homeowner performing a chore strictly on their own property (skip when a rare event is here)
    if (homeResidents && seed > 0.34 && !hasActiveOrResolvedEvent) {
      const resSeedIdx = Math.abs(Math.imul(gx * 37 + gz * 17 + variantIdx * 7, 1597334677)) % 97;
      const resBuilt = buildPedestrianMesh(assets, resSeedIdx);
      const mbLocalX = garageX + garageSide * 1.9;
      const mbLocalZ = garageZ + 7.6;
      const hasGrill = backyardKind === 1;
      const actPick = (variantIdx + Math.floor(seed * 19)) % (hasGrill ? 5 : 4);
      const activity: HomeResidentActivity =
        actPick === 0
          ? 'water_flowers'
          : actPick === 1
            ? 'mailbox'
            : actPick === 2
              ? 'sweep_drive'
              : actPick === 3
                ? 'porch_wave'
                : 'backyard_grill';

      let startX = doorX;
      let startY = porchTopY;
      let startZ = wallFrontZ + 0.52;
      let targetX = startX;
      let targetY = startY;
      let targetZ = startZ;
      let faceX = startX;
      let faceZ = startZ + 1;
      let baseRotY = 0;
      let prop: THREE.Object3D | undefined;

      if (activity === 'water_flowers') {
        startX = -garageSide * 2.6;
        startY = 0.2;
        startZ = d / 2 + 2.18;
        targetX = startX;
        targetY = startY;
        targetZ = startZ;
        baseRotY = Math.PI;
        faceX = startX;
        faceZ = d / 2 + 1.25;
        // Little watering can attached to their right hand
        const can = new THREE.Group();
        const canMat = new THREE.MeshStandardMaterial({ color: 2278750, roughness: 0.45 });
        const body = new THREE.Mesh(cylGeo, canMat);
        body.scale.set(0.18, 0.22, 0.18);
        can.add(body);
        const spout = new THREE.Mesh(cylGeo, canMat);
        spout.scale.set(0.04, 0.28, 0.04);
        spout.position.set(0, 0.06, 0.18);
        spout.rotation.x = 1.05;
        can.add(spout);
        can.position.set(0, -0.58, 0.12);
        resBuilt.rightArm.add(can);
        prop = can;
      } else if (activity === 'mailbox') {
        startX = mbLocalX - garageSide * 0.62;
        startY = 0.2;
        startZ = mbLocalZ - 1.95;
        targetX = mbLocalX - garageSide * 0.62;
        targetY = 0.2;
        targetZ = mbLocalZ;
        faceX = mbLocalX;
        faceZ = mbLocalZ;
        baseRotY = 0;
        const env = new THREE.Mesh(boxGeo, matWallWhite);
        env.scale.set(0.18, 0.12, 0.02);
        env.position.set(0, -0.54, 0.08);
        env.visible = false;
        resBuilt.rightArm.add(env);
        prop = env;
      } else if (activity === 'sweep_drive') {
        startX = garageX - 0.95;
        startY = 0.22;
        startZ = garageZ + 7.9;
        targetX = garageX + 0.95;
        targetY = 0.22;
        targetZ = garageZ + 7.9;
        faceX = garageX;
        faceZ = garageZ + 6.5;
        baseRotY = Math.PI;
        // Wooden broom attached to their right hand
        const broom = new THREE.Group();
        const handle = new THREE.Mesh(cylGeo, matWood);
        handle.scale.set(0.036, 1.15, 0.036);
        handle.position.set(0, -0.25, 0.14);
        handle.rotation.x = 0.28;
        broom.add(handle);
        const bristles = new THREE.Mesh(boxGeo, matNeonGold);
        bristles.scale.set(0.32, 0.18, 0.08);
        bristles.position.set(0, -0.82, 0.3);
        broom.add(bristles);
        broom.position.set(-0.08, -0.35, 0.05);
        resBuilt.rightArm.add(broom);
        prop = broom;
      } else if (activity === 'porch_wave') {
        startX = doorX + (style === 2 ? -garageSide * 0.5 : garageSide * 0.68);
        startY = porchTopY;
        startZ = wallFrontZ + 0.52;
        targetX = startX;
        targetY = startY;
        targetZ = startZ;
        baseRotY = 0;
        faceX = startX;
        faceZ = startZ + 1;
      } else {
        // Backyard grilling right beside their own kettle grill
        const grillX = -garageSide * 0.6 + 2.05;
        const grillZ = -d / 2 - 1.15;
        startX = grillX - 0.72;
        startY = 0.38;
        startZ = grillZ;
        targetX = startX;
        targetY = startY;
        targetZ = startZ;
        baseRotY = Math.PI / 2;
        faceX = grillX;
        faceZ = grillZ;
        const spatula = new THREE.Mesh(boxGeo, matPole);
        spatula.scale.set(0.04, 0.03, 0.36);
        spatula.position.set(0, -0.54, 0.18);
        resBuilt.rightArm.add(spatula);
        prop = spatula;
      }

      resBuilt.group.position.set(startX, startY, startZ);
      resBuilt.group.rotation.y = baseRotY;
      houseGroup.add(resBuilt.group);

      homeResidents.push({
        owner: houseGroup,
        mesh: resBuilt.group,
        head: resBuilt.head,
        leftArm: resBuilt.leftArm,
        rightArm: resBuilt.rightArm,
        leftLeg: resBuilt.leftLeg,
        rightLeg: resBuilt.rightLeg,
        activity,
        homeWorldX: worldX,
        homeWorldZ: worldZ,
        baseRotY,
        phase: seed * Math.PI * 2 + variantIdx * 1.1,
        startX,
        startY,
        startZ,
        targetX,
        targetY,
        targetZ,
        faceX,
        faceZ,
        prop,
        waterTimer: seed * 0.4,
      });
    }

    // Post-and-rail picket fence replacing flat solid slabs
    const fenceMat = new THREE.MeshStandardMaterial({
      color: variantIdx % 2 === 0 ? 15857145 : 11969407,
      roughness: 0.9,
    });
    addPicketFenceRun(houseGroup, 0, -d / 2 - 3.9, w + 3.6, 0, fenceMat);
    for (const side of [-1, 1]) {
      addPicketFenceRun(houseGroup, side * (w / 2 + 1.8), -2.0, d + 3.2, Math.PI / 2, fenceMat);
    }

    parent.add(houseGroup);
    const padX = (w + 3.2) * 0.5;
    const padZ = (d + 1.2) * 0.5;
    colliders.push({
      minX: worldX - padX,
      maxX: worldX + padX,
      minZ: worldZ - padZ,
      maxZ: worldZ + padZ,
    });
  }

  function addStreetFurniture(
    parent: THREE.Group,
    x: number,
    z: number,
    rotY: number,
    withHydrant: boolean,
    withBanner = false,
    hydrantOffset?: readonly [number, number],
  ) {
    const poleBase = new THREE.Mesh(cylGeo, matCurb);
    poleBase.scale.set(0.36, 0.24, 0.36);
    poleBase.position.set(x, 0.22, z);
    parent.add(poleBase);
    const pole = new THREE.Mesh(cylGeo, matPole);
    pole.scale.set(0.18, 6.2, 0.18);
    pole.position.set(x, 3.1, z);
    pole.userData.solid = { halfW: 0.3, halfD: 0.3, walkThru: true };
    parent.add(pole);
    if (withBanner) {
      // Horizontal arm reaches out from the pole so the banner hangs under it
      const bannerDir = x > 0 ? -1 : 1;
      const bannerArm = new THREE.Mesh(boxGeo, matPole);
      bannerArm.scale.set(0.88, 0.12, 0.14);
      bannerArm.position.set(x + bannerDir * 0.36, 5.56, z);
      parent.add(bannerArm);
      for (const strapZ of [-0.28, 0.28]) {
        const strap = new THREE.Mesh(boxGeo, matPole);
        strap.scale.set(0.08, 0.14, 0.08);
        strap.position.set(x + bannerDir * 0.62, 5.49, z + strapZ);
        parent.add(strap);
      }
      const bannerCols = [13051432, 16358053, 1920728, 1402608];
      const bannerMat = new THREE.MeshStandardMaterial({
        color: bannerCols[Math.abs(Math.round(x * 3 + z * 7)) % bannerCols.length],
        roughness: 0.85,
        side: THREE.DoubleSide,
      });
      const cloth = new THREE.Mesh(boxGeo, bannerMat);
      cloth.scale.set(0.05, 1.0, 0.74);
      cloth.position.set(x + bannerDir * 0.62, 4.98, z);
      parent.add(cloth);
      porchFlags.push({ cloth, baseRotY: 0, phase: x * 0.7 + z * 0.3 });
    }
    const arm = new THREE.Mesh(boxGeo, matPole);
    arm.scale.set(0.14, 0.14, 1.8);
    arm.position.set(x + Math.sin(rotY) * 0.8, 6.1, z + Math.cos(rotY) * 0.8);
    arm.rotation.y = rotY;
    parent.add(arm);
    const bulb = new THREE.Mesh(boxGeo, matLampBulb);
    bulb.scale.set(0.32, 0.12, 0.48);
    bulb.position.set(x + Math.sin(rotY) * 1.45, 6.02, z + Math.cos(rotY) * 1.45);
    bulb.rotation.y = rotY;
    if (perchSpots && biome === 'suburbs') {
      perchSpots.push({
        owner: parent,
        x: chunkWorldX + x + Math.sin(rotY) * 1.25,
        y: 6.26,
        z: chunkWorldZ + z + Math.cos(rotY) * 1.25,
        rotY,
      });
    }
    parent.add(bulb);
    const poolGeo = new THREE.PlaneGeometry(11.5, 11.5);
    poolGeo.rotateX(-Math.PI / 2);
    const pool = new THREE.Mesh(poolGeo, matLampPool);
    pool.position.set(x + Math.sin(rotY) * 1.85, 0.06, z + Math.cos(rotY) * 1.85);
    parent.add(pool);
    if (withHydrant) {
      const hx = x + (hydrantOffset ? hydrantOffset[0] : 1.4);
      const hz = z + (hydrantOffset ? hydrantOffset[1] : 0);
      const hydBase = new THREE.Mesh(cylGeo, matCurb);
      hydBase.scale.set(0.42, 0.12, 0.42);
      hydBase.position.set(hx, 0.17, hz);
      parent.add(hydBase);
      const hyd = new THREE.Mesh(cylGeo, matHydrant);
      hyd.scale.set(0.3, 0.68, 0.3);
      hyd.position.set(hx, 0.52, hz);
      hyd.userData.solid = { halfW: 0.32, halfD: 0.32, walkThru: true };
      parent.add(hyd);
      const hydNoz = new THREE.Mesh(cylGeo, matPole);
      hydNoz.rotation.z = Math.PI / 2;
      hydNoz.scale.set(0.14, 0.42, 0.14);
      hydNoz.position.set(hx, 0.62, hz);
      parent.add(hydNoz);
      const hydCap = new THREE.Mesh(sphereGeo, matHydrant);
      hydCap.scale.set(0.32, 0.18, 0.32);
      hydCap.position.set(hx, 0.86, hz);
      parent.add(hydCap);
    }
  }

  function addSuburbanSign(
    parent: THREE.Group,
    x: number,
    z: number,
    laneDirX: number,
    laneDirZ: number,
    kind: 'stop' | 'speed' | 'ped',
  ) {
    const signGroup = new THREE.Group();
    signGroup.position.set(x, 0.16, z);
    signGroup.rotation.y = Math.atan2(-laneDirX, -laneDirZ);
    signGroup.userData.solid = { halfW: 0.26, halfD: 0.26, walkThru: true };
    const post = new THREE.Mesh(cylGeo, matPole);
    post.scale.set(0.1, 3.1, 0.1);
    post.position.set(0, 1.55, 0);
    signGroup.add(post);
    if (kind === 'stop') {
      const octMesh = new THREE.Mesh(octagonGeo, [matSignBack, matStopFace, matSignBack]);
      octMesh.position.set(0, 2.75, 0.06);
      signGroup.add(octMesh);
      const stopBar = new THREE.Mesh(boxGeo, matWhiteLine);
      stopBar.scale.set(5.2, 0.03, 0.48);
      stopBar.position.set(-4.45, -0.105, 0.5);
      signGroup.add(stopBar);
    } else if (kind === 'speed') {
      const plate = new THREE.Mesh(signPlateGeo, [matSignBack, matSpeedLimit]);
      plate.scale.set(0.86, 1.08, 0.07);
      plate.position.set(0, 2.65, 0.06);
      plate.matrixAutoUpdate = false;
      plate.updateMatrix();
      signGroup.add(plate);
    } else {
      const diamond = new THREE.Mesh(signPlateGeo, [matSignBack, matPedCross]);
      diamond.scale.set(0.84, 0.84, 0.07);
      diamond.rotation.z = Math.PI / 4;
      diamond.position.set(0, 2.68, 0.06);
      diamond.matrixAutoUpdate = false;
      diamond.updateMatrix();
      signGroup.add(diamond);
    }
    parent.add(signGroup);
  }

  function buildSmallCityBlock(
    parent: THREE.Group,
    colliders: ColliderBox[],
    cx: number,
    cz: number,
    signalCorners: {
      sx: 1 | -1;
      sz: 1 | -1;
      hasNsArm: boolean;
      hasEwArm: boolean;
      hasPedNs: boolean;
      hasPedEw: boolean;
      nodeGx: number;
      nodeGz: number;
    }[] = [],
  ) {
    const h0 = blockHash(gx, gz, 11);
    const h1 = blockHash(gx, gz, 29);
    const h2 = blockHash(gx, gz, 47);

    const urbanLot = makeLotMesh(LOT_HALF, getCurveLotCuts(gx, gz), matCityPlaza);
    if (urbanLot) {
      parent.add(urbanLot);
    } else {
      const lotBox = new THREE.Mesh(boxGeo, matCityPlaza);
      lotBox.scale.set(LOT_HALF * 2, 0.18, LOT_HALF * 2);
      lotBox.position.set(0, 0.09, 0);
      parent.add(lotBox);
    }

    const archetype = Math.floor(h0 * 7);
    // Buildings grow taller toward downtown and step down toward the city edges
    const centerGz = getCityBorderGz(CITY_GATEWAY_GX) - 7;
    const downtownDist = Math.sqrt((gx - CITY_GATEWAY_GX) ** 2 + (gz - centerGz) ** 2);
    const heightBonus = downtownDist < 8 ? 2 : downtownDist < 15 ? 1 : 0;

    const addShopSignBoard = (
      label: string,
      bgHex: string,
      fgHex: string,
      borderHex: string,
      w: number,
      h: number,
      x: number,
      y: number,
      z: number,
      rotY = 0,
    ) => {
      const faceMat = getShopSignFaceMat(label, bgHex, fgHex, borderHex, w, h, maxAnisotropy, ctx.sharedMats);
      const board = new THREE.Mesh(signBoardGeo, [matSignBack, faceMat]);
      board.matrixAutoUpdate = false;
      board.scale.set(w, h, 0.28);
      board.position.set(x, y, z);
      board.rotation.y = rotY;
      board.updateMatrix();
      parent.add(board);
    };

    const addShopFrontDetails = (
      bx: number,
      bz: number,
      bw: number,
      bd: number,
      facingSouth: boolean,
      awningColor1: number,
      awningColor2: number,
      windowItemColors: number[],
    ) => {
      const frontZ = facingSouth ? bz + bd / 2 : bz - bd / 2;
      const outDir = facingSouth ? 1 : -1;
      // Glass and door frame sit right on the wall face (no gap behind them)
      const dispGlass = new THREE.Mesh(boxGeo, matShopWindowGlow);
      dispGlass.scale.set(bw * 0.68, 2.1, 0.16);
      dispGlass.position.set(bx, 1.55, frontZ + outDir * 0.08);
      parent.add(dispGlass);
      const doorFrame = new THREE.Mesh(boxGeo, matWood);
      doorFrame.scale.set(1.25, 2.3, 0.2);
      doorFrame.position.set(bx + bw * 0.28, 1.35, frontZ + outDir * 0.1);
      parent.add(doorFrame);
      // Welcome mat in front of the shop door rests on the lot surface
      const doorMat = new THREE.Mesh(boxGeo, matBrickBrown);
      doorMat.scale.set(1.5, 0.04, 0.9);
      doorMat.position.set(bx + bw * 0.28, 0.195, frontZ + outDir * 0.75);
      parent.add(doorMat);
      windowItemColors.forEach((col, idx) => {
        const itemMat = sharedStdMat(
          `shopItem:${col}`,
          { color: col, emissive: col, emissiveIntensity: 0.22, roughness: 0.6 },
          ctx.sharedMats,
        );
        const item = new THREE.Mesh(boxGeo, itemMat);
        item.scale.set(0.65, 0.55 + (idx % 2) * 0.25, 0.45);
        item.position.set(bx - bw * 0.22 + idx * 1.15, 1.15, frontZ + outDir * 0.24);
        parent.add(item);
      });
      const stripeCount = 6;
      const stripeW = (bw * 0.86) / stripeCount;
      for (let s = 0; s < stripeCount; s++) {
        const stripeMat = new THREE.MeshStandardMaterial({
          color: s % 2 === 0 ? awningColor1 : awningColor2,
          roughness: 0.85,
        });
        const seg = new THREE.Mesh(boxGeo, stripeMat);
        seg.scale.set(stripeW, 0.35, 1.65);
        seg.position.set(bx - (bw * 0.86) / 2 + stripeW * (s + 0.5), 3.15, frontZ + outDir * 0.8);
        seg.rotation.x = outDir * 0.22;
        parent.add(seg);
      }
    };

    const addPatioTableUmbrella = (tx: number, tz: number, umbrellaHex: number) => {
      const tablePole = new THREE.Mesh(cylGeo, matPole);
      tablePole.scale.set(0.1, 2.3, 0.1);
      tablePole.position.set(tx, 1.35, tz);
      parent.add(tablePole);
      const tableTop = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.85, 0.12, 12), matWallWhite);
      tableTop.position.set(tx, 0.92, tz);
      tableTop.userData.solid = { halfW: 1.05, halfD: 0.8 };
      parent.add(tableTop);
      const umbMat = new THREE.MeshStandardMaterial({ color: umbrellaHex, roughness: 0.85 });
      const umbrella = new THREE.Mesh(new THREE.ConeGeometry(1.45, 0.75, 10), umbMat);
      umbrella.position.set(tx, 2.55, tz);
      parent.add(umbrella);
      for (const cOff of [-0.95, 0.95]) {
        const chair = new THREE.Mesh(boxGeo, matWood);
        chair.scale.set(0.45, 0.55, 0.45);
        chair.position.set(tx + cOff, 0.48, tz);
        parent.add(chair);
      }
    };

    // Shared city materials for richer facades, roofs and parked cars
    const matGlassDark = new THREE.MeshStandardMaterial({ color: 1974575, roughness: 0.25, metalness: 0.45 });
    const matRoofTrim = new THREE.MeshStandardMaterial({ color: 11125666, roughness: 0.85 });
    const parkedPalette = [2450411, 16317180, 4674921, 366185, 14251782, 8141549, 959977, 14079954, 3245739];

    // Rows of framed lit and dark windows on the front and side walls of a building
    const addFacadeWindows = (
      bx: number,
      bz: number,
      bw: number,
      bd: number,
      baseY: number,
      topY: number,
      facingSouth: boolean,
      seed: number,
    ) => {
      const cols = Math.max(2, Math.floor(bw / 3.1));
      const gap = 1.9;
      const winW = 1.5;
      const winH = 1.55;
      const startX = bx - ((cols - 1) * (winW + gap)) / 2;
      const frontZ = facingSouth ? bz + bd / 2 : bz - bd / 2;
      const out = facingSouth ? 0.1 : -0.1;
      for (let y = baseY; y <= topY - 1.0; y += 3.1) {
        for (let c = 0; c < cols; c++) {
          const wx = startX + c * (winW + gap);
          const lit = blockHash(gx * 3 + c, gz * 5 + Math.round(y * 2), 401 + Math.round(seed * 100)) > 0.42;
          const frame = new THREE.Mesh(boxGeo, matRoofTrim);
          frame.scale.set(winW + 0.3, winH + 0.3, 0.12);
          frame.position.set(wx, y, frontZ + out);
          parent.add(frame);
          const win = new THREE.Mesh(boxGeo, lit ? matGlassLit : matGlassDark);
          win.scale.set(winW, winH, 0.14);
          win.position.set(wx, y, frontZ + out * 1.6);
          parent.add(win);
          const sill = new THREE.Mesh(boxGeo, matStone);
          sill.scale.set(winW + 0.5, 0.14, 0.34);
          sill.position.set(wx, y - winH / 2 - 0.18, frontZ + out * 2.2);
          parent.add(sill);
        }
      }
      const sideCols = Math.max(1, Math.floor(bd / 4.2));
      const startZ = bz - ((sideCols - 1) * 2.9) / 2;
      for (let y = baseY; y <= topY - 1.0; y += 3.1) {
        for (let c = 0; c < sideCols; c++) {
          const wz = startZ + c * 2.9;
          const lit = blockHash(gx * 7 + c, gz * 3 + Math.round(y * 2), 457) > 0.5;
          for (const side of [-1, 1]) {
            const frame = new THREE.Mesh(boxGeo, matRoofTrim);
            frame.scale.set(0.12, winH + 0.3, winW + 0.2);
            frame.position.set(bx + side * (bw / 2 + 0.08), y, wz);
            parent.add(frame);
            const win = new THREE.Mesh(boxGeo, lit ? matGlassLit : matGlassDark);
            win.scale.set(0.14, winH, winW);
            win.position.set(bx + side * (bw / 2 + 0.16), y, wz);
            parent.add(win);
          }
        }
      }
    };

    // Rooftop parapet, AC units, antenna, and an optional water tank
    const addRooftop = (bx: number, bz: number, topY: number, bw: number, bd: number, seed: number) => {
      const rimH = 0.7;
      for (const side of [-1, 1]) {
        const rimX = new THREE.Mesh(boxGeo, matRoofTrim);
        rimX.scale.set(0.35, rimH, Math.max(0.4, bd - 0.55));
        rimX.position.set(bx + side * (bw / 2 - 0.1), topY + rimH / 2, bz);
        parent.add(rimX);
        const rimZ = new THREE.Mesh(boxGeo, matRoofTrim);
        rimZ.scale.set(bw + 0.15, rimH, 0.35);
        rimZ.position.set(bx, topY + rimH / 2, bz + side * (bd / 2 - 0.1));
        parent.add(rimZ);
      }
      const acCount = 1 + Math.floor(blockHash(gx, gz, 500 + Math.round(seed * 50)) * 2);
      for (let i = 0; i < acCount; i++) {
        const ax = bx - bw * 0.25 + i * Math.min(3.2, bw * 0.35);
        const az = bz - bd * 0.2 + (i % 2) * bd * 0.25;
        const ac = new THREE.Mesh(boxGeo, matStone);
        ac.scale.set(1.7, 0.95, 1.25);
        ac.position.set(ax, topY + 0.48, az);
        parent.add(ac);
        const fan = new THREE.Mesh(cylGeo, polBlack);
        fan.scale.set(0.38, 0.1, 0.38);
        fan.position.set(ax, topY + 0.98, az);
        parent.add(fan);
      }
      if (bw >= 13 && seed > 0.35) {
        const tx = bx + bw * 0.28;
        const tz = bz + bd * 0.18;
        for (const [lx, lz] of [[-0.8, -0.8], [0.8, -0.8], [-0.8, 0.8], [0.8, 0.8]] as const) {
          const leg = new THREE.Mesh(boxGeo, matPole);
          leg.scale.set(0.14, 1.5, 0.14);
          leg.position.set(tx + lx, topY + 0.75, tz + lz);
          parent.add(leg);
        }
        const tank = new THREE.Mesh(cylGeo, matWood);
        tank.scale.set(1.35, 2.2, 1.35);
        tank.position.set(tx, topY + 2.6, tz);
        parent.add(tank);
        const tankRoof = new THREE.Mesh(coneGeo, matSlateRoof);
        tankRoof.scale.set(1.6, 0.9, 1.6);
        tankRoof.position.set(tx, topY + 4.1, tz);
        parent.add(tankRoof);
      }
      if (seed < 0.75) {
        const axx = bx - bw * 0.3;
        const azz = bz + bd * 0.25;
        const mast = new THREE.Mesh(cylGeo, matPole);
        mast.scale.set(0.07, 2.8, 0.07);
        mast.position.set(axx, topY + 1.4, azz);
        parent.add(mast);
        for (let b = 0; b < 3; b++) {
          const bar = new THREE.Mesh(boxGeo, matPole);
          bar.scale.set(1.1 - b * 0.22, 0.06, 0.06);
          bar.position.set(axx, topY + 1.3 + b * 0.55, azz);
          parent.add(bar);
        }
      }
    };

    // Rows of painted parking bays with parked cars
    const addParkingRows = (
      lotX: number,
      padW: number,
      rows: { z: number; facing: 1 | -1 }[],
      seed: number,
      fillRate = 0.45,
    ) => {
      const stallW = 2.9;
      const stallD = 5.2;
      const stallCount = Math.floor(padW / stallW);
      const startX = lotX - ((stallCount - 1) * stallW) / 2;
      for (let r = 0; r < rows.length; r++) {
        const row = rows[r];
        for (let i = 0; i <= stallCount; i++) {
          const line = new THREE.Mesh(boxGeo, matWhiteLine);
          line.scale.set(0.12, 0.03, stallD);
          line.position.set(lotX - (stallCount * stallW) / 2 + i * stallW, 0.268, row.z);
          parent.add(line);
        }
        for (let i = 0; i < stallCount; i++) {
          const h = blockHash(gx * 13 + i, gz * 11 + r, 601 + Math.round(seed * 40));
          if (h > fillRate + 0.12) continue;
          const px = startX + i * stallW;
          const col = parkedPalette[Math.floor(blockHash(gx + i, gz + r, 613) * parkedPalette.length)];
          const kind = h < fillRate * 0.35 ? 'pickup' : 'sedan';
          const car = buildTrafficMesh(assets, kind, col, Math.floor(h * 20)).group;
          car.scale.setScalar(0.9);
          car.position.set(px, 0.25, row.z + (row.facing > 0 ? 0.2 : -0.2));
          car.rotation.y = row.facing > 0 ? 0 : Math.PI;
          car.userData.solid = { halfW: 1.18, halfD: 2.3 };
          parent.add(car);
        }
      }
    };

    // Back alley clutter: dumpster, boxes and trash bags
    const matDumpster = new THREE.MeshStandardMaterial({ color: 2574139, roughness: 0.7, metalness: 0.15 });
    const addAlleyProps = (ax: number, az: number, rotY: number) => {
      const dumpster = new THREE.Mesh(boxGeo, matDumpster);
      dumpster.scale.set(2.5, 1.3, 1.3);
      dumpster.position.set(ax, 0.9, az);
      dumpster.rotation.y = rotY;
      dumpster.userData.solid = { halfW: 1.3, halfD: 0.72 };
      parent.add(dumpster);
      const lid = new THREE.Mesh(boxGeo, polBlack);
      lid.scale.set(2.6, 0.12, 1.42);
      lid.position.set(ax, 1.62, az);
      lid.rotation.y = rotY;
      lid.rotation.x = 0.12;
      parent.add(lid);
      for (const [ox, oz, s, hg] of [[1.8, 0.5, 0.65, 0.55], [2.2, -0.4, 0.5, 0.42]] as const) {
        const box2 = new THREE.Mesh(boxGeo, matWood);
        box2.scale.set(s, hg, s);
        box2.position.set(ax + ox, hg / 2 + 0.22, az + oz);
        box2.rotation.y = (ox + oz) * 0.6;
        parent.add(box2);
      }
      for (const [bx3, bz3, bs] of [[1.5, 1.6, 0.55], [2.3, 1.3, 0.45]] as const) {
        const bag = new THREE.Mesh(sphereGeo, polBlack);
        bag.scale.set(bs, bs * 0.9, bs);
        bag.position.set(ax + bx3, bs * 0.45 + 0.22, az + bz3);
        parent.add(bag);
      }
    };

    // Neighbourhood folk around the block — animated with varied lifelike idle behaviors (never frozen statues)
    const addStaticPerson = (
      px: number,
      pz: number,
      rotY: number,
      idx: number,
      isChild = false,
      baseY = 0.22,
      overrideIdleKind?: NpcIdleKind,
    ) => {
      const built = buildPedestrianMesh(assets, idx, { isChild });
      built.group.position.set(px, baseY, pz);
      built.group.rotation.y = rotY;
      parent.add(built.group);
      const idleModes: readonly ('wait' | 'chat' | 'phone' | 'pace')[] = [
        'wait',
        'chat',
        'phone',
        'pace',
      ];
      const h = Math.abs(Math.sin(px * 12.9898 + pz * 78.233 + idx * 37.719) * 43758.5453) % 1;
      const idleKind: NpcIdleKind =
        overrideIdleKind ??
        idleModes[Math.floor(h * idleModes.length) % idleModes.length];
      seatedBenchNpcs.push({
        mesh: built.group,
        head: built.head,
        rightArm: built.rightArm,
        leftArm: built.leftArm,
        leftLeg: built.leftLeg,
        rightLeg: built.rightLeg,
        offsetX: px,
        offsetZ: pz,
        baseY,
        rotY,
        phase: h * Math.PI * 2,
        idleKind,
      });
    };

    const cityRoads = {
      N: mask.hasWestEdge,
      S: bottomEwActive,
      E: rightNsActive,
      W: mask.hasNorthEdge,
    };
    const isCornerClear = (nMask: typeof mask) => !isNodePerpCurve(nMask) && nMask.armCount !== 1;
    const activeDriveways = cityDriveways;
    const isClearOfDriveways = (dir: 'N' | 'S' | 'E' | 'W', coord: number, halfSpan = 0.7) =>
      !activeDriveways.some(
        (d) => d.dir === dir && Math.abs(coord - d.cross) < d.width / 2 + halfSpan + 1.0,
      );

    // Raised stone/concrete city planter bed with optional shrubs, flowers, or centered street tree
    const addCityPlanter = (
      px: number,
      pz: number,
      pw: number,
      pd: number,
      seed: number,
      withTree = false,
      treeScale = 0.92,
      treeVariant = 0,
      baseY = 0.18,
    ) => {
      const boxH = 0.36;
      const rim = new THREE.Mesh(boxGeo, matCurb);
      rim.scale.set(pw + 0.34, boxH, pd + 0.34);
      rim.position.set(px, baseY + boxH / 2, pz);
      rim.userData.solid = { halfW: pw / 2 + 0.17, halfD: pd / 2 + 0.17, top: baseY + boxH, walkThru: true };
      parent.add(rim);
      const soil = new THREE.Mesh(boxGeo, matMulch);
      soil.scale.set(pw, boxH + 0.04, pd);
      soil.position.set(px, baseY + boxH / 2, pz);
      parent.add(soil);
      if (withTree) {
        addTree(parent, px, pz, treeScale, treeVariant);
      } else {
        const hedgeCount = Math.max(1, Math.floor(Math.max(pw, pd) / 1.4));
        const alongX = pw >= pd;
        for (let hi = 0; hi < hedgeCount; hi++) {
          const t = hedgeCount === 1 ? 0 : (hi / (hedgeCount - 1) - 0.5) * ((alongX ? pw : pd) - 0.95);
          const hx = px + (alongX ? t : 0);
          const hz = pz + (alongX ? 0 : t);
          const shrub = new THREE.Mesh(sphereGeo, (hi + Math.floor(seed * 7)) % 2 === 0 ? matLeafDark : matFoliage1);
          const rad = Math.min(pw, pd) * 0.48;
          shrub.scale.set(rad * 1.15, 0.72 + (hi % 2) * 0.16, rad * 1.15);
          shrub.position.set(hx, baseY + boxH + 0.24, hz);
          parent.add(shrub);
        }
        const flowerCols = [16007006, 16436245, 11032055, 16347926, 15485081];
        const fCount = Math.max(2, Math.floor(Math.max(pw, pd) / 0.85));
        for (let fi = 0; fi < fCount; fi++) {
          const t = (fi / Math.max(1, fCount - 1) - 0.5) * ((alongX ? pw : pd) - 0.6);
          const side = fi % 2 === 0 ? 1 : -1;
          const fx = px + (alongX ? t : side * (pw * 0.24));
          const fz = pz + (alongX ? side * (pd * 0.24) : t);
          const bloom = new THREE.Mesh(
            sphereGeo,
            new THREE.MeshStandardMaterial({
              color: flowerCols[(fi + Math.floor(seed * 11)) % flowerCols.length],
              roughness: 0.82,
            }),
          );
          bloom.scale.set(0.24, 0.18, 0.24);
          bloom.position.set(fx, baseY + boxH + 0.14, fz);
          parent.add(bloom);
        }
      }
    };

    const addCityTrashCan = (tx: number, tz: number, baseY = 0.12) => {
      const can = new THREE.Mesh(cylGeo, matCurb);
      can.scale.set(0.56, 0.86, 0.56);
      can.position.set(tx, baseY + 0.43, tz);
      can.userData.solid = { halfW: 0.3, halfD: 0.3, walkThru: true };
      parent.add(can);
      const band = new THREE.Mesh(cylGeo, polBlack);
      band.scale.set(0.59, 0.12, 0.59);
      band.position.set(tx, baseY + 0.72, tz);
      parent.add(band);
      const dome = new THREE.Mesh(sphereGeo, matPole);
      dome.scale.set(0.56, 0.28, 0.56);
      dome.position.set(tx, baseY + 0.86, tz);
      parent.add(dome);
    };

    const addNewsBoxCluster = (nx: number, nz: number, rotY: number, baseY = 0.12) => {
      const g = new THREE.Group();
      g.position.set(nx, baseY, nz);
      g.rotation.y = rotY;
      g.userData.solid = { halfW: 0.82, halfD: 0.32, walkThru: true };
      const boxCols = [14427686, 2450411, 16096779];
      boxCols.forEach((col, i) => {
        const bx = (i - 1) * 0.54;
        const body = new THREE.Mesh(
          boxGeo,
          sharedStdMat(`newsBox:${col}`, { color: col, roughness: 0.55 }, ctx.sharedMats),
        );
        body.scale.set(0.48, 1.05, 0.44);
        body.position.set(bx, 0.525, 0);
        g.add(body);
        const win = new THREE.Mesh(boxGeo, matGlassLit);
        win.scale.set(0.36, 0.36, 0.05);
        win.position.set(bx, 0.78, 0.22);
        g.add(win);
      });
      parent.add(g);
    };

    const addBollardRow = (
      x0: number,
      z0: number,
      x1: number,
      z1: number,
      count: number,
      baseY = 0.18,
    ) => {
      for (let i = 0; i < count; i++) {
        const t = count === 1 ? 0.5 : i / (count - 1);
        const bx = x0 + (x1 - x0) * t;
        const bz = z0 + (z1 - z0) * t;
        const post = new THREE.Mesh(cylGeo, matCurb);
        post.scale.set(0.18, 0.86, 0.18);
        post.position.set(bx, baseY + 0.43, bz);
        post.userData.solid = { halfW: 0.16, halfD: 0.16, walkThru: true };
        parent.add(post);
        const ring = new THREE.Mesh(cylGeo, matWallWhite);
        ring.scale.set(0.2, 0.1, 0.2);
        ring.position.set(bx, baseY + 0.72, bz);
        parent.add(ring);
      }
    };

    // Low concrete wheel-stop curbs framing city parking lots, automatically leaving gaps at active driveways
    const addParkingLotCurbs = (
      lotX: number,
      lotZ: number,
      lotW: number,
      lotD: number,
      padTop = 0.25,
    ) => {
      const curbH = 0.16;
      const curbT = 0.28;
      const addSplitRun = (
        dir: 'N' | 'S' | 'E' | 'W',
        fixedCoord: number,
        spanStart: number,
        spanEnd: number,
      ) => {
        const isZ = dir === 'N' || dir === 'S';
        const gaps: [number, number][] = activeDriveways
          .filter((d) => d.dir === dir)
          .map((d): [number, number] => [d.cross - d.width / 2 - 0.35, d.cross + d.width / 2 + 0.35])
          .sort((a, b) => a[0] - b[0]);
        let cursor = spanStart;
        const flush = (a: number, b: number) => {
          const len = b - a;
          if (len < 1.2) return;
          const mid = (a + b) / 2;
          const c = new THREE.Mesh(boxGeo, matCurb);
          c.scale.set(isZ ? len : curbT, curbH, isZ ? curbT : len);
          c.position.set(isZ ? mid : fixedCoord, padTop + curbH / 2 - 0.02, isZ ? fixedCoord : mid);
          parent.add(c);
        };
        for (const [g0, g1] of gaps) {
          if (g0 > cursor) flush(cursor, Math.min(g0, spanEnd));
          cursor = Math.max(cursor, g1);
        }
        if (cursor < spanEnd) flush(cursor, spanEnd);
      };
      // Inset curbs 5 cm from the asphalt edges and stop them at the corners so no faces are flush
      const inset = 0.05;
      const x0 = lotX - lotW / 2 + inset;
      const x1 = lotX + lotW / 2 - inset;
      const z0 = lotZ - lotD / 2 + inset;
      const z1 = lotZ + lotD / 2 - inset;
      addSplitRun('S', z1 - curbT / 2, x0 + curbT, x1 - curbT);
      addSplitRun('N', z0 + curbT / 2, x0 + curbT, x1 - curbT);
      addSplitRun('E', x1 - curbT / 2, z0 + curbT, z1 - curbT);
      addSplitRun('W', x0 + curbT / 2, z0 + curbT, z1 - curbT);
    };

    // Parked bicycle slotted in a rack: frame, tyres, saddle, bars and a basket, no rider
    const addParkedBike = (
      px: number,
      pz: number,
      rotY: number,
      variant: number,
      lean = 0.09,
      baseY = 0.12,
    ) => {
      const bike = new THREE.Group();
      bike.position.set(px, baseY, pz);
      bike.rotation.set(0, rotY, lean);
      parent.add(bike);
      const bikeCols = [2914010, 15295578, 16096779, 4496306, 1409085];
      const frameCol = bikeCols[Math.abs(variant) % bikeCols.length];
      const frameMat = sharedStdMat(
        `parkedBike:${frameCol}`,
        { color: frameCol, roughness: 0.45, metalness: 0.2 },
        ctx.sharedMats,
      );
      const wheelGeo = getParkedBikeWheelGeo();
      for (const wz of [-0.56, 0.56]) {
        const wheel = new THREE.Mesh(wheelGeo, wheelMat);
        wheel.position.set(0, 0.355, wz);
        bike.add(wheel);
      }
      const part = (
        geo: THREE.BufferGeometry,
        mat: THREE.Material,
        sx: number,
        sy: number,
        sz: number,
        x: number,
        y: number,
        z: number,
        rx = 0,
      ) => {
        const m = new THREE.Mesh(geo, mat);
        m.scale.set(sx, sy, sz);
        m.position.set(x, y, z);
        m.rotation.x = rx;
        bike.add(m);
      };
      part(cylGeo, frameMat, 0.055, 0.82, 0.055, 0, 0.56, 0.08, 0.88);
      part(cylGeo, frameMat, 0.055, 0.68, 0.055, 0, 0.62, -0.22, -0.2);
      part(cylGeo, frameMat, 0.05, 0.72, 0.05, 0, 0.68, 0.44, -0.25);
      part(boxGeo, polBlack, 0.16, 0.07, 0.32, 0, 0.95, -0.31);
      part(boxGeo, matPole, 0.62, 0.05, 0.05, 0, 1.02, 0.36);
      if (Math.abs(variant) % 2 === 0) {
        part(
          boxGeo,
          sharedStdMat('parkedBikeBasket', { color: 12030816, roughness: 0.9 }, ctx.sharedMats),
          0.32,
          0.24,
          0.26,
          0,
          0.92,
          0.44,
        );
      }
    };

    // Street life for the whole city: one food cart, flower stand, fruit stand or busker per block
    const addStreetLife = (
      kind: 'hotdog' | 'flowers' | 'fruit' | 'music',
      vx: number,
      vz: number,
      rotY: number,
      seed: number,
      baseY = 0.12,
    ) => {
      const g = new THREE.Group();
      g.position.set(vx, baseY, vz);
      g.rotation.y = rotY;
      parent.add(g);
      const std = (key: string, color: number, roughness: number, metalness = 0) =>
        sharedStdMat(`street:${key}`, { color, roughness, metalness }, ctx.sharedMats);
      const P = (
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
      ) => {
        const m = new THREE.Mesh(geo, mat);
        m.scale.set(sx, sy, sz);
        m.position.set(x, y, z);
        m.rotation.set(rx, ry, rz);
        g.add(m);
        return m;
      };
      const placePerson = (lx: number, lz: number, yaw: number, variant: number) => {
        const wx = vx + lx * Math.cos(rotY) + lz * Math.sin(rotY);
        const wz = vz - lx * Math.sin(rotY) + lz * Math.cos(rotY);
        addStaticPerson(wx, wz, rotY + yaw, variant, false, baseY);
      };

      const steel = std('steel', 0x9ca3af, 0.5, 0.35);
      const red = std('red', 0xdc2626, 0.7);
      const green = std('green', 0x16a34a, 0.75);
      const yellow = std('yellow', 0xfacc15, 0.7);
      const tan = std('tan', 0xeab676, 0.85);
      const sausage = std('sausage', 0xa8552b, 0.7);
      const vendorIdx = Math.floor(seed * 5) + 1;

      if (kind === 'hotdog') {
        g.userData.solid = { halfW: 1.25, halfD: 0.7, walkThru: true };
        // Red push cart with steel top, wheels, umbrella and hot dogs
        P(boxGeo, polBlack, 1.9, 0.1, 0.86, 0, 0.31, 0);
        P(boxGeo, red, 1.9, 0.86, 0.86, 0, 0.78, 0);
        P(boxGeo, steel, 2.04, 0.06, 0.98, 0, 1.24, 0);
        for (const wx of [-0.62, 0.62]) {
          P(cylGeo, polBlack, 0.66, 0.12, 0.66, wx, 0.33, 0, Math.PI / 2);
        }
        // Menu board on the street side
        P(boxGeo, matWallWhite, 0.84, 0.34, 0.04, 0, 0.72, 0.445);
        P(boxGeo, red, 0.6, 0.08, 0.03, 0, 0.8, 0.47);
        P(boxGeo, yellow, 0.44, 0.06, 0.03, 0, 0.67, 0.47);
        // Hot dog tray on top
        P(boxGeo, steel, 0.86, 0.08, 0.52, -0.34, 1.31, 0.02);
        for (const hx of [-0.62, -0.2]) {
          P(boxGeo, tan, 0.38, 0.09, 0.16, hx, 1.39, 0);
          P(boxGeo, sausage, 0.42, 0.06, 0.08, hx, 1.45, 0);
        }
        P(cylGeo, yellow, 0.09, 0.28, 0.09, 0.24, 1.42, 0.04);
        // Umbrella with a white trim ring under the canopy
        P(cylGeo, matPole, 0.07, 1.86, 0.07, 0.3, 2.16, -0.05);
        P(coneGeo, red, 2.5, 0.62, 2.5, 0.3, 2.98, -0.05);
        P(cylGeo, matWallWhite, 2.56, 0.06, 2.56, 0.3, 2.665, -0.05);
        P(sphereGeo, matWallWhite, 0.16, 0.16, 0.16, 0.3, 3.32, -0.05);
        // Vendor behind the cart, customer in front on some blocks
        placePerson(0.15, -0.72, 0, vendorIdx);
        if (seed > 0.55) placePerson(-0.45, 1.05, Math.PI, vendorIdx + 3);
      } else if (kind === 'flowers') {
        g.userData.solid = { halfW: 1.3, halfD: 0.75, walkThru: true };
        // Wooden table with galvanized buckets full of flowers
        P(boxGeo, matWood, 1.95, 0.08, 0.82, 0, 0.95, 0);
        for (const lx of [-0.78, 0.78]) {
          P(boxGeo, matWood, 0.12, 0.9, 0.66, lx, 0.46, 0);
        }
        P(boxGeo, matWood, 1.6, 0.08, 0.1, 0, 0.42, 0);
        const bloomCols = [0xf43f5e, 0xfacc15, 0xf97316, 0xa855f7, 0xf472b6, 0xfb7185];
        const buckets: [number, number, number, number][] = [
          [-0.62, 1.2, 0, 0],
          [0, 1.2, 0, 1],
          [0.62, 1.2, 0, 2],
          [-0.45, 0.21, 0.62, 3],
          [0.45, 0.21, 0.62, 4],
        ];
        for (const [bx, by, bz, bi] of buckets) {
          P(cylGeo, steel, 0.36, 0.42, 0.36, bx, by, bz);
          P(sphereGeo, matFoliage1, 0.46, 0.3, 0.42, bx, by + 0.28, bz);
          for (let f = 0; f < 5; f++) {
            const ang = (f / 5) * Math.PI * 2 + bi * 0.7;
            const col = bloomCols[(bi + f) % bloomCols.length];
            P(
              sphereGeo,
              std(`bloom:${col}`, col, 0.8),
              0.22,
              0.2,
              0.22,
              bx + Math.cos(ang) * 0.17,
              by + 0.4 + (f % 2) * 0.07,
              bz + Math.sin(ang) * 0.15,
            );
          }
        }
        // Vendor behind the table, customer in front on some blocks
        placePerson(0.15, -0.68, 0, vendorIdx);
        if (seed > 0.55) placePerson(0, 1.05, Math.PI, vendorIdx + 3);
      } else if (kind === 'fruit') {
        g.userData.solid = { halfW: 1.35, halfD: 0.85, walkThru: true };
        // Striped awning over a wooden produce table with crates of fruit
        for (const px of [-0.98, 0.98]) {
          P(cylGeo, matPole, 0.07, 2.45, 0.07, px, 1.225, -0.42);
        }
        for (let a = 0; a < 6; a++) {
          P(
            boxGeo,
            a % 2 === 0 ? matWallWhite : green,
            0.42,
            0.05,
            1.25,
            -1.0 + a * 0.4,
            2.36,
            0.14,
            0.18,
          );
        }
        P(boxGeo, matWood, 2, 0.08, 0.82, 0, 0.88, 0.04);
        for (const lx of [-0.85, 0.85]) {
          P(boxGeo, matWood, 0.12, 0.84, 0.68, lx, 0.42, 0.04);
        }
        // Two crates of fruit on the table
        P(boxGeo, matWood, 0.88, 0.28, 0.64, -0.48, 1.055, 0.04);
        P(boxGeo, matWood, 0.88, 0.28, 0.64, 0.48, 1.055, 0.04);
        const fruitMats = [
          std('fruitRed', 0xdc2626, 0.65),
          std('fruitOrange', 0xf97316, 0.65),
          std('fruitGreen', 0x22c55e, 0.65),
          std('fruitYellow', 0xfacc15, 0.65),
        ];
        for (const [cx, mi] of [
          [-0.48, 0],
          [0.48, 1],
        ] as [number, number][]) {
          for (let fi = 0; fi < 8; fi++) {
            const fx = cx + ((fi % 4) - 1.5) * 0.19;
            const fz = 0.04 + (fi < 4 ? -0.15 : 0.15);
            P(
              sphereGeo,
              fruitMats[(mi + fi) % fruitMats.length],
              0.21,
              0.2,
              0.21,
              fx,
              1.28 + (fi % 2) * 0.04,
              fz,
            );
          }
        }
        // Small price cards on sticks
        for (const [px, pmat] of [
          [-0.48, red],
          [0.48, green],
        ] as [number, THREE.Material][]) {
          P(cylGeo, matPole, 0.04, 0.34, 0.04, px, 1.5, 0.45);
          P(boxGeo, matWallWhite, 0.3, 0.2, 0.03, px, 1.7, 0.45);
          P(boxGeo, pmat, 0.22, 0.05, 0.02, px, 1.71, 0.47);
        }
        // Crates on the pavement in front, vendor behind the table
        P(boxGeo, matWood, 0.74, 0.44, 0.56, -0.52, 0.215, 0.88);
        P(boxGeo, matWood, 0.74, 0.44, 0.56, 0.52, 0.215, 0.88);
        for (const [cx, mi] of [
          [-0.52, 0],
          [0.52, 3],
        ] as [number, number][]) {
          for (let fi = 0; fi < 4; fi++) {
            P(
              sphereGeo,
              fruitMats[(mi + fi) % fruitMats.length],
              0.22,
              0.21,
              0.22,
              cx + ((fi % 2) - 0.5) * 0.34,
              0.52,
              0.88 + (fi < 2 ? -0.14 : 0.14),
            );
          }
        }
        placePerson(0.1, -0.7, 0, vendorIdx);
        if (seed > 0.5) placePerson(1.35, 0.8, -2.05, vendorIdx + 3);
      } else {
        g.userData.solid = { halfW: 1.15, halfD: 0.95, walkThru: true };
        // Open guitar case with coins, an amp on a crate and a busker with a guitar
        P(boxGeo, polBlack, 0.98, 0.12, 0.62, 0, 0.055, 0.86);
        P(boxGeo, std('caseLining', 0x7c2d12, 0.9), 0.84, 0.04, 0.5, 0, 0.12, 0.86);
        P(boxGeo, polBlack, 0.98, 0.56, 0.08, 0, 0.3, 1.2, 0.22);
        for (const [cx, cz] of [
          [-0.22, 0.79],
          [-0.05, 0.9],
          [0.14, 0.8],
          [0.27, 0.95],
          [0.02, 0.74],
        ] as const) {
          P(cylGeo, matNeonGold, 0.09, 0.02, 0.09, cx, 0.15, cz);
        }
        P(boxGeo, matWood, 0.52, 0.46, 0.5, 0.92, 0.225, -0.42);
        P(boxGeo, polBlack, 0.44, 0.34, 0.34, 0.92, 0.6, -0.42);
        P(cylGeo, steel, 0.2, 0.03, 0.2, 0.92, 0.6, -0.24, Math.PI / 2);
        // Guitar held across the busker's front, tilted up to the right
        const guitar = new THREE.Group();
        guitar.position.set(0.02, 1.01, 0.16);
        guitar.rotation.z = -0.95;
        g.add(guitar);
        const GP = (
          geo: THREE.BufferGeometry,
          mat: THREE.Material,
          sx: number,
          sy: number,
          sz: number,
          x: number,
          y: number,
          z: number,
          rx = 0,
        ) => {
          const m = new THREE.Mesh(geo, mat);
          m.scale.set(sx, sy, sz);
          m.position.set(x, y, z);
          m.rotation.x = rx;
          guitar.add(m);
        };
        const woodBody = std('guitar', 0xb45309, 0.6);
        GP(sphereGeo, woodBody, 0.42, 0.5, 0.16, 0, -0.12, 0);
        GP(sphereGeo, woodBody, 0.34, 0.34, 0.15, 0, 0.12, 0);
        GP(cylGeo, polBlack, 0.17, 0.02, 0.17, 0, 0, 0.09, Math.PI / 2);
        GP(boxGeo, polBlack, 0.09, 0.66, 0.06, 0, 0.52, 0);
        GP(boxGeo, woodBody, 0.14, 0.16, 0.07, 0, 0.9, 0);
        GP(boxGeo, steel, 0.04, 0.3, 0.02, 0, 0.52, 0.045);
        // Busker and a listener
        placePerson(0, 0, 0, vendorIdx);
        if (seed > 0.45) placePerson(-0.95, 0.85, 2.3, vendorIdx + 3);
      }
    };

    // Road- and driveway-aware sidewalk streetscape on ALL active straight road edges
    const addSidewalkStreetscape = (occupiedSouth: number[], occupiedNorth: number[]) => {
      const curbInset = LOT_HALF + 2.05; // 27.85: cleanly centered on sidewalk, 0.9m clear of curb (28.76)
      // Spots already taken on each edge (furniture, bins, racks), used to keep street-life props clear
      const lifeUsed: Record<'N' | 'S' | 'E' | 'W', number[]> = {
        N: [...occupiedNorth],
        S: [...occupiedSouth],
        E: [],
        W: [],
      };
      const innerInset = LOT_HALF + 0.95; // 26.75: near building lot line
      const isFree = (list: number[], x: number, pad = 2.0) =>
        list.every((ox) => Math.abs(x - ox) > pad);

      // Subtle concrete sidewalk expansion joints along active straight edges (breaks up flat slabs)
      const addSidewalkJoints = (dir: 'N' | 'S' | 'E' | 'W') => {
        if (!cityRoads[dir]) return;
        const isZ = dir === 'N' || dir === 'S';
        const sign = dir === 'S' || dir === 'E' ? 1 : -1;
        const sidewalkNetW = SIDEWALK_WIDTH - 0.24;
        const cMid = sign * (LOT_HALF + sidewalkNetW / 2);
        for (let s = -22; s <= 22; s += 4.4) {
          if (!isClearOfDriveways(dir, s, 0.1)) continue;
          const joint = new THREE.Mesh(boxGeo, matCurb);
          joint.scale.set(isZ ? 0.06 : sidewalkNetW - 0.2, 0.014, isZ ? sidewalkNetW - 0.2 : 0.06);
          joint.position.set(isZ ? s : cMid, 0.123, isZ ? cMid : s);
          parent.add(joint);
        }
      };
      addSidewalkJoints('S');
      addSidewalkJoints('N');
      addSidewalkJoints('E');
      addSidewalkJoints('W');

      if (cityRoads.S) {
        const occ = [...occupiedSouth];
        // Parking meters well clear of curb, driveways, shelter, and benches
        for (const mx of [-18.5, -14.5, -1.5, 10.5, 14.5, 18.5]) {
          if (!isClearOfDriveways('S', mx, 1.0) || !isFree(occ, mx, 1.8)) continue;
          const meterPole = new THREE.Mesh(cylGeo, matPole);
          meterPole.scale.set(0.08, 1.15, 0.08);
          meterPole.position.set(mx, 0.695, curbInset);
          meterPole.userData.solid = { halfW: 0.15, halfD: 0.15, walkThru: true };
          parent.add(meterPole);
          const meterHead = new THREE.Mesh(boxGeo, matCurb);
          meterHead.scale.set(0.28, 0.42, 0.22);
          meterHead.position.set(mx, 1.38, curbInset);
          parent.add(meterHead);
          lifeUsed.S.push(mx);
        }
        // Blue USPS-style mailbox
        if (isClearOfDriveways('S', -16.5, 1.0) && isFree(occ, -16.5, 1.8)) {
          const matMail = new THREE.MeshStandardMaterial({ color: 0x1e40af, roughness: 0.55, metalness: 0.15 });
          const mailPost = new THREE.Mesh(boxGeo, matPole);
          mailPost.scale.set(0.16, 0.56, 0.16);
          mailPost.position.set(-16.5, 0.4, innerInset);
          parent.add(mailPost);
          const mailBox = new THREE.Mesh(boxGeo, matMail);
          mailBox.scale.set(0.7, 0.78, 0.56);
          mailBox.position.set(-16.5, 1.07, innerInset);
          mailBox.userData.solid = { halfW: 0.38, halfD: 0.32, walkThru: true };
          parent.add(mailBox);
          occ.push(-16.5);
          lifeUsed.S.push(-16.5);
        }
        // Newsstand or newspaper vending box cluster where clear
        for (const candX of [16.5, -12.8, 13.0]) {
          if (isClearOfDriveways('S', candX, 1.8) && isFree(occ, candX, 2.5)) {
            if (h1 > 0.45) {
              const stand = new THREE.Group();
              stand.position.set(candX, 0.12, LOT_HALF + 1.15);
              stand.userData.solid = { halfW: 1.25, halfD: 0.62, walkThru: true };
              const standBody = new THREE.Mesh(boxGeo, matWood);
              standBody.scale.set(2.2, 1.1, 1.0);
              standBody.position.set(0, 0.55, 0);
              stand.add(standBody);
              const standRoof = new THREE.Mesh(boxGeo, matNeonCyan);
              standRoof.scale.set(2.6, 0.16, 1.4);
              standRoof.position.set(0, 2.05, 0);
              stand.add(standRoof);
              for (const sp of [-1.05, 1.05]) {
                const sPost = new THREE.Mesh(cylGeo, matPole);
                sPost.scale.set(0.1, 1.9, 0.1);
                sPost.position.set(sp, 1.1, -0.45);
                stand.add(sPost);
              }
              const magCols = [16007006, 2450411, 165063, 16358053];
              magCols.forEach((mc, mi) => {
                const mag = new THREE.Mesh(boxGeo, new THREE.MeshStandardMaterial({ color: mc, roughness: 0.85 }));
                mag.scale.set(0.4, 0.52, 0.1);
                mag.position.set(-0.72 + mi * 0.48, 1.25, 0.46);
                stand.add(mag);
              });
              parent.add(stand);
            } else {
              addNewsBoxCluster(candX, LOT_HALF + 1.05, 0, 0.12);
            }
            occ.push(candX);
            lifeUsed.S.push(candX);
            break;
          }
        }
        // Trash cans & bike rack hoops
        for (const tx of [-2.8, 19.6]) {
          if (isClearOfDriveways('S', tx, 0.9) && isFree(occ, tx, 1.5)) {
            addCityTrashCan(tx, curbInset - 0.15, 0.12);
            occ.push(tx);
            lifeUsed.S.push(tx);
          }
        }
        for (const brX of [20.8, -20.8]) {
          if (isClearOfDriveways('S', brX, 1.5) && isFree(occ, brX, 2.2)) {
            for (let hr = 0; hr < 3; hr++) {
              const hx = brX + (hr - 1) * 0.7;
              for (const s2 of [-0.2, 0.2]) {
                const postB = new THREE.Mesh(cylGeo, matPole);
                postB.scale.set(0.06, 0.78, 0.06);
                postB.position.set(hx, 0.51, curbInset + s2);
                parent.add(postB);
              }
              const topBar = new THREE.Mesh(cylGeo, matPole);
              topBar.scale.set(0.06, 0.44, 0.06);
              topBar.rotation.x = Math.PI / 2;
              topBar.position.set(hx, 0.9, curbInset);
              parent.add(topBar);
            }
            // Two parked bikes slotted between the three rack hoops
            const bikeSeed = blockHash(gx, gz, 917);
            const bikeVar = Math.floor(bikeSeed * 5);
            addParkedBike(brX - 0.35, curbInset, 0.03, bikeVar, 0.09);
            addParkedBike(brX + 0.35, curbInset, Math.PI - 0.04, bikeVar + 2, -0.08);
            occ.push(brX);
            lifeUsed.S.push(brX);
            break;
          }
        }
      }

      if (cityRoads.N) {
        const occN = [...occupiedNorth];
        for (const mx of [-17.5, -5.5, 6.5, 16.5]) {
          if (!isClearOfDriveways('N', mx, 1.0) || !isFree(occN, mx, 1.8)) continue;
          const meterPole = new THREE.Mesh(cylGeo, matPole);
          meterPole.scale.set(0.08, 1.15, 0.08);
          meterPole.position.set(mx, 0.695, -curbInset);
          meterPole.userData.solid = { halfW: 0.15, halfD: 0.15, walkThru: true };
          parent.add(meterPole);
          const meterHead = new THREE.Mesh(boxGeo, matCurb);
          meterHead.scale.set(0.28, 0.42, 0.22);
          meterHead.position.set(mx, 1.38, -curbInset);
          parent.add(meterHead);
          lifeUsed.N.push(mx);
        }
        if (isClearOfDriveways('N', 12.0, 1.2) && isFree(occN, 12.0, 2.0)) {
          addNewsBoxCluster(12.0, -innerInset, Math.PI, 0.12);
          occN.push(12.0);
          lifeUsed.N.push(12.0);
        }
        if (isClearOfDriveways('N', -15.5, 0.9) && isFree(occN, -15.5, 1.6)) {
          addCityTrashCan(-15.5, -curbInset + 0.15, 0.12);
          lifeUsed.N.push(-15.5);
        }
        if (isClearOfDriveways('N', 2.0, 1.5) && isFree(occN, 2.0, 2.4)) {
          addCityPlanter(2.0, -LOT_HALF + 0.95, 2.6, 1.15, h2, false, 0.85, 0, 0.18);
          lifeUsed.N.push(2.0);
        }
      }

      // East & West sidewalk street lamps, trash cans, and lot-line planters (no barren white edges!)
      for (const sideDir of ['E', 'W'] as const) {
        if (!cityRoads[sideDir]) continue;
        const sign = sideDir === 'E' ? 1 : -1;
        const lampZ = sideDir === 'E' ? 2.5 : -2.5;
        if (isClearOfDriveways(sideDir, lampZ, 1.4)) {
          addStreetFurniture(
            parent,
            sign * (LOT_HALF + 1.55),
            lampZ,
            sideDir === 'E' ? Math.PI / 2 : -Math.PI / 2,
            false,
            true,
          );
          lifeUsed[sideDir].push(lampZ);
        }
        for (const pz of [-13.5, 12.5]) {
          const trashZ = pz + (pz > 0 ? 1.8 : -1.8);
          if (isClearOfDriveways(sideDir, trashZ, 0.9)) {
            addCityTrashCan(sign * curbInset, trashZ, 0.12);
            lifeUsed[sideDir].push(trashZ);
          }
          if (archetype !== 0 && archetype !== 6 && isClearOfDriveways(sideDir, pz, 1.5)) {
            addCityPlanter(
              sign * (LOT_HALF - 0.95),
              pz,
              1.1,
              2.8,
              h0 + Math.abs(pz) * 0.01,
              false,
              0.85,
              0,
              0.18,
            );
            lifeUsed[sideDir].push(pz);
          }
        }
      }

      // Street life across the whole city: one food cart, flower stand, fruit stand or busker on a
      // clear sidewalk spot of this block, picked and placed by the block seed so every town differs
      if (blockHash(gx, gz, 947) > 0.2) {
        const lifeKinds = ['hotdog', 'flowers', 'fruit', 'music'] as const;
        const lifeKind = lifeKinds[Math.floor(blockHash(gx, gz, 941) * lifeKinds.length) % lifeKinds.length];
        const dirOrder: ('S' | 'N' | 'E' | 'W')[] = ['S', 'N', 'E', 'W'];
        const dirStart = Math.floor(blockHash(gx, gz, 953) * 4);
        const lifeCoords = [7.5, -8.0, 14.5, -14.0, -1.5, 18.0];
        const lifeOff = Math.floor(blockHash(gx, gz, 967) * lifeCoords.length);
        let placed = false;
        for (let di = 0; di < 4 && !placed; di++) {
          const dir = dirOrder[(dirStart + di) % 4];
          if (!cityRoads[dir]) continue;
          for (let ci = 0; ci < lifeCoords.length; ci++) {
            const along = lifeCoords[(lifeOff + ci) % lifeCoords.length];
            if (!isClearOfDriveways(dir, along, 2.2)) continue;
            if (!lifeUsed[dir].every((ox) => Math.abs(along - ox) > 2.9)) continue;
            const rotY = dir === 'S' ? 0 : dir === 'N' ? Math.PI : dir === 'E' ? Math.PI / 2 : -Math.PI / 2;
            const [vx, vz] =
              dir === 'S'
                ? [along, LOT_HALF + 1.65]
                : dir === 'N'
                  ? [along, -(LOT_HALF + 1.65)]
                  : dir === 'E'
                    ? [LOT_HALF + 1.65, along]
                    : [-(LOT_HALF + 1.65), along];
            addStreetLife(lifeKind, vx, vz, rotY, blockHash(gx, gz, 971), 0.12);
            lifeUsed[dir].push(along);
            placed = true;
            break;
          }
        }
      }
    };

    // Pecking city pigeons (they flutter away when you get close)
    const addCityPigeon = (px: number, pz: number, phase: number) => {
      if (!pigeons) return;
      const group = new THREE.Group();
      const greyMat = new THREE.MeshStandardMaterial({ color: 9539985, roughness: 0.85 });
      const darkMat = new THREE.MeshStandardMaterial({ color: 5592405, roughness: 0.85 });
      const body = new THREE.Mesh(sphereGeo, greyMat);
      body.scale.set(0.2, 0.19, 0.3);
      body.position.set(0, 0.19, 0);
      group.add(body);
      const head = new THREE.Mesh(sphereGeo, darkMat);
      head.scale.set(0.13, 0.13, 0.13);
      head.position.set(0, 0.35, 0.13);
      group.add(head);
      const beak = new THREE.Mesh(coneGeo, matNeonGold);
      beak.scale.set(0.06, 0.14, 0.06);
      beak.rotation.x = Math.PI / 2;
      beak.position.set(0, 0.34, 0.24);
      group.add(beak);
      const tail = new THREE.Mesh(boxGeo, darkMat);
      tail.scale.set(0.14, 0.05, 0.22);
      tail.position.set(0, 0.2, -0.22);
      group.add(tail);
      group.position.set(px, 0.24, pz);
      parent.add(group);
      pigeons.push({ group, baseX: px, baseY: 0.24, baseZ: pz, phase, flying: false, flyT: 0, dirX: 0, dirZ: 0 });
    };

    // Shop plaza pool: every plaza gets 4 different shops out of these 8, in a seeded random order
    type PlazaShopDef = {
      name: string;
      mat: THREE.Material;
      signBg: string;
      signFg: string;
      signBorder: string;
      awn1: number;
      awn2: number;
      items: number[];
    };
    const PLAZA_SHOP_POOL: readonly PlazaShopDef[] = [
      {
        name: 'SUNRISE\nBAKERY',
        mat: sharedStdMat('shopWall:16708551', { color: 16708551, roughness: 0.88 }, ctx.sharedMats),
        signBg: '#b45309',
        signFg: '#fef9c3',
        signBorder: '#f59e0b',
        awn1: 16096779,
        awn2: 16708551,
        items: [14251782, 16498468, 16007006, 16639626],
      },
      {
        name: 'BEAN &\nBREW CAFE',
        mat: matBrickBrown,
        signBg: '#14532d',
        signFg: '#dcfce7',
        signBorder: '#4ade80',
        awn1: 1409085,
        awn2: 16317180,
        items: [7877903, 2278750, 16436245, 16347926],
      },
      {
        name: 'PIXEL\nARCADE',
        mat: sharedStdMat('shopWall:3223169', { color: 3223169, roughness: 0.85 }, ctx.sharedMats),
        signBg: '#701a75',
        signFg: '#38bdf8',
        signBorder: '#f43f5e',
        awn1: 15485081,
        awn2: 440020,
        items: [3718648, 16007006, 11032055, 16436245],
      },
      {
        name: 'ACE\nHARDWARE',
        mat: matBrickRed,
        signBg: '#991b1b',
        signFg: '#ffffff',
        signBorder: '#facc15',
        awn1: 14427686,
        awn2: 16436245,
        items: [16347926, 3900150, 16436245, 9741240],
      },
      {
        name: 'FRESH\nMARKET',
        mat: sharedStdMat('shopWall:14482663', { color: 14482663, roughness: 0.88 }, ctx.sharedMats),
        signBg: '#166534',
        signFg: '#fef08a',
        signBorder: '#4ade80',
        awn1: 1483594,
        awn2: 16777215,
        items: [15680580, 16347926, 2278750, 16436245],
      },
      {
        name: 'CHAPTER\nBOOKS',
        mat: matBrickRed,
        signBg: '#1e3a8a',
        signFg: '#fef3c7',
        signBorder: '#60a5fa',
        awn1: 1920728,
        awn2: 16708551,
        items: [3900150, 15680580, 16096779, 1096065],
      },
      {
        name: 'CLASSIC\nBARBER',
        mat: matStone,
        signBg: '#0f172a',
        signFg: '#f8fafc',
        signBorder: '#ef4444',
        awn1: 14427686,
        awn2: 2450411,
        items: [15680580, 16777215, 3900150, 16436245],
      },
      {
        name: 'VINYL &\nMUSIC',
        mat: matBrickBrown,
        signBg: '#581c87',
        signFg: '#fde047',
        signBorder: '#e879f9',
        awn1: 9647082,
        awn2: 16436245,
        items: [11032055, 440020, 16007006, 16436245],
      },
    ];
    const pickPlazaShops = (salt: number): (PlazaShopDef & ShopSpec)[] => {
      const order = PLAZA_SHOP_POOL.map((_, i) => i);
      // Seeded shuffle (Lehmer generator fed by the block hash) so a block always looks the same
      let st = Math.floor(blockHash(gx, gz, salt) * 0x7fffffff) || 1;
      const rnd = () => {
        st = (st * 48271) % 0x7fffffff;
        return st / 0x7fffffff;
      };
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
      const slots: Pick<ShopSpec, 'x' | 'z' | 'w' | 'd' | 'h' | 'facingSouth'>[] = [
        { x: -13, z: -12, w: 16, d: 13, h: 8.5 + h1 * 4, facingSouth: true },
        { x: 12, z: -12, w: 16, d: 13, h: 9.5 + h2 * 5, facingSouth: true },
        { x: -13, z: 11, w: 16, d: 12, h: 8 + h2 * 4, facingSouth: false },
        { x: 12, z: 11, w: 16, d: 12, h: 9 + h1 * 4, facingSouth: false },
      ];
      return slots.map((slot, i) => ({ ...slot, ...PLAZA_SHOP_POOL[order[i]] }));
    };
    // One matching prop in front of each plaza shop, set left of the door path (the door sits at x + 4.48)
    const addPlazaShopProps = (shops: (PlazaShopDef & ShopSpec)[]) => {
      const addMat = (key: string, color: number, roughness: number, emissive?: number) =>
        sharedStdMat(
          key,
          emissive === undefined
            ? { color, roughness }
            : { color, roughness, emissive, emissiveIntensity: 0.35 },
          ctx.sharedMats,
        );
      for (const s of shops) {
        const rowZ = s.facingSouth ? -2.8 : 2.8;
        const frontZ = s.z + (s.facingSouth ? s.d / 2 : -s.d / 2);
        if (s.name === 'SUNRISE\nBAKERY') {
          const breadCart = new THREE.Mesh(boxGeo, matWood);
          breadCart.scale.set(2.4, 0.95, 1.2);
          breadCart.position.set(s.x, 0.65, rowZ);
          breadCart.userData.solid = { halfW: 1.25, halfD: 0.65 };
          parent.add(breadCart);
          const loafMat = addMat('plazaLoaf:14251782', 14251782, 0.85);
          for (let b = -0.7; b <= 0.7; b += 0.45) {
            const loaf = new THREE.Mesh(boxGeo, loafMat);
            loaf.scale.set(0.32, 0.22, 0.55);
            loaf.position.set(s.x + b, 1.22, rowZ);
            parent.add(loaf);
          }
        } else if (s.name === 'BEAN &\nBREW CAFE') {
          const tableZ = s.facingSouth ? -2.3 : 2.3;
          addPatioTableUmbrella(s.x - 3.9, tableZ, 1483594);
          addPatioTableUmbrella(s.x + 0.1, tableZ, 1409085);
        } else if (s.name === 'PIXEL\nARCADE') {
          const arcade = new THREE.Group();
          arcade.position.set(s.x - 1.0, 0.215, rowZ);
          arcade.rotation.y = s.facingSouth ? 0 : Math.PI;
          arcade.userData.solid = { halfW: 0.55, halfD: 0.5 };
          parent.add(arcade);
          const cabinet = addMat('plazaArcadeBody', 0x312e81, 0.55);
          const cabinetDark = addMat('plazaArcadeDark', 0x1e1b4b, 0.7);
          const magenta = addMat('plazaArcadeMagenta', 0xf43f5e, 0.55, 0xf43f5e);
          const cyan = addMat('plazaArcadeCyan', 0x38bdf8, 0.5, 0x38bdf8);
          const amber = addMat('plazaArcadeAmber', 0xfde047, 0.5, 0xfde047);
          const screen = addMat('plazaArcadeScreen', 0x075985, 0.3, 0x22d3ee);
          const A = (
            mat: THREE.Material,
            sx: number,
            sy: number,
            sz: number,
            x: number,
            y: number,
            z: number,
          ) => {
            const m = new THREE.Mesh(boxGeo, mat);
            m.scale.set(sx, sy, sz);
            m.position.set(x, y, z);
            arcade.add(m);
          };
          // Upright cabinet: kick plate, body, side art, control deck, coin door, marquee and lit screen
          A(cabinetDark, 0.95, 0.1, 0.78, 0, 0.05, 0);
          A(cabinet, 0.9, 1.05, 0.72, 0, 0.62, 0);
          A(cabinet, 0.9, 0.8, 0.72, 0, 1.54, 0);
          for (const sd of [-1, 1]) {
            A(magenta, 0.03, 0.68, 0.5, sd * 0.455, 1.5, 0);
            A(cyan, 0.036, 0.12, 0.36, sd * 0.456, 1.6, 0);
          }
          A(cabinetDark, 0.98, 0.1, 0.86, 0, 1.16, 0.02);
          A(cabinetDark, 0.24, 0.26, 0.04, 0.15, 0.55, 0.375);
          A(amber, 0.025, 0.06, 0.02, 0.11, 0.58, 0.402);
          A(amber, 0.025, 0.06, 0.02, 0.19, 0.58, 0.402);
          A(cabinetDark, 0.8, 0.5, 0.05, 0, 1.47, 0.375);
          A(screen, 0.68, 0.4, 0.03, 0, 1.47, 0.405);
          A(amber, 0.36, 0.05, 0.02, 0, 1.63, 0.432);
          A(magenta, 0.09, 0.09, 0.02, -0.12, 1.47, 0.432);
          A(magenta, 0.09, 0.09, 0.02, 0.12, 1.47, 0.432);
          A(amber, 0.09, 0.09, 0.02, 0, 1.37, 0.432);
          A(cyan, 0.92, 0.16, 0.08, 0, 1.84, 0.39);
          A(amber, 0.5, 0.07, 0.02, 0, 1.84, 0.44);
          const stickBase = new THREE.Mesh(cylGeo, cabinetDark);
          stickBase.scale.set(0.14, 0.04, 0.14);
          stickBase.position.set(-0.2, 1.225, 0.14);
          arcade.add(stickBase);
          const stick = new THREE.Mesh(cylGeo, cabinetDark);
          stick.scale.set(0.035, 0.16, 0.035);
          stick.position.set(-0.2, 1.31, 0.14);
          arcade.add(stick);
          const ball = new THREE.Mesh(sphereGeo, magenta);
          ball.scale.set(0.11, 0.11, 0.11);
          ball.position.set(-0.2, 1.4, 0.14);
          arcade.add(ball);
          for (const [bx, bmat] of [
            [0.02, magenta],
            [0.18, cyan],
          ] as [number, THREE.Material][]) {
            const btn = new THREE.Mesh(cylGeo, bmat);
            btn.scale.set(0.085, 0.035, 0.085);
            btn.position.set(bx, 1.225, 0.16);
            arcade.add(btn);
          }
        } else if (s.name === 'ACE\nHARDWARE') {
          const rack = new THREE.Group();
          rack.position.set(s.x, 0, rowZ);
          rack.rotation.y = s.facingSouth ? 0 : Math.PI;
          rack.userData.solid = { halfW: 1.35, halfD: 0.6 };
          parent.add(rack);
          const steel = addMat('plazaToolSteel', 0x94a3b8, 0.45);
          const yellow = addMat('plazaToolYellow', 0xfacc15, 0.6);
          const blue = addMat('plazaPaintBlue', 0x2563eb, 0.6);
          const dark = addMat('plazaToolDark', 0x334155, 0.65);
          const R = (
            mat: THREE.Material,
            sx: number,
            sy: number,
            sz: number,
            x: number,
            y: number,
            z: number,
          ) => {
            const m = new THREE.Mesh(boxGeo, mat);
            m.scale.set(sx, sy, sz);
            m.position.set(x, y, z);
            rack.add(m);
          };
          // Red tool bench with a wood top, hanging tools and supplies on top
          R(matHydrant, 2.6, 0.85, 1.0, 0, 0.6, 0);
          R(matWood, 2.7, 0.08, 1.1, 0, 1.065, 0);
          // Hammer, wrench and saw on the courtyard side
          R(matWood, 0.09, 0.5, 0.06, -0.55, 0.66, 0.515);
          R(steel, 0.32, 0.14, 0.08, -0.55, 0.92, 0.52);
          R(steel, 0.1, 0.46, 0.06, 0.1, 0.64, 0.515);
          R(steel, 0.24, 0.12, 0.08, 0.1, 0.9, 0.52);
          R(steel, 0.5, 0.2, 0.05, 0.78, 0.78, 0.515);
          R(matWood, 0.2, 0.26, 0.09, 1.12, 0.82, 0.52);
          // Toolbox
          R(steel, 0.62, 0.3, 0.36, -0.8, 1.25, 0);
          R(yellow, 0.14, 0.08, 0.04, -0.8, 1.28, 0.185);
          R(dark, 0.34, 0.06, 0.08, -0.8, 1.42, 0);
          // Paint cans
          for (const [cx2, cw, ch, cm] of [
            [0.2, 0.3, 0.32, blue],
            [0.55, 0.26, 0.26, yellow],
          ] as [number, number, number, THREE.Material][]) {
            const can = new THREE.Mesh(cylGeo, cm);
            can.scale.set(cw, ch, cw);
            can.position.set(cx2, 1.1 + ch / 2, 0.05);
            rack.add(can);
            const lid = new THREE.Mesh(cylGeo, steel);
            lid.scale.set(cw * 0.88, 0.03, cw * 0.88);
            lid.position.set(cx2, 1.1 + ch + 0.01, 0.05);
            rack.add(lid);
          }
        } else if (s.name === 'FRESH\nMARKET') {
          const crateColors = [14427686, 16347926, 1483594, 15381256];
          crateColors.forEach((col, idx) => {
            const crateX = s.x - 3.5 + idx * 1.65;
            const crate = new THREE.Mesh(boxGeo, matWood);
            crate.scale.set(1.35, 0.75, 1.1);
            crate.position.set(crateX, 0.55, rowZ);
            crate.userData.solid = { halfW: 0.7, halfD: 0.58 };
            parent.add(crate);
            const produce = new THREE.Mesh(boxGeo, addMat(`plazaProduce:${col}`, col, 0.8));
            produce.scale.set(1.15, 0.28, 0.9);
            produce.position.set(crateX, 1, rowZ);
            parent.add(produce);
          });
        } else if (s.name === 'CHAPTER\nBOOKS') {
          const bookCart = new THREE.Mesh(boxGeo, matWood);
          bookCart.scale.set(2.4, 0.95, 1.1);
          bookCart.position.set(s.x, 0.65, rowZ);
          bookCart.userData.solid = { halfW: 1.25, halfD: 0.6 };
          parent.add(bookCart);
          const bookCols = [3900150, 15680580, 16096779, 1096065, 2278750];
          bookCols.forEach((col, idx) => {
            const book = new THREE.Mesh(boxGeo, addMat(`plazaBook:${col}`, col, 0.8));
            book.scale.set(0.18, 0.36, 0.5);
            book.position.set(s.x - 0.8 + idx * 0.4, 1.3, rowZ);
            parent.add(book);
          });
        } else if (s.name === 'CLASSIC\nBARBER') {
          // Barber pole on the promenade beside the barber shop: base plate, post and cap keep it on the ground
          const bpX = s.x - 5.5;
          const bpZ = frontZ + (s.facingSouth ? 0.9 : -0.9);
          const bpGround = 0.22; // promenade top
          const bpBase = new THREE.Mesh(cylGeo, matCurb);
          bpBase.scale.set(0.54, 0.1, 0.54);
          bpBase.position.set(bpX, bpGround + 0.05, bpZ);
          parent.add(bpBase);
          const bpPost = new THREE.Mesh(cylGeo, matPole);
          bpPost.scale.set(0.2, 2.42, 0.2);
          bpPost.position.set(bpX, bpGround + 1.21, bpZ);
          bpPost.userData.solid = { halfW: 0.28, halfD: 0.28, walkThru: true };
          parent.add(bpPost);
          const barberPoleColors = [15680580, 16777215, 2450411, 16777215, 15680580];
          barberPoleColors.forEach((col, idx) => {
            const ring = new THREE.Mesh(
              cylGeo,
              sharedStdMat(`poleRing:${col}`, { color: col, emissive: col, emissiveIntensity: 0.2 }, ctx.sharedMats),
            );
            ring.scale.set(0.32, 0.34, 0.32);
            ring.position.set(bpX, 1.1 + idx * 0.34, bpZ);
            parent.add(ring);
          });
          const bpCap = new THREE.Mesh(cylGeo, matPole);
          bpCap.scale.set(0.36, 0.08, 0.36);
          bpCap.position.set(bpX, 2.67, bpZ);
          parent.add(bpCap);
          const bpFinial = new THREE.Mesh(sphereGeo, matPole);
          bpFinial.scale.set(0.24, 0.24, 0.24);
          bpFinial.position.set(bpX, 2.8, bpZ);
          parent.add(bpFinial);
        } else if (s.name === 'VINYL &\nMUSIC') {
          const recordCart = new THREE.Mesh(boxGeo, matWood);
          recordCart.scale.set(2.4, 0.95, 1.1);
          recordCart.position.set(s.x, 0.65, rowZ);
          recordCart.userData.solid = { halfW: 1.25, halfD: 0.6 };
          parent.add(recordCart);
          const sleeveCols = [0xf472b6, 0x38bdf8, 0xfde047, 0xa855f7, 0x4ade80, 0xf59e0b];
          for (let i = 0; i < 8; i++) {
            const col = sleeveCols[i % sleeveCols.length];
            const sleeve = new THREE.Mesh(boxGeo, addMat(`plazaSleeve:${col}`, col, 0.65));
            sleeve.scale.set(0.06, 0.6, 0.6);
            sleeve.position.set(s.x - 0.9 + i * 0.24, 1.425, rowZ);
            parent.add(sleeve);
          }
        }
      }
    };

    if (archetype === 0) {
      const parkGrass = new THREE.Mesh(boxGeo, matGrass);
      parkGrass.scale.set(LOT_HALF * 1.9, 0.22, LOT_HALF * 1.9);
      parkGrass.position.set(0, 0.12, 0);
      parent.add(parkGrass);
      const pathX = new THREE.Mesh(boxGeo, matSidewalk);
      pathX.scale.set(LOT_HALF * 2, 0.25, 3.6);
      pathX.position.set(0, 0.13, 0);
      parent.add(pathX);
      const pathZ = new THREE.Mesh(boxGeo, matSidewalk);
      pathZ.scale.set(3.6, 0.25, LOT_HALF * 2);
      pathZ.position.set(0, 0.152, 0);
      parent.add(pathZ);
      const basin = new THREE.Mesh(new THREE.CylinderGeometry(4.4, 4.8, 0.85, 16), matStone);
      basin.position.set(0, 0.55, 0);
      parent.add(basin);
      const pool = new THREE.Mesh(new THREE.CylinderGeometry(4, 4, 0.9, 16), matWater);
      pool.position.set(0, 0.58, 0);
      parent.add(pool);
      const tier1 = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.9, 1.8, 12), matStone);
      tier1.position.set(0, 1.3, 0);
      parent.add(tier1);
      const spout = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.65, 2.8, 10), matWater);
      spout.position.set(0, 2.2, 0);
      parent.add(spout);
      // Rotating ring of water jets on top of the fountain
      const sprayHead = new THREE.Group();
      sprayHead.position.set(0, 3.55, 0);
      const jetGroup = new THREE.Group();
      for (let j = 0; j < 4; j++) {
        const ja = (j * Math.PI) / 2;
        const jet = new THREE.Mesh(cylGeo, matWater);
        jet.scale.set(0.12, 2.1, 0.12);
        jet.position.set(Math.cos(ja) * 0.65, 0.35, Math.sin(ja) * 0.65);
        jet.rotation.z = Math.cos(ja) * -0.42;
        jet.rotation.x = Math.sin(ja) * 0.42;
        jetGroup.add(jet);
      }
      sprayHead.add(jetGroup);
      parent.add(sprayHead);
      sprinklers.push({ head: sprayHead, jetGroup, phase: 0.7, speed: 1.1 });
      const flowerColors = [16007006, 16436245, 11032055, 16347926];
      for (let fi = 0; fi < 4; fi++) {
        const ang = (fi * Math.PI) / 2 + Math.PI / 4;
        const fx = Math.cos(ang) * 5.6;
        const fz = Math.sin(ang) * 5.6;
        const planter = new THREE.Mesh(boxGeo, matBrickRed);
        planter.scale.set(1.8, 0.45, 1.8);
        planter.position.set(fx, 0.42, fz);
        parent.add(planter);
        const blooms = new THREE.Mesh(
          boxGeo,
          new THREE.MeshStandardMaterial({ color: flowerColors[fi], roughness: 0.85 }),
        );
        blooms.scale.set(1.5, 0.35, 1.5);
        blooms.position.set(fx, 0.72, fz);
        parent.add(blooms);
      }
      for (const [bx, bz, rot] of [
        [-6.5, 3.2, 0],
        [6.5, -3.2, 0],
        [3.2, 6.5, Math.PI / 2],
        [-3.2, -6.5, Math.PI / 2],
      ]) {
        addParkBench(parent, bx, bz, rot, true, Math.abs(bx + bz) * 0.13);
      }
      for (const qx of [-13, 13]) {
        for (const qz of [-13, 13]) {
          addTree(parent, qx, qz, 1.15, Math.abs(qx + qz));
          addTree(parent, qx * 0.65, qz * 1.25, 0.9, Math.abs(qx));
        }
      }
      // Park lamps, cafe tables and a few more trees around the fountain plaza
      for (const [lx, lz, rot] of [
        [-16, 12, 0],
        [16, -12, Math.PI],
        [12, 17, Math.PI / 2],
        [-12, -17, -Math.PI / 2],
      ] as const) {
        addStreetFurniture(parent, lx, lz, rot, false);
      }
      addPatioTableUmbrella(-10, 11, 14753096);
      addPatioTableUmbrella(11, -11, 165063);
      addTree(parent, -19, -4.8, 1.02, 7);
      addTree(parent, 19, 4.8, 1.05, 8);
      // Flower beds along the park paths
      addFlowerBed(parent, -16, 16, 3.2, 1.6, 0.42);
      addFlowerBed(parent, 16, -16, 3.2, 1.6, 0.77);
      addFlowerBed(parent, 17, 9, 1.6, 3.2, 0.31);
      // A small flock of pigeons pecks near the fountain
      for (let pg = 0; pg < 4; pg++) addCityPigeon(-2.6 + pg * 1.7, 6.2 + (pg % 2) * 1.3, pg * 1.7 + 0.4);
      colliders.push({ minX: cx - 5.2, maxX: cx + 5.2, minZ: cz - 5.2, maxZ: cz + 5.2 });
    } else if (archetype === 1) {
      const hallW = 24;
      const hallD = 18;
      const hallH = 11;
      const hall = new THREE.Mesh(boxGeo, matStone);
      hall.scale.set(hallW, hallH, hallD);
      hall.position.set(0, hallH / 2 + 0.15, -2);
      parent.add(hall);
      const hallPlinth = new THREE.Mesh(boxGeo, matCurb);
      hallPlinth.scale.set(hallW + 0.8, 0.55, hallD + 0.8);
      hallPlinth.position.set(0, 0.45, -2);
      parent.add(hallPlinth);
      // Formal stone walkway leading from the south sidewalk to the City Hall steps
      const hallWalk = new THREE.Mesh(boxGeo, matSidewalk);
      hallWalk.scale.set(11.6, 0.04, 16.4);
      hallWalk.position.set(0, 0.2, 17.55);
      parent.add(hallWalk);
      for (let i = -3; i <= 3; i++) {
        const col = new THREE.Mesh(cylGeo, matWallWhite);
        col.scale.set(0.65, 7.5, 0.65);
        col.position.set(i * 2.6, 4, hallD / 2 - 1.6);
        parent.add(col);
      }
      // Symmetrical civic flagpoles & stone planters framing City Hall
      for (const fx of [-9.2, 9.2]) {
        const fBase = new THREE.Mesh(cylGeo, matCurb);
        fBase.scale.set(0.68, 0.35, 0.68);
        fBase.position.set(fx, 0.35, 16.4);
        parent.add(fBase);
        const fPole = new THREE.Mesh(cylGeo, matWallWhite);
        fPole.scale.set(0.11, 8.2, 0.11);
        fPole.position.set(fx, 4.3, 16.4);
        fPole.userData.solid = { halfW: 0.22, halfD: 0.22, walkThru: true };
        parent.add(fPole);
        const flagCloth = new THREE.Mesh(boxGeo, fx < 0 ? matNeonCyan : matNeonGold);
        flagCloth.scale.set(1.5, 0.9, 0.04);
        flagCloth.position.set(fx + 0.78, 7.85, 16.4);
        parent.add(flagCloth);
        porchFlags.push({ cloth: flagCloth, baseRotY: 0, phase: fx * 0.4 + 0.5 });
      }
      addCityPlanter(-11.5, 19.5, 4.6, 2.2, h1, false);
      addCityPlanter(11.5, 19.5, 4.6, 2.2, h2, false);
      addCityPlanter(-16.5, 11.5, 2.8, 5.2, h0, false);
      addCityPlanter(16.5, 11.5, 2.8, 5.2, h1, false);
      const ped = new THREE.Mesh(boxGeo, matSlateRoof);
      ped.scale.set(hallW + 1.2, 1.4, hallD + 1.2);
      ped.position.set(0, hallH + 0.8, -2);
      parent.add(ped);
      const tower = new THREE.Mesh(boxGeo, matStone);
      tower.scale.set(6.2, 11, 6.2);
      tower.position.set(0, hallH + 6.5, -2);
      parent.add(tower);
      const spire = new THREE.Mesh(new THREE.ConeGeometry(4.6, 5.5, 4), matSlateRoof);
      spire.rotation.y = Math.PI / 4;
      spire.position.set(0, hallH + 14.5, -2);
      parent.add(spire);
      for (const zOff of [3.15, -3.15]) {
        const clockDial = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 1.75, 0.25, 16), matNeonGold);
        clockDial.rotation.x = Math.PI / 2;
        clockDial.position.set(0, hallH + 8.5, -2 + zOff);
        parent.add(clockDial);
      }
      const bbPole = new THREE.Mesh(cylGeo, matPole);
      bbPole.scale.set(0.45, 7.5, 0.45);
      bbPole.position.set(16, 3.8, 15);
      bbPole.userData.solid = { halfW: 0.42, halfD: 0.42 };
      parent.add(bbPole);
      addShopSignBoard(`WELCOME TO\n${CITY_NAME.toUpperCase()}`, '#0284c7', '#fef08a', '#38bdf8', 8.5, 3.8, 16, 7.2, 15, -0.35);
      // Wide stone steps up to the columns (low enough to walk up)
      for (const [sw, st, sy, sz] of [
        [15.6, 0.16, 0.23, 9.35],
        [13.8, 0.32, 0.31, 8.6],
        [12.0, 0.46, 0.41, 7.85],
      ] as const) {
        const step = new THREE.Mesh(boxGeo, matStone);
        step.scale.set(sw, st, 0.86);
        step.position.set(0, sy, sz);
        step.userData.solid = { halfW: sw / 2, halfD: 0.43, top: sy + st / 2 };
        parent.add(step);
      }
      // Tall glowing entrance windows behind the columns
      for (const wx of [-10, -5, 0, 5, 10]) {
        const tallWin = new THREE.Mesh(boxGeo, matGlassLit);
        tallWin.scale.set(1.7, 3.4, 0.2);
        tallWin.position.set(wx, 4.7, 7.05);
        parent.add(tallWin);
      }
      // Banners on the front wall
      for (const bx2 of [-10.5, 10.5]) {
        const banner = new THREE.Mesh(boxGeo, matNeonPink);
        banner.scale.set(1.2, 3.2, 0.14);
        banner.position.set(bx2, 6.3, 7.28);
        parent.add(banner);
      }
      // Roof parapet around the stone hall
      addRooftop(0, -2, 12.5, hallW + 1.2, hallD + 1.2, 0.95);
      // Trees and benches on the front plaza
      addTree(parent, -11.5, 11.5, 1.05, 3);
      addTree(parent, 11.5, 11.5, 1.0, 4);
      addParkBench(parent, -7.5, 13, 0, true, 0.3);
      addParkBench(parent, 7.5, 13, 0, true, 0.7);
      // Painted community mural strips on the west side wall
      const muralCols = [2377084, 15574740, 2450411, 16007006, 16436245];
      muralCols.forEach((mc, mi) => {
        const strip = new THREE.Mesh(boxGeo, new THREE.MeshStandardMaterial({ color: mc, roughness: 0.9 }));
        strip.scale.set(0.16, 3.4, 2.6);
        strip.position.set(-hallW / 2 - 0.08, 7.4, -9 + mi * 3);
        parent.add(strip);
      });
      const sunDisk = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.95, 0.14, 16), new THREE.MeshStandardMaterial({ color: 16574475, roughness: 0.85 }));
      sunDisk.rotation.z = Math.PI / 2;
      sunDisk.position.set(-hallW / 2 - 0.16, 5.6, 1.5);
      parent.add(sunDisk);
      // Folk on the front plaza
      addStaticPerson(-2.5, 10.3, 0.2, 4, true);
      addStaticPerson(3.1, 10.8, -0.4, 5);
      colliders.push({ minX: cx - 13, maxX: cx + 13, minZ: cz - 12, maxZ: cz + 8 });
    } else if (archetype === 2) {
      const hosp = new THREE.Mesh(boxGeo, matWallWhite);
      hosp.scale.set(22, 16, 16);
      hosp.position.set(-6, 8.15, -4);
      parent.add(hosp);
      const hospPlinth = new THREE.Mesh(boxGeo, matCurb);
      hospPlinth.scale.set(22.6, 0.6, 16.6);
      hospPlinth.position.set(-6, 0.48, -4);
      parent.add(hospPlinth);
      for (let floor = 0; floor < 3; floor++) {
        for (let col = -2; col <= 2; col++) {
          const win = new THREE.Mesh(boxGeo, matGlassLit);
          win.scale.set(2.4, 1.8, 0.2);
          win.position.set(-6 + col * 3.8, 4.2 + floor * 4.2, 4.14);
          parent.add(win);
        }
      }
      const crossV = new THREE.Mesh(boxGeo, matNeonPink);
      crossV.scale.set(1.1, 3.6, 0.3);
      crossV.position.set(-6, 13.5, 4.22);
      parent.add(crossV);
      const crossH = new THREE.Mesh(boxGeo, matNeonPink);
      crossH.scale.set(3.6, 1.1, 0.24);
      crossH.position.set(-6, 13.5, 4.22);
      parent.add(crossH);
      // Hospital entrance canopy, drop-off apron, bollards, and sign
      const hospCanopy = new THREE.Mesh(boxGeo, matNeonCyan);
      hospCanopy.scale.set(8.2, 0.35, 3.4);
      hospCanopy.position.set(-6, 3.7, 5.4);
      parent.add(hospCanopy);
      for (const px of [-9.4, -2.6]) {
        const post = new THREE.Mesh(cylGeo, matWallWhite);
        post.scale.set(0.16, 3.6, 0.16);
        post.position.set(px, 1.85, 6.6);
        parent.add(post);
      }
      const hospDropPad = new THREE.Mesh(boxGeo, matSidewalk);
      hospDropPad.scale.set(10.8, 0.04, 4.2);
      hospDropPad.position.set(-6, 0.2, 6.0);
      parent.add(hospDropPad);
      addBollardRow(-9.6, 7.6, -2.4, 7.6, 4, 0.22);
      addShopSignBoard('CITY HOSPITAL', '#0f172a', '#f8fafc', '#ef4444', 7.6, 1.3, -6, 4.35, 6.4);
      // Side windows on the hospital
      for (let floor = 0; floor < 3; floor++) {
        for (const side of [-1, 1]) {
          for (let k = -1; k <= 1; k++) {
            const sw = new THREE.Mesh(boxGeo, matGlassDark);
            sw.scale.set(0.2, 1.7, 2.6);
            sw.position.set(-6 + side * 11.12, 4.4 + floor * 4.2, -4 + k * 4.4);
            parent.add(sw);
          }
        }
      }
      // Roof helipad with a bright H
      const heliPad = new THREE.Mesh(cylGeo, matWallWhite);
      heliPad.scale.set(3.4, 0.08, 3.4);
      heliPad.position.set(-10.5, 16.22, -9);
      parent.add(heliPad);
      for (const hx of [-0.6, 0.6]) {
        const hBar = new THREE.Mesh(boxGeo, matNeonPink);
        hBar.scale.set(0.42, 0.06, 2.6);
        hBar.position.set(-10.5 + hx, 16.3, -9);
        parent.add(hBar);
      }
      const hMid = new THREE.Mesh(boxGeo, matNeonPink);
      hMid.scale.set(0.8, 0.056, 0.42);
      hMid.position.set(-10.5, 16.3, -9);
      parent.add(hMid);
      addRooftop(-6, -4, 16.15, 22, 16, 0.9);
      // Bank: classic columns, pediment and a glass tower on top
      const bank = new THREE.Mesh(boxGeo, matStone);
      bank.scale.set(14, 9.5, 15);
      bank.position.set(14.5, 4.9, -4.5);
      parent.add(bank);
      const bankPlinth = new THREE.Mesh(boxGeo, matCurb);
      bankPlinth.scale.set(14.6, 0.6, 15.6);
      bankPlinth.position.set(14.5, 0.48, -4.5);
      parent.add(bankPlinth);
      const bankTower = new THREE.Mesh(boxGeo, matGlassDark);
      bankTower.scale.set(10.5, 6.5, 11);
      bankTower.position.set(14.5, 12.85, -4.5);
      parent.add(bankTower);
      for (let k = -2; k <= 2; k++) {
        const mullion = new THREE.Mesh(boxGeo, matStone);
        mullion.scale.set(0.35, 6.5, 0.35);
        mullion.position.set(14.5 + k * 2.5, 12.85, 1.03);
        parent.add(mullion);
        const mullionSide = new THREE.Mesh(boxGeo, matStone);
        mullionSide.scale.set(0.35, 6.5, 0.35);
        mullionSide.position.set(9.22, 12.85, -4.5 + k * 2.6);
        parent.add(mullionSide);
      }
      const towerCap = new THREE.Mesh(boxGeo, matWallWhite);
      towerCap.scale.set(11.2, 0.5, 11.6);
      towerCap.position.set(14.5, 16.35, -4.5);
      parent.add(towerCap);
      for (const colX of [8.4, 12.4, 16.6, 20.6]) {
        const col = new THREE.Mesh(cylGeo, matWallWhite);
        col.scale.set(0.55, 8.2, 0.55);
        col.position.set(colX, 4.3, 3.4);
        parent.add(col);
      }
      const pediment = new THREE.Mesh(boxGeo, matStone);
      pediment.scale.set(15, 1.1, 2.2);
      pediment.position.set(14.5, 8.85, 3.2);
      parent.add(pediment);
      for (const wx of [10.4, 14.5, 18.6]) {
        const bankWin = new THREE.Mesh(boxGeo, matGlassLit);
        bankWin.scale.set(2.3, 3.6, 0.2);
        bankWin.position.set(wx, 2.6, 3.12);
        parent.add(bankWin);
      }
      addShopSignBoard('CITY BANK', '#1e293b', '#fbbf24', '#f59e0b', 9.5, 1.6, 14.5, 7.45, 4.45);
      // Pocket parkette on the west side of the hospital plaza (eliminates barren slab)
      if (isClearOfDriveways('W', 16.2, 5.2)) {
        const westLawn = new THREE.Mesh(boxGeo, matSidewalk);
        westLawn.scale.set(14.5, 0.04, 14.8);
        westLawn.position.set(-14.2, 0.2, 16.2);
        parent.add(westLawn);
        addCityPlanter(-12.5, 12.5, 3.6, 3.6, h0, true, 1.0, 5, 0.18);
        addCityPlanter(-17.8, 17.5, 3.0, 6.2, h1, false, 0.85, 0, 0.18);
        addCityPlanter(-11.2, 21.8, 7.6, 2.0, h2, false, 0.85, 0, 0.18);
        addParkBench(parent, -13.0, 17.2, 0, true, 0.42, 0.22);
        addCityTrashCan(-10.2, 17.2, 0.22);
      } else {
        addCityPlanter(-12.5, 11.2, 3.6, 3.2, h0, true, 0.96, 5, 0.18);
        addCityPlanter(-18.2, 11.2, 3.2, 2.4, h1, false, 0.85, 0, 0.18);
      }
      // Entrance hedge planters flanking hospital doorway & bank columns
      addCityPlanter(-12.8, 6.2, 3.2, 1.4, h2, false, 0.8, 0, 0.18);
      addCityPlanter(0.6, 6.2, 3.0, 1.4, h1, false, 0.8, 0, 0.18);
      addCityPlanter(19.8, 5.4, 3.2, 1.4, h0, false, 0.8, 0, 0.18);
      // Asphalt parking lot in front of the bank and beside the hospital, expanded for a full-lane 7.6m driving aisle
      const bankLot = new THREE.Mesh(boxGeo, matAsphalt);
      bankLot.scale.set(23, 0.1, 15.6);
      bankLot.position.set(8.5, 0.2, 15.2);
      parent.add(bankLot);
      addParkingLotCurbs(8.5, 15.2, 23, 15.6, 0.25);
      addParkingRows(8.5, 22.6, [{ z: 10.2, facing: 1 }], h2, 0.62);
      // Keep the south half (z = 15.4..23.0) wide open as a full-lane driving aisle to all active entrances
      addStreetFurniture(parent, -2.4, 8.2, 0, false);
      addStreetFurniture(parent, 19.6, 8.2, 0, false);
      addCityPlanter(22.9, 9.6, 2.4, 4.2, h1, true, 0.9, 7, 0.18);
      addCityPlanter(19.0, 24.4, 6.8, 1.4, h2, false, 0.85, 0, 0.18);
      // People by the hospital entrance and a few pigeons on the bank lot
      addStaticPerson(-6, 7.2, 0, 3);
      addStaticPerson(-8.3, 6.7, -0.3, 6, true);
      for (let pg = 0; pg < 3; pg++) addCityPigeon(-14.2 + pg * 1.4, 15.2 + (pg % 2) * 0.9, pg * 2.1 + 0.5);
      colliders.push({ minX: cx - 18, maxX: cx + 22, minZ: cz - 13, maxZ: cz + 5 });
    } else if (archetype === 3) {
      // ---- Flagship Full-Block Gas Station & Walk-In Quick Mart ----
      const matStationBlue = new THREE.MeshStandardMaterial({ color: 2450411, roughness: 0.7 });
      const matStationDark = new THREE.MeshStandardMaterial({ color: 2368817, roughness: 0.8 });
      const matMartGreen = new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.65 });
      const matMartSlate = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.82 });
      const matMartFloorB = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.55 });
      const matMartFloorA = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.52 });
      const matMartGlass = new THREE.MeshStandardMaterial({
        color: 0xdbeafe,
        transparent: true,
        opacity: 0.22,
        roughness: 0.12,
        metalness: 0.25,
        depthWrite: false,
      });
      const matCoolerGlow = new THREE.MeshStandardMaterial({
        color: 0xe0f2fe,
        emissive: 0x7dd3fc,
        emissiveIntensity: 0.55,
        roughness: 0.35,
      });
      const matCeilingLed = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0xf8fafc,
        emissiveIntensity: 0.9,
        roughness: 0.25,
      });
      const matSlushRed = new THREE.MeshStandardMaterial({
        color: 0xef4444,
        emissive: 0xdc2626,
        emissiveIntensity: 0.45,
        roughness: 0.3,
      });
      const matSlushBlue = new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x0284c7,
        emissiveIntensity: 0.45,
        roughness: 0.3,
      });

      // Expansive concrete forecourt spanning nearly the entire lot (flush at y = 0.255)
      const stationPad = new THREE.Mesh(boxGeo, matSidewalk);
      stationPad.scale.set(45.6, 0.1, 28.0);
      stationPad.position.set(0, 0.205, 8.8);
      parent.add(stationPad);

      // Subtle painted center express drive-through lane markings (straight W <-> E at z = 10.5)
      for (const lz of [8.2, 12.8]) {
        for (const lx of [-15.5, -10.0, -4.5, 1.0, 6.5, 12.0, 17.5]) {
          if (Math.abs(lx) < 1.2 && lz === 12.8) continue;
          const dash = new THREE.Mesh(boxGeo, matWhiteLine);
          dash.scale.set(2.8, 0.02, 0.14);
          dash.position.set(lx, 0.265, lz);
          parent.add(dash);
        }
      }
      for (const lz of [9.6, 11.4]) {
        const centerGuide = new THREE.Mesh(boxGeo, matYellowLine);
        centerGuide.scale.set(34, 0.02, 0.12);
        centerGuide.position.set(0, 0.265, lz);
        parent.add(centerGuide);
      }

      // Corner landscaped planters (clear of all three wide driveways)
      addCityPlanter(21.8, 21.8, 4.2, 3.6, h2, true, 0.92, 3, 0.18);
      addCityPlanter(22.4, 2.2, 3.0, 4.0, h0, true, 0.9, 6, 0.18);
      addCityPlanter(-22.4, 2.2, 3.0, 4.0, h1, true, 0.9, 2, 0.18);

      // Tall roadside price pylon in the SW corner planter (completely clear of W and S driveways)
      addCityPlanter(-21.8, 21.8, 4.0, 3.6, h1, false, 0.85, 0, 0.18);
      const signBase = new THREE.Mesh(boxGeo, matStone);
      signBase.scale.set(2.0, 0.65, 1.8);
      signBase.position.set(-21.8, 0.5, 21.8);
      parent.add(signBase);
      const signPost = new THREE.Mesh(cylGeo, matPole);
      signPost.scale.set(0.36, 9.2, 0.36);
      signPost.position.set(-21.8, 4.6, 21.8);
      signPost.userData.solid = { halfW: 0.42, halfD: 0.42 };
      parent.add(signPost);
      addShopSignBoard('FUEL\n24 HRS', '#b91c1c', '#fef08a', '#facc15', 3.8, 3.0, -21.8, 7.6, 21.8);
      addShopSignBoard('REG $3.49\nDSL $3.69', '#0f172a', '#4ade80', '#22c55e', 3.6, 2.2, -21.8, 4.8, 21.8);
      addShopSignBoard('QUICK\nMART', '#15803d', '#fef08a', '#22c55e', 3.4, 1.4, -21.8, 2.8, 21.8);

      // ---- HUGE Drive-Through Canopy (island-mounted columns ONLY — zero beams blocking roads!) ----
      const canopyY = 5.95;
      const canopy = new THREE.Mesh(boxGeo, matWallWhite);
      canopy.scale.set(37.2, 0.88, 17.6);
      canopy.position.set(0, canopyY, 10.5);
      parent.add(canopy);
      const canopyFascia = new THREE.Mesh(boxGeo, matBrickRed);
      canopyFascia.scale.set(37.6, 0.58, 18.0);
      canopyFascia.position.set(0, canopyY - 0.14, 10.5);
      parent.add(canopyFascia);
      const canopyGreenStripe = new THREE.Mesh(boxGeo, matMartGreen);
      canopyGreenStripe.scale.set(37.7, 0.18, 18.1);
      canopyGreenStripe.position.set(0, canopyY + 0.24, 10.5);
      parent.add(canopyGreenStripe);
      const canopyGoldTrim = new THREE.Mesh(boxGeo, matNeonGold);
      canopyGoldTrim.scale.set(37.75, 0.1, 18.15);
      canopyGoldTrim.position.set(0, canopyY - 0.44, 10.5);
      parent.add(canopyGoldTrim);
      addShopSignBoard(`${CITY_NAME.toUpperCase()} FUEL`, '#b91c1c', '#fff7ed', '#facc15', 13, 1.35, 0, canopyY - 0.12, 19.6);
      addShopSignBoard('GAS · DIESEL · MART', '#0f172a', '#fef08a', '#22c55e', 11, 1.15, 0, canopyY - 0.12, 1.4, Math.PI);
      addShopSignBoard('FUEL\nEXPRESS', '#b91c1c', '#fff7ed', '#facc15', 6.2, 1.25, 18.92, canopyY - 0.12, 10.5, Math.PI / 2);
      addShopSignBoard('FUEL\nEXPRESS', '#b91c1c', '#fff7ed', '#facc15', 6.2, 1.25, -18.92, canopyY - 0.12, 10.5, -Math.PI / 2);
      // 12 recessed glowing LED canopy lights
      for (const lz of [4.6, 10.5, 16.4]) {
        for (const lx of [-13.0, -4.5, 4.5, 13.0]) {
          const led = new THREE.Mesh(boxGeo, matLampBulb);
          led.scale.set(2.2, 0.1, 1.1);
          led.position.set(lx, canopyY - 0.47, lz);
          parent.add(led);
        }
      }

      // ---- 4 East-West Pump Islands (8 Dispensers!) with columns centered INSIDE each island ----
      const islands: readonly { x: number; z: number; labelA: string; labelB: string }[] = [
        { x: -9.5, z: 4.6, labelA: '1', labelB: '2' },
        { x: 9.5, z: 4.6, labelA: '3', labelB: '4' },
        { x: -9.5, z: 16.4, labelA: '5', labelB: '6' },
        { x: 9.5, z: 16.4, labelA: '7', labelB: '8' },
      ];
      for (const isl of islands) {
        const island = new THREE.Mesh(boxGeo, matStone);
        island.scale.set(8.2, 0.24, 1.9);
        island.position.set(isl.x, 0.34, isl.z);
        island.userData.solid = { halfW: 4.1, halfD: 0.95, top: 0.46 };
        parent.add(island);
        for (const edgeZ of [-0.84, 0.84]) {
          const stripe = new THREE.Mesh(boxGeo, matYellowLine);
          stripe.scale.set(8.0, 0.04, 0.14);
          stripe.position.set(isl.x, 0.46, isl.z + edgeZ);
          parent.add(stripe);
        }
        // Protective red/white bollards strictly at the island ends
        for (const bxOff of [-3.92, 3.92]) {
          const bollard = new THREE.Mesh(cylGeo, matHydrant);
          bollard.scale.set(0.2, 0.98, 0.2);
          bollard.position.set(isl.x + bxOff, 0.84, isl.z);
          bollard.userData.solid = { halfW: 0.24, halfD: 0.24, walkThru: true };
          parent.add(bollard);
          const bollardBand = new THREE.Mesh(cylGeo, matWallWhite);
          bollardBand.scale.set(0.22, 0.16, 0.22);
          bollardBand.position.set(isl.x + bxOff, 1.1, isl.z);
          parent.add(bollardBand);
        }
        // Single sturdy canopy column centered squarely inside the pump island (never in any driving lane!)
        const plinth = new THREE.Mesh(boxGeo, matStone);
        plinth.scale.set(0.92, 0.52, 0.92);
        plinth.position.set(isl.x, 0.62, isl.z);
        parent.add(plinth);
        const col = new THREE.Mesh(boxGeo, matWallWhite);
        col.scale.set(0.62, 4.95, 0.62);
        col.position.set(isl.x, 3.1, isl.z);
        col.userData.solid = { halfW: 0.36, halfD: 0.36 };
        parent.add(col);
        const collar = new THREE.Mesh(boxGeo, matBrickRed);
        collar.scale.set(0.68, 0.52, 0.68);
        collar.position.set(isl.x, 4.75, isl.z);
        parent.add(collar);
        const bin = new THREE.Mesh(cylGeo, matHydrant);
        bin.scale.set(0.46, 0.85, 0.46);
        bin.position.set(isl.x, 0.82, isl.z + 0.62);
        parent.add(bin);
        const binLid = new THREE.Mesh(cylGeo, matStationDark);
        binLid.scale.set(0.5, 0.1, 0.5);
        binLid.position.set(isl.x, 1.28, isl.z + 0.62);
        parent.add(binLid);

        // Two modern fuel dispensers per island
        for (const [dOff, pLabel] of [[-2.35, isl.labelA], [2.35, isl.labelB]] as const) {
          const px = isl.x + dOff;
          const pz = isl.z;
          const dispBase = new THREE.Mesh(boxGeo, matStationDark);
          dispBase.scale.set(1.05, 0.22, 1.42);
          dispBase.position.set(px, 0.57, pz);
          parent.add(dispBase);
          const dispBody = new THREE.Mesh(boxGeo, matWallWhite);
          dispBody.scale.set(0.92, 1.95, 1.22);
          dispBody.position.set(px, 1.65, pz);
          dispBody.userData.solid = { halfW: 0.52, halfD: 0.68 };
          parent.add(dispBody);
          const dispHeader = new THREE.Mesh(boxGeo, matBrickRed);
          dispHeader.scale.set(0.96, 0.44, 1.28);
          dispHeader.position.set(px, 2.74, pz);
          parent.add(dispHeader);
          const dispCap = new THREE.Mesh(boxGeo, matStationDark);
          dispCap.scale.set(0.76, 0.12, 1.0);
          dispCap.position.set(px, 3.01, pz);
          parent.add(dispCap);
          for (const sideZ of [-1, 1]) {
            const screenFrame = new THREE.Mesh(boxGeo, matStationDark);
            screenFrame.scale.set(0.76, 0.6, 0.06);
            screenFrame.position.set(px, 2.08, pz + sideZ * 0.62);
            parent.add(screenFrame);
            const screen = new THREE.Mesh(boxGeo, matGlassLit);
            screen.scale.set(0.64, 0.46, 0.06);
            screen.position.set(px, 2.08, pz + sideZ * 0.635);
            parent.add(screen);
            for (let gi = 0; gi < 3; gi++) {
              const grade = new THREE.Mesh(
                boxGeo,
                gi === 0 ? matNeonGold : gi === 1 ? matNeonCyan : matMartGreen,
              );
              grade.scale.set(0.18, 0.14, 0.05);
              grade.position.set(px - 0.24 + gi * 0.24, 1.5, pz + sideZ * 0.635);
              parent.add(grade);
            }
          }
          const holsterSide = dOff < 0 ? -1 : 1;
          const holsterX = px + holsterSide * 0.5;
          const holster = new THREE.Mesh(boxGeo, matStationDark);
          holster.scale.set(0.14, 0.58, 0.4);
          holster.position.set(holsterX, 1.84, pz);
          parent.add(holster);
          const hoseCoil = new THREE.Mesh(
            new THREE.TorusGeometry(0.38, 0.055, 6, 12, Math.PI),
            matStationDark,
          );
          hoseCoil.position.set(holsterX + holsterSide * 0.08, 1.14, pz);
          parent.add(hoseCoil);
          const hungNozzle = new THREE.Mesh(boxGeo, matStationDark);
          hungNozzle.scale.set(0.14, 0.48, 0.18);
          hungNozzle.position.set(holsterX + holsterSide * 0.1, 1.98, pz);
          parent.add(hungNozzle);
          const signRod = new THREE.Mesh(boxGeo, matStationDark);
          signRod.scale.set(0.06, 0.85, 0.06);
          signRod.position.set(px, 5.1, pz);
          parent.add(signRod);
          addShopSignBoard(pLabel, '#1d4ed8', '#ffffff', '#93c5fd', 0.92, 0.92, px, 4.65, pz);
          // Squeegee bucket at the inner edge
          const bucket = new THREE.Mesh(boxGeo, matStationBlue);
          bucket.scale.set(0.32, 0.34, 0.32);
          bucket.position.set(px + holsterSide * 0.72, 0.63, pz);
          parent.add(bucket);
          const squeegee = new THREE.Mesh(cylGeo, matNeonGold);
          squeegee.scale.set(0.045, 0.88, 0.045);
          squeegee.position.set(px + holsterSide * 0.76, 0.94, pz);
          squeegee.rotation.z = -0.18;
          parent.add(squeegee);
          if (interactables) {
            for (const sz of [-1, 1] as const) {
              const pumpMarker = new THREE.Group();
              pumpMarker.userData.keep = true;
              pumpMarker.position.set(px, 1.15, pz + sz * 1.45);
              parent.add(pumpMarker);
              interactables.push({ kind: 'pump', marker: pumpMarker, label: 'Grab gas pump' });
            }
          }
        }
      }

      // ---- Parked customer cars occupying select pump bays + refueling/chilling NPCs ----
      // Island 3 (SW) is always kept completely open so players always have easy access to fuel
      const addPumpCustomerCar = (
        px: number,
        pz: number,
        facingEast: boolean,
        carKind: 'sedan' | 'pickup' | 'van',
        colorIdx: number,
      ) => {
        const col = parkedPalette[colorIdx % parkedPalette.length];
        const car = buildTrafficMesh(assets, carKind, col, colorIdx * 3).group;
        car.scale.setScalar(0.92);
        car.position.set(px, 0.255, pz);
        car.rotation.y = facingEast ? Math.PI / 2 : -Math.PI / 2;
        car.userData.solid = { halfW: 2.35, halfD: 1.2 };
        parent.add(car);
      };
      // Customer 1 gassing up at Island 1 north side (outside the express drive-through lane)
      addPumpCustomerCar(-11.8, 2.0, true, 'sedan', Math.floor(h0 * parkedPalette.length) + 1);
      addStaticPerson(-11.8, 3.46, Math.PI, 2, false, 0.255, 'pump');
      // Customer 2 gassing up at Island 4 south side + friend standing clear on the island curb
      addPumpCustomerCar(7.2, 19.05, false, 'pickup', Math.floor(h1 * parkedPalette.length) + 3);
      addStaticPerson(7.2, 17.58, 0, 4, false, 0.255, 'pump');
      addStaticPerson(12.2, 16.4, -0.8, 1, false, 0.46, 'chat');
      // Optional 3rd customer parked at Island 2 north side
      if (h1 > 0.32) {
        addPumpCustomerCar(11.8, 2.0, false, 'van', Math.floor(h2 * parkedPalette.length) + 5);
        addStaticPerson(11.8, 3.46, Math.PI, 5, false, 0.255, 'phone');
      }

      // ---- HUGE Walk-In Quick Mart Store (39.0m × 18.2m, hollow with open front double doors!) ----
      const martX0 = -19.5;
      const martX1 = 19.5;
      const martZ0 = -24.0;
      const martZ1 = -5.8;
      const martW = martX1 - martX0; // 39.0
      const martD = martZ1 - martZ0; // 18.2
      const martZMid = (martZ0 + martZ1) / 2; // -14.9
      const martH = 6.2;
      const floorY = 0.28;
      const doorHalfW = 2.9; // 5.8m wide open double doorway

      // Raised front storefront sidewalk apron
      const martApron = new THREE.Mesh(boxGeo, matSidewalk);
      martApron.scale.set(martW + 2.4, 0.12, 3.6);
      martApron.position.set(0, 0.215, -4.0);
      parent.add(martApron);

      // Checkered ceramic interior floor (white & light slate tiles, zero z-fighting!)
      const tileSize = 1.9;
      const baseFloor = new THREE.Mesh(boxGeo, matMartFloorA);
      baseFloor.scale.set(martW - 0.6, 0.12, martD - 0.4);
      baseFloor.position.set(0, floorY - 0.068, martZMid);
      parent.add(baseFloor);
      const colsT = Math.floor((martW - 0.8) / tileSize);
      const rowsT = Math.floor((martD - 0.6) / tileSize);
      const startTileX = -((colsT - 1) * tileSize) / 2;
      const startTileZ = martZMid - ((rowsT - 1) * tileSize) / 2;
      for (let rx = 0; rx < colsT; rx++) {
        for (let rz = 0; rz < rowsT; rz++) {
          if ((rx + rz) % 2 === 0) continue;
          const tile = new THREE.Mesh(boxGeo, matMartFloorB);
          tile.scale.set(tileSize, 0.014, tileSize);
          tile.position.set(startTileX + rx * tileSize, floorY + 0.005, startTileZ + rz * tileSize);
          parent.add(tile);
        }
      }
      // Dark welcome mat right inside the open doorway
      const welcomeMat = new THREE.Mesh(boxGeo, matStationDark);
      welcomeMat.scale.set(4.8, 0.024, 1.8);
      welcomeMat.position.set(0, floorY + 0.014, -6.9);
      parent.add(welcomeMat);

      // Solid structural walls (hollow interior!)
      const addWall = (wx: number, wy: number, wz: number, ww: number, wh: number, wd: number, mat: THREE.Material) => {
        const m = new THREE.Mesh(boxGeo, mat);
        m.scale.set(ww, wh, wd);
        m.position.set(wx, wy, wz);
        parent.add(m);
      };
      // North back wall
      addWall(0, floorY + martH / 2, martZ0, martW, martH, 0.55, matWallWhite);
      addWall(0, floorY + 0.55, martZ0 + 0.3, martW - 0.8, 1.1, 0.14, matMartSlate);
      // West side wall
      addWall(martX0, floorY + martH / 2, martZMid, 0.55, martH, martD, matWallWhite);
      addWall(martX0 - 0.05, floorY + 0.65, martZMid, 0.5, 1.3, martD - 0.16, matMartSlate);
      // East side wall
      addWall(martX1, floorY + martH / 2, martZMid, 0.55, martH, martD, matWallWhite);
      addWall(martX1 + 0.05, floorY + 0.65, martZMid, 0.5, 1.3, martD - 0.16, matMartSlate);

      // Front South storefront wall: left & right sections with low brick wainscot + panoramic glass windows
      const frontWingW = martW / 2 - doorHalfW; // 16.6m each side
      for (const side of [-1, 1] as const) {
        const fx = side * (doorHalfW + frontWingW / 2);
        // Low exterior/interior wainscot base
        addWall(fx, floorY + 0.52, martZ1, frontWingW, 1.04, 0.45, matMartSlate);
        // Panoramic see-through storefront glass
        addWall(fx, floorY + 2.75, martZ1, frontWingW - 0.4, 3.45, 0.1, matMartGlass);
        // Solid header above windows
        addWall(fx, floorY + 5.35, martZ1, frontWingW, 1.75, 0.48, matWallWhite);
        // Vertical aluminum window mullions
        for (const mOff of [-frontWingW * 0.33, 0, frontWingW * 0.33]) {
          addWall(fx + mOff, floorY + 2.75, martZ1, 0.2, 3.5, 0.26, matPole);
        }
        // Corner frame columns
        addWall(side * martX1, floorY + martH / 2, martZ1, 0.65, martH, 0.65, matWallWhite);
        addWall(side * doorHalfW, floorY + 2.4, martZ1, 0.28, 4.8, 0.42, matPole);
        // Slid-open automatic glass door panels flanking the wide doorway
        addWall(side * (doorHalfW + 1.35), floorY + 1.95, martZ1 + 0.12, 2.5, 3.9, 0.1, matMartGlass);
        // Doorway safety bollards outside
        const dBoll = new THREE.Mesh(cylGeo, matHydrant);
        dBoll.scale.set(0.18, 0.9, 0.18);
        dBoll.position.set(side * (doorHalfW + 0.55), 0.72, martZ1 + 1.45);
        dBoll.userData.solid = { halfW: 0.22, halfD: 0.22, walkThru: true };
        parent.add(dBoll);
      }
      // Header beam above the open double doorway
      addWall(0, floorY + 4.9, martZ1, doorHalfW * 2 + 0.6, 2.2, 0.52, matWallWhite);
      addWall(0, floorY + 4.05, martZ1 + 0.28, doorHalfW * 2 + 0.2, 0.22, 0.18, matPole);

      // Exterior green & yellow Quick Mart fascia parapet, awning overhang, and rooftop details
      const roofY = floorY + martH;
      addWall(0, roofY + 0.25, martZMid, martW + 0.4, 0.5, martD + 0.4, matWallWhite);
      addWall(0, roofY + 0.55, martZ1 + 0.25, martW + 1.0, 0.95, 0.65, matMartGreen);
      addWall(0, roofY + 0.08, martZ1 + 0.3, martW + 1.08, 0.18, 0.68, matNeonGold);
      addWall(0, roofY + 0.55, martZ0 - 0.15, martW + 0.6, 0.75, 0.45, matMartGreen);
      // Front storefront overhang protecting customers walking in
      addWall(0, floorY + 4.15, martZ1 + 1.28, martW + 0.6, 0.26, 2.6, matMartGreen);
      addWall(0, floorY + 4.0, martZ1 + 2.53, martW + 0.66, 0.12, 0.12, matNeonGold);
      addShopSignBoard('QUICK MART', '#15803d', '#fef08a', '#22c55e', 12.2, 2.1, 0, roofY + 1.45, martZ1 + 0.62);
      addShopSignBoard('OPEN 24 HRS', '#0f172a', '#4ade80', '#22c55e', 4.2, 1.05, -11.5, roofY + 0.56, martZ1 + 0.64);
      addShopSignBoard('FRESH COFFEE', '#78350f', '#fef3c7', '#f59e0b', 4.4, 1.05, 11.5, roofY + 0.56, martZ1 + 0.64);
      addShopSignBoard('AUTOMATIC\nENTRANCE', '#0f172a', '#fef08a', '#22c55e', 3.8, 0.75, 0, floorY + 4.48, martZ1 + 0.42);
      addRooftop(0, martZMid, roofY + 0.5, martW - 2, martD - 2, 0.9);

      // Bright interior ceiling fluorescent LED strip grid
      for (const lz of [-20.8, -15.2, -9.6]) {
        for (const lx of [-13.0, -4.4, 4.4, 13.0]) {
          const led = new THREE.Mesh(boxGeo, matCeilingLed);
          led.scale.set(4.6, 0.08, 0.55);
          led.position.set(lx, roofY - 0.06, lz);
          parent.add(led);
        }
      }

      // ---- Detailed Quick Mart interior models ----
      const buildMartInterior = (parent: THREE.Group) => {
      const martMat = (
        key: string,
        color: number,
        opts?: { roughness?: number; metalness?: number; emissive?: number; emissiveIntensity?: number },
      ) => {
        const roughness = opts?.roughness ?? 0.6;
        const metalness = opts?.metalness ?? 0;
        const emissive = opts?.emissive ?? 0x000000;
        const emissiveIntensity = opts?.emissive !== undefined ? (opts.emissiveIntensity ?? 0.4) : 0;
        return sharedStdMat(
          `mart:${key}:${color}:${roughness}:${metalness}:${emissive}:${emissiveIntensity}`,
          { color, roughness, metalness, emissive, emissiveIntensity },
          ctx.sharedMats,
        );
      };
      const addPart = (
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
      ) => {
        const mesh = new THREE.Mesh(geo, mat);
        mesh.scale.set(sx, sy, sz);
        mesh.position.set(x, y, z);
        mesh.rotation.set(rx, ry, rz);
        target.add(mesh);
        return mesh;
      };
      const donutGeo = new THREE.TorusGeometry(0.16, 0.074, 8, 14);
      donutGeo.rotateX(Math.PI / 2);
      const basketHandleGeo = new THREE.TorusGeometry(0.25, 0.03, 6, 12, Math.PI);
      const drinkCols = [0xef4444, 0x3b82f6, 0x22c55e, 0xf97316, 0xeab308, 0x06b6d4, 0xec4899, 0x10b981];
      const matBun = martMat('bun', 0xd99a4e, { roughness: 0.85 });
      const matSausage = martMat('sausage', 0xa8451f, { roughness: 0.55 });
      const matTortilla = martMat('tortilla', 0xe7c58f, { roughness: 0.85 });
      const matCrust = martMat('crust', 0xd98c3f, { roughness: 0.8 });
      const matCheese = martMat('cheese', 0xfbbf24, { roughness: 0.5 });
      const matPepperoni = martMat('pep', 0xb91c1c, { roughness: 0.5 });
      const matDough = martMat('dough', 0xd99a4e, { roughness: 0.8 });
      const matMustard = martMat('mustard', 0xfacc15, { roughness: 0.5 });
      const matShelfWhite = martMat('shelfWhite', 0xe2e8f0, { roughness: 0.5 });
      const matPriceStrip = martMat('priceStrip', 0xfef08a, { roughness: 0.6 });
      const matSteel = martMat('steel', 0xd4d4d8, { metalness: 0.7, roughness: 0.3 });
      const paperCupMat = martMat('cupWhite', 0xf8fafc, { roughness: 0.55 });
      const cupLidMat = martMat('cupLid', 0x1e293b, { roughness: 0.55 });

      const buildBottle = (
        g: THREE.Object3D,
        x: number,
        y: number,
        z: number,
        liquid: number,
        label: number,
        cap = 0xffffff,
      ) => {
        addPart(g, cylGeo, martMat(`liq-${liquid}`, liquid, { roughness: 0.22 }), 0.15, 0.56, 0.15, x, y + 0.28, z);
        addPart(g, cylGeo, martMat(`lbl-${label}`, label, { roughness: 0.5 }), 0.16, 0.24, 0.16, x, y + 0.27, z);
        addPart(g, cylGeo, martMat(`cap-${cap}`, cap, { roughness: 0.5 }), 0.075, 0.16, 0.075, x, y + 0.61, z);
      };
      const buildCan = (g: THREE.Object3D, x: number, y: number, z: number, body: number, band: number) => {
        addPart(g, cylGeo, martMat(`can-${body}`, body, { roughness: 0.3, metalness: 0.55 }), 0.16, 0.4, 0.16, x, y + 0.2, z);
        addPart(g, cylGeo, martMat(`canband-${band}`, band, { roughness: 0.35, metalness: 0.35 }), 0.166, 0.13, 0.166, x, y + 0.21, z);
        addPart(g, cylGeo, martMat('cantop', 0xd4d4d8, { roughness: 0.25, metalness: 0.8 }), 0.145, 0.03, 0.145, x, y + 0.405, z);
      };
      const buildCarton = (g: THREE.Object3D, x: number, y: number, z: number, body: number, accent: number) => {
        addPart(g, boxGeo, martMat(`ctn-${body}`, body, { roughness: 0.7 }), 0.24, 0.44, 0.24, x, y + 0.22, z);
        addPart(g, boxGeo, martMat(`ctna-${accent}`, accent, { roughness: 0.6 }), 0.248, 0.2, 0.248, x, y + 0.22, z);
        addPart(g, coneGeo, martMat(`ctn-${body}`, body), 0.26, 0.16, 0.26, x, y + 0.52, z, 0, Math.PI / 4, 0);
      };
      const buildChipBag = (g: THREE.Object3D, x: number, y: number, z: number, ry: number, variant = 0) => {
        const pal = [
          { body: 0xfacc15, band: 0xdc2626, logo: 0xfef08a },
          { body: 0xea580c, band: 0xfef08a, logo: 0xffffff },
          { body: 0x2563eb, band: 0xfacc15, logo: 0xdbeafe },
        ][variant % 3];
        const bag = new THREE.Group();
        bag.position.set(x, y + 0.24, z);
        bag.rotation.y = ry;
        const bodyMat = martMat(`chipbag-${pal.body}`, pal.body, { roughness: 0.4 });
        const crimpMat = martMat(`chipcrimp-${pal.body}`, pal.body, { roughness: 0.35 });
        const bandMat = martMat(`chipband-${pal.band}`, pal.band, { roughness: 0.5 });
        // Square pillow-style foil bag: rectangular body, puffed centre and sealed edge seams
        addPart(bag, boxGeo, bodyMat, 0.44, 0.4, 0.15, 0, 0, 0);
        addPart(bag, sphereGeo, bodyMat, 0.38, 0.38, 0.22, 0, 0, 0);
        addPart(bag, boxGeo, crimpMat, 0.38, 0.055, 0.06, 0, 0.22, 0);
        addPart(bag, boxGeo, crimpMat, 0.38, 0.055, 0.06, 0, -0.22, 0);
        addPart(bag, boxGeo, crimpMat, 0.025, 0.36, 0.055, 0.22, 0, 0);
        addPart(bag, boxGeo, crimpMat, 0.025, 0.36, 0.055, -0.22, 0, 0);
        // Colour band, square brand badge and two golden chips on the front
        addPart(bag, boxGeo, bandMat, 0.32, 0.14, 0.04, 0, -0.05, 0.1);
        addPart(bag, boxGeo, martMat(`chiplogo-${pal.logo}`, pal.logo, { roughness: 0.45 }), 0.16, 0.14, 0.025, 0, 0.09, 0.112);
        addPart(bag, boxGeo, bandMat, 0.1, 0.08, 0.03, 0, 0.09, 0.12);
        addPart(bag, sphereGeo, martMat('chipPic', 0xfbbf24, { roughness: 0.5 }), 0.1, 0.075, 0.02, -0.06, -0.055, 0.124, 0, 0, 0.3);
        addPart(bag, sphereGeo, martMat('chipPic', 0xfbbf24, { roughness: 0.5 }), 0.1, 0.075, 0.02, 0.06, -0.04, 0.124, 0, 0, -0.2);
        g.add(bag);
      };
      const buildPretzelBag = (g: THREE.Object3D, x: number, y: number, z: number, ry: number, variant = 0) => {
        const pal = [
          { body: 0x2563eb, band: 0xfef08a },
          { body: 0x1d4ed8, band: 0xffffff },
        ][variant % 2];
        const bag = new THREE.Group();
        bag.position.set(x, y + 0.24, z);
        bag.rotation.y = ry;
        const bodyMat = martMat(`pretzelbag-${pal.body}`, pal.body, { roughness: 0.4 });
        addPart(bag, sphereGeo, bodyMat, 0.42, 0.44, 0.2, 0, 0, 0);
        addPart(bag, boxGeo, bodyMat, 0.36, 0.06, 0.07, 0, 0.225, 0);
        addPart(bag, boxGeo, bodyMat, 0.36, 0.06, 0.07, 0, -0.225, 0);
        addPart(bag, boxGeo, martMat(`pretzelband-${pal.band}`, pal.band, { roughness: 0.5 }), 0.32, 0.13, 0.21, 0, 0.1, 0.004);
        // Pretzel knot picture with salt dots
        addPart(bag, donutGeo, martMat('pretzelPic', 0xb45309, { roughness: 0.65 }), 0.6, 0.6, 0.9, 0, -0.06, 0.104, Math.PI / 2, 0, 0);
        addPart(bag, sphereGeo, martMat('pretzelSalt', 0xffffff, { roughness: 0.6 }), 0.03, 0.03, 0.02, -0.045, -0.015, 0.12);
        addPart(bag, sphereGeo, martMat('pretzelSalt', 0xffffff, { roughness: 0.6 }), 0.03, 0.03, 0.02, 0.05, -0.085, 0.12);
        addPart(bag, sphereGeo, martMat('pretzelSalt', 0xffffff, { roughness: 0.6 }), 0.03, 0.03, 0.02, 0.01, -0.12, 0.12);
        g.add(bag);
      };
      const buildJerkyPouch = (g: THREE.Object3D, x: number, y: number, z: number, ry: number) => {
        const bag = new THREE.Group();
        bag.position.set(x, y + 0.24, z);
        bag.rotation.y = ry;
        addPart(bag, sphereGeo, martMat('jerkyBag', 0x7f1d1d, { roughness: 0.45 }), 0.34, 0.44, 0.18, 0, 0, 0);
        addPart(bag, boxGeo, martMat('jerkyCrimp', 0x450a0a, { roughness: 0.5 }), 0.3, 0.07, 0.07, 0, 0.22, 0);
        addPart(bag, boxGeo, martMat('jerkyCrimp', 0x450a0a, { roughness: 0.5 }), 0.3, 0.07, 0.07, 0, -0.22, 0);
        // Cream brand band with round badge
        addPart(bag, boxGeo, martMat('jerkyBand', 0xfca5a5, { roughness: 0.5 }), 0.26, 0.11, 0.19, 0, 0.11, 0.004);
        addPart(bag, cylGeo, martMat('jerkyBag', 0x7f1d1d, { roughness: 0.45 }), 0.08, 0.02, 0.08, 0, 0.11, 0.1, Math.PI / 2, 0, 0);
        // Smoky window showing strips of beef jerky
        addPart(bag, boxGeo, martMat('jerkyWindow', 0x3b1c0f, { roughness: 0.5 }), 0.22, 0.2, 0.02, 0, -0.06, 0.088);
        addPart(bag, boxGeo, martMat('jerkyStrip', 0xa16207, { roughness: 0.6 }), 0.055, 0.19, 0.02, -0.065, -0.06, 0.098, 0, 0, 0.12);
        addPart(bag, boxGeo, martMat('jerkyStrip2', 0x92400e, { roughness: 0.6 }), 0.055, 0.19, 0.02, 0, -0.06, 0.1);
        addPart(bag, boxGeo, martMat('jerkyStrip', 0xa16207, { roughness: 0.6 }), 0.055, 0.19, 0.02, 0.065, -0.06, 0.098, 0, 0, -0.12);
        g.add(bag);
      };
      const buildTrailMixPouch = (g: THREE.Object3D, x: number, y: number, z: number, ry: number) => {
        const bag = new THREE.Group();
        bag.position.set(x, y + 0.24, z);
        bag.rotation.y = ry;
        addPart(bag, sphereGeo, martMat('trailBag', 0x16a34a, { roughness: 0.4 }), 0.42, 0.44, 0.2, 0, 0, 0);
        addPart(bag, boxGeo, martMat('trailCrimp', 0x14532d, { roughness: 0.5 }), 0.36, 0.06, 0.07, 0, 0.225, 0);
        addPart(bag, boxGeo, martMat('trailCrimp', 0x14532d, { roughness: 0.5 }), 0.36, 0.06, 0.07, 0, -0.225, 0);
        // Yellow label band with green badge
        addPart(bag, boxGeo, martMat('trailBand', 0xfef08a, { roughness: 0.5 }), 0.3, 0.11, 0.21, 0, 0.1, 0.004);
        addPart(bag, cylGeo, martMat('trailBag', 0x16a34a, { roughness: 0.4 }), 0.09, 0.02, 0.09, 0, 0.1, 0.11, Math.PI / 2, 0, 0);
        // Clear window with nuts, raisins and candy pieces
        addPart(bag, boxGeo, martMat('trailWindow', 0xecfccb, { roughness: 0.45 }), 0.24, 0.18, 0.02, 0, -0.06, 0.088);
        const mixCols = [0xb45309, 0xf59e0b, 0x4c1d95, 0xef4444, 0xfacc15, 0x78350f, 0x22c55e, 0x7c2d12];
        for (let mi = 0; mi < 8; mi++) {
          addPart(bag, sphereGeo, martMat(`mix-${mixCols[mi]}`, mixCols[mi], { roughness: 0.55 }), 0.065, 0.065, 0.045, -0.08 + (mi % 4) * 0.053, -0.108 + Math.floor(mi / 4) * 0.085 + (mi % 2) * 0.012, 0.1);
        }
        g.add(bag);
      };
      const buildBar = (
        g: THREE.Object3D,
        x: number,
        y: number,
        z: number,
        body: number,
        accent: number,
        ry = 0,
      ) => {
        const bar = new THREE.Group();
        bar.position.set(x, y + 0.11, z);
        bar.rotation.y = ry;
        addPart(bar, boxGeo, martMat(`bar-${body}`, body, { roughness: 0.45 }), 0.36, 0.16, 0.17, 0, 0, 0);
        addPart(bar, boxGeo, martMat(`bara-${accent}`, accent, { roughness: 0.45 }), 0.2, 0.166, 0.176, 0, 0, 0);
        addPart(bar, boxGeo, martMat('barfoil', 0xd4d4d8, { metalness: 0.6, roughness: 0.35 }), 0.05, 0.14, 0.15, 0.18, 0, 0);
        addPart(bar, boxGeo, matSteel, 0.05, 0.14, 0.15, -0.18, 0, 0);
        g.add(bar);
      };
      const buildDonut = (g: THREE.Object3D, x: number, y: number, z: number, icing: number) => {
        addPart(g, donutGeo, matDough, 0.72, 0.72, 0.72, x, y + 0.05, z);
        addPart(g, donutGeo, martMat(`icing-${icing}`, icing, { roughness: 0.45 }), 0.74, 0.4, 0.74, x, y + 0.085, z);
      };
      const buildHotDog = (g: THREE.Object3D, x: number, y: number, z: number, ry = 0) => {
        const hd = new THREE.Group();
        hd.position.set(x, y, z);
        hd.rotation.y = ry;
        // Two soft bun halves with rounded ends
        for (const bz of [-0.055, 0.055]) {
          addPart(hd, cylGeo, matBun, 0.11, 0.42, 0.11, 0, 0.085, bz, Math.PI / 2, 0, 0);
          addPart(hd, sphereGeo, matBun, 0.11, 0.11, 0.1, 0, 0.085, bz + 0.21);
          addPart(hd, sphereGeo, matBun, 0.11, 0.11, 0.1, 0, 0.085, bz - 0.21);
        }
        // Shorter sausage peeking out of both ends of the bun
        addPart(hd, cylGeo, matSausage, 0.095, 0.46, 0.095, 0, 0.145, 0, Math.PI / 2, 0, 0);
        addPart(hd, sphereGeo, matSausage, 0.095, 0.095, 0.09, 0, 0.145, 0.23);
        addPart(hd, sphereGeo, matSausage, 0.095, 0.095, 0.09, 0, 0.145, -0.23);
        // Mustard zigzag and a line of ketchup
        for (let mi = 0; mi < 5; mi++) {
          addPart(hd, boxGeo, matMustard, 0.035, 0.022, 0.085, 0, 0.192, -0.12 + mi * 0.06, 0, mi % 2 === 0 ? 0.6 : -0.6, 0);
        }
        addPart(hd, boxGeo, martMat('ketchup', 0xdc2626, { roughness: 0.45 }), 0.03, 0.02, 0.3, 0.03, 0.19, 0);
        g.add(hd);
      };
      const buildPizza = (g: THREE.Object3D, x: number, y: number, z: number, r: number) => {
        addPart(g, cylGeo, matCrust, r * 2, 0.07, r * 2, x, y + 0.035, z);
        addPart(g, cylGeo, martMat('sauce', 0xdc2626, { roughness: 0.6 }), r * 1.86, 0.05, r * 1.86, x, y + 0.068, z);
        addPart(g, cylGeo, matCheese, r * 1.74, 0.055, r * 1.74, x, y + 0.082, z);
        for (let pi = 0; pi < 7; pi++) {
          const a = (pi / 7) * Math.PI * 2;
          addPart(g, cylGeo, matPepperoni, r * 0.32, 0.035, r * 0.32, x + Math.cos(a) * r * 0.56, y + 0.115, z + Math.sin(a) * r * 0.56);
        }
      };
      const buildBurrito = (
        g: THREE.Object3D,
        x: number,
        y: number,
        z: number,
        ry = 0,
        foil = 0xcbd5e1,
      ) => {
        const b = new THREE.Group();
        b.position.set(x, y + 0.115, z);
        b.rotation.y = ry;
        addPart(b, cylGeo, matTortilla, 0.21, 0.5, 0.21, 0, 0, 0, Math.PI / 2, 0, 0);
        addPart(b, sphereGeo, matTortilla, 0.21, 0.21, 0.16, 0, 0, 0.24);
        addPart(b, sphereGeo, matTortilla, 0.21, 0.21, 0.16, 0, 0, -0.24);
        addPart(b, cylGeo, martMat(`foil-${foil}`, foil, { metalness: 0.65, roughness: 0.3 }), 0.225, 0.24, 0.225, 0, 0, 0.02, Math.PI / 2, 0, 0);
        addPart(b, cylGeo, martMat('burfill', 0xf97316, { roughness: 0.6 }), 0.11, 0.04, 0.11, 0, 0, 0.33, Math.PI / 2, 0, 0);
        g.add(b);
      };
      const buildIceCreamBar = (
        g: THREE.Object3D,
        x: number,
        y: number,
        z: number,
        ry: number,
        body: number,
        dip: number,
      ) => {
        const bar = new THREE.Group();
        bar.position.set(x, y + 0.03, z);
        bar.rotation.y = ry;
        addPart(bar, boxGeo, martMat(`icebar-${body}`, body, { roughness: 0.4 }), 0.18, 0.055, 0.34, 0, 0, 0);
        addPart(bar, boxGeo, martMat(`icedip-${dip}`, dip, { roughness: 0.4 }), 0.186, 0.06, 0.15, 0, 0, 0.08);
        addPart(bar, boxGeo, martMat('icestick', 0xe7c58f, { roughness: 0.8 }), 0.05, 0.03, 0.16, 0, 0, 0.24);
        g.add(bar);
      };

      // ---- 1. Checkout Counter, POS Registers, Backwall Rack & Animated Cashier (front-left) ----
      const counterBase = new THREE.Mesh(boxGeo, matMartSlate);
      counterBase.scale.set(7.6, 1.05, 1.45);
      counterBase.position.set(-9.6, floorY + 0.525, -9.6);
      counterBase.userData.solid = { halfW: 3.85, halfD: 0.78 };
      parent.add(counterBase);
      const counterTop = new THREE.Mesh(boxGeo, matWood);
      counterTop.scale.set(7.9, 0.14, 1.65);
      counterTop.position.set(-9.6, floorY + 1.12, -9.6);
      parent.add(counterTop);
      // Side return wing forming an L-shaped counter
      const counterWing = new THREE.Mesh(boxGeo, matMartSlate);
      counterWing.scale.set(1.4, 1.05, 3.0);
      counterWing.position.set(-12.7, floorY + 0.525, -11.4);
      counterWing.userData.solid = { halfW: 0.75, halfD: 1.55 };
      parent.add(counterWing);
      const counterWingTop = new THREE.Mesh(boxGeo, matWood);
      counterWingTop.scale.set(1.58, 0.14, 3.18);
      counterWingTop.position.set(-12.7, floorY + 1.12, -11.4);
      parent.add(counterWingTop);

      // Counter front wood slats, kick plate and green accent strip
      for (let cs = 0; cs < 9; cs++) {
        addPart(parent, boxGeo, martMat('counterSlat', 0x8a5a2b, { roughness: 0.8 }), 0.08, 0.82, 0.05, -12.95 + cs * 0.8, floorY + 0.55, -8.865);
      }
      addPart(parent, boxGeo, matMartGreen, 7.92, 0.12, 0.08, -9.6, floorY + 1.06, -8.86);
      addPart(parent, boxGeo, matStationDark, 7.94, 0.14, 0.08, -9.6, floorY + 0.09, -8.86);

      // Dual POS cash registers: drawer, angled UI screen, keypad, receipt printer and card reader
      for (const regX of [-11.2, -7.8]) {
        const reg = new THREE.Group();
        reg.position.set(regX, floorY + 1.19, -9.55);
        parent.add(reg);
        addPart(reg, boxGeo, matStationDark, 0.86, 0.2, 0.66, 0, 0.1, 0);
        addPart(reg, boxGeo, martMat('regTrim', 0x475569, { roughness: 0.6 }), 0.88, 0.045, 0.68, 0, 0.022, 0);
        addPart(reg, boxGeo, martMat('regBezel', 0x0f172a, { roughness: 0.6 }), 0.64, 0.5, 0.12, 0, 0.55, -0.16, -0.24, 0, 0);
        addPart(reg, boxGeo, matNeonCyan, 0.54, 0.4, 0.04, 0, 0.558, -0.1, -0.24, 0, 0);
        addPart(reg, boxGeo, martMat('regUiBar', 0x0369a1, { roughness: 0.4 }), 0.46, 0.07, 0.03, 0, 0.67, -0.072, -0.24, 0, 0);
        addPart(reg, boxGeo, martMat('regUiGreen', 0x22c55e, { emissive: 0x15803d, emissiveIntensity: 0.5, roughness: 0.4 }), 0.2, 0.12, 0.03, -0.12, 0.5, -0.085, -0.24, 0, 0);
        addPart(reg, boxGeo, martMat('regUiRed', 0xef4444, { emissive: 0xb91c1c, emissiveIntensity: 0.5, roughness: 0.4 }), 0.2, 0.12, 0.03, 0.12, 0.5, -0.085, -0.24, 0, 0);
        addPart(reg, boxGeo, martMat('regKeySlab', 0x1e293b, { roughness: 0.7 }), 0.52, 0.1, 0.34, 0, 0.24, 0.3, -0.4, 0, 0);
        for (let kx = 0; kx < 4; kx++) {
          for (let kz = 0; kz < 2; kz++) {
            addPart(reg, boxGeo, martMat('regKey', 0xe2e8f0, { roughness: 0.5 }), 0.09, 0.035, 0.09, -0.18 + kx * 0.12, 0.3, 0.215 + kz * 0.115, -0.4, 0, 0);
          }
        }
        // Receipt printer with a paper slip
        addPart(reg, boxGeo, matStationDark, 0.22, 0.2, 0.26, 0.52, 0.22, -0.12);
        addPart(reg, boxGeo, martMat('receiptPaper', 0xf8fafc, { roughness: 0.7 }), 0.14, 0.18, 0.03, 0.52, 0.35, -0.11, -0.15, 0, 0);
        // Card reader on a small base, facing the customer
        const reader = new THREE.Group();
        reader.position.set(regX + 0.72, floorY + 1.19, -9.12);
        parent.add(reader);
        addPart(reader, boxGeo, matStationDark, 0.3, 0.06, 0.34, 0, 0.03, 0);
        addPart(reader, boxGeo, martMat('readerBody', 0x111827, { roughness: 0.6 }), 0.24, 0.3, 0.1, 0, 0.2, -0.04, -0.35, 0, 0);
        addPart(reader, boxGeo, martMat('readerScreen', 0x38bdf8, { emissive: 0x0284c7, emissiveIntensity: 0.6, roughness: 0.4 }), 0.17, 0.1, 0.04, 0, 0.25, 0.02, -0.35, 0, 0);
        addPart(reader, boxGeo, martMat('readerGreen', 0x22c55e, { roughness: 0.5 }), 0.05, 0.045, 0.045, -0.065, 0.13, 0.085, -0.35, 0, 0);
        addPart(reader, boxGeo, martMat('readerRed', 0xef4444, { roughness: 0.5 }), 0.05, 0.045, 0.045, 0, 0.13, 0.085, -0.35, 0, 0);
        addPart(reader, boxGeo, martMat('readerYellow', 0xfacc15, { roughness: 0.5 }), 0.05, 0.045, 0.045, 0.065, 0.13, 0.085, -0.35, 0, 0);
      }
      // Impulse candy & gum rack on the customer-facing front of the counter
      const candyCols = [0xef4444, 0xfacc15, 0x3b82f6, 0x22c55e, 0xf97316, 0xa855f7];
      const candyAccents = [0xfef08a, 0xb91c1c, 0xdbeafe, 0xdcfce7, 0xffedd5, 0xfae8ff];
      const impulseRack = new THREE.Group();
      impulseRack.position.set(-9.6, floorY, -8.82);
      parent.add(impulseRack);
      addPart(impulseRack, boxGeo, matStationDark, 5.9, 1.0, 0.14, 0, 0.52, 0);
      for (let tier = 0; tier < 3; tier++) {
        const ty = 0.16 + tier * 0.3;
        addPart(impulseRack, boxGeo, matShelfWhite, 5.72, 0.05, 0.28, 0, ty, 0.12);
        addPart(impulseRack, boxGeo, matPriceStrip, 5.72, 0.05, 0.03, 0, ty + 0.05, 0.255);
        for (let bi = 0; bi < 7; bi++) {
          buildBar(impulseRack, -2.37 + bi * 0.79, ty + 0.03, 0.12, candyCols[(bi + tier) % 6], candyAccents[(bi + tier) % 6]);
        }
      }
      // Backwall product rack behind the cashier with shelves, snacks, cans and bottled drinks
      const backCab = new THREE.Mesh(boxGeo, matStationDark);
      backCab.scale.set(6.8, 2.55, 0.65);
      backCab.position.set(-9.2, floorY + 1.28, -12.95);
      backCab.userData.solid = { halfW: 3.45, halfD: 0.38 };
      parent.add(backCab);
      addPart(parent, boxGeo, martMat('backCabTrim', 0x475569, { roughness: 0.6 }), 6.92, 0.12, 0.72, -9.2, floorY + 2.58, -12.95);
      addPart(parent, boxGeo, martMat('backCabBase', 0x1e293b, { roughness: 0.7 }), 6.92, 0.16, 0.72, -9.2, floorY + 0.08, -12.95);
      for (let ry = 0; ry < 4; ry++) {
        const shelfY = floorY + 0.42 + ry * 0.56;
        addPart(parent, boxGeo, matShelfWhite, 6.5, 0.05, 0.42, -9.2, shelfY - 0.03, -12.48);
        addPart(parent, boxGeo, matPriceStrip, 6.5, 0.055, 0.025, -9.2, shelfY - 0.005, -12.27);
        for (let rx = 0; rx < 8; rx++) {
          const px = -12.05 + rx * 0.81;
          if (ry >= 2) {
            const pMat = martMat(`pack-${candyCols[(rx + ry) % 6]}`, candyCols[(rx + ry) % 6], { roughness: 0.55 });
            addPart(parent, boxGeo, pMat, 0.5, 0.36, 0.2, px, shelfY + 0.19, -12.46);
            addPart(parent, boxGeo, martMat(`packLbl-${rx % 3}`, [0xffffff, 0xfef08a, 0x111827][rx % 3], { roughness: 0.6 }), 0.5, 0.08, 0.215, px, shelfY + 0.23, -12.46);
          } else if (ry === 1) {
            if (rx % 2 === 0) buildCan(parent, px, shelfY, -12.46, drinkCols[(rx + 2) % 8], 0xf8fafc);
            else buildBottle(parent, px, shelfY, -12.46, drinkCols[(rx + 4) % 8], 0xfef3c7, 0x0f172a);
          } else {
            addPart(parent, boxGeo, martMat(`gbox-${rx % 4}`, [0xd97706, 0xdc2626, 0x2563eb, 0x16a34a][rx % 4], { roughness: 0.7 }), 0.55, 0.42, 0.24, px, shelfY + 0.22, -12.46);
            addPart(parent, boxGeo, martMat('gboxLbl', 0xfef9c3, { roughness: 0.7 }), 0.4, 0.13, 0.25, px, shelfY + 0.22, -12.46);
          }
        }
      }
      addShopSignBoard('CHECKOUT', '#15803d', '#fef08a', '#22c55e', 3.4, 0.8, -9.6, floorY + 4.05, -9.6);
      // Animated Quick Mart Cashier behind the register (checkout lane kept completely clear — zero line blocking!)
      addStaticPerson(-9.4, -11.15, 0, 0, false, floorY, 'cashier');
      if (interactables) {
        const cashMarker = new THREE.Group();
        cashMarker.userData.keep = true;
        cashMarker.position.set(-9.4, floorY + 1.1, -8.35);
        parent.add(cashMarker);
        interactables.push({
          kind: 'cashier',
          marker: cashMarker,
          label: 'Checkout at register',
        });
      }

      // ---- 2. Huge 8-Door Illuminated Beverage Cooler Wall (North back wall) ----
      // Open cooler shell: dark back, glowing back panel, frame, shelves, glass doors and stocked drinks
      const coolerBack = new THREE.Mesh(boxGeo, matStationDark);
      coolerBack.scale.set(27.0, 3.6, 0.4);
      coolerBack.position.set(4.5, floorY + 1.8, -23.45);
      coolerBack.userData.solid = { halfW: 13.5, halfD: 0.72 };
      parent.add(coolerBack);
      const coolerInterior = new THREE.Mesh(boxGeo, matCoolerGlow);
      coolerInterior.scale.set(26.3, 3.05, 0.08);
      coolerInterior.position.set(4.5, floorY + 1.85, -23.2);
      parent.add(coolerInterior);
      addPart(parent, boxGeo, matStationDark, 27.0, 0.32, 1.2, 4.5, floorY + 0.16, -22.95);
      addPart(parent, boxGeo, matStationDark, 27.0, 0.28, 1.2, 4.5, floorY + 3.46, -22.95);
      addPart(parent, boxGeo, matStationDark, 0.34, 3.6, 1.2, -8.33, floorY + 1.8, -22.95);
      addPart(parent, boxGeo, matStationDark, 0.34, 3.6, 1.2, 17.33, floorY + 1.8, -22.95);
      addPart(parent, boxGeo, matShelfWhite, 26.3, 0.08, 0.95, 4.5, floorY + 0.36, -22.68);
      for (let d = 0; d < 8; d++) {
        const dx = -7.2 + d * 3.1;
        // Door frame divider, glass panel & vertical silver handle with mounts
        addWall(dx - 1.5, floorY + 1.82, -22.14, 0.14, 3.0, 0.16, matPole);
        addPart(parent, boxGeo, matMartGlass, 2.9, 2.86, 0.05, dx, floorY + 1.85, -22.06);
        addPart(parent, cylGeo, matSteel, 0.075, 0.98, 0.075, dx - 1.18, floorY + 1.65, -21.93);
        addPart(parent, boxGeo, matSteel, 0.1, 0.09, 0.16, dx - 1.18, floorY + 2.1, -21.99);
        addPart(parent, boxGeo, matSteel, 0.1, 0.09, 0.16, dx - 1.18, floorY + 1.2, -21.99);
        for (let row = 0; row < 4; row++) {
          const shelfY = floorY + 0.4 + row * 0.7;
          addPart(parent, boxGeo, matShelfWhite, 2.86, 0.055, 0.95, dx, shelfY - 0.028, -22.67);
          addPart(parent, boxGeo, matPriceStrip, 2.86, 0.07, 0.03, dx, shelfY - 0.02, -22.185);
          for (let bi = 0; bi < 4; bi++) {
            const ix = dx + (bi - 1.5) * 0.56;
            if (d <= 1) buildBottle(parent, ix, shelfY, -22.62, 0x38bdf8, 0xf0f9ff, 0x0284c7);
            else if (d === 2) buildCan(parent, ix, shelfY, -22.62, 0xdc2626, 0xfef2f2);
            else if (d === 3) buildCan(parent, ix, shelfY, -22.62, 0xea580c, 0xfff7ed);
            else if (d === 4) buildCan(parent, ix, shelfY, -22.62, 0x16a34a, 0x0f172a);
            else if (d === 5) buildCarton(parent, ix, shelfY, -22.62, 0x78350f, 0xfde68a);
            else buildBottle(parent, ix, shelfY, -22.62, 0xd97706, 0xfef3c7, 0x7c2d12);
          }
        }
      }
      // Closing divider on the far right end of the cooler run
      addWall(16.0, floorY + 1.82, -22.14, 0.14, 3.0, 0.16, matPole);
      addShopSignBoard('ICE COLD DRINKS', '#0369a1', '#e0f2fe', '#38bdf8', 9.2, 0.95, 4.5, floorY + 4.15, -22.15);
      // Helper to add interactive Quick Mart food/drink pickup spots with crisp shelf tags
      const addMartItem = (itemId: ItemId, ix: number, iy: number, iz: number) => {
        if (!interactables) return;
        const def = STORE_ITEMS[itemId];
        const m = new THREE.Group();
        m.userData.keep = true;
        m.position.set(ix, iy, iz);
        parent.add(m);
        interactables.push({
          kind: 'mart_item',
          itemId,
          marker: m,
          label: `Add ${def.name} ($${def.price}) to basket`,
        });
      };
      // Beverage cooler pickup zones spaced cleanly along the 8 doors
      const coolerItems: readonly [number, ItemId, string][] = [
        [-6.0, 'water', 'WATER $1'],
        [-2.0, 'soda', 'SODA $2'],
        [2.0, 'energy', 'ENERGY $3'],
        [6.0, 'choc_milk', 'MILK $3'],
        [10.0, 'iced_tea', 'TEA $2'],
      ];
      for (const [cxItem, id, tag] of coolerItems) {
        addShopSignBoard(tag, '#0c4a6e', '#f0f9ff', '#38bdf8', 1.65, 0.34, cxItem, floorY + 3.42, -21.96);
        addMartItem(id, cxItem, floorY + 1.0, -21.25);
      }

      // Restroom door tucked cleanly in the back-west corner
      addWall(-16.2, floorY + 1.45, -23.62, 1.55, 2.9, 0.16, matWallWhite);
      addWall(-15.72, floorY + 1.35, -23.52, 0.14, 0.35, 0.08, matPole);
      addShopSignBoard('RESTROOMS', '#1e293b', '#f8fafc', '#94a3b8', 2.4, 0.62, -16.2, floorY + 3.4, -23.52);

      // ---- 3. Hot Food, Coffee & Twin Slushie Bar (West Interior Wall) ----
      const barBase = new THREE.Mesh(boxGeo, matMartSlate);
      barBase.scale.set(1.6, 1.05, 10.6);
      barBase.position.set(-18.2, floorY + 0.525, -17.5);
      barBase.userData.solid = { halfW: 0.85, halfD: 5.35 };
      parent.add(barBase);
      const barTop = new THREE.Mesh(boxGeo, matPole);
      barTop.scale.set(1.75, 0.12, 10.8);
      barTop.position.set(-18.2, floorY + 1.11, -17.5);
      parent.add(barTop);
      // 3-pot commercial coffee brewer with steel pots, handles, drip lights & cup stacks
      const coffeeMach = new THREE.Group();
      coffeeMach.position.set(-18.35, floorY + 1.17, -13.6);
      parent.add(coffeeMach);
      addPart(coffeeMach, boxGeo, matStationDark, 0.95, 0.14, 2.24, 0, 0.07, 0);
      addPart(coffeeMach, boxGeo, matStationDark, 0.32, 0.92, 2.24, -0.32, 0.56, 0);
      addPart(coffeeMach, boxGeo, matSteel, 0.38, 0.18, 2.28, -0.3, 1.08, 0);
      addPart(coffeeMach, boxGeo, martMat('coffeePanel', 0x0f172a, { roughness: 0.45 }), 0.05, 0.26, 0.82, 0.3, 1.0, 0);
      addPart(coffeeMach, boxGeo, martMat('coffeeLedG', 0x22c55e, { emissive: 0x15803d, emissiveIntensity: 0.8 }), 0.03, 0.07, 0.54, 0.335, 1.05, 0);
      for (const ld of [-0.26, 0, 0.26]) {
        addPart(coffeeMach, boxGeo, martMat('coffeeLedR', 0xef4444, { emissive: 0xb91c1c, emissiveIntensity: 0.8 }), 0.03, 0.05, 0.1, 0.335, 0.94, ld);
      }
      const coffeePotMat = martMat('coffeePot', 0x6b3a12, { roughness: 0.2, emissive: 0x3b1c05, emissiveIntensity: 0.35 });
      for (const potZ of [-0.62, 0, 0.62]) {
        addPart(coffeeMach, cylGeo, martMat('burner', 0x111827, { roughness: 0.5 }), 0.36, 0.06, 0.36, 0.1, 0.17, potZ);
        addPart(coffeeMach, cylGeo, matSteel, 0.3, 0.08, 0.3, 0.1, 0.24, potZ);
        addPart(coffeeMach, cylGeo, coffeePotMat, 0.27, 0.32, 0.27, 0.1, 0.42, potZ);
        addPart(coffeeMach, cylGeo, matShelfWhite, 0.28, 0.1, 0.28, 0.1, 0.4, potZ);
        addPart(coffeeMach, cylGeo, matStationDark, 0.3, 0.07, 0.3, 0.1, 0.61, potZ);
        addPart(coffeeMach, boxGeo, martMat('potHandle', 0x111827, { roughness: 0.6 }), 0.1, 0.26, 0.1, 0.32, 0.44, potZ);
        addPart(coffeeMach, cylGeo, coffeePotMat, 0.035, 0.22, 0.035, 0.1, 0.78, potZ);
      }
      // Stacks of paper coffee cups with lids & a condiment caddy
      for (const cxp of [-18.5, -18.15, -17.8]) {
        addPart(parent, cylGeo, paperCupMat, 0.17, 0.34, 0.17, cxp, floorY + 1.35, -14.95);
        addPart(parent, cylGeo, paperCupMat, 0.15, 0.12, 0.15, cxp, floorY + 1.56, -14.95);
        addPart(parent, cylGeo, cupLidMat, 0.19, 0.045, 0.19, cxp, floorY + 1.63, -14.95);
      }
      addPart(parent, boxGeo, matWood, 0.42, 0.1, 0.86, -17.6, floorY + 1.22, -13.5);
      for (let cc = 0; cc < 4; cc++) {
        addPart(parent, cylGeo, martMat(`cond-${cc}`, [0xfef3c7, 0xf5f5f4, 0x78350f, 0xf472b6][cc], { roughness: 0.6 }), 0.13, 0.24, 0.13, -17.6 + (cc % 2 === 0 ? -0.09 : 0.09), floorY + 1.39, -13.82 + Math.floor(cc / 2) * 0.26);
      }

      // Twin glowing red & blue slushie machine with bowls, lids, nozzles & drip tray
      const slushBob = new THREE.Group();
      slushBob.position.set(-18.35, floorY + 1.17, -16.2);
      parent.add(slushBob);
      addPart(slushBob, boxGeo, matStationDark, 0.95, 0.16, 2.15, 0, 0.08, 0);
      addPart(slushBob, boxGeo, matWallWhite, 0.82, 0.92, 2.05, 0, 0.6, 0);
      addPart(slushBob, boxGeo, martMat('slushPanel', 0x0f172a, { roughness: 0.45 }), 0.04, 0.3, 1.76, 0.43, 0.98, 0);
      addPart(slushBob, boxGeo, martMat('slushGlow', 0x38bdf8, { emissive: 0x0284c7, emissiveIntensity: 0.7 }), 0.02, 0.09, 1.46, 0.455, 1.03, 0);
      addPart(slushBob, boxGeo, matSteel, 0.34, 0.06, 1.5, 0.42, 0.16, 0);
      for (const [sz, sMat] of [[0.52, matSlushRed], [-0.55, matSlushBlue]] as const) {
        addPart(slushBob, boxGeo, sMat, 0.62, 0.7, 0.86, 0.12, 0.9, sz);
        addPart(slushBob, boxGeo, sMat, 0.56, 0.18, 0.8, 0.12, 1.3, sz);
        addPart(slushBob, boxGeo, matStationDark, 0.68, 0.1, 0.92, 0.12, 1.44, sz);
        addPart(slushBob, boxGeo, martMat('slushCap', 0xe2e8f0, { roughness: 0.5 }), 0.2, 0.12, 0.26, 0.12, 1.55, sz);
        addPart(slushBob, boxGeo, matStationDark, 0.16, 0.16, 0.18, 0.46, 0.36, sz);
        addPart(slushBob, cylGeo, matStationDark, 0.06, 0.24, 0.06, 0.52, 0.22, sz);
        addPart(slushBob, boxGeo, matStationDark, 0.05, 0.3, 0.07, 0.59, 0.48, sz);
      }
      // Filled slushie cups waiting on the counter
      for (const [cz, cMat] of [[-16.82, matSlushRed], [-15.58, matSlushBlue]] as const) {
        addPart(parent, cylGeo, paperCupMat, 0.19, 0.32, 0.19, -17.58, floorY + 1.33, cz);
        addPart(parent, cylGeo, cMat, 0.165, 0.26, 0.165, -17.58, floorY + 1.36, cz);
        addPart(parent, sphereGeo, martMat('slushLid', 0xe0f2fe, { roughness: 0.3 }), 0.2, 0.13, 0.2, -17.58, floorY + 1.49, cz);
        addPart(parent, cylGeo, martMat('straw', 0xef4444, { roughness: 0.5 }), 0.03, 0.36, 0.03, -17.56, floorY + 1.63, cz, 0, 0, 0.3);
      }

      // Hot dog roller grill: steel frame, rollers, hot dogs with mustard, buns, tongs & sneeze guard
      const grill = new THREE.Group();
      grill.position.set(-18.28, floorY + 1.17, -18.5);
      parent.add(grill);
      addPart(grill, boxGeo, matStationDark, 0.94, 0.12, 1.52, 0, 0.06, 0);
      addPart(grill, boxGeo, matSteel, 0.86, 0.07, 1.4, 0, 0.15, 0);
      addPart(grill, boxGeo, matBrickRed, 0.08, 0.34, 1.48, -0.43, 0.27, 0);
      addPart(grill, boxGeo, matBrickRed, 0.08, 0.34, 1.48, 0.43, 0.27, 0);
      addPart(grill, boxGeo, matStationDark, 0.9, 0.32, 0.08, 0, 0.28, -0.72);
      addPart(grill, boxGeo, matStationDark, 0.9, 0.32, 0.08, 0, 0.28, 0.72);
      for (let rx = 0; rx < 4; rx++) {
        addPart(grill, cylGeo, martMat('roller', 0x94a3b8, { metalness: 0.7, roughness: 0.3 }), 0.07, 1.34, 0.07, -0.3 + rx * 0.2, 0.24, 0, Math.PI / 2, 0, 0);
      }
      buildHotDog(grill, 0, 0.27, -0.53, Math.PI / 2);
      buildHotDog(grill, 0, 0.27, -0.18, Math.PI / 2);
      buildHotDog(grill, 0, 0.27, 0.17, Math.PI / 2);
      buildHotDog(grill, 0, 0.27, 0.52, Math.PI / 2);
      // Warm amber heat lamp canopy & glass sneeze guard
      addPart(grill, boxGeo, martMat('heatLamp', 0xfbbf24, { emissive: 0xf59e0b, emissiveIntensity: 0.55, roughness: 0.4 }), 0.9, 0.08, 1.46, 0, 0.98, 0);
      addPart(grill, boxGeo, matBrickRed, 0.98, 0.14, 1.54, 0, 1.06, 0);
      addPart(grill, boxGeo, matMartGlass, 0.05, 0.46, 1.42, 0.43, 0.66, 0);
      // Metal tongs resting on the grill edge
      addPart(grill, boxGeo, matSteel, 0.03, 0.03, 0.64, -0.33, 0.31, 0.26, 0.06, 0.1, 0);
      addPart(grill, boxGeo, matSteel, 0.03, 0.03, 0.64, -0.3, 0.31, 0.26, 0.06, -0.06, 0);
      // Stack of fresh buns beside the grill
      for (let bi = 0; bi < 3; bi++) {
        addPart(parent, sphereGeo, matBun, 0.34, 0.15, 0.34, -17.6, floorY + 1.25 + bi * 0.12, -17.68);
      }

      // Hot pizza warmer case with two shelves of whole pizzas, glass panel & pizza box stack
      const pizzaWarmer = new THREE.Group();
      pizzaWarmer.position.set(-18.28, floorY + 1.17, -20.15);
      parent.add(pizzaWarmer);
      addPart(pizzaWarmer, boxGeo, matBrickRed, 0.94, 0.14, 1.38, 0, 0.07, 0);
      addPart(pizzaWarmer, boxGeo, matBrickRed, 0.94, 0.1, 1.38, 0, 0.95, 0);
      for (const [px, pz] of [[-0.38, -0.6], [0.38, -0.6], [-0.38, 0.6], [0.38, 0.6]] as const) {
        addPart(pizzaWarmer, boxGeo, matStationDark, 0.08, 0.86, 0.08, px, 0.53, pz);
      }
      addPart(pizzaWarmer, boxGeo, matMartGlass, 0.05, 0.78, 1.2, 0.43, 0.53, 0);
      addPart(pizzaWarmer, boxGeo, martMat('warmGlow', 0xfde68a, { emissive: 0xf59e0b, emissiveIntensity: 0.55 }), 0.5, 0.03, 0.95, 0, 0.89, 0);
      for (const shelfY of [0.16, 0.56]) {
        addPart(pizzaWarmer, boxGeo, matSteel, 0.82, 0.04, 1.26, 0, shelfY, 0);
        buildPizza(pizzaWarmer, 0, shelfY + 0.03, -0.33, 0.31);
        buildPizza(pizzaWarmer, 0, shelfY + 0.03, 0.33, 0.31);
      }
      // Stack of pizza boxes on top of the warmer
      for (let pb = 0; pb < 3; pb++) {
        addPart(pizzaWarmer, boxGeo, martMat('pizzaBox', 0xf5e7c8, { roughness: 0.7 }), 0.62, 0.06, 0.62, 0, 1.03 + pb * 0.06, -0.24, 0, (pb - 1) * 0.15, 0);
      }

      // Heated breakfast burrito case with glass hood, foil-wrapped burritos & glow strip
      const burritoCase = new THREE.Group();
      burritoCase.position.set(-18.28, floorY + 1.17, -21.8);
      parent.add(burritoCase);
      addPart(burritoCase, boxGeo, matStationDark, 0.94, 0.14, 1.32, 0, 0.07, 0);
      addPart(burritoCase, boxGeo, matNeonGold, 0.9, 0.08, 1.28, 0, 0.68, 0);
      addPart(burritoCase, boxGeo, matMartGlass, 0.05, 0.46, 1.24, 0.43, 0.44, 0);
      addPart(burritoCase, boxGeo, matMartGlass, 0.86, 0.46, 0.05, 0, 0.44, -0.61);
      addPart(burritoCase, boxGeo, matMartGlass, 0.86, 0.46, 0.05, 0, 0.44, 0.61);
      addPart(burritoCase, boxGeo, martMat('warmGlow', 0xfde68a), 0.4, 0.03, 0.9, 0, 0.62, 0);
      addPart(burritoCase, boxGeo, matSteel, 0.8, 0.04, 1.14, 0, 0.14, 0);
      for (let layer = 0; layer < 2; layer++) {
        for (let bi = 0; bi < 3; bi++) {
          buildBurrito(burritoCase, layer === 0 ? 0 : 0.02, 0.16 + layer * 0.22, -0.37 + bi * 0.37, Math.PI / 2, layer === 0 ? 0xcbd5e1 : 0xe2e8f0);
        }
      }
      // Small menu tags along the front edge of the food bar
      for (const [tz, tag] of [[-13.3, 'COFFEE'], [-16.2, 'SLUSH'], [-18.5, 'HOT DOG'], [-20.15, 'PIZZA'], [-21.8, 'BURRITO']] as const) {
        addShopSignBoard(tag, '#7c2d12', '#fef3c7', '#f59e0b', 0.95, 0.28, -17.31, floorY + 0.88, tz, Math.PI / 2);
      }
      addShopSignBoard('COFFEE · HOT FOOD', '#78350f', '#fef3c7', '#f59e0b', 6.4, 0.85, -18.8, floorY + 3.45, -17.5, Math.PI / 2);
      addMartItem('coffee', -16.9, floorY + 1.0, -13.6);
      addMartItem('slushie_red', -16.9, floorY + 1.0, -15.55);
      addMartItem('slushie_blue', -16.9, floorY + 1.0, -16.95);
      addMartItem('hotdog', -16.9, floorY + 1.0, -18.5);
      addMartItem('pizza', -16.9, floorY + 1.0, -20.15);
      addMartItem('burrito', -16.9, floorY + 1.0, -21.75);

      // ---- 4. Three Wide-Spaced Double-Sided Gondola Shopping Aisles ----
      const aisleSpecs: readonly [number, string, number[]][] = [
        [1.2, 'SNACKS', [0xf97316, 0xfacc15, 0xef4444, 0x22c55e]],
        [6.8, 'CHIPS', [0x3b82f6, 0xfacc15, 0xec4899, 0xf97316]],
        [12.4, 'AUTO', [0x0ea5e9, 0xef4444, 0x10b981, 0xfacc15]],
      ];
      for (const [ax, label, cols] of aisleSpecs) {
        const gondola = new THREE.Mesh(boxGeo, matWallWhite);
        gondola.scale.set(0.62, 2.05, 6.8);
        gondola.position.set(ax, floorY + 1.025, -15.8);
        gondola.userData.solid = { halfW: 0.62, halfD: 3.45 };
        parent.add(gondola);
        const g = new THREE.Group();
        g.position.set(ax, floorY, -15.8);
        parent.add(g);
        // Base plinth, trim, green top cap and end panels
        addPart(g, boxGeo, matMartSlate, 1.32, 0.22, 6.96, 0, 0.11, 0);
        addPart(g, boxGeo, martMat('gondolaTrim', 0xcbd5e1, { roughness: 0.6 }), 1.2, 0.16, 6.9, 0, 0.24, 0);
        addPart(g, boxGeo, matMartGreen, 1.25, 0.14, 6.95, 0, 2.15, 0);
        addPart(g, boxGeo, matNeonGold, 1.28, 0.05, 6.97, 0, 2.06, 0);
        for (const zEnd of [-3.43, 3.43]) {
          addPart(g, boxGeo, matMartGreen, 1.3, 2.16, 0.08, 0, 1.08, zEnd);
        }
        // Stocked shelves on both sides: real bags, candy bars, donut trays and bottles
        for (const sideX of [-1, 1]) {
          for (let tier = 0; tier < 3; tier++) {
            const shelfY = 0.42 + tier * 0.58;
            addPart(g, boxGeo, matShelfWhite, 0.56, 0.06, 6.68, sideX * 0.53, shelfY, 0);
            addPart(g, boxGeo, matPriceStrip, 0.03, 0.09, 6.68, sideX * 0.815, shelfY - 0.01, 0);
            for (let pi = 0; pi < 6; pi++) {
              const iz = -2.7 + pi * 1.08;
              const ix = sideX * 0.55;
              const faceRy = sideX * Math.PI / 2;
              const c = cols[(pi + tier) % cols.length];
              const acc = [0xfef08a, 0xffffff, 0x0f172a][(pi + tier) % 3];
              if (label === 'AUTO') {
                if (tier === 1) {
                  addPart(g, boxGeo, martMat(`autobox-${c}`, c, { roughness: 0.6 }), 0.34, 0.46, 0.56, ix, shelfY + 0.26, iz);
                  addPart(g, boxGeo, martMat('autoboxLbl', 0xf8fafc, { roughness: 0.6 }), 0.35, 0.14, 0.5, ix, shelfY + 0.3, iz);
                } else {
                  buildBottle(g, ix, shelfY + 0.03, iz, c, 0x0f172a, 0xfacc15);
                }
              } else if (label === 'CHIPS') {
                if (sideX === -1) buildChipBag(g, ix, shelfY + 0.03, iz, faceRy, (pi + tier) % 3);
                else buildPretzelBag(g, ix, shelfY + 0.03, iz, faceRy, (pi + tier) % 2);
              } else if (sideX === -1 && tier === 1 && pi === 1) {
                // Open donut tray with glazed donuts
                addPart(g, boxGeo, matMartSlate, 0.5, 0.04, 0.94, sideX * 0.54, shelfY + 0.055, iz);
                for (let di = 0; di < 6; di++) {
                  buildDonut(g, sideX * 0.54 + (di % 2 === 0 ? -0.11 : 0.11), shelfY + 0.075, iz + (Math.floor(di / 2) - 1) * 0.3, [0xf472b6, 0x78350f, 0xfef3c7][Math.floor(di / 2)]);
                }
              } else if (sideX === -1 && tier === 1 && pi === 4) {
                // Two candy bars right by the candy pickup spot
                buildBar(g, ix, shelfY + 0.035, iz - 0.19, c, acc, faceRy);
                buildBar(g, ix, shelfY + 0.035, iz + 0.19, candyCols[(pi + 1) % 6], candyAccents[(pi + 1) % 6], faceRy);
              } else if (label === 'SNACKS' && sideX === 1 && pi === 1) {
                buildJerkyPouch(g, ix, shelfY + 0.03, iz, faceRy);
              } else if (label === 'SNACKS' && sideX === 1 && pi === 4) {
                buildTrailMixPouch(g, ix, shelfY + 0.03, iz, faceRy);
              } else if (tier === 1) {
                buildBar(g, ix, shelfY + 0.035, iz, c, acc, faceRy);
              } else {
                buildChipBag(g, ix, shelfY + 0.03, iz, faceRy, (pi + tier) % 3);
              }
            }
          }
        }
        // Hanging overhead aisle sign
        const rod = new THREE.Mesh(boxGeo, matPole);
        rod.scale.set(0.06, 2.2, 0.06);
        rod.position.set(ax, floorY + 5.1, -15.8);
        parent.add(rod);
        addShopSignBoard(label, '#1e293b', '#fef08a', '#22c55e', 2.4, 0.68, ax, floorY + 3.9, -15.8);
      }

      // Extra interior touches: Ice Cream Freezer, ATM, Shopping Baskets, Browsing Customers
      // Ice cream freezer sits against the front wall, right next to the ATM, facing into the store
      const freezer = new THREE.Mesh(boxGeo, martMat('freezerWhite', 0xf1f5f9, { roughness: 0.55 }));
      freezer.scale.set(2.8, 0.5, 1.3);
      freezer.position.set(16.45, floorY + 0.25, -6.68);
      freezer.userData.solid = { halfW: 1.45, halfD: 0.7 };
      parent.add(freezer);
      const freezerWell = new THREE.Group();
      freezerWell.position.set(16.45, floorY, -6.68);
      freezerWell.rotation.y = Math.PI;
      parent.add(freezerWell);
      addPart(freezerWell, boxGeo, martMat('freezerBlue', 0x0369a1, { roughness: 0.5 }), 2.86, 0.18, 1.36, 0, 0.09, 0);
      addPart(freezerWell, boxGeo, matMartSlate, 2.8, 0.44, 0.14, 0, 0.68, -0.58);
      addPart(freezerWell, boxGeo, matMartSlate, 2.8, 0.44, 0.14, 0, 0.68, 0.58);
      addPart(freezerWell, boxGeo, matMartSlate, 0.14, 0.44, 1.3, -1.33, 0.68, 0);
      addPart(freezerWell, boxGeo, matMartSlate, 0.14, 0.44, 1.3, 1.33, 0.68, 0);
      addPart(freezerWell, boxGeo, martMat('freezerTrim', 0xe2e8f0, { roughness: 0.5 }), 2.86, 0.06, 1.36, 0, 0.92, 0);
      addPart(freezerWell, boxGeo, martMat('freezerWellGlow', 0xbae6fd, { emissive: 0x7dd3fc, emissiveIntensity: 0.45, roughness: 0.4 }), 2.54, 0.05, 1.04, 0, 0.52, 0);
      // Rows of ice cream bars with chocolate dips and sticks
      const barCols = [0x60a5fa, 0xf472b6, 0xfef3c7, 0x78350f, 0x22c55e, 0xf97316];
      const dipCols = [0x78350f, 0x4c1d95, 0xbe185d, 0x1e293b, 0xfde68a, 0x7f1d1d];
      for (let row = 0; row < 3; row++) {
        for (let col = 0; col < 4; col++) {
          const ci = (row * 4 + col) % 6;
          buildIceCreamBar(freezerWell, -1.1 + col * 0.46, 0.545, -0.3 + row * 0.3, Math.PI / 2, barCols[ci], dipCols[ci]);
        }
      }
      // Ice cream tubs on the right side of the well
      for (let row = 0; row < 3; row++) {
        for (const [tx, tIdx] of [[0.86, 0], [1.12, 1]] as const) {
          const tz = -0.34 + row * 0.34;
          const tcol = barCols[(row * 2 + tIdx + 2) % 6];
          const tMat = martMat(`tub-${tcol}`, tcol, { roughness: 0.45 });
          addPart(freezerWell, cylGeo, tMat, 0.24, 0.16, 0.24, tx, 0.62, tz);
          addPart(freezerWell, cylGeo, martMat('tubLid', 0xf8fafc, { roughness: 0.5 }), 0.25, 0.04, 0.25, tx, 0.71, tz);
          addPart(freezerWell, cylGeo, matShelfWhite, 0.246, 0.05, 0.246, tx, 0.63, tz);
        }
      }
      // Two sliding glass lids with steel frames and handles
      for (const lidX of [-0.66, 0.66]) {
        addPart(freezerWell, boxGeo, matMartGlass, 1.32, 0.04, 1.1, lidX, 0.95, 0);
        addPart(freezerWell, boxGeo, matSteel, 0.08, 0.07, 1.14, lidX - 0.66, 0.95, 0);
        addPart(freezerWell, boxGeo, matSteel, 0.08, 0.07, 1.14, lidX + 0.66, 0.95, 0);
        addPart(freezerWell, boxGeo, matSteel, 1.32, 0.07, 0.06, lidX, 0.95, -0.55);
        addPart(freezerWell, boxGeo, matSteel, 1.32, 0.07, 0.06, lidX, 0.95, 0.55);
        addPart(freezerWell, boxGeo, matSteel, 0.3, 0.05, 0.07, lidX + (lidX < 0 ? 0.4 : -0.4), 1.0, 0.5);
      }
      addShopSignBoard('ICE CREAM', '#0369a1', '#e0f2fe', '#7dd3fc', 1.8, 0.48, 16.45, floorY + 0.62, -7.4, Math.PI);
      addMartItem('ice_cream', 16.45, floorY + 0.95, -7.95);
      // Gondola snack & chip pickup zones (well spaced on both sides!)
      addMartItem('candy', 0.05, floorY + 1.0, -13.9);
      addMartItem('donuts', 0.05, floorY + 1.0, -17.6);
      addMartItem('trail_mix', 2.35, floorY + 1.0, -13.9);
      addMartItem('jerky', 2.35, floorY + 1.0, -17.6);
      addMartItem('chips', 5.65, floorY + 1.0, -15.8);
      addMartItem('pretzels', 7.95, floorY + 1.0, -15.8);
      // Shelf tags on gondola ends so you immediately see what each aisle carries
      addShopSignBoard('CANDY · DONUTS', '#7c2d12', '#fef3c7', '#facc15', 1.55, 0.34, 1.2, floorY + 2.48, -12.35);
      addShopSignBoard('CHIPS · PRETZELS', '#1e3a8a', '#fef08a', '#60a5fa', 1.65, 0.34, 6.8, floorY + 2.48, -12.35);

      // ATM backs onto the front wall in the front-right corner, right beside the ice cream freezer
      const atm = new THREE.Mesh(boxGeo, matStationBlue);
      atm.scale.set(1.0, 1.95, 0.85);
      atm.position.set(18.55, floorY + 0.98, -6.46);
      atm.userData.solid = { halfW: 0.54, halfD: 0.46 };
      parent.add(atm);
      const atmGrp = new THREE.Group();
      atmGrp.position.set(18.55, floorY, -6.46);
      atmGrp.rotation.y = Math.PI;
      parent.add(atmGrp);
      addPart(atmGrp, boxGeo, martMat('atmFace', 0x1e3a8a, { roughness: 0.5 }), 0.9, 1.78, 0.08, 0, 0.98, 0.42);
      addPart(atmGrp, boxGeo, martMat('atmBezel', 0x0f172a, { roughness: 0.45 }), 0.76, 0.6, 0.08, 0, 1.42, 0.46);
      addPart(atmGrp, boxGeo, matNeonCyan, 0.64, 0.46, 0.05, 0, 1.44, 0.5);
      addPart(atmGrp, boxGeo, martMat('atmUi', 0x0369a1, { roughness: 0.4 }), 0.52, 0.07, 0.03, 0, 1.6, 0.53);
      addPart(atmGrp, boxGeo, martMat('atmUiBtnG', 0x22c55e, { emissive: 0x15803d, emissiveIntensity: 0.5 }), 0.22, 0.1, 0.03, -0.14, 1.36, 0.53);
      addPart(atmGrp, boxGeo, martMat('atmUiBtnA', 0xf59e0b, { emissive: 0xb45309, emissiveIntensity: 0.5 }), 0.22, 0.1, 0.03, 0.14, 1.36, 0.53);
      // Angled keypad with 12 keys
      addPart(atmGrp, boxGeo, martMat('atmKeypad', 0x334155, { roughness: 0.6 }), 0.46, 0.34, 0.07, 0, 0.98, 0.47, -0.2, 0, 0);
      for (let k = 0; k < 12; k++) {
        addPart(atmGrp, boxGeo, martMat('atmKey', 0xe2e8f0, { roughness: 0.5 }), 0.07, 0.035, 0.03, -0.12 + (k % 3) * 0.12, 1.08 - Math.floor(k / 3) * 0.075, 0.51, -0.2, 0, 0);
      }
      // Card slot with green light, cash dispenser and receipt slot
      addPart(atmGrp, boxGeo, martMat('atmSlot', 0x0f172a, { roughness: 0.5 }), 0.26, 0.06, 0.05, 0.2, 0.78, 0.46);
      addPart(atmGrp, boxGeo, martMat('atmSlotGlow', 0x22c55e, { emissive: 0x15803d, emissiveIntensity: 0.8 }), 0.12, 0.025, 0.04, 0.2, 0.82, 0.47);
      addPart(atmGrp, boxGeo, martMat('atmSlot', 0x0f172a, { roughness: 0.5 }), 0.52, 0.08, 0.05, -0.05, 0.64, 0.46);
      addPart(atmGrp, boxGeo, martMat('atmCash', 0x22c55e, { roughness: 0.65 }), 0.42, 0.03, 0.02, -0.05, 0.655, 0.49);
      addPart(atmGrp, boxGeo, martMat('atmReceipt', 0xf8fafc, { roughness: 0.7 }), 0.16, 0.12, 0.02, 0.32, 0.56, 0.47);
      addShopSignBoard('ATM', '#1d4ed8', '#ffffff', '#93c5fd', 0.9, 0.46, 18.55, floorY + 2.25, -6.95, Math.PI);

      // Stack of red shopping baskets with rims, side handle slots & arched handles
      const matBasketRed = martMat('basketRed', 0xb91c1c, { roughness: 0.6 });
      const matBasketRim = martMat('basketRim', 0xef4444, { roughness: 0.55 });
      for (let bi = 0; bi < 4; bi++) {
        const by = floorY + 0.16 + bi * 0.13;
        addPart(parent, boxGeo, matBasketRed, 0.6, 0.3, 0.44, 6.2, by, -7.2);
        addPart(parent, boxGeo, matBasketRim, 0.64, 0.06, 0.48, 6.2, by + 0.16, -7.2);
        addPart(parent, boxGeo, martMat('basketDark', 0x7f1d1d, { roughness: 0.7 }), 0.5, 0.04, 0.34, 6.2, by + 0.12, -7.2);
        addPart(parent, boxGeo, martMat('basketSlot', 0xfca5a5, { roughness: 0.6 }), 0.12, 0.14, 0.02, 6.2, by + 0.01, -6.97);
      }
      for (const hIdx of [0, 1]) {
        addPart(parent, basketHandleGeo, matBasketRim, 1, 1.12, 1, 6.2, floorY + 0.34 + hIdx * 0.13, -7.2);
      }
      addShopSignBoard('BASKETS', '#b91c1c', '#ffffff', '#fca5a5', 1.05, 0.28, 6.2, floorY + 0.95, -7.2);
      if (interactables) {
        const basketMarker = new THREE.Group();
        basketMarker.userData.keep = true;
        basketMarker.position.set(6.2, floorY + 0.65, -7.2);
        parent.add(basketMarker);
        interactables.push({
          kind: 'basket_stack',
          marker: basketMarker,
          label: 'Grab shopping basket',
        });
      }

      };
      const martInteriorGroup = new THREE.Group();
      parent.add(martInteriorGroup);
      const finishMartInterior = () => {
        if (ctx.deferredBuilds && !parent.parent) return;
        buildMartInterior(martInteriorGroup);
        collectSolidColliders(martInteriorGroup, colliders);
        parent.remove(martInteriorGroup);
        batchChunkStaticMeshes(martInteriorGroup, new Set<THREE.Object3D>(), assets, ctx.sharedMats);
        martInteriorGroup.matrixAutoUpdate = true;
        parent.add(martInteriorGroup);
      };
      if (ctx.deferredBuilds) {
        ctx.deferredBuilds.push(finishMartInterior);
      } else {
        finishMartInterior();
      }
      // Browsing customers kept well clear of checkout register, doorway, and shelf pickup spots!
      addStaticPerson(14.8, -14.2, -Math.PI / 2, 6, false, floorY, 'wait');
      addStaticPerson(14.4, -19.8, Math.PI, 4, false, floorY, 'phone');
      addStaticPerson(10.2, -10.8, 0.4, 5, false, floorY, 'wait');

      // Exterior storefront props on the covered Quick Mart apron (clear of doorway x ∈ [-3.5, 3.5]!)
      const iceBox = new THREE.Mesh(boxGeo, matWallWhite);
      iceBox.scale.set(2.5, 1.15, 1.0);
      iceBox.position.set(-7.2, 0.84, -4.9);
      iceBox.userData.solid = { halfW: 1.3, halfD: 0.55 };
      parent.add(iceBox);
      const iceLid = new THREE.Mesh(boxGeo, matStationBlue);
      iceLid.scale.set(2.6, 0.16, 1.08);
      iceLid.position.set(-7.2, 1.48, -4.9);
      parent.add(iceLid);
      addShopSignBoard('ICE', '#0369a1', '#ffffff', '#7dd3fc', 1.5, 0.68, -7.2, 0.94, -4.36);

      const propCage = new THREE.Mesh(boxGeo, matPole);
      propCage.scale.set(2.1, 1.6, 0.95);
      propCage.position.set(-10.8, 1.06, -4.9);
      propCage.userData.solid = { halfW: 1.1, halfD: 0.52 };
      parent.add(propCage);
      addShopSignBoard('PROPANE', '#f59e0b', '#0f172a', '#fef08a', 1.7, 0.5, -10.8, 1.45, -4.38);

      // Vending machines outside east front wall
      for (const [vx, vMat] of [[8.2, matBrickRed], [10.4, matStationBlue]] as const) {
        const vend = new THREE.Mesh(boxGeo, vMat);
        vend.scale.set(1.5, 2.25, 0.95);
        vend.position.set(vx, 1.38, -4.95);
        vend.userData.solid = { halfW: 0.8, halfD: 0.52 };
        parent.add(vend);
        const vGlass = new THREE.Mesh(boxGeo, matGlassLit);
        vGlass.scale.set(1.05, 1.35, 0.08);
        vGlass.position.set(vx, 1.56, -4.46);
        parent.add(vGlass);
      }

      // Air & water machine tucked on the far East edge (clear of East driveway z ∈ [6.3, 14.7]!)
      const airBox = new THREE.Mesh(boxGeo, matStationBlue);
      airBox.scale.set(0.85, 1.5, 0.68);
      airBox.position.set(21.4, 0.98, 2.2);
      airBox.userData.solid = { halfW: 0.48, halfD: 0.4 };
      parent.add(airBox);
      const airTop = new THREE.Mesh(boxGeo, matWallWhite);
      airTop.scale.set(0.95, 0.16, 0.78);
      airTop.position.set(21.4, 1.8, 2.2);
      parent.add(airTop);
      addShopSignBoard('AIR', '#1d4ed8', '#ffffff', '#93c5fd', 0.7, 0.45, 21.4, 1.62, 2.58);

      // Storefront customer car parked neatly outside the far-west corner + chilling shoppers
      if (h2 > 0.25) {
        const frontCar = buildTrafficMesh(
          assets,
          'sedan',
          parkedPalette[Math.floor(h0 * parkedPalette.length + 2) % parkedPalette.length],
          Math.floor(h2 * 18),
        ).group;
        frontCar.scale.setScalar(0.9);
        frontCar.position.set(-16.8, 0.255, -0.5);
        frontCar.rotation.y = Math.PI / 2;
        frontCar.userData.solid = { halfW: 2.3, halfD: 1.18 };
        parent.add(frontCar);
      }
      addStaticPerson(-5.0, -3.9, 0.3, 2, false, 0.255, 'wait');
      addStaticPerson(5.2, -3.9, -0.4, 5, false, 0.255, 'chat');
      for (let pg = 0; pg < 3; pg++) addCityPigeon(-14.5 + pg * 1.4, 19.6 + (pg % 2) * 0.8, pg * 1.5 + 0.5);

      // Precise hollow wall colliders so the player can walk straight inside Quick Mart!
      colliders.push(
        { minX: cx - 19.8, maxX: cx + 19.8, minZ: cz - 24.4, maxZ: cz - 23.6 }, // North wall
        { minX: cx - 19.9, maxX: cx - 19.1, minZ: cz - 24.3, maxZ: cz - 5.5 }, // West wall
        { minX: cx + 19.1, maxX: cx + 19.9, minZ: cz - 24.3, maxZ: cz - 5.5 }, // East wall
        { minX: cx - 19.8, maxX: cx - doorHalfW, minZ: cz - 6.15, maxZ: cz - 5.45 }, // Front-left wall
        { minX: cx + doorHalfW, maxX: cx + 19.8, minZ: cz - 6.15, maxZ: cz - 5.45 }, // Front-right wall
      );
    } else if (archetype === 4) {
      const shops = pickPlazaShops(881);
      shops.forEach((s, si) => {
        const extraFloors = Math.min(
          4,
          (blockHash(gx * 3 + si, gz * 5 + si, 701) > 0.45 ? 1 : 0) +
            heightBonus +
            (blockHash(gx + si * 7, gz + si * 3, 733) > 0.6 ? 1 : 0),
        );
        const bH = s.h + extraFloors * 3.6;
        // SUNRISE BAKERY and BEAN & BREW CAFE get walk-in interiors
        const hollowKind: ShopKind | null =
          s.name === 'SUNRISE\nBAKERY'
            ? 'bakery'
            : s.name === 'BEAN &\nBREW CAFE'
              ? 'cafe'
              : s.name === 'PIXEL\nARCADE'
                ? 'arcade'
                : s.name === 'ACE\nHARDWARE'
                  ? 'hardware'
                  : s.name === 'FRESH\nMARKET'
                    ? 'market'
                    : s.name === 'CHAPTER\nBOOKS'
                      ? 'books'
                      : s.name === 'CLASSIC\nBARBER'
                        ? 'barber'
                        : s.name === 'VINYL &\nMUSIC'
                          ? 'vinyl'
                          : null;
        const shopWorld: ShopWorld = {
          parent,
          colliders,
          cx,
          cz,
          sharedMats: ctx.sharedMats,
          boxGeo,
          cylGeo,
          sphereGeo,
          matPole,
          matWood,
          matStone,
          matWallWhite,
          matBrickBrown,
          matNeonGold,
        };
        let hollowInfo: HollowInfo | null = null;
        if (hollowKind) {
          hollowInfo = buildHollowShell(shopWorld, s as ShopSpec, bH, hollowKind);
        } else {
          const bldg = new THREE.Mesh(boxGeo, s.mat);
          bldg.scale.set(s.w, bH, s.d);
          bldg.position.set(s.x, bH / 2 + 0.15, s.z);
          parent.add(bldg);
          const baseTrim = new THREE.Mesh(boxGeo, matStone);
          baseTrim.scale.set(s.w + 0.25, 0.6, s.d + 0.25);
          baseTrim.position.set(s.x, 0.45, s.z);
          parent.add(baseTrim);
        }
        // Roof cornice
        const cornice = new THREE.Mesh(boxGeo, matRoofTrim);
        cornice.scale.set(s.w + 0.5, 0.5, s.d + 0.5);
        cornice.position.set(s.x, bH + 0.15, s.z);
        parent.add(cornice);
        const frontZ = s.facingSouth ? s.z + s.d / 2 + 0.13 : s.z - s.d / 2 - 0.13;
        // Main sign sits between the awning top and the window sill line (no overlap with windows)
        addShopSignBoard(s.name, s.signBg, s.signFg, s.signBorder, s.w * 0.62, 1.5, s.x, 4.42, frontZ);
        if (hollowInfo && hollowKind) {
          addHollowAwning(shopWorld, s as ShopSpec);
          const interiorGroup = buildShopInterior(shopWorld, hollowKind, s as ShopSpec, hollowInfo);
          parent.add(interiorGroup);
          const finishShopInterior = () => {
            if (ctx.deferredBuilds && !parent.parent) return;
            collectSolidColliders(interiorGroup, colliders);
            parent.remove(interiorGroup);
            batchChunkStaticMeshes(interiorGroup, new Set<THREE.Object3D>(), assets, ctx.sharedMats);
            interiorGroup.matrixAutoUpdate = true;
            parent.add(interiorGroup);
          };
          if (ctx.deferredBuilds) {
            ctx.deferredBuilds.push(finishShopInterior);
          } else {
            finishShopInterior();
          }
          // Browsing customers / staff inside (clear of door path, counters and tables)
          for (const spot of getShopNpcSpots(hollowKind, s as ShopSpec, hollowInfo)) {
            addStaticPerson(spot.x, spot.z, spot.rot, spot.style, false, 0.25, 'wait');
          }
        } else {
          addShopFrontDetails(s.x, s.z, s.w, s.d, s.facingSouth, s.awn1, s.awn2, s.items);
        }
        // Small hanging sign that sticks out so you can read the shop down the street
        const hangSide = si % 2 === 0 ? 1 : -1;
        const hangX = s.x + hangSide * (s.w / 2 - 1.0);
        const hangSignZ = frontZ + (s.facingSouth ? 1.15 : -1.15);
        const hangWallZ = s.facingSouth ? s.z + s.d / 2 : s.z - s.d / 2;
        const hangArmLen = Math.abs(hangSignZ - hangWallZ);
        // Hanging sign hangs below the upper windows so it does not cover them
        for (const barY of [4.2, 4.9]) {
          const hangArm = new THREE.Mesh(boxGeo, matPole);
          hangArm.scale.set(0.1, 0.08, hangArmLen);
          hangArm.position.set(hangX, barY, (hangWallZ + hangSignZ) / 2);
          parent.add(hangArm);
        }
        addShopSignBoard(
          s.name,
          s.signBg,
          s.signFg,
          s.signBorder,
          2.3,
          1.15,
          hangX,
          4.55,
          hangSignZ,
          Math.PI / 2,
        );
        // Framed lit and dark windows on upper floors and side walls
        addFacadeWindows(s.x, s.z, s.w, s.d, 6.3, bH, s.facingSouth, blockHash(gx + si, gz, 709));
        // A few shops get a sloped hip roof, the rest get rooftop clutter
        const roofPick = blockHash(gx + si * 5, gz + si * 7, 727);
        if (roofPick < 0.26) {
          const hip = new THREE.Mesh(new THREE.ConeGeometry(1, 1, 4), s.mat);
          hip.scale.set((s.w + 0.6) / Math.SQRT2, 2.4, (s.d + 0.6) / Math.SQRT2);
          hip.rotation.y = Math.PI / 4;
          hip.position.set(s.x, bH + 0.4 + 1.2, s.z);
          parent.add(hip);
        } else {
          addRooftop(s.x, s.z, bH + 0.4, s.w, s.d, blockHash(gx + si * 2, gz + si, 719));
        }
        // Faded painted ghost sign on the side wall of the first shop
        if (si === 0) {
          const ghostLabels = ['SODA\n5\u00a2', 'OLD MILL\nFLOUR', 'CITY\nPRINT CO', 'FRESH\nBREAD', 'PAINT\n& TOOLS'];
          const ghost = ghostLabels[Math.floor(blockHash(gx, gz, 739) * ghostLabels.length)];
          const sideDir = s.x < 0 ? 1 : -1;
          // Place the faded sign on the blank wall strip near the front corner, clear of the side windows
          const ghostFrontDir = s.facingSouth ? 1 : -1;
          addShopSignBoard(
            ghost,
            '#6b4f3a',
            '#e7d9c4',
            '#8a6a4f',
            2.4,
            1.6,
            s.x + sideDir * (s.w / 2 + 0.13),
            6.5 + heightBonus * 0.9,
            s.z + ghostFrontDir * (s.d / 2 - 1.4),
            sideDir > 0 ? Math.PI / 2 : -Math.PI / 2,
          );
          addStaticPerson(
            s.x + s.w * 0.28,
            frontZ + (s.facingSouth ? 1.3 : -1.3),
            s.facingSouth ? 0 : Math.PI,
            Math.floor(blockHash(gx, gz, 761) * 7),
          );
        }
        if (!hollowInfo) {
          colliders.push({
            minX: cx + s.x - s.w / 2 - 0.4,
            maxX: cx + s.x + s.w / 2 + 0.4,
            minZ: cz + s.z - s.d / 2 - 0.4,
            maxZ: cz + s.z + s.d / 2 + 0.4,
          });
        }
      });
      addPlazaShopProps(shops);
      // Paved courtyard promenade between north and south shop rows
      const shopPromenade = new THREE.Mesh(boxGeo, matSidewalk);
      shopPromenade.scale.set(41.12, 0.04, 10.7);
      shopPromenade.position.set(-0.5, 0.2, -0.25);
      parent.add(shopPromenade);
      addCityPlanter(-4.5, -0.4, 3.2, 2.0, h1, true, 0.85, 2, 0.18);
      addCityPlanter(4.5, -0.4, 3.2, 2.0, h2, false, 0.8, 0, 0.18);
      // Front parking bays split around a clear 9.4m center throat for full-lane 7.6m driveways
      const frontLot = new THREE.Mesh(boxGeo, matAsphalt);
      frontLot.scale.set(34, 0.1, 8.4);
      frontLot.position.set(0, 0.2, 21.2);
      parent.add(frontLot);
      addParkingLotCurbs(0, 21.2, 34, 8.4, 0.25);
      addParkingRows(-10.5, 11.6, [{ z: 19.9, facing: 1 }], h2, 0.55);
      addParkingRows(10.5, 11.6, [{ z: 19.9, facing: 1 }], h1, 0.55);
      // Side lot lamps beside the shop row (clear of the building footprints and the driveway approach)
      addStreetFurniture(parent, -23.4, 15.6, 0, false);
      addStreetFurniture(parent, 23.4, 15.6, 0, false);
    } else if (archetype === 5) {
      const shops = pickPlazaShops(883);
      shops.forEach((s, si) => {
        const extraFloors = Math.min(
          4,
          (blockHash(gx * 3 + si, gz * 5 + si, 701) > 0.45 ? 1 : 0) +
            heightBonus +
            (blockHash(gx + si * 7, gz + si * 3, 733) > 0.6 ? 1 : 0),
        );
        const bH = s.h + extraFloors * 3.6;
        // SUNRISE BAKERY and BEAN & BREW CAFE get walk-in interiors
        const hollowKind: ShopKind | null =
          s.name === 'SUNRISE\nBAKERY'
            ? 'bakery'
            : s.name === 'BEAN &\nBREW CAFE'
              ? 'cafe'
              : s.name === 'PIXEL\nARCADE'
                ? 'arcade'
                : s.name === 'ACE\nHARDWARE'
                  ? 'hardware'
                  : s.name === 'FRESH\nMARKET'
                    ? 'market'
                    : s.name === 'CHAPTER\nBOOKS'
                      ? 'books'
                      : s.name === 'CLASSIC\nBARBER'
                        ? 'barber'
                        : s.name === 'VINYL &\nMUSIC'
                          ? 'vinyl'
                          : null;
        const shopWorld: ShopWorld = {
          parent,
          colliders,
          cx,
          cz,
          sharedMats: ctx.sharedMats,
          boxGeo,
          cylGeo,
          sphereGeo,
          matPole,
          matWood,
          matStone,
          matWallWhite,
          matBrickBrown,
          matNeonGold,
        };
        let hollowInfo: HollowInfo | null = null;
        if (hollowKind) {
          hollowInfo = buildHollowShell(shopWorld, s as ShopSpec, bH, hollowKind);
        } else {
          const bldg = new THREE.Mesh(boxGeo, s.mat);
          bldg.scale.set(s.w, bH, s.d);
          bldg.position.set(s.x, bH / 2 + 0.15, s.z);
          parent.add(bldg);
          const baseTrim = new THREE.Mesh(boxGeo, matStone);
          baseTrim.scale.set(s.w + 0.25, 0.6, s.d + 0.25);
          baseTrim.position.set(s.x, 0.45, s.z);
          parent.add(baseTrim);
        }
        // Roof cornice
        const cornice = new THREE.Mesh(boxGeo, matRoofTrim);
        cornice.scale.set(s.w + 0.5, 0.5, s.d + 0.5);
        cornice.position.set(s.x, bH + 0.15, s.z);
        parent.add(cornice);
        const frontZ = s.facingSouth ? s.z + s.d / 2 + 0.13 : s.z - s.d / 2 - 0.13;
        // Main sign sits between the awning top and the window sill line (no overlap with windows)
        addShopSignBoard(s.name, s.signBg, s.signFg, s.signBorder, s.w * 0.62, 1.5, s.x, 4.42, frontZ);
        if (hollowInfo && hollowKind) {
          addHollowAwning(shopWorld, s as ShopSpec);
          const interiorGroup = buildShopInterior(shopWorld, hollowKind, s as ShopSpec, hollowInfo);
          parent.add(interiorGroup);
          const finishShopInterior = () => {
            if (ctx.deferredBuilds && !parent.parent) return;
            collectSolidColliders(interiorGroup, colliders);
            parent.remove(interiorGroup);
            batchChunkStaticMeshes(interiorGroup, new Set<THREE.Object3D>(), assets, ctx.sharedMats);
            interiorGroup.matrixAutoUpdate = true;
            parent.add(interiorGroup);
          };
          if (ctx.deferredBuilds) {
            ctx.deferredBuilds.push(finishShopInterior);
          } else {
            finishShopInterior();
          }
          // Browsing customers / staff inside (clear of door path, counters and tables)
          for (const spot of getShopNpcSpots(hollowKind, s as ShopSpec, hollowInfo)) {
            addStaticPerson(spot.x, spot.z, spot.rot, spot.style, false, 0.25, 'wait');
          }
        } else {
          addShopFrontDetails(s.x, s.z, s.w, s.d, s.facingSouth, s.awn1, s.awn2, s.items);
        }
        // Small hanging sign that sticks out so you can read the shop down the street
        const hangSide = si % 2 === 0 ? 1 : -1;
        const hangX = s.x + hangSide * (s.w / 2 - 1.0);
        const hangSignZ = frontZ + (s.facingSouth ? 1.15 : -1.15);
        const hangWallZ = s.facingSouth ? s.z + s.d / 2 : s.z - s.d / 2;
        const hangArmLen = Math.abs(hangSignZ - hangWallZ);
        // Hanging sign hangs below the upper windows so it does not cover them
        for (const barY of [4.2, 4.9]) {
          const hangArm = new THREE.Mesh(boxGeo, matPole);
          hangArm.scale.set(0.1, 0.08, hangArmLen);
          hangArm.position.set(hangX, barY, (hangWallZ + hangSignZ) / 2);
          parent.add(hangArm);
        }
        addShopSignBoard(
          s.name,
          s.signBg,
          s.signFg,
          s.signBorder,
          2.3,
          1.15,
          hangX,
          4.55,
          hangSignZ,
          Math.PI / 2,
        );
        // Framed lit and dark windows on upper floors and side walls
        addFacadeWindows(s.x, s.z, s.w, s.d, 6.3, bH, s.facingSouth, blockHash(gx + si, gz, 709));
        // A few shops get a sloped hip roof, the rest get rooftop clutter
        const roofPick = blockHash(gx + si * 5, gz + si * 7, 727);
        if (roofPick < 0.26) {
          const hip = new THREE.Mesh(new THREE.ConeGeometry(1, 1, 4), s.mat);
          hip.scale.set((s.w + 0.6) / Math.SQRT2, 2.4, (s.d + 0.6) / Math.SQRT2);
          hip.rotation.y = Math.PI / 4;
          hip.position.set(s.x, bH + 0.4 + 1.2, s.z);
          parent.add(hip);
        } else {
          addRooftop(s.x, s.z, bH + 0.4, s.w, s.d, blockHash(gx + si * 2, gz + si, 719));
        }
        // Faded painted ghost sign on the side wall of the first shop
        if (si === 0) {
          const ghostLabels = ['SODA\n5\u00a2', 'OLD MILL\nFLOUR', 'CITY\nPRINT CO', 'FRESH\nBREAD', 'PAINT\n& TOOLS'];
          const ghost = ghostLabels[Math.floor(blockHash(gx, gz, 739) * ghostLabels.length)];
          const sideDir = s.x < 0 ? 1 : -1;
          // Place the faded sign on the blank wall strip near the front corner, clear of the side windows
          const ghostFrontDir = s.facingSouth ? 1 : -1;
          addShopSignBoard(
            ghost,
            '#6b4f3a',
            '#e7d9c4',
            '#8a6a4f',
            2.4,
            1.6,
            s.x + sideDir * (s.w / 2 + 0.13),
            6.5 + heightBonus * 0.9,
            s.z + ghostFrontDir * (s.d / 2 - 1.4),
            sideDir > 0 ? Math.PI / 2 : -Math.PI / 2,
          );
          addStaticPerson(
            s.x + s.w * 0.28,
            frontZ + (s.facingSouth ? 1.3 : -1.3),
            s.facingSouth ? 0 : Math.PI,
            Math.floor(blockHash(gx, gz, 761) * 7),
          );
        }
        if (!hollowInfo) {
          colliders.push({
            minX: cx + s.x - s.w / 2 - 0.4,
            maxX: cx + s.x + s.w / 2 + 0.4,
            minZ: cz + s.z - s.d / 2 - 0.4,
            maxZ: cz + s.z + s.d / 2 + 0.4,
          });
        }
      });
      addPlazaShopProps(shops);
      // Paved courtyard promenade between north and south shop rows
      const shopPromenade2 = new THREE.Mesh(boxGeo, matSidewalk);
      shopPromenade2.scale.set(41.12, 0.04, 10.7);
      shopPromenade2.position.set(-0.5, 0.2, -0.25);
      parent.add(shopPromenade2);
      addCityPlanter(-4.5, -0.4, 3.2, 2.0, h2, true, 0.85, 4, 0.18);
      addCityPlanter(4.5, -0.4, 3.2, 2.0, h0, false, 0.8, 0, 0.18);
      // Front parking bays split around a clear 9.4m center throat for full-lane 7.6m driveways
      const frontLot = new THREE.Mesh(boxGeo, matAsphalt);
      frontLot.scale.set(34, 0.1, 8.4);
      frontLot.position.set(0, 0.2, 21.2);
      parent.add(frontLot);
      addParkingLotCurbs(0, 21.2, 34, 8.4, 0.25);
      addParkingRows(-10.5, 11.6, [{ z: 19.9, facing: 1 }], h2, 0.55);
      addParkingRows(10.5, 11.6, [{ z: 19.9, facing: 1 }], h1, 0.55);
      // Side lot lamps beside the shop row (clear of the building footprints and the driveway approach)
      addStreetFurniture(parent, -23.4, 15.6, 0, false);
      addStreetFurniture(parent, 23.4, 15.6, 0, false);
    } else {
      // Archetype 6: public parking plaza with a corner cafe kiosk & central landscaped island
      const lotPad = new THREE.Mesh(boxGeo, matAsphalt);
      lotPad.scale.set(44, 0.1, 36);
      lotPad.position.set(0, 0.2, 3);
      parent.add(lotPad);
      addParkingLotCurbs(0, 3, 44, 36, 0.25);
      for (const bz2 of [-15, 21]) {
        const edge = new THREE.Mesh(boxGeo, matWhiteLine);
        edge.scale.set(43, 0.03, 0.18);
        edge.position.set(0, 0.268, bz2);
        parent.add(edge);
      }
      // Split into west/east bays around a 10.7m N-S aisle and 9.6m E-W aisle for full-lane entrances
      addParkingRows(-12.6, 14.5, [{ z: -9.6, facing: -1 }, { z: -4.2, facing: 1 }, { z: 10.6, facing: -1 }], h1, 0.52);
      addParkingRows(12.6, 14.5, [{ z: -9.6, facing: -1 }, { z: -4.2, facing: 1 }, { z: 10.6, facing: -1 }], h2, 0.52);
      // Symmetrical landscaped divider islands framing the 8.2m south entrance throat
      addCityPlanter(-11.2, 16.5, 9.8, 2.2, h1, true, 0.88, 3, 0.25);
      addCityPlanter(11.2, 16.5, 9.8, 2.2, h2, true, 0.88, 5, 0.25);
      // Cafe kiosk at the north edge of the lot
      const kiosk = new THREE.Mesh(boxGeo, matBrickRed);
      kiosk.scale.set(11, 4.6, 7);
      kiosk.position.set(-11, 2.45, -21.5);
      parent.add(kiosk);
      const kioskTrim = new THREE.Mesh(boxGeo, matRoofTrim);
      kioskTrim.scale.set(11.6, 0.5, 7.6);
      kioskTrim.position.set(-11, 4.95, -21.5);
      parent.add(kioskTrim);
      addShopSignBoard('PARK & GO\nCAFE', '#78350f', '#fef3c7', '#f59e0b', 6.8, 1.7, -11, 3.9, -17.9);
      addShopFrontDetails(-11, -21.5, 11, 7, true, 1483594, 16777215, [16498468, 16007006, 2278750, 16436245]);
      addRooftop(-11, -21.5, 4.95, 11, 7, 0.55);
      colliders.push({ minX: cx - 17, maxX: cx - 5, minZ: cz - 25.5, maxZ: cz - 17.6 });
      // Blue P parking sign and pay station aligned cleanly off the drive lanes
      const pPole = new THREE.Mesh(cylGeo, matPole);
      pPole.scale.set(0.22, 5.2, 0.22);
      pPole.position.set(17.2, 2.75, 22.2);
      pPole.userData.solid = { halfW: 0.34, halfD: 0.34, walkThru: true };
      parent.add(pPole);
      addShopSignBoard('P', '#1d4ed8', '#ffffff', '#93c5fd', 1.9, 1.9, 17.2, 5.6, 22.2);
      const payStation = new THREE.Mesh(boxGeo, matStone);
      payStation.scale.set(0.9, 1.4, 0.6);
      payStation.position.set(17.2, 0.9, 16.5);
      payStation.userData.solid = { halfW: 0.5, halfD: 0.35 };
      parent.add(payStation);
      for (const [tx2, tz2, sc2, va2] of [
        [21, -20, 1.0, 5],
        [22, 22, 0.95, 6],
        [-22, 22, 1.0, 2],
        [8.0, -21, 0.92, 1],
      ] as const) {
        addCityPlanter(tx2, tz2, 2.4, 2.4, h0 + va2 * 0.1, true, sc2, va2, 0.18);
      }
      addParkBench(parent, -23.2, 11.2, Math.PI / 2, true, 0.4);
      addStreetFurniture(parent, 23.2, 13.5, Math.PI / 2, false, true);
      addStreetFurniture(parent, -23.2, 13.5, -Math.PI / 2, false, true);
      addStreetFurniture(parent, -5.6, 22.4, 0, false, true);
      addStreetFurniture(parent, 5.6, 22.4, 0, false, true);
      addStaticPerson(-8.2, -17.2, 0, 1);
      addStaticPerson(17.3, 17.6, Math.PI, 5);
      for (let pg = 0; pg < 4; pg++) addCityPigeon(-14 + pg * 1.7, -16.4 + (pg % 2) * 1.1, pg * 1.9 + 0.3);
    }

    // Back-alley dumpsters only on non-station building blocks (keeps Quick Mart back cooler wall clean)
    if (archetype >= 1 && archetype <= 5 && archetype !== 3) {
      addAlleyProps(21.4, -20.8, 0.12);
    }

    const occupiedSouth: number[] = [];
    const occupiedNorth: number[] = [];
    const folkBase = Math.floor(blockHash(gx, gz, 771) * 7);

    // Bus shelter only on an active South road, strictly clear of driveways
    if (cityRoads.S) {
      for (const shX of [-6, -12, 14]) {
        if (isClearOfDriveways('S', shX, 2.4)) {
          const shelter = new THREE.Group();
          shelter.position.set(shX, 0.12, LOT_HALF + 1.25);
          shelter.userData.solid = { halfW: 2.1, halfD: 0.9, walkThru: true };
          const shRoof = new THREE.Mesh(boxGeo, matNeonCyan);
          shRoof.scale.set(4.2, 0.22, 1.8);
          shRoof.position.set(0, 2.6, 0);
          shelter.add(shRoof);
          const shBack = new THREE.Mesh(boxGeo, matGlassLit);
          shBack.scale.set(4, 2.5, 0.14);
          shBack.position.set(0, 1.25, -0.75);
          shelter.add(shBack);
          for (const px of [-1.92, 1.92]) {
            for (const pz of [-0.75, 0.68]) {
              const post = new THREE.Mesh(cylGeo, matPole);
              post.scale.set(0.11, 2.6, 0.11);
              post.position.set(px, 1.3, pz);
              shelter.add(post);
            }
          }
          parent.add(shelter);
          occupiedSouth.push(shX, shX - 2.0, shX + 2.0);
          addStaticPerson(shX + 0.5, LOT_HALF + 1.35, 0, folkBase);
          addStaticPerson(shX - 1.5, LOT_HALF + 1.45, 0.4, (folkBase + 3) % 7);
          break;
        }
      }
      // Sidewalk bench placed only where clear of driveways and bus shelter
      for (const bX of [15.5, -15.5, 2.5, -2.5]) {
        if (
          isClearOfDriveways('S', bX, 1.3) &&
          occupiedSouth.every((ox) => Math.abs(bX - ox) > 2.4)
        ) {
          addParkBench(parent, bX, LOT_HALF + 1.35, 0, true, 0.35, 0.12);
          occupiedSouth.push(bX);
          break;
        }
      }
    }
    if (cityRoads.N) {
      for (const bX of [-12, 12, -4]) {
        if (isClearOfDriveways('N', bX, 1.3)) {
          addParkBench(parent, bX, -(LOT_HALF + 1.35), Math.PI, true, 0.65, 0.12);
          occupiedNorth.push(bX);
          addStaticPerson(bX - 1.6, -(LOT_HALF + 1.25), Math.PI, (folkBase + 5) % 7);
          break;
        }
      }
    }
    addSidewalkStreetscape(occupiedSouth, occupiedNorth);

    // Corner streetlamps & hydrants ONLY on valid straight corners (never on curves/cul-de-sacs/no-road edges)
    const swEdge = LOT_HALF + 1.0;
    if ((cityRoads.W || cityRoads.S) && isCornerClear(bottomNodeMask)) {
      addStreetFurniture(parent, -swEdge, swEdge, 0, cityRoads.S, true, cityRoads.S ? [1.8, 0] : [0, -1.8]);
    }
    if ((cityRoads.E || cityRoads.N) && isCornerClear(rightNodeMask)) {
      addStreetFurniture(parent, swEdge, -swEdge, Math.PI, false, true);
    }
    if ((cityRoads.E || cityRoads.S) && isCornerClear(bottomRightNodeMask)) {
      addStreetFurniture(parent, swEdge, swEdge, Math.PI / 2, cityRoads.S, true, cityRoads.S ? [-1.8, 0] : [0, -1.8]);
    }
    if ((cityRoads.W || cityRoads.N) && isCornerClear(topNodeMask)) {
      addStreetFurniture(parent, -swEdge, -swEdge, -Math.PI / 2, false, true);
    }

    // Driveways stay flat at padTop across the lot, then follow one smooth S-curve
    // across the sidewalk and curb gap down to the road edge (never onto the road).
    const addCityDriveway = (
      dir: 'N' | 'S' | 'E' | 'W',
      cross: number,
      padEdge: number,
      padTop: number,
      width = 6.4,
    ) => {
      const sign = dir === 'S' || dir === 'E' ? 1 : -1;
      const roadEdge = halfBlock - roadHalf; // 29.0
      const signedLotEdge = sign * LOT_HALF;
      const rampLen = roadEdge - LOT_HALF; // 3.2: lot edge to road edge
      const endTop = 0.045; // just above road surface 0.04
      const flatLen = Math.max(0, Math.abs(signedLotEdge - padEdge));
      const halfW = width / 2;
      // Local space: x runs from the lot edge (0) toward the road (+rampLen), y is up, z is sideways.
      const smoothTop = (s: number) => {
        if (s <= 0) return padTop;
        const t = Math.min(1, s / rampLen);
        const e = t * t * (3 - 2 * t);
        return padTop + (endTop - padTop) * e;
      };
      const place = (mesh: THREE.Mesh) => {
        if (dir === 'E') mesh.position.set(LOT_HALF, 0, cross);
        else if (dir === 'W') {
          mesh.rotation.y = Math.PI;
          mesh.position.set(-LOT_HALF, 0, cross);
        } else if (dir === 'S') {
          mesh.rotation.y = -Math.PI / 2;
          mesh.position.set(cross, 0, LOT_HALF);
        } else {
          mesh.rotation.y = Math.PI / 2;
          mesh.position.set(cross, 0, -LOT_HALF);
        }
        parent.add(mesh);
      };
      const addGeo = (positions: number[], mat: THREE.Material) => {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geo.computeVertexNormals();
        place(new THREE.Mesh(geo, mat));
      };

      // 1. Flat approach strip across urbanLot from parking pad edge to the lot edge (no overlap onto pad)
      if (flatLen > 0.1) {
        const midR = (padEdge + signedLotEdge) / 2;
        const approach = new THREE.Mesh(boxGeo, matAsphalt);
        const isZ = dir === 'N' || dir === 'S';
        approach.scale.set(isZ ? width : flatLen, 0.07, isZ ? flatLen : width);
        approach.position.set(isZ ? cross : midR, padTop - 0.035, isZ ? midR : cross);
        parent.add(approach);
      }

      // 2. One smooth driveway surface from the lot edge down to the road edge.
      // The sidewalk and curb are cut at the gap, so the ramp is one clean curve with no kinks.
      {
        const segs = 24;
        const bottomY = 0;
        const pos: number[] = [];
        const tri = (
          ax: number, ay: number, az: number,
          bx: number, by: number, bz: number,
          cx: number, cy: number, cz: number,
        ) => pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
        for (let i = 0; i < segs; i++) {
          const xa = (rampLen * i) / segs;
          const xb = (rampLen * (i + 1)) / segs;
          const ya = smoothTop(xa);
          const yb = smoothTop(xb);
          // Top surface (normal up)
          tri(xa, ya, -halfW, xa, ya, halfW, xb, yb, halfW);
          tri(xa, ya, -halfW, xb, yb, halfW, xb, yb, -halfW);
          // Side face at +z
          tri(xa, ya, halfW, xa, bottomY, halfW, xb, bottomY, halfW);
          tri(xa, ya, halfW, xb, bottomY, halfW, xb, yb, halfW);
          // Side face at -z
          tri(xa, ya, -halfW, xb, bottomY, -halfW, xa, bottomY, -halfW);
          tri(xa, ya, -halfW, xb, yb, -halfW, xb, bottomY, -halfW);
        }
        // End faces (lot edge and road edge)
        const yStart = smoothTop(0);
        tri(0, yStart, -halfW, 0, bottomY, halfW, 0, yStart, halfW);
        tri(0, yStart, -halfW, 0, bottomY, -halfW, 0, bottomY, halfW);
        tri(rampLen, endTop, -halfW, rampLen, endTop, halfW, rampLen, bottomY, halfW);
        tri(rampLen, endTop, -halfW, rampLen, bottomY, halfW, rampLen, bottomY, -halfW);
        addGeo(pos, matAsphalt);
      }

      // 3. White edge lines follow the flat strip and the curve, slightly above the surface.
      {
        const sStart = -flatLen + 0.04;
        const sEnd = rampLen - 0.08;
        const stripW = 0.16;
        const lineY = 0.014;
        const segs = 16;
        const pos: number[] = [];
        const tri = (
          ax: number, ay: number, az: number,
          bx: number, by: number, bz: number,
          cx: number, cy: number, cz: number,
        ) => pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
        for (const lside of [-1, 1]) {
          const zC = lside * (halfW - 0.32);
          const z0 = zC - stripW / 2;
          const z1 = zC + stripW / 2;
          for (let i = 0; i < segs; i++) {
            const xa = sStart + ((sEnd - sStart) * i) / segs;
            const xb = sStart + ((sEnd - sStart) * (i + 1)) / segs;
            const ya = smoothTop(xa) + lineY;
            const yb = smoothTop(xb) + lineY;
            tri(xa, ya, z0, xa, ya, z1, xb, yb, z1);
            tri(xa, ya, z0, xb, yb, z1, xb, yb, z0);
          }
        }
        addGeo(pos, matWhiteLine);
      }
    };

    for (const d of activeDriveways) {
      addCityDriveway(d.dir, d.cross, d.padEdge, d.padTop, d.width);
    }

    // Traffic signals stand only at real 3-way/4-way intersections with per-road mast arms and pedestrian Walk/Don't Walk signals
    for (const { sx: csx, sz: csz, hasNsArm, hasEwArm, hasPedNs, hasPedEw, nodeGx, nodeGz } of signalCorners) {
      const spX = csx * (swEdge - 0.5);
      const spZ = csz * (swEdge - 0.5);
      const armY = 6.85;
      const baseCollar = new THREE.Mesh(cylGeo, matCurb);
      baseCollar.scale.set(0.34, 0.24, 0.34);
      baseCollar.position.set(spX, 0.24, spZ);
      parent.add(baseCollar);
      const sigPole = new THREE.Mesh(cylGeo, matPole);
      sigPole.scale.set(0.18, 7.35, 0.18);
      sigPole.position.set(spX, 3.68, spZ);
      sigPole.userData.solid = { halfW: 0.34, halfD: 0.34, walkThru: true };
      parent.add(sigPole);

      let nsRed: THREE.Mesh | null = null;
      let nsAmber: THREE.Mesh | null = null;
      let nsGreen: THREE.Mesh | null = null;
      let ewRed: THREE.Mesh | null = null;
      let ewAmber: THREE.Mesh | null = null;
      let ewGreen: THREE.Mesh | null = null;
      let pedNsWalk: THREE.Mesh | null = null;
      let pedNsStop: THREE.Mesh | null = null;
      let pedEwWalk: THREE.Mesh | null = null;
      let pedEwStop: THREE.Mesh | null = null;

      const headY = 6.0;
      if (hasNsArm) {
        // Mast arm reaches out over the N/S traffic lane
        const sigArmX = new THREE.Mesh(boxGeo, matPole);
        sigArmX.scale.set(5.4, 0.16, 0.16);
        sigArmX.position.set(spX + csx * 2.7, armY, spZ);
        parent.add(sigArmX);
        const strutX = new THREE.Mesh(cylGeo, matPole);
        strutX.scale.set(0.07, 2.2, 0.07);
        strutX.rotation.z = -csx * (Math.PI / 4);
        strutX.position.set(spX + csx * 0.78, armY - 0.78, spZ);
        parent.add(strutX);
        const nsHeadX = spX + csx * 4.25;
        const backNs = new THREE.Mesh(boxGeo, polBlack);
        backNs.scale.set(0.76, 1.98, 0.08);
        backNs.position.set(nsHeadX, headY, spZ);
        parent.add(backNs);
        const sigBoxNs = new THREE.Mesh(boxGeo, polBlack);
        sigBoxNs.scale.set(0.5, 1.72, 0.36);
        sigBoxNs.position.set(nsHeadX, headY, spZ);
        parent.add(sigBoxNs);
        nsRed = new THREE.Mesh(boxGeo, matSignalRedOff);
        nsRed.scale.set(0.3, 0.3, 0.42);
        nsRed.position.set(nsHeadX, headY + 0.54, spZ);
        parent.add(nsRed);
        nsAmber = new THREE.Mesh(boxGeo, matSignalAmberOff);
        nsAmber.scale.set(0.3, 0.3, 0.42);
        nsAmber.position.set(nsHeadX, headY, spZ);
        parent.add(nsAmber);
        nsGreen = new THREE.Mesh(boxGeo, matSignalGreenOn);
        nsGreen.scale.set(0.3, 0.3, 0.42);
        nsGreen.position.set(nsHeadX, headY - 0.54, spZ);
        parent.add(nsGreen);
      }

      if (hasEwArm) {
        // Mast arm reaches out over the E/W traffic lane
        const sigArmZ = new THREE.Mesh(boxGeo, matPole);
        sigArmZ.scale.set(0.16, 0.16, 5.4);
        sigArmZ.position.set(spX, armY, spZ + csz * 2.7);
        parent.add(sigArmZ);
        const strutZ = new THREE.Mesh(cylGeo, matPole);
        strutZ.scale.set(0.07, 2.2, 0.07);
        strutZ.rotation.x = csz * (Math.PI / 4);
        strutZ.position.set(spX, armY - 0.78, spZ + csz * 0.78);
        parent.add(strutZ);
        const ewHeadZ = spZ + csz * 4.25;
        const backEw = new THREE.Mesh(boxGeo, polBlack);
        backEw.scale.set(0.08, 1.98, 0.76);
        backEw.position.set(spX, headY, ewHeadZ);
        parent.add(backEw);
        const sigBoxEw = new THREE.Mesh(boxGeo, polBlack);
        sigBoxEw.scale.set(0.36, 1.72, 0.5);
        sigBoxEw.position.set(spX, headY, ewHeadZ);
        parent.add(sigBoxEw);
        ewRed = new THREE.Mesh(boxGeo, matSignalRedOn);
        ewRed.scale.set(0.42, 0.3, 0.3);
        ewRed.position.set(spX, headY + 0.54, ewHeadZ);
        parent.add(ewRed);
        ewAmber = new THREE.Mesh(boxGeo, matSignalAmberOff);
        ewAmber.scale.set(0.42, 0.3, 0.3);
        ewAmber.position.set(spX, headY, ewHeadZ);
        parent.add(ewAmber);
        ewGreen = new THREE.Mesh(boxGeo, matSignalGreenOff);
        ewGreen.scale.set(0.42, 0.3, 0.3);
        ewGreen.position.set(spX, headY - 0.54, ewHeadZ);
        parent.add(ewGreen);
      }

      // Eye-level double-sided pedestrian Walk / Don't Walk signal heads and push-button box
      const pedHeadY = 2.75;
      if (hasPedNs) {
        const bracketZ = new THREE.Mesh(boxGeo, matPole);
        bracketZ.scale.set(0.42, 0.1, 0.1);
        bracketZ.position.set(spX - csx * 0.34, pedHeadY, spZ);
        parent.add(bracketZ);
        const pedBoxNs = new THREE.Mesh(boxGeo, polBlack);
        pedBoxNs.scale.set(0.46, 0.86, 0.34);
        pedBoxNs.position.set(spX - csx * 0.54, pedHeadY, spZ);
        parent.add(pedBoxNs);
        pedNsStop = new THREE.Mesh(boxGeo, matPedOff);
        pedNsStop.scale.set(0.34, 0.32, 0.38);
        pedNsStop.position.set(spX - csx * 0.54, pedHeadY + 0.2, spZ);
        parent.add(pedNsStop);
        pedNsWalk = new THREE.Mesh(boxGeo, matPedWalkOn);
        pedNsWalk.scale.set(0.34, 0.32, 0.38);
        pedNsWalk.position.set(spX - csx * 0.54, pedHeadY - 0.2, spZ);
        parent.add(pedNsWalk);
      }
      if (hasPedEw) {
        const bracketX = new THREE.Mesh(boxGeo, matPole);
        bracketX.scale.set(0.1, 0.1, 0.42);
        bracketX.position.set(spX, pedHeadY, spZ - csz * 0.34);
        parent.add(bracketX);
        const pedBoxEw = new THREE.Mesh(boxGeo, polBlack);
        pedBoxEw.scale.set(0.34, 0.86, 0.46);
        pedBoxEw.position.set(spX, pedHeadY, spZ - csz * 0.54);
        parent.add(pedBoxEw);
        pedEwStop = new THREE.Mesh(boxGeo, matPedDontWalkOn);
        pedEwStop.scale.set(0.38, 0.32, 0.34);
        pedEwStop.position.set(spX, pedHeadY + 0.2, spZ - csz * 0.54);
        parent.add(pedEwStop);
        pedEwWalk = new THREE.Mesh(boxGeo, matPedOff);
        pedEwWalk.scale.set(0.38, 0.32, 0.34);
        pedEwWalk.position.set(spX, pedHeadY - 0.2, spZ - csz * 0.54);
        parent.add(pedEwWalk);
      }
      if (hasPedNs || hasPedEw) {
        const pushBox = new THREE.Mesh(boxGeo, matSpeedLimit);
        pushBox.scale.set(0.16, 0.28, 0.16);
        pushBox.position.set(spX + csx * 0.18, 1.18, spZ + csz * 0.18);
        parent.add(pushBox);
        const pushBtn = new THREE.Mesh(cylGeo, matSignalAmberOff);
        pushBtn.scale.set(0.04, 0.04, 0.04);
        pushBtn.rotation.x = Math.PI / 2;
        pushBtn.position.set(spX + csx * 0.18, 1.14, spZ + csz * 0.27);
        parent.add(pushBtn);
      }

      if (nsRed || ewRed || pedNsWalk || pedEwWalk) {
        citySignalMeshes.push({
          nodeGx,
          nodeGz,
          nsRed,
          nsAmber,
          nsGreen,
          ewRed,
          ewAmber,
          ewGreen,
          pedNsWalk,
          pedNsStop,
          pedEwWalk,
          pedEwStop,
        });
      }
    }
  }

  // ---- Build Chunk ----
  const key = `${gx},${gz}`;
  const group = new THREE.Group();
  const cx = gx * BLOCK_SIZE;
  const cz = gz * BLOCK_SIZE;
  group.position.set(cx, 0, cz);
  const borderGz = getCityBorderGz(gx);
  const isSuburbBorder = biome === 'suburbs' && gz === borderGz + 1;
  const isCityBorder = biome === 'city' && gz === borderGz;
  const colliders: ColliderBox[] = [];
  const mask = getCellRoadMask(gx, gz);
  const halfBlock = BLOCK_SIZE / 2;
  const roadHalf = ROAD_WIDTH / 2;
  const straightLen = BLOCK_SIZE - ROAD_WIDTH - 3.6;

  const groundLotMat = matGrass;
  const baseGround = new THREE.Mesh(boxGeo, groundLotMat);
  baseGround.scale.set(BLOCK_SIZE, 0.16, BLOCK_SIZE);
  baseGround.position.set(0, -0.08, 0);
  group.add(baseGround);

  const addAsphaltSegment = (x: number, z: number, w: number, d: number) => {
    const road = new THREE.Mesh(boxGeo, matAsphalt);
    road.scale.set(w, 0.08, d);
    road.position.set(x, 0, z);
    group.add(road);
  };

  const swInner = roadHalf;
  const swOuter = roadHalf + SIDEWALK_WIDTH;
  const swMid = (swInner + swOuter) / 2;
  const rightNsActive = getEdgePresence(gx + 1, gz, 'ns');
  const bottomEwActive = getEdgePresence(gx, gz + 1, 'ew');
  const topNodeMask = mask;
  const rightNodeMask = getCellRoadMask(gx + 1, gz);
  const bottomNodeMask = getCellRoadMask(gx, gz + 1);
  const bottomRightNodeMask = getCellRoadMask(gx + 1, gz + 1);

  // City driveway/entrance positions, computed early so sidewalk curbs can be cut around them
  const cityDriveways: {
    dir: 'N' | 'S' | 'E' | 'W';
    cross: number;
    padEdge: number;
    padTop: number;
    width: number;
  }[] = [];
  if (biome === 'city') {
    const driveRoads = {
      N: mask.hasWestEdge,
      S: bottomEwActive,
      E: rightNsActive,
      W: mask.hasNorthEdge,
    };
    const driveArchetype = Math.floor(blockHash(gx, gz, 11) * 7);
    const candidates: readonly (readonly ['N' | 'S' | 'E' | 'W', number, number, number?, number?])[] =
      driveArchetype === 2
        ? [
            ['S', 8.5, 23.0, 0.25, 7.6],
            ['E', 19.2, 20.0, 0.25, 7.6],
            ['W', 19.2, -3.0, 0.25, 7.6],
          ]
        : driveArchetype === 3
          ? [
              ['S', 0, 22.8, 0.255, 8.6],
              ['E', 10.5, 22.8, 0.255, 8.4],
              ['W', 10.5, -22.8, 0.255, 8.4],
            ]
          : driveArchetype === 4 || driveArchetype === 5
            ? [
                ['S', 0, 25.4, 0.25, 7.6],
                ['E', 21.2, 17, 0.25, 7.6],
                ['W', 21.2, -17, 0.25, 7.6],
              ]
            : driveArchetype === 6
              ? [
                  ['S', 0, 21, 0.25, 8.2],
                  ['E', 3.2, 22, 0.25, 7.6],
                  ['W', 3.2, -22, 0.25, 7.6],
                  ['N', 0, -15, 0.25, 7.6],
                ]
              : [];
    for (const [dir, cross, padEdge, top, w] of candidates) {
      if (cityDriveways.length >= (driveArchetype === 3 ? 3 : 2)) break;
      if (!driveRoads[dir]) continue;
      cityDriveways.push({ dir, cross, padEdge, padTop: top ?? 0.25, width: w ?? 7.6 });
    }
  }
  const drivewayGapsFor = (dir: 'N' | 'S' | 'E' | 'W') =>
    cityDriveways
      .filter((d) => d.dir === dir)
      .map((d) => [d.cross - d.width / 2, d.cross + d.width / 2] as [number, number]);

  const addSidewalkWithCurb = (
    swX: number,
    swZ: number,
    swW: number,
    swD: number,
    curbX: number,
    curbZ: number,
    curbW: number,
    curbD: number,
    curbGaps?: readonly [number, number][],
  ) => {
    const curbThick = 0.24;
    let adjSwX = swX;
    let adjSwZ = swZ;
    let adjSwW = swW;
    let adjSwD = swD;
    let adjCurbX = curbX;
    let adjCurbZ = curbZ;
    let adjCurbW = curbW;
    let adjCurbD = curbD;
    // Shrink the sidewalk strictly behind its curb and nudge the curb slightly past the road face
    // so neither vertical face is coplanar with the curb or asphalt road.
    if (curbW < swW && curbW <= 0.3 && curbD > curbW) {
      const sign = curbX < swX ? -1 : 1;
      adjSwW = Math.max(0.1, swW - curbThick);
      adjSwX = swX - sign * (curbThick / 2);
      adjCurbW = curbW + 0.04;
      adjCurbX = curbX + sign * 0.02;
    } else if (curbD < swD && curbD <= 0.3 && curbW >= curbD) {
      const sign = curbZ < swZ ? -1 : 1;
      adjSwD = Math.max(0.1, swD - curbThick);
      adjSwZ = swZ - sign * (curbThick / 2);
      adjCurbD = curbD + 0.04;
      adjCurbZ = curbZ + sign * 0.02;
    }
    const alongX = adjCurbW >= adjCurbD;
    const emitSeg = (
      a: number,
      b: number,
      cross: number,
      acrossW: number,
      thick: number,
      centerY: number,
      mat: THREE.Material,
    ) => {
      if (b - a < 0.05) return;
      const seg = new THREE.Mesh(boxGeo, mat);
      const mid = (a + b) / 2;
      if (alongX) {
        seg.scale.set(b - a, thick, acrossW);
        seg.position.set(mid, centerY, cross);
      } else {
        seg.scale.set(acrossW, thick, b - a);
        seg.position.set(cross, centerY, mid);
      }
      group.add(seg);
    };
    const emitSpan = (
      spanMin: number,
      spanMax: number,
      cross: number,
      acrossW: number,
      thick: number,
      centerY: number,
      mat: THREE.Material,
    ) => {
      if (!curbGaps || curbGaps.length === 0) {
        emitSeg(spanMin, spanMax, cross, acrossW, thick, centerY, mat);
        return;
      }
      // Cut the piece around driveway gaps (sidewalk and curb both open there)
      const sortedGaps = [...curbGaps].sort((p, q) => p[0] - q[0]);
      let cursor = spanMin;
      for (const [g0, g1] of sortedGaps) {
        const a = Math.max(g0, spanMin);
        const b = Math.min(g1, spanMax);
        if (b <= cursor + 0.001) continue;
        if (a > cursor) emitSeg(cursor, Math.min(a, spanMax), cross, acrossW, thick, centerY, mat);
        cursor = Math.max(cursor, b);
        if (cursor >= spanMax) break;
      }
      if (cursor < spanMax) emitSeg(cursor, spanMax, cross, acrossW, thick, centerY, mat);
    };
    const swSpanMin = (alongX ? adjSwX : adjSwZ) - (alongX ? adjSwW : adjSwD) / 2;
    const swSpanMax = (alongX ? adjSwX : adjSwZ) + (alongX ? adjSwW : adjSwD) / 2;
    emitSpan(swSpanMin, swSpanMax, alongX ? adjSwZ : adjSwX, alongX ? adjSwD : adjSwW, 0.16, 0.04, matSidewalk);
    const curbSpanMin = (alongX ? adjCurbX : adjCurbZ) - (alongX ? adjCurbW : adjCurbD) / 2;
    const curbSpanMax = (alongX ? adjCurbX : adjCurbZ) + (alongX ? adjCurbW : adjCurbD) / 2;
    emitSpan(curbSpanMin, curbSpanMax, alongX ? adjCurbZ : adjCurbX, alongX ? adjCurbD : adjCurbW, 0.181, 0.0545, matCurb);
  };

  const createHorizontalArcGeo = (
    innerR: number,
    outerR: number,
    startAngle: number,
    endAngle: number,
    height: number,
    curveSegments: number,
  ) => {
    const shape = new THREE.Shape();
    if (innerR > 0.001) {
      shape.moveTo(Math.cos(startAngle) * outerR, Math.sin(startAngle) * outerR);
      shape.absarc(0, 0, outerR, startAngle, endAngle, false);
      shape.lineTo(Math.cos(endAngle) * innerR, Math.sin(endAngle) * innerR);
      shape.absarc(0, 0, innerR, endAngle, startAngle, true);
      shape.closePath();
    } else {
      shape.moveTo(0, 0);
      shape.lineTo(Math.cos(startAngle) * outerR, Math.sin(startAngle) * outerR);
      shape.absarc(0, 0, outerR, startAngle, endAngle, false);
      shape.closePath();
    }
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: height,
      bevelEnabled: false,
      curveSegments,
    });
    // Maps local (x, y, z in [0, height]) -> world (x, -z, y) so shape (x, y) lies on XZ and top sits at y = 0
    geo.rotateX(Math.PI / 2);
    return geo;
  };

  const getCulDeSacArmAngle = (nMask: typeof mask) => {
    if (nMask.nodeE) return 0;
    if (nMask.nodeS) return Math.PI / 2;
    if (nMask.nodeW) return Math.PI;
    return -Math.PI / 2;
  };

  const getCurveStartAngle = (signX: number, signZ: number) => {
    // Matches the outer quadrant where (wx - pivotX) * signX <= 0 and (wz - pivotZ) * signZ <= 0
    if (signX === 1 && signZ === 1) return Math.PI;
    if (signX === -1 && signZ === 1) return -Math.PI / 2;
    if (signX === 1 && signZ === -1) return Math.PI / 2;
    return 0;
  };

  const isNodePerpCurve = (nMask: typeof mask) =>
    nMask.armCount === 2 &&
    ((nMask.nodeN && nMask.nodeE) ||
      (nMask.nodeN && nMask.nodeW) ||
      (nMask.nodeS && nMask.nodeE) ||
      (nMask.nodeS && nMask.nodeW));

  const CURVE_CENTER_R = roadHalf + 4.5; // 11.5
  const CURVE_INNER_R = CURVE_CENTER_R - roadHalf; // 4.5
  const CURVE_OUTER_R = CURVE_CENTER_R + roadHalf; // 18.5

  const renderNodeSidewalkEnclosure = (nodeX: number, nodeZ: number, nMask: typeof mask) => {
    if (nMask.armCount === 0) return;
    if (nMask.armCount === 1) {
      const culOuterR = 12.2 + SIDEWALK_WIDTH;
      const armAngle = getCulDeSacArmAngle(nMask);
      const gapHalf = Math.asin(Math.min(0.95, roadHalf / 12.2));
      const arcStart = armAngle + gapHalf;
      const arcEnd = armAngle + Math.PI * 2 - gapHalf;
      const culSidewalk = new THREE.Mesh(
        createHorizontalArcGeo(12.2 + 0.24, culOuterR, arcStart, arcEnd, 0.16, 32),
        matSidewalk,
      );
      culSidewalk.position.set(nodeX, 0.12, nodeZ);
      group.add(culSidewalk);
      const culCurbRing = new THREE.Mesh(
        createHorizontalArcGeo(12.2 - 0.24, 12.2 + 0.04, arcStart, arcEnd, 0.181, 32),
        matCurb,
      );
      culCurbRing.position.set(nodeX, 0.145, nodeZ);
      group.add(culCurbRing);
      return;
    }

    if (isNodePerpCurve(nMask)) {
      const curveSignX = nMask.nodeE ? 1 : -1;
      const curveSignZ = nMask.nodeS ? 1 : -1;
      const curvePivotX = nodeX + curveSignX * CURVE_CENTER_R;
      const curvePivotZ = nodeZ + curveSignZ * CURVE_CENTER_R;
      const arcStart = getCurveStartAngle(curveSignX, curveSignZ);
      const arcEnd = arcStart + Math.PI / 2;

      // Use the same curb/sidewalk cross-section as straight sidewalks so the arc ends
      // meet the straight sidewalk and curb exactly at the tangent points:
      // curb covers roadEdge - 0.04 .. roadEdge + 0.24, sidewalk roadEdge + 0.24 .. + SIDEWALK_WIDTH.
      // Outer curved sidewalk & curb flush with the outer road edge (R = 18.5)
      const outerCurbIn = CURVE_OUTER_R - 0.04;
      const outerCurbOut = CURVE_OUTER_R + 0.24;
      const outerSidewalk = new THREE.Mesh(
        createHorizontalArcGeo(outerCurbOut, CURVE_OUTER_R + SIDEWALK_WIDTH, arcStart, arcEnd, 0.16, 28),
        matSidewalk,
      );
      outerSidewalk.position.set(curvePivotX, 0.12, curvePivotZ);
      group.add(outerSidewalk);
      const outerCurb = new THREE.Mesh(
        createHorizontalArcGeo(outerCurbIn, outerCurbOut, arcStart, arcEnd, 0.181, 28),
        matCurb,
      );
      outerCurb.position.set(curvePivotX, 0.145, curvePivotZ);
      group.add(outerCurb);

      // Inner curved sidewalk & curb flush with the inner road edge (R = 4.5)
      const innerSwStart = Math.max(0.4, CURVE_INNER_R - SIDEWALK_WIDTH);
      const innerCurbIn = CURVE_INNER_R - 0.24;
      const innerCurbOut = CURVE_INNER_R + 0.04;
      const innerSidewalk = new THREE.Mesh(
        createHorizontalArcGeo(innerSwStart, innerCurbIn, arcStart, arcEnd, 0.16, 24),
        matSidewalk,
      );
      innerSidewalk.position.set(curvePivotX, 0.12, curvePivotZ);
      group.add(innerSidewalk);
      const innerCurb = new THREE.Mesh(
        createHorizontalArcGeo(innerCurbIn, innerCurbOut, arcStart, arcEnd, 0.181, 24),
        matCurb,
      );
      innerCurb.position.set(curvePivotX, 0.145, curvePivotZ);
      group.add(innerCurb);
      // Raised lawn fill outside the outer curved sidewalk so the ground meets the sidewalk
      // at lot height with no sunken wedge or floating edge around the outside of the bend.
      const outerLawnFill = new THREE.Mesh(
        createHorizontalArcGeo(CURVE_OUTER_R + SIDEWALK_WIDTH, CURVE_OUTER_R + 13.5, arcStart, arcEnd, 0.175, 32),
        matGrass,
      );
      outerLawnFill.position.set(curvePivotX, 0.175, curvePivotZ);
      group.add(outerLawnFill);
      return;
    }

    const fullCapLen = ROAD_WIDTH + SIDEWALK_WIDTH * 2;
    const weTrimTop = !nMask.nodeN ? SIDEWALK_WIDTH : 0;
    const weTrimBot = !nMask.nodeS ? SIDEWALK_WIDTH : 0;
    const weCapLen = Math.max(0.5, fullCapLen - weTrimTop - weTrimBot);
    const weCapCenterZ = nodeZ + (weTrimTop - weTrimBot) / 2;

    if (!nMask.nodeN) {
      addSidewalkWithCurb(
        nodeX,
        nodeZ - swMid,
        fullCapLen,
        SIDEWALK_WIDTH,
        nodeX,
        nodeZ - swInner - 0.12,
        ROAD_WIDTH + 0.48,
        0.24,
      );
    }
    if (!nMask.nodeS) {
      addSidewalkWithCurb(
        nodeX,
        nodeZ + swMid,
        fullCapLen,
        SIDEWALK_WIDTH,
        nodeX,
        nodeZ + swInner + 0.12,
        ROAD_WIDTH + 0.48,
        0.24,
      );
    }
    const weCurbTrimTop = !nMask.nodeN ? 0.04 : 0;
    const weCurbTrimBot = !nMask.nodeS ? 0.04 : 0;
    const weCurbLen = Math.max(0.5, ROAD_WIDTH - weCurbTrimTop - weCurbTrimBot);
    const weCurbCenterZ = nodeZ + (weCurbTrimTop - weCurbTrimBot) / 2;
    if (!nMask.nodeW) {
      addSidewalkWithCurb(
        nodeX - swMid,
        weCapCenterZ,
        SIDEWALK_WIDTH,
        weCapLen,
        nodeX - swInner - 0.12,
        weCurbCenterZ,
        0.24,
        weCurbLen,
      );
    }
    if (!nMask.nodeE) {
      addSidewalkWithCurb(
        nodeX + swMid,
        weCapCenterZ,
        SIDEWALK_WIDTH,
        weCapLen,
        nodeX + swInner + 0.12,
        weCurbCenterZ,
        0.24,
        weCurbLen,
      );
    }
  };

  renderNodeSidewalkEnclosure(-halfBlock, -halfBlock, topNodeMask);

  if (mask.armCount > 0) {
    if (mask.armCount === 1) {
      const bulb = new THREE.Mesh(new THREE.CylinderGeometry(12.2, 12.2, 0.08, 32), matAsphalt);
      bulb.position.set(-halfBlock, 0, -halfBlock);
      group.add(bulb);
      const armAngle = getCulDeSacArmAngle(mask);
      const gapHalf = Math.asin(Math.min(0.95, roadHalf / 12.2));
      const culRing = new THREE.Mesh(
        createHorizontalArcGeo(11.6, 12.08, armAngle + gapHalf, armAngle + Math.PI * 2 - gapHalf, 0.015, 32),
        matWhiteLine,
      );
      culRing.position.set(-halfBlock, 0.062, -halfBlock);
      group.add(culRing);
      const culIsland = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.4, 0.16, 16), matSidewalk);
      culIsland.position.set(-halfBlock, 0.04, -halfBlock);
      group.add(culIsland);
      if (biome === 'city') {
        const islandTurf = new THREE.Mesh(new THREE.CylinderGeometry(3.55, 3.65, 0.06, 16), matGrass);
        islandTurf.position.set(-halfBlock, 0.14, -halfBlock);
        group.add(islandTurf);
        for (let ci = 0; ci < 5; ci++) {
          const ang = (ci / 5) * Math.PI * 2 + 0.4;
          const sh = new THREE.Mesh(sphereGeo, ci % 2 === 0 ? matFoliage1 : matFoliage2);
          sh.scale.set(0.95, 0.62, 0.95);
          sh.position.set(-halfBlock + Math.cos(ang) * 2.1, 0.32, -halfBlock + Math.sin(ang) * 2.1);
          group.add(sh);
        }
        // Landscaped collar framing the open non-road edges outside the cul-de-sac ring
        if (!mask.hasNorthEdge) {
          addTree(group, -halfBlock + 4.8, -halfBlock + 17.8, 0.9, Math.abs(gx) + 3);
        }
        if (!mask.hasWestEdge) {
          addTree(group, -halfBlock + 17.8, -halfBlock + 4.8, 0.9, Math.abs(gz) + 5);
        }
      }
      addTree(group, -halfBlock, -halfBlock, 0.9, Math.abs(gx + gz));
    } else if (isNodePerpCurve(mask)) {
      const curveSignX = mask.nodeE ? 1 : -1;
      const curveSignZ = mask.nodeS ? 1 : -1;
      const curvePivotX = -halfBlock + curveSignX * CURVE_CENTER_R;
      const curvePivotZ = -halfBlock + curveSignZ * CURVE_CENTER_R;
      const arcStart = getCurveStartAngle(curveSignX, curveSignZ);
      const arcEnd = arcStart + Math.PI / 2;
      // Hollow asphalt sweep matching the exact road width (4.5..18.5)
      const sweepPad = new THREE.Mesh(
        createHorizontalArcGeo(CURVE_INNER_R, CURVE_OUTER_R, arcStart, arcEnd, 0.08, 28),
        matAsphalt,
      );
      sweepPad.position.set(curvePivotX, 0.04, curvePivotZ);
      group.add(sweepPad);
      // Matching double yellow centerline ribbon arcs (same width 0.14 & ±0.22 offset as straight roads)
      for (const rOff of [-0.22, 0.22]) {
        const yArc = new THREE.Mesh(
          createHorizontalArcGeo(
            CURVE_CENTER_R + rOff - 0.07,
            CURVE_CENTER_R + rOff + 0.07,
            arcStart,
            arcEnd,
            0.02,
            28,
          ),
          matYellowLine,
        );
        yArc.position.set(curvePivotX, 0.062, curvePivotZ);
        group.add(yArc);
      }
    } else {
      addAsphaltSegment(-halfBlock, -halfBlock, ROAD_WIDTH, ROAD_WIDTH);
    }
  }

  const getLineTrim = (nMask: typeof mask) => {
    if (isNodePerpCurve(nMask)) return CURVE_CENTER_R;
    if (nMask.armCount === 1) return 12.2;
    if (nMask.armCount >= 3) return roadHalf + 2.8;
    return 0;
  };
  const getSidewalkTrim = (nMask: typeof mask) =>
    isNodePerpCurve(nMask) ? CURVE_CENTER_R : nMask.armCount > 0 ? swOuter : 0;

  if (mask.hasNorthEdge) {
    const nsSegZ0 = -halfBlock + (isNodePerpCurve(topNodeMask) ? CURVE_CENTER_R : roadHalf);
    const nsSegZ1 = halfBlock - (isNodePerpCurve(bottomNodeMask) ? CURVE_CENTER_R : roadHalf);
    if (nsSegZ1 > nsSegZ0 + 0.1) {
      addAsphaltSegment(-halfBlock, (nsSegZ0 + nsSegZ1) / 2, ROAD_WIDTH, nsSegZ1 - nsSegZ0);
    }
    const yZ0 = -halfBlock + getLineTrim(topNodeMask);
    const yZ1 = halfBlock - getLineTrim(bottomNodeMask);
    const lineLen = yZ1 - yZ0;
    if (lineLen > 0.5) {
      const lineCenterZ = (yZ0 + yZ1) / 2;
      for (const offset of [-0.22, 0.22]) {
        const yLineZ = new THREE.Mesh(boxGeo, matYellowLine);
        yLineZ.scale.set(0.14, 0.02, lineLen);
        yLineZ.position.set(-halfBlock + offset, 0.052, lineCenterZ);
        group.add(yLineZ);
      }
    }
  } else if (biome === 'suburbs') {
    const topClear = topNodeMask.armCount === 1 ? 15.4 : isNodePerpCurve(topNodeMask) ? CURVE_CENTER_R : topNodeMask.armCount >= 2 ? swOuter : 0;
    const botClear = bottomNodeMask.armCount === 1 ? 15.4 : isNodePerpCurve(bottomNodeMask) ? CURVE_CENTER_R : bottomNodeMask.armCount >= 2 ? swOuter : 0;
    const fillZ0 = -halfBlock + topClear;
    const fillZ1 = halfBlock - botClear;
    const fillLenZ = fillZ1 - fillZ0;
    if (fillLenZ > 0.4) {
      const greenFillZ = new THREE.Mesh(boxGeo, groundLotMat);
      greenFillZ.scale.set(ROAD_WIDTH + SIDEWALK_WIDTH * 2, 0.18, fillLenZ);
      greenFillZ.position.set(-halfBlock, 0.09, (fillZ0 + fillZ1) / 2);
      group.add(greenFillZ);
    }
  }

  if (mask.hasWestEdge) {
    const ewSegX0 = -halfBlock + (isNodePerpCurve(topNodeMask) ? CURVE_CENTER_R : roadHalf);
    const ewSegX1 = halfBlock - (isNodePerpCurve(rightNodeMask) ? CURVE_CENTER_R : roadHalf);
    if (ewSegX1 > ewSegX0 + 0.1) {
      addAsphaltSegment((ewSegX0 + ewSegX1) / 2, -halfBlock, ewSegX1 - ewSegX0, ROAD_WIDTH);
    }
    const yX0 = -halfBlock + getLineTrim(topNodeMask);
    const yX1 = halfBlock - getLineTrim(rightNodeMask);
    const lineLen = yX1 - yX0;
    if (lineLen > 0.5) {
      const lineCenterX = (yX0 + yX1) / 2;
      for (const offset of [-0.22, 0.22]) {
        const yLineX = new THREE.Mesh(boxGeo, matYellowLine);
        yLineX.scale.set(lineLen, 0.02, 0.14);
        yLineX.position.set(lineCenterX, 0.052, -halfBlock + offset);
        group.add(yLineX);
      }
    }
  } else if (biome === 'suburbs') {
    const leftClear =
      topNodeMask.armCount === 1
        ? 15.4
        : isNodePerpCurve(topNodeMask)
          ? CURVE_CENTER_R
          : topNodeMask.armCount >= 2 || !mask.hasNorthEdge
            ? swOuter
            : 0;
    const rightClear = rightNodeMask.armCount === 1 ? 15.4 : isNodePerpCurve(rightNodeMask) ? CURVE_CENTER_R : rightNodeMask.armCount >= 2 ? swOuter : 0;
    const fillX0 = -halfBlock + leftClear;
    const fillX1 = halfBlock - rightClear;
    const fillLenX = fillX1 - fillX0;
    if (fillLenX > 0.4) {
      const greenFillX = new THREE.Mesh(boxGeo, groundLotMat);
      greenFillX.scale.set(fillLenX, 0.18, ROAD_WIDTH + SIDEWALK_WIDTH * 2);
      greenFillX.position.set((fillX0 + fillX1) / 2, 0.09, -halfBlock);
      group.add(greenFillX);
    }
  }

  if (mask.hasNorthEdge) {
    const zStart = mask.hasWestEdge || topNodeMask.armCount > 0 ? -halfBlock + getSidewalkTrim(topNodeMask) : -halfBlock;
    const zEnd = bottomEwActive || bottomNodeMask.armCount > 0 ? halfBlock - getSidewalkTrim(bottomNodeMask) : halfBlock;
    const len = Math.max(0.5, zEnd - zStart);
    const midZ = (zStart + zEnd) / 2;
    addSidewalkWithCurb(-halfBlock + swMid, midZ, SIDEWALK_WIDTH, len, -halfBlock + swInner + 0.12, midZ, 0.24, len, drivewayGapsFor('W'));
  }
  if (rightNsActive) {
    const zStart = mask.hasWestEdge || rightNodeMask.armCount > 0 ? -halfBlock + getSidewalkTrim(rightNodeMask) : -halfBlock;
    const zEnd = bottomEwActive || bottomRightNodeMask.armCount > 0 ? halfBlock - getSidewalkTrim(bottomRightNodeMask) : halfBlock;
    const len = Math.max(0.5, zEnd - zStart);
    const midZ = (zStart + zEnd) / 2;
    addSidewalkWithCurb(halfBlock - swMid, midZ, SIDEWALK_WIDTH, len, halfBlock - swInner - 0.12, midZ, 0.24, len, drivewayGapsFor('E'));
  }
  if (mask.hasWestEdge) {
    const xStart = mask.hasNorthEdge || topNodeMask.armCount > 0 ? -halfBlock + getSidewalkTrim(topNodeMask) : -halfBlock;
    const xEnd = rightNsActive || rightNodeMask.armCount > 0 ? halfBlock - getSidewalkTrim(rightNodeMask) : halfBlock;
    const len = Math.max(0.5, xEnd - xStart);
    const midX = (xStart + xEnd) / 2;
    addSidewalkWithCurb(midX, -halfBlock + swMid, len, SIDEWALK_WIDTH, midX, -halfBlock + swInner + 0.12, len, 0.24, drivewayGapsFor('N'));
  }
  if (bottomEwActive) {
    const xStart = mask.hasNorthEdge || bottomNodeMask.armCount > 0 ? -halfBlock + getSidewalkTrim(bottomNodeMask) : -halfBlock;
    const xEnd = rightNsActive || bottomRightNodeMask.armCount > 0 ? halfBlock - getSidewalkTrim(bottomRightNodeMask) : halfBlock;
    const len = Math.max(0.5, xEnd - xStart);
    const midX = (xStart + xEnd) / 2;
    addSidewalkWithCurb(midX, halfBlock - swMid, len, SIDEWALK_WIDTH, midX, halfBlock - swInner - 0.12, len, 0.24, drivewayGapsFor('S'));
  }

  const cornerConfigs: readonly [boolean, boolean, typeof mask, number, number, number, number][] = [
    [mask.hasNorthEdge, mask.hasWestEdge, topNodeMask, -halfBlock + swMid, -halfBlock + swMid, -1, -1],
    [rightNsActive, mask.hasWestEdge, rightNodeMask, halfBlock - swMid, -halfBlock + swMid, 1, -1],
    [mask.hasNorthEdge, bottomEwActive, bottomNodeMask, -halfBlock + swMid, halfBlock - swMid, -1, 1],
    [rightNsActive, bottomEwActive, bottomRightNodeMask, halfBlock - swMid, halfBlock - swMid, 1, 1],
  ];
  for (const [nsAct, ewAct, cNodeMask, px, pz, sx, sz] of cornerConfigs) {
    const coveredByNodeCap =
      isNodePerpCurve(cNodeMask) ||
      (cNodeMask.armCount > 0 &&
        ((sx === -1 && !cNodeMask.nodeE) ||
          (sx === 1 && !cNodeMask.nodeW) ||
          (sz === -1 && !cNodeMask.nodeS) ||
          (sz === 1 && !cNodeMask.nodeN)));
    if ((nsAct || ewAct) && !coveredByNodeCap) {
      const pad = new THREE.Mesh(boxGeo, matSidewalk);
      const padW = SIDEWALK_WIDTH - (nsAct ? 0.24 : 0);
      const padD = SIDEWALK_WIDTH - (ewAct ? 0.24 : 0);
      const padX = px - (nsAct ? sx * 0.12 : 0);
      const padZ = pz - (ewAct ? sz * 0.12 : 0);
      pad.scale.set(padW, 0.16, padD);
      pad.position.set(padX, 0.04, padZ);
      group.add(pad);
      if (nsAct) {
        const cNs = new THREE.Mesh(boxGeo, matCurb);
        cNs.scale.set(0.28, 0.181, SIDEWALK_WIDTH + (ewAct ? 0.04 : 0));
        cNs.position.set(px + sx * (SIDEWALK_WIDTH / 2 - 0.10), 0.0545, pz + (ewAct ? sz * 0.02 : 0));
        group.add(cNs);
      }
      if (ewAct) {
        const cEw = new THREE.Mesh(boxGeo, matCurb);
        cEw.scale.set(SIDEWALK_WIDTH - (nsAct ? 0.24 : 0), 0.181, 0.28);
        cEw.position.set(px - (nsAct ? sx * 0.12 : 0), 0.0545, pz + sz * (SIDEWALK_WIDTH / 2 - 0.10));
        group.add(cEw);
      }
    }
  }

  const cwDist = roadHalf + 1.4;
  if (mask.armCount >= 3) {
    for (let s = -4.5; s <= 4.5; s += 1.5) {
      if (mask.nodeS) {
        const cw1 = new THREE.Mesh(boxGeo, matWhiteLine);
        cw1.scale.set(0.75, 0.02, 2.2);
        cw1.position.set(-halfBlock + s, 0.054, -halfBlock + cwDist);
        group.add(cw1);
      }
      if (mask.nodeN) {
        const cw2 = new THREE.Mesh(boxGeo, matWhiteLine);
        cw2.scale.set(0.75, 0.02, 2.2);
        cw2.position.set(-halfBlock + s, 0.054, -halfBlock - cwDist);
        group.add(cw2);
      }
      if (mask.nodeE) {
        const cw3 = new THREE.Mesh(boxGeo, matWhiteLine);
        cw3.scale.set(2.2, 0.02, 0.75);
        cw3.position.set(-halfBlock + cwDist, 0.054, -halfBlock + s);
        group.add(cw3);
      }
      if (mask.nodeW) {
        const cw4 = new THREE.Mesh(boxGeo, matWhiteLine);
        cw4.scale.set(2.2, 0.02, 0.75);
        cw4.position.set(-halfBlock - cwDist, 0.054, -halfBlock + s);
        group.add(cw4);
      }
    }
  }

  if (biome === 'city' && !isCityBorder && mask.armCount >= 3) {
    // Crisp white stop bars on the incoming right-hand lane just behind each crosswalk
    const stopDist = cwDist + 2.3;
    if (mask.nodeS) {
      const sb = new THREE.Mesh(boxGeo, matWhiteLine);
      sb.scale.set(5.4, 0.02, 0.65);
      sb.position.set(-halfBlock + 3.4, 0.056, -halfBlock + stopDist);
      group.add(sb);
    }
    if (mask.nodeN) {
      const sb = new THREE.Mesh(boxGeo, matWhiteLine);
      sb.scale.set(5.4, 0.02, 0.65);
      sb.position.set(-halfBlock - 3.4, 0.056, -halfBlock - stopDist);
      group.add(sb);
    }
    if (mask.nodeE) {
      const sb = new THREE.Mesh(boxGeo, matWhiteLine);
      sb.scale.set(0.65, 0.02, 5.4);
      sb.position.set(-halfBlock + stopDist, 0.056, -halfBlock - 3.4);
      group.add(sb);
    }
    if (mask.nodeW) {
      const sb = new THREE.Mesh(boxGeo, matWhiteLine);
      sb.scale.set(0.65, 0.02, 5.4);
      sb.position.set(-halfBlock - stopDist, 0.056, -halfBlock + 3.4);
      group.add(sb);
    }
  }

  if (biome === 'city' && !isCityBorder) {
    // City roads: directional lane arrows in each right-hand lane
    const laneArrow = (x: number, z: number, dirX: number, dirZ: number) => {
      const perpX = -dirZ;
      const perpZ = dirX;
      const shaft = new THREE.Mesh(boxGeo, matWhiteLine);
      shaft.scale.set(0.27, 0.02, 2.3);
      shaft.position.set(x - dirX * 0.05, 0.056, z - dirZ * 0.05);
      shaft.rotation.y = Math.atan2(dirX, dirZ);
      group.add(shaft);
      const tipX = x + dirX * 1.55;
      const tipZ = z + dirZ * 1.55;
      for (const side of [-1, 1]) {
        const head = new THREE.Mesh(boxGeo, matWhiteLine);
        head.scale.set(0.27, 0.02, 1.2);
        head.position.set(
          tipX - dirX * 0.38 + perpX * side * 0.35,
          0.064,
          tipZ - dirZ * 0.38 + perpZ * side * 0.35,
        );
        head.rotation.y = Math.atan2(
          -dirX * 0.74 + perpX * side * 0.67,
          -dirZ * 0.74 + perpZ * side * 0.67,
        );
        group.add(head);
      }
    };
    if (mask.hasNorthEdge) {
      laneArrow(-halfBlock + 3.4, -4, 0, -1);
    }
    if (rightNsActive) {
      laneArrow(halfBlock + 3.4, 5, 0, -1);
    }
    if (mask.hasWestEdge) {
      laneArrow(4, -halfBlock + 3.4, 1, 0);
    }
    if (bottomEwActive) {
      laneArrow(-5, halfBlock - 3.4, -1, 0);
    }
  }

  if (biome === 'suburbs') {
    const grassLot = makeLotMesh(LOT_HALF, getCurveLotCuts(gx, gz), matGrass);
    if (grassLot) {
      group.add(grassLot);
    } else {
      const lotBox = new THREE.Mesh(boxGeo, matGrass);
      lotBox.scale.set(LOT_HALF * 2, 0.18, LOT_HALF * 2);
      lotBox.position.set(0, 0.09, 0);
      group.add(lotBox);
    }

    const hasNorthRoad = mask.hasWestEdge;
    const hasSouthRoad = bottomEwActive;
    const hasWestRoad = mask.hasNorthEdge;
    const hasEastRoad = rightNsActive;

    const qLots = [
      hasSouthRoad
        ? { lx: -13.5, lz: 13.5, rot: 0, hasRoadAccess: true }
        : hasWestRoad
          ? { lx: -13.5, lz: 13.5, rot: -Math.PI / 2, hasRoadAccess: true }
          : { lx: -13.5, lz: 13.5, rot: 0, hasRoadAccess: false },
      hasSouthRoad
        ? { lx: 13.5, lz: 13.5, rot: 0, hasRoadAccess: true }
        : hasEastRoad
          ? { lx: 13.5, lz: 13.5, rot: Math.PI / 2, hasRoadAccess: true }
          : { lx: 13.5, lz: 13.5, rot: 0, hasRoadAccess: false },
      hasNorthRoad
        ? { lx: -13.5, lz: -13.5, rot: Math.PI, hasRoadAccess: true }
        : hasWestRoad
          ? { lx: -13.5, lz: -13.5, rot: -Math.PI / 2, hasRoadAccess: true }
          : { lx: -13.5, lz: -13.5, rot: Math.PI, hasRoadAccess: false },
      hasNorthRoad
        ? { lx: 13.5, lz: -13.5, rot: Math.PI, hasRoadAccess: true }
        : hasEastRoad
          ? { lx: 13.5, lz: -13.5, rot: Math.PI / 2, hasRoadAccess: true }
          : { lx: 13.5, lz: -13.5, rot: Math.PI, hasRoadAccess: false },
    ];

    qLots.forEach(({ lx, lz, rot, hasRoadAccess }, idx) => {
      const seed = blockHash(gx, gz, idx + 1);
      const houseVariant = Math.floor(blockHash(gx, gz, idx + 17) * 4) + idx;
      if (hasRoadAccess) {
        buildSuburbanHouse(group, colliders, cx + lx, cz + lz, lx, lz, rot, seed, houseVariant);
        const tx1 = lx + (lx < 0 ? -8.4 : 8.4);
        const tz1 = lz + (lz < 0 ? 5.2 : -5.2);
        if (Math.abs(tx1) < LOT_HALF - 2.2 && Math.abs(tz1) < LOT_HALF - 2.2) {
          addTree(group, tx1, tz1, 0.92 + seed * 0.35, idx + Math.abs(gx));
        }
        addGrassTuft(group, lx * 0.35, lz * 0.95);
        addGrassTuft(group, lx * 1.45, lz * 0.42);
      } else {
        fillSuburbanGreenSpace(group, colliders, cx, cz, lx, lz, seed, houseVariant);
      }
    });

    if (!mask.hasNorthEdge) {
      const corridorSeed = blockHash(gx, gz, 71);
      addSuburbanPond(group, -halfBlock, -11, 3.8, 4.2);
      addParkBench(group, -halfBlock + 5.6, -11, -Math.PI / 2);
      addSuburbanPlayground(group, -halfBlock, 10, corridorSeed);
      addBushCluster(group, -halfBlock - 5.5, 3, corridorSeed);
      addBushCluster(group, -halfBlock + 5.5, -2, 1 - corridorSeed);
      addTree(group, -halfBlock - 6, -19, 1.12, Math.abs(gx) + 1);
      addTree(group, -halfBlock + 6, 19, 1.08, Math.abs(gz) + 2);
      addTree(group, -halfBlock - 5.8, 19, 1.02, Math.abs(gx + gz));
      addGrassTuft(group, -halfBlock + 4.5, 2.5);
      addGrassTuft(group, -halfBlock - 4.2, -4.5);
    }

    if (!mask.hasWestEdge) {
      const corridorSeed = blockHash(gx, gz, 83);
      addTree(group, -15, -halfBlock - 5.2, 1.18, Math.abs(gx) + 2);
      addTree(group, -8, -halfBlock + 5, 1.06, Math.abs(gz) + 1);
      addTree(group, 4, -halfBlock - 4.8, 1.12, Math.abs(gx + gz) + 1);
      addTree(group, 15, -halfBlock + 4.8, 1.16, Math.abs(gx) + 3);
      addBushCluster(group, -11, -halfBlock + 4.2, corridorSeed);
      addBushCluster(group, 10, -halfBlock - 4.2, 1 - corridorSeed);
      addParkBench(group, 0, -halfBlock + 4.5, Math.PI);
      addFlowerBed(group, -2, -halfBlock - 2.5, 3.8, 1.3, corridorSeed);
      addGrassTuft(group, 18, -halfBlock + 1.5);
      addGrassTuft(group, -18, -halfBlock - 1.5);
    }

    addFlowerBed(group, 0, 0, 3.6, 3.6, blockHash(gx, gz, 51));
    addLawnStatue(group, 0, 0, Math.abs(gx + gz));
    addTree(group, -4.2, -3.8, 0.95, Math.abs(gx) + 1);
    addTree(group, 4.2, 3.8, 1.05, Math.abs(gz) + 2);
    addBushCluster(group, 4.2, -4.2, blockHash(gx, gz, 61));
    addGrassTuft(group, -3.5, 3.4);
    addGrassTuft(group, 3.5, -3.4);

    const swEdge = LOT_HALF + 0.9;
    if ((hasWestRoad || hasSouthRoad) && !isNodePerpCurve(bottomNodeMask) && bottomNodeMask.armCount !== 1) {
      addStreetFurniture(group, -swEdge, swEdge, 0, false);
    }
    if ((hasEastRoad || hasNorthRoad) && !isNodePerpCurve(rightNodeMask) && rightNodeMask.armCount !== 1) {
      addStreetFurniture(group, swEdge, -swEdge, Math.PI, false);
    }

    // Suburban landmarks: lemonade stand, little free library, leaf patches, street-name signs, utility poles & speed bumps
    const landmarkSeed = blockHash(gx, gz, 91);
    if (landmarkSeed < 0.34 && hasSouthRoad) {
      addLemonadeStand(group, -2.5, LOT_HALF - 1.3, 0);
    } else if (landmarkSeed > 0.66 && hasNorthRoad) {
      addLittleLibrary(group, 3.2, -LOT_HALF + 1.2, Math.PI);
    }
    if (blockHash(gx, gz, 97) > 0.45) {
      addLeafPatch(group, -swEdge + 2.8, swEdge - 2.6, landmarkSeed);
      addLeafPatch(group, swEdge - 3.1, -swEdge + 2.4, 1 - landmarkSeed);
    }
    const nsNames = ['MAPLE ST', 'OAK AVE', 'PINE LN', 'CEDAR RD', 'ELM WAY'];
    const ewNames = ['BIRCH DR', 'WILLOW CT', 'ASPEN ST', 'SPRUCE AVE', 'POPLAR LN'];
    if (mask.armCount >= 3) {
      addStreetNameSign(
        group,
        -LOT_HALF - 1.1,
        -LOT_HALF - 1.1,
        nsNames[Math.abs(gx) % nsNames.length],
        ewNames[Math.abs(gz) % ewNames.length],
      );
    }
    if (
      mask.hasNorthEdge &&
      Math.abs(gx) % 2 === 1 &&
      !isNodePerpCurve(topNodeMask) &&
      !isNodePerpCurve(bottomNodeMask) &&
      topNodeMask.armCount !== 1 &&
      bottomNodeMask.armCount !== 1
    ) {
      addUtilityPoleRun(group, -halfBlock + swOuter - 0.5, -LOT_HALF, LOT_HALF, true);
    }
    if (
      mask.hasWestEdge &&
      Math.abs(gz) % 2 === 1 &&
      !isNodePerpCurve(topNodeMask) &&
      !isNodePerpCurve(rightNodeMask) &&
      topNodeMask.armCount !== 1 &&
      rightNodeMask.armCount !== 1
    ) {
      addUtilityPoleRun(group, -halfBlock + swOuter - 0.5, -LOT_HALF, LOT_HALF, false);
    }
    if (mask.hasNorthEdge && Math.abs(gx) % 3 !== 0 && blockHash(gx, gz, 107) > 0.55) {
      addSpeedBump(group, -halfBlock, 0, true);
    }
    if (mask.hasWestEdge && Math.abs(gz) % 3 !== 0 && blockHash(gx, gz, 109) > 0.55) {
      addSpeedBump(group, 0, -halfBlock, false);
    }

    const stopInset = LOT_HALF + 1.15;
    const stopSetback = LOT_HALF - 0.8;
    if (mask.hasStopSigns) {
      if (mask.nodeS) addSuburbanSign(group, -stopInset, -stopSetback, 0, -1, 'stop');
      if (mask.nodeN) addSuburbanSign(group, stopInset, stopSetback, 0, 1, 'stop');
      if (mask.nodeE) addSuburbanSign(group, -stopSetback, stopInset, -1, 0, 'stop');
      if (mask.nodeW) addSuburbanSign(group, stopSetback, -stopInset, 1, 0, 'stop');
    }
    if (mask.hasNorthEdge && Math.abs(gz) % 2 === 0) {
      addSuburbanSign(group, -stopInset, 4.5, 0, -1, 'speed');
    }
    if (mask.hasWestEdge && Math.abs(gx) % 2 === 1) {
      addSuburbanSign(group, -4.5, stopInset, -1, 0, 'ped');
    }

    // Blended transition edge facing Small City
    if (isSuburbBorder) {
      const apron = new THREE.Mesh(boxGeo, matSidewalk);
      apron.scale.set(LOT_HALF * 2, 0.195, 4.2);
      apron.position.set(0, 0.0975, -LOT_HALF + 2.1);
      group.add(apron);
      for (const tx of [-18, -9, 9, 18]) {
        addTree(group, tx, -LOT_HALF + 2.2, 1.05, Math.abs(gx + tx));
      }
      if (mask.hasNorthEdge && Math.abs(gx) % 3 === 0) {
        const archZ = -halfBlock + 0.5;
        const archX = -halfBlock;
        const spanW = ROAD_WIDTH + 2.4;
        for (const side of [-1, 1]) {
          const pillar = new THREE.Mesh(cylGeo, matPole);
          pillar.scale.set(0.32, 7.8, 0.32);
          pillar.position.set(archX + side * (spanW / 2), 3.9, archZ);
          pillar.userData.solid = { halfW: 0.42, halfD: 0.42, walkThru: true };
          group.add(pillar);
        }
        const beam = new THREE.Mesh(boxGeo, matPole);
        beam.scale.set(spanW + 0.6, 0.32, 0.32);
        beam.position.set(archX, 7.6, archZ);
        group.add(beam);
        const gantryTex = createRectSignTexture(
          9.4,
          2.1,
          (c, cw, ch) => {
            c.fillStyle = '#065f46';
            c.fillRect(0, 0, cw, ch);
            c.strokeStyle = '#f8fafc';
            c.lineWidth = Math.max(6, Math.round(ch * 0.065));
            c.strokeRect(10, 10, cw - 20, ch - 20);
            c.fillStyle = '#f8fafc';
            c.font = `bold ${Math.round(ch * 0.36)}px sans-serif`;
            c.textAlign = 'center';
            c.textBaseline = 'middle';
            c.fillText(CITY_NAME.toUpperCase(), cw / 2, ch * 0.38);
            c.font = `bold ${Math.round(ch * 0.22)}px sans-serif`;
            c.fillStyle = '#fde68a';
            c.fillText('CITY LIMITS', cw / 2, ch * 0.72);
          },
          maxAnisotropy,
        );
        const gantryBackTex = createRectSignTexture(
          9.4,
          2.1,
          (c, cw, ch) => {
            c.fillStyle = '#065f46';
            c.fillRect(0, 0, cw, ch);
            c.strokeStyle = '#f8fafc';
            c.lineWidth = Math.max(6, Math.round(ch * 0.065));
            c.strokeRect(10, 10, cw - 20, ch - 20);
            c.fillStyle = '#f8fafc';
            c.font = `bold ${Math.round(ch * 0.36)}px sans-serif`;
            c.textAlign = 'center';
            c.textBaseline = 'middle';
            c.fillText('SUBURBS', cw / 2, ch * 0.38);
            c.font = `bold ${Math.round(ch * 0.22)}px sans-serif`;
            c.fillStyle = '#bae6fd';
            c.fillText(`LEAVING ${CITY_NAME.toUpperCase()}`, cw / 2, ch * 0.72);
          },
          maxAnisotropy,
        );
        const frontFace = new THREE.MeshStandardMaterial({
          map: gantryTex,
          emissive: 0x064e3b,
          emissiveIntensity: 0.25,
          roughness: 0.5,
        });
        const backFace = new THREE.MeshStandardMaterial({
          map: gantryBackTex,
          emissive: 0x064e3b,
          emissiveIntensity: 0.25,
          roughness: 0.5,
        });
        const gantrySign = new THREE.Mesh(signGantryGeo, [matSignBack, frontFace, backFace]);
        gantrySign.scale.set(9.4, 2.1, 0.26);
        gantrySign.position.set(archX, 8.89, archZ);
        group.add(gantrySign);
      }
    }
  } else {
    const citySignalCorners: {
      sx: 1 | -1;
      sz: 1 | -1;
      hasNsArm: boolean;
      hasEwArm: boolean;
      hasPedNs: boolean;
      hasPedEw: boolean;
      nodeGx: number;
      nodeGz: number;
    }[] = [];
    if (!isCityBorder) {
      const pushSignalCorner = (csx: 1 | -1, csz: 1 | -1) => {
        const ngx = csx === -1 ? gx : gx + 1;
        const ngz = csz === -1 ? gz : gz + 1;
        const nodeMask = getCellRoadMask(ngx, ngz);
        if (nodeMask.armCount < 3) return;
        const hasNsArm = nodeMask.nodeN || nodeMask.nodeS;
        const hasEwArm = nodeMask.nodeE || nodeMask.nodeW;
        // Pedestrian signals mount only where a crosswalk road leg meets this corner
        const hasPedNs = csx === -1 ? nodeMask.nodeE : nodeMask.nodeW;
        const hasPedEw = csz === -1 ? nodeMask.nodeS : nodeMask.nodeN;
        citySignalCorners.push({ sx: csx, sz: csz, hasNsArm, hasEwArm, hasPedNs, hasPedEw, nodeGx: ngx, nodeGz: ngz });
      };
      pushSignalCorner(-1, -1);
      pushSignalCorner(1, -1);
      pushSignalCorner(-1, 1);
      pushSignalCorner(1, 1);
    }
    buildSmallCityBlock(group, colliders, cx, cz, citySignalCorners);
    // Turn roadless seams between city blocks into continuous perimeter sidewalks bordered by landscaped parkways
    {
      const cornerGap = halfBlock - LOT_HALF; // 10.2
      const swCenter = LOT_HALF + SIDEWALK_WIDTH / 2; // 27.4 (matches road sidewalks)
      const lawnInner = LOT_HALF + SIDEWALK_WIDTH; // 29.0 (aligned with road curb line)
      const lawnDepth = halfBlock - lawnInner; // 7.0
      const lawnCenter = (lawnInner + halfBlock) / 2; // 32.5

      const buildCityGreenBelt = (
        alongX: boolean,
        side: 1 | -1,
        negNode: typeof mask,
        posNode: typeof mask,
      ) => {
        const swInset = (n: typeof mask) =>
          n.armCount === 1
            ? 12.5
            : isNodePerpCurve(n)
              ? swOuter
              : n.armCount >= 2
                ? swOuter
                : cornerGap;
        const lawnInset = (n: typeof mask) =>
          n.armCount === 1
            ? 15.4
            : isNodePerpCurve(n)
              ? CURVE_CENTER_R + 0.1
              : n.armCount >= 2
                ? swOuter
                : cornerGap;

        // 1. Continuous perimeter sidewalk flush in height (top 0.12), width (3.2m), and alignment (27.4)
        const swNeg = -halfBlock + swInset(negNode);
        const swPos = halfBlock - swInset(posNode);
        const swLen = swPos - swNeg;
        const swC = side * swCenter;
        if (swLen > 0.4) {
          const swMidPos = (swNeg + swPos) / 2;
          const beltSw = new THREE.Mesh(boxGeo, matSidewalk);
          beltSw.scale.set(alongX ? swLen : SIDEWALK_WIDTH, 0.16, alongX ? SIDEWALK_WIDTH : swLen);
          beltSw.position.set(alongX ? swMidPos : swC, 0.04, alongX ? swC : swMidPos);
          group.add(beltSw);

          // Low edge trim separating the concrete sidewalk from the grass parkway
          // (inset from the outer sidewalk edge and raised clear above the slab to avoid z-fighting)
          const borderEdge = side * (lawnInner - 0.10);
          const swBorder = new THREE.Mesh(boxGeo, matCurb);
          swBorder.scale.set(alongX ? swLen : 0.16, 0.18, alongX ? 0.16 : swLen);
          swBorder.position.set(alongX ? swMidPos : borderEdge, 0.045, alongX ? borderEdge : swMidPos);
          group.add(swBorder);

          // Matching expansion joints along the sidewalk
          const hasCrossPath = swLen >= 16;
          for (let s = swNeg + 2.2; s <= swPos - 2.2; s += 4.4) {
            if (hasCrossPath && Math.abs(s - swMidPos) < 1.5) continue;
            const joint = new THREE.Mesh(boxGeo, matCurb);
            joint.scale.set(alongX ? 0.06 : SIDEWALK_WIDTH - 0.36, 0.014, alongX ? SIDEWALK_WIDTH - 0.36 : 0.06);
            joint.position.set(alongX ? s : swC - side * 0.08, 0.123, alongX ? swC - side * 0.08 : s);
            group.add(joint);
          }
        }

        // 2. Landscaped lawn strip strictly outside the sidewalk (29.0..36.0) and beneath concrete (top 0.075)
        const eNeg = -halfBlock + lawnInset(negNode);
        const ePos = halfBlock - lawnInset(posNode);
        const length = ePos - eNeg;
        if (length < 2.4) return;
        const mid = (eNeg + ePos) / 2;
        const lawnC = side * lawnCenter;
        const seedBase = Math.abs(gx * 131 + gz * 71) + (alongX ? 3 : 7) + (side > 0 ? 11 : 23);
        const lawn = new THREE.Mesh(boxGeo, matGrass);
        lawn.scale.set(alongX ? length : lawnDepth, 0.15, alongX ? lawnDepth : length);
        lawn.position.set(alongX ? mid : lawnC, 0.0, alongX ? lawnC : mid);
        group.add(lawn);

        // Optional midpoint connector path linking parallel blocks cleanly across the parkway
        const addCrossPath = length >= 16 && swLen >= 16;
        if (addCrossPath) {
          const crossWalk = new THREE.Mesh(boxGeo, matSidewalk);
          crossWalk.scale.set(alongX ? 2.4 : lawnDepth, 0.16, alongX ? lawnDepth : 2.4);
          crossWalk.position.set(alongX ? mid : lawnC, 0.04, alongX ? lawnC : mid);
          group.add(crossWalk);
        }

        // 3. Trees and shrubs strictly inside the grass (never overlapping sidewalks or cross-paths)
        const treeCount = length >= 6.8 ? Math.max(1, Math.floor(length / 11)) : 0;
        const treeC = side * (lawnInner + 3.8); // 32.8: 3.8m clear of sidewalk edge (29.0)
        for (let i = 0; i < treeCount; i++) {
          const t = treeCount === 1 ? 0.5 : i / (treeCount - 1);
          const along = eNeg + 3.2 + t * Math.max(0, length - 6.4);
          if (addCrossPath && Math.abs(along - mid) < 3.4) continue;
          const tx = alongX ? along : treeC;
          const tz = alongX ? treeC : along;
          const seed = seedBase + i;
          addTree(group, tx, tz, 0.85 + (seed % 4) * 0.05, seed % 8);
          for (const [da, cDist, sc] of [
            [1.6, lawnInner + 2.4, 0.82],
            [-1.5, lawnInner + 4.9, 0.78],
          ] as const) {
            const ba = along + da;
            if (ba < eNeg + 1.8 || ba > ePos - 1.8) continue;
            if (addCrossPath && Math.abs(ba - mid) < 2.6) continue;
            const bc = side * cDist;
            const bush = new THREE.Mesh(
              sphereGeo,
              (seed + Math.round(da * 10)) % 2 === 0 ? matFoliage1 : matFoliage2,
            );
            bush.scale.set(sc, sc * 0.6, sc);
            const bx = alongX ? ba : bc;
            const bz = alongX ? bc : ba;
            bush.position.set(bx, 0.075 + sc * 0.16, bz);
            group.add(bush);
          }
        }
      };

      if (!mask.hasNorthEdge) buildCityGreenBelt(false, -1, topNodeMask, bottomNodeMask);
      if (!rightNsActive) buildCityGreenBelt(false, 1, rightNodeMask, bottomRightNodeMask);
      if (!mask.hasWestEdge) buildCityGreenBelt(true, -1, topNodeMask, rightNodeMask);
      if (!bottomEwActive && !isCityBorder) buildCityGreenBelt(true, 1, bottomNodeMask, bottomRightNodeMask);

      // Connect L-shaped sidewalks around roadless corners AND outer 90-degree curve corners
      const cityCornerPatches: readonly [boolean, typeof mask, -1 | 1, -1 | 1, number][] = [
        [!mask.hasNorthEdge && !mask.hasWestEdge, topNodeMask, -1, -1, 1],
        [!rightNsActive && !mask.hasWestEdge, rightNodeMask, 1, -1, 2],
        [!mask.hasNorthEdge && !bottomEwActive && !isCityBorder, bottomNodeMask, -1, 1, 3],
        [!rightNsActive && !bottomEwActive && !isCityBorder, bottomRightNodeMask, 1, 1, 4],
      ];
      for (const [emptyEdges, cMask, sx, sz, cIdx] of cityCornerPatches) {
        if (!emptyEdges) continue;
        const isCurveOuterCorner = isNodePerpCurve(cMask);
        if (cMask.armCount !== 0 && !isCurveOuterCorner) continue;

        // Corner sidewalk square (25.8..29.0 × 25.8..29.0) + connecting legs to ±36.0
        const cPad = new THREE.Mesh(boxGeo, matSidewalk);
        cPad.scale.set(SIDEWALK_WIDTH, 0.16, SIDEWALK_WIDTH);
        cPad.position.set(sx * swCenter, 0.04, sz * swCenter);
        group.add(cPad);
        const legX = new THREE.Mesh(boxGeo, matSidewalk);
        legX.scale.set(lawnDepth, 0.16, SIDEWALK_WIDTH);
        legX.position.set(sx * lawnCenter, 0.04, sz * swCenter);
        group.add(legX);
        const legZ = new THREE.Mesh(boxGeo, matSidewalk);
        legZ.scale.set(SIDEWALK_WIDTH, 0.16, lawnDepth);
        legZ.position.set(sx * swCenter, 0.04, sz * lawnCenter);
        group.add(legZ);

        // Low border curbs along the grass edge of the L-shaped sidewalk
        const edgeX = new THREE.Mesh(boxGeo, matCurb);
        edgeX.scale.set(lawnDepth, 0.18, 0.16);
        edgeX.position.set(sx * lawnCenter, 0.045, sz * (lawnInner - 0.10));
        group.add(edgeX);
        const edgeZ = new THREE.Mesh(boxGeo, matCurb);
        edgeZ.scale.set(0.16, 0.18, lawnDepth);
        edgeZ.position.set(sx * (lawnInner - 0.10), 0.045, sz * lawnCenter);
        group.add(edgeZ);

        if (cMask.armCount === 0) {
          const cLawn = new THREE.Mesh(boxGeo, matGrass);
          cLawn.scale.set(lawnDepth, 0.15, lawnDepth);
          cLawn.position.set(sx * lawnCenter, 0.0, sz * lawnCenter);
          group.add(cLawn);
          const cSeed = Math.abs(gx * 97 + gz * 53) + cIdx;
          addTree(group, sx * (lawnInner + 3.8), sz * (lawnInner + 3.8), 0.9 + (cSeed % 3) * 0.06, cSeed % 8);
        }
      }
    }
    // Lush green boulevard strip along the suburb-facing edge so concrete softens into lawns
    if (isCityBorder) {
      // Kept below the concrete pads (top 0.20 vs 0.22+) and clear of the lot edge so nothing is coplanar
      const greenStrip = new THREE.Mesh(boxGeo, matGrass);
      greenStrip.scale.set(LOT_HALF * 2 - 1.5, 0.2, 4.4);
      greenStrip.position.set(0, 0.1, LOT_HALF - 2.35);
      group.add(greenStrip);
      for (const bx of [-16, -8, 0, 8, 16]) {
        const hedge = new THREE.Mesh(boxGeo, matLeafDark);
        hedge.scale.set(3.2, 0.68, 0.85);
        hedge.position.set(bx, 0.52, LOT_HALF - 1.2);
        group.add(hedge);
        if (Math.abs(bx) === 8 || bx === 0) {
          addTree(group, bx, LOT_HALF - 2.9, 1.02, Math.abs(gx + bx));
        }
      }
    }
  }

  // Reassign newly added chimney, speed-bump & perch-spot ancestry owners to the chunk root before batching
  for (let i = startChimneys; i < chimneys.length; i++) chimneys[i].owner = group;
  for (let i = startSpeedBumps; i < speedBumps.length; i++) speedBumps[i].owner = group;
  if (perchSpots) {
    for (let i = startPerchSpots; i < perchSpots.length; i++) perchSpots[i].owner = group;
  }
  if (homeResidents) {
    for (let i = startResidents; i < homeResidents.length; i++) homeResidents[i].owner = group;
  }
  if (suburbEvents) {
    for (let i = startEvents; i < suburbEvents.length; i++) suburbEvents[i].owner = group;
  }

  const skipRoots = new Set<THREE.Object3D>();
  for (let i = startTrees; i < swayingTrees.length; i++) skipRoots.add(swayingTrees[i].crown);
  for (let i = startNpcs; i < seatedBenchNpcs.length; i++) skipRoots.add(seatedBenchNpcs[i].mesh);
  for (let i = startSignals; i < citySignalMeshes.length; i++) {
    const s = citySignalMeshes[i];
    if (s.nsRed) skipRoots.add(s.nsRed);
    if (s.nsAmber) skipRoots.add(s.nsAmber);
    if (s.nsGreen) skipRoots.add(s.nsGreen);
    if (s.ewRed) skipRoots.add(s.ewRed);
    if (s.ewAmber) skipRoots.add(s.ewAmber);
    if (s.ewGreen) skipRoots.add(s.ewGreen);
    if (s.pedNsWalk) skipRoots.add(s.pedNsWalk);
    if (s.pedNsStop) skipRoots.add(s.pedNsStop);
    if (s.pedEwWalk) skipRoots.add(s.pedEwWalk);
    if (s.pedEwStop) skipRoots.add(s.pedEwStop);
  }
  for (let i = startSwings; i < swingingSeats.length; i++) skipRoots.add(swingingSeats[i].pivot);
  for (let i = startSprinklers; i < sprinklers.length; i++) skipRoots.add(sprinklers[i].head);
  for (let i = startFlags; i < porchFlags.length; i++) skipRoots.add(porchFlags[i].cloth);
  for (let i = startButterflies; i < butterflies.length; i++) skipRoots.add(butterflies[i].group);
  if (pigeons) {
    for (let i = 0; i < pigeons.length; i++) skipRoots.add(pigeons[i].group);
  }
  if (homeResidents) {
    for (let i = startResidents; i < homeResidents.length; i++) skipRoots.add(homeResidents[i].mesh);
  }
  if (suburbEvents) {
    for (let i = startEvents; i < suburbEvents.length; i++) {
      const ev = suburbEvents[i];
      skipRoots.add(ev.resident);
      skipRoots.add(ev.subject);
      if (ev.beacon) skipRoots.add(ev.beacon);
      if (ev.coaxBar) skipRoots.add(ev.coaxBar.group);
      if (ev.homeRing) skipRoots.add(ev.homeRing);
      if (ev.pickupItems) {
        for (const it of ev.pickupItems) skipRoots.add(it.mesh);
      }
    }
  }

  // Turn every prop marked as solid (trees, poles, hydrants, signs, benches,
  // fences, parked cars, bushes, stands) into world-space collision boxes.
  collectSolidColliders(group, colliders);

  batchChunkStaticMeshes(group, skipRoots, assets, ctx.sharedMats);
  // Chunk roots never move again, so skip their per-frame matrix recompute
  group.matrixAutoUpdate = false;

  return { key, gx, gz, biome, group, colliders };
}

function batchChunkStaticMeshes(
  group: THREE.Group,
  skipRoots: Set<THREE.Object3D>,
  assets: SharedAssets,
  sharedMats?: Set<THREE.Material>,
): void {
  const {
    boxGeo,
    cylGeo,
    coneGeo,
    sphereGeo,
    matAsphalt,
    matGlassLit,
    matLampBulb,
    matPorchLight,
    matShopWindowGlow,
    matStringLight,
    matBatchMatte,
  } = assets;
  const colorEligibleGeos = new Set<THREE.BufferGeometry>([boxGeo, cylGeo, coneGeo, sphereGeo]);
  const dynamicMats = new Set<THREE.Material>([
    matAsphalt,
    matGlassLit,
    matLampBulb,
    matPorchLight,
    matShopWindowGlow,
    matStringLight,
  ]);

  const savedX = group.position.x;
  const savedY = group.position.y;
  const savedZ = group.position.z;
  group.position.set(0, 0, 0);
  group.updateMatrixWorld(true);

  const colorBuckets = new Map<
    THREE.BufferGeometry,
    { matrix: THREE.Matrix4; color: THREE.Color }[]
  >();
  const tintedBuckets = new Map<
    string,
    {
      geo: THREE.BufferGeometry;
      mat: THREE.MeshStandardMaterial;
      items: { matrix: THREE.Matrix4; color: THREE.Color }[];
    }
  >();
  const exactBuckets = new Map<
    string,
    { geo: THREE.BufferGeometry; mat: THREE.Material; meshes: THREE.Mesh[]; matrices: THREE.Matrix4[] }
  >();
  const geoIds = new Map<THREE.BufferGeometry, number>();
  const matIds = new Map<THREE.Material, number>();
  let nextGeoId = 1;
  let nextMatId = 1;
  const getGeoId = (g: THREE.BufferGeometry) => {
    let id = geoIds.get(g);
    if (!id) {
      id = nextGeoId++;
      geoIds.set(g, id);
    }
    return id;
  };
  const getMatId = (m: THREE.Material) => {
    let id = matIds.get(m);
    if (!id) {
      id = nextMatId++;
      matIds.set(m, id);
    }
    return id;
  };

  const meshesToRemove: THREE.Mesh[] = [];
  const replacedMats = new Set<THREE.Material>();
  const keptMats = new Set<THREE.Material>();

  const walk = (node: THREE.Object3D, isDynamic: boolean) => {
    const dyn = isDynamic || skipRoots.has(node);
    if (node instanceof THREE.Mesh && !(node instanceof THREE.InstancedMesh)) {
      const m = node.material;
      if (dyn || Array.isArray(m)) {
        if (Array.isArray(m)) m.forEach((mm) => keptMats.add(mm));
        else keptMats.add(m);
      } else {
        const g = node.geometry;
        const canColorBatch =
          colorEligibleGeos.has(g) &&
          m instanceof THREE.MeshStandardMaterial &&
          !dynamicMats.has(m) &&
          !m.map &&
          !m.transparent &&
          !m.polygonOffset &&
          m.opacity >= 0.99 &&
          m.side === THREE.FrontSide &&
          !m.vertexColors &&
          !m.wireframe &&
          m.emissive.r === 0 &&
          m.emissive.g === 0 &&
          m.emissive.b === 0;

        if (canColorBatch) {
          const matrix = node.matrixWorld.clone();
          const color = m.color.clone();
          if (m.metalness < 0.05 && m.roughness >= 0.65) {
            // Matte props keep the established matte batch material
            let list = colorBuckets.get(g);
            if (!list) {
              list = [];
              colorBuckets.set(g, list);
            }
            list.push({ matrix, color });
          } else {
            // Other smooth/metallic props share a batch material with the same roughness/metalness
            const bKey = `${getGeoId(g)}:${m.roughness.toFixed(3)}:${m.metalness.toFixed(3)}`;
            let bucket = tintedBuckets.get(bKey);
            if (!bucket) {
              bucket = {
                geo: g,
                mat: getTintedBatchMat(m.roughness, m.metalness, sharedMats),
                items: [],
              };
              tintedBuckets.set(bKey, bucket);
            }
            bucket.items.push({ matrix, color });
          }
          meshesToRemove.push(node);
          replacedMats.add(m);
        } else {
          const bKey = `${getGeoId(g)}:${getMatId(m)}`;
          let bucket = exactBuckets.get(bKey);
          if (!bucket) {
            bucket = { geo: g, mat: m, meshes: [], matrices: [] };
            exactBuckets.set(bKey, bucket);
          }
          bucket.meshes.push(node);
          bucket.matrices.push(node.matrixWorld.clone());
        }
      }
    }
    const kids = node.children;
    for (let i = 0; i < kids.length; i++) {
      walk(kids[i], dyn);
    }
  };

  walk(group, false);

  for (const b of exactBuckets.values()) {
    if (b.meshes.length >= 2) {
      const im = new THREE.InstancedMesh(b.geo, b.mat, b.meshes.length);
      for (let i = 0; i < b.matrices.length; i++) {
        im.setMatrixAt(i, b.matrices[i]);
      }
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere();
      im.matrixAutoUpdate = false;
      group.add(im);
      for (let i = 0; i < b.meshes.length; i++) {
        meshesToRemove.push(b.meshes[i]);
      }
      keptMats.add(b.mat);
    } else {
      keptMats.add(b.mat);
    }
  }

  for (const [geo, items] of colorBuckets.entries()) {
    if (items.length === 0) continue;
    const im = new THREE.InstancedMesh(geo, matBatchMatte, items.length);
    for (let i = 0; i < items.length; i++) {
      im.setMatrixAt(i, items[i].matrix);
      im.setColorAt(i, items[i].color);
    }
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.computeBoundingSphere();
    im.matrixAutoUpdate = false;
    group.add(im);
  }

  for (const b of tintedBuckets.values()) {
    const im = new THREE.InstancedMesh(b.geo, b.mat, b.items.length);
    for (let i = 0; i < b.items.length; i++) {
      im.setMatrixAt(i, b.items[i].matrix);
      im.setColorAt(i, b.items[i].color);
    }
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.computeBoundingSphere();
    im.matrixAutoUpdate = false;
    group.add(im);
  }

  for (let i = 0; i < meshesToRemove.length; i++) {
    const mesh = meshesToRemove[i];
    mesh.parent?.remove(mesh);
  }

  // Prune empty non-dynamic groups to keep the scene graph super shallow
  const pruneEmpty = (node: THREE.Object3D) => {
    for (let i = node.children.length - 1; i >= 0; i--) {
      const child = node.children[i];
      if (child instanceof THREE.Group && !skipRoots.has(child) && !child.userData?.keep) {
        pruneEmpty(child);
        if (child.children.length === 0) {
          node.remove(child);
        }
      }
    }
  };
  pruneEmpty(group);

  // Free unreferenced non-shared materials replaced by the color-batched InstancedMeshes
  for (const m of replacedMats) {
    if (!keptMats.has(m) && !(sharedMats && sharedMats.has(m)) && !m.userData?.shared) {
      m.dispose();
    }
  }

  group.position.set(savedX, savedY, savedZ);
  group.updateMatrixWorld(true);
}

/** Read userData.solid from tagged props and add world-space AABB colliders. */
function collectSolidColliders(group: THREE.Group, colliders: ColliderBox[]): void {
  group.updateMatrixWorld(true);
  group.traverse((obj) => {
    const solid = obj.userData?.solid as { halfW: number; halfD: number; top?: number; walkThru?: boolean } | undefined;
    if (!solid) return;
    const m = obj.matrixWorld.elements;
    const px = m[12];
    const pz = m[14];
    const ax = m[0];
    const az = m[8];
    const len = Math.hypot(ax, az) || 1;
    const ux = ax / len;
    const uz = az / len;
    const ex = Math.abs(ux) * solid.halfW + Math.abs(uz) * solid.halfD;
    const ez = Math.abs(uz) * solid.halfW + Math.abs(ux) * solid.halfD;
    colliders.push({
      minX: px - ex,
      maxX: px + ex,
      minZ: pz - ez,
      maxZ: pz + ez,
      top: solid.top ?? 3,
      walkThru: solid.walkThru,
    });
  });
}

export function disposeChunkGroup(group: THREE.Group, sharedGeos: Set<THREE.BufferGeometry>, sharedMats: Set<THREE.Material>): void {
  group.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      if (child.geometry && !sharedGeos.has(child.geometry) && !child.geometry.userData?.shared) {
        child.geometry.dispose();
      }
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      for (const m of mats) {
        if (m && !sharedMats.has(m) && !m.userData?.shared) {
          if (m instanceof THREE.MeshStandardMaterial && m.map) {
            m.map.dispose();
          }
          m.dispose();
        }
      }
      if (child instanceof THREE.InstancedMesh) {
        child.dispose();
      }
    }
  });
}
