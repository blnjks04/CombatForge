/**
 * Pure collision math: hitbox volume vs. the training dummy's vertical capsule.
 *
 * Shapes follow docs/ARCHITECTURE.md:
 * - sphere : radius = scale[0]
 * - capsule: radius = scale[0], segment length = scale[1] along local +Y
 * - box    : full size = scale
 * Rotation is Euler XYZ degrees; positions are in character root space.
 *
 * sphere-capsule is exact; capsule-capsule uses the exact segment-segment
 * distance; box(OBB)-capsule minimizes the (convex) point-to-box distance along
 * the capsule segment, which converges to the exact distance.
 */
import { Euler, type Matrix4, Quaternion, Vector3 } from 'three';
import type { HitboxVolume, Vec3 } from '../../types/combat';
import { DUMMY } from '../../lib/constants';
import { hitboxInFrame } from './gizmoMath';

export interface Capsule {
  /** Segment end points (meters). */
  a: Vec3;
  b: Vec3;
  radius: number;
}

export interface CollisionResult {
  hit: boolean;
  /** Surface separation in meters; <= 0 means overlap. */
  distance: number;
  /** Approximate contact point (on the dummy surface facing the hitbox), character space. */
  point: Vec3;
}

type V = Vec3;

/** Touching surfaces (within floating-point noise) count as contact. */
const CONTACT_EPS = 1e-9;

const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V, b: V): V => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scl = (a: V, s: number): V => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a: V, b: V): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V): number => Math.sqrt(dot(a, a));
const lerp = (a: V, b: V, t: number): V => add(a, scl(sub(b, a), t));
const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t);
const finite = (n: number, fallback = 0) => (Number.isFinite(n) ? n : fallback);

/** The training dummy as a vertical capsule (base on the ground at DUMMY.position). */
export function getDummyCapsule(dummy: { position: Vec3; radius: number; height: number } = DUMMY): Capsule {
  const [x, y, z] = dummy.position;
  const r = Math.max(0, dummy.radius);
  const h = Math.max(dummy.height, 2 * r);
  return { a: [x, y + r, z], b: [x, y + h - r, z], radius: r };
}

/** Closest point on segment ab to point p. */
export function closestPointOnSegment(p: V, a: V, b: V): V {
  const ab = sub(b, a);
  const d = dot(ab, ab);
  if (d < 1e-12) return [...a] as V;
  return lerp(a, b, clamp01(dot(sub(p, a), ab) / d));
}

/** Closest points between segments p1q1 and p2q2 (Ericson, Real-Time Collision Detection 5.1.9). */
export function closestPointsSegmentSegment(p1: V, q1: V, p2: V, q2: V): { c1: V; c2: V; distance: number } {
  const d1 = sub(q1, p1);
  const d2 = sub(q2, p2);
  const r = sub(p1, p2);
  const a = dot(d1, d1);
  const e = dot(d2, d2);
  const f = dot(d2, r);
  const EPS = 1e-12;
  let s: number;
  let t: number;
  if (a <= EPS && e <= EPS) {
    s = 0;
    t = 0;
  } else if (a <= EPS) {
    s = 0;
    t = clamp01(f / e);
  } else {
    const c = dot(d1, r);
    if (e <= EPS) {
      t = 0;
      s = clamp01(-c / a);
    } else {
      const b = dot(d1, d2);
      const denom = a * e - b * b;
      s = denom > EPS ? clamp01((b * f - c * e) / denom) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp01(-c / a);
      } else if (t > 1) {
        t = 1;
        s = clamp01((b - c) / a);
      }
    }
  }
  const c1 = add(p1, scl(d1, s));
  const c2 = add(p2, scl(d2, t));
  return { c1, c2, distance: len(sub(c1, c2)) };
}

function hitboxQuaternion(hb: Pick<HitboxVolume, 'rotation'>): Quaternion {
  const d = Math.PI / 180;
  return new Quaternion().setFromEuler(
    new Euler(finite(hb.rotation[0]) * d, finite(hb.rotation[1]) * d, finite(hb.rotation[2]) * d, 'XYZ'),
  );
}

const toV = (v: Vector3): V => [v.x, v.y, v.z];

/** Contact point on the dummy capsule surface facing `target`. */
function surfacePoint(cap: Capsule, axisPoint: V, target: V): V {
  const dir = sub(target, axisPoint);
  const l = len(dir);
  if (l < 1e-9) return axisPoint;
  return add(axisPoint, scl(dir, Math.min(cap.radius, l) / l));
}

function sphereVsCapsule(center: V, radius: number, cap: Capsule): CollisionResult {
  const onAxis = closestPointOnSegment(center, cap.a, cap.b);
  const distance = len(sub(center, onAxis)) - radius - cap.radius;
  return { hit: distance <= CONTACT_EPS, distance, point: surfacePoint(cap, onAxis, center) };
}

