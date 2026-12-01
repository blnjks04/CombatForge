/**
 * Phase 4 (schema v3) hit-feel resolvers: the ONE place that turns optional v3 fields into the
 * numbers every tab uses. Pure, framework-free, deterministic.
 *
 * RULE: an absent v3 field resolves to exactly the pre-v3 behaviour (see `LEGACY_*` in
 * lib/feelDefaults). Frames are 0-based and inclusive (lib/combatMath conventions).
 */
import type {
  CancelCondition,
  ComboLink,
  CombatProject,
  FeedbackCue,
  FeelOptions,
  FrameWindow,
  FrameWindowType,
  HitReaction,
  HitstopMode,
  MoveData,
  RootMotionEasing,
} from '../types/combat';
import { clamp, getLinkStartFrame, getWindowsOfType, isFrameInRange } from './combatMath';
import {
  DEFAULT_FEEL_OPTIONS,
  FEEL_LIMITS,
  LEGACY_INPUT_BUFFER_FRAMES,
  NEW_HITSTOP,
} from './feelDefaults';

const finite = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const EASINGS: readonly RootMotionEasing[] = ['linear', 'ease_in', 'ease_out', 'ease_in_out'];

// ------------------------------------------------------------------------------------ feel options

/**
 * Project-wide feedback multipliers. Absent → all 1 (`DEFAULT_FEEL_OPTIONS`, a fresh copy).
 * Each value is clamped to FEEL_LIMITS.feelScale (0..2); non-finite values fall back to 1.
 */
export function resolveFeelOptions(project?: Pick<CombatProject, 'feelOptions'> | null): FeelOptions {
  const f = project?.feelOptions;
  if (!f) return { ...DEFAULT_FEEL_OPTIONS };
  const s = (v: unknown) => clamp(finite(v, 1), FEEL_LIMITS.feelScale.min, FEEL_LIMITS.feelScale.max);
  return {
    shakeScale: s(f.shakeScale),
    flashScale: s(f.flashScale),
    hitstopScale: s(f.hitstopScale),
    rumbleScale: s(f.rumbleScale),
    slowMoScale: s(f.slowMoScale),
  };
}

// ------------------------------------------------------------------------------------ hitstop

export interface ResolvedHitstop {
  /** Ticks (= 60 Hz frames) the attacker is held / slowed after a contact. Integer >= 0. */
  attackerFrames: number;
  /** Ticks the victim is held before its reaction starts. Integer >= 0. */
  victimFrames: number;
  mode: HitstopMode;
  /** Move frames advanced per tick while in 'slow' hitstop (0.02..0.5). Meaningless for 'freeze'. */
  slowScale: number;
  /** Victim hit-shake peak (meters), already multiplied by FeelOptions.shakeScale. */
  shakeAmplitude: number;
  /** Attacker hit-shake peak (meters), already multiplied by FeelOptions.shakeScale. */
  attackerShakeAmplitude: number;
  /** True when `move.hitstop` is authored; false = legacy `hitstopFrames` for both, freeze, no shake. */
  authored: boolean;
}

/** Scaled, rounded, non-negative frame count. With scale 1 this equals `Math.max(0, Math.round(v))` (legacy duel rule). */
function scaleFrames(v: unknown, scale: number): number {
  const raw = Math.max(0, finite(v, 0));
  return Math.max(0, Math.round(scale === 1 ? raw : raw * scale));
}

/**
 * Hitstop of one contact of `move`.
 * - `move.hitstop` absent (legacy): attacker = victim = `round(max(0, hitstopFrames))`, freeze, no shake.
 * - authored: the authored values, slowScale clamped to FEEL_LIMITS.slowScale, amplitudes to >= 0.
 * - `feel.hitstopScale` multiplies both frame counts BEFORE rounding (Math.round, so 0.5 → 1);
 *   `feel.shakeScale` multiplies both shake amplitudes. No upper clamp on frames (legacy had none).
 */
export function resolveHitstop(
  move: Pick<MoveData, 'hitstopFrames' | 'hitstop'>,
  feel?: Pick<FeelOptions, 'hitstopScale' | 'shakeScale'> | null,
): ResolvedHitstop {
  const hs = feel ? Math.max(0, finite(feel.hitstopScale, 1)) : 1;
  const ss = feel ? Math.max(0, finite(feel.shakeScale, 1)) : 1;
  const a = move.hitstop;
  if (!a) {
    const n = scaleFrames(move.hitstopFrames, hs);
    return {
      attackerFrames: n,
      victimFrames: n,
      mode: 'freeze',
      slowScale: NEW_HITSTOP.slowScale,
      shakeAmplitude: 0,
      attackerShakeAmplitude: 0,
      authored: false,
    };
  }
  return {
    attackerFrames: scaleFrames(a.attackerFrames, hs),
    victimFrames: scaleFrames(a.victimFrames, hs),
    mode: a.mode === 'slow' ? 'slow' : 'freeze',
    slowScale: clamp(finite(a.slowScale, NEW_HITSTOP.slowScale), FEEL_LIMITS.slowScale.min, FEEL_LIMITS.slowScale.max),
    shakeAmplitude: Math.max(0, finite(a.shakeAmplitude, 0)) * ss,
    attackerShakeAmplitude: Math.max(0, finite(a.attackerShakeAmplitude, 0)) * ss,
    authored: true,
  };
}

