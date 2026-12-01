/**
 * CombatForge 3D: Balance Sim engine (pure TypeScript, no React / store imports).
 *
 * Deterministic frame-stepped duel between the player (executing a combo route in a
 * sustained-pressure loop) and one enemy profile. Damage, poise and link timing come
 * from `lib/combatMath` so every number agrees with the rest of the app.
 *
 * Model summary (all times derive from integer frames at the route's fps, 60 by default):
 *
 * - ROUTE: steps are executed in order. Step i -> i+1 starts at `getLinkStartFrame(prev, link)`
 *   when a ComboLink exists; a missing (broken) link or the last step plays the whole move.
 *   After the last step the route restarts from the first move (no link needed: neutral restart).
 *   Missing move ids are skipped, exactly like `computeRouteStats`.
 *
 * - STAMINA (soulslike rule):
 *   * A move can START only while stamina > 0. Starting subtracts `staminaCost` and stamina clamps
 *     at 0, so the last swing is always allowed ("you can swing on an almost empty bar").
 *   * Regeneration runs at `staminaRegenPerSec` up to `maxStamina`, `staminaRegenDelaySec` after the
 *     last spend. `staminaRegenMode` picks what "after the last spend" means:
 *       - 'after_action' (DEFAULT, soulslike): stamina does not regenerate while a stamina-spending
 *         move plays; the delay timer starts when that move ends (or is cancelled into the next move).
 *         Chaining attacks therefore drains the bar and an exhausted player must stop and wait.
 *       - 'after_spend' (literal): the delay counts from the instant the cost was paid and regen keeps
 *         ticking during the animation. With long moves this rarely stalls the player.
 *   * When a move cannot start the player idles (neutral) until stamina > `staminaResumeThreshold`
 *     (default 0, i.e. any stamina), then resumes the route at the step it was blocked on.
 *   * `staminaDepletedAtSec` = first time stamina reaches 0, or the first time a start is blocked.
 *
 * - HITS: each hitbox of a playing move lands once, at its (clamped) `startFrame`, provided the
 *   move was not cancelled before that frame (same rule as `computeMoveOutput(move, ctx, untilFrame)`).
 *   A hit at absolute frame f happens at t = f / fps.
 *
 * - POISE: accumulated poise damage decays by `poiseRegenPerSec / fps` per frame (never below 0).
 *   When it reaches `maxPoise` (> 0) a poise break is recorded and the accumulator resets to 0.
 *   `maxPoise <= 0` means the enemy cannot be staggered.
 *
 * - HP: `maxHp - cumulativeDamage`, clamped at 0. The first frame HP <= 0 sets `ttkSec`. The sim keeps
 *   running to the full duration (cumulative damage keeps rising, as against a training dummy).
 *
 * - ENEMY PRESSURE: the enemy attacks at t = k * attackCadenceSec (k = 1, 2, ...). At each attack the
 *   player's state at that frame is classified with priority:
 *     iframe window -> evaded | dodge_cancel window or idle/neutral -> dodgeable (safe) |
 *     hyper_armor window -> armored trade (takes damage, keeps acting) | otherwise -> unsafe hit.
 *   The player is never interrupted (pure pressure measurement), damage taken is only tallied.
 */
import type { CombatProject, EnemyProfile, FeelOptions, MoveData, PlayerStats, WeaponArchetype } from '../../types/combat';
import {
  computeHitDamage,
  computeHitPoise,
  computeMoveOutput,
  coveredFrameCount,
  findLink,
  firstWindowStart,
  framesToSeconds,
  getLinkStartFrame,
  hasWindowAtFrame,
} from '../../lib/combatMath';
import { DEFAULT_FPS } from '../../lib/constants';
import { canTakeLinkAt, mergeHitState, type HitState } from '../../lib/hitFeel';
import { buildFeelTimeline, hasSlowMoCue, realTimeOf, type ContactEvent } from '../../lib/feelTimeline';
import { applyChargeLevel, computeMoveFeel, isGuardedHit, linkHasCondition } from './simFeelCore';
import type { RiskLevel } from '../../lib/tickRate';

// ============================================================================ types

export interface SimInput {
  weapon: WeaponArchetype;
  routeMoveIds: string[];
  enemy: EnemyProfile;
  player: PlayerStats;
  /** Simulated time span in seconds. Default 30. */
  durationSec?: number;
  /** Chart samples per second. Default 20. 0 disables samples. */
  sampleHz?: number;
  /** After a blocked start, resume once stamina exceeds this value. Default 0. */
  staminaResumeThreshold?: number;
  /** See the STAMINA notes at the top of this file. Default 'after_action'. */
  staminaRegenMode?: StaminaRegenMode;
  /** Skip samples and events (used for batch sweeps). Default false. */
  lean?: boolean;
  // ---- Phase 4 hit-feel rules (all default off = the legacy sim, bit-identical)
  /**
   * Count hitstop and slow-mo as real time: every contact holds the attacker
   * `resolveHitstop(move, feel).attackerFrames` ticks (slow mode: advances `slowScale` frames per tick)
   * and slow_mo cues slow the move down (× FeelOptions.slowMoScale), so moves, links and the route cycle
   * get longer in real time while the world (enemy cadence, stamina regen, poise decay) keeps running.
   * The clock is THE feel timeline (`buildFeelTimeline` + `realTimeOf`, the figure the Studio "real time"
   * readout shows); a slow-mo still running at a link hand-over does not slow the next move. Default false.
   */
  countHitstop?: boolean;
  /** Project FeelOptions (hitstopScale) used with countHitstop. */
  feel?: FeelOptions | null;
  /** Share 0..1 of hits the dummy guards (deterministic, evenly spread). Guarded hits deal no damage / poise. Default 0. */
  guardShare?: number;
  /** Charge level 0..1 applied to moves with `charge` (see simFeelCore.applyChargeLevel). Default 0. */
  chargeLevel?: number;
}

