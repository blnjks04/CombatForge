import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { resetCombatStore, selectActiveMove, useCombatStore } from '../../store/useCombatStore';
import { createFeedbackCue, createRootMotionSegment } from '../../lib/factories';
import type { FeedbackCue } from '../../types/combat';
import { TimelinePanel } from './TimelinePanel';
import { useTimelineHotkeys } from './useTimelineHotkeys';
import { cuesAtFrame, cuesForPlaybackStep } from './cuePlayback';
import { layoutCueLanes } from './FeelTracks';
import { useAudioSettings } from '../feel/audioSynth';
import { DEFAULT_PX_PER_FRAME } from './timelineMath';

const played: FeedbackCue['type'][] = [];
vi.mock('../feel/audioSynth', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../feel/audioSynth')>();
  return {
    ...mod,
    playCueSound: (cue: Pick<FeedbackCue, 'type' | 'intensity' | 'pitch'>) => {
      played.push(cue.type);
      mod.playCueSound(cue);
    },
  };
});

const st = () => useCombatStore.getState();
const move = () => selectActiveMove(st())!;
const PPF = DEFAULT_PX_PER_FRAME; // jsdom has no layout: the timeline keeps its default zoom
const down = (el: Element, x: number, id = 1) => fireEvent.pointerDown(el, { button: 0, pointerId: id, clientX: x });
const moveTo = (el: Element, x: number, id = 1) => fireEvent.pointerMove(el, { pointerId: id, clientX: x });
const up = (el: Element, x: number, id = 1) => fireEvent.pointerUp(el, { button: 0, pointerId: id, clientX: x });
const key = (init: KeyboardEventInit) =>
  act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })));

function seed() {
  const m = move();
  const seg = createRootMotionSegment({ startFrame: 4, endFrame: 15, forwardMeters: 1.2, yawDeg: 30 });
  const cue = createFeedbackCue({ frame: 10, type: 'sfx_impact', intensity: 0.8 });
  st().updateMove(m.id, { rootMotion: [seg], feedbackCues: [cue] });
  st().clearHistory();
  return { seg, cue };
}

describe('Root Motion track', () => {
  beforeEach(() => resetCombatStore());

  it('renders the track, bars with handles and a readable label', () => {
    const { seg } = seed();
    render(<TimelinePanel />);
    expect(screen.getByTestId('timeline-track-root_motion')).toBeInTheDocument();
    const bar = screen.getByTestId(`timeline-rootmotion-${seg.id}`);
    expect(bar).toHaveAttribute('data-start', '4');
    expect(bar).toHaveAttribute('data-end', '15');
    expect(bar).toHaveTextContent('↑1.20m');
    expect(bar).toHaveTextContent('↻30°');
    expect(screen.getByTestId(`timeline-rootmotion-${seg.id}-handle-start`)).toBeInTheDocument();
    expect(screen.getByTestId(`timeline-rootmotion-${seg.id}-handle-end`)).toBeInTheDocument();
    // existing tracks are still there
    expect(screen.getByTestId('timeline-track-iframe')).toBeInTheDocument();
  });

  it('click on empty track space adds a segment at that frame (selected)', () => {
    render(<TimelinePanel />);
    const lane = screen.getByTestId('timeline-track-root_motion');
    down(lane, 7 * PPF + 2, 5);
    up(lane, 7 * PPF + 2, 5);
    const segs = move().rootMotion ?? [];
    expect(segs).toHaveLength(1);
    expect(segs[0]).toMatchObject({ startFrame: 7, endFrame: 18 });
    expect(st().selectedRootMotionId).toBe(segs[0].id);
    expect(st().past).toHaveLength(1);
    expect(screen.getByTestId(`timeline-rootmotion-${segs[0].id}`)).toHaveAttribute('data-selected', 'true');
    // a plain click never adds
    fireEvent.click(lane, { clientX: 30 * PPF });
    expect(move().rootMotion).toHaveLength(1);
  });

  it('dragging the body / the end handle is exactly one undo step each; clamps to the move', () => {
    const { seg } = seed();
    render(<TimelinePanel />);
    const bar = screen.getByTestId(`timeline-rootmotion-${seg.id}`);
    down(bar, 100);
    moveTo(bar, 100 + PPF);
    moveTo(bar, 100 + 3 * PPF);
    up(bar, 100 + 3 * PPF);
    expect(move().rootMotion![0]).toMatchObject({ startFrame: 7, endFrame: 18 });
    expect(st().selectedRootMotionId).toBe(seg.id);
    expect(st().past).toHaveLength(1);

    const handle = screen.getByTestId(`timeline-rootmotion-${seg.id}-handle-end`);
    down(handle, 0, 2);
    moveTo(handle, 500 * PPF, 2); // far past the end: clamps to the last frame
    up(handle, 500 * PPF, 2);
    const last = move().totalFrames - 1;
    expect(move().rootMotion![0]).toMatchObject({ startFrame: 7, endFrame: last });
    expect(st().past).toHaveLength(2);

    st().undo();
    expect(move().rootMotion![0]).toMatchObject({ startFrame: 7, endFrame: 18 });
    st().undo();
    expect(move().rootMotion![0]).toMatchObject({ startFrame: 4, endFrame: 15 });
  });

  it('a click without movement selects but creates no undo step', () => {
    const { seg } = seed();
    render(<TimelinePanel />);
    const bar = screen.getByTestId(`timeline-rootmotion-${seg.id}`);
    down(bar, 50);
    up(bar, 50);
    expect(st().selectedRootMotionId).toBe(seg.id);
    expect(st().past).toHaveLength(0);
    expect(screen.getByTestId('btn-delete-rootmotion')).toBeInTheDocument();
  });
});

