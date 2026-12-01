/**
 * Phase 4 non-destructive timing edits on a MoveData. Pure: every function returns a NEW move
 * (deep copy) and never mutates its input (safe on immer-frozen store objects).
 *
 * Everything frame-based moves together:
 *   ranges    windows, hitboxes, rootMotion, animSpeed, hurtboxWindows, targeting.warp,
 *             targeting.trackUntilFrame (as the range [0, trackUntilFrame])
 *   points    feedbackCues[].frame, charge.holdFrame
 *   boundary  nextCombos[].cancelFrame (target frame 0 replaces this source frame; valid 1..totalFrames)
 * Frames are 0-based and inclusive (lib/combatMath).
 */
import type { MoveData } from '../types/combat';
import { clamp } from './combatMath';
import { MAX_TOTAL_FRAMES, MIN_TOTAL_FRAMES } from './frames';

type RangeKind = 'window' | 'hitbox' | 'rootMotion' | 'animSpeed' | 'hurtboxWindow';

interface Mapper {
  total: number;
  /** New [start, end] or null to drop the item. Input is normalized (start <= end). */
  range(kind: RangeKind, s: number, e: number): [number, number] | null;
  point(p: number): number;
  boundary(b: number): number;
  /** trackUntilFrame (end of the range [0, x]); never dropped. */
  track(e: number): number;
  /** targeting.warp; never dropped (collapses to one frame). */
  warp(s: number, e: number): [number, number];
}

interface Ranged {
  startFrame: number;
  endFrame: number;
}

const total = (m: Pick<MoveData, 'totalFrames'>) => Math.max(1, Math.round(m.totalFrames));

function mapList<T extends Ranged>(list: T[], kind: RangeKind, m: Mapper): T[] {
  const out: T[] = [];
  for (const it of list) {
    const r = m.range(kind, Math.min(it.startFrame, it.endFrame), Math.max(it.startFrame, it.endFrame));
    if (!r) continue;
    it.startFrame = r[0];
    it.endFrame = r[1];
    out.push(it);
  }
  return out;
}

function applyMapper(move: MoveData, m: Mapper): MoveData {
  const out = structuredClone(move) as MoveData;
  out.totalFrames = m.total;
  out.windows = mapList(out.windows, 'window', m);
  out.hitboxes = mapList(out.hitboxes, 'hitbox', m);
  if (out.rootMotion) out.rootMotion = mapList(out.rootMotion, 'rootMotion', m);
  if (out.animSpeed) out.animSpeed = mapList(out.animSpeed, 'animSpeed', m);
  if (out.hurtboxWindows) out.hurtboxWindows = mapList(out.hurtboxWindows, 'hurtboxWindow', m);
  if (out.feedbackCues) for (const c of out.feedbackCues) c.frame = m.point(c.frame);
  if (out.charge) out.charge.holdFrame = m.point(out.charge.holdFrame);
  if (out.targeting) {
    out.targeting.trackUntilFrame = m.track(out.targeting.trackUntilFrame);
    const w = out.targeting.warp;
    if (w) {
      const [s, e] = m.warp(Math.min(w.startFrame, w.endFrame), Math.max(w.startFrame, w.endFrame));
      w.startFrame = s;
      w.endFrame = e;
    }
  }
  for (const l of out.nextCombos) if (typeof l.cancelFrame === 'number') l.cancelFrame = m.boundary(l.cancelFrame);
  return out;
}

const clampBoundary = (b: number, t: number) => (b < 1 ? 1 : b > t ? t : b);

// ============================================================================ insert / remove

/**
 * Inserts `count` empty frames BEFORE frame `atFrame` (0..totalFrames; totalFrames = append).
 * Rules: a range starting at/after atFrame shifts; a range with start < atFrame <= end stretches
 * (its end shifts); points / cancel boundaries >= atFrame shift. totalFrames is capped at
 * MAX_TOTAL_FRAMES (the count is reduced to fit).
 */
export function insertFrames(move: MoveData, atFrame: number, count: number): MoveData {
  const T = total(move);
  const a = clamp(Math.round(Number.isFinite(atFrame) ? atFrame : T), 0, T);
  const n = clamp(Math.round(Number.isFinite(count) ? count : 0), 0, Math.max(0, MAX_TOTAL_FRAMES - T));
  if (n === 0) return structuredClone(move) as MoveData;
  return applyMapper(move, insertMapper(T + n, a, n, a));
}

