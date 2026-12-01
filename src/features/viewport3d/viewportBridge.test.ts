import { beforeEach, describe, expect, it } from 'vitest';
import { getStudioBridgeVersion, getStudioContacts, resetStudioBridge } from '../../store/studioBridge';
import { resetCombatStore, selectActiveMove, useCombatStore } from '../../store/useCombatStore';
import { resetLabStore, useLabStore } from '../../store/useLabStore';
import { useModelStore } from './modelStore';
import { useViewportUi } from './viewStore';
import { readProviderInputs, registerViewportBridge, watchProviderInputs } from './viewportBridge';

/* Phase 4-2: the viewport reports provider-answer changes readers cannot see (bridge version). */

const st = () => useCombatStore.getState();

beforeEach(() => {
  resetStudioBridge();
  resetLabStore();
  resetCombatStore();
  useModelStore.getState().clear();
});

describe('watchProviderInputs', () => {
  it('bumps the bridge version on Lab dummy / sampling, hurtbox, rig and root-motion changes', () => {
    const off = registerViewportBridge();
    const unwatch = watchProviderInputs();
    const bumps = (fn: () => void) => {
      const v = getStudioBridgeVersion();
      fn();
      return getStudioBridgeVersion() - v;
    };
    expect(bumps(() => useLabStore.getState().setDummy({ distance: 4 }))).toBe(1);
    expect(bumps(() => useLabStore.getState().setDummy({ behavior: 'guard' }))).toBe(1);
    expect(bumps(() => useLabStore.getState().setPreviewFps(30))).toBe(1);
    expect(bumps(() => useLabStore.getState().setSweepHits(false))).toBe(1);
    expect(bumps(() => void st().addEnemyHurtbox(st().project.activeEnemyId!))).toBe(1);
    expect(bumps(() => useViewportUi.getState().toggle('showRootMotion'))).toBe(1);
    expect(bumps(() => useModelStore.getState().setActiveClip('Attack'))).toBe(1);
    const w = st().project.weapons[0];
    expect(bumps(() => st().updateWeapon(w.id, { bladeLength: w.bladeLength + 0.2 }))).toBe(1);
    // things the providers do not depend on (or readers already key on) do not bump
    expect(bumps(() => st().setCurrentFrame(5))).toBe(0);
    expect(bumps(() => useLabStore.getState().setHumanReactionFrames(20))).toBe(0);
    expect(bumps(() => useLabStore.getState().setDisplay({ showSpeedGraph: true }))).toBe(0);
    unwatch();
    expect(bumps(() => useLabStore.getState().setDummy({ distance: 2 }))).toBe(0);
    off();
  });

  it('the contact answer really changes with the Lab dummy while the move object stays the same', () => {
    const off = registerViewportBridge();
    const move = selectActiveMove(st())!;
    const near = getStudioContacts(move);
    expect(near.length).toBeGreaterThan(0);
    useLabStore.getState().setDummy({ distance: 9 });
    expect(getStudioContacts(move)).toEqual([]);
    useLabStore.getState().setDummy({ distance: 1.6, behavior: 'guard' });
    expect(getStudioContacts(move).every((c) => c.blocked)).toBe(true);
    off();
  });

  it('readProviderInputs is stable while nothing relevant changes', () => {
    const a = readProviderInputs();
    st().setCurrentFrame(3);
    const b = readProviderInputs();
    for (const k of Object.keys(a) as (keyof typeof a)[]) expect(b[k]).toBe(a[k]);
  });
});
