/**
 * What the studio predicts an engine trace (`combatforge.trace.v1`, see ./schema.ts) contains.
 *
 * Everything here is derived from the shared libs only: `buildFeelTimeline` (contact ticks, attacker / victim hitstop,
 * stun, cue firings, move end), `normalizeContacts` / `predictContacts`, `canTakeLinkAt` (link transitions),
 * `tickAtMoveFrame` (hand-over tick) and `attackerTickAt` (a slow stop carried across a link). Nothing re-implements a
 * timing rule.
 *
 * Two levels:
 * - `predictExecution(move, contacts, opts)`: ONE execution with the given contacts, ticks relative to its frame 0.
 * - `assembleTrace(executions)`: several executions on an absolute clock, with the victim's hitstop / stun carried
 *   across link hand-overs (docs/phase5-contract.md §4.1 rule 6).
 * `./scenario.ts` builds a whole predicted trace for a `TraceScenario`; `./compare.ts` uses the same two functions with
 * the engine's own contacts (rule conformance).
 *
 * Event ticks (relative to the execution's `move_start`, T = contact tick, N_a / N_v after `hitstopScale`, S = stun):
 * - contact: T = first tick whose move clock >= F (timeline `contacts[i].tick`).
 * - hitstop_end attacker: first tick after T no longer held (freeze T + N_a + 1); victim: T + N_v + 1. One event per
 *   stop: a contact of the same execution landing before the current stop's end tick extends it; the event carries the
 *   LAST extending contact as `contactTick`, the contact that started it as `startTick`, and
 *   `heldTicks = tick − startTick − 1` (= N for a stop nobody extended). No event when N = 0 (§4.1 rules 8, 12).
 * - victim_actionable: T + N_v + S + 1 (timeline `victimActionableTick`, no get-up, rule 11). Omitted only when a later
 *   contact lands on a tick < that tick (rule 10: a contact ON it is gap 1, the event is written first). `reaction` =
 *   'blockstun' for a guarded contact, else the authored type, 'none' when no reaction is authored (rule 12).
 * - cue: timeline `cueFirings` (move clock reaches trigger frame + delay). An execution left through a link drops the
 *   cues that have not fired before the hand-over tick (rule 3).
 * - move_end: finished → `moveEndTick` (the tick showing the last frame with no stop left), frame = total − 1
 *   (rule 13); link hand-over → the hand-over tick (the tick target frame 0 shows), frame = c − 1, reason 'cancelled'
 *   (rules 2, 14).
 * - move_start of a link target: the hand-over tick = first tick whose source move clock >= c (c = total:
 *   moveEndTick + 1).
 * - A slow-mode attacker stop still running at the hand-over carries into the target (rule 9): the target's clock
 *   advances slowScale per tick for the ticks left, so target frame k shows on T + attackerTickAt(c − F + k), exactly
 *   `classifyLink`. Its `hitstop_end` keeps the source's actor / exec and is written when the stop really ends.
 * Same-tick order (rule 10): hitstop_end, victim_actionable, move_end, move_start, (frame), contact, cue.
 */
import type { CombatProject, ComboLink, FeedbackCue, FeelOptions, MoveData } from '../../types/combat';
import { buildFeelTimeline, CUE_DEFAULT_TICKS, normalizeContacts, tickAtMoveFrame, type ContactEvent, type FeelTimeline } from '../feelTimeline';
import { attackerTickAt } from '../frameAdvantage';
import { canTakeLinkAt, getCueDelay, mergeHitState, resolveFeelOptions, type HitState, type ResolvedHitstop } from '../hitFeel';
import { ENGINE_TRACE_FORMAT, type EngineTrace, type TraceEvent, type TraceHeader, type TraceMoveStart } from './schema';

// ============================================================================ types

/** How an execution ends: runs to its last frame, is left through a link at source frame c, or is cut from outside. */
export type ExecutionEnd =
  | { kind: 'finished' }
  | { kind: 'handover'; transitionFrame: number }
  /** Interrupted: `tick` = the relative tick of the engine's move_end. */
  | { kind: 'cut'; tick: number };

