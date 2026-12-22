import * as THREE from 'three';
import {
  HAIR_COLORS,
  PANTS_COLORS,
  SHIRT_COLORS,
  SKIN_TONES,
  type SharedAssets,
} from './materials';
import type { SeatedBenchNpc } from './types';

export function buildPedestrianMesh(
  assets: SharedAssets,
  idx: number,
  opts?: { isChild?: boolean },
) {
  const { boxGeo, cylGeo } = assets;
  const isChild = Boolean(opts?.isChild);
  const group = new THREE.Group();

  const skinIdx = (idx * 3 + Math.floor(idx / 5)) % SKIN_TONES.length;
  const hairIdx = (idx * 2 + (skinIdx === 2 || skinIdx === 6 ? 0 : 1)) % HAIR_COLORS.length;
  const shirtMat = new THREE.MeshStandardMaterial({
    color: SHIRT_COLORS[idx % SHIRT_COLORS.length],
    roughness: 0.85,
  });
  const pantsMat = new THREE.MeshStandardMaterial({
    color: PANTS_COLORS[idx % PANTS_COLORS.length],
    roughness: 0.9,
  });
  const skinMat = new THREE.MeshStandardMaterial({
    color: SKIN_TONES[skinIdx],
    roughness: 0.8,
  });
  const hairMat = new THREE.MeshStandardMaterial({
    color: HAIR_COLORS[hairIdx],
    roughness: 0.9,
  });
  const shoeMat = new THREE.MeshStandardMaterial({
    color: idx % 2 === 0 ? 1120295 : 16317180,
    roughness: 0.75,
  });

  const torso = new THREE.Mesh(boxGeo, shirtMat);
  torso.scale.set(0.46, 0.62, 0.26);
  torso.position.set(0, 1.04, 0);
  group.add(torso);

  const belt = new THREE.Mesh(boxGeo, shoeMat);
  belt.scale.set(0.47, 0.08, 0.27);
  belt.position.set(0, 0.74, 0);
  group.add(belt);

  if (isChild || idx % 3 === 0) {
    const packColor = isChild ? SHIRT_COLORS[(idx + 4) % SHIRT_COLORS.length] : 988970;
    const packMat = new THREE.MeshStandardMaterial({ color: packColor, roughness: 0.85 });
    const backpack = new THREE.Mesh(boxGeo, packMat);
    backpack.scale.set(isChild ? 0.36 : 0.34, isChild ? 0.44 : 0.42, 0.16);
    backpack.position.set(0, 1.06, -0.19);
    group.add(backpack);
  }

  const neck = new THREE.Mesh(cylGeo, skinMat);
  neck.scale.set(0.12, 0.12, 0.12);
  neck.position.set(0, 1.38, 0);
  group.add(neck);

  const head = new THREE.Group();
  head.position.set(0, isChild ? 1.54 : 1.56, 0);
  if (isChild) head.scale.setScalar(1.22);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 10), skinMat);
  skull.scale.set(0.95, 1.05, 0.95);
  head.add(skull);

  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.186, 12, 10), hairMat);
  hair.scale.set(1, 0.85, 1.02);
  hair.position.set(0, 0.05, -0.02);
  head.add(hair);

  if (idx % 4 === 1) {
    const hatMat = new THREE.MeshStandardMaterial({
      color: SHIRT_COLORS[(idx + 2) % SHIRT_COLORS.length],
      roughness: 0.8,
    });
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.18, 0.1, 12), hatMat);
    crown.position.set(0, 0.14, 0);
    head.add(crown);
    const brim = new THREE.Mesh(boxGeo, hatMat);
    brim.scale.set(0.24, 0.03, 0.18);
    brim.position.set(0, 0.1, 0.16);
    head.add(brim);
  }

  const eyeMat = new THREE.MeshStandardMaterial({ color: 988970, roughness: 0.4 });
  for (const ex of [-0.06, 0.06]) {
    const eye = new THREE.Mesh(boxGeo, eyeMat);
    eye.scale.set(0.035, 0.035, 0.03);
    eye.position.set(ex, 0.02, 0.165);
    head.add(eye);
  }
  group.add(head);

  const makeArm = (sideX: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX, 1.3, 0);
    const sleeve = new THREE.Mesh(cylGeo, shirtMat);
    sleeve.scale.set(0.13, 0.22, 0.13);
    sleeve.position.set(0, -0.1, 0);
    pivot.add(sleeve);
    const forearm = new THREE.Mesh(cylGeo, skinMat);
    forearm.scale.set(0.1, 0.34, 0.1);
    forearm.position.set(0, -0.36, 0);
    pivot.add(forearm);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.065, 8, 8), skinMat);
    hand.position.set(0, -0.54, 0);
    pivot.add(hand);
    group.add(pivot);
    return pivot;
  };

  const leftArm = makeArm(-0.31);
  const rightArm = makeArm(0.31);

  const makeLeg = (sideX: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX, 0.72, 0);
    const thigh = new THREE.Mesh(cylGeo, pantsMat);
    thigh.scale.set(0.15, 0.32, 0.15);
    thigh.position.set(0, -0.16, 0);
    pivot.add(thigh);
    // Knee joint lets the leg bend when sitting; it stays at 0 while walking
    const knee = new THREE.Group();
    knee.position.set(0, -0.32, 0);
    pivot.add(knee);
    const shin = new THREE.Mesh(cylGeo, pantsMat);
    shin.scale.set(0.14, 0.32, 0.14);
    shin.position.set(0, -0.16, 0);
    knee.add(shin);
    const shoe = new THREE.Mesh(boxGeo, shoeMat);
    shoe.scale.set(0.16, 0.1, 0.26);
    shoe.position.set(0, -0.34, 0.05);
    knee.add(shoe);
    pivot.userData.knee = knee;
    group.add(pivot);
    return pivot;
  };

  const leftLeg = makeLeg(-0.13);
  const rightLeg = makeLeg(0.13);

  if (isChild) {
    group.scale.setScalar(0.66);
  }

  return { group, head, leftArm, rightArm, leftLeg, rightLeg };
}

