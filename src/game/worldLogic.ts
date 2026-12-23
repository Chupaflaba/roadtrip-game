import type { Biome, CellRoadMask } from './types';

export const BLOCK_SIZE = 72;
export const ROAD_WIDTH = 14;
export const SIDEWALK_WIDTH = 3.2;
export const LOT_HALF = BLOCK_SIZE / 2 - ROAD_WIDTH / 2 - SIDEWALK_WIDTH;
export const CITY_UNLOCK_MILES = 1.5;
export const CITY_BORDER_BASE_GZ = -29;
export const CITY_GATEWAY_GX = 9;
export const METERS_PER_MILE = 1609.34;
export const TANK_RANGE_MILES = 4;
export const TANK_RANGE_METERS = TANK_RANGE_MILES * METERS_PER_MILE;

export function getCityBorderGz(gx: number): number {
  const diagSlope = Math.max(-6, Math.min(8, gx * 0.45));
  const wave = Math.sin(gx * 0.35) * 1.1 + Math.cos(gx * 0.18) * 0.7;
  return Math.round(CITY_BORDER_BASE_GZ + diagSlope + wave);
}

export function getBiomeAtGrid(gx: number, gz: number): Biome {
  return gz <= getCityBorderGz(gx) ? 'city' : 'suburbs';
}

export function getBiomeAtWorld(wx: number, wz: number): Biome {
  return getBiomeAtGrid(Math.round(wx / BLOCK_SIZE), Math.round(wz / BLOCK_SIZE));
}

export function getNearestCityEntryPoint(
  wx: number,
  wz: number,
): { x: number; z: number; nodeGx: number; nodeGz: number } {
  const halfB = BLOCK_SIZE / 2;
  const baseArt = Math.round((wx + halfB) / (BLOCK_SIZE * 3));
  let best = {
    nodeGx: baseArt * 3,
    nodeGz: getCityBorderGz(baseArt * 3) + 1,
    x: baseArt * 3 * BLOCK_SIZE - halfB,
    z: (getCityBorderGz(baseArt * 3) + 1) * BLOCK_SIZE - halfB,
  };
  let bestScore = Infinity;
  for (let k = -2; k <= 2; k++) {
    const roadGx = (baseArt + k) * 3;
    const nodeGz = getCityBorderGz(roadGx) + 1;
    const x = roadGx * BLOCK_SIZE - halfB;
    const z = nodeGz * BLOCK_SIZE - halfB;
    const score = Math.abs(x - wx) + Math.abs(z - wz);
    if (score < bestScore) {
      bestScore = score;
      best = { nodeGx: roadGx, nodeGz, x, z };
    }
  }
  return best;
}

export function getScenicCityWaypoints(): { gx: number; gz: number }[] {
  return [
    { gx: 0, gz: -6 },
    { gx: 3, gz: -6 },
    { gx: 3, gz: -12 },
    { gx: 6, gz: -12 },
    { gx: 6, gz: -18 },
    { gx: 9, gz: -18 },
    { gx: CITY_GATEWAY_GX, gz: getCityBorderGz(CITY_GATEWAY_GX) + 1 },
  ];
}

