import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { BalanceSimTab } from './BalanceSimTab';
import { resetCombatStore, selectActiveEnemy, useCombatStore } from '../../store/useCombatStore';
import { createEmptyProject, createEnemy, createWeapon } from '../../lib/factories';

describe('BalanceSimTab (smoke)', () => {
  beforeEach(() => resetCombatStore());

  it('renders controls, stat panel, KPI cards and chart containers', () => {
    render(<BalanceSimTab />);
    for (const id of [
      'balance-sim',
      'sim-weapon-select',
      'sim-route-select',
      'sim-enemy-select',
      'enemy-panel',
      'enemy-maxHp',
      'enemy-maxPoise',
      'enemy-poiseRegenPerSec',
      'enemy-defense',
      'enemy-attackCadenceSec',
      'enemy-attackDamage',
      'player-attackPower',
      'player-maxStamina',
      'sim-dps',
      'sim-ttk',
      'sim-stamina-out',
      'sim-poise-break',
      'sim-dodge-safety',
      'chart-weapon-compare',
      'chart-timeline',
      'chart-scaling',
      'sim-efficiency-table',
    ]) {
      expect(screen.getByTestId(id)).toBeInTheDocument();
    }
    expect(screen.getByTestId('sim-route-select')).toHaveTextContent('All moves (default loop)');
  });

  it('enemy sliders write to the store and the KPIs react', () => {
    render(<BalanceSimTab />);
    const before = screen.getByTestId('sim-ttk').getAttribute('data-value');
    const enemy = selectActiveEnemy(useCombatStore.getState())!;
    fireEvent.change(screen.getByTestId('enemy-maxHp-slider'), { target: { value: String(enemy.maxHp * 3) } });
    expect(selectActiveEnemy(useCombatStore.getState())!.maxHp).toBe(enemy.maxHp * 3);
    expect(screen.getByTestId('sim-ttk').getAttribute('data-value')).not.toBe(before);
    // one coalesced undo step
    expect(useCombatStore.getState().past.length).toBe(1);
  });

  it('player attack power changes DPS', () => {
    render(<BalanceSimTab />);
    const before = Number(screen.getByTestId('sim-dps').getAttribute('data-value'));
    fireEvent.change(screen.getByTestId('player-attackPower'), { target: { value: '200' } });
    expect(useCombatStore.getState().project.player.attackPower).toBe(200);
    const after = Number(screen.getByTestId('sim-dps').getAttribute('data-value'));
    expect(after).toBeGreaterThan(before);
  });

  it('enemy select is global and the duration toggle works', () => {
    const p = createEmptyProject();
    const second = createEnemy({ name: 'Second', maxHp: 99999 });
    p.enemies.push(second);
    resetCombatStore(p);
    render(<BalanceSimTab />);
    fireEvent.change(screen.getByTestId('sim-enemy-select'), { target: { value: second.id } });
    expect(useCombatStore.getState().project.activeEnemyId).toBe(second.id);
    fireEvent.click(screen.getByTestId('sim-duration-10'));
    expect(screen.getByTestId('sim-ttk')).toHaveTextContent('not killed within 10s');
  });

  it('handles a weapon without moves', () => {
    const p = createEmptyProject();
    const empty = createWeapon({ name: 'Bare', moves: [] });
    p.weapons = [empty];
    p.activeWeaponId = empty.id;
    p.activeMoveId = null;
    resetCombatStore(p);
    render(<BalanceSimTab />);
    expect(screen.getByTestId('sim-dps')).toHaveTextContent('—');
    expect(screen.getAllByText(/no playable moves/i).length).toBeGreaterThan(0);
  });
});
