import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { resetCombatStore, selectActiveMove, useCombatStore } from '../../store/useCombatStore';
import { resetLabStore, useLabStore } from '../../store/useLabStore';
import { registerContactProvider, registerTipSpeedProvider, resetStudioBridge } from '../../store/studioBridge';
import { createAnimSpeedSegment, createFeedbackCue } from '../../lib/factories';
import { TimelinePanel } from './TimelinePanel';
import { useTimelineHotkeys } from './useTimelineHotkeys';
import { placeCueMarkers } from './FeelTracks';
import { speedGraphScale, speedGraphStats } from './ExtraTracks';
import { DEFAULT_PX_PER_FRAME } from './timelineMath';

const st = () => useCombatStore.getState();
const move = () => selectActiveMove(st())!;
const PPF = DEFAULT_PX_PER_FRAME;
const down = (el: Element, x: number, id = 1, extra: Record<string, unknown> = {}) =>
  fireEvent.pointerDown(el, { button: 0, pointerId: id, clientX: x, ...extra });
const moveTo = (el: Element, x: number, id = 1) => fireEvent.pointerMove(el, { pointerId: id, clientX: x });
const up = (el: Element, x: number, id = 1) => fireEvent.pointerUp(el, { button: 0, pointerId: id, clientX: x });
const key = (init: KeyboardEventInit) =>
  act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })));

beforeEach(() => {
  resetCombatStore();
  resetLabStore();
  resetStudioBridge();
});

describe('Anim Speed track', () => {
  it('click adds a segment (no overlap), drag is one undo step and stops at a neighbour, rate edits in the strip, Delete removes', () => {
    renderHook(() => useTimelineHotkeys());
    render(<TimelinePanel />);
    const lane = screen.getByTestId('timeline-track-anim_speed');
    down(lane, 30 * PPF + 2, 5);
    up(lane, 30 * PPF + 2, 5);
    expect(move().animSpeed).toHaveLength(1);
    const a = move().animSpeed![0];
    expect(a).toMatchObject({ startFrame: 30, endFrame: 37 });
    expect(st().selectedAnimSpeedId).toBe(a.id);
    // a second segment right before the first ends where the first starts
    down(lane, 26 * PPF + 2, 6);
    up(lane, 26 * PPF + 2, 6);
    const b = move().animSpeed!.find((x) => x.id !== a.id)!;
    expect(b).toMatchObject({ startFrame: 26, endFrame: 29 });
    // clicking inside an existing segment's frames does not add
    st().clearHistory();
    const block = screen.getByTestId(`timeline-animspeed-${a.id}`);
    expect(block).toHaveTextContent('×0.50');
    // drag the first left by 10: blocked by b (ends at 29) → starts at 30 still
    down(block, 300, 7);
    moveTo(block, 300 - 10 * PPF, 7);
    up(block, 300 - 10 * PPF, 7);
    expect(move().animSpeed!.find((x) => x.id === a.id)).toMatchObject({ startFrame: 30, endFrame: 37 });
    // drag right by 4: one undo step
    down(block, 300, 8);
    moveTo(block, 300 + 2 * PPF, 8);
    moveTo(block, 300 + 4 * PPF, 8);
    up(block, 300 + 4 * PPF, 8);
    expect(move().animSpeed!.find((x) => x.id === a.id)).toMatchObject({ startFrame: 34, endFrame: 41 });
    expect(st().past).toHaveLength(1);
    // Escape cancels a drag
    down(block, 300, 9);
    moveTo(block, 300 + 3 * PPF, 9);
    key({ key: 'Escape', code: 'Escape' });
    expect(move().animSpeed!.find((x) => x.id === a.id)!.startFrame).toBe(34);
    expect(st().past).toHaveLength(1);
    // rate in the selection strip
    act(() => st().selectAnimSpeed(a.id));
    fireEvent.change(screen.getByTestId('timeline-animspeed-rate'), { target: { value: '1.75' } });
    expect(move().animSpeed!.find((x) => x.id === a.id)!.rate).toBe(1.75);
    expect(screen.getByTestId(`timeline-animspeed-${a.id}`)).toHaveTextContent('×1.75');
    // Delete removes the focused segment
    key({ key: 'Delete', code: 'Delete' });
    expect(move().animSpeed!.some((x) => x.id === a.id)).toBe(false);
  });
});