export type StaminaRegenMode = 'after_action' | 'after_spend';

export interface SimSample {
  t: number;
  cumulativeDamage: number;
  enemyHp: number;
  stamina: number;
  enemyPoise: number;
}

export type SimEventType = 'hit' | 'poise_break' | 'stamina_out' | 'enemy_attack' | 'kill' | 'guarded';
export type EnemyAttackOutcome = 'evaded' | 'dodgeable' | 'armored' | 'unsafe';

export interface SimEvent {
  t: number;
  type: SimEventType;
  moveId?: string;
  /** hit: damage dealt; poise_break: break count; enemy_attack: damage taken; kill: cumulative damage. */
  value?: number;
  /** Only for enemy_attack events. */
  outcome?: EnemyAttackOutcome;
}

export type SafetyRating = 'safe' | 'risky' | 'dangerous';

export interface DodgeSafety {
  /** Fraction of enemy attacks the player could avoid (evaded + dodgeable), 0..1. */
  score: number;
  rating: SafetyRating;
  attacks: number;
  evaded: number;
  dodgeable: number;
  armored: number;
  unsafe: number;
  damageTaken: number;
  /** Longest run of consecutive route frames without a dodge_cancel or iframe window (route looped). */
  longestCommitFrames: number;
  /** Fraction of one route cycle's frames covered by dodge_cancel or iframe. */
  staticSafeFraction: number;
}

export interface SimResult {
  /** True when the route resolved to no playable move. */
  empty: boolean;
  durationSec: number;
  fps: number;
  /** Damage per second until the kill, or over the whole duration when the enemy survives. */
  dps: number;
  /** Total damage / duration (dummy damage, independent of the kill). */
  sustainedDps: number;
  ttkSec: number | null;
  staminaDepletedAtSec: number | null;
  firstPoiseBreakAtSec: number | null;
  poiseBreakCount: number;
  totalDamage: number;
  totalHits: number;
  movesExecuted: number;
  /** Frames spent idle because stamina was empty. */
  idleFrames: number;
  /** Length of one route cycle in seconds (no stamina stalls). */
  cycleSec: number;
  /** Index of the first route step whose link to the next step is missing, else null. */
  brokenAt: number | null;
  enemyHpAtEnd: number;
  dodgeSafety: DodgeSafety;
  samples: SimSample[];
  events: SimEvent[];
  /** Phase 4: hits the dummy guarded (no damage / poise; only with guardShare > 0). */
  guardedHits: number;
  /** Phase 4: seconds the attacker spent in hitstop (only with countHitstop). */
  hitstopSec: number;
  /** Phase 4: extra seconds caused by slow_mo cues in the completed executions (only with countHitstop). */
  slowMoSec: number;
  /** Phase 4: executions whose link to the next step was blocked by a cancel condition (the step played to its end). */
  conditionBlocks: number;
  /** True when any Phase 4 rule changed the plan (hitstop / guard / charge / conditional link). */
  feelRules: boolean;
}

// ============================================================================ helpers

/** Safety rating thresholds on the safe fraction. */
export const SAFETY_THRESHOLDS = { safe: 0.7, risky: 0.4 } as const;

export function rateSafety(score: number): SafetyRating {
  if (score >= SAFETY_THRESHOLDS.safe) return 'safe';
  if (score >= SAFETY_THRESHOLDS.risky) return 'risky';
  return 'dangerous';
}

/** Default route: all of the weapon's moves, in list order. */
export function getDefaultRoute(weapon: WeaponArchetype): string[] {
  return weapon.moves.map((m) => m.id);
}

/** Route used for a weapon when none is chosen: first combo route, else all moves. */
export function getPrimaryRoute(weapon: WeaponArchetype): { routeId: string | null; name: string; moveIds: string[] } {
  const r = weapon.comboRoutes.find((x) => x.moveIds.length > 0) ?? weapon.comboRoutes[0];
  if (r) return { routeId: r.id, name: r.name, moveIds: [...r.moveIds] };
  return { routeId: null, name: 'All moves (default loop)', moveIds: getDefaultRoute(weapon) };
}

const num = (v: number, fallback = 0): number => (Number.isFinite(v) ? v : fallback);

export interface PlannedHit {
  /** Local frame (legacy) or local real tick (countHitstop) the hit lands on. */
  frame: number;
  damage: number;
  poise: number;
  /** Phase 4: the dummy guarded this hit (damage / poise are 0). */
  blocked?: boolean;
}

