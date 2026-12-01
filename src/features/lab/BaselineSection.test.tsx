import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { evaluateMove, evaluateRoute } from '../../lib/baseline';
import { resetCombatStore, useCombatStore } from '../../store/useCombatStore';
import { resetLabStore, useLabStore } from '../../store/useLabStore';
import { BaselineSection } from './BaselineSection';
import { LabDrawer } from './LabDrawer';
import { resetLabUi } from './useLabUi';

const S = () => useCombatStore.getState();

beforeEach(() => {
  resetCombatStore();
  resetLabStore();
  resetLabUi();
});

function showcase(moveId = 'mv_fs_l1') {
  act(() => {
    S().loadPreset('feel_showcase');
    S().selectMove(moveId);
  });
}

describe('Lab Baseline section', () => {
  it('shows the same evaluation the tool returns for the active move and route', () => {
    showcase('mv_fs_l1');
    render(<BaselineSection />);
    const lib = evaluateMove(S().project, 'mv_fs_l1');
    expect(screen.getByTestId('lab-baseline-verdict')).toHaveAttribute('data-verdict', 'pass');
    const rows = within(screen.getByTestId('lab-baseline-table')).getAllByTestId('lab-baseline-row');
    expect(rows.map((r) => r.getAttribute('data-metric'))).toEqual(lib.metrics.map((m) => m.metric));
    expect(rows.map((r) => r.getAttribute('data-status'))).toEqual(lib.metrics.map((m) => m.status));
    const startup = rows.find((r) => r.getAttribute('data-metric') === 'startup')!;
    expect(startup).toHaveTextContent('10');
    expect(startup).toHaveTextContent('8 … 18');
    // the active route (the weapon's first one)
    const route = evaluateRoute(S().project, 'wpn_fs_longsword', { routeId: S().activeRouteId! });
    expect(screen.getByTestId('lab-baseline-route-verdict')).toHaveAttribute('data-verdict', route.overall);
    expect(within(screen.getByTestId('lab-baseline-route-table')).getAllByTestId('lab-baseline-row')).toHaveLength(route.metrics.length);
    expect(screen.getByTestId('lab-baseline-profile')).toHaveValue('default_medium');
  });

  it('profile / intensity / role pickers write project.baseline as undoable steps', () => {
    showcase('mv_fs_heavy');
    render(<BaselineSection />);
    expect(screen.getByTestId('lab-baseline-verdict')).toHaveAttribute('data-verdict', 'pass');

    fireEvent.change(screen.getByTestId('lab-baseline-intensity'), { target: { value: '0.5' } });
    expect(S().project.baseline?.weapons?.wpn_fs_longsword).toEqual({ intensity: 0.5 });
    expect(screen.getByTestId('lab-baseline-verdict')).toHaveAttribute('data-verdict', 'fail');
    const hv = screen.getAllByTestId('lab-baseline-row').find((r) => r.getAttribute('data-metric') === 'hitstopVictim')!;
    expect(hv).toHaveAttribute('data-status', 'fail');
    expect(hv).toHaveTextContent('-7');
    expect(hv.getAttribute('title')).toMatch(/hitstop\.victimFrames/);

    fireEvent.change(screen.getByTestId('lab-baseline-profile'), { target: { value: 'default_heavy' } });
    expect(S().project.baseline?.weapons?.wpn_fs_longsword).toEqual({ profileId: 'default_heavy', intensity: 0.5 });

    fireEvent.change(screen.getByTestId('lab-baseline-role'), { target: { value: 'finisher' } });
    expect(S().project.baseline?.moveRoles).toEqual({ mv_fs_heavy: 'finisher' });

    act(() => S().undo());
    act(() => S().undo());
    act(() => S().undo());
    expect(S().project.baseline).toBeUndefined();
    expect(screen.getByTestId('lab-baseline-verdict')).toHaveAttribute('data-verdict', 'pass');
  });

  it('a movement move is n/a; a legacy move shows missing v3 data', () => {
    showcase('mv_fs_step');
    const { unmount } = render(<BaselineSection />);
    expect(screen.getByTestId('lab-baseline-verdict')).toHaveAttribute('data-verdict', 'n/a');
    expect(screen.queryByTestId('lab-baseline-table')).toBeNull();
    unmount();
    act(() => {
      S().loadPreset('soulslike_sample');
      S().selectMove('mv_kt_l1');
    });
    render(<BaselineSection />);
    const statuses = screen.getAllByTestId('lab-baseline-row').map((r) => r.getAttribute('data-status'));
    expect(statuses).toContain('missing');
    expect(screen.getByTestId('lab-baseline-profile')).toHaveValue('default_medium');
  });

  it('has its own tab in the Lab drawer (Phase 5: moved out of the checklist tab)', () => {
    showcase('mv_fs_l1');
    act(() => {
      useLabStore.getState().setLabSection('baseline');
      useLabStore.getState().setLabOpen(true);
    });
    render(<LabDrawer />);
    expect(screen.getByTestId('lab-tab-baseline')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('lab-section-baseline')).toBeInTheDocument();
    expect(screen.queryByTestId('lab-section-checklist')).toBeNull();
  });
});
