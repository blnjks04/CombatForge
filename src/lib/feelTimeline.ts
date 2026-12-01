/**
 * Phase 4 presentation timeline: expands ONE execution of a move into real 60 Hz ticks with
 * hitstop (freeze / slow), victim reaction, slow-mo, and the exact tick every feedback cue fires.
 * Pure and deterministic (no Math.random, no clock). See docs/ARCHITECTURE.md §11.2 (timing rules) / §11.3 for the contract.
 *
 * Vocabulary
 * - FRAME: a move frame (0-based, inclusive ranges, lib/combatMath). TICK: one real 60 Hz update,
 *   tick 0 shows move frame 0. Without hitstop / slow-mo, tick === frame.
 * - The MOVE CLOCK is a float that advances by `g × r` per tick: g = global time scale of that step
 *   (slow-mo, 1 by default), r = 1, or 0 (freeze hitstop) / slowScale (slow hitstop).
 *   Every gameplay counter (hitstop left, stun left, knockback progress) is GAME time and also
 *   advances by g per tick; cue effect durations (flash, fov, rumble, slow-mo length) are REAL ticks.
 * - A step "into tick t" is the update t-1 → t. Per-tick flags describe that step:
 *   `hitstop.active` = the attacker's step into this tick was held / slowed. The contact tick itself
 *   is NOT active (the clock just reached the contact frame); ticks T+1..T+N are (N = attackerFrames),
 *   exactly like the Duel freeze (contact frame shown N+1 ticks, then frame+1).
 * - CONTACT: `{frame, hitboxId, blocked?}`. It happens at the first tick whose move clock >= frame.
 *   Victim: phase 'hitstop' on ticks T..T+Nv (contact tick included when Nv>0), then the reaction
 *   for S stun ticks (T+Nv+1..T+Nv+S), first actionable tick = T+Nv+S+1. With Nv = 0 the contact tick
 *   already shows the reaction phase.
 * - CUES fire when the move clock reaches `P + delay` (P = cue.frame for 'frame', the contact frame
 *   for on_hit / on_block, the whiff frame for on_whiff). The delay is measured on the move clock,
 *   so a freeze hitstop never consumes it (a slow hitstop advances it by slowScale per tick).
 *   After the move ends the clock keeps running (virtually) until every pending cue has fired.
 */
import type {
  FeedbackCue,
  FeelOptions,
  HitReaction,
  HitReactionType,
  HitstopMode,
  MoveData,
  Vec3,
} from '../types/combat';
import { applyEasing, evaluateRootMotion } from '../features/feel/rootMotion';
import { evaluateCameraShake } from '../features/feel/cameraShake';
import { clamp, getWindowsOfType } from './combatMath';
import { FEEL_LIMITS } from './feelDefaults';
import {
  type ResolvedHitstop,
  getCueDelay,
  getCueTrigger,
  resolveFeelOptions,
  resolveHitReaction,
  resolveHitstop,
} from './hitFeel';

// ============================================================================ public types

/** A hitbox of the move connecting. `frame` = move frame of the contact (0-based). */
export interface ContactEvent {
  frame: number;
  /** Hitbox that connected ('' = unknown / predicted from an active window). */
  hitboxId: string;
  /** True when the victim guarded this hit. */
  blocked?: boolean;
}

export type VictimPhase = 'idle' | 'hitstop' | 'hitstun' | 'blockstun' | 'launch' | 'knockdown';

export interface FeelTickVictim {
  phase: VictimPhase;
  /**
   * Displacement from the victim's rest position, meters, in the attacker's frame-0 space
   * (three.js axes: +Z = attacker facing at frame 0, +Y up). x/z = knockback, y = launch height.
   * Always [0,0,0] when no reaction is authored (callers keep the legacy recoil, see `reaction`).
   */
  offset: Vec3;
  /** Hit-shake offset (meters), decays to 0 over the victim hitstop. */
  shake: Vec3;
  /** 0..1 material flash from hit_flash cues (× flashScale). */
  flash: number;
  flashColor: string;
  /** Authored reaction type of the latest contact, or null = legacy (no authored reaction). */
  reaction: HitReactionType | null;
  /** Index into `FeelTimeline.contacts` of the latest contact so far, or null before the first. */
  contactIndex: number | null;
  /** Ticks since that contact (0 on the contact tick), or null. */
  ticksSinceContact: number | null;
  /** 0..1 progress of the current hitstop / stun phase (1 when idle). */
  phaseProgress: number;
}

