/**
 * Phase 4 frame-advantage math (pure). All "tick" numbers are 60 Hz ticks RELATIVE TO THE CONTACT
 * TICK (contact tick = 0), using exactly the feelTimeline model with time scale 1:
 * - attacker: holds the contact frame F for N_a hitstop ticks, then shows F+1, F+2 …;
 *   it can act (end of move) at tick N_a + (totalFrames − F), or cancel at frame c (> F) at tick N_a + (c − F)
 *   (`slow` hitstop: the clock advances slowScale frames per tick during the N_a ticks, so frame F+k
 *   shows earlier — `attackerTickAt`, the same clock as feelTimeline and the Duel);
 * - victim: hitstop ticks 1..N_v, stun ticks N_v+1..N_v+S, first actionable tick N_v + S + 1
 *   (S = hitstunFrames on hit, blockstunFrames on block).
 * Advantage = victim actionable tick − attacker actionable tick (> 0 = attacker acts first).
 * With equal hitstop this is the fighting-game rule  S − (frames left after the contact frame).
 * No authored hit reaction → victim numbers and advantages are `null` (unknown), never invented.
 */
import type { ComboLink, FeelOptions, FrameWindowType, MoveData } from '../types/combat';
import { DEFAULT_HUMAN_REACTION_FRAMES } from './feelDefaults';
import {
  CANCEL_WINDOW_TYPES,
  type HitState,
  conditionAllows,
  getLinkWindow,
  isCancelWindowType,
  isLinkBlocked,
  type ResolvedHitstop,
  resolveHitReaction,
  resolveHitstop,
} from './hitFeel';
import { predictContacts } from './feelTimeline';

export interface AdvantageOptions {
  /** Contact frame to evaluate. Default: the LAST predicted contact (the final hit decides the advantage). */
  contactFrame?: number;
  feel?: Pick<FeelOptions, 'hitstopScale' | 'shakeScale'> | null;
  /** Cancel kinds that count as "the attacker can act". Default: all four cancel types. */
  cancelTypes?: readonly FrameWindowType[];
}

export interface SideAdvantage {
  hitState: 'hit' | 'blocked';
  contactFrame: number;
  attackerHitstop: number;
  victimHitstop: number;
  /** Hitstun (hit) or blockstun (block); null = no reaction authored. */
  victimStun: number | null;
  /** Tick (rel. to contact) of the victim's first actionable tick; null = unknown. */
  victimActionableTick: number | null;
  /** Tick at which the attacker's move is over. */
  attackerEndTick: number;
  /** Earliest cancel frame after the contact allowed under this hit state, or null. */
  cancelFrame: number | null;
  /** Tick at which that cancel can happen, or null. */
  attackerCancelTick: number | null;
  /** victimActionable − attackerEnd; null when unknown. */
  advantage: number | null;
  /** victimActionable − attackerCancel; null when unknown or no cancel. */
  advantageOnCancel: number | null;
}

export interface FrameAdvantageReport {
  /** Contact frame used, or null when the move cannot hit (no hitboxes / active windows). */
  contactFrame: number | null;
  reactionAuthored: boolean;
  onHit: SideAdvantage | null;
  onBlock: SideAdvantage | null;
  /** First move frame (no hitstop) at which a cancel is available, per hit state; totalFrames = only at the end. */
  firstActionableFrame: Record<HitState, number>;
}

const total = (m: Pick<MoveData, 'totalFrames'>) => Math.max(1, Math.round(m.totalFrames));
const EPS = 1e-9;

/**
 * First tick (relative to the contact tick = 0) at which the attacker shows contact frame + `k`
 * (k ≥ 0, move frames after the contact, also across a link: the stop belongs to the fighter).
 * freeze: the contact frame is held N_a ticks → N_a + k. slow: during the N_a stop ticks the clock
 * advances `slowScale` frames per tick (exactly the feelTimeline clock and the Duel's slow stop), so
 * frames reached inside the stop show after ⌈k / slowScale⌉ ticks and later ones after
 * N_a + ⌈k − N_a·slowScale⌉ ticks.
 */
export function attackerTickAt(hs: Pick<ResolvedHitstop, 'attackerFrames' | 'mode' | 'slowScale'>, k: number): number {
  const kk = Math.round(k);
  if (kk <= 0) return 0;
  const Na = Math.max(0, Math.round(hs.attackerFrames));
  const s = hs.mode === 'slow' && Number.isFinite(hs.slowScale) && hs.slowScale > 0 ? hs.slowScale : 0;
  if (Na === 0 || s === 0) return Na + kk;
  const gained = Na * s;
  if (kk <= gained + EPS) return Math.ceil(kk / s - EPS);
  return Na + Math.ceil(kk - gained - EPS);
}