export interface PlannedStep {
  move: MoveData;
  /** Frames played before the next step starts (real ticks when hitstop is counted). */
  framesUsed: number;
  /** Hits that land within framesUsed, sorted by frame. */
  hits: PlannedHit[];
  stamina: number;
  /** Per local frame: 0 = committed, 1 = dodge_cancel, 2 = iframe, 3 = hyper_armor. */
  frameState: Uint8Array;
  /** Phase 4: move frames before the transition (= framesUsed unless hitstop is counted). */
  moveFramesUsed?: number;
  /** Phase 4: 1 on the local ticks the attacker is held by hitstop. */
  held?: Uint8Array;
  /** Phase 4: extra ticks of this execution caused by slow_mo cues (`MoveRealTime.slowMoTicks`). */
  slowMoTicks?: number;
  /** Phase 4: the link to the next step exists but its condition blocked it (the step plays to its end). */
  linkBlocked?: boolean;
}

const FS_COMMIT = 0;
const FS_DODGE = 1;
const FS_IFRAME = 2;
const FS_ARMOR = 3;

export interface RoutePlan {
  steps: PlannedStep[];
  fps: number;
  cycleFrames: number;
  brokenAt: number | null;
}

/** Resolves a route into playable steps (link timing, landing hits, per-frame defensive state). */
/**
 * Per-frame state of a move (0 = committed, 1 = dodge_cancel, 2 = iframe, 3 = hyper_armor; iframe wins,
 * then dodge cancel, then armor) for frames 0..n-1, cached per move object: the scaling / comparison
 * sweeps run dozens of sims of the same moves per edit.
 */
const frameStateCache = new WeakMap<MoveData, Uint8Array>();
function moveFrameStates(move: MoveData, n: number): Uint8Array {
  const hit = frameStateCache.get(move);
  if (hit && hit.length >= n) return hit;
  const len = Math.max(n, Math.max(1, Math.round(num(move.totalFrames, 1))));
  const out = new Uint8Array(len);
  for (let f = 0; f < len; f++) {
    if (hasWindowAtFrame(move, 'iframe', f)) out[f] = FS_IFRAME;
    else if (hasWindowAtFrame(move, 'dodge_cancel', f)) out[f] = FS_DODGE;
    else if (hasWindowAtFrame(move, 'hyper_armor', f)) out[f] = FS_ARMOR;
    else out[f] = FS_COMMIT;
  }
  frameStateCache.set(move, out);
  return out;
}

export function planRoute(weapon: WeaponArchetype, routeMoveIds: string[], ctx: { enemy: EnemyProfile; player: PlayerStats }): RoutePlan {
  const byId = new Map(weapon.moves.map((m) => [m.id, m]));
  const moves = routeMoveIds.map((id) => byId.get(id)).filter((m): m is MoveData => !!m);
  const steps: PlannedStep[] = [];
  let brokenAt: number | null = null;
  let cycleFrames = 0;
  for (let i = 0; i < moves.length; i++) {
    const move = moves[i];
    const next = moves[i + 1];
    const link = next ? findLink(move, next.id) : null;
    if (next && !link && brokenAt === null) brokenAt = i;
    const total = Math.max(1, Math.round(num(move.totalFrames, 1)));
    const framesUsed = next && link ? getLinkStartFrame(move, link) : total;
    const hits: PlannedHit[] = [];
    for (const hb of move.hitboxes) {
      const frame = Math.max(0, Math.round(num(hb.startFrame)));
      if (frame >= framesUsed) continue;
      hits.push({
        frame,
        damage: num(computeHitDamage(move, hb, ctx)),
        poise: num(computeHitPoise(move, hb)),
      });
    }
    hits.sort((a, b) => a.frame - b.frame);
    const frameState = moveFrameStates(move, framesUsed).slice(0, framesUsed);
    steps.push({ move, framesUsed, hits, stamina: Math.max(0, num(move.staminaCost)), frameState });
    cycleFrames += framesUsed;
  }
  const fps = moves[0]?.fps && moves[0].fps > 0 ? moves[0].fps : DEFAULT_FPS;
  return { steps, fps, cycleFrames, brokenAt };
}

// ============================================================================ Phase 4 planner

export interface FeelPlanOptions {
  countHitstop?: boolean;
  feel?: FeelOptions | null;
  guardShare?: number;
  chargeLevel?: number;
}

/**
 * Route planner with the Phase 4 rules. A step is planned per guard pattern of its hits
 * (memoized), because an on-hit-only link is only taken when an unguarded hit landed before it.
 */
export interface FeelPlanner {
  /** Number of playable steps. */
  count: number;
  fps: number;
  brokenAt: number | null;
  /** Plays step `index` when the run has already landed `hitSeq` hits (decides which hits are guarded). */
  step(index: number, hitSeq: number): PlannedStep;
  /** One route cycle starting with hit 0 (used for the static stats and the cycle length). */
  firstCycle: RoutePlan;
  /** The moves as executed (charge applied). */
  moves: MoveData[];
}

/** True when the options switch on any Phase 4 sim rule for this route (else the legacy planner is used). */
export function feelRulesActive(weapon: WeaponArchetype, routeMoveIds: string[], opts: FeelPlanOptions): boolean {
  if (opts.countHitstop || (opts.guardShare ?? 0) > 0) return true;
  const byId = new Map(weapon.moves.map((m) => [m.id, m]));
  const moves = routeMoveIds.map((id) => byId.get(id)).filter((m): m is MoveData => !!m);
  if ((opts.chargeLevel ?? 0) > 0 && moves.some((m) => !!m.charge)) return true;
  for (let i = 0; i + 1 < moves.length; i++) {
    const link = findLink(moves[i], moves[i + 1].id);
    if (link && linkHasCondition(moves[i], link)) return true;
  }
  return false;
}

