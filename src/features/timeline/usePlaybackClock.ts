import { useEffect } from 'react';
import type { FeedbackCue, MoveData } from '../../types/combat';
import type { FeelTick, FeelTimeline } from '../../lib/feelTimeline';
import { resolveFeelOptions } from '../../lib/hitFeel';
import { tickAtMoveFrame } from '../../lib/feelTimeline';
import { selectActiveMove, useCombatStore } from '../../store/useCombatStore';
import { useLabStore } from '../../store/useLabStore';
import { createIdlePlaybackFx, type PlaybackFxState, usePlaybackFx } from '../../store/usePlaybackFx';
import { getStudioContacts } from '../../store/studioBridge';
import { playCueSound, resumeAudio, RUMBLE_DEFAULT_FRAMES } from '../feel/audioSynth';
import { playRumble } from '../feel/rumble';
import {
  advanceTickClock,
  cuesForTickStep,
  getStudioFeelTimeline,
  playLengthTicks,
  presentedTick,
  remapTickPosition,
} from './playbackEngine';

/** Longest frame delta we integrate at once (a backgrounded tab must not jump far ahead). */
const MAX_DT_SEC = 0.1;

/** The Studio feel timeline of `move` with the current project / lab settings (cached). */
export function studioTimelineFor(move: MoveData): FeelTimeline {
  const s = useCombatStore.getState();
  const lab = useLabStore.getState();
  return getStudioFeelTimeline(move, getStudioContacts(move), {
    feel: s.project.feelOptions,
    hitstopPlayback: lab.hitstopPlayback,
  });
}

/** Fires the side effects of cues (sound, gamepad rumble). Visuals come from the published tick. */
function fire(move: MoveData, ids: readonly string[]): void {
  if (!ids.length) return;
  const cues = move.feedbackCues ?? [];
  const feel = resolveFeelOptions(useCombatStore.getState().project);
  const speed = Math.max(0.05, useCombatStore.getState().playbackSpeed);
  for (const id of ids) {
    const cue: FeedbackCue | undefined = cues.find((c) => c.id === id);
    if (!cue) continue;
    playCueSound(cue, { feel });
    if (cue.type === 'rumble') {
      const frames = cue.durationFrames !== undefined && cue.durationFrames > 0 ? cue.durationFrames : RUMBLE_DEFAULT_FRAMES;
      playRumble(cue.intensity * feel.rumbleScale, (frames * 1000) / 60 / speed);
    }
  }
}

function publishTick(tl: FeelTimeline, shown: number, cuesFired: string[]): void {
  const tk = tl.ticks[Math.max(0, Math.min(tl.ticks.length - 1, shown))];
  if (!tk) return;
  // The full FeelTick (a structural superset): the viewport also reads attackerShake / moveEnded and the
  // extra victim / camera fields, so it never has to re-derive them from its own timeline copy.
  const state: Partial<PlaybackFxState> & Pick<FeelTick, 'attackerShake' | 'moveEnded'> = {
    source: 'playing',
    tick: tk.tick,
    frame: tk.frame,
    hitstop: tk.hitstop,
    timeScale: tk.timeScale,
    victim: tk.victim,
    camera: tk.camera,
    cuesFired,
    attackerShake: tk.attackerShake,
    moveEnded: tk.moveEnded,
  };
  usePlaybackFx.getState().publish(state);
}

function publishIdle(): void {
  const s = useCombatStore.getState();
  // also clear the FeelTick extras published while playing (shallow merge would keep them)
  const idle: Partial<PlaybackFxState> & Partial<Pick<FeelTick, 'attackerShake' | 'moveEnded'>> = {
    ...createIdlePlaybackFx(s.currentFrame),
    attackerShake: undefined,
    moveEnded: undefined,
  };
  usePlaybackFx.getState().publish(idle);
}

/**
 * The single global playback clock. Mounted once through useTimelineHotkeys() (App).
 *
 * While `isPlaying`, a requestAnimationFrame loop walks the Studio feel timeline (playbackEngine.ts:
 * hitstop holds / creeps the playhead, slow-mo cues slow everything, speed scales real time, loop
 * wraps after the real move length, preview fps / frame drops present only the scheduled ticks).
 * Every presented tick is published to usePlaybackFx (`source: 'playing'`); the integer move frame
 * is written to the store's `currentFrame`. Cues fire from the timeline (frame / on_hit / on_block /
 * on_whiff + delay), exactly once per loop, never on scrub / step. An external playhead change
 * (scrub, step) resynchronises the clock; an edit of the move / contacts / feel options / lab
 * conditions rebuilds the timeline and keeps the shown frame (no visible jump).
 * While idle, usePlaybackFx mirrors `currentFrame` with no hitstop. Starting playback calls
 * resumeAudio() (it runs inside the play click / Space key gesture).
 */