export interface PredictedContact {
  /** Index into the normalized contacts actually used. */
  index: number;
  frame: number;
  hitboxId: string;
  blocked: boolean;
  /** Contact tick T. */
  tick: number;
  /** End tick of the victim stop this contact causes if nothing else lands (T + N_v + 1); null when N_v = 0. */
  victimStopEndTick: number | null;
  /** First actionable tick if nothing else lands (T + N_v + S + 1). */
  victimActionableTick: number;
  /** Reaction string of the trace ('blockstun' for a guarded contact, the authored type, 'none' when not authored). */
  reaction: string;
}

export interface PredictedStop {
  side: 'attacker' | 'victim';
  /** Tick of the contact that started the stop. */
  startTick: number;
  /** Tick of the contact that started or last extended it (the trace's `contactTick`). */
  contactTick: number;
  /** First tick no longer stopped (the `hitstop_end` tick). */
  endTick: number;
  /** endTick − startTick − 1. */
  heldTicks: number;
  mode: 'freeze' | 'slow';
}

export interface PredictedCue {
  cueId: string;
  cueType: string;
  trigger: 'frame' | 'on_hit' | 'on_whiff' | 'on_block';
  tick: number;
  contactIndex: number | null;
}

export interface IgnoredContact {
  contact: ContactEvent;
  /** Why the studio rules never let this contact happen. */
  reason: 'duplicate_hitbox' | 'frame_out_of_range' | 'after_handover';
}

/**
 * A slow-mode attacker stop that was still running when the execution was left through a link (§4.1 rule 9). The
 * target's frame k then shows `attackerTickAt(hitstop, k0 + k) − attackerTickAt(hitstop, k0)` ticks after its frame 0
 * (k0 = c − F, F = the contact frame that started / last extended the stop).
 */
export interface CarriedStop {
  hitstop: Pick<ResolvedHitstop, 'attackerFrames' | 'mode' | 'slowScale'>;
  k0: number;
}

/** One execution, ticks relative to its frame 0 (the `move_start` tick). */
export interface PredictedExecution {
  moveId: string;
  totalFrames: number;
  end: ExecutionEnd;
  contacts: PredictedContact[];
  ignoredContacts: IgnoredContact[];
  attackerStops: PredictedStop[];
  cues: PredictedCue[];
  moveEnd: { tick: number; frame: number; reason: 'finished' | 'cancelled' | 'interrupted' };
  /** Link hand-over: tick the target's frame 0 shows (= move_end tick); null unless `end.kind === 'handover'`. */
  handoverTick: number | null;
  /** Hit state of the execution at its end. */
  hitState: HitState;
  /** The move's resolved hitstop mode (also written on its victim stops). */
  hitstopMode: 'freeze' | 'slow';
  /** Set when a slow attacker stop is still running at the hand-over: pass it as `carryIn` of the target. */
  carryOut?: CarriedStop;
  /** Move clock per tick (float frame, global time scale) up to the move_end tick; only with `frames: true`. */
  frames?: { tick: number; frame: number; timeScale: number }[];
  /** Things the studio model cannot express exactly for this execution. */
  warnings: string[];
}

export interface PredictExecutionOptions {
  /** Project feel options (absent = all 1). */
  feel?: FeelOptions | null;
  end?: ExecutionEnd;
  /** Also return the per-tick move clock. */
  frames?: boolean;
  /** The previous execution's `carryOut` (a slow stop still running when this execution started). */
  carryIn?: CarriedStop | null;
}

// ============================================================================ helpers

const tlOpts = (feel: FeelOptions) => ({ feel, effects: false as const });
const total = (m: Pick<MoveData, 'totalFrames'>) => Math.max(1, Math.round(m.totalFrames));

/** Every move of the project by id (first one wins when ids repeat across weapons). */
export function projectMoves(project: Pick<CombatProject, 'weapons'>): Map<string, MoveData> {
  const out = new Map<string, MoveData>();
  for (const w of project.weapons) for (const m of w.moves) if (!out.has(m.id)) out.set(m.id, m);
  return out;
}

/** Hit state reached by the contacts that landed before source frame `c` (frames 0..c−1 were shown). */
export function hitStateBefore(contacts: readonly ContactEvent[], c: number): HitState {
  let hs: HitState = 'none';
  for (const x of contacts) if (x.frame < c) hs = mergeHitState(hs, x.blocked ? 'blocked' : 'hit');
  return hs;
}