/** Earliest frame in [from, last] with an open cancel window (of `types`) allowing `hitState`, else null. */
export function earliestCancelFrame(
  move: Pick<MoveData, 'windows' | 'totalFrames'>,
  from: number,
  hitState: HitState,
  types: readonly FrameWindowType[] = CANCEL_WINDOW_TYPES,
): number | null {
  let best: number | null = null;
  const last = total(move) - 1;
  for (const w of move.windows) {
    if (!types.includes(w.type) || !isCancelWindowType(w.type) || !conditionAllows(w.condition, hitState)) continue;
    const s = Math.max(from, Math.round(Math.min(w.startFrame, w.endFrame)));
    const e = Math.min(last, Math.round(Math.max(w.startFrame, w.endFrame)));
    if (s <= e && (best === null || s < best)) best = s;
  }
  return best;
}

/** First actionable move frame (no hitstop): earliest cancel frame >= 1 under `hitState`, else totalFrames. */
export function firstActionableFrame(
  move: Pick<MoveData, 'windows' | 'totalFrames'>,
  hitState: HitState,
  types: readonly FrameWindowType[] = CANCEL_WINDOW_TYPES,
): number {
  return earliestCancelFrame(move, 1, hitState, types) ?? total(move);
}

function defaultContactFrame(move: MoveData): number | null {
  const cs = predictContacts(move);
  return cs.length ? cs[cs.length - 1].frame : null;
}

function side(move: MoveData, F: number, blocked: boolean, opts: AdvantageOptions): SideAdvantage {
  const hs = resolveHitstop(move, opts.feel);
  const r = resolveHitReaction(move);
  const hitState: HitState = blocked ? 'blocked' : 'hit';
  const T = total(move);
  const Na = hs.attackerFrames;
  const Nv = hs.victimFrames;
  const stun = r ? (blocked ? r.blockstunFrames : r.hitstunFrames) : null;
  const victimActionableTick = stun === null ? null : Nv + stun + 1;
  const attackerEndTick = attackerTickAt(hs, T - F);
  const cancelFrame = earliestCancelFrame(move, F + 1, hitState, opts.cancelTypes);
  const attackerCancelTick = cancelFrame === null ? null : attackerTickAt(hs, cancelFrame - F);
  return {
    hitState,
    contactFrame: F,
    attackerHitstop: Na,
    victimHitstop: Nv,
    victimStun: stun,
    victimActionableTick,
    attackerEndTick,
    cancelFrame,
    attackerCancelTick,
    advantage: victimActionableTick === null ? null : victimActionableTick - attackerEndTick,
    advantageOnCancel: victimActionableTick === null || attackerCancelTick === null ? null : victimActionableTick - attackerCancelTick,
  };
}

/** On-hit / on-block advantage of `move` (see the file header for the exact model). */
export function computeFrameAdvantage(move: MoveData, opts: AdvantageOptions = {}): FrameAdvantageReport {
  const F0 = opts.contactFrame !== undefined && Number.isFinite(opts.contactFrame) ? Math.round(opts.contactFrame) : defaultContactFrame(move);
  const F = F0 === null ? null : Math.max(0, Math.min(total(move) - 1, F0));
  const types = opts.cancelTypes;
  return {
    contactFrame: F,
    reactionAuthored: !!move.hitReaction,
    onHit: F === null ? null : side(move, F, false, opts),
    onBlock: F === null ? null : side(move, F, true, opts),
    firstActionableFrame: {
      none: firstActionableFrame(move, 'none', types),
      hit: firstActionableFrame(move, 'hit', types),
      blocked: firstActionableFrame(move, 'blocked', types),
    },
  };
}

// ------------------------------------------------------------------------------------ hit confirm

export interface HitConfirmReport {
  contactFrame: number | null;
  /** Ticks from the visible hit (contact tick) to the last tick a follow-up allowed on hit can still be input; null = none. */
  windowTicks: number | null;
  /** Same, counting only cancels / links that REQUIRE a hit (condition 'on_hit'); null = none. */
  hitOnlyWindowTicks: number | null;
  /** Last source frame of the follow-up used for `windowTicks`. */
  lastInputFrame: number | null;
  humanReactionFrames: number;
  /** 'ok' = windowTicks >= humanReactionFrames, 'tight' = shorter, 'none' = nothing to confirm into. */
  verdict: 'ok' | 'tight' | 'none';
}

