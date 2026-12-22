import * as THREE from 'three';
import {
  BIKE_COLORS,
  HELMET_COLORS,
  WHEEL_OFFSETS,
  type SharedAssets,
} from './materials';
import type { VehicleKind } from './types';

const sharedTrafficMatCache = new Map<string, THREE.MeshStandardMaterial>();
/** Shared materials for traffic and parked vehicles so identical cars reuse one material. */
function sharedTrafficMat(
  key: string,
  params: THREE.MeshStandardMaterialParameters,
): THREE.MeshStandardMaterial {
  let m = sharedTrafficMatCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial(params);
    m.userData.shared = true;
    sharedTrafficMatCache.set(key, m);
  }
  return m;
}
const pickupWheelGeo = new THREE.CylinderGeometry(0.44, 0.44, 0.32, 12);
pickupWheelGeo.rotateZ(Math.PI / 2);
pickupWheelGeo.userData.shared = true;
const truckWheelGeo = new THREE.CylinderGeometry(0.46, 0.46, 0.34, 12);
truckWheelGeo.rotateZ(Math.PI / 2);
truckWheelGeo.userData.shared = true;

export function buildPlayerCar(assets: SharedAssets): {
  group: THREE.Group;
  bodyGroup: THREE.Group;
  wheels: THREE.Mesh[];
  headlightBeams: THREE.Group;
} {
  const {
    boxGeo,
    wheelGeo,
    carBodyMat,
    carCabinMat,
    carTrimMat,
    wheelMat,
    tailLightMat,
    headLightMat,
    matHeadlightBeam,
  } = assets;
  const playerCar = new THREE.Group();
  const bodyGroup = new THREE.Group();
  playerCar.add(bodyGroup);

  const chassis = new THREE.Mesh(boxGeo, carBodyMat);
  chassis.scale.set(2.05, 0.68, 4.3);
  chassis.position.set(0, 0.62, 0);
  bodyGroup.add(chassis);

  const cabin = new THREE.Mesh(boxGeo, carCabinMat);
  cabin.scale.set(1.72, 0.56, 2.05);
  cabin.position.set(0, 1.18, -0.15);
  bodyGroup.add(cabin);

  const roofCap = new THREE.Mesh(boxGeo, carBodyMat);
  roofCap.scale.set(1.66, 0.1, 1.85);
  roofCap.position.set(0, 1.48, -0.15);
  bodyGroup.add(roofCap);

  for (const sx of [-0.3, 0.3]) {
    const hoodStripe = new THREE.Mesh(boxGeo, carTrimMat);
    hoodStripe.scale.set(0.22, 0.03, 1.35);
    hoodStripe.position.set(sx, 0.97, 1.42);
    bodyGroup.add(hoodStripe);

    const roofStripe = new THREE.Mesh(boxGeo, carTrimMat);
    roofStripe.scale.set(0.22, 0.03, 1.86);
    roofStripe.position.set(sx, 1.54, -0.15);
    bodyGroup.add(roofStripe);

    const trunkStripe = new THREE.Mesh(boxGeo, carTrimMat);
    trunkStripe.scale.set(0.22, 0.03, 0.95);
    trunkStripe.position.set(sx, 0.97, -1.65);
    bodyGroup.add(trunkStripe);
  }

  const spoiler = new THREE.Mesh(boxGeo, carBodyMat);
  spoiler.scale.set(1.9, 0.1, 0.28);
  spoiler.position.set(0, 1.12, -2.02);
  bodyGroup.add(spoiler);
  for (const sx of [-0.62, 0.62]) {
    const pylon = new THREE.Mesh(boxGeo, carTrimMat);
    pylon.scale.set(0.1, 0.18, 0.18);
    pylon.position.set(sx, 1.01, -2.02);
    bodyGroup.add(pylon);
  }

  // Fuel filler door on the right rear fender, where the gas pump goes
  const fuelCap = new THREE.Mesh(boxGeo, carTrimMat);
  fuelCap.scale.set(0.08, 0.34, 0.44);
  fuelCap.position.set(1.04, 0.78, -1.35);
  bodyGroup.add(fuelCap);
  const fuelCapCenter = new THREE.Mesh(boxGeo, assets.polBlack);
  fuelCapCenter.scale.set(0.1, 0.1, 0.1);
  fuelCapCenter.position.set(1.06, 0.78, -1.35);
  bodyGroup.add(fuelCapCenter);

  for (const tx of [-0.68, 0.68]) {
    const tail = new THREE.Mesh(boxGeo, tailLightMat);
    tail.scale.set(0.42, 0.18, 0.08);
    tail.position.set(tx, 0.72, -2.16);
    bodyGroup.add(tail);

    const head = new THREE.Mesh(boxGeo, headLightMat);
    head.scale.set(0.38, 0.18, 0.08);
    head.position.set(tx, 0.68, 2.16);
    bodyGroup.add(head);
  }

  // Forward soft ground headlight cones (visible during sunset & night)
  const headlightBeams = new THREE.Group();
  const beamGeo = new THREE.PlaneGeometry(4.2, 13.5);
  beamGeo.rotateX(Math.PI / 2);
  for (const hx of [-0.68, 0.68]) {
    const beam = new THREE.Mesh(beamGeo, matHeadlightBeam);
    beam.position.set(hx * 1.15, 0.08, 8.8);
    headlightBeams.add(beam);
  }
  headlightBeams.visible = false;
  playerCar.add(headlightBeams);

  const wheels: THREE.Mesh[] = [];
  for (const [wx, wy, wz] of WHEEL_OFFSETS) {
    const w = new THREE.Mesh(wheelGeo, wheelMat);
    w.position.set(wx, wy, wz);
    playerCar.add(w);
    wheels.push(w);
  }

  return { group: playerCar, bodyGroup, wheels, headlightBeams };
}