describe('Feedback Cues track', () => {
  beforeEach(() => resetCombatStore());

  it('renders diamonds with the cue colour / short label', () => {
    const { cue } = seed();
    render(<TimelinePanel />);
    expect(screen.getByTestId('timeline-track-cues')).toBeInTheDocument();
    const d = screen.getByTestId(`timeline-cue-${cue.id}`);
    expect(d).toHaveAttribute('data-frame', '10');
    expect(d).toHaveAttribute('data-type', 'sfx_impact');
    expect(d).toHaveTextContent('IMP');
  });

  it('click on empty space adds a cue at that frame', () => {
    render(<TimelinePanel />);
    const lane = screen.getByTestId('timeline-track-cues');
    down(lane, 22 * PPF + 3, 7);
    up(lane, 22 * PPF + 3, 7);
    const cues = move().feedbackCues ?? [];
    expect(cues).toHaveLength(1);
    expect(cues[0].frame).toBe(22);
    expect(st().selectedCueId).toBe(cues[0].id);
    // clicks outside the move are ignored
    down(lane, 900 * PPF, 8);
    up(lane, 900 * PPF, 8);
    expect(move().feedbackCues).toHaveLength(1);
  });

  it('dragging a cue horizontally is one undo step; Escape cancels', () => {
    const { cue } = seed();
    render(<TimelinePanel />);
    const d = screen.getByTestId(`timeline-cue-${cue.id}`);
    down(d, 200);
    moveTo(d, 200 + 2 * PPF);
    moveTo(d, 200 + 5 * PPF);
    up(d, 200 + 5 * PPF);
    expect(move().feedbackCues![0].frame).toBe(15);
    expect(st().selectedCueId).toBe(cue.id);
    expect(st().past).toHaveLength(1);
    // drag to the left beyond 0 clamps
    down(d, 200, 3);
    moveTo(d, 200 - 100 * PPF, 3);
    up(d, 200 - 100 * PPF, 3);
    expect(move().feedbackCues![0].frame).toBe(0);
    expect(st().past).toHaveLength(2);
    // Escape cancels a drag in progress
    down(d, 0, 4);
    moveTo(d, 8 * PPF, 4);
    expect(move().feedbackCues![0].frame).toBe(8);
    key({ key: 'Escape', code: 'Escape' });
    expect(move().feedbackCues![0].frame).toBe(0);
    expect(st().past).toHaveLength(2);
  });

  it('packs nearby cues into sub-lanes', () => {
    const a = createFeedbackCue({ frame: 10 });
    const b = createFeedbackCue({ frame: 11 });
    const c = createFeedbackCue({ frame: 40 });
    const { lanes, laneCount } = layoutCueLanes([a, b, c], 14);
    expect(laneCount).toBe(2);
    expect(lanes[a.id]).not.toBe(lanes[b.id]);
    expect(lanes[c.id]).toBe(0);
  });
});

describe('Delete targets the most recently selected item', () => {
  beforeEach(() => resetCombatStore());

  it('cue / root motion selected last wins; otherwise window, else hitbox (legacy)', () => {
    renderHook(() => useTimelineHotkeys());
    const { seg, cue } = seed();
    const win = move().windows[0];
    st().selectWindow(win.id);
    st().selectCue(cue.id);
    key({ key: 'Delete', code: 'Delete' });
    expect(move().feedbackCues).toHaveLength(0);
    expect(move().windows.some((w) => w.id === win.id)).toBe(true);
    expect(st().selectedCueId).toBeNull();

    st().selectRootMotion(seg.id);
    key({ key: 'Backspace', code: 'Backspace' });
    expect(move().rootMotion).toHaveLength(0);
    // nothing new selected: falls back to the still-selected window
    key({ key: 'Delete', code: 'Delete' });
    expect(move().windows.some((w) => w.id === win.id)).toBe(false);
  });

  it('re-selecting a window on the timeline after a cue makes the window the target', () => {
    const { cue } = seed();
    render(<TimelinePanel />);
    renderHook(() => useTimelineHotkeys());
    const win = move().windows[0];
    const block = screen.getByTestId(`timeline-window-${win.id}`);
    down(block, 0);
    up(block, 0);
    fireEvent.pointerDown(screen.getByTestId(`timeline-cue-${cue.id}`), { button: 0, pointerId: 9, clientX: 0 });
    fireEvent.pointerUp(screen.getByTestId(`timeline-cue-${cue.id}`), { button: 0, pointerId: 9, clientX: 0 });
    down(block, 0, 10);
    up(block, 0, 10);
    key({ key: 'Delete', code: 'Delete' });
    expect(move().windows.some((w) => w.id === win.id)).toBe(false);
    expect(move().feedbackCues).toHaveLength(1);
  });

  it('Escape clears root motion and cue selections too', () => {
    renderHook(() => useTimelineHotkeys());
    const { seg, cue } = seed();
    st().selectRootMotion(seg.id);
    st().selectCue(cue.id);
    key({ key: 'Escape', code: 'Escape' });
    expect(st().selectedRootMotionId).toBeNull();
    expect(st().selectedCueId).toBeNull();
  });
});

