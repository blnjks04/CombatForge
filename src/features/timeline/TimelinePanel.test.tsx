import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { resetCombatStore, selectActiveMove, useCombatStore } from '../../store/useCombatStore';
import { createEmptyProject } from '../../lib/factories';
import { TimelinePanel } from './TimelinePanel';
import { useTimelineHotkeys } from './useTimelineHotkeys';

const st = () => useCombatStore.getState();
const frameOf = () => Number(screen.getByTestId('frame-counter').getAttribute('data-frame'));

describe('TimelinePanel transport', () => {
  beforeEach(() => resetCombatStore());

  it('renders rows for every window type and the move windows', () => {
    render(<TimelinePanel />);
    const move = selectActiveMove(st())!;
    expect(screen.getByTestId('timeline-panel')).toBeInTheDocument();
    for (const t of ['startup', 'active', 'recovery', 'dodge_cancel', 'attack_cancel', 'hyper_armor', 'iframe']) {
      expect(screen.getByTestId(`timeline-track-${t}`)).toBeInTheDocument();
    }
    for (const w of move.windows) {
      expect(screen.getByTestId(`timeline-window-${w.id}`)).toBeInTheDocument();
      expect(screen.getByTestId(`timeline-window-${w.id}-handle-start`)).toBeInTheDocument();
      expect(screen.getByTestId(`timeline-window-${w.id}-handle-end`)).toBeInTheDocument();
    }
    for (const h of move.hitboxes) expect(screen.getByTestId(`timeline-hitbox-${h.id}`)).toBeInTheDocument();
    expect(screen.getByTestId('timeline-ruler')).toBeInTheDocument();
    expect(screen.getByTestId('timeline-playhead')).toBeInTheDocument();
  });

  it('next / prev / first / last update data-frame', () => {
    render(<TimelinePanel />);
    const last = selectActiveMove(st())!.totalFrames - 1;
    expect(frameOf()).toBe(0);
    fireEvent.click(screen.getByTestId('btn-next-frame'));
    fireEvent.click(screen.getByTestId('btn-next-frame'));
    expect(frameOf()).toBe(2);
    fireEvent.click(screen.getByTestId('btn-prev-frame'));
    expect(frameOf()).toBe(1);
    fireEvent.click(screen.getByTestId('btn-last-frame'));
    expect(frameOf()).toBe(last);
    fireEvent.click(screen.getByTestId('btn-first-frame'));
    expect(frameOf()).toBe(0);
    expect(screen.getByTestId('timeline-playhead').getAttribute('data-frame')).toBe('0');
  });

  it('play toggles aria-pressed and label; loop and speed buttons work', () => {
    render(<TimelinePanel />);
    const play = screen.getByTestId('btn-play');
    expect(play).toHaveAttribute('aria-pressed', 'false');
    expect(play).toHaveAttribute('aria-label', 'Play');
    fireEvent.click(play);
    expect(play).toHaveAttribute('aria-pressed', 'true');
    expect(play).toHaveAttribute('aria-label', 'Pause');
    fireEvent.click(play);
    expect(play).toHaveAttribute('aria-pressed', 'false');

    const loop = screen.getByTestId('btn-loop');
    const before = st().isLooping;
    fireEvent.click(loop);
    expect(st().isLooping).toBe(!before);
    expect(loop).toHaveAttribute('aria-pressed', String(!before));

    fireEvent.click(screen.getByTestId('speed-0.25'));
    expect(st().playbackSpeed).toBe(0.25);
    expect(screen.getByTestId('speed-0.25')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('speed-1'));
    expect(st().playbackSpeed).toBe(1);
  });

  it('clicking a block selects it and the strip edits its range (one coalesced undo step)', () => {
    render(<TimelinePanel />);
    const move = selectActiveMove(st())!;
    const win = move.windows[0];
    fireEvent.pointerDown(screen.getByTestId(`timeline-window-${win.id}`), { button: 0, pointerId: 1, clientX: 0 });
    fireEvent.pointerUp(screen.getByTestId(`timeline-window-${win.id}`), { button: 0, pointerId: 1, clientX: 0 });
    expect(st().selectedWindowId).toBe(win.id);
    expect(st().past.length).toBe(0); // a click without movement is not an undo step

    const end = screen.getByTestId('timeline-window-end') as HTMLInputElement;
    fireEvent.change(end, { target: { value: String(win.endFrame + 1) } });
    fireEvent.change(end, { target: { value: String(win.endFrame + 2) } });
    expect(selectActiveMove(st())!.windows[0].endFrame).toBe(win.endFrame + 2);
    expect(st().past.length).toBe(1);

    fireEvent.click(screen.getByTestId('btn-delete-window'));
    expect(selectActiveMove(st())!.windows.some((w) => w.id === win.id)).toBe(false);
    expect(st().selectedWindowId).toBeNull();
  });

  it('clicking an empty track adds a window of that type', () => {
    render(<TimelinePanel />);
    const move = selectActiveMove(st())!;
    const n = move.windows.filter((w) => w.type === 'iframe').length;
    const lane = screen.getByTestId('timeline-track-iframe');
    fireEvent.pointerDown(lane, { button: 0, pointerId: 3, clientX: 0 });
    fireEvent.pointerUp(lane, { button: 0, pointerId: 3, clientX: 0 });
    const after = selectActiveMove(st())!.windows.filter((w) => w.type === 'iframe');
    expect(after.length).toBe(n + 1);
    const added = after.find((w) => w.id === st().selectedWindowId)!;
    expect(added.startFrame).toBe(0);
    expect(added.endFrame).toBe(5);
    // a plain click (e.g. after an Escape-cancelled drag) must not add anything
    fireEvent.click(lane, { button: 0, clientX: 0 });
    expect(selectActiveMove(st())!.windows.filter((w) => w.type === 'iframe').length).toBe(n + 1);
  });

  it('shows an empty state when there is no active move', () => {
    const p = createEmptyProject();
    resetCombatStore({ ...p, activeMoveId: null, weapons: p.weapons.map((w) => ({ ...w, moves: [] })) });
    render(<TimelinePanel />);
    expect(screen.getByTestId('timeline-empty')).toBeInTheDocument();
    expect(screen.queryByTestId('btn-play')).toBeNull();
  });
});