export function buildPoliceOfficerMesh(assets: SharedAssets) {
  const { boxGeo, cylGeo } = assets;
  const group = new THREE.Group();
  const uniformMat = new THREE.MeshStandardMaterial({ color: 2503738, roughness: 0.8 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: 1777188, roughness: 0.85 });
  const skinMat = new THREE.MeshStandardMaterial({ color: SKIN_TONES[3], roughness: 0.8 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 1120295, roughness: 0.7 });
  const goldMat = new THREE.MeshStandardMaterial({ color: 16568640, roughness: 0.5, metalness: 0.4 });

  const torso = new THREE.Mesh(boxGeo, uniformMat);
  torso.scale.set(0.48, 0.64, 0.28);
  torso.position.set(0, 1.02, 0);
  group.add(torso);

  const badge = new THREE.Mesh(boxGeo, goldMat);
  badge.scale.set(0.1, 0.12, 0.03);
  badge.position.set(-0.13, 1.16, 0.15);
  group.add(badge);

  const belt = new THREE.Mesh(boxGeo, darkMat);
  belt.scale.set(0.49, 0.09, 0.29);
  belt.position.set(0, 0.72, 0);
  group.add(belt);

  const head = new THREE.Group();
  head.position.set(0, 1.52, 0);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.18, 12, 10), skinMat);
  head.add(skull);
  const cap = new THREE.Mesh(boxGeo, uniformMat);
  cap.scale.set(0.42, 0.14, 0.42);
  cap.position.set(0, 0.15, 0);
  head.add(cap);
  const brim = new THREE.Mesh(boxGeo, darkMat);
  brim.scale.set(0.36, 0.04, 0.24);
  brim.position.set(0, 0.09, 0.2);
  head.add(brim);
  group.add(head);

  const makeArm = (sideX: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX, 1.3, 0);
    const arm = new THREE.Mesh(cylGeo, uniformMat);
    arm.scale.set(0.12, 0.6, 0.12);
    arm.position.set(0, -0.3, 0);
    pivot.add(arm);
    const hand = new THREE.Mesh(boxGeo, skinMat);
    hand.scale.set(0.12, 0.12, 0.12);
    hand.position.set(0, -0.62, 0);
    pivot.add(hand);
    group.add(pivot);
    return pivot;
  };
  const leftArm = makeArm(-0.33);
  const rightArm = makeArm(0.33);

  const makeLeg = (sideX: number) => {
    const pivot = new THREE.Group();
    pivot.position.set(sideX, 0.72, 0);
    const leg = new THREE.Mesh(cylGeo, pantsMat);
    leg.scale.set(0.16, 0.72, 0.16);
    leg.position.set(0, -0.36, 0);
    pivot.add(leg);
    const shoe = new THREE.Mesh(boxGeo, darkMat);
    shoe.scale.set(0.16, 0.1, 0.26);
    shoe.position.set(0, -0.69, 0.05);
    pivot.add(shoe);
    group.add(pivot);
    return pivot;
  };
  const leftLeg = makeLeg(-0.14);
  const rightLeg = makeLeg(0.14);

  group.visible = false;
  return { group, head, leftArm, rightArm, leftLeg, rightLeg };
}