export function usePlaybackClock(): void {
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') return;

    let raf = 0;
    let lastTs: number | null = null;
    /** Float real-tick position on the current timeline. */
    let pos = 0;
    /** Tick currently presented (-1 = none yet). */
    let shown = -1;
    let tl: FeelTimeline | null = null;
    let syncedFrame = -1;
    let syncedMoveId: string | null = null;
    /** Fire the cues of the start tick at the first RAF after play. */
    let fireStart = false;

    const tick = (ts: number) => {
      raf = 0;
      const s = useCombatStore.getState();
      if (!s.isPlaying) return;
      const move = selectActiveMove(s);
      if (!move) {
        s.pause();
        return;
      }
      const lab = useLabStore.getState();
      const next = studioTimelineFor(move);
      if (move.id !== syncedMoveId || !tl) {
        tl = next;
        pos = tickAtMoveFrame(tl, s.currentFrame);
        shown = Math.floor(pos);
        syncedMoveId = move.id;
        syncedFrame = s.currentFrame;
      } else if (next !== tl) {
        pos = remapTickPosition(tl, next, pos);
        tl = next;
        shown = Math.floor(pos); // cues before the remapped position already fired on the old timeline
        syncedFrame = s.currentFrame;
      }
      // resync when something other than the clock moved the playhead
      if (s.currentFrame !== syncedFrame) {
        pos = tickAtMoveFrame(tl, s.currentFrame);
        shown = Math.floor(pos);
        syncedFrame = s.currentFrame;
      }
      const length = playLengthTicks(tl);
      const fps = lab.previewFps;
      const drop = lab.frameDropPct;
      let fired: string[] = [];
      if (fireStart) {
        fireStart = false;
        shown = presentedTick(Math.floor(pos), fps, drop, length);
        fired = [...(tl.ticks[shown]?.cuesFired ?? [])];
      }
      const dt = lastTs === null ? 0 : Math.min(MAX_DT_SEC, Math.max(0, (ts - lastTs) / 1000));
      lastTs = ts;
      // pre-v3 parity: the playhead advanced `move.fps` frames per second (always 60 for authored data)
      const rate = move.fps > 0 && Number.isFinite(move.fps) ? move.fps / 60 : 1;
      const step = advanceTickClock(pos, dt, s.playbackSpeed * rate, length, s.isLooping);
      pos = step.pos;
      // The end of a play-through always presents the last tick (like 60 fps): a 30 / 20 fps preview
      // or a dropped tick must not leave the playhead short of the last frame or skip its tail cues.
      const nextShown = step.ended ? length - 1 : presentedTick(Math.floor(pos), fps, drop, length);
      const changed = nextShown !== shown || step.wrapped;
      fired = fired.concat(cuesForTickStep(tl, shown, nextShown, step.wrapped, length));
      shown = nextShown;
      const tk = tl.ticks[Math.min(tl.ticks.length - 1, shown)];
      const frame = Math.floor(tk.frame + 1e-9);
      if (frame !== s.currentFrame) s.setCurrentFrame(frame);
      fire(move, fired);
      if (changed || fired.length || usePlaybackFx.getState().source !== 'playing') publishTick(tl, shown, fired);
      syncedFrame = useCombatStore.getState().currentFrame;
      if (step.ended) {
        s.pause();
        return;
      }
      raf = window.requestAnimationFrame(tick);
    };

    const start = () => {
      if (raf) return;
      void resumeAudio();
      lastTs = null;
      tl = null; // force a resync from the store frame
      fireStart = true;
      raf = window.requestAnimationFrame(tick);
    };
    const stop = () => {
      if (raf) window.cancelAnimationFrame(raf);
      raf = 0;
      lastTs = null;
      tl = null;
      publishIdle();
    };

    if (useCombatStore.getState().isPlaying) start();
    else publishIdle();
    const unsub = useCombatStore.subscribe((s, prev) => {
      if (s.isPlaying !== prev.isPlaying) {
        if (s.isPlaying) start();
        else stop();
        return;
      }
      // idle: mirror the playhead (scrub / step / move switch)
      if (!s.isPlaying && (s.currentFrame !== prev.currentFrame || s.project.activeMoveId !== prev.project.activeMoveId)) publishIdle();
    });
    return () => {
      unsub();
      if (raf) window.cancelAnimationFrame(raf);
      raf = 0;
      usePlaybackFx.getState().reset();
    };
  }, []);
}