export type TransitionResult =
  | { ok: true; transitionFrame: number; hitState: HitState; atMoveEnd: boolean }
  | { ok: false; reason: string };

/**
 * §4.1 rule 1: the first source frame c (1..total; total = "the source just ended") reached by the move clock for which
 * `canTakeLinkAt(source, link, c, hit state of the contacts before c)` holds. Contacts at c or later never happen
 * (target frame 0 replaces source frame c). An on_hit link out of a hit at F therefore transitions at
 * max(link start, F + 1), an always-link whose window opens before the first contact at the window start.
 */
export function predictTransition(source: MoveData, link: Pick<ComboLink, 'input' | 'cancelFrame' | 'condition'>, contacts: readonly ContactEvent[]): TransitionResult {
  const n = total(source);
  const cs = normalizeContacts(source, contacts);
  for (let c = 1; c <= n; c++) {
    const hs = hitStateBefore(cs, c);
    if (canTakeLinkAt(source, link, c, hs)) return { ok: true, transitionFrame: c, hitState: hs, atMoveEnd: c >= n };
  }
  const states = [...new Set([hitStateBefore(cs, 1), hitStateBefore(cs, n)])].join(' / ');
  return { ok: false, reason: `the link can never be taken here (hit state ${states}: its condition or its cancel window's condition never holds)` };
}

/** Hand-over tick (relative) for transition frame c: first tick whose move clock >= c; c = total → moveEndTick + 1. */
export function handoverTickOf(tl: Pick<FeelTimeline, 'ticks' | 'moveFrames' | 'moveEndTick'>, c: number): number {
  return c >= tl.moveFrames ? tl.moveEndTick + 1 : tickAtMoveFrame(tl, c);
}

function cueDurationTicks(cue: FeedbackCue): number {
  const d = cue.durationFrames;
  return d !== undefined && Number.isFinite(d) && d > 0 ? Math.round(d) : CUE_DEFAULT_TICKS.slow_mo;
}

/**
 * §4.1 rule 4: a slow_mo started by the source ends at the hand-over. Returns a copy of the move whose slow_mo cues
 * that fired once before the hand-over and outlast it end exactly there (steps into ticks <= hand-over stay slowed,
 * later ones run at scale 1); the ticks up to the hand-over are unchanged. A cue that fired several times and outlasts
 * the hand-over cannot be shortened per firing: reported as a warning.
 */
function endSlowMoAtHandover(move: MoveData, tl: FeelTimeline, handover: number, warnings: string[]): MoveData {
  const cues = move.feedbackCues ?? [];
  const fired = new Map<string, number[]>();
  for (const f of tl.cueFirings) if (f.type === 'slow_mo' && f.tick < handover) fired.set(f.cueId, [...(fired.get(f.cueId) ?? []), f.tick]);
  if (fired.size === 0) return move;
  let changed = false;
  const next = cues.map((cue) => {
    const ticks = fired.get(cue.id);
    if (!ticks) return cue;
    const dur = cueDurationTicks(cue);
    if (!ticks.some((t) => t + dur > handover)) return cue;
    if (ticks.length > 1) {
      warnings.push(`slow_mo cue ${cue.id} fired ${ticks.length}× and outlasts the hand-over: victim ticks after the hand-over may be off`);
      return cue;
    }
    changed = true;
    return { ...cue, durationFrames: Math.max(1, handover - ticks[0]) };
  });
  return changed ? { ...move, feedbackCues: next } : move;
}

/** First tick > from whose sample fails `held`, or the timeline length. */
function firstTickAfter(tl: FeelTimeline, from: number, held: (t: FeelTimeline['ticks'][number]) => boolean): number {
  for (let t = from + 1; t < tl.ticks.length; t++) if (!held(tl.ticks[t])) return t;
  return tl.ticks.length;
}

function findIgnored(move: MoveData, input: readonly ContactEvent[], used: readonly ContactEvent[]): IgnoredContact[] {
  const last = total(move) - 1;
  const pool = used.map((u) => `${u.frame}|${u.hitboxId}|${!!u.blocked}`);
  const out: IgnoredContact[] = [];
  for (const c of input) {
    const key = `${Math.round(c.frame)}|${String(c.hitboxId ?? '')}|${!!c.blocked}`;
    const i = pool.indexOf(key);
    if (i >= 0) {
      pool.splice(i, 1);
      continue;
    }
    const f = Math.round(c.frame);
    out.push({ contact: c, reason: !Number.isFinite(c.frame) || f < 0 || f > last ? 'frame_out_of_range' : 'duplicate_hitbox' });
  }
  return out;
}