export interface FeelTickCamera {
  /** Degrees to ADD to the camera FOV (fov_kick cues × shakeScale, clamped ±30). */
  fovKickDeg: number;
  /** Full-screen flash overlay (screen_flash cues × flashScale). */
  screenFlash: { opacity: number; color: string };
  /** 0..1 controller vibration (rumble cues × rumbleScale). */
  rumble: number;
  /**
   * Camera shake in tick time: `evaluateCameraShake` over the camera_shake cues re-timed to their
   * fire ticks + impact kicks at every contact tick, × shakeScale. Equals the legacy frame-based
   * shake when nothing stretches time.
   */
  shake: { offset: Vec3; rotation: Vec3; trauma: number };
}

/** One real 60 Hz tick of presentation state (field names mirror usePlaybackFx's PlaybackFxState). */
export interface FeelTick {
  tick: number;
  /** Exact (float) move frame shown, clamped to [0, totalFrames-1]. */
  frame: number;
  /** Global time scale used by the step into this tick (slow-mo), 1 = normal. */
  timeScale: number;
  /** Attacker hitstop: active = this tick's step was held (freeze) / slowed; progress 0..1. */
  hitstop: { active: boolean; progress: number; mode: HitstopMode };
  /** Attacker hit shake (meters). */
  attackerShake: Vec3;
  victim: FeelTickVictim;
  camera: FeelTickCamera;
  /** Ids of the cues that fire ON this tick (in firing order). */
  cuesFired: string[];
  /** True once the attacker's move is over (clock at the last frame and no hitstop left). */
  moveEnded: boolean;
}

export interface ResolvedContact {
  frame: number;
  hitboxId: string;
  blocked: boolean;
  /** Tick at which the contact happens. */
  tick: number;
  /** First tick (> tick) at which the victim is actionable (phase idle) after this contact. */
  victimActionableTick: number;
  /** True when this contact restarted a reaction that was still running. */
  interruptedReaction: boolean;
}

export interface CueFiring {
  cueId: string;
  type: FeedbackCue['type'];
  trigger: NonNullable<FeedbackCue['trigger']>;
  tick: number;
  /** Contact that triggered it (on_hit / on_block), else null. */
  contactIndex: number | null;
}

export interface FeelTimeline {
  moveId: string;
  /** Move length in frames. */
  moveFrames: number;
  /** Number of ticks in `ticks` (everything has settled on the last one). */
  durationTicks: number;
  /** First tick at which the attacker's move is over. Real duration of the move = moveEndTick + 1 ticks. */
  moveEndTick: number;
  /** Ticks during which the attacker was in hitstop (held or slowed). */
  totalHitstopTicks: number;
  hitstop: ResolvedHitstop;
  reaction: HitReaction | null;
  feel: FeelOptions;
  /** Valid contacts, sorted by frame, one per hitbox. */
  contacts: ResolvedContact[];
  /** Move frame whose crossing fires on_whiff cues (null when the move has no active frames / hitboxes). */
  whiffFrame: number | null;
  cueFirings: CueFiring[];
  ticks: FeelTick[];
}

export interface FeelTimelineOptions {
  /** Project feedback multipliers (absent = all 1). */
  feel?: FeelOptions | null;
  /** false = pure frame-data review: no hitstop at all (both fighters). Default true. */
  hitstop?: boolean;
  /** false = ignore slow_mo cues. Default true. */
  slowMo?: boolean;
  /** Attacker facing yaw (deg, + = right) at a move frame, for the knockback direction. Default: root-motion yaw. */
  attackerYawAtFrame?: (frame: number) => number;
  /** Safety cap on the number of ticks (default 36000 = 10 min). */
  maxTicks?: number;
  /**
   * false = timing only: skip the per-tick flash / FOV / rumble / camera-shake pass (those tick
   * fields stay neutral). Every clock, contact, victim and cue-firing field is identical. Default true.
   */
  effects?: boolean;
}

// ============================================================================ constants

/** Default durations (REAL ticks) of cue effects without `durationFrames`. */
export const CUE_DEFAULT_TICKS = {
  slow_mo: 30,
  hit_flash: 10,
  screen_flash: 6,
  fov_kick: 12,
  rumble: 12,
} as const;
export const DEFAULT_FLASH_COLOR = '#ffffff';
const EPS = 1e-9;
const DEG = Math.PI / 180;

