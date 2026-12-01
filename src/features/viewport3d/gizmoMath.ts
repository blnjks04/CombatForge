/**
 * Pure math of the hitbox transform gizmo and of bone-attached hitboxes.
 *
 * Proxy convention: the gizmo drives an invisible Object3D ("proxy") that lives in the same space
 * as the hitbox (character root, or the bone/socket frame). At rest the proxy has the hitbox's
 * position/rotation and scale (1,1,1); during a scale drag `proxy.scale` is the factor relative
 * to the hitbox at drag start, converted back with the per-shape scale semantics:
 * - sphere : radius = scale[0]                       -> stays uniform ([r, r, r])
 * - capsule: radius = scale[0], segment = scale[1]   -> X/Z factor scales the radius, the Y factor
 *            scales the TOTAL tip-to-tip length (so a zero-length capsule can still be stretched)
 * - box    : full size = scale                       -> per-axis
 * Rotation is stored as Euler XYZ degrees, unwrapped next to the value at drag start.
 */
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import type { HitboxShape, HitboxVolume, Vec3 } from '../../types/combat';

export type GizmoMode = 'translate' | 'rotate' | 'scale';
export type GizmoSpace = 'world' | 'local';

/** Smallest radius / box edge the gizmo writes (meters). */
export const MIN_HITBOX_SIZE = 0.01;
/**
 * Largest radius / box edge / capsule segment the gizmo writes (meters). The uniform scale
 * handle divides by the grab distance from the centre, so a grab right on the centre can
 * produce huge factors; clamp them to something a hitbox can sensibly be.
 */
export const MAX_HITBOX_SIZE = 20;

const DEG = Math.PI / 180;
const POS_STEP = 1e-4;
const ROT_STEP = 1e-2;
const SCALE_STEP = 1e-4;

export type Quat = [number, number, number, number];

export interface ProxyTransform {
  position: Vec3;
  /** x, y, z, w */
  quaternion: Quat;
  scale: Vec3;
}

export type HitboxTransformPatch = Partial<Pick<HitboxVolume, 'position' | 'rotation' | 'scale'>>;

/** Anything the gizmo can edit: hitboxes and (Phase 4) hurtboxes share shape / transform conventions. */
export type GizmoVolume = Pick<HitboxVolume, 'shape' | 'position' | 'rotation' | 'scale'>;

const roundTo = (v: number, step: number): number => {
  const r = Math.round(v / step) * step;
  // Kill float noise (0.30000000000000004) and negative zero.
  const out = Number(r.toFixed(6));
  return out === 0 ? 0 : out;
};
const finite = (n: number, fallback = 0) => (Number.isFinite(n) ? n : fallback);
const size = (v: number) => roundTo(Math.min(MAX_HITBOX_SIZE, Math.max(MIN_HITBOX_SIZE, v)), SCALE_STEP);

export function quaternionFromEulerDeg(rot: Vec3): Quat {
  const q = new Quaternion().setFromEuler(new Euler(finite(rot[0]) * DEG, finite(rot[1]) * DEG, finite(rot[2]) * DEG, 'XYZ'));
  return [q.x, q.y, q.z, q.w];
}

/** `angle + k*360` closest to `ref` (degrees). */
export function unwrapDegrees(angle: number, ref: number): number {
  return angle + 360 * Math.round((ref - angle) / 360);
}

/**
 * Euler XYZ degrees of a quaternion. With `ref`, picks the representation closest to it: both
 * equivalent XYZ solutions (a, b, c) and (a+180, 180-b, c+180) are unwrapped per angle next to
 * `ref`, and the nearer one wins, so a small drag never flips e.g. [0, 88, 90] to [-180, 92, 270].
 */
export function eulerDegFromQuaternion(q: Quat, ref?: Vec3): Vec3 {
  const e = new Euler().setFromQuaternion(new Quaternion(q[0], q[1], q[2], q[3]).normalize(), 'XYZ');
  const deg: Vec3 = [e.x / DEG, e.y / DEG, e.z / DEG];
  if (!ref) return deg;
  const unwrap = (v: Vec3): Vec3 => [unwrapDegrees(v[0], ref[0]), unwrapDegrees(v[1], ref[1]), unwrapDegrees(v[2], ref[2])];
  const a = unwrap(deg);
  const b = unwrap([deg[0] + 180, 180 - deg[1], deg[2] + 180]);
  const dist = (v: Vec3) => Math.abs(v[0] - ref[0]) + Math.abs(v[1] - ref[1]) + Math.abs(v[2] - ref[2]);
  return dist(b) < dist(a) - 1e-9 ? b : a;
}

/** Rest transform of the gizmo proxy for a hitbox (same space as the hitbox). */
export function hitboxToProxy(hb: Pick<HitboxVolume, 'position' | 'rotation'>): ProxyTransform {
  return {
    position: [finite(hb.position[0]), finite(hb.position[1]), finite(hb.position[2])],
    quaternion: quaternionFromEulerDeg(hb.rotation),
    scale: [1, 1, 1],
  };
}

/** The factor that moved furthest from 1 (the axis being dragged; all equal for the uniform handle). */
export function dominantFactor(...factors: number[]): number {
  let best = 1;
  let dev = 0;
  for (const f of factors) {
    const a = Math.abs(finite(f, 1));
    if (Math.abs(a - 1) > dev) {
      dev = Math.abs(a - 1);
      best = a;
    }
  }
  return best;
}

