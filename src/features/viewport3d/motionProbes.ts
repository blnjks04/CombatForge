/**
 * Phase 4 motion probes for the timeline / HUD (exported through store/studioBridge):
 * - weapon-tip speed per move frame (m/s), procedural mannequin or loaded GLB rig,
 * - response frame: first move frame whose pose visibly differs from frame 0.
 * Both honour `move.animSpeed` (animTime.ts) and the move's authored root motion, and are cached
 * per (move, rig, weapon) — they are called repeatedly by other features.
 */
import { Matrix4, type Object3D, Vector3 } from 'three';
import type { MoveData, WeaponArchetype } from '../../types/combat';
import { findMove } from '../../lib/combatMath';
import { DEFAULT_FPS } from '../../lib/constants';
import { useCombatStore } from '../../store/useCombatStore';
import { evaluateRootMotion } from '../feel/rootMotion';
import { clipTimeForMove, poseFrameAt } from './animTime';
import { getSampler } from './attachSampler';
import { type LoadedModel, type ModelState, getMoveClip, selectUsesCustomRig, useModelStore } from './modelStore';
import { JOINT_NAMES, type Pose, computePose, getMotionTiming } from './pose';
import { rootMotionMatrix } from './rootMotionFrame';
import { getHandMatrix } from './skeleton';
import { getWeaponSpec, getWeaponTipDistance } from './weaponGeometry';

type Rig = Pick<ModelState, 'mode' | 'model' | 'activeClipName'>;
type WeaponLike = Pick<WeaponArchetype, 'category' | 'bladeLength'> | null | undefined;

/** Pose joints must turn by more than this to count as a visible change (radians, ~2°). */
export const RESPONSE_JOINT_EPS = 0.035;
/** Root / bone translation counted as visible (meters). */
export const RESPONSE_MOVE_EPS = 0.01;
/** Root motion yaw counted as visible (degrees). */
export const RESPONSE_YAW_EPS = 2;

const _m = new Matrix4();
const _rm = new Matrix4();
const _v = new Vector3();

function lastIndex(move: Pick<MoveData, 'totalFrames'>): number {
  return Math.max(0, Math.round(Number.isFinite(move.totalFrames) ? move.totalFrames : 1) - 1);
}

/** Speeds from per-frame positions: backward difference × 60 (frame 0 = 0). */
function speedsFrom(points: Vector3[]): number[] {
  return points.map((p, i) => (i === 0 ? 0 : p.distanceTo(points[i - 1]) * DEFAULT_FPS));
}

function withRootMotion(move: MoveData, f: number, p: Vector3): Vector3 {
  if (!move.rootMotion || move.rootMotion.length === 0) return p;
  return p.applyMatrix4(rootMotionMatrix(evaluateRootMotion(move, f), _rm));
}

// ----------------------------------------------------------------------------- procedural

/** Weapon-tip (or right-hand grip when unarmed) positions of the procedural mannequin, per frame. */
export function proceduralTipPath(move: MoveData, weapon: WeaponLike): Vector3[] {
  const far = weapon ? getWeaponTipDistance(getWeaponSpec(weapon)) : 0;
  const timing = getMotionTiming(move);
  const out: Vector3[] = [];
  for (let f = 0; f <= lastIndex(move); f++) {
    const pose = computePose(move, poseFrameAt(move, f), timing);
    getHandMatrix(pose, 'R', _m);
    out.push(withRootMotion(move, f, new Vector3(0, 0, far).applyMatrix4(_m)));
  }
  return out;
}

export function sampleProceduralTipSpeed(move: MoveData, weapon: WeaponLike): number[] {
  return speedsFrom(proceduralTipPath(move, weapon));
}

function poseDelta(a: Pose, b: Pose): { joint: number; move: number } {
  let joint = Math.max(Math.abs(a.rootYaw - b.rootYaw), Math.abs(a.rootPitch - b.rootPitch));
  for (const n of JOINT_NAMES) {
    const x = a.joints[n];
    const y = b.joints[n];
    joint = Math.max(joint, Math.abs(x[0] - y[0]), Math.abs(x[1] - y[1]), Math.abs(x[2] - y[2]));
  }
  const move = Math.hypot(a.rootOffset[0] - b.rootOffset[0], a.rootOffset[1] - b.rootOffset[1], a.rootOffset[2] - b.rootOffset[2]);
  return { joint, move };
}

function rootMotionVisible(move: MoveData, f: number): boolean {
  if (!move.rootMotion || move.rootMotion.length === 0) return false;
  const a = evaluateRootMotion(move, 0);
  const b = evaluateRootMotion(move, f);
  return Math.hypot(b.offset[0] - a.offset[0], b.offset[2] - a.offset[2]) > RESPONSE_MOVE_EPS || Math.abs(b.yawDeg - a.yawDeg) > RESPONSE_YAW_EPS;
}

