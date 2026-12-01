import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { resetCombatStore, useCombatStore } from '../../store/useCombatStore';
import { resetLabStore, useLabStore } from '../../store/useLabStore';
import { useHelpStore } from '../../components/ui/useHelpHotkey';
import { getDuelEngine, getPendingDuelConfig, resetDuelRuntime, tickDuel, useDuelStore } from './duelRuntime';
import { getPlayerMove } from './duelEngine';
import { type DuelEvent, duelEventListenerCount, subscribeDuelEvents } from './duelEvents';
import { mapDuelKey } from './useDuelControls';

// WebGL / R3F cannot run in jsdom: replace the 3D view (same approach as the other canvas-free tests).
vi.mock('./DuelScene', () => ({ DuelScene: () => <div data-testid="duel-scene-stub" /> }));

import { DuelArenaTab } from './DuelArenaTab';

const arena = () => screen.getByTestId('duel-arena');
const tick = (n: number, dt = 1 / 60) =>
  act(() => {
    for (let i = 0; i < n; i++) tickDuel(dt);
  });

describe('DuelArenaTab', () => {
  beforeEach(() => {
    resetCombatStore();
    resetLabStore();
    resetDuelRuntime();
    useHelpStore.getState().setOpen(false);
    // The real-time loop is driven manually through tickDuel in these tests.
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 0);
  });
  afterEach(() => vi.restoreAllMocks());

  it('renders the layout and every contract test id', () => {
    render(<DuelArenaTab />);
    for (const id of [
      'duel-arena',
      'duel-canvas',
      'duel-enemy-select',
      'btn-duel-start',
      'btn-duel-reset',
      'btn-duel-autoplay',
      'duel-player-hp',
      'duel-player-stamina',
      'duel-input-buffer',
      'duel-enemy-hp',
      'duel-enemy-poise',
      'duel-telegraph',
      'duel-log',
      'duel-summary',
      'pattern-editor',
      'btn-add-pattern',
      'pattern-item-pat_grunt_overhead',
      'btn-delete-pattern-pat_grunt_overhead',
      'duel-controls-legend',
    ]) {
      expect(screen.getByTestId(id)).toBeInTheDocument();
    }
    expect(arena()).toHaveAttribute('data-state', 'idle');
    expect(screen.getByTestId('duel-enemy-hp')).toHaveAttribute('data-value', '420');
    expect(screen.getByTestId('duel-player-hp')).toHaveAttribute('data-value', '1000');
    expect(screen.getByTestId('duel-telegraph')).toHaveAttribute('data-pattern-id', '');
    expect(screen.getByTestId('duel-weapon-info')).toHaveTextContent('Light 1');
  });

  it('start / pause / resume and reset (button and R)', () => {
    render(<DuelArenaTab />);
    fireEvent.click(screen.getByTestId('btn-duel-start'));
    expect(arena()).toHaveAttribute('data-state', 'running');
    tick(30);
    expect(getDuelEngine()!.state.frame).toBeGreaterThan(0);
    fireEvent.click(screen.getByTestId('btn-duel-start'));
    expect(arena()).toHaveAttribute('data-state', 'paused');
    const f = getDuelEngine()!.state.frame;
    tick(10);
    expect(getDuelEngine()!.state.frame).toBe(f);
    fireEvent.click(screen.getByTestId('btn-duel-step'));
    expect(getDuelEngine()!.state.frame).toBe(f + 1);
    fireEvent.click(screen.getByTestId('btn-duel-reset'));
    expect(arena()).toHaveAttribute('data-state', 'idle');
    expect(getDuelEngine()!.state.frame).toBe(0);
    // the reset fight's telemetry is reported
    expect(screen.getByTestId('duel-summary')).toHaveAttribute('data-result', 'reset');
    fireEvent.click(screen.getByTestId('btn-duel-start'));
    fireEvent.keyDown(window, { code: 'KeyR', key: 'r' });
    expect(arena()).toHaveAttribute('data-state', 'idle');
  });

  it('keyboard and mouse inputs reach the engine (J light, Space dodge, RMB heavy)', () => {
    render(<DuelArenaTab />);
    fireEvent.click(screen.getByTestId('btn-duel-start'));
    fireEvent.keyDown(window, { code: 'KeyJ', key: 'j' });
    tick(1);
    expect(getPlayerMove(getDuelEngine()!)?.move.id).toBe('mv_gs_l1');
    // buffered while the move cannot transition yet
    fireEvent.keyDown(window, { code: 'KeyK', key: 'k' });
    tick(1);
    expect(getDuelEngine()!.state.player.buffer?.action).toBe('heavy');

    fireEvent.click(screen.getByTestId('btn-duel-reset'));
    fireEvent.click(screen.getByTestId('btn-duel-start'));
    const space = fireEvent.keyDown(window, { code: 'Space', key: ' ' });
    expect(space).toBe(false); // preventDefault: no button click / scroll
    tick(1);
    expect(getPlayerMove(getDuelEngine()!)?.move.motionType).toBe('dodge');

    fireEvent.click(screen.getByTestId('btn-duel-reset'));
    fireEvent.click(screen.getByTestId('btn-duel-start'));
    const canvas = screen.getByTestId('duel-canvas');
    expect(fireEvent.contextMenu(canvas)).toBe(false);
    fireEvent.pointerDown(canvas, { button: 2 });
    tick(1);
    expect(getPlayerMove(getDuelEngine()!)?.move.id).toBe('mv_gs_heavy');
  });

  it('ignores hotkeys while typing, with modifiers or while the help dialog is open', () => {
    render(<DuelArenaTab />);
    fireEvent.click(screen.getByTestId('btn-duel-start'));
    fireEvent.keyDown(screen.getByTestId('pattern-input-name'), { code: 'KeyJ', key: 'j' });
    fireEvent.keyDown(window, { code: 'KeyJ', key: 'j', ctrlKey: true });
    act(() => useHelpStore.getState().setOpen(true));
    fireEvent.keyDown(window, { code: 'KeyJ', key: 'j' });
    act(() => useHelpStore.getState().setOpen(false));
    tick(1);
    expect(getDuelEngine()!.state.player.action.kind).toBe('idle');
  });

  it('maps keys by code (Korean IME) and key', () => {
    expect(mapDuelKey({ code: 'KeyJ', key: 'ㅓ' })).toBe('light');
    expect(mapDuelKey({ code: 'KeyK', key: 'ㅏ' })).toBe('heavy');
    expect(mapDuelKey({ code: 'KeyF', key: 'ㄹ' })).toBe('parry');
    expect(mapDuelKey({ code: 'ShiftLeft', key: 'Shift' })).toBe('parry');
    expect(mapDuelKey({ code: 'Space', key: ' ' })).toBe('dodge');
    expect(mapDuelKey({ code: 'KeyR', key: 'ㄱ' })).toBe('reset');
    expect(mapDuelKey({ code: '', key: 'j' })).toBe('light');
    expect(mapDuelKey({ code: 'KeyW', key: 'w' })).toBeNull();
    expect(mapDuelKey({ code: 'KeyQ', key: 'ㅂ' })).toBe('target');
  });

  it('1 : N: the enemy count selector rebuilds the idle fight, the HUD lists every enemy and Q cycles the target', () => {
    render(<DuelArenaTab />);
    expect(screen.queryByTestId('duel-enemy-list')).toBeNull();
    expect(screen.getByTestId('duel-training-simultaneous')).toBeDisabled();
    fireEvent.click(screen.getByTestId('duel-enemy-count-3'));
    expect(useLabStore.getState().duel.enemyCount).toBe(3);
    expect(getDuelEngine()!.state.enemies).toHaveLength(3);
    expect(arena()).toHaveAttribute('data-enemy-count', '3');
    for (const n of [1, 2, 3]) {
      expect(screen.getByTestId(`duel-enemy-row-${n}`)).toBeInTheDocument();
      expect(screen.getByTestId(`duel-enemy-hp-${n}`)).toHaveAttribute('data-value', '420');
      expect(screen.getByTestId(`duel-enemy-poise-${n}`)).toBeInTheDocument();
    }
    expect(screen.getByTestId('duel-enemy-row-1')).toHaveAttribute('data-target', 'true');
    expect(screen.getByTestId('duel-legend-target')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('btn-duel-start'));
    fireEvent.keyDown(window, { code: 'KeyQ', key: 'q' });
    tick(1);
    expect(getDuelEngine()!.state.target).toBe(1);
    tick(3);
    expect(screen.getByTestId('duel-enemy-row-2')).toHaveAttribute('data-target', 'true');
    expect(screen.getByTestId('duel-enemy-panel')).toHaveAttribute('data-target', '2');
    // simultaneous attacks reach the running engine immediately
    fireEvent.click(screen.getByTestId('duel-training-simultaneous'));
    expect(getDuelEngine()!.lab.simultaneousAttacks).toBe(true);
    // a count change during a started fight waits for the reset (stale badge)
    fireEvent.click(screen.getByTestId('duel-enemy-count-1'));
    expect(getDuelEngine()!.state.enemies).toHaveLength(3);
    expect(screen.getByTestId('duel-stale')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('btn-duel-reset'));
    expect(getDuelEngine()!.state.enemies).toHaveLength(1);
    expect(screen.queryByTestId('duel-enemy-list')).toBeNull();
  });

  it('autoplay fights to the end: log, telemetry summary and published events', () => {
    const events: DuelEvent[] = [];
    const off = subscribeDuelEvents((e) => events.push(e));
    render(<DuelArenaTab />);
    fireEvent.click(screen.getByTestId('duel-speed-4'));
    fireEvent.click(screen.getByTestId('btn-duel-autoplay'));
    expect(screen.getByTestId('btn-duel-autoplay')).toHaveAttribute('aria-pressed', 'true');
    expect(arena()).toHaveAttribute('data-state', 'running');
    for (let i = 0; i < 400 && useDuelStore.getState().status === 'running'; i++) tick(1, 0.25);
    expect(arena()).toHaveAttribute('data-state', 'ended');
    const summary = screen.getByTestId('duel-summary');
    expect(summary).toHaveAttribute('data-final', 'true');
    expect(summary).toHaveAttribute('data-result', 'ko');
    expect(screen.getByTestId('duel-enemy-hp')).toHaveAttribute('data-value', '0');
    const kinds = screen.getAllByTestId('duel-log-entry').map((e) => e.getAttribute('data-kind'));
    expect(kinds).toContain('ko');
    expect(kinds.some((k) => k === 'parry' || k === 'perfect_parry')).toBe(true);
    expect(events.some((e) => e.type === 'telegraph')).toBe(true);
    expect(events.some((e) => e.type === 'hit' && e.position.length === 3 && e.intensity >= 0 && e.intensity <= 1)).toBe(true);
    expect(events[events.length - 1].type).toBe('ko');
    off();
    // Phase 3-2: the mounted tab keeps exactly one listener of its own (duelFeel: SFX + camera shake).
    expect(duelEventListenerCount()).toBe(1);
  });

  it('feel wiring: one event listener while mounted (none after unmount) and a duel mute toggle', () => {
    const { unmount } = render(<DuelArenaTab />);
    expect(duelEventListenerCount()).toBe(1);
    const mute = screen.getByTestId('btn-duel-audio-mute');
    const before = mute.getAttribute('aria-pressed');
    fireEvent.click(mute);
    expect(mute.getAttribute('aria-pressed')).not.toBe(before);
    fireEvent.click(mute);
    expect(mute.getAttribute('aria-pressed')).toBe(before);
    unmount();
    expect(duelEventListenerCount()).toBe(0);
  });

  it('enemy select switches the duel; a running fight is flagged stale on data edits', () => {
    render(<DuelArenaTab />);
    fireEvent.change(screen.getByTestId('duel-enemy-select'), { target: { value: 'enm_world_boss' } });
    expect(useCombatStore.getState().project.activeEnemyId).toBe('enm_world_boss');
    expect(getDuelEngine()!.config.enemy.id).toBe('enm_world_boss');
    expect(screen.getByTestId('duel-enemy-hp')).toHaveAttribute('data-value', '9000');
    fireEvent.click(screen.getByTestId('btn-duel-start'));
    tick(5);
    fireEvent.click(screen.getByTestId('btn-add-pattern'));
    expect(screen.getByTestId('duel-stale')).toBeInTheDocument();
    expect(getDuelEngine()!.patterns).toHaveLength(6);
    expect(getPendingDuelConfig()!.enemy.patterns).toHaveLength(7);
    fireEvent.click(screen.getByTestId('btn-duel-reset'));
    expect(screen.queryByTestId('duel-stale')).toBeNull();
    expect(getDuelEngine()!.patterns).toHaveLength(7);
  });
});
