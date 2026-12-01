/**
 * Phase 4: which ANIMATION time the viewport shows at a gameplay frame (lib/animWarp).
 *
 * Gameplay frames stay authoritative (hitboxes, windows, root motion). `move.animSpeed` only warps
 * the animation that is displayed:
 * - GLB rig: clip time = `sourceTimeAtFrame(move, frame)` (incl. `clipBinding.startTimeSec`),
 *   clamped to the clip duration. Absent fields → exactly `frame / 60` (the pre-v3 mapping).
 * - Procedural mannequin: pose frame = `sourceTimeAtFrame({animSpeed}, frame) × 60` (the binding's
 *   start time is a clip offset and does not apply). No segments → exactly `frame`.
 */
import type { MoveData } from '../../types/combat';
import { DEFAULT_FPS } from '../../lib/constants';
import { sourceTimeAtFrame } from '../../lib/animWarp';

export function hasAnimWarp(move: Pick<MoveData, 'animSpeed'> | null | undefined): boolean {
  return !!move?.animSpeed && move.animSpeed.length > 0;
}

/** Frame of the procedural motion shown at gameplay `frame` (identity without anim speed segments). */
export function poseFrameAt(move: Pick<MoveData, 'animSpeed'> | null | undefined, frame: number): number {
  if (!move || !hasAnimWarp(move)) return frame;
  return sourceTimeAtFrame({ animSpeed: move.animSpeed }, frame) * DEFAULT_FPS;
}

/** Clip time (seconds) shown at gameplay `frame`, clamped to [0, duration]. */
export function clipTimeForMove(
  move: Pick<MoveData, 'animSpeed' | 'clipBinding'> | null | undefined,
  frame: number,
  durationSec: number,
): number {
  const d = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
  const f = Number.isFinite(frame) ? frame : 0;
  const t = move ? sourceTimeAtFrame(move, f) : f / DEFAULT_FPS;
  return t < 0 ? 0 : t > d ? d : t;
}
