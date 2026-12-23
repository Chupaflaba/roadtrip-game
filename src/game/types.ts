import type * as THREE from 'three';

export const CITY_NAME = 'Cedar Hollow';

export type Biome = 'suburbs' | 'city';
export type TimeOfDay = 'day' | 'sunset' | 'night';
export type Weather = 'clear' | 'rain' | 'fog';
export type PoliceStatus = 'Clear' | 'Warning' | 'Pursuit' | 'Arrested';
export type VehicleKind =
  | 'sedan'
  | 'pickup'
  | 'van'
  | 'box_truck'
  | 'motorcycle'
  | 'mail_truck'
  | 'ice_cream'
  | 'bicycle';

export interface Waypoint {
  x: number;
  z: number;
}

export interface HudState {
  distanceMiles: number;
  speedMph: number;
  integrity: number;
  fuelPct: number;
  isOutOfGas: boolean;
  isRefueling: boolean;
  refuelCost?: number;
  isBroken: boolean;
  gameOver: boolean;
  routingToGas: boolean;
  gpsInstruction: string;
  gpsDistanceFt: number;
  policeStatus: PoliceStatus;
  wantedStars: number;
  policeAlert?: string;
  biome: Biome;
  distToCityMiles: number;
  biomeProgressPct: number;
  playerX: number;
  playerZ: number;
  playerHeading: number;
  waypoints: Waypoint[];
  isOnFoot: boolean;
  nearCar: boolean;
  money: number;
  hungerPct: number;
  nearbyEventPrompt?: string;
  interactPrompt?: string;
  hotbar: { name: string; count: number }[];
  equippedSlot: number;
  worldSeed: number;
  nearbyEventTitle?: string;
  nearbyEventReward?: number;
  activeEventHint?: string;
  eventToast?: string;
}

export interface InputState {
  gas: boolean;
  brake: boolean;
  left: boolean;
  right: boolean;
  keyGas: boolean;
  keyBrake: boolean;
  keyLeft: boolean;
  keyRight: boolean;
  keySprint?: boolean;
}

export interface ColliderBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  // Height of the box top. The player can jump on top of it. Missing = too tall to stand on.
  top?: number;
  // Small street props: walkers pass through them so they never get stuck
  walkThru?: boolean;
}

export interface ChunkRecord {
  key: string;
  gx: number;
  gz: number;
  biome: Biome;
  group: THREE.Group;
  colliders: ColliderBox[];
}

export interface TrafficSignalRecord {
  /** Grid node (intersection) this signal belongs to; each crossing gets its own phase offset. */
  nodeGx: number;
  nodeGz: number;
  nsRed: THREE.Mesh | null;
  nsAmber: THREE.Mesh | null;
  nsGreen: THREE.Mesh | null;
  ewRed: THREE.Mesh | null;
  ewAmber: THREE.Mesh | null;
  ewGreen: THREE.Mesh | null;
  pedNsWalk?: THREE.Mesh | null;
  pedNsStop?: THREE.Mesh | null;
  pedEwWalk?: THREE.Mesh | null;
  pedEwStop?: THREE.Mesh | null;
}

export interface SwayingTree {
  crown: THREE.Group;
  baseX: number;
  baseZ: number;
  phase: number;
}

export type NpcIdleKind = 'sit' | 'wait' | 'chat' | 'phone' | 'wave' | 'pace' | 'cashier' | 'pump';

export interface SeatedBenchNpc {
  mesh: THREE.Group;
  head: THREE.Group;
  rightArm: THREE.Group;
  leftArm?: THREE.Group;
  leftLeg?: THREE.Group;
  rightLeg?: THREE.Group;
  offsetX: number;
  offsetZ: number;
  baseY?: number;
  rotY: number;
  phase: number;
  idleKind?: NpcIdleKind;
}

export interface SwingingSeat {
  pivot: THREE.Group;
  phase: number;
  amp: number;
  speed: number;
}

export type ItemId =
  | 'lemonade'
  | 'coffee'
  | 'slushie_red'
  | 'slushie_blue'
  | 'hotdog'
  | 'pizza'
  | 'burrito'
  | 'water'
  | 'soda'
  | 'energy'
  | 'choc_milk'
  | 'iced_tea'
  | 'chips'
  | 'pretzels'
  | 'candy'
  | 'trail_mix'
  | 'jerky'
  | 'donuts'
  | 'ice_cream';

export interface StoreItemDef {
  id: ItemId;
  name: string;
  price: number;
  hunger: number;
  verb: 'ate' | 'drank';
  shape: 'cup' | 'bottle' | 'can' | 'carton' | 'bag' | 'box' | 'roll' | 'wedge';
  color: number;
  accent?: number;
}

