/**
 * Phase 4: what the Studio viewport shows RIGHT NOW (attacker frame + presentation state).
 *
 * The viewport has no clock of its own. While the Studio clock (timeline) plays it publishes the
 * current feel tick into `usePlaybackFx` (`source === 'playing'`): the attacker is drawn at that
 * exact (float) frame and the victim / camera from the published state. While idle / scrubbing the
 * viewport derives a deterministic state for `currentFrame` by sampling the SAME presentation
 * timeline (`buildFeelTimeline` with the viewport's own contacts) at `tickAtMoveFrame(currentFrame)`,
 * so scrubbing across a hit shows the reaction.
 *
 * Everything is read transiently (getState) and memoised once per change, so every useFrame
 * consumer in the canvas shares one object per rendered frame.
 */
import { useCombatStore, selectActiveMove } from '../../store/useCombatStore';
import { useLabStore } from '../../store/useLabStore';
import { getPlaybackFx, usePlaybackFx } from '../../store/usePlaybackFx';
import type { FeelOptions, MoveData, Vec3 } from '../../types/combat';
import {
  type FeelTick,
  type FeelTickCamera,
  type FeelTickVictim,
  type FeelTimeline,
  buildFeelTimeline,
  neutralFeelTick,
  sampleFeelTimeline,
  tickAtMoveFrame,
} from '../../lib/feelTimeline';
import { resolveFeelOptions } from '../../lib/hitFeel';
import { getStudioHitAnalysis } from './useViewportData';

interface TimelineEntry {
  contacts: unknown;
  feelOptions: unknown;
  hitstop: boolean;
  tl: FeelTimeline;
}
const tlCache = new WeakMap<MoveData, TimelineEntry>();

/**
 * The presentation timeline of `move` as the Studio plays it: viewport contacts (hurtboxes, Lab
 * dummy, tick sampling), project FeelOptions, Lab hitstop-playback switch (off = no hitstop and no
 * slow-mo, exactly like the clock). Cached per input change.
 */
export function getStudioTimeline(move: MoveData): FeelTimeline {
  const contacts = getStudioHitAnalysis(move).contacts;
  const feelOptions = useCombatStore.getState().project.feelOptions;
  const hitstop = useLabStore.getState().hitstopPlayback;
  const c = tlCache.get(move);
  if (c && c.contacts === contacts && c.feelOptions === feelOptions && c.hitstop === hitstop) return c.tl;
  // Same options as the Studio clock (timeline/playbackEngine): hitstop playback OFF = pure frame
  // review, i.e. no hitstop AND no slow-mo (tick === frame), so scrubbing matches what plays.
  const tl = buildFeelTimeline(move, contacts, { feel: feelOptions ?? null, hitstop, slowMo: hitstop });
  tlCache.set(move, { contacts, feelOptions, hitstop, tl });
  return tl;
}

export interface DisplayFeel {
  move: MoveData | undefined;
  /** True while the Studio clock publishes ticks. */
  playing: boolean;
  /** Exact (float) attacker frame shown. */
  frame: number;
  /** floor(frame): the integer frame for frame-based lookups (active hitboxes, legacy recoil). */
  frameInt: number;
  /** Full presentation state of this tick (victim, camera, attacker shake, ...). */
  tick: FeelTick;
  timeline: FeelTimeline | null;
  feel: FeelOptions;
}

let memo: { fx: unknown; frame: number; move: unknown; tl: unknown; feelRef: unknown; out: DisplayFeel } | null = null;

/** Merges a published PlaybackFx state over the viewport's own sample of the same tick. */
function mergePublished(base: FeelTick, fx: ReturnType<typeof getPlaybackFx>, frame: number): FeelTick {
  const pv = fx.victim as Partial<FeelTickVictim>;
  const pc = fx.camera as Partial<FeelTickCamera>;
  const extra = fx as unknown as { attackerShake?: Vec3; moveEnded?: boolean };
  return {
    ...base,
    tick: fx.tick,
    frame,
    timeScale: fx.timeScale,
    hitstop: fx.hitstop,
    attackerShake: extra.attackerShake ?? base.attackerShake,
    victim: { ...base.victim, ...pv },
    camera: { ...base.camera, ...pc, shake: pc.shake ?? base.camera.shake },
    cuesFired: fx.cuesFired,
    moveEnded: extra.moveEnded ?? base.moveEnded,
  };
}

/** Current display state (memoised on the playback state, playhead, move and timeline). */
export function getDisplayFeel(): DisplayFeel {
  const s = useCombatStore.getState();
  const move = selectActiveMove(s);
  const fx = getPlaybackFx();
  const tl = move ? getStudioTimeline(move) : null;
  const feelRef = s.project.feelOptions;
  const m = memo;
  if (m && m.fx === fx && m.frame === s.currentFrame && m.move === move && m.tl === tl && m.feelRef === feelRef) return m.out;

  const last = move ? Math.max(0, Math.round(move.totalFrames) - 1) : 0;
  const playing = fx.source === 'playing' && !!move;
  let frame: number;
  let tick: FeelTick;
  if (playing) {
    frame = Math.min(last, Math.max(0, Number.isFinite(fx.frame) ? fx.frame : 0));
    const base = tl ? sampleFeelTimeline(tl, fx.tick) : neutralFeelTick(frame, fx.tick);
    tick = mergePublished(base, fx, frame);
  } else {
    frame = s.currentFrame;
    const sampled = tl ? sampleFeelTimeline(tl, tickAtMoveFrame(tl, frame)) : neutralFeelTick(frame);
    tick = { ...sampled, frame };
  }
  const out: DisplayFeel = {
    move,
    playing,
    frame,
    frameInt: Math.floor(frame + 1e-6),
    tick,
    timeline: tl,
    feel: resolveFeelOptions(s.project),
  };
  memo = { fx, frame: s.currentFrame, move, tl, feelRef, out };
  return out;
}

/** Integer attacker frame for React-rendered parts (published frame while playing, else currentFrame). */
export function useDisplayFrameInt(): number {
  const current = useCombatStore((s) => s.currentFrame);
  const published = usePlaybackFx((s) => (s.source === 'playing' ? Math.floor(s.frame + 1e-6) : -1));
  return published >= 0 ? published : current;
}

/** Tests only: drop the memo. */
export function resetDisplayFeelMemo(): void {
  memo = null;
}