// ============================================================================ helpers

const finite = (v: unknown, fb: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fb);
const nz = (v: number) => v + 0;
const snap = (v: number) => {
  const r = Math.round(v);
  return Math.abs(v - r) < 1e-9 ? r : v;
};
const ZERO: Vec3 = [0, 0, 0];

/** Deterministic analytic hit-shake direction at a tick (no randomness). */
function shakeVec(amp: number, tick: number, seed: number): Vec3 {
  if (!(amp > 0)) return [0, 0, 0];
  return [
    nz(amp * Math.sin(1.7 * tick + seed)),
    nz(amp * 0.3 * Math.sin(2.3 * tick + seed * 1.3 + 1)),
    nz(amp * Math.cos(2.9 * tick + seed * 0.7)),
  ];
}

function cueDuration(cue: FeedbackCue): number | null {
  const d = cue.durationFrames;
  return d !== undefined && Number.isFinite(d) && d > 0 ? Math.round(d) : null;
}

/** Effective slow-mo time scale of a cue after FeelOptions.slowMoScale (1 = no slow-mo). */
export function effectiveSlowMoScale(cue: Pick<FeedbackCue, 'timeScale'>, slowMoScale: number): number {
  const ts = clamp(finite(cue.timeScale, 0.3), FEEL_LIMITS.slowMoTimeScale.min, FEEL_LIMITS.slowMoTimeScale.max);
  const k = Math.max(0, finite(slowMoScale, 1));
  return clamp(1 - (1 - ts) * k, FEEL_LIMITS.slowMoTimeScale.min, 1);
}

/** Move frame at which on_whiff cues fire: last active frame + 1 (clamped to the last frame), null when nothing can hit. */
export function getWhiffFrame(move: Pick<MoveData, 'windows' | 'hitboxes' | 'totalFrames'>): number | null {
  const last = Math.max(0, Math.round(move.totalFrames) - 1);
  const act = getWindowsOfType(move as MoveData, 'active');
  let lastActive: number | null = null;
  if (act.length) lastActive = Math.max(...act.map((w) => Math.round(Math.max(w.startFrame, w.endFrame))));
  else if (move.hitboxes.length) lastActive = Math.max(...move.hitboxes.map((h) => Math.round(Math.max(h.startFrame, h.endFrame))));
  if (lastActive === null) return null;
  return clamp(lastActive + 1, 0, last);
}

/**
 * Geometry-free contact prediction: one contact per hitbox at its (clamped) first frame; a move
 * without hitboxes but with active windows gets one contact (hitboxId '') at its first active frame.
 * Sorted by frame (authoring order for ties).
 */
export function predictContacts(move: Pick<MoveData, 'windows' | 'hitboxes' | 'totalFrames'>, opts: { blocked?: boolean } = {}): ContactEvent[] {
  const last = Math.max(0, Math.round(move.totalFrames) - 1);
  const blocked = opts.blocked ? { blocked: true } : {};
  const out: ContactEvent[] = [];
  for (const hb of move.hitboxes) {
    const s = Math.round(Math.min(hb.startFrame, hb.endFrame));
    if (!Number.isFinite(s) || s > last) continue;
    out.push({ frame: Math.max(0, s), hitboxId: hb.id, ...blocked });
  }
  if (out.length === 0) {
    const act = getWindowsOfType(move as MoveData, 'active');
    if (act.length && act[0].startFrame <= last) out.push({ frame: Math.max(0, Math.round(act[0].startFrame)), hitboxId: '', ...blocked });
  }
  return out.sort((a, b) => a.frame - b.frame);
}

/** Valid contacts: integer frame inside the move, one per non-empty hitbox id (earliest kept), sorted by frame. */
export function normalizeContacts(move: Pick<MoveData, 'totalFrames'>, contacts: readonly ContactEvent[]): ContactEvent[] {
  const last = Math.max(0, Math.round(move.totalFrames) - 1);
  const valid = contacts
    .filter((c) => Number.isFinite(c.frame) && Math.round(c.frame) >= 0 && Math.round(c.frame) <= last)
    .map((c) => ({ frame: Math.round(c.frame), hitboxId: String(c.hitboxId ?? ''), blocked: !!c.blocked }))
    .sort((a, b) => a.frame - b.frame);
  const seen = new Set<string>();
  return valid.filter((c) => {
    if (c.hitboxId === '') return true;
    if (seen.has(c.hitboxId)) return false;
    seen.add(c.hitboxId);
    return true;
  });
}

