/**
 * Phase 4 hurtboxes (pure): default body volume, low-profile reshaping during moves, and hitbox
 * vs hurtbox tests shared by the viewport and the Duel.
 *
 * Conventions: same shape / scale rules as HitboxVolume (sphere radius = scale[0]; capsule radius =
 * scale[0], segment = scale[1] along local +Y; box full size = scale), Euler XYZ degrees, owner root
 * space (feet on y = 0, facing +Z). To test against a hitbox (attacker root space) a hurtbox is first
 * PLACED: owner root at `placement.position` turned by `placement.yawDeg` (+ = right, three.js
 * rotation.y = −yaw), e.g. DUMMY_HURTBOX_PLACEMENT for the Studio training dummy.
 *
 * Geometry reuses features/viewport3d/collision.ts (`intersectHitboxCapsule`, exact for every hitbox
 * shape vs a capsule / sphere). That module uses three.js math classes (Vector3 / Quaternion, no
 * rendering), so this file depends on three transitively. Box hurtboxes: a sphere / capsule hitbox is
 * tested symmetrically through the same function; box vs box uses a separating-axis test here.
 */
import type { HitboxVolume, HurtboxVolume, HurtboxWindow, MoveData, Vec3 } from '../types/combat';
import {
  type Capsule,
  type CollisionResult,
  getHitboxCapsuleSegment,
  intersectHitboxCapsule,
} from '../features/viewport3d/collision';
import { clamp } from './combatMath';
import { DUMMY } from './constants';
import { DEFAULT_HURTBOX_HEIGHT, DEFAULT_HURTBOX_RADIUS, FEEL_LIMITS } from './feelDefaults';

export type { Capsule, CollisionResult };

export const DEFAULT_HURTBOX_ID = '__default_body';

/** Owner root placement in the attacker's (hitbox) space. */
export interface HurtboxPlacement {
  position: Vec3;
  /** Owner facing, degrees, + = turned right from +Z. Default 0. */
  yawDeg?: number;
}

/** The Studio training dummy: at DUMMY.position, facing the attacker (−Z, yaw 180). */
export const DUMMY_HURTBOX_PLACEMENT: Readonly<HurtboxPlacement> = Object.freeze({ position: DUMMY.position, yawDeg: 180 });

const DEG = Math.PI / 180;
const nz = (v: number) => v + 0;
const f0 = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** The single default body capsule (radius 0.35, height 1.8, feet at y = 0); placed at DUMMY it equals getDummyCapsule(). */
export function defaultHurtbox(): HurtboxVolume {
  const r = DEFAULT_HURTBOX_RADIUS;
  const h = Math.max(DEFAULT_HURTBOX_HEIGHT, 2 * r);
  return {
    id: DEFAULT_HURTBOX_ID,
    name: 'Body',
    shape: 'capsule',
    position: [0, h / 2, 0],
    rotation: [0, 0, 0],
    scale: [r, h - 2 * r, r],
    damageMultiplier: 1,
  };
}

/** Authored volumes, or `[defaultHurtbox()]` when none are authored (undefined / empty). */
export function resolveHurtboxes(volumes?: readonly HurtboxVolume[] | null): HurtboxVolume[] {
  return volumes && volumes.length ? [...volumes] : [defaultHurtbox()];
}

// ------------------------------------------------------------------------------------ windows

/** Hurtbox windows of `move` covering `frame` (floored, inclusive ranges). */
export function getActiveHurtboxWindows(move: Pick<MoveData, 'hurtboxWindows'>, frame: number): HurtboxWindow[] {
  const f = Math.floor(Number.isFinite(frame) ? frame : 0);
  return (move.hurtboxWindows ?? []).filter((w) => f >= Math.min(w.startFrame, w.endFrame) && f <= Math.max(w.startFrame, w.endFrame));
}

/**
 * Combined scale at `frame`: product of the active windows' heightScale / radiusScale (each and the
 * product clamped to FEEL_LIMITS.hurtboxScale 0.2..1.5); {1, 1} when none is active.
 */
export function hurtboxScaleAt(move: Pick<MoveData, 'hurtboxWindows'>, frame: number): { heightScale: number; radiusScale: number } {
  const L = FEEL_LIMITS.hurtboxScale;
  let h = 1;
  let r = 1;
  for (const w of getActiveHurtboxWindows(move, frame)) {
    h *= clamp(Number.isFinite(w.heightScale) ? w.heightScale : 1, L.min, L.max);
    r *= clamp(Number.isFinite(w.radiusScale) ? w.radiusScale : 1, L.min, L.max);
  }
  return { heightScale: clamp(h, L.min, L.max), radiusScale: clamp(r, L.min, L.max) };
}

/**
 * Scales one volume anchored at the FEET (owner y = 0): position y × heightScale, position x/z ×
 * radiusScale; sphere radius × radiusScale; capsule: total height (segment + 2r) × heightScale,
 * radius × radiusScale (radius shrinks to fit when the capsule would be shorter than 2r); box:
 * width/depth × radiusScale, height × heightScale. Assumes upright volumes (rotation is kept).
 */
