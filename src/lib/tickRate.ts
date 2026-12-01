/**
 * Phase 4 tick-rate analysis (pure): what a 30 / 20 fps game (or dropped frames) does to a move
 * authored at 60 Hz.
 *
 * Model: the simulation updates every `step = 60 / fps` move frames. With a phase offset φ
 * (0 <= φ < step, in 60 Hz frames) it evaluates the move at frames floor(φ + k·step), k = 0, 1, …
 * A DISCRETE (non-swept) check only sees those frames: a range [s, e] is hit-testable only if one
 * of them lies inside it. The worst case is the minimum over every phase. With `sweep` the game
 * interpolates sub-steps between ticks, so every frame is tested (no range can be skipped), but the
 * input side (cancel windows) still only reacts on ticks.
 */
import type { MoveData } from '../types/combat';
import { CANCEL_WINDOW_TYPES } from './hitFeel';

export type RiskLevel = 'none' | 'low' | 'medium' | 'high';

export interface RangeSampling {
  id: string;
  kind: 'active_window' | 'hitbox' | 'cancel_window';
  label: string;
  startFrame: number;
  endFrame: number;
  length: number;
  /** Fewest sampled (tick) frames inside the range over all phases (0 = a discrete check can skip it entirely). */
  minSamples: number;
  /** Most sampled frames inside the range over all phases. */
  maxSamples: number;
  /** Samples at the requested phase. */
  samplesAtPhase: number;
  /** Worst case misses the range (discrete check; always false for hit ranges when sweeping). */
  canBeMissed: boolean;
}

export interface TickRateReport {
  fps: number;
  /** Move frames per simulation tick (60 / fps). */
  step: number;
  phase: number;
  sweep: boolean;
  /** Move frames evaluated at `phase`. */
  sampledFrames: number[];
  activeWindows: RangeSampling[];
  hitboxes: RangeSampling[];
  cancelWindows: RangeSampling[];
  /** Worst-case (over phases) number of ticks that land on any active window / hitbox frame (discrete count, also when sweeping). */
  guaranteedActiveSamples: number;
  risk: RiskLevel;
  /** Short Korean reasons, most severe first. */
  reasons: string[];
}

const BASE_FPS = 60;
const EPS = 1e-9;

/** Move frames a `fps` simulation evaluates for a move of `totalFrames`, starting at phase offset `phase`. */
export function sampledFrames(totalFrames: number, fps: number, phase = 0): number[] {
  const T = Math.max(1, Math.round(totalFrames));
  const step = stepOf(fps);
  const out: number[] = [];
  const p = Number.isFinite(phase) ? ((phase % step) + step) % step : 0;
  for (let k = 0; ; k++) {
    const f = Math.floor(p + k * step + EPS);
    if (f > T - 1) break;
    if (out[out.length - 1] !== f) out.push(f);
  }
  return out;
}

function stepOf(fps: number): number {
  const f = Number.isFinite(fps) && fps > 0 ? Math.min(BASE_FPS, fps) : BASE_FPS;
  return BASE_FPS / f;
}

/** Phases to test: every integer offset for integer steps, otherwise 24 evenly spaced offsets. */
function phasesOf(step: number): number[] {
  if (Math.abs(step - Math.round(step)) < EPS) return Array.from({ length: Math.round(step) }, (_, i) => i);
  return Array.from({ length: 24 }, (_, i) => (i * step) / 24);
}

function countIn(samples: readonly number[], s: number, e: number): number {
  let n = 0;
  for (const f of samples) if (f >= s && f <= e) n++;
  return n;
}

