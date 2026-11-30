import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createDefaultProject } from '../../data/presets/defaultPresets';
import { useHelpStore } from '../../components/ui/useHelpHotkey';
import { resetCombatStore, selectActiveMove, useCombatStore } from '../../store/useCombatStore';
import { ViewportToolbar } from './ViewportToolbar';
import { unloadModel } from './modelLoader';
import { useModelStore } from './modelStore';
import { buildSampleGlb } from './sampleRig';
import { useGizmoHotkeys } from './useGizmoHotkeys';
import { gizmoDrag, useViewportUi } from './viewStore';

const tid = (id: string) => screen.getByTestId(id);
const gizmoMode = () => useViewportUi.getState().gizmoMode;

beforeEach(() => {
  unloadModel();
  resetCombatStore(createDefaultProject());
  useViewportUi.setState({ gizmoMode: 'translate', gizmoSpace: 'world' });
  useHelpStore.setState({ open: false });
  gizmoDrag.active = false;
  gizmoDrag.cancel = null;
});

describe('ViewportToolbar: gizmo controls', () => {
  it('mode buttons are exclusive toggles with aria-pressed; space is fixed for scale/off', () => {
    render(<ViewportToolbar />);
    expect(tid('gizmo-mode-translate')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(tid('gizmo-mode-rotate'));
    expect(gizmoMode()).toBe('rotate');
    expect(tid('gizmo-mode-rotate')).toHaveAttribute('aria-pressed', 'true');
    expect(tid('gizmo-mode-translate')).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(tid('gizmo-space'));
    expect(tid('gizmo-space')).toHaveAttribute('data-space', 'local');
    fireEvent.click(tid('gizmo-mode-scale'));
    expect(tid('gizmo-space')).toBeDisabled();
    fireEvent.click(tid('gizmo-mode-off'));
    expect(gizmoMode()).toBe('off');
    expect(tid('gizmo-mode-off')).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('ViewportToolbar: rig controls', () => {
  it('starts procedural: rig toggle disabled, no clip controls, idle status', () => {
    render(<ViewportToolbar />);
    expect(tid('viewport-rig-mode')).toHaveAttribute('data-mode', 'procedural');
    expect(tid('viewport-rig-mode')).toBeDisabled();
    expect(tid('viewport-model-status')).toHaveAttribute('data-status', 'idle');
    expect(screen.queryByTestId('viewport-clip-select')).toBeNull();
    expect(tid('viewport-model-input')).toHaveAttribute('accept', '.glb,.gltf');
  });

  it('import button opens the hidden file input', () => {
    render(<ViewportToolbar />);
    const input = tid('viewport-model-input') as HTMLInputElement;
    const click = vi.spyOn(input, 'click').mockImplementation(() => {});
    fireEvent.click(tid('viewport-model-import'));
    expect(click).toHaveBeenCalled();
  });

  it('sample rig -> clips, bind pose, fit move (1 undo step), mode toggle, unload', async () => {
    render(<ViewportToolbar />);
    fireEvent.click(tid('btn-load-sample-rig'));
    await waitFor(() => expect(tid('viewport-model-status')).toHaveAttribute('data-status', 'ready'));
    expect(tid('viewport-model-status')).toHaveTextContent('5 bones');
    expect(tid('viewport-rig-mode')).toHaveAttribute('data-mode', 'custom');
    expect(tid('viewport-rig-mode')).toBeEnabled();

    const select = tid('viewport-clip-select') as HTMLSelectElement;
    expect([...select.options].map((o) => o.value)).toEqual(['', 'Slash', 'Idle']);
    expect(select.value).toBe('Slash');
    fireEvent.change(select, { target: { value: '' } });
    expect(useModelStore.getState().activeClipName).toBeNull();
    expect(tid('btn-fit-move-to-clip')).toBeDisabled();
    fireEvent.change(select, { target: { value: 'Slash' } });

    const before = selectActiveMove(useCombatStore.getState())!.totalFrames;
    const past = useCombatStore.getState().past.length;
    fireEvent.click(tid('btn-fit-move-to-clip'));
    expect(selectActiveMove(useCombatStore.getState())!.totalFrames).toBe(60);
    expect(useCombatStore.getState().past.length).toBe(past + 1);
    expect(tid('btn-fit-move-to-clip')).toBeDisabled(); // already fitted
    act(() => useCombatStore.getState().undo());
    expect(selectActiveMove(useCombatStore.getState())!.totalFrames).toBe(before);

    fireEvent.click(tid('viewport-rig-mode'));
    expect(tid('viewport-rig-mode')).toHaveAttribute('data-mode', 'procedural');
    expect(tid('viewport-model-status')).toHaveTextContent('(hidden)');
    fireEvent.click(tid('viewport-rig-mode'));
    expect(tid('viewport-rig-mode')).toHaveAttribute('data-mode', 'custom');

    fireEvent.click(tid('btn-unload-model'));
    expect(tid('viewport-rig-mode')).toHaveAttribute('data-mode', 'procedural');
    expect(screen.queryByTestId('viewport-clip-select')).toBeNull();
    expect(useModelStore.getState().model).toBeNull();
  });

  it('uploading through the file input imports the model; errors show in the status', async () => {
    render(<ViewportToolbar />);
    const input = tid('viewport-model-input');
    fireEvent.change(input, { target: { files: [new File([buildSampleGlb()], 'hero.glb')] } });
    await waitFor(() => expect(tid('viewport-model-status')).toHaveAttribute('data-status', 'ready'));
    expect(tid('viewport-model-status')).toHaveTextContent('hero.glb');
    fireEvent.change(input, { target: { files: [new File(['{"asset":{"version":"2.0"},"buffers":[{"uri":"a.bin"}]}'], 'ext.gltf')] } });
    await waitFor(() => expect(tid('viewport-model-status')).toHaveAttribute('data-status', 'error'));
    expect(tid('viewport-model-status')).toHaveTextContent('a.bin');
  });
});

function HotkeyHarness() {
  useGizmoHotkeys();
  return <input data-testid="text" defaultValue="" />;
}

describe('useGizmoHotkeys', () => {
  it('W / E / R switch the mode (also by physical key with a Korean IME)', () => {
    render(<HotkeyHarness />);
    fireEvent.keyDown(window, { key: 'e', code: 'KeyE' });
    expect(gizmoMode()).toBe('rotate');
    fireEvent.keyDown(window, { key: 'ㄱ', code: 'KeyR' });
    expect(gizmoMode()).toBe('scale');
    fireEvent.keyDown(window, { key: 'W', code: 'KeyW', shiftKey: true });
    expect(gizmoMode()).toBe('translate');
  });

  it('is ignored while typing, with modifiers, outside the studio, with the help open or mid-drag', () => {
    const { getByTestId } = render(<HotkeyHarness />);
    fireEvent.keyDown(getByTestId('text'), { key: 'e', code: 'KeyE' });
    fireEvent.keyDown(window, { key: 'e', code: 'KeyE', ctrlKey: true });
    fireEvent.keyDown(window, { key: 'e', code: 'KeyE', altKey: true });
    act(() => useHelpStore.setState({ open: true }));
    fireEvent.keyDown(window, { key: 'e', code: 'KeyE' });
    act(() => useHelpStore.setState({ open: false }));
    gizmoDrag.active = true;
    fireEvent.keyDown(window, { key: 'e', code: 'KeyE' });
    gizmoDrag.active = false;
    act(() => useCombatStore.getState().setActiveTab('duel'));
    fireEvent.keyDown(window, { key: 'r', code: 'KeyR' });
    expect(gizmoMode()).toBe('translate');
  });

  it('Escape cancels an active drag', () => {
    render(<HotkeyHarness />);
    const cancel = vi.fn();
    fireEvent.keyDown(window, { key: 'Escape', code: 'Escape' });
    gizmoDrag.active = true;
    gizmoDrag.cancel = cancel;
    fireEvent.keyDown(window, { key: 'Escape', code: 'Escape' });
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});

describe('ViewportToolbar: feel toggles (Phase 3-2)', () => {
  it('root motion and camera shake toggles flip the view store and aria-pressed', () => {
    useViewportUi.setState({ showRootMotion: true, cameraShake: true });
    render(<ViewportToolbar />);
    for (const [id, key] of [
      ['btn-toggle-rootmotion', 'showRootMotion'],
      ['btn-toggle-shake', 'cameraShake'],
    ] as const) {
      expect(tid(id)).toHaveAttribute('aria-pressed', 'true');
      fireEvent.click(tid(id));
      expect(useViewportUi.getState()[key]).toBe(false);
      expect(tid(id)).toHaveAttribute('aria-pressed', 'false');
      fireEvent.click(tid(id));
      expect(useViewportUi.getState()[key]).toBe(true);
    }
  });
});