describe('Hurtbox window track', () => {
  it('click adds, end handle resize, strip scales', () => {
    render(<TimelinePanel />);
    const lane = screen.getByTestId('timeline-track-hurtbox_windows');
    down(lane, 10 * PPF + 1, 3);
    up(lane, 10 * PPF + 1, 3);
    const w = move().hurtboxWindows![0];
    expect(w).toMatchObject({ startFrame: 10, endFrame: 21 });
    expect(st().selectedHurtboxWindowId).toBe(w.id);
    const h = screen.getByTestId(`timeline-hurtboxwindow-${w.id}-handle-end`);
    down(h, 0, 4);
    moveTo(h, 3 * PPF, 4);
    up(h, 3 * PPF, 4);
    expect(move().hurtboxWindows![0].endFrame).toBe(24);
    fireEvent.change(screen.getByTestId('timeline-hurtboxwindow-height'), { target: { value: '0.4' } });
    expect(move().hurtboxWindows![0].heightScale).toBe(0.4);
  });
});

describe('cancel windows', () => {
  it('condition badge on the block and the strip select changes it', () => {
    render(<TimelinePanel />);
    const win = move().windows.find((w) => w.type === 'attack_cancel')!;
    expect(screen.queryByTestId(`timeline-window-${win.id}-condition`)).toBeNull();
    act(() => st().selectWindow(win.id));
    const sel = screen.getByTestId('timeline-window-condition') as HTMLSelectElement;
    expect(sel.value).toBe('always');
    fireEvent.change(sel, { target: { value: 'on_hit' } });
    expect(move().windows.find((w) => w.id === win.id)!.condition).toBe('on_hit');
    expect(screen.getByTestId(`timeline-window-${win.id}-condition`)).toHaveTextContent('HIT');
    fireEvent.change(sel, { target: { value: 'always' } });
    expect('condition' in move().windows.find((w) => w.id === win.id)!).toBe(false);
    // move / jump cancel rows exist and add windows
    const jc = screen.getByTestId('timeline-track-jump_cancel');
    down(jc, 40 * PPF, 2);
    up(jc, 40 * PPF, 2);
    expect(move().windows.some((w) => w.type === 'jump_cancel' && w.startFrame === 40)).toBe(true);
    expect(screen.getByTestId('timeline-window-condition')).toBeInTheDocument();
  });
});

describe('Alt + edge drag = ripple', () => {
  it('shifts everything after, live, one undo step, Esc cancels', () => {
    render(<TimelinePanel />);
    const m0 = move();
    const act0 = m0.windows.find((w) => w.type === 'active')!;
    const rec0 = m0.windows.find((w) => w.type === 'recovery')!;
    const h = screen.getByTestId(`timeline-window-${act0.id}-handle-end`);
    down(h, 0, 11, { altKey: true });
    moveTo(h, 2 * PPF, 11);
    expect(move().totalFrames).toBe(m0.totalFrames + 2); // live preview
    moveTo(h, 4 * PPF, 11);
    up(h, 4 * PPF, 11);
    const m1 = move();
    expect(m1.totalFrames).toBe(m0.totalFrames + 4);
    expect(m1.windows.find((w) => w.id === act0.id)!.endFrame).toBe(act0.endFrame + 4);
    expect(m1.windows.find((w) => w.id === rec0.id)!.startFrame).toBe(rec0.startFrame + 4);
    expect(st().past).toHaveLength(1);
    st().undo();
    expect(move()).toEqual(m0);
    // Esc cancels mid-gesture without an undo step
    st().clearHistory();
    down(h, 0, 12, { altKey: true });
    moveTo(h, -3 * PPF, 12);
    expect(move().totalFrames).toBe(m0.totalFrames - 3);
    key({ key: 'Escape', code: 'Escape' });
    expect(move()).toEqual(m0);
    expect(st().past).toHaveLength(0);
  });

  it('quick phase buttons ripple ±1 (one undo step each)', () => {
    render(<TimelinePanel />);
    const m0 = move();
    const len = Number(screen.getByTestId('phase-startup-len').textContent);
    fireEvent.click(screen.getByTestId('phase-startup-inc'));
    expect(Number(screen.getByTestId('phase-startup-len').textContent)).toBe(len + 1);
    expect(move().totalFrames).toBe(m0.totalFrames + 1);
    fireEvent.click(screen.getByTestId('phase-recovery-dec'));
    expect(move().totalFrames).toBe(m0.totalFrames);
    expect(st().past).toHaveLength(2);
  });
});

