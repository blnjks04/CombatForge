import type { MoveData, Vec3 } from '../../types/combat';

/*
 * Camera shake (Phase 3, Worker B). Pure & deterministic in (move, frame, opts) so scrubbing
 * reproduces exactly the same shake.
 *
 * Trauma model
 * - Every `camera_shake` cue adds trauma  T = intensity · (1 - (frame - cue.frame) / D)
 *   for cue.frame <= frame < cue.frame + D, D = cue.durationFrames (default SHAKE_DEFAULT_DURATION).
 * - Every landed hit in `opts.impactFrames` adds an impact kick with
 *   T0 = min(IMPACT_MAX, IMPACT_BASE + IMPACT_PER_HITSTOP · hitstopFrames), decaying linearly over
 *   D = max(IMPACT_MIN_DURATION, hitstopFrames + IMPACT_MIN_DURATION) frames.
 * - trauma = min(1, Σ T); the shake amplitude is trauma² (small hits stay subtle, big ones punch).
 * - offset / rotation = amplitude · max · noise_k(frame), where noise_k is smooth seeded 1-D value
 *   noise (one independent channel per axis) in [-1, 1]. `scale` multiplies offset & rotation;
 *   scale 0 disables the shake entirely.
 * Outside every cue / impact duration the result equals ZERO_SHAKE exactly.
 */

export interface ShakeSample {
  /** Camera position offset in meters (camera-local or world, consumer decides; small values). */
  offset: Vec3;
  /** Small camera rotation offsets in radians (pitch, yaw, roll). */
  rotation: Vec3;
  /** Current trauma 0..1 (useful for HUD / vignette). */
  trauma: number;
}

export const ZERO_SHAKE: ShakeSample = Object.freeze({ offset: [0, 0, 0], rotation: [0, 0, 0], trauma: 0 }) as ShakeSample;

export interface CameraShakeOptions {
  /** Frames at which hits landed (e.g. viewport hit events' contact frames). */
  impactFrames?: number[];
  /** Noise seed (default 1). */
  seed?: number;
  /** Global multiplier (0 disables). Default 1. */
  scale?: number;
}

/** Default duration (frames) of a camera_shake cue without `durationFrames`. */
export const SHAKE_DEFAULT_DURATION = 12;
export const IMPACT_BASE = 0.3;
export const IMPACT_PER_HITSTOP = 0.04;
export const IMPACT_MAX = 0.75;
export const IMPACT_MIN_DURATION = 8;
/** Max camera offset per axis at trauma 1 (meters). */
export const SHAKE_MAX_OFFSET: Vec3 = [0.07, 0.05, 0.03];
/** Max camera rotation per axis at trauma 1 (radians: pitch, yaw, roll). */
export const SHAKE_MAX_ROTATION: Vec3 = [0.025, 0.025, 0.045];
/** Noise lattice points per frame (~0.45 at 60 fps ≈ 27 Hz). */
const NOISE_FREQ = 0.45;

// ----------------------------------------------------------------------------- noise

/** 32-bit integer hash → [-1, 1). */
function hash(n: number, seed: number): number {
  let h = Math.imul(n | 0, 0x27d4eb2d) ^ Math.imul(seed | 0, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 0x80000000 - 1;
}

/** Smooth 1-D value noise in [-1, 1] (smoothstep between hashed lattice values). */
export function smoothNoise(t: number, seed: number): number {
  const i = Math.floor(t);
  const f = t - i;
  const u = f * f * (3 - 2 * f);
  const a = hash(i, seed);
  const b = hash(i + 1, seed);
  return a + (b - a) * u;
}

// ----------------------------------------------------------------------------- trauma

/** Trauma (0..1) at `frame`, before squaring. */
export function getShakeTrauma(
  move: Pick<MoveData, 'feedbackCues' | 'hitstopFrames'>,
  frame: number,
  impactFrames: readonly number[] = [],
): number {
  if (!Number.isFinite(frame)) return 0;
  let t = 0;
  for (const c of move.feedbackCues ?? []) {
    if (c.type !== 'camera_shake') continue;
    const d = c.durationFrames !== undefined && Number.isFinite(c.durationFrames) && c.durationFrames > 0 ? c.durationFrames : SHAKE_DEFAULT_DURATION;
    const age = frame - c.frame;
    if (age < 0 || age >= d) continue;
    t += Math.max(0, Number.isFinite(c.intensity) ? c.intensity : 0) * (1 - age / d);
  }
  if (impactFrames.length) {
    const hs = Math.max(0, Number.isFinite(move.hitstopFrames) ? move.hitstopFrames : 0);
    const t0 = Math.min(IMPACT_MAX, IMPACT_BASE + IMPACT_PER_HITSTOP * hs);
    const d = Math.max(IMPACT_MIN_DURATION, hs + IMPACT_MIN_DURATION);
    for (const h of impactFrames) {
      const age = frame - h;
      if (!Number.isFinite(age) || age < 0 || age >= d) continue;
      t += t0 * (1 - age / d);
    }
  }
  return Math.min(1, t);
}

export function evaluateCameraShake(
  move: Pick<MoveData, 'feedbackCues' | 'hitstopFrames'>,
  frame: number,
  opts: CameraShakeOptions = {},
): ShakeSample {
  const scale = opts.scale ?? 1;
  const trauma = getShakeTrauma(move, frame, opts.impactFrames);
  if (trauma <= 0 || !(scale !== 0 && Number.isFinite(scale))) return { offset: [0, 0, 0], rotation: [0, 0, 0], trauma: 0 };
  const seed = Math.round(opts.seed ?? 1);
  const amp = trauma * trauma * scale;
  const t = frame * NOISE_FREQ;
  const ch = (k: number) => smoothNoise(t + k * 17.31, seed * 7919 + k * 104729);
  return {
    offset: [amp * SHAKE_MAX_OFFSET[0] * ch(0), amp * SHAKE_MAX_OFFSET[1] * ch(1), amp * SHAKE_MAX_OFFSET[2] * ch(2)],
    rotation: [amp * SHAKE_MAX_ROTATION[0] * ch(3), amp * SHAKE_MAX_ROTATION[1] * ch(4), amp * SHAKE_MAX_ROTATION[2] * ch(5)],
    trauma,
  };
}
