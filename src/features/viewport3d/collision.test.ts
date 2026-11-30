import { describe, expect, it } from 'vitest';
import type { HitboxVolume } from '../../types/combat';
import { DUMMY } from '../../lib/constants';
import {
  closestPointOnSegment,
  closestPointsSegmentSegment,
  findContactFrame,
  getDummyCapsule,
  getHitboxCapsuleSegment,
  intersectHitboxCapsule,
} from './collision';

function hb(partial: Partial<HitboxVolume>): HitboxVolume {
  return {
    id: 'hb',
    name: 'test',
    shape: 'sphere',
    startFrame: 10,
    endFrame: 15,
    position: [0, 1, 0],
    rotation: [0, 0, 0],
    scale: [0.3, 0.3, 0.3],
    damageMultiplier: 1,
    poiseMultiplier: 1,
    ...partial,
  };
}

const cap = getDummyCapsule();
const [dx, , dz] = DUMMY.position;
const R = DUMMY.radius;

describe('getDummyCapsule', () => {
  it('builds a vertical capsule from DUMMY (base on the ground)', () => {
    expect(cap.radius).toBe(R);
    expect(cap.a).toEqual([dx, R, dz]);
    expect(cap.b[1]).toBeCloseTo(DUMMY.height - R);
  });
  it('degenerates to a sphere when height < 2r', () => {
    const c = getDummyCapsule({ position: [0, 0, 0], radius: 0.5, height: 0.4 });
    expect(c.a).toEqual(c.b);
    expect(c.a[1]).toBeCloseTo(0.5);
  });
});

describe('segment helpers', () => {
  it('closest point on a segment clamps to the ends', () => {
    expect(closestPointOnSegment([0, 5, 0], [0, 0, 0], [0, 1, 0])).toEqual([0, 1, 0]);
    expect(closestPointOnSegment([1, 0.5, 0], [0, 0, 0], [0, 1, 0])).toEqual([0, 0.5, 0]);
    expect(closestPointOnSegment([1, 1, 1], [2, 2, 2], [2, 2, 2])).toEqual([2, 2, 2]);
  });
  it('segment-segment distance: crossing, parallel and degenerate cases', () => {
    // perpendicular segments 1m apart
    expect(closestPointsSegmentSegment([-1, 0, 0], [1, 0, 0], [0, -1, 1], [0, 1, 1]).distance).toBeCloseTo(1);
    // parallel, offset by 2
    expect(closestPointsSegmentSegment([0, 0, 0], [0, 1, 0], [2, 0, 0], [2, 1, 0]).distance).toBeCloseTo(2);
    // collinear, separated end to end
    expect(closestPointsSegmentSegment([0, 0, 0], [0, 1, 0], [0, 3, 0], [0, 4, 0]).distance).toBeCloseTo(2);
    // both degenerate (points)
    expect(closestPointsSegmentSegment([0, 0, 0], [0, 0, 0], [3, 4, 0], [3, 4, 0]).distance).toBeCloseTo(5);
    // one degenerate
    expect(closestPointsSegmentSegment([0, 0, 0], [0, 0, 0], [1, -1, 0], [1, 1, 0]).distance).toBeCloseTo(1);
  });
});

describe('sphere vs dummy capsule (exact)', () => {
  it('hits when overlapping the dummy', () => {
    const r = intersectHitboxCapsule(hb({ shape: 'sphere', position: [dx, 1.2, dz - R - 0.1], scale: [0.2, 0, 0] }), cap);
    expect(r.hit).toBe(true);
    expect(r.distance).toBeCloseTo(-0.1);
    // contact point lies on the dummy surface, facing the sphere
    expect(r.point[2]).toBeCloseTo(dz - R);
    expect(r.point[1]).toBeCloseTo(1.2);
  });
  it('misses when out of reach', () => {
    const r = intersectHitboxCapsule(hb({ shape: 'sphere', position: [dx, 1.2, dz - R - 0.5], scale: [0.2, 0, 0] }), cap);
    expect(r.hit).toBe(false);
    expect(r.distance).toBeCloseTo(0.3);
  });
  it('touching exactly counts as a hit (edge)', () => {
    const r = intersectHitboxCapsule(hb({ shape: 'sphere', position: [dx, 1.0, dz - R - 0.25], scale: [0.25, 0, 0] }), cap);
    expect(r.distance).toBeCloseTo(0, 9);
    expect(r.hit).toBe(true);
  });
  it('uses the hemispherical caps above the dummy', () => {
    const top = DUMMY.height;
    expect(intersectHitboxCapsule(hb({ shape: 'sphere', position: [dx, top + 0.15, dz], scale: [0.2, 0, 0] }), cap).hit).toBe(true);
    expect(intersectHitboxCapsule(hb({ shape: 'sphere', position: [dx, top + 0.25, dz], scale: [0.2, 0, 0] }), cap).hit).toBe(false);
    // diagonal next to the top cap: inside the bounding cylinder but outside the rounded cap
    const c = Math.SQRT1_2 * (R + 0.1);
    expect(
      intersectHitboxCapsule(hb({ shape: 'sphere', position: [dx + c + 0.02, top - R + c + 0.02, dz], scale: [0.05, 0, 0] }), cap).hit,
    ).toBe(false);
  });
  it('zero radius sphere inside the dummy still hits', () => {
    expect(intersectHitboxCapsule(hb({ shape: 'sphere', position: [dx, 1, dz], scale: [0, 0, 0] }), cap).hit).toBe(true);
  });
});

