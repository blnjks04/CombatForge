import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { useTimelineHotkeys } from '../features/timeline';
import { resetCombatStore, useCombatStore } from '../store/useCombatStore';
import { createDefaultProject } from '../data/presets/defaultPresets';

function Harness() {
  useTimelineHotkeys();
  return (
    <div>
      <select data-testid="sel" defaultValue="a">
        <option value="a">a</option>
        <option value="b">b</option>
      </select>
      <input data-testid="text" defaultValue="x" />
      <input data-testid="range" type="range" min={0} max={10} defaultValue={3} />
    </div>
  );
}

const st = () => useCombatStore.getState();
const dmg = () => st().project.weapons[0].moves[0].baseDamage;

describe('global hotkeys: Ctrl+Z / Ctrl+Y focus rules', () => {
  beforeEach(() => {
    resetCombatStore(createDefaultProject());
    st().updateMove('mv_gs_l1', { baseDamage: 1 });
  });

  it('undo works while a <select> or a slider has focus (no native text undo there)', () => {
    const { getByTestId } = render(<Harness />);
    for (const id of ['sel', 'range']) {
      const el = getByTestId(id);
      el.focus();
      fireEvent.keyDown(el, { key: 'z', code: 'KeyZ', ctrlKey: true });
      expect(dmg()).toBe(95);
      fireEvent.keyDown(el, { key: 'y', code: 'KeyY', ctrlKey: true });
      expect(dmg()).toBe(1);
    }
  });

  it('a focused text input keeps its native undo', () => {
    const { getByTestId } = render(<Harness />);
    const el = getByTestId('text');
    el.focus();
    fireEvent.keyDown(el, { key: 'z', code: 'KeyZ', ctrlKey: true });
    expect(dmg()).toBe(1);
  });

  it('frame stepping keys are ignored while a select has focus', () => {
    const { getByTestId } = render(<Harness />);
    const el = getByTestId('sel');
    el.focus();
    fireEvent.keyDown(el, { key: '.', code: 'Period' });
    expect(st().currentFrame).toBe(0);
    fireEvent.keyDown(document.body, { key: '.', code: 'Period' });
    expect(st().currentFrame).toBe(1);
  });
});