// ============================================================================ one execution

/**
 * The expected events of ONE execution of `move` with `contacts` (engine contacts, or `predictContacts`), ticks
 * relative to its frame 0. See the file header for the exact tick of every event.
 */
export function predictExecution(move: MoveData, contacts: readonly ContactEvent[], opts: PredictExecutionOptions = {}): PredictedExecution {
  const feel = resolveFeelOptions({ feelOptions: opts.feel ?? undefined });
  const end: ExecutionEnd = opts.end ?? { kind: 'finished' };
  const warnings: string[] = [];
  const norm = normalizeContacts(move, contacts);
  const ignored = findIgnored(move, contacts, norm);
  let used = norm;
  let m = move;
  let handover: number | null = null;
  let c: number | null = null;
  if (end.kind === 'handover') {
    c = Math.max(1, Math.min(total(move), Math.round(end.transitionFrame)));
    const cut = c;
    used = norm.filter((x) => x.frame < cut);
    for (const x of norm) if (x.frame >= cut) ignored.push({ contact: x, reason: 'after_handover' });
    const tl0 = buildFeelTimeline(move, used, tlOpts(feel));
    handover = handoverTickOf(tl0, c);
    m = endSlowMoAtHandover(move, tl0, handover, warnings);
  }
  const tl = buildFeelTimeline(m, used, tlOpts(feel));
  const hs = tl.hitstop;
  const reactionOf = (blocked: boolean) => (blocked ? 'blockstun' : (tl.reaction?.type ?? 'none'));

  // per-contact victim data and attacker stops, each read from the timeline with the contacts up to and including it
  let predicted: PredictedContact[] = [];
  let attackerStops: PredictedStop[] = [];
  let open: PredictedStop | null = null;
  for (let i = 0; i < tl.contacts.length; i++) {
    const rc = tl.contacts[i];
    const pre = i === tl.contacts.length - 1 ? tl : buildFeelTimeline(m, used.slice(0, i + 1), tlOpts(feel));
    predicted.push({
      index: i,
      frame: rc.frame,
      hitboxId: rc.hitboxId,
      blocked: rc.blocked,
      tick: rc.tick,
      victimStopEndTick: hs.victimFrames > 0 ? firstTickAfter(pre, rc.tick, (tk) => tk.victim.phase === 'hitstop') : null,
      victimActionableTick: pre.contacts[i].victimActionableTick,
      reaction: reactionOf(rc.blocked),
    });
    if (hs.attackerFrames <= 0) continue;
    const endTick = firstTickAfter(pre, rc.tick, (tk) => tk.hitstop.active);
    if (open && rc.tick < open.endTick) {
      open.contactTick = rc.tick;
      open.endTick = endTick;
    } else {
      if (open) attackerStops.push(open);
      open = { side: 'attacker', startTick: rc.tick, contactTick: rc.tick, endTick, heldTicks: 0, mode: hs.mode };
    }
  }
  if (open) attackerStops.push(open);
  let carryOut: CarriedStop | undefined;
  for (const st of attackerStops) {
    st.heldTicks = Math.max(0, st.endTick - st.startTick - 1);
    if (handover !== null && c !== null && st.endTick > handover + 1) {
      // rule 9: the rest of a slow stop carries into the target
      const F = predicted.filter((x) => x.tick === st.contactTick).pop()?.frame ?? 0;
      carryOut = { hitstop: { attackerFrames: hs.attackerFrames, mode: hs.mode, slowScale: hs.slowScale }, k0: c - F };
      if (st.contactTick + attackerTickAt(hs, c - F) !== handover)
        warnings.push(`hand-over on tick ${handover} inside a slow stop differs from attackerTickAt (slow-mo during the stop?): target ticks may be off`);
    }
  }

  // cues: an execution left through a link drops what has not fired before the hand-over; a cut one what came after
  let cues: PredictedCue[] = tl.cueFirings.map((f) => ({ cueId: f.cueId, cueType: f.type, trigger: f.trigger, tick: f.tick, contactIndex: f.contactIndex }));
  if (handover !== null) {
    const h = handover;
    cues = cues.filter((f) => f.tick < h);
  }

  let moveEnd: PredictedExecution['moveEnd'];
  let lastShown: number;
  if (end.kind === 'handover') {
    moveEnd = { tick: handover as number, frame: (c as number) - 1, reason: 'cancelled' };
    lastShown = (handover as number) - 1;
  } else if (end.kind === 'cut') {
    const cut = Math.max(0, Math.round(end.tick));
    const at = tl.ticks[Math.min(cut, tl.ticks.length - 1)];
    moveEnd = { tick: cut, frame: Math.floor(at.frame + 1e-9), reason: 'interrupted' };
    lastShown = cut;
    cues = cues.filter((f) => f.tick <= cut);
    predicted = predicted.filter((x) => x.tick <= cut);
    attackerStops = attackerStops.filter((x) => x.startTick <= cut);
  } else {
    moveEnd = { tick: tl.moveEndTick, frame: tl.moveFrames - 1, reason: 'finished' };
    lastShown = tl.moveEndTick;
  }

  const hitState = predicted.reduce<HitState>((h, x) => mergeHitState(h, x.blocked ? 'blocked' : 'hit'), 'none');
  const out: PredictedExecution = {
    moveId: move.id,
    totalFrames: tl.moveFrames,
    end,
    contacts: predicted,
    ignoredContacts: ignored,
    attackerStops,
    cues,
    moveEnd,
    handoverTick: handover,
    hitState,
    hitstopMode: hs.mode,
    ...(carryOut ? { carryOut } : {}),
    warnings,
  };
  if (opts.frames) {
    out.frames = [];
    for (let t = 0; t <= lastShown && t < tl.ticks.length; t++) out.frames.push({ tick: t, frame: tl.ticks[t].frame, timeScale: tl.ticks[t].timeScale });
  }
  return opts.carryIn ? applyCarriedStop(out, m, tl, opts.carryIn) : out;
}

