import { useSyncExternalStore } from 'react';
import { getStudioBridgeVersion, subscribeStudioBridge } from '../../store/studioBridge';

/**
 * Version of the Studio bridge providers (store/studioBridge). It bumps whenever the viewport
 * registers / unregisters a provider or reports that its answers changed for reasons a reader cannot
 * see (Lab dummy placement, tick sampling, hurtbox edits, GLB rig / clip, root-motion toggle).
 * Use it as a memo dependency next to the move for anything computed from `getStudioContacts`,
 * `getStudioTipSpeed` or `getStudioResponseFrame`.
 */
export function useStudioBridgeVersion(): number {
  return useSyncExternalStore(subscribeStudioBridge, getStudioBridgeVersion, getStudioBridgeVersion);
}