describe('useTimelineHotkeys', () => {
  beforeEach(() => resetCombatStore());
  const key = (init: KeyboardEventInit) => act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })));

  it('steps frames with , and . (Shift = 10) and jumps Home / End', () => {
    renderHook(() => useTimelineHotkeys());
    const last = selectActiveMove(st())!.totalFrames - 1;
    key({ key: '.', code: 'Period' });
    expect(st().currentFrame).toBe(1);
    key({ key: '>', code: 'Period', shiftKey: true });
    expect(st().currentFrame).toBe(11);
    key({ key: ',', code: 'Comma' });
    expect(st().currentFrame).toBe(10);
    key({ key: 'End', code: 'End' });
    expect(st().currentFrame).toBe(last);
    key({ key: 'Home', code: 'Home' });
    expect(st().currentFrame).toBe(0);
  });

  it('Space toggles play and is prevented', () => {
    renderHook(() => useTimelineHotkeys());
    const ev = new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true });
    act(() => void window.dispatchEvent(ev));
    expect(ev.defaultPrevented).toBe(true);
    expect(st().isPlaying).toBe(true);
    key({ key: ' ', code: 'Space' });
    expect(st().isPlaying).toBe(false);
  });

  it('studio-only keys are ignored on other tabs; undo works everywhere', () => {
    renderHook(() => useTimelineHotkeys());
    const move = selectActiveMove(st())!;
    st().updateMove(move.id, { baseDamage: 777 });
    st().setActiveTab('export');
    key({ key: '.', code: 'Period' });
    expect(st().currentFrame).toBe(0);
    key({ key: 'z', code: 'KeyZ', ctrlKey: true });
    expect(selectActiveMove(st())!.baseDamage).toBe(move.baseDamage);
    key({ key: 'Z', code: 'KeyZ', ctrlKey: true, shiftKey: true });
    expect(selectActiveMove(st())!.baseDamage).toBe(777);
    key({ key: 'z', code: 'KeyZ', ctrlKey: true });
    key({ key: 'y', code: 'KeyY', ctrlKey: true });
    expect(selectActiveMove(st())!.baseDamage).toBe(777);
  });

  it('Delete removes the selected window, else the selected hitbox; Escape deselects', () => {
    renderHook(() => useTimelineHotkeys());
    const move = selectActiveMove(st())!;
    const win = move.windows[0];
    const hb = move.hitboxes[0];
    st().selectWindow(win.id);
    st().selectHitbox(hb.id);
    key({ key: 'Delete', code: 'Delete' });
    expect(selectActiveMove(st())!.windows.some((w) => w.id === win.id)).toBe(false);
    expect(selectActiveMove(st())!.hitboxes.some((h) => h.id === hb.id)).toBe(true);
    key({ key: 'Backspace', code: 'Backspace' });
    expect(selectActiveMove(st())!.hitboxes.some((h) => h.id === hb.id)).toBe(false);

    st().selectWindow(selectActiveMove(st())!.windows[0].id);
    key({ key: 'Escape', code: 'Escape' });
    expect(st().selectedWindowId).toBeNull();
  });

  it('ignores keys typed into inputs', () => {
    renderHook(() => useTimelineHotkeys());
    const input = document.createElement('input');
    document.body.appendChild(input);
    act(() => void input.dispatchEvent(new KeyboardEvent('keydown', { key: '.', code: 'Period', bubbles: true })));
    expect(st().currentFrame).toBe(0);
    input.remove();
  });
});

describe('TimelinePanel keyboard access', () => {
  beforeEach(() => resetCombatStore());

  it('window blocks are focusable, named buttons that Enter selects (Space does not reach the play hotkey)', () => {
    render(<TimelinePanel />);
    const w = selectActiveMove(st())!.windows[0];
    const block = screen.getByTestId(`timeline-window-${w.id}`);
    expect(block).toHaveAttribute('tabindex', '0');
    expect(block).toHaveAttribute('role', 'button');
    expect(block.getAttribute('aria-label')).toMatch(/F\d+–F\d+/);
    expect(block).toHaveAttribute('aria-pressed', 'false');
    fireEvent.keyDown(block, { key: 'Enter' });
    expect(st().selectedWindowId).toBe(w.id);
    expect(screen.getByTestId(`timeline-window-${w.id}`)).toHaveAttribute('aria-pressed', 'true');
    const space = fireEvent.keyDown(screen.getByTestId(`timeline-window-${w.id}`), { key: ' ' });
    expect(space).toBe(false);
  });
});