/** An idle presentation tick showing `frame` (what to publish while nothing plays). */
export function neutralFeelTick(frame: number, tick = 0): FeelTick {
  return {
    tick,
    frame,
    timeScale: 1,
    hitstop: { active: false, progress: 0, mode: 'freeze' },
    attackerShake: [0, 0, 0],
    victim: {
      phase: 'idle',
      offset: [0, 0, 0],
      shake: [0, 0, 0],
      flash: 0,
      flashColor: DEFAULT_FLASH_COLOR,
      reaction: null,
      contactIndex: null,
      ticksSinceContact: null,
      phaseProgress: 1,
    },
    camera: { fovKickDeg: 0, screenFlash: { opacity: 0, color: DEFAULT_FLASH_COLOR }, rumble: 0, shake: { offset: [0, 0, 0], rotation: [0, 0, 0], trauma: 0 } },
    cuesFired: [],
    moveEnded: false,
  };
}

// ============================================================================ build

interface Pending {
  cue: FeedbackCue;
  order: number;
  threshold: number;
  contactIndex: number | null;
}

interface VictimSim {
  contactIndex: number;
  contactTick: number;
  hsTotal: number;
  hsLeft: number;
  stunTotal: number;
  stunLeft: number;
  phase: Exclude<VictimPhase, 'idle' | 'hitstop'>;
  reaction: HitReactionType | null;
  /** Knockback from `base` along `dir`. */
  base: Vec3;
  dir: [number, number];
  kbMeters: number;
  kbFrames: number;
  kbEasing: HitReaction['knockbackEasing'];
  kbElapsed: number;
  stunElapsed: number;
  y0: number;
  launch: number;
  shakeAmp: number;
}

/**
 * Builds the presentation timeline of one execution of `move` with the given contacts.
 * Contacts are normalized (`normalizeContacts`); pass `predictContacts(move)` when no geometry is available.
 */