export function findRoadPath(
  startGx: number,
  startGz: number,
  goalGx: number,
  goalGz: number,
  maxVisited = 900,
): { x: number; z: number }[] {
  const halfB = BLOCK_SIZE / 2;
  const toWorld = (gx: number, gz: number) => ({
    x: gx * BLOCK_SIZE - halfB,
    z: gz * BLOCK_SIZE - halfB,
  });
  if (startGx === goalGx && startGz === goalGz) return [toWorld(goalGx, goalGz)];

  const keyOf = (gx: number, gz: number) => `${gx},${gz}`;
  const gScore = new Map<string, number>();
  const cameFrom = new Map<string, { gx: number; gz: number }>();
  const closed = new Set<string>();
  const open: { gx: number; gz: number; f: number; g: number }[] = [];

  const startKey = keyOf(startGx, startGz);
  gScore.set(startKey, 0);
  open.push({
    gx: startGx,
    gz: startGz,
    g: 0,
    f: Math.abs(goalGx - startGx) + Math.abs(goalGz - startGz),
  });

  let closest = { gx: startGx, gz: startGz, h: Math.abs(goalGx - startGx) + Math.abs(goalGz - startGz) };
  let visited = 0;

  while (open.length > 0 && visited < maxVisited) {
    let bestIdx = 0;
    for (let i = 1; i < open.length; i++) {
      if (open[i].f < open[bestIdx].f) bestIdx = i;
    }
    const cur = open.splice(bestIdx, 1)[0];
    const cKey = keyOf(cur.gx, cur.gz);
    if (closed.has(cKey)) continue;
    closed.add(cKey);
    visited++;

    const hCur = Math.abs(goalGx - cur.gx) + Math.abs(goalGz - cur.gz);
    if (hCur < closest.h) closest = { gx: cur.gx, gz: cur.gz, h: hCur };
    if (cur.gx === goalGx && cur.gz === goalGz) {
      closest = { gx: cur.gx, gz: cur.gz, h: 0 };
      break;
    }

    const neighbors: [number, number][] = [];
    if (getEdgePresence(cur.gx, cur.gz - 1, 'ns')) neighbors.push([cur.gx, cur.gz - 1]);
    if (getEdgePresence(cur.gx, cur.gz, 'ns')) neighbors.push([cur.gx, cur.gz + 1]);
    if (getEdgePresence(cur.gx - 1, cur.gz, 'ew')) neighbors.push([cur.gx - 1, cur.gz]);
    if (getEdgePresence(cur.gx, cur.gz, 'ew')) neighbors.push([cur.gx + 1, cur.gz]);

    for (const [nx, nz] of neighbors) {
      const nKey = keyOf(nx, nz);
      if (closed.has(nKey)) continue;
      const ng = cur.g + 1;
      const prev = gScore.get(nKey);
      if (prev === undefined || ng < prev) {
        gScore.set(nKey, ng);
        cameFrom.set(nKey, { gx: cur.gx, gz: cur.gz });
        const nf = ng + Math.abs(goalGx - nx) + Math.abs(goalGz - nz);
        open.push({ gx: nx, gz: nz, g: ng, f: nf });
      }
    }
  }

  const out: { x: number; z: number }[] = [];
  let traceGx = closest.gx;
  let traceGz = closest.gz;
  for (let guard = 0; guard < 200; guard++) {
    out.push(toWorld(traceGx, traceGz));
    const prev = cameFrom.get(keyOf(traceGx, traceGz));
    if (!prev) break;
    traceGx = prev.gx;
    traceGz = prev.gz;
  }
  out.reverse();
  return out;
}

// World seed: every block hash includes it, so a new seed gives a new town layout
let worldSeed = 0;

export function setWorldSeed(seed: number): void {
  worldSeed = Math.floor(seed) | 0;
}

export function getWorldSeed(): number {
  return worldSeed;
}

