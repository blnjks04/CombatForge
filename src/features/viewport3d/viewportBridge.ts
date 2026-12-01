import { useEffect } from 'react';
import {
  notifyStudioBridgeChanged,
  registerContactProvider,
  registerResponseFrameProvider,
  registerTipSpeedProvider,
} from '../../store/studioBridge';
import { type CombatState, selectActiveEnemy, useCombatStore } from '../../store/useCombatStore';
import { type LabState, useLabStore } from '../../store/useLabStore';
import { getResponseFrame, sampleWeaponTipSpeed } from './motionProbes';
import { type ModelState, useModelStore } from './modelStore';
import { getStudioHitAnalysis } from './useViewportData';
import { useViewportUi } from './viewStore';

/**
 * Registers the viewport's geometry providers on the Phase 4 Studio bridge (store/studioBridge):
 * - contacts of a move against the Studio dummy (hurtboxes of the active enemy at the Lab dummy
 *   placement, `blocked` when the dummy guards, Lab tick-rate sampling, root motion + targeting),
 * - weapon-tip speed per frame (m/s),
 * - response frame (first frame whose pose visibly differs from frame 0).
 * Returns the unregister function.
 */
export function registerViewportBridge(): () => void {
  const offContacts = registerContactProvider((move) => getStudioHitAnalysis(move).contacts);
  const offSpeed = registerTipSpeedProvider((move) => sampleWeaponTipSpeed(move));
  const offResponse = registerResponseFrameProvider((move) => getResponseFrame(move));
  return () => {
    offContacts();
    offSpeed();
    offResponse();
  };
}

// ----------------------------------------------------------------------------- change notification

/**
 * Everything the providers depend on BESIDES the move object itself (readers already key on the
 * move). Compared field by field (reference equality); any change → `notifyStudioBridgeChanged()`.
 * - contacts: active enemy hurtboxes, player stats (damage context), Lab dummy (placement, guard),
 *   preview fps / frame drops / sweep (tick sampling), root-motion toggle, rig (bone attach);
 * - tip speed: rig + the weapon shape (category / blade length / dual wield of every weapon);
 * - response frame: rig.
 */
export interface ProviderInputs {
  enemyHurtboxes: unknown;
  player: unknown;
  weaponShape: string;
  dummy: unknown;
  previewFps: number;
  frameDropPct: number;
  sweepHits: boolean;
  rootMotion: boolean;
  rigMode: unknown;
  model: unknown;
  activeClipName: unknown;
}

export function readProviderInputs(
  c: CombatState = useCombatStore.getState(),
  lab: Pick<LabState, 'dummy' | 'previewFps' | 'frameDropPct' | 'sweepHits'> = useLabStore.getState(),
  rig: Pick<ModelState, 'mode' | 'model' | 'activeClipName'> = useModelStore.getState(),
  rootMotion: boolean = useViewportUi.getState().showRootMotion,
): ProviderInputs {
  let weaponShape = '';
  for (const w of c.project.weapons) weaponShape += `${w.id}:${w.category}:${w.bladeLength}:${w.dualWield ? 1 : 0}|`;
  return {
    enemyHurtboxes: selectActiveEnemy(c)?.hurtboxes,
    player: c.project.player,
    weaponShape,
    dummy: lab.dummy,
    previewFps: lab.previewFps,
    frameDropPct: lab.frameDropPct,
    sweepHits: lab.sweepHits,
    rootMotion,
    rigMode: rig.mode,
    model: rig.model,
    activeClipName: rig.activeClipName,
  };
}

export function providerInputsChanged(a: ProviderInputs, b: ProviderInputs): boolean {
  for (const k of Object.keys(a) as (keyof ProviderInputs)[]) if (a[k] !== b[k]) return true;
  return false;
}

/**
 * Watches the provider inputs readers cannot see and bumps the bridge version when one changes, so
 * the timeline's cue markers / speed lane / real-time readout (and any other reader keyed on
 * `getStudioBridgeVersion()`) refresh. Returns the unsubscribe function.
 */
export function watchProviderInputs(): () => void {
  let last = readProviderInputs();
  const check = () => {
    const next = readProviderInputs();
    if (!providerInputsChanged(last, next)) return;
    last = next;
    notifyStudioBridgeChanged();
  };
  const unsubs = [useCombatStore.subscribe(check), useLabStore.subscribe(check), useModelStore.subscribe(check), useViewportUi.subscribe(check)];
  return () => unsubs.forEach((u) => u());
}

/** Keeps the providers registered (and their change notifications running) while the viewport is mounted. */
export function useViewportBridge(): void {
  useEffect(() => {
    const off = registerViewportBridge();
    const unwatch = watchProviderInputs();
    return () => {
      unwatch();
      off();
    };
  }, []);
}
