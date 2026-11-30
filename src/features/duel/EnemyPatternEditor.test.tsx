import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { EnemyPatternEditor } from './EnemyPatternEditor';
import { resetCombatStore, useCombatStore } from '../../store/useCombatStore';
import { resetDuelRuntime } from './duelRuntime';
import { isPatternValid } from './patternMath';
import { deriveFallbackPattern } from '../../lib/factories';

const st = () => useCombatStore.getState();
const grunt = () => st().project.enemies.find((e) => e.id === 'enm_grunt')!;
const pat = (id: string) => grunt().patterns!.find((p) => p.id === id)!;

function typeFrame(testId: string, value: string) {
  const input = screen.getByTestId(testId);
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value } });
  fireEvent.keyDown(input, { key: 'Enter' });
  fireEvent.blur(input);
}

describe('EnemyPatternEditor', () => {
  beforeEach(() => {
    resetCombatStore();
    resetDuelRuntime();
  });

  it('lists the selected enemy patterns with a timeline and inspector', () => {
    render(<EnemyPatternEditor />);
    expect(screen.getByTestId('pattern-editor')).toBeInTheDocument();
    expect(screen.getByTestId('pattern-item-pat_grunt_overhead')).toBeInTheDocument();
    expect(screen.getByTestId('pattern-item-pat_grunt_jab')).toBeInTheDocument();
    expect(screen.getByTestId('pattern-detail')).toHaveAttribute('data-pattern-id', 'pat_grunt_overhead');
    expect(screen.getByTestId('pattern-timeline-pat_grunt_overhead')).toBeInTheDocument();
    expect(screen.getByTestId('pattern-seg-active')).toHaveAttribute('title', 'Active: f40–46 (7f)');
    expect(screen.getByTestId('pattern-input-name')).toHaveValue('Slow Overhead');
  });

  it('add selects the new pattern; delete + undo restores it', () => {
    render(<EnemyPatternEditor />);
    fireEvent.click(screen.getByTestId('btn-add-pattern'));
    const list = grunt().patterns!;
    expect(list).toHaveLength(3);
    const id = list[2].id;
    expect(screen.getByTestId(`pattern-item-${id}`)).toBeInTheDocument();
    expect(screen.getByTestId('pattern-detail')).toHaveAttribute('data-pattern-id', id);

    fireEvent.click(screen.getByTestId('btn-delete-pattern-pat_grunt_jab'));
    expect(screen.queryByTestId('pattern-item-pat_grunt_jab')).toBeNull();
    act(() => st().undo());
    expect(grunt().patterns!.some((p) => p.id === 'pat_grunt_jab')).toBe(true);
    expect(screen.getByTestId('pattern-item-pat_grunt_jab')).toBeInTheDocument();
  });

  it('name edits are undoable (coalesced typing)', () => {
    render(<EnemyPatternEditor />);
    const input = screen.getByTestId('pattern-input-name');
    fireEvent.change(input, { target: { value: 'Slow' } });
    fireEvent.change(input, { target: { value: 'Slow Smash' } });
    expect(pat('pat_grunt_overhead').name).toBe('Slow Smash');
    expect(st().past).toHaveLength(1);
    st().undo();
    expect(pat('pat_grunt_overhead').name).toBe('Slow Overhead');
  });

  it('frame edits are clamped to the invariants (neighbours pushed, one undo step)', () => {
    render(<EnemyPatternEditor />);
    typeFrame('pattern-input-activeStart', '80');
    let p = pat('pat_grunt_overhead');
    expect(p).toMatchObject({ activeStart: 80, activeEnd: 80, recoveryEnd: 83, telegraphStart: 6 });
    expect(isPatternValid(p)).toBe(true);
    expect(st().past).toHaveLength(1);

    typeFrame('pattern-input-totalFrames', '30');
    p = pat('pat_grunt_overhead');
    expect(p.totalFrames).toBe(30);
    expect(Math.max(p.activeStart, p.activeEnd, p.recoveryEnd, p.parryStart, p.parryEnd)).toBeLessThanOrEqual(29);
    expect(isPatternValid(p)).toBe(true);

    // typed values beyond the last frame are clamped
    typeFrame('pattern-input-parryEnd', '500');
    expect(pat('pat_grunt_overhead').parryEnd).toBe(29);
    typeFrame('pattern-input-telegraphStart', '-5');
    expect(pat('pat_grunt_overhead').telegraphStart).toBe(0);
  });

  it('slider drags coalesce into one undo step', () => {
    render(<EnemyPatternEditor />);
    const slider = screen.getByTestId('pattern-input-parryStart-slider');
    fireEvent.change(slider, { target: { value: '30' } });
    fireEvent.change(slider, { target: { value: '31' } });
    fireEvent.change(slider, { target: { value: '50' } });
    const p = pat('pat_grunt_overhead');
    expect(p.parryStart).toBe(50);
    expect(p.parryEnd).toBe(50); // pushed
    expect(st().past).toHaveLength(1);
    st().undo();
    expect(pat('pat_grunt_overhead')).toMatchObject({ parryStart: 34, parryEnd: 45 });
  });

  it('unguardable, phase threshold, damage and motion edits', () => {
    render(<EnemyPatternEditor />);
    fireEvent.click(screen.getByTestId('pattern-input-unguardable'));
    expect(pat('pat_grunt_overhead').unguardable).toBe(true);
    expect(screen.getByTestId('pattern-seg-active')).toHaveAttribute('title', 'UNGUARDABLE: f40–46 (7f)');
    expect(screen.queryByTestId('pattern-perfect-band')).toBeNull();

    expect(screen.getByTestId('pattern-input-phaseThresholdHpPct')).toBeDisabled();
    fireEvent.click(screen.getByTestId('pattern-phase-enabled'));
    expect(pat('pat_grunt_overhead').phaseThresholdHpPct).toBe(50);
    fireEvent.change(screen.getByTestId('pattern-input-phaseThresholdHpPct'), { target: { value: '30' } });
    expect(pat('pat_grunt_overhead').phaseThresholdHpPct).toBe(30);
    fireEvent.click(screen.getByTestId('pattern-phase-enabled'));
    expect('phaseThresholdHpPct' in pat('pat_grunt_overhead')).toBe(false);

    fireEvent.change(screen.getByTestId('pattern-input-damage'), { target: { value: '77' } });
    expect(pat('pat_grunt_overhead').damage).toBe(77);
    fireEvent.change(screen.getByTestId('pattern-input-motionType'), { target: { value: 'spin' } });
    expect(pat('pat_grunt_overhead').motionType).toBe('spin');
  });

  it('duplicate and reorder', () => {
    render(<EnemyPatternEditor />);
    fireEvent.click(screen.getByTestId('btn-duplicate-pattern-pat_grunt_overhead'));
    const list = grunt().patterns!;
    expect(list).toHaveLength(3);
    expect(list[1].name).toBe('Slow Overhead (Copy)');
    expect(screen.getByTestId('pattern-detail')).toHaveAttribute('data-pattern-id', list[1].id);
    fireEvent.click(screen.getByTestId('btn-pattern-down-pat_grunt_overhead'));
    expect(grunt().patterns!.map((p) => p.id)[1]).toBe('pat_grunt_overhead');
    fireEvent.click(screen.getByTestId('btn-pattern-up-pat_grunt_jab'));
    expect(grunt().patterns!.map((p) => p.id)[1]).toBe('pat_grunt_jab');
  });

  it('timeline handles nudge with the keyboard and drag in one undo step', () => {
    render(<EnemyPatternEditor />);
    const handle = screen.getByTestId('pattern-handle-activeEnd');
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    fireEvent.keyDown(handle, { key: 'ArrowRight', shiftKey: true });
    expect(pat('pat_grunt_overhead').activeEnd).toBe(52);
    expect(st().past).toHaveLength(1);

    const track = handle.parentElement!;
    track.getBoundingClientRect = () => ({ left: 0, top: 0, width: 840, height: 40, right: 840, bottom: 40, x: 0, y: 0, toJSON: () => ({}) });
    const start = screen.getByTestId('pattern-handle-telegraphStart');
    fireEvent.pointerDown(start, { button: 0, pointerId: 1, clientX: 60 });
    fireEvent.pointerMove(track, { pointerId: 1, clientX: 100 }); // 840px / 84f → frame 10
    fireEvent.pointerMove(track, { pointerId: 1, clientX: 120 });
    fireEvent.pointerUp(track, { pointerId: 1, clientX: 120 });
    expect(pat('pat_grunt_overhead').telegraphStart).toBe(12);
    expect(st().past).toHaveLength(2);
  });

  it('enemies without patterns show the derived fallback, which can be materialized', () => {
    const shield = st().project.enemies.find((e) => e.id === 'enm_shield_knight')!;
    st().updateEnemy(shield.id, { patterns: [] });
    st().selectEnemy(shield.id);
    st().clearHistory();
    render(<EnemyPatternEditor />);
    expect(screen.getByTestId('pattern-fallback')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('btn-materialize-fallback'));
    const list = st().project.enemies.find((e) => e.id === shield.id)!.patterns!;
    expect(list).toHaveLength(1);
    const { id: _a, ...fb } = deriveFallbackPattern(shield);
    const { id: _b, ...made } = list[0];
    void _a;
    void _b;
    expect(made).toEqual(fb);
    expect(screen.getByTestId(`pattern-item-${list[0].id}`)).toBeInTheDocument();
    expect(st().past).toHaveLength(1);
  });
});