/**
 * Re-times an execution that started while the previous one's slow stop was still running (§4.1 rule 9). Target
 * clock thresholds k reached inside the carried stop (k0 + k <= N_a·s) show on w(k) = attackerTickAt(k0 + k) −
 * attackerTickAt(k0); everything later is the execution's own timeline shifted by the constant D = w(K) − K.
 * A contact of this execution inside the carried stop (it would merge both stops) and an own slow stop after a
 * fractional carried clock are not modelled exactly: warnings.
 */
function applyCarriedStop(p: PredictedExecution, move: MoveData, tl: FeelTimeline, carry: CarriedStop): PredictedExecution {
  const hs = carry.hitstop;
  const Na = Math.max(0, Math.round(hs.attackerFrames));
  if (hs.mode !== 'slow' || Na === 0) return p;
  const base = attackerTickAt(hs, carry.k0);
  const w = (k: number) => attackerTickAt(hs, carry.k0 + k) - base;
  const bound = Na * hs.slowScale - carry.k0; // target thresholds k <= bound are reached inside the carried stop
  const K = Na + 1;
  const D = w(K) - K;
  const inside = (k: number) => k <= bound + 1e-9;
  if (D === 0 && bound < 1) return p;
  const shiftOf = (threshold: number, ownTick: number) => (inside(threshold) ? w(threshold) - ownTick : D);
  const warnings = [...p.warnings];
  const contactShift = p.contacts.map((x) => shiftOf(x.frame, x.tick));
  if (p.contacts.some((x) => inside(x.frame))) warnings.push('a contact lands inside the slow stop carried over from the previous move: not modelled exactly');
  const frac = bound - Math.floor(bound + 1e-9);
  if (frac > 1e-9 && p.hitstopMode === 'slow' && p.contacts.length) warnings.push('own slow stop after a carried slow stop with a fractional clock: not modelled exactly');
  const contacts = p.contacts.map((x, i) => ({
    ...x,
    tick: x.tick + contactShift[i],
    victimStopEndTick: x.victimStopEndTick === null ? null : x.victimStopEndTick + contactShift[i],
    victimActionableTick: x.victimActionableTick + contactShift[i],
  }));
  const shiftAt = (contactTick: number) => {
    const i = p.contacts.findIndex((x) => x.tick === contactTick);
    return i >= 0 ? contactShift[i] : D;
  };
  const attackerStops = p.attackerStops.map((st) => {
    const ds = shiftAt(st.startTick);
    const dc = shiftAt(st.contactTick);
    return { ...st, startTick: st.startTick + ds, contactTick: st.contactTick + dc, endTick: st.endTick + dc, heldTicks: st.endTick + dc - (st.startTick + ds) - 1 };
  });
  const cues = p.cues.map((q) => {
    const threshold = cueThreshold(move, tl, q);
    return { ...q, tick: q.tick + (threshold === null ? D : shiftOf(threshold, q.tick)) };
  });
  const out: PredictedExecution = {
    ...p,
    contacts,
    attackerStops,
    cues,
    moveEnd: { ...p.moveEnd, tick: p.moveEnd.tick + D },
    handoverTick: p.handoverTick === null ? null : p.handoverTick + D,
    warnings,
  };
  if (p.frames) {
    const last = p.totalFrames - 1;
    const lastShown = (p.frames[p.frames.length - 1]?.tick ?? 0) + D;
    out.frames = [];
    for (let j = 0; j <= lastShown; j++) {
      const sinceContact = base + j;
      const frame =
        sinceContact <= Na
          ? Math.max(0, hs.slowScale * sinceContact - carry.k0)
          : tl.ticks[Math.min(Math.max(0, j - D), tl.ticks.length - 1)].frame + frac;
      out.frames.push({ tick: j, frame: Math.min(last, Math.round(frame * 1e9) / 1e9), timeScale: 1 });
    }
  }
  return out;
}

