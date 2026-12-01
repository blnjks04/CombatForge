import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { resetCombatStore, useCombatStore } from '../../store/useCombatStore';
import { ExportTab } from './ExportTab';
import { useExportUiStore } from './exportUiStore';

describe('ExportTab', () => {
  beforeEach(() => {
    resetCombatStore();
    useExportUiStore.setState({ target: 'ue5', scope: 'all', fileIndex: 0, severityFilter: { error: true, warning: true, info: true } });
  });

  it('shows the success state for the sample project and previews the UE header', () => {
    render(<ExportTab />);
    expect(screen.getByTestId('export-tab')).toBeInTheDocument();
    expect(screen.getByTestId('validator-success')).toBeInTheDocument();
    expect(screen.getByTestId('validator-summary').dataset.errors).toBe('0');
    expect(screen.getByTestId('export-code-preview').dataset.filename).toBe('CombatMoveData.h');
    expect(screen.queryByTestId('export-error-banner')).toBeNull();
  });

  it('mounts the engine check next to the exporter', () => {
    render(<ExportTab />);
    const panel = screen.getByTestId('enginecheck-panel');
    expect(screen.getByTestId('export-tab')).toContainElement(panel);
    expect(screen.getByTestId('enginecheck-file')).toBeInTheDocument();
  });

  it('switches target and file tabs', () => {
    render(<ExportTab />);
    fireEvent.click(screen.getByTestId('export-target-godot'));
    expect(screen.getByTestId('export-file-tab-0')).toHaveAttribute('data-filename', 'combat/combat_move_data.gd');
    expect(screen.getByTestId('export-file-tab-0')).toHaveTextContent('combat_move_data.gd');
    fireEvent.click(screen.getByTestId('export-file-tab-4'));
    expect(screen.getByTestId('export-code-preview').dataset.filename).toMatch(/\.tres$/);
    fireEvent.click(screen.getByTestId('export-target-unity'));
    expect(screen.getByTestId('export-code-preview').dataset.filename).toBe('CombatMoveData.cs');
  });

  it('lists issues, shows the error banner and navigates on click', () => {
    const s = useCombatStore.getState();
    const move = s.project.weapons[1].moves[2];
    act(() => {
      s.updateWindow(move.id, move.windows[0].id, { endFrame: 500 });
    });
    render(<ExportTab />);
    const rows = screen.getAllByTestId('validator-issue');
    expect(rows.length).toBeGreaterThan(0);
    const row = rows.find((r) => r.dataset.code === 'FRAME_OUT_OF_RANGE')!;
    expect(row.dataset.severity).toBe('error');
    expect(row.dataset.moveId).toBe(move.id);
    expect(screen.getByTestId('export-error-banner')).toBeInTheDocument();
    fireEvent.click(row);
    const st = useCombatStore.getState();
    expect(st.project.activeMoveId).toBe(move.id);
    expect(st.selectedWindowId).toBe(move.windows[0].id);
    expect(st.activeTab).toBe('studio');
  });
});
