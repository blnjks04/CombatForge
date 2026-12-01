import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { resetCombatStore, selectActiveMove, useCombatStore } from '../../store/useCombatStore';
import { resetLabStore, useLabStore } from '../../store/useLabStore';
import { usePlaybackFx } from '../../store/usePlaybackFx';
import { registerContactProvider, resetStudioBridge } from '../../store/studioBridge';
import { createFeedbackCue, createHitbox, createWindow } from '../../lib/factories';
import type { FeedbackCue, MoveData } from '../../types/combat';
import { usePlaybackClock } from './usePlaybackClock';
import { __clearTimelineCache } from './playbackEngine';

const played: string[] = [];
const rumbles: number[] = [];
vi.mock('../feel/audioSynth', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../feel/audioSynth')>();
  return { ...mod, playCueSound: (cue: Pick<FeedbackCue, 'type'> & { id?: string }) => played.push(cue.type) };
});
vi.mock('../feel/rumble', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../feel/rumble')>();
  return { ...mod, playRumble: (i: number) => (rumbles.push(i), 0) };
});

const st = () => useCombatStore.getState();
const fx = () => usePlaybackFx.getState();
const TICK_MS = 1000 / 60;

let cbs: FrameRequestCallback[] = [];
let now = 0;
/** Runs one RAF callback round at `now + dtTicks` ticks (dt 0 for the first frame after play). */
function raf(dtTicks = 1) {
  act(() => {
    now += dtTicks * TICK_MS + 0.001;
    const list = cbs;
    cbs = [];
    for (const cb of list) cb(now);
  });
}

/** A clean 30-frame move: active 8–10, one hitbox 8–10, legacy hitstop `hs`. */
function setMove(patch: Partial<MoveData> = {}, hs = 6): MoveData {
  const m = selectActiveMove(st())!;
  st().updateMove(m.id, {
    totalFrames: 30,
    hitstopFrames: hs,
    windows: [createWindow('active', 8, 10)],
    hitboxes: [createHitbox({ startFrame: 8, endFrame: 10 })],
    feedbackCues: [],
    ...patch,
  });
  st().clearHistory();
  st().setCurrentFrame(0);
  return selectActiveMove(st())!;
}

function play() {
  act(() => st().play());
  raf(0); // first RAF: start tick, dt 0
}