// ------------------------------------------------------------------------------------ hit reaction

/**
 * The authored reaction of `move`, sanitized (frames rounded, clamped to FEEL_LIMITS, unknown
 * easing → 'ease_out'), or `null` when none is authored. `null` means LEGACY: no hitstun, the
 * dummy keeps today's `move.knockback` recoil, and advantage numbers are "unknown".
 * Type 'none' keeps its authored hitstun / blockstun / knockback numbers (the type only picks the
 * reaction pose family); author 0 frames for "no stun".
 */
export function resolveHitReaction(move: Pick<MoveData, 'hitReaction'>): HitReaction | null {
  const r = move.hitReaction;
  if (!r) return null;
  const L = FEEL_LIMITS;
  const frames = (v: unknown, lim: { min: number; max: number }, fb: number) => clamp(Math.round(finite(v, fb)), lim.min, lim.max);
  const types = ['none', 'flinch', 'stagger', 'launch', 'knockdown'] as const;
  return {
    type: (types as readonly string[]).includes(r.type) ? r.type : 'flinch',
    hitstunFrames: frames(r.hitstunFrames, L.hitstunFrames, 0),
    blockstunFrames: frames(r.blockstunFrames, L.hitstunFrames, 0),
    knockbackMeters: clamp(finite(r.knockbackMeters, 0), L.knockbackMeters.min, L.knockbackMeters.max),
    knockbackFrames: frames(r.knockbackFrames, L.knockbackFrames, 1),
    knockbackEasing: EASINGS.includes(r.knockbackEasing) ? r.knockbackEasing : 'ease_out',
    launchHeightMeters: clamp(finite(r.launchHeightMeters, 0), L.launchHeightMeters.min, L.launchHeightMeters.max),
    guardStaminaDamage: Math.max(0, finite(r.guardStaminaDamage, 0)),
  };
}

// ------------------------------------------------------------------------------------ input buffer

/** Frames an input is remembered before a transition point. Absent → 10 (legacy); else rounded, clamped 0..30. */
export function resolveInputBuffer(move: Pick<MoveData, 'inputBufferFrames'>): number {
  const v = move.inputBufferFrames;
  if (v === undefined || v === null) return LEGACY_INPUT_BUFFER_FRAMES;
  return clamp(Math.round(finite(v, LEGACY_INPUT_BUFFER_FRAMES)), FEEL_LIMITS.inputBufferFrames.min, FEEL_LIMITS.inputBufferFrames.max);
}

// ------------------------------------------------------------------------------------ cues

/** Cue trigger; absent → 'frame' (the v2 behaviour). */
export function getCueTrigger(cue: Pick<FeedbackCue, 'trigger'>): NonNullable<FeedbackCue['trigger']> {
  const t = cue.trigger;
  return t === 'on_hit' || t === 'on_block' || t === 'on_whiff' ? t : 'frame';
}

/** Cue delay in move frames: absent → 0; else rounded, clamped to FEEL_LIMITS.cueDelayFrames (0..60). */
export function getCueDelay(cue: Pick<FeedbackCue, 'delayFrames'>): number {
  if (cue.delayFrames === undefined) return 0;
  return clamp(Math.round(finite(cue.delayFrames, 0)), FEEL_LIMITS.cueDelayFrames.min, FEEL_LIMITS.cueDelayFrames.max);
}

// ------------------------------------------------------------------------------------ conditions

/** What has happened so far in THIS move execution: nothing connected, an unguarded hit, or only guarded hits. */
export type HitState = 'none' | 'hit' | 'blocked';

/** Combines two hit states: 'hit' beats 'blocked' beats 'none' (one clean hit makes the execution "on hit"). */
export function mergeHitState(a: HitState, b: HitState): HitState {
  if (a === 'hit' || b === 'hit') return 'hit';
  if (a === 'blocked' || b === 'blocked') return 'blocked';
  return 'none';
}

export const CANCEL_WINDOW_TYPES: readonly FrameWindowType[] = ['dodge_cancel', 'attack_cancel', 'move_cancel', 'jump_cancel'];

/** True for the four cancel window kinds (the only ones whose `condition` means anything). */
export function isCancelWindowType(type: FrameWindowType): boolean {
  return type === 'dodge_cancel' || type === 'attack_cancel' || type === 'move_cancel' || type === 'jump_cancel';
}

/**
 * Whether a condition is satisfied by the current hit state. Undefined / 'always' → true;
 * 'on_hit' ⇔ 'hit'; 'on_block' ⇔ 'blocked'; 'on_whiff' ⇔ 'none'.
 */
export function conditionAllows(condition: CancelCondition | undefined | null, hitState: HitState): boolean {
  switch (condition) {
    case 'on_hit':
      return hitState === 'hit';
    case 'on_block':
      return hitState === 'blocked';
    case 'on_whiff':
      return hitState === 'none';
    default:
      return true;
  }
}

