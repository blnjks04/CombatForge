/**
 * Deterministic hit feedback derived from (move, currentFrame): which hitboxes landed
 * on the training dummy, damage/poise popups, hitstop flash and knockback recoil.
 */
import type { HitboxVolume, MoveData, Vec3 } from '../../types/combat';
import type { DamageContext } from '../../lib/combatMath';
import { computeHitDamage, computeHitPoise, lastFrame } from '../../lib/combatMath';
import { DUMMY } from '../../lib/constants';
import { type AttachFrameAt, type Capsule, findContactFrame, getDummyCapsule } from './collision';

export interface HitEvent {
  hitbox: HitboxVolume;
  contactFrame: number;
  point: Vec3;
  damage: number;
  poise: number;
  /** Poise dealt by this move up to and including this hit. */
  cumulativePoise: number;
  /** True for the hit that pushes cumulative poise to >= enemy.maxPoise. */
  poiseBreak: boolean;
  /**
   * Phase 4: the dummy hurtbox that was hit (best = highest damage multiplier). Absent for the
   * legacy capsule test (`computeHitEvents`). `damage` already includes its multiplier.
   */
  hurtbox?: { id: string; name: string; damageMultiplier: number };
  /** Phase 4: the Lab dummy guarded this hit. */
  blocked?: boolean;
}

export const POPUP_FRAMES = 40;
export const RECOIL_FRAMES = 20;
export const FLASH_FADE_FRAMES = 10;
export const IMPACT_FRAMES = 14;

/**
 * Every hit the move WOULD land over its whole length, sorted by contact frame.
 * Filter with `landedHits(events, frame)` for the hits landed by a given frame
 * (identical to scanning [startFrame .. min(endFrame, frame)] per hitbox).
 */
export function computeHitEvents(
  move: MoveData,
  ctx: DamageContext = {},
  cap: Capsule = getDummyCapsule(),
  /** Per-hitbox attach frames (bone / socket attached hitboxes); undefined = all in root space. */
  attachFrames?: (hb: HitboxVolume) => AttachFrameAt | undefined,
): HitEvent[] {
  const last = lastFrame(move);
  const raw: Omit<HitEvent, 'cumulativePoise' | 'poiseBreak'>[] = [];
  move.hitboxes.forEach((hb) => {
    const c = findContactFrame(hb, last, cap, attachFrames?.(hb));
    if (!c) return;
    raw.push({
      hitbox: hb,
      contactFrame: c.frame,
      point: c.result.point,
      damage: computeHitDamage(move, hb, ctx),
      poise: computeHitPoise(move, hb),
    });
  });
  // Stable sort keeps authoring order for simultaneous hits.
  raw.sort((a, b) => a.contactFrame - b.contactFrame);
  const maxPoise = ctx.enemy && ctx.enemy.maxPoise > 0 ? ctx.enemy.maxPoise : Infinity;
  let cum = 0;
  let broken = false;
  return raw.map((e) => {
    cum += e.poise;
    const poiseBreak = !broken && cum >= maxPoise;
    if (poiseBreak) broken = true;
    return { ...e, cumulativePoise: cum, poiseBreak };
  });
}

export function landedHits(events: HitEvent[], frame: number): HitEvent[] {
  return events.filter((e) => e.contactFrame <= frame);
}

export interface DummyReaction {
  /** 0..1 emissive flash strength. */
  flash: number;
  /** 0 = white, 1 = red. */
  flashHue: number;
  /** True while inside [contact, contact + hitstopFrames] of the latest hit. */
  inHitstop: boolean;
  /** Recoil translation (character space). */
  offset: Vec3;
  /** Tilt axis (horizontal, unit) and angle in radians; the dummy leans away along knockback. */
  tiltAxis: Vec3;
  tiltAngle: number;
  /** Latest hit and its age in frames (for impact sparks), or null. */
  impact: { event: HitEvent; age: number } | null;
}

function recoilEnvelope(age: number): number {
  if (age < 0 || age > RECOIL_FRAMES) return 0;
  const attack = 3;
  if (age < attack) return Math.sin(((age + 1) / (attack + 1)) * (Math.PI / 2));
  const t = (age - attack) / (RECOIL_FRAMES - attack);
  return (1 - t) * (1 - t);
}

export function getDummyReaction(move: MoveData, events: HitEvent[], frame: number): DummyReaction {
  const landed = landedHits(events, frame);
  const none: DummyReaction = {
    flash: 0,
    flashHue: 0,
    inHitstop: false,
    offset: [0, 0, 0],
    tiltAxis: [1, 0, 0],
    tiltAngle: 0,
    impact: null,
  };
  if (!landed.length) return none;

  const latest = landed.reduce((a, b) => (b.contactFrame >= a.contactFrame ? b : a));
  const age = frame - latest.contactFrame;
  const hs = Math.max(0, Math.round(move.hitstopFrames));
  let flash = 0;
  let flashHue = 1;
  const inHitstop = age <= hs;
  if (inHitstop) {
    flash = 1;
    flashHue = hs > 0 ? age / hs : 1;
  } else if (age - hs <= FLASH_FADE_FRAMES) {
    flash = 1 - (age - hs) / FLASH_FADE_FRAMES;
  }

  // Knockback direction in character space (default: straight away from the character).
  const kb = move.knockback;
  const kh = Math.hypot(kb[0], kb[2]);
  const dir: Vec3 = kh > 1e-6 ? [kb[0] / kh, 0, kb[2] / kh] : [0, 0, 1];
  const strength = Math.min(1, 0.25 + kh * 0.12);
  let env = 0;
  for (const e of landed) env += recoilEnvelope(frame - e.contactFrame);
  env = Math.min(env, 1.5);
  const slide = 0.22 * strength * env;
  const hop = Math.max(0, Math.min(0.12, kb[1] * 0.04)) * env;
  // Tilt axis = up x dir, so the top leans along the knockback.
  const tiltAxis: Vec3 = [dir[2], 0, -dir[0]];
  return {
    flash,
    flashHue,
    inHitstop,
    offset: [dir[0] * slide, hop, dir[2] * slide],
    tiltAxis,
    tiltAngle: 0.3 * strength * env,
    impact: age <= IMPACT_FRAMES ? { event: latest, age } : null,
  };
}

/** Where floating popups start (above the dummy head). */
export const POPUP_ORIGIN: Vec3 = [DUMMY.position[0], DUMMY.position[1] + DUMMY.height + 0.15, DUMMY.position[2]];