describe('usePlaybackClock (feel timeline)', () => {
  beforeEach(() => {
    resetCombatStore();
    resetLabStore();
    resetStudioBridge();
    __clearTimelineCache();
    played.length = 0;
    rumbles.length = 0;
    cbs = [];
    now = 1000;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => cbs.push(cb));
    vi.stubGlobal('cancelAnimationFrame', () => {});
    act(() => st().setLooping(false));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('freeze hitstop: the playhead holds on the contact frame for N ticks, published as playing', () => {
    setMove({}, 6);
    renderHook(() => usePlaybackClock());
    play();
    expect(fx().source).toBe('playing');
    const frames: number[] = [];
    const held: boolean[] = [];
    for (let i = 0; i < 20; i++) {
      raf(1);
      frames.push(st().currentFrame);
      held.push(fx().hitstop.active);
    }
    // ticks 1..20: frame 8 is reached on tick 8 and shown until tick 14, frame 9 on tick 15
    expect(frames.slice(0, 8)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(frames.slice(7, 14)).toEqual([8, 8, 8, 8, 8, 8, 8]);
    expect(frames[14]).toBe(9);
    expect(held.filter(Boolean)).toHaveLength(6);
    // pause → idle mirror of the playhead
    act(() => st().pause());
    expect(fx().source).toBe('idle');
    expect(fx().frame).toBe(st().currentFrame);
    expect(fx().hitstop.active).toBe(false);
  });

  it('hitstop playback off = pure frame playback (no hold)', () => {
    setMove({}, 6);
    act(() => useLabStore.getState().setHitstopPlayback(false));
    renderHook(() => usePlaybackClock());
    play();
    for (let i = 0; i < 12; i++) raf(1);
    expect(st().currentFrame).toBe(12);
  });

  it('slow hitstop creeps (fractional published frame) and the integer frame advances later', () => {
    const m = setMove({}, 0);
    act(() => st().setHitstop(m.id, { attackerFrames: 8, victimFrames: 8, mode: 'slow', slowScale: 0.25 }));
    renderHook(() => usePlaybackClock());
    play();
    for (let i = 0; i < 8; i++) raf(1);
    expect(st().currentFrame).toBe(8);
    const fr: number[] = [];
    for (let i = 0; i < 4; i++) {
      raf(1);
      fr.push(fx().frame);
      expect(fx().hitstop).toMatchObject({ active: true, mode: 'slow' });
    }
    expect(fr).toEqual([8.25, 8.5, 8.75, 9]);
  });

  it('slow-mo cues slow everything (published time scale)', () => {
    setMove({ feedbackCues: [createFeedbackCue({ frame: 2, type: 'slow_mo', timeScale: 0.5, durationFrames: 10 })] }, 0);
    renderHook(() => usePlaybackClock());
    play();
    raf(1);
    raf(1);
    for (let i = 0; i < 4; i++) raf(1);
    expect(fx().timeScale).toBe(0.5);
    expect(fx().frame).toBe(4); // ticks 3..6 advance 0.5 each
  });

  it('speed 0.25 still steps through the same timeline', () => {
    setMove({}, 6);
    act(() => st().setPlaybackSpeed(0.25));
    renderHook(() => usePlaybackClock());
    play();
    for (let i = 0; i < 8; i++) raf(1);
    expect(st().currentFrame).toBe(2);
  });

  it('on_hit cues fire at the contact (exactly once per loop), not on a whiff; on_whiff fires on a whiff', () => {
    const hit = createFeedbackCue({ frame: 0, type: 'sfx_impact', trigger: 'on_hit', delayFrames: 1 });
    const whiff = createFeedbackCue({ frame: 0, type: 'sfx_swing', trigger: 'on_whiff' });
    const rumble = createFeedbackCue({ frame: 0, type: 'rumble', trigger: 'on_hit', intensity: 0.8 });
    setMove({ feedbackCues: [hit, whiff, rumble] }, 4);
    act(() => st().setLooping(true));
    renderHook(() => usePlaybackClock());
    play();
    const at: Record<string, number> = {};
    for (let i = 0; i < 34 * 2; i++) {
      raf(1);
      for (const id of fx().cuesFired) at[id] ??= st().currentFrame;
    }
    // contact on frame 8 (tick 8), the hitstop does not consume the delay: fires when the clock reaches frame 9
    expect(at[hit.id]).toBe(9);
    expect(at[rumble.id]).toBe(8);
    expect(played.filter((t) => t === 'sfx_impact')).toHaveLength(2); // two loops
    expect(played).not.toContain('sfx_swing');
    expect(rumbles.length).toBe(2);
    expect(rumbles[0]).toBeCloseTo(0.8);
    act(() => st().pause());

    // whiff: no contact (hitbox away from the dummy)
    registerContactProvider(() => []);
    played.length = 0;
    act(() => st().setLooping(false));
    act(() => st().setCurrentFrame(0));
    play();
    for (let i = 0; i < 40; i++) raf(1);
    expect(played).toEqual(['sfx_swing']);
  });

  it('preview 30 fps presents only every second tick; cues still fire once', () => {
    const c = createFeedbackCue({ frame: 5, type: 'sfx_swing' });
    setMove({ feedbackCues: [c] }, 0);
    act(() => useLabStore.getState().setPreviewFps(30));
    renderHook(() => usePlaybackClock());
    play();
    const ticks: number[] = [];
    for (let i = 0; i < 10; i++) {
      raf(1);
      ticks.push(fx().tick);
    }
    expect(ticks).toEqual([0, 2, 2, 4, 4, 6, 6, 8, 8, 10]);
    expect(played).toEqual(['sfx_swing']);
  });

  it('a move edit mid-hitstop rebuilds the timeline without a jump', () => {
    const m = setMove({}, 6);
    renderHook(() => usePlaybackClock());
    play();
    for (let i = 0; i < 10; i++) raf(1); // tick 10: 2 ticks into the hold on frame 8
    expect(st().currentFrame).toBe(8);
    act(() => st().updateMove(m.id, { hitstopFrames: 12 }));
    raf(1);
    expect(st().currentFrame).toBe(8);
    expect(fx().hitstop.active).toBe(true);
    for (let i = 0; i < 9; i++) raf(1);
    expect(st().currentFrame).toBe(8); // held 12 ticks in total now
    raf(1);
    expect(st().currentFrame).toBe(9);
  });

  it('unmount resets the published state', () => {
    setMove();
    const h = renderHook(() => usePlaybackClock());
    play();
    raf(1);
    expect(fx().source).toBe('playing');
    h.unmount();
    expect(fx().source).toBe('idle');
  });
});
