/**
 * Fits studio root motion segments (`RootMotionSegment[]`, features/feel/rootMotion `evaluateRootMotion`) to a sampled
 * root path. Pure math, no three.js scene graph.
 *
 * Input: per move frame f = 0..N−1 the root's three.js offset (x, z, meters, frame-0 root space: +Z forward, −X right)
 * and the accumulated studio yaw (degrees, + = right, UNWRAPPED), with frame 0 = (0, 0, 0).
 *
 * Model: consecutive, non-overlapping segments [s, e] (segment k+1 starts on the frame segment k ends). For a segment
 * starting at heading ψs with yaw change Y and easing E, `evaluateRootMotion` gives, at progress u = E((f − s)/(e − s)),
 *   heading ψs + Y·u,   offset(s) + F·A(u) + L·B(u),
 *   A(u) = ∫₀ᵘ forward(ψs + Y·v) dv,   B(u) = ∫₀ᵘ right(ψs + Y·v) dv   (closed form below).
 * Y is fixed by the samples at s and e and (F, L) by solving A(1)·F + B(1)·L = offset(e) − offset(s), so every segment
 * lands exactly on the sampled end point and errors never accumulate. The easing is the one of ROOT_MOTION_EASINGS with
 * the smallest error inside the segment. Segments are grown greedily from the start: each one is the longest that
 * stays within the tolerance (position meters AND yaw degrees). Still stretches produce no segment.
 * The reported error compares `evaluateRootMotion` of the ROUNDED result with the samples, frame by frame.
 */
import type { RootMotionEasing, RootMotionSegment } from '../../types/combat';
import { ROOT_MOTION_EASINGS } from '../constants';
import { createId } from '../id';
import { applyEasing, evaluateRootMotion } from '../../features/feel/rootMotion';

export interface RootPathSample {
  /** three.js x offset (meters); the character's right is −X at yaw 0. */
  x: number;
  /** three.js z offset (meters); forward at yaw 0. */
  z: number;
  /** Accumulated yaw (degrees, + = turned right), unwrapped. */
  yawDeg: number;
}

export interface RootMotionFitOptions {
  /** Max position deviation per segment (meters). Default 0.01. */
  toleranceMeters?: number;
  /** Max yaw deviation per segment (degrees). Default 1. */
  toleranceDeg?: number;
  /** Id factory for the segments (default createId('rm')). */
  makeId?: () => string;
}

export interface RootMotionFitError {
  /** Max / RMS distance between evaluateRootMotion and the samples over every frame (meters). */
  maxMeters: number;
  rmsMeters: number;
  /** Max / RMS yaw deviation (degrees). */
  maxYawDeg: number;
  rmsYawDeg: number;
  /** Frame of the largest position deviation. */
  worstFrame: number;
}

export interface RootMotionFitResult {
  segments: RootMotionSegment[];
  error: RootMotionFitError;
  toleranceMeters: number;
  toleranceDeg: number;
}

const DEG = Math.PI / 180;
const r4 = (v: number) => Math.round(v * 1e4) / 1e4 + 0;
const r2 = (v: number) => Math.round(v * 100) / 100 + 0;

/** ∫₀ᵘ sin(a + y·v) dv and ∫₀ᵘ cos(a + y·v) dv (radians). */
function integrals(a: number, y: number, u: number): { is: number; ic: number } {
  if (Math.abs(y) < 1e-9) return { is: Math.sin(a) * u, ic: Math.cos(a) * u };
  return { is: (Math.cos(a) - Math.cos(a + y * u)) / y, ic: (Math.sin(a + y * u) - Math.sin(a)) / y };
}

/** three.js displacement (x, z) of local (F, L) integrated over progress [0, u] at heading a + y·v. */
function displacement(F: number, L: number, a: number, y: number, u: number): [number, number] {
  const { is, ic } = integrals(a, y, u);
  // forward(ψ) = (−sin ψ, cos ψ), right(ψ) = (−cos ψ, −sin ψ)   (x, z)
  return [-F * is - L * ic, F * ic - L * is];
}

interface SegFit {
  F: number;
  L: number;
  Y: number;
  easing: RootMotionEasing;
  /** max(posErr / tolM, yawErr / tolD) over the segment's frames (evaluation stops early once it exceeds 1). */
  score: number;
}