export function createFeelPlanner(
  weapon: WeaponArchetype,
  routeMoveIds: string[],
  ctx: { enemy: EnemyProfile; player: PlayerStats },
  opts: FeelPlanOptions,
): FeelPlanner {
  const byId = new Map(weapon.moves.map((m) => [m.id, m]));
  const chargeLevel = Math.max(0, Math.min(1, num(opts.chargeLevel ?? 0)));
  const guardShare = Math.max(0, Math.min(1, num(opts.guardShare ?? 0)));
  const moves = routeMoveIds
    .map((id) => byId.get(id))
    .filter((m): m is MoveData => !!m)
    .map((m) => applyChargeLevel(m, chargeLevel));
  const fps = moves[0]?.fps && moves[0].fps > 0 ? moves[0].fps : DEFAULT_FPS;
  let brokenAt: number | null = null;
  const links = moves.map((m, i) => {
    const next = moves[i + 1];
    const link = next ? findLink(m, next.id) : null;
    if (next && !link && brokenAt === null) brokenAt = i;
    return link;
  });
  // static per-step data
  const base = moves.map((move) => {
    const total = Math.max(1, Math.round(num(move.totalFrames, 1)));
    const hits = move.hitboxes
      .map((hb) => ({
        frame: Math.max(0, Math.round(num(hb.startFrame))),
        damage: num(computeHitDamage(move, hb, ctx)),
        poise: num(computeHitPoise(move, hb)),
        hitboxId: hb.id,
      }))
      .sort((a, b) => a.frame - b.frame);
    return { move, total, hits, slowMo: hasSlowMoCue(move) };
  });
  const memo = new Map<string, PlannedStep>();

  const build = (i: number, flags: boolean[]): PlannedStep => {
    const { move, total, hits: all, slowMo } = base[i];
    const link = links[i];
    let framesUsed = total;
    let linkBlocked = false;
    if (link) {
      if (!linkHasCondition(move, link)) framesUsed = getLinkStartFrame(move, link);
      else {
        let found = -1;
        for (let c = 1; c <= total && found < 0; c++) {
          let state: HitState = 'none';
          for (let k = 0; k < all.length && all[k].frame < c; k++) state = mergeHitState(state, flags[k] ? 'blocked' : 'hit');
          if (canTakeLinkAt(move, link, c, state)) found = c;
        }
        if (found > 0) framesUsed = found;
        else linkBlocked = true;
      }
    }
    const hits: PlannedHit[] = [];
    const contacts: ContactEvent[] = [];
    all.forEach((h, k) => {
      if (h.frame >= framesUsed) return;
      hits.push(flags[k] ? { frame: h.frame, damage: 0, poise: 0, blocked: true } : { frame: h.frame, damage: h.damage, poise: h.poise });
      contacts.push({ frame: h.frame, hitboxId: h.hitboxId, blocked: flags[k] });
    });
    const states = moveFrameStates(move, Math.max(total, framesUsed));
    const stateAt = (f: number) => states[f];
    const stamina = Math.max(0, num(move.staminaCost));
    if (!opts.countHitstop) {
      const frameState = new Uint8Array(framesUsed);
      for (let f = 0; f < framesUsed; f++) frameState[f] = stateAt(f);
      return { move, framesUsed, hits, stamina, frameState, moveFramesUsed: framesUsed, linkBlocked };
    }
    // real time = the feel timeline of this execution (hitstop + slow-mo), cut at the link hand-over
    const tlOpts = { feel: opts.feel, effects: false } as const;
    const tl = buildFeelTimeline(move, contacts, tlOpts);
    const rt = realTimeOf(tl, slowMo ? buildFeelTimeline(move, contacts, { ...tlOpts, slowMo: false }) : null, framesUsed);
    const ticks = Math.max(1, rt.realTicks);
    const frameState = new Uint8Array(ticks);
    const held = new Uint8Array(ticks);
    for (let t = 0; t < ticks; t++) {
      const tk = tl.ticks[Math.min(t, tl.ticks.length - 1)];
      frameState[t] = stateAt(Math.min(total - 1, Math.floor(tk.frame + 1e-9)));
      if (t > 0 && tk.hitstop.active) held[t] = 1;
    }
    // contacts are resolved in frame order (same order as `hits`); one per hitbox id
    const used = new Set<number>();
    const tickHits = hits.map((h, k) => {
      const id = contacts[k].hitboxId;
      const ri = tl.contacts.findIndex((c, j) => !used.has(j) && c.frame === h.frame && c.hitboxId === id);
      if (ri >= 0) used.add(ri);
      const tick = ri >= 0 ? tl.contacts[ri].tick : tl.ticks.find((tk) => tk.frame >= h.frame - 1e-9)?.tick ?? ticks - 1;
      return { ...h, frame: Math.min(ticks - 1, tick) };
    });
    return { move, framesUsed: ticks, hits: tickHits, stamina, frameState, moveFramesUsed: framesUsed, held, slowMoTicks: rt.slowMoTicks, linkBlocked };
  };

  const step = (i: number, hitSeq: number): PlannedStep => {
    const n = base[i].hits.length;
    const flags: boolean[] = [];
    for (let k = 0; k < n; k++) flags.push(isGuardedHit(hitSeq + k, guardShare));
    const key = `${i}:${flags.map((b) => (b ? 1 : 0)).join('')}`;
    let s = memo.get(key);
    if (!s) {
      s = build(i, flags);
      memo.set(key, s);
    }
    return s;
  };

  const steps: PlannedStep[] = [];
  let seq = 0;
  let cycleFrames = 0;
  for (let i = 0; i < moves.length; i++) {
    const s = step(i, seq);
    seq += s.hits.length;
    steps.push(s);
    cycleFrames += s.framesUsed;
  }
  return { count: moves.length, fps, brokenAt, step, firstCycle: { steps, fps, cycleFrames, brokenAt }, moves };
}