export function buildPoliceCar(assets: SharedAssets): {
  group: THREE.Group;
  sirenRedMat: THREE.MeshStandardMaterial;
  sirenBlueMat: THREE.MeshStandardMaterial;
} {
  const { boxGeo, wheelGeo, polBlack, polWhite, wheelMat } = assets;
  // Each car gets its own siren materials so several patrol units can flash independently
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
  const policeCar = new THREE.Group();

  const polChassis = new THREE.Mesh(boxGeo, polBlack);
  polChassis.scale.set(2.05, 0.7, 4.4);
  polChassis.position.set(0, 0.62, 0);
  policeCar.add(polChassis);

  const polDoors = new THREE.Mesh(boxGeo, polWhite);
  polDoors.scale.set(2.08, 0.66, 1.8);
  polDoors.position.set(0, 0.63, 0);
  policeCar.add(polDoors);

  const polCabin = new THREE.Mesh(boxGeo, polWhite);
  polCabin.scale.set(1.72, 0.55, 2);
  polCabin.position.set(0, 1.18, -0.1);
  policeCar.add(polCabin);

  const sirenRed = new THREE.Mesh(boxGeo, sirenRedMat);
  sirenRed.scale.set(0.45, 0.16, 0.24);
  sirenRed.position.set(-0.32, 1.52, -0.1);
  policeCar.add(sirenRed);

  const sirenBlue = new THREE.Mesh(boxGeo, sirenBlueMat);
  sirenBlue.scale.set(0.45, 0.16, 0.24);
  sirenBlue.position.set(0.32, 1.52, -0.1);
  policeCar.add(sirenBlue);

  for (const [wx, wy, wz] of WHEEL_OFFSETS) {
    const w = new THREE.Mesh(wheelGeo, wheelMat);
    w.position.set(wx, wy, wz);
    policeCar.add(w);
  }

  policeCar.visible = false;
  return { group: policeCar, sirenRedMat, sirenBlueMat };
}

