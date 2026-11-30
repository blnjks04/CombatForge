/**
 * Mannequin skeleton dimensions + forward kinematics.
 *
 * The React mannequin builds its group hierarchy from these constants, and the
 * sword trail uses `getHandMatrix` to evaluate the very same chain for past
 * frames, so trail and mesh always agree. Character faces +Z; its RIGHT side is -X.
 */
import { Euler, Matrix4, Vector3 } from 'three';
import type { Vec3 } from '../../types/combat';
import type { Pose } from './pose';

/** Height of the axis the whole body rolls around (dodge roll). */
export const ROLL_PIVOT_HEIGHT = 0.95;

export const BONES = {
  pelvis: [0, 0.98, 0] as Vec3,
  /** Relative to pelvis. */
  spine: [0, 0.08, 0] as Vec3,
  /** Relative to spine. */
  neck: [0, 0.5, 0] as Vec3,
  shoulderR: [-0.2, 0.44, 0] as Vec3,
  shoulderL: [0.2, 0.44, 0] as Vec3,
  upperArm: 0.29,
  foreArm: 0.26,
  /** Relative to pelvis. */
  hipR: [-0.1, -0.04, 0] as Vec3,
  hipL: [0.1, -0.04, 0] as Vec3,
  thigh: 0.45,
  shin: 0.43,
};

/** Grip point inside the hand (wrist space). The weapon's blade runs along the grip's local +Z. */
export const GRIP_OFFSET: Vec3 = [0, -0.06, 0.005];

export type Side = 'R' | 'L';

const _m = new Matrix4();
const _r = new Matrix4();
const _e = new Euler();

function translate(m: Matrix4, v: Vec3 | [number, number, number]): void {
  m.multiply(_m.makeTranslation(v[0], v[1], v[2]));
}

function rotate(m: Matrix4, v: Vec3): void {
  _e.set(v[0], v[1], v[2], 'XYZ');
  m.multiply(_r.makeRotationFromEuler(_e));
}

/** Root (character space) -> body group (pelvis parent), including yaw and the roll pivot. */
export function applyRootChain(m: Matrix4, pose: Pose): Matrix4 {
  translate(m, pose.rootOffset);
  rotate(m, [0, pose.rootYaw, 0]);
  translate(m, [0, ROLL_PIVOT_HEIGHT, 0]);
  rotate(m, [pose.rootPitch, 0, 0]);
  translate(m, [0, -ROLL_PIVOT_HEIGHT, 0]);
  return m;
}

/** World (character root space) matrix of the weapon grip of the given hand. */
export function getHandMatrix(pose: Pose, side: Side, out: Matrix4 = new Matrix4()): Matrix4 {
  out.identity();
  applyRootChain(out, pose);
  translate(out, BONES.pelvis);
  rotate(out, pose.joints.pelvis);
  translate(out, BONES.spine);
  rotate(out, pose.joints.spine);
  const j = pose.joints;
  if (side === 'R') {
    translate(out, BONES.shoulderR);
    rotate(out, j.shoulderR);
    translate(out, [0, -BONES.upperArm, 0]);
    rotate(out, j.elbowR);
    translate(out, [0, -BONES.foreArm, 0]);
    rotate(out, j.wristR);
  } else {
    translate(out, BONES.shoulderL);
    rotate(out, j.shoulderL);
    translate(out, [0, -BONES.upperArm, 0]);
    rotate(out, j.elbowL);
    translate(out, [0, -BONES.foreArm, 0]);
    rotate(out, j.wristL);
  }
  translate(out, GRIP_OFFSET);
  return out;
}

const _v = new Vector3();

/** Points on the blade axis (grip-local +Z) at distances `near` and `far`, in character space. */
export function getBladeSegment(pose: Pose, side: Side, near: number, far: number, out?: [Vector3, Vector3]): [Vector3, Vector3] {
  const m = getHandMatrix(pose, side);
  const res = out ?? [new Vector3(), new Vector3()];
  res[0].copy(_v.set(0, 0, near).applyMatrix4(m));
  res[1].copy(_v.set(0, 0, far).applyMatrix4(m));
  return res;
}

const _p = new Matrix4();
const _s = new Matrix4();
const _a = new Matrix4();
const _w = new Vector3();

/** Lowest point of the body surface (approximate: joint centers minus limb radii), character space. */
export function getBodyMinY(pose: Pose): number {
  const j = pose.joints;
  let minY = Infinity;
  const probe = (m: Matrix4, x: number, y: number, z: number, radius: number) => {
    _w.set(x, y, z).applyMatrix4(m);
    if (_w.y - radius < minY) minY = _w.y - radius;
  };
  _p.identity();
  applyRootChain(_p, pose);
  translate(_p, BONES.pelvis);
  rotate(_p, j.pelvis);
  probe(_p, 0, 0, 0, 0.12);
  _s.copy(_p);
  translate(_s, BONES.spine);
  rotate(_s, j.spine);
  probe(_s, 0, 0.32, 0, 0.15);
  probe(_s, 0, 0.12, 0, 0.11);
  _a.copy(_s);
  translate(_a, BONES.neck);
  rotate(_a, j.neck);
  probe(_a, 0, 0.16, 0, 0.12);
  for (const side of ['R', 'L'] as const) {
    _a.copy(_s);
    translate(_a, side === 'R' ? BONES.shoulderR : BONES.shoulderL);
    rotate(_a, side === 'R' ? j.shoulderR : j.shoulderL);
    translate(_a, [0, -BONES.upperArm, 0]);
    probe(_a, 0, 0, 0, 0.05);
    rotate(_a, side === 'R' ? j.elbowR : j.elbowL);
    probe(_a, 0, -BONES.foreArm - 0.05, 0, 0.05);
    _a.copy(_p);
    translate(_a, side === 'R' ? BONES.hipR : BONES.hipL);
    rotate(_a, side === 'R' ? j.hipR : j.hipL);
    translate(_a, [0, -BONES.thigh, 0]);
    probe(_a, 0, 0, 0, 0.065);
    rotate(_a, side === 'R' ? j.kneeR : j.kneeL);
    translate(_a, [0, -BONES.shin, 0]);
    rotate(_a, side === 'R' ? j.ankleR : j.ankleL);
    probe(_a, 0, -0.06, -0.07, 0);
    probe(_a, 0, -0.06, 0.18, 0);
  }
  return minY;
}
