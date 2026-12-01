import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { resetCombatStore, useCombatStore } from '../../store/useCombatStore';
import { buildFeelShowcaseProject, FS } from '../../data/presets/feelShowcase';
import { parseEngineTrace, predictScenarioTrace, serializeEngineTrace, type EngineTrace } from '../../lib/engineTrace';
import { computeExportId } from '../exporters/ueData';
import { EngineCheckPanel } from './index';

const scenario = { format: 'combatforge.scenario.v1', name: 'ui', victim: { mode: 'hit' }, contacts: 'forced', steps: [{ moveId: FS.l1 }] };

/** The studio's own trace on `exportId` (default: the current project's, which the panel expects by default). */
function predicted(exportId = computeExportId(useCombatStore.getState().project)): EngineTrace {
  const r = predictScenarioTrace(useCombatStore.getState().project, scenario, { exportId });
  return r.trace!;
}

function load(text: string, name = 'run.cftrace.jsonl') {
  const input = screen.getByTestId('enginecheck-file') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [new File([text], name, { type: 'application/json' })] } });
}

describe('EngineCheckPanel', () => {
  beforeEach(() => {
    resetCombatStore();
    act(() => useCombatStore.getState().loadProject(buildFeelShowcaseProject()));
  });

  it('starts empty, then shows PASS for the studio\'s own prediction', async () => {
    render(<EngineCheckPanel />);
    expect(screen.getByTestId('enginecheck-empty')).toBeInTheDocument();
    load(serializeEngineTrace(predicted()));
    const head = await screen.findByTestId('enginecheck-headline');
    expect(head.dataset.ok).toBe('true');
    expect(head).toHaveTextContent('PASS');
    expect(screen.getByTestId('enginecheck-no-failures')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('enginecheck-show-all'));
    const rows = screen.getAllByTestId('enginecheck-row');
    expect(rows.length).toBeGreaterThan(3);
    expect(rows.every((r) => r.dataset.ok === 'true')).toBe(true);
  });

  it('shows FAIL with the failing row, the stale-data finding, and reacts to tolerance', async () => {
    render(<EngineCheckPanel />);
    const t = predicted();
    t.events.find((e) => e.type === 'victim_actionable')!.tick += 1;
    load(serializeEngineTrace(t));
    const head = await screen.findByTestId('enginecheck-headline');
    expect(head.dataset.ok).toBe('false');
    const row = screen.getAllByTestId('enginecheck-row').find((r) => r.dataset.metric === 'victim_actionable_tick')!;
    expect(row.dataset.ok).toBe('false');
    expect(row).toHaveTextContent('+1');

    fireEvent.change(screen.getByTestId('enginecheck-export-id'), { target: { value: 'exp2' } });
    expect(screen.getAllByTestId('enginecheck-finding').some((f) => f.dataset.code === 'stale_export')).toBe(true);
    fireEvent.change(screen.getByTestId('enginecheck-export-id'), { target: { value: computeExportId(useCombatStore.getState().project) } });
    fireEvent.change(screen.getByTestId('enginecheck-tolerance'), { target: { value: '1' } });
    await waitFor(() => expect(screen.getByTestId('enginecheck-headline').dataset.ok).toBe('true'));
  });

  it('expects the current project exportId by default: an older recording is stale until the field is cleared', async () => {
    render(<EngineCheckPanel />);
    const field = screen.getByTestId('enginecheck-export-id') as HTMLInputElement;
    const current = computeExportId(useCombatStore.getState().project);
    expect(field.value).toBe(current);
    load(serializeEngineTrace(predicted('cf1-0000000000000000')));
    const head = await screen.findByTestId('enginecheck-headline');
    expect(head.dataset.ok).toBe('false');
    expect(screen.getAllByTestId('enginecheck-finding').some((f) => f.dataset.code === 'stale_export')).toBe(true);
    // the field follows the project until the person types: an edit changes the expected id
    act(() => useCombatStore.getState().updateMove(FS.l1, { baseDamage: 99 }));
    expect(field.value).toBe(computeExportId(useCombatStore.getState().project));
    expect(field.value).not.toBe(current);
    fireEvent.change(field, { target: { value: '' } });
    await waitFor(() => expect(screen.getByTestId('enginecheck-headline').dataset.ok).toBe('true'));
    expect(field.value).toBe('');
  });

  it('lists parse errors with their line numbers', async () => {
    render(<EngineCheckPanel />);
    const text = serializeEngineTrace(predicted()).replace('"tickRate":60', '"tickRate":30');
    expect(parseEngineTrace(text).ok).toBe(false);
    load(text);
    const err = await screen.findByTestId('enginecheck-parse-error');
    expect(err.dataset.line).toBe('1');
    expect(err).toHaveTextContent('wrong_tick_rate');
    expect(screen.queryByTestId('enginecheck-headline')).toBeNull();
  });
});
