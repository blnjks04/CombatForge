/**
 * Root motion in the Studio viewport (Phase 3-2, integration).
 *
 * `CharacterRoot` moves the whole character group (mannequin / GLB rig, trails, hitboxes, gizmo)
 * by `evaluateRootMotion(move, frame)`; the training dummy stays in the world. Everything that
 * tests hitboxes against the dummy (hits.ts via useViewportData, HUD, popups, dummy reaction,
 * camera-shake impact frames) must therefore see the hitboxes in WORLD space:
 *
 *     world = RM(frame) x attach(frame) x hitboxLocal
 *
 * where RM = translate(offset) x rotateY(-yawDeg) (ARCHITECTURE §10.2) and attach is the bone /
 * socket frame in character-root space (identity for root hitboxes). Moves without root motion
 * keep the exact previous code path (no per-frame sampling).
 */
import { Matrix4, Quaternion, Vector3 } from 'three';
import type { HitboxVolume, MoveData } from '../../types/combat';
import { evaluateRootMotion, type RootMotionSample } from '../feel/rootMotion';
import type { AttachFrameAt } from './collision';

const DEG = Math.PI / 180;
const _p = new Vector3();
const _q = new Quaternion();
const _one = new Vector3(1, 1, 1);
const _up = new Vector3(0, 1, 0);

/** True when the move has at least one root motion segment that moves or turns the character. */
export function hasRootMotion(move: Pick<MoveData, 'rootMotion'> | null | undefined): boolean {
  return !!move?.rootMotion?.some((s) => [s.forwardMeters, s.lateralMeters, s.yawDeg].some((v) => Number.isFinite(v) && v !== 0));
}

/** Character-root transform of a root motion sample: translate(offset) x rotateY(-yaw). */
export function rootMotionMatrix(sample: RootMotionSample, out: Matrix4 = new Matrix4()): Matrix4 {
  _p.set(sample.offset[0], sample.offset[1], sample.offset[2]);
  _q.setFromAxisAngle(_up, -sample.yawDeg * DEG);
  return out.compose(_p, _q, _one);
}

/** Root motion matrix of `move` at an integer `frame`, memoised per move (frame -> matrix). */
export function createRootMotionSampler(move: Pick<MoveData, 'rootMotion'>): (frame: number) => Matrix4 {
  const cache = new Map<number, Matrix4>();
  return (frame) => {
    let m = cache.get(frame);
    if (!m) {
      m = rootMotionMatrix(evaluateRootMotion(move, frame));
      cache.set(frame, m);
    }
    return m;
  };
}

export type AttachFramesFn = (hb: HitboxVolume) => AttachFrameAt | undefined;

/**
 * Wraps per-hitbox attach frames (character-root space) so they return WORLD frames that include
 * the move's root motion. Returns `attachFrames` unchanged when the move has no root motion (or
 * `enabled` is false: in-place preview), so the old frame-independent fast path is kept.
 */
export function withRootMotion(
  move: Pick<MoveData, 'rootMotion'>,
  attachFrames: AttachFramesFn | undefined,
  enabled = true,
): AttachFramesFn | undefined {
  if (!enabled || !hasRootMotion(move)) return attachFrames;
  const rm = createRootMotionSampler(move);
  return (hb) => {
    const inner = attachFrames?.(hb);
    if (!inner) return (frame) => rm(frame);
    return (frame) => {
      const a = inner(frame);
      return a ? new Matrix4().multiplyMatrices(rm(frame), a) : rm(frame);
    };
  };
}

/** "1.20 m · 15°" style readout of a root motion sample (distance from the origin, yaw). */
export function formatRootMotionReadout(sample: RootMotionSample): string {
  const d = Math.hypot(sample.offset[0], sample.offset[2]);
  const yaw = Math.round(sample.yawDeg);
  return `${d.toFixed(2)} m · ${yaw === 0 ? 0 : yaw}°`;
}
