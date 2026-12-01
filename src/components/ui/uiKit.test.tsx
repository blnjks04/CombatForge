import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { useState } from 'react';
import { resetCombatStore, useCombatStore } from '../../store/useCombatStore';
import { createEmptyProject } from '../../lib/factories';
import { DEFAULT_PRESET_ID } from '../../data/presets/defaultPresets';
import { notify, useToastStore } from '../../lib/notify';
import { ErrorBoundary } from './ErrorBoundary';
import { plural } from './format';
import { ShortcutHelp } from './ShortcutHelp';
import { Splitter } from './Splitter';
import { Toaster } from './Toaster';
import { useHelpHotkey, useHelpStore } from './useHelpHotkey';

let shouldThrow = true;
function Bomb() {
  if (shouldThrow) throw new Error('kaboom');
  return <div data-testid="bomb-ok">ok</div>;
}

describe('ErrorBoundary', () => {
  beforeEach(() => {
    resetCombatStore();
    shouldThrow = true;
  });

  it('contains a crash, retries, and can reset the project to the sample', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <div>
        <ErrorBoundary name="Timeline" id="timeline">
          <Bomb />
        </ErrorBoundary>
        <div data-testid="sibling">still here</div>
      </div>,
    );
    expect(screen.getByTestId('error-boundary-timeline')).toHaveTextContent('kaboom');
    expect(screen.getByTestId('sibling')).toBeInTheDocument();
    expect(err).toHaveBeenCalled();

    shouldThrow = false;
    fireEvent.click(screen.getByTestId('btn-error-retry'));
    expect(screen.getByTestId('bomb-ok')).toBeInTheDocument();
    err.mockRestore();
  });

  it('"Reset project to sample" loads the default preset', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    act(() => useCombatStore.getState().loadProject(createEmptyProject(), 'empty'));
    render(
      <ErrorBoundary name="Inspector" id="inspector">
        <Bomb />
      </ErrorBoundary>,
    );
    shouldThrow = false;
    fireEvent.click(screen.getByTestId('btn-error-reset'));
    expect(useCombatStore.getState().project.weapons.map((w) => w.id)).toContain('wpn_greatsword');
    expect(DEFAULT_PRESET_ID).toBe('soulslike_sample');
    expect(screen.getByTestId('bomb-ok')).toBeInTheDocument();
    err.mockRestore();
  });

  it('retries by itself when the project changes (e.g. an undo removed the bad data)', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(
      <ErrorBoundary name="Timeline" id="timeline">
        <Bomb />
      </ErrorBoundary>,
    );
    expect(screen.getByTestId('error-boundary-timeline')).toBeInTheDocument();
    // still broken: a project change re-mounts, crashes again and shows the fallback again (no loop)
    act(() => useCombatStore.getState().renameProject('still broken'));
    expect(screen.getByTestId('error-boundary-timeline')).toBeInTheDocument();
    expect(screen.getByTestId('btn-error-retry')).toBeInTheDocument();
    // fixed by the next change: no click needed
    shouldThrow = false;
    act(() => useCombatStore.getState().undo());
    expect(screen.getByTestId('bomb-ok')).toBeInTheDocument();
    expect(screen.queryByTestId('error-boundary-timeline')).toBeNull();
    // healthy boundary: further changes do not re-mount the subtree
    const ok = screen.getByTestId('bomb-ok');
    act(() => useCombatStore.getState().renameProject('renamed'));
    expect(screen.getByTestId('bomb-ok')).toBe(ok);
    err.mockRestore();
  });
});

describe('plural', () => {
  it('uses the singular only for exactly one', () => {
    expect(plural(1, 'move')).toBe('1 move');
    expect(plural(0, 'move')).toBe('0 moves');
    expect(plural(7, 'move')).toBe('7 moves');
    expect(plural(1, 'entry', 'entries')).toBe('1 entry');
    expect(plural(3, 'entry', 'entries')).toBe('3 entries');
  });
});

function SplitterHarness() {
  const [v, setV] = useState(300);
  return (
    <>
      <Splitter orientation="vertical" label="Left" testId="splitter-x" value={v} min={200} max={400} onChange={setV} onReset={() => setV(264)} />
      <output data-testid="val">{v}</output>
    </>
  );
}

describe('Splitter', () => {
  it('is an accessible separator that responds to arrow keys, Enter and double-click', () => {
    render(<SplitterHarness />);
    const s = screen.getByTestId('splitter-x');
    expect(s).toHaveAttribute('role', 'separator');
    expect(s).toHaveAttribute('aria-orientation', 'vertical');
    fireEvent.keyDown(s, { key: 'ArrowRight' });
    expect(screen.getByTestId('val')).toHaveTextContent('316');
    fireEvent.keyDown(s, { key: 'ArrowLeft', shiftKey: true });
    expect(screen.getByTestId('val')).toHaveTextContent('252');
    for (let i = 0; i < 20; i++) fireEvent.keyDown(s, { key: 'ArrowLeft', shiftKey: true });
    expect(screen.getByTestId('val')).toHaveTextContent('200'); // clamped
    fireEvent.keyDown(s, { key: 'Enter' });
    expect(screen.getByTestId('val')).toHaveTextContent('264');
    fireEvent.keyDown(s, { key: 'ArrowRight' });
    fireEvent.doubleClick(s);
    expect(screen.getByTestId('val')).toHaveTextContent('264');
  });
});

describe('Shortcut help', () => {
  beforeEach(() => act(() => useHelpStore.getState().setOpen(false)));

  it('opens with "?", closes with Escape, ignores "?" typed in inputs', () => {
    renderHook(() => useHelpHotkey());
    render(
      <>
        <input data-testid="field" />
        <ShortcutHelp />
      </>,
    );
    fireEvent.keyDown(screen.getByTestId('field'), { key: '?', code: 'Slash', shiftKey: true });
    expect(screen.queryByTestId('shortcut-help')).toBeNull();

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '?', code: 'Slash', shiftKey: true }));
    });
    const dialog = screen.getByTestId('shortcut-help');
    expect(dialog).toHaveAttribute('role', 'dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    for (const g of ['Global', 'Timeline', 'Combo Graph', 'Viewport', 'Duel Arena']) expect(dialog).toHaveTextContent(g);
    // Phase 3-2 additions: gizmo keys, GLB drop, feel tracks, duel controls
    for (const t of ['기즈모: 이동', '.glb / .gltf', 'Feedback Cues', '약공격', '패리']) expect(dialog).toHaveTextContent(t);

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(screen.queryByTestId('shortcut-help')).toBeNull();
  });

  it('blocks app hotkeys while open', () => {
    const spy = vi.fn();
    window.addEventListener('keydown', spy);
    act(() => useHelpStore.getState().setOpen(true));
    render(<ShortcutHelp />);
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '.', code: 'Period' }));
    });
    expect(spy).not.toHaveBeenCalled();
    window.removeEventListener('keydown', spy);
  });
});

describe('Toaster', () => {
  beforeEach(() => act(() => useToastStore.setState({ toasts: [] })));

  it('renders toasts by kind with a dismiss button', () => {
    render(<Toaster />);
    act(() => {
      notify('success', 'Saved', 'file.json');
      notify('error', 'Broken');
    });
    expect(screen.getByTestId('toast-success')).toHaveTextContent('Saved');
    expect(screen.getByTestId('toast-error')).toHaveAttribute('role', 'alert');
    fireEvent.click(screen.getAllByLabelText('Dismiss')[0]);
    expect(screen.queryByTestId('toast-success')).toBeNull();
  });
});