function fitSegment(p: readonly RootPathSample[], s: number, e: number, tolM: number, tolD: number): SegFit | null {
  const a = p[s].yawDeg * DEG;
  const Yd = p[e].yawDeg - p[s].yawDeg;
  const y = Yd * DEG;
  const dx = p[e].x - p[s].x;
  const dz = p[e].z - p[s].z;
  const { is, ic } = integrals(a, y, 1);
  // [−is −ic; ic −is] · [F; L] = [dx; dz]
  const det = is * is + ic * ic;
  const degenerate = det < 1e-6;
  if (degenerate && Math.hypot(dx, dz) > tolM) return null; // a full turn with travel cannot be one segment
  const F = degenerate ? 0 : (-is * dx + ic * dz) / det;
  const L = degenerate ? 0 : (-ic * dx - is * dz) / det;
  let best: SegFit | null = null;
  for (const easing of ROOT_MOTION_EASINGS) {
    let score = 0;
    // Stop as soon as this easing is worse than the best so far or out of tolerance (only "≤ 1" matters to callers).
    for (let f = s + 1; f < e && score < Math.min(best?.score ?? Infinity, 1 + 1e-9); f++) {
      const u = applyEasing((f - s) / (e - s), easing);
      const [ox, oz] = displacement(F, L, a, y, u);
      const pe = Math.hypot(p[s].x + ox - p[f].x, p[s].z + oz - p[f].z);
      const ye = Math.abs(p[s].yawDeg + Yd * u - p[f].yawDeg);
      score = Math.max(score, pe / tolM, ye / tolD);
    }
    if (!best || score < best.score) best = { F, L, Y: Yd, easing, score };
  }
  return best;
}

/** Last frame ≥ s such that every sample from s to it stays within a quarter tolerance of p[s]. */
function stillUntil(p: readonly RootPathSample[], s: number, tolM: number, tolD: number): number {
  let f = s;
  while (f + 1 < p.length) {
    const q = p[f + 1];
    if (Math.hypot(q.x - p[s].x, q.z - p[s].z) > tolM * 0.25 || Math.abs(q.yawDeg - p[s].yawDeg) > tolD * 0.25) break;
    f++;
  }
  return f;
}

/** Deviation of `segments` (via evaluateRootMotion) from the samples. */
export function rootMotionFitError(segments: readonly RootMotionSegment[], p: readonly RootPathSample[]): RootMotionFitError {
  let max = 0;
  let sum = 0;
  let maxY = 0;
  let sumY = 0;
  let worst = 0;
  const move = { rootMotion: segments as RootMotionSegment[] };
  for (let f = 0; f < p.length; f++) {
    const r = evaluateRootMotion(move, f);
    const d = Math.hypot(r.offset[0] - p[f].x, r.offset[2] - p[f].z);
    const dy = Math.abs(r.yawDeg - p[f].yawDeg);
    if (d > max) {
      max = d;
      worst = f;
    }
    maxY = Math.max(maxY, dy);
    sum += d * d;
    sumY += dy * dy;
  }
  const n = Math.max(1, p.length);
  return { maxMeters: max, rmsMeters: Math.sqrt(sum / n), maxYawDeg: maxY, rmsYawDeg: Math.sqrt(sumY / n), worstFrame: worst };
}

/** Piecewise fit of `samples` (frame 0 must be the origin). Empty input or no motion → no segments. */
export function fitRootMotion(samples: readonly RootPathSample[], opts: RootMotionFitOptions = {}): RootMotionFitResult {
  const tolM = opts.toleranceMeters !== undefined && opts.toleranceMeters > 0 ? opts.toleranceMeters : 0.01;
  const tolD = opts.toleranceDeg !== undefined && opts.toleranceDeg > 0 ? opts.toleranceDeg : 1;
  const makeId = opts.makeId ?? (() => createId('rm'));
  const p = samples;
  const segments: RootMotionSegment[] = [];
  let s = 0;
  while (s < p.length - 1) {
    s = stillUntil(p, s, tolM, tolD);
    if (s >= p.length - 1) break;
    let bestE = -1;
    let bestFit: SegFit | null = null;
    for (let e = s + 1; e < p.length; e++) {
      const fit = fitSegment(p, s, e, tolM, tolD);
      if (fit && fit.score <= 1) {
        bestE = e;
        bestFit = fit;
      }
    }
    if (bestFit) {
      // Do not let a segment swallow the still frames after the motion ends: cut back to where the path arrives.
      let e2 = bestE;
      const end = p[bestE];
      while (e2 - 1 > s) {
        const q = p[e2 - 1];
        if (Math.hypot(q.x - end.x, q.z - end.z) > tolM * 0.25 || Math.abs(q.yawDeg - end.yawDeg) > tolD * 0.25) break;
        e2--;
      }
      if (e2 < bestE) {
        const fit = fitSegment(p, s, e2, tolM, tolD);
        if (fit && fit.score <= 1) {
          bestE = e2;
          bestFit = fit;
        }
      }
    }
    if (!bestFit) {
      // Only possible when one frame turns a full circle while travelling: skip that frame.
      s += 1;
      continue;
    }
    const seg: RootMotionSegment = {
      id: makeId(),
      startFrame: s,
      endFrame: bestE,
      forwardMeters: r4(bestFit.F),
      lateralMeters: r4(bestFit.L),
      yawDeg: r2(bestFit.Y),
      easing: bestFit.easing,
    };
    if (seg.forwardMeters !== 0 || seg.lateralMeters !== 0 || seg.yawDeg !== 0) segments.push(seg);
    s = bestE;
  }
  return { segments, error: rootMotionFitError(segments, p), toleranceMeters: tolM, toleranceDeg: tolD };
}