/**
 * Hit-confirm window: the hit is visible at the contact tick; a follow-up (cancel window allowing
 * 'hit', or a combo link usable on hit, excluding end-of-move links) can be input until its last
 * frame L, i.e. tick N_a + (L − F) (slow hitstop: the last tick showing L, see `attackerTickAt`).
 * windowTicks = that tick count (only follow-ups with L > F).
 */
export function computeHitConfirm(
  move: MoveData,
  opts: AdvantageOptions & { humanReactionFrames?: number } = {},
): HitConfirmReport {
  const human = Math.max(0, Math.round(opts.humanReactionFrames ?? DEFAULT_HUMAN_REACTION_FRAMES));
  const F0 = opts.contactFrame !== undefined && Number.isFinite(opts.contactFrame) ? Math.round(opts.contactFrame) : defaultContactFrame(move);
  if (F0 === null) return { contactFrame: null, windowTicks: null, hitOnlyWindowTicks: null, lastInputFrame: null, humanReactionFrames: human, verdict: 'none' };
  const last = total(move) - 1;
  const F = Math.max(0, Math.min(last, F0));
  const hs = resolveHitstop(move, opts.feel);
  const types = opts.cancelTypes ?? CANCEL_WINDOW_TYPES;
  let anyL: number | null = null;
  let hitOnlyL: number | null = null;
  const consider = (end: number, hitOnly: boolean) => {
    const L = Math.min(last, Math.round(end));
    if (L <= F) return;
    if (anyL === null || L > anyL) anyL = L;
    if (hitOnly && (hitOnlyL === null || L > hitOnlyL)) hitOnlyL = L;
  };
  for (const w of move.windows) {
    if (!types.includes(w.type) || !isCancelWindowType(w.type) || !conditionAllows(w.condition, 'hit')) continue;
    consider(Math.max(w.startFrame, w.endFrame), w.condition === 'on_hit');
  }
  for (const link of move.nextCombos) {
    const lw = getLinkWindow(move, link, 'hit');
    if (isLinkBlocked(lw) || lw.atMoveEnd) continue;
    consider(lw.endFrame, link.condition === 'on_hit' || lw.window?.condition === 'on_hit');
  }
  // last tick that still shows frame L (freeze: N_a + L − F)
  const toTicks = (L: number | null) => (L === null ? null : attackerTickAt(hs, L - F + 1) - 1);
  const windowTicks = toTicks(anyL);
  return {
    contactFrame: F,
    windowTicks,
    hitOnlyWindowTicks: toTicks(hitOnlyL),
    lastInputFrame: anyL,
    humanReactionFrames: human,
    verdict: windowTicks === null ? 'none' : windowTicks >= human ? 'ok' : 'tight',
  };
}

// ------------------------------------------------------------------------------------ startup & links

export interface EffectiveStartup {
  /** Frames before the first contact frame of the move (= its 0-based first contact frame); null = cannot hit. */
  startupFrames: number | null;
  /** Link cross-fade (visual only), clamped 0..30. */
  blendFrames: number;
  /** max(startupFrames, blendFrames): the hit cannot read visually before the blend has finished. */
  perceivedStartupFrames: number | null;
  /** True when the blend is still fading in on (or after) the first active frame. */
  blendHidesStartup: boolean;
}

/** Startup of a link target; blendFrames never changes gameplay timing (target frame 0 starts on the transition tick). */
export function effectiveStartup(target: MoveData, link?: Pick<ComboLink, 'blendFrames'> | null): EffectiveStartup {
  const cs = predictContacts(target);
  const s = cs.length ? cs[0].frame : null;
  const b = Math.max(0, Math.min(30, Math.round(Number.isFinite(link?.blendFrames) ? (link?.blendFrames as number) : 0)));
  return { startupFrames: s, blendFrames: b, perceivedStartupFrames: s === null ? null : Math.max(s, b), blendHidesStartup: s !== null && b > s };
}

/**
 * - `true_combo` / `link_gap`: the source hits, the target hits; gap ≤ 0 / > 0.
 * - `no_hit`: a movement / cancel link with no hit to classify — the source cannot hit (dodge, step,
 *   parry … → attack) or the target cannot hit (attack → dodge). The link CAN be taken: the
 *   classification still reports when (`transitionFrame`, `linkWindow`, `blendFrames`).
 * - `unreachable`: the link can never be taken here (its / its window's condition never holds,
 *   e.g. an on_hit link out of a move without hitbox), or an attack's link window closes before its
 *   first contact (it can never follow the hit).
 * - `unknown`: both moves hit but the source has no authored hit reaction (no stun to compare).
 */
export type LinkKind = 'true_combo' | 'link_gap' | 'no_hit' | 'unreachable' | 'unknown';

