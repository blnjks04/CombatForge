import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { Object3D } from 'three';
import { createEmptyProject } from '../../lib/factories';
import { resetCombatStore, selectActiveMove, useCombatStore } from '../../store/useCombatStore';
import { useModelStore } from '../viewport3d/modelStore';
import { InspectorPanel } from './InspectorPanel';

const st = () => useCombatStore.getState();
const active = () => selectActiveMove(st())!;

describe('Inspector: root motion editor', () => {
  beforeEach(() => resetCombatStore(createEmptyProject('Test')));

  // The store coalesces same-key edits by WALL CLOCK (COALESCE_MS = 800). Under full-suite load a
  // GC / CPU stall between two fireEvents split the burst into two undo steps (seen once). Pin the
  // clock for the burst so the test checks the coalescing rule itself, not the machine's speed. This
  // is also the file's first (cold) render, hence the longer timeout.
  afterEach(() => vi.restoreAllMocks());

  it('adds a segment at the playhead, edits fields (one undo step per field burst) and shows the total', { timeout: 20_000 }, () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    render(<InspectorPanel />);
    expect(screen.getByTestId('rootmotion-editor')).toBeInTheDocument();
    act(() => st().setCurrentFrame(6));
    fireEvent.click(screen.getByTestId('btn-add-rootmotion'));
    const seg = active().rootMotion![0];
    expect(seg.startFrame).toBe(6);
    expect(st().selectedRootMotionId).toBe(seg.id);
    const item = screen.getByTestId(`rootmotion-item-${seg.id}`);
    expect(item).toHaveAttribute('aria-selected', 'true');

    const before = st().past.length;
    const fwd = screen.getByTestId(`rootmotion-forward-${seg.id}`);
    fireEvent.change(fwd, { target: { value: '1' } });
    fireEvent.change(fwd, { target: { value: '1.5' } });
    expect(active().rootMotion![0].forwardMeters).toBe(1.5);
    expect(st().past.length).toBe(before + 1);

    fireEvent.change(screen.getByTestId(`rootmotion-lateral-${seg.id}`), { target: { value: '-0.5' } });
    fireEvent.change(screen.getByTestId(`rootmotion-yaw-${seg.id}`), { target: { value: '0' } });
    fireEvent.change(screen.getByTestId(`rootmotion-easing-${seg.id}`), { target: { value: 'linear' } });
    fireEvent.change(screen.getByTestId(`rootmotion-end-${seg.id}`), { target: { value: '3' } });
    expect(active().rootMotion![0]).toMatchObject({ lateralMeters: -0.5, easing: 'linear', startFrame: 3, endFrame: 3 });

    expect(screen.getByTestId('rootmotion-total-forward')).toHaveTextContent('+1.50 m');
    expect(screen.getByTestId('rootmotion-total-right')).toHaveTextContent('−0.50 m');

    fireEvent.click(screen.getByTestId(`btn-delete-rootmotion-${seg.id}`));
    expect(active().rootMotion).toHaveLength(0);
    expect(screen.queryByTestId(`rootmotion-item-${seg.id}`)).toBeNull();
    expect(screen.getByTestId('rootmotion-total-forward')).toHaveTextContent('0.00 m');
  });

  it('timeline selection highlights the item and a click selects it', () => {
    const id1 = st().addRootMotionSegment(active().id, { startFrame: 0 })!;
    const id2 = st().addRootMotionSegment(active().id, { startFrame: 20 })!;
    render(<InspectorPanel />);
    act(() => st().selectRootMotion(id1));
    expect(screen.getByTestId(`rootmotion-item-${id1}`)).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId(`rootmotion-item-${id2}`)).toHaveAttribute('aria-selected', 'false');
    fireEvent.click(screen.getByTestId(`rootmotion-item-${id2}`));
    expect(st().selectedRootMotionId).toBe(id2);
  });
});

