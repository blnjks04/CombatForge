import { beforeEach, describe, expect, it } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { Color, MeshStandardMaterial } from 'three';
import { resetCombatStore, selectActiveMove, useCombatStore } from '../../store/useCombatStore';
import { resetLabStore, useLabStore } from '../../store/useLabStore';
import { registerContactProvider, resetStudioBridge } from '../../store/studioBridge';
import { getDisplayFeel, resetDisplayFeelMemo } from './displayFeel';
import { ViewportHud } from './ViewportHud';
import { MANNEQUIN_FLASH_INTENSITY, applyMannequinBodyTint } from './scene/Mannequin';
import { DISPLACED_EPS_M, victimDisplacement } from './scene/Hurtboxes';

const st = () => useCombatStore.getState();

beforeEach(() => {
  resetCombatStore();
  resetLabStore();
  resetStudioBridge();
  resetDisplayFeelMemo();
});

describe('Mannequin flash override (Phase 4-2)', () => {
  const base = new Color('#808080');
  it('without a flash the body tint is the pre-4-2 one (plain / i-frame)', () => {
    const m = new MeshStandardMaterial();
    expect(applyMannequinBodyTint(m, base, false, undefined)).toBe(false);
    expect(m.emissiveIntensity).toBe(0);
    expect(m.color.getHexString()).toBe(base.getHexString());
    expect(applyMannequinBodyTint(m, base, true, null)).toBe(false);
    expect(m.emissiveIntensity).toBeCloseTo(0.28);
    expect(m.emissive.getHexString()).toBe('9bd7ff');
    expect(applyMannequinBodyTint(m, base, false, { amount: 0, color: '#ff0000' })).toBe(false);
    expect(m.emissiveIntensity).toBe(0);
  });

  it('a flash tints the emissive with its colour, scaled by amount, over the i-frame tint', () => {
    const m = new MeshStandardMaterial();
    expect(applyMannequinBodyTint(m, base, false, { amount: 0.5, color: '#ff0000' })).toBe(true);
    expect(m.emissive.getHexString()).toBe('ff0000');
    expect(m.emissiveIntensity).toBeCloseTo(0.5 * MANNEQUIN_FLASH_INTENSITY);
    applyMannequinBodyTint(m, base, true, { amount: 2, color: '#00ff00' });
    expect(m.emissive.getHexString()).toBe('00ff00');
    expect(m.emissiveIntensity).toBeCloseTo(MANNEQUIN_FLASH_INTENSITY);
  });
});

describe('dummy hurtboxes while the dummy is knocked back', () => {
  it('victimDisplacement measures the knockback offset', () => {
    expect(victimDisplacement({ offset: [0, 0, 0] })).toBe(0);
    expect(victimDisplacement({ offset: [0, 0.3, 0.4] })).toBeCloseTo(0.5);
    expect(victimDisplacement({ offset: [Number.NaN, 0, 0] })).toBe(0);
  });

  it('the HUD says the faint hurtboxes are the hit-test (rest) position while the dummy is displaced', () => {
    const move = selectActiveMove(st())!;
    registerContactProvider(() => [{ frame: 20, hitboxId: move.hitboxes[0].id }]);
    st().setHitReaction(move.id, { type: 'stagger', hitstunFrames: 24, knockbackMeters: 0.6, knockbackFrames: 14 });
    useLabStore.getState().setDisplay({ showHurtboxes: true });
    act(() => st().setCurrentFrame(19));
    const { rerender } = render(<ViewportHud />);
    expect(screen.queryByTestId('viewport-hurtbox-rest')).toBeNull();
    act(() => st().setCurrentFrame(40));
    rerender(<ViewportHud />);
    const d = victimDisplacement(getDisplayFeel().tick.victim);
    expect(d).toBeGreaterThan(DISPLACED_EPS_M);
    const note = screen.getByTestId('viewport-hurtbox-rest');
    expect(Number(note.getAttribute('data-displaced'))).toBeCloseTo(d, 2);
    // hurtboxes hidden -> no note
    act(() => useLabStore.getState().setDisplay({ showHurtboxes: false }));
    expect(screen.queryByTestId('viewport-hurtbox-rest')).toBeNull();
  });
});
