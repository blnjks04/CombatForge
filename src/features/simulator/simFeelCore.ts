/**
 * Balance Sim, Phase 4 hit-feel rules: the low-level pieces the frame-stepped sim uses
 * (pure, no React / store). Everything here is only reached when a v3 rule is switched on
 * (count hitstop, guard share > 0, charge level > 0, or a route link that carries a v3 cancel
 * condition), so the legacy path of `simulateCombat` never touches it.
 *
 * - `attackerClock`: real 60 Hz ticks one execution of a move takes until a given move frame,
 *   with the attacker hitstop of every contact (exactly the `buildFeelTimeline` attacker clock with
 *   time scale 1: freeze holds the contact frame N_a ticks, slow advances `slowScale` frames/tick).
 *   Hitstop only: the sim's real time and `computeMoveFeel.realFrames` now use the feel timeline itself
 *   (`lib/feelTimeline` `realTimeOf` / `computeRealTime`), which adds slow_mo cues.
 * - `applyChargeLevel`: a move charged to `level` (0..1): `insertFrames` after `holdFrame`
 *   (H = round(level × maxHoldFrames) held frames), damage / poise × (1 + level × (scaleMax − 1)),
 *   stamina + staminaPerSec × H / fps.
 * - `isGuardedHit`: deterministic guard decision for the k-th hit of a run (share p of hits guarded,
 *   evenly spread: hit k is guarded iff floor((k+1)p) > floor(kp)).
 */
import type { ComboLink, FeelOptions, MoveData } from '../../types/combat';
import { insertFrames } from '../../lib/phaseEdit';
import { linkWindowType } from '../../lib/hitFeel';
import { computeFrameAdvantage, computeHitConfirm } from '../../lib/frameAdvantage';
import { computeRealTime, predictContacts } from '../../lib/feelTimeline';
import { analyzeTickRate, type RiskLevel } from '../../lib/tickRate';
import { FEEL_LIMITS } from '../../lib/feelDefaults';
import { DEFAULT_FPS } from '../../lib/constants';

const EPS = 1e-9;
const snap = (v: number) => {
  const r = Math.round(v);
  return Math.abs(v - r) < 1e-9 ? r : v;
};

export interface AttackerClock {
  /** Real ticks spent before the move reaches `untilFrame` (or, for untilFrame = totalFrames, until the move is over). */
  ticks: number;
  /** Tick of each contact (same order as the input frames). */
  contactTicks: number[];
  /** Integer move frame shown on each tick 0..ticks-1. */
  frameAtTick: Int32Array;
  /** Ticks in which the attacker was held / slowed (ticks − frames played). */
  hitstopTicks: number;
  /** 1 when the step INTO tick t was held / slowed by hitstop. */
  heldAt: Uint8Array;
}

/**
 * Attacker clock of one move execution with hitstop.
 * @param totalFrames move length
 * @param contactFrames sorted contact frames (< untilFrame); every contact (hit or guarded) starts a hitstop
 * @param attackerFrames N_a (resolveHitstop(...).attackerFrames)
 * @param slowRate move frames per tick while held (0 = freeze, else the slow-mode scale)
 * @param untilFrame frame that ends this execution (link start), or totalFrames (play to the end)
 */