export function buildFeelTimeline(move: MoveData, contacts: readonly ContactEvent[], opts: FeelTimelineOptions = {}): FeelTimeline {
  const total = Math.max(1, Math.round(finite(move.totalFrames, 1)));
  const last = total - 1;
  const feel = resolveFeelOptions({ feelOptions: opts.feel ?? undefined });
  const hsFull = resolveHitstop(move, feel);
  const hs: ResolvedHitstop =
    opts.hitstop === false ? { ...hsFull, attackerFrames: 0, victimFrames: 0, shakeAmplitude: 0, attackerShakeAmplitude: 0 } : hsFull;
  const reaction = resolveHitReaction(move);
  const cs = normalizeContacts(move, contacts);
  const maxTicks = Math.max(1, Math.round(finite(opts.maxTicks, 36000)));
  const slowRate = hs.mode === 'slow' ? hs.slowScale : 0;
  const yawAt =
    opts.attackerYawAtFrame ?? ((f: number) => (move.rootMotion && move.rootMotion.length ? evaluateRootMotion(move, f).yawDeg : 0));

  // ---- cues
  const cues = [...(move.feedbackCues ?? [])].map((cue, i) => ({ cue, i })).sort((a, b) => a.cue.frame - b.cue.frame || a.i - b.i);
  const order = new Map(cues.map((c, k) => [c.cue, k]));
  const pending: Pending[] = [];
  const whiffFrame = getWhiffFrame(move);
  for (const { cue } of cues) {
    const trig = getCueTrigger(cue);
    const delay = getCueDelay(cue);
    if (trig === 'frame') {
      const f = Math.round(finite(cue.frame, -1));
      if (f >= 0 && f <= last) pending.push({ cue, order: order.get(cue)!, threshold: f + delay, contactIndex: null });
    } else if (trig === 'on_whiff' && cs.length === 0 && whiffFrame !== null) {
      pending.push({ cue, order: order.get(cue)!, threshold: whiffFrame + delay, contactIndex: null });
    }
  }

  const ticks: FeelTick[] = [];
  const firings: CueFiring[] = [];
  const resolved: ResolvedContact[] = [];
  const slow: { from: number; until: number; scale: number }[] = [];
  const flashes: { kind: 'hit_flash' | 'screen_flash' | 'fov_kick' | 'rumble'; tick: number; dur: number; value: number; color: string }[] = [];
  const shakeCues: FeedbackCue[] = [];
  const impactTicks: number[] = [];
  const impactHs = hs.authored ? Math.max(move.hitstop?.attackerFrames ?? 0, move.hitstop?.victimFrames ?? 0) : finite(move.hitstopFrames, 0);
  const impactDur = Math.max(8, Math.max(0, impactHs) + 8);
  let fxUntil = -1;

  let clock = 0;
  let aLeft = 0;
  let aTotal = 0;
  let totalHitstopTicks = 0;
  let moveEndTick = -1;
  let ci = 0;
  let v: VictimSim | null = null;

  for (let t = 0; t < maxTicks; t++) {
    // ---------------------------------------------------------------- step t-1 → t
    let g = 1;
    for (const s of slow) if (t > s.from && t <= s.until) g = Math.min(g, s.scale);
    let attackerHeld = false;
    let victimLabel: VictimPhase | null = null;
    if (t > 0) {
      let adv = g;
      if (aLeft > EPS) {
        attackerHeld = true;
        const use = Math.min(g, aLeft);
        aLeft -= use;
        if (aLeft < EPS) aLeft = 0;
        adv = use * slowRate + (g - use);
      }
      clock = snap(clock + adv);
      if (v) {
        let rem = g;
        if (v.hsLeft > EPS) {
          victimLabel = 'hitstop';
          const use = Math.min(rem, v.hsLeft);
          v.hsLeft -= use;
          if (v.hsLeft < EPS) v.hsLeft = 0;
          rem -= use;
        } else victimLabel = v.stunLeft > EPS ? v.phase : 'idle';
        if (rem > EPS) {
          v.stunLeft = Math.max(0, v.stunLeft - rem);
          if (v.stunLeft < EPS) v.stunLeft = 0;
          v.stunElapsed = Math.min(v.stunTotal, v.stunElapsed + rem);
          v.kbElapsed += rem;
        }
      }
    }
    if (attackerHeld) totalHitstopTicks++;

    // ---------------------------------------------------------------- contacts reached this tick
    while (ci < cs.length && clock >= cs[ci].frame - EPS) {
      const c = cs[ci];
      const idx = ci++;
      aLeft = Math.max(aLeft, hs.attackerFrames);
      if (hs.attackerFrames > 0) aTotal = aLeft;
      const interrupted = !!v && (v.hsLeft > EPS || v.stunLeft > EPS || (reaction !== null && v.kbElapsed < v.kbFrames));
      const cur: Vec3 = v ? victimOffset(v, reaction) : ZERO;
      const yaw = finite(yawAt(c.frame), 0) * DEG;
      const blocked = !!c.blocked;
      const stun = reaction ? (blocked ? reaction.blockstunFrames : reaction.hitstunFrames) : 0;
      v = {
        contactIndex: idx,
        contactTick: t,
        hsTotal: hs.victimFrames,
        hsLeft: hs.victimFrames,
        stunTotal: stun,
        stunLeft: stun,
        phase: blocked ? 'blockstun' : reactionPhase(reaction),
        reaction: reaction ? reaction.type : null,
        base: [cur[0], 0, cur[2]],
        dir: [nz(-Math.sin(yaw)), nz(Math.cos(yaw))],
        kbMeters: reaction ? reaction.knockbackMeters : 0,
        kbFrames: reaction ? Math.max(1, reaction.knockbackFrames) : 1,
        kbEasing: reaction ? reaction.knockbackEasing : 'linear',
        kbElapsed: 0,
        stunElapsed: 0,
        y0: cur[1],
        launch: reaction && !blocked && reaction.type === 'launch' ? reaction.launchHeightMeters : 0,
        shakeAmp: hs.shakeAmplitude,
      };
      victimLabel = hs.victimFrames > 0 ? 'hitstop' : stun > 0 ? v.phase : 'idle';
      resolved.push({ frame: c.frame, hitboxId: c.hitboxId, blocked, tick: t, victimActionableTick: -1, interruptedReaction: interrupted });
      impactTicks.push(t);
      fxUntil = Math.max(fxUntil, t + impactDur);
      for (const { cue } of cues) {
        const trig = getCueTrigger(cue);
        if (trig !== (blocked ? 'on_block' : 'on_hit')) continue;
        if (cue.hitboxId && cue.hitboxId !== c.hitboxId) continue;
        pending.push({ cue, order: order.get(cue)!, threshold: c.frame + getCueDelay(cue), contactIndex: idx });
      }
    }

    // ---------------------------------------------------------------- cue firing
    const due = pending.filter((p) => clock >= p.threshold - EPS).sort((a, b) => a.threshold - b.threshold || a.order - b.order);
    const firedNow: string[] = [];
    for (const p of due) {
      pending.splice(pending.indexOf(p), 1);
      if (firedNow.includes(p.cue.id)) continue; // once per tick
      firedNow.push(p.cue.id);
      firings.push({ cueId: p.cue.id, type: p.cue.type, trigger: getCueTrigger(p.cue), tick: t, contactIndex: p.contactIndex });
      registerEffect(p.cue, t);
    }

    // ---------------------------------------------------------------- sample
    const ended = clock >= last - EPS && aLeft <= EPS;
    if (ended && moveEndTick < 0) moveEndTick = t;
    const victim: FeelTickVictim = v
      ? victimSample(v, victimLabel ?? 'idle', t, reaction)
      : { ...neutralFeelTick(0).victim };
    if (v && t > v.contactTick && victimLabel === 'idle' && resolved[v.contactIndex].victimActionableTick < 0) {
      for (const r of resolved) if (r.victimActionableTick < 0) r.victimActionableTick = t;
    }
    const aProgress = aTotal > 0 ? clamp(1 - aLeft / aTotal, 0, 1) : 0;
    const contactNow = resolved.length > 0 && resolved[resolved.length - 1].tick === t;
    const attShake = (attackerHeld || contactNow) && aTotal > 0 ? hs.attackerShakeAmplitude * (aLeft / aTotal) : 0;
    ticks.push({
      tick: t,
      frame: Math.min(clock, last),
      timeScale: g,
      hitstop: { active: attackerHeld, progress: attackerHeld ? aProgress : 0, mode: hs.mode },
      attackerShake: shakeVec(attShake, t, 3.1),
      victim,
      camera: { fovKickDeg: 0, screenFlash: { opacity: 0, color: DEFAULT_FLASH_COLOR }, rumble: 0, shake: { offset: [0, 0, 0], rotation: [0, 0, 0], trauma: 0 } },
      cuesFired: firedNow,
      moveEnded: ended,
    });

    // ---------------------------------------------------------------- done?
    const victimSettled = !v || (victimLabel === 'idle' && (reaction === null || v.kbElapsed >= v.kbFrames - EPS));
    const cuesLeft = pending.length > 0 || ci < cs.length;
    if (ended && victimSettled && !cuesLeft && t >= fxUntil) break;
  }
  for (const r of resolved) if (r.victimActionableTick < 0) r.victimActionableTick = ticks.length;
  if (moveEndTick < 0) moveEndTick = ticks.length - 1;

  // ---------------------------------------------------------------- effects pass (real ticks)
  const shakeMove = { feedbackCues: shakeCues, hitstopFrames: impactHs };
  if (opts.effects !== false) for (const tk of ticks) {
    const t = tk.tick;
    let flash = 0;
    let flashColor = DEFAULT_FLASH_COLOR;
    let screen = 0;
    let screenColor = DEFAULT_FLASH_COLOR;
    let fov = 0;
    let rumble = 0;
    for (const e of flashes) {
      const age = t - e.tick;
      if (age < 0 || age >= e.dur) continue;
      const lin = 1 - age / e.dur;
      if (e.kind === 'hit_flash') {
        const val = e.value * lin;
        if (val > flash) {
          flash = val;
          flashColor = e.color;
        }
      } else if (e.kind === 'screen_flash') {
        const val = e.value * lin;
        if (val > screen) {
          screen = val;
          screenColor = e.color;
        }
      } else if (e.kind === 'fov_kick') fov += e.value * lin * lin;
      else rumble = Math.max(rumble, e.value);
    }
    tk.victim.flash = clamp(flash, 0, 1);
    tk.victim.flashColor = flashColor;
    const sh = evaluateCameraShake(shakeMove, t, { impactFrames: impactTicks, scale: feel.shakeScale });
    tk.camera = {
      fovKickDeg: clamp(fov, FEEL_LIMITS.fovDeg.min, FEEL_LIMITS.fovDeg.max),
      screenFlash: { opacity: clamp(screen, 0, 1), color: screenColor },
      rumble: clamp(rumble, 0, 1),
      shake: { offset: sh.offset, rotation: sh.rotation, trauma: sh.trauma },
    };
  }

  return {
    moveId: move.id,
    moveFrames: total,
    durationTicks: ticks.length,
    moveEndTick,
    totalHitstopTicks,
    hitstop: hs,
    reaction,
    feel,
    contacts: resolved,
    whiffFrame,
    cueFirings: firings,
    ticks,
  };

  // ---------------------------------------------------------------- local helpers (hoisted)
  function registerEffect(cue: FeedbackCue, t: number): void {
    const dur = cueDuration(cue);
    const color = typeof cue.color === 'string' && cue.color ? cue.color : DEFAULT_FLASH_COLOR;
    const inten = Math.max(0, finite(cue.intensity, 0));
    switch (cue.type) {
      case 'slow_mo': {
        if (opts.slowMo === false) return;
        const scale = effectiveSlowMoScale(cue, feel.slowMoScale);
        if (scale < 1) slow.push({ from: t, until: t + (dur ?? CUE_DEFAULT_TICKS.slow_mo), scale });
        return;
      }
      case 'hit_flash':
      case 'screen_flash':
      case 'rumble': {
        const d = dur ?? CUE_DEFAULT_TICKS[cue.type];
        const k = cue.type === 'rumble' ? feel.rumbleScale : feel.flashScale;
        flashes.push({ kind: cue.type, tick: t, dur: d, value: inten * k, color });
        fxUntil = Math.max(fxUntil, t + d);
        return;
      }
      case 'fov_kick': {
        const d = dur ?? CUE_DEFAULT_TICKS.fov_kick;
        flashes.push({ kind: 'fov_kick', tick: t, dur: d, value: finite(cue.fovDeg, 0) * feel.shakeScale, color });
        fxUntil = Math.max(fxUntil, t + d);
        return;
      }
      case 'camera_shake': {
        const d = dur ?? 12;
        shakeCues.push({ ...cue, frame: t });
        fxUntil = Math.max(fxUntil, t + d);
        return;
      }
      default:
        return; // sfx / vfx: firing only
    }
  }
}

