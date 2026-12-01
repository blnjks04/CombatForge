import type { MoveData } from '../types/combat';
import { clamp, lastFrame } from './combatMath';

/**
 * Move-length helpers shared by the inspector (Total Frames field) and the viewport
 * ("fit move to clip"). Moved here from `features/inspector/inspectorLogic.ts` (which re-exports
 * them for compatibility) so features do not import each other's internals.
 */

/** Hard limits for a move's length (frames). */
export const MIN_TOTAL_FRAMES = 1;
export const MAX_TOTAL_FRAMES = 600;

/**
 * Applies a new `totalFrames` to a (draft) move and keeps every frame range valid:
 * - windows / hitboxes are clamped into [0, total-1] (start <= end),
 * - windows that start after the new last frame are dropped,
 * - when the move GROWS, windows anchored to the old last frame (e.g. recovery,
 *   cancel windows "until the end") are extended to the new last frame,
 * - explicit combo-link cancel overrides are clamped to [1, total],
 * - v3 ranges (anim speed, hurtbox windows, charge hold frame, tracking / warp frames) are clamped
 *   into [0, total-1] (root motion and cues keep their pre-v3 behaviour: untouched).
 * Mutates `move` in place (use inside `mutateMove` / immer `produce`).
 */
export function applyTotalFrames(move: MoveData, nextTotal: number): void {
  const total = Math.round(clamp(Number.isFinite(nextTotal) ? nextTotal : 1, MIN_TOTAL_FRAMES, MAX_TOTAL_FRAMES));
  const oldLast = lastFrame(move);
  const newLast = total - 1;
  const growing = newLast > oldLast;
  move.totalFrames = total;

  move.windows = move.windows.filter((w) => Math.min(w.startFrame, w.endFrame) <= newLast);
  for (const w of move.windows) {
    let start = Math.min(w.startFrame, w.endFrame);
    let end = Math.max(w.startFrame, w.endFrame);
    if (growing && end === oldLast) end = newLast;
    start = clamp(start, 0, newLast);
    end = clamp(end, start, newLast);
    w.startFrame = start;
    w.endFrame = end;
  }

  for (const h of move.hitboxes) {
    const start = clamp(Math.min(h.startFrame, h.endFrame), 0, newLast);
    const end = clamp(Math.max(h.startFrame, h.endFrame), start, newLast);
    h.startFrame = start;
    h.endFrame = end;
  }

  for (const l of move.nextCombos) {
    if (typeof l.cancelFrame === 'number') l.cancelFrame = clamp(Math.round(l.cancelFrame), 1, total);
  }

  // v3 ranges (only present when authored; absent fields are left untouched)
  const clampRange = (r: { startFrame: number; endFrame: number }) => {
    const start = clamp(Math.min(r.startFrame, r.endFrame), 0, newLast);
    r.endFrame = clamp(Math.max(r.startFrame, r.endFrame), start, newLast);
    r.startFrame = start;
  };
  move.animSpeed?.forEach(clampRange);
  move.hurtboxWindows?.forEach(clampRange);
  if (move.charge) move.charge.holdFrame = clamp(move.charge.holdFrame, 0, newLast);
  if (move.targeting) {
    move.targeting.trackUntilFrame = clamp(move.targeting.trackUntilFrame, 0, newLast);
    if (move.targeting.warp) clampRange(move.targeting.warp);
  }
}