export interface LinkClassification {
  kind: LinkKind;
  /** Short UI label: "TRUE COMBO", "GAP 3f", "MOVE LINK", "UNREACHABLE", "UNKNOWN" (+ " · HIT ONLY"). */
  label: string;
  /** Korean one-line explanation. */
  reason: string;
  /** The link can be taken on hit but not on whiff. */
  onlyOnHit: boolean;
  hitState: 'hit' | 'blocked';
  sourceContactFrame: number | null;
  /** Source frame replaced by target frame 0 (earliest transition; `no_hit` source: first frame of the link window). */
  transitionFrame: number | null;
  /** Ticks relative to the source contact tick (`no_hit` source: relative to source frame 0, no hitstop). */
  targetStartTick: number | null;
  targetContactFrame: number | null;
  targetContactTick: number | null;
  victimActionableTick: number | null;
  /** targetContactTick − victimActionableTick + 1: <= 0 → true combo, n > 0 → the victim is free for n ticks. */
  gapFrames: number | null;
  /** Link window under the evaluated hit state (whiff for a source that cannot hit); absent when the link is blocked. */
  linkWindow?: { startFrame: number; endFrame: number; atMoveEnd: boolean };
  /** Link cross-fade (visual only, never changes the numbers above), clamped 0..30. */
  blendFrames?: number;
}

export interface ClassifyLinkContext {
  feel?: Pick<FeelOptions, 'hitstopScale' | 'shakeScale'> | null;
  /** Evaluate a guarded source hit (block string) instead of a clean hit. */
  blocked?: boolean;
  /** Source contact frame; default = last predicted source contact before the transition. */
  sourceContactFrame?: number;
  /** Target contact frame; default = first predicted target contact. */
  targetContactFrame?: number;
  /**
   * Real source contacts (e.g. the Studio's geometry contacts of the active move) instead of
   * `predictContacts(source)`; used when `sourceContactFrame` is not given. Empty / absent = the
   * prediction (a 3D whiff of the Lab dummy must not turn an attack into a movement link).
   */
  sourceContacts?: readonly { frame: number }[];
  /** Real target contacts instead of `predictContacts(target)` (first one = G); used when `targetContactFrame` is not given. Empty / absent = the prediction. */
  targetContacts?: readonly { frame: number }[];
}

/**
 * Is `source → link → target` a true combo? The source hit at frame F (tick 0) stuns the victim
 * until tick N_v + S + 1; the target starts on the first usable link frame c = max(linkStart, F+1)
 * (tick `attackerTickAt(c − F)`, freeze: N_a + c − F) and connects on `attackerTickAt(c − F + G)`.
 * True combo ⇔ the target contact tick is before the victim's first actionable tick.
 * F = the last predicted source contact before the link start, else (window opening before the
 * first contact) the first contact the window outlasts — a hit-confirmed cancel on F + 1.
 * A source or target that cannot hit → `no_hit` (movement / cancel link, see `LinkKind`).
 */
