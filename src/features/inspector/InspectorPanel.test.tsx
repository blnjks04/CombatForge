import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { createEmptyProject } from '../../lib/factories';
import { resetCombatStore, selectActiveMove, useCombatStore } from '../../store/useCombatStore';
import { InspectorPanel } from './InspectorPanel';

const st = () => useCombatStore.getState();
const active = () => selectActiveMove(st())!;

describe('InspectorPanel', () => {
  beforeEach(() => resetCombatStore(createEmptyProject('Test')));

  it('renders the active move with summary badges', () => {
    render(<InspectorPanel />);
    expect(screen.getByTestId('inspector-panel')).toBeInTheDocument();
    expect(screen.getByTestId('input-move-name')).toHaveValue(active().name);
    expect(screen.getByTestId('badge-total-time')).toHaveTextContent('40f');
    expect(screen.getByTestId('badge-total-time')).toHaveTextContent('0.67s');
    expect(screen.getByTestId('badge-active-duration')).toHaveTextContent('6f');
    expect(screen.getByTestId('badge-active-duration')).toHaveTextContent('100ms');
    expect(screen.getByTestId('badge-cancel-frame')).toHaveTextContent('ATK f28 · DODGE f30');
    // 15 stamina over 40f (0.667 s) = 22.5 / s
    expect(screen.getByTestId('badge-stamina-per-sec')).toHaveTextContent('22.5');
  });

  it('editing base damage updates the store and coalesces into one undo step', () => {
    render(<InspectorPanel />);
    const input = screen.getByTestId('input-base-damage');
    fireEvent.change(input, { target: { value: '55' } });
    fireEvent.change(input, { target: { value: '77' } });
    expect(active().baseDamage).toBe(77);
    expect(st().past.length).toBe(1);
    st().undo();
    expect(active().baseDamage).toBe(40);
  });

  it('renames the move and changes the motion type', () => {
    render(<InspectorPanel />);
    fireEvent.change(screen.getByTestId('input-move-name'), { target: { value: 'Rising Slash' } });
    fireEvent.change(screen.getByTestId('select-motion-type'), { target: { value: 'thrust' } });
    expect(active().name).toBe('Rising Slash');
    expect(active().motionType).toBe('thrust');
  });

  it('add / select / delete hitboxes', () => {
    render(<InspectorPanel />);
    const before = active().hitboxes.length;
    fireEvent.click(screen.getByTestId('btn-add-hitbox'));
    expect(active().hitboxes.length).toBe(before + 1);
    const added = active().hitboxes[before];
    expect(st().selectedHitboxId).toBe(added.id);
    expect(screen.getByTestId(`hitbox-item-${added.id}`)).toBeInTheDocument();

    fireEvent.change(screen.getByTestId('select-hitbox-shape'), { target: { value: 'sphere' } });
    expect(active().hitboxes[before].shape).toBe('sphere');

    fireEvent.change(screen.getByTestId('input-hitbox-pos-x'), { target: { value: '1.5' } });
    expect(active().hitboxes[before].position[0]).toBe(1.5);

    const first = active().hitboxes[0];
    fireEvent.click(screen.getByTestId(`hitbox-item-${first.id}`));
    expect(st().selectedHitboxId).toBe(first.id);

    fireEvent.click(screen.getByTestId(`btn-delete-hitbox-${added.id}`));
    expect(active().hitboxes.some((h) => h.id === added.id)).toBe(false);
    expect(screen.queryByTestId(`hitbox-item-${added.id}`)).not.toBeInTheDocument();
  });

  it('shrinking total frames clamps windows/hitboxes in a single undo step', () => {
    render(<InspectorPanel />);
    fireEvent.change(screen.getByTestId('input-total-frames'), { target: { value: '20' } });
    const m = active();
    expect(m.totalFrames).toBe(20);
    for (const r of [...m.windows, ...m.hitboxes]) expect(r.endFrame).toBeLessThanOrEqual(19);
    expect(m.windows.some((w) => w.type === 'dodge_cancel')).toBe(false);
    expect(st().past.length).toBe(1);
    st().undo();
    expect(active().totalFrames).toBe(40);
    expect(active().windows.some((w) => w.type === 'dodge_cancel')).toBe(true);
  });

  it('adds a frame window at the playhead and edits its range', () => {
    render(<InspectorPanel />);
    st().setCurrentFrame(5);
    fireEvent.change(screen.getByTestId('select-new-window-type'), { target: { value: 'iframe' } });
    fireEvent.click(screen.getByTestId('btn-add-window'));
    const win = active().windows.find((w) => w.type === 'iframe')!;
    expect(win).toMatchObject({ startFrame: 5, endFrame: 12 });
    expect(st().selectedWindowId).toBe(win.id);
    fireEvent.change(screen.getByTestId(`window-end-${win.id}`), { target: { value: '3' } });
    expect(active().windows.find((w) => w.id === win.id)).toMatchObject({ startFrame: 3, endFrame: 3 });
  });

  it('adds and removes an outgoing combo link', () => {
    const weaponId = st().project.weapons[0].id;
    const sourceId = active().id;
    const targetId = st().addMove(weaponId, { name: 'Follow Up' })!;
    st().selectMove(sourceId);
    render(<InspectorPanel />);
    const links = screen.getByTestId('inspector-links');
    fireEvent.change(within(links).getByTestId('select-new-link-target'), { target: { value: targetId } });
    fireEvent.click(within(links).getByTestId('btn-add-link'));
    const link = active().nextCombos[0];
    expect(link).toMatchObject({ targetMoveId: targetId, input: 'light' });
    fireEvent.change(screen.getByTestId(`input-link-cancel-${link.id}`), { target: { value: '24' } });
    expect(active().nextCombos[0].cancelFrame).toBe(24);
    fireEvent.change(screen.getByTestId(`input-link-cancel-${link.id}`), { target: { value: '' } });
    expect('cancelFrame' in active().nextCombos[0]).toBe(false);
    fireEvent.click(screen.getByTestId(`btn-delete-link-${link.id}`));
    expect(active().nextCombos).toHaveLength(0);
  });

  it('shows an empty state with a working Add move button', () => {
    const p = createEmptyProject('Empty');
    p.weapons[0].moves = [];
    p.activeMoveId = null;
    resetCombatStore(p);
    render(<InspectorPanel />);
    expect(screen.getByTestId('inspector-empty')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('btn-inspector-add-move'));
    expect(st().project.weapons[0].moves).toHaveLength(1);
    expect(screen.getByTestId('input-move-name')).toBeInTheDocument();
  });
});