export function buildTrafficMesh(
  assets: SharedAssets,
  kind: VehicleKind,
  colorHex: number,
  variantIdx: number,
): { group: THREE.Group; length: number; width: number } {
  const { boxGeo, cylGeo, sphereGeo, wheelGeo, carCabinMat, wheelMat, polBlack, headLightMat } = assets;
  const g = new THREE.Group();
  const mat = sharedTrafficMat(`body:${colorHex}`, { color: colorHex, roughness: 0.55, metalness: 0.15 });
  const chromeMat = sharedTrafficMat('chrome', { color: 13358561, roughness: 0.3, metalness: 0.55 });
  const cargoMat = sharedTrafficMat('cargo', { color: 16317180, roughness: 0.78 });

  if (kind === 'sedan') {
    const body = new THREE.Mesh(boxGeo, mat);
    body.scale.set(1.95, 0.72, 4.1);
    body.position.set(0, 0.62, 0);
    g.add(body);
    const cab = new THREE.Mesh(boxGeo, carCabinMat);
    cab.scale.set(1.68, 0.56, 2);
    cab.position.set(0, 1.18, -0.1);
    g.add(cab);
    for (const [wx, wy, wz] of WHEEL_OFFSETS) {
      const w = new THREE.Mesh(wheelGeo, wheelMat);
      w.position.set(wx, wy, wz);
      g.add(w);
    }
    return { group: g, length: 4.1, width: 1.95 };
  }

  if (kind === 'pickup') {
    const chassisMesh = new THREE.Mesh(boxGeo, mat);
    chassisMesh.scale.set(2.1, 0.78, 4.85);
    chassisMesh.position.set(0, 0.68, 0);
    g.add(chassisMesh);
    const truckCab = new THREE.Mesh(boxGeo, mat);
    truckCab.scale.set(1.96, 0.74, 1.85);
    truckCab.position.set(0, 1.38, 0.55);
    g.add(truckCab);
    const windshield = new THREE.Mesh(boxGeo, carCabinMat);
    windshield.scale.set(2.02, 0.54, 1.9);
    windshield.position.set(0, 1.38, 0.55);
    g.add(windshield);
    const bedFloor = new THREE.Mesh(boxGeo, polBlack);
    bedFloor.scale.set(1.75, 0.12, 2);
    bedFloor.position.set(0, 0.96, -1.32);
    g.add(bedFloor);
    for (const bx of [-0.92, 0.92]) {
      const bedWall = new THREE.Mesh(boxGeo, mat);
      bedWall.scale.set(0.18, 0.42, 2.1);
      bedWall.position.set(bx, 1.18, -1.32);
      g.add(bedWall);
    }
    const bumperF = new THREE.Mesh(boxGeo, chromeMat);
    bumperF.scale.set(2.16, 0.22, 0.18);
    bumperF.position.set(0, 0.52, 2.45);
    g.add(bumperF);
    const truckWheels: readonly [number, number, number][] = [
      [-1.08, 0.44, 1.55],
      [1.08, 0.44, 1.55],
      [-1.08, 0.44, -1.55],
      [1.08, 0.44, -1.55],
    ];
    for (const [wx, wy, wz] of truckWheels) {
      const w = new THREE.Mesh(pickupWheelGeo, wheelMat);
      w.position.set(wx, wy, wz);
      g.add(w);
    }
    return { group: g, length: 4.85, width: 2.1 };
  }

  if (kind === 'van') {
    const vanBody = new THREE.Mesh(boxGeo, variantIdx % 2 === 0 ? cargoMat : mat);
    vanBody.scale.set(2.12, 1.65, 4.9);
    vanBody.position.set(0, 1.15, -0.15);
    g.add(vanBody);
    const frontHood = new THREE.Mesh(boxGeo, variantIdx % 2 === 0 ? cargoMat : mat);
    frontHood.scale.set(2.06, 0.92, 1.15);
    frontHood.position.set(0, 0.78, 2.25);
    g.add(frontHood);
    const vanWindshield = new THREE.Mesh(boxGeo, carCabinMat);
    vanWindshield.scale.set(1.9, 0.72, 0.95);
    vanWindshield.position.set(0, 1.48, 2.15);
    g.add(vanWindshield);
    const stripeMat = sharedTrafficMat(`stripe:${colorHex}`, { color: colorHex, roughness: 0.6 });
    const sideStripe = new THREE.Mesh(boxGeo, stripeMat);
    sideStripe.scale.set(2.16, 0.28, 4.85);
    sideStripe.position.set(0, 1.05, -0.15);
    g.add(sideStripe);
    const vanWheels: readonly [number, number, number][] = [
      [-1.06, 0.42, 1.75],
      [1.06, 0.42, 1.75],
      [-1.06, 0.42, -1.65],
      [1.06, 0.42, -1.65],
    ];
    for (const [wx, wy, wz] of vanWheels) {
      const w = new THREE.Mesh(wheelGeo, wheelMat);
      w.position.set(wx, wy, wz);
      g.add(w);
    }
    return { group: g, length: 5.2, width: 2.12 };
  }

  if (kind === 'box_truck') {
    const cab = new THREE.Mesh(boxGeo, mat);
    cab.scale.set(2.24, 1.85, 1.85);
    cab.position.set(0, 1.28, 2.15);
    g.add(cab);
    const cabGlass = new THREE.Mesh(boxGeo, carCabinMat);
    cabGlass.scale.set(2.1, 0.78, 0.45);
    cabGlass.position.set(0, 1.62, 2.92);
    g.add(cabGlass);
    const cargoBox = new THREE.Mesh(boxGeo, cargoMat);
    cargoBox.scale.set(2.42, 2.45, 4.45);
    cargoBox.position.set(0, 1.72, -1.05);
    g.add(cargoBox);
    const freightStripe = new THREE.Mesh(boxGeo, mat);
    freightStripe.scale.set(2.46, 0.36, 4.48);
    freightStripe.position.set(0, 1.65, -1.05);
    g.add(freightStripe);
    const frame = new THREE.Mesh(boxGeo, polBlack);
    frame.scale.set(1.9, 0.35, 5.8);
    frame.position.set(0, 0.55, 0.1);
    g.add(frame);
    const truckWheels: readonly [number, number, number][] = [
      [-1.14, 0.46, 2.1],
      [1.14, 0.46, 2.1],
      [-1.14, 0.46, -1.85],
      [1.14, 0.46, -1.85],
      [-1.14, 0.46, -2.75],
      [1.14, 0.46, -2.75],
    ];
    for (const [wx, wy, wz] of truckWheels) {
      const w = new THREE.Mesh(truckWheelGeo, wheelMat);
      w.position.set(wx, wy, wz);
      g.add(w);
    }
    return { group: g, length: 6.4, width: 2.42 };
  }

  if (kind === 'mail_truck') {
    const mailWhite = new THREE.MeshStandardMaterial({ color: 16185081, roughness: 0.65 });
    const mailBlue = new THREE.MeshStandardMaterial({ color: 1923476, roughness: 0.55 });
    const mailRed = new THREE.MeshStandardMaterial({ color: 14104125, roughness: 0.55 });
    const amberBeacon = new THREE.MeshStandardMaterial({
      color: 16760864,
      emissive: 16754944,
      emissiveIntensity: 0.65,
      roughness: 0.3,
    });
    const cargo = new THREE.Mesh(boxGeo, mailWhite);
    cargo.scale.set(2.05, 1.95, 3.85);
    cargo.position.set(0, 1.32, -0.35);
    g.add(cargo);
    const hood = new THREE.Mesh(boxGeo, mailWhite);
    hood.scale.set(1.92, 0.92, 1.05);
    hood.position.set(0, 0.8, 2.02);
    g.add(hood);
    const windshield = new THREE.Mesh(boxGeo, carCabinMat);
    windshield.scale.set(1.88, 0.66, 0.45);
    windshield.position.set(0, 1.56, 1.52);
    g.add(windshield);
    const stripeB = new THREE.Mesh(boxGeo, mailBlue);
    stripeB.scale.set(2.1, 0.2, 3.9);
    stripeB.position.set(0, 0.96, -0.35);
    g.add(stripeB);
    const stripeR = new THREE.Mesh(boxGeo, mailRed);
    stripeR.scale.set(2.1, 0.14, 3.9);
    stripeR.position.set(0, 1.15, -0.35);
    g.add(stripeR);
    const beacon = new THREE.Mesh(cylGeo, amberBeacon);
    beacon.scale.set(0.24, 0.2, 0.24);
    beacon.position.set(0, 2.4, 0.85);
    g.add(beacon);
    for (const [wx, wy, wz] of [
      [-1.02, 0.4, 1.55],
      [1.02, 0.4, 1.55],
      [-1.02, 0.4, -1.4],
      [1.02, 0.4, -1.4],
    ] as const) {
      const w = new THREE.Mesh(wheelGeo, wheelMat);
      w.position.set(wx, wy, wz);
      g.add(w);
    }
    return { group: g, length: 4.9, width: 2.08 };
  }

  if (kind === 'ice_cream') {
    const creamMat = new THREE.MeshStandardMaterial({ color: 16774632, roughness: 0.6 });
    const mintMat = new THREE.MeshStandardMaterial({ color: 8115908, roughness: 0.55 });
    const pinkMat = new THREE.MeshStandardMaterial({ color: 16419505, roughness: 0.55 });
    const coneMat = new THREE.MeshStandardMaterial({ color: 14132839, roughness: 0.8 });
    const body = new THREE.Mesh(boxGeo, creamMat);
    body.scale.set(2.12, 2.0, 4.4);
    body.position.set(0, 1.38, -0.2);
    g.add(body);
    const lowerBand = new THREE.Mesh(boxGeo, mintMat);
    lowerBand.scale.set(2.16, 0.58, 4.44);
    lowerBand.position.set(0, 0.68, -0.2);
    g.add(lowerBand);
    const pinkStripe = new THREE.Mesh(boxGeo, pinkMat);
    pinkStripe.scale.set(2.18, 0.14, 4.46);
    pinkStripe.position.set(0, 1.02, -0.2);
    g.add(pinkStripe);
    const frontGlass = new THREE.Mesh(boxGeo, carCabinMat);
    frontGlass.scale.set(1.88, 0.72, 0.16);
    frontGlass.position.set(0, 1.66, 2.0);
    g.add(frontGlass);
    // Serving window & striped awning on the curb side
    const serveWin = new THREE.Mesh(boxGeo, assets.matShopWindowGlow);
    serveWin.scale.set(0.08, 0.66, 1.65);
    serveWin.position.set(1.08, 1.48, -0.35);
    g.add(serveWin);
    for (let s = 0; s < 5; s++) {
      const awning = new THREE.Mesh(boxGeo, s % 2 === 0 ? pinkMat : creamMat);
      awning.scale.set(0.46, 0.08, 0.34);
      awning.position.set(1.26, 1.88, -1.03 + s * 0.34);
      awning.rotation.z = -0.35;
      g.add(awning);
    }
    // Giant rooftop ice-cream cone sign
    const coneSign = new THREE.Mesh(assets.coneGeo, coneMat);
    coneSign.scale.set(0.55, 0.9, 0.55);
    coneSign.rotation.x = Math.PI;
    coneSign.position.set(0, 2.82, 0.2);
    g.add(coneSign);
    const scoop1 = new THREE.Mesh(sphereGeo, pinkMat);
    scoop1.scale.set(0.62, 0.56, 0.62);
    scoop1.position.set(0, 3.32, 0.2);
    g.add(scoop1);
    const scoop2 = new THREE.Mesh(sphereGeo, mintMat);
    scoop2.scale.set(0.46, 0.42, 0.46);
    scoop2.position.set(0, 3.68, 0.2);
    g.add(scoop2);
    for (const [wx, wy, wz] of [
      [-1.06, 0.42, 1.45],
      [1.06, 0.42, 1.45],
      [-1.06, 0.42, -1.45],
      [1.06, 0.42, -1.45],
    ] as const) {
      const w = new THREE.Mesh(wheelGeo, wheelMat);
      w.position.set(wx, wy, wz);
      g.add(w);
    }
    return { group: g, length: 4.8, width: 2.15 };
  }

  if (kind === 'bicycle') {
    const bikeColors = [2914010, 15295578, 16096779, 4496306];
    const bFrameMat = new THREE.MeshStandardMaterial({
      color: bikeColors[variantIdx % bikeColors.length],
      roughness: 0.45,
      metalness: 0.2,
    });
    const bWheelGeo = new THREE.TorusGeometry(0.32, 0.045, 6, 14);
    bWheelGeo.rotateY(Math.PI / 2);
    for (const wz of [-0.56, 0.56]) {
      const bw = new THREE.Mesh(bWheelGeo, wheelMat);
      bw.position.set(0, 0.34, wz);
      g.add(bw);
    }
    const downTube = new THREE.Mesh(cylGeo, bFrameMat);
    downTube.scale.set(0.055, 0.82, 0.055);
    downTube.position.set(0, 0.56, 0.08);
    downTube.rotation.x = 0.88;
    g.add(downTube);
    const seatTube = new THREE.Mesh(cylGeo, bFrameMat);
    seatTube.scale.set(0.055, 0.68, 0.055);
    seatTube.position.set(0, 0.62, -0.22);
    seatTube.rotation.x = -0.2;
    g.add(seatTube);
    const forkTube = new THREE.Mesh(cylGeo, bFrameMat);
    forkTube.scale.set(0.05, 0.72, 0.05);
    forkTube.position.set(0, 0.68, 0.44);
    forkTube.rotation.x = -0.25;
    g.add(forkTube);
    const hBar = new THREE.Mesh(boxGeo, chromeMat);
    hBar.scale.set(0.62, 0.05, 0.05);
    hBar.position.set(0, 1.02, 0.36);
    g.add(hBar);
    const basket = new THREE.Mesh(boxGeo, new THREE.MeshStandardMaterial({ color: 12030816, roughness: 0.9 }));
    basket.scale.set(0.32, 0.24, 0.26);
    basket.position.set(0, 0.92, 0.44);
    g.add(basket);
    // Casual suburban cyclist rider
    const shirtColors = [16347926, 2450411, 1483594, 15381256];
    const rShirt = new THREE.MeshStandardMaterial({
      color: shirtColors[variantIdx % shirtColors.length],
      roughness: 0.8,
    });
    const rShorts = new THREE.MeshStandardMaterial({ color: 2962761, roughness: 0.85 });
    const rSkin = new THREE.MeshStandardMaterial({ color: 15843965, roughness: 0.8 });
    const rHelmet = new THREE.MeshStandardMaterial({
      color: HELMET_COLORS[(variantIdx + 1) % HELMET_COLORS.length],
      roughness: 0.35,
    });
    const torso = new THREE.Mesh(boxGeo, rShirt);
    torso.scale.set(0.36, 0.52, 0.22);
    torso.position.set(0, 1.12, -0.1);
    torso.rotation.x = 0.32;
    g.add(torso);
    const head = new THREE.Mesh(sphereGeo, rSkin);
    head.scale.set(0.28, 0.28, 0.28);
    head.position.set(0, 1.48, 0.04);
    g.add(head);
    const helm = new THREE.Mesh(sphereGeo, rHelmet);
    helm.scale.set(0.32, 0.22, 0.32);
    helm.position.set(0, 1.56, 0.02);
    g.add(helm);
    for (const sx of [-0.21, 0.21]) {
      const arm = new THREE.Mesh(cylGeo, rSkin);
      arm.scale.set(0.09, 0.48, 0.09);
      arm.position.set(sx, 1.12, 0.16);
      arm.rotation.x = 0.96;
      g.add(arm);
      const leg = new THREE.Mesh(cylGeo, rShorts);
      leg.scale.set(0.11, 0.52, 0.11);
      leg.position.set(sx * 0.65, 0.64, -0.14);
      leg.rotation.x = sx > 0 ? 0.28 : -0.28;
      g.add(leg);
    }
    return { group: g, length: 1.65, width: 0.65 };
  }

  // Motorcycle
  const frameMat = new THREE.MeshStandardMaterial({
    color: BIKE_COLORS[variantIdx % BIKE_COLORS.length],
    roughness: 0.4,
    metalness: 0.25,
  });
  const bikeWheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.16, 12);
  bikeWheelGeo.rotateZ(Math.PI / 2);
  const frontWheel = new THREE.Mesh(bikeWheelGeo, wheelMat);
  frontWheel.position.set(0, 0.36, 0.85);
  g.add(frontWheel);
  const rearWheel = new THREE.Mesh(bikeWheelGeo, wheelMat);
  rearWheel.position.set(0, 0.36, -0.82);
  g.add(rearWheel);
  const engine = new THREE.Mesh(boxGeo, chromeMat);
  engine.scale.set(0.34, 0.38, 0.72);
  engine.position.set(0, 0.46, 0);
  g.add(engine);
  const tank = new THREE.Mesh(boxGeo, frameMat);
  tank.scale.set(0.38, 0.26, 0.68);
  tank.position.set(0, 0.78, 0.18);
  g.add(tank);
  const fork = new THREE.Mesh(boxGeo, chromeMat);
  fork.scale.set(0.24, 0.72, 0.1);
  fork.position.set(0, 0.68, 0.68);
  fork.rotation.x = -0.35;
  g.add(fork);
  const handlebars = new THREE.Mesh(boxGeo, polBlack);
  handlebars.scale.set(0.76, 0.06, 0.08);
  handlebars.position.set(0, 0.98, 0.52);
  g.add(handlebars);
  const headlight = new THREE.Mesh(sphereGeo, headLightMat);
  headlight.scale.set(0.18, 0.18, 0.16);
  headlight.position.set(0, 0.86, 0.74);
  g.add(headlight);
  const jacketMat = new THREE.MeshStandardMaterial({
    color: variantIdx % 2 === 0 ? 1976635 : 8138002,
    roughness: 0.75,
  });
  const riderPantsMat = new THREE.MeshStandardMaterial({ color: 1981066, roughness: 0.85 });
  const helmetMat = new THREE.MeshStandardMaterial({
    color: HELMET_COLORS[variantIdx % HELMET_COLORS.length],
    roughness: 0.3,
  });
  const riderTorso = new THREE.Mesh(boxGeo, jacketMat);
  riderTorso.scale.set(0.42, 0.56, 0.24);
  riderTorso.position.set(0, 1.06, -0.14);
  riderTorso.rotation.x = 0.28;
  g.add(riderTorso);
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.19, 12, 10), helmetMat);
  helmet.position.set(0, 1.48, -0.02);
  g.add(helmet);
  const visor = new THREE.Mesh(boxGeo, carCabinMat);
  visor.scale.set(0.28, 0.12, 0.14);
  visor.position.set(0, 1.48, 0.13);
  g.add(visor);
  for (const sideX of [-0.26, 0.26]) {
    const arm = new THREE.Mesh(cylGeo, jacketMat);
    arm.scale.set(0.11, 0.52, 0.11);
    arm.position.set(sideX, 1.12, 0.22);
    arm.rotation.x = 1.05;
    g.add(arm);
    const leg = new THREE.Mesh(cylGeo, riderPantsMat);
    leg.scale.set(0.13, 0.54, 0.13);
    leg.position.set(sideX * 0.85, 0.64, -0.12);
    leg.rotation.x = -0.35;
    g.add(leg);
  }
  return { group: g, length: 2.2, width: 0.85 };
}
