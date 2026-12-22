import type { Waypoint } from '../game/types';
import {
  BLOCK_SIZE,
  getBiomeAtGrid,
  getCellRoadMask,
  getCityBorderGz,
} from '../game/worldLogic';

interface MinimapProps {
  playerX: number;
  playerZ: number;
  playerHeading: number;
  waypoints: Waypoint[];
  routingToGas: boolean;
}

const MINIMAP_SIZE = 104;
const MAP_CENTER = MINIMAP_SIZE / 2;
const MAP_SCALE = 0.44;

export function Minimap({
  playerX,
  playerZ,
  playerHeading,
  waypoints,
  routingToGas,
}: MinimapProps) {
  const sinH = Math.sin(playerHeading);
  const cosH = Math.cos(playerHeading);

  const projectToMinimap = (wx: number, wz: number) => {
    const dx = wx - playerX;
    const dz = wz - playerZ;
    const forwardDist = dx * sinH + dz * cosH;
    const rightDist = -dx * cosH + dz * sinH;
    return {
      x: MAP_CENTER + rightDist * MAP_SCALE,
      y: MAP_CENTER - forwardDist * MAP_SCALE,
    };
  };

  const roadGridLines: { x1: number; y1: number; x2: number; y2: number; isCity: boolean }[] = [];
  const cityTiles: string[] = [];
  const baseGx = Math.round((playerX + BLOCK_SIZE / 2) / BLOCK_SIZE);
  const baseGz = Math.round((playerZ + BLOCK_SIZE / 2) / BLOCK_SIZE);
  const halfB = BLOCK_SIZE / 2;

  for (let dx = -3; dx <= 3; dx++) {
    for (let dz = -3; dz <= 3; dz++) {
      const gx = baseGx + dx;
      const gz = baseGz + dz;
      const isCity = getBiomeAtGrid(gx, gz) === 'city';
      const nx = gx * BLOCK_SIZE - halfB;
      const nz = gz * BLOCK_SIZE - halfB;
      if (isCity) {
        const c1 = projectToMinimap(nx, nz);
        const c2 = projectToMinimap(nx + BLOCK_SIZE, nz);
        const c3 = projectToMinimap(nx + BLOCK_SIZE, nz + BLOCK_SIZE);
        const c4 = projectToMinimap(nx, nz + BLOCK_SIZE);
        cityTiles.push(
          `${c1.x.toFixed(1)},${c1.y.toFixed(1)} ${c2.x.toFixed(1)},${c2.y.toFixed(1)} ${c3.x.toFixed(1)},${c3.y.toFixed(1)} ${c4.x.toFixed(1)},${c4.y.toFixed(1)}`,
        );
      }
      const mask = getCellRoadMask(gx, gz);
      if (mask.hasNorthEdge) {
        const p1 = projectToMinimap(nx, nz);
        const p2 = projectToMinimap(nx, nz + BLOCK_SIZE);
        roadGridLines.push({ x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, isCity });
      }
      if (mask.hasWestEdge) {
        const p3 = projectToMinimap(nx, nz);
        const p4 = projectToMinimap(nx + BLOCK_SIZE, nz);
        roadGridLines.push({ x1: p3.x, y1: p3.y, x2: p4.x, y2: p4.y, isCity });
      }
    }
  }

  // Real curving Suburbs <-> Small City border line across the visible radar span
  const borderPts: string[] = [];
  for (let gx = baseGx - 4; gx <= baseGx + 4; gx++) {
    const bx = gx * BLOCK_SIZE;
    const bz = (getCityBorderGz(gx) + 0.5) * BLOCK_SIZE;
    const p = projectToMinimap(bx, bz);
    borderPts.push(`${p.x.toFixed(1)},${p.y.toFixed(1)}`);
  }

  const minimapPoints = [
    { x: MAP_CENTER, y: MAP_CENTER },
    ...waypoints.map((wp) => projectToMinimap(wp.x, wp.z)),
  ];
  const minimapPolyline = minimapPoints.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const routeColor = routingToGas ? '#fbbf24' : '#38bdf8';

  return (
    <div className="w-[104px] h-[104px] rounded-xl bg-slate-950/88 border border-slate-700/80 overflow-hidden shrink-0 shadow-lg">
      <svg
        role="img"
        aria-label="GPS navigation radar minimap"
        width={MINIMAP_SIZE}
        height={MINIMAP_SIZE}
        viewBox={`0 0 ${MINIMAP_SIZE} ${MINIMAP_SIZE}`}
        className="block"
      >
        {cityTiles.map((pts, idx) => (
          <polygon key={`c-${idx}`} points={pts} fill="#1e293b" opacity={0.72} />
        ))}
        {borderPts.length > 1 && (
          <polyline
            points={borderPts.join(' ')}
            fill="none"
            stroke="#34d399"
            strokeWidth={1.6}
            strokeDasharray="4 3"
            opacity={0.85}
          />
        )}
        {roadGridLines.map((ln, idx) => (
          <line
            key={idx}
            x1={ln.x1}
            y1={ln.y1}
            x2={ln.x2}
            y2={ln.y2}
            stroke={ln.isCity ? '#475569' : '#334155'}
            strokeWidth={5.5}
            strokeLinecap="square"
          />
        ))}
        <circle
          cx={MAP_CENTER}
          cy={MAP_CENTER}
          r={36}
          fill="none"
          stroke="#475569"
          strokeWidth={0.8}
          strokeDasharray="3 3"
        />
        {minimapPoints.length > 1 && (
          <polyline
            points={minimapPolyline}
            fill="none"
            stroke={routeColor}
            strokeWidth={3.2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
        {minimapPoints[1] && (
          <circle cx={minimapPoints[1].x} cy={minimapPoints[1].y} r={3.5} fill={routeColor} />
        )}
        <polygon
          points={`${MAP_CENTER},${MAP_CENTER - 6.5} ${MAP_CENTER - 4.8},${MAP_CENTER + 5.2} ${MAP_CENTER + 4.8},${MAP_CENTER + 5.2}`}
          fill="#f97316"
        />
      </svg>
    </div>
  );
}
