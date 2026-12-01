/**
 * Ripple editing on the timeline (Alt + drag a range edge). Pure: always computed from the
 * snapshot taken at pointer-down, so a gesture can grow, shrink and come back without losing any
 * data (lib/phaseEdit insertFrames / removeFrames do the frame bookkeeping for every range, cue,
 * charge / targeting frame and link cancel frame of the move).
 *
 * A range edge is a BOUNDARY between two frames:
 * - end edge of [s, e]   = boundary before frame e+1;  start edge = boundary before frame s.
 * - moving a boundary LATER by d inserts d frames there; every range ENDING right before the
 *   boundary stretches (like phaseEdit.resizePhase: the phase window, its hitboxes, armor covering
 *   it …), everything after shifts later. On a start edge that lengthens the previous phase.
 * - moving it EARLIER by d removes the d frames right before the boundary (the end of the dragged
 *   range for an end edge, the end of the previous phase for a start edge); everything after shifts
 *   earlier. The dragged range always keeps at least one frame; a start edge stops at frame 0.
 */
import type { MoveData } from '../../types/combat';
import { insertFrames, removeFrames } from '../../lib/phaseEdit';

export type RippleItemKind = 'window' | 'hitbox' | 'rootMotion' | 'animSpeed' | 'hurtboxWindow';

interface Ranged {
  id: string;
  startFrame: number;
  endFrame: number;
}

function listsOf(m: MoveData): Ranged[][] {
  return [m.windows, m.hitboxes, m.rootMotion ?? [], m.animSpeed ?? [], m.hurtboxWindows ?? []];
}

export function findRippleItem(move: MoveData, kind: RippleItemKind, id: string): Ranged | undefined {
  const list: Ranged[] =
    kind === 'window'
      ? move.windows
      : kind === 'hitbox'
        ? move.hitboxes
        : kind === 'rootMotion'
          ? (move.rootMotion ?? [])
          : kind === 'animSpeed'
            ? (move.animSpeed ?? [])
            : (move.hurtboxWindows ?? []);
  return list.find((r) => r.id === id);
}

/**
 * Inserts `count` frames before frame `boundary` (0..totalFrames) and stretches every range that
 * ended at `boundary - 1` over them (phaseEdit.resizePhase semantics at an arbitrary boundary).
 */
export function insertAtBoundary(move: MoveData, boundary: number, count: number): MoveData {
  const next = insertFrames(move, boundary, count);
  const added = next.totalFrames - Math.round(move.totalFrames);
  if (added <= 0) return next;
  const endedBefore = new Set<string>();
  for (const list of listsOf(move)) for (const r of list) if (Math.max(r.startFrame, r.endFrame) === boundary - 1) endedBefore.add(r.id);
  for (const list of listsOf(next)) for (const r of list) if (endedBefore.has(r.id)) r.endFrame += added;
  return next;
}

/**
 * Ripple-moves an edge of item `id` by `delta` frames, starting from `snapshot` (the move at
 * pointer-down). Returns a new move (the snapshot is never mutated); unchanged copy when the item is
 * missing or delta is 0.
 */
export function rippleEdge(snapshot: MoveData, kind: RippleItemKind, id: string, edge: 'start' | 'end', delta: number): MoveData {
  const item = findRippleItem(snapshot, kind, id);
  const d = Math.round(Number.isFinite(delta) ? delta : 0);
  if (!item || d === 0) return structuredClone(snapshot) as MoveData;
  const s = Math.min(item.startFrame, item.endFrame);
  const e = Math.max(item.startFrame, item.endFrame);
  if (edge === 'end') {
    if (d > 0) return insertAtBoundary(snapshot, e + 1, d);
    const n = Math.min(-d, e - s);
    return n > 0 ? removeFrames(snapshot, e - n + 1, n) : (structuredClone(snapshot) as MoveData);
  }
  if (d > 0) return insertAtBoundary(snapshot, s, d);
  const n = Math.min(-d, s);
  return n > 0 ? removeFrames(snapshot, s - n, n) : (structuredClone(snapshot) as MoveData);
}