/** New `scale` for a hitbox of `shape` after a gizmo scale factor (see the module doc). */
export function scaleFromGizmo(shape: HitboxShape, start: Vec3, factor: Vec3): Vec3 {
  const k: Vec3 = [Math.abs(finite(factor[0], 1)), Math.abs(finite(factor[1], 1)), Math.abs(finite(factor[2], 1))];
  if (shape === 'sphere') {
    const r = size(Math.abs(finite(start[0])) * dominantFactor(...k));
    return [r, r, r];
  }
  if (shape === 'capsule') {
    const r0 = Math.abs(finite(start[0]));
    const len0 = Math.max(0, finite(start[1]));
    const r = size(r0 * dominantFactor(k[0], k[2]));
    const len = Math.abs(k[1] - 1) < 1e-9 ? len0 : Math.max(0, (len0 + 2 * r0) * k[1] - 2 * r);
    return [r, roundTo(Math.min(MAX_HITBOX_SIZE, len), SCALE_STEP), r];
  }
  return [0, 1, 2].map((i) => size(Math.abs(finite(start[i])) * k[i])) as Vec3;
}

/**
 * Patch for `updateHitbox` from the proxy state during a drag in `mode`. Only the property the
 * mode edits is written, so e.g. a translate drag never re-encodes the Euler angles.
 */
export function gizmoPatch(mode: GizmoMode, start: GizmoVolume, proxy: ProxyTransform): HitboxTransformPatch {
  if (mode === 'translate') {
    return { position: proxy.position.map((v) => roundTo(finite(v), POS_STEP)) as Vec3 };
  }
  if (mode === 'rotate') {
    const deg = eulerDegFromQuaternion(proxy.quaternion, start.rotation);
    return { rotation: deg.map((v) => roundTo(v, ROT_STEP)) as Vec3 };
  }
  return { scale: scaleFromGizmo(start.shape, start.scale, proxy.scale) };
}

const sameVec = (a: Vec3, b: Vec3) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

/** True when applying `patch` would change the hitbox. */
export function patchChangesHitbox(hb: Pick<HitboxVolume, 'position' | 'rotation' | 'scale'>, patch: HitboxTransformPatch): boolean {
  return (
    (!!patch.position && !sameVec(patch.position, hb.position)) ||
    (!!patch.rotation && !sameVec(patch.rotation, hb.rotation)) ||
    (!!patch.scale && !sameVec(patch.scale, hb.scale))
  );
}

// ----------------------------------------------------------------------------- bone space

const _p = new Vector3();
const _q = new Quaternion();
const _s = new Vector3();
const _one = new Vector3(1, 1, 1);
const _inv = new Matrix4();

/**
 * The bone's world matrix with its scale removed. Attached hitboxes are authored in METERS in the
 * bone's position/orientation frame, regardless of the rig's import scale (fitScale, cm rigs).
 */
export function rigidMatrix(m: Matrix4, out: Matrix4 = new Matrix4()): Matrix4 {
  m.decompose(_p, _q, _s);
  return out.compose(_p, _q, _one);
}

/**
 * Frame of a bone-attached hitbox in CHARACTER-ROOT space:
 * inverse(characterRootWorld) x rigid(boneWorld).
 */
export function boneAttachMatrix(characterRootWorld: Matrix4, boneWorld: Matrix4, out: Matrix4 = new Matrix4()): Matrix4 {
  _inv.copy(characterRootWorld).invert();
  rigidMatrix(boneWorld, out);
  return out.premultiply(_inv);
}

/** Hitbox local transform (position + Euler XYZ degrees; scale is shape data, not part of the frame). */
export function hitboxLocalMatrix(hb: Pick<HitboxVolume, 'position' | 'rotation'>, out: Matrix4 = new Matrix4()): Matrix4 {
  const q = quaternionFromEulerDeg(hb.rotation);
  return out.compose(
    _p.set(finite(hb.position[0]), finite(hb.position[1]), finite(hb.position[2])),
    _q.set(q[0], q[1], q[2], q[3]),
    _one,
  );
}

/** Where an attached hitbox ends up in character-root space: attachFrame x hitboxLocal. */
export function attachedHitboxMatrix(
  attachFrame: Matrix4,
  hb: Pick<HitboxVolume, 'position' | 'rotation'>,
  out: Matrix4 = new Matrix4(),
): Matrix4 {
  hitboxLocalMatrix(hb, out);
  return out.premultiply(attachFrame);
}

const _m = new Matrix4();
const _e = new Euler();

/**
 * The hitbox re-expressed in character-root space for an attach frame (bone/socket matrix in
 * root space): position/rotation = attachFrame x local; shape data (scale) is unchanged.
 */
export function hitboxInFrame<T extends Pick<HitboxVolume, 'position' | 'rotation'>>(hb: T, attachFrame: Matrix4): T {
  attachedHitboxMatrix(attachFrame, hb, _m).decompose(_p, _q, _s);
  _e.setFromQuaternion(_q, 'XYZ');
  return { ...hb, position: [_p.x, _p.y, _p.z], rotation: [_e.x / DEG, _e.y / DEG, _e.z / DEG] };
}