export function scaleHurtbox(v: HurtboxVolume, heightScale: number, radiusScale: number): HurtboxVolume {
  if (heightScale === 1 && radiusScale === 1) return v;
  const [px, py, pz] = v.position;
  const position: Vec3 = [px * radiusScale, py * heightScale, pz * radiusScale];
  let scale: Vec3;
  if (v.shape === 'sphere') scale = [v.scale[0] * radiusScale, v.scale[1], v.scale[2]];
  else if (v.shape === 'capsule') {
    const r = Math.max(0, v.scale[0]);
    const H = (Math.max(0, v.scale[1]) + 2 * r) * heightScale;
    const r2 = Math.min(r * radiusScale, H / 2);
    scale = [r2, Math.max(0, H - 2 * r2), v.scale[2] * radiusScale];
  } else scale = [v.scale[0] * radiusScale, v.scale[1] * heightScale, v.scale[2] * radiusScale];
  return { ...v, position, scale };
}

/** Volumes reshaped by the move's hurtbox windows at `frame`; returns the SAME array when no window is active. */
export function applyHurtboxWindows(volumes: HurtboxVolume[], move: Pick<MoveData, 'hurtboxWindows'>, frame: number): HurtboxVolume[] {
  if (!move.hurtboxWindows || move.hurtboxWindows.length === 0) return volumes;
  const { heightScale, radiusScale } = hurtboxScaleAt(move, frame);
  if (heightScale === 1 && radiusScale === 1) return volumes;
  return volumes.map((v) => scaleHurtbox(v, heightScale, radiusScale));
}

// ------------------------------------------------------------------------------------ rotation math

type M3 = [number, number, number, number, number, number, number, number, number]; // row-major

/** three.js Euler 'XYZ' (degrees) → rotation matrix (row-major). */
function eulerToMatrix(e: Vec3): M3 {
  const [x, y, z] = [f0(e[0]) * DEG, f0(e[1]) * DEG, f0(e[2]) * DEG];
  const a = Math.cos(x), b = Math.sin(x), c = Math.cos(y), d = Math.sin(y), ce = Math.cos(z), f = Math.sin(z);
  const ae = a * ce, af = a * f, be = b * ce, bf = b * f;
  return [c * ce, -c * f, d, af + be * d, ae - bf * d, -b * c, bf - ae * d, be + af * d, a * c];
}

/** Rotation matrix → three.js Euler 'XYZ' (degrees). */
function matrixToEuler(m: M3): Vec3 {
  const y = Math.asin(clamp(m[2], -1, 1));
  let x: number;
  let z: number;
  if (Math.abs(m[2]) < 0.9999999) {
    x = Math.atan2(-m[5], m[8]);
    z = Math.atan2(-m[1], m[0]);
  } else {
    x = Math.atan2(m[7], m[4]);
    z = 0;
  }
  return [nz(x / DEG), nz(y / DEG), nz(z / DEG)];
}

function mul(a: M3, b: M3): M3 {
  const r = new Array(9).fill(0) as M3;
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
  return r;
}

/** Hurtbox in the attacker's space (see HurtboxPlacement). yaw 0 → only translated (exact). */
export function placeHurtbox(v: HurtboxVolume, placement: HurtboxPlacement): HurtboxVolume {
  const yaw = f0(placement.yawDeg);
  const [ox, oy, oz] = placement.position;
  const [x, y, z] = v.position;
  if (yaw === 0) return { ...v, position: [x + ox, y + oy, z + oz] };
  const s = Math.sin(yaw * DEG);
  const c = Math.cos(yaw * DEG);
  const position: Vec3 = [nz(x * c - z * s + ox), y + oy, nz(x * s + z * c + oz)];
  // three.js rotation.y = −yaw composed (world = Ry(−yaw) · local)
  const ry: M3 = [c, 0, -s, 0, 1, 0, s, 0, c];
  const rotation = matrixToEuler(mul(ry, eulerToMatrix(v.rotation)));
  return { ...v, position, rotation };
}

// ------------------------------------------------------------------------------------ collision

/** Capsule (segment + radius) of a sphere / capsule volume in its own space; null for boxes. */
export function volumeToCapsule(v: Pick<HurtboxVolume, 'shape' | 'position' | 'rotation' | 'scale'>): Capsule | null {
  if (v.shape === 'sphere') {
    const p: Vec3 = [f0(v.position[0]), f0(v.position[1]), f0(v.position[2])];
    return { a: p, b: [...p] as Vec3, radius: Math.max(0, f0(v.scale[0])) };
  }
  if (v.shape === 'capsule') {
    const [a, b] = getHitboxCapsuleSegment(v);
    return { a, b, radius: Math.max(0, f0(v.scale[0])) };
  }
  return null;
}

function asHitbox(v: Pick<HurtboxVolume, 'id' | 'name' | 'shape' | 'position' | 'rotation' | 'scale'>): HitboxVolume {
  return { id: v.id, name: v.name, shape: v.shape, startFrame: 0, endFrame: 0, position: v.position, rotation: v.rotation, scale: v.scale, damageMultiplier: 1, poiseMultiplier: 1 };
}

