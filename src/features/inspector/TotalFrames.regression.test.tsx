import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { createDefaultProject } from '../../data/presets/defaultPresets';
import { resetCombatStore, selectActiveMove, useCombatStore } from '../../store/useCombatStore';
import type { MoveData } from '../../types/combat';
import { InspectorPanel } from './InspectorPanel';
import { __resetSectionMemory } from './ui';

const st = () => useCombatStore.getState();
const active = () => selectActiveMove(st())!;
const ranges = (m: MoveData) => ({
  windows: m.windows.map((w) => [w.id, w.type, w.startFrame, w.endFrame]),
  hitboxes: m.hitboxes.map((h) => [h.id, h.startFrame, h.endFrame]),
});

/** User-testing bug: typing 80 over 62 committed the intermediate 8 and deleted every window after frame 7. */
describe('Total frames: no data loss (Greatsword Light 1)', () => {
  let original: MoveData;
  beforeEach(() => {
    __resetSectionMemory();
    resetCombatStore(createDefaultProject());
    original = active();
    expect(original.id).toBe('mv_gs_l1');
    expect(original.totalFrames).toBe(62);
    expect(original.windows).toHaveLength(5);
  });

  // first (cold) full-inspector render of the file: under full-suite load it can take seconds
  it('typing 62 → "8" → "80" keeps all five windows and the hitbox range; one undo step restores 62', { timeout: 20_000 }, () => {
    render(<InspectorPanel />);
    const input = screen.getByTestId('input-total-frames') as HTMLInputElement;
    const pastBefore = st().past.length;
    act(() => input.focus());
    fireEvent.change(input, { target: { value: '8' } });
    // intermediate preview is computed from the snapshot (the move really is 8 frames for a moment)
    expect(active().totalFrames).toBe(8);
    fireEvent.change(input, { target: { value: '80' } });
    act(() => input.blur());

    const m = active();
    expect(m.totalFrames).toBe(80);
    expect(m.windows).toHaveLength(5);
    // every window keeps its range, except those that ended on the old last frame (61) follow the new end
    for (const w of original.windows) {
      const now = m.windows.find((x) => x.id === w.id)!;
      expect(now).toBeDefined();
      expect(now.startFrame).toBe(w.startFrame);
      expect(now.endFrame).toBe(w.endFrame === 61 ? 79 : w.endFrame);
    }
    expect(m.hitboxes.map((h) => [h.startFrame, h.endFrame])).toEqual(original.hitboxes.map((h) => [h.startFrame, h.endFrame]));
    expect(st().past.length).toBe(pastBefore + 1);

    act(() => st().undo());
    expect(active().totalFrames).toBe(62);
    expect(ranges(active())).toEqual(ranges(original));
    expect(input.value).toBe('62');
  });

  it('slider drag 62 → 12 → 62 keeps everything (no undo step for a no-op round trip)', () => {
    render(<InspectorPanel />);
    const slider = screen.getByTestId('input-total-frames-slider') as HTMLInputElement;
    const pastBefore = st().past.length;
    fireEvent.pointerDown(slider);
    fireEvent.change(slider, { target: { value: '12' } });
    expect(active().totalFrames).toBe(12);
    expect(active().windows.length).toBeLessThan(5); // the preview at 12 really is short
    fireEvent.change(slider, { target: { value: '62' } });
    fireEvent.pointerUp(slider);

    expect(active().totalFrames).toBe(62);
    expect(ranges(active())).toEqual(ranges(original));
    expect(st().past.length).toBe(pastBefore);
  });

  it('slider drag 62 → 12 → 70 is ONE undo step that restores the original', () => {
    render(<InspectorPanel />);
    const slider = screen.getByTestId('input-total-frames-slider') as HTMLInputElement;
    const pastBefore = st().past.length;
    fireEvent.pointerDown(slider);
    for (const v of ['40', '12', '5', '30', '70']) fireEvent.change(slider, { target: { value: v } });
    fireEvent.pointerUp(slider);
    expect(active().totalFrames).toBe(70);
    expect(active().windows).toHaveLength(5);
    expect(st().past.length).toBe(pastBefore + 1);
    act(() => st().undo());
    expect(ranges(active())).toEqual(ranges(original));
    expect(active().totalFrames).toBe(62);
  });

  it('Esc while typing restores the original move exactly (no undo step)', () => {
    render(<InspectorPanel />);
    const input = screen.getByTestId('input-total-frames') as HTMLInputElement;
    const pastBefore = st().past.length;
    act(() => input.focus());
    fireEvent.change(input, { target: { value: '8' } });
    expect(active().totalFrames).toBe(8);
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(active()).toEqual(original);
    expect(st().past.length).toBe(pastBefore);
    expect(input.value).toBe('62');
  });

  it('Enter commits the typed value', () => {
    render(<InspectorPanel />);
    const input = screen.getByTestId('input-total-frames') as HTMLInputElement;
    act(() => input.focus());
    fireEvent.change(input, { target: { value: '9' } });
    fireEvent.change(input, { target: { value: '90' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(document.activeElement).not.toBe(input);
    expect(active().totalFrames).toBe(90);
    expect(active().windows).toHaveLength(5);
  });
});

describe('Range fields: an intermediate keystroke never drags the other edge', () => {
  beforeEach(() => {
    __resetSectionMemory();
    resetCombatStore(createDefaultProject());
  });

  it('typing "25" into an end frame whose start is 20 keeps the start (was: "2" collapsed it to 2–2)', () => {
    render(<InspectorPanel />);
    const m = active();
    const win = m.windows.find((w) => w.startFrame === 20)!;
    expect(win).toBeDefined();
    const end = screen.getByTestId(`window-end-${win.id}`) as HTMLInputElement;
    const pastBefore = st().past.length;
    act(() => end.focus());
    fireEvent.change(end, { target: { value: '2' } });
    fireEvent.change(end, { target: { value: '25' } });
    act(() => end.blur());
    expect(active().windows.find((w) => w.id === win.id)).toMatchObject({ startFrame: 20, endFrame: 25 });
    expect(st().past.length).toBe(pastBefore + (win.endFrame === 25 ? 0 : 1));
  });

  it('same for the hitbox range, and Esc restores it', () => {
    render(<InspectorPanel />);
    const hb = active().hitboxes[0];
    const end = screen.getByTestId('input-hitbox-end') as HTMLInputElement;
    act(() => end.focus());
    fireEvent.change(end, { target: { value: '3' } });
    fireEvent.change(end, { target: { value: '30' } });
    expect(active().hitboxes[0]).toMatchObject({ startFrame: hb.startFrame, endFrame: 30 });
    fireEvent.keyDown(end, { key: 'Escape' });
    expect(active().hitboxes[0]).toMatchObject({ startFrame: hb.startFrame, endFrame: hb.endFrame });
  });
});
