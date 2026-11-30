import type { DamageContext } from '../../lib/combatMath';
import {
  clamp,
  computeMoveOutput,
  coveredFrameCount,
  firstWindowStart,
  framesToSeconds,
  lastFrame,
} from '../../lib/combatMath';
import type { FrameWindowType, HitboxShape, MoveData, Vec3 } from '../../types/combat';

/** Hard limits for a move's length (frames). */
export const MIN_TOTAL_FRAMES = 1;
export const MAX_TOTAL_FRAMES = 600;

/**
 * Applies a new `totalFrames` to a (draft) move and keeps every frame range valid:
 * - windows / hitboxes are clamped into [0, total-1] (start <= end),
 * - windows that start after the new last frame are dropped,
 * - when the move GROWS, windows anchored to the old last frame (e.g. recovery,
 *   cancel windows "until the end") are extended to the new last frame,
 * - explicit combo-link cancel overrides are clamped to [1, total].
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
}

/** Sanitised [start, end] for a window/hitbox edit of one end (keeps start <= end, inside the move). */
export function editRangeEdge(
  range: { startFrame: number; endFrame: number },
  edge: 'start' | 'end',
  value: number,
  totalFrames: number,
): { startFrame: number; endFrame: number } {
  const last = Math.max(0, Math.round(totalFrames) - 1);
  const v = clamp(Math.round(value), 0, last);
  if (edge === 'start') return { startFrame: v, endFrame: Math.max(v, clamp(range.endFrame, 0, last)) };
  return { startFrame: Math.min(v, clamp(range.startFrame, 0, last)), endFrame: v };
}

const DEFAULT_WINDOW_LENGTH: Record<FrameWindowType, number> = {
  startup: 10,
  active: 6,
  recovery: 16,
  dodge_cancel: 0,
  attack_cancel: 0,
  hyper_armor: 12,
  iframe: 8,
};

/**
 * Sensible range for a new window of `type`, starting at the playhead.
 * Cancel windows run until the end of the move.
 */
export function defaultWindowRange(
  type: FrameWindowType,
  totalFrames: number,
  currentFrame: number,
): { startFrame: number; endFrame: number } {
  const last = Math.max(0, Math.round(totalFrames) - 1);
  const start = clamp(Math.round(currentFrame), 0, last);
  const len = DEFAULT_WINDOW_LENGTH[type];
  const end = len <= 0 ? last : clamp(start + len - 1, start, last);
  return { startFrame: start, endFrame: end };
}

/** PascalCase identifier segment for GameplayTags ("Light Attack 1" -> "LightAttack1"). */
export function tagSegment(name: string): string {
  const parts = name
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const seg = parts.map((p) => p[0].toUpperCase() + p.slice(1)).join('');
  return seg || 'Unnamed';
}

/** Default GameplayTag shown as placeholder when the move has none: Combat.Move.<Weapon>.<Move>. */
export function deriveGameplayTag(weaponName: string, moveName: string): string {
  return `Combat.Move.${tagSegment(weaponName)}.${tagSegment(moveName)}`;
}

export interface MoveSummary {
  totalFrames: number;
  totalSeconds: number;
  staminaPerSecond: number;
  activeFrames: number;
  activeMs: number;
  /** First active frame (= startup length) or null without an active window. */
  startupFrames: number | null;
  attackCancelFrame: number | null;
  dodgeCancelFrame: number | null;
  hits: number;
  damage: number;
  poise: number;
  damagePerStamina: number | null;
  hyperArmorFrames: number;
  iframeFrames: number;
}

export function computeMoveSummary(move: MoveData, ctx: DamageContext): MoveSummary {
  const totalFrames = Math.max(1, Math.round(move.totalFrames));
  const totalSeconds = framesToSeconds(totalFrames, move.fps);
  const activeFrames = coveredFrameCount(move, 'active');
  const out = computeMoveOutput(move, ctx);
  return {
    totalFrames,
    totalSeconds,
    staminaPerSecond: totalSeconds > 0 ? move.staminaCost / totalSeconds : 0,
    activeFrames,
    activeMs: framesToSeconds(activeFrames, move.fps) * 1000,
    startupFrames: firstWindowStart(move, 'active'),
    attackCancelFrame: firstWindowStart(move, 'attack_cancel'),
    dodgeCancelFrame: firstWindowStart(move, 'dodge_cancel'),
    hits: out.hits,
    damage: out.damage,
    poise: out.poise,
    damagePerStamina: move.staminaCost > 0 ? out.damage / move.staminaCost : null,
    hyperArmorFrames: coveredFrameCount(move, 'hyper_armor'),
    iframeFrames: coveredFrameCount(move, 'iframe'),
  };
}

/** "ATK f28 · DODGE f30" style label of the earliest cancel points. */
export function formatCancelPoints(s: Pick<MoveSummary, 'attackCancelFrame' | 'dodgeCancelFrame'>): string {
  const atk = s.attackCancelFrame === null ? 'ATK —' : `ATK f${s.attackCancelFrame}`;
  const dodge = s.dodgeCancelFrame === null ? 'DODGE —' : `DODGE f${s.dodgeCancelFrame}`;
  return `${atk} · ${dodge}`;
}

/** Number formatting for dense stat readouts. */
export function fmt(n: number, digits = 1): string {
  if (!Number.isFinite(n)) return '—';
  const r = Number(n.toFixed(digits));
  return Number.isInteger(r) ? String(r) : r.toFixed(digits);
}

/** Local full extents [width, height, depth] of a hitbox volume (meters). */
export function hitboxExtents(shape: HitboxShape, scale: Vec3): Vec3 {
  if (shape === 'sphere') return [scale[0] * 2, scale[0] * 2, scale[0] * 2];
  if (shape === 'capsule') return [scale[0] * 2, scale[1] + scale[0] * 2, scale[0] * 2];
  return [scale[0], scale[1], scale[2]];
}

/** Converts `scale` when the shape changes so the new volume roughly keeps the old envelope. */
export function convertHitboxScale(from: HitboxShape, to: HitboxShape, scale: Vec3): Vec3 {
  if (from === to) return [...scale] as Vec3;
  const [w, h, d] = hitboxExtents(from, scale);
  const r3 = (v: number) => Math.round(Math.max(0.01, v) * 1000) / 1000;
  if (to === 'sphere') {
    const r = r3((w + h + d) / 6);
    return [r, r, r];
  }
  if (to === 'capsule') {
    const r = r3(Math.max(w, d) / 2);
    return [r, Math.round(Math.max(0, h - 2 * r) * 1000) / 1000, r];
  }
  return [r3(w), r3(h), r3(d)];
}
