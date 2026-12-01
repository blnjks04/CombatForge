/**
 * Studio playback engine (pure, no React / DOM). The playback clock (usePlaybackClock) walks the
 * Phase 4 presentation timeline (lib/feelTimeline) tick by tick:
 *
 * - TIMELINE: `buildFeelTimeline(move, contacts, { feel, hitstop, slowMo })`, cached per
 *   (move object, contacts, feel options, hitstop-playback switch). Hitstop playback OFF = pure
 *   frame-data review (no hitstop, no slow-mo: tick === frame).
 * - CLOCK: a float tick position advanced by `speed · dt · 60`. One loop / one play-through lasts
 *   `playLengthTicks(tl)` ticks = the real move length (incl. hitstop / slow-mo) extended to the last
 *   cue firing, so delayed cues past the end still fire once per loop. Fading effects after that are
 *   cut (a legacy move loops exactly every `totalFrames` ticks, as before).
 * - PRESENTATION: with a preview fps below 60 only the ticks of the shared tick schedule
 *   (`sampledFrames` of lib/tickRate: floor(k · 60 / fps)) are shown, and with frame drops a dropped
 *   tick is skipped (`isTickDropped`, the next shown tick catches up). Cues fire when the PRESENTED
 *   tick passes them (like a low-fps game processing them on its next update), each exactly once per
 *   loop.
 */
import type { FeelOptions, MoveData } from '../../types/combat';
import { buildFeelTimeline, realTimeOf, tickAtMoveFrame, type ContactEvent, type FeelTimeline } from '../../lib/feelTimeline';
import { isTickDropped, sampledFrames } from '../../lib/tickRate';

// ============================================================================ timeline cache

export interface StudioTimelineParams {
  feel?: FeelOptions | null;
  /** false = pure frame playback (no hitstop / slow-mo). */
  hitstopPlayback: boolean;
}

/** Stable string for a contact list (cache key). */
export function contactsKey(contacts: readonly ContactEvent[]): string {
  let s = '';
  for (const c of contacts) s += `${c.frame}:${c.hitboxId}:${c.blocked ? 1 : 0}|`;
  return s;
}

interface CacheEntry {
  move: MoveData;
  key: string;
  feel: FeelOptions | null | undefined;
  hitstop: boolean;
  slowMo: boolean;
  tl: FeelTimeline;
}

const CACHE_MAX = 8;
const cache: CacheEntry[] = [];

/**
 * Cached `buildFeelTimeline` for the Studio. Same (move object, contacts, feel object, switches) →
 * same FeelTimeline object, so callers can detect a rebuild with `!==`.
 */
export function getStudioFeelTimeline(
  move: MoveData,
  contacts: readonly ContactEvent[],
  params: StudioTimelineParams,
  opts: { slowMo?: boolean } = {},
): FeelTimeline {
  const key = contactsKey(contacts);
  const hitstop = params.hitstopPlayback;
  const slowMo = hitstop && opts.slowMo !== false;
  const feel = params.feel;
  for (let i = 0; i < cache.length; i++) {
    const e = cache[i];
    if (e.move === move && e.key === key && e.feel === feel && e.hitstop === hitstop && e.slowMo === slowMo) {
      if (i > 0) {
        cache.splice(i, 1);
        cache.unshift(e);
      }
      return e.tl;
    }
  }
  const tl = buildFeelTimeline(move, contacts, { feel: feel ?? null, hitstop, slowMo });
  cache.unshift({ move, key, feel, hitstop, slowMo, tl });
  if (cache.length > CACHE_MAX) cache.length = CACHE_MAX;
  return tl;
}

/** Tests only. */
export function __clearTimelineCache(): void {
  cache.length = 0;
}

// ============================================================================ clock

/** Ticks of one play-through / loop: real move length, extended to the last cue firing. */
export function playLengthTicks(tl: Pick<FeelTimeline, 'moveEndTick' | 'cueFirings' | 'ticks'>): number {
  let end = Math.max(0, tl.moveEndTick);
  for (const f of tl.cueFirings) if (f.tick > end) end = f.tick;
  return Math.max(1, Math.min(end + 1, Math.max(1, tl.ticks.length)));
}

export interface ClockAdvance {
  /** New float tick position. */
  pos: number;
  /** True when a looping clock wrapped past the end this step. */
  wrapped: boolean;
  /** True when a non-looping clock reached the end (caller pauses). */
  ended: boolean;
}

/** Advances the float tick position by `speed · dt · 60` real ticks over a play length of `length` ticks. */
export function advanceTickClock(pos: number, dtSec: number, speed: number, length: number, looping: boolean): ClockAdvance {
  const L = Math.max(1, Math.round(length));
  let p = Math.max(0, pos) + Math.max(0, speed) * Math.max(0, dtSec) * 60;
  if (p >= L) {
    if (looping) return { pos: p % L, wrapped: true, ended: false };
    return { pos: L - 1, wrapped: false, ended: true };
  }
  if (!(p >= 0)) p = 0;
  return { pos: p, wrapped: false, ended: false };
}

// ============================================================================ presentation (fps / drops)

const scheduleCache = new Map<string, number[]>();

