import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { resetCombatStore, useCombatStore } from '../../store/useCombatStore';
import { resetLabStore, useLabStore } from '../../store/useLabStore';
import { ExportTab } from './ExportTab';
import { useExportUiStore } from './exportUiStore';

const rows = () => screen.getAllByTestId('validator-issue');

describe('ValidatorPanel (v3 codes, categories, navigation)', () => {
  beforeEach(() => {
    resetCombatStore();
    resetLabStore();
    useExportUiStore.setState({ severityFilter: { error: true, warning: true, info: true } });
  });

  it('shows v3 issues with a category, filters by category and navigates to the anim speed segment', () => {
    const s = useCombatStore.getState();
    const move = s.project.weapons[0].moves[1];
    act(() => {
      s.mutateMove(move.id, 'test', (m) => {
        m.animSpeed = [
          { id: 'as_a', startFrame: 0, endFrame: 10, rate: 0.5 },
          { id: 'as_b', startFrame: 6, endFrame: 12, rate: 2 },
        ];
      });
      s.updatePlayer({ guard: { stabilityPct: 150, chipDamagePct: 10, startupFrames: 4 } });
    });
    render(<ExportTab />);
    const overlap = rows().find((r) => r.dataset.code === 'ANIM_SPEED_OVERLAP')!;
    expect(overlap.dataset.category).toBe('frames');
    expect(overlap.dataset.moveId).toBe(move.id);
    const guard = rows().find((r) => r.dataset.code === 'GUARD_OUT_OF_RANGE')!;
    expect(guard.dataset.severity).toBe('error');

    // category filter
    fireEvent.click(screen.getByTestId('validator-category-data'));
    expect(rows().every((r) => r.dataset.category === 'data')).toBe(true);
    expect(rows().some((r) => r.dataset.code === 'GUARD_OUT_OF_RANGE')).toBe(true);
    fireEvent.click(screen.getByTestId('validator-category-all'));
    expect(rows().some((r) => r.dataset.code === 'ANIM_SPEED_OVERLAP')).toBe(true);

    fireEvent.click(rows().find((r) => r.dataset.code === 'ANIM_SPEED_OVERLAP')!);
    const st = useCombatStore.getState();
    expect(st.project.activeMoveId).toBe(move.id);
    expect(st.selectedAnimSpeedId).toBe('as_b');
    expect(st.activeTab).toBe('studio');
  });

  it('guard issues open the Duel Arena, feel options open the Lab', () => {
    const s = useCombatStore.getState();
    act(() => {
      s.updatePlayer({ guard: { stabilityPct: 150, chipDamagePct: 10, startupFrames: 4 } });
      s.setFeelOptions({ shakeScale: 5 });
    });
    render(<ExportTab />);
    fireEvent.click(rows().find((r) => r.dataset.code === 'GUARD_OUT_OF_RANGE')!);
    expect(useCombatStore.getState().activeTab).toBe('duel');
    fireEvent.click(rows().find((r) => r.dataset.code === 'FEEL_VALUE_OUT_OF_RANGE')!);
    expect(useLabStore.getState().labOpen).toBe(true);
    expect(useLabStore.getState().labSection).toBe('feel');
  });

  it('the sample project still shows the success state (no category bar)', () => {
    render(<ExportTab />);
    expect(screen.getByTestId('validator-success')).toBeInTheDocument();
    expect(screen.queryByTestId('validator-categories')).toBeNull();
  });
});
