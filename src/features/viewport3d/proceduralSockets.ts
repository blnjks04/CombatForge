/**
 * Attach sockets of the procedural mannequin (UE-style names), so `HitboxVolume.attachBone`
 * is useful without an imported GLB. Each socket is evaluated with the same forward kinematics
 * as the mannequin's group hierarchy (see Mannequin.tsx / skeleton.ts) and returned as a rigid
 * matrix in CHARACTER-ROOT space. Pure (three.js math only).
 */
import { Euler, Matrix4 } from 'three';
import type { Vec3 } from '../../types/combat';
import type { Pose } from './pose';
import { BONES, GRIP_OFFSET, applyRootChain } from './skeleton';

export const PROCEDURAL_SOCKETS = [
  'pelvis',
  'spine_03',
  'head',
  'hand_r',
  'weapon_r',
  'lowerarm_r',
  'hand_l',
  'weapon_l',
  'lowerarm_l',
  'foot_r',
  'foot_l',
] as const;

export type ProceduralSocket = (typeof PROCEDURAL_SOCKETS)[number];

export const PROCEDURAL_SOCKET_LABELS: Record<ProceduralSocket, string> = {
  pelvis: 'Pelvis',
  spine_03: 'Chest',
  head: 'Head',
  hand_r: 'Right wrist',
  weapon_r: 'Right weapon grip (blade +Z)',
  lowerarm_r: 'Right elbow',
  hand_l: 'Left wrist',
  weapon_l: 'Left weapon grip (blade +Z)',
  lowerarm_l: 'Left elbow',
  foot_r: 'Right ankle',
  foot_l: 'Left ankle',
};

const SOCKET_SET = new Set<string>(PROCEDURAL_SOCKETS);

export function isProceduralSocket(name: string): name is ProceduralSocket {
  return SOCKET_SET.has(name);
}

/** Head socket sits at the head center, chest socket at the chest center. */
const HEAD_OFFSET: Vec3 = [0, 0.16, 0];
const CHEST_OFFSET: Vec3 = [0, 0.32, 0];

const _t = new Matrix4();
const _r = new Matrix4();
const _e = new Euler();

function translate(m: Matrix4, v: Vec3): void {
  m.multiply(_t.makeTranslation(v[0], v[1], v[2]));
}

function rotate(m: Matrix4, v: Vec3): void {
  _e.set(v[0], v[1], v[2], 'XYZ');
  m.multiply(_r.makeRotationFromEuler(_e));
}

/** Character-root-space matrix of a procedural socket for the given pose. */
export function getProceduralSocketMatrix(pose: Pose, socket: ProceduralSocket, out: Matrix4 = new Matrix4()): Matrix4 {
  const j = pose.joints;
  out.identity();
  applyRootChain(out, pose);
  translate(out, BONES.pelvis);
  rotate(out, j.pelvis);
  if (socket === 'pelvis') return out;

  if (socket === 'foot_r' || socket === 'foot_l') {
    const r = socket === 'foot_r';
    translate(out, r ? BONES.hipR : BONES.hipL);
    rotate(out, r ? j.hipR : j.hipL);
    translate(out, [0, -BONES.thigh, 0]);
    rotate(out, r ? j.kneeR : j.kneeL);
    translate(out, [0, -BONES.shin, 0]);
    rotate(out, r ? j.ankleR : j.ankleL);
    return out;
  }

  translate(out, BONES.spine);
  rotate(out, j.spine);
  if (socket === 'spine_03') {
    translate(out, CHEST_OFFSET);
    return out;
  }
  if (socket === 'head') {
    translate(out, BONES.neck);
    rotate(out, j.neck);
    translate(out, HEAD_OFFSET);
    return out;
  }

  const r = socket === 'hand_r' || socket === 'weapon_r' || socket === 'lowerarm_r';
  translate(out, r ? BONES.shoulderR : BONES.shoulderL);
  rotate(out, r ? j.shoulderR : j.shoulderL);
  translate(out, [0, -BONES.upperArm, 0]);
  rotate(out, r ? j.elbowR : j.elbowL);
  if (socket === 'lowerarm_r' || socket === 'lowerarm_l') return out;
  translate(out, [0, -BONES.foreArm, 0]);
  rotate(out, r ? j.wristR : j.wristL);
  if (socket === 'weapon_r' || socket === 'weapon_l') translate(out, GRIP_OFFSET);
  return out;
}