export function attackerClock(
  totalFrames: number,
  contactFrames: readonly number[],
  attackerFrames: number,
  slowRate: number,
  untilFrame: number,
): AttackerClock {
  const total = Math.max(1, Math.round(totalFrames));
  const last = total - 1;
  const until = Math.max(0, Math.min(total, Math.round(untilFrame)));
  const Na = Math.max(0, Math.round(attackerFrames));
  const rate = Number.isFinite(slowRate) ? Math.max(0, slowRate) : 0;
  const contactTicks: number[] = new Array(contactFrames.length).fill(-1);
  const frames: number[] = [];
  const heldList: number[] = [];
  let clock = 0;
  let aLeft = 0;
  let ci = 0;
  let held = 0;
  const cap = total * 4 + Na * Math.max(1, contactFrames.length) * 4 + 16;
  for (let t = 0; t < cap; t++) {
    let heldNow = 0;
    if (t > 0) {
      let adv = 1;
      if (aLeft > EPS) {
        held++;
        heldNow = 1;
        const use = Math.min(1, aLeft);
        aLeft -= use;
        if (aLeft < EPS) aLeft = 0;
        adv = use * rate + (1 - use);
      }
      clock = snap(clock + adv);
    }
    if (until < total && clock >= until - EPS) return done(t);
    while (ci < contactFrames.length && clock >= contactFrames[ci] - EPS) {
      contactTicks[ci++] = t;
      aLeft = Math.max(aLeft, Na);
    }
    frames.push(Math.min(last, Math.floor(clock + EPS)));
    heldList.push(heldNow);
    if (until >= total && clock >= last - EPS && aLeft <= EPS) return done(t + 1);
  }
  return done(frames.length);

  function done(ticks: number): AttackerClock {
    const frameAtTick = new Int32Array(ticks);
    const heldAt = new Uint8Array(ticks);
    for (let i = 0; i < ticks; i++) {
      frameAtTick[i] = frames[Math.min(i, frames.length - 1)] ?? 0;
      heldAt[i] = heldList[i] ?? 0;
    }
    for (let i = 0; i < contactTicks.length; i++) if (contactTicks[i] < 0) contactTicks[i] = Math.max(0, ticks - 1);
    return { ticks, contactTicks, frameAtTick, hitstopTicks: held, heldAt };
  }
}

// ------------------------------------------------------------------------------------ charge

export type ChargeLevel = 0 | 0.5 | 1;
export const CHARGE_LEVELS: readonly ChargeLevel[] = [0, 0.5, 1];

/** Held frames for a charge level (0 when the move has no charge or level <= 0). */
export function chargeHoldFrames(move: Pick<MoveData, 'charge'>, level: number): number {
  const c = move.charge;
  if (!c || !(level > 0)) return 0;
  const max = Math.min(FEEL_LIMITS.chargeHoldFrames.max, Math.max(FEEL_LIMITS.chargeHoldFrames.min, Math.round(Number.isFinite(c.maxHoldFrames) ? c.maxHoldFrames : 0)));
  return Math.round(Math.min(1, level) * max);
}

/**
 * The move as executed with a charge level (0..1). No `charge` or level 0 → the SAME object.
 * Time: H held frames are inserted after `holdFrame` (`insertFrames(move, holdFrame + 1, H)`, so the
 * startup stretches and every later range / cue / cancel frame shifts). Damage and poise are scaled
 * by 1 + level × (scaleMax − 1) (scaleMax clamped to FEEL_LIMITS.chargeScale); stamina grows by
 * staminaPerSec × H / fps.
 */
export function applyChargeLevel(move: MoveData, level: number): MoveData {
  const c = move.charge;
  if (!c || !(level > 0)) return move;
  const L = Math.min(1, level);
  const H = chargeHoldFrames(move, L);
  const total = Math.max(1, Math.round(move.totalFrames));
  const hold = Math.max(0, Math.min(total - 1, Math.round(Number.isFinite(c.holdFrame) ? c.holdFrame : 0)));
  const out = H > 0 ? insertFrames(move, hold + 1, H) : structuredClone(move);
  const lim = FEEL_LIMITS.chargeScale;
  const scale = (v: number) => 1 + L * (Math.min(lim.max, Math.max(lim.min, Number.isFinite(v) ? v : 1)) - 1);
  const fps = move.fps > 0 ? move.fps : DEFAULT_FPS;
  out.baseDamage = move.baseDamage * scale(c.damageScaleMax);
  out.poiseDamage = move.poiseDamage * scale(c.poiseScaleMax);
  out.staminaCost = move.staminaCost + Math.max(0, Number.isFinite(c.staminaPerSec) ? c.staminaPerSec : 0) * (H / fps);
  return out;
}

// ------------------------------------------------------------------------------------ guard

