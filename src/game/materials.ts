import * as THREE from 'three';
import { createSignTextures } from './textures';

export const WHEEL_OFFSETS: readonly [number, number, number][] = [
  [-1.02, 0.38, 1.32],
  [1.02, 0.38, 1.32],
  [-1.02, 0.38, -1.32],
  [1.02, 0.38, -1.32],
];

export const SHIRT_COLORS = [16347926, 2450411, 1483594, 9647082, 14753096, 889992, 15381256, 165063];
export const PANTS_COLORS = [1976635, 3359061, 1981066, 4674921, 4144966];
export const SKIN_TONES = [
  0xf6d5be, // fair peach
  0xf1d4a7, // East Asian warm ivory
  0x4a2a19, // Black deep espresso
  0xd4a373, // Hispanic olive tan
  0x8d5524, // South Asian warm bronze
  0xedd0b3, // light warm
  0x6b3e26, // Black rich brown
  0xe3be90, // East Asian golden beige
  0xc48f60, // Hispanic caramel tan
  0xa9714b, // South Asian / medium brown
];
export const HAIR_COLORS = [
  0x141214, // jet black
  0x261a14, // espresso
  0x3b2619, // dark chestnut
  0x5d3d28, // warm brown
  0x7c4829, // auburn
  0xc89b54, // golden blonde
  0x7a7f86, // soft grey
];
export const TRAFFIC_COLORS = [3900150, 16096779, 1096065, 14870768, 6514417, 15485081, 14251782, 959977];
export const BIKE_COLORS = [14427686, 2450411, 1483594, 16096779, 9647082];
export const HELMET_COLORS = [16317180, 1120295, 15680580, 16436245, 3718648];

export interface SharedAssets {
  maxAnisotropy: number;
  // Shared Geometries
  boxGeo: THREE.BoxGeometry;
  cylGeo: THREE.CylinderGeometry;
  coneGeo: THREE.ConeGeometry;
  sphereGeo: THREE.SphereGeometry;
  octagonGeo: THREE.CylinderGeometry;
  wheelGeo: THREE.CylinderGeometry;
  // Shared Materials
  matAsphalt: THREE.MeshStandardMaterial;
  matSidewalk: THREE.MeshStandardMaterial;
  matCurb: THREE.MeshStandardMaterial;
  matGrass: THREE.MeshStandardMaterial;
  matCityPlaza: THREE.MeshStandardMaterial;
  matYellowLine: THREE.MeshStandardMaterial;
  matWhiteLine: THREE.MeshStandardMaterial;
  matWallWhite: THREE.MeshStandardMaterial;
  matWood: THREE.MeshStandardMaterial;
  matFoliage1: THREE.MeshStandardMaterial;
  matFoliage2: THREE.MeshStandardMaterial;
  matBrickRed: THREE.MeshStandardMaterial;
  matBrickBrown: THREE.MeshStandardMaterial;
  matStone: THREE.MeshStandardMaterial;
  matSlateRoof: THREE.MeshStandardMaterial;
  matGlassLit: THREE.MeshStandardMaterial;
  matNeonPink: THREE.MeshStandardMaterial;
  matNeonCyan: THREE.MeshStandardMaterial;
  matNeonGold: THREE.MeshStandardMaterial;
  matHydrant: THREE.MeshStandardMaterial;
  matPole: THREE.MeshStandardMaterial;
  matLampBulb: THREE.MeshStandardMaterial;
  matPorchLight: THREE.MeshStandardMaterial;
  matShopWindowGlow: THREE.MeshStandardMaterial;
  matWater: THREE.MeshStandardMaterial;
  matDriveway: THREE.MeshStandardMaterial;
  matSoil: THREE.MeshStandardMaterial;
  matMulch: THREE.MeshStandardMaterial;
  matLeafDark: THREE.MeshStandardMaterial;
  matLeafAutumn: THREE.MeshStandardMaterial;
  matRoofBrown: THREE.MeshStandardMaterial;
  matRoofTerracotta: THREE.MeshStandardMaterial;
  matStopFace: THREE.MeshStandardMaterial;
  matSignBack: THREE.MeshStandardMaterial;
  matSpeedLimit: THREE.MeshStandardMaterial;
  matPedCross: THREE.MeshStandardMaterial;
  matSignalRedOn: THREE.MeshStandardMaterial;
  matSignalRedOff: THREE.MeshStandardMaterial;
  matSignalGreenOn: THREE.MeshStandardMaterial;
  matSignalGreenOff: THREE.MeshStandardMaterial;
  matSignalAmberOn: THREE.MeshStandardMaterial;
  matSignalAmberOff: THREE.MeshStandardMaterial;
  matPedWalkOn: THREE.MeshStandardMaterial;
  matPedDontWalkOn: THREE.MeshStandardMaterial;
  matPedOff: THREE.MeshStandardMaterial;
  carBodyMat: THREE.MeshStandardMaterial;
  carCabinMat: THREE.MeshStandardMaterial;
  carTrimMat: THREE.MeshStandardMaterial;
  wheelMat: THREE.MeshStandardMaterial;
  tailLightMat: THREE.MeshStandardMaterial;
  headLightMat: THREE.MeshStandardMaterial;
  polBlack: THREE.MeshStandardMaterial;
  polWhite: THREE.MeshStandardMaterial;
  sirenRedMat: THREE.MeshStandardMaterial;
  sirenBlueMat: THREE.MeshStandardMaterial;
  cloudMat: THREE.MeshStandardMaterial;
  birdBeakMat: THREE.MeshStandardMaterial;
  matLampPool: THREE.MeshBasicMaterial;
  matHeadlightBeam: THREE.MeshBasicMaterial;
  matStringLight: THREE.MeshStandardMaterial;
  matSprinklerWater: THREE.MeshBasicMaterial;
  matSolarPanel: THREE.MeshStandardMaterial;
  matBatchMatte: THREE.MeshStandardMaterial;
  particleTex: THREE.CanvasTexture;
  dispose: () => void;
}