describe('Inspector: feedback cue editor', () => {
  beforeEach(() => resetCombatStore(createEmptyProject('Test')));

  it('adds a cue of the chosen type at the playhead and edits / clears its fields', () => {
    render(<InspectorPanel />);
    st().setCurrentFrame(12);
    fireEvent.change(screen.getByTestId('select-new-cue-type'), { target: { value: 'sfx_impact' } });
    fireEvent.click(screen.getByTestId('btn-add-cue'));
    const cue = active().feedbackCues![0];
    expect(cue).toMatchObject({ frame: 12, type: 'sfx_impact' });
    expect(st().selectedCueId).toBe(cue.id);
    const item = screen.getByTestId(`cue-item-${cue.id}`);
    expect(within(screen.getByTestId('cue-editor')).getByTestId(`cue-item-${cue.id}`)).toBe(item);

    fireEvent.change(screen.getByTestId(`cue-intensity-${cue.id}`), { target: { value: '1.2' } });
    fireEvent.change(screen.getByTestId(`cue-pitch-${cue.id}`), { target: { value: '1.5' } });
    fireEvent.change(screen.getByTestId(`cue-frame-${cue.id}`), { target: { value: '20' } });
    expect(active().feedbackCues![0]).toMatchObject({ intensity: 1.2, pitch: 1.5, frame: 20 });
    // SFX: duration is not applicable
    expect(screen.getByTestId(`cue-duration-${cue.id}`)).toBeDisabled();
    fireEvent.change(screen.getByTestId(`cue-pitch-${cue.id}`), { target: { value: '' } });
    expect('pitch' in active().feedbackCues![0]).toBe(false);

    // switch to camera shake: duration enabled, pitch disabled
    fireEvent.change(screen.getByTestId(`cue-type-${cue.id}`), { target: { value: 'camera_shake' } });
    expect(active().feedbackCues![0].type).toBe('camera_shake');
    expect(screen.getByTestId(`cue-pitch-${cue.id}`)).toBeDisabled();
    fireEvent.change(screen.getByTestId(`cue-duration-${cue.id}`), { target: { value: '18' } });
    expect(active().feedbackCues![0].durationFrames).toBe(18);
    fireEvent.change(screen.getByTestId(`cue-duration-${cue.id}`), { target: { value: '' } });
    expect('durationFrames' in active().feedbackCues![0]).toBe(false);

    fireEvent.click(screen.getByTestId(`btn-delete-cue-${cue.id}`));
    expect(active().feedbackCues).toHaveLength(0);
  });

  it('preview buttons work for every cue type without throwing (no Web Audio in jsdom)', () => {
    const m = active();
    const ids = (['sfx_swing', 'sfx_impact', 'camera_shake', 'vfx_spark'] as const).map(
      (type, i) => st().addFeedbackCue(m.id, { type, frame: i * 3 })!,
    );
    render(<InspectorPanel />);
    for (const id of ids) {
      expect(() => fireEvent.click(screen.getByTestId(`btn-preview-cue-${id}`))).not.toThrow();
      expect(screen.getByTestId(`cue-preview-flash-${id}`)).toBeInTheDocument();
    }
    // the preview button does not change the selection (stopPropagation)
    expect(st().selectedCueId).toBe(ids[3]);
    fireEvent.click(screen.getByTestId(`cue-item-${ids[0]}`));
    expect(st().selectedCueId).toBe(ids[0]);
    expect(screen.getByTestId(`cue-item-${ids[0]}`)).toHaveAttribute('aria-selected', 'true');
  });
});

describe('Inspector: hitbox attach bone', () => {
  beforeEach(() => resetCombatStore(createEmptyProject('Test')));
  afterEach(() => useModelStore.getState().clear());

  const loadModel = (bones: string[]) =>
    act(() =>
      useModelStore.getState().setModel({
        id: 'm1',
        fileName: 'hero.glb',
        scene: {} as Object3D,
        clips: [],
        bones: bones.map((name, depth) => ({ name, parent: null, depth, isBone: true })),
        fitScale: 1,
      }),
    );

  it('lists root + model bones and writes the selection', () => {
    render(<InspectorPanel />);
    const sel = screen.getByTestId('select-attach-bone') as HTMLSelectElement;
    expect(sel.value).toBe('root');
    expect(sel.options[0].value).toBe('root');
    loadModel(['pelvis', 'hand_r', 'weapon_socket']);
    expect([...sel.options].map((o) => o.value)).toEqual(['root', 'pelvis', 'hand_r', 'weapon_socket']);
    fireEvent.change(sel, { target: { value: 'hand_r' } });
    expect(active().hitboxes[0].attachBone).toBe('hand_r');
    fireEvent.change(sel, { target: { value: 'root' } });
    expect(active().hitboxes[0].attachBone).toBe('root');
  });

  it('keeps a bone that is not in the loaded model visible (미로드) so data is never lost', () => {
    const m = active();
    st().setHitboxAttachBone(m.id, m.hitboxes[0].id, 'Bip001_R_Hand');
    render(<InspectorPanel />);
    const sel = screen.getByTestId('select-attach-bone') as HTMLSelectElement;
    expect(sel.value).toBe('Bip001_R_Hand');
    expect(sel.selectedOptions[0].textContent).toBe('Bip001_R_Hand (미로드)');
    expect(active().hitboxes[0].attachBone).toBe('Bip001_R_Hand');
    loadModel(['Bip001_R_Hand']);
    expect(sel.selectedOptions[0].textContent).toBe('Bip001_R_Hand');
  });
});

describe('Inspector: UE5 montage path', () => {
  beforeEach(() => resetCombatStore(createEmptyProject('Test')));

  it('typing is one undo step, empty clears the override', () => {
    render(<InspectorPanel />);
    const input = screen.getByTestId('input-montage-path') as HTMLInputElement;
    expect(input.value).toBe('');
    expect(input.placeholder).toMatch(/자동/);
    fireEvent.focus(input);
    for (const v of ['/Game', '/Game/Combat', '/Game/Combat/AM_Test ']) fireEvent.change(input, { target: { value: v } });
    expect(active().ueMontagePath).toBe('/Game/Combat/AM_Test');
    expect(input.value).toBe('/Game/Combat/AM_Test '); // local text keeps the caret's trailing space while typing
    expect(st().past.length).toBe(1);
    fireEvent.blur(input);
    expect(input.value).toBe('/Game/Combat/AM_Test');

    act(() => st().undo());
    expect('ueMontagePath' in active()).toBe(false);
    expect(input.value).toBe('');
    act(() => st().redo());
    expect(input.value).toBe('/Game/Combat/AM_Test');
    // clearing the text removes the override
    fireEvent.change(input, { target: { value: '' } });
    expect('ueMontagePath' in active()).toBe(false);
  });
});