/** Insert mapping; ranges whose end >= `endThreshold` stretch (resizePhase uses threshold a-1 to grow the phase). */
function insertMapper(newTotal: number, a: number, n: number, endThreshold: number): Mapper {
  const shift = (p: number) => (p >= a ? p + n : p);
  return {
    total: newTotal,
    range: (_k, s, e) => [shift(s), e >= endThreshold ? e + n : e],
    point: shift,
    boundary: shift,
    track: (e) => (e >= endThreshold ? e + n : e),
    warp: (s, e) => [shift(s), e >= endThreshold ? e + n : e],
  };
}

/**
 * Removes frames [fromFrame, fromFrame+count-1] (clamped into the move; at least one frame always
 * remains). Rules:
 * - ranges are trimmed: a start inside the span moves to the first frame after it (new index
 *   fromFrame), an end inside it moves to the frame before it (fromFrame-1);
 * - a list item (window, hitbox, root motion, anim speed, hurtbox window) lying ENTIRELY inside the
 *   span would become empty and is DROPPED; nothing else is ever dropped;
 * - targeting.warp entirely inside collapses to one frame at fromFrame (clamped); trackUntilFrame >= 0;
 * - points (cue frames, charge holdFrame) inside the span move to fromFrame (clamped to the new last frame);
 * - cancel boundaries inside (from, to+1) move to fromFrame, after it shift back; clamped to [1, total].
 * insertFrames(m, a, n) followed by removeFrames(·, a, n) returns m (deep-equal).
 */
export function removeFrames(move: MoveData, fromFrame: number, count: number): MoveData {
  const T = total(move);
  const f = clamp(Math.round(Number.isFinite(fromFrame) ? fromFrame : 0), 0, T - 1);
  const n = clamp(Math.round(Number.isFinite(count) ? count : 0), 0, Math.min(T - f, T - 1));
  if (n === 0) return structuredClone(move) as MoveData;
  return applyMapper(move, removeMapper(T, f, n));
}

function removeMapper(T: number, f: number, n: number): Mapper {
  const to = f + n - 1;
  const newTotal = T - n;
  const newLast = newTotal - 1;
  const ms = (s: number) => (s < f ? s : s > to ? s - n : f);
  const me = (e: number) => (e < f ? e : e > to ? e - n : f - 1);
  return {
    total: newTotal,
    range: (_k, s, e) => {
      const a = ms(s);
      const b = me(e);
      return a > b ? null : [a, b];
    },
    point: (p) => (p < f ? p : p > to ? p - n : Math.min(f, newLast)),
    boundary: (b) => clampBoundary(b <= f ? b : b > to ? b - n : f, newTotal),
    track: (e) => Math.max(0, me(e)),
    warp: (s, e) => {
      const a = ms(s);
      const b = me(e);
      if (a <= b) return [a, b];
      const c = Math.min(f, newLast);
      return [c, c];
    },
  };
}

// ============================================================================ phases

export type PhaseName = 'startup' | 'active' | 'recovery';

export interface PhaseSpan {
  startFrame: number;
  endFrame: number;
  /** True when the move has no window of this type and the span was derived from the other phases. */
  derived: boolean;
}

function spanOf(list: Ranged[], last: number): [number, number] | null {
  if (!list.length) return null;
  const s = Math.min(...list.map((r) => Math.min(r.startFrame, r.endFrame)));
  const e = Math.max(...list.map((r) => Math.max(r.startFrame, r.endFrame)));
  const a = clamp(Math.round(s), 0, last);
  const b = clamp(Math.round(e), a, last);
  return [a, b];
}

/**
 * The frame span of a phase: [min start, max end] over the windows of that type (several active
 * windows = one span including the gaps). Missing phases are derived: active ← hitboxes;
 * startup ← [0, activeStart-1]; recovery ← [activeEnd+1, last]. null when it cannot be derived.
 */
export function getPhaseSpan(move: Pick<MoveData, 'windows' | 'hitboxes' | 'totalFrames'>, phase: PhaseName): PhaseSpan | null {
  const last = total(move) - 1;
  const own = spanOf(move.windows.filter((w) => w.type === phase), last);
  if (own) return { startFrame: own[0], endFrame: own[1], derived: false };
  const act = spanOf(move.windows.filter((w) => w.type === 'active'), last) ?? spanOf(move.hitboxes, last);
  if (phase === 'active') return act ? { startFrame: act[0], endFrame: act[1], derived: true } : null;
  if (!act) return null;
  if (phase === 'startup') return act[0] > 0 ? { startFrame: 0, endFrame: act[0] - 1, derived: true } : null;
  return act[1] < last ? { startFrame: act[1] + 1, endFrame: last, derived: true } : null;
}