export const STORE_ITEMS: Record<ItemId, StoreItemDef> = {
  lemonade: { id: 'lemonade', name: 'Lemonade', price: 2, hunger: 6, verb: 'drank', shape: 'cup', color: 0xfde047, accent: 0xffffff },
  coffee: { id: 'coffee', name: 'Hot Coffee', price: 2, hunger: 8, verb: 'drank', shape: 'cup', color: 0x92400e, accent: 0xfef3c7 },
  slushie_red: { id: 'slushie_red', name: 'Cherry Slushie', price: 2, hunger: 7, verb: 'drank', shape: 'cup', color: 0xef4444, accent: 0xffffff },
  slushie_blue: { id: 'slushie_blue', name: 'Blue Slushie', price: 2, hunger: 7, verb: 'drank', shape: 'cup', color: 0x0ea5e9, accent: 0xffffff },
  hotdog: { id: 'hotdog', name: 'Hot Dog', price: 3, hunger: 18, verb: 'ate', shape: 'roll', color: 0xf59e0b, accent: 0xb91c1c },
  pizza: { id: 'pizza', name: 'Pizza Slice', price: 4, hunger: 22, verb: 'ate', shape: 'wedge', color: 0xfacc15, accent: 0xef4444 },
  burrito: { id: 'burrito', name: 'Breakfast Burrito', price: 4, hunger: 25, verb: 'ate', shape: 'roll', color: 0xe5e7eb, accent: 0xf97316 },
  water: { id: 'water', name: 'Bottled Water', price: 1, hunger: 5, verb: 'drank', shape: 'bottle', color: 0x38bdf8, accent: 0xe0f2fe },
  soda: { id: 'soda', name: 'Soda Can', price: 2, hunger: 7, verb: 'drank', shape: 'can', color: 0xdc2626, accent: 0xfef2f2 },
  energy: { id: 'energy', name: 'Energy Drink', price: 3, hunger: 10, verb: 'drank', shape: 'can', color: 0x22c55e, accent: 0x0f172a },
  choc_milk: { id: 'choc_milk', name: 'Chocolate Milk', price: 3, hunger: 14, verb: 'drank', shape: 'carton', color: 0x78350f, accent: 0xfde68a },
  iced_tea: { id: 'iced_tea', name: 'Iced Tea', price: 2, hunger: 8, verb: 'drank', shape: 'bottle', color: 0xd97706, accent: 0xfef3c7 },
  chips: { id: 'chips', name: 'Potato Chips', price: 2, hunger: 11, verb: 'ate', shape: 'bag', color: 0xfacc15, accent: 0xea580c },
  pretzels: { id: 'pretzels', name: 'Pretzels', price: 2, hunger: 10, verb: 'ate', shape: 'bag', color: 0x2563eb, accent: 0xfef08a },
  candy: { id: 'candy', name: 'Candy Bar', price: 2, hunger: 9, verb: 'ate', shape: 'box', color: 0x7c2d12, accent: 0xfacc15 },
  trail_mix: { id: 'trail_mix', name: 'Trail Mix', price: 3, hunger: 15, verb: 'ate', shape: 'bag', color: 0x16a34a, accent: 0xfef08a },
  jerky: { id: 'jerky', name: 'Beef Jerky', price: 4, hunger: 20, verb: 'ate', shape: 'bag', color: 0x991b1b, accent: 0xfca5a5 },
  donuts: { id: 'donuts', name: 'Glazed Donuts', price: 3, hunger: 16, verb: 'ate', shape: 'box', color: 0xf472b6, accent: 0xfff7ed },
  ice_cream: { id: 'ice_cream', name: 'Ice Cream Bar', price: 3, hunger: 13, verb: 'ate', shape: 'box', color: 0x60a5fa, accent: 0xfefce8 },
};

export interface WorldInteractable {
  kind: 'swing' | 'bench' | 'stand' | 'library' | 'pump' | 'basket_stack' | 'mart_item' | 'cashier';
  marker: THREE.Object3D;
  swing?: SwingingSeat;
  itemId?: ItemId;
  label: string;
}

export interface LawnSprinkler {
  head: THREE.Group;
  jetGroup: THREE.Group;
  phase: number;
  speed: number;
}

export interface PorchFlag {
  cloth: THREE.Object3D;
  baseRotY: number;
  phase: number;
  isBasket?: boolean;
}

export interface ChimneySource {
  owner: THREE.Object3D;
  x: number;
  y: number;
  z: number;
  phase: number;
}

export interface CityPigeon {
  group: THREE.Group;
  baseX: number;
  baseY: number;
  baseZ: number;
  phase: number;
  flying: boolean;
  flyT: number;
  dirX: number;
  dirZ: number;
}

export interface Butterfly {
  group: THREE.Group;
  leftWing: THREE.Mesh;
  rightWing: THREE.Mesh;
  baseX: number;
  baseY: number;
  baseZ: number;
  phase: number;
  speed: number;
}

export interface SpeedBumpRecord {
  owner: THREE.Object3D;
  x: number;
  z: number;
  acrossZ: boolean;
  halfWidth: number;
  halfDepth: number;
}

export type HomeResidentActivity =
  | 'mailbox'
  | 'water_flowers'
  | 'sweep_drive'
  | 'porch_wave'
  | 'backyard_grill';