function reactionPhase(r: HitReaction | null): Exclude<VictimPhase, 'idle' | 'hitstop'> {
  if (!r) return 'hitstun';
  if (r.type === 'launch') return 'launch';
  if (r.type === 'knockdown') return 'knockdown';
  return 'hitstun';
}

function victimOffset(v: VictimSim, reaction: HitReaction | null): Vec3 {
  if (!reaction) return [0, 0, 0];
  const p = applyEasing(clamp(v.kbElapsed / v.kbFrames, 0, 1), v.kbEasing);
  const d = v.kbMeters * p;
  const u = v.stunTotal > 0 ? clamp(v.stunElapsed / v.stunTotal, 0, 1) : 1;
  const y = v.y0 * (1 - u) + 4 * v.launch * u * (1 - u);
  return [nz(v.base[0] + v.dir[0] * d), nz(Math.max(0, y)), nz(v.base[2] + v.dir[1] * d)];
}

function victimSample(v: VictimSim, label: VictimPhase, t: number, reaction: HitReaction | null): FeelTickVictim {
  let progress = 1;
  let shake: Vec3 = [0, 0, 0];
  if (label === 'hitstop') {
    progress = v.hsTotal > 0 ? clamp(1 - v.hsLeft / v.hsTotal, 0, 1) : 1;
    shake = shakeVec(v.shakeAmp * (1 - progress), t, 0.6);
  } else if (label !== 'idle') {
    progress = v.stunTotal > 0 ? clamp(v.stunElapsed / v.stunTotal, 0, 1) : 1;
  }
  return {
    phase: label,
    offset: victimOffset(v, reaction),
    shake,
    flash: 0,
    flashColor: DEFAULT_FLASH_COLOR,
    reaction: v.reaction,
    contactIndex: v.contactIndex,
    ticksSinceContact: t - v.contactTick,
    phaseProgress: progress,
  };
}