/** Longest committed run (route looped) and safe fraction over one route cycle. */
function staticCommitStats(plan: RoutePlan): { longest: number; safeFraction: number } {
  const n = plan.cycleFrames;
  if (n === 0) return { longest: 0, safeFraction: 0 };
  const flags = new Uint8Array(n);
  let k = 0;
  let safe = 0;
  for (const s of plan.steps) {
    for (let f = 0; f < s.framesUsed; f++) {
      const st = s.frameState[f];
      const isSafe = st === FS_DODGE || st === FS_IFRAME ? 1 : 0;
      flags[k++] = isSafe;
      safe += isSafe;
    }
  }
  if (safe === 0) return { longest: n, safeFraction: 0 };
  let longest = 0;
  let run = 0;
  for (let i = 0; i < 2 * n; i++) {
    if (flags[i % n]) run = 0;
    else {
      run++;
      if (run > longest) longest = run;
    }
  }
  return { longest: Math.min(longest, n), safeFraction: safe / n };
}

function round4(v: number): number {
  return Math.round(v * 10000) / 10000;
}

// ============================================================================ simulateCombat

export function simulateCombat(input: SimInput): SimResult {
  const { weapon, routeMoveIds, enemy, player } = input;
  const durationSec = Math.max(0, num(input.durationSec ?? 30, 30));
  const sampleHz = Math.max(0, num(input.sampleHz ?? 20, 20));
  const lean = !!input.lean;
  const resumeThreshold = Math.max(0, num(input.staminaResumeThreshold ?? 0));
  const regenAfterAction = (input.staminaRegenMode ?? 'after_action') === 'after_action';

  const feelOpts: FeelPlanOptions = {
    countHitstop: !!input.countHitstop,
    feel: input.feel,
    guardShare: input.guardShare,
    chargeLevel: input.chargeLevel,
  };
  const planner = feelRulesActive(weapon, routeMoveIds, feelOpts) ? createFeelPlanner(weapon, routeMoveIds, { enemy, player }, feelOpts) : null;
  const plan = planner ? planner.firstCycle : planRoute(weapon, routeMoveIds, { enemy, player });
  const fps = plan.fps;
  const totalFrames = Math.round(durationSec * fps);

  const maxHp = Math.max(0, num(enemy.maxHp));
  const maxPoise = num(enemy.maxPoise);
  const poiseDecayPerFrame = Math.max(0, num(enemy.poiseRegenPerSec)) / fps;
  const maxStamina = Math.max(0, num(player.maxStamina));
  const regenPerFrame = Math.max(0, num(player.staminaRegenPerSec)) / fps;
  const regenDelayFrames = Math.max(0, Math.round(Math.max(0, num(player.staminaRegenDelaySec)) * fps));
  const cadenceFrames = num(enemy.attackCadenceSec) > 0 ? num(enemy.attackCadenceSec) * fps : 0;
  const enemyAttackDamage = Math.max(0, num(enemy.attackDamage));

  const samples: SimSample[] = [];
  const events: SimEvent[] = [];
  const sampleEvery = !lean && sampleHz > 0 ? fps / sampleHz : 0;
  let sampleIdx = 0;
  let nextSampleFrame = sampleEvery > 0 ? 0 : Infinity;

  // ---- state
  let stamina = maxStamina;
  /** Frame from which the regen delay is counted (spend instant or end of the spending move). */
  let regenAnchor = -Infinity;
  /** True while a stamina-spending move plays (regen paused in 'after_action' mode). */
  let spendingActive = false;
  let cumulativeDamage = 0;
  let poise = 0;
  let poiseBreakCount = 0;
  let firstPoiseBreakAt: number | null = null;
  let ttkSec: number | null = null;
  let damageAtKill = 0;
  let staminaOutAt: number | null = null;
  let totalHits = 0;
  let movesExecuted = 0;
  let idleFrames = 0;
  // Phase 4 counters (stay 0 on the legacy path)
  let hitSeq = 0;
  let guardedHits = 0;
  let hitstopTicks = 0;
  let slowMoTicks = 0;
  let conditionBlocks = 0;
  /** The step being played (legacy: plan.steps[stepIdx]). */
  let cur: PlannedStep | null = null;

  let stepIdx = 0; // next / current route step
  let playing = false;
  let localFrame = 0;
  let hitCursor = 0;
  let blocked = false;

  // enemy pressure
  let attackK = 1;
  let nextAttackFrame = cadenceFrames > 0 ? Math.round(attackK * cadenceFrames) : Infinity;
  let attacks = 0;
  let evaded = 0;
  let dodgeable = 0;
  let armored = 0;
  let unsafe = 0;
  let damageTaken = 0;

  const steps = plan.steps;
  const empty = steps.length === 0;

  const markStaminaOut = (frame: number) => {
    if (staminaOutAt !== null) return;
    staminaOutAt = frame / fps;
    if (!lean) events.push({ t: round4(staminaOutAt), type: 'stamina_out', value: stamina });
  };

  const pushSample = (t: number) => {
    samples.push({
      t: round4(t),
      cumulativeDamage: round4(cumulativeDamage),
      enemyHp: round4(Math.max(0, maxHp - cumulativeDamage)),
      stamina: round4(stamina),
      enemyPoise: round4(poise),
    });
  };

  for (let f = 0; f < totalFrames; f++) {
    // sample the state at the START of frame f
    if (f >= nextSampleFrame) {
      pushSample(f / fps);
      sampleIdx++;
      nextSampleFrame = Math.round(sampleIdx * sampleEvery);
    }

    // 1) start the next move when free
    if (!empty && !playing) {
      const step = planner ? planner.step(stepIdx, hitSeq) : steps[stepIdx];
      const canStart = blocked ? stamina > resumeThreshold && stamina > 0 : stamina > 0;
      if (canStart) {
        blocked = false;
        playing = true;
        cur = step;
        if (step.linkBlocked) conditionBlocks++;
        localFrame = 0;
        hitCursor = 0;
        movesExecuted++;
        if (step.stamina > 0) {
          stamina = Math.max(0, stamina - step.stamina);
          regenAnchor = f;
          spendingActive = regenAfterAction;
          if (stamina <= 0) markStaminaOut(f);
        }
      } else {
        if (!blocked) markStaminaOut(f);
        blocked = true;
      }
    }

    // 2) land hits of the playing move at this local frame
    let curStep: PlannedStep | null = null;
    if (playing) {
      curStep = cur ?? steps[stepIdx];
      const hits = curStep.hits;
      if (curStep.held && curStep.held[localFrame]) hitstopTicks++;
      while (hitCursor < hits.length && hits[hitCursor].frame === localFrame) {
        const h = hits[hitCursor++];
        hitSeq++;
        if (h.blocked) {
          guardedHits++;
          if (!lean) events.push({ t: round4(f / fps), type: 'guarded', moveId: curStep.move.id, value: 0 });
          continue;
        }
        cumulativeDamage += h.damage;
        totalHits++;
        if (!lean) events.push({ t: round4(f / fps), type: 'hit', moveId: curStep.move.id, value: round4(h.damage) });
        if (ttkSec === null && cumulativeDamage >= maxHp - 1e-9 && (h.damage > 0 || maxHp <= 0)) {
          ttkSec = f / fps;
          damageAtKill = cumulativeDamage;
          if (!lean) events.push({ t: round4(ttkSec), type: 'kill', value: round4(cumulativeDamage) });
        }
        if (maxPoise > 0 && h.poise > 0) {
          poise += h.poise;
          if (poise >= maxPoise - 1e-9) {
            poiseBreakCount++;
            poise = 0;
            if (firstPoiseBreakAt === null) firstPoiseBreakAt = f / fps;
            if (!lean) events.push({ t: round4(f / fps), type: 'poise_break', moveId: curStep.move.id, value: poiseBreakCount });
          }
        }
      }
    } else if (!empty) {
      idleFrames++;
    }

    // 3) enemy attack at this frame
    if (f === nextAttackFrame) {
      attacks++;
      let outcome: EnemyAttackOutcome;
      if (!curStep) outcome = 'dodgeable';
      else {
        const st = curStep.frameState[localFrame];
        outcome = st === FS_IFRAME ? 'evaded' : st === FS_DODGE ? 'dodgeable' : st === FS_ARMOR ? 'armored' : 'unsafe';
      }
      let taken = 0;
      if (outcome === 'evaded') evaded++;
      else if (outcome === 'dodgeable') dodgeable++;
      else if (outcome === 'armored') {
        armored++;
        taken = enemyAttackDamage;
      } else {
        unsafe++;
        taken = enemyAttackDamage;
      }
      damageTaken += taken;
      if (!lean) events.push({ t: round4(f / fps), type: 'enemy_attack', value: taken, outcome, moveId: curStep?.move.id });
      attackK++;
      nextAttackFrame = Math.round(attackK * cadenceFrames);
    }

    // 4) advance the move
    if (playing && curStep) {
      localFrame++;
      if (localFrame >= curStep.framesUsed) {
        slowMoTicks += curStep.slowMoTicks ?? 0;
        playing = false;
        cur = null;
        stepIdx = (stepIdx + 1) % steps.length;
        if (spendingActive) {
          spendingActive = false;
          regenAnchor = f + 1; // delay starts once the action is over
        }
      }
    }

    // 5) end-of-frame regen / decay
    if (!spendingActive && f - regenAnchor >= regenDelayFrames && stamina < maxStamina) {
      stamina = Math.min(maxStamina, stamina + regenPerFrame);
    }
    if (poise > 0) poise = Math.max(0, poise - poiseDecayPerFrame);
  }
  if (sampleEvery > 0) pushSample(durationSec);

  const { longest, safeFraction } = staticCommitStats(plan);
  const safeCount = evaded + dodgeable;
  const score = empty ? 0 : attacks > 0 ? safeCount / attacks : safeFraction;

  let dps = 0;
  if (!empty) {
    if (ttkSec !== null) dps = damageAtKill / Math.max(ttkSec, 1 / fps);
    else dps = durationSec > 0 ? cumulativeDamage / durationSec : 0;
  }

  return {
    empty,
    durationSec,
    fps,
    dps,
    sustainedDps: durationSec > 0 ? cumulativeDamage / durationSec : 0,
    ttkSec,
    staminaDepletedAtSec: staminaOutAt,
    firstPoiseBreakAtSec: firstPoiseBreakAt,
    poiseBreakCount,
    totalDamage: cumulativeDamage,
    totalHits,
    movesExecuted,
    idleFrames,
    cycleSec: framesToSeconds(plan.cycleFrames, fps),
    brokenAt: plan.brokenAt,
    enemyHpAtEnd: Math.max(0, maxHp - cumulativeDamage),
    dodgeSafety: {
      score,
      rating: rateSafety(score),
      attacks,
      evaded,
      dodgeable,
      armored,
      unsafe,
      damageTaken,
      longestCommitFrames: longest,
      staticSafeFraction: safeFraction,
    },
    samples,
    events,
    guardedHits,
    hitstopSec: hitstopTicks / fps,
    slowMoSec: slowMoTicks / fps,
    conditionBlocks,
    feelRules: planner !== null,
  };
}

