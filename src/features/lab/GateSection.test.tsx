import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { runGate } from '../../lib/pipeline';
import { computeExportId } from '../exporters/ueData';
import { run, sessionFor } from '../../mcp/testUtil';
import { resetCombatStore, useCombatStore } from '../../store/useCombatStore';
import { resetLabStore, useLabStore } from '../../store/useLabStore';
import { GateSection } from './GateSection';
import { LabDrawer } from './LabDrawer';
import { resetLabUi } from './useLabUi';

const S = () => useCombatStore.getState();

beforeEach(() => {
  resetCombatStore();
  resetLabStore();
  resetLabUi();
});

function showcase() {
  act(() => {
    S().loadPreset('feel_showcase');
    S().selectMove('mv_fs_l1');
  });
}

describe('Lab gate view', () => {
  it('shows the gate of the active weapon with the numbers runGate gives', () => {
    showcase();
    render(<GateSection />);
    const weaponId = 'wpn_fs_longsword';
    const g = runGate(S().project, { weaponId, humanReactionFrames: useLabStore.getState().humanReactionFrames, engine: { expectedExportId: computeExportId(S().project) } });
    const root = screen.getByTestId('lab-gate');
    expect(root).toHaveAttribute('data-done', String(g.done));
    expect(root).toHaveAttribute('data-ready', String(g.readyForPerson));
    const rows = within(screen.getByTestId('lab-gate-criteria')).getAllByTestId('lab-gate-criterion');
    expect(rows.map((r) => [r.getAttribute('data-criterion'), r.getAttribute('data-pass')])).toEqual([
      ['baseline', String(g.criteria.baseline.pass)],
      ['rules', String(g.criteria.rules.pass)],
      ['engine', String(g.criteria.engine.pass)],
    ]);
    const b = g.criteria.baseline;
    expect(screen.getByTestId('lab-gate-baseline-counts')).toHaveTextContent(`fail ${b.failingMetrics}`);
    expect(screen.getByTestId('lab-gate-baseline-counts')).toHaveTextContent(`moves ${b.moves.pass}/`);
    const r = g.criteria.rules;
    expect(screen.getByTestId('lab-gate-rules-counts')).toHaveTextContent(`validator ${r.validator.error}/${r.validator.warning}/${r.validator.info}`);
    expect(screen.getByTestId('lab-gate-rules-counts')).toHaveTextContent(`violations ${r.validator.violations + r.checklist.violations}`);
    expect(screen.getByTestId('lab-gate-rules-counts')).toHaveTextContent('slow_response');
    expect(screen.getAllByTestId('lab-gate-unit').map((u) => [u.getAttribute('data-unit'), u.getAttribute('data-status')])).toEqual(
      g.criteria.engine.units.map((u) => [u.id, u.status]),
    );
    expect(screen.getByTestId('lab-gate-export-id')).toHaveTextContent(g.criteria.engine.expectedExportId!);
    const next = screen.getByTestId('lab-gate-next');
    expect(next).toHaveAttribute('data-stage', g.nextStage ?? '');
    expect(next).toHaveAttribute('data-total', String(g.nextActions.length));
    const shown = screen.queryAllByTestId('lab-gate-action').map((a) => a.getAttribute('data-key'));
    expect(shown).toEqual(g.nextActions.filter((a) => a.stage === g.nextStage).slice(0, 8).map((a) => a.key));
  });

  it('agrees with the pipeline_gate tool on the same project', async () => {
    showcase();
    render(<GateSection />);
    const t = await run(sessionFor(structuredClone(S().project)), 'pipeline_gate', { weaponId: 'wpn_fs_longsword' });
    expect(screen.getByTestId('lab-gate')).toHaveAttribute('data-done', String(t.done));
    const rows = screen.getAllByTestId('lab-gate-criterion');
    expect(rows.map((x) => x.getAttribute('data-pass'))).toEqual([String(t.criteria.baseline.pass), String(t.criteria.rules.pass), String(t.criteria.engine.pass)]);
    expect(screen.getByTestId('lab-gate-baseline-counts')).toHaveTextContent(`fail ${t.criteria.baseline.failingMetrics}`);
    expect(screen.getByTestId('lab-gate-export-id')).toHaveTextContent(t.criteria.engine.expectedExportId);
    expect(screen.getByTestId('lab-gate-next')).toHaveAttribute('data-stage', t.nextStage ?? '');
    expect(screen.getByTestId('lab-gate-next')).toHaveAttribute('data-total', String(t.nextActionsTotal));
  });

  it('follows edits: a hitstun far out of range shows up as a failing baseline and a reaction action', () => {
    showcase();
    act(() => useLabStore.getState().setLabSection('baseline'));
    act(() => useLabStore.getState().setLabOpen(true));
    render(<LabDrawer />);
    fireEvent.click(screen.getByTestId('lab-tab-baseline'));
    expect(screen.getByTestId('lab-section-baseline')).toBeInTheDocument();
    expect(screen.getByTestId('lab-gate')).toBeInTheDocument();
    act(() => S().updateMove('mv_fs_l1', { hitReaction: { ...S().project.weapons.find((w) => w.id === 'wpn_fs_longsword')!.moves.find((m) => m.id === 'mv_fs_l1')!.hitReaction!, hitstunFrames: 90 } }));
    expect(screen.getByTestId('lab-gate-baseline')).toHaveAttribute('data-pass', 'false');
    expect(screen.getAllByTestId('lab-gate-action').some((a) => a.getAttribute('data-key') === 'mv_fs_l1:hitReaction.hitstunFrames')).toBe(true);
  });
});
