/*
 * Controller rumble for `rumble` feedback cues (Phase 4).
 *
 * - playRumble(intensity, durationMs): drives every connected gamepad that exposes a
 *   `vibrationActuator` (Gamepad Extensions: playEffect('dual-rumble', …)). Strong motor =
 *   intensity, weak motor = a lighter buzz. Silently does nothing without the Gamepad API, without a
 *   pad, or when the actuator rejects. Never throws, never logs.
 * - The on-screen indicator (transport bar) reads the published `usePlaybackFx.camera.rumble`, so
 *   the cue is visible without a pad; `countRumblePads()` tells it whether a pad is driven too.
 */

interface RumbleActuator {
  playEffect?: (type: string, params: Record<string, number>) => Promise<unknown>;
  pulse?: (value: number, duration: number) => Promise<unknown>;
}

type PadLike = { connected?: boolean; vibrationActuator?: RumbleActuator | null; hapticActuators?: RumbleActuator[] } | null;

function listPads(): PadLike[] {
  try {
    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return [];
    return Array.from(navigator.getGamepads() as ArrayLike<PadLike>);
  } catch {
    return [];
  }
}

function actuatorOf(pad: PadLike): RumbleActuator | null {
  if (!pad || pad.connected === false) return null;
  if (pad.vibrationActuator && (pad.vibrationActuator.playEffect || pad.vibrationActuator.pulse)) return pad.vibrationActuator;
  const h = pad.hapticActuators?.[0];
  return h && h.pulse ? h : null;
}

/** Number of connected pads that can rumble. */
export function countRumblePads(): number {
  return listPads().filter((p) => actuatorOf(p) !== null).length;
}

/** Clamped rumble parameters for a cue (exported for tests). */
export function rumbleParams(intensity: number, durationMs: number): { strong: number; weak: number; duration: number } {
  const i = Math.max(0, Math.min(1, Number.isFinite(intensity) ? intensity : 0));
  const d = Math.max(16, Math.min(5000, Number.isFinite(durationMs) ? Math.round(durationMs) : 200));
  return { strong: i, weak: Math.min(1, i * 0.6), duration: d };
}

/** Vibrates every connected pad. Returns the number of pads driven (0 without the Gamepad API / pads). */
export function playRumble(intensity: number, durationMs: number): number {
  const { strong, weak, duration } = rumbleParams(intensity, durationMs);
  if (strong <= 0) return 0;
  let n = 0;
  for (const pad of listPads()) {
    const a = actuatorOf(pad);
    if (!a) continue;
    try {
      const p = a.playEffect
        ? a.playEffect('dual-rumble', { startDelay: 0, duration, strongMagnitude: strong, weakMagnitude: weak })
        : a.pulse!(strong, duration);
      void Promise.resolve(p).catch(() => undefined);
      n++;
    } catch {
      /* actuator busy / unsupported effect */
    }
  }
  return n;
}