/** Cancel windows (any of the 4 cancel types, optionally only `types`) open at `frame` whose condition allows `hitState`. */
export function getCancelWindowsAt(
  move: Pick<MoveData, 'windows'>,
  frame: number,
  hitState: HitState,
  types: readonly FrameWindowType[] = CANCEL_WINDOW_TYPES,
): FrameWindow[] {
  return move.windows.filter(
    (w) => types.includes(w.type) && isCancelWindowType(w.type) && isFrameInRange(frame, w) && conditionAllows(w.condition, hitState),
  );
}

// ------------------------------------------------------------------------------------ links

/** Cancel window type that governs a link (same rule as getLinkStartFrame: dodge → dodge_cancel, else attack_cancel). */
export function linkWindowType(link: Pick<ComboLink, 'input'>): 'dodge_cancel' | 'attack_cancel' {
  return link.input === 'dodge' ? 'dodge_cancel' : 'attack_cancel';
}

export interface LinkWindow {
  /** First source frame at which the target may start (target frame 0 replaces this source frame). */
  startFrame: number;
  /**
   * Last source frame at which the transition can still happen (inclusive). Equals `startFrame`
   * (= totalFrames) for an end-of-move link.
   */
  endFrame: number;
  /** True when the link only happens when the source move ends (startFrame = endFrame = totalFrames). */
  atMoveEnd: boolean;
  /** The cancel window that governs the link (null for explicit frames outside any window / end-of-move). */
  window: FrameWindow | null;
}

export type LinkBlockReason = 'link_condition' | 'window_condition';

/**
 * v3-aware transition window of a link for a given hit state; extends (does not replace)
 * `getLinkStartFrame`:
 * - the link's own `condition` must allow `hitState`, else `{ blocked: 'link_condition' }`;
 * - explicit `cancelFrame`: start = getLinkStartFrame; the governing window is the first window of
 *   the link's type containing start (its condition must allow, else 'window_condition'); the link
 *   stays usable until that window's end, or until the last frame when no window contains start;
 *   start = totalFrames → end-of-move link;
 * - derived: start = clamp(start of the FIRST window of the link's type whose condition allows the
 *   hit state, 1, total); the allowed window containing start bounds it (else open to the last
 *   frame). Windows of the type exist but none allows → 'window_condition'. No window of the type →
 *   end-of-move link.
 * With no v3 conditions, `startFrame === getLinkStartFrame(source, link)` always (legacy).
 */
export function getLinkWindow(
  source: Pick<MoveData, 'totalFrames' | 'windows'>,
  link: Pick<ComboLink, 'input' | 'cancelFrame' | 'condition'>,
  hitState: HitState,
): LinkWindow | { blocked: LinkBlockReason } {
  if (!conditionAllows(link.condition, hitState)) return { blocked: 'link_condition' };
  const total = Math.max(1, Math.round(source.totalFrames));
  const type = linkWindowType(link);
  const ofType = getWindowsOfType(source as MoveData, type);
  const endLink = (): LinkWindow => ({ startFrame: total, endFrame: total, atMoveEnd: true, window: null });
  if (typeof link.cancelFrame === 'number' && Number.isFinite(link.cancelFrame)) {
    const start = getLinkStartFrame(source as MoveData, link);
    if (start >= total) return endLink();
    const win = ofType.find((w) => isFrameInRange(start, w)) ?? null;
    if (win && !conditionAllows(win.condition, hitState)) return { blocked: 'window_condition' };
    return { startFrame: start, endFrame: win ? Math.min(win.endFrame, total - 1) : total - 1, atMoveEnd: false, window: win };
  }
  if (ofType.length === 0) return endLink();
  const allowed = ofType.filter((w) => conditionAllows(w.condition, hitState));
  if (allowed.length === 0) return { blocked: 'window_condition' };
  const start = clamp(Math.round(allowed[0].startFrame), 1, total);
  if (start >= total) return endLink();
  // Like the Duel's canChainAt: the (allowed) window containing the start bounds the link, else it stays open to the end.
  const win = allowed.find((w) => isFrameInRange(start, w)) ?? null;
  return { startFrame: start, endFrame: win ? Math.max(start, Math.min(win.endFrame, total - 1)) : total - 1, atMoveEnd: false, window: win };
}

/** Type guard for getLinkWindow results. */
export function isLinkBlocked(r: LinkWindow | { blocked: LinkBlockReason }): r is { blocked: LinkBlockReason } {
  return 'blocked' in r;
}

/**
 * Can the link be taken at source frame `frame` (integer, 0..totalFrames; totalFrames = "the source
 * just ended") under `hitState`? Same timing rule as the Duel's canChainAt plus v3 conditions.
 */
export function canTakeLinkAt(
  source: Pick<MoveData, 'totalFrames' | 'windows'>,
  link: Pick<ComboLink, 'input' | 'cancelFrame' | 'condition'>,
  frame: number,
  hitState: HitState,
): boolean {
  const w = getLinkWindow(source, link, hitState);
  if (isLinkBlocked(w)) return false;
  return frame >= w.startFrame && frame <= w.endFrame;
}