// ============================================================================ sampling

/** The tick sample at `tick` (floored, clamped into the timeline: past the end = settled last tick). */
export function sampleFeelTimeline(tl: Pick<FeelTimeline, 'ticks'>, tick: number): FeelTick {
  const n = tl.ticks.length;
  if (n === 0) return neutralFeelTick(0);
  const i = clamp(Math.floor(Number.isFinite(tick) ? tick : 0), 0, n - 1);
  return tl.ticks[i];
}

/** First tick whose move frame is >= `frame` (to start playback from a scrubbed frame), or the last tick. */
export function tickAtMoveFrame(tl: Pick<FeelTimeline, 'ticks'>, frame: number): number {
  const f = Number.isFinite(frame) ? frame : 0;
  for (const tk of tl.ticks) if (tk.frame >= f - EPS) return tk.tick;
  return Math.max(0, tl.ticks.length - 1);
}

// ============================================================================ real time

/**
 * Real 60 Hz ticks one execution occupies until it hands over at move frame `untilFrame` (a link
 * transition: the first tick that would show that frame), or until the move is over when
 * `untilFrame` ≥ the move length (= `moveEndTick + 1`). Hitstop and slow-mo included.
 */
export function realTicksUntil(tl: Pick<FeelTimeline, 'ticks' | 'moveFrames' | 'moveEndTick'>, untilFrame: number = Infinity): number {
  return untilFrame >= tl.moveFrames ? tl.moveEndTick + 1 : tickAtMoveFrame(tl, untilFrame);
}

