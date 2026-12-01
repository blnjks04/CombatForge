/**
 * Feel Lab: small pure helpers shared by the A/B diff, the batch preview and the feel checklist.
 * All hit-feel numbers come from the shared libs (lib/hitFeel, frameAdvantage, feelTimeline) so the
 * Lab agrees with the inspector, the timeline and the Balance Sim.
 */
import type { FeelOptions, MoveData } from '../../types/combat';
import { predictContacts } from '../../lib/feelTimeline';

/** 60 Hz frames → milliseconds (rounded). */
export const framesToMs = (frames: number): number => Math.round((frames * 1000) / 60);

/** A move that can hit (has a hitbox or an active window). */
export function isAttack(move: Pick<MoveData, 'hitboxes' | 'windows'>): boolean {
  return move.hitboxes.length > 0 || move.windows.some((w) => w.type === 'active');
}

/** First predicted contact frame (first frame of the earliest hitbox, else of the first active window); null = cannot hit. */
export function firstContactFrame(move: Pick<MoveData, 'windows' | 'hitboxes' | 'totalFrames'>): number | null {
  const cs = predictContacts(move);
  if (!cs.length) return null;
  return Math.min(...cs.map((c) => c.frame));
}

export type AttackWeight = 'light' | 'medium' | 'heavy' | 'none';

const HEAVY_RE = /heavy|charge|slam|smash|finisher|강공|강타|차지|내려찍/i;
const LIGHT_RE = /light|jab|quick|약공|약타/i;

/**
 * Light / heavy classification used by the checklist. The name decides first ("Light 2", "Charged
 * Slam", "Heavy"); otherwise the base damage relative to the weapon's median attack (≥ 1.4× heavy,
 * ≤ 0.8× light).
 */
export function attackWeight(move: MoveData, weaponMoves: readonly MoveData[] = []): AttackWeight {
  if (!isAttack(move)) return 'none';
  if (HEAVY_RE.test(move.name)) return 'heavy';
  if (LIGHT_RE.test(move.name)) return 'light';
  const dmg = weaponMoves.filter(isAttack).map((m) => m.baseDamage).sort((a, b) => a - b);
  if (dmg.length >= 2) {
    const mid = dmg.length % 2 ? dmg[(dmg.length - 1) / 2] : (dmg[dmg.length / 2 - 1] + dmg[dmg.length / 2]) / 2;
    if (mid > 0 && move.baseDamage >= mid * 1.4) return 'heavy';
    if (mid > 0 && move.baseDamage <= mid * 0.8) return 'light';
  }
  return 'medium';
}

/** Feel options considered "comfort": reduced shake and flash, no slow-mo. */
export const COMFORT_FEEL: Pick<FeelOptions, 'shakeScale' | 'flashScale' | 'slowMoScale'> = {
  shakeScale: 0.35,
  flashScale: 0.25,
  slowMoScale: 0,
};

export type FeelPresetState = 'authored' | 'comfort' | 'custom';

/** Which preset the current options match (absent = as authored). */
export function feelPresetState(feel: FeelOptions | undefined): FeelPresetState {
  if (!feel) return 'authored';
  const keys = Object.keys(feel) as (keyof FeelOptions)[];
  if (keys.every((k) => feel[k] === 1)) return 'authored';
  if (
    feel.shakeScale === COMFORT_FEEL.shakeScale &&
    feel.flashScale === COMFORT_FEEL.flashScale &&
    feel.slowMoScale === COMFORT_FEEL.slowMoScale
  )
    return 'comfort';
  return 'custom';
}

/** Time label "HH:MM:SS" for snapshot labels. */
export function timeLabel(at: number): string {
  const d = new Date(at);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
