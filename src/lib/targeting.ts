/**
 * Phase 4 targeting (pure): turn-toward-target tracking and motion warping on top of the authored
 * root motion. Coordinates follow features/feel/rootMotion.ts (§10.2): attacker root at the origin
 * facing +Z at frame 0, right = −X, yaw > 0 = turn RIGHT (three.js rotation.y = −yaw),
 *   forward(ψ) = (−sin ψ, 0, cos ψ),   right(ψ) = (−cos ψ, 0, −sin ψ).
 *
 * Model (move.targeting present AND a target given):
 * - Heading ψ(t) = authored root-motion yaw ψ_rm(t) + tracking yaw τ(t).
 * - Tracking: for t ∈ [0, trackUntilFrame] τ turns toward the bearing of the target from the
 *   CURRENT root position at most turnRateDegPerSec/60 degrees per frame, never overshooting.
 *   trackUntilFrame = 0 → no tracking.
 * - Warp: at t = warp.startFrame the horizontal distance D to the target is measured. If
 *   D <= maxMeters and the authored forward motion inside [warp.startFrame, warp.endFrame] is
 *   W > 0, every forward increment inside that range is multiplied by
 *       k = clamp((D − stopDistance) / W, 0, MAX_WARP_SCALE)
 *   (k = 0 when already inside stopDistance: never pushed backwards; MAX_WARP_SCALE = 3: never
 *   stretched more than 3×). Lateral motion and yaw are not scaled. Otherwise no warp (scale null).
 *   The attacker then ends ≈ stopDistance from the target when it moves straight at it.
 * - Integration: SUBSTEPS per frame, midpoint heading; deterministic.
 * Without move.targeting or without a target the result is EXACTLY evaluateRootMotion(move, frame).
 */
import type { MoveData, TargetingSettings, Vec3 } from '../types/combat';
import { type RootMotionSample, evaluateRootMotion, segmentProgress } from '../features/feel/rootMotion';
import { clamp } from './combatMath';

export const MAX_WARP_SCALE = 3;
export const TARGETING_SUBSTEPS = 16;

/** Target in the attacker's frame-0 space (only x / z are used). */
export interface TargetPoint {
  position: Vec3;
}

export interface TargetedRootMotionSample extends RootMotionSample {
  /** Yaw added by tracking (degrees, + = right); included in `yawDeg`. */
  trackingYawDeg: number;
  /** Forward scale applied inside the warp range, or null when no warp happened (yet). */
  warpScale: number | null;
}

const DEG = Math.PI / 180;
const nz = (v: number) => v + 0;
const num = (v: unknown, fb = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fb);

/** Wraps degrees into (−180, 180]. */
export function wrapDeg(a: number): number {
  const r = ((((a + 180) % 360) + 360) % 360) - 180;
  return r === -180 ? 180 : r;
}

/** Heading (deg, + = right of +Z) of the direction from `from` to `to`; 0 when they coincide. */
export function bearingDeg(from: Vec3, to: Vec3): number {
  const dx = to[0] - from[0];
  const dz = to[2] - from[2];
  if (Math.abs(dx) < 1e-12 && Math.abs(dz) < 1e-12) return 0;
  return nz(Math.atan2(-dx, dz) / DEG);
}

/** Yaw after turning from `currentYawDeg` toward `targetYawDeg` for `frames` frames at `turnRateDegPerSec` (no overshoot). */
export function integrateFacing(currentYawDeg: number, targetYawDeg: number, turnRateDegPerSec: number, frames: number): number {
  const maxTurn = (Math.max(0, num(turnRateDegPerSec)) / 60) * Math.max(0, num(frames));
  const err = wrapDeg(targetYawDeg - currentYawDeg);
  return currentYawDeg + clamp(err, -maxTurn, maxTurn);
}

/** Warp scale for a measured distance (see the file header); null = no warp. */
export function computeWarpScale(
  authoredForwardMeters: number,
  distanceMeters: number,
  warp: Pick<NonNullable<TargetingSettings['warp']>, 'maxMeters' | 'stopDistance'>,
): number | null {
  if (!(authoredForwardMeters > 1e-6) || !(distanceMeters <= num(warp.maxMeters))) return null;
  return clamp((distanceMeters - Math.max(0, num(warp.stopDistance))) / authoredForwardMeters, 0, MAX_WARP_SCALE);
}

type RMMove = Pick<MoveData, 'rootMotion' | 'targeting'>;

interface Integrator {
  sample(): TargetedRootMotionSample;
  advanceTo(t: number): void;
}