/** World end points of a capsule hitbox's inner segment. */
export function getHitboxCapsuleSegment(hb: Pick<HitboxVolume, 'position' | 'rotation' | 'scale'>): [V, V] {
  const half = Math.max(0, finite(hb.scale[1])) / 2;
  const q = hitboxQuaternion(hb);
  const c = new Vector3(finite(hb.position[0]), finite(hb.position[1]), finite(hb.position[2]));
  const up = new Vector3(0, half, 0).applyQuaternion(q);
  return [toV(c.clone().sub(up)), toV(c.clone().add(up))];
}

function capsuleVsCapsule(hb: HitboxVolume, cap: Capsule): CollisionResult {
  const [p, q] = getHitboxCapsuleSegment(hb);
  const r = Math.max(0, finite(hb.scale[0]));
  const { c1, c2, distance: d } = closestPointsSegmentSegment(p, q, cap.a, cap.b);
  const distance = d - r - cap.radius;
  return { hit: distance <= CONTACT_EPS, distance, point: surfacePoint(cap, c2, c1) };
}

/** Distance from point p (box-local) to an axis-aligned box centered at origin with half extents h. */
function pointBoxDistance(p: V, h: V): { distance: number; closest: V } {
  const closest: V = [
    Math.max(-h[0], Math.min(h[0], p[0])),
    Math.max(-h[1], Math.min(h[1], p[1])),
    Math.max(-h[2], Math.min(h[2], p[2])),
  ];
  return { distance: len(sub(p, closest)), closest };
}

function boxVsCapsule(hb: HitboxVolume, cap: Capsule): CollisionResult {
  const h: V = [Math.abs(finite(hb.scale[0])) / 2, Math.abs(finite(hb.scale[1])) / 2, Math.abs(finite(hb.scale[2])) / 2];
  const q = hitboxQuaternion(hb);
  const qi = q.clone().invert();
  const c = new Vector3(finite(hb.position[0]), finite(hb.position[1]), finite(hb.position[2]));
  const toLocal = (p: V): V => toV(new Vector3(p[0], p[1], p[2]).sub(c).applyQuaternion(qi));
  const a = toLocal(cap.a);
  const b = toLocal(cap.b);
  // dist(point-on-segment(t), box) is convex in t, so a ternary search finds the minimum.
  const f = (t: number) => pointBoxDistance(lerp(a, b, t), h).distance;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 64; i++) {
    const m1 = lo + (hi - lo) / 3;
    const m2 = hi - (hi - lo) / 3;
    if (f(m1) <= f(m2)) hi = m2;
    else lo = m1;
  }
  let t = (lo + hi) / 2;
  // End points can be the exact minimum; compare explicitly.
  if (f(0) < f(t)) t = 0;
  if (f(1) < f(t)) t = 1;
  const segLocal = lerp(a, b, t);
  const { distance: d, closest } = pointBoxDistance(segLocal, h);
  const distance = d - cap.radius;
  const boxWorld = toV(new Vector3(closest[0], closest[1], closest[2]).applyQuaternion(q).add(c));
  const axisWorld = lerp(cap.a, cap.b, t);
  return { hit: distance <= CONTACT_EPS, distance, point: surfacePoint(cap, axisWorld, boxWorld) };
}

/** Intersection test of one hitbox volume against a capsule (defaults to the training dummy). */
export function intersectHitboxCapsule(hb: HitboxVolume, cap: Capsule = getDummyCapsule()): CollisionResult {
  switch (hb.shape) {
    case 'sphere':
      return sphereVsCapsule(
        [finite(hb.position[0]), finite(hb.position[1]), finite(hb.position[2])],
        Math.max(0, finite(hb.scale[0])),
        cap,
      );
    case 'capsule':
      return capsuleVsCapsule(hb, cap);
    case 'box':
      return boxVsCapsule(hb, cap);
    default:
      return { hit: false, distance: Infinity, point: [...cap.a] as V };
  }
}

/**
 * Character-root-space frame of an attached hitbox at a given move frame (bone / socket matrix),
 * or null when the hitbox renders in plain root space at that frame.
 */
export type AttachFrameAt = (frame: number) => Matrix4 | null;

/**
 * First frame in [hb.startFrame .. min(hb.endFrame, untilFrame)] at which the hitbox
 * overlaps the capsule, or null. Root-space hitboxes do not move between frames, so the test
 * is evaluated once (the first overlapping frame is `start`). With `attachFrameAt` (hitboxes
 * attached to an animated bone / socket) every frame of the range is tested with the hitbox
 * transformed into root space.
 */
export function findContactFrame(
  hb: HitboxVolume,
  untilFrame: number,
  cap: Capsule = getDummyCapsule(),
  attachFrameAt?: AttachFrameAt,
): { frame: number; result: CollisionResult } | null {
  const start = Math.max(0, Math.round(hb.startFrame));
  const end = Math.min(Math.round(hb.endFrame), Math.floor(untilFrame));
  if (end < start) return null;
  if (attachFrameAt) {
    for (let f = start; f <= end; f++) {
      const m = attachFrameAt(f);
      const result = intersectHitboxCapsule(m ? hitboxInFrame(hb, m) : hb, cap);
      if (result.hit) return { frame: f, result };
    }
    return null;
  }
  const result = intersectHitboxCapsule(hb, cap);
  return result.hit ? { frame: start, result } : null;
}
