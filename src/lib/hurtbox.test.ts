import { describe, expect, it } from 'vitest';
import type { HitboxShape, HitboxVolume, HurtboxVolume, Vec3 } from '../types/combat';
import { getDummyCapsule, getHitboxCapsuleSegment, intersectHitboxCapsule } from '../features/viewport3d/collision';
import { DUMMY } from './constants';
import {
  DUMMY_HURTBOX_PLACEMENT,
  applyHurtboxWindows,
  defaultHurtbox,
  hurtboxScaleAt,
  intersectHitboxHurtbox,
  placeHurtbox,
  resolveHurtboxes,
  testHitboxAgainstHurtboxes,
  volumeToCapsule,
} from './hurtbox';

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hb = (shape: HitboxShape, position: Vec3, scale: Vec3, rotation: Vec3 = [0, 0, 0]): HitboxVolume => ({
  id: 'hb',
  name: 'hb',
  shape,
  startFrame: 0,
  endFrame: 0,
  position,
  rotation,
  scale,
  damageMultiplier: 1,
  poiseMultiplier: 1,
});
const hurt = (p: Partial<HurtboxVolume>): HurtboxVolume => ({ id: 'x', name: 'x', shape: 'sphere', position: [0, 1, 0], rotation: [0, 0, 0], scale: [0.2, 0.2, 0.2], damageMultiplier: 1, ...p });

describe('default hurtbox', () => {
  it('resolves to one capsule that coincides with the training dummy capsule', () => {
    expect(resolveHurtboxes(undefined)).toEqual([defaultHurtbox()]);
    expect(resolveHurtboxes([])).toEqual([defaultHurtbox()]);
    const authored = [hurt({ id: 'head' })];
    expect(resolveHurtboxes(authored)).toEqual(authored);
    const dummy = getDummyCapsule();
    for (const placement of [DUMMY_HURTBOX_PLACEMENT, { position: DUMMY.position }]) {
      const cap = volumeToCapsule(placeHurtbox(defaultHurtbox(), placement))!;
      expect(cap.radius).toBe(dummy.radius);
      for (let i = 0; i < 3; i++) {
        expect(cap.a[i]).toBeCloseTo(dummy.a[i], 12);
        expect(cap.b[i]).toBeCloseTo(dummy.b[i], 12);
      }
    }
  });
  it('hit tests against the default hurtbox agree with today’s dummy test (seeded property)', () => {
    const r = rng(13);
    const shapes: HitboxShape[] = ['sphere', 'capsule', 'box'];
    for (let run = 0; run < 300; run++) {
      const h = hb(
        shapes[run % 3],
        [-1 + r() * 2, r() * 2.2, 0.5 + r() * 2],
        [0.05 + r() * 0.5, 0.05 + r() * 1.2, 0.05 + r() * 0.6],
        [r() * 360, r() * 360, r() * 360],
      );
      const ref = intersectHitboxCapsule(h, getDummyCapsule());
      const ours = testHitboxAgainstHurtboxes(h, resolveHurtboxes(undefined), DUMMY_HURTBOX_PLACEMENT);
      if (Math.abs(ref.distance) > 1e-6) expect(ours.best !== null).toBe(ref.hit);
      if (ours.best) expect(ours.best.result.distance).toBeCloseTo(ref.distance, 9);
    }
  });
});

describe('hurtbox windows', () => {
  const move = { hurtboxWindows: [{ id: 'lp', startFrame: 5, endFrame: 10, heightScale: 0.5, radiusScale: 0.8 }] };
  it('outside every window → the same array (no work, legacy identity)', () => {
    const vols = resolveHurtboxes(undefined);
    expect(applyHurtboxWindows(vols, move, 4)).toBe(vols);
    expect(applyHurtboxWindows(vols, {}, 7)).toBe(vols);
  });
  it('scales anchored at the feet: bottom stays on the ground, top drops', () => {
    const [low] = applyHurtboxWindows(resolveHurtboxes(undefined), move, 7);
    const cap = volumeToCapsule(low)!;
    expect(cap.radius).toBeCloseTo(0.28, 12);
    expect(cap.a[1] - cap.radius).toBeCloseTo(0, 12);
    expect(cap.b[1] + cap.radius).toBeCloseTo(0.9, 12);
    expect(hurtboxScaleAt({ hurtboxWindows: [...move.hurtboxWindows, { id: 'b', startFrame: 0, endFrame: 20, heightScale: 0.5, radiusScale: 1 }] }, 7)).toEqual({
      heightScale: 0.25,
      radiusScale: 0.8,
    });
  });
  it('a high attack whiffs over a low-profile body', () => {
    const high = hb('sphere', [0, 1.45, 1.6], [0.25, 0.25, 0.25]);
    const body = resolveHurtboxes(undefined);
    expect(testHitboxAgainstHurtboxes(high, body, DUMMY_HURTBOX_PLACEMENT).best).not.toBeNull();
    expect(testHitboxAgainstHurtboxes(high, applyHurtboxWindows(body, move, 7), DUMMY_HURTBOX_PLACEMENT).best).toBeNull();
  });
});

describe('placement & shapes', () => {
  it('yaw rotates position and composes rotation (capsule lying along local X, owner turned 90° right)', () => {
    const lying = hurt({ shape: 'capsule', position: [1, 1, 0], rotation: [0, 0, 90], scale: [0.1, 1, 0.1] });
    const placed = placeHurtbox(lying, { position: [0, 0, 2], yawDeg: 90 });
    // local +X maps to world (cos ψ, 0, sin ψ) = +Z at ψ = 90°
    expect(placed.position[0]).toBeCloseTo(0, 12);
    expect(placed.position[2]).toBeCloseTo(3, 12);
    const [a, b] = getHitboxCapsuleSegment(placed);
    expect(Math.abs(a[2] - b[2])).toBeCloseTo(1, 9);
    expect(Math.abs(a[0] - b[0])).toBeCloseTo(0, 9);
  });
  it('weak point wins: the overlapped volume with the highest damageMultiplier is `best`', () => {
    const vols = [defaultHurtbox(), hurt({ id: 'head', shape: 'box', position: [0, 1.7, 0], scale: [0.3, 0.3, 0.3], damageMultiplier: 1.5 })];
    const hit = hb('sphere', [0, 1.7, 1.6 - 0.2], [0.2, 0.2, 0.2]);
    const res = testHitboxAgainstHurtboxes(hit, vols, DUMMY_HURTBOX_PLACEMENT);
    expect(res.hits.length).toBe(2);
    expect(res.best!.volume.id).toBe('head');
    expect(res.best!.damageMultiplier).toBe(1.5);
  });
  it('box vs box (separating axes)', () => {
    const box = hurt({ shape: 'box', position: [0, 1, 0], scale: [1, 1, 1] });
    expect(intersectHitboxHurtbox(hb('box', [0.9, 1, 0], [1, 1, 1]), box).hit).toBe(true);
    const apart = intersectHitboxHurtbox(hb('box', [1.2, 1, 0], [1, 1, 1]), box);
    expect(apart.hit).toBe(false);
    expect(apart.distance).toBeCloseTo(0.2, 9);
    expect(intersectHitboxHurtbox(hb('box', [1.2, 1, 0], [1, 1, 1], [0, 0, 45]), box).hit).toBe(true);
  });
});