// ============================================================================ weapon comparison

export interface SweepOptions extends FeelPlanOptions {
  durationSec?: number;
  staminaResumeThreshold?: number;
  staminaRegenMode?: StaminaRegenMode;
}

/** The Phase 4 rule options of a sweep (undefined values keep the legacy sim). */
function feelSweep(o: FeelPlanOptions): FeelPlanOptions {
  return { countHitstop: o.countHitstop, feel: o.feel, guardShare: o.guardShare, chargeLevel: o.chargeLevel };
}

export interface CompareOptions extends SweepOptions {
  /** Override the route per weapon id (e.g. the route chosen in the UI for the selected weapon). */
  routeOverrides?: Record<string, string[]>;
}

export interface WeaponComparisonRow {
  id: string;
  name: string;
  color: string;
  routeName: string;
  moveIds: string[];
  dps: number;
  sustainedDps: number;
  ttkSec: number | null;
  staminaDepletedAtSec: number | null;
  firstPoiseBreakAtSec: number | null;
  poiseBreakCount: number;
  dodgeSafetyScore: number;
  dodgeSafetyRating: SafetyRating;
  totalDamage: number;
}

export function compareWeapons(
  project: Pick<CombatProject, 'weapons'>,
  enemy: EnemyProfile,
  player: PlayerStats,
  opts: CompareOptions = {},
): WeaponComparisonRow[] {
  return project.weapons.map((weapon) => {
    const primary = getPrimaryRoute(weapon);
    const override = opts.routeOverrides?.[weapon.id];
    const moveIds = override ?? primary.moveIds;
    const routeName = override
      ? (weapon.comboRoutes.find((r) => sameIds(r.moveIds, override))?.name ?? 'All moves (default loop)')
      : primary.name;
    const r = simulateCombat({
      weapon,
      routeMoveIds: moveIds,
      enemy,
      player,
      durationSec: opts.durationSec,
      staminaResumeThreshold: opts.staminaResumeThreshold,
      staminaRegenMode: opts.staminaRegenMode,
      lean: true,
      ...feelSweep(opts),
    });
    return {
      id: weapon.id,
      name: weapon.name,
      color: weapon.color,
      routeName,
      moveIds,
      dps: r.dps,
      sustainedDps: r.sustainedDps,
      ttkSec: r.ttkSec,
      staminaDepletedAtSec: r.staminaDepletedAtSec,
      firstPoiseBreakAtSec: r.firstPoiseBreakAtSec,
      poiseBreakCount: r.poiseBreakCount,
      dodgeSafetyScore: r.dodgeSafety.score,
      dodgeSafetyRating: r.dodgeSafety.rating,
      totalDamage: r.totalDamage,
    };
  });
}