export function buildBirdMesh(assets: SharedAssets, colorHex: number) {
  const { boxGeo, birdBeakMat } = assets;
  const group = new THREE.Group();
  const featherMat = new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.75 });

  const body = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.46, 8), featherMat);
  body.rotation.x = Math.PI / 2;
  group.add(body);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 8), featherMat);
  head.position.set(0, 0.08, 0.22);
  group.add(head);

  const beak = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.14, 6), birdBeakMat);
  beak.rotation.x = Math.PI / 2;
  beak.position.set(0, 0.07, 0.34);
  group.add(beak);

  const leftWing = new THREE.Mesh(boxGeo, featherMat);
  leftWing.scale.set(0.42, 0.03, 0.2);
  leftWing.position.set(-0.22, 0.05, 0.02);
  group.add(leftWing);

  const rightWing = new THREE.Mesh(boxGeo, featherMat);
  rightWing.scale.set(0.42, 0.03, 0.2);
  rightWing.position.set(0.22, 0.05, 0.02);
  group.add(rightWing);

  return { group, head, leftWing, rightWing };
}

export function addSeatedBenchPerson(
  assets: SharedAssets,
  seatedBenchNpcs: SeatedBenchNpc[],
  parent: THREE.Group,
  x: number,
  z: number,
  rotY: number,
  seed: number,
  baseY = 0.2,
): void {
  const { boxGeo, cylGeo, polBlack } = assets;
  const npc = new THREE.Group();
  npc.position.set(x, baseY, z);
  npc.rotation.y = rotY;
  const idx = Math.floor(seed * 17);

  const shirtMat = new THREE.MeshStandardMaterial({
    color: SHIRT_COLORS[idx % SHIRT_COLORS.length],
    roughness: 0.85,
  });
  const pantsMat = new THREE.MeshStandardMaterial({
    color: PANTS_COLORS[idx % PANTS_COLORS.length],
    roughness: 0.9,
  });
  const skinIdx = (idx * 3 + Math.floor(idx / 5)) % SKIN_TONES.length;
  const hairIdx = (idx * 2 + (skinIdx === 2 || skinIdx === 6 ? 0 : 1)) % HAIR_COLORS.length;
  const skinMat = new THREE.MeshStandardMaterial({
    color: SKIN_TONES[skinIdx],
    roughness: 0.8,
  });
  const hairMat = new THREE.MeshStandardMaterial({
    color: HAIR_COLORS[hairIdx],
    roughness: 0.9,
  });

  const torso = new THREE.Mesh(boxGeo, shirtMat);
  torso.scale.set(0.44, 0.56, 0.24);
  torso.position.set(0, 0.82, -0.06);
  torso.rotation.x = -0.12;
  npc.add(torso);

  const head = new THREE.Group();
  head.position.set(0, 1.24, -0.04);
  head.add(new THREE.Mesh(new THREE.SphereGeometry(0.17, 10, 8), skinMat));
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.178, 10, 8), hairMat);
  hair.scale.set(1, 0.85, 1.02);
  hair.position.set(0, 0.04, -0.02);
  head.add(hair);
  npc.add(head);

  for (const sideX of [-0.13, 0.13]) {
    const thigh = new THREE.Mesh(cylGeo, pantsMat);
    thigh.scale.set(0.14, 0.42, 0.14);
    thigh.position.set(sideX, 0.56, 0.14);
    thigh.rotation.x = Math.PI / 2;
    npc.add(thigh);
    const shin = new THREE.Mesh(cylGeo, pantsMat);
    shin.scale.set(0.13, 0.44, 0.13);
    shin.position.set(sideX, 0.34, 0.32);
    npc.add(shin);
    const shoe = new THREE.Mesh(boxGeo, polBlack);
    shoe.scale.set(0.15, 0.09, 0.24);
    shoe.position.set(sideX, 0.1, 0.37);
    npc.add(shoe);
  }

  const leftArm = new THREE.Mesh(cylGeo, shirtMat);
  leftArm.scale.set(0.11, 0.44, 0.11);
  leftArm.position.set(-0.28, 0.82, 0.06);
  leftArm.rotation.x = 0.55;
  npc.add(leftArm);

  const rightArm = new THREE.Group();
  rightArm.position.set(0.28, 1.02, -0.04);
  const rArmMesh = new THREE.Mesh(cylGeo, shirtMat);
  rArmMesh.scale.set(0.11, 0.44, 0.11);
  rArmMesh.position.set(0, -0.2, 0.08);
  rArmMesh.rotation.x = 0.55;
  rightArm.add(rArmMesh);
  npc.add(rightArm);

  parent.add(npc);
  seatedBenchNpcs.push({
    mesh: npc,
    head,
    rightArm,
    offsetX: x,
    offsetZ: z,
    rotY,
    phase: seed * Math.PI * 2,
  });
}