/** Move-clock threshold at which a cue firing happened (trigger frame / contact frame / whiff frame + delay). */
function cueThreshold(move: MoveData, tl: FeelTimeline, q: PredictedCue): number | null {
  const cue = (move.feedbackCues ?? []).find((x) => x.id === q.cueId);
  if (!cue) return null;
  const delay = getCueDelay(cue);
  if (q.trigger === 'frame') return Math.round(cue.frame) + delay;
  if (q.trigger === 'on_whiff') return tl.whiffFrame === null ? null : tl.whiffFrame + delay;
  const contact = q.contactIndex === null ? undefined : tl.contacts[q.contactIndex];
  return contact ? contact.frame + delay : null;
}

// ============================================================================ several executions → events

export interface AssembledExecution {
  actor: string;
  exec: number;
  /** Absolute tick of its move_start. */
  startTick: number;
  from?: TraceMoveStart['from'];
  /** Victim id used for its contacts / victim events. */
  victim: string;
  prediction: PredictedExecution;
}

/** Sort rank of events on the same tick (§4.1 rules 2 and 10). */
const RANK: Record<TraceEvent['type'], number> = { hitstop_end: 0, victim_actionable: 1, move_end: 2, move_start: 3, frame: 4, contact: 5, cue: 6 };

/** Engine-time seconds of a tick (diagnostics only). */
export const tickSeconds = (tick: number) => Math.round((tick / 60) * 1e6) / 1e6;

/**
 * Events of several executions on one absolute clock, in tick order. Victim stops / stun are merged per (actor,
 * victim) across executions (§4.1 rule 6): inside one execution a contact before the open stop's end extends it; a
 * contact of a LATER execution restarts the reaction, so the earlier stop's `hitstop_end` is written only when it had
 * already ended. A contact's `victim_actionable` is dropped only when a later contact lands on a tick before it
 * (rule 10).
 */
