import * as THREE from 'three';
import type { Pedestrian } from './types';

const GROUND_Y = 0.1;
const LIE_HEIGHT = 0.18;
const UP = new THREE.Vector3(0, 1, 0);

export interface RagdollState {
  phase: 'air' | 'lying' | 'getUp' | 'walkBack';
  dead: boolean;
  time: number;
  center: THREE.Vector3;
  vel: THREE.Vector3;
  spin: THREE.Vector3;
  centerHeight: number;
  limbs: { obj: THREE.Object3D; vx: number; vz: number }[];
  fromQuat: THREE.Quaternion;
  props: { obj: THREE.Object3D; pos: THREE.Vector3; rot: THREE.Euler }[];
}

/** Launch a pedestrian. (dirX, dirZ) is the car's travel direction, speed is in m/s. */
export function startRagdoll(
  ped: Pedestrian,
  scene: THREE.Scene,
  dirX: number,
  dirZ: number,
  speed: number,
  dead: boolean,
): void {
  const centerHeight = 0.9 * ped.mesh.scale.y;

  // The dog or stroller stays where it was instead of tumbling with its owner
  const props: RagdollState['props'] = [];
  for (const obj of [ped.dogGroup, ped.strollerGroup]) {
    if (!obj) continue;
    props.push({ obj, pos: obj.position.clone(), rot: obj.rotation.clone() });
    scene.attach(obj);
  }
  if (ped.leash) ped.leash.visible = false;

  const side = (Math.random() - 0.5) * 3;
  // Tumble head-over-heels around the axis across the car's path, plus some random twist
  const spin = new THREE.Vector3(dirZ, 0, -dirX).multiplyScalar(3 + speed * 0.35);
  spin.y = (Math.random() - 0.5) * 6;

  const flail = () => (Math.random() - 0.5) * (8 + speed);
  ped.down = {
    phase: 'air',
    dead,
    time: 0,
    center: new THREE.Vector3(ped.mesh.position.x, ped.mesh.position.y + centerHeight, ped.mesh.position.z),
    vel: new THREE.Vector3(
      dirX * speed * 0.75 + dirZ * side,
      2.2 + Math.min(5, speed * 0.3),
      dirZ * speed * 0.75 - dirX * side,
    ),
    spin,
    centerHeight,
    limbs: [ped.leftArm, ped.rightArm, ped.leftLeg, ped.rightLeg, ped.head].map((obj) => ({
      obj,
      vx: flail(),
      vz: flail(),
    })),
    fromQuat: new THREE.Quaternion(),
    props,
  };
}

/** Put a pedestrian back into its normal upright state. */
export function resetRagdoll(ped: Pedestrian): void {
  const state = ped.down;
  if (!state) return;
  for (const { obj, pos, rot } of state.props) {
    ped.mesh.add(obj);
    obj.position.copy(pos);
    obj.rotation.copy(rot);
  }
  if (ped.leash) ped.leash.visible = true;
  for (const { obj } of state.limbs) obj.rotation.set(0, 0, 0);
  ped.mesh.rotation.set(0, Math.atan2(ped.dirX, ped.dirZ), 0);
  ped.down = undefined;
}

/** Rotate around the body's middle, not around the feet where the mesh origin is. */
function placeMesh(ped: Pedestrian, state: RagdollState): void {
  const offset = new THREE.Vector3(0, state.centerHeight, 0).applyQuaternion(ped.mesh.quaternion);
  ped.mesh.position.copy(state.center).sub(offset);
  ped.x = state.center.x;
  ped.z = state.center.z;
}

function restHeight(ped: Pedestrian, state: RagdollState): number {
  const upY = Math.abs(new THREE.Vector3(0, 1, 0).applyQuaternion(ped.mesh.quaternion).y);
  return GROUND_Y + LIE_HEIGHT + upY * (state.centerHeight - LIE_HEIGHT);
}

export function updateRagdoll(ped: Pedestrian, dt: number): void {
  const state = ped.down!;
  state.time += dt;

  if (state.phase === 'air') {
    state.vel.y -= 18 * dt;
    state.center.addScaledVector(state.vel, dt);

    const spinSpeed = state.spin.length();
    if (spinSpeed > 0.01) {
      const axis = state.spin.clone().divideScalar(spinSpeed);
      ped.mesh.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(axis, spinSpeed * dt));
    }

    const floor = restHeight(ped, state);
    const onGround = state.center.y <= floor;
    if (onGround) {
      state.center.y = floor;
      state.vel.y = state.vel.y < -2.5 ? -state.vel.y * 0.3 : 0;
      const friction = Math.exp(-4 * dt);
      state.vel.x *= friction;
      state.vel.z *= friction;
      state.spin.multiplyScalar(Math.exp(-6 * dt));

      // Gravity pulls the body over until it is lying flat
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(ped.mesh.quaternion);
      const flat = new THREE.Vector3(up.x, 0, up.z);
      if (flat.lengthSq() < 0.001) flat.set(state.vel.x || 1, 0, state.vel.z);
      const settle = new THREE.Quaternion().setFromUnitVectors(up, flat.normalize());
      const step = new THREE.Quaternion().slerp(settle, Math.min(1, dt * 7));
      ped.mesh.quaternion.premultiply(step);
    }

    // Loose limbs: weakly sprung, heavily flopping joints
    for (const limb of state.limbs) {
      const isHead = limb.obj === ped.head;
      const range = isHead ? 0.6 : 2.4;
      const r = limb.obj.rotation;
      const damping = Math.exp(-(onGround ? 9 : 1.2) * dt);
      limb.vx = (limb.vx - r.x * 6 * dt) * damping;
      limb.vz = (limb.vz - r.z * 6 * dt) * damping;
      r.x = THREE.MathUtils.clamp(r.x + limb.vx * dt, -range, range);
      r.z = THREE.MathUtils.clamp(r.z + limb.vz * dt, -range * 0.6, range * 0.6);
    }

    const still = onGround && state.vel.lengthSq() < 0.15;
    if ((still && state.time > 1) || state.time > 5) {
      state.center.y = restHeight(ped, state);
      state.phase = 'lying';
      state.time = 0;
    }
    placeMesh(ped, state);
  } else if (state.phase === 'lying') {
    if (!state.dead && state.time > 3) {
      state.phase = 'getUp';
      state.time = 0;
      state.fromQuat.copy(ped.mesh.quaternion);
    }
  } else if (state.phase === 'getUp') {
    const t = Math.min(1, state.time / 1.2);
    const upright = new THREE.Quaternion().setFromAxisAngle(UP, Math.atan2(ped.dirX, ped.dirZ));
    ped.mesh.quaternion.slerpQuaternions(state.fromQuat, upright, t);
    state.center.y = restHeight(ped, state);
    for (const { obj } of state.limbs) {
      obj.rotation.x *= Math.exp(-4 * dt);
      obj.rotation.z *= Math.exp(-4 * dt);
    }
    placeMesh(ped, state);
    if (t >= 1) {
      state.phase = 'walkBack';
      state.time = 0;
    }
  }
}
