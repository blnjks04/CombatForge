import { useEffect } from 'react';
import { selectActiveMove, useCombatStore } from '../../store/useCombatStore';
import { advanceClock } from './timelineMath';

/** Longest frame delta we integrate at once (a backgrounded tab must not jump far ahead). */
const MAX_DT_SEC = 0.1;

/**
 * The single global playback clock. Mounted once through useTimelineHotkeys() (App).
 * While `isPlaying`, a requestAnimationFrame loop advances a fractional playhead by
 * `playbackSpeed * dt * 60` and writes the integer frame to the store.
 * External frame changes (scrub, step, move switch) resynchronize the accumulator.
 */
export function usePlaybackClock(): void {
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') return;

    let raf = 0;
    let lastTs: number | null = null;
    let position = 0;
    let syncedFrame = -1;
    let syncedMoveId: string | null = null;

    const tick = (ts: number) => {
      raf = 0;
      const s = useCombatStore.getState();
      if (!s.isPlaying) return;
      const move = selectActiveMove(s);
      if (!move) {
        s.pause();
        return;
      }
      // resync when something other than the clock moved the playhead or the move changed
      if (move.id !== syncedMoveId || s.currentFrame !== syncedFrame) {
        position = s.currentFrame;
        syncedMoveId = move.id;
        syncedFrame = s.currentFrame;
      }
      const dt = lastTs === null ? 0 : Math.min(MAX_DT_SEC, Math.max(0, (ts - lastTs) / 1000));
      lastTs = ts;
      const step = advanceClock(position, dt, s.playbackSpeed, move.totalFrames, s.isLooping, move.fps || 60);
      position = step.position;
      if (step.frame !== s.currentFrame) s.setCurrentFrame(step.frame);
      syncedFrame = useCombatStore.getState().currentFrame;
      if (step.ended) {
        s.pause();
        return;
      }
      raf = window.requestAnimationFrame(tick);
    };

    const start = () => {
      if (raf) return;
      lastTs = null;
      syncedFrame = -1; // force resync from the store frame
      raf = window.requestAnimationFrame(tick);
    };
    const stop = () => {
      if (raf) window.cancelAnimationFrame(raf);
      raf = 0;
      lastTs = null;
    };

    if (useCombatStore.getState().isPlaying) start();
    const unsub = useCombatStore.subscribe((s, prev) => {
      if (s.isPlaying === prev.isPlaying) return;
      if (s.isPlaying) start();
      else stop();
    });
    return () => {
      unsub();
      stop();
    };
  }, []);
}