/** Deterministic: is the k-th (0-based) hit of a run guarded when a share `p` (0..1) of hits is guarded? */
export function isGuardedHit(k: number, share: number): boolean {
  const p = Math.min(1, Math.max(0, Number.isFinite(share) ? share : 0));
  if (p <= 0) return false;
  if (p >= 1) return true;
  return Math.floor((k + 1) * p + 1e-9) > Math.floor(k * p + 1e-9);
}

// ------------------------------------------------------------------------------------ per-move feel numbers

export interface MoveFeelNumbers {
  /** On-hit advantage (victim actionable − attacker end, ticks); null = no authored hit reaction / cannot hit. */
  onHitAdv: number | null;
  onBlockAdv: number | null;
  /** On-hit advantage when the attacker takes its earliest cancel after the hit; null = none. */
  onHitAdvCancel: number | null;
  /** Hit-confirm verdict vs the human reaction time. */
  confirm: 'ok' | 'tight' | 'none';
  /** Ticks from the visible hit to the last follow-up input; null = nothing to confirm into. */
  confirmTicks: number | null;
  /** Real ticks of one full execution incl. attacker hitstop on every predicted contact and slow_mo cues (`computeRealTime`). */
  realFrames: number;
  /** Worst-case risk of a 30 fps game with discrete hit checks (lib/tickRate). */
  risk30: RiskLevel;
  risk30Reasons: string[];
}

/**
 * Per-move feel numbers from the shared libs: `computeFrameAdvantage`, `computeHitConfirm`,
 * `analyzeTickRate(move, {fps: 30, sweep: false})` and the attacker clock over `predictContacts`.
 */
export function computeMoveFeel(
  raw: MoveData,
  opts: { feel?: FeelOptions | null; humanReactionFrames?: number } = {},
): MoveFeelNumbers {
  // a broken length must never hang the tick-rate sampler (validator reports INVALID_TOTAL_FRAMES)
  const move = Number.isFinite(raw.totalFrames) && raw.totalFrames >= 1 ? raw : { ...raw, totalFrames: 1 };
  const adv = computeFrameAdvantage(move, { feel: opts.feel });
  const hc = computeHitConfirm(move, { feel: opts.feel, humanReactionFrames: opts.humanReactionFrames });
  const real = computeRealTime(move, predictContacts(move), { feel: opts.feel }).realTicks;
  const tr = analyzeTickRate(move, { fps: 30, sweep: false });
  return {
    onHitAdv: adv.onHit?.advantage ?? null,
    onBlockAdv: adv.onBlock?.advantage ?? null,
    onHitAdvCancel: adv.onHit?.advantageOnCancel ?? null,
    confirm: hc.verdict,
    confirmTicks: hc.windowTicks,
    realFrames: real,
    risk30: tr.risk,
    risk30Reasons: tr.reasons,
  };
}

/**
 * The move with every contact's hitstop set to `frames` (legacy: `hitstopFrames`; authored: attacker =
 * frames, victim keeps its offset from the attacker). Used by the hitstop scaling sweep.
 */
export function withHitstopFrames(move: MoveData, frames: number): MoveData {
  const n = Math.max(0, Math.round(frames));
  if (!move.hitstop) return { ...move, hitstopFrames: n };
  const d = move.hitstop.victimFrames - move.hitstop.attackerFrames;
  return { ...move, hitstop: { ...move.hitstop, attackerFrames: n, victimFrames: Math.max(0, n + (Number.isFinite(d) ? d : 0)) } };
}

// ------------------------------------------------------------------------------------ conditions

/** True when the link's timing can depend on the hit state (a v3 condition on the link or on a window of its type). */
export function linkHasCondition(source: Pick<MoveData, 'windows'>, link: Pick<ComboLink, 'condition' | 'input'>): boolean {
  if (link.condition && link.condition !== 'always') return true;
  const type = linkWindowType(link);
  return source.windows.some((w) => w.type === type && !!w.condition && w.condition !== 'always');
}
