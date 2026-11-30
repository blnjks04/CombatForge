/**
 * vfx_spark cues in the Studio viewport: pure, frame-deterministic burst layout (Phase 3-2).
 *
 * Each `vfx_spark` cue becomes a short additive particle burst living for `durationFrames`
 * (default SPARK_DEFAULT_DURATION) from its frame. Its origin, in WORLD space (root motion
 * included), is chosen in this order:
 * 1. the dummy contact point of a hit landing within ±SPARK_HIT_SNAP frames of the cue,
 * 2. the weapon tip of the procedural mannequin at the cue frame,
 * 3. the centre of a hitbox active at the cue frame (custom GLB rig: no procedural blade),
 * 4. a point in front of the chest.
 * Particle k of a burst: hashed direction (upward biased), speed scaled by intensity, gravity.
 */
import { Matrix4, Vector3 } from 'three';
import type { FeedbackCue, HitboxVolume, MoveData, Vec3, WeaponArchetype } from '../../types/combat';
import { getFeedbackCues, isFrameInRange } from '../../lib/combatMath';
import type { HitEvent } from './hits';
import type { AttachFramesFn } from './rootMotionFrame';
import { createRootMotionSampler, hasRootMotion } from './rootMotionFrame';
import { computePose } from './pose';
import { getBladeSegment } from './skeleton';
import { getWeaponSpec, getWeaponTipDistance } from './weaponGeometry';

export const SPARK_DEFAULT_DURATION = 14;
export const SPARK_HIT_SNAP = 2;
export const SPARK_PARTICLES = 22;
const GRAVITY = 9.8;
const FALLBACK_LOCAL: Vec3 = [0, 1.2, 0.9];

export interface SparkBurst {
  cueId: string;
  frame: number;
  duration: number;
  intensity: number;
  /** World-space origin. */
  origin: Vec3;
}

export interface SparkLayoutOptions {
  weapon?: WeaponArchetype;
  /** Procedural mannequin shown (weapon tip available). */
  procedural: boolean;
  /** Dummy hits (world space). */
  hits?: readonly HitEvent[];
  /** Root-space attach frames of bone / socket hitboxes (custom rig). */
  attachFrames?: AttachFramesFn;
  /** Apply root motion to the origin (viewport toggle). */
  rootMotion?: boolean;
}

function hitboxCenter(hb: HitboxVolume, frame: number, attachFrames?: AttachFramesFn): Vec3 {
  const m = attachFrames?.(hb)?.(frame);
  if (!m) return [...hb.position] as Vec3;
  const v = new Vector3(hb.position[0], hb.position[1], hb.position[2]).applyMatrix4(m);
  return [v.x, v.y, v.z];
}

/** Root-space origin (before root motion) of a spark at `frame`, or null when a hit point (world) applies. */
function localOrigin(move: MoveData, frame: number, opts: SparkLayoutOptions): Vec3 {
  if (opts.procedural && opts.weapon) {
    const spec = getWeaponSpec(opts.weapon);
    const [, tip] = getBladeSegment(computePose(move, frame), 'R', spec.bladeStart, getWeaponTipDistance(spec));
    return [tip.x, tip.y, tip.z];
  }
  const active = move.hitboxes.find((hb) => isFrameInRange(frame, hb)) ?? move.hitboxes[0];
  return active ? hitboxCenter(active, frame, opts.attachFrames) : [...FALLBACK_LOCAL];
}

/** All spark bursts of the move (sorted by frame). */
export function layoutSparkBursts(move: MoveData, opts: SparkLayoutOptions): SparkBurst[] {
  const cues = getFeedbackCues(move).filter((c: FeedbackCue) => c.type === 'vfx_spark');
  if (!cues.length) return [];
  const rm = opts.rootMotion !== false && hasRootMotion(move) ? createRootMotionSampler(move) : null;
  const tmp = new Vector3();
  return cues
    .map((c) => {
      const frame = Math.max(0, Math.round(c.frame));
      const duration = c.durationFrames && c.durationFrames > 0 ? Math.round(c.durationFrames) : SPARK_DEFAULT_DURATION;
      const intensity = Number.isFinite(c.intensity) ? Math.max(0, c.intensity) : 0.6;
      const hit = opts.hits?.find((h) => Math.abs(h.contactFrame - frame) <= SPARK_HIT_SNAP);
      let origin: Vec3;
      if (hit) origin = [...hit.point] as Vec3;
      else {
        const l = localOrigin(move, frame, opts);
        if (rm) {
          tmp.set(l[0], l[1], l[2]).applyMatrix4(rm(frame) as Matrix4);
          origin = [tmp.x, tmp.y, tmp.z];
        } else origin = l;
      }
      return { cueId: c.id, frame, duration, intensity, origin };
    })
    .sort((a, b) => a.frame - b.frame);
}

/** Bursts visible at `frame` with their age in frames. */
export function activeSparkBursts(bursts: readonly SparkBurst[], frame: number): { burst: SparkBurst; age: number }[] {
  const out: { burst: SparkBurst; age: number }[] = [];
  for (const b of bursts) {
    const age = frame - b.frame;
    if (age >= 0 && age < b.duration) out.push({ burst: b, age });
  }
  return out;
}

function hash01(n: number): number {
  let h = Math.imul(n | 0, 0x27d4eb2d);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h ^= h >>> 13;
  return (h >>> 0) / 0xffffffff;
}

/** Position of particle `k` of a burst `age` frames old (world space). */
export function sparkParticlePosition(burst: SparkBurst, k: number, age: number, out: Vec3 = [0, 0, 0]): Vec3 {
  const seed = (burst.frame + 1) * 7919 + k * 104729;
  const theta = hash01(seed) * Math.PI * 2;
  const up = 0.15 + hash01(seed + 1) * 0.85; // upward bias
  const horiz = Math.sqrt(Math.max(0, 1 - up * up));
  const speed = (1.4 + hash01(seed + 2) * 1.8) * (0.6 + 0.4 * Math.min(1.5, burst.intensity));
  const t = age / 60;
  out[0] = burst.origin[0] + Math.cos(theta) * horiz * speed * t;
  out[1] = burst.origin[1] + up * speed * t - 0.5 * GRAVITY * t * t;
  out[2] = burst.origin[2] + Math.sin(theta) * horiz * speed * t;
  return out;
}