/** Ticks a `fps` game presents within the first `length` ticks (shared tick schedule of lib/tickRate). */
export function presentationSchedule(length: number, fps: number): number[] {
  const n = Math.max(1, Math.round(length));
  const f = fps > 0 && fps < 60 ? fps : 60;
  const key = `${n}@${f}`;
  let s = scheduleCache.get(key);
  if (!s) {
    s = sampledFrames(n, f, 0);
    if (scheduleCache.size > 64) scheduleCache.clear();
    scheduleCache.set(key, s);
  }
  return s;
}

/**
 * The tick actually shown at real tick `tick`: the latest scheduled tick <= `tick` that is not
 * dropped (tick 0 is always shown). At 60 fps without drops this is `tick` itself.
 */
export function presentedTick(tick: number, fps: number, frameDropPct: number, length: number): number {
  const t = Math.max(0, Math.floor(tick));
  const drops = frameDropPct > 0;
  if ((fps >= 60 || !(fps > 0)) && !drops) return t;
  const sched = presentationSchedule(Math.max(length, t + 1), fps);
  // binary search the last scheduled tick <= t
  let lo = 0;
  let hi = sched.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (sched[mid] <= t) lo = mid;
    else hi = mid - 1;
  }
  for (let i = lo; i >= 0; i--) {
    const s = sched[i];
    if (s === 0 || !drops || !isTickDropped(s, frameDropPct)) return s;
  }
  return 0;
}

// ============================================================================ cues

/** Cue ids fired by the ticks in (fromTick, toTick] (in firing order). */
export function cuesFiredBetween(tl: Pick<FeelTimeline, 'ticks'>, fromTick: number, toTick: number): string[] {
  const out: string[] = [];
  const n = tl.ticks.length;
  const a = Math.max(-1, Math.floor(fromTick));
  const b = Math.min(n - 1, Math.floor(toTick));
  for (let t = a + 1; t <= b; t++) for (const id of tl.ticks[t].cuesFired) out.push(id);
  return out;
}

/** Cue ids fired by one presented step prev → next (wrapped: tail (prev, length-1] then head [0, next]). */
export function cuesForTickStep(tl: Pick<FeelTimeline, 'ticks'>, prev: number, next: number, wrapped: boolean, length: number): string[] {
  if (wrapped) return [...cuesFiredBetween(tl, prev, length - 1), ...cuesFiredBetween(tl, -1, next)];
  if (next <= prev) return [];
  return cuesFiredBetween(tl, prev, next);
}

// ============================================================================ rebuild without a jump

/**
 * Maps a float tick position of `oldTl` onto `newTl` so the shown move frame does not jump: same
 * move frame, and the same number of ticks already spent holding it (inside a hitstop), when the
 * new timeline still holds it that long.
 */
export function remapTickPosition(oldTl: Pick<FeelTimeline, 'ticks'>, newTl: Pick<FeelTimeline, 'ticks'>, pos: number): number {
  if (!oldTl.ticks.length || !newTl.ticks.length) return 0;
  const t = Math.min(oldTl.ticks.length - 1, Math.max(0, Math.floor(pos)));
  const frac = Math.max(0, pos - Math.floor(pos));
  const f = oldTl.ticks[t].frame;
  const held = Math.max(0, t - tickAtMoveFrame(oldTl, f));
  const base = tickAtMoveFrame(newTl, f);
  let nt = base;
  for (let k = 1; k <= held && base + k < newTl.ticks.length; k++) {
    if (newTl.ticks[base + k].frame - f > 1e-6) break;
    nt = base + k;
  }
  return Math.min(newTl.ticks.length - 1, nt) + frac;
}

// ============================================================================ readout

export interface RealTimeBreakdown {
  frames: number;
  /** Extra ticks from attacker hitstop. */
  stopTicks: number;
  /** Extra ticks from slow-mo cues. */
  slowTicks: number;
  /** Real move length in ticks (frames + stop + slow). */
  realTicks: number;
  seconds: number;
  text: string;
}

/**
 * "62f + 9f stop = 1.18s" (+ " + 12f slow" with slow-mo). `noSlow` = the same timeline built
 * without slow-mo (separates the hitstop part); omit it when slow-mo is off anyway. The numbers are
 * the shared `realTimeOf` (lib/feelTimeline: the inspector badge, route real time and Balance Sim
 * real DPS use the same function); this only formats them.
 */
export function describeRealTime(
  tl: Pick<FeelTimeline, 'ticks' | 'moveFrames' | 'moveEndTick'>,
  noSlow?: Pick<FeelTimeline, 'ticks' | 'moveFrames' | 'moveEndTick'> | null,
): RealTimeBreakdown {
  const rt = realTimeOf(tl, noSlow);
  const { frames, realTicks, seconds } = rt;
  const stopTicks = rt.hitstopTicks;
  const slowTicks = rt.slowMoTicks;
  let text = `${frames}f`;
  if (stopTicks > 0) text += ` + ${stopTicks}f stop`;
  if (slowTicks > 0) text += ` + ${slowTicks}f slow`;
  text += ` = ${seconds.toFixed(2)}s`;
  return { frames, stopTicks, slowTicks, realTicks, seconds, text };
}