/** Analyses which ranges of `move` a lower tick rate can skip, with a summary risk level. */
export function analyzeTickRate(move: MoveData, opts: { fps: number; phase?: number; sweep?: boolean }): TickRateReport {
  const T = Math.max(1, Math.round(move.totalFrames));
  const step = stepOf(opts.fps);
  const fps = BASE_FPS / step;
  const phase = opts.phase ?? 0;
  const sweep = !!opts.sweep;
  const atPhase = sampledFrames(T, fps, phase);
  const all = phasesOf(step).map((p) => sampledFrames(T, fps, p));
  const analyse = (id: string, kind: RangeSampling['kind'], label: string, s0: number, e0: number): RangeSampling => {
    const s = Math.round(Math.min(s0, e0));
    const e = Math.round(Math.max(s0, e0));
    const counts = all.map((smp) => countIn(smp, s, e));
    const minSamples = Math.min(...counts);
    const swept = sweep && kind !== 'cancel_window';
    return {
      id,
      kind,
      label,
      startFrame: s,
      endFrame: e,
      length: Math.max(0, e - s + 1),
      minSamples,
      maxSamples: Math.max(...counts),
      samplesAtPhase: countIn(atPhase, s, e),
      canBeMissed: swept ? false : minSamples === 0,
    };
  };
  const activeWindows = move.windows
    .filter((w) => w.type === 'active')
    .sort((a, b) => a.startFrame - b.startFrame)
    .map((w, i) => analyse(w.id, 'active_window', `판정 #${i + 1}`, w.startFrame, w.endFrame));
  const hitboxes = move.hitboxes.map((h) => analyse(h.id, 'hitbox', h.name || h.id, h.startFrame, h.endFrame));
  const cancelWindows = move.windows
    .filter((w) => CANCEL_WINDOW_TYPES.includes(w.type))
    .sort((a, b) => a.startFrame - b.startFrame)
    .map((w) => analyse(w.id, 'cancel_window', w.type, w.startFrame, w.endFrame));

  // Worst case of "sampled frames covered by any hit range" over all phases.
  const hitRanges = [...activeWindows, ...hitboxes];
  let guaranteed = 0;
  if (hitRanges.length) {
    guaranteed = Math.min(...all.map((smp) => smp.filter((f) => hitRanges.some((r) => f >= r.startFrame && f <= r.endFrame)).length));
  }

  const reasons: string[] = [];
  let risk: RiskLevel = 'none';
  const raise = (lvl: RiskLevel) => {
    const order: RiskLevel[] = ['none', 'low', 'medium', 'high'];
    if (order.indexOf(lvl) > order.indexOf(risk)) risk = lvl;
  };
  if (step > 1) {
    for (const r of hitRanges)
      if (r.canBeMissed) {
        raise('high');
        reasons.push(`${r.label}(${r.length}f) ${Math.round(fps)}fps에서 통째로 누락 가능`);
      }
    if (!sweep && hitRanges.length && guaranteed <= 1 && !hitRanges.some((r) => r.canBeMissed)) {
      raise('medium');
      reasons.push(`판정이 최악의 경우 ${guaranteed}틱만 검사됨 (터널링 위험)`);
    }
    for (const r of cancelWindows)
      if (r.canBeMissed) {
        raise('medium');
        reasons.push(`캔슬 창 ${r.label} ${r.length}f < 틱 간격 ${Math.round(step * 100) / 100}f`);
      }
    if (risk === 'none' && hitRanges.some((r) => r.minSamples < r.maxSamples)) {
      raise('low');
      reasons.push('틱 위상에 따라 판정 검사 횟수가 달라짐');
    }
  }
  return {
    fps,
    step,
    phase,
    sweep,
    sampledFrames: atPhase,
    activeWindows,
    hitboxes,
    cancelWindows,
    guaranteedActiveSamples: guaranteed,
    risk,
    reasons,
  };
}

// ------------------------------------------------------------------------------------ frame drops

/** 32-bit hash → [0, 1). */
function hash01(n: number, seed: number): number {
  let h = Math.imul((n | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(seed | 0, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/**
 * Deterministic, stateless frame-drop decision for real tick `tick`: true with probability
 * frameDropPct/100 (clamped 0..90), same answer for the same (tick, pct, seed) everywhere
 * (Studio clock and Duel share it). A dropped tick is not rendered / not simulated by itself; the
 * next tick catches up.
 */
export function isTickDropped(tick: number, frameDropPct: number, seed = 1): boolean {
  const p = Math.min(90, Math.max(0, Number.isFinite(frameDropPct) ? frameDropPct : 0)) / 100;
  if (p <= 0) return false;
  return hash01(Math.floor(tick), Math.round(seed)) < p;
}

/** `length` consecutive drop decisions starting at tick 0 (see isTickDropped). */
export function frameDropSchedule(length: number, frameDropPct: number, seed = 1): boolean[] {
  const n = Math.max(0, Math.floor(Number.isFinite(length) ? length : 0));
  return Array.from({ length: n }, (_, t) => isTickDropped(t, frameDropPct, seed));
}
