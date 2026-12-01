/**
 * v3 presentation state of the duel's feedback cues (render-side only, never read by the engine):
 * screen flash, FOV kick, victim hit flash and the rumble indicator. `duelFeel.applyDuelCue` writes
 * here (already scaled by the project's FeelOptions); `DuelCueOverlay` (DOM) and DuelScene (camera
 * FOV / victim flash) read it every animation frame. Times are real milliseconds; slow motion goes
 * through `setDuelTimeScale` instead, which counts real 60 Hz ticks.
 */
export interface TimedFx {
  /** performance.now() at the start; -1 = never fired. */
  start: number;
  durMs: number;
  /** Peak value (opacity / degrees / strength / magnitude). */
  peak: number;
  color: string;
}

const blank = (): TimedFx => ({ start: -1, durMs: 0, peak: 0, color: '#ffffff' });

export const duelCueFx = {
  flash: blank(),
  fov: blank(),
  hitFlash: blank(),
  rumble: blank(),
  /** Cues fired per kind since the tab mounted (exposed as data-* for tests). */
  counts: { screen_flash: 0, fov_kick: 0, hit_flash: 0, rumble: 0, slow_mo: 0 } as Record<string, number>,
};

export function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : 0;
}

export function triggerFx(fx: TimedFx, peak: number, durFrames: number, color = '#ffffff'): void {
  fx.start = nowMs();
  fx.durMs = (Math.max(1, durFrames) * 1000) / 60;
  fx.peak = peak;
  fx.color = color;
}

/** 0..1 envelope of a timed effect (sharp attack, eased release); 0 once finished. */
export function fxLevel(fx: TimedFx, t = nowMs()): number {
  if (fx.start < 0 || fx.durMs <= 0) return 0;
  const k = (t - fx.start) / fx.durMs;
  if (k < 0 || k >= 1) return 0;
  const attack = Math.min(1, k / 0.12);
  const release = 1 - Math.max(0, (k - 0.12) / 0.88);
  return attack * release * release;
}

export function resetDuelCueFx(): void {
  duelCueFx.flash = blank();
  duelCueFx.fov = blank();
  duelCueFx.hitFlash = blank();
  duelCueFx.rumble = blank();
  for (const k of Object.keys(duelCueFx.counts)) duelCueFx.counts[k] = 0;
}

/**
 * hit_flash target (1 : N): the only enemy, or the enemies damaged most recently. Shared by the
 * additive shell and the Mannequin body-emissive override so both light the same fighter.
 */
export function isHitFlashTarget(enemies: readonly { lastDamageFrame?: number }[], index: number): boolean {
  const e = enemies[index];
  if (!e) return false;
  if (enemies.length === 1) return true;
  const latest = Math.max(...enemies.map((x) => x.lastDamageFrame ?? -1e9));
  return (e.lastDamageFrame ?? -1e9) === latest;
}

/**
 * Phase 4-2: body-emissive flash for enemy `index` (Mannequin `flash` prop), or null when the
 * hit_flash cue is idle or lights another enemy. amount = cue peak × envelope.
 */
export function enemyHitFlash(enemies: readonly { lastDamageFrame?: number }[], index: number, t = nowMs()): { amount: number; color: string } | null {
  const k = fxLevel(duelCueFx.hitFlash, t);
  if (k <= 0 || !isHitFlashTarget(enemies, index)) return null;
  return { amount: duelCueFx.hitFlash.peak * k, color: duelCueFx.hitFlash.color };
}
