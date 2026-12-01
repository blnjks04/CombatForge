import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { resetCombatStore, useCombatStore } from '../../store/useCombatStore';
import { Toolbar } from './Toolbar';
import { mainPanelDomId, mainTabDomId } from './tabIds';

describe('Toolbar main tabs (a11y)', () => {
  beforeEach(() => resetCombatStore());

  it('exposes a tablist with one selected, focusable tab tied to the panel id', () => {
    render(<Toolbar />);
    const list = screen.getByRole('tablist', { name: 'Main tabs' });
    const tabs = screen.getAllByRole('tab');
    expect(list).toContainElement(tabs[0]);
    expect(tabs).toHaveLength(5);
    const studio = screen.getByTestId('tab-studio');
    expect(studio).toHaveAttribute('aria-selected', 'true');
    expect(studio).toHaveAttribute('id', mainTabDomId('studio'));
    expect(studio).toHaveAttribute('aria-controls', mainPanelDomId('studio'));
    expect(studio).toHaveAttribute('tabindex', '0');
    expect(screen.getByTestId('tab-balance')).toHaveAttribute('tabindex', '-1');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('CombatForge 3D');
  });

  it('arrow keys move focus (wrapping), Enter / Space activate; Home / End jump', () => {
    render(<Toolbar />);
    const studio = screen.getByTestId('tab-studio');
    studio.focus();
    fireEvent.keyDown(studio, { key: 'ArrowLeft' });
    const exportTab = screen.getByTestId('tab-export');
    expect(document.activeElement).toBe(exportTab);
    expect(exportTab).toHaveAttribute('tabindex', '0');
    expect(useCombatStore.getState().activeTab).toBe('studio'); // manual activation
    fireEvent.keyDown(exportTab, { key: 'Home' });
    expect(document.activeElement).toBe(studio);
    fireEvent.keyDown(studio, { key: 'ArrowRight' });
    const balance = screen.getByTestId('tab-balance');
    expect(document.activeElement).toBe(balance);
    fireEvent.keyDown(balance, { key: 'Enter' });
    expect(useCombatStore.getState().activeTab).toBe('balance');
    expect(balance).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(balance, { key: 'End' });
    const last = screen.getByTestId('tab-export');
    const space = fireEvent.keyDown(last, { key: ' ' });
    expect(space).toBe(false); // default prevented: the Studio Space hotkey never sees it
    expect(useCombatStore.getState().activeTab).toBe('export');
  });

  it('keeps the autosave text for assistive tech when only the icon shows', () => {
    render(<Toolbar />);
    expect(screen.getByTestId('autosave-status')).toHaveTextContent(/저장/);
  });
});