export function classifyLink(source: MoveData, link: ComboLink, target: MoveData, ctx: ClassifyLinkContext = {}): LinkClassification {
  const hitState: 'hit' | 'blocked' = ctx.blocked ? 'blocked' : 'hit';
  const hasSourceOverride = ctx.sourceContactFrame !== undefined && Number.isFinite(ctx.sourceContactFrame);
  const sourceContacts = ctx.sourceContacts?.length
    ? ctx.sourceContacts.filter((c) => Number.isFinite(c.frame)).map((c) => ({ frame: Math.round(c.frame) })).sort((a, b) => a.frame - b.frame)
    : predictContacts(source);
  // a move that cannot hit is only ever in hit state 'none' when one of its links is taken
  const sourceCanHit = hasSourceOverride || sourceContacts.length > 0;
  const whiff = getLinkWindow(source, link, 'none');
  const lw = getLinkWindow(source, link, sourceCanHit ? hitState : 'none');
  const onlyOnHit = sourceCanHit && isLinkBlocked(whiff) && !isLinkBlocked(getLinkWindow(source, link, 'hit'));
  const blendFrames = Math.max(0, Math.min(30, Math.round(Number.isFinite(link.blendFrames) ? (link.blendFrames as number) : 0)));
  const base: LinkClassification = {
    kind: 'unreachable',
    label: 'UNREACHABLE',
    reason: '',
    onlyOnHit,
    hitState,
    sourceContactFrame: null,
    transitionFrame: null,
    targetStartTick: null,
    targetContactFrame: null,
    targetContactTick: null,
    victimActionableTick: null,
    gapFrames: null,
    blendFrames,
  };
  const suffix = onlyOnHit ? ' · HIT ONLY' : '';
  const out = (kind: LinkKind, label: string, reason: string, extra: Partial<LinkClassification> = {}): LinkClassification => ({
    ...base,
    ...extra,
    kind,
    label: label + suffix,
    reason,
  });
  if (isLinkBlocked(lw)) {
    const why = lw.blocked === 'link_condition' ? '링크 조건이 이 상황을 허용하지 않음' : '캔슬 창 조건이 이 상황을 허용하지 않음';
    return out('unreachable', 'UNREACHABLE', sourceCanHit ? why : `${why} (판정이 없는 동작이라 적중/가드 조건은 충족되지 않음)`);
  }
  const T = total(source);
  const linkWindow = { startFrame: lw.startFrame, endFrame: lw.endFrame, atMoveEnd: lw.atMoveEnd };
  let G: number | null = null;
  if (ctx.targetContactFrame !== undefined && Number.isFinite(ctx.targetContactFrame)) G = Math.max(0, Math.round(ctx.targetContactFrame));
  else {
    const tc = ctx.targetContacts?.length
      ? ctx.targetContacts.filter((c) => Number.isFinite(c.frame)).map((c) => Math.max(0, Math.round(c.frame))).sort((a, b) => a - b)
      : predictContacts(target).map((c) => c.frame);
    G = tc.length ? tc[0] : null;
  }
  const when = (c: number) =>
    (lw.atMoveEnd ? `동작이 끝난 뒤(프레임 ${c}) 전환` : `프레임 ${c}부터 전환 가능 (창 ${lw.startFrame}–${lw.endFrame})`) + (blendFrames ? `, 블렌드 ${blendFrames}f` : '');
  if (!sourceCanHit) {
    const c = lw.atMoveEnd ? T : lw.startFrame;
    return out('no_hit', 'MOVE LINK', `판정이 없는 동작에서 이어지는 이동/캔슬 링크 (적중 유불리 해당 없음): ${when(c)}`, {
      transitionFrame: c,
      targetStartTick: c,
      targetContactFrame: G,
      targetContactTick: G === null ? null : c + G,
      linkWindow,
    });
  }
  let F: number | null = null;
  if (hasSourceOverride) F = Math.max(0, Math.min(T - 1, Math.round(ctx.sourceContactFrame as number)));
  else {
    const before = sourceContacts.filter((c) => c.frame < lw.startFrame || lw.atMoveEnd);
    // window opening before the first hit: a hit-confirmed cancel on the next frame (validator CANCEL_BEFORE_CONTACT)
    F = before.length ? before[before.length - 1].frame : (sourceContacts.find((c) => c.frame < lw.endFrame)?.frame ?? null);
  }
  if (F === null) return out('unreachable', 'UNREACHABLE', '첫 적중 전에 캔슬 창이 닫힘: 적중 뒤에는 이어질 수 없음 (적중 전 캔슬만 가능)', { linkWindow });
  const c = lw.atMoveEnd ? T : Math.max(lw.startFrame, F + 1);
  if (!lw.atMoveEnd && c > lw.endFrame) return out('unreachable', 'UNREACHABLE', '적중 시점에 이미 캔슬 창이 닫힘', { sourceContactFrame: F, linkWindow });
  const hs = resolveHitstop(source, ctx.feel);
  const targetStartTick = attackerTickAt(hs, c - F);
  const r = resolveHitReaction(source);
  const stun = r ? (hitState === 'blocked' ? r.blockstunFrames : r.hitstunFrames) : null;
  const victimActionableTick = stun === null ? null : hs.victimFrames + stun + 1;
  const timing = { sourceContactFrame: F, transitionFrame: c, targetStartTick, linkWindow };
  if (G === null) return out('no_hit', 'MOVE LINK', `후속 기술에 판정이 없음: 적중 뒤 이동/회피로 빠지는 링크 (콤보 아님), ${when(c)}`, { ...timing, victimActionableTick });
  const targetContactTick = attackerTickAt(hs, c - F + G);
  if (victimActionableTick === null) return out('unknown', 'UNKNOWN', '선행 기술에 피격 리액션(경직)이 지정되지 않음', { ...timing, targetContactFrame: G, targetContactTick });
  const gap = targetContactTick - victimActionableTick + 1;
  const extra = { ...timing, targetContactFrame: G, targetContactTick, victimActionableTick, gapFrames: gap };
  if (gap <= 0) return out('true_combo', 'TRUE COMBO', `상대 경직이 ${-gap + 1}f 남은 상태에서 적중`, extra);
  return out('link_gap', `GAP ${gap}f`, `상대가 ${gap}f 동안 행동 가능 (연결 아님)`, extra);
}
