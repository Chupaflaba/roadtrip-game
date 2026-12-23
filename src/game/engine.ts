import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createRoadTripAudio } from './audio';
import { buildBirdMesh, buildPedestrianMesh, buildPoliceOfficerMesh } from './characters';
import { TRAFFIC_COLORS, createSharedAssets, type SharedAssets } from './materials';
import {
  STORE_ITEMS,
  type Biome,
  type Butterfly,
  type ChimneySource,
  type ChunkRecord,
  type CloudCluster,
  type FlyingBird,
  type GameCallbacks,
  type HomeResident,
  type InputState,
  type ItemId,
  type LawnSprinkler,
  type Pedestrian,
  type CityPigeon,
  type PerchedBird,
  type PerchSpot,
  type PoliceStatus,
  type PorchFlag,
  type SeatedBenchNpc,
  type SpeedBumpRecord,
  type StoreItemDef,
  type SuburbEventRecord,
  type SwayingTree,
  type SwingingSeat,
  type TimeOfDay,
  type TrafficSignalRecord,
  type TrafficVehicle,
  type VehicleKind,
  type Waypoint,
  type Weather,
  type WorldInteractable,
} from './types';
import { resetRagdoll, startRagdoll, updateRagdoll } from './ragdoll';
import { CITY_NAME } from './types';
import { buildPlayerCar, buildPoliceCar, buildTrafficMesh } from './vehicles';
import { createChunk, disposeChunkGroup, prewarmCitySigns } from './worldBuilder';
import {
  BLOCK_SIZE,
  CITY_BORDER_BASE_GZ,
  CITY_GATEWAY_GX,
  CITY_UNLOCK_MILES,
  LOT_HALF,
  METERS_PER_MILE,
  ROAD_WIDTH,
  SIDEWALK_WIDTH,
  SIGNAL_PHASE_START,
  TANK_RANGE_METERS,
  findNearestCityGasStation,
  findRoadPath,
  getBiomeAtGrid,
  getBiomeAtWorld,
  getCellRoadMask,
  getCityBorderGz,
  getNearestCityEntryPoint,
  getScenicCityWaypoints,
  getWorldSeed,
  isGasStationCityBlock,
  isValidSidewalkPoint,
  setWorldSeed,
  signalPhaseAtNode,
} from './worldLogic';

function detectSoftwareGl(): boolean {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return true;
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
  const gpu = String(gl.getParameter(param));
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
}

export interface RoadTripController {
  input: InputState;
  setPlaying: (playing: boolean) => void;
  setTopSpeedCap: (mph: number) => void;
  setTimeOfDay: (tod: TimeOfDay) => void;
  setWeather: (weather: Weather) => void;
  setMuted: (muted: boolean) => void;
  setHorn: (pressed: boolean) => void;
  toggleOnFoot: () => boolean;
  jump: () => boolean;
  selectSlot: (slot: number) => void;
  useEquipped: () => boolean;
  interactNearbyEvent: () => boolean;
  hasActiveCatEvent: () => boolean;
  resetToBiome: (biome: Biome) => void;
  routeToGas: () => void;
  dispose: () => void;
}

type HandItemMat = (
  hex: number,
  rough?: number,
  metal?: number,
  emissive?: number,
  emissiveIntensity?: number,
) => THREE.MeshStandardMaterial;

interface HeldModelGeos {
  cup: THREE.BufferGeometry;
  torus: THREE.BufferGeometry;
  pizza: THREE.BufferGeometry;
}

// Builds a small, recognizable 3D model for each store item.
// The player's hand and the checkout counter both use these models.
function buildStoreItemModel(
  assets: SharedAssets,
  id: ItemId,
  mat: HandItemMat,
  geos: HeldModelGeos,
): THREE.Group {
  const { boxGeo: box, cylGeo: cyl, coneGeo: cone, sphereGeo: sphere } = assets;
  const def = STORE_ITEMS[id];
  const g = new THREE.Group();
  const add = (
    geo: THREE.BufferGeometry,
    color: number,
    sx: number,
    sy: number,
    sz: number,
    x = 0,
    y = 0,
    z = 0,
    rx = 0,
    ry = 0,
    rz = 0,
    rough = 0.55,
    metal = 0,
    emissive = 0,
    emissiveIntensity = 0,
  ) => {
    const mesh = new THREE.Mesh(geo, mat(color, rough, metal, emissive, emissiveIntensity));
    mesh.scale.set(sx, sy, sz);
    mesh.position.set(x, y, z);
    mesh.rotation.set(rx, ry, rz);
    g.add(mesh);
    return mesh;
  };
  const accent = def.accent ?? 0xf8fafc;
  const white = 0xf8fafc;
  const silver = 0xcbd5e1;

  if (def.shape === 'cup') {
    add(geos.cup, def.color, 1, 1, 1, 0, 0.01, 0, 0, 0, 0, 0.35);
    if (id === 'coffee') {
      add(cyl, white, 0.135, 0.026, 0.135, 0, 0.104, 0, 0, 0, 0, 0.45);
      add(cyl, 0x5b3418, 0.134, 0.06, 0.134, 0, -0.005, 0, 0, 0, 0, 0.85);
      add(box, white, 0.06, 0.045, 0.008, 0, -0.005, 0.064, 0, 0, 0, 0.6);
    } else if (id === 'lemonade') {
      add(cyl, white, 0.135, 0.026, 0.135, 0, 0.104, 0, 0, 0, 0, 0.45);
      add(cyl, 0xf08c7d, 0.022, 0.25, 0.022, 0.028, 0.185, 0, 0, 0, -0.22, 0.5);
      // Lemon wheel on the rim
      add(cyl, 0xfacc15, 0.1, 0.02, 0.1, -0.062, 0.11, 0.012, Math.PI / 2, 0, 0.35, 0.35);
      add(cyl, 0xfef9c3, 0.062, 0.024, 0.062, -0.062, 0.11, 0.012, Math.PI / 2, 0, 0.35, 0.35);
      add(box, white, 0.065, 0.055, 0.008, 0, -0.012, 0.057, 0, 0, 0, 0.55);
    } else {
      // Slushie: colored dome lid, white cup band and straw
      add(cyl, white, 0.14, 0.03, 0.14, 0, 0.106, 0, 0, 0, 0, 0.45);
      add(sphere, def.color, 0.132, 0.14, 0.132, 0, 0.148, 0, 0, 0, 0, 0.25);
      add(cyl, white, 0.022, 0.28, 0.022, 0.03, 0.225, 0, 0, 0, -0.2, 0.5);
      add(cyl, white, 0.135, 0.05, 0.135, 0, 0.022, 0, 0, 0, 0, 0.5);
      add(box, accent, 0.05, 0.048, 0.01, 0, 0.022, 0.066, 0, 0, 0, 0.55);
    }
  } else if (def.shape === 'bottle') {
    add(cyl, def.color, 0.108, 0.21, 0.108, 0, -0.005, 0, 0, 0, 0, 0.22, 0.05);
    add(cyl, accent, 0.114, 0.092, 0.114, 0, 0.005, 0, 0, 0, 0, 0.55);
    add(cyl, id === 'water' ? 0x0284c7 : 0xb45309, 0.117, 0.024, 0.117, 0, -0.036, 0, 0, 0, 0, 0.5);
    add(cone, def.color, 0.1, 0.075, 0.1, 0, 0.135, 0, 0, 0, 0, 0.25);
    add(cyl, def.color, 0.05, 0.055, 0.05, 0, 0.168, 0, 0, 0, 0, 0.25);
    add(cyl, id === 'water' ? 0x0ea5e9 : 0xf8fafc, 0.064, 0.034, 0.064, 0, 0.2, 0, 0, 0, 0, 0.45);
    add(box, id === 'water' ? 0x0369a1 : 0x78350f, 0.06, 0.034, 0.01, 0, 0.005, 0.058, 0, 0, 0, 0.6);
  } else if (def.shape === 'can') {
    add(cyl, def.color, 0.1, 0.2, 0.1, 0, 0, 0, 0, 0, 0, 0.3, 0.35);
    add(cyl, silver, 0.092, 0.02, 0.092, 0, 0.102, 0, 0, 0, 0, 0.35, 0.6);
    add(cyl, silver, 0.092, 0.018, 0.092, 0, -0.102, 0, 0, 0, 0, 0.35, 0.6);
    add(cyl, accent, 0.104, 0.072, 0.104, 0, 0.022, 0, 0, 0, 0, 0.45);
    add(cyl, white, 0.104, 0.018, 0.104, 0, -0.036, 0, 0, 0, 0, 0.45);
    add(box, silver, 0.024, 0.01, 0.05, 0.012, 0.114, 0.01, 0, 0, 0, 0.35, 0.6);
    if (id === 'energy') {
      add(box, 0xfacc15, 0.03, 0.036, 0.012, -0.008, 0.036, 0.054, 0, 0, 0.35, 0.4, 0, 0xfacc15, 0.35);
      add(box, 0xfacc15, 0.03, 0.036, 0.012, 0.008, 0.008, 0.054, 0, 0, 0.35, 0.4, 0, 0xfacc15, 0.35);
    } else {
      add(box, white, 0.05, 0.03, 0.01, 0, 0.022, 0.056, 0, 0, 0, 0.5);
    }
  } else if (def.shape === 'carton') {
    add(box, 0xfef3c7, 0.12, 0.19, 0.12, 0, -0.005, 0, 0, 0, 0, 0.72);
    add(box, def.color, 0.124, 0.085, 0.124, 0, -0.02, 0, 0, 0, 0, 0.65);
    add(box, white, 0.085, 0.045, 0.01, 0, -0.02, 0.064, 0, 0, 0, 0.6);
    // Gable roof folded at the top
    add(box, 0xfef3c7, 0.121, 0.095, 0.012, 0, 0.13, 0.03, -0.71, 0, 0, 0.72);
    add(box, 0xfef3c7, 0.121, 0.095, 0.012, 0, 0.13, -0.03, 0.71, 0, 0, 0.72);
    add(box, def.color, 0.125, 0.022, 0.032, 0, 0.167, 0, 0, 0, 0, 0.65);
    add(cyl, white, 0.065, 0.022, 0.065, 0, 0.143, 0.036, 0.86, 0, 0, 0.5);
  } else if (def.shape === 'bag') {
    add(box, def.color, 0.2, 0.23, 0.07, 0, 0, 0, 0, 0, 0, 0.55);
    add(box, def.color, 0.165, 0.185, 0.086, 0, -0.005, 0, 0, 0, 0, 0.5);
    add(box, accent, 0.212, 0.022, 0.038, 0, 0.122, 0, 0, 0, 0, 0.55);
    add(box, accent, 0.212, 0.022, 0.038, 0, -0.122, 0, 0, 0, 0, 0.55);
    // Square brand badge with white stripe
    add(box, accent, 0.125, 0.06, 0.016, 0, 0.072, 0.042, 0, 0, 0, 0.5);
    add(box, white, 0.09, 0.02, 0.014, 0, 0.072, 0.05, 0, 0, 0, 0.5);
    if (id === 'chips') {
      for (const [cx, cy, cr] of [[-0.042, -0.04, 0.3], [0.034, -0.045, -0.35], [-0.004, -0.085, 0.12]] as const) {
        add(cyl, 0xd97706, 0.082, 0.012, 0.082, cx, cy, 0.045, Math.PI / 2, 0, cr, 0.6);
        add(cyl, 0xfde68a, 0.07, 0.014, 0.07, cx, cy, 0.05, Math.PI / 2, 0, cr, 0.55);
      }
    } else if (id === 'pretzels') {
      add(geos.torus, 0x92400e, 0.1, 0.1, 0.1, 0, -0.052, 0.05, 0, 0, 0, 0.65);
      add(geos.torus, 0xd97706, 0.078, 0.078, 0.1, 0, -0.052, 0.054, 0, 0, 0, 0.6);
      for (const [sx, sy] of [[-0.022, -0.03], [0.02, -0.07], [0.004, -0.018]] as const) {
        add(box, white, 0.012, 0.012, 0.012, sx, sy, 0.058, 0, 0, 0, 0.5);
      }
    } else if (id === 'trail_mix') {
      for (const [nx, ny, nz, nc] of [
        [-0.045, -0.036, 0.05, 0x92400e],
        [0.0, -0.05, 0.052, 0x4c1d95],
        [0.045, -0.034, 0.05, 0xfacc15],
        [-0.022, -0.085, 0.052, 0xef4444],
        [0.028, -0.088, 0.05, 0x6b8e23],
      ] as const) {
        add(sphere, nc, 0.032, 0.032, 0.024, nx, ny, nz, 0, 0, 0, 0.6);
      }
    } else {
      // Beef jerky: clear window with smoked strips
      add(box, 0xfee2e2, 0.12, 0.092, 0.014, 0, -0.048, 0.044, 0, 0, 0, 0.4);
      for (let i = 0; i < 3; i++) {
        add(box, i === 1 ? 0xb91c1c : 0x7f1d1d, 0.088, 0.02, 0.012, 0, -0.022 - i * 0.026, 0.053, 0, 0, i % 2 === 0 ? 0.18 : -0.18, 0.6);
      }
    }
  } else if (def.shape === 'box') {
    if (id === 'candy') {
      add(box, def.color, 0.13, 0.22, 0.046, 0, 0, 0, 0, 0, 0, 0.45);
      add(box, accent, 0.134, 0.07, 0.05, 0, 0.012, 0, 0, 0, 0, 0.45);
      add(box, white, 0.052, 0.052, 0.054, 0, 0.012, 0, 0, 0, Math.PI / 4, 0.45);
      add(box, def.color, 0.105, 0.022, 0.03, 0, 0.114, 0, 0, 0, 0, 0.5);
      add(box, def.color, 0.105, 0.022, 0.03, 0, -0.114, 0, 0, 0, 0, 0.5);
    } else if (id === 'donuts') {
      add(box, def.color, 0.23, 0.115, 0.16, 0, 0, 0, 0, 0, 0, 0.6);
      add(box, 0xfff7ed, 0.145, 0.088, 0.014, 0, 0, 0.08, 0, 0, 0, 0.6);
      add(cyl, 0xf59e0b, 0.075, 0.02, 0.075, -0.04, 0.002, 0.086, Math.PI / 2, 0, 0, 0.6);
      add(cyl, 0xf472b6, 0.042, 0.024, 0.042, -0.04, 0.002, 0.086, Math.PI / 2, 0, 0, 0.55);
      add(cyl, 0xf59e0b, 0.075, 0.02, 0.075, 0.04, 0.002, 0.086, Math.PI / 2, 0, 0, 0.6);
      add(cyl, 0x78350f, 0.042, 0.024, 0.042, 0.04, 0.002, 0.086, Math.PI / 2, 0, 0, 0.55);
      // Lid seam and one glazed donut on top
      add(box, def.color, 0.235, 0.02, 0.166, 0, 0.05, 0, 0, 0, 0, 0.6);
      add(geos.torus, 0xf59e0b, 0.085, 0.085, 0.085, 0.055, 0.072, 0.02, Math.PI / 2, 0, 0, 0.6);
      add(geos.torus, 0xffffff, 0.066, 0.062, 0.1, 0.055, 0.078, 0.02, Math.PI / 2, 0, 0, 0.45);
    } else {
      // Ice cream bar on a wooden stick
      add(box, 0xe7c58f, 0.036, 0.1, 0.02, 0, -0.138, 0, 0, 0, 0, 0.8);
      add(box, def.color, 0.1, 0.2, 0.044, 0, 0.005, 0, 0, 0, 0, 0.4);
      add(box, accent, 0.105, 0.062, 0.048, 0, 0.07, 0, 0, 0, 0, 0.4);
      add(box, white, 0.106, 0.014, 0.05, 0, 0.04, 0, 0, 0, 0, 0.45);
      add(box, white, 0.04, 0.036, 0.01, 0, -0.004, 0.026, 0, 0, 0, 0.5);
    }
  } else if (def.shape === 'roll') {
    if (id === 'hotdog') {
      // Split bun with a grilled sausage, mustard zigzag and ketchup line
      add(box, 0xeab676, 0.29, 0.06, 0.064, 0, -0.006, 0.036, 0, 0, 0, 0.8);
      add(box, 0xeab676, 0.29, 0.06, 0.064, 0, -0.006, -0.036, 0, 0, 0, 0.8);
      add(sphere, 0xeab676, 0.07, 0.064, 0.134, 0.146, -0.006, 0, 0, 0, 0, 0.8);
      add(sphere, 0xeab676, 0.07, 0.064, 0.134, -0.146, -0.006, 0, 0, 0, 0, 0.8);
      add(cyl, 0xa8552b, 0.074, 0.34, 0.074, 0, 0.034, 0, 0, 0, Math.PI / 2, 0.45);
      for (let i = 0; i < 5; i++) {
        add(box, 0xfacc15, 0.05, 0.014, 0.018, -0.1 + i * 0.05, 0.074, i % 2 === 0 ? 0.014 : -0.014, 0, i % 2 === 0 ? 0.5 : -0.5, 0, 0.5);
      }
      add(box, 0xdc2626, 0.24, 0.012, 0.016, 0, 0.073, -0.024, 0, 0, 0, 0.5);
    } else {
      // Breakfast burrito: tortilla roll, orange sleeve, foil end and grill marks
      add(cyl, 0xe8cfa4, 0.105, 0.25, 0.105, 0, 0, 0, 0, 0, Math.PI / 2, 0.8);
      add(cyl, accent, 0.111, 0.06, 0.111, 0.02, 0, 0, 0, 0, Math.PI / 2, 0.6);
      add(cyl, 0x9ca3af, 0.113, 0.062, 0.113, -0.108, 0, 0, 0, 0, Math.PI / 2, 0.3, 0.55);
      add(sphere, 0xe8cfa4, 0.07, 0.095, 0.095, 0.132, 0, 0, 0, 0, 0, 0.8);
      for (let i = 0; i < 3; i++) {
        add(box, 0x92400e, 0.02, 0.012, 0.06, -0.05 + i * 0.045, 0.053, 0, 0, 0, 0, 0.8);
      }
    }
  } else {
    // Pizza slice: cheese wedge with crust, pepperoni and a green pepper bit
    add(geos.pizza, def.color, 1, 1, 1, 0, 0.01, 0, 0, 0, 0, 0.55);
    add(box, 0xd99a4e, 0.215, 0.05, 0.052, 0, -0.148, 0, 0, 0, 0, 0.8);
    for (const [px, py] of [[-0.035, 0.03], [0.04, 0.0], [-0.012, -0.07], [0.045, -0.09]] as const) {
      add(cyl, 0xef4444, 0.05, 0.012, 0.05, px, py, 0.023, Math.PI / 2, 0, 0, 0.5);
    }
    add(box, 0x16a34a, 0.026, 0.026, 0.01, -0.042, -0.088, 0.021, 0, 0, 0.35, 0.6);
  }
  return g;
}

interface CheckoutFx {
  group: THREE.Group;
  storeParent: THREE.Object3D;
  itemsGroup: THREE.Group;
  scanner: THREE.Group;
  scannerTip: THREE.Object3D;
  scannerArm: THREE.Group | null;
  displayCtx: CanvasRenderingContext2D;
  displayTex: THREE.CanvasTexture;
  mats: THREE.Material[];
  mat: HandItemMat;
  lastItemWorld: THREE.Vector3;
  hasLastItem: boolean;
}

