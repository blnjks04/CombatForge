/**
 * Phase 4-1 cross-feature bridge (orchestrator-owned, FROZEN in 4-1).
 *
 * The Studio playback clock (features/timeline, worker A) needs geometry-based data that only
 * the 3D viewport (features/viewport3d, worker B) can compute. Features must not import each
 * other's internals, so the viewport REGISTERS providers here and everyone else READS through
 * the getters. Until a provider is registered the getters fall back to geometry-free answers,
 * so each side works (and can be tested) on its own.
 *
 * Providers must be pure functions of (move + current project / lab state) and cheap to call
 * repeatedly (cache inside the provider).
 */
import type { MoveData } from '../types/combat';
import { predictContacts, type ContactEvent } from '../lib/feelTimeline';

/** Hit contacts of `move` against the Studio dummy (frame, hitboxId, blocked when the Lab dummy guards). */
export type ContactProvider = (move: MoveData) => ContactEvent[];
/** Weapon-tip speed per move frame in m/s (length = move.totalFrames), or null when unavailable. */
export type TipSpeedProvider = (move: MoveData) => number[] | null;
/** First move frame whose pose visibly differs from frame 0 (response frame), or null when unavailable. */
export type ResponseFrameProvider = (move: MoveData) => number | null;

interface Bridge {
  contacts: ContactProvider | null;
  tipSpeed: TipSpeedProvider | null;
  responseFrame: ResponseFrameProvider | null;
}

const bridge: Bridge = { contacts: null, tipSpeed: null, responseFrame: null };

/**
 * Change notification (Phase 4-2). The version bumps whenever a provider is registered or
 * unregistered, and whenever a provider reports that its answers may have changed for reasons the
 * readers cannot see (rig / clip loaded, viewport geometry rebuilt) via `notifyStudioBridgeChanged`.
 * Readers that cache provider output key their cache on `getStudioBridgeVersion()`; React readers
 * use `useSyncExternalStore(subscribeStudioBridge, getStudioBridgeVersion)`.
 */
let bridgeVersion = 0;
const bridgeListeners = new Set<() => void>();

export function getStudioBridgeVersion(): number {
  return bridgeVersion;
}

export function subscribeStudioBridge(listener: () => void): () => void {
  bridgeListeners.add(listener);
  return () => {
    bridgeListeners.delete(listener);
  };
}

/** Providers call this when their output may have changed without the move / lab state changing. */
export function notifyStudioBridgeChanged(): void {
  bridgeVersion += 1;
  for (const listener of [...bridgeListeners]) {
    try {
      listener();
    } catch {
      /* a failing listener must not break the others */
    }
  }
}

/** Registers a provider; returns an unregister function (call it on unmount / HMR dispose). */
export function registerContactProvider(fn: ContactProvider): () => void {
  bridge.contacts = fn;
  notifyStudioBridgeChanged();
  return () => {
    if (bridge.contacts === fn) {
      bridge.contacts = null;
      notifyStudioBridgeChanged();
    }
  };
}

export function registerTipSpeedProvider(fn: TipSpeedProvider): () => void {
  bridge.tipSpeed = fn;
  notifyStudioBridgeChanged();
  return () => {
    if (bridge.tipSpeed === fn) {
      bridge.tipSpeed = null;
      notifyStudioBridgeChanged();
    }
  };
}

export function registerResponseFrameProvider(fn: ResponseFrameProvider): () => void {
  bridge.responseFrame = fn;
  notifyStudioBridgeChanged();
  return () => {
    if (bridge.responseFrame === fn) {
      bridge.responseFrame = null;
      notifyStudioBridgeChanged();
    }
  };
}

/** Contacts for the Studio preview. Fallback: `predictContacts(move)` (first frame of each hitbox). */
export function getStudioContacts(move: MoveData): ContactEvent[] {
  if (bridge.contacts) {
    try {
      return bridge.contacts(move);
    } catch {
      /* fall through to the geometry-free prediction */
    }
  }
  return predictContacts(move);
}

/** True when contacts come from real geometry (the viewport provider), false for the prediction fallback. */
export function hasContactProvider(): boolean {
  return bridge.contacts !== null;
}

export function getStudioTipSpeed(move: MoveData): number[] | null {
  if (!bridge.tipSpeed) return null;
  try {
    return bridge.tipSpeed(move);
  } catch {
    return null;
  }
}

export function getStudioResponseFrame(move: MoveData): number | null {
  if (!bridge.responseFrame) return null;
  try {
    return bridge.responseFrame(move);
  } catch {
    return null;
  }
}

/** Tests only. */
export function resetStudioBridge(): void {
  bridge.contacts = null;
  bridge.tipSpeed = null;
  bridge.responseFrame = null;
  bridgeVersion = 0;
  bridgeListeners.clear();
}