export interface MoveRealTime {
  /** Move frames played (`untilFrame`, or the whole move). */
  frames: number;
  /** Real 60 Hz ticks incl. attacker hitstop and slow-mo cues (`realTicksUntil`). */
  realTicks: number;
  /** Extra ticks caused by the attacker hitstop alone (the same execution with slow-mo off). */
  hitstopTicks: number;
  /** Extra ticks caused by slow_mo cues (realTicks - frames - hitstopTicks). */
  slowMoTicks: number;
  /** realTicks / 60. */
  seconds: number;
}

/** Does the move carry a slow_mo cue (only then does a slow-mo-off build differ)? */
export function hasSlowMoCue(move: Pick<MoveData, 'feedbackCues'>): boolean {
  return (move.feedbackCues ?? []).some((c) => c.type === 'slow_mo');
}

/**
 * `MoveRealTime` from a timeline and the same timeline built with `slowMo: false` (omit `noSlow`
 * when the move has no slow_mo cue or slow-mo is off: then slowMoTicks = 0).
 */
export function realTimeOf(
  tl: Pick<FeelTimeline, 'ticks' | 'moveFrames' | 'moveEndTick'>,
  noSlow?: Pick<FeelTimeline, 'ticks' | 'moveFrames' | 'moveEndTick'> | null,
  untilFrame: number = Infinity,
): MoveRealTime {
  const until = Number.isFinite(untilFrame) ? Math.max(0, Math.round(untilFrame)) : tl.moveFrames;
  const frames = Math.min(until, tl.moveFrames);
  const realTicks = realTicksUntil(tl, until);
  const hitstopTicks = Math.max(0, Math.min(realTicks, realTicksUntil(noSlow ?? tl, until)) - frames);
  return { frames, realTicks, hitstopTicks, slowMoTicks: Math.max(0, realTicks - frames - hitstopTicks), seconds: realTicks / 60 };
}

/**
 * THE real-time figure of one move execution, shared by the Studio readout / inspector "Real time"
 * badge, the combo route real time and the Balance Sim real DPS:
 * `frames + hitstopTicks + slowMoTicks = realTicks`, e.g. "70f + 8f stop + 12f slow = 90 ticks = 1.50 s".
 * Same options as `buildFeelTimeline` (feel scales hitstop / slow-mo; `slowMo: false` /
 * `hitstop: false` switch them off); `untilFrame` = the link start (default: the whole move).
 * Slow-mo started before `untilFrame` only counts up to the hand-over (the next move is not slowed).
 */
export function computeRealTime(
  move: MoveData,
  contacts: readonly ContactEvent[],
  opts: FeelTimelineOptions & { untilFrame?: number } = {},
): MoveRealTime {
  const { untilFrame, ...rest } = opts;
  const tlOpts: FeelTimelineOptions = { effects: false, ...rest };
  const tl = buildFeelTimeline(move, contacts, tlOpts);
  const noSlow = tlOpts.slowMo === false || !hasSlowMoCue(move) ? null : buildFeelTimeline(move, contacts, { ...tlOpts, slowMo: false });
  return realTimeOf(tl, noSlow, untilFrame ?? Infinity);
}
