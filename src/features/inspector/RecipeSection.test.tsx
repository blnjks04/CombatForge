import { beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { resetCombatStore, selectActiveMove, useCombatStore } from '../../store/useCombatStore';
import { resetLabStore } from '../../store/useLabStore';
import { resetStudioBridge } from '../../store/studioBridge';
import { useToastStore } from '../../lib/notify';
import { createFeedbackCue } from '../../lib/factories';
import { InspectorPanel } from './InspectorPanel';
import { FEEL_HINT_STORAGE_KEY } from './RecipeSection';
import { isRecipeCue } from './feelRecipes';
import { __resetSectionMemory } from './ui';

const st = () => useCombatStore.getState();
const active = () => selectActiveMove(st())!;

beforeEach(() => {
  resetCombatStore(); // Soulslike sample, Greatsword Light 1 (no v3 data)
  resetLabStore();
  resetStudioBridge();
  __resetSectionMemory();
  useToastStore.setState({ toasts: [] });
});

describe('RecipeSection', () => {
  it('previews, applies in ONE undo step with a toast, and one undo restores the move exactly', () => {
    render(<InspectorPanel />);
    const before = structuredClone(active());
    fireEvent.change(screen.getByTestId('select-recipe'), { target: { value: 'heavy' } });
    expect(screen.getByTestId('recipe-description')).toHaveTextContent('묵직하게');
    const preview = screen.getByTestId('recipe-preview');
    expect(preview).toHaveTextContent('10/12f freeze');
    expect(preview).toHaveTextContent('stagger');
    const past = st().past.length;
    fireEvent.click(screen.getByTestId('btn-apply-recipe'));
    const m = active();
    expect(m.hitstop).toMatchObject({ attackerFrames: 10, victimFrames: 12, mode: 'freeze' });
    expect(m.hitReaction?.type).toBe('stagger');
    expect((m.feedbackCues ?? []).filter(isRecipeCue).length).toBeGreaterThan(5);
    // frame data untouched
    expect(m.windows).toEqual(before.windows);
    expect(m.hitboxes).toEqual(before.hitboxes);
    expect(m.totalFrames).toBe(before.totalFrames);
    expect(st().past.length).toBe(past + 1);
    const toast = useToastStore.getState().toasts.at(-1)!;
    expect(toast.title).toMatch(/Heavy hit/);
    expect(toast.message).toMatch(/Ctrl\+Z로 되돌리기/);
    expect(screen.getByTestId('inspector-recipe-header')).toHaveTextContent('Feel recipe · Heavy hit');
    st().undo();
    expect(active()).toEqual(before);
  });

  it('intensity scales the applied hitstop', () => {
    render(<InspectorPanel />);
    fireEvent.change(screen.getByTestId('select-recipe'), { target: { value: 'heavy' } });
    fireEvent.change(screen.getByTestId('select-recipe-intensity'), { target: { value: '1.5' } });
    expect(screen.getByTestId('recipe-preview')).toHaveTextContent('15/18f');
    fireEvent.click(screen.getByTestId('btn-apply-recipe'));
    expect(active().hitstop).toMatchObject({ attackerFrames: 15, victimFrames: 18 });
  });

  it('re-applying a different recipe keeps a user-made cue and replaces the old recipe cues', () => {
    render(<InspectorPanel />);
    fireEvent.change(screen.getByTestId('select-recipe'), { target: { value: 'finisher' } });
    fireEvent.click(screen.getByTestId('btn-apply-recipe'));
    let userId = '';
    act(() => {
      userId = st().addFeedbackCue(active().id, createFeedbackCue({ type: 'screen_flash', trigger: 'on_block', frame: 20 }))!;
    });
    fireEvent.change(screen.getByTestId('select-recipe'), { target: { value: 'light' } });
    expect(screen.getByTestId('recipe-preview')).toHaveTextContent('old recipe');
    fireEvent.click(screen.getByTestId('btn-apply-recipe'));
    const cues = active().feedbackCues ?? [];
    expect(cues.some((c) => c.id === userId)).toBe(true);
    expect(cues.filter(isRecipeCue).every((c) => c.id.startsWith('cue_rcp_light_'))).toBe(true);
    expect(cues.some((c) => c.type === 'slow_mo')).toBe(false);
  });

  it('hint: shows for a move without v3 feel, applies, loads the showcase (undoable) and stays dismissed', () => {
    const { unmount } = render(<InspectorPanel />);
    expect(screen.getByTestId('feel-hint')).toHaveTextContent('Feel Showcase');
    fireEvent.click(screen.getByTestId('btn-feel-hint-apply'));
    expect(active().hitReaction).toBeDefined();
    expect(screen.queryByTestId('feel-hint')).toBeNull(); // the move now has authored feel
    act(() => st().undo());
    expect(screen.getByTestId('feel-hint')).toBeInTheDocument();

    const name = st().project.name;
    fireEvent.click(screen.getByTestId('btn-feel-hint-showcase'));
    expect(st().project.name).toBe('Feel Showcase');
    expect(useToastStore.getState().toasts.at(-1)!.message).toMatch(/Ctrl\+Z/);
    act(() => st().undo());
    expect(st().project.name).toBe(name);

    fireEvent.click(screen.getByTestId('btn-feel-hint-dismiss'));
    expect(screen.queryByTestId('feel-hint')).toBeNull();
    expect(localStorage.getItem(FEEL_HINT_STORAGE_KEY)).toBe('dismissed');
    unmount();
    render(<InspectorPanel />);
    expect(screen.queryByTestId('feel-hint')).toBeNull();
  });

  it('a move that cannot hit gets no recipe controls', () => {
    const roll = st().project.weapons[0].moves.find((m) => m.name === 'Roll')!;
    st().selectMove(roll.id);
    render(<InspectorPanel />);
    expect(screen.getByTestId('recipe-not-applicable')).toBeInTheDocument();
    expect(screen.queryByTestId('btn-apply-recipe')).toBeNull();
    expect(screen.queryByTestId('feel-hint')).toBeNull();
  });
});
