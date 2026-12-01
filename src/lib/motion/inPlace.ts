/**
 * Root delta of a clip bone and in-place playback: the ONE definition used by root motion extraction
 * (`motionAsset.ts`), the viewport (`TimelineClipPlayer`), the bone sampler for collision and the tip-speed probe,
 * so "what was extracted" and "what is removed from the displayed clip" cannot disagree.
 *
 * Space: "rig space" = the clip player's root (the `custom-rig` wrapper: fit-scaled meters, +Z = glTF forward), i.e.
 * the character root the viewport moves with `move.rootMotion`.
 *
 * Definition. Let B(t) be the bone's rig-space transform and B₀ = B(t₀) at the reference time t₀ (the clip time shown
 * at move frame 0). The bone's delta is the horizontal rigid transform D = T(offset) · R_y(θ) with
 *   θ      = twist about +Y of the rotation B(t)·B₀⁻¹ (three.js angle; studio yaw ψ = −θ, i.e. + = turned right),
 *   offset = p_h(t) − R_y(θ) · p_h(t₀)      (p_h = bone position with y = 0),
 * so D carries the bone's frame-0 position onto its current horizontal position and turns it by θ. In-place playback
 * shows D⁻¹ · B(t): the bone keeps its height, tilt and twist about other axes, loses its horizontal travel and yaw.
 */
import { type AnimationClip, Matrix4, type Object3D, Quaternion, Vector3 } from 'three';
import type { MoveData } from '../../types/combat';
import { clipTimeForMove } from '../../features/viewport3d/animTime';

export interface RootDelta {
  /** Rig-space horizontal offset (meters): x, z. */
  dx: number;
  dz: number;
  /** Studio yaw in degrees (+ = turned right), wrapped to (−180, 180]. */
  yawDeg: number;
}

export interface InPlaceSpec {
  /** Bone whose travel is removed. */
  bone: string;
  /** Clip time (seconds) of the reference pose (the clip time shown at move frame 0). */
  refTimeSec: number;
}

const RAD = 180 / Math.PI;
const _q0 = new Quaternion();
const _q1 = new Quaternion();
const _p0 = new Vector3();
const _p1 = new Vector3();
const _s = new Vector3();
const _m = new Matrix4();
const _m2 = new Matrix4();

/** Wraps degrees into (−180, 180]. */
export function wrapDeg180(d: number): number {
  let x = ((d + 180) % 360 + 360) % 360 - 180;
  if (x === -180) x = 180;
  return x + 0;
}

/** Twist angle (radians, three.js convention: + = counter-clockwise seen from above) of `q` about +Y. */
export function twistAngleY(q: Quaternion): number {
  if (Math.abs(q.y) < 1e-12 && Math.abs(q.w) < 1e-12) return 0; // pure 180° swing about a horizontal axis
  return 2 * Math.atan2(q.y, q.w);
}

/** Delta of a bone between its reference and current rig-space matrices (see the file comment). */
export function measureRootDelta(ref: Matrix4, cur: Matrix4): RootDelta {
  ref.decompose(_p0, _q0, _s);
  cur.decompose(_p1, _q1, _s);
  const rel = _q1.multiply(_q0.invert()); // cur · ref⁻¹
  const theta = twistAngleY(rel);
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  // R_y(θ) · (x, z): x' = c·x + s·z, z' = −s·x + c·z
  const rx = c * _p0.x + s * _p0.z;
  const rz = -s * _p0.x + c * _p0.z;
  return { dx: _p1.x - rx + 0, dz: _p1.z - rz + 0, yawDeg: wrapDeg180(-theta * RAD) };
}

/** The rigid transform D = T(dx, 0, dz) · R_y(−yaw) of a delta. */
export function rootDeltaMatrix(d: RootDelta, out: Matrix4 = new Matrix4()): Matrix4 {
  out.makeRotationY((-d.yawDeg * Math.PI) / 180);
  out.setPosition(d.dx, 0, d.dz);
  return out;
}

/** Rig-space matrix of `node` (relative to `root`); world matrices must be up to date. */
export function rigSpaceMatrix(root: Object3D, node: Object3D, out: Matrix4 = new Matrix4()): Matrix4 {
  return out.copy(root.matrixWorld).invert().multiply(node.matrixWorld);
}

/**
 * Removes the bone's delta relative to `ref` from the current pose (updates `node`'s local transform and the world
 * matrices under `root`). World matrices must be up to date on entry. Returns the delta that was removed.
 */
export function applyInPlace(root: Object3D, node: Object3D, ref: Matrix4): RootDelta {
  const cur = rigSpaceMatrix(root, node, _m);
  const d = measureRootDelta(ref, cur);
  // B' = D⁻¹ · B ; local = parentRig⁻¹ · B'
  const target = rootDeltaMatrix(d, _m2).invert().multiply(cur);
  const parent = node.parent;
  const local = parent ? rigSpaceMatrix(root, parent, new Matrix4()).invert().multiply(target) : target;
  local.decompose(node.position, node.quaternion, node.scale);
  node.updateMatrixWorld(true);
  return d;
}

/**
 * In-place spec for `move` playing `clip`, or null (clip plays as authored): only when the move's clip binding names
 * this clip AND carries `rootMotionBone`. Absent field → null → playback unchanged.
 */
export function inPlaceSpecFor(
  move: Pick<MoveData, 'clipBinding' | 'animSpeed'> | null | undefined,
  clip: Pick<AnimationClip, 'name' | 'duration'> | null | undefined,
): InPlaceSpec | null {
  const b = move?.clipBinding;
  if (!b || !b.rootMotionBone || !clip || b.clipName !== clip.name) return null;
  return { bone: b.rootMotionBone, refTimeSec: clipTimeForMove(move, 0, clip.duration) };
}