export interface HomeResident {
  owner: THREE.Object3D;
  mesh: THREE.Group;
  head: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  activity: HomeResidentActivity;
  homeWorldX: number;
  homeWorldZ: number;
  baseRotY: number;
  phase: number;
  // Local coordinates strictly inside their own houseGroup
  startX: number;
  startY: number;
  startZ: number;
  targetX: number;
  targetY: number;
  targetZ: number;
  faceX: number;
  faceZ: number;
  prop?: THREE.Object3D;
  waterTimer?: number;
}

export type SuburbEventKind = 'cat_tree' | 'dropped_groceries' | 'lost_dog' | 'blown_mail';

export interface SuburbEventRecord {
  id: string;
  owner: THREE.Object3D;
  kind: SuburbEventKind;
  title: string;
  prompt: string;
  doneMessage: string;
  reward: number;
  worldX: number;
  worldZ: number;
  resolved: boolean;
  resolveAnim: number;
  resident: THREE.Group;
  head: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  baseRotY: number;
  phase: number;
  subject: THREE.Object3D;
  subjectStartX: number;
  subjectStartY: number;
  subjectStartZ: number;
  subjectEndX: number;
  subjectEndY: number;
  subjectEndZ: number;
  beacon?: THREE.Group;
  active: boolean;
  progress: number;
  goal: number;
  pickupItems?: {
    mesh: THREE.Object3D;
    collected: boolean;
    baseX: number;
    baseY: number;
    baseZ: number;
    phase: number;
    worldX: number;
    worldZ: number;
  }[];
  coaxBar?: {
    group: THREE.Group;
    cursor: THREE.Mesh;
    zone: THREE.Mesh;
    pos: number;
    dir: number;
    zoneCenter: number;
    zoneHalf: number;
  };
  homeRing?: THREE.Mesh;
  pupWorldX?: number;
  pupWorldZ?: number;
  houseWorldX: number;
  houseWorldZ: number;
  houseCos: number;
  houseSin: number;
}

export interface TrafficVehicle {
  mesh: THREE.Group;
  kind: VehicleKind;
  axis: 'x' | 'z';
  dir: 1 | -1;
  laneCoord: number;
  pos: number;
  speed: number;
  baseSpeed: number;
  length: number;
  width: number;
  honkCooldown?: number;
  chimeCooldown?: number;
}

export interface Pedestrian {
  mesh: THREE.Group;
  head: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  x: number;
  z: number;
  dirX: number;
  dirZ: number;
  speed: number;
  phase: number;
  turnCooldown: number;
  companionType: 'dog' | 'stroller' | 'none';
  isJogger?: boolean;
  isChild?: boolean;
  barkCooldown?: number;
  dogGroup?: THREE.Group;
  dogTail?: THREE.Mesh;
  dogLegs?: THREE.Mesh[];
  leash?: THREE.Mesh;
  strollerGroup?: THREE.Group;
  reactMode: 'none' | 'wave' | 'jumpBack' | 'callPolice';
  reactTimer: number;
  reactCooldown: number;
  reactSideOffset: number;
  /** Sideways detour around props on the sidewalk: -1 left, 1 right */
  avoidSide?: number;
  crossing?: {
    targetX: number;
    targetZ: number;
    axis: 'ns' | 'ew';
    nodeX: number;
    nodeZ: number;
  } | null;
  waitingAtCrosswalk?: {
    axis: 'ns' | 'ew';
    targetX: number;
    targetZ: number;
    nodeX: number;
    nodeZ: number;
    dirX: number;
    dirZ: number;
    waitTime: number;
  } | null;
  avoidTimer?: number;
  /** Set while knocked down or dead */
  down?: import('./ragdoll').RagdollState;
}

export interface FlyingBird {
  mesh: THREE.Group;
  leftWing: THREE.Mesh;
  rightWing: THREE.Mesh;
  centerX: number;
  centerZ: number;
  radius: number;
  altitude: number;
  angle: number;
  angularSpeed: number;
  flapPhase: number;
  flapSpeed: number;
}

export interface PerchSpot {
  owner: THREE.Object3D;
  x: number;
  y: number;
  z: number;
  rotY: number;
}

export interface PerchedBird {
  mesh: THREE.Group;
  head: THREE.Mesh;
  leftWing: THREE.Mesh;
  rightWing: THREE.Mesh;
  x: number;
  y: number;
  z: number;
  perchY: number;
  baseRotY: number;
  phase: number;
  assignedSpot: PerchSpot | null;
  mode: 'perched' | 'flying';
  startX: number;
  startY: number;
  startZ: number;
  targetX: number;
  targetY: number;
  targetZ: number;
  flyT: number;
  flyDuration: number;
  cooldown: number;
}

export interface CloudCluster {
  mesh: THREE.Group;
  offsetX: number;
  offsetZ: number;
  altitude: number;
  driftSpeed: number;
}

export interface CellRoadMask {
  hasWestEdge: boolean;
  hasNorthEdge: boolean;
  nodeN: boolean;
  nodeS: boolean;
  nodeW: boolean;
  nodeE: boolean;
  armCount: number;
  hasStopSigns: boolean;
}

export interface GameCallbacks {
  onHudUpdate: (state: HudState) => void;
  onContextLost?: () => void;
  onContextRestored?: () => void;
}
