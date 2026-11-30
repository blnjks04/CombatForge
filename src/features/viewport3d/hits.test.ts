import { describe, expect, it } from 'vitest';
import type { EnemyProfile, HitboxVolume, MoveData } from '../../types/combat';
import { DUMMY } from '../../lib/constants';
import { IMPACT_FRAMES, RECOIL_FRAMES, computeHitEvents, getDummyReaction, landedHits } from './hits';

const near = [DUMMY.position[0], 1.1, DUMMY.position[2] - DUMMY.radius - 0.05] as [number, number, number];

function hb(id: string, startFrame: number, endFrame: number, position = near, poiseMultiplier = 1): HitboxVolume {
  return { id, name: id, shape: 'sphere', startFrame, endFrame, position, rotation: [0, 0, 0], scale: [0.2, 0, 0], damageMultiplier: 1, poiseMultiplier };
}

const move: MoveData = {
  id: 'mv',
  name: 'Test',
  totalFrames: 60,
  fps: 60,
  staminaCost: 10,
  poiseDamage: 20,
  baseDamage: 100,
  hitstopFrames: 4,
  knockback: [0, 0, 3],
  motionType: 'horizontal_slash',
  windows: [],
  hitboxes: [hb('late', 20, 25), hb('early', 10, 12, near, 1.5), hb('far', 5, 50, [0, 1, -3])],
  nextCombos: [],
};
const enemy = { maxPoise: 45, defense: 0 } as EnemyProfile;

describe('computeHitEvents', () => {
  const events = computeHitEvents(move, { enemy, player: { attackPower: 100, maxStamina: 100, staminaRegenPerSec: 1, staminaRegenDelaySec: 1 } });
  it('lists only hitboxes that touch the dummy, sorted by contact frame', () => {
    expect(events.map((e) => [e.hitbox.id, e.contactFrame])).toEqual([
      ['early', 10],
      ['late', 20],
    ]);
  });
  it('uses shared damage/poise math and accumulates poise with a single break', () => {
    expect(events[0].damage).toBeCloseTo(100);
    expect(events[0].poise).toBeCloseTo(30);
    expect(events[1].cumulativePoise).toBeCloseTo(50);
    expect(events.map((e) => e.poiseBreak)).toEqual([false, true]);
  });
  it('landedHits filters by the current frame', () => {
    expect(landedHits(events, 9)).toHaveLength(0);
    expect(landedHits(events, 10)).toHaveLength(1);
    expect(landedHits(events, 59)).toHaveLength(2);
  });
  it('no enemy means no poise break', () => {
    expect(computeHitEvents(move).some((e) => e.poiseBreak)).toBe(false);
  });
});

describe('getDummyReaction', () => {
  const events = computeHitEvents(move, { enemy });
  it('is neutral before any contact', () => {
    const r = getDummyReaction(move, events, 5);
    expect(r).toMatchObject({ flash: 0, inHitstop: false, tiltAngle: 0, impact: null });
  });
  it('flashes white -> red during hitstop, then fades', () => {
    const a = getDummyReaction(move, events, 10);
    const b = getDummyReaction(move, events, 14);
    expect(a).toMatchObject({ flash: 1, flashHue: 0, inHitstop: true });
    expect(b).toMatchObject({ flash: 1, flashHue: 1, inHitstop: true });
    const c = getDummyReaction(move, events, 16);
    expect(c.inHitstop).toBe(false);
    expect(c.flash).toBeGreaterThan(0);
    expect(c.flash).toBeLessThan(1);
  });
  it('recoils along knockback (+Z) and settles within the recoil window', () => {
    const r = getDummyReaction(move, events, 12);
    expect(r.offset[2]).toBeGreaterThan(0);
    expect(r.tiltAngle).toBeGreaterThan(0);
    expect(getDummyReaction(move, events, 20 + RECOIL_FRAMES + 1).offset[2]).toBe(0);
    expect(getDummyReaction(move, events, 20 + IMPACT_FRAMES + 1).impact).toBeNull();
  });
  it('is deterministic per frame', () => {
    expect(getDummyReaction(move, events, 22)).toEqual(getDummyReaction(move, events, 22));
  });
});