describe('cue markers', () => {
  it('on_hit cues sit at the predicted contact + delay with their own shape; drag edits the delay', () => {
    const m = move();
    const hb = m.hitboxes[0];
    const cue = createFeedbackCue({ frame: 3, type: 'hit_flash', trigger: 'on_hit', delayFrames: 2 });
    const whiff = createFeedbackCue({ frame: 4, type: 'rumble', trigger: 'on_whiff' });
    st().updateMove(m.id, { feedbackCues: [cue, whiff] });
    st().clearHistory();
    render(<TimelinePanel />);
    const el = screen.getByTestId(`timeline-cue-${cue.id}`);
    expect(el).toHaveAttribute('data-frame', '3');
    expect(el).toHaveAttribute('data-draw-frame', String(hb.startFrame + 2));
    expect(el).toHaveAttribute('data-live', 'true');
    expect(el.querySelector('[data-shape]')).toHaveAttribute('data-shape', 'triangle');
    expect(screen.getByTestId(`timeline-cue-${whiff.id}`)).toHaveAttribute('data-live', 'false');
    down(el, 100, 21);
    moveTo(el, 100 + 3 * PPF, 21);
    up(el, 100 + 3 * PPF, 21);
    expect(move().feedbackCues![0]).toMatchObject({ frame: 3, delayFrames: 5 });
    expect(st().past).toHaveLength(1);
    // dragging left of the contact clamps the delay at 0
    down(el, 100, 22);
    moveTo(el, 100 - 20 * PPF, 22);
    up(el, 100 - 20 * PPF, 22);
    expect(move().feedbackCues![0].delayFrames).toBe(0);
  });

  it('placeCueMarkers: whiff vs contact, hitbox filter, no contact', () => {
    const m = move();
    const hb = m.hitboxes[0];
    const onHit = createFeedbackCue({ frame: 1, trigger: 'on_hit', hitboxId: hb.id });
    const onBlock = createFeedbackCue({ frame: 1, trigger: 'on_block' });
    const onWhiff = createFeedbackCue({ frame: 1, trigger: 'on_whiff', delayFrames: 3 });
    const mm = { ...m, feedbackCues: [onHit, onBlock, onWhiff] };
    const hitRun = placeCueMarkers(mm, [{ frame: 21, hitboxId: hb.id }]);
    expect(hitRun.map((x) => [x.drawFrame, x.live])).toEqual([
      [21, true],
      [21, false],
      [26 + 3, false],
    ]);
    const whiffRun = placeCueMarkers(mm, []);
    expect(whiffRun.map((x) => [x.anchor, x.live])).toEqual([
      [null, false],
      [null, false],
      [26, true],
    ]);
  });
});

