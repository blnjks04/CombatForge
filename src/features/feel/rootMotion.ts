import type { MoveData, RootMotionEasing, RootMotionSegment, Vec3 } from '../../types/combat';

/*
 * Root motion evaluation (Phase 3, Worker B). Pure & deterministic in (move, frame), so
 * scrubbing, the viewport, Duel Arena and the exporters all agree.
 *
 * Exact definition
 * ----------------
 * Coordinates: the character root starts at the origin facing +Z (three.js world). Its RIGHT is -X.
 * Yaw ψ (degrees) > 0 = turned RIGHT (clockwise seen from above); apply as `rotation.y = -ψ·π/180`.
 * At heading ψ the character's axes in world space are
 *     forward(ψ) = (-sin ψ, 0,  cos ψ)        right(ψ) = (-cos ψ, 0, -sin ψ)
 *
 * Segment i (frames s_i..e_i, normalised so s_i <= e_i) has progress
 *     p_i(τ) = ease_i( clamp((τ - s_i) / max(1, e_i - s_i), 0, 1) )
 * i.e. 0 at/before s_i, 1 at/after e_i (a one-frame segment s == e ramps over [s, s+1]).
 * Easings (`applyEasing`): linear t · ease_in t² · ease_out 1-(1-t)² · ease_in_out quadratic in-out.
 * All of them map 0 -> 0, 1 -> 1 and are monotonic.
 *
 * Heading:   ψ(τ) = Σ_i yawDeg_i · p_i(τ)                  (overlapping segments accumulate)
 * Offset:    offset(f) = ∫_0^f Σ_i ( F_i·forward(ψ(τ)) + L_i·right(ψ(τ)) ) · p_i'(τ) dτ
 *            (F = forwardMeters, L = lateralMeters): translation is integrated along the CURRENT
 *            heading, so forward + yaw in one segment produces an arc.
 *
 * Numerics: the frame axis is split at every segment start / end. Intervals where no yawing
 * segment is in progress have a constant heading and are integrated EXACTLY (a straight
 * forward segment ends at exactly +Z·F). Intervals with a turn are integrated with the midpoint
 * rule at ROOT_MOTION_SUBSTEPS sub-steps per frame (error ≪ 1 mm for authored values).
 * `frame` may be fractional; non-finite / negative frames evaluate as frame 0 (= zero motion),
 * frames after every segment's end return the full accumulated motion. `y` is always 0.
 */

export interface RootMotionSample {
  /** three.js world-space displacement (meters) relative to the frame-0 root. */
  offset: Vec3;
  /** Accumulated yaw in degrees, > 0 = turned right. */
  yawDeg: number;
}

export const ZERO_ROOT_MOTION: RootMotionSample = Object.freeze({ offset: [0, 0, 0], yawDeg: 0 }) as RootMotionSample;

/** Midpoint-rule sub-steps per frame inside intervals where the heading changes. */
export const ROOT_MOTION_SUBSTEPS = 16;

const DEG = Math.PI / 180;
const clamp01 = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
/** Turns -0 into 0 so results compare cleanly. */
const nz = (v: number) => v + 0;

/** Maps linear progress t in [0,1] through an easing curve. */
export function applyEasing(t: number, easing: RootMotionEasing): number {
  const x = clamp01(Number.isFinite(t) ? t : 0);
  switch (easing) {
    case 'ease_in':
      return x * x;
    case 'ease_out':
      return 1 - (1 - x) * (1 - x);
    case 'ease_in_out':
      return x < 0.5 ? 2 * x * x : 1 - 2 * (1 - x) * (1 - x);
    case 'linear':
    default:
      return x;
  }
}

interface NormSeg {
  s: number;
  /** Effective end: s + max(1, e - s). */
  end: number;
  span: number;
  fwd: number;
  lat: number;
  yaw: number;
  easing: RootMotionEasing;
}