describe('capsule vs dummy capsule (segment-segment)', () => {
  it('default blade capsule (rotated 90deg on X, pointing +Z) reaches the dummy', () => {
    const blade = hb({ shape: 'capsule', position: [0.25, 1.15, 0.95], rotation: [90, 0, 0], scale: [0.22, 1.0, 0.22] });
    const [a, b] = getHitboxCapsuleSegment(blade);
    // local +Y rotated 90deg about X points along +Z
    expect(Math.abs(b[2] - a[2])).toBeCloseTo(1.0);
    expect(b[1]).toBeCloseTo(a[1]);
    expect(intersectHitboxCapsule(blade, cap).hit).toBe(true);
  });
  it('misses when the capsule points away from the dummy', () => {
    const blade = hb({ shape: 'capsule', position: [0, 1.15, 0.3], rotation: [0, 0, 90], scale: [0.1, 1.0, 0.1] });
    expect(intersectHitboxCapsule(blade, cap).hit).toBe(false);
  });
  it('parallel vertical capsule beside the dummy: hit vs miss by radius', () => {
    const gap = 0.5; // axis distance
    expect(intersectHitboxCapsule(hb({ shape: 'capsule', position: [dx + gap, 1, dz], scale: [0.16, 0.5, 0] }), cap).hit).toBe(true);
    expect(intersectHitboxCapsule(hb({ shape: 'capsule', position: [dx + gap, 1, dz], scale: [0.14, 0.5, 0] }), cap).hit).toBe(false);
  });
  it('zero-length capsule behaves like a sphere', () => {
    const asCapsule = intersectHitboxCapsule(hb({ shape: 'capsule', position: [dx, 1, dz - 0.6], scale: [0.2, 0, 0] }), cap);
    const asSphere = intersectHitboxCapsule(hb({ shape: 'sphere', position: [dx, 1, dz - 0.6], scale: [0.2, 0, 0] }), cap);
    expect(asCapsule.distance).toBeCloseTo(asSphere.distance);
  });
});

describe('box (OBB) vs dummy capsule', () => {
  it('hits an axis-aligned box in front of the dummy', () => {
    const r = intersectHitboxCapsule(hb({ shape: 'box', position: [dx, 1, dz - R - 0.2], scale: [0.6, 0.6, 0.6] }), cap);
    expect(r.hit).toBe(true);
    expect(r.distance).toBeCloseTo(-0.1, 4);
  });
  it('misses a box that stops short of the dummy', () => {
    const r = intersectHitboxCapsule(hb({ shape: 'box', position: [dx, 1, dz - R - 0.4], scale: [0.6, 0.6, 0.6] }), cap);
    expect(r.hit).toBe(false);
    expect(r.distance).toBeCloseTo(0.1, 4);
  });
  it('rotation matters: a long thin box reaches only when rotated toward the dummy', () => {
    const base = { shape: 'box' as const, position: [dx, 1, dz - 1.2] as [number, number, number], scale: [0.1, 0.1, 1.8] as [number, number, number] };
    // along Z (toward the dummy): half length 0.9 reaches z = dz - 0.3 -> overlap
    expect(intersectHitboxCapsule(hb({ ...base, rotation: [0, 0, 0] }), cap).hit).toBe(true);
    // turned 90deg around Y: now spans X, front face at dz - 1.15 -> miss
    expect(intersectHitboxCapsule(hb({ ...base, rotation: [0, 90, 0] }), cap).hit).toBe(false);
  });
  it('box above the dummy head: exact cap distance', () => {
    const r = intersectHitboxCapsule(hb({ shape: 'box', position: [dx, DUMMY.height + 0.3, dz], scale: [0.2, 0.2, 0.2] }), cap);
    expect(r.distance).toBeCloseTo(0.2, 4);
    expect(r.hit).toBe(false);
  });
  it('box enclosing the whole dummy hits; negative scale is treated as size', () => {
    expect(intersectHitboxCapsule(hb({ shape: 'box', position: [dx, 1, dz], scale: [3, 3, 3] }), cap).hit).toBe(true);
    expect(intersectHitboxCapsule(hb({ shape: 'box', position: [dx, 1, dz - R - 0.2], scale: [-0.6, -0.6, -0.6] }), cap).hit).toBe(true);
  });
  it('box beside the bottom of the capsule segment (closest point at segment end)', () => {
    // dummy segment starts at y = R; box sits low and to the side
    const r = intersectHitboxCapsule(hb({ shape: 'box', position: [dx + R + 0.15, 0.05, dz], scale: [0.2, 0.1, 0.2] }), cap);
    expect(Number.isFinite(r.distance)).toBe(true);
    expect(r.hit).toBe(r.distance <= 0);
  });
});

describe('findContactFrame', () => {
  const hit = hb({ shape: 'sphere', position: [dx, 1, dz - R - 0.1], scale: [0.2, 0, 0], startFrame: 10, endFrame: 15 });
  const miss = hb({ shape: 'sphere', position: [dx, 1, -3], scale: [0.2, 0, 0], startFrame: 10, endFrame: 15 });
  it('returns the first overlapping frame within [start .. min(end, until)]', () => {
    expect(findContactFrame(hit, 100, cap)?.frame).toBe(10);
    expect(findContactFrame(hit, 10, cap)?.frame).toBe(10);
  });
  it('is null before the hitbox becomes active or when it never touches', () => {
    expect(findContactFrame(hit, 9, cap)).toBeNull();
    expect(findContactFrame(miss, 100, cap)).toBeNull();
  });
  it('handles inverted ranges', () => {
    expect(findContactFrame({ ...hit, startFrame: 20, endFrame: 10 }, 100, cap)).toBeNull();
  });
});