export function mountRoadTripEngine(
  canvas: HTMLCanvasElement,
  initial: {
    isPlaying: boolean;
    topSpeedCap: number;
    timeOfDay: TimeOfDay;
    weather: Weather;
    startLocation: Biome;
  },
  callbacks: GameCallbacks,
): RoadTripController {
  const isSoftwareGl = detectSoftwareGl();
  // Fresh random seed for each trip, also shown in the settings dock
  const pickWorldSeed = () => Math.floor(Math.random() * 900000) + 100000;
  setWorldSeed(pickWorldSeed());

  const input: InputState = {
    gas: false,
    brake: false,
    left: false,
    right: false,
    keyGas: false,
    keyBrake: false,
    keyLeft: false,
    keyRight: false,
  };

  let isPlaying = initial.isPlaying;
  let topSpeedCap = initial.topSpeedCap;
  let timeOfDay: TimeOfDay = initial.timeOfDay;
  let weather: Weather = initial.weather;

  const scene = new THREE.Scene();
  const skyColor = new THREE.Color(8898027);
  scene.background = skyColor;
  const fog = new THREE.Fog(8898027, 90, 260);
  scene.fog = fog;

  const width = canvas.clientWidth || 960;
  const height = canvas.clientHeight || 540;
  const camera = new THREE.PerspectiveCamera(48, width / height, 0.6, 300);

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: !isSoftwareGl,
    powerPreference: 'high-performance',
  });
  renderer.setSize(width, height, false);
  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 1.5));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.02;

  // Procedural studio environment map for realistic reflections on car paint, glass & chrome
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
  scene.environment = envTarget.texture;
  scene.environmentIntensity = 0.45;
  pmremGenerator.dispose();

  const maxAnisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  const assets = createSharedAssets(maxAnisotropy);

  const sharedGeos = new Set<THREE.BufferGeometry>([
    assets.boxGeo,
    assets.cylGeo,
    assets.coneGeo,
    assets.sphereGeo,
    assets.octagonGeo,
    assets.wheelGeo,
  ]);
  const sharedMats = new Set<THREE.Material>([
    assets.matAsphalt,
    assets.matSidewalk,
    assets.matCurb,
    assets.matGrass,
    assets.matCityPlaza,
    assets.matYellowLine,
    assets.matWhiteLine,
    assets.matWallWhite,
    assets.matWood,
    assets.matFoliage1,
    assets.matFoliage2,
    assets.matBrickRed,
    assets.matBrickBrown,
    assets.matStone,
    assets.matSlateRoof,
    assets.matGlassLit,
    assets.matNeonPink,
    assets.matNeonCyan,
    assets.matNeonGold,
    assets.matHydrant,
    assets.matPole,
    assets.matLampBulb,
    assets.matPorchLight,
    assets.matShopWindowGlow,
    assets.matWater,
    assets.matDriveway,
    assets.matSoil,
    assets.matMulch,
    assets.matLeafDark,
    assets.matLeafAutumn,
    assets.matRoofBrown,
    assets.matRoofTerracotta,
    assets.matStopFace,
    assets.matSignBack,
    assets.matSpeedLimit,
    assets.matPedCross,
    assets.matSignalRedOn,
    assets.matSignalRedOff,
    assets.matSignalGreenOn,
    assets.matSignalGreenOff,
    assets.carBodyMat,
    assets.carCabinMat,
    assets.carTrimMat,
    assets.wheelMat,
    assets.tailLightMat,
    assets.headLightMat,
    assets.polBlack,
    assets.polWhite,
    assets.sirenRedMat,
    assets.sirenBlueMat,
    assets.cloudMat,
    assets.birdBeakMat,
    assets.matLampPool,
    assets.matHeadlightBeam,
    assets.matStringLight,
    assets.matSprinklerWater,
    assets.matSolarPanel,
    assets.matBatchMatte,
  ]);

  const handleContextLost = (e: Event) => {
    e.preventDefault();
    callbacks.onContextLost?.();
  };
  const handleContextRestored = () => {
    callbacks.onContextRestored?.();
  };
  canvas.addEventListener('webglcontextlost', handleContextLost);
  canvas.addEventListener('webglcontextrestored', handleContextRestored);

  const eventRaycaster = new THREE.Raycaster();
  const eventPointer = new THREE.Vector2();
  function finishSuburbEvent(ev: SuburbEventRecord) {
    audio.unlock();
    ev.active = false;
    ev.resolved = true;
    ev.resolveAnim = 0;
    if (ev.coaxBar) ev.coaxBar.group.visible = false;
    if (ev.homeRing) ev.homeRing.visible = false;
    if (ev.beacon) ev.beacon.visible = false;
    resolvedEventIds.add(ev.id);
    sim.money += ev.reward;
    sim.eventToast = ev.doneMessage;
    sim.eventToastTimer = 3.8;
    audio.playRewardChime();
    for (let sp = 0; sp < 14; sp++) {
      const ang = (sp / 14) * Math.PI * 2;
      spawnParticle(
        ev.worldX + Math.cos(ang) * 0.45,
        1.45,
        ev.worldZ + Math.sin(ang) * 0.45,
        Math.cos(ang) * 1.4,
        1.8 + Math.random() * 1.2,
        Math.sin(ang) * 1.4,
        0.98,
        0.82,
        0.26,
        0.85,
      );
    }
  }
  function burstItemSparkles(wx: number, wy: number, wz: number, r = 0.98, g = 0.85, b = 0.35) {
    for (let sp = 0; sp < 7; sp++) {
      const ang = (sp / 7) * Math.PI * 2;
      spawnParticle(wx, wy, wz, Math.cos(ang) * 0.9, 1.3 + Math.random() * 0.6, Math.sin(ang) * 0.9, r, g, b, 0.55);
    }
  }
  function tryCatCoax(ev: SuburbEventRecord) {
    const bar = ev.coaxBar;
    if (!bar) return false;
    audio.unlock();
    if (Math.abs(bar.pos - bar.zoneCenter) <= bar.zoneHalf) {
      ev.progress += 1;
      const stepT = ev.progress / ev.goal;
      ev.subject.position.set(
        ev.subjectStartX + (ev.subjectEndX - ev.subjectStartX) * stepT,
        ev.subjectStartY + (ev.subjectEndY - ev.subjectStartY) * stepT + 0.35,
        ev.subjectStartZ + (ev.subjectEndZ - ev.subjectStartZ) * stepT,
      );
      burstItemSparkles(
        ev.houseWorldX + ev.subject.position.x * ev.houseCos + ev.subject.position.z * ev.houseSin,
        ev.subject.position.y + 0.3,
        ev.houseWorldZ - ev.subject.position.x * ev.houseSin + ev.subject.position.z * ev.houseCos,
        0.35,
        0.95,
        0.62,
      );
      if (ev.progress >= ev.goal) {
        finishSuburbEvent(ev);
      } else {
        // Shift and tighten sweet-spot slightly for next step
        bar.zoneCenter = ev.progress === 1 ? 0.64 : 0.36;
        bar.zoneHalf = ev.progress === 1 ? 0.145 : 0.125;
        bar.zone.position.x = (bar.zoneCenter - 0.5) * 2.24;
        bar.zone.scale.x = 2.24 * bar.zoneHalf * 2;
      }
      return true;
    }
    // Gentle miss puff — keep bar moving so player tries again immediately
    burstItemSparkles(ev.worldX, 3.2, ev.worldZ, 0.98, 0.52, 0.42);
    return true;
  }
  const handleCanvasPointerDown = (e: PointerEvent) => {
    if (!foot.active) return;
    const activeEv = suburbEvents.find((ev) => ev.active && !ev.resolved && ev.owner.parent);
    if (!activeEv) return;
    if (activeEv.kind === 'cat_tree') {
      tryCatCoax(activeEv);
      return;
    }
    if (!activeEv.pickupItems) return;
    const rect = canvas.getBoundingClientRect();
    eventPointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    eventPointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    eventRaycaster.setFromCamera(eventPointer, camera);
    for (const item of activeEv.pickupItems) {
      if (item.collected) continue;
      if (eventRaycaster.intersectObject(item.mesh, true).length > 0) {
        item.collected = true;
        item.mesh.visible = false;
        activeEv.progress += 1;
        audio.unlock();
        burstItemSparkles(item.worldX, 0.85, item.worldZ);
        if (activeEv.progress >= activeEv.goal) finishSuburbEvent(activeEv);
        break;
      }
    }
  };
  canvas.addEventListener('pointerdown', handleCanvasPointerDown);

  const ro = new ResizeObserver((entries) => {
    for (const entry of entries) {
      const w = Math.max(200, Math.floor(entry.contentRect.width));
      const h = Math.max(120, Math.floor(entry.contentRect.height));
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    }
  });
  ro.observe(canvas);

  const hemiLight = new THREE.HemisphereLight(0xe4eefb, 0x5c6268, 0.88);
  scene.add(hemiLight);
  const sunLight = new THREE.DirectionalLight(0xfff4e0, 1.38);
  sunLight.position.set(60, 110, 45);
  scene.add(sunLight);

  const audio = createRoadTripAudio();
  const unlockAudio = () => audio.unlock();
  window.addEventListener('pointerdown', unlockAudio, { once: true, passive: true });
  window.addEventListener('keydown', unlockAudio, { once: true, passive: true });

  const {
    group: playerCar,
    bodyGroup: playerBody,
    wheels: playerWheels,
    headlightBeams,
  } = buildPlayerCar(assets);
  // Subtle warm headlight illumination on nearby curbs, signs, and cars at sunset/night
  const headlightPoint = new THREE.PointLight(16768672, 0, 26, 1.5);
  headlightPoint.position.set(0, 1.25, 5.2);
  playerCar.add(headlightPoint);
  scene.add(playerCar);

  // Controllable player avatar when stepping out of the car
  const playerAvatar = buildPedestrianMesh(assets, 6);
  const footRingGeo = new THREE.RingGeometry(0.42, 0.56, 24);
  footRingGeo.rotateX(-Math.PI / 2);
  const footRingMat = new THREE.MeshBasicMaterial({
    color: 5946623,
    transparent: true,
    opacity: 0.65,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const footRing = new THREE.Mesh(footRingGeo, footRingMat);
  footRing.position.set(0, 0.04, 0);
  playerAvatar.group.add(footRing);
  playerAvatar.group.visible = false;
  scene.add(playerAvatar.group);
  // Held item slot in the right hand: each hotbar item gets its own 3D model (cup, bottle, can, bag, pizza...)
  const heldModelGeos: HeldModelGeos = {
    cup: new THREE.CylinderGeometry(0.062, 0.042, 0.17, 12),
    torus: new THREE.TorusGeometry(0.5, 0.2, 8, 16),
    pizza: (() => {
      const shape = new THREE.Shape();
      shape.moveTo(0, 0.18);
      shape.lineTo(0.11, -0.12);
      shape.quadraticCurveTo(0, -0.185, -0.11, -0.12);
      shape.closePath();
      const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.035, bevelEnabled: false });
      geo.translate(0, 0, -0.0175);
      return geo;
    })(),
  };
  const handItemMatCache = new Map<string, THREE.MeshStandardMaterial>();
  const handMat: HandItemMat = (hex, rough = 0.55, metal = 0, emissive = 0, emissiveIntensity = 0) => {
    const key = `${hex}-${rough}-${metal}-${emissive}-${emissiveIntensity}`;
    let m = handItemMatCache.get(key);
    if (!m) {
      m = new THREE.MeshStandardMaterial({ color: hex, roughness: rough, metalness: metal });
      if (emissive) {
        m.emissive.setHex(emissive);
        m.emissiveIntensity = emissiveIntensity;
      }
      handItemMatCache.set(key, m);
    }
    return m;
  };
  const heldItem = new THREE.Group();
  heldItem.position.set(0, -0.56, 0.07);
  playerAvatar.rightArm.add(heldItem);
  heldItem.visible = false;
  const handItemModels = new Map<ItemId, THREE.Group>();
  let shownHandItem: ItemId | null = null;

  // Red barcode-scanner laser used during cashier checkout
  const checkoutBeamMat = new THREE.MeshBasicMaterial({
    color: 0xef4444,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
  });
  const checkoutBeam = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 6), checkoutBeamMat);
  checkoutBeam.visible = false;
  scene.add(checkoutBeam);
  const checkoutScreenGeo = new THREE.PlaneGeometry(1, 1);

  // Hand-held red Quick Mart shopping basket (fills with visible 3D food items!)
  const heldBasket = new THREE.Group();
  const basketRedMat = new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.5 });
  const basketDarkMat = new THREE.MeshStandardMaterial({ color: 0x7f1d1d, roughness: 0.72 });
  const basketHandleMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.55 });
  const basketFloor = new THREE.Mesh(assets.boxGeo, basketDarkMat);
  basketFloor.scale.set(0.56, 0.04, 0.38);
  basketFloor.position.set(0, -0.14, 0);
  heldBasket.add(basketFloor);
  for (const sz of [-0.18, 0.18]) {
    const wallFB = new THREE.Mesh(assets.boxGeo, basketRedMat);
    wallFB.scale.set(0.58, 0.24, 0.035);
    wallFB.position.set(0, -0.02, sz);
    heldBasket.add(wallFB);
    const rimFB = new THREE.Mesh(assets.boxGeo, basketRedMat);
    rimFB.scale.set(0.62, 0.04, 0.055);
    rimFB.position.set(0, 0.1, sz);
    heldBasket.add(rimFB);
  }
  for (const sx of [-0.28, 0.28]) {
    const wallLR = new THREE.Mesh(assets.boxGeo, basketRedMat);
    wallLR.scale.set(0.035, 0.24, 0.38);
    wallLR.position.set(sx, -0.02, 0);
    heldBasket.add(wallLR);
    const rimLR = new THREE.Mesh(assets.boxGeo, basketRedMat);
    rimLR.scale.set(0.055, 0.04, 0.42);
    rimLR.position.set(sx, 0.1, 0);
    heldBasket.add(rimLR);
  }
  for (const hx of [-0.16, 0.16]) {
    const hPost = new THREE.Mesh(assets.boxGeo, basketHandleMat);
    hPost.scale.set(0.03, 0.18, 0.03);
    hPost.position.set(hx, 0.18, 0);
    heldBasket.add(hPost);
  }
  const hGrip = new THREE.Mesh(assets.boxGeo, basketHandleMat);
  hGrip.scale.set(0.36, 0.032, 0.045);
  hGrip.position.set(0, 0.26, 0);
  heldBasket.add(hGrip);
  const basketItemsGroup = new THREE.Group();
  heldBasket.add(basketItemsGroup);
  heldBasket.position.set(0.04, -0.68, 0.12);
  heldBasket.rotation.x = 0.68;
  playerAvatar.leftArm.add(heldBasket);
  heldBasket.visible = false;

  // Hand-held gas pump nozzle, fuel door and flexible hose to the pump
  const gasNozzleHeld = new THREE.Group();
  const nozzleMetalMat = new THREE.MeshStandardMaterial({ color: 15264204, roughness: 0.55, metalness: 0.2 });
  const nozzleGripMat = new THREE.MeshStandardMaterial({ color: 2163724, roughness: 0.75 });
  const nozzleBody = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.32, 0.13), nozzleMetalMat);
  nozzleBody.position.set(0, -0.1, 0);
  gasNozzleHeld.add(nozzleBody);
  const nozzleSpout = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.34, 8), nozzleMetalMat);
  nozzleSpout.rotation.x = Math.PI / 2;
  nozzleSpout.position.set(0, 0.02, 0.2);
  gasNozzleHeld.add(nozzleSpout);
  const nozzleGrip = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.2, 0.065), nozzleGripMat);
  nozzleGrip.position.set(0, -0.3, -0.02);
  nozzleGrip.rotation.x = 0.25;
  gasNozzleHeld.add(nozzleGrip);
  gasNozzleHeld.position.set(0, -0.56, 0.07);
  gasNozzleHeld.rotation.x = 0.95;
  playerAvatar.rightArm.add(gasNozzleHeld);
  gasNozzleHeld.visible = false;

  const GAS_HOSE_SEGS = 14;
  const gasHosePositions = new Float32Array((GAS_HOSE_SEGS + 1) * 3);
  const gasHoseGeo = new THREE.BufferGeometry();
  gasHoseGeo.setAttribute('position', new THREE.BufferAttribute(gasHosePositions, 3));
  const gasHose = new THREE.Line(gasHoseGeo, new THREE.LineBasicMaterial({ color: 1644825 }));
  gasHose.frustumCulled = false;
  gasHose.visible = false;
  scene.add(gasHose);

  // Gas pump refueling state
  const GAS_PRICE_PER_PCT = 0.25;
  type NozzleState = 'none' | 'carried' | 'inserted';
  let nozzleState: NozzleState = 'none';
  let nozzleMarker: WorldInteractable['marker'] | null = null;
  let gasSessionCost = 0;
  let gasFullNotified = false;
  const nozzleOrigin = new THREE.Vector3();
  const nozzleTmp = new THREE.Vector3();
  const nozzleHole = { x: 0, y: 0, z: 0 };
  const FUEL_LOCAL_X = 1.04;
  const FUEL_LOCAL_Z = -1.35;
  const FUEL_LOCAL_Y = 0.8;
  const fuelHoleWorld = () => {
    const ch = Math.cos(sim.heading);
    const sh = Math.sin(sim.heading);
    nozzleHole.x = sim.x + ch * FUEL_LOCAL_X + sh * FUEL_LOCAL_Z;
    nozzleHole.y = FUEL_LOCAL_Y;
    nozzleHole.z = sim.z - sh * FUEL_LOCAL_X + ch * FUEL_LOCAL_Z;
    return nozzleHole;
  };
  const hideGasNozzle = () => {
    nozzleState = 'none';
    nozzleMarker = null;
    gasSessionCost = 0;
    gasFullNotified = false;
    gasHose.visible = false;
    gasNozzleHeld.visible = false;
    sim.isRefueling = false;
  };
  const finishGas = (full: boolean) => {
    const paid = gasSessionCost;
    const percent = Math.round(sim.fuel);
    hideGasNozzle();
    if (sim.routingToGas) {
      sim.routingToGas = false;
      rebuildGpsRoute(sim.x, sim.z, sim.heading, false);
    }
    if (full) audio.playRefuelComplete();
    sim.eventToast = full
      ? `Tank full · Paid $${paid.toFixed(2)}`
      : `Gas pump hung up · Paid $${paid.toFixed(2)} (${percent}%)`;
    sim.eventToastTimer = 3.2;
  };
  const updateGasNozzle = (dt: number) => {
    if (nozzleState === 'none') {
      sim.isRefueling = false;
      gasHose.visible = false;
      gasNozzleHeld.visible = false;
      return;
    }
    if (!nozzleMarker || !nozzleMarker.parent) {
      hideGasNozzle();
      return;
    }
    nozzleMarker.getWorldPosition(nozzleTmp);
    nozzleOrigin.set(nozzleTmp.x, nozzleTmp.y + 0.85, nozzleTmp.z);
    let bx: number;
    let by: number;
    let bz: number;
    if (nozzleState === 'carried') {
      playerAvatar.group.updateWorldMatrix(true, true);
      gasNozzleHeld.getWorldPosition(nozzleTmp);
      bx = nozzleTmp.x;
      by = nozzleTmp.y;
      bz = nozzleTmp.z;
    } else {
      const hole = fuelHoleWorld();
      bx = hole.x;
      by = hole.y;
      bz = hole.z;
    }
    // Sagging hose curve from the pump to the hand or the car fuel door
    const midX = (nozzleOrigin.x + bx) / 2;
    const midZ = (nozzleOrigin.z + bz) / 2;
    const sagY = Math.max(0.38, Math.min(nozzleOrigin.y, by) - 1.05);
    for (let i = 0; i <= GAS_HOSE_SEGS; i++) {
      const t = i / GAS_HOSE_SEGS;
      const u = 1 - t;
      gasHosePositions[i * 3] = u * u * nozzleOrigin.x + 2 * u * t * midX + t * t * bx;
      gasHosePositions[i * 3 + 1] = u * u * nozzleOrigin.y + 2 * u * t * sagY + t * t * by;
      gasHosePositions[i * 3 + 2] = u * u * nozzleOrigin.z + 2 * u * t * midZ + t * t * bz;
    }
    gasHoseGeo.attributes.position.needsUpdate = true;
    gasHose.visible = true;
    gasNozzleHeld.visible = nozzleState === 'carried';

    if (nozzleState !== 'inserted') {
      sim.isRefueling = false;
      return;
    }
    // The nozzle stays in the tank until you press E. Fuel flows slowly.
    const room = 100 - sim.fuel;
    if (room <= 0.05) {
      sim.isRefueling = false;
      if (!gasFullNotified) {
        gasFullNotified = true;
        audio.playRefuelComplete();
        sim.eventToast = `Tank full · Paid $${gasSessionCost.toFixed(2)} · Press E to take the pump out`;
        sim.eventToastTimer = 4.0;
        if (sim.routingToGas) {
          sim.routingToGas = false;
          rebuildGpsRoute(sim.x, sim.z, sim.heading, false);
        }
      }
      return;
    }
    if (sim.money <= 0.005) {
      sim.isRefueling = false;
      if (!gasFullNotified) {
        gasFullNotified = true;
        sim.eventToast = `Out of money · Paid $${gasSessionCost.toFixed(2)} · Press E to take the pump out`;
        sim.eventToastTimer = 4.0;
      }
      return;
    }
    let add = Math.min(room, 5 * dt);
    const affordable = sim.money / GAS_PRICE_PER_PCT;
    if (add > affordable) add = affordable;
    if (add > 0) {
      const cost = add * GAS_PRICE_PER_PCT;
      sim.fuel = Math.min(100, sim.fuel + add);
      sim.money = Math.max(0, sim.money - cost);
      gasSessionCost += cost;
      sim.isRefueling = true;
      sim.eventToast = `Pumping gas · $${gasSessionCost.toFixed(2)} · Tank ${Math.round(sim.fuel)}%`;
      sim.eventToastTimer = 0.5;
    }
    if (sim.fuel >= 99.95) {
      sim.fuel = 100;
      sim.isRefueling = false;
      if (!gasFullNotified) {
        gasFullNotified = true;
        audio.playRefuelComplete();
        sim.eventToast = `Tank full · Paid $${gasSessionCost.toFixed(2)} · Press E to take the pump out`;
        sim.eventToastTimer = 4.0;
        if (sim.routingToGas) {
          sim.routingToGas = false;
          rebuildGpsRoute(sim.x, sim.z, sim.heading, false);
        }
      }
    }
  };

  const foot = {
    active: false,
    x: 0,
    z: 0,
    y: 0,
    vy: 0,
    onGround: true,
    heading: Math.PI,
    speed: 0,
    phase: 0,
    ridingSwing: null as SwingingSeat | null,
    seated: null as { x: number; y: number; z: number; rotY: number } | null,
  };
  const avatarLeftKnee = playerAvatar.leftLeg.userData.knee as THREE.Group | undefined;
  const avatarRightKnee = playerAvatar.rightLeg.userData.knee as THREE.Group | undefined;
  const resetKnees = () => {
    if (avatarLeftKnee) avatarLeftKnee.rotation.x = 0;
    if (avatarRightKnee) avatarRightKnee.rotation.x = 0;
  };
  // Hotbar inventory: 10 slots, keys 1-9 and 0
  const inventory: ({ id: ItemId } | null)[] = Array.from({ length: 10 }, () => null);
  let equippedSlot = -1;
  const itemName = (id: ItemId) => STORE_ITEMS[id]?.name ?? 'Item';

  // Quick Mart shopping basket state (up to 10 items carried visibly to the cashier!)
  let hasBasket = false;
  const basketItems: ItemId[] = [];
  const basketItemMats = new Map<number, THREE.MeshStandardMaterial>();
  const getBasketMat = (hex: number) => {
    let m = basketItemMats.get(hex);
    if (!m) {
      m = new THREE.MeshStandardMaterial({ color: hex, roughness: 0.55 });
      basketItemMats.set(hex, m);
    }
    return m;
  };
  const syncBasketVisuals = () => {
    heldBasket.visible = hasBasket;
    while (basketItemsGroup.children.length > 0) {
      basketItemsGroup.remove(basketItemsGroup.children[0]);
    }
    for (let i = 0; i < basketItems.length; i++) {
      const def = STORE_ITEMS[basketItems[i]];
      const mat = getBasketMat(def.color);
      const col = i % 5;
      const row = Math.floor(i / 5);
      const bx = -0.18 + col * 0.09;
      const bz = -0.075 + row * 0.13;
      let mesh: THREE.Mesh;
      if (def.shape === 'cup' || def.shape === 'can' || def.shape === 'bottle') {
        mesh = new THREE.Mesh(assets.cylGeo, mat);
        mesh.scale.set(
          def.shape === 'bottle' ? 0.075 : 0.085,
          def.shape === 'bottle' ? 0.22 : 0.17,
          def.shape === 'bottle' ? 0.075 : 0.085,
        );
        mesh.position.set(bx, -0.02, bz);
      } else if (def.shape === 'roll') {
        mesh = new THREE.Mesh(assets.cylGeo, mat);
        mesh.scale.set(0.065, 0.16, 0.065);
        mesh.rotation.z = Math.PI / 2;
        mesh.position.set(bx, -0.06, bz);
      } else if (def.shape === 'wedge') {
        mesh = new THREE.Mesh(assets.coneGeo, mat);
        mesh.scale.set(0.11, 0.16, 0.06);
        mesh.rotation.x = Math.PI / 2;
        mesh.position.set(bx, -0.04, bz);
      } else if (def.shape === 'bag') {
        mesh = new THREE.Mesh(assets.boxGeo, mat);
        mesh.scale.set(0.1, 0.19, 0.065);
        mesh.position.set(bx, -0.01, bz);
        mesh.rotation.z = (i % 2 === 0 ? 1 : -1) * 0.12;
      } else {
        mesh = new THREE.Mesh(assets.boxGeo, mat);
        mesh.scale.set(0.11, 0.14, 0.1);
        mesh.position.set(bx, -0.04, bz);
      }
      basketItemsGroup.add(mesh);
      if (def.accent !== undefined) {
        const cap = new THREE.Mesh(assets.boxGeo, getBasketMat(def.accent));
        cap.scale.set(0.06, 0.025, 0.06);
        cap.position.set(bx, def.shape === 'bottle' ? 0.095 : 0.065, bz);
        basketItemsGroup.add(cap);
      }
    }
  };
  const clearBasket = () => {
    basketItems.length = 0;
    hasBasket = false;
    syncBasketVisuals();
  };
  const basketTotal = () => basketItems.reduce((sum, id) => sum + (STORE_ITEMS[id]?.price ?? 0), 0);
  // Each hotbar item shows its own real model in the player's right hand
  const syncHeldItemVisual = () => {
    const item = equippedSlot >= 0 ? inventory[equippedSlot] : null;
    const id = item ? item.id : null;
    if (shownHandItem === id) return;
    shownHandItem = id;
    for (const [mid, model] of handItemModels) model.visible = mid === id;
    if (!id) return;
    let model = handItemModels.get(id);
    if (!model) {
      model = buildStoreItemModel(assets, id, handMat, heldModelGeos);
      model.visible = false;
      heldItem.add(model);
      handItemModels.set(id, model);
    }
    model.visible = true;
  };

  // ---- Quick Mart cashier checkout: the cashier scans each item, then the player pays ----
  // Local store layout (same space as the checkout counter props in worldBuilder.ts)
  const CASHIER_COUNTER_TOP_Y = 1.47; // floorY 0.28 + counter top 1.19
  const CHECKOUT_SCAN_TIME = 0.85;
  const checkoutScanned: ItemId[] = [];
  let checkoutStage: 'idle' | 'scanning' | 'pay' = 'idle';
  let checkoutTimer = 0;
  let checkoutFlash = 0;
  let checkoutThankTimer = 0;
  let checkoutFx: CheckoutFx | null = null;
  const checkoutVecA = new THREE.Vector3();
  const checkoutVecB = new THREE.Vector3();
  const checkoutVecDir = new THREE.Vector3();
  const checkoutUpVec = new THREE.Vector3(0, 1, 0);
  const checkoutTotal = () => checkoutScanned.reduce((sum, id) => sum + (STORE_ITEMS[id]?.price ?? 0), 0);
  const findCashierNpc = () => seatedBenchNpcs.find((n) => n.idleKind === 'cashier' && !!n.mesh.parent) ?? null;
  const storeFxInScene = (fx: CheckoutFx) => {
    let cur: THREE.Object3D | null = fx.storeParent;
    while (cur) {
      if (cur === scene) return true;
      cur = cur.parent;
    }
    return false;
  };
  const drawCheckoutDisplay = (
    mode: 'idle' | 'scan' | 'item' | 'pay' | 'paid',
    def: StoreItemDef | undefined,
    total: number,
  ) => {
    if (!checkoutFx) return;
    const ctx = checkoutFx.displayCtx;
    const W = 512;
    const H = 320;
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#0b1220';
    ctx.fillRect(0, 0, W, H);
    // Green store header
    ctx.fillStyle = '#15803d';
    ctx.fillRect(0, 0, W, 58);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#fef08a';
    ctx.font = 'bold 30px system-ui, sans-serif';
    ctx.fillText('QUICK MART', 20, 30);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#dcfce7';
    ctx.font = 'bold 17px system-ui, sans-serif';
    ctx.fillText(CITY_NAME.toUpperCase(), W - 20, 30);
    // Bottom total bar
    ctx.fillStyle = mode === 'pay' ? '#facc15' : mode === 'paid' ? '#22c55e' : '#1e293b';
    ctx.fillRect(0, H - 66, W, 66);
    ctx.textAlign = 'left';
    ctx.font = 'bold 22px system-ui, sans-serif';
    ctx.fillStyle = mode === 'pay' ? '#422006' : mode === 'paid' ? '#052e16' : '#94a3b8';
    ctx.fillText(mode === 'paid' ? 'PAID' : 'TOTAL', 22, H - 32);
    ctx.textAlign = 'right';
    ctx.font = 'bold 40px system-ui, sans-serif';
    ctx.fillStyle = mode === 'pay' ? '#422006' : mode === 'paid' ? '#052e16' : '#fef08a';
    ctx.fillText(`$${total}`, W - 22, H - 31);
    // Main area
    ctx.textAlign = 'center';
    const midX = W / 2;
    const fit = (text: string, maxW: number, size: number, weight = 'bold') => {
      let sizeNow = size;
      ctx.font = `${weight} ${sizeNow}px system-ui, sans-serif`;
      while (sizeNow > 14 && ctx.measureText(text).width > maxW) {
        sizeNow -= 2;
        ctx.font = `${weight} ${sizeNow}px system-ui, sans-serif`;
      }
    };
    if (mode === 'idle') {
      ctx.fillStyle = '#fef08a';
      ctx.font = 'bold 52px system-ui, sans-serif';
      ctx.fillText('WELCOME!', midX, 126);
      ctx.fillStyle = '#e2e8f0';
      fit('Cashier is ready to ring you up', 460, 26, '600');
      ctx.fillText('Cashier is ready to ring you up', midX, 186);
    } else if (mode === 'scan') {
      ctx.fillStyle = '#7dd3fc';
      ctx.font = 'bold 46px system-ui, sans-serif';
      ctx.fillText('SCANNING…', midX, 132);
      ctx.fillStyle = '#e2e8f0';
      ctx.font = '600 24px system-ui, sans-serif';
      ctx.fillText('One moment please', midX, 188);
    } else if (mode === 'item' && def) {
      ctx.fillStyle = '#94a3b8';
      ctx.font = 'bold 20px system-ui, sans-serif';
      ctx.fillText('LAST ITEM', midX, 84);
      ctx.fillStyle = '#f8fafc';
      fit(def.name, 460, 44);
      ctx.fillText(def.name, midX, 130);
      ctx.fillStyle = '#fef08a';
      ctx.font = 'bold 44px system-ui, sans-serif';
      ctx.fillText(`$${def.price}`, midX, 190);
    } else if (mode === 'pay') {
      ctx.fillStyle = '#4ade80';
      ctx.font = 'bold 28px system-ui, sans-serif';
      ctx.fillText('TOTAL DUE', midX, 88);
      ctx.fillStyle = '#fef08a';
      ctx.font = 'bold 76px system-ui, sans-serif';
      ctx.fillText(`$${total}`, midX, 152);
      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 24px system-ui, sans-serif';
      ctx.fillText('PRESS E TO PAY', midX, 214);
    } else if (mode === 'paid') {
      ctx.fillStyle = '#4ade80';
      ctx.font = 'bold 52px system-ui, sans-serif';
      ctx.fillText('THANK YOU!', midX, 126);
      ctx.fillStyle = '#e2e8f0';
      ctx.font = '600 26px system-ui, sans-serif';
      ctx.fillText('Have a safe trip!', midX, 186);
    }
    checkoutFx.displayTex.needsUpdate = true;
  };
  const attachCashierScanner = (fx: CheckoutFx, npc: SeatedBenchNpc | null) => {
    if (fx.scanner.parent) fx.scanner.parent.remove(fx.scanner);
    fx.scannerArm = null;
    if (npc) {
      npc.rightArm.add(fx.scanner);
      fx.scannerArm = npc.rightArm;
    }
  };
  const dropCheckoutFx = () => {
    if (!checkoutFx) return;
    if (checkoutFx.scanner.parent) checkoutFx.scanner.parent.remove(checkoutFx.scanner);
    scene.remove(checkoutFx.group);
    for (const m of checkoutFx.mats) m.dispose();
    checkoutFx.displayTex.dispose();
    checkoutFx = null;
    checkoutBeam.visible = false;
  };
  const clearCheckoutCounterItems = () => {
    if (!checkoutFx) return;
    while (checkoutFx.itemsGroup.children.length > 0) {
      checkoutFx.itemsGroup.remove(checkoutFx.itemsGroup.children[0]);
    }
    checkoutFx.hasLastItem = false;
  };
  const ensureCheckoutFx = (marker: THREE.Object3D, npc: SeatedBenchNpc | null) => {
    const storeParent = marker.parent;
    if (!storeParent) return;
    if (checkoutFx && checkoutFx.storeParent === storeParent) {
      if (npc && checkoutFx.scannerArm !== npc.rightArm) attachCashierScanner(checkoutFx, npc);
      return;
    }
    dropCheckoutFx();
    storeParent.updateWorldMatrix(true, false);
    const storePos = new THREE.Vector3();
    const storeQuat = new THREE.Quaternion();
    const storeScale = new THREE.Vector3();
    storeParent.matrixWorld.decompose(storePos, storeQuat, storeScale);
    const group = new THREE.Group();
    group.position.copy(storePos);
    group.quaternion.copy(storeQuat);
    group.scale.copy(storeScale);
    scene.add(group);
    const mats: THREE.Material[] = [];
    const matCache = new Map<string, THREE.MeshStandardMaterial>();
    const mat: HandItemMat = (hex, rough = 0.55, metal = 0, emissive = 0, emissiveIntensity = 0) => {
      const key = `${hex}-${rough}-${metal}-${emissive}-${emissiveIntensity}`;
      let m = matCache.get(key);
      if (!m) {
        m = new THREE.MeshStandardMaterial({ color: hex, roughness: rough, metalness: metal });
        if (emissive) {
          m.emissive.setHex(emissive);
          m.emissiveIntensity = emissiveIntensity;
        }
        matCache.set(key, m);
        mats.push(m);
      }
      return m;
    };
    // Customer-facing register display on the counter
    const dispBase = new THREE.Group();
    dispBase.position.set(-10.0, CASHIER_COUNTER_TOP_Y, -9.42);
    group.add(dispBase);
    const baseMesh = new THREE.Mesh(assets.boxGeo, mat(0x1e293b, 0.6));
    baseMesh.scale.set(0.3, 0.026, 0.22);
    baseMesh.position.set(0, 0.013, -0.04);
    dispBase.add(baseMesh);
    const neck = new THREE.Mesh(assets.boxGeo, mat(0x334155, 0.5));
    neck.scale.set(0.07, 0.16, 0.055);
    neck.position.set(0, 0.09, -0.06);
    dispBase.add(neck);
    const screenPivot = new THREE.Group();
    screenPivot.position.set(0, 0.28, 0);
    screenPivot.rotation.x = -0.3;
    dispBase.add(screenPivot);
    const bezel = new THREE.Mesh(assets.boxGeo, mat(0x0f172a, 0.55));
    bezel.scale.set(0.58, 0.385, 0.045);
    bezel.position.set(0, 0, -0.026);
    screenPivot.add(bezel);
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 320;
    const displayCtx = canvas.getContext('2d') as CanvasRenderingContext2D;
    const displayTex = new THREE.CanvasTexture(canvas);
    displayTex.colorSpace = THREE.SRGBColorSpace;
    displayTex.anisotropy = Math.min(4, maxAnisotropy);
    const screenMat = new THREE.MeshStandardMaterial({
      map: displayTex,
      emissive: 0xffffff,
      emissiveMap: displayTex,
      emissiveIntensity: 0.7,
      roughness: 0.4,
    });
    mats.push(screenMat);
    const screen = new THREE.Mesh(checkoutScreenGeo, screenMat);
    screen.scale.set(0.52, 0.325, 1);
    screen.position.set(0, 0, -0.002);
    screenPivot.add(screen);
    // Handheld barcode scanner for the cashier
    const scanner = new THREE.Group();
    scanner.position.set(0, -0.56, 0.08);
    scanner.visible = false;
    const sBody = new THREE.Mesh(assets.boxGeo, mat(0x111827, 0.55));
    sBody.scale.set(0.07, 0.055, 0.17);
    sBody.position.set(0, 0.015, 0.03);
    scanner.add(sBody);
    const sGrip = new THREE.Mesh(assets.boxGeo, mat(0x1f2937, 0.65));
    sGrip.scale.set(0.05, 0.13, 0.06);
    sGrip.position.set(0, -0.045, -0.02);
    sGrip.rotation.x = -0.18;
    scanner.add(sGrip);
    const sWindow = new THREE.Mesh(assets.boxGeo, mat(0xef4444, 0.35, 0, 0xef4444, 0.9));
    sWindow.scale.set(0.055, 0.03, 0.014);
    sWindow.position.set(0, 0.015, 0.118);
    scanner.add(sWindow);
    const sLed = new THREE.Mesh(assets.boxGeo, mat(0x22c55e, 0.4, 0, 0x22c55e, 0.8));
    sLed.scale.set(0.02, 0.012, 0.02);
    sLed.position.set(0.045, 0.02, 0.03);
    scanner.add(sLed);
    const scannerTip = new THREE.Object3D();
    scannerTip.position.set(0, 0.015, 0.13);
    scanner.add(scannerTip);
    const itemsGroup = new THREE.Group();
    group.add(itemsGroup);
    checkoutFx = {
      group,
      storeParent,
      itemsGroup,
      scanner,
      scannerTip,
      scannerArm: null,
      displayCtx,
      displayTex,
      mats,
      mat,
      lastItemWorld: new THREE.Vector3(),
      hasLastItem: false,
    };
    attachCashierScanner(checkoutFx, npc);
    drawCheckoutDisplay('idle', undefined, 0);
  };
  const addScannedItemToCounter = (id: ItemId, index: number) => {
    if (!checkoutFx) return;
    const model = buildStoreItemModel(assets, id, checkoutFx.mat, heldModelGeos);
    model.scale.setScalar(1.05);
    model.rotation.y = (((index * 37) % 11) - 5) * 0.09;
    const bounds = new THREE.Box3().setFromObject(model);
    const col = index % 4;
    const row = Math.floor(index / 4);
    model.position.set(-9.47 + col * 0.21, CASHIER_COUNTER_TOP_Y - bounds.min.y + 0.005, -9.76 + row * 0.19);
    checkoutFx.itemsGroup.add(model);
    checkoutFx.group.updateMatrixWorld(true);
    model.getWorldPosition(checkoutFx.lastItemWorld);
    checkoutFx.hasLastItem = true;
  };
  const scanNextBasketItem = () => {
    const id = basketItems.shift();
    if (!id) return;
    const def = STORE_ITEMS[id];
    checkoutScanned.push(id);
    syncBasketVisuals();
    addScannedItemToCounter(id, checkoutScanned.length - 1);
    const total = checkoutTotal();
    drawCheckoutDisplay('item', def, total);
    audio.playScanBeep();
    checkoutFlash = 0.34;
    sim.eventToast = `Beep — ${def.name} $${def.price} · Total $${total}`;
    sim.eventToastTimer = 1.5;
  };
  const abortCheckout = (returnToBasket: boolean) => {
    if (returnToBasket && checkoutScanned.length > 0) basketItems.unshift(...checkoutScanned);
    checkoutScanned.length = 0;
    checkoutStage = 'idle';
    checkoutTimer = 0;
    checkoutFlash = 0;
    checkoutThankTimer = 0;
    clearCheckoutCounterItems();
    if (checkoutFx) {
      checkoutFx.scanner.visible = false;
      drawCheckoutDisplay('idle', undefined, 0);
    }
    checkoutBeam.visible = false;
    syncBasketVisuals();
  };
  const finishCheckoutScanning = () => {
    const total = checkoutTotal();
    if (sim.money < total) {
      sim.eventToast = `Cashier: "Your total is $${total}. You only have $${Math.round(sim.money)} — I'll keep these in your basket."`;
      sim.eventToastTimer = 3.6;
      abortCheckout(true);
      return;
    }
    const emptySlots = inventory.filter((s) => s === null).length;
    if (emptySlots < checkoutScanned.length) {
      sim.eventToast = `Cashier: "Your total is $${total}. Free up some hotbar slots first — need ${checkoutScanned.length}, have ${emptySlots}."`;
      sim.eventToastTimer = 3.8;
      abortCheckout(true);
      return;
    }
    checkoutStage = 'pay';
    drawCheckoutDisplay('pay', undefined, total);
    sim.eventToast = `Cashier: "Your total is $${total}." Press E to pay.`;
    sim.eventToastTimer = 3.2;
  };
  const payCheckout = () => {
    const total = checkoutTotal();
    if (sim.money < total) {
      sim.eventToast = `Need $${total} to pay (you have $${Math.round(sim.money)}).`;
      sim.eventToastTimer = 3.0;
      return;
    }
    const emptySlots = inventory.filter((s) => s === null).length;
    if (emptySlots < checkoutScanned.length) {
      sim.eventToast = `Need ${checkoutScanned.length} open hotbar slots (you have ${emptySlots}).`;
      sim.eventToastTimer = 3.0;
      return;
    }
    const boughtCount = checkoutScanned.length;
    sim.money -= total;
    for (const id of checkoutScanned) {
      const slotIdx = inventory.findIndex((s) => s === null);
      if (slotIdx !== -1) inventory[slotIdx] = { id };
    }
    checkoutScanned.length = 0;
    checkoutStage = 'idle';
    checkoutTimer = 0;
    checkoutFlash = 0;
    clearBasket();
    clearCheckoutCounterItems();
    if (checkoutFx) {
      checkoutFx.scanner.visible = false;
      drawCheckoutDisplay('paid', undefined, total);
      checkoutThankTimer = 2.8;
    }
    audio.playRewardChime();
    sim.eventToast = `Paid $${total} · Cashier: "Thank you, come back soon!" ${boughtCount} item${boughtCount === 1 ? '' : 's'} added to hotbar.`;
    sim.eventToastTimer = 3.8;
  };
  const startCheckout = (marker: THREE.Object3D) => {
    const npc = findCashierNpc();
    ensureCheckoutFx(marker, npc);
    if (!checkoutFx) return;
    checkoutStage = 'scanning';
    checkoutScanned.length = 0;
    checkoutTimer = 0.6;
    checkoutFlash = 0;
    checkoutThankTimer = 0;
    clearCheckoutCounterItems();
    checkoutFx.scanner.visible = true;
    drawCheckoutDisplay('scan', undefined, 0);
    audio.unlock();
    sim.eventToast = `Cashier: "Let's get you rung up!" · Scanning ${basketItems.length} item${basketItems.length === 1 ? '' : 's'}…`;
    sim.eventToastTimer = 2.2;
  };
  const resetCheckout = () => {
    checkoutScanned.length = 0;
    checkoutStage = 'idle';
    checkoutTimer = 0;
    checkoutFlash = 0;
    checkoutThankTimer = 0;
    dropCheckoutFx();
  };
  const updateCheckout = (dt: number) => {
    // Drop counter props if the Quick Mart chunk unloaded
    if (checkoutFx && !storeFxInScene(checkoutFx)) {
      if (checkoutScanned.length > 0) basketItems.unshift(...checkoutScanned);
      checkoutScanned.length = 0;
      checkoutStage = 'idle';
      checkoutTimer = 0;
      checkoutFlash = 0;
      checkoutThankTimer = 0;
      dropCheckoutFx();
      syncBasketVisuals();
    }
    // Cancel the checkout if the player walks away from the register
    if (checkoutStage !== 'idle') {
      const cashierIt = interactables.find((i) => i.kind === 'cashier' && !!i.marker.parent);
      let away = !foot.active || !cashierIt;
      if (!away && cashierIt) {
        cashierIt.marker.getWorldPosition(checkoutVecA);
        if (Math.hypot(checkoutVecA.x - foot.x, checkoutVecA.z - foot.z) > 4.6) away = true;
      }
      if (away) {
        const hadScanned = checkoutScanned.length > 0;
        abortCheckout(foot.active);
        if (foot.active && hadScanned) {
          sim.eventToast = 'Checkout cancelled — items returned to your basket.';
          sim.eventToastTimer = 2.4;
        }
        return;
      }
    }
    if (checkoutThankTimer > 0) {
      checkoutThankTimer -= dt;
      if (checkoutThankTimer <= 0 && checkoutStage === 'idle' && checkoutFx) {
        drawCheckoutDisplay('idle', undefined, 0);
      }
    }
    if (checkoutFlash > 0) checkoutFlash = Math.max(0, checkoutFlash - dt);
    if (checkoutStage === 'scanning' && checkoutFx) {
      checkoutTimer -= dt;
      if (checkoutTimer <= 0) {
        if (basketItems.length > 0) {
          scanNextBasketItem();
          checkoutTimer = CHECKOUT_SCAN_TIME;
        } else {
          finishCheckoutScanning();
        }
      }
    }
    // Red scanner laser flashes to the item being scanned
    if (checkoutFlash > 0 && checkoutFx && checkoutFx.hasLastItem && checkoutFx.scanner.visible && checkoutFx.scannerArm) {
      checkoutFx.scannerTip.getWorldPosition(checkoutVecA);
      checkoutVecB.copy(checkoutFx.lastItemWorld);
      checkoutVecB.y += 0.06;
      checkoutVecDir.subVectors(checkoutVecB, checkoutVecA);
      const beamLen = checkoutVecDir.length();
      if (beamLen > 0.03) {
        checkoutBeam.visible = true;
        checkoutBeam.position.copy(checkoutVecA).add(checkoutVecB).multiplyScalar(0.5);
        checkoutVecDir.multiplyScalar(1 / beamLen);
        checkoutBeam.quaternion.setFromUnitVectors(checkoutUpVec, checkoutVecDir);
        checkoutBeam.scale.set(0.009, beamLen, 0.009);
        checkoutBeamMat.opacity = 0.5 + 0.4 * Math.abs(Math.sin(performance.now() * 0.045));
      } else {
        checkoutBeam.visible = false;
      }
    } else if (checkoutBeam.visible) {
      checkoutBeam.visible = false;
    }
  };
  const getFocusX = () => (foot.active ? foot.x : sim.x);
  const getFocusZ = () => (foot.active ? foot.z : sim.z);
  const getFocusHeading = () => (foot.active ? foot.heading : sim.heading);

  // Pool of patrol cars: several units can respond and scan the area at once
  const policeCarPool: {
    group: THREE.Group;
    sirenRedMat: THREE.MeshStandardMaterial;
    sirenBlueMat: THREE.MeshStandardMaterial;
  }[] = [];
  for (let i = 0; i < 4; i++) {
    const car = buildPoliceCar(assets);
    car.group.visible = false;
    scene.add(car.group);
    policeCarPool.push(car);
  }
  // Officers who step out of the patrol cars for warnings and arrests
  const policeOfficerPool = [buildPoliceOfficerMesh(assets), buildPoliceOfficerMesh(assets)];
  for (const officer of policeOfficerPool) {
    officer.group.visible = false;
    scene.add(officer.group);
  }

  const citySignalMeshes: TrafficSignalRecord[] = [];
  const swayingTrees: SwayingTree[] = [];
  const seatedBenchNpcs: SeatedBenchNpc[] = [];
  const swingingSeats: SwingingSeat[] = [];
  const interactables: WorldInteractable[] = [];
  const sprinklers: LawnSprinkler[] = [];
  const porchFlags: PorchFlag[] = [];
  const chimneys: ChimneySource[] = [];
  const butterflies: Butterfly[] = [];
  const pigeons: CityPigeon[] = [];
  const speedBumps: SpeedBumpRecord[] = [];
  const perchSpots: PerchSpot[] = [];
  const homeResidents: HomeResident[] = [];
  const suburbEvents: SuburbEventRecord[] = [];
  const resolvedEventIds = new Set<string>();
  const chunks = new Map<string, ChunkRecord>();
  // Old chunk groups wait here and get freed a little at a time on later frames
  const pendingChunkDisposals: THREE.Group[] = [];
  const CHUNK_DISPOSE_BUDGET_MS = 3;
  // Heavy chunk parts (for example Quick Mart interiors) wait here for the next frame
  const deferredBuilds: (() => void)[] = [];
  const worldCtx = {
    assets,
    sharedMats,
    deferredBuilds,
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
  };
  // Pre-create reusable city sign textures/materials so the first gas station or shop block loads fast
  prewarmCitySigns(maxAnisotropy, sharedMats);
  const residentWorldPos = new THREE.Vector3();

  // Push a circle (x, z, radius r) out of every solid prop box near it.
  // Shared scratch result: read x, z and hit right away before the next call.
  const solidOut = { x: 0, z: 0, hit: false };
  function resolveSolid(px: number, pz: number, r: number, forWalker = false): typeof solidOut {
    let x = px;
    let z = pz;
    let hit = false;
    const gx = Math.round(x / BLOCK_SIZE);
    const gz = Math.round(z / BLOCK_SIZE);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const rec = chunks.get(`${gx + dx},${gz + dz}`);
        if (!rec) continue;
        for (const c of rec.colliders) {
          // Walkers pass through small street props (signs, poles, bins, benches...) so they never jam
          if (forWalker && c.walkThru) continue;
          if (x + r > c.minX && x - r < c.maxX && z + r > c.minZ && z - r < c.maxZ) {
            const penLeft = x + r - c.minX;
            const penRight = c.maxX - (x - r);
            const penTop = z + r - c.minZ;
            const penBottom = c.maxZ - (z - r);
            const minPen = Math.min(penLeft, penRight, penTop, penBottom);
            if (minPen === penLeft) x = c.minX - r;
            else if (minPen === penRight) x = c.maxX + r;
            else if (minPen === penTop) z = c.minZ - r;
            else z = c.maxZ + r;
            hit = true;
          }
        }
      }
    }
    solidOut.x = x;
    solidOut.z = z;
    solidOut.hit = hit;
    return solidOut;
  }

  const interactVec = new THREE.Vector3();
  function findInteractable(): { it: WorldInteractable; x: number; y: number; z: number } | null {
    if (!foot.active) return null;
    let best: { it: WorldInteractable; x: number; y: number; z: number } | null = null;
    let bestDist = 2.6;
    for (const it of interactables) {
      if (!it.marker.parent) continue;
      it.marker.getWorldPosition(interactVec);
      const maxD = it.kind === 'mart_item' ? 2.0 : it.kind === 'basket_stack' ? 2.2 : 2.6;
      const d = Math.hypot(interactVec.x - foot.x, interactVec.z - foot.z);
      if (d < maxD && d < bestDist) {
        bestDist = d;
        best = { it, x: interactVec.x, y: interactVec.y, z: interactVec.z };
      }
    }
    return best;
  }
  function worldYawOf(obj: THREE.Object3D): number {
    const m = obj.matrixWorld.elements;
    return Math.atan2(m[8], m[10]);
  }
  function leaveFootSpot(): void {
    foot.ridingSwing = null;
    foot.seated = null;
    foot.y = 0;
    foot.vy = 0;
    foot.onGround = true;
    resetKnees();
  }
  function useEquippedItem(): boolean {
    if (equippedSlot < 0) return false;
    const item = inventory[equippedSlot];
    if (!item) {
      equippedSlot = -1;
      return false;
    }
    inventory[equippedSlot] = null;
    equippedSlot = -1;
    const def = STORE_ITEMS[item.id];
    if (def) {
      sim.hunger = Math.min(100, sim.hunger + def.hunger);
      sim.eventToast = `You ${def.verb} the ${def.name}. +${def.hunger}% Hunger.`;
      audio.playDoorToggle();
    } else {
      sim.eventToast = 'You used the item.';
    }
    sim.eventToastTimer = 2.8;
    return true;
  }

  // Reusable vectors for exact hand-to-collar dog leash attachment
  const leashUp = new THREE.Vector3(0, 1, 0);
  const leashHandLocal = new THREE.Vector3();
  const leashCollarLocal = new THREE.Vector3();
  const leashDir = new THREE.Vector3();
  const updateDogLeash = (ped: {
    rightArm: THREE.Group;
    dogGroup?: THREE.Group;
    leash?: THREE.Mesh;
  }) => {
    if (!ped.dogGroup || !ped.leash) return;
    leashHandLocal.set(0, -0.54, 0).applyEuler(ped.rightArm.rotation).add(ped.rightArm.position);
    leashCollarLocal.set(
      ped.dogGroup.position.x,
      ped.dogGroup.position.y + 0.36,
      ped.dogGroup.position.z + 0.16,
    );
    leashDir.subVectors(leashCollarLocal, leashHandLocal);
    const dist = Math.max(0.05, leashDir.length());
    leashDir.multiplyScalar(1 / dist);
    ped.leash.position.copy(leashHandLocal).addScaledVector(leashDir, dist * 0.5);
    ped.leash.scale.set(0.022, dist, 0.022);
    ped.leash.quaternion.setFromUnitVectors(leashUp, leashDir);
  };

  // Traffic vehicles (includes mail truck, ice-cream truck, and suburban cyclists)
  const trafficVehicles: TrafficVehicle[] = [];
  const vehicleKindsPool: VehicleKind[] = [
    'sedan',
    'mail_truck',
    'pickup',
    'bicycle',
    'van',
    'motorcycle',
    'ice_cream',
    'box_truck',
    'sedan',
    'bicycle',
    'pickup',
    'motorcycle',
    'van',
    'sedan',
    'bicycle',
    'box_truck',
    'pickup',
    'van',
  ];
  for (let i = 0; i < vehicleKindsPool.length; i++) {
    const kind = vehicleKindsPool[i];
    const axis: 'x' | 'z' = i % 2 === 0 ? 'z' : 'x';
    const dir: 1 | -1 = i % 4 < 2 ? 1 : -1;
    const arterialIndices = [-3, 0, 3];
    const roadIndex = arterialIndices[i % arterialIndices.length];
    const roadCenter = roadIndex * BLOCK_SIZE - BLOCK_SIZE / 2;
    const curbShift = kind === 'bicycle' ? 5.25 : 3.3;
    const laneOffset = axis === 'z' ? -dir * curbShift : dir * curbShift;
    const built = buildTrafficMesh(assets, kind, TRAFFIC_COLORS[i % TRAFFIC_COLORS.length], i);
    built.group.rotation.y =
      axis === 'z' ? (dir > 0 ? 0 : Math.PI) : dir > 0 ? Math.PI / 2 : -Math.PI / 2;
    scene.add(built.group);
    const baseSpd =
      kind === 'bicycle'
        ? 4.6 + (i % 3) * 0.7
        : kind === 'ice_cream'
          ? 5.8
          : kind === 'mail_truck'
            ? 7.8
            : kind === 'motorcycle'
              ? 13.5 + (i % 3) * 1.5
              : kind === 'box_truck'
                ? 8.5 + (i % 3) * 1.2
                : 10.5 + (i % 4) * 1.8;
    trafficVehicles.push({
      mesh: built.group,
      kind,
      axis,
      dir,
      laneCoord: roadCenter + laneOffset,
      pos: (i - 9) * 28,
      speed: baseSpd,
      baseSpeed: baseSpd,
      length: built.length,
      width: built.width,
      chimeCooldown: kind === 'ice_cream' ? 4 : undefined,
    });
  }

  // Pedestrians with optional dog or stroller companions
  const pedestrians: Pedestrian[] = [];
  const PED_KNOCKDOWN_MPH = 8;
  const PED_LETHAL_MPH = 22;
  const swMidOffset = ROAD_WIDTH / 2 + SIDEWALK_WIDTH / 2;
  const getPedRadius = (companionType: Pedestrian['companionType']) =>
    companionType === 'stroller' ? 1.25 : companionType === 'dog' ? 1.2 : 0.95;
  const isClearOfOtherPeds = (
    x: number,
    z: number,
    selfIdx: number,
    radius: number,
    pad = 0,
  ) => {
    for (let j = 0; j < pedestrians.length; j++) {
      if (j === selfIdx) continue;
      const other = pedestrians[j];
      const minDist = radius + getPedRadius(other.companionType) + pad;
      if (Math.hypot(x - other.x, z - other.z) < minDist) return false;
    }
    return true;
  };
  const findEvenSidewalkSpot = (
    centerX: number,
    centerZ: number,
    selfIdx: number,
    seedIdx: number,
    minDistFromCenter: number,
    maxDistFromCenter: number,
  ): { x: number; z: number; dirX: number; dirZ: number } => {
    const baseGx = Math.round(centerX / BLOCK_SIZE);
    const baseGz = Math.round(centerZ / BLOCK_SIZE);
    const halfB = BLOCK_SIZE / 2;
    const alongOffsets = [-20, 0, 20];
    const sideSigns: (-1 | 1)[] = [-1, 1];
    const dirSigns: (-1 | 1)[] = [-1, 1];
    let bestSpot = {
      x: centerX + swMidOffset,
      z: centerZ,
      dirX: 0,
      dirZ: seedIdx % 2 === 0 ? 1 : -1,
    };
    let bestScore = -1;

    for (let gxOff = -2; gxOff <= 2; gxOff++) {
      for (let gzOff = -2; gzOff <= 2; gzOff++) {
        const gx = baseGx + gxOff;
        const gz = baseGz + gzOff;
        const mask = getCellRoadMask(gx, gz);
        const roadX = gx * BLOCK_SIZE - halfB;
        const roadZ = gz * BLOCK_SIZE - halfB;
        const cellCenterX = gx * BLOCK_SIZE;
        const cellCenterZ = gz * BLOCK_SIZE;

        if (mask.hasNorthEdge) {
          for (const side of sideSigns) {
            const dSign = dirSigns[(Math.abs(gx + gz) + (side > 0 ? 1 : 0) + seedIdx) % 2];
            const laneShift = dSign > 0 ? 0.55 : -0.55;
            const cx = roadX + side * swMidOffset + laneShift;
            for (const aOff of alongOffsets) {
              const cz = cellCenterZ + aOff;
              const dc = Math.hypot(cx - centerX, cz - centerZ);
              if (dc < minDistFromCenter || dc > maxDistFromCenter) continue;
              if (!isValidSidewalkPoint(cx, cz)) continue;
              let minPedDist = 999;
              for (let j = 0; j < pedestrians.length; j++) {
                if (j === selfIdx) continue;
                const pd = Math.hypot(cx - pedestrians[j].x, cz - pedestrians[j].z);
                if (pd < minPedDist) minPedDist = pd;
              }
              // Gentle deterministic jitter so walkers spread across all sidewalks instead of favoring one side
              const tieJitter = ((Math.abs(Math.imul(gx * 31 + gz * 17 + aOff + side * 7 + seedIdx * 13, 2654435761)) >>> 0) % 1000) / 1000;
              const score = Math.min(minPedDist, 52) + tieJitter * 6.5;
              if (score > bestScore) {
                bestScore = score;
                bestSpot = { x: cx, z: cz, dirX: 0, dirZ: dSign };
              }
            }
          }
        }

        if (mask.hasWestEdge) {
          for (const side of sideSigns) {
            const dSign = dirSigns[(Math.abs(gx * 2 + gz) + (side > 0 ? 0 : 1) + seedIdx) % 2];
            const laneShift = dSign > 0 ? 0.55 : -0.55;
            const cz = roadZ + side * swMidOffset + laneShift;
            for (const aOff of alongOffsets) {
              const cx = cellCenterX + aOff;
              const dc = Math.hypot(cx - centerX, cz - centerZ);
              if (dc < minDistFromCenter || dc > maxDistFromCenter) continue;
              if (!isValidSidewalkPoint(cx, cz)) continue;
              let minPedDist = 999;
              for (let j = 0; j < pedestrians.length; j++) {
                if (j === selfIdx) continue;
                const pd = Math.hypot(cx - pedestrians[j].x, cz - pedestrians[j].z);
                if (pd < minPedDist) minPedDist = pd;
              }
              const tieJitter = ((Math.abs(Math.imul(gx * 19 + gz * 43 + aOff + side * 11 + seedIdx * 7, 2654435761)) >>> 0) % 1000) / 1000;
              const score = Math.min(minPedDist, 52) + tieJitter * 6.5;
              if (score > bestScore) {
                bestScore = score;
                bestSpot = { x: cx, z: cz, dirX: dSign, dirZ: 0 };
              }
            }
          }
        }
      }
    }
    return bestSpot;
  };
  const pedSpawnAnchorX = initial.startLocation === 'city' ? CITY_GATEWAY_GX * BLOCK_SIZE - BLOCK_SIZE / 2 : -BLOCK_SIZE / 2;
  const pedSpawnAnchorZ = initial.startLocation === 'city' ? (getCityBorderGz(CITY_GATEWAY_GX) - 2) * BLOCK_SIZE + 22 : 22;
  for (let i = 0; i < 32; i++) {
    const isChild = i % 5 === 3;
    const companionType: 'dog' | 'stroller' | 'none' = isChild
      ? 'none'
      : i % 4 === 0
        ? 'dog'
        : i % 4 === 2
          ? 'stroller'
          : 'none';
    const picked = findEvenSidewalkSpot(pedSpawnAnchorX, pedSpawnAnchorZ, -1, i, 12, 132);
    let startX = picked.x;
    let startZ = picked.z;
    const dirX = picked.dirX;
    const dirZ = picked.dirZ;
    if (!isValidSidewalkPoint(startX, startZ)) {
      startX = pedSpawnAnchorX + swMidOffset;
      startZ = pedSpawnAnchorZ;
    }
    const { group, head, leftArm, rightArm, leftLeg, rightLeg } = buildPedestrianMesh(assets, i, {
      isChild,
    });
    let dogGroup: THREE.Group | undefined;
    let dogTail: THREE.Mesh | undefined;
    let dogLegs: THREE.Mesh[] | undefined;
    let leashMesh: THREE.Mesh | undefined;
    let strollerGroup: THREE.Group | undefined;

    if (companionType === 'dog') {
      const dogColors = [9584654, 14251782, 1841431, 16119284, 7877903];
      const dogMat = new THREE.MeshStandardMaterial({
        color: dogColors[Math.floor(i / 4) % dogColors.length],
        roughness: 0.85,
      });
      const collarMat = new THREE.MeshStandardMaterial({ color: 15680580, roughness: 0.6 });
      const leashMat = new THREE.MeshStandardMaterial({ color: 16436245, roughness: 0.7 });
      dogGroup = new THREE.Group();
      dogGroup.position.set(0.55, 0, 0.55);
      const dBody = new THREE.Mesh(assets.boxGeo, dogMat);
      dBody.scale.set(0.24, 0.24, 0.48);
      dBody.position.set(0, 0.28, 0);
      dogGroup.add(dBody);
      const dHead = new THREE.Mesh(assets.boxGeo, dogMat);
      dHead.scale.set(0.2, 0.2, 0.22);
      dHead.position.set(0, 0.42, 0.24);
      dogGroup.add(dHead);
      const snout = new THREE.Mesh(assets.boxGeo, dogMat);
      snout.scale.set(0.12, 0.11, 0.14);
      snout.position.set(0, 0.39, 0.38);
      dogGroup.add(snout);
      for (const earX of [-0.08, 0.08]) {
        const ear = new THREE.Mesh(assets.boxGeo, assets.polBlack);
        ear.scale.set(0.05, 0.12, 0.08);
        ear.position.set(earX, 0.46, 0.2);
        dogGroup.add(ear);
      }
      const collar = new THREE.Mesh(assets.boxGeo, collarMat);
      collar.scale.set(0.22, 0.06, 0.08);
      collar.position.set(0, 0.36, 0.16);
      dogGroup.add(collar);
      dogTail = new THREE.Mesh(assets.cylGeo, dogMat);
      dogTail.scale.set(0.05, 0.22, 0.05);
      dogTail.position.set(0, 0.42, -0.26);
      dogTail.rotation.x = -0.55;
      dogGroup.add(dogTail);
      dogLegs = [];
      for (const [lx, lz] of [
        [-0.08, 0.16],
        [0.08, 0.16],
        [-0.08, -0.16],
        [0.08, -0.16],
      ]) {
        const leg = new THREE.Mesh(assets.cylGeo, dogMat);
        leg.scale.set(0.06, 0.2, 0.06);
        leg.position.set(lx, 0.1, lz);
        dogGroup.add(leg);
        dogLegs.push(leg);
      }
      leashMesh = new THREE.Mesh(assets.cylGeo, leashMat);
      rightArm.rotation.x = -0.45;
      rightArm.rotation.z = 0.12;
      group.add(leashMesh);
      group.add(dogGroup);
      updateDogLeash({ rightArm, dogGroup, leash: leashMesh });
    } else if (companionType === 'stroller') {
      strollerGroup = new THREE.Group();
      strollerGroup.position.set(0, 0, 0.68);
      const strollerColors = [165063, 15485081, 1483594, 8141549];
      const fabMat = new THREE.MeshStandardMaterial({
        color: strollerColors[Math.floor(i / 4) % strollerColors.length],
        roughness: 0.75,
      });
      const bassinet = new THREE.Mesh(assets.boxGeo, fabMat);
      bassinet.scale.set(0.46, 0.28, 0.64);
      bassinet.position.set(0, 0.46, 0.08);
      strollerGroup.add(bassinet);
      const hood = new THREE.Mesh(assets.sphereGeo, fabMat);
      hood.scale.set(0.48, 0.36, 0.42);
      hood.position.set(0, 0.64, -0.05);
      strollerGroup.add(hood);
      for (const hx of [-0.2, 0.2]) {
        const bar = new THREE.Mesh(assets.cylGeo, assets.matPole);
        bar.scale.set(0.03, 0.55, 0.03);
        bar.position.set(hx, 0.68, -0.26);
        bar.rotation.x = -0.55;
        strollerGroup.add(bar);
      }
      const crossGrip = new THREE.Mesh(assets.boxGeo, assets.polBlack);
      crossGrip.scale.set(0.44, 0.04, 0.04);
      crossGrip.position.set(0, 0.88, -0.4);
      strollerGroup.add(crossGrip);
      const sWheelGeo = new THREE.CylinderGeometry(0.11, 0.11, 0.05, 10);
      sWheelGeo.rotateZ(Math.PI / 2);
      for (const [wx, wz] of [
        [-0.22, 0.3],
        [0.22, 0.3],
        [-0.22, -0.16],
        [0.22, -0.16],
      ]) {
        const sw = new THREE.Mesh(sWheelGeo, assets.wheelMat);
        sw.position.set(wx, 0.11, wz);
        strollerGroup.add(sw);
      }
      group.add(strollerGroup);
    }

    group.position.set(startX, 0.16, startZ);
    group.rotation.y = Math.atan2(dirX, dirZ);
    scene.add(group);
    const isJogger = !isChild && companionType === 'none' && i % 4 === 1;
    pedestrians.push({
      mesh: group,
      head,
      leftArm,
      rightArm,
      leftLeg,
      rightLeg,
      x: startX,
      z: startZ,
      dirX,
      dirZ,
      speed: isJogger
        ? 3.5 + (i % 2) * 0.45
        : isChild
          ? 2.05 + (i % 2) * 0.35
          : companionType === 'stroller'
            ? 1.25
            : 1.45 + (i % 3) * 0.25,
      phase: i * 0.9,
      turnCooldown: 0,
      companionType,
      isJogger,
      isChild,
      barkCooldown: companionType === 'dog' ? 2.0 + (i % 3) : undefined,
      dogGroup,
      dogTail,
      dogLegs,
      leash: leashMesh,
      strollerGroup,
      reactMode: 'none',
      reactTimer: 0,
      reactCooldown: 0,
      reactSideOffset: 0,
    });
  }

  // Flying & perched birds
  const birdBodyColors = [16317180, 3359061, 7877903, 165063, 14870768];
  const flyingBirds: FlyingBird[] = [];
  for (let flock = 0; flock < 5; flock++) {
    const birdsInFlock = 4;
    const flockCenterX = (flock - 2) * 55;
    const flockCenterZ = ((flock % 3) - 1) * 55;
    const flockAlt = 16 + flock * 3.2;
    for (let b = 0; b < birdsInFlock; b++) {
      const { group, leftWing, rightWing } = buildBirdMesh(
        assets,
        birdBodyColors[(flock + b) % birdBodyColors.length],
      );
      group.scale.setScalar(1.25);
      scene.add(group);
      flyingBirds.push({
        mesh: group,
        leftWing,
        rightWing,
        centerX: flockCenterX + (b % 2) * 3.5,
        centerZ: flockCenterZ + Math.floor(b / 2) * 3.5,
        radius: 18 + b * 2.5,
        altitude: flockAlt + (b % 2) * 1.1,
        angle: flock * 1.2 + b * 0.28,
        angularSpeed: 0.32 + (flock % 2) * 0.08,
        flapPhase: b * 1.4,
        flapSpeed: 10.5 + (b % 3) * 1.2,
      });
    }
  }

  const perchedBirds: PerchedBird[] = [];
  for (let p = 0; p < 14; p++) {
    const { group, head, leftWing, rightWing } = buildBirdMesh(
      assets,
      birdBodyColors[p % birdBodyColors.length],
    );
    leftWing.scale.set(0.14, 0.08, 0.24);
    leftWing.position.set(-0.12, 0.02, -0.02);
    rightWing.scale.set(0.14, 0.08, 0.24);
    rightWing.position.set(0.12, 0.02, -0.02);
    group.visible = false;
    scene.add(group);
    perchedBirds.push({
      mesh: group,
      head,
      leftWing,
      rightWing,
      x: 0,
      y: 6,
      z: 0,
      perchY: 6,
      baseRotY: 0,
      phase: p * 1.3,
      assignedSpot: null,
      mode: 'perched',
      startX: 0,
      startY: 6,
      startZ: 0,
      targetX: 0,
      targetY: 6,
      targetZ: 0,
      flyT: 0,
      flyDuration: 1.6,
      cooldown: 1.0 + (p % 4) * 0.5,
    });
  }

  // Clouds
  const clouds: CloudCluster[] = [];
  const puffGeo = new THREE.DodecahedronGeometry(1, 1);
  for (let c = 0; c < 18; c++) {
    const cluster = new THREE.Group();
    const puffCount = 4 + (c % 3);
    for (let k = 0; k < puffCount; k++) {
      const puff = new THREE.Mesh(puffGeo, assets.cloudMat);
      const rx = (k - (puffCount - 1) / 2) * 4.6;
      const ry = k === 1 || k === 2 ? 1.5 : 0.2;
      const rz = ((k % 2) - 0.5) * 3.2;
      const sc = 3.6 + ((c + k) % 3) * 1.4;
      puff.scale.set(sc * 1.35, sc * 0.72, sc * 1.1);
      puff.position.set(rx, ry, rz);
      cluster.add(puff);
    }
    const offsetX = ((c % 6) - 2.5) * 62;
    const offsetZ = (Math.floor(c / 6) - 1) * 85;
    const altitude = 44 + (c % 4) * 5.5;
    cluster.position.set(offsetX, altitude, offsetZ);
    scene.add(cluster);
    clouds.push({
      mesh: cluster,
      offsetX,
      offsetZ,
      altitude,
      driftSpeed: 1.6 + (c % 4) * 0.45,
    });
  }

  // Rain particles
  const rainCount = 450;
  const rainPositions = new Float32Array(rainCount * 3);
  for (let i = 0; i < rainCount; i++) {
    rainPositions[i * 3] = (Math.random() - 0.5) * 90;
    rainPositions[i * 3 + 1] = Math.random() * 28;
    rainPositions[i * 3 + 2] = (Math.random() - 0.5) * 90;
  }
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
  const rainMat = new THREE.PointsMaterial({
    color: 13358561,
    size: 0.22,
    transparent: true,
    opacity: 0.75,
  });
  const rainPoints = new THREE.Points(rainGeo, rainMat);
  rainPoints.visible = false;
  scene.add(rainPoints);

  // Ambient drifting motes (golden pollen in day, warm fireflies at sunset/night, soft mist in fog)
  const moteCount = 70;
  const motePositions = new Float32Array(moteCount * 3);
  const motePhases = new Float32Array(moteCount);
  for (let i = 0; i < moteCount; i++) {
    motePositions[i * 3] = (Math.random() - 0.5) * 68;
    motePositions[i * 3 + 1] = 0.6 + Math.random() * 8;
    motePositions[i * 3 + 2] = (Math.random() - 0.5) * 68;
    motePhases[i] = Math.random() * Math.PI * 2;
  }
  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePositions, 3));
  const moteMat = new THREE.PointsMaterial({
    map: assets.particleTex,
    color: 16773828,
    size: 0.42,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const motePoints = new THREE.Points(moteGeo, moteMat);
  scene.add(motePoints);

  // Pooled soft particles for exhaust puffs, rain tire spray, and collision sparks
  const MAX_PARTICLES = 120;
  const pPos = new Float32Array(MAX_PARTICLES * 3);
  const pCol = new Float32Array(MAX_PARTICLES * 3);
  const pVx = new Float32Array(MAX_PARTICLES);
  const pVy = new Float32Array(MAX_PARTICLES);
  const pVz = new Float32Array(MAX_PARTICLES);
  const pLife = new Float32Array(MAX_PARTICLES);
  const pMaxLife = new Float32Array(MAX_PARTICLES);
  for (let i = 0; i < MAX_PARTICLES; i++) {
    pPos[i * 3 + 1] = -500;
  }
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  pGeo.setAttribute('color', new THREE.BufferAttribute(pCol, 3));
  const pMat = new THREE.PointsMaterial({
    map: assets.particleTex,
    size: 1.05,
    transparent: true,
    opacity: 0.72,
    vertexColors: true,
    depthWrite: false,
  });
  const particlePoints = new THREE.Points(pGeo, pMat);
  particlePoints.frustumCulled = false;
  scene.add(particlePoints);
  let pCursor = 0;
  let exhaustTimer = 0;
  let sprayTimer = 0;

  const spawnParticle = (
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    r: number,
    g: number,
    b: number,
    life: number,
  ) => {
    const idx = pCursor;
    pCursor = (pCursor + 1) % MAX_PARTICLES;
    pPos[idx * 3] = x;
    pPos[idx * 3 + 1] = y;
    pPos[idx * 3 + 2] = z;
    pVx[idx] = vx;
    pVy[idx] = vy;
    pVz[idx] = vz;
    pCol[idx * 3] = r;
    pCol[idx * 3 + 1] = g;
    pCol[idx * 3 + 2] = b;
    (pGeo.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
    pLife[idx] = life;
    pMaxLife[idx] = life;
  };

  const spawnImpactSparks = (x: number, y: number, z: number) => {
    for (let k = 0; k < 10; k++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 2.5 + Math.random() * 4.5;
      spawnParticle(
        x,
        y,
        z,
        Math.cos(ang) * spd,
        2.0 + Math.random() * 3.5,
        Math.sin(ang) * spd,
        1.0,
        0.72 + Math.random() * 0.25,
        0.22,
        0.35 + Math.random() * 0.22,
      );
    }
  };

  // High-altitude ambient airplanes with blinking wing/strobe lights & contrails
  interface SkyPlane {
    group: THREE.Group;
    strobeMat: THREE.MeshBasicMaterial;
    x: number;
    y: number;
    z: number;
    dirX: number;
    dirZ: number;
    speed: number;
    phase: number;
  }
  const skyPlanes: SkyPlane[] = [];
  const planeFuselageMat = new THREE.MeshStandardMaterial({ color: 16119285, roughness: 0.55 });
  const planeTrailMat = new THREE.MeshBasicMaterial({
    color: 16777215,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
  });
  const wingRedMat = new THREE.MeshBasicMaterial({ color: 16724787 });
  const wingGreenMat = new THREE.MeshBasicMaterial({ color: 2293622 });
  for (let p = 0; p < 2; p++) {
    const pg = new THREE.Group();
    const body = new THREE.Mesh(assets.boxGeo, planeFuselageMat);
    body.scale.set(0.95, 0.8, 6.2);
    pg.add(body);
    const wing = new THREE.Mesh(assets.boxGeo, planeFuselageMat);
    wing.scale.set(7.4, 0.22, 1.4);
    wing.position.set(0, 0.05, 0.2);
    pg.add(wing);
    const tail = new THREE.Mesh(assets.boxGeo, planeFuselageMat);
    tail.scale.set(2.8, 0.18, 0.9);
    tail.position.set(0, 0.2, -2.5);
    pg.add(tail);
    const fin = new THREE.Mesh(assets.boxGeo, planeFuselageMat);
    fin.scale.set(0.2, 1.35, 1.1);
    fin.position.set(0, 0.72, -2.5);
    pg.add(fin);
    const leftLight = new THREE.Mesh(assets.sphereGeo, wingRedMat);
    leftLight.scale.setScalar(0.32);
    leftLight.position.set(-3.7, 0.12, 0.2);
    pg.add(leftLight);
    const rightLight = new THREE.Mesh(assets.sphereGeo, wingGreenMat);
    rightLight.scale.setScalar(0.32);
    rightLight.position.set(3.7, 0.12, 0.2);
    pg.add(rightLight);
    const strobeMat = new THREE.MeshBasicMaterial({ color: 16777215 });
    const strobe = new THREE.Mesh(assets.sphereGeo, strobeMat);
    strobe.scale.setScalar(0.35);
    strobe.position.set(0, 1.42, -2.5);
    pg.add(strobe);
    const trail = new THREE.Mesh(assets.boxGeo, planeTrailMat);
    trail.scale.set(0.55, 0.18, 36);
    trail.position.set(0, 0, -21);
    pg.add(trail);

    const ang = p === 0 ? 0.55 : -2.1;
    const dx = Math.sin(ang);
    const dz = Math.cos(ang);
    pg.rotation.y = Math.atan2(dx, dz);
    scene.add(pg);
    skyPlanes.push({
      group: pg,
      strobeMat,
      x: (p === 0 ? -90 : 120),
      y: p === 0 ? 68 : 82,
      z: (p === 0 ? -60 : 80),
      dirX: dx,
      dirZ: dz,
      speed: p === 0 ? 18 : 22,
      phase: p * 1.9,
    });
  }

  let bodyRoll = 0;
  let bodyPitch = 0;
  let prevCarSpeed = 0;
  let bumpBounce = 0;
  let bumpVel = 0;
  let bumpCooldown = 0;
  let chimneyTimer = 0;
  let hornActive = false;
  let camShake = 0;
  let smoothFov = 48;

  const initialRoadX = -BLOCK_SIZE / 2 + 3.3;
  const cityStartX = CITY_GATEWAY_GX * BLOCK_SIZE - BLOCK_SIZE / 2 + 3.3;
  const cityStartZ = (getCityBorderGz(CITY_GATEWAY_GX) - 2) * BLOCK_SIZE + 22;
  const startSpawnX = initial.startLocation === 'city' ? cityStartX : initialRoadX;
  const startSpawnZ = initial.startLocation === 'city' ? cityStartZ : 22;
  const suburbTripTotalMiles = CITY_UNLOCK_MILES;
  const scenicCityChain = getScenicCityWaypoints();

  const sim = {
    x: startSpawnX,
    z: startSpawnZ,
    heading: Math.PI,
    speed: 0,
    steerAngle: 0,
    distanceMeters:
      initial.startLocation === 'city'
        ? CITY_UNLOCK_MILES * METERS_PER_MILE
        : 0.08 * METERS_PER_MILE,
    integrity: 100,
    broken: false,
    fuel: 100,
    money: 1000,
    hunger: 100,
    eventToast: '',
    eventToastTimer: 0,
    isRefueling: false,
    routingToGas: false,
    gasTargetX: 0,
    gasTargetZ: 0,
    biome: initial.startLocation as Biome,
    policeStatus: 'Clear' as PoliceStatus,
    policeHeat: 0,
    wantedStars: 0,
    policeAlert: '',
    policeAlertTimer: 0,
    offenseCount: 0,
    evasionTimer: 0,
    patrolActive: false,
    patrolChasing: false,
    patrolX: startSpawnX,
    patrolZ: startSpawnZ + 38,
    patrolHeading: Math.PI,
    patrolAxis: 'z' as 'x' | 'z',
    patrolDir: -1 as 1 | -1,
    patrolLaneCoord: startSpawnX,
    patrolSpawnCooldown: 14,
    patrolLifetime: 0,
    lastStopNodeKey: '',
    stoppedAtCurrentNode: false,
    approachNodeKey: '',
    approachAxis: 'ns' as 'ns' | 'ew',
    violationCooldown: 0,
    trafficLightTimer: 0,
    nsGreenPhase: true,
    signalPhase: 'nsGreen' as
      | 'nsGreen'
      | 'nsYellow'
      | 'allRedToEw'
      | 'ewGreen'
      | 'ewYellow'
      | 'allRedToNs',
    arrestTimer: 0,
    collisionCooldown: 0,
    waypoints: [] as Waypoint[],
    goalX: CITY_GATEWAY_GX * BLOCK_SIZE - BLOCK_SIZE / 2,
    goalZ: (getCityBorderGz(CITY_GATEWAY_GX) + 1) * BLOCK_SIZE - BLOCK_SIZE / 2,
  };

  function heatToStars(heat: number): number {
    if (heat >= 120) return 3;
    if (heat >= 60) return 2;
    if (heat > 0) return 1;
    return 0;
  }

  // Traffic offenses other than hitting a pedestrian only count when an officer is
  // close enough to see them. Pedestrians never phone these in; only
  // reportPedestrianCrime lets a bystander witness call the police.
  function reportPoliceIncident(
    baseStars: 1 | 2 | 3,
    reason: string,
    allowPatrolEscalate = true,
  ) {
    if (sim.policeStatus === 'Arrested') return;
    const copNearby =
      allowPatrolEscalate &&
      sim.patrolActive &&
      Math.hypot(sim.x - sim.patrolX, sim.z - sim.patrolZ) < 62;
    if (!copNearby) return;

    sim.offenseCount += 1;
    let targetStars: number = Math.max(sim.wantedStars, baseStars);
    // Escalate to 3 stars on repeated collisions/offenses while already wanted
    if (baseStars >= 2 && (sim.wantedStars >= 2 || sim.offenseCount >= 3)) {
      targetStars = 3;
    }

    const minHeat = targetStars === 3 ? 150 : targetStars === 2 ? 95 : 46;
    sim.wantedStars = targetStars;
    sim.policeHeat = Math.max(sim.policeHeat, minHeat);
    sim.violationCooldown = baseStars === 1 ? 4.2 : 2.6;
    beginChase(`Police alert · ${reason}`);
  }

  // A witness who is on the phone; the call goes through after a short delay
  let pendingCall: { witness: Pedestrian; stars: 2 | 3; reason: string; timer: number; x: number; z: number } | null = null;

  // ---- Police response, search and pursuit state ----
  type PolicePhase = 'idle' | 'ambient' | 'responding' | 'searching' | 'chasing';
  type PoliceUnitMode = 'ambient' | 'respond' | 'search' | 'chase' | 'stop';
  interface PoliceUnit {
    car: (typeof policeCarPool)[number];
    x: number;
    z: number;
    heading: number;
    speed: number;
    ramCooldown: number;
    mode: PoliceUnitMode;
    route: Waypoint[];
    routeIdx: number;
    lookTimer: number;
    repathTimer: number;
    lostSightTimer: number;
    lastSeenX: number;
    lastSeenZ: number;
    centerX: number;
    centerZ: number;
    searchTimer: number;
    lifetime: number;
  }
  const POLICE_RESPONSE_SECONDS = 30;
  const POLICE_SEARCH_SECONDS = 45;
  const POLICE_BACKUP_GAP = 4; // backup units arrive a few seconds after the first
  let policePhase: PolicePhase = 'idle';
  let policeUnits: PoliceUnit[] = [];
  let pendingUnits: { delay: number; centerX: number; centerZ: number; near: boolean }[] = [];
  let dispatch: { x: number; z: number; stars: 2 | 3; reason: string } | null = null;
  let dispatchCallTimer = 0;

  function snapNodeG(v: number): number {
    return Math.round((v + BLOCK_SIZE / 2) / BLOCK_SIZE);
  }
  function nodeWorld(g: number): number {
    return g * BLOCK_SIZE - BLOCK_SIZE / 2;
  }

  // Road route for a patrol car: follows the road grid and finishes at the target point
  function buildRoadRoute(fromX: number, fromZ: number, toX: number, toZ: number): Waypoint[] {
    const path = findRoadPath(snapNodeG(fromX), snapNodeG(fromZ), snapNodeG(toX), snapNodeG(toZ), 1800);
    const pts = path.map((p) => ({ x: p.x, z: p.z }));
    if (pts.length > 0 && Math.hypot(pts[0].x - fromX, pts[0].z - fromZ) < 10) pts.shift();
    pts.push({ x: toX, z: toZ });
    return pts;
  }

  // Keep a patrol car body out of solid props (two circles, front and rear)
  function resolvePoliceCarSolid(unit: { x: number; z: number; heading: number; speed: number }): boolean {
    const fwdX = Math.sin(unit.heading);
    const fwdZ = Math.cos(unit.heading);
    let hitAny = false;
    for (const end of [1, -1]) {
      const cx = unit.x + fwdX * 1.05 * end;
      const cz = unit.z + fwdZ * 1.05 * end;
      const res = resolveSolid(cx, cz, 1.12);
      if (res.hit) {
        unit.x += res.x - cx;
        unit.z += res.z - cz;
        hitAny = true;
      }
    }
    if (hitAny) unit.speed *= 0.35;
    return hitAny;
  }

  // Drive one patrol unit along its route with real car physics:
  // steering rate limited by speed, braking for corners, and a full stop at the end.
  // Returns true when the route is finished and the car has come to rest.
  function driveUnit(unit: PoliceUnit, maxSpeed: number, dt: number): boolean {
    let targetSpeed = maxSpeed;
    while (unit.routeIdx < unit.route.length) {
      const wp = unit.route[unit.routeIdx];
      const dx = wp.x - unit.x;
      const dz = wp.z - unit.z;
      const dist = Math.hypot(dx, dz);
      const last = unit.routeIdx === unit.route.length - 1;
      if (dist <= (last ? 2.4 : 5.5)) {
        unit.routeIdx++;
        continue;
      }
      const desired = Math.atan2(dx, dz);
      let diff = desired - unit.heading;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      // Slow down for sharp corners and when pulling up to the final spot
      if (Math.abs(diff) > 0.55) targetSpeed = Math.min(targetSpeed, maxSpeed * 0.45);
      if (last && dist < 14) targetSpeed = Math.min(targetSpeed, Math.max(2.2, dist * 0.85));
      // Turn rate falls as speed rises, so the car carves corners instead of pivoting
      const steerRate = Math.max(1.1, 3.1 - unit.speed * 0.055);
      unit.heading += Math.max(-steerRate * dt, Math.min(steerRate * dt, diff));
      break;
    }
    if (unit.routeIdx >= unit.route.length) {
      unit.speed = Math.max(0, unit.speed - 13 * dt);
      unit.x += Math.sin(unit.heading) * unit.speed * dt;
      unit.z += Math.cos(unit.heading) * unit.speed * dt;
      resolvePoliceCarSolid(unit);
      return unit.speed <= 0.25;
    }
    const rate = unit.speed < targetSpeed ? 6.5 : 13;
    unit.speed += Math.max(-rate * dt, Math.min(rate * dt, targetSpeed - unit.speed));
    if (unit.speed < 0) unit.speed = 0;
    unit.x += Math.sin(unit.heading) * unit.speed * dt;
    unit.z += Math.cos(unit.heading) * unit.speed * dt;
    resolvePoliceCarSolid(unit);
    return false;
  }

  // Officers only react to what they can see: very close, or ahead within their field of view
  function unitCanSeePlayer(unit: PoliceUnit): boolean {
    const px = foot.active ? foot.x : sim.x;
    const pz = foot.active ? foot.z : sim.z;
    const dx = px - unit.x;
    const dz = pz - unit.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 9) return true;
    if (dist > 44) return false;
    const hx = Math.sin(unit.heading);
    const hz = Math.cos(unit.heading);
    return (dx * hx + dz * hz) / dist > 0.2;
  }

  // Random roads around a center for a unit to check while searching
  function buildSearchRoute(cx: number, cz: number): Waypoint[] {
    const gx0 = snapNodeG(cx);
    const gz0 = snapNodeG(cz);
    let curGx = gx0;
    let curGz = gz0;
    const pts: Waypoint[] = [{ x: cx, z: cz }];
    for (let leg = 0; leg < 5; leg++) {
      for (let tries = 0; tries < 8; tries++) {
        const nx = gx0 + Math.floor(Math.random() * 7) - 3;
        const nz = gz0 + Math.floor(Math.random() * 7) - 3;
        if (nx === curGx && nz === curGz) continue;
        const p = findRoadPath(curGx, curGz, nx, nz, 900);
        const end = p[p.length - 1];
        if (Math.abs(end.x - nodeWorld(nx)) > 0.5 || Math.abs(end.z - nodeWorld(nz)) > 0.5) continue;
        for (let i = 1; i < p.length; i++) pts.push({ x: p[i].x, z: p[i].z });
        curGx = nx;
        curGz = nz;
        break;
      }
    }
    return pts;
  }

  function acquirePoliceUnit(): PoliceUnit | null {
    const free = policeCarPool.find((c) => !policeUnits.some((u) => u.car === c));
    if (!free) return null;
    free.group.visible = true;
    return {
      car: free,
      x: 0,
      z: 0,
      heading: 0,
      speed: 0,
      ramCooldown: 0,
      mode: 'search',
      route: [],
      routeIdx: 0,
      lookTimer: 0,
      repathTimer: 0,
      lostSightTimer: 0,
      lastSeenX: 0,
      lastSeenZ: 0,
      centerX: 0,
      centerZ: 0,
      searchTimer: 0,
      lifetime: 0,
    };
  }

  function hidePoliceUnit(unit: PoliceUnit) {
    unit.car.group.visible = false;
    unit.car.sirenRedMat.emissiveIntensity = 0.08;
    unit.car.sirenBlueMat.emissiveIntensity = 0.08;
  }

  // Keep the single-patrol sim fields pointed at the nearest active unit
  function syncPatrolSim() {
    const px = foot.active ? foot.x : sim.x;
    const pz = foot.active ? foot.z : sim.z;
    let nearest: PoliceUnit | null = null;
    let best = Infinity;
    for (const u of policeUnits) {
      const d = Math.hypot(u.x - px, u.z - pz);
      if (d < best) {
        best = d;
        nearest = u;
      }
    }
    sim.patrolActive = nearest !== null;
    sim.patrolChasing = policeUnits.some((u) => u.mode === 'chase');
    if (nearest) {
      sim.patrolX = nearest.x;
      sim.patrolZ = nearest.z;
      sim.patrolHeading = nearest.heading;
    }
  }

  function resetPoliceResponse() {
    dispatch = null;
    dispatchCallTimer = 0;
    pendingUnits = [];
    for (const u of policeUnits) hidePoliceUnit(u);
    policeUnits = [];
    policePhase = 'idle';
    sim.patrolActive = false;
    sim.patrolChasing = false;
    policeInteraction = null;
    playerCuffed = false;
    for (const officer of policeOfficerPool) officer.group.visible = false;
  }

  // One patrol car cruises around on its own until its shift ends
  function spawnAmbientPatrol() {
    const unit = acquirePoliceUnit();
    if (!unit) return;
    const snapNode = (v: number) => Math.round((v + BLOCK_SIZE / 2) / BLOCK_SIZE) * BLOCK_SIZE - BLOCK_SIZE / 2;
    const baseX = snapNode(sim.x);
    const baseZ = snapNode(sim.z);
    if (Math.random() < 0.5) {
      const dir = Math.random() < 0.5 ? 1 : -1;
      unit.x = baseX - dir * 3.3;
      unit.z = sim.z - dir * 54;
      unit.heading = dir > 0 ? 0 : Math.PI;
    } else {
      const dir = Math.random() < 0.5 ? 1 : -1;
      unit.x = sim.x - dir * 54;
      unit.z = baseZ + dir * 3.3;
      unit.heading = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
    }
    unit.mode = 'ambient';
    unit.lifetime = 42 + Math.random() * 18;
    unit.car.group.position.set(unit.x, 0, unit.z);
    unit.car.group.rotation.y = unit.heading;
    policeUnits.push(unit);
    policePhase = 'ambient';
    syncPatrolSim();
  }

  function startChaseWithUnit(unit: PoliceUnit, alert: string) {
    unit.mode = 'chase';
    unit.repathTimer = 0;
    unit.route = [];
    unit.routeIdx = 0;
    unit.lostSightTimer = 0;
    unit.lastSeenX = foot.active ? foot.x : sim.x;
    unit.lastSeenZ = foot.active ? foot.z : sim.z;
    policePhase = 'chasing';
    sim.patrolChasing = true;
    sim.policeStatus = sim.wantedStars >= 2 ? 'Pursuit' : 'Warning';
    sim.evasionTimer = 0;
    sim.policeAlert = alert;
    sim.policeAlertTimer = 3.2;
  }

  // An officer is already on scene and sees a crime: the closest unit starts the pursuit at once
  function beginChase(alert: string) {
    if (dispatch || pendingUnits.length > 0) {
      dispatch = null;
      pendingUnits = [];
    }
    if (policeUnits.length === 0) spawnAmbientPatrol();
    if (policeUnits.length === 0) return;
    const px = foot.active ? foot.x : sim.x;
    const pz = foot.active ? foot.z : sim.z;
    let bestUnit: PoliceUnit | null = null;
    let bestDist = Infinity;
    for (const u of policeUnits) {
      const d = Math.hypot(u.x - px, u.z - pz);
      if (d < bestDist) {
        bestDist = d;
        bestUnit = u;
      }
    }
    if (bestUnit) startChaseWithUnit(bestUnit, alert);
  }

  function clearPolice(alert?: string) {
    resetPoliceResponse();
    sim.policeStatus = 'Clear';
    sim.policeHeat = 0;
    sim.wantedStars = 0;
    sim.offenseCount = 0;
    sim.evasionTimer = 0;
    sim.patrolSpawnCooldown = 26 + Math.random() * 14;
    if (alert) {
      sim.policeAlert = alert;
      sim.policeAlertTimer = 3.4;
    } else {
      sim.policeAlert = '';
      sim.policeAlertTimer = 0;
    }
  }

  // A dispatched witness call: three units are scheduled, the first arriving about 30 s later
  function launchDispatch(cx: number, cz: number, stars: 2 | 3) {
    dispatch = null;
    sim.wantedStars = Math.max(sim.wantedStars, stars);
    sim.policeHeat = Math.max(sim.policeHeat, stars === 3 ? 150 : 95);
    sim.policeStatus = 'Pursuit';
    sim.patrolSpawnCooldown = 22;
    const gx0 = snapNodeG(cx);
    const gz0 = snapNodeG(cz);
    pendingUnits = [
      { delay: 0, centerX: cx, centerZ: cz, near: true },
      { delay: POLICE_BACKUP_GAP, centerX: nodeWorld(gx0 + 1), centerZ: nodeWorld(gz0 + 1), near: false },
      { delay: POLICE_BACKUP_GAP * 2, centerX: nodeWorld(gx0 - 1), centerZ: nodeWorld(gz0 - 1), near: false },
    ];
    sim.policeAlert = 'Police dispatched · Units on the way';
    sim.policeAlertTimer = 3.0;
  }

  // Spawn a responder on a road node a short drive from its search center, then drive it in
  function spawnResponseUnit(centerX: number, centerZ: number, near: boolean): boolean {
    const unit = acquirePoliceUnit();
    if (!unit) return false;
    const gx0 = snapNodeG(centerX);
    const gz0 = snapNodeG(centerZ);
    const goalX = nodeWorld(gx0);
    const goalZ = nodeWorld(gz0);
    const offsets: [number, number][] = near
      ? [
          [1, 0], [-1, 0], [0, 1], [0, -1],
          [2, 0], [-2, 0], [0, 2], [0, -2],
        ]
      : [
          [4, 0], [-4, 0], [0, 4], [0, -4],
          [3, 3], [-3, 3], [3, -3], [-3, -3],
          [5, 2], [-5, -2], [2, 5], [-2, -5],
        ];
    const start = Math.floor(Math.random() * offsets.length);
    let spawnX = centerX + 60;
    let spawnZ = centerZ;
    let spawnHeading = -Math.PI / 2;
    let route: Waypoint[] = [{ x: goalX, z: goalZ }];
    for (let k = 0; k < offsets.length; k++) {
      const [ox, oz] = offsets[(start + k) % offsets.length];
      const p = findRoadPath(gx0 + ox, gz0 + oz, gx0, gz0, 2000);
      if (p.length < 2) continue;
      const end = p[p.length - 1];
      if (Math.abs(end.x - goalX) < 0.5 && Math.abs(end.z - goalZ) < 0.5) {
        spawnX = p[0].x;
        spawnZ = p[0].z;
        route = p.slice(1).map((pt) => ({ x: pt.x, z: pt.z }));
        if (route.length === 0) route = [{ x: goalX, z: goalZ }];
        spawnHeading = Math.atan2(route[0].x - spawnX, route[0].z - spawnZ);
        break;
      }
    }
    unit.x = spawnX;
    unit.z = spawnZ;
    unit.heading = spawnHeading;
    unit.mode = 'respond';
    unit.route = route;
    unit.routeIdx = 0;
    unit.centerX = centerX;
    unit.centerZ = centerZ;
    unit.searchTimer = 0;
    unit.lookTimer = 0;
    unit.car.group.position.set(unit.x, 0, unit.z);
    unit.car.group.rotation.y = unit.heading;
    policeUnits.push(unit);
    return true;
  }

  // ---- Traffic stops (warning) and busts (arrest) ----
  interface ActiveOfficer {
    visual: (typeof policeOfficerPool)[number];
    x: number;
    z: number;
    heading: number;
    phase: number;
  }
  type PoliceInteraction =
    | {
        kind: 'warning';
        phase: 'exit' | 'walk' | 'talk' | 'return';
        timer: number;
        unit: PoliceUnit;
        officer: ActiveOfficer;
      }
    | {
        kind: 'bust';
        phase: 'exit' | 'approach' | 'pull' | 'cuff' | 'done';
        timer: number;
        unit: PoliceUnit;
        officers: ActiveOfficer[];
      };
  let policeInteraction: PoliceInteraction | null = null;
  let playerCuffed = false;
  let gameOver = false;

  function makeActiveOfficer(visual: (typeof policeOfficerPool)[number], x: number, z: number, heading: number): ActiveOfficer {
    visual.group.visible = true;
    visual.group.position.set(x, 0.04, z);
    visual.group.rotation.y = heading;
    visual.leftLeg.rotation.x = 0;
    visual.rightLeg.rotation.x = 0;
    visual.leftArm.rotation.x = 0;
    visual.rightArm.rotation.x = 0;
    return { visual, x, z, heading, phase: 0 };
  }

  function hideOfficer(off: ActiveOfficer) {
    off.visual.group.visible = false;
  }

  // Walk an officer to a spot; returns true on arrival
  function walkOfficer(off: ActiveOfficer, tx: number, tz: number, walkSpeed: number, dt: number): boolean {
    const dx = tx - off.x;
    const dz = tz - off.z;
    const dist = Math.hypot(dx, dz);
    if (dist <= 0.6) {
      off.visual.leftLeg.rotation.x *= 0.75;
      off.visual.rightLeg.rotation.x *= 0.75;
      off.visual.leftArm.rotation.x *= 0.75;
      off.visual.rightArm.rotation.x *= 0.75;
      return true;
    }
    const step = Math.min(dist, walkSpeed * dt);
    // Try the direct line first, then stepped detours around props in the way
    const baseAng = Math.atan2(dx, dz);
    let movedAng = baseAng;
    let moved = false;
    for (const angOff of [0, 0.65, -0.65, 1.25, -1.25, 1.85, -1.85]) {
      const ang = baseAng + angOff;
      const sx = off.x + Math.sin(ang) * step;
      const sz = off.z + Math.cos(ang) * step;
      const offSolid = resolveSolid(sx, sz, 0.4, true);
      if (!offSolid.hit) {
        off.x = sx;
        off.z = sz;
        movedAng = ang;
        moved = true;
        break;
      }
    }
    if (!moved) {
      // Boxed in: slide against the prop
      const sx = off.x + (dx / dist) * step;
      const sz = off.z + (dz / dist) * step;
      const offSolid = resolveSolid(sx, sz, 0.4, true);
      off.x = offSolid.x;
      off.z = offSolid.z;
    }
    off.heading = movedAng;
    off.phase += dt * (walkSpeed > 5 ? 12 : 9);
    const swing = Math.sin(off.phase) * (walkSpeed > 5 ? 0.75 : 0.55);
    off.visual.leftLeg.rotation.x = swing;
    off.visual.rightLeg.rotation.x = -swing;
    off.visual.leftArm.rotation.x = -swing * 0.8;
    off.visual.rightArm.rotation.x = swing * 0.8;
    off.visual.group.position.set(off.x, 0.04, off.z);
    off.visual.group.rotation.y = off.heading;
    return false;
  }

  function faceOfficer(off: ActiveOfficer, tx: number, tz: number) {
    off.heading = Math.atan2(tx - off.x, tz - off.z);
    off.visual.group.rotation.y = off.heading;
    off.visual.leftLeg.rotation.x *= 0.8;
    off.visual.rightLeg.rotation.x *= 0.8;
    off.visual.leftArm.rotation.x *= 0.8;
    off.visual.rightArm.rotation.x *= 0.8;
  }

  // Driver-side and passenger-side spots beside a car
  function carSideSpot(x: number, z: number, heading: number, side: 1 | -1, out: number) {
    return {
      x: x + Math.cos(heading) * side * out,
      z: z - Math.sin(heading) * side * out,
    };
  }

  // One star: the officer pulls you over, walks to your window and lets you off with a warning
  function startWarning(unit: PoliceUnit) {
    if (policeInteraction) return;
    for (const u of policeUnits) {
      u.mode = 'stop';
      u.speed = 0;
    }
    const spot = carSideSpot(unit.x, unit.z, unit.heading, 1, 1.9);
    const officer = makeActiveOfficer(policeOfficerPool[0], spot.x, spot.z, unit.heading);
    faceOfficer(officer, sim.x, sim.z);
    policeInteraction = { kind: 'warning', phase: 'exit', timer: 0.7, unit, officer };
    sim.policeStatus = 'Warning';
    sim.policeAlert = 'Officer stepping out of the patrol car';
    sim.policeAlertTimer = 2.4;
  }

  // Two or more stars: cars surround you, the officer pulls you out and cuffs you
  function startBust(unit: PoliceUnit) {
    if (policeInteraction || gameOver) return;
    for (const u of policeUnits) {
      u.mode = 'stop';
      u.speed = 0;
    }
    const sideA = carSideSpot(unit.x, unit.z, unit.heading, 1, 1.9);
    const sideB = carSideSpot(unit.x, unit.z, unit.heading, -1, 1.9);
    const officers = [
      makeActiveOfficer(policeOfficerPool[0], sideA.x, sideA.z, unit.heading),
      makeActiveOfficer(policeOfficerPool[1], sideB.x, sideB.z, unit.heading),
    ];
    faceOfficer(officers[0], sim.x, sim.z);
    faceOfficer(officers[1], sim.x, sim.z);
    policeInteraction = { kind: 'bust', phase: 'exit', timer: 0.6, unit, officers };
    sim.policeAlert = 'Police are surrounding your car';
    sim.policeAlertTimer = 2.6;
  }

  function triggerGameOver() {
    gameOver = true;
    playerCuffed = true;
    sim.policeStatus = 'Arrested';
    sim.speed = 0;
    foot.speed = 0;
    sim.policeAlert = 'Busted · You are under arrest';
    sim.policeAlertTimer = 3.5;
  }

  function updatePoliceInteraction(dt: number, _now: number) {
    const inter = policeInteraction;
    if (!inter || gameOver) return;

    if (inter.kind === 'warning') {
      const off = inter.officer;
      const win = foot.active
        ? { x: foot.x + 0.9, z: foot.z + 0.6 }
        : carSideSpot(sim.x, sim.z, sim.heading, 1, 2.2);
      if (inter.phase === 'exit') {
        inter.timer -= dt;
        if (inter.timer <= 0) inter.phase = 'walk';
      } else if (inter.phase === 'walk') {
        if (walkOfficer(off, win.x, win.z, 3.4, dt)) {
          inter.phase = 'talk';
          inter.timer = 2.8;
          faceOfficer(off, foot.active ? foot.x : sim.x, foot.active ? foot.z : sim.z);
          sim.policeAlert = 'Officer: "Slow down out there. This is a warning."';
          sim.policeAlertTimer = 3.0;
        }
      } else if (inter.phase === 'talk') {
        inter.timer -= dt;
        faceOfficer(off, foot.active ? foot.x : sim.x, foot.active ? foot.z : sim.z);
        if (inter.timer <= 0) inter.phase = 'return';
      } else if (inter.phase === 'return') {
        const home = carSideSpot(inter.unit.x, inter.unit.z, inter.unit.heading, 1, 1.9);
        if (walkOfficer(off, home.x, home.z, 4.0, dt)) {
          hideOfficer(off);
          hidePoliceUnit(inter.unit);
          policeUnits = policeUnits.filter((u) => u !== inter.unit);
          policeInteraction = null;
          clearPolice('Warning given · Drive safe');
        }
      }
      return;
    }

    // Bust sequence
    const offs = inter.officers;
    if (inter.phase === 'exit') {
      inter.timer -= dt;
      if (inter.timer <= 0) inter.phase = 'approach';
    } else if (inter.phase === 'approach') {
      const targetA = foot.active ? { x: foot.x, z: foot.z } : carSideSpot(sim.x, sim.z, sim.heading, 1, 1.6);
      const targetB = foot.active ? { x: foot.x, z: foot.z } : carSideSpot(sim.x, sim.z, sim.heading, -1, 1.6);
      const arrivedA = walkOfficer(offs[0], targetA.x, targetA.z, 7.6, dt);
      const arrivedB = walkOfficer(offs[1], targetB.x, targetB.z, 7.6, dt);
      if (arrivedA || arrivedB) {
        inter.phase = 'pull';
        inter.timer = 1.1;
        sim.policeAlert = 'Police: "You are under arrest!"';
        sim.policeAlertTimer = 2.6;
        playerCuffed = true;
        if (!foot.active) {
          // Pull the driver out of the car
          foot.active = true;
          foot.speed = 0;
          const out = carSideSpot(sim.x, sim.z, sim.heading, 1, 2.7);
          foot.x = out.x;
          foot.z = out.z;
          foot.heading = sim.heading;
          playerAvatar.group.visible = true;
          playerAvatar.group.position.set(foot.x, 0.06, foot.z);
          playerAvatar.group.rotation.y = foot.heading;
        }
        foot.speed = 0;
        sim.speed = 0;
      }
    } else if (inter.phase === 'pull') {
      inter.timer -= dt;
      for (const off of offs) faceOfficer(off, foot.active ? foot.x : sim.x, foot.active ? foot.z : sim.z);
      if (inter.timer <= 0) {
        inter.phase = 'cuff';
        inter.timer = 1.8;
        sim.policeAlert = 'Officer: "Hands behind your back."';
        sim.policeAlertTimer = 2.2;
      }
    } else if (inter.phase === 'cuff') {
      inter.timer -= dt;
      for (const off of offs) faceOfficer(off, foot.active ? foot.x : sim.x, foot.active ? foot.z : sim.z);
      if (inter.timer <= 0) {
        inter.phase = 'done';
        triggerGameOver();
      }
    }
  }

  function updatePoliceUnits(dt: number, playerSpeedMph: number, now: number) {
    const px = foot.active ? foot.x : sim.x;
    const pz = foot.active ? foot.z : sim.z;

    // Staggered arrival of the dispatched units
    for (let i = pendingUnits.length - 1; i >= 0; i--) {
      const p = pendingUnits[i];
      p.delay -= dt;
      if (p.delay <= 0) {
        if (spawnResponseUnit(p.centerX, p.centerZ, p.near)) pendingUnits.splice(i, 1);
      }
    }

    if (sim.policeStatus === 'Arrested') return;

    let anyChasing = false;
    for (let i = policeUnits.length - 1; i >= 0; i--) {
      const unit = policeUnits[i];
      if (unit.mode === 'ambient') continue;
      if (unit.mode === 'stop') {
        // Parked at a traffic stop or bust: lights keep flashing
        unit.car.group.position.set(unit.x, 0, unit.z);
        unit.car.group.rotation.y = unit.heading;
        unit.car.group.visible = true;
        const stoppedFlash = Math.sin(now * 0.02 + i * 0.9) > 0;
        unit.car.sirenRedMat.emissiveIntensity = stoppedFlash ? 1.3 : 0.1;
        unit.car.sirenBlueMat.emissiveIntensity = !stoppedFlash ? 1.3 : 0.1;
        continue;
      }

      // An officer who spots the player during a search starts the pursuit
      if (unit.mode === 'search' && unitCanSeePlayer(unit)) {
        startChaseWithUnit(unit, 'Police spotted you');
      }

      if (unit.mode === 'respond') {
        if (driveUnit(unit, 15.5, dt)) {
          unit.mode = 'search';
          unit.lookTimer = 1.4;
          unit.searchTimer = POLICE_SEARCH_SECONDS;
          unit.route = buildSearchRoute(unit.centerX, unit.centerZ);
          unit.routeIdx = 0;
          sim.policeAlert = 'Police arrived · Units searching the area';
          sim.policeAlertTimer = 3.2;
        }
      } else if (unit.mode === 'search') {
        unit.searchTimer -= dt;
        if (unit.lookTimer > 0) {
          // Pause at a spot and look around
          unit.lookTimer -= dt;
          unit.heading += dt * 1.5;
        } else if (unit.routeIdx >= unit.route.length) {
          unit.route = buildSearchRoute(unit.centerX, unit.centerZ);
          unit.routeIdx = 0;
          unit.lookTimer = 0.8;
        } else if (driveUnit(unit, 10.5, dt)) {
          unit.lookTimer = 1.8;
        }
        if (unit.searchTimer <= 0 && !policeUnits.some((u) => u.mode === 'chase')) {
          hidePoliceUnit(unit);
          policeUnits.splice(i, 1);
          continue;
        }
      } else if (unit.mode === 'chase') {
        anyChasing = true;
        const seen = unitCanSeePlayer(unit);
        if (seen) {
          unit.lastSeenX = px;
          unit.lastSeenZ = pz;
          unit.lostSightTimer = 0;
        } else {
          unit.lostSightTimer += dt;
        }
        const targetX = seen ? px : unit.lastSeenX;
        const targetZ = seen ? pz : unit.lastSeenZ;
        const distTarget = Math.hypot(targetX - unit.x, targetZ - unit.z);
        if (!seen && unit.lostSightTimer > 6) {
          // Lost the player: search around the last known spot
          unit.mode = 'search';
          unit.centerX = unit.lastSeenX;
          unit.centerZ = unit.lastSeenZ;
          unit.searchTimer = POLICE_SEARCH_SECONDS;
          unit.lookTimer = 1.2;
          unit.route = buildSearchRoute(unit.centerX, unit.centerZ);
          unit.routeIdx = 0;
          sim.policeAlert = 'Police lost you · Searching the area';
          sim.policeAlertTimer = 3.2;
        } else {
          const baseChaseSpeed = sim.wantedStars >= 3 ? 21.5 : sim.wantedStars === 2 ? 18.5 : 16.5;
          const chaseSpeed = Math.max(baseChaseSpeed, playerSpeedMph * 0.44704 + 2.2);
          unit.repathTimer -= dt;
          if (unit.repathTimer <= 0 || unit.route.length === 0) {
            unit.repathTimer = 0.9;
            unit.route =
              distTarget < 26
                ? [{ x: targetX, z: targetZ }]
                : buildRoadRoute(unit.x, unit.z, targetX, targetZ);
            unit.routeIdx = 0;
          }
          driveUnit(unit, chaseSpeed, dt);

          if (!policeInteraction) {
            if (sim.wantedStars >= 2) {
              // 2+ stars: ram the player's car until it breaks
              if (!foot.active && sim.integrity > 0) {
                const dxc = sim.x - unit.x;
                const dzc = sim.z - unit.z;
                const dc = Math.hypot(dxc, dzc);
                if (dc < 4.3 && sim.collisionCooldown <= 0) {
                  const impact = Math.min(1, Math.max(0.4, unit.speed / 16 + 0.3));
                  sim.integrity = Math.max(0, sim.integrity - (11 + sim.wantedStars * 2));
                  sim.collisionCooldown = 0.85;
                  camShake = Math.max(camShake, 0.5 * impact + 0.15);
                  audio.playCollision(impact);
                  spawnImpactSparks((sim.x + unit.x) * 0.5, 0.75, (sim.z + unit.z) * 0.5);
                  if (dc > 0.01) {
                    sim.x += (dxc / dc) * (4.3 - dc);
                    sim.z += (dzc / dc) * (4.3 - dc);
                  }
                  sim.speed *= 0.62;
                }
              }
              if (sim.integrity <= 0) {
                sim.broken = true;
                sim.speed = 0;
                startBust(unit);
              } else if (foot.active && distTarget < 8) {
                startBust(unit);
              }
            } else if (sim.wantedStars === 1 && distTarget < 12) {
              // 1 star: a traffic stop once the player slows down or stops
              const stopped = foot.active || playerSpeedMph < 8;
              if (stopped) startWarning(unit);
            }
          }
        }
      }

      unit.car.group.position.set(unit.x, 0, unit.z);
      unit.car.group.rotation.y = unit.heading;
      unit.car.group.visible = true;
      const flash = Math.sin(now * 0.02 + i * 0.9) > 0;
      const bright = unit.mode === 'chase' || unit.mode === 'respond' ? 1.5 : 0.95;
      unit.car.sirenRedMat.emissiveIntensity = flash ? bright : 0.1;
      unit.car.sirenBlueMat.emissiveIntensity = !flash ? bright : 0.1;
    }

    if (anyChasing) {
      sim.patrolChasing = true;
      // Prolonged high-speed evasion gradually escalates heat toward 3 stars
      if (!foot.active && playerSpeedMph > 26 && sim.wantedStars < 3) {
        sim.evasionTimer += dt;
        if (sim.evasionTimer > 14) {
          sim.evasionTimer = 0;
          sim.policeHeat = Math.min(180, sim.policeHeat + 38);
          const nextStars = heatToStars(sim.policeHeat);
          if (nextStars > sim.wantedStars) {
            sim.wantedStars = nextStars;
            sim.policeAlert = nextStars === 3 ? 'Police alert · Evading pursuit' : 'Police alert · Pursuit escalated';
            sim.policeAlertTimer = 3.2;
          }
        }
      }
      sim.wantedStars = Math.max(sim.wantedStars, heatToStars(sim.policeHeat));
      if (!gameOver) {
        sim.policeStatus = sim.wantedStars >= 2 ? 'Pursuit' : 'Warning';
      }
    } else {
      sim.patrolChasing = false;
    }

    if (policeUnits.length === 0 && pendingUnits.length === 0) {
      if (!gameOver && sim.policeStatus !== 'Clear') {
        clearPolice('Police gave up · You lost them');
      }
      return;
    }

    const hasResponders = policeUnits.some(
      (u) => u.mode === 'respond' || u.mode === 'search' || u.mode === 'stop',
    );
    policePhase = anyChasing ? 'chasing' : hasResponders ? 'searching' : 'ambient';
    syncPatrolSim();
  }

  // A witness call starts a dispatch; officers arrive about 30 s later
  function dispatchPolice(cx: number, cz: number, stars: 2 | 3, reason: string) {
    if (sim.policeStatus === 'Arrested') return;
    if (policeUnits.length > 0 || pendingUnits.length > 0 || dispatch !== null) {
      sim.wantedStars = Math.max(sim.wantedStars, stars);
      sim.policeHeat = Math.max(sim.policeHeat, stars === 3 ? 150 : 95);
      if (dispatch) {
        if (stars > dispatch.stars) {
          dispatch.stars = stars;
          dispatch.reason = reason;
          dispatch.x = cx;
          dispatch.z = cz;
        }
      } else if (policeUnits.some((u) => u.mode === 'search') && !policeUnits.some((u) => u.mode === 'chase')) {
        // A new call while units already search: keep them out longer
        for (const u of policeUnits) {
          if (u.mode === 'search') u.searchTimer = Math.max(u.searchTimer, 30);
        }
        sim.policeAlert = 'Police alert · More officers requested';
        sim.policeAlertTimer = 3.2;
      }
      return;
    }
    dispatch = { x: cx, z: cz, stars, reason };
    dispatchCallTimer = POLICE_RESPONSE_SECONDS;
    sim.offenseCount += 1;
    sim.wantedStars = Math.max(sim.wantedStars, stars);
    sim.policeHeat = Math.max(sim.policeHeat, stars === 3 ? 150 : 95);
    sim.policeStatus = 'Pursuit';
    sim.evasionTimer = 0;
    // An ambient patrol cruising around goes off shift for the incoming response units
    if (policeUnits.length > 0) {
      for (const u of policeUnits) hidePoliceUnit(u);
      policeUnits = [];
      sim.patrolActive = false;
      sim.patrolChasing = false;
      sim.patrolSpawnCooldown = POLICE_RESPONSE_SECONDS + 25;
    }
    sim.policeAlert = 'Witness called police · Officers on the way';
    sim.policeAlertTimer = 3.4;
  }

  // An officer who sees a pedestrian hit starts a pursuit on the spot
  function applyOfficerWitnessedWanted(stars: 2 | 3, reason: string) {
    if (sim.policeStatus === 'Arrested') return;
    sim.offenseCount += 1;
    sim.wantedStars = Math.max(sim.wantedStars, stars);
    sim.policeHeat = Math.max(sim.policeHeat, stars === 3 ? 150 : 95);
    sim.violationCooldown = 2.6;
    beginChase(`Police saw it · ${reason}`);
  }

  function isCopNearby() {
    return sim.patrolActive && Math.hypot(sim.x - sim.patrolX, sim.z - sim.patrolZ) < 62;
  }

  function findWitness(x: number, z: number): Pedestrian | null {
    let best: Pedestrian | null = null;
    let bestDist = 40;
    for (const ped of pedestrians) {
      if (ped.isChild || ped.down) continue;
      const d = Math.hypot(ped.x - x, ped.z - z);
      if (d < bestDist) {
        bestDist = d;
        best = ped;
      }
    }
    return best;
  }

  function reportPedestrianCrime(victim: Pedestrian, killed: boolean) {
    const stars = killed ? 3 : 2;
    const reason = killed ? 'Pedestrian killed' : 'Pedestrian hit';
    // Don't let the reckless-driving checks stack more stars on top of this hit
    sim.violationCooldown = 2.6;
    if (isCopNearby()) {
      pendingCall = null;
      applyOfficerWitnessedWanted(stars, reason);
      return;
    }
    if (pendingCall && !pendingCall.witness.down) {
      if (stars > pendingCall.stars) {
        pendingCall.stars = stars;
        pendingCall.reason = reason;
        pendingCall.x = victim.x;
        pendingCall.z = victim.z;
      }
      return;
    }
    const witness = findWitness(victim.x, victim.z);
    pendingCall = witness ? { witness, stars, reason, timer: 2.5, x: victim.x, z: victim.z } : null;
    if (witness) {
      sim.policeAlert = 'Witness is calling the police';
      sim.policeAlertTimer = 2.5;
    }
  }

  function updatePendingCall(dt: number) {
    if (!pendingCall) return;
    const { witness } = pendingCall;
    if (witness.down) {
      // The caller got run over; someone else nearby may take over
      const next = findWitness(witness.x, witness.z);
      pendingCall = next ? { ...pendingCall, witness: next, timer: 2.5 } : null;
      return;
    }
    if (witness.reactMode !== 'jumpBack') {
      witness.reactMode = 'callPolice';
      witness.reactTimer = 0.2;
    }
    pendingCall.timer -= dt;
    if (pendingCall.timer <= 0) {
      dispatchPolice(pendingCall.x, pendingCall.z, pendingCall.stars, pendingCall.reason);
      pendingCall = null;
    }
  }

  function rebuildGpsRoute(startX: number, startZ: number, heading: number, keepDestination = false) {
    const halfB = BLOCK_SIZE / 2;
    const snapNodeIdx = (v: number) => Math.round((v + halfB) / BLOCK_SIZE);
    let startNodeGx = snapNodeIdx(startX);
    let startNodeGz = snapNodeIdx(startZ);
    const fx = Math.sin(heading);
    const fz = Math.cos(heading);
    const dirX = Math.abs(fx) >= Math.abs(fz) ? (fx >= 0 ? 1 : -1) : 0;
    const dirZ = dirX === 0 ? (fz >= 0 ? 1 : -1) : 0;

    const curNodeWorldX = startNodeGx * BLOCK_SIZE - halfB;
    const curNodeWorldZ = startNodeGz * BLOCK_SIZE - halfB;
    const dotAhead = (curNodeWorldX - startX) * dirX + (curNodeWorldZ - startZ) * dirZ;
    if (dotAhead < 4) {
      const nextGx = startNodeGx + dirX;
      const nextGz = startNodeGz + dirZ;
      const m = getCellRoadMask(startNodeGx, startNodeGz);
      const edgeExists =
        (dirX === 1 && m.nodeE) ||
        (dirX === -1 && m.nodeW) ||
        (dirZ === 1 && m.nodeS) ||
        (dirZ === -1 && m.nodeN);
      if (edgeExists) {
        startNodeGx = nextGx;
        startNodeGz = nextGz;
      }
    }

    const curBiome = getBiomeAtWorld(startX, startZ);

    if (sim.routingToGas) {
      const goalNodeGx = snapNodeIdx(sim.gasTargetX);
      const goalNodeGz = snapNodeIdx(sim.gasTargetZ);
      sim.goalX = goalNodeGx * BLOCK_SIZE - halfB;
      sim.goalZ = goalNodeGz * BLOCK_SIZE - halfB;
      const path = findRoadPath(startNodeGx, startNodeGz, goalNodeGx, goalNodeGz, 1400);
      path.push({ x: sim.gasTargetX, z: sim.gasTargetZ });
      sim.waypoints = path;
      return;
    }

    if (curBiome === 'suburbs') {
      const finalWp = scenicCityChain[scenicCityChain.length - 1];
      const directEntry = getNearestCityEntryPoint(startX, startZ);
      const directDist = Math.abs(directEntry.nodeGx - startNodeGx) + Math.abs(directEntry.nodeGz - startNodeGz);

      // Find the best forward checkpoint along the scenic multi-turn suburban route
      let bestIdx = 0;
      let bestManh = Infinity;
      for (let i = 0; i < scenicCityChain.length; i++) {
        const wp = scenicCityChain[i];
        const d = Math.abs(wp.gx - startNodeGx) + Math.abs(wp.gz - startNodeGz);
        if (d < bestManh) {
          bestManh = d;
          bestIdx = i;
        }
      }
      // Advance past the checkpoint we're already standing on
      if (bestIdx < scenicCityChain.length - 1 && bestManh <= 1) {
        bestIdx++;
      } else if (bestIdx < scenicCityChain.length - 1) {
        const nextWp = scenicCityChain[bestIdx + 1];
        const curWp = scenicCityChain[bestIdx];
        // If we are already between curWp and nextWp, aim straight for nextWp so we never backtrack
        const segMinX = Math.min(curWp.gx, nextWp.gx);
        const segMaxX = Math.max(curWp.gx, nextWp.gx);
        const segMinZ = Math.min(curWp.gz, nextWp.gz);
        const segMaxZ = Math.max(curWp.gz, nextWp.gz);
        if (
          startNodeGx >= segMinX - 1 &&
          startNodeGx <= segMaxX + 1 &&
          startNodeGz >= segMinZ - 1 &&
          startNodeGz <= segMaxZ + 1
        ) {
          bestIdx++;
        }
      }

      // If the player wandered far off the scenic corridor toward another border section, route directly there
      if (bestManh > 10 && directDist + 4 < Math.abs(finalWp.gx - startNodeGx) + Math.abs(finalWp.gz - startNodeGz)) {
        sim.goalX = directEntry.x;
        sim.goalZ = directEntry.z;
        sim.waypoints = findRoadPath(startNodeGx, startNodeGz, directEntry.nodeGx, directEntry.nodeGz, 1400);
        return;
      }

      sim.goalX = finalWp.gx * BLOCK_SIZE - halfB;
      sim.goalZ = finalWp.gz * BLOCK_SIZE - halfB;
      const fullPath: Waypoint[] = [];
      let curGx = startNodeGx;
      let curGz = startNodeGz;
      for (let i = bestIdx; i < scenicCityChain.length; i++) {
        const target = scenicCityChain[i];
        const leg = findRoadPath(curGx, curGz, target.gx, target.gz, 900);
        for (let j = 0; j < leg.length; j++) {
          const pt = leg[j];
          if (
            fullPath.length > 0 &&
            Math.abs(fullPath[fullPath.length - 1].x - pt.x) < 1 &&
            Math.abs(fullPath[fullPath.length - 1].z - pt.z) < 1
          ) {
            continue;
          }
          fullPath.push(pt);
        }
        curGx = target.gx;
        curGz = target.gz;
      }
      sim.waypoints = fullPath;
      return;
    }

            // Downtown city cruising: pick a real connected intersection ahead
    let goalNodeGx = snapNodeIdx(sim.goalX);
    let goalNodeGz = snapNodeIdx(sim.goalZ);
    if (!keepDestination || Math.hypot(sim.goalX - startX, sim.goalZ - startZ) < BLOCK_SIZE * 1.5) {
      goalNodeGx = startNodeGx + dirX * 5 + (dirX === 0 ? -2 : 0);
      goalNodeGz = startNodeGz + dirZ * 5 + (dirZ === 0 ? -2 : 0);
      sim.goalX = goalNodeGx * BLOCK_SIZE - halfB;
      sim.goalZ = goalNodeGz * BLOCK_SIZE - halfB;
    }
    sim.waypoints = findRoadPath(startNodeGx, startNodeGz, goalNodeGx, goalNodeGz, 1100);
  }

  function applyCheckpointReset(targetBiome: Biome) {
    deferredBuilds.length = 0;
    for (const rec of chunks.values()) {
      scene.remove(rec.group);
      pendingChunkDisposals.push(rec.group);
    }
    chunks.clear();
    citySignalMeshes.length = 0;
    swayingTrees.length = 0;
    seatedBenchNpcs.length = 0;
    swingingSeats.length = 0;
    interactables.length = 0;
    leaveFootSpot();
    inventory.fill(null);
    equippedSlot = -1;
    clearBasket();
    resetCheckout();
    sprinklers.length = 0;
    porchFlags.length = 0;
    chimneys.length = 0;
    butterflies.length = 0;
    pigeons.length = 0;
    speedBumps.length = 0;
    perchSpots.length = 0;
    homeResidents.length = 0;
    suburbEvents.length = 0;
    resolvedEventIds.clear();
    for (const pb of perchedBirds) {
      pb.assignedSpot = null;
      pb.mode = 'perched';
      pb.mesh.visible = false;
    }

    sim.x = targetBiome === 'city' ? cityStartX : initialRoadX;
    sim.z = targetBiome === 'city' ? cityStartZ : 22;
    sim.heading = Math.PI;
    sim.speed = 0;
    sim.steerAngle = 0;
    sim.integrity = 100;
    sim.fuel = 100;
    sim.money = 1000;
    sim.hunger = 100;
    sim.eventToast = '';
    sim.eventToastTimer = 0;
    sim.isRefueling = false;
    sim.routingToGas = false;
    sim.biome = targetBiome;
    sim.distanceMeters =
      targetBiome === 'city' ? CITY_UNLOCK_MILES * METERS_PER_MILE : 0.08 * METERS_PER_MILE;
    sim.policeStatus = 'Clear';
    sim.policeHeat = 0;
    sim.wantedStars = 0;
    sim.policeAlert = '';
    sim.policeAlertTimer = 0;
    sim.offenseCount = 0;
    sim.evasionTimer = 0;
    sim.patrolActive = false;
    sim.patrolChasing = false;
    sim.patrolSpawnCooldown = 14;
    sim.broken = false;
    sim.collisionCooldown = 0;
    gameOver = false;
    resetPoliceResponse();
    sim.lastStopNodeKey = '';
    sim.stoppedAtCurrentNode = false;
    sim.violationCooldown = 0;
    sim.arrestTimer = 0;
    foot.active = false;
    foot.speed = 0;
    hideGasNozzle();
    playerAvatar.group.visible = false;
    // Redistribute pedestrians evenly across sidewalks around the new spawn location
    for (let i = 0; i < pedestrians.length; i++) {
      const ped = pedestrians[i];
      resetRagdoll(ped);
      pendingCall = null;
      ped.x = 999999;
      ped.z = 999999;
    }
    for (let i = 0; i < pedestrians.length; i++) {
      const ped = pedestrians[i];
      const spot = findEvenSidewalkSpot(sim.x, sim.z, i, i, 12, 132);
      ped.x = spot.x;
      ped.z = spot.z;
      ped.dirX = spot.dirX;
      ped.dirZ = spot.dirZ;
      ped.reactMode = 'none';
      ped.reactTimer = 0;
      ped.reactSideOffset = 0;
      ped.mesh.position.set(ped.x, 0.16, ped.z);
      ped.mesh.rotation.y = Math.atan2(ped.dirX, ped.dirZ);
    }
    rebuildGpsRoute(sim.x, sim.z, sim.heading, false);
  }

  function syncChunks() {
    const pgx = Math.round(getFocusX() / BLOCK_SIZE);
    const pgZ = Math.round(getFocusZ() / BLOCK_SIZE);
    const activeKeys = new Set<string>();
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        activeKeys.add(`${pgx + dx},${pgZ + dz}`);
      }
    }
    // Take old chunks out of the scene right away, but free their memory on later frames
    let removedAny = false;
    for (const [key, rec] of chunks.entries()) {
      if (!activeKeys.has(key)) {
        scene.remove(rec.group);
        chunks.delete(key);
        pendingChunkDisposals.push(rec.group);
        removedAny = true;
      }
    }
    if (removedAny) {
      const isInScene = (obj: THREE.Object3D) => {
        let cur: THREE.Object3D | null = obj;
        while (cur) {
          if (cur === scene) return true;
          cur = cur.parent;
        }
        return false;
      };
      for (let i = swayingTrees.length - 1; i >= 0; i--) {
        if (!isInScene(swayingTrees[i].crown)) swayingTrees.splice(i, 1);
      }
      for (let i = seatedBenchNpcs.length - 1; i >= 0; i--) {
        if (!isInScene(seatedBenchNpcs[i].mesh)) seatedBenchNpcs.splice(i, 1);
      }
      for (let i = citySignalMeshes.length - 1; i >= 0; i--) {
        const sig = citySignalMeshes[i];
        const anchor = sig.nsRed ?? sig.ewRed ?? sig.pedNsWalk ?? sig.pedEwWalk;
        if (!anchor || !isInScene(anchor)) citySignalMeshes.splice(i, 1);
      }
      for (let i = swingingSeats.length - 1; i >= 0; i--) {
        if (!isInScene(swingingSeats[i].pivot)) swingingSeats.splice(i, 1);
      }
      for (let i = interactables.length - 1; i >= 0; i--) {
        if (!isInScene(interactables[i].marker)) interactables.splice(i, 1);
      }
      for (let i = sprinklers.length - 1; i >= 0; i--) {
        if (!isInScene(sprinklers[i].head)) sprinklers.splice(i, 1);
      }
      for (let i = porchFlags.length - 1; i >= 0; i--) {
        if (!isInScene(porchFlags[i].cloth)) porchFlags.splice(i, 1);
      }
      for (let i = chimneys.length - 1; i >= 0; i--) {
        if (!isInScene(chimneys[i].owner)) chimneys.splice(i, 1);
      }
      for (let i = butterflies.length - 1; i >= 0; i--) {
        if (!isInScene(butterflies[i].group)) butterflies.splice(i, 1);
      }
      for (let i = pigeons.length - 1; i >= 0; i--) {
        if (!isInScene(pigeons[i].group)) pigeons.splice(i, 1);
      }
      for (let i = speedBumps.length - 1; i >= 0; i--) {
        if (!isInScene(speedBumps[i].owner)) speedBumps.splice(i, 1);
      }
      for (let i = perchSpots.length - 1; i >= 0; i--) {
        if (!isInScene(perchSpots[i].owner)) perchSpots.splice(i, 1);
      }
      for (let i = homeResidents.length - 1; i >= 0; i--) {
        if (!isInScene(homeResidents[i].owner)) homeResidents.splice(i, 1);
      }
      for (let i = suburbEvents.length - 1; i >= 0; i--) {
        if (!isInScene(suburbEvents[i].owner)) suburbEvents.splice(i, 1);
      }
      for (const pb of perchedBirds) {
        if (pb.assignedSpot && !isInScene(pb.assignedSpot.owner)) {
          pb.assignedSpot = null;
          pb.mode = 'perched';
          pb.mesh.visible = false;
        }
      }
    }

    // Finish a deferred heavy sub-build first, then skip new chunk building for this frame
    if (deferredBuilds.length > 0) {
      const job = deferredBuilds.shift();
      if (job) job();
      return;
    }

    // Build the nearest missing chunk: at most one new chunk per frame
    let buildGx = 0;
    let buildGz = 0;
    let buildKey = '';
    let buildBest = Infinity;
    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        const gx = pgx + dx;
        const gz = pgZ + dz;
        const key = `${gx},${gz}`;
        if (chunks.has(key)) continue;
        // Center first, then the inner ring, then the outer ring (closest corner first)
        const score = Math.max(Math.abs(dx), Math.abs(dz)) * 100 + dx * dx + dz * dz;
        if (score < buildBest) {
          buildBest = score;
          buildGx = gx;
          buildGz = gz;
          buildKey = key;
        }
      }
    }
    if (buildKey) {
      const chunkBiome = getBiomeAtGrid(buildGx, buildGz);
      const rec = createChunk(worldCtx, buildGx, buildGz, chunkBiome);
      scene.add(rec.group);
      chunks.set(buildKey, rec);
      // Do not add cleanup work to a frame that just built a chunk
      return;
    }

    // Free old chunks one by one within a small time limit per frame
    const frameStart = performance.now();
    while (pendingChunkDisposals.length > 0 && performance.now() - frameStart < CHUNK_DISPOSE_BUDGET_MS) {
      const oldGroup = pendingChunkDisposals.shift();
      if (!oldGroup) break;
      disposeChunkGroup(oldGroup, sharedGeos, sharedMats);
    }
  }

  rebuildGpsRoute(sim.x, sim.z, sim.heading, false);
  syncChunks();
  playerCar.position.set(sim.x, 0, sim.z);
  playerCar.rotation.y = sim.heading;
  camera.position.set(sim.x - Math.sin(sim.heading) * 9.2, 4.35, sim.z - Math.cos(sim.heading) * 9.2);
  camera.lookAt(sim.x + Math.sin(sim.heading) * 6.5, 1.35, sim.z + Math.cos(sim.heading) * 6.5);

  if (!isSoftwareGl) {
    renderer.compile(scene, camera);
  }

  let disposed = false;
  let frameId = 0;
  let timerId = 0;
  let lastTime = performance.now();
  let lastHudSync = 0;

  function scheduleNext(cb: () => void) {
    if (disposed) return;
    if (isSoftwareGl) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          timerId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          timerId = window.setTimeout(cb, 80);
        }
      };
      timerId = window.setTimeout(poll, 5);
    } else {
      frameId = requestAnimationFrame(cb);
    }
  }

  // Every crossing reads the same clock with its own fixed offset, so signals
  // change on separate schedules instead of the whole city flipping at once.
  const signalCycleSeconds = () => SIGNAL_PHASE_START[sim.signalPhase] + sim.trafficLightTimer;
  const nodeSignalPhase = (nodeGx: number, nodeGz: number) =>
    signalPhaseAtNode(nodeGx, nodeGz, signalCycleSeconds());
  const nodeSignalPhaseAtWorld = (nodeX: number, nodeZ: number) =>
    nodeSignalPhase(
      Math.round((nodeX + BLOCK_SIZE / 2) / BLOCK_SIZE),
      Math.round((nodeZ + BLOCK_SIZE / 2) / BLOCK_SIZE),
    );

  const applySignalPhase = (nowMs = performance.now()) => {
    const cycle = signalCycleSeconds();
    const flashOn = Math.sin(nowMs * 0.012) > 0;
    for (const sig of citySignalMeshes) {
      const phase = signalPhaseAtNode(sig.nodeGx, sig.nodeGz, cycle);
      const nsGreenNow = phase === 'nsGreen';
      const nsYellowNow = phase === 'nsYellow';
      const ewGreenNow = phase === 'ewGreen';
      const ewYellowNow = phase === 'ewYellow';
      if (sig.nsRed) {
        sig.nsRed.material =
          nsGreenNow || nsYellowNow ? assets.matSignalRedOff : assets.matSignalRedOn;
      }
      if (sig.nsAmber) {
        sig.nsAmber.material = nsYellowNow ? assets.matSignalAmberOn : assets.matSignalAmberOff;
      }
      if (sig.nsGreen) {
        sig.nsGreen.material = nsGreenNow ? assets.matSignalGreenOn : assets.matSignalGreenOff;
      }
      if (sig.ewRed) {
        sig.ewRed.material =
          ewGreenNow || ewYellowNow ? assets.matSignalRedOff : assets.matSignalRedOn;
      }
      if (sig.ewAmber) {
        sig.ewAmber.material = ewYellowNow ? assets.matSignalAmberOn : assets.matSignalAmberOff;
      }
      if (sig.ewGreen) {
        sig.ewGreen.material = ewGreenNow ? assets.matSignalGreenOn : assets.matSignalGreenOff;
      }
      if (sig.pedNsWalk) {
        sig.pedNsWalk.material = nsGreenNow ? assets.matPedWalkOn : assets.matPedOff;
      }
      if (sig.pedNsStop) {
        sig.pedNsStop.material = nsGreenNow
          ? assets.matPedOff
          : nsYellowNow
            ? flashOn
              ? assets.matPedDontWalkOn
              : assets.matPedOff
            : assets.matPedDontWalkOn;
      }
      if (sig.pedEwWalk) {
        sig.pedEwWalk.material = ewGreenNow ? assets.matPedWalkOn : assets.matPedOff;
      }
      if (sig.pedEwStop) {
        sig.pedEwStop.material = ewGreenNow
          ? assets.matPedOff
          : ewYellowNow
            ? flashOn
              ? assets.matPedDontWalkOn
              : assets.matPedOff
            : assets.matPedDontWalkOn;
      }
    }
  };

  const tick = () => {
    if (disposed) return;
    const now = performance.now();
    const dt = Math.min((now - lastTime) / 1000, 0.1);
    lastTime = now;

    // Atmosphere & lighting presets
    if (timeOfDay === 'day') {
      skyColor.setHex(weather === 'clear' ? 8898027 : 9741240);
      hemiLight.color.setHex(0xe4eefb);
      hemiLight.intensity = weather === 'clear' ? 0.88 : 0.78;
      sunLight.color.setHex(0xfff4e0);
      sunLight.intensity = weather === 'clear' ? 1.38 : 0.78;
      assets.matGlassLit.emissive.setHex(0);
      assets.matLampBulb.emissiveIntensity = 0.15;
      assets.matPorchLight.emissiveIntensity = 0;
      assets.matShopWindowGlow.emissiveIntensity = 0;
      assets.matStringLight.emissiveIntensity = 0.08;
      assets.cloudMat.color.setHex(weather === 'clear' ? 16777215 : 13358561);
      assets.matLampPool.opacity = 0;
      assets.matHeadlightBeam.opacity = 0;
      headlightBeams.visible = false;
      headlightPoint.intensity = 0;
      headlightPoint.visible = false;
      assets.headLightMat.emissiveIntensity = 0.25;
      moteMat.color.setHex(weather === 'fog' ? 13884904 : 16773828);
      moteMat.opacity = weather === 'rain' ? 0 : weather === 'fog' ? 0.35 : 0.48;
      planeTrailMat.opacity = weather === 'clear' ? 0.24 : 0.1;
    } else if (timeOfDay === 'sunset') {
      skyColor.setHex(16347926);
      hemiLight.color.setHex(16701354);
      hemiLight.intensity = 0.95;
      sunLight.color.setHex(16486972);
      sunLight.intensity = 1.4;
      assets.matGlassLit.emissive.setHex(16498468);
      assets.matGlassLit.emissiveIntensity = 0.35;
      assets.matLampBulb.emissiveIntensity = 0.65;
      assets.matPorchLight.emissiveIntensity = 1.15;
      assets.matShopWindowGlow.emissiveIntensity = 0.65;
      assets.matStringLight.emissiveIntensity = 1.35;
      assets.cloudMat.color.setHex(16701354);
      assets.matLampPool.opacity = 0.24;
      assets.matHeadlightBeam.opacity = 0.24;
      headlightBeams.visible = true;
      headlightPoint.visible = true;
      headlightPoint.intensity = 0.85;
      assets.headLightMat.emissiveIntensity = 1.3;
      moteMat.color.setHex(16763020);
      moteMat.opacity = weather === 'rain' ? 0 : 0.55;
      planeTrailMat.opacity = 0.18;
    } else {
      skyColor.setHex(988970);
      hemiLight.color.setHex(3359061);
      hemiLight.intensity = 0.65;
      sunLight.color.setHex(9684477);
      sunLight.intensity = 0.55;
      assets.matGlassLit.emissive.setHex(16707722);
      assets.matGlassLit.emissiveIntensity = 0.65;
      assets.matLampBulb.emissiveIntensity = 1.2;
      assets.matPorchLight.emissiveIntensity = 1.65;
      assets.matShopWindowGlow.emissiveIntensity = 1.05;
      assets.matStringLight.emissiveIntensity = 2.0;
      assets.cloudMat.color.setHex(3359061);
      assets.matLampPool.opacity = 0.52;
      assets.matHeadlightBeam.opacity = 0.44;
      headlightBeams.visible = true;
      headlightPoint.visible = true;
      headlightPoint.intensity = 1.65;
      assets.headLightMat.emissiveIntensity = 2.0;
      moteMat.color.setHex(16769128);
      moteMat.opacity = weather === 'rain' ? 0 : 0.6;
      planeTrailMat.opacity = 0.08;
    }

    // Wet road sheen during rain
    if (weather === 'rain') {
      assets.matAsphalt.roughness = 0.36;
      assets.matAsphalt.metalness = 0.24;
      assets.matAsphalt.color.setHex(2763310);
    } else {
      assets.matAsphalt.roughness = 0.92;
      assets.matAsphalt.metalness = 0;
      assets.matAsphalt.color.setHex(0x32373e);
    }

    scene.background = skyColor;
    fog.color.copy(skyColor);
    if (weather === 'fog') {
      fog.near = 25;
      fog.far = 115;
    } else if (weather === 'rain') {
      fog.near = 55;
      fog.far = 180;
    } else {
      fog.near = 95;
      fog.far = 270;
    }
    rainPoints.visible = weather === 'rain';
    motePoints.visible = weather !== 'rain';

    // Stream chunks every frame (one new chunk build or a little cleanup per frame)
    syncChunks();

    if (isPlaying) {
      if (sim.collisionCooldown > 0) sim.collisionCooldown -= dt;
      if (sim.violationCooldown > 0) sim.violationCooldown -= dt;

      sim.trafficLightTimer += dt;
      const signalDur =
        sim.signalPhase === 'nsGreen' || sim.signalPhase === 'ewGreen'
          ? 12
          : sim.signalPhase === 'nsYellow' || sim.signalPhase === 'ewYellow'
            ? 3
            : 2;
      if (sim.trafficLightTimer >= signalDur) {
        sim.trafficLightTimer = 0;
        if (sim.signalPhase === 'nsGreen') {
          sim.signalPhase = 'nsYellow';
          sim.nsGreenPhase = false;
        } else if (sim.signalPhase === 'nsYellow') {
          sim.signalPhase = 'allRedToEw';
        } else if (sim.signalPhase === 'allRedToEw') {
          sim.signalPhase = 'ewGreen';
        } else if (sim.signalPhase === 'ewGreen') {
          sim.signalPhase = 'ewYellow';
        } else if (sim.signalPhase === 'ewYellow') {
          sim.signalPhase = 'allRedToNs';
        } else {
          sim.signalPhase = 'nsGreen';
          sim.nsGreenPhase = true;
        }
      }
      // Per-intersection offsets and flashing Don't Walk hands need the lamps refreshed every frame
      applySignalPhase(now);

      if (foot.active) {
        // Walking / jogging / jumping on foot (frozen once an officer has hold of the player)
        const locked = playerCuffed || foot.ridingSwing !== null || foot.seated !== null;
        const fwd = !locked && (input.gas || input.keyGas);
        const back = !locked && (input.brake || input.keyBrake);
        const left = !locked && (input.left || input.keyLeft);
        const right = !locked && (input.right || input.keyRight);
        const sprinting = Boolean(input.keySprint) && fwd && sim.hunger > 0.5;
        const turnInput = (left ? 1 : 0) - (right ? 1 : 0);

        if (foot.ridingSwing) {
          // Swinging: follow the moving seat of the swing
          const sw = foot.ridingSwing;
          sw.pivot.getWorldPosition(interactVec);
          const ang = sw.pivot.rotation.x;
          const seatX = interactVec.x;
          const seatY = interactVec.y - 1.93 * Math.cos(ang);
          const seatZ = interactVec.z - 1.93 * Math.sin(ang);
          foot.x = seatX;
          foot.z = seatZ;
          foot.heading = 0;
          foot.speed = 0;
          playerAvatar.group.position.set(seatX, seatY - 0.42, seatZ);
          playerAvatar.group.rotation.y = 0;
          const kick = Math.sin(ang) * 0.35;
          resetKnees();
          playerAvatar.leftLeg.rotation.x = -1.35 + kick;
          playerAvatar.rightLeg.rotation.x = -1.35 + kick;
          playerAvatar.leftArm.rotation.x = -0.55;
          playerAvatar.rightArm.rotation.x = -0.55;
          playerAvatar.head.rotation.y = 0;
        } else if (foot.seated) {
          foot.x = foot.seated.x;
          foot.z = foot.seated.z;
          foot.heading = foot.seated.rotY;
          foot.speed = 0;
          // Hips rest on the seat top, thighs go forward, knees bend down like the bench NPCs
          playerAvatar.group.position.set(foot.seated.x, foot.seated.y - 0.66, foot.seated.z);
          playerAvatar.group.rotation.y = foot.seated.rotY;
          playerAvatar.leftLeg.rotation.x = -Math.PI / 2;
          playerAvatar.rightLeg.rotation.x = -Math.PI / 2;
          if (avatarLeftKnee) avatarLeftKnee.rotation.x = Math.PI / 2;
          if (avatarRightKnee) avatarRightKnee.rotation.x = Math.PI / 2;
          playerAvatar.leftArm.rotation.x = -0.45;
          playerAvatar.rightArm.rotation.x = -0.45;
          playerAvatar.head.rotation.y = 0;
        } else {
        const hungerSlow = sim.hunger <= 0.1 ? 0.78 : 1;
        const walkMax = (sprinting ? 7.2 : 4.2) * hungerSlow;
        foot.heading += turnInput * 2.85 * dt;
        const targetFootSpd = fwd ? walkMax : back ? -2.4 * hungerSlow : 0;
        foot.speed += (targetFootSpd - foot.speed) * Math.min(1, dt * 12);
        if (Math.abs(foot.speed) < 0.05 && targetFootSpd === 0) foot.speed = 0;

        foot.x += Math.sin(foot.heading) * foot.speed * dt;
        foot.z += Math.cos(foot.heading) * foot.speed * dt;

        // Vertical motion (jump arc and landing) is solved with the solid props below

        // Keep avatar smoothly walking around the parked car
        const dcx = foot.x - sim.x;
        const dcz = foot.z - sim.z;
        const dcDist = Math.hypot(dcx, dcz);
        const carBumpR = 2.0;
        if (dcDist < carBumpR && dcDist > 0.001) {
          foot.x = sim.x + (dcx / dcDist) * carBumpR;
          foot.z = sim.z + (dcz / dcDist) * carBumpR;
        }

        // Limb & gentle body bob animation
        const movingAbs = Math.abs(foot.speed);
        const walkRatio = Math.min(1, movingAbs / 4.2);
        const sprintBoost = sprinting ? 1.38 : 1.0;
        foot.phase += dt * (2.5 + movingAbs * 2.15);
        const swing = Math.sin(foot.phase) * walkRatio * (sprinting ? 0.85 : 0.56);
        resetKnees();
        if (foot.onGround) {
          playerAvatar.leftLeg.rotation.x = swing;
          playerAvatar.rightLeg.rotation.x = -swing;
          playerAvatar.leftArm.rotation.x = sprinting ? -0.65 - swing * 0.85 : -swing * 0.78;
          playerAvatar.rightArm.rotation.x = sprinting ? -0.65 + swing * 0.85 : swing * 0.78;
        } else {
          // Tucked jump pose
          playerAvatar.leftLeg.rotation.x = -0.5;
          playerAvatar.rightLeg.rotation.x = 0.3;
          playerAvatar.leftArm.rotation.x = -0.8;
          playerAvatar.rightArm.rotation.x = -0.8;
        }
        playerAvatar.head.rotation.y = turnInput * 0.25;
        const bobY = foot.onGround && movingAbs > 0.25 ? Math.abs(Math.cos(foot.phase)) * 0.075 * sprintBoost : 0;
        const onSidewalk = isValidSidewalkPoint(foot.x, foot.z);
        playerAvatar.group.position.set(foot.x, (onSidewalk ? 0.12 : 0.04) + bobY + foot.y, foot.z);
        playerAvatar.group.rotation.y = foot.heading;
        }

        // Show the equipped snack/drink in the right hand and shopping basket in the left hand
        const holdingItem = equippedSlot >= 0 && inventory[equippedSlot] !== null;
        const carryingNozzle = nozzleState === 'carried';
        if (holdingItem) syncHeldItemVisual();
        heldItem.visible = holdingItem && !carryingNozzle;
        gasNozzleHeld.visible = carryingNozzle;
        heldBasket.visible = hasBasket;
        if (holdingItem || carryingNozzle) {
          playerAvatar.rightArm.rotation.x -= 0.9;
        }
        if (hasBasket) {
          playerAvatar.leftArm.rotation.x = -0.68;
          playerAvatar.leftArm.rotation.z = 0.08;
        } else {
          playerAvatar.leftArm.rotation.z = 0;
        }

        // Keep parked car calm (dim brake lights, no engine bob)
        const baseTail = timeOfDay === 'night' ? 0.95 : timeOfDay === 'sunset' ? 0.72 : 0.32;
        assets.tailLightMat.emissiveIntensity = baseTail;
        playerBody.position.y = 0;
        playerBody.rotation.z *= Math.max(0, 1 - dt * 8);
        playerBody.rotation.x *= Math.max(0, 1 - dt * 8);
      } else if (sim.policeStatus === 'Arrested') {
        sim.arrestTimer -= dt;
        sim.speed *= 0.85;
        if (sim.arrestTimer <= 0 && !gameOver) {
          sim.policeStatus = 'Clear';
          sim.policeHeat = 0;
          sim.wantedStars = 0;
          sim.policeAlert = '';
          sim.policeAlertTimer = 0;
          sim.offenseCount = 0;
          sim.evasionTimer = 0;
          sim.patrolChasing = false;
          sim.patrolActive = false;
          sim.patrolSpawnCooldown = 18;
          sim.integrity = 100;
          pendingCall = null;
          resetPoliceResponse();
        }
      } else {
        const gas = input.gas || input.keyGas;
        const brake = input.brake || input.keyBrake;
        const left = input.left || input.keyLeft;
        const right = input.right || input.keyRight;
        const maxSpeedMs = topSpeedCap * 0.44704;
        const accelRate = 13.5;
        const brakeRate = 24;
        const dragRate = 3.2;
        const hasFuel = sim.fuel > 0 && !sim.broken;

        if (gas && hasFuel) {
          sim.speed = Math.min(maxSpeedMs, sim.speed + accelRate * dt);
        } else if (brake && hasFuel) {
          sim.speed = Math.max(-maxSpeedMs * 0.35, sim.speed - brakeRate * dt);
        } else if (brake && !hasFuel && sim.speed > 0) {
          sim.speed = Math.max(0, sim.speed - brakeRate * dt);
        } else {
          if (Math.abs(sim.speed) < 0.15) {
            sim.speed = 0;
          } else {
            sim.speed -= Math.sign(sim.speed) * dragRate * dt;
          }
        }

        const targetSteer = (left ? 1 : 0) - (right ? 1 : 0);
        sim.steerAngle += (targetSteer * 0.65 - sim.steerAngle) * Math.min(1, dt * 10);
        const speedFactor = Math.min(1, Math.abs(sim.speed) / 4.5);
        const turnDir = sim.speed >= -0.05 ? 1 : -1;
        sim.heading += sim.steerAngle * 2.25 * speedFactor * turnDir * dt;

        const prevX = sim.x;
        const prevZ = sim.z;
        sim.x += Math.sin(sim.heading) * sim.speed * dt;
        sim.z += Math.cos(sim.heading) * sim.speed * dt;
        const moved = Math.hypot(sim.x - prevX, sim.z - prevZ);
        sim.distanceMeters += moved;

        if (moved > 0 && sim.fuel > 0) {
          const fuelUsedPct = (moved / TANK_RANGE_METERS) * 100;
          sim.fuel = Math.max(0, sim.fuel - fuelUsedPct);
        }

        const prevBiome = sim.biome;
        sim.biome = getBiomeAtWorld(sim.x, sim.z);
        if (sim.biome !== prevBiome) {
          rebuildGpsRoute(sim.x, sim.z, sim.heading, sim.routingToGas);
        }

        for (const w of playerWheels) {
          w.rotation.x += (sim.speed * dt) / 0.38;
        }

        // Dynamic brake light glow
        const brakingNow = input.brake || input.keyBrake;
        const baseTail = timeOfDay === 'night' ? 0.95 : timeOfDay === 'sunset' ? 0.72 : 0.32;
        assets.tailLightMat.emissiveIntensity = brakingNow && sim.speed > -0.2 ? 2.25 : baseTail;

        // Tactile speed-bump suspension bounce & rubbery thump
        if (bumpCooldown > 0) bumpCooldown -= dt;
        const speedAbs = Math.abs(sim.speed);
        if (bumpCooldown <= 0 && speedAbs > 1.2 && sim.biome === 'suburbs') {
          for (let bi = 0; bi < speedBumps.length; bi++) {
            const sb = speedBumps[bi];
            if (
              Math.abs(sim.x - sb.x) < sb.halfWidth + 0.6 &&
              Math.abs(sim.z - sb.z) < sb.halfDepth + 0.6
            ) {
              const strength = Math.min(1, speedAbs / 12);
              bumpVel = 1.65 + strength * 1.45;
              bodyPitch -= 0.032 + strength * 0.04;
              camShake = Math.max(camShake, 0.08 + strength * 0.12);
              audio.playSpeedBumpThump(strength);
              bumpCooldown = 0.9;
              break;
            }
          }
        }
        bumpVel += (-bumpBounce * 120 - bumpVel * 14) * dt;
        bumpBounce += bumpVel * dt;
        if (Math.abs(bumpBounce) < 0.001 && Math.abs(bumpVel) < 0.01) {
          bumpBounce = 0;
          bumpVel = 0;
        }

        // Car body suspension roll & pitch tilt (wheels remain flat on asphalt)
        const accel = (sim.speed - prevCarSpeed) / Math.max(0.008, dt);
        prevCarSpeed = sim.speed;
        const speedNorm = Math.min(1, speedAbs / 14);
        const targetRoll = -sim.steerAngle * 0.14 * speedNorm;
        const targetPitch = Math.max(-0.085, Math.min(0.075, -accel * 0.0042));
        bodyRoll += (targetRoll - bodyRoll) * Math.min(1, dt * 8.5);
        bodyPitch += (targetPitch - bodyPitch) * Math.min(1, dt * 7.5);
        playerBody.rotation.z = bodyRoll;
        playerBody.rotation.x = bodyPitch;
        playerBody.position.y =
          bumpBounce +
          (sim.fuel > 0 ? Math.sin(now * 0.045) * 0.006 * (1 + speedNorm * 0.5) : 0);

        // Exhaust puffs from rear tailpipe
        exhaustTimer -= dt;
        const gasPressed = (input.gas || input.keyGas) && sim.fuel > 0;
        if (sim.fuel > 0 && exhaustTimer <= 0) {
          exhaustTimer = gasPressed ? 0.065 : 0.24;
          const backX = -Math.sin(sim.heading);
          const backZ = -Math.cos(sim.heading);
          const sideX = Math.cos(sim.heading);
          const sideZ = -Math.sin(sim.heading);
          spawnParticle(
            sim.x + backX * 2.2 + sideX * 0.55,
            0.34,
            sim.z + backZ * 2.2 + sideZ * 0.55,
            backX * (1.2 + Math.random() * 0.8) + (Math.random() - 0.5) * 0.5,
            0.55 + Math.random() * 0.45,
            backZ * (1.2 + Math.random() * 0.8) + (Math.random() - 0.5) * 0.5,
            0.78,
            0.8,
            0.84,
            gasPressed ? 0.6 : 0.45,
          );
        }

        // Rain tire spray behind rear wheels
        if (weather === 'rain' && Math.abs(sim.speed) > 2.0) {
          sprayTimer -= dt;
          if (sprayTimer <= 0) {
            sprayTimer = 0.04;
            const backX = -Math.sin(sim.heading);
            const backZ = -Math.cos(sim.heading);
            const sideX = Math.cos(sim.heading);
            const sideZ = -Math.sin(sim.heading);
            for (const wx of [-0.95, 0.95]) {
              spawnParticle(
                sim.x + backX * 1.55 + sideX * wx,
                0.22,
                sim.z + backZ * 1.55 + sideZ * wx,
                backX * (1.6 + Math.random()) + (Math.random() - 0.5) * 0.8,
                0.8 + Math.random() * 0.9,
                backZ * (1.6 + Math.random()) + (Math.random() - 0.5) * 0.8,
                0.82,
                0.88,
                0.96,
                0.35 + Math.random() * 0.15,
              );
            }
          }
        }
      }

      if (foot.active && !foot.ridingSwing && !foot.seated) {
        const fgx = Math.round(foot.x / BLOCK_SIZE);
        const fgz = Math.round(foot.z / BLOCK_SIZE);
        const pr = 0.48;
        let groundY = 0;
        for (let dx = -1; dx <= 1; dx++) {
          for (let dz = -1; dz <= 1; dz++) {
            const rec = chunks.get(`${fgx + dx},${fgz + dz}`);
            if (!rec) continue;
            for (const c of rec.colliders) {
              if (
                !(
                  foot.x + pr > c.minX &&
                  foot.x - pr < c.maxX &&
                  foot.z + pr > c.minZ &&
                  foot.z - pr < c.maxZ
                )
              ) {
                continue;
              }
              const top = c.top ?? Infinity;
              // A box top at or below the feet is floor, not a wall (bigger margin while falling)
              const floorMargin = foot.vy <= 0 ? 0.3 : 0.06;
              if (foot.y >= top - floorMargin) {
                if (top > groundY && top !== Infinity) groundY = top;
                continue;
              }
              // Small step-up onto very low props while walking on the ground
              if (foot.onGround && top - foot.y <= 0.22) {
                foot.y = top;
                foot.vy = 0;
                if (top > groundY) groundY = top;
                continue;
              }
              const penLeft = foot.x + pr - c.minX;
              const penRight = c.maxX - (foot.x - pr);
              const penTop = foot.z + pr - c.minZ;
              const penBottom = c.maxZ - (foot.z - pr);
              const minPen = Math.min(penLeft, penRight, penTop, penBottom);
              if (minPen === penLeft) foot.x = c.minX - pr;
              else if (minPen === penRight) foot.x = c.maxX + pr;
              else if (minPen === penTop) foot.z = c.minZ - pr;
              else foot.z = c.maxZ + pr;
            }
          }
        }
        if (foot.onGround) {
          if (foot.y > groundY + 0.02) {
            // Walked off an edge: start falling
            foot.onGround = false;
            foot.vy = 0;
          } else if (foot.y < groundY) {
            foot.y = groundY;
          }
        }
        if (!foot.onGround) {
          foot.vy -= 22 * dt;
          foot.y += foot.vy * dt;
          if (foot.y <= groundY) {
            foot.y = groundY;
            foot.vy = 0;
            foot.onGround = true;
          }
        }
        const footBaseY = isValidSidewalkPoint(foot.x, foot.z) ? 0.12 : 0.04;
        const footBob =
          foot.onGround && Math.abs(foot.speed) > 0.25
            ? Math.abs(Math.cos(foot.phase)) * 0.075 * (input.keySprint ? 1.38 : 1)
            : 0;
        playerAvatar.group.position.set(foot.x, footBaseY + foot.y + footBob, foot.z);
        sim.biome = getBiomeAtWorld(foot.x, foot.z);
      } else {
        const pgx = Math.round(sim.x / BLOCK_SIZE);
        const pgZ = Math.round(sim.z / BLOCK_SIZE);
        // The car body is tested as two circles (front and rear) so its length cannot clip into props
        const carEndOffset = 1.15;
        const bodyR = 1.12;
        const fwdX = Math.sin(sim.heading);
        const fwdZ = Math.cos(sim.heading);
        for (let dx = -1; dx <= 1; dx++) {
          for (let dz = -1; dz <= 1; dz++) {
            const rec = chunks.get(`${pgx + dx},${pgZ + dz}`);
            if (!rec) continue;
            for (const c of rec.colliders) {
              let pushX = 0;
              let pushZ = 0;
              let deepest = 0;
              for (const end of [1, -1]) {
                const px = sim.x + fwdX * carEndOffset * end;
                const pz = sim.z + fwdZ * carEndOffset * end;
                if (px + bodyR > c.minX && px - bodyR < c.maxX && pz + bodyR > c.minZ && pz - bodyR < c.maxZ) {
                  const penLeft = px + bodyR - c.minX;
                  const penRight = c.maxX - (px - bodyR);
                  const penTop = pz + bodyR - c.minZ;
                  const penBottom = c.maxZ - (pz - bodyR);
                  const minPen = Math.min(penLeft, penRight, penTop, penBottom);
                  if (minPen > deepest) {
                    deepest = minPen;
                    pushX = minPen === penLeft ? -minPen : minPen === penRight ? minPen : 0;
                    pushZ = minPen === penTop ? -minPen : minPen === penBottom ? minPen : 0;
                  }
                }
              }
              if (deepest > 0) {
                sim.x += pushX;
                sim.z += pushZ;
                if (sim.collisionCooldown <= 0 && Math.abs(sim.speed) > 1.5) {
                  const impact = Math.min(1, Math.abs(sim.speed) / 14);
                  sim.integrity = Math.max(0, sim.integrity - 8);
                  sim.collisionCooldown = 0.65;
                  camShake = Math.max(camShake, 0.35 * impact + 0.12);
                  audio.playCollision(impact);
                  spawnImpactSparks(sim.x, 0.7, sim.z);
                  reportPoliceIncident(2, 'Property collision');
                  if (sim.integrity <= 0) {
                    sim.broken = true;
                    sim.speed = 0;
                  }
                }
                sim.speed *= -0.25;
              }
            }
          }
        }
      }

      // Reactive traffic vehicles (obey city red lights, yield to player & traffic ahead, honk when blocked)
      for (let ti = 0; ti < trafficVehicles.length; ti++) {
        const tv = trafficVehicles[ti];
        if ((tv.honkCooldown ?? 0) > 0) tv.honkCooldown = (tv.honkCooldown ?? 0) - dt;

        let targetSpeed = tv.baseSpeed;
        const tvX = tv.axis === 'z' ? tv.laneCoord : tv.pos;
        const tvZ = tv.axis === 'z' ? tv.pos : tv.laneCoord;
        const tvFwdX = tv.axis === 'x' ? tv.dir : 0;
        const tvFwdZ = tv.axis === 'z' ? tv.dir : 0;

        // 1) City signal awareness: stop cleanly behind the white stop bar only at 3-way/4-way intersections
        if (sim.biome === 'city') {
          const halfB = BLOCK_SIZE / 2;
          const nearestNodeIndex =
            tv.dir > 0
              ? Math.ceil((tv.pos + halfB) / BLOCK_SIZE)
              : Math.floor((tv.pos + halfB) / BLOCK_SIZE);
          const nodeGx =
            tv.axis === 'z' ? Math.round((tv.laneCoord + halfB) / BLOCK_SIZE) : nearestNodeIndex;
          const nodeGz =
            tv.axis === 'z' ? nearestNodeIndex : Math.round((tv.laneCoord + halfB) / BLOCK_SIZE);
          const nodeMask = getCellRoadMask(nodeGx, nodeGz);
          if (nodeMask.armCount >= 3) {
            const nodeCoord = nearestNodeIndex * BLOCK_SIZE - halfB;
            const distToNode = (nodeCoord - tv.pos) * tv.dir;
            const phase = nodeSignalPhase(nodeGx, nodeGz);
            const facingRed =
              tv.axis === 'z'
                ? phase !== 'nsGreen' && phase !== 'nsYellow'
                : phase !== 'ewGreen' && phase !== 'ewYellow';
            const facingYellow =
              tv.axis === 'z' ? phase === 'nsYellow' : phase === 'ewYellow';
            if (facingRed && distToNode > 8.8 && distToNode < 20.5) {
              targetSpeed = Math.min(targetSpeed, Math.max(0, (distToNode - 11.6) * 1.45));
            } else if (facingYellow && distToNode > 10.8 && distToNode < 20.5) {
              targetSpeed = Math.min(targetSpeed, Math.max(0, (distToNode - 11.6) * 1.45));
            }
          }
        }

        // 2) Yield to parked car OR walking player blocking ahead in same lane
        const checkYield = (ox: number, oz: number, latLimit: number) => {
          const rX = ox - tvX;
          const rZ = oz - tvZ;
          const ahead = rX * tvFwdX + rZ * tvFwdZ;
          const lat = Math.abs(rX * -tvFwdZ + rZ * tvFwdX);
          if (ahead > 0.5 && ahead < 14.5 && lat < latLimit) {
            const stopDist = tv.kind === 'box_truck' ? 6.8 : 5.6;
            if (ahead < stopDist) {
              targetSpeed = 0;
            } else {
              targetSpeed = Math.min(targetSpeed, ((ahead - stopDist) / 8.5) * tv.baseSpeed);
            }
            if (tv.speed < 2.8 && ahead < 11.5 && (tv.honkCooldown ?? 0) <= 0) {
              audio.playTrafficHonk(Math.hypot(rX, rZ));
              tv.honkCooldown = 4.5 + Math.random() * 3.0;
            }
          }
        };
        checkYield(sim.x, sim.z, 2.8);
        if (foot.active) checkYield(foot.x, foot.z, 2.1);
        // 2b) Yield politely for pedestrians crossing or standing right in the vehicle's path
        for (let pj = 0; pj < pedestrians.length; pj++) {
          const ped = pedestrians[pj];
          checkYield(ped.x, ped.z, ped.companionType === 'stroller' ? 2.45 : 2.15);
        }

        // 3) Avoid stacking through other traffic vehicles ahead in the same lane
        for (let tj = 0; tj < trafficVehicles.length; tj++) {
          if (tj === ti) continue;
          const other = trafficVehicles[tj];
          if (other.axis !== tv.axis || other.dir !== tv.dir) continue;
          if (Math.abs(other.laneCoord - tv.laneCoord) > 2.2) continue;
          const gap = (other.pos - tv.pos) * tv.dir;
          if (gap > 0 && gap < 12.5) {
            const minGap = (tv.length + other.length) * 0.5 + 3.2;
            if (gap <= minGap) {
              targetSpeed = 0;
            } else {
              targetSpeed = Math.min(targetSpeed, other.speed * ((gap - minGap) / 6.0));
            }
          }
        }

        const speedEase = targetSpeed < tv.speed ? 6.5 : 3.2;
        tv.speed += (targetSpeed - tv.speed) * Math.min(1, dt * speedEase);
        if (tv.speed < 0.08 && targetSpeed === 0) tv.speed = 0;

        // Ice-cream truck soft music-box chime when passing through the neighborhood
        const activeX = getFocusX();
        const activeZ = getFocusZ();
        if (tv.kind === 'ice_cream' && sim.biome === 'suburbs') {
          if (tv.chimeCooldown !== undefined && tv.chimeCooldown > 0) {
            tv.chimeCooldown -= dt;
          } else {
            const icDist = Math.hypot(activeX - tvX, activeZ - tvZ);
            if (icDist < 52) {
              audio.playIceCreamChime(icDist);
              tv.chimeCooldown = 12 + Math.random() * 6;
            }
          }
        }

        const curbShift = tv.kind === 'bicycle' ? 5.25 : 3.3;
        if (tv.axis === 'z') {
          tv.pos += tv.dir * tv.speed * dt;
          if (tv.pos - activeZ > 160) tv.pos = activeZ - 150;
          if (activeZ - tv.pos > 160) tv.pos = activeZ + 150;
          const nearArterialIdx = Math.round(activeX / (BLOCK_SIZE * 3)) * 3;
          const nearBlockX = nearArterialIdx * BLOCK_SIZE - BLOCK_SIZE / 2;
          if (Math.abs(tv.laneCoord - nearBlockX) > BLOCK_SIZE * 3.5) {
            tv.laneCoord = nearBlockX - tv.dir * curbShift;
          }
          tv.mesh.position.set(tv.laneCoord, 0, tv.pos);
        } else {
          tv.pos += tv.dir * tv.speed * dt;
          if (tv.pos - activeX > 160) tv.pos = activeX - 150;
          if (activeX - tv.pos > 160) tv.pos = activeX + 150;
          const nearArterialIdx = Math.round(activeZ / (BLOCK_SIZE * 3)) * 3;
          const nearBlockZ = nearArterialIdx * BLOCK_SIZE - BLOCK_SIZE / 2;
          if (Math.abs(tv.laneCoord - nearBlockZ) > BLOCK_SIZE * 3.5) {
            tv.laneCoord = nearBlockZ + tv.dir * curbShift;
          }
          tv.mesh.position.set(tv.pos, 0, tv.laneCoord);
        }
        const hitRadius =
          tv.kind === 'box_truck'
            ? 3.4
            : tv.kind === 'motorcycle' || tv.kind === 'bicycle'
              ? 1.95
              : 2.85;
        if (foot.active) {
          const fdx = foot.x - tv.mesh.position.x;
          const fdz = foot.z - tv.mesh.position.z;
          const fDist = Math.hypot(fdx, fdz);
          const pedBumpR = tv.kind === 'bicycle' || tv.kind === 'motorcycle' ? 1.15 : 1.95;
          if (fDist < pedBumpR && fDist > 0.01) {
            foot.x += (fdx / fDist) * (pedBumpR - fDist);
            foot.z += (fdz / fDist) * (pedBumpR - fDist);
          }
        } else {
          const dx = sim.x - tv.mesh.position.x;
          const dz = sim.z - tv.mesh.position.z;
          const dist = Math.hypot(dx, dz);
          if (dist < hitRadius && dist > 0.01) {
            sim.x += (dx / dist) * (hitRadius - dist);
            sim.z += (dz / dist) * (hitRadius - dist);
            if (sim.collisionCooldown <= 0) {
              const impact = Math.min(1, Math.max(0.35, Math.abs(sim.speed - tv.speed) / 14));
              sim.integrity = Math.max(0, sim.integrity - 10);
              sim.collisionCooldown = 0.75;
              camShake = Math.max(camShake, 0.42 * impact + 0.14);
              audio.playCollision(impact);
              spawnImpactSparks(
                (sim.x + tv.mesh.position.x) * 0.5,
                0.75,
                (sim.z + tv.mesh.position.z) * 0.5,
              );
              reportPoliceIncident(2, 'Vehicle collision');
            }
            sim.speed *= 0.35;
          }
        }
        // Prevent any AI vehicle from ever visually phasing through a pedestrian
        const vehX = tv.mesh.position.x;
        const vehZ = tv.mesh.position.z;
        const pedClearR =
          tv.kind === 'box_truck'
            ? 2.65
            : tv.kind === 'bicycle' || tv.kind === 'motorcycle'
              ? 1.2
              : 2.15;
        for (let pj = 0; pj < pedestrians.length; pj++) {
          const ped = pedestrians[pj];
          if (ped.down) continue;
          const pdx = ped.x - vehX;
          const pdz = ped.z - vehZ;
          const pDist = Math.hypot(pdx, pdz);
          if (pDist < pedClearR) {
            // Push pedestrian laterally out of the vehicle's lane so they never clip through the car
            const perpX = -tvFwdZ;
            const perpZ = tvFwdX;
            const latSign = pdx * perpX + pdz * perpZ >= 0 ? 1 : -1;
            const pushDist = pedClearR - pDist + 0.18;
            ped.x += perpX * latSign * pushDist;
            ped.z += perpZ * latSign * pushDist;
            if (ped.reactMode !== 'jumpBack') {
              ped.reactMode = 'jumpBack';
              ped.reactTimer = 1.25;
              ped.reactCooldown = 3.2;
            }
          }
        }
      }

      const swCenterDist = ROAD_WIDTH / 2 + SIDEWALK_WIDTH / 2;
      const jumpBackDuration = 1.3;
      const travelSign = sim.speed >= 0 ? 1 : -1;
      const carVelSpeed = Math.abs(sim.speed);
      const carFwdX = Math.sin(sim.heading) * travelSign;
      const carFwdZ = Math.cos(sim.heading) * travelSign;

      // Update individual pedestrian behavior, reactions, and walking avoidance
      updatePendingCall(dt);
      for (let idx = 0; idx < pedestrians.length; idx++) {
        const ped = pedestrians[idx];
        if (ped.down) {
          updateRagdoll(ped, dt);
          const state = ped.down;
          const away = Math.hypot(ped.x - getFocusX(), ped.z - getFocusZ());
          if (away > 138 || (state.dead && (state.time > 25 || (state.time > 8 && away > 70)))) {
            // Recycle as a fresh walker somewhere out of the way
            resetRagdoll(ped);
            const spot = findEvenSidewalkSpot(getFocusX(), getFocusZ(), idx, idx + Math.floor(now * 0.0005), 62, 130);
            ped.x = spot.x;
            ped.z = spot.z;
            ped.dirX = spot.dirX;
            ped.dirZ = spot.dirZ;
            ped.reactMode = 'none';
            ped.reactSideOffset = 0;
            ped.crossing = null;
            ped.waitingAtCrosswalk = null;
            ped.mesh.position.set(ped.x, 0.16, ped.z);
          } else if (state.phase === 'walkBack') {
            // Knocked into the road: limp back to the nearest sidewalk before walking normally
            let target: { x: number; z: number } | null = null;
            if (isValidSidewalkPoint(ped.x, ped.z)) target = { x: ped.x, z: ped.z };
            for (let r = 1; r <= 24 && !target; r++) {
              for (let a = 0; a < 16; a++) {
                const x = ped.x + Math.cos((a * Math.PI) / 8) * r;
                const z = ped.z + Math.sin((a * Math.PI) / 8) * r;
                if (isValidSidewalkPoint(x, z)) {
                  target = { x, z };
                  break;
                }
              }
            }
            const dx = target ? target.x - ped.x : 0;
            const dz = target ? target.z - ped.z : 0;
            const dist = Math.hypot(dx, dz);
            if (dist < 0.1) {
              resetRagdoll(ped);
            } else {
              const step = Math.min(dist, 1.4 * dt);
              ped.x += (dx / dist) * step;
              ped.z += (dz / dist) * step;
              ped.phase += dt * 5;
              ped.leftLeg.rotation.x = Math.sin(ped.phase) * 0.4;
              ped.rightLeg.rotation.x = -Math.sin(ped.phase) * 0.4;
              ped.mesh.position.set(ped.x, 0.16, ped.z);
              ped.mesh.rotation.set(0, Math.atan2(dx, dz), 0);
            }
          }
          continue;
        }
        if (ped.turnCooldown > 0) ped.turnCooldown -= dt;
        if (ped.reactCooldown > 0) ped.reactCooldown -= dt;
        if (ped.reactTimer > 0) {
          ped.reactTimer -= dt;
          if (ped.reactTimer <= 0) ped.reactMode = 'none';
        }

        // Only react to the player car OR any moving/stopped AI traffic vehicle
        const relX = ped.x - sim.x;
        const relZ = ped.z - sim.z;
        const distToCar = Math.hypot(relX, relZ);
        if (ped.reactMode === 'none' && ped.reactCooldown <= 0 && distToCar < 13) {
          const fwdDist = relX * carFwdX + relZ * carFwdZ;
          const latDist = Math.abs(relX * -carFwdZ + relZ * carFwdX);
          const lookAhead = Math.min(11.5, Math.max(4.5, carVelSpeed * 0.75));
          const onCollisionCourse =
            carVelSpeed > 2.8 && fwdDist > 0.5 && fwdDist < lookAhead && latDist < 2.25;
          const curbEncroach = carVelSpeed > 1.8 && distToCar < 3.1 && fwdDist > -0.5;
          if (onCollisionCourse || curbEncroach) {
            ped.reactMode = 'jumpBack';
            ped.reactTimer = jumpBackDuration;
            ped.reactCooldown = 4.0;
          }
        }
        if (ped.reactMode === 'none' && ped.reactCooldown <= 0) {
          for (let ti = 0; ti < trafficVehicles.length; ti++) {
            const tv = trafficVehicles[ti];
            const tx = tv.mesh.position.x;
            const tz = tv.mesh.position.z;
            const trx = ped.x - tx;
            const trz = ped.z - tz;
            const tDist = Math.hypot(trx, trz);
            if (tDist > 13.5) continue;
            const tFwdX = tv.axis === 'x' ? tv.dir : 0;
            const tFwdZ = tv.axis === 'z' ? tv.dir : 0;
            const tFwdDist = trx * tFwdX + trz * tFwdZ;
            const tLatDist = Math.abs(trx * -tFwdZ + trz * tFwdX);
            const tLookAhead = Math.min(12.5, Math.max(4.8, tv.speed * 0.9));
            if (
              (tv.speed > 2.2 && tFwdDist > 0.4 && tFwdDist < tLookAhead && tLatDist < 2.6) ||
              (tv.speed > 1.4 && tDist < 3.3 && tFwdDist > -0.6)
            ) {
              ped.reactMode = 'jumpBack';
              ped.reactTimer = jumpBackDuration;
              ped.reactCooldown = 3.5;
              break;
            }
          }
        }

        const isReacting = ped.reactMode !== 'none';
        let walkMult =
          ped.reactMode === 'jumpBack'
            ? 0.15
            : ped.reactMode === 'callPolice'
              ? 0.08
              : ped.reactMode === 'wave'
                ? 0.45
                : 1;

        // Yield or step gently right when another pedestrian is directly ahead
        const pedRadius = getPedRadius(ped.companionType);
        let sideNudgeX = 0;
        let sideNudgeZ = 0;
        if (!isReacting) {
          const rightX = -ped.dirZ;
          const rightZ = ped.dirX;
          for (let j = 0; j < pedestrians.length; j++) {
            if (j === idx) continue;
            const other = pedestrians[j];
            if (other.down) continue;
            const ox = other.x - ped.x;
            const oz = other.z - ped.z;
            const oDist = Math.hypot(ox, oz);
            const minSep = pedRadius + getPedRadius(other.companionType);
            if (oDist > minSep + 2.2 || oDist < 0.001) continue;
            const ahead = ox * ped.dirX + oz * ped.dirZ;
            if (ahead <= -0.1) continue;
            const lateral = ox * rightX + oz * rightZ;
            if (Math.abs(lateral) < minSep * 0.95) {
              const headingDot = ped.dirX * other.dirX + ped.dirZ * other.dirZ;
              if (headingDot > 0.3) {
                // Same direction ahead: slow gently so faster walkers don't stack onto slower ones
                if (ahead < minSep + 1.1) {
                  walkMult = Math.min(walkMult, Math.max(0.25, (ahead - minSep) / 1.1));
                }
                const passSign = lateral >= 0 ? -1 : 1;
                sideNudgeX += rightX * passSign * 0.85 * dt;
                sideNudgeZ += rightZ * passSign * 0.85 * dt;
              } else if (headingDot < -0.3) {
                // Head-on: each walker keeps to their right to pass cleanly
                sideNudgeX += rightX * 1.15 * dt;
                sideNudgeZ += rightZ * 1.15 * dt;
              }
            }
          }
        }

        // Subtle dog bark when driving close past or honking near a dog walker
        if (ped.companionType === 'dog') {
          if (ped.barkCooldown && ped.barkCooldown > 0) ped.barkCooldown -= dt;
          if (
            (ped.barkCooldown ?? 0) <= 0 &&
            (hornActive && distToCar < 22 || (carVelSpeed > 4 && distToCar < 9.5))
          ) {
            audio.playDogBark(distToCar);
            ped.barkCooldown = hornActive ? 3.2 : 8.5 + Math.random() * 5;
          }
        }

        if (sim.biome !== 'city') {
          ped.crossing = null;
          ped.waitingAtCrosswalk = null;
        }

        const isVehicleNearCrosswalk = (
          tx: number,
          tz: number,
          axis: 'ns' | 'ew',
          nodeX: number,
          nodeZ: number,
        ): boolean => {
          // Check player car moving fast through this crosswalk lane
          if (!foot.active && carVelSpeed > 3.2) {
            const pdx = sim.x - tx;
            const pdz = sim.z - tz;
            if (Math.hypot(pdx, pdz) < 9.5) return true;
          }
          // Check AI vehicles close to the crosswalk along the road being crossed
          for (let ti = 0; ti < trafficVehicles.length; ti++) {
            const tv = trafficVehicles[ti];
            if (tv.speed < 2.2) continue;
            if (axis === 'ns' && tv.axis !== 'x') continue;
            if (axis === 'ew' && tv.axis !== 'z') continue;
            const tvX = tv.axis === 'z' ? tv.laneCoord : tv.pos;
            const tvZ = tv.axis === 'z' ? tv.pos : tv.laneCoord;
            const distToCross =
              axis === 'ns'
                ? Math.hypot(tvX - tx, tvZ - nodeZ)
                : Math.hypot(tvX - nodeX, tvZ - tz);
            if (distToCross < 9.0) return true;
          }
          return false;
        };

        // Active crosswalk crossing: walk straight across zebra stripes, hurrying on flashing hand
        if (ped.crossing) {
          const cross = ped.crossing;
          const toX = cross.targetX - ped.x;
          const toZ = cross.targetZ - ped.z;
          const remDist = Math.hypot(toX, toZ);
          if (remDist < 0.65) {
            ped.x = cross.targetX;
            ped.z = cross.targetZ;
            ped.crossing = null;
            ped.turnCooldown = 1.65;
          } else {
            const cdx = toX / remDist;
            const cdz = toZ / remDist;
            ped.dirX = cdx;
            ped.dirZ = cdz;
            const crossPhase = nodeSignalPhaseAtWorld(cross.nodeX, cross.nodeZ);
            const walkLightOn =
              cross.axis === 'ns' ? crossPhase === 'nsGreen' : crossPhase === 'ewGreen';
            const hurryMult = walkLightOn ? 1.12 : 1.48;
            const cStep = ped.speed * hurryMult * dt;
            const jogScale = ped.isJogger ? 1.48 : ped.isChild ? 1.32 : 1.0;
            ped.phase += dt * 7.8 * hurryMult * jogScale;
            const stride = Math.sin(ped.phase);
            ped.leftLeg.rotation.x =
              stride * (ped.isJogger ? 0.85 : ped.isChild ? 0.68 : 0.52);
            ped.rightLeg.rotation.x =
              -stride * (ped.isJogger ? 0.85 : ped.isChild ? 0.68 : 0.52);
            if (ped.companionType === 'stroller') {
              ped.leftArm.rotation.x = -0.68;
              ped.rightArm.rotation.x = -0.68;
              ped.leftArm.rotation.z = 0;
              ped.rightArm.rotation.z = 0;
            } else if (ped.companionType === 'dog') {
              ped.rightArm.rotation.x = -0.45 + Math.sin(ped.phase * 0.5) * 0.04;
              ped.rightArm.rotation.z = 0.12;
              ped.leftArm.rotation.x = -stride * 0.42;
              ped.leftArm.rotation.z = 0;
            } else if (ped.isJogger) {
              ped.leftArm.rotation.x = -0.85 - stride * 0.65;
              ped.rightArm.rotation.x = -0.85 + stride * 0.65;
              ped.leftArm.rotation.z = 0;
              ped.rightArm.rotation.z = 0;
            } else {
              ped.leftArm.rotation.x = -stride * 0.42;
              ped.rightArm.rotation.x = stride * 0.42;
              ped.leftArm.rotation.z = 0;
              ped.rightArm.rotation.z = 0;
            }
            if (ped.dogGroup && ped.dogLegs && ped.dogTail) {
              const dogStride = Math.sin(ped.phase * 1.45);
              ped.dogLegs[0].rotation.x = dogStride * 0.55;
              ped.dogLegs[1].rotation.x = -dogStride * 0.55;
              ped.dogLegs[2].rotation.x = -dogStride * 0.55;
              ped.dogLegs[3].rotation.x = dogStride * 0.55;
              ped.dogTail.rotation.z = Math.sin(now * 0.018 + idx) * 0.55;
              ped.dogGroup.position.y = Math.abs(Math.cos(ped.phase * 1.45)) * 0.04;
            }
            updateDogLeash(ped);
            ped.head.rotation.y = Math.sin(ped.phase * 0.4) * 0.18;
            ped.x += cdx * Math.min(remDist, cStep);
            ped.z += cdz * Math.min(remDist, cStep);
            ped.mesh.userData.bobY = 0.16 + Math.abs(Math.cos(ped.phase)) * 0.038;
            continue;
          }
        }

        // Waiting politely at the curb for the Walk signal
        if (ped.waitingAtCrosswalk) {
          const wait = ped.waitingAtCrosswalk;
          wait.waitTime += dt;
          if (isReacting || wait.waitTime > 26) {
            ped.waitingAtCrosswalk = null;
          } else {
            ped.dirX = wait.dirX;
            ped.dirZ = wait.dirZ;
            const waitPhase = nodeSignalPhaseAtWorld(wait.nodeX, wait.nodeZ);
            const walkOn =
              wait.axis === 'ns' ? waitPhase === 'nsGreen' : waitPhase === 'ewGreen';
            if (
              walkOn &&
              !isVehicleNearCrosswalk(wait.targetX, wait.targetZ, wait.axis, wait.nodeX, wait.nodeZ)
            ) {
              ped.crossing = {
                targetX: wait.targetX,
                targetZ: wait.targetZ,
                axis: wait.axis,
                nodeX: wait.nodeX,
                nodeZ: wait.nodeZ,
              };
              ped.waitingAtCrosswalk = null;
            } else {
              // Subtle idle weight shift and checking traffic while standing at the curb
              ped.leftLeg.rotation.x *= 0.85;
              ped.rightLeg.rotation.x *= 0.85;
              if (ped.companionType === 'stroller') {
                ped.leftArm.rotation.x = -0.68;
                ped.rightArm.rotation.x = -0.68;
              } else if (ped.companionType === 'dog') {
                ped.rightArm.rotation.x = -0.45;
                ped.rightArm.rotation.z = 0.12;
                ped.leftArm.rotation.x *= 0.85;
              } else {
                ped.leftArm.rotation.x *= 0.85;
                ped.rightArm.rotation.x *= 0.85;
              }
              if (ped.dogGroup && ped.dogLegs && ped.dogTail) {
                for (let li = 0; li < 4; li++) ped.dogLegs[li].rotation.x *= 0.8;
                ped.dogTail.rotation.z = Math.sin(now * 0.012 + idx) * 0.45;
              }
              updateDogLeash(ped);
              ped.head.rotation.y = Math.sin(now * 0.0022 + idx * 1.7) * 0.36;
              ped.mesh.userData.bobY = 0.16 + Math.sin(now * 0.003 + idx) * 0.012;
              continue;
            }
          }
        }

        const jogScale = ped.isJogger ? 1.48 : ped.isChild ? 1.32 : 1.0;
        ped.phase += dt * 7.8 * walkMult * jogScale;
        const stride = Math.sin(ped.phase);
        ped.leftLeg.rotation.x = stride * (ped.isJogger ? 0.85 : ped.isChild ? 0.68 : 0.52) * walkMult;
        ped.rightLeg.rotation.x = -stride * (ped.isJogger ? 0.85 : ped.isChild ? 0.68 : 0.52) * walkMult;
        if (ped.companionType === 'stroller') {
          ped.leftArm.rotation.x = -0.68;
          ped.rightArm.rotation.x = -0.68;
          ped.leftArm.rotation.z = 0;
          ped.rightArm.rotation.z = 0;
        } else if (ped.companionType === 'dog') {
          ped.rightArm.rotation.x = -0.45 + Math.sin(ped.phase * 0.5) * 0.04;
          ped.rightArm.rotation.z = 0.12;
          ped.leftArm.rotation.x = -stride * 0.42;
          ped.leftArm.rotation.z = 0;
        } else if (ped.isJogger) {
          ped.leftArm.rotation.x = -0.85 - stride * 0.65;
          ped.rightArm.rotation.x = -0.85 + stride * 0.65;
          ped.leftArm.rotation.z = 0;
          ped.rightArm.rotation.z = 0;
        } else {
          ped.leftArm.rotation.x = -stride * 0.42;
          ped.rightArm.rotation.x = stride * 0.42;
          ped.leftArm.rotation.z = 0;
          ped.rightArm.rotation.z = 0;
        }
        if (ped.dogGroup && ped.dogLegs && ped.dogTail) {
          const dogStride = Math.sin(ped.phase * 1.45);
          ped.dogLegs[0].rotation.x = dogStride * 0.55;
          ped.dogLegs[1].rotation.x = -dogStride * 0.55;
          ped.dogLegs[2].rotation.x = -dogStride * 0.55;
          ped.dogLegs[3].rotation.x = dogStride * 0.55;
          ped.dogTail.rotation.z = Math.sin(now * 0.018 + idx) * 0.55;
          ped.dogGroup.position.y = Math.abs(Math.cos(ped.phase * 1.45)) * 0.04;
        }
        let jumpHeight = 0;
        let targetSideOffset = 0;
        if (ped.reactMode === 'wave') {
          ped.leftArm.rotation.x = -2.65;
          ped.leftArm.rotation.z = 0.35 + Math.sin(now * 0.018) * 0.38;
        } else if (ped.reactMode === 'callPolice') {
          // Raise right arm near head like making a quick phone call to report reckless driving
          ped.rightArm.rotation.x = -2.45;
          ped.rightArm.rotation.z = -0.35;
          ped.leftArm.rotation.x = -0.55;
          ped.leftArm.rotation.z = 0.15 + Math.sin(now * 0.012) * 0.08;
        } else if (ped.reactMode === 'jumpBack') {
          const tNorm = Math.max(0, Math.min(1, ped.reactTimer / jumpBackDuration));
          jumpHeight = Math.sin(tNorm * Math.PI) * 0.36;
          // Only slow cars give people time to step aside; at speed nobody gets clear
          if (carVelSpeed < PED_KNOCKDOWN_MPH * 0.44704) targetSideOffset = 0.85;
          ped.leftArm.rotation.x = -2.2;
          ped.rightArm.rotation.x = -2.2;
          ped.leftArm.rotation.z = 0.45;
          ped.rightArm.rotation.z = -0.45;
        }
        ped.reactSideOffset += (targetSideOffset - ped.reactSideOffset) * Math.min(1, dt * 9);
        updateDogLeash(ped);
        ped.head.rotation.y = Math.sin(ped.phase * 0.35) * 0.22;
        const stepDist = ped.speed * walkMult * dt;
        if (ped.avoidTimer && ped.avoidTimer > 0) ped.avoidTimer -= dt;
        const aheadValid = isValidSidewalkPoint(ped.x + ped.dirX * 1.4, ped.z + ped.dirZ * 1.4);
        const pedSolidLook = resolveSolid(ped.x + ped.dirX * 1.35, ped.z + ped.dirZ * 1.35, 0.5, true);
        const aheadBlocked = pedSolidLook.hit;
        const rightX = -ped.dirZ;
        const rightZ = ped.dirX;
        // A prop sits on the sidewalk ahead: pick a side with room and sidestep around it
        if (aheadBlocked && (!ped.avoidTimer || ped.avoidTimer <= 0)) {
          const pref = ped.avoidSide || (idx % 2 === 0 ? 1 : -1);
          for (const s of [pref, -pref]) {
            const sx = ped.x + rightX * s * 1.15;
            const sz = ped.z + rightZ * s * 1.15;
            const sx2 = ped.x + ped.dirX * 1.2 + rightX * s * 1.2;
            const sz2 = ped.z + ped.dirZ * 1.2 + rightZ * s * 1.2;
            if (
              isValidSidewalkPoint(sx, sz) &&
              !resolveSolid(sx, sz, 0.5, true).hit &&
              isValidSidewalkPoint(sx2, sz2) &&
              !resolveSolid(sx2, sz2, 0.5, true).hit
            ) {
              ped.avoidSide = s;
              ped.avoidTimer = 0.95;
              break;
            }
          }
        }
        const sidestepping = !!ped.avoidTimer && ped.avoidTimer > 0;
        const nearNodeGx2 = Math.round((ped.x + BLOCK_SIZE / 2) / BLOCK_SIZE);
        const nearNodeGz2 = Math.round((ped.z + BLOCK_SIZE / 2) / BLOCK_SIZE);
        const nearNodeX2 = nearNodeGx2 * BLOCK_SIZE - BLOCK_SIZE / 2;
        const nearNodeZ2 = nearNodeGz2 * BLOCK_SIZE - BLOCK_SIZE / 2;
        const distNode = Math.hypot(ped.x - nearNodeX2, ped.z - nearNodeZ2);
        const atCornerZone =
          ped.turnCooldown <= 0 &&
          Math.abs(((ped.x + BLOCK_SIZE / 2 + BLOCK_SIZE * 100) % BLOCK_SIZE) - swCenterDist) < 1.2 &&
          Math.abs(((ped.z + BLOCK_SIZE / 2 + BLOCK_SIZE * 100) % BLOCK_SIZE) - swCenterDist) < 1.2;

        // At city signalized intersections, stop for Don't Walk or cross cleanly on Walk
        let startedCrossAction = false;
        if (
          sim.biome === 'city' &&
          !isReacting &&
          !sidestepping &&
          ped.turnCooldown <= 0 &&
          distNode < 15.5 &&
          (!aheadValid || (atCornerZone && Math.sin(idx * 2.1 + now * 0.0004) > -0.25))
        ) {
          const nearNodeMask = getCellRoadMask(nearNodeGx2, nearNodeGz2);
          if (nearNodeMask.armCount >= 3) {
            const walkingNs = Math.abs(ped.dirZ) >= Math.abs(ped.dirX);
            const axis: 'ns' | 'ew' = walkingNs ? 'ns' : 'ew';
            const stepSign = walkingNs ? (ped.dirZ >= 0 ? 1 : -1) : ped.dirX >= 0 ? 1 : -1;
            const cornerSx = ped.x >= nearNodeX2 ? 1 : -1;
            const cornerSz = ped.z >= nearNodeZ2 ? 1 : -1;
            const hasCrossLeg = walkingNs
              ? cornerSx === 1
                ? nearNodeMask.nodeE
                : nearNodeMask.nodeW
              : cornerSz === 1
                ? nearNodeMask.nodeS
                : nearNodeMask.nodeN;
            // Only initiate crossing when standing on the near side facing across the road
            const facingIntoRoad = walkingNs ? cornerSz === -stepSign : cornerSx === -stepSign;
            if (hasCrossLeg && facingIntoRoad) {
              const targetX = walkingNs
                ? nearNodeX2 + cornerSx * swCenterDist
                : nearNodeX2 + stepSign * swCenterDist;
              const targetZ = walkingNs
                ? nearNodeZ2 + stepSign * swCenterDist
                : nearNodeZ2 + cornerSz * swCenterDist;
              if (
                isValidSidewalkPoint(targetX, targetZ) &&
                !resolveSolid(targetX, targetZ, 0.4, true).hit
              ) {
                const crossPhase = nodeSignalPhaseAtWorld(nearNodeX2, nearNodeZ2);
                const walkOn =
                  axis === 'ns' ? crossPhase === 'nsGreen' : crossPhase === 'ewGreen';
                const cDirX = walkingNs ? 0 : stepSign;
                const cDirZ = walkingNs ? stepSign : 0;
                if (
                  walkOn &&
                  !isVehicleNearCrosswalk(targetX, targetZ, axis, nearNodeX2, nearNodeZ2)
                ) {
                  ped.crossing = {
                    targetX,
                    targetZ,
                    axis,
                    nodeX: nearNodeX2,
                    nodeZ: nearNodeZ2,
                  };
                  ped.dirX = cDirX;
                  ped.dirZ = cDirZ;
                } else {
                  ped.waitingAtCrosswalk = {
                    axis,
                    targetX,
                    targetZ,
                    nodeX: nearNodeX2,
                    nodeZ: nearNodeZ2,
                    dirX: cDirX,
                    dirZ: cDirZ,
                    waitTime: 0,
                  };
                }
                startedCrossAction = true;
              }
            }
          }
        }

        if (
          !startedCrossAction &&
          (!aheadValid || aheadBlocked || (atCornerZone && Math.sin(ped.phase * 0.7 + idx) > 0.78)) &&
          !sidestepping
        ) {
          const candidateAngles = [
            Math.PI / 2,
            -Math.PI / 2,
            Math.PI / 6,
            -Math.PI / 6,
            Math.PI / 3,
            -Math.PI / 3,
            (2 * Math.PI) / 3,
            -(2 * Math.PI) / 3,
            (5 * Math.PI) / 6,
            -(5 * Math.PI) / 6,
          ];
          const baseAng = Math.atan2(ped.dirX, ped.dirZ);
          const validDirs: { dx: number; dz: number }[] = [];
          for (const deltaAng of candidateAngles) {
            const candAng = baseAng + deltaAng;
            const cdx = Math.sin(candAng);
            const cdz = Math.cos(candAng);
            if (
              isValidSidewalkPoint(ped.x + cdx * 1.1, ped.z + cdz * 1.1) &&
              isValidSidewalkPoint(ped.x + cdx * 2.2, ped.z + cdz * 2.2) &&
              !resolveSolid(ped.x + cdx * 1.5, ped.z + cdz * 1.5, 0.46, true).hit
            ) {
              validDirs.push({ dx: cdx, dz: cdz });
            }
          }
          if (validDirs.length > 0) {
            const pick =
              validDirs.length >= 2 && Math.abs(validDirs[0].dx * ped.dirX + validDirs[0].dz * ped.dirZ) < 0.15
                ? validDirs[(idx + Math.floor(now * 0.001)) % Math.min(2, validDirs.length)]
                : validDirs[0];
            ped.dirX = pick.dx;
            ped.dirZ = pick.dz;
            ped.turnCooldown = distNode < 18 ? 0.18 : 0.65;
          } else if (!aheadValid || aheadBlocked) {
            if (aheadBlocked && !aheadValid) {
              // No clear direction at all: back away from the prop
              ped.dirX = -ped.dirX;
              ped.dirZ = -ped.dirZ;
              ped.turnCooldown = 1;
            } else if (!aheadValid) {
              ped.dirX = -ped.dirX;
              ped.dirZ = -ped.dirZ;
              ped.turnCooldown = 1;
            } else {
              // Sideways slip around the prop
              const slip = idx % 2 === 0 ? 1 : -1;
              const sx = ped.dirX * 0.35 - ped.dirZ * slip;
              const sz = ped.dirZ * 0.35 + ped.dirX * slip;
              const sLen = Math.hypot(sx, sz) || 1;
              ped.dirX = sx / sLen;
              ped.dirZ = sz / sLen;
              ped.turnCooldown = 0.45;
            }
          }
        }

        if (!startedCrossAction) {
          const strafeAmt = sidestepping ? ped.speed * walkMult * dt * (ped.avoidSide || 1) : 0;
          const nextX = ped.x + ped.dirX * stepDist + sideNudgeX + rightX * strafeAmt;
          const nextZ = ped.z + ped.dirZ * stepDist + sideNudgeZ + rightZ * strafeAmt;
          if (isValidSidewalkPoint(nextX, nextZ)) {
            ped.x = nextX;
            ped.z = nextZ;
          } else {
            // Close to the curb: cut the sideways part in half instead of leaving the sidewalk
            const halfX = ped.x + ped.dirX * stepDist + sideNudgeX + rightX * strafeAmt * 0.5;
            const halfZ = ped.z + ped.dirZ * stepDist + sideNudgeZ + rightZ * strafeAmt * 0.5;
            if (isValidSidewalkPoint(halfX, halfZ)) {
              ped.x = halfX;
              ped.z = halfZ;
            } else {
              const fallbackX = ped.x + ped.dirX * stepDist;
              const fallbackZ = ped.z + ped.dirZ * stepDist;
              if (isValidSidewalkPoint(fallbackX, fallbackZ)) {
                ped.x = fallbackX;
                ped.z = fallbackZ;
              } else {
                ped.dirX = -ped.dirX;
                ped.dirZ = -ped.dirZ;
              }
            }
          }
        }

        const pedFocusX = getFocusX();
        const pedFocusZ = getFocusZ();
        if (Math.hypot(ped.x - pedFocusX, ped.z - pedFocusZ) > 138) {
          const spot = findEvenSidewalkSpot(pedFocusX, pedFocusZ, idx, idx + Math.floor(now * 0.0005), 62, 130);
          ped.x = spot.x;
          ped.z = spot.z;
          ped.dirX = spot.dirX;
          ped.dirZ = spot.dirZ;
          ped.reactMode = 'none';
          ped.reactTimer = 0;
          ped.reactSideOffset = 0;
          ped.crossing = null;
          ped.waitingAtCrosswalk = null;
        }

        // Store per-frame visual jump height on local variable pass by updating mesh after separation
        ped.mesh.userData.bobY = 0.16 + Math.abs(Math.cos(ped.phase)) * 0.035 + jumpHeight;
      }

      // Pairwise separation pass so pedestrians never overlap or stack on sidewalks
      for (let iter = 0; iter < 2; iter++) {
        for (let i = 0; i < pedestrians.length; i++) {
          const a = pedestrians[i];
          if (a.down || a.crossing) continue;
          const radA = getPedRadius(a.companionType);
          for (let j = i + 1; j < pedestrians.length; j++) {
            const b = pedestrians[j];
            if (b.down || b.crossing) continue;
            const minSep = radA + getPedRadius(b.companionType);
            let dx = b.x - a.x;
            let dz = b.z - a.z;
            let dist = Math.hypot(dx, dz);
            if (dist >= minSep) continue;
            if (dist < 0.001) {
              const ang = i * 1.618;
              dx = Math.cos(ang);
              dz = Math.sin(ang);
              dist = 1;
            }
            const overlap = minSep - dist;
            const nx = dx / dist;
            const nz = dz / dist;
            const halfPush = overlap * 0.52;
            const ax = a.x - nx * halfPush;
            const az = a.z - nz * halfPush;
            const bx = b.x + nx * halfPush;
            const bz = b.z + nz * halfPush;
            const aValid = isValidSidewalkPoint(ax, az);
            const bValid = isValidSidewalkPoint(bx, bz);
            if (aValid && bValid) {
              a.x = ax;
              a.z = az;
              b.x = bx;
              b.z = bz;
            } else if (aValid) {
              const fullAx = a.x - nx * overlap;
              const fullAz = a.z - nz * overlap;
              if (isValidSidewalkPoint(fullAx, fullAz)) {
                a.x = fullAx;
                a.z = fullAz;
              } else {
                a.x = ax;
                a.z = az;
              }
            } else if (bValid) {
              const fullBx = b.x + nx * overlap;
              const fullBz = b.z + nz * overlap;
              if (isValidSidewalkPoint(fullBx, fullBz)) {
                b.x = fullBx;
                b.z = fullBz;
              } else {
                b.x = bx;
                b.z = bz;
              }
            }
          }
        }
      }

      // Keep walkers out of solid props (benches, poles, hydrants, fences, walls...)
      for (let pi = 0; pi < pedestrians.length; pi++) {
        const ped = pedestrians[pi];
        if (ped.down) continue;
        const pedSolid = resolveSolid(ped.x, ped.z, getPedRadius(ped.companionType) * 0.8, true);
        if (pedSolid.hit) {
          ped.x = pedSolid.x;
          ped.z = pedSolid.z;
        }
      }

      // Sync pedestrian mesh transforms and police hit detection
      for (let idx = 0; idx < pedestrians.length; idx++) {
        const ped = pedestrians[idx];
        if (ped.down) continue;
        const isReacting = ped.reactMode !== 'none';
        let renderX = ped.x;
        let renderZ = ped.z;
        if (ped.reactSideOffset > 0.01) {
          const awayX = ped.x - sim.x;
          const awayZ = ped.z - sim.z;
          const awayLen = Math.max(0.1, Math.hypot(awayX, awayZ));
          const candX = ped.x + (awayX / awayLen) * ped.reactSideOffset;
          const candZ = ped.z + (awayZ / awayLen) * ped.reactSideOffset;
          if (
            isValidSidewalkPoint(candX, candZ) &&
            isClearOfOtherPeds(candX, candZ, idx, getPedRadius(ped.companionType) * 0.75)
          ) {
            renderX = candX;
            renderZ = candZ;
          }
        }
        const bobY = (ped.mesh.userData.bobY as number) ?? 0.16;
        ped.mesh.position.set(renderX, bobY, renderZ);
        ped.mesh.rotation.y = isReacting
          ? Math.atan2(sim.x - renderX, sim.z - renderZ)
          : Math.atan2(ped.dirX, ped.dirZ);

        // Is this pedestrian inside the player car's footprint? Everyone can be hit.
        if (!foot.active && Math.abs(sim.speed) > 0.5) {
          const fx = Math.sin(sim.heading);
          const fz = Math.cos(sim.heading);
          const along = (renderX - sim.x) * fx + (renderZ - sim.z) * fz;
          const across = (renderX - sim.x) * fz - (renderZ - sim.z) * fx;
          if (Math.abs(along) < 2.4 && Math.abs(across) < 1.35) {
            const mph = Math.abs(sim.speed) * 2.23694;
            if (mph >= PED_KNOCKDOWN_MPH) {
              const killed = mph >= PED_LETHAL_MPH;
              startRagdoll(ped, scene, fx * travelSign, fz * travelSign, Math.abs(sim.speed), killed);
              ped.reactMode = 'none';
              ped.reactTimer = 0;
              ped.reactSideOffset = 0;
              camShake = Math.max(camShake, killed ? 0.5 : 0.3);
              audio.playCollision(Math.min(1, mph / 40));
              sim.speed *= 0.85;
              reportPedestrianCrime(ped, killed);
              continue;
            }
          }
        }

        if (
          !foot.active &&
          Math.hypot(sim.x - renderX, sim.z - renderZ) < 2.6 &&
          Math.abs(sim.speed) * 2.23694 > 15 &&
          sim.violationCooldown <= 0
        ) {
          // Near miss is only a 1-star warning, so that actually hitting someone is what earns 2 or 3
          reportPoliceIncident(1, 'Reckless near miss');
        }
      }

      const windTime = now * 0.0018;
      for (const tree of swayingTrees) {
        if (!tree.crown.parent) continue;
        tree.crown.rotation.z = Math.sin(windTime + tree.phase) * 0.045;
        tree.crown.rotation.x = Math.cos(windTime * 0.85 + tree.phase) * 0.035;
      }
      for (const npc of seatedBenchNpcs) {
        if (!npc.mesh.parent) continue;
        const kind = npc.idleKind ?? 'sit';
        const ph = npc.phase;
        const baseY = npc.baseY ?? 0.2;
        if (kind === 'sit') {
          npc.head.rotation.y = Math.sin(windTime * 1.1 + ph) * 0.34;
          npc.head.rotation.x = Math.sin(windTime * 0.55 + ph * 1.3) * 0.08;
          npc.rightArm.rotation.x = Math.sin(windTime * 0.65 + ph) * 0.08;
          npc.rightArm.rotation.z = 0;
        } else if (kind === 'wait') {
          // Subtle weight shift, glances down the street, occasional wristwatch check
          const shift = Math.sin(windTime * 0.85 + ph);
          npc.mesh.position.y = baseY + Math.abs(shift) * 0.016;
          npc.mesh.rotation.y = npc.rotY + shift * 0.14;
          npc.head.rotation.y = Math.sin(windTime * 0.95 + ph * 1.4) * 0.48;
          const watchPulse = Math.max(0, Math.sin(windTime * 0.45 + ph * 2.1) - 0.65) * 2.85;
          npc.head.rotation.x = watchPulse * 0.22;
          npc.rightArm.rotation.x = -watchPulse * 0.85;
          if (npc.leftArm) npc.leftArm.rotation.x = Math.sin(windTime * 0.7 + ph) * 0.12;
        } else if (kind === 'chat') {
          // Animated conversational hand gestures & nodding
          npc.head.rotation.y = Math.sin(windTime * 1.4 + ph) * 0.32;
          npc.head.rotation.x = Math.sin(windTime * 2.6 + ph * 0.7) * 0.14;
          npc.mesh.rotation.y = npc.rotY + Math.sin(windTime * 0.65 + ph) * 0.22;
          npc.rightArm.rotation.x = -0.65 - Math.abs(Math.sin(windTime * 2.2 + ph)) * 0.55;
          npc.rightArm.rotation.z = 0.18 + Math.sin(windTime * 1.9 + ph) * 0.22;
          if (npc.leftArm) {
            npc.leftArm.rotation.x = -0.45 - Math.abs(Math.cos(windTime * 1.85 + ph)) * 0.45;
            npc.leftArm.rotation.z = -0.15 - Math.cos(windTime * 1.7 + ph) * 0.18;
          }
        } else if (kind === 'phone') {
          // Holds phone up and glances between screen and passing street
          const lookUp = Math.max(0, Math.sin(windTime * 0.5 + ph * 1.9) - 0.55) * 2.2;
          npc.head.rotation.x = 0.32 * (1 - lookUp);
          npc.head.rotation.y = lookUp * Math.sin(windTime * 1.2 + ph) * 0.45;
          npc.rightArm.rotation.x = -1.05 + Math.sin(windTime * 1.3 + ph) * 0.08;
          npc.rightArm.rotation.z = 0.18;
          if (npc.leftArm) npc.leftArm.rotation.x = -0.22 + Math.sin(windTime * 0.9 + ph) * 0.05;
        } else if (kind === 'wave') {
          // Relaxed idle standing and looking around (no random waving)
          const shift = Math.sin(windTime * 0.8 + ph);
          npc.mesh.rotation.y = npc.rotY + shift * 0.14;
          npc.head.rotation.y = Math.sin(windTime * 1.05 + ph) * 0.38;
          npc.rightArm.rotation.x = Math.sin(windTime * 0.7 + ph) * 0.08;
          npc.rightArm.rotation.z = 0;
          npc.mesh.position.y = baseY + Math.abs(shift) * 0.014;
        } else if (kind === 'pace') {
          // Relaxed short side-to-side stroll along the sidewalk/plaza tangent with arm & leg swing
          const cycle = windTime * 0.75 + ph;
          const travel = Math.sin(cycle) * 0.65;
          const vel = Math.cos(cycle);
          const tanX = Math.cos(npc.rotY);
          const tanZ = -Math.sin(npc.rotY);
          npc.mesh.position.x = npc.offsetX + tanX * travel;
          npc.mesh.position.z = npc.offsetZ + tanZ * travel;
          npc.mesh.position.y = baseY + Math.abs(Math.sin(cycle * 5.0)) * 0.025;
          const walkSwing = Math.sin(cycle * 5.0) * 0.42 * Math.min(1, Math.abs(vel) * 2.2);
          npc.mesh.rotation.y = Math.atan2(tanX * (vel >= 0 ? 1 : -1), tanZ * (vel >= 0 ? 1 : -1));
          npc.head.rotation.y = Math.sin(windTime * 0.9 + ph) * 0.22;
          npc.rightArm.rotation.x = -walkSwing;
          if (npc.leftArm) npc.leftArm.rotation.x = walkSwing;
          if (npc.rightLeg) npc.rightLeg.rotation.x = walkSwing;
          if (npc.leftLeg) npc.leftLeg.rotation.x = -walkSwing;
        } else if (kind === 'cashier') {
          // Attentive store clerk behind the register: scans items, glances at customers, waves when player approaches
          const wx = npc.mesh.parent.position.x + npc.offsetX;
          const wz = npc.mesh.parent.position.z + npc.offsetZ;
          const dx = getFocusX() - wx;
          const dz = getFocusZ() - wz;
          const distSq = dx * dx + dz * dz;
          const greet = distSq < 64;
          const shift = Math.sin(windTime * 0.7 + ph);
          npc.mesh.position.y = baseY + Math.abs(shift) * 0.012;
          const atThisRegister = checkoutFx !== null && checkoutFx.scannerArm === npc.rightArm;
          if (atThisRegister && checkoutStage === 'scanning') {
            // Sweeps the handheld scanner over the groceries on the counter
            npc.mesh.rotation.y = Math.atan2(dx, dz);
            npc.head.rotation.y = Math.sin(windTime * 3.2 + ph) * 0.14;
            npc.head.rotation.x = 0.42;
            npc.rightArm.rotation.x = -1.02 + Math.sin(windTime * 5.2 + ph * 2.0) * 0.1;
            npc.rightArm.rotation.z = 0.32 + Math.sin(windTime * 2.6 + ph) * 0.18;
            if (npc.leftArm) {
              npc.leftArm.rotation.x = -0.72 + Math.sin(windTime * 4.1 + ph) * 0.1;
              npc.leftArm.rotation.z = -0.2;
            }
          } else if (atThisRegister && checkoutStage === 'pay') {
            // Waits at the register for the customer to pay
            npc.mesh.rotation.y = Math.atan2(dx, dz);
            npc.head.rotation.y = Math.sin(windTime * 1.0 + ph) * 0.1;
            npc.head.rotation.x = 0.14;
            npc.rightArm.rotation.x = -0.6 + Math.sin(windTime * 1.3 + ph) * 0.05;
            npc.rightArm.rotation.z = 0.12;
            if (npc.leftArm) {
              npc.leftArm.rotation.x = -0.5;
              npc.leftArm.rotation.z = -0.1;
            }
          } else if (greet) {
            npc.mesh.rotation.y = Math.atan2(dx, dz);
            npc.head.rotation.y = Math.sin(windTime * 1.2 + ph) * 0.14;
            npc.head.rotation.x = Math.sin(windTime * 1.8 + ph) * 0.08;
            npc.rightArm.rotation.x = -0.58 + Math.sin(windTime * 1.4 + ph) * 0.06;
            npc.rightArm.rotation.z = 0.08;
            if (npc.leftArm) {
              npc.leftArm.rotation.x = -0.55;
              npc.leftArm.rotation.z = -0.08;
            }
          } else {
            npc.mesh.rotation.y = npc.rotY + shift * 0.12;
            const scanCycle = Math.sin(windTime * 2.1 + ph);
            npc.head.rotation.y = Math.sin(windTime * 0.8 + ph) * 0.35;
            npc.head.rotation.x = 0.18 + Math.sin(windTime * 1.3 + ph) * 0.08;
            npc.rightArm.rotation.x = -0.78 + scanCycle * 0.18;
            npc.rightArm.rotation.z = 0.18 + Math.cos(windTime * 2.1 + ph) * 0.24;
            if (npc.leftArm) {
              npc.leftArm.rotation.x = -0.62 - scanCycle * 0.12;
              npc.leftArm.rotation.z = -0.14;
            }
          }
        } else if (kind === 'pump') {
          // Customer standing beside parked car holding the fuel nozzle and checking the pump meter
          const shift = Math.sin(windTime * 0.65 + ph);
          npc.mesh.position.y = baseY + Math.abs(shift) * 0.012;
          npc.mesh.rotation.y = npc.rotY + shift * 0.06;
          npc.head.rotation.y = Math.sin(windTime * 0.9 + ph) * 0.42;
          npc.head.rotation.x = Math.sin(windTime * 0.5 + ph) * 0.12;
          npc.rightArm.rotation.x = -0.92 + Math.sin(windTime * 1.1 + ph) * 0.04;
          npc.rightArm.rotation.z = 0.08;
          if (npc.leftArm) {
            // Occasionally checks phone/watch with free hand
            const checkPulse = Math.max(0, Math.sin(windTime * 0.42 + ph * 1.8) - 0.6) * 2.5;
            npc.leftArm.rotation.x = -0.25 - checkPulse * 0.72;
            npc.leftArm.rotation.z = -0.12;
          }
        }
      }

      // Animated playground swings
      const animSec = now * 0.001;
      const ridingSwing = foot.active ? foot.ridingSwing : null;
      for (const sw of swingingSeats) {
        if (!sw.pivot.parent) continue;
        if (sw === ridingSwing) {
          // The player is pumping this swing: bigger, faster arc
          sw.pivot.rotation.x = Math.sin(animSec * 2.15) * 0.78;
        } else {
          sw.pivot.rotation.x = Math.sin(animSec * sw.speed + sw.phase) * sw.amp;
        }
      }

      // Rotating lawn sprinklers (hidden during rainstorms)
      assets.matSprinklerWater.opacity = weather === 'rain' ? 0 : 0.52 + Math.sin(animSec * 9) * 0.08;
      for (const sp of sprinklers) {
        if (!sp.head.parent) continue;
        sp.head.rotation.y += sp.speed * dt;
        sp.jetGroup.visible = weather !== 'rain';
        const pulse = 0.92 + Math.sin(animSec * 7 + sp.phase) * 0.1;
        sp.jetGroup.scale.set(1, pulse, 1);
      }

      // Porch flags fluttering & hanging baskets swaying gently in breeze
      for (const pf of porchFlags) {
        if (!pf.cloth.parent) continue;
        if (pf.isBasket) {
          pf.cloth.rotation.z = Math.sin(windTime * 1.2 + pf.phase) * 0.09;
          pf.cloth.rotation.x = Math.cos(windTime * 0.95 + pf.phase) * 0.06;
        } else {
          pf.cloth.rotation.y = pf.baseRotY + Math.sin(windTime * 3.1 + pf.phase) * 0.26;
          pf.cloth.rotation.z = 0;
        }
      }

      // Fluttering butterflies drifting gently above flower beds
      for (const bf of butterflies) {
        if (!bf.group.parent) continue;
        const bt = animSec * bf.speed + bf.phase;
        bf.group.visible = weather !== 'rain';
        if (weather !== 'rain') {
          const flap = Math.sin(animSec * 16 + bf.phase) * 0.95;
          bf.leftWing.rotation.z = flap;
          bf.rightWing.rotation.z = -flap;
          bf.group.position.set(
            bf.baseX + Math.sin(bt) * 0.58,
            bf.baseY + Math.sin(bt * 1.7) * 0.22,
            bf.baseZ + Math.sin(bt * 2) * 0.42,
          );
          bf.group.rotation.y = Math.atan2(Math.cos(bt) * 0.58, Math.cos(bt * 2) * 0.84);
        }
      }

      // Neon signs glow stronger and flicker a little after dark
      const neonPulse = timeOfDay === 'night' ? 1.55 : timeOfDay === 'sunset' ? 1.15 : 0.95;
      const neonFlick = Math.sin(animSec * 11.3) * 0.08 + (Math.sin(animSec * 0.9 + 1.3) > 0.985 ? -0.35 : 0);
      assets.matNeonPink.emissiveIntensity = neonPulse + neonFlick;
      assets.matNeonCyan.emissiveIntensity = neonPulse + Math.sin(animSec * 9.1 + 2) * 0.08;
      assets.matNeonGold.emissiveIntensity = neonPulse + Math.sin(animSec * 7.3 + 0.5) * 0.06;

      // City pigeons peck around plazas and flutter off when you come close
      for (const pg of pigeons) {
        if (!pg.group.parent) continue;
        if (!pg.flying) {
          pg.group.position.set(pg.baseX, pg.baseY, pg.baseZ);
          const peck = Math.max(0, Math.sin(animSec * 6.5 + pg.phase * 2));
          pg.group.rotation.x = peck * 0.42;
          pg.group.rotation.y = Math.sin(animSec * 0.5 + pg.phase) * 0.6;
          pg.group.rotation.z = 0;
          const dx = pg.baseX - camera.position.x;
          const dz = pg.baseZ - camera.position.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < 20) {
            const dl = Math.sqrt(d2) || 1;
            pg.dirX = d2 > 0.01 ? dx / dl : Math.sin(pg.phase);
            pg.dirZ = d2 > 0.01 ? dz / dl : Math.cos(pg.phase);
            pg.flying = true;
            pg.flyT = 0;
          }
        } else {
          pg.flyT += dt;
          const t = Math.min(1, pg.flyT / 1.4);
          pg.group.position.set(pg.baseX + pg.dirX * t * 6, pg.baseY + Math.sin(t * Math.PI) * 2.9, pg.baseZ + pg.dirZ * t * 6);
          pg.group.rotation.y = Math.atan2(pg.dirX, pg.dirZ);
          pg.group.rotation.z = Math.sin(animSec * 26) * 0.25;
          if (t >= 1) {
            pg.baseX += pg.dirX * 6;
            pg.baseZ += pg.dirZ * 6;
            pg.flying = false;
            pg.flyT = 0;
          }
        }
      }

      // Homeowners performing chores exclusively on their own property
      const resFocusX = getFocusX();
      const resFocusZ = getFocusZ();
      for (let ri = 0; ri < homeResidents.length; ri++) {
        const res = homeResidents[ri];
        if (!res.owner.parent) continue;
        const distHome = Math.hypot(res.homeWorldX - resFocusX, res.homeWorldZ - resFocusZ);
        if (distHome > 88) continue;
        res.phase += dt;
        const t = res.phase;

        if (res.activity === 'water_flowers') {
          res.mesh.position.set(res.startX, res.startY, res.startZ);
          res.mesh.rotation.y = res.baseRotY + Math.sin(t * 0.7) * 0.22;
          res.rightArm.rotation.x = -0.95 + Math.sin(t * 1.4) * 0.14;
          res.rightArm.rotation.z = 0;
          res.leftArm.rotation.x = -0.22;
          res.leftLeg.rotation.x = 0;
          res.rightLeg.rotation.x = 0;
          res.head.rotation.x = 0.22;
          res.head.rotation.y = Math.sin(t * 0.85) * 0.18;
          if (weather !== 'rain' && distHome < 46) {
            res.waterTimer = (res.waterTimer ?? 0) - dt;
            if (res.waterTimer <= 0) {
              res.waterTimer = 0.22;
              res.mesh.getWorldPosition(residentWorldPos);
              const fAng = res.mesh.parent ? res.mesh.rotation.y + res.mesh.parent.rotation.y : res.mesh.rotation.y;
              spawnParticle(
                residentWorldPos.x + Math.sin(fAng) * 0.85,
                residentWorldPos.y + 0.72,
                residentWorldPos.z + Math.cos(fAng) * 0.85,
                Math.sin(fAng) * 0.65,
                -0.6,
                Math.cos(fAng) * 0.65,
                0.42,
                0.82,
                0.98,
                0.45,
              );
            }
          }
        } else if (res.activity === 'mailbox') {
          // 10s cycle: walk out to mailbox -> check mail -> return toward house
          const cycle = (t * 0.11) % 1;
          let walkBlend = 0;
          let walking = false;
          if (cycle < 0.28) {
            walkBlend = cycle / 0.28;
            walking = true;
            res.mesh.rotation.y = Math.atan2(res.targetX - res.startX, res.targetZ - res.startZ);
            res.rightArm.rotation.x = -Math.sin(t * 7.5) * 0.38;
            res.leftArm.rotation.x = Math.sin(t * 7.5) * 0.38;
            if (res.prop) res.prop.visible = false;
          } else if (cycle < 0.56) {
            walkBlend = 1;
            res.mesh.rotation.y = Math.atan2(res.faceX - res.targetX, res.faceZ - res.targetZ);
            const reach = Math.sin(((cycle - 0.28) / 0.28) * Math.PI);
            res.rightArm.rotation.x = -1.25 * reach;
            res.leftArm.rotation.x = -0.25 * reach;
            if (res.prop) res.prop.visible = cycle > 0.4;
          } else if (cycle < 0.84) {
            walkBlend = 1 - (cycle - 0.56) / 0.28;
            walking = true;
            res.mesh.rotation.y = Math.atan2(res.startX - res.targetX, res.startZ - res.targetZ);
            res.rightArm.rotation.x = -0.65;
            res.leftArm.rotation.x = Math.sin(t * 7.5) * 0.38;
            if (res.prop) res.prop.visible = true;
          } else {
            walkBlend = 0;
            res.mesh.rotation.y = 0;
            res.rightArm.rotation.x = -0.45;
            res.leftArm.rotation.x = 0;
            if (res.prop) res.prop.visible = true;
          }
          res.mesh.position.set(
            res.startX + (res.targetX - res.startX) * walkBlend,
            res.startY,
            res.startZ + (res.targetZ - res.startZ) * walkBlend,
          );
          const legSwing = walking ? Math.sin(t * 7.5) * 0.45 : 0;
          res.leftLeg.rotation.x = legSwing;
          res.rightLeg.rotation.x = -legSwing;
          res.rightArm.rotation.z = 0;
          res.leftArm.rotation.z = 0;
          res.head.rotation.x = cycle >= 0.56 ? 0.22 : 0;
          res.head.rotation.y = Math.sin(t * 1.1) * 0.2;
        } else if (res.activity === 'sweep_drive') {
          const pace = (Math.sin(t * 0.65) + 1) * 0.5;
          res.mesh.position.set(
            res.startX + (res.targetX - res.startX) * pace,
            res.startY,
            res.startZ + (res.targetZ - res.startZ) * pace,
          );
          res.mesh.rotation.y = res.baseRotY + Math.cos(t * 0.65) * 0.28;
          const sweep = Math.sin(t * 4.8);
          res.rightArm.rotation.x = -0.78 + sweep * 0.12;
          res.rightArm.rotation.z = sweep * 0.32;
          res.leftArm.rotation.x = -0.62 - sweep * 0.1;
          res.leftArm.rotation.z = sweep * 0.18;
          const step = Math.sin(t * 3.8) * 0.2;
          res.leftLeg.rotation.x = step;
          res.rightLeg.rotation.x = -step;
          res.head.rotation.x = 0.24;
          res.head.rotation.y = sweep * 0.15;
        } else if (res.activity === 'porch_wave') {
          res.mesh.position.set(res.startX, res.startY, res.startZ);
          res.mesh.rotation.y = res.baseRotY + Math.sin(t * 0.5) * 0.15;
          res.leftLeg.rotation.x = 0;
          res.rightLeg.rotation.x = 0;
          res.rightArm.rotation.x = -0.1;
          res.rightArm.rotation.z = 0;
          res.head.rotation.x = 0;
          res.head.rotation.y = Math.sin(t * 0.9) * 0.35;
          res.leftArm.rotation.x = Math.sin(t * 0.7) * 0.08;
          res.leftArm.rotation.z = 0;
        } else {
          // Backyard grilling right beside their own patio kettle grill
          res.mesh.position.set(res.startX, res.startY, res.startZ);
          res.mesh.rotation.y = res.baseRotY + Math.sin(t * 0.55) * 0.12;
          res.leftLeg.rotation.x = 0;
          res.rightLeg.rotation.x = 0;
          const flip = Math.max(0, Math.sin(t * 2.1) - 0.55) * 1.4;
          res.rightArm.rotation.x = -0.82 - flip * 0.45;
          res.rightArm.rotation.z = 0;
          res.leftArm.rotation.x = -0.18;
          res.head.rotation.x = 0.2;
          res.head.rotation.y = Math.sin(t * 0.8) * 0.22;
          if (distHome < 44) {
            res.waterTimer = (res.waterTimer ?? 0) - dt;
            if (res.waterTimer <= 0) {
              res.waterTimer = 0.45;
              res.mesh.getWorldPosition(residentWorldPos);
              const gAng = res.mesh.parent ? res.mesh.rotation.y + res.mesh.parent.rotation.y : res.mesh.rotation.y;
              spawnParticle(
                residentWorldPos.x + Math.sin(gAng) * 0.72,
                residentWorldPos.y + 0.88,
                residentWorldPos.z + Math.cos(gAng) * 0.72,
                0.25 + (Math.random() - 0.5) * 0.2,
                0.85,
                0.15 + (Math.random() - 0.5) * 0.2,
                0.86,
                0.87,
                0.89,
                0.95,
              );
            }
          }
        }
      }

      // Cashier scanning, payment prompts and the counter price display
      updateCheckout(dt);

      // Rare suburban neighbor events: gentle animations & celebratory rescues
      if (sim.eventToastTimer > 0) {
        sim.eventToastTimer = Math.max(0, sim.eventToastTimer - dt);
        if (sim.eventToastTimer === 0) sim.eventToast = '';
      }
      if (sim.policeAlertTimer > 0) {
        sim.policeAlertTimer = Math.max(0, sim.policeAlertTimer - dt);
        if (sim.policeAlertTimer === 0) sim.policeAlert = '';
      }
      updateGasNozzle(dt);

      // Gradual hunger drain while actively playing
      if (sim.policeStatus !== 'Arrested') {
        const hungerDrain = foot.active
          ? input.keySprint && Math.abs(foot.speed) > 4.5
            ? 0.92
            : Math.abs(foot.speed) > 0.3
              ? 0.42
              : 0.16
          : Math.abs(sim.speed) > 0.8
            ? 0.28
            : 0.14;
        sim.hunger = Math.max(0, sim.hunger - hungerDrain * dt);
      }

      for (let ei = 0; ei < suburbEvents.length; ei++) {
        const ev = suburbEvents[ei];
        if (!ev.owner.parent) continue;
        const dEv = Math.hypot(ev.worldX - resFocusX, ev.worldZ - resFocusZ);
        if (dEv > 95) continue;
        ev.phase += dt;
        const t = ev.phase;

        // If player hops back in the car or walks far away, gently pause/reset active engagement
        if (ev.active && (!foot.active || dEv > 26)) {
          ev.active = false;
          if (ev.coaxBar) ev.coaxBar.group.visible = false;
          if (ev.homeRing) ev.homeRing.visible = false;
        }

        if (!ev.resolved) {
          if (ev.beacon) {
            ev.beacon.visible = !ev.active;
            if (!ev.active) {
              ev.beacon.position.y = 3.15 + Math.sin(t * 3.8) * 0.2;
              const pulse = 1 + Math.sin(t * 5.2) * 0.08;
              ev.beacon.scale.setScalar(pulse);
              ev.beacon.lookAt(camera.position);
            }
          }

          if (ev.active && ev.kind === 'cat_tree' && ev.coaxBar) {
            // Live billboarded 3D timing bar floating above the neighbor & cat
            const bar = ev.coaxBar;
            bar.group.visible = true;
            bar.group.lookAt(camera.position);
            const barSpeed = 0.85 + ev.progress * 0.28;
            bar.pos += bar.dir * barSpeed * dt;
            if (bar.pos >= 0.98) {
              bar.pos = 0.98;
              bar.dir = -1;
            } else if (bar.pos <= 0.02) {
              bar.pos = 0.02;
              bar.dir = 1;
            }
            bar.cursor.position.x = (bar.pos - 0.5) * 2.24;
            // Cat sits at current coax step waiting for next calm tap
            const stepT = ev.progress / ev.goal;
            ev.subject.position.set(
              ev.subjectStartX + (ev.subjectEndX - ev.subjectStartX) * stepT,
              ev.subjectStartY + (ev.subjectEndY - ev.subjectStartY) * stepT + Math.abs(Math.sin(t * 4)) * 0.05,
              ev.subjectStartZ + (ev.subjectEndZ - ev.subjectStartZ) * stepT,
            );
          } else if (ev.active && ev.kind === 'dropped_groceries' && ev.pickupItems) {
            // Bob uncollected 3D grocery items and scoop them automatically when walked over
            for (const item of ev.pickupItems) {
              if (item.collected) continue;
              item.mesh.position.y = item.baseY + Math.abs(Math.sin(t * 4.2 + item.phase)) * 0.14;
              item.mesh.rotation.y = t * 1.4 + item.phase;
              if (foot.active && Math.hypot(foot.x - item.worldX, foot.z - item.worldZ) < 1.55) {
                item.collected = true;
                item.mesh.visible = false;
                ev.progress += 1;
                audio.unlock();
                burstItemSparkles(item.worldX, 0.75, item.worldZ);
                if (ev.progress >= ev.goal) {
                  finishSuburbEvent(ev);
                  break;
                }
              }
            }
          } else if (ev.active && ev.kind === 'blown_mail' && ev.pickupItems) {
            // Envelopes flutter gracefully in loops over the neighbor's real front lawn!
            for (const item of ev.pickupItems) {
              if (item.collected) continue;
              const lx = item.baseX + Math.sin(t * 1.65 + item.phase) * 1.35;
              const lz = item.baseZ + Math.cos(t * 1.25 + item.phase * 1.3) * 1.05;
              const ly = item.baseY + Math.sin(t * 3.8 + item.phase) * 0.24;
              item.mesh.position.set(lx, ly, lz);
              item.mesh.rotation.set(
                Math.sin(t * 3.5 + item.phase) * 0.35,
                t * 1.9 + item.phase,
                Math.cos(t * 2.9 + item.phase) * 0.4,
              );
              item.worldX = ev.houseWorldX + lx * ev.houseCos + lz * ev.houseSin;
              item.worldZ = ev.houseWorldZ - lx * ev.houseSin + lz * ev.houseCos;
              if (foot.active && Math.hypot(foot.x - item.worldX, foot.z - item.worldZ) < 1.85) {
                item.collected = true;
                item.mesh.visible = false;
                ev.progress += 1;
                audio.unlock();
                burstItemSparkles(item.worldX, ly + 0.2, item.worldZ);
                if (ev.progress >= ev.goal) {
                  finishSuburbEvent(ev);
                  break;
                }
              }
            }
          } else if (ev.active && ev.kind === 'lost_dog') {
            // Puppy physically trots happily behind the player back toward its owner's glowing ring!
            if (ev.homeRing) {
              ev.homeRing.visible = true;
              const rp = 1 + Math.sin(t * 4.5) * 0.08;
              ev.homeRing.scale.set(1.65 * rp, 0.03, 1.65 * rp);
            }
            const curPupX = ev.pupWorldX ?? ev.worldX;
            const curPupZ = ev.pupWorldZ ?? ev.worldZ;
            const followX = foot.x - Math.sin(foot.heading) * 1.15;
            const followZ = foot.z - Math.cos(foot.heading) * 1.15;
            const nx = curPupX + (followX - curPupX) * Math.min(1, dt * 4.8);
            const nz = curPupZ + (followZ - curPupZ) * Math.min(1, dt * 4.8);
            ev.pupWorldX = nx;
            ev.pupWorldZ = nz;
            const dx = nx - ev.houseWorldX;
            const dz = nz - ev.houseWorldZ;
            const localX = dx * ev.houseCos - dz * ev.houseSin;
            const localZ = dx * ev.houseSin + dz * ev.houseCos;
            ev.subject.position.set(localX, 0.2 + Math.abs(Math.sin(t * 9.5)) * 0.1, localZ);
            const moveAng = Math.atan2(followX - curPupX, followZ - curPupZ);
            const parentRotY = ev.resident.parent ? ev.resident.parent.rotation.y : 0;
            ev.subject.rotation.y = moveAng - parentRotY;
            if (Math.hypot(nx - ev.worldX, nz - ev.worldZ) < 2.9 || Math.hypot(foot.x - ev.worldX, foot.z - ev.worldZ) < 2.6) {
              finishSuburbEvent(ev);
            }
          }

          // Energetic waving when player approaches within sight
          const callingForHelp = dEv < 28 && !ev.resolved;
          if (callingForHelp) {
            const parentRotY = ev.resident.parent ? ev.resident.parent.rotation.y : 0;
            const toPlayer = Math.atan2(resFocusX - ev.worldX, resFocusZ - ev.worldZ) - parentRotY;
            ev.resident.rotation.y = toPlayer;
            ev.resident.position.y = 0.2 + Math.max(0, Math.sin(t * 6.8)) * (ev.active ? 0.04 : 0.09);
            ev.head.rotation.x = ev.kind === 'cat_tree' ? -0.3 : -0.05;
            ev.head.rotation.y = Math.sin(t * 2.5) * 0.14;
            const wave = Math.sin(t * 9.2);
            ev.leftArm.rotation.x = -2.55;
            ev.leftArm.rotation.z = 0.35 + wave * 0.32;
            ev.rightArm.rotation.x = -2.55;
            ev.rightArm.rotation.z = -0.35 - wave * 0.32;
            if (!ev.active && ev.kind === 'cat_tree') {
              ev.subject.rotation.y = Math.sin(t * 2.6) * 0.25;
              ev.subject.position.y = ev.subjectStartY + Math.abs(Math.sin(t * 3.5)) * 0.05;
            } else if (!ev.active && ev.kind === 'lost_dog') {
              ev.subject.position.y = ev.subjectStartY + Math.abs(Math.sin(t * 6.5)) * 0.12;
              ev.subject.rotation.y = ev.baseRotY + Math.PI + Math.sin(t * 3.8) * 0.45;
            }
          } else if (!ev.active) {
            ev.resident.position.y = 0.2;
            if (ev.kind === 'cat_tree') {
              ev.resident.rotation.y = ev.baseRotY + Math.sin(t * 1.2) * 0.2;
              ev.head.rotation.x = -0.58;
              ev.head.rotation.y = Math.sin(t * 1.4) * 0.18;
              ev.leftArm.rotation.x = -2.2 + Math.sin(t * 5.2) * 0.22;
              ev.rightArm.rotation.x = -2.2 - Math.sin(t * 5.2) * 0.22;
              ev.leftArm.rotation.z = 0.25;
              ev.rightArm.rotation.z = -0.25;
              ev.subject.rotation.y = Math.sin(t * 2.2) * 0.25;
              ev.subject.position.y = ev.subjectStartY + Math.abs(Math.sin(t * 3.1)) * 0.04;
            } else if (ev.kind === 'lost_dog') {
              ev.resident.rotation.y = ev.baseRotY + Math.sin(t * 1.6) * 0.35;
              ev.head.rotation.x = 0.06;
              ev.head.rotation.y = Math.sin(t * 2.2) * 0.35;
              ev.leftArm.rotation.x = -1.15 + Math.sin(t * 4.5) * 0.25;
              ev.rightArm.rotation.x = -0.35;
              ev.subject.position.y = ev.subjectStartY + Math.abs(Math.sin(t * 6.5)) * 0.12;
              ev.subject.rotation.y = ev.baseRotY + Math.PI + Math.sin(t * 3.8) * 0.45;
            } else {
              ev.resident.rotation.y = ev.baseRotY + Math.sin(t * 1.1) * 0.16;
              ev.head.rotation.x = 0.35;
              ev.leftArm.rotation.x = -0.95 + Math.sin(t * 3.6) * 0.18;
              ev.rightArm.rotation.x = -0.85 - Math.sin(t * 3.6) * 0.18;
              ev.leftArm.rotation.z = 0.2;
              ev.rightArm.rotation.z = -0.2;
            }
          }
        } else {
          if (ev.beacon) ev.beacon.visible = false;
          if (ev.coaxBar) ev.coaxBar.group.visible = false;
          if (ev.homeRing) ev.homeRing.visible = false;
          ev.resolveAnim = Math.min(1, ev.resolveAnim + dt * 1.15);
          const ease = 1 - Math.pow(1 - ev.resolveAnim, 3);
          if (ev.kind === 'cat_tree' || ev.kind === 'lost_dog') {
            ev.subject.position.set(
              ev.subjectStartX + (ev.subjectEndX - ev.subjectStartX) * ease,
              ev.subjectStartY +
                (ev.subjectEndY - ev.subjectStartY) * ease +
                Math.sin(ease * Math.PI) * (ev.kind === 'cat_tree' ? 0.55 : 0.22),
              ev.subjectStartZ + (ev.subjectEndZ - ev.subjectStartZ) * ease,
            );
          }
          // Joyful thank-you wave
          const wave = Math.sin(t * 8.5);
          ev.resident.rotation.y = ev.baseRotY + Math.sin(t * 1.2) * 0.12;
          ev.resident.position.y = 0.2 + Math.max(0, Math.sin(t * 6.0)) * (ev.resolveAnim < 0.9 ? 0.14 : 0.02);
          ev.head.rotation.x = -0.05;
          ev.head.rotation.y = Math.sin(t * 2.0) * 0.18;
          ev.rightArm.rotation.x = -2.4;
          ev.rightArm.rotation.z = -0.25 + wave * 0.35;
          ev.leftArm.rotation.x = -0.25;
          ev.leftArm.rotation.z = 0.1;
        }
      }

      // Soft curling chimney smoke puffs emitted from nearest suburban homes
      chimneyTimer -= dt;
      if (chimneyTimer <= 0 && chimneys.length > 0) {
        chimneyTimer = 0.22;
        let spawned = 0;
        for (let ci = 0; ci < chimneys.length && spawned < 3; ci++) {
          const ch = chimneys[ci];
          if (!ch.owner.parent) continue;
          const distCh = Math.hypot(ch.x - sim.x, ch.z - sim.z);
          if (distCh < 72 && Math.sin(animSec * 1.3 + ch.phase) > -0.25) {
            spawnParticle(
              ch.x + (Math.random() - 0.5) * 0.2,
              ch.y,
              ch.z + (Math.random() - 0.5) * 0.2,
              0.55 + Math.random() * 0.35,
              1.05 + Math.random() * 0.45,
              0.25 + (Math.random() - 0.5) * 0.25,
              0.88,
              0.9,
              0.94,
              1.45 + Math.random() * 0.65,
            );
            spawned++;
          }
        }
      }

      for (const bird of flyingBirds) {
        bird.angle += bird.angularSpeed * dt;
        bird.flapPhase += bird.flapSpeed * dt;
        const flap = Math.sin(bird.flapPhase) * 0.62;
        bird.leftWing.rotation.z = flap;
        bird.rightWing.rotation.z = -flap;
        while (bird.centerX - sim.x > 140) bird.centerX -= 280;
        while (sim.x - bird.centerX > 140) bird.centerX += 280;
        while (bird.centerZ - sim.z > 140) bird.centerZ -= 280;
        while (sim.z - bird.centerZ > 140) bird.centerZ += 280;
        const bx = bird.centerX + Math.cos(bird.angle) * bird.radius;
        const bz = bird.centerZ + Math.sin(bird.angle) * bird.radius;
        const by = bird.altitude + Math.sin(bird.angle * 2 + bird.flapPhase * 0.1) * 0.85;
        bird.mesh.position.set(bx, by, bz);
        bird.mesh.rotation.y = Math.atan2(-Math.sin(bird.angle) * bird.angularSpeed, Math.cos(bird.angle) * bird.angularSpeed);
        bird.mesh.rotation.z = -0.18;
      }

      const pickFreePerchSpot = (minFocusDist: number, maxFocusDist: number, avoidCurrent?: PerchSpot | null) => {
        if (perchSpots.length === 0) return null;
        const focusX = getFocusX();
        const focusZ = getFocusZ();
        const startIdx = Math.floor(Math.random() * perchSpots.length);
        for (let step = 0; step < perchSpots.length; step++) {
          const cand = perchSpots[(startIdx + step) % perchSpots.length];
          if (!cand.owner.parent || cand === avoidCurrent) continue;
          const d = Math.hypot(cand.x - focusX, cand.z - focusZ);
          if (d < minFocusDist || d > maxFocusDist) continue;
          let occupied = false;
          for (let j = 0; j < perchedBirds.length; j++) {
            if (perchedBirds[j].assignedSpot === cand) {
              occupied = true;
              break;
            }
          }
          if (!occupied) return cand;
        }
        return null;
      };

      for (let i = 0; i < perchedBirds.length; i++) {
        const pb = perchedBirds[i];
        pb.phase += dt * 2.4;
        if (pb.cooldown > 0) pb.cooldown -= dt;
        if (perchSpots.length === 0) {
          pb.mesh.visible = false;
          continue;
        }
        if (pb.mode === 'flying') {
          pb.flyT += dt / pb.flyDuration;
          if (pb.flyT >= 1 || !pb.assignedSpot || !pb.assignedSpot.owner.parent) {
            if (pb.assignedSpot && pb.assignedSpot.owner.parent) {
              pb.mode = 'perched';
              pb.x = pb.assignedSpot.x;
              pb.y = pb.assignedSpot.y;
              pb.z = pb.assignedSpot.z;
              pb.perchY = pb.assignedSpot.y;
              pb.baseRotY = pb.assignedSpot.rotY;
              pb.cooldown = 2.5 + (i % 3) * 0.9;
              pb.leftWing.scale.set(0.14, 0.08, 0.24);
              pb.leftWing.position.set(-0.12, 0.02, -0.02);
              pb.rightWing.scale.set(0.14, 0.08, 0.24);
              pb.rightWing.position.set(0.12, 0.02, -0.02);
              pb.mesh.rotation.x = 0;
              pb.mesh.rotation.z = 0;
            } else {
              pb.assignedSpot = pickFreePerchSpot(18, 92);
              pb.mode = 'perched';
              pb.mesh.visible = Boolean(pb.assignedSpot);
              continue;
            }
          } else {
            const t = pb.flyT;
            const arc = Math.sin(t * Math.PI) * 9.5;
            const nx = pb.startX + (pb.targetX - pb.startX) * t;
            const ny = pb.startY + (pb.targetY - pb.startY) * t + arc;
            const nz = pb.startZ + (pb.targetZ - pb.startZ) * t;
            const vx = nx - pb.x;
            const vz = nz - pb.z;
            pb.x = nx;
            pb.y = ny;
            pb.z = nz;
            const flap = Math.sin(pb.phase * 7.5) * 0.78;
            pb.leftWing.scale.set(0.42, 0.03, 0.2);
            pb.leftWing.position.set(-0.22, 0.05, 0.02);
            pb.rightWing.scale.set(0.42, 0.03, 0.2);
            pb.rightWing.position.set(0.22, 0.05, 0.02);
            pb.leftWing.rotation.z = flap;
            pb.rightWing.rotation.z = -flap;
            pb.mesh.visible = true;
            pb.mesh.position.set(pb.x, pb.y, pb.z);
            pb.mesh.rotation.y = Math.atan2(vx, vz);
            pb.mesh.rotation.z = -0.14;
            continue;
          }
        }

        const focusX = getFocusX();
        const focusZ = getFocusZ();
        if (
          !pb.assignedSpot ||
          !pb.assignedSpot.owner.parent ||
          Math.hypot(pb.assignedSpot.x - focusX, pb.assignedSpot.z - focusZ) > 95
        ) {
          const fresh = pickFreePerchSpot(14, 88);
          pb.assignedSpot = fresh;
          if (fresh) {
            pb.x = fresh.x;
            pb.y = fresh.y;
            pb.z = fresh.z;
            pb.perchY = fresh.y;
            pb.baseRotY = fresh.rotY;
          }
        }
        if (!pb.assignedSpot) {
          pb.mesh.visible = false;
          continue;
        }
        const distToFocus = Math.hypot(pb.x - focusX, pb.z - focusZ);
        if (pb.cooldown <= 0 && (distToFocus < 8.5 || (hornActive && distToFocus < 22))) {
          const nextSpot = pickFreePerchSpot(22, 85, pb.assignedSpot);
          if (nextSpot) {
            pb.startX = pb.x;
            pb.startY = pb.y;
            pb.startZ = pb.z;
            pb.targetX = nextSpot.x;
            pb.targetY = nextSpot.y;
            pb.targetZ = nextSpot.z;
            pb.assignedSpot = nextSpot;
            pb.flyT = 0;
            pb.flyDuration = Math.max(1.4, Math.hypot(nextSpot.x - pb.x, nextSpot.z - pb.z) / 14);
            pb.mode = 'flying';
            continue;
          }
        }
        pb.head.rotation.y = Math.sin(pb.phase * 1.4) * 0.65;
        pb.head.rotation.x = Math.max(0, Math.sin(pb.phase * 0.9)) * 0.25;
        const flutter = Math.max(0, Math.sin(pb.phase * 3) - 0.7) * 1.4;
        pb.leftWing.rotation.z = flutter;
        pb.rightWing.rotation.z = -flutter;
        const hop = Math.max(0, Math.sin(pb.phase * 2.2)) * 0.04;
        pb.mesh.visible = true;
        pb.mesh.position.set(pb.x, pb.perchY + hop, pb.z);
        pb.mesh.rotation.y = pb.baseRotY + Math.sin(pb.phase * 0.6) * 0.25;
      }

      for (const cl of clouds) {
        cl.offsetX += cl.driftSpeed * dt;
        if (cl.offsetX - sim.x > 210) cl.offsetX -= 420;
        if (sim.x - cl.offsetX > 210) cl.offsetX += 420;
        if (cl.offsetZ - sim.z > 210) cl.offsetZ -= 420;
        if (sim.z - cl.offsetZ > 210) cl.offsetZ += 420;
        cl.mesh.position.set(cl.offsetX, cl.altitude, cl.offsetZ);
      }

      if (weather === 'rain') {
        const posAttr = rainGeo.getAttribute('position');
        for (let i = 0; i < rainCount; i++) {
          let ry = posAttr.getY(i) - 28 * dt;
          if (ry < 0) ry = 26;
          posAttr.setY(i, ry);
        }
        posAttr.needsUpdate = true;
        rainPoints.position.set(getFocusX(), 0, getFocusZ());
      } else {
        const mAttr = moteGeo.getAttribute('position');
        for (let i = 0; i < moteCount; i++) {
          const ph = motePhases[i] + now * 0.0011;
          let mx = mAttr.getX(i) + Math.sin(ph) * 0.55 * dt;
          let my = mAttr.getY(i) + Math.cos(ph * 0.8) * 0.28 * dt;
          let mz = mAttr.getZ(i) + Math.cos(ph * 0.7) * 0.45 * dt;
          if (mx > 34) mx -= 68;
          if (mx < -34) mx += 68;
          if (mz > 34) mz -= 68;
          if (mz < -34) mz += 68;
          if (my > 9) my = 0.8;
          if (my < 0.6) my = 8.5;
          mAttr.setXYZ(i, mx, my, mz);
        }
        mAttr.needsUpdate = true;
        motePoints.position.set(getFocusX(), 0, getFocusZ());
      }

      // Advance pooled particles (exhaust, rain spray, sparks)
      let pDirty = false;
      for (let i = 0; i < MAX_PARTICLES; i++) {
        if (pLife[i] <= 0) continue;
        pLife[i] -= dt;
        pDirty = true;
        if (pLife[i] <= 0) {
          pPos[i * 3 + 1] = -500;
          continue;
        }
        pPos[i * 3] += pVx[i] * dt;
        pPos[i * 3 + 1] += pVy[i] * dt;
        pPos[i * 3 + 2] += pVz[i] * dt;
        pVx[i] *= 1 - Math.min(1, dt * 1.8);
        pVz[i] *= 1 - Math.min(1, dt * 1.8);
        pVy[i] += (pCol[i * 3] > 0.9 && pCol[i * 3 + 2] < 0.4 ? -9.5 : 0.2) * dt;
      }
      if (pDirty) {
        (pGeo.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      }

      // High-altitude planes with blinking strobe light
      for (const pl of skyPlanes) {
        pl.x += pl.dirX * pl.speed * dt;
        pl.z += pl.dirZ * pl.speed * dt;
        if (Math.hypot(pl.x - sim.x, pl.z - sim.z) > 290) {
          pl.x = sim.x - pl.dirX * 260 + (Math.random() - 0.5) * 90;
          pl.z = sim.z - pl.dirZ * 260 + (Math.random() - 0.5) * 90;
        }
        pl.group.position.set(pl.x, pl.y, pl.z);
        const blink = Math.sin(now * 0.008 + pl.phase) > 0.72;
        pl.strobeMat.color.setHex(blink ? 16777215 : 3355443);
      }

      const speedMph = Math.abs(sim.speed) * 2.23694;

      // Witness call response timer: officers need about 30 s to reach the scene
      if (dispatch) {
        dispatchCallTimer -= dt;
        if (sim.policeStatus !== 'Arrested' && sim.policeAlertTimer <= 0.3) {
          sim.policeAlert = `Police dispatched · Arriving in ${Math.max(1, Math.ceil(dispatchCallTimer))}s`;
          sim.policeAlertTimer = 0.35;
        }
        if (dispatchCallTimer <= 0 && sim.policeStatus !== 'Arrested') {
          launchDispatch(dispatch.x, dispatch.z, dispatch.stars);
        }
      }

      if (policePhase === 'idle' && policeUnits.length === 0) {
        sim.patrolActive = false;
        sim.patrolChasing = false;
        sim.patrolSpawnCooldown -= dt;
        if (sim.patrolSpawnCooldown <= 0 && !dispatch && pendingUnits.length === 0) {
          if (Math.random() < 0.18) {
            spawnAmbientPatrol();
          } else {
            sim.patrolSpawnCooldown = 6.5;
          }
        }
      } else if (policePhase === 'ambient' && policeUnits.length > 0) {
        const ambient = policeUnits[0];
        ambient.x += Math.sin(ambient.heading) * 11.5 * dt;
        ambient.z += Math.cos(ambient.heading) * 11.5 * dt;
        ambient.car.group.position.set(ambient.x, 0, ambient.z);
        ambient.car.group.rotation.y = ambient.heading;
        ambient.car.group.visible = true;
        ambient.car.sirenRedMat.emissiveIntensity = 0.08;
        ambient.car.sirenBlueMat.emissiveIntensity = 0.08;
        ambient.lifetime -= dt;
        if (ambient.lifetime <= 0 || Math.hypot(sim.x - ambient.x, sim.z - ambient.z) > 145) {
          hidePoliceUnit(ambient);
          policeUnits = [];
          policePhase = 'idle';
          sim.patrolActive = false;
          sim.patrolChasing = false;
          sim.patrolSpawnCooldown = 16 + Math.random() * 14;
        }
        syncPatrolSim();
      }

      const nearNodeX = Math.round((sim.x + BLOCK_SIZE / 2) / BLOCK_SIZE) * BLOCK_SIZE - BLOCK_SIZE / 2;
      const nearNodeZ = Math.round((sim.z + BLOCK_SIZE / 2) / BLOCK_SIZE) * BLOCK_SIZE - BLOCK_SIZE / 2;
      const distToIntersection = Math.hypot(sim.x - nearNodeX, sim.z - nearNodeZ);
      const currentNodeKey = `${nearNodeX},${nearNodeZ}`;
      // Remember which road the player came in on, so a legal turn on green never counts as running a red
      if (distToIntersection < 22) {
        if (sim.approachNodeKey !== currentNodeKey) {
          sim.approachNodeKey = currentNodeKey;
          sim.approachAxis =
            Math.abs(Math.cos(sim.heading)) >= Math.abs(Math.sin(sim.heading)) ? 'ns' : 'ew';
        }
      } else if (sim.approachNodeKey === currentNodeKey) {
        sim.approachNodeKey = '';
      }
      if (distToIntersection < 14) {
        if (sim.lastStopNodeKey !== currentNodeKey) {
          sim.lastStopNodeKey = currentNodeKey;
          sim.stoppedAtCurrentNode = false;
        }
        if (speedMph < 2.2) sim.stoppedAtCurrentNode = true;
      }

      if (!foot.active && sim.violationCooldown <= 0 && sim.policeStatus !== 'Arrested') {
        let violationReason = '';
        const nodeGx = Math.round((nearNodeX + BLOCK_SIZE / 2) / BLOCK_SIZE);
        const nodeGz = Math.round((nearNodeZ + BLOCK_SIZE / 2) / BLOCK_SIZE);
        const nodeMask = getCellRoadMask(nodeGx, nodeGz);
        if (
          sim.biome === 'suburbs' &&
          nodeMask.hasStopSigns &&
          distToIntersection < 6.5 &&
          !sim.stoppedAtCurrentNode &&
          speedMph > 9
        ) {
          violationReason = 'Ran stop sign';
        } else if (
          sim.biome === 'city' &&
          nodeMask.armCount >= 3 &&
          distToIntersection < 6.5 &&
          speedMph > 9
        ) {
          const phase = nodeSignalPhase(nodeGx, nodeGz);
          const facingRed =
            sim.approachAxis === 'ns'
              ? phase !== 'nsGreen' && phase !== 'nsYellow'
              : phase !== 'ewGreen' && phase !== 'ewYellow';
          if (facingRed) violationReason = 'Ran red light';
        } else if (speedMph > 45) {
          violationReason = 'Speeding';
        }
        if (violationReason) {
          reportPoliceIncident(1, violationReason);
        }
      }

      updatePoliceInteraction(dt, now);
      if (policeUnits.length > 0 || pendingUnits.length > 0) {
        updatePoliceUnits(dt, speedMph, now);
      } else if (policePhase !== 'idle') {
        policePhase = 'idle';
      } else if (!dispatch && sim.policeStatus !== 'Arrested') {
        sim.policeStatus = 'Clear';
        sim.policeHeat = 0;
        sim.wantedStars = 0;
        sim.offenseCount = 0;
        sim.evasionTimer = 0;
      }

      if (sim.waypoints.length > 0) {
        const wp0 = sim.waypoints[0];
        const dWp = Math.hypot(wp0.x - sim.x, wp0.z - sim.z);
        let shortcutIndex = -1;
        for (let k = 1; k < sim.waypoints.length; k++) {
          const dDownstream = Math.hypot(sim.waypoints[k].x - sim.x, sim.waypoints[k].z - sim.z);
          if (dDownstream < dWp - 12 && dDownstream < BLOCK_SIZE * 1.35) {
            shortcutIndex = k;
            break;
          }
        }
        if (shortcutIndex >= 1) {
          sim.waypoints.splice(0, shortcutIndex);
          rebuildGpsRoute(sim.x, sim.z, sim.heading, true);
        } else if (dWp < 13) {
          sim.waypoints.shift();
          if (sim.waypoints.length < 4) rebuildGpsRoute(sim.x, sim.z, sim.heading, true);
        } else if (sim.waypoints.length >= 2) {
          const w1 = sim.waypoints[1];
          const segX = w1.x - wp0.x;
          const segZ = w1.z - wp0.z;
          const toPlayerX = sim.x - wp0.x;
          const toPlayerZ = sim.z - wp0.z;
          const forwardDot =
            Math.sin(sim.heading) * (wp0.x - sim.x) + Math.cos(sim.heading) * (wp0.z - sim.z);
          const pastDist = Math.hypot(toPlayerX, toPlayerZ);
          const snapNodeX = Math.round((sim.x + BLOCK_SIZE / 2) / BLOCK_SIZE) * BLOCK_SIZE - BLOCK_SIZE / 2;
          const snapNodeZ = Math.round((sim.z + BLOCK_SIZE / 2) / BLOCK_SIZE) * BLOCK_SIZE - BLOCK_SIZE / 2;
          const onDifferentRoad =
            Math.abs(snapNodeX - wp0.x) > BLOCK_SIZE * 0.6 &&
            Math.abs(snapNodeZ - wp0.z) > BLOCK_SIZE * 0.6;
          if (onDifferentRoad || (forwardDot < -12 && pastDist > 15 && segX * toPlayerX + segZ * toPlayerZ <= 0)) {
            rebuildGpsRoute(sim.x, sim.z, sim.heading, true);
          }
        }
      }
    }

    const focusX = getFocusX();
    const focusZ = getFocusZ();
    const focusHeading = getFocusHeading();
    const activeSpeedMph = foot.active
      ? Math.abs(foot.speed) * 2.23694
      : Math.abs(sim.speed) * 2.23694;
    const nearCar = foot.active && Math.hypot(foot.x - sim.x, foot.z - sim.z) <= 5.5;

    audio.update({
      active: isPlaying,
      speedMph: activeSpeedMph,
      gas: input.gas || input.keyGas,
      braking: input.brake || input.keyBrake,
      turning: input.left || input.keyLeft || input.right || input.keyRight,
      outOfGas: sim.fuel <= 0.01,
      isRain: weather === 'rain',
      policeChasing:
        (policePhase === 'chasing' || policePhase === 'searching') && sim.policeStatus !== 'Arrested',
      policeDist: Math.hypot(focusX - sim.patrolX, focusZ - sim.patrolZ),
      onFoot: foot.active,
    });

    playerCar.position.set(sim.x, 0, sim.z);
    playerCar.rotation.y = sim.heading;

    const camDist = foot.active ? 5.6 : 9.2;
    const camHeight = foot.active ? 2.95 : 4.35;
    const camAlpha = 1 - Math.exp(-9 * dt);
    const targetCamX = focusX - Math.sin(focusHeading) * camDist;
    const targetCamZ = focusZ - Math.cos(focusHeading) * camDist;
    camera.position.x += (targetCamX - camera.position.x) * camAlpha;
    camera.position.y += (camHeight - camera.position.y) * camAlpha;
    camera.position.z += (targetCamZ - camera.position.z) * camAlpha;

    // Speed-reactive FOV for a livelier sense of momentum
    const targetFov = foot.active
      ? 52 + (input.keySprint && Math.abs(foot.speed) > 4.5 ? 4 : 0)
      : 48 + Math.min(11, (activeSpeedMph / 65) * 11);
    smoothFov += (targetFov - smoothFov) * Math.min(1, dt * 5.5);
    if (Math.abs(camera.fov - smoothFov) > 0.05) {
      camera.fov = smoothFov;
      camera.updateProjectionMatrix();
    }

    // Damped collision camera shake
    let shakeX = 0;
    let shakeY = 0;
    if (camShake > 0.004) {
      shakeX = (Math.random() - 0.5) * camShake;
      shakeY = (Math.random() - 0.5) * camShake * 0.7;
      camShake *= Math.exp(-10 * dt);
    } else {
      camShake = 0;
    }

    const lookOffsetSide = foot.active ? 0 : sim.steerAngle * Math.min(1.6, activeSpeedMph / 20);
    const sideX = Math.cos(focusHeading);
    const sideZ = -Math.sin(focusHeading);
    const lookAheadDist = foot.active ? 3.8 : 6.5;
    camera.lookAt(
      focusX + Math.sin(focusHeading) * lookAheadDist + sideX * lookOffsetSide + shakeX,
      (foot.active ? 1.2 : 1.35) + shakeY,
      focusZ + Math.cos(focusHeading) * lookAheadDist + sideZ * lookOffsetSide,
    );

    renderer.render(scene, camera);

    if (now - lastHudSync > 65) {
      lastHudSync = now;
      const distMiles = sim.distanceMeters / METERS_PER_MILE;
      const speedMph = Math.round(activeSpeedMph);
      let routeDistMeters = 0;
      if (sim.waypoints.length > 0) {
        routeDistMeters += Math.hypot(sim.waypoints[0].x - focusX, sim.waypoints[0].z - focusZ);
        for (let k = 1; k < sim.waypoints.length; k++) {
          routeDistMeters += Math.hypot(
            sim.waypoints[k].x - sim.waypoints[k - 1].x,
            sim.waypoints[k].z - sim.waypoints[k - 1].z,
          );
        }
      } else {
        routeDistMeters = Math.hypot(sim.goalX - focusX, sim.goalZ - focusZ);
      }
      const distToCity =
        sim.biome === 'city'
          ? 0
          : sim.routingToGas
            ? Math.max(0, (focusZ - (getCityBorderGz(Math.round(focusX / BLOCK_SIZE)) + 0.5) * BLOCK_SIZE) / METERS_PER_MILE)
            : routeDistMeters / METERS_PER_MILE;
      const progressPct =
        sim.biome === 'city'
          ? 100
          : Math.min(100, Math.max(2, Math.round((1 - distToCity / suburbTripTotalMiles) * 100)));

      let turnLabel = 'Go Straight';
      let distFt = 500;
      if (sim.waypoints.length >= 2) {
        const w0 = sim.waypoints[0];
        const w1 = sim.waypoints[1];
        const rawFt = Math.hypot(w0.x - focusX, w0.z - focusZ) * 3.28084;
        distFt = Math.max(50, Math.round(rawFt / 50) * 50);
        const v1x = w0.x - focusX;
        const v1z = w0.z - focusZ;
        const v2x = w1.x - w0.x;
        const v2z = w1.z - w0.z;
        const cross = v1x * v2z - v1z * v2x;
        if (cross < -150) turnLabel = 'Turn Left';
        else if (cross > 150) turnLabel = 'Turn Right';
        else turnLabel = 'Continue';
      } else if (sim.waypoints.length === 1) {
        const rawFt = Math.hypot(sim.waypoints[0].x - focusX, sim.waypoints[0].z - focusZ) * 3.28084;
        distFt = Math.max(0, Math.round(rawFt / 50) * 50);
        turnLabel = sim.routingToGas ? 'Arrive at Gas' : sim.biome === 'suburbs' ? `Enter ${CITY_NAME}` : 'Continue';
      }

      let nearbyEv: SuburbEventRecord | null = null;
      let nearbyEvDist = 6.2;
      if (foot.active) {
        for (let ei = 0; ei < suburbEvents.length; ei++) {
          const ev = suburbEvents[ei];
          if (ev.resolved || !ev.owner.parent) continue;
          let dEv = Math.hypot(ev.worldX - focusX, ev.worldZ - focusZ);
          if (ev.kind === 'lost_dog' && ev.pupWorldX !== undefined && ev.pupWorldZ !== undefined) {
            dEv = Math.min(dEv, Math.hypot(ev.pupWorldX - focusX, ev.pupWorldZ - focusZ));
          }
          if (dEv < nearbyEvDist) {
            nearbyEvDist = dEv;
            nearbyEv = ev;
          }
        }
      }

      let activeEv: SuburbEventRecord | null = null;
      if (foot.active) {
        for (let ei = 0; ei < suburbEvents.length; ei++) {
          const ev = suburbEvents[ei];
          if (ev.active && !ev.resolved && ev.owner.parent) {
            activeEv = ev;
            break;
          }
        }
      }
      const activeEventHint = activeEv
        ? activeEv.kind === 'cat_tree'
          ? `Press Space / E or click in green zone · ${activeEv.progress}/${activeEv.goal}`
          : activeEv.kind === 'dropped_groceries'
            ? `Walk over or click spilled groceries · ${activeEv.progress}/${activeEv.goal}`
            : activeEv.kind === 'lost_dog'
              ? 'Guide the puppy back into the green ring'
              : `Walk into or click fluttering mail · ${activeEv.progress}/${activeEv.goal}`
        : undefined;

      let interactPrompt: string | undefined;
      if (foot.active && !nearbyEv && !activeEv) {
        if (nozzleState === 'inserted') {
          interactPrompt = sim.fuel >= 99.5 ? 'Take gas pump out' : 'Stop pumping gas';
        } else if (nozzleState === 'carried') {
          const hole = fuelHoleWorld();
          if (Math.hypot(hole.x - foot.x, hole.z - foot.z) < 2.0) {
            interactPrompt = 'Put gas pump in tank';
          } else if (nozzleMarker && nozzleMarker.parent) {
            nozzleMarker.getWorldPosition(nozzleTmp);
            interactPrompt =
              Math.hypot(nozzleTmp.x - foot.x, nozzleTmp.z - foot.z) < 2.6
                ? 'Hang up gas pump'
                : 'Carry pump to your car fuel tank';
          } else {
            interactPrompt = 'Carry pump to your car fuel tank';
          }
        } else if (foot.ridingSwing) {
          interactPrompt = 'Stop swinging';
        } else if (foot.seated) {
          interactPrompt = 'Stand up';
        } else {
          const nearIt = findInteractable();
          if (nearIt) {
            if (nearIt.it.kind === 'basket_stack') {
              interactPrompt = hasBasket
                ? basketItems.length > 0
                  ? `Put back basket (${basketItems.length} unpaid)`
                  : 'Put back shopping basket'
                : 'Grab shopping basket';
            } else if (nearIt.it.kind === 'cashier') {
              if (checkoutStage === 'scanning') {
                const scanningTotal = checkoutScanned.length + basketItems.length;
                interactPrompt = `Cashier is scanning… (${checkoutScanned.length}/${scanningTotal})`;
              } else if (checkoutStage === 'pay') {
                interactPrompt = `Pay $${checkoutTotal()} at register`;
              } else {
                interactPrompt =
                  basketItems.length > 0
                    ? `Checkout basket (${basketItems.length} item${basketItems.length === 1 ? '' : 's'} · $${basketTotal()})`
                    : 'Grab food from shelves to buy';
              }
            } else if (nearIt.it.kind === 'mart_item' && nearIt.it.itemId) {
              const def = STORE_ITEMS[nearIt.it.itemId];
              interactPrompt = hasBasket
                ? `Add ${def.name} ($${def.price}) to basket [${basketItems.length}/10]`
                : `Grab a shopping basket first (${def.name} $${def.price})`;
            } else {
              interactPrompt = nearIt.it.label;
            }
          } else if (equippedSlot >= 0 && inventory[equippedSlot]) {
            const def = STORE_ITEMS[inventory[equippedSlot]!.id];
            interactPrompt = `${def.verb === 'drank' ? 'Drink' : 'Eat'} ${def.name} (+${def.hunger}% Hunger)`;
          }
        }
      }

      callbacks.onHudUpdate({
        distanceMiles: distMiles,
        speedMph,
        integrity: Math.round(sim.integrity),
        fuelPct: Math.round(sim.fuel),
        isOutOfGas: sim.fuel <= 0.01,
        isRefueling: sim.isRefueling,
        refuelCost: nozzleState === 'inserted' ? gasSessionCost : undefined,
        isBroken: sim.broken,
        gameOver,
        routingToGas: sim.routingToGas,
        gpsInstruction: foot.active ? 'On Foot' : sim.routingToGas ? `${turnLabel} (Gas)` : turnLabel,
        gpsDistanceFt: distFt,
        policeStatus: sim.policeStatus,
        wantedStars: sim.wantedStars,
        policeAlert: sim.policeAlert || undefined,
        biome: sim.biome,
        distToCityMiles: distToCity,
        biomeProgressPct: progressPct,
        playerX: focusX,
        playerZ: focusZ,
        playerHeading: focusHeading,
        waypoints: sim.waypoints.slice(0, 8),
        isOnFoot: foot.active,
        nearCar,
        money: Math.round(sim.money),
        hungerPct: Math.round(sim.hunger),
        nearbyEventPrompt: !activeEv && nearbyEv ? nearbyEv.prompt : undefined,
        interactPrompt,
        hotbar: inventory.map((s) => (s ? { name: itemName(s.id), count: 1 } : { name: '', count: 0 })),
        equippedSlot,
        worldSeed: getWorldSeed(),
        nearbyEventTitle: !activeEv && nearbyEv ? nearbyEv.title : undefined,
        nearbyEventReward: !activeEv && nearbyEv ? nearbyEv.reward : undefined,
        activeEventHint,
        eventToast: sim.eventToast || undefined,
      });
    }

    scheduleNext(tick);
  };

  scheduleNext(tick);

  const controller: RoadTripController = {
    input,
    setPlaying: (playing) => {
      isPlaying = playing;
    },
    setTopSpeedCap: (mph) => {
      topSpeedCap = mph;
    },
    setTimeOfDay: (tod) => {
      timeOfDay = tod;
    },
    setWeather: (w) => {
      weather = w;
    },
    setMuted: (muted) => {
      audio.setMuted(muted);
    },
    setHorn: (pressed) => {
      hornActive = pressed;
      audio.setHorn(pressed);
    },
    toggleOnFoot: () => {
      audio.unlock();
      if (gameOver) return false;
      if (nozzleState !== 'none') {
        if (nozzleState === 'inserted') finishGas(false);
        else hideGasNozzle();
      }
      if (!foot.active) {
        // Step out on driver's side (fall back to passenger side if blocked by a collider)
        sim.speed = 0;
        hornActive = false;
        audio.setHorn(false);
        const sideX = Math.cos(sim.heading);
        const sideZ = -Math.sin(sim.heading);
        let exitX = sim.x + sideX * 2.05;
        let exitZ = sim.z + sideZ * 2.05;
        const blocked = (px: number, pz: number) => {
          const egx = Math.round(px / BLOCK_SIZE);
          const egz = Math.round(pz / BLOCK_SIZE);
          for (const rec of chunks.values()) {
            if (Math.abs(rec.gx - egx) > 1 || Math.abs(rec.gz - egz) > 1) continue;
            for (const c of rec.colliders) {
              if (px + 0.5 > c.minX && px - 0.5 < c.maxX && pz + 0.5 > c.minZ && pz - 0.5 < c.maxZ) {
                return true;
              }
            }
          }
          return false;
        };
        if (blocked(exitX, exitZ)) {
          const altX = sim.x - sideX * 2.05;
          const altZ = sim.z - sideZ * 2.05;
          if (!blocked(altX, altZ)) {
            exitX = altX;
            exitZ = altZ;
          }
        }
        foot.active = true;
        leaveFootSpot();
        foot.x = exitX;
        foot.z = exitZ;
        foot.heading = sim.heading;
        foot.speed = 0;
        playerAvatar.group.position.set(foot.x, isValidSidewalkPoint(foot.x, foot.z) ? 0.12 : 0.04, foot.z);
        playerAvatar.group.rotation.y = foot.heading;
        playerAvatar.group.visible = true;
        audio.playDoorToggle();
        return true;
      }
      if (Math.hypot(foot.x - sim.x, foot.z - sim.z) <= 5.5) {
        if (hasBasket || basketItems.length > 0 || checkoutStage !== 'idle') {
          const hadUnpaid = basketItems.length + checkoutScanned.length;
          if (checkoutStage !== 'idle') abortCheckout(false);
          clearBasket();
          if (hadUnpaid > 0) {
            sim.eventToast = `Left ${hadUnpaid} unpaid item${hadUnpaid === 1 ? '' : 's'} at Quick Mart.`;
            sim.eventToastTimer = 2.6;
          }
        }
        foot.active = false;
        foot.speed = 0;
        leaveFootSpot();
        playerAvatar.group.visible = false;
        audio.playDoorToggle();
        return true;
      }
      return false;
    },
    jump: () => {
      if (!foot.active || playerCuffed || foot.ridingSwing || foot.seated) return false;
      if (foot.onGround) {
        foot.vy = 7.4;
        foot.onGround = false;
      }
      return true;
    },
    selectSlot: (slot) => {
      if (slot < 0 || slot > 9) return;
      // Pressing the equipped slot again uses the item (drinks the lemonade)
      if (equippedSlot === slot && inventory[slot]) {
        audio.unlock();
        useEquippedItem();
        return;
      }
      equippedSlot = inventory[slot] ? slot : -1;
    },
    useEquipped: () => {
      if (!useEquippedItem()) return false;
      audio.unlock();
      return true;
    },
    interactNearbyEvent: () => {
      if (!foot.active) return false;
      // 0. Sitting or swinging: pressing E gets the player back up / off
      if (foot.ridingSwing) {
        const sw = foot.ridingSwing;
        sw.pivot.getWorldPosition(interactVec);
        const ang = sw.pivot.rotation.x;
        const seatX = interactVec.x;
        const seatZ = interactVec.z - 1.93 * Math.sin(ang);
        leaveFootSpot();
        foot.x = seatX;
        foot.z = seatZ + 1.5;
        const offSolid = resolveSolid(foot.x, foot.z, 0.48);
        if (offSolid.hit) {
          foot.x = offSolid.x;
          foot.z = offSolid.z;
        }
        foot.heading = 0;
        foot.speed = 0;
        return true;
      }
      if (foot.seated) {
        const st = foot.seated;
        leaveFootSpot();
        foot.x = st.x + Math.sin(st.rotY) * 1.0;
        foot.z = st.z + Math.cos(st.rotY) * 1.0;
        const offSolid = resolveSolid(foot.x, foot.z, 0.48);
        if (offSolid.hit) {
          foot.x = offSolid.x;
          foot.z = offSolid.z;
        }
        foot.speed = 0;
        return true;
      }
      // Gas pump nozzle: stop pumping, put it in the car tank, or hang it back up
      if (nozzleState === 'inserted') {
        finishGas(sim.fuel >= 99.5);
        return true;
      }
      if (nozzleState === 'carried') {
        audio.unlock();
        if (!nozzleMarker || !nozzleMarker.parent) {
          hideGasNozzle();
          return true;
        }
        const hole = fuelHoleWorld();
        if (Math.hypot(hole.x - foot.x, hole.z - foot.z) < 2.0) {
          nozzleState = 'inserted';
          gasSessionCost = 0;
          gasFullNotified = false;
          gasNozzleHeld.visible = false;
          gasHose.visible = true;
          sim.eventToast = 'Pump in tank — filling up…';
          sim.eventToastTimer = 2.4;
          return true;
        }
        nozzleMarker.getWorldPosition(nozzleTmp);
        if (Math.hypot(nozzleTmp.x - foot.x, nozzleTmp.z - foot.z) < 2.6) {
          hideGasNozzle();
          sim.eventToast = 'Gas pump hung back up.';
          sim.eventToastTimer = 2.2;
          return true;
        }
        sim.eventToast = 'Walk the pump to your car fuel tank.';
        sim.eventToastTimer = 2.2;
        return true;
      }

      // 1. If a cat rescue is already active, pressing E / Space attempts a coax tap!
      const activeCat = suburbEvents.find(
        (ev) => ev.active && !ev.resolved && ev.owner.parent && ev.kind === 'cat_tree',
      );
      if (activeCat) return tryCatCoax(activeCat);

      // 2. Otherwise start the nearest unresolved neighbor event (near owner OR lost pup)
      let best: SuburbEventRecord | null = null;
      let bestDist = 6.5;
      for (let ei = 0; ei < suburbEvents.length; ei++) {
        const ev = suburbEvents[ei];
        if (ev.resolved || ev.active || !ev.owner.parent) continue;
        let dEv = Math.hypot(ev.worldX - foot.x, ev.worldZ - foot.z);
        if (ev.kind === 'lost_dog' && ev.pupWorldX !== undefined && ev.pupWorldZ !== undefined) {
          dEv = Math.min(dEv, Math.hypot(ev.pupWorldX - foot.x, ev.pupWorldZ - foot.z));
        }
        if (dEv < bestDist) {
          bestDist = dEv;
          best = ev;
        }
      }
      if (!best) {
        // 3. Plain world interactions: swings, benches, lemonade stand, little library
        const near = findInteractable();
        if (!near) return useEquippedItem();
        audio.unlock();
        if (near.it.kind === 'swing' && near.it.swing) {
          foot.ridingSwing = near.it.swing;
          foot.speed = 0;
          foot.y = 0;
          foot.vy = 0;
          foot.onGround = true;
          return true;
        }
        if (near.it.kind === 'bench') {
          near.it.marker.getWorldPosition(interactVec);
          near.it.marker.updateWorldMatrix(true, false);
          const rotY = worldYawOf(near.it.marker);
          foot.seated = { x: interactVec.x, y: interactVec.y, z: interactVec.z, rotY };
          foot.speed = 0;
          return true;
        }
        if (near.it.kind === 'stand') {
          if (sim.money < 2) {
            sim.eventToast = 'Lemonade costs $2. You need more money.';
            sim.eventToastTimer = 2.8;
            return true;
          }
          const emptySlot = inventory.findIndex((s) => s === null);
          if (emptySlot === -1) {
            sim.eventToast = 'Your hotbar is full.';
            sim.eventToastTimer = 2.8;
            return true;
          }
          sim.money -= 2;
          inventory[emptySlot] = { id: 'lemonade' };
          const keyLabel = emptySlot === 9 ? '0' : String(emptySlot + 1);
          sim.eventToast = `Bought lemonade · hotbar slot ${keyLabel}`;
          sim.eventToastTimer = 2.8;
          return true;
        }
        if (near.it.kind === 'library') {
          sim.eventToast = 'You read a little story from the free library.';
          sim.eventToastTimer = 2.8;
          return true;
        }
        if (near.it.kind === 'basket_stack') {
          if (hasBasket) {
            const count = basketItems.length;
            clearBasket();
            sim.eventToast =
              count > 0
                ? `Put the basket and ${count} unpaid item${count === 1 ? '' : 's'} back.`
                : 'Returned your shopping basket.';
          } else {
            hasBasket = true;
            syncBasketVisuals();
            sim.eventToast = 'Grabbed a shopping basket! Fill it up and pay at the cashier.';
          }
          audio.playDoorToggle();
          sim.eventToastTimer = 2.8;
          return true;
        }
        if (near.it.kind === 'mart_item' && near.it.itemId) {
          if (!hasBasket) {
            sim.eventToast = 'Grab a shopping basket first! The basket stack is by the front wall near the entrance.';
            sim.eventToastTimer = 2.8;
            return true;
          }
          const def = STORE_ITEMS[near.it.itemId];
          if (basketItems.length >= 10) {
            sim.eventToast = 'Your basket is full (10/10)! Bring it to the cashier to pay.';
            sim.eventToastTimer = 2.8;
            return true;
          }
          basketItems.push(near.it.itemId);
          syncBasketVisuals();
          audio.playDoorToggle();
          sim.eventToast = `Added ${def.name} to basket [${basketItems.length}/10 · $${basketTotal()}]`;
          sim.eventToastTimer = 2.6;
          return true;
        }
        if (near.it.kind === 'cashier') {
          if (checkoutStage === 'scanning') {
            sim.eventToast = 'Cashier: "One moment — still scanning your items!"';
            sim.eventToastTimer = 2.2;
            return true;
          }
          if (checkoutStage === 'pay') {
            payCheckout();
            return true;
          }
          if (basketItems.length === 0) {
            sim.eventToast = 'Cashier: "Grab any snacks or drinks you want and bring them here!"';
            sim.eventToastTimer = 3.0;
            return true;
          }
          startCheckout(near.it.marker);
          return true;
        }
        if (near.it.kind === 'pump') {
          nozzleMarker = near.it.marker;
          nozzleMarker.getWorldPosition(nozzleTmp);
          nozzleOrigin.set(nozzleTmp.x, nozzleTmp.y + 0.85, nozzleTmp.z);
          nozzleState = 'carried';
          gasSessionCost = 0;
          gasNozzleHeld.visible = true;
          sim.eventToast = 'Gas pump grabbed — carry it to your car fuel tank.';
          sim.eventToastTimer = 2.8;
          return true;
        }
        return false;
      }
      audio.unlock();
      best.active = true;
      if (best.beacon) best.beacon.visible = false;
      if (best.kind === 'cat_tree' && best.coaxBar) {
        best.coaxBar.group.visible = true;
      }
      if (best.kind === 'lost_dog' && best.homeRing) {
        best.homeRing.visible = true;
      }
      return true;
    },
    hasActiveCatEvent: () =>
      foot.active &&
      suburbEvents.some((ev) => ev.active && !ev.resolved && ev.owner.parent && ev.kind === 'cat_tree'),
    resetToBiome: (biome) => {
      setWorldSeed(pickWorldSeed());
      applyCheckpointReset(biome);
      syncChunks();
    },
    routeToGas: () => {
      const station = findNearestCityGasStation(sim.x, sim.z, sim.biome, sim.distanceMeters);
      sim.routingToGas = true;
      sim.gasTargetX = station.x;
      sim.gasTargetZ = station.z;
      rebuildGpsRoute(sim.x, sim.z, sim.heading, true);
    },
    dispose: () => {
      disposed = true;
      window.removeEventListener('pointerdown', unlockAudio);
      window.removeEventListener('keydown', unlockAudio);
      canvas.removeEventListener('pointerdown', handleCanvasPointerDown);
      audio.dispose();
      cancelAnimationFrame(frameId);
      clearTimeout(timerId);
      deferredBuilds.length = 0;
      ro.disconnect();
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      canvas.removeEventListener('webglcontextrestored', handleContextRestored);
      for (const rec of chunks.values()) {
        scene.remove(rec.group);
        disposeChunkGroup(rec.group, sharedGeos, sharedMats);
      }
      chunks.clear();
      while (pendingChunkDisposals.length > 0) {
        const oldGroup = pendingChunkDisposals.shift();
        if (oldGroup) disposeChunkGroup(oldGroup, sharedGeos, sharedMats);
      }
      puffGeo.dispose();
      rainGeo.dispose();
      rainMat.dispose();
      moteGeo.dispose();
      moteMat.dispose();
      pGeo.dispose();
      pMat.dispose();
      planeFuselageMat.dispose();
      planeTrailMat.dispose();
      wingRedMat.dispose();
      wingGreenMat.dispose();
      skyPlanes.forEach((pl) => pl.strobeMat.dispose());
      footRingGeo.dispose();
      footRingMat.dispose();
      envTarget.dispose();
      assets.dispose();
      renderer.dispose();
    },
  };
  return controller;
}