function normalize(seg: RootMotionSegment): NormSeg {
  const a = num(seg.startFrame);
  const b = num(seg.endFrame);
  const s = Math.min(a, b);
  const span = Math.max(1, Math.max(a, b) - s);
  return { s, end: s + span, span, fwd: num(seg.forwardMeters), lat: num(seg.lateralMeters), yaw: num(seg.yawDeg), easing: seg.easing };
}

const progressOf = (g: NormSeg, tau: number) => applyEasing((tau - g.s) / g.span, g.easing);

/** Eased progress (0..1) of one segment at `frame` (fractional allowed). */
export function segmentProgress(seg: RootMotionSegment, frame: number): number {
  return progressOf(normalize(seg), Number.isFinite(frame) ? frame : 0);
}

/** Accumulated root motion at `frame`. */
export function evaluateRootMotion(move: Pick<MoveData, 'rootMotion'>, frame: number): RootMotionSample {
  const list = move.rootMotion;
  const f = Number.isFinite(frame) ? Math.max(0, frame) : 0;
  if (!list || list.length === 0) return { offset: [0, 0, 0], yawDeg: 0 };
  const segs = list.map(normalize);

  const heading = (tau: number) => {
    let h = 0;
    for (const g of segs) if (g.yaw !== 0) h += g.yaw * progressOf(g, tau);
    return h;
  };

  // breakpoints inside [0, f]
  const cuts = new Set<number>([0, f]);
  for (const g of segs) {
    if (g.s > 0 && g.s < f) cuts.add(g.s);
    if (g.end > 0 && g.end < f) cuts.add(g.end);
  }
  const pts = [...cuts].sort((a, b) => a - b);

  let x = 0;
  let z = 0;
  /** Adds a character-local displacement (forward, right) at heading `hDeg`. */
  const addLocal = (dF: number, dL: number, hDeg: number) => {
    if (dF === 0 && dL === 0) return;
    const sn = Math.sin(hDeg * DEG);
    const cs = Math.cos(hDeg * DEG);
    x += -dF * sn - dL * cs;
    z += dF * cs - dL * sn;
  };

  for (let k = 0; k < pts.length - 1; k++) {
    const a = pts[k];
    const b = pts[k + 1];
    if (b <= a) continue;
    const active = segs.filter((g) => g.s < b && g.end > a);
    if (active.length === 0) continue;
    const moving = active.filter((g) => g.fwd !== 0 || g.lat !== 0);
    if (moving.length === 0) continue; // pure yaw in this interval: heading changes, position does not
    const turning = active.some((g) => g.yaw !== 0);
    const steps = turning ? Math.max(1, Math.ceil((b - a) * ROOT_MOTION_SUBSTEPS)) : 1;
    const dt = (b - a) / steps;
    for (let i = 0; i < steps; i++) {
      const u = a + i * dt;
      const v = i === steps - 1 ? b : u + dt;
      let dF = 0;
      let dL = 0;
      for (const g of moving) {
        const dp = progressOf(g, v) - progressOf(g, u);
        dF += g.fwd * dp;
        dL += g.lat * dp;
      }
      addLocal(dF, dL, turning ? heading((u + v) / 2) : heading(a));
    }
  }

  return { offset: [nz(x), 0, nz(z)], yawDeg: nz(heading(f)) };
}

/** Root motion at the end of the move (last frame). */
export function totalRootMotion(move: Pick<MoveData, 'rootMotion' | 'totalFrames'>): RootMotionSample {
  return evaluateRootMotion(move, Math.max(0, move.totalFrames - 1));
}

/**
 * Character-space reading of a sample (for UI): forward = +Z, right = -X of the frame-0 root.
 * Purely a presentation helper; `offset` stays the source of truth.
 */
export function toCharacterSpace(sample: RootMotionSample): { forward: number; right: number; yawDeg: number } {
  return { forward: nz(sample.offset[2]), right: nz(-sample.offset[0]), yawDeg: sample.yawDeg };
}