function sameIds(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

// ============================================================================ scaling curves

export interface RangeSpec {
  min: number;
  max: number;
  step: number;
}

export interface ScalingOptions extends SweepOptions {
  /** Attack power percent range. Default 50..200 step 10. */
  attackPower?: RangeSpec;
  /** Max stamina range. Default 60..240 step 20. */
  maxStamina?: RangeSpec;
}

export interface AttackScalingPoint {
  attackPower: number;
  dps: number;
  sustainedDps: number;
  ttkSec: number | null;
}

export interface StaminaScalingPoint {
  maxStamina: number;
  sustainedDps: number;
  dps: number;
  staminaOutSec: number | null;
  movesExecuted: number;
}

export interface ScalingCurves {
  attackPower: AttackScalingPoint[];
  stamina: StaminaScalingPoint[];
}

export const DEFAULT_ATTACK_RANGE: RangeSpec = { min: 50, max: 200, step: 10 };
export const DEFAULT_STAMINA_RANGE: RangeSpec = { min: 60, max: 240, step: 20 };

export function rangeValues(r: RangeSpec, maxCount = 200): number[] {
  const step = r.step > 0 ? r.step : 1;
  const out: number[] = [];
  for (let i = 0; out.length < maxCount; i++) {
    const v = Math.round((r.min + i * step) * 1000) / 1000;
    if (v > r.max + 1e-9) break;
    out.push(v);
  }
  return out;
}

export function computeScalingCurves(
  weapon: WeaponArchetype,
  routeMoveIds: string[],
  enemy: EnemyProfile,
  player: PlayerStats,
  opts: ScalingOptions = {},
): ScalingCurves {
  const base = {
    weapon,
    routeMoveIds,
    enemy,
    durationSec: opts.durationSec,
    staminaResumeThreshold: opts.staminaResumeThreshold,
    staminaRegenMode: opts.staminaRegenMode,
    lean: true,
    ...feelSweep(opts),
  };
  const attackPower = rangeValues(opts.attackPower ?? DEFAULT_ATTACK_RANGE).map((ap) => {
    const r = simulateCombat({ ...base, player: { ...player, attackPower: ap } });
    return { attackPower: ap, dps: r.dps, sustainedDps: r.sustainedDps, ttkSec: r.ttkSec };
  });
  const stamina = rangeValues(opts.maxStamina ?? DEFAULT_STAMINA_RANGE).map((ms) => {
    const r = simulateCombat({ ...base, player: { ...player, maxStamina: ms } });
    return {
      maxStamina: ms,
      sustainedDps: r.sustainedDps,
      dps: r.dps,
      staminaOutSec: r.staminaDepletedAtSec,
      movesExecuted: r.movesExecuted,
    };
  });
  return { attackPower, stamina };
}

// ============================================================================ move efficiency

export interface MoveEfficiencyRow {
  moveId: string;
  name: string;
  damage: number;
  poise: number;
  hits: number;
  stamina: number;
  seconds: number;
  totalFrames: number;
  dps: number;
  /** null when the move costs no stamina. */
  damagePerStamina: number | null;
  /** Frames before the first hit can land (first active window, else first hitbox, else startup coverage). */
  startupFrames: number;
  activeFrames: number;
  /** Fraction of the move's frames covered by dodge_cancel or iframe. */
  safety: number;
  // ---- Phase 4 (lib/frameAdvantage, lib/tickRate; null = unknown, never invented)
  /** On-hit advantage (ticks); null without an authored hit reaction. */
  onHitAdv: number | null;
  onBlockAdv: number | null;
  /** Hit-confirm verdict vs the human reaction time. */
  confirm: 'ok' | 'tight' | 'none';
  confirmTicks: number | null;
  /** Full move incl. attacker hitstop on every predicted contact (seconds). */
  realSeconds: number;
  /** Worst-case 30 fps risk with discrete hit checks. */
  risk30: RiskLevel;
  risk30Reasons: string[];
}

export interface MoveEfficiencyOptions {
  feel?: FeelOptions | null;
  /** Human reaction time for the hit-confirm verdict (frames). Default 13. */
  humanReactionFrames?: number;
}

interface MoveTiming {
  startupFrames: number;
  safeFrames: number;
  feel: ReturnType<typeof computeMoveFeel>;
}
/**
 * Per-move analysis that does not depend on the enemy / player (frame advantage, hit confirm, real
 * time, 30 fps risk, startup, safe frames), cached per move object (immer keeps an unedited move's
 * identity), so editing an enemy / player stat or another move only recomputes the damage columns.
 */
const moveTimingCache = new WeakMap<MoveData, { key: string; value: MoveTiming }>();
const moveTimingKey = (opts: MoveEfficiencyOptions) => JSON.stringify([opts.feel ?? null, opts.humanReactionFrames ?? null]);
function moveTiming(move: MoveData, key: string, opts: MoveEfficiencyOptions): MoveTiming {
  const hit = moveTimingCache.get(move);
  if (hit && hit.key === key) return hit.value;
  const total = Math.max(1, Math.round(num(move.totalFrames, 1)));
  const firstActive = firstWindowStart(move, 'active');
  const firstHitbox = move.hitboxes.length ? Math.min(...move.hitboxes.map((h) => h.startFrame)) : null;
  const startupFrames = Math.max(0, firstActive ?? firstHitbox ?? coveredFrameCount(move, 'startup'));
  let safeFrames = 0;
  for (let f = 0; f < total; f++) {
    if (hasWindowAtFrame(move, 'dodge_cancel', f) || hasWindowAtFrame(move, 'iframe', f)) safeFrames++;
  }
  const value = { startupFrames, safeFrames, feel: computeMoveFeel(move, opts) };
  moveTimingCache.set(move, { key, value });
  return value;
}

export function computeMoveEfficiency(
  weapon: WeaponArchetype,
  enemy: EnemyProfile,
  player: PlayerStats,
  opts: MoveEfficiencyOptions = {},
): MoveEfficiencyRow[] {
  const feelKey = moveTimingKey(opts);
  return weapon.moves.map((move) => {
    const total = Math.max(1, Math.round(num(move.totalFrames, 1)));
    const out = computeMoveOutput(move, { enemy, player });
    const seconds = framesToSeconds(total, move.fps);
    const stamina = Math.max(0, num(move.staminaCost));
    const { startupFrames, safeFrames, feel } = moveTiming(move, feelKey, opts);
    return {
      moveId: move.id,
      name: move.name,
      damage: out.damage,
      poise: out.poise,
      hits: out.hits,
      stamina,
      seconds,
      totalFrames: total,
      dps: seconds > 0 ? out.damage / seconds : 0,
      damagePerStamina: stamina > 0 ? out.damage / stamina : null,
      startupFrames,
      activeFrames: coveredFrameCount(move, 'active'),
      safety: safeFrames / total,
      onHitAdv: feel.onHitAdv,
      onBlockAdv: feel.onBlockAdv,
      confirm: feel.confirm,
      confirmTicks: feel.confirmTicks,
      realSeconds: framesToSeconds(feel.realFrames, move.fps),
      risk30: feel.risk30,
      risk30Reasons: feel.risk30Reasons,
    };
  });
}