/** First frame whose procedural pose (or root motion) visibly differs from frame 0; null = never. */
export function proceduralResponseFrame(move: MoveData): number | null {
  const timing = getMotionTiming(move);
  const p0 = computePose(move, poseFrameAt(move, 0), timing);
  for (let f = 1; f <= lastIndex(move); f++) {
    const d = poseDelta(p0, computePose(move, poseFrameAt(move, f), timing));
    if (d.joint > RESPONSE_JOINT_EPS || d.move > RESPONSE_MOVE_EPS || rootMotionVisible(move, f)) return f;
  }
  return null;
}

// ----------------------------------------------------------------------------- GLB rig

const TIP_PATTERNS = [/weapon|sword|blade|katana|tip/i, /(hand[^a-z]*r\b|hand_r|r_hand|righthand|hand\.r|hand_right)/i, /hand/i];

/** Name of the bone used as the "weapon tip" of a GLB rig (weapon bone > right hand > deepest bone). */
export function pickTipBoneName(model: Pick<LoadedModel, 'bones'>): string | null {
  for (const re of TIP_PATTERNS) {
    const b = model.bones.find((x) => re.test(x.name));
    if (b) return b.name;
  }
  const bones = model.bones.filter((b) => b.isBone);
  const list = bones.length ? bones : model.bones;
  if (!list.length) return null;
  return list.reduce((a, b) => (b.depth > a.depth ? b : a)).name;
}

function poseGlb(move: MoveData, rig: Rig, f: number) {
  const sampler = getSampler(rig.model!);
  const clip = getMoveClip(rig, move);
  sampler.pose(clip, f, clip ? clipTimeForMove(move, f, clip.duration) : undefined);
  return sampler;
}

export function sampleGlbTipSpeed(move: MoveData, rig: Rig): number[] | null {
  if (!rig.model) return null;
  const name = pickTipBoneName(rig.model);
  const node = name ? getSampler(rig.model).node(name) : null;
  if (!node) return null;
  const pts: Vector3[] = [];
  for (let f = 0; f <= lastIndex(move); f++) {
    poseGlb(move, rig, f);
    pts.push(withRootMotion(move, f, new Vector3().setFromMatrixPosition(node.matrixWorld)));
  }
  return speedsFrom(pts);
}

export function glbResponseFrame(move: MoveData, rig: Rig): number | null {
  if (!rig.model) return null;
  const nodes: Object3D[] = getSampler(rig.model).allNodes();
  const ref = (poseGlb(move, rig, 0), nodes.map((n) => new Vector3().setFromMatrixPosition(n.matrixWorld)));
  for (let f = 1; f <= lastIndex(move); f++) {
    poseGlb(move, rig, f);
    if (rootMotionVisible(move, f)) return f;
    for (let i = 0; i < nodes.length; i++) {
      if (_v.setFromMatrixPosition(nodes[i].matrixWorld).distanceTo(ref[i]) > RESPONSE_MOVE_EPS) return f;
    }
  }
  return null;
}

// ----------------------------------------------------------------------------- cached, current state

interface ProbeKey {
  mode: Rig['mode'];
  model: Rig['model'];
  activeClipName: Rig['activeClipName'];
  weapon: WeaponLike;
}
const speedCache = new WeakMap<MoveData, { key: ProbeKey; value: number[] | null }>();
const responseCache = new WeakMap<MoveData, { key: ProbeKey; value: number | null }>();
const same = (a: ProbeKey, b: ProbeKey) => a.mode === b.mode && a.model === b.model && a.activeClipName === b.activeClipName && a.weapon === b.weapon;

function currentKey(move: MoveData): ProbeKey {
  const m = useModelStore.getState();
  const weapon = findMove(useCombatStore.getState().project, move.id)?.weapon ?? null;
  return { mode: m.mode, model: m.model, activeClipName: m.activeClipName, weapon };
}

/**
 * Weapon-tip speed of `move` per frame (m/s, length = totalFrames) for the rig the viewport shows:
 * the procedural mannequin's weapon tip, or the GLB rig's weapon / right-hand bone.
 */
export function sampleWeaponTipSpeed(move: MoveData): number[] {
  const key = currentKey(move);
  const c = speedCache.get(move);
  if (c && same(c.key, key)) return c.value ?? [];
  const value = selectUsesCustomRig(key) ? (sampleGlbTipSpeed(move, key) ?? sampleProceduralTipSpeed(move, key.weapon)) : sampleProceduralTipSpeed(move, key.weapon);
  speedCache.set(move, { key, value });
  return value;
}

/** First move frame whose pose visibly differs from frame 0 for the shown rig (null = never). */
export function getResponseFrame(move: MoveData): number | null {
  const key = currentKey(move);
  const c = responseCache.get(move);
  if (c && same(c.key, key)) return c.value;
  const value = selectUsesCustomRig(key) ? glbResponseFrame(move, key) : proceduralResponseFrame(move);
  responseCache.set(move, { key, value });
  return value;
}