function createIntegrator(move: RMMove, targeting: TargetingSettings, target: TargetPoint): Integrator {
  const segs = move.rootMotion ?? [];
  const omega = Math.max(0, num(targeting.turnRateDegPerSec)) / 60;
  const trackUntil = Math.max(0, num(targeting.trackUntilFrame));
  const w = targeting.warp;
  const ws = w ? Math.min(num(w.startFrame), num(w.endFrame)) : 0;
  const we = w ? ws + Math.max(1, Math.max(num(w.startFrame), num(w.endFrame)) - ws) : 0;
  const tgt = target.position;
  const rmYaw = (t: number) => {
    let h = 0;
    for (const s of segs) if (s.yawDeg) h += num(s.yawDeg) * segmentProgress(s, t);
    return h;
  };
  const local = (u: number, v: number): [number, number] => {
    let dF = 0;
    let dL = 0;
    for (const s of segs) {
      if (!s.forwardMeters && !s.lateralMeters) continue;
      const dp = segmentProgress(s, v) - segmentProgress(s, u);
      dF += num(s.forwardMeters) * dp;
      dL += num(s.lateralMeters) * dp;
    }
    return [dF, dL];
  };
  let t = 0;
  let x = 0;
  let z = 0;
  let tau = 0;
  let k: number | null = null;
  let warpDecided = !w;
  const decideWarp = () => {
    warpDecided = true;
    if (!w) return;
    const D = Math.hypot(tgt[0] - x, tgt[2] - z);
    k = computeWarpScale(local(ws, we)[0], D, w);
  };
  const step = (u: number, v: number) => {
    if (!warpDecided && u >= ws - 1e-12) decideWarp();
    let turn = 0;
    if (u < trackUntil && omega > 0) {
      const span = Math.min(v, trackUntil) - u;
      const err = wrapDeg(bearingDeg([x, 0, z], tgt) - (rmYaw(u) + tau));
      turn = clamp(err, -omega * span, omega * span);
    }
    const mid = (u + v) / 2;
    const heading = (rmYaw(mid) + tau + turn / 2) * DEG;
    tau += turn;
    let [dF, dL] = local(u, v);
    if (k !== null && mid >= ws && mid <= we) dF *= k;
    if (dF !== 0 || dL !== 0) {
      const sn = Math.sin(heading);
      const cs = Math.cos(heading);
      x += -dF * sn - dL * cs;
      z += dF * cs - dL * sn;
    }
  };
  return {
    advanceTo(to: number) {
      const end = Math.max(0, to);
      const h = 1 / TARGETING_SUBSTEPS;
      while (t < end - 1e-12) {
        const next = Math.min(end, (Math.floor(t * TARGETING_SUBSTEPS + 1e-9) + 1) * h);
        step(t, next);
        t = next;
      }
      if (!warpDecided && t >= ws - 1e-12) decideWarp();
    },
    sample() {
      return { offset: [nz(x), 0, nz(z)], yawDeg: nz(rmYaw(t) + tau), trackingYawDeg: nz(tau), warpScale: k };
    },
  };
}

/**
 * Root position + yaw at `frame` with tracking and warp applied (see the file header).
 * `move.targeting` absent or no target → exactly `evaluateRootMotion(move, frame)` (+ trackingYawDeg 0, warpScale null).
 */
export function evaluateTargetedRootMotion(move: RMMove, frame: number, target?: TargetPoint | null): TargetedRootMotionSample {
  if (!move.targeting || !target) return { ...evaluateRootMotion(move, frame), trackingYawDeg: 0, warpScale: null };
  const it = createIntegrator(move, move.targeting, target);
  it.advanceTo(Number.isFinite(frame) ? Math.max(0, frame) : 0);
  return it.sample();
}

/** Samples at every integer frame 0..totalFrames-1 in one pass (cheap path for guides / per-frame yaw curves). */
export function sampleTargetedPath(move: RMMove & Pick<MoveData, 'totalFrames'>, target?: TargetPoint | null): TargetedRootMotionSample[] {
  const T = Math.max(1, Math.round(move.totalFrames));
  if (!move.targeting || !target) return Array.from({ length: T }, (_, f) => ({ ...evaluateRootMotion(move, f), trackingYawDeg: 0, warpScale: null }));
  const it = createIntegrator(move, move.targeting, target);
  const out: TargetedRootMotionSample[] = [];
  for (let f = 0; f < T; f++) {
    it.advanceTo(f);
    out.push(it.sample());
  }
  return out;
}
