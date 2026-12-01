import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { resetCombatStore, selectActiveMove, useCombatStore } from '../../store/useCombatStore';
import { resetLabStore, useLabStore } from '../../store/useLabStore';
import { notifyStudioBridgeChanged, registerResponseFrameProvider, resetStudioBridge } from '../../store/studioBridge';
import type { ContactEvent } from '../../lib/feelTimeline';
import { buildFeelTimeline } from '../../lib/feelTimeline';
import { isRecipeCue } from '../inspector/feelRecipes';
import { diffMoves } from './abDiff';
import { LabDrawer } from './LabDrawer';
import { resetLabUi } from './useLabUi';

const S = () => useCombatStore.getState();
const L = () => useLabStore.getState();
const active = () => selectActiveMove(S())!;

beforeEach(() => {
  resetCombatStore();
  resetLabStore();
  resetLabUi();
  resetStudioBridge();
});
afterEach(() => resetStudioBridge());

function open(section: Parameters<ReturnType<typeof L>['setLabSection']>[0]) {
  act(() => {
    L().setLabSection(section);
    L().setLabOpen(true);
  });
  return render(<LabDrawer />);
}

describe('Lab checklist follows the Studio bridge', () => {
  it('recomputes when the viewport response frame changes without a move edit', () => {
    let response = 2;
    registerResponseFrameProvider(() => response);
    open('checklist');
    const rules = () => screen.queryAllByTestId('lab-check-item').map((el) => el.getAttribute('data-rule'));
    expect(rules()).not.toContain('slow_response');
    const count = () => Number(screen.getByTestId('lab-checklist-count').getAttribute('data-count'));
    const n0 = count();

    // e.g. a GLB rig loaded: the provider answers differently for the same move
    response = 8;
    act(() => notifyStudioBridgeChanged());
    expect(rules()).toContain('slow_response');
    expect(count()).toBe(n0 + 1);

    response = 1;
    act(() => notifyStudioBridgeChanged());
    expect(rules()).not.toContain('slow_response');
  });
});

describe('A/B diff uses the Studio contacts when given', () => {
  it('derived rows follow the geometric contact (same rule as the inspector badges)', () => {
    const live = structuredClone(active());
    live.hitReaction = { type: 'flinch', hitstunFrames: 30, blockstunFrames: 10, knockbackMeters: 0.3, knockbackFrames: 10, knockbackEasing: 'ease_out', launchHeightMeters: 0, guardStaminaDamage: 10 };
    const snap = structuredClone(live);
    snap.hitstop = { attackerFrames: 2, victimFrames: 2, mode: 'freeze', slowScale: 0.1, shakeAmplitude: 0, attackerShakeAmplitude: 0 };
    const geo = (frame: number) => (): ContactEvent[] => [{ frame, hitboxId: live.hitboxes[0].id }];
    const real = (rows: ReturnType<typeof diffMoves>) => rows.find((r) => r.key === 'd.real');
    // predicted (F20) vs geometry (F23): the real duration does not depend on the contact frame here,
    // but the first-contact row does when the two versions see different contacts
    const predicted = diffMoves(snap, live);
    const geometry = diffMoves(snap, live, { contactsOf: geo(23) });
    expect(real(predicted)).toEqual(real(geometry));
    expect(real(geometry)!.after).toBe(buildFeelTimeline(live, geo(23)()).moveEndTick + 1);
    // a 3D whiff: no hitstop at all on either side → the real-duration row disappears
    const whiff = diffMoves(snap, live, { contactsOf: () => [] });
    expect(real(whiff)).toBeUndefined();
  });
});

describe('Lab batch: feel recipe', () => {
  it('applies a recipe to every filtered attack move as ONE undo step and keeps frame data', () => {
    open('batch');
    const before = structuredClone(S().project);
    fireEvent.change(screen.getByTestId('lab-batch-weapon'), { target: { value: 'wpn_greatsword' } });
    const btn = screen.getByTestId('lab-batch-recipe-apply');
    expect(btn).toBeDisabled();
    fireEvent.change(screen.getByTestId('lab-batch-recipe'), { target: { value: 'medium' } });
    expect(btn).toHaveAttribute('data-count', '6');
    const past = S().past.length;
    fireEvent.click(btn);
    expect(S().past.length).toBe(past + 1);
    const gs = S().project.weapons.find((w) => w.id === 'wpn_greatsword')!;
    const attacks = gs.moves.filter((m) => m.hitboxes.length > 0);
    expect(attacks.every((m) => m.hitstop && m.hitReaction && (m.feedbackCues ?? []).some(isRecipeCue))).toBe(true);
    const old = before.weapons.find((w) => w.id === 'wpn_greatsword')!;
    for (const m of gs.moves) {
      const o = old.moves.find((x) => x.id === m.id)!;
      expect(m.windows).toEqual(o.windows);
      expect(m.hitboxes).toEqual(o.hitboxes);
    }
    act(() => S().undo());
    expect(S().project).toEqual(before);
  });
});