interface OBB {
  c: Vec3;
  axes: [Vec3, Vec3, Vec3];
  h: Vec3;
}

function toOBB(v: Pick<HurtboxVolume, 'position' | 'rotation' | 'scale'>): OBB {
  const m = eulerToMatrix(v.rotation);
  return {
    c: [f0(v.position[0]), f0(v.position[1]), f0(v.position[2])],
    axes: [
      [m[0], m[3], m[6]],
      [m[1], m[4], m[7]],
      [m[2], m[5], m[8]],
    ],
    h: [Math.abs(f0(v.scale[0])) / 2, Math.abs(f0(v.scale[1])) / 2, Math.abs(f0(v.scale[2])) / 2],
  };
}

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Box vs box (separating axis theorem). distance = largest separation (> 0) or −smallest penetration. */
function boxVsBox(hit: OBB, hurt: OBB): CollisionResult {
  const axes: Vec3[] = [...hit.axes, ...hurt.axes];
  for (const a of hit.axes) for (const b of hurt.axes) axes.push(cross(a, b));
  const d: Vec3 = [hurt.c[0] - hit.c[0], hurt.c[1] - hit.c[1], hurt.c[2] - hit.c[2]];
  let sep = -Infinity;
  for (const L of axes) {
    const len = Math.sqrt(dot(L, L));
    if (len < 1e-9) continue;
    const n: Vec3 = [L[0] / len, L[1] / len, L[2] / len];
    const ra = hit.h[0] * Math.abs(dot(hit.axes[0], n)) + hit.h[1] * Math.abs(dot(hit.axes[1], n)) + hit.h[2] * Math.abs(dot(hit.axes[2], n));
    const rb = hurt.h[0] * Math.abs(dot(hurt.axes[0], n)) + hurt.h[1] * Math.abs(dot(hurt.axes[1], n)) + hurt.h[2] * Math.abs(dot(hurt.axes[2], n));
    sep = Math.max(sep, Math.abs(dot(d, n)) - ra - rb);
  }
  // contact point: hitbox centre clamped into the hurt box
  const rel: Vec3 = [hit.c[0] - hurt.c[0], hit.c[1] - hurt.c[1], hit.c[2] - hurt.c[2]];
  const p: Vec3 = [...hurt.c] as Vec3;
  hurt.axes.forEach((ax, i) => {
    const t = clamp(dot(rel, ax), -hurt.h[i], hurt.h[i]);
    p[0] += ax[0] * t;
    p[1] += ax[1] * t;
    p[2] += ax[2] * t;
  });
  return { hit: sep <= 1e-9, distance: sep, point: p };
}

/**
 * Hitbox vs one hurtbox, both already in the SAME space (place the hurtbox first).
 * Sphere / capsule hurtbox → collision.ts `intersectHitboxCapsule` (bit-identical to today's dummy
 * test for the default capsule); box hurtbox vs sphere / capsule hitbox → the same function with
 * the roles swapped (point lies on the hitbox surface); box vs box → separating axes.
 */
export function intersectHitboxHurtbox(hitbox: HitboxVolume, hurtbox: HurtboxVolume): CollisionResult {
  const cap = volumeToCapsule(hurtbox);
  if (cap) return intersectHitboxCapsule(hitbox, cap);
  const hitCap = volumeToCapsule(hitbox);
  if (hitCap) return intersectHitboxCapsule(asHitbox(hurtbox), hitCap);
  return boxVsBox(toOBB(hitbox), toOBB(hurtbox));
}

export interface HurtboxHit {
  volume: HurtboxVolume;
  /** Index in the input `volumes`. */
  index: number;
  result: CollisionResult;
  damageMultiplier: number;
}

/**
 * Tests a hitbox (attacker root space) against owner-space hurtbox volumes placed by `placement`
 * (default: no transform). `best` = the overlapped volume with the HIGHEST damageMultiplier
 * (weak point wins; ties → deepest overlap, then lower index); null when nothing overlaps.
 */
export function testHitboxAgainstHurtboxes(
  hitbox: HitboxVolume,
  volumes: readonly HurtboxVolume[],
  placement?: HurtboxPlacement | null,
): { best: HurtboxHit | null; hits: HurtboxHit[] } {
  const hits: HurtboxHit[] = [];
  volumes.forEach((v, index) => {
    const placed = placement ? placeHurtbox(v, placement) : v;
    const result = intersectHitboxHurtbox(hitbox, placed);
    if (result.hit) hits.push({ volume: v, index, result, damageMultiplier: Number.isFinite(v.damageMultiplier) ? v.damageMultiplier : 1 });
  });
  let best: HurtboxHit | null = null;
  for (const h of hits) {
    if (
      !best ||
      h.damageMultiplier > best.damageMultiplier ||
      (h.damageMultiplier === best.damageMultiplier && h.result.distance < best.result.distance)
    )
      best = h;
  }
  return { best, hits };
}
