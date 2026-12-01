/**
 * Weapon-tip path and speed of a GLB rig on the studio's 60 Hz frame grid: the function behind BOTH the timeline's
 * tip-speed graph (features/viewport3d/motionProbes `sampleGlbTipSpeed`) and the headless swing analysis
 * (`swing.ts` via `motionAsset.ts`), so the graph and the numbers an agent reads are the same.
 *
 * Per move frame f: pose the rig with the move's clip at `clipTimeForMove(move, f)` (clip binding start offset and
 * anim speed included), in place along `clipBinding.rootMotionBone` when set (lib/motion/inPlace), take the tip
 * (bone origin, or a point in the bone's local frame), then apply the move's authored root motion. Positions are in
 * the character's frame-0 root space (meters, +Z forward at frame 0, −X = right).
 */
import { type AnimationClip, Matrix4, type Object3D, Vector3 } from 'three';
import type { MoveData, Vec3 } from '../../types/combat';
import { DEFAULT_FPS } from '../constants';
import { evaluateRootMotion } from '../../features/feel/rootMotion';
import { clipTimeForMove } from '../../features/viewport3d/animTime';
import { rootMotionMatrix } from '../../features/viewport3d/rootMotionFrame';
import type { RigBoneInfo } from '../../features/viewport3d/modelStore';
import { type InPlaceSpec, inPlaceSpecFor } from './inPlace';

/** Something that can pose a rig clone at a move frame (features/viewport3d/attachSampler `BoneSampler`). */
export interface PosableRig {
  node(name: string): Object3D | null;
  pose(clip: AnimationClip | null, frame: number, timeSec?: number, inPlace?: InPlaceSpec | null): void;
}

export interface TipSpec {
  /** Bone / socket whose frame carries the tip. */
  bone: string;
  /** Tip in the bone's local frame (bone units, before the bone's own scale); default = the bone origin. */
  localOffset?: Vec3;
}

const _rm = new Matrix4();
const _v = new Vector3();

/** Speeds from per-frame positions: backward difference × fps (frame 0 = 0), m/s. */
export function tipSpeedsFromPath(points: readonly Vector3[], fps: number = DEFAULT_FPS): number[] {
  return points.map((p, i) => (i === 0 ? 0 : p.distanceTo(points[i - 1]) * fps));
}

/** Applies the move's authored root motion at frame `f` to a frame-0 root-space point (in place). */
export function applyMoveRootMotion(move: Pick<MoveData, 'rootMotion'>, f: number, p: Vector3): Vector3 {
  if (!move.rootMotion || move.rootMotion.length === 0) return p;
  return p.applyMatrix4(rootMotionMatrix(evaluateRootMotion(move, f), _rm));
}

/** Poses `rig` at move frame `f` exactly like the viewport (clip time, binding offset, anim speed, in place). */
export function poseMoveFrame(rig: PosableRig, move: MoveData, clip: AnimationClip | null, f: number): void {
  rig.pose(clip, f, clip ? clipTimeForMove(move, f, clip.duration) : undefined, inPlaceSpecFor(move, clip));
}

/** Number of move frames sampled (= totalFrames, at least 1). */
export function moveFrameCount(move: Pick<MoveData, 'totalFrames'>): number {
  return Math.max(1, Math.round(Number.isFinite(move.totalFrames) ? move.totalFrames : 1));
}

/** Tip position per move frame (length = totalFrames) or null when the bone does not exist. */
export function sampleRigTipPath(rig: PosableRig, move: MoveData, clip: AnimationClip | null, tip: TipSpec): Vector3[] | null {
  const node = rig.node(tip.bone);
  if (!node) return null;
  const off = tip.localOffset;
  const out: Vector3[] = [];
  for (let f = 0; f < moveFrameCount(move); f++) {
    poseMoveFrame(rig, move, clip, f);
    const p = off ? _v.set(off[0], off[1], off[2]).applyMatrix4(node.matrixWorld).clone() : new Vector3().setFromMatrixPosition(node.matrixWorld);
    out.push(applyMoveRootMotion(move, f, p));
  }
  return out;
}

const TIP_PATTERNS = [/weapon|sword|blade|katana|tip/i, /(hand[^a-z]*r\b|hand_r|r_hand|righthand|hand\.r|hand_right)/i, /hand/i];

/** Name of the bone used as the "weapon tip" of a GLB rig (weapon bone > right hand > deepest bone). */
export function pickTipBoneName(model: { bones: readonly RigBoneInfo[] }): string | null {
  for (const re of TIP_PATTERNS) {
    const b = model.bones.find((x) => re.test(x.name));
    if (b) return b.name;
  }
  const bones = model.bones.filter((b) => b.isBone);
  const list = bones.length ? bones : model.bones;
  if (!list.length) return null;
  return list.reduce((a, b) => (b.depth > a.depth ? b : a)).name;
}