describe('speed graph, markers, A/B ghost', () => {
  it('speed lane only with data and the toggle on; peak shown', () => {
    const m = move();
    registerTipSpeedProvider((mv) => Array.from({ length: mv.totalFrames }, (_, i) => (i === 22 ? 14 : i / 10)));
    render(<TimelinePanel />);
    expect(screen.queryByTestId('timeline-track-speed')).toBeNull();
    fireEvent.click(screen.getByTestId('btn-toggle-speed-graph'));
    expect(useLabStore.getState().showSpeedGraph).toBe(true);
    const lane = screen.getByTestId('timeline-track-speed');
    expect(lane).toHaveAttribute('data-peak-frame', '22');
    expect(speedGraphStats([1, 5, 3], { windows: [{ id: 'a', type: 'active', startFrame: 1, endFrame: 2 }] })).toEqual({ peak: 5, peakFrame: 1, activeMean: 4 });
    expect(m.id).toBeTruthy();
  });

  it('speed lane drawing: single-frame spikes softened, sqrt scale for bursty curves, true peak kept', () => {
    // ordinary curve: linear, no spikes, drawn ceiling = peak
    const plain = speedGraphScale([0, 2, 4, 6, 8, 6, 4]);
    expect(plain).toMatchObject({ scale: 'linear', spikes: [], displayMax: 8, gridlines: [] });
    expect(plain.norm(4)).toBeCloseTo(0.5);
    // one isolated spike is drawn at its higher neighbour, the rest keeps its height
    const spiky = speedGraphScale([3, 4, 5, 60, 5, 4, 3]);
    expect(spiky.spikes).toEqual([3]);
    expect(spiky.drawn[3]).toBe(5);
    expect(spiky.displayMax).toBe(5);
    // a 2-frame procedural burst (the gs_l1 shape: ~14 m/s with a 139 / 136 burst) -> sqrt scale
    const burst = speedGraphScale([10, 12, 14, 15, 43, 139, 136, 80, 56, 14, 12, 11, 10, 9]);
    expect(burst.spikes).toEqual([]);
    expect(burst.scale).toBe('sqrt');
    expect(burst.norm(14)).toBeGreaterThan(0.3);
    expect(burst.gridlines).toEqual(expect.arrayContaining([10, 50, 100]));
    // the lane exposes the drawing choices while data-peak stays the true value
    registerTipSpeedProvider(() => [10, 12, 14, 15, 43, 139, 136, 80, 56, 14, 12, 11, 10, 9]);
    useLabStore.getState().setDisplay({ showSpeedGraph: true });
    render(<TimelinePanel />);
    const lane = screen.getByTestId('timeline-track-speed');
    expect(lane).toHaveAttribute('data-peak', '139.00');
    expect(lane).toHaveAttribute('data-peak-frame', '5');
    expect(lane).toHaveAttribute('data-scale', 'sqrt');
    expect(lane.querySelectorAll('[data-gridline]').length).toBeGreaterThan(0);
  });

  it('read-only markers for charge / tracking / warp', () => {
    const m = move();
    st().setCharge(m.id, { holdFrame: 12 });
    st().setTargetingWarp(m.id, { startFrame: 5, endFrame: 15 });
    render(<TimelinePanel />);
    expect(screen.getByTestId('timeline-marker-charge')).toHaveAttribute('data-frame', '12');
    expect(screen.getByTestId('timeline-marker-tracking')).toBeInTheDocument();
    expect(screen.getByTestId('timeline-marker-warp')).toHaveAttribute('data-start', '5');
  });

  it('A/B ghost draws the snapshot windows as outlines when comparing the active move', () => {
    const m = move();
    const lab = useLabStore.getState();
    const snapId = lab.addSnapshot(m, st().project.activeWeaponId!, 'A');
    st().updateMove(m.id, { windows: m.windows.map((w) => (w.type === 'active' ? { ...w, startFrame: w.startFrame + 3 } : w)) });
    render(<TimelinePanel />);
    expect(document.querySelectorAll('[data-testid^="timeline-ghost-"]')).toHaveLength(0);
    act(() => useLabStore.getState().setCompare({ moveId: m.id, snapshotId: snapId }));
    const act0 = m.windows.find((w) => w.type === 'active')!;
    expect(screen.getByTestId(`timeline-ghost-${act0.id}`)).toHaveAttribute('data-start', String(act0.startFrame));
    act(() => useLabStore.getState().setDisplay({ showGhost: false }));
    expect(document.querySelectorAll('[data-testid^="timeline-ghost-"]')).toHaveLength(0);
  });
});

describe('transport feel controls', () => {
  it('hitstop toggle, preview fps, drop %, real time readout', () => {
    registerContactProvider((mv) => [{ frame: mv.hitboxes[0].startFrame, hitboxId: mv.hitboxes[0].id }]);
    render(<TimelinePanel />);
    const m = move();
    const rt = screen.getByTestId('playback-realtime');
    expect(rt.textContent).toBe(`${m.totalFrames}f + ${m.hitstopFrames}f stop = ${((m.totalFrames + m.hitstopFrames) / 60).toFixed(2)}s`);
    fireEvent.click(screen.getByTestId('btn-hitstop-playback'));
    expect(useLabStore.getState().hitstopPlayback).toBe(false);
    expect(screen.getByTestId('btn-hitstop-playback')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('playback-realtime').textContent).toBe(`${m.totalFrames}f = ${(m.totalFrames / 60).toFixed(2)}s`);
    fireEvent.click(screen.getByTestId('preview-fps-20'));
    expect(useLabStore.getState().previewFps).toBe(20);
    fireEvent.change(screen.getByTestId('preview-frame-drop'), { target: { value: '20' } });
    expect(useLabStore.getState().frameDropPct).toBe(20);
    expect(screen.getByTestId('playback-state')).toHaveAttribute('data-state', 'idle');
    expect(screen.getByTestId('rumble-indicator')).toHaveAttribute('data-active', 'false');
    // the anim speed factory default reaches the track too
    act(() => st().updateMove(m.id, { animSpeed: [createAnimSpeedSegment({ startFrame: 2, endFrame: 5 })] }));
    expect(screen.getByTestId('timeline-track-anim_speed').querySelectorAll('[data-tl-block]')).toHaveLength(1);
  });
});
