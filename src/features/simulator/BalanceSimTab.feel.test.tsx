import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { BalanceSimTab } from './BalanceSimTab';
import { resetCombatStore, useCombatStore } from '../../store/useCombatStore';
import { resetLabStore } from '../../store/useLabStore';

const val = (id: string) => screen.getByTestId(id).getAttribute('data-value');

describe('BalanceSimTab: Phase 4 hit-feel numbers', () => {
  beforeEach(() => {
    resetCombatStore();
    resetLabStore();
  });

  it('renders the new controls, cards, route steps and table columns', () => {
    render(<BalanceSimTab />);
    for (const id of [
      'sim-feel-controls',
      'sim-count-hitstop',
      'sim-guard-share',
      'sim-charge-0',
      'sim-charge-50',
      'sim-charge-100',
      'sim-formulas-toggle',
      'sim-feel-row',
      'sim-real-dps',
      'sim-real-ttk',
      'sim-hitstop-cost',
      'sim-true-combo',
      'sim-route-steps',
      'sim-scaling-mode',
      'sim-eff-sort-onHitAdv',
      'sim-eff-sort-onBlockAdv',
      'sim-eff-sort-confirmTicks',
      'sim-eff-sort-realSeconds',
      'sim-eff-sort-risk30',
    ]) {
      expect(screen.getByTestId(id)).toBeInTheDocument();
    }
    expect(screen.getByTestId('sim-count-hitstop')).toBeChecked();
  });

  it('real DPS counts hitstop next to the unchanged legacy DPS and reacts to hitstop edits', () => {
    render(<BalanceSimTab />);
    const dps = Number(val('sim-dps'));
    const real = Number(val('sim-real-dps'));
    expect(real).toBeLessThan(dps);
    // more hitstop on the first route move → lower real DPS, legacy DPS unchanged
    const s = useCombatStore.getState();
    const routeMove = s.project.weapons[0].comboRoutes[0].moveIds[0];
    act(() => s.updateMove(routeMove, { hitstopFrames: 30 }));
    expect(Number(val('sim-dps'))).toBe(dps);
    expect(Number(val('sim-real-dps'))).toBeLessThan(real);
    // switching the rule off makes both equal
    fireEvent.click(screen.getByTestId('sim-count-hitstop'));
    expect(Number(val('sim-real-dps'))).toBe(dps);
    expect(screen.getByTestId('sim-hitstop-cost')).toHaveTextContent('—');
  });

  it('authoring a hit reaction fills the advantage columns and classifies the route step', () => {
    const s = useCombatStore.getState();
    const w = s.project.weapons[0];
    const route = w.comboRoutes[0].moveIds;
    render(<BalanceSimTab />);
    expect(screen.getByTestId(`sim-eff-onHitAdv-${route[0]}`)).toHaveTextContent('—');
    expect(screen.getByTestId('sim-route-step-0').dataset.kind).toBe('unknown');
    act(() => s.setHitReaction(route[0], { hitstunFrames: 40, blockstunFrames: 12 }));
    expect(screen.getByTestId(`sim-eff-onHitAdv-${route[0]}`).textContent).toMatch(/^[+-]?\d+$/);
    expect(screen.getByTestId(`sim-eff-onBlockAdv-${route[0]}`).textContent).toMatch(/^[+-]?\d+$/);
    expect(['true_combo', 'link_gap']).toContain(screen.getByTestId('sim-route-step-0').dataset.kind);
  });

  it('guard share and charge change the run; the hitstop scaling chart and formulas open', () => {
    render(<BalanceSimTab />);
    const dps = Number(val('sim-dps'));
    fireEvent.change(screen.getByTestId('sim-guard-share'), { target: { value: '0.5' } });
    expect(Number(val('sim-dps'))).toBeLessThan(dps);
    fireEvent.change(screen.getByTestId('sim-guard-share'), { target: { value: '0' } });
    expect(Number(val('sim-dps'))).toBe(dps);
    fireEvent.click(screen.getByTestId('sim-scaling-mode-hitstop'));
    expect(screen.getByTestId('chart-hitstop-scaling')).toBeInTheDocument();
    expect(Number(screen.getByTestId('chart-hitstop-scaling').dataset.points)).toBeGreaterThanOrEqual(13);
    fireEvent.click(screen.getByTestId('sim-formulas-toggle'));
    expect(screen.getByTestId('sim-formulas')).toHaveTextContent('Real DPS');
    fireEvent.click(screen.getByTestId('sim-charge-100'));
    expect(screen.getByTestId('sim-charge-100')).toHaveAttribute('aria-pressed', 'true');
  });
});