export function assembleTrace(executions: readonly AssembledExecution[]): TraceEvent[] {
  const out: { e: TraceEvent; order: number }[] = [];
  let order = 0;
  const push = (e: TraceEvent) => out.push({ e, order: order++ });

  for (const x of executions) {
    const p = x.prediction;
    const base = { actor: x.actor, exec: x.exec };
    const at = (tick: number) => ({ tick: x.startTick + tick, t: tickSeconds(x.startTick + tick), ...base });
    push({ type: 'move_start', ...at(0), moveId: p.moveId, ...(x.from ? { from: { ...x.from } } : {}) });
    if (p.frames) for (const f of p.frames) push({ type: 'frame', ...at(f.tick), frame: f.frame, ...(f.timeScale !== 1 ? { timeScale: f.timeScale } : {}) });
    for (const c of p.contacts) push({ type: 'contact', ...at(c.tick), moveId: p.moveId, frame: c.frame, hitboxId: c.hitboxId, victim: x.victim, blocked: c.blocked });
    for (const s of p.attackerStops)
      push({
        type: 'hitstop_end',
        ...at(s.endTick),
        side: 'attacker',
        subject: x.actor,
        contactTick: x.startTick + s.contactTick,
        startTick: x.startTick + s.startTick,
        heldTicks: s.heldTicks,
        mode: s.mode,
      });
    for (const q of p.cues) push({ type: 'cue', ...at(q.tick), moveId: p.moveId, cueId: q.cueId, cueType: q.cueType, trigger: q.trigger });
    push({ type: 'move_end', ...at(p.moveEnd.tick), moveId: p.moveId, frame: p.moveEnd.frame, reason: p.moveEnd.reason });
  }

  // victim side, per (actor, victim)
  const groups = new Map<string, AssembledExecution[]>();
  for (const x of executions) {
    const k = `${x.actor}\u0000${x.victim}`;
    groups.set(k, [...(groups.get(k) ?? []), x]);
  }
  type OpenStop = { x: AssembledExecution; startTick: number; contactTick: number; endTick: number };
  type Pending = { x: AssembledExecution; tick: number; contactTick: number; reaction: string };
  const emitStop = (s: OpenStop) =>
    push({
      type: 'hitstop_end',
      tick: s.endTick,
      t: tickSeconds(s.endTick),
      actor: s.x.actor,
      exec: s.x.exec,
      side: 'victim',
      subject: s.x.victim,
      contactTick: s.contactTick,
      startTick: s.startTick,
      heldTicks: Math.max(0, s.endTick - s.startTick - 1),
      mode: s.x.prediction.hitstopMode,
    });
  const emitActionable = (a: Pending) =>
    push({ type: 'victim_actionable', tick: a.tick, t: tickSeconds(a.tick), actor: a.x.actor, exec: a.x.exec, victim: a.x.victim, contactTick: a.contactTick, reaction: a.reaction });
  for (const list of groups.values()) {
    const all = list
      .flatMap((x) => x.prediction.contacts.map((c) => ({ x, c, abs: x.startTick + c.tick })))
      .sort((a, b) => a.abs - b.abs || a.x.startTick - b.x.startTick || a.c.index - b.c.index);
    let stop: OpenStop | null = null;
    let act: Pending | null = null;
    for (const { x, c, abs } of all) {
      if (act && abs >= act.tick) emitActionable(act);
      act = null;
      if (stop) {
        if (abs < stop.endTick) {
          if (stop.x === x && c.victimStopEndTick !== null) {
            stop.contactTick = abs;
            stop.endTick = x.startTick + c.victimStopEndTick;
          } else stop = null; // restarted by a later execution: this stop never ends as such
        } else {
          emitStop(stop);
          stop = null;
        }
      }
      if (!stop && c.victimStopEndTick !== null) stop = { x, startTick: abs, contactTick: abs, endTick: x.startTick + c.victimStopEndTick };
      act = { x, tick: x.startTick + c.victimActionableTick, contactTick: abs, reaction: c.reaction };
    }
    if (stop) emitStop(stop);
    if (act) emitActionable(act);
  }

  return out.sort((a, b) => a.e.tick - b.e.tick || RANK[a.e.type] - RANK[b.e.type] || a.order - b.order).map((o) => o.e);
}

/** A header for a studio-made trace. */
export function predictedHeader(opts: { exportId?: string; scenario?: string } = {}): TraceHeader {
  return {
    type: 'header',
    format: ENGINE_TRACE_FORMAT,
    engine: 'CombatForge studio prediction',
    tickRate: 60,
    ...(opts.exportId ? { exportId: opts.exportId } : {}),
    ...(opts.scenario ? { scenario: opts.scenario } : {}),
  };
}

/** Convenience: executions → a complete `EngineTrace`. */
export function buildPredictedTrace(executions: readonly AssembledExecution[], header: { exportId?: string; scenario?: string } = {}): EngineTrace {
  return { header: predictedHeader(header), events: assembleTrace(executions) };
}