export function createSharedAssets(maxAnisotropy: number): SharedAssets {
  const signs = createSignTextures(maxAnisotropy);

  const octagonGeo = new THREE.CylinderGeometry(0.56, 0.56, 0.08, 8);
  octagonGeo.rotateX(Math.PI / 2);
  octagonGeo.rotateZ(Math.PI / 8);

  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  const cylGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 10);
  const coneGeo = new THREE.ConeGeometry(0.5, 1, 8);
  const sphereGeo = new THREE.SphereGeometry(0.5, 10, 8);

  const wheelGeo = new THREE.CylinderGeometry(0.38, 0.38, 0.28, 12);
  wheelGeo.rotateZ(Math.PI / 2);

  const matAsphalt = new THREE.MeshStandardMaterial({ color: 0x32373e, roughness: 0.92, metalness: 0 });
  const matSidewalk = new THREE.MeshStandardMaterial({ color: 0x9c9f9b, roughness: 0.93, metalness: 0 });
  const matCurb = new THREE.MeshStandardMaterial({ color: 0x454b54, roughness: 0.9, metalness: 0 });
  const matGrass = new THREE.MeshStandardMaterial({ color: 6069831, roughness: 0.95, metalness: 0 });
  const matCityPlaza = new THREE.MeshStandardMaterial({ color: 0x525862, roughness: 0.94, metalness: 0 });
  const matYellowLine = new THREE.MeshStandardMaterial({
    color: 16436245,
    roughness: 0.85,
    metalness: 0,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const matWhiteLine = new THREE.MeshStandardMaterial({
    color: 16317180,
    roughness: 0.85,
    metalness: 0,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const matWallWhite = new THREE.MeshStandardMaterial({
    color: 0xe6eaef,
    roughness: 0.88,
    metalness: 0,
  });
  const matWood = new THREE.MeshStandardMaterial({ color: 8147762, roughness: 0.92 });
  const matFoliage1 = new THREE.MeshStandardMaterial({ color: 3897907, roughness: 0.9 });
  const matFoliage2 = new THREE.MeshStandardMaterial({ color: 5149759, roughness: 0.9 });
  const matBrickRed = new THREE.MeshStandardMaterial({ color: 10371896, roughness: 0.9 });
  const matBrickBrown = new THREE.MeshStandardMaterial({ color: 8014650, roughness: 0.9 });
  const matStone = new THREE.MeshStandardMaterial({ color: 0xb3bac4, roughness: 0.9 });
  const matSlateRoof = new THREE.MeshStandardMaterial({ color: 4674921, roughness: 0.88 });
  const matGlassLit = new THREE.MeshStandardMaterial({ color: 12248829, emissive: 0, roughness: 0.4 });
  const matNeonPink = new THREE.MeshStandardMaterial({
    color: 16007006,
    emissive: 16007006,
    emissiveIntensity: 0.55,
    roughness: 0.5,
  });
  const matNeonCyan = new THREE.MeshStandardMaterial({
    color: 440020,
    emissive: 440020,
    emissiveIntensity: 0.55,
    roughness: 0.5,
  });
  const matNeonGold = new THREE.MeshStandardMaterial({
    color: 16498468,
    emissive: 16096779,
    emissiveIntensity: 0.45,
    roughness: 0.5,
  });
  const matHydrant = new THREE.MeshStandardMaterial({ color: 14427686, roughness: 0.75 });
  const matPole = new THREE.MeshStandardMaterial({ color: 4937059, roughness: 0.8, metalness: 0.25 });
  const matLampBulb = new THREE.MeshStandardMaterial({
    color: 16708551,
    emissive: 16639626,
    emissiveIntensity: 0.2,
  });
  const matPorchLight = new THREE.MeshStandardMaterial({
    color: 16708551,
    emissive: 16096779,
    emissiveIntensity: 0,
    roughness: 0.4,
  });
  const matShopWindowGlow = new THREE.MeshStandardMaterial({
    color: 16710083,
    emissive: 16498468,
    emissiveIntensity: 0,
    roughness: 0.35,
  });
  const matWater = new THREE.MeshStandardMaterial({ color: 3718648, roughness: 0.25, metalness: 0.15 });
  const matDriveway = new THREE.MeshStandardMaterial({ color: 0x5c636d, roughness: 0.92 });
  const matSoil = new THREE.MeshStandardMaterial({ color: 6044193, roughness: 0.96 });
  const matMulch = new THREE.MeshStandardMaterial({ color: 4528643, roughness: 0.95 });
  const matLeafDark = new THREE.MeshStandardMaterial({ color: 2976302, roughness: 0.9 });
  const matLeafAutumn = new THREE.MeshStandardMaterial({ color: 14251782, roughness: 0.9 });
  const matRoofBrown = new THREE.MeshStandardMaterial({ color: 6044974, roughness: 0.9 });
  const matRoofTerracotta = new THREE.MeshStandardMaterial({ color: 10105874, roughness: 0.88 });
  const matStopFace = new THREE.MeshStandardMaterial({ map: signs.stopSignTex, roughness: 0.6 });
  const matSignBack = new THREE.MeshStandardMaterial({ color: 9741240, roughness: 0.7 });
  const matSpeedLimit = new THREE.MeshStandardMaterial({ map: signs.speedLimitTex, roughness: 0.6 });
  const matPedCross = new THREE.MeshStandardMaterial({ map: signs.pedCrossTex, roughness: 0.6 });
  const matSignalRedOn = new THREE.MeshStandardMaterial({
    color: 16724736,
    emissive: 15680580,
    emissiveIntensity: 1.8,
  });
  const matSignalRedOff = new THREE.MeshStandardMaterial({ color: 1971734, roughness: 0.75 });
  const matSignalGreenOn = new THREE.MeshStandardMaterial({
    color: 4906624,
    emissive: 2278750,
    emissiveIntensity: 1.8,
  });
  const matSignalGreenOff = new THREE.MeshStandardMaterial({ color: 1318938, roughness: 0.75 });
  const matSignalAmberOn = new THREE.MeshStandardMaterial({
    color: 16762880,
    emissive: 16755200,
    emissiveIntensity: 1.8,
  });
  const matSignalAmberOff = new THREE.MeshStandardMaterial({ color: 2103824, roughness: 0.75 });
  const matPedWalkOn = new THREE.MeshStandardMaterial({
    map: signs.pedWalkTex,
    emissive: 0xffffff,
    emissiveMap: signs.pedWalkTex,
    emissiveIntensity: 1.25,
    roughness: 0.4,
  });
  const matPedDontWalkOn = new THREE.MeshStandardMaterial({
    map: signs.pedDontWalkTex,
    emissive: 0xff4520,
    emissiveMap: signs.pedDontWalkTex,
    emissiveIntensity: 1.35,
    roughness: 0.4,
  });
  const matPedOff = new THREE.MeshStandardMaterial({
    map: signs.pedOffTex,
    roughness: 0.78,
  });
  const carBodyMat = new THREE.MeshStandardMaterial({ color: 14427686, roughness: 0.38, metalness: 0.25 });
  const carCabinMat = new THREE.MeshStandardMaterial({ color: 1976635, roughness: 0.18, metalness: 0.35 });
  const carTrimMat = new THREE.MeshStandardMaterial({ color: 16317180, roughness: 0.45, metalness: 0.15 });
  const wheelMat = new THREE.MeshStandardMaterial({ color: 1579035, roughness: 0.88 });
  const tailLightMat = new THREE.MeshStandardMaterial({
    color: 15680580,
    emissive: 14427686,
    emissiveIntensity: 0.6,
  });
  const headLightMat = new THREE.MeshStandardMaterial({
    color: 16710083,
    emissive: 16707722,
    emissiveIntensity: 0.4,
  });
  const polBlack = new THREE.MeshStandardMaterial({ color: 1120295, roughness: 0.5 });
  const polWhite = new THREE.MeshStandardMaterial({ color: 16317180, roughness: 0.5 });
  const sirenRedMat = new THREE.MeshStandardMaterial({
    color: 15680580,
    emissive: 15680580,
    emissiveIntensity: 0.1,
  });
  const sirenBlueMat = new THREE.MeshStandardMaterial({
    color: 3900150,
    emissive: 3900150,
    emissiveIntensity: 0.1,
  });
  const cloudMat = new THREE.MeshStandardMaterial({ color: 16777215, roughness: 0.95, metalness: 0 });
  const birdBeakMat = new THREE.MeshStandardMaterial({ color: 16096779, roughness: 0.6 });

  const makeRadialTexture = (inner: string, mid: string, outer: string, size = 128) => {
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const gctx = c.getContext('2d')!;
    const grad = gctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, inner);
    grad.addColorStop(0.45, mid);
    grad.addColorStop(1, outer);
    gctx.fillStyle = grad;
    gctx.fillRect(0, 0, size, size);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  };

  const lampPoolTex = makeRadialTexture(
    'rgba(255, 224, 150, 1)',
    'rgba(255, 198, 108, 0.45)',
    'rgba(255, 178, 80, 0)',
  );
  const matLampPool = new THREE.MeshBasicMaterial({
    map: lampPoolTex,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  const beamCanvas = document.createElement('canvas');
  beamCanvas.width = 128;
  beamCanvas.height = 128;
  const bctx = beamCanvas.getContext('2d')!;
  const bgrad = bctx.createLinearGradient(0, 128, 0, 0);
  bgrad.addColorStop(0, 'rgba(255, 244, 200, 0.85)');
  bgrad.addColorStop(0.55, 'rgba(255, 236, 176, 0.28)');
  bgrad.addColorStop(1, 'rgba(255, 226, 150, 0)');
  bctx.fillStyle = bgrad;
  bctx.beginPath();
  bctx.moveTo(46, 128);
  bctx.lineTo(82, 128);
  bctx.lineTo(126, 0);
  bctx.lineTo(2, 0);
  bctx.closePath();
  bctx.fill();
  const beamTex = new THREE.CanvasTexture(beamCanvas);
  beamTex.colorSpace = THREE.SRGBColorSpace;
  const matHeadlightBeam = new THREE.MeshBasicMaterial({
    map: beamTex,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });

  const matStringLight = new THREE.MeshStandardMaterial({
    color: 16770468,
    emissive: 16760928,
    emissiveIntensity: 0,
    roughness: 0.35,
  });
  const matSprinklerWater = new THREE.MeshBasicMaterial({
    color: 12046591,
    transparent: true,
    opacity: 0.58,
    depthWrite: false,
  });
  const matSolarPanel = new THREE.MeshStandardMaterial({
    color: 1846858,
    roughness: 0.22,
    metalness: 0.65,
  });
  const matBatchMatte = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.88,
    metalness: 0,
  });

  const particleTex = makeRadialTexture(
    'rgba(255, 255, 255, 1)',
    'rgba(255, 255, 255, 0.45)',
    'rgba(255, 255, 255, 0)',
    64,
  );

  const allGeos = [boxGeo, cylGeo, coneGeo, sphereGeo, octagonGeo, wheelGeo];
  const allMats = [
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
    carBodyMat,
    carCabinMat,
    carTrimMat,
    wheelMat,
    tailLightMat,
    headLightMat,
    polBlack,
    polWhite,
    sirenRedMat,
    sirenBlueMat,
    cloudMat,
    birdBeakMat,
    matLampPool,
    matHeadlightBeam,
    matStringLight,
    matSprinklerWater,
    matSolarPanel,
    matBatchMatte,
  ];

  return {
    maxAnisotropy,
    boxGeo,
    cylGeo,
    coneGeo,
    sphereGeo,
    octagonGeo,
    wheelGeo,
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
    carBodyMat,
    carCabinMat,
    carTrimMat,
    wheelMat,
    tailLightMat,
    headLightMat,
    polBlack,
    polWhite,
    sirenRedMat,
    sirenBlueMat,
    cloudMat,
    birdBeakMat,
    matLampPool,
    matHeadlightBeam,
    matStringLight,
    matSprinklerWater,
    matSolarPanel,
    matBatchMatte,
    particleTex,
    dispose: () => {
      allGeos.forEach((g) => g.dispose());
      allMats.forEach((m) => m.dispose());
      lampPoolTex.dispose();
      beamTex.dispose();
      particleTex.dispose();
      signs.dispose();
    },
  };
}