describe('cue playback', () => {
  const mk = (frames: number[]) => ({ totalFrames: 30, feedbackCues: frames.map((frame) => createFeedbackCue({ frame })) });

  it('fires (prev, next], tail-then-head on wrap, exact frame on start', () => {
    const m = mk([0, 5, 6, 29]);
    expect(cuesForPlaybackStep(m, 4, 6, false).map((c) => c.frame)).toEqual([5, 6]);
    expect(cuesForPlaybackStep(m, 5, 5, false)).toEqual([]);
    expect(cuesForPlaybackStep(m, 8, 3, false)).toEqual([]);
    expect(cuesForPlaybackStep(m, 27, 1, true).map((c) => c.frame)).toEqual([29, 0]);
    expect(cuesAtFrame(m, 0).map((c) => c.frame)).toEqual([0]);
    expect(cuesAtFrame(m, 3)).toEqual([]);
  });

  describe('usePlaybackClock', () => {
    let cbs: FrameRequestCallback[] = [];
    beforeEach(() => {
      resetCombatStore();
      played.length = 0;
      cbs = [];
      vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => cbs.push(cb));
      vi.stubGlobal('cancelAnimationFrame', () => {});
    });
    afterEach(() => vi.unstubAllGlobals());
    const frameAt = (ts: number) =>
      act(() => {
        const list = cbs;
        cbs = [];
        for (const cb of list) cb(ts);
      });

    it('plays cue sounds while playing, including the loop wrap, but not on scrub', () => {
      const m = move();
      const last = m.totalFrames - 1;
      st().updateMove(m.id, {
        feedbackCues: [
          createFeedbackCue({ frame: 0, type: 'sfx_swing' }),
          createFeedbackCue({ frame: 3, type: 'sfx_impact' }),
          createFeedbackCue({ frame: last, type: 'camera_shake' }),
        ],
      });
      renderHook(() => useTimelineHotkeys());
      // scrubbing while paused never fires
      st().setCurrentFrame(3);
      st().setCurrentFrame(0);
      expect(played).toEqual([]);

      act(() => st().play());
      frameAt(0); // first tick: start-frame cues (frame 0)
      expect(played).toEqual(['sfx_swing']);
      frameAt(1000 / 60 * 4 + 1); // +4 frames -> crosses frame 3
      expect(st().currentFrame).toBe(4);
      expect(played).toEqual(['sfx_swing', 'sfx_impact']);

      // jump near the end during playback: resync, nothing in between fires
      act(() => st().setCurrentFrame(last - 1));
      frameAt(1000 / 60 * 4 + 2);
      expect(played).toEqual(['sfx_swing', 'sfx_impact']);
      let ts = 1000 / 60 * 4 + 2;
      // advance 3 frames: crosses `last` (camera_shake) then wraps and crosses 0 (swing)
      ts += (1000 / 60) * 3;
      frameAt(ts);
      expect(st().currentFrame).toBeLessThan(5);
      expect(played).toEqual(['sfx_swing', 'sfx_impact', 'camera_shake', 'sfx_swing']);
      act(() => st().pause());
    });
  });
});

describe('audio controls', () => {
  beforeEach(() => {
    resetCombatStore();
    useAudioSettings.setState({ muted: false, volume: 0.6 });
  });

  it('mute toggle and volume slider drive the audio settings', () => {
    render(<TimelinePanel />);
    const mute = screen.getByTestId('btn-audio-mute');
    expect(mute).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(mute);
    expect(useAudioSettings.getState().muted).toBe(true);
    expect(mute).toHaveAttribute('aria-pressed', 'true');
    const vol = screen.getByTestId('audio-volume') as HTMLInputElement;
    expect(vol.value).toBe('0.6');
    fireEvent.change(vol, { target: { value: '0.3' } });
    expect(useAudioSettings.getState().volume).toBeCloseTo(0.3);
    // moving the volume up unmutes
    expect(useAudioSettings.getState().muted).toBe(false);
    expect(st().past).toHaveLength(0); // audio settings are not project data
  });
});