export function blockHash(bx: number, bz: number, salt = 0): number {
  let n =
    Math.imul(bx, 374761393) +
    Math.imul(bz, 668265263) +
    Math.imul(salt, 1442695041) +
    Math.imul(worldSeed, 2246822519);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

export type SignalPhase =
  | 'nsGreen'
  | 'nsYellow'
  | 'allRedToEw'
  | 'ewGreen'
  | 'ewYellow'
  | 'allRedToNs';

/** Length of one full N-S / E-W signal cycle in seconds (12 green + 3 yellow + 2 all-red, twice). */
export const SIGNAL_CYCLE_SECONDS = 34;

/** Seconds from the start of a full cycle to the start of each phase. */
export const SIGNAL_PHASE_START: Record<SignalPhase, number> = {
  nsGreen: 0,
  nsYellow: 12,
  allRedToEw: 15,
  ewGreen: 17,
  ewYellow: 29,
  allRedToNs: 32,
};

/** Fixed offset of one intersection inside the cycle, so crossings do not all change together. */
export function signalOffsetForNode(gx: number, gz: number): number {
  return blockHash(gx, gz, 911) * SIGNAL_CYCLE_SECONDS;
}

/** Signal phase of one intersection at a given point in the shared cycle clock. */
export function signalPhaseAtNode(gx: number, gz: number, cycleSeconds: number): SignalPhase {
  const raw = (cycleSeconds + signalOffsetForNode(gx, gz)) % SIGNAL_CYCLE_SECONDS;
  const t = raw < 0 ? raw + SIGNAL_CYCLE_SECONDS : raw;
  if (t < SIGNAL_PHASE_START.nsYellow) return 'nsGreen';
  if (t < SIGNAL_PHASE_START.allRedToEw) return 'nsYellow';
  if (t < SIGNAL_PHASE_START.ewGreen) return 'allRedToEw';
  if (t < SIGNAL_PHASE_START.ewYellow) return 'ewGreen';
  if (t < SIGNAL_PHASE_START.allRedToNs) return 'ewYellow';
  return 'allRedToNs';
}

export function isGasStationCityBlock(gx: number, gz: number): boolean {
  return Math.floor(blockHash(gx, gz, 11) * 7) === 3;
}

export function getEdgePresence(gx: number, gz: number, orientation: 'ns' | 'ew'): boolean {
  if (orientation === 'ns' && gx === 0 && (gz === 0 || gz === -1 || gz === 1)) return true;
  if (orientation === 'ew' && gz === 0 && (gx === 0 || gx === -1)) return true;
  if (orientation === 'ns' && Math.abs(gx) % 3 === 0) return true;
  if (orientation === 'ew' && Math.abs(gz) % 3 === 0) return true;
  const salt = orientation === 'ns' ? 101 : 211;
  return blockHash(gx, gz, salt) > 0.34;
}

export function getCellRoadMask(gx: number, gz: number): CellRoadMask {
  const hasNorthEdge = getEdgePresence(gx, gz, 'ns');
  const hasWestEdge = getEdgePresence(gx, gz, 'ew');
  const nodeS = hasNorthEdge;
  const nodeN = getEdgePresence(gx, gz - 1, 'ns');
  const nodeE = hasWestEdge;
  const nodeW = getEdgePresence(gx - 1, gz, 'ew');
  const armCount = (nodeN ? 1 : 0) + (nodeS ? 1 : 0) + (nodeW ? 1 : 0) + (nodeE ? 1 : 0);
  const stopHash = blockHash(gx, gz, 307);
  const hasStopSigns = armCount >= 3 && stopHash < 0.22;
  return {
    hasWestEdge,
    hasNorthEdge,
    nodeN,
    nodeS,
    nodeW,
    nodeE,
    armCount,
    hasStopSigns,
  };
}

export function isValidSidewalkPoint(wx: number, wz: number): boolean {
  const halfB = BLOCK_SIZE / 2;
  const roadHalf = ROAD_WIDTH / 2;
  const swInner = roadHalf;
  const swOuter = roadHalf + SIDEWALK_WIDTH;

  const gx = Math.round((wx + halfB) / BLOCK_SIZE);
  const roadX = gx * BLOCK_SIZE - halfB;
  const dxNs = wx - roadX;
  const distToNsRoad = Math.abs(dxNs);
  const cellZForNs = Math.floor((wz + halfB) / BLOCK_SIZE);
  const nsEdgeActive = getEdgePresence(gx, cellZForNs, 'ns');

  const gz = Math.round((wz + halfB) / BLOCK_SIZE);
  const roadZ = gz * BLOCK_SIZE - halfB;
  const dzEw = wz - roadZ;
  const distToEwRoad = Math.abs(dzEw);
  const cellXForEw = Math.floor((wx + halfB) / BLOCK_SIZE);
  const ewEdgeActive = getEdgePresence(cellXForEw, gz, 'ew');

  const nodeMask = getCellRoadMask(gx, gz);
  const inNsAsphalt = nsEdgeActive && distToNsRoad < roadHalf - 0.12;
  const inEwAsphalt = ewEdgeActive && distToEwRoad < roadHalf - 0.12;
  const inJunctionBoxAsphalt =
    nodeMask.armCount >= 2 && distToNsRoad < roadHalf - 0.12 && distToEwRoad < roadHalf - 0.12;

  if (nodeMask.armCount === 1) {
    const distFromNode = Math.hypot(dxNs, dzEw);
    const onCulRing = distFromNode >= 12.05 && distFromNode <= 12.2 + SIDEWALK_WIDTH + 0.15;
    const insideActiveArm =
      (nodeMask.nodeN && dzEw < 0 && distToNsRoad < roadHalf - 0.15) ||
      (nodeMask.nodeS && dzEw > 0 && distToNsRoad < roadHalf - 0.15) ||
      (nodeMask.nodeW && dxNs < 0 && distToEwRoad < roadHalf - 0.15) ||
      (nodeMask.nodeE && dxNs > 0 && distToEwRoad < roadHalf - 0.15);
    if (onCulRing && !insideActiveArm) return true;
  }

  const isPerpCurve =
    nodeMask.armCount === 2 &&
    ((nodeMask.nodeN && nodeMask.nodeE) ||
      (nodeMask.nodeN && nodeMask.nodeW) ||
      (nodeMask.nodeS && nodeMask.nodeE) ||
      (nodeMask.nodeS && nodeMask.nodeW));

  if (isPerpCurve) {
    const signX = nodeMask.nodeE ? 1 : -1;
    const signZ = nodeMask.nodeS ? 1 : -1;
    const pivotX = roadX + signX * (roadHalf + 4.5);
    const pivotZ = roadZ + signZ * (roadHalf + 4.5);
    const relX = wx - pivotX;
    const relZ = wz - pivotZ;
    if (relX * signX <= 0.15 && relZ * signZ <= 0.15) {
      const distPivot = Math.hypot(relX, relZ);
      if (distPivot >= 18.35 && distPivot <= 18.5 + SIDEWALK_WIDTH + 0.15) {
        return true;
      }
    }
  }

  const inNodeXBand = distToNsRoad <= swOuter + 0.15;
  const inNodeZBand = distToEwRoad <= swOuter + 0.15;
  const onTopCapN =
    !nodeMask.nodeN &&
    (nodeMask.nodeS || nodeMask.nodeE || nodeMask.nodeW) &&
    dzEw >= -swOuter - 0.15 &&
    dzEw <= -swInner + 0.15 &&
    inNodeXBand;
  const onBottomCapS =
    !nodeMask.nodeS &&
    (nodeMask.nodeN || nodeMask.nodeE || nodeMask.nodeW) &&
    dzEw >= swInner - 0.15 &&
    dzEw <= swOuter + 0.15 &&
    inNodeXBand;
  const onLeftCapW =
    !nodeMask.nodeW &&
    (nodeMask.nodeN || nodeMask.nodeS || nodeMask.nodeE) &&
    dxNs >= -swOuter - 0.15 &&
    dxNs <= -swInner + 0.15 &&
    inNodeZBand;
  const onRightCapE =
    !nodeMask.nodeE &&
    (nodeMask.nodeN || nodeMask.nodeS || nodeMask.nodeW) &&
    dxNs >= swInner - 0.15 &&
    dxNs <= swOuter + 0.15 &&
    inNodeZBand;
  if (onTopCapN || onBottomCapS || onLeftCapW || onRightCapE) return true;

  const onNsSidewalk =
    nsEdgeActive &&
    distToNsRoad >= swInner - 0.15 &&
    distToNsRoad <= swOuter + 0.15 &&
    !inEwAsphalt &&
    !inJunctionBoxAsphalt;
  const onEwSidewalk =
    ewEdgeActive &&
    distToEwRoad >= swInner - 0.15 &&
    distToEwRoad <= swOuter + 0.15 &&
    !inNsAsphalt &&
    !inJunctionBoxAsphalt;
  const onActiveCrosswalk =
    nodeMask.armCount >= 3 &&
    ((nodeMask.nodeS && distToNsRoad <= roadHalf && dzEw >= roadHalf && dzEw <= swOuter) ||
      (nodeMask.nodeN && distToNsRoad <= roadHalf && dzEw <= -roadHalf && dzEw >= -swOuter) ||
      (nodeMask.nodeE && distToEwRoad <= roadHalf && dxNs >= roadHalf && dxNs <= swOuter) ||
      (nodeMask.nodeW && distToEwRoad <= roadHalf && dxNs <= -roadHalf && dxNs >= -swOuter));

  return onNsSidewalk || onEwSidewalk || onActiveCrosswalk;
}

export function findNearestCityGasStation(
  px: number,
  pz: number,
  _currentBiome: Biome,
  _distanceMeters: number,
): { x: number; z: number; gx: number; gz: number } {
  const pgx = Math.round(px / BLOCK_SIZE);
  const pgz = Math.round(pz / BLOCK_SIZE);
  const borderGz = getCityBorderGz(pgx);

  let best = {
    x: pgx * BLOCK_SIZE + 11,
    z: Math.min(pgz, borderGz - 1) * BLOCK_SIZE + 7,
    gx: pgx,
    gz: Math.min(pgz, borderGz - 1),
  };
  let bestDist = Infinity;
  const minGz = Math.min(pgz - 32, borderGz - 14);
  const maxGz = Math.min(pgz + 12, borderGz + 8);

  for (let gx = pgx - 20; gx <= pgx + 24; gx++) {
    for (let gz = minGz; gz <= maxGz; gz++) {
      if (getBiomeAtGrid(gx, gz) !== 'city' || !isGasStationCityBlock(gx, gz)) continue;
      const wx = gx * BLOCK_SIZE + 11;
      const wz = gz * BLOCK_SIZE + 7;
      const dist = Math.hypot(wx - px, wz - pz);
      if (dist < bestDist) {
        bestDist = dist;
        best = { x: wx, z: wz, gx, gz };
      }
    }
  }
  return best;
}