/** Length (frames) of a phase span, 0 when absent. */
export function getPhaseLength(move: Pick<MoveData, 'windows' | 'hitboxes' | 'totalFrames'>, phase: PhaseName): number {
  const s = getPhaseSpan(move, phase);
  return s ? s.endFrame - s.startFrame + 1 : 0;
}

/**
 * Ripple-resizes a phase by `delta` frames at its END:
 * - delta > 0: `delta` frames are inserted after the phase's last frame P; every range ending
 *   exactly at P (the phase's windows, its hitboxes, armor covering it …) stretches; everything
 *   after P shifts. Capped by MAX_TOTAL_FRAMES.
 * - delta < 0: the last |delta| frames of the phase are removed with `removeFrames`; the phase
 *   keeps at least one frame.
 * A phase that cannot be found / derived (`getPhaseSpan` null) or delta 0 → unchanged copy.
 * resizePhase(resizePhase(m, p, +n), p, -n) returns m.
 */
export function resizePhase(move: MoveData, phase: PhaseName, delta: number): MoveData {
  const span = getPhaseSpan(move, phase);
  const d = Math.round(Number.isFinite(delta) ? delta : 0);
  if (!span || d === 0) return structuredClone(move) as MoveData;
  const T = total(move);
  if (d > 0) {
    const n = Math.min(d, Math.max(0, MAX_TOTAL_FRAMES - T));
    if (n === 0) return structuredClone(move) as MoveData;
    const a = span.endFrame + 1;
    return applyMapper(move, insertMapper(T + n, a, n, a - 1));
  }
  const n = Math.min(-d, span.endFrame - span.startFrame, T - 1);
  if (n <= 0) return structuredClone(move) as MoveData;
  return removeFrames(move, span.endFrame - n + 1, n);
}

/** Sets a phase to an absolute length (>= 1) via resizePhase. */
export function setPhaseLength(move: MoveData, phase: PhaseName, length: number): MoveData {
  const cur = getPhaseLength(move, phase);
  if (cur === 0) return structuredClone(move) as MoveData;
  return resizePhase(move, phase, Math.max(1, Math.round(length)) - cur);
}

// ============================================================================ retime

/**
 * Non-destructive totalFrames change, ALWAYS computed from the pre-edit snapshot `original`
 * (keep the snapshot for the whole typing / drag gesture; 62 → 8 → 80 ends with every window intact).
 * Same result as `applyTotalFrames` (lib/frames) for windows, hitboxes and cancel overrides, plus:
 * - windows, anim speed segments and hurtbox windows: dropped when they start after the new last
 *   frame; when GROWING, those ending exactly on the old last frame follow the new last frame;
 * - hitboxes: clamped, never dropped (applyTotalFrames rule); root motion: dropped when starting
 *   after the end, end clamped, never stretched;
 * - cue frames, charge holdFrame, trackUntilFrame, warp: clamped into [0, newLast];
 * - cancelFrame clamped to [1, total]; when growing, a cancelFrame equal to the old totalFrames
 *   (= "after the whole move") follows the new totalFrames (the one deliberate difference from
 *   applyTotalFrames).
 * `nextTotal` is rounded and clamped to [MIN_TOTAL_FRAMES, MAX_TOTAL_FRAMES]; non-finite → 1 (as applyTotalFrames).
 */
export function retimeFromSnapshot(original: MoveData, nextTotal: number): MoveData {
  const N = Math.round(clamp(Number.isFinite(nextTotal) ? nextTotal : 1, MIN_TOTAL_FRAMES, MAX_TOTAL_FRAMES));
  const oldTotal = Math.round(original.totalFrames);
  const oldLast = Math.max(0, oldTotal - 1);
  const newLast = N - 1;
  const growing = newLast > oldLast;
  const clampEnd = (s: number, e: number) => clamp(e, s, newLast);
  return applyMapper(original, {
    total: N,
    range: (kind, s0, e0) => {
      if (kind === 'hitbox') {
        const s = clamp(s0, 0, newLast);
        return [s, clampEnd(s, e0)];
      }
      if (s0 > newLast) return null;
      const anchored = kind !== 'rootMotion' && growing && e0 === oldLast;
      const s = clamp(s0, 0, newLast);
      return [s, clampEnd(s, anchored ? newLast : e0)];
    },
    point: (p) => clamp(p, 0, newLast),
    boundary: (b) => (growing && b === oldTotal ? N : clamp(Math.round(b), 1, N)),
    track: (e) => clamp(e, 0, newLast),
    warp: (s0, e0) => {
      const s = clamp(s0, 0, newLast);
      return [s, clampEnd(s, e0)];
    },
  });
}
