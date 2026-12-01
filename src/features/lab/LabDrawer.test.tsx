import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { findMove } from '../../lib/combatMath';
import { resetCombatStore, useCombatStore } from '../../store/useCombatStore';
import { resetLabStore, useLabStore } from '../../store/useLabStore';
import { LabDrawer } from './LabDrawer';
import { resetLabUi } from './useLabUi';

const S = () => useCombatStore.getState();
const L = () => useLabStore.getState();
const gsMove = (name: string) => S().project.weapons.find((w) => w.id === 'wpn_greatsword')!.moves.find((m) => m.name === name)!;

function open(section?: Parameters<ReturnType<typeof L>['setLabSection']>[0]) {
  act(() => {
    if (section) L().setLabSection(section);
    L().setLabOpen(true);
  });
  return render(<LabDrawer />);
}

beforeEach(() => {
  resetCombatStore();
  resetLabStore();
  resetLabUi();
});

describe('LabDrawer', () => {
  it('renders nothing while closed and every section tab while open', () => {
    const { container } = render(<LabDrawer />);
    expect(container).toBeEmptyDOMElement();
    act(() => L().setLabOpen(true));
    for (const s of ['conditions', 'dummy', 'duel', 'display', 'feel', 'ab', 'batch', 'checklist'] as const) {
      fireEvent.click(screen.getByTestId(`lab-tab-${s}`));
      expect(L().labSection).toBe(s);
      expect(screen.getByTestId(`lab-section-${s}`)).toBeInTheDocument();
      expect(screen.getByTestId(`lab-tab-${s}`)).toHaveAttribute('aria-selected', 'true');
    }
  });

  it('test conditions write the lab store; reset restores defaults', () => {
    open('conditions');
    fireEvent.click(screen.getByTestId('lab-fps-30'));
    expect(L().previewFps).toBe(30);
    fireEvent.change(screen.getByTestId('lab-input-latency'), { target: { value: '6' } });
    expect(L().inputLatencyFrames).toBe(6);
    expect(screen.getByTestId('lab-input-latency-ms')).toHaveTextContent('100 ms');
    fireEvent.change(screen.getByTestId('lab-human-reaction-slider'), { target: { value: '18' } });
    expect(screen.getByTestId('lab-human-reaction-ms')).toHaveTextContent('300 ms');
    fireEvent.click(screen.getByTestId('lab-sweep'));
    expect(L().sweepHits).toBe(false);
    fireEvent.click(screen.getByTestId('lab-hitstop-playback'));
    expect(L().hitstopPlayback).toBe(false);
    fireEvent.change(screen.getByTestId('lab-frame-drop'), { target: { value: '20' } });
    expect(L().frameDropPct).toBe(20);

    fireEvent.click(screen.getByTestId('lab-tab-dummy'));
    fireEvent.click(screen.getByTestId('lab-dummy-behavior-guard'));
    fireEvent.change(screen.getByTestId('lab-dummy-distance'), { target: { value: '3' } });
    expect(L().dummy).toMatchObject({ behavior: 'guard', distance: 3 });
    fireEvent.click(screen.getByTestId('lab-tab-duel'));
    fireEvent.click(screen.getByTestId('lab-duel-passive'));
    fireEvent.click(screen.getByTestId('lab-duel-infinite-hp'));
    fireEvent.click(screen.getByTestId('lab-duel-hot-apply'));
    expect(L().duel).toMatchObject({ passiveEnemy: true, infiniteHp: true, hotApply: true });
    fireEvent.click(screen.getByTestId('lab-tab-display'));
    fireEvent.click(screen.getByTestId('lab-show-hurtboxes'));
    fireEvent.click(screen.getByTestId('lab-show-speed-graph'));
    expect(L()).toMatchObject({ showHurtboxes: true, showSpeedGraph: true });

    fireEvent.click(screen.getByTestId('lab-tab-conditions'));
    fireEvent.click(screen.getByTestId('lab-reset-conditions'));
    expect(L()).toMatchObject({ previewFps: 60, inputLatencyFrames: 0, sweepHits: true, hitstopPlayback: true, frameDropPct: 0, showHurtboxes: false });
    expect(L().dummy.behavior).toBe('idle');
    expect(L().duel.passiveEnemy).toBe(false);
  });

  it('feel options are project data: undoable, comfort preset, as authored', () => {
    open('feel');
    expect(screen.getByTestId('lab-feel-status')).toHaveAttribute('data-state', 'authored');
    fireEvent.change(screen.getByTestId('lab-feel-shakeScale-slider'), { target: { value: '0.5' } });
    fireEvent.change(screen.getByTestId('lab-feel-shakeScale-slider'), { target: { value: '0.4' } });
    expect(S().project.feelOptions?.shakeScale).toBe(0.4);
    S().undo(); // the two slider steps coalesce into one
    expect(S().project.feelOptions).toBeUndefined();
    fireEvent.click(screen.getByTestId('lab-feel-comfort'));
    expect(S().project.feelOptions).toMatchObject({ shakeScale: 0.35, flashScale: 0.25, slowMoScale: 0, hitstopScale: 1 });
    expect(screen.getByTestId('lab-feel-status')).toHaveAttribute('data-state', 'comfort');
    fireEvent.click(screen.getByTestId('lab-feel-reset'));
    expect(S().project.feelOptions).toBeUndefined();
  });

  it('A/B: snapshot, rename, compare diff, swap, delete', () => {
    const id = gsMove('Light 1').id;
    open('ab');
    fireEvent.click(screen.getByTestId('lab-ab-take'));
    const snap = L().snapshots[0];
    expect(snap.moveId).toBe(id);
    const label = screen.getByTestId(`lab-ab-label-${snap.id}`);
    fireEvent.change(label, { target: { value: 'baseline' } });
    fireEvent.blur(label);
    expect(L().snapshots[0].label).toBe('baseline');

    act(() => S().updateMove(id, { baseDamage: 77 }));
    fireEvent.click(screen.getByTestId(`lab-ab-compare-${snap.id}`));
    expect(L().compare).toEqual({ moveId: id, snapshotId: snap.id });
    const table = screen.getByTestId('lab-ab-diff');
    const row = within(table)
      .getAllByTestId('lab-ab-diff-row')
      .find((r) => r.getAttribute('data-key') === 's.damage')!;
    expect(row).toHaveTextContent('77');

    fireEvent.click(screen.getByTestId(`lab-ab-swap-${snap.id}`));
    expect(findMove(S().project, id)!.move.baseDamage).toBe(snap.move.baseDamage);
    expect(L().snapshots).toHaveLength(2);
    fireEvent.click(screen.getByTestId(`lab-ab-delete-${snap.id}`));
    expect(L().snapshots.map((s) => s.id)).not.toContain(snap.id);
  });

  it('A/B: orphaned snapshots are listed with restore', () => {
    const id = gsMove('Light 1').id;
    open('ab');
    fireEvent.click(screen.getByTestId('lab-ab-take'));
    act(() => {
      S().removeMove(id);
    });
    const snap = L().snapshots[0];
    expect(screen.getByTestId('lab-ab-orphans')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId(`lab-ab-restore-${snap.id}`));
    expect(S().project.weapons.find((w) => w.id === 'wpn_greatsword')!.moves.some((m) => m.name === 'Light 1 (restored)')).toBe(true);
  });

  it('batch: filter, preview and apply as one undo step', () => {
    open('batch');
    fireEvent.change(screen.getByTestId('lab-batch-weapon'), { target: { value: 'wpn_greatsword' } });
    fireEvent.change(screen.getByTestId('lab-batch-name'), { target: { value: 'light' } });
    expect(screen.getByTestId('lab-batch-count')).toHaveAttribute('data-count', '3');
    fireEvent.change(screen.getByTestId('lab-batch-value-recovery'), { target: { value: '-2' } });
    const rows = screen.getAllByTestId('lab-batch-row');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toHaveTextContent('Recovery');
    const before = gsMove('Light 1').totalFrames;
    const past = S().past.length;
    fireEvent.click(screen.getByTestId('lab-batch-apply'));
    expect(S().past.length).toBe(past + 1);
    expect(gsMove('Light 1').totalFrames).toBe(before - 2);
    act(() => S().undo());
    expect(gsMove('Light 1').totalFrames).toBe(before);
  });

  it('checklist: count badge, findings and a working fix', () => {
    const id = gsMove('Light 1').id;
    act(() => S().selectMove(id));
    open('checklist');
    const count = Number(screen.getByTestId('lab-checklist-count').getAttribute('data-count'));
    expect(count).toBeGreaterThan(0);
    const items = screen.getAllByTestId('lab-check-item');
    expect(items).toHaveLength(count);
    expect(items.map((i) => i.getAttribute('data-rule'))).toContain('no_feedback_cue');
    fireEvent.click(screen.getByTestId('lab-check-action-no_feedback_cue-0'));
    expect(findMove(S().project, id)!.move.feedbackCues!.some((c) => c.type === 'sfx_impact' && c.trigger === 'on_hit')).toBe(true);
    expect(screen.getAllByTestId('lab-check-item').map((i) => i.getAttribute('data-rule'))).not.toContain('no_feedback_cue');
  });

  it('Esc in a field only leaves the field; Esc elsewhere closes', () => {
    open('batch');
    const name = screen.getByTestId('lab-batch-name');
    name.focus();
    fireEvent.keyDown(name, { key: 'Escape' });
    expect(L().labOpen).toBe(true);
    expect(document.activeElement).not.toBe(name);
    act(() => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    expect(L().labOpen).toBe(false);
  });

  it('wide toggle', () => {
    open();
    fireEvent.click(screen.getByTestId('lab-btn-wide'));
    expect(screen.getByTestId('lab-drawer')).toHaveAttribute('data-wide', 'true');
  });
});
