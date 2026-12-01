import { describe, expect, it } from 'vitest';
import type { RootMotionEasing, RootMotionSegment, TargetingSettings } from '../types/combat';
import { evaluateRootMotion } from '../features/feel/rootMotion';
import { MAX_WARP_SCALE, bearingDeg, computeWarpScale, evaluateTargetedRootMotion, integrateFacing, sampleTargetedPath, wrapDeg } from './targeting';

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
type Rand = () => number;
const EASINGS: RootMotionEasing[] = ['linear', 'ease_in', 'ease_out', 'ease_in_out'];
let n = 0;
const seg = (p: Partial<RootMotionSegment>): RootMotionSegment => ({ id: `s${n++}`, startFrame: 0, endFrame: 10, forwardMeters: 0, lateralMeters: 0, yawDeg: 0, easing: 'linear', ...p });
const randomSegs = (r: Rand, yaw = true) =>
  Array.from({ length: 1 + Math.floor(r() * 3) }, () => {
    const s = Math.floor(r() * 20);
    return seg({ startFrame: s, endFrame: s + Math.floor(r() * 20), forwardMeters: -1 + r() * 3, lateralMeters: -1 + r() * 2, yawDeg: yaw ? -90 + r() * 180 : 0, easing: EASINGS[Math.floor(r() * 4)] });
  });
const tgt = (x: number, z: number) => ({ position: [x, 0, z] as [number, number, number] });

describe('reduces exactly to evaluateRootMotion', () => {
  it('without move.targeting or without a target (bit-identical)', () => {
    const r = rng(1);
    for (let run = 0; run < 40; run++) {
      const move = { rootMotion: randomSegs(r), totalFrames: 45 };
      for (const f of [0, 3.5, 10, 22, 44]) {
        const ref = evaluateRootMotion(move, f);
        expect(evaluateTargetedRootMotion(move, f, tgt(1, 2))).toEqual({ ...ref, trackingYawDeg: 0, warpScale: null });
        expect(evaluateTargetedRootMotion({ ...move, targeting: { turnRateDegPerSec: 360, trackUntilFrame: 10 } }, f, null)).toEqual({ ...ref, trackingYawDeg: 0, warpScale: null });
      }
    }
  });
  it('with targeting but no turn and no warp: same path within 1 mm', () => {
    const r = rng(2);
    for (let run = 0; run < 30; run++) {
      const move = { rootMotion: randomSegs(r), targeting: { turnRateDegPerSec: 0, trackUntilFrame: 20 }, totalFrames: 45 };
      for (const f of [5, 17.25, 44]) {
        const a = evaluateTargetedRootMotion(move, f, tgt(-3, 2));
        const b = evaluateRootMotion(move, f);
        expect(Math.hypot(a.offset[0] - b.offset[0], a.offset[2] - b.offset[2])).toBeLessThan(1e-3);
        expect(a.yawDeg).toBeCloseTo(b.yawDeg, 9);
      }
    }
  });
});

describe('tracking', () => {
  it('turns toward the target at turnRate/60 per frame until trackUntilFrame, never overshooting', () => {
    const targeting: TargetingSettings = { turnRateDegPerSec: 600, trackUntilFrame: 5 };
    const move = { rootMotion: [], targeting, totalFrames: 20 };
    expect(bearingDeg([0, 0, 0], [-5, 0, 0])).toBe(90); // character right = −X
    expect(evaluateTargetedRootMotion(move, 3, tgt(-5, 0)).yawDeg).toBeCloseTo(30, 9);
    expect(evaluateTargetedRootMotion(move, 5, tgt(-5, 0)).yawDeg).toBeCloseTo(50, 9);
    expect(evaluateTargetedRootMotion(move, 15, tgt(-5, 0)).trackingYawDeg).toBeCloseTo(50, 9);
    const near = { ...move, targeting: { turnRateDegPerSec: 6000, trackUntilFrame: 10 } };
    const t30 = tgt(-Math.sin(30 * (Math.PI / 180)) * 4, Math.cos(30 * (Math.PI / 180)) * 4);
    expect(evaluateTargetedRootMotion(near, 10, t30).yawDeg).toBeCloseTo(30, 6);
    const left = evaluateTargetedRootMotion(near, 10, tgt(4, 0.001));
    expect(left.yawDeg).toBeLessThan(-89);
  });
  it('per-frame samples equal single evaluations', () => {
    const move = { rootMotion: [seg({ startFrame: 0, endFrame: 12, forwardMeters: 1.5, yawDeg: 20 })], targeting: { turnRateDegPerSec: 360, trackUntilFrame: 8 }, totalFrames: 16 };
    const path = sampleTargetedPath(move, tgt(-2, 2));
    expect(path.length).toBe(16);
    path.forEach((s, f) => expect(s).toEqual(evaluateTargetedRootMotion(move, f, tgt(-2, 2))));
  });
  it('integrateFacing / wrapDeg helpers', () => {
    expect(integrateFacing(0, 90, 600, 3)).toBe(30);
    expect(integrateFacing(0, 20, 600, 3)).toBe(20);
    expect(integrateFacing(170, -170, 600, 3)).toBe(190);
    expect(wrapDeg(540)).toBe(180);
    expect(wrapDeg(-190)).toBe(170);
  });
});

describe('motion warp', () => {
  const warpMove = (p: Partial<NonNullable<TargetingSettings['warp']>> = {}) => ({
    rootMotion: [seg({ startFrame: 0, endFrame: 10, forwardMeters: 1 })],
    targeting: { turnRateDegPerSec: 0, trackUntilFrame: 0, warp: { startFrame: 0, endFrame: 10, maxMeters: 5, stopDistance: 1, ...p } },
    totalFrames: 20,
  });
  it('scales forward motion so the attacker stops stopDistance from the target', () => {
    const s = evaluateTargetedRootMotion(warpMove(), 19, tgt(0, 3));
    expect(s.warpScale).toBeCloseTo(2, 12);
    expect(s.offset[2]).toBeCloseTo(2, 9);
  });
  it('clamps: never backwards (scale 0 inside stopDistance), at most MAX_WARP_SCALE, no warp beyond maxMeters', () => {
    expect(evaluateTargetedRootMotion(warpMove(), 19, tgt(0, 0.5))).toMatchObject({ warpScale: 0, offset: [0, 0, 0] });
    expect(evaluateTargetedRootMotion(warpMove(), 19, tgt(0, 4.9)).warpScale).toBe(MAX_WARP_SCALE);
    const far = evaluateTargetedRootMotion(warpMove(), 19, tgt(0, 9));
    expect(far.warpScale).toBeNull();
    expect(far.offset[2]).toBeCloseTo(1, 12);
    expect(computeWarpScale(-1, 2, { maxMeters: 5, stopDistance: 1 })).toBeNull();
  });
  it('seeded property: forward progress never reverses and the scale stays in [0, 3]', () => {
    const r = rng(4);
    for (let run = 0; run < 60; run++) {
      const segs = randomSegs(r, false).map((s) => ({ ...s, forwardMeters: Math.abs(s.forwardMeters) + 0.05, lateralMeters: 0 }));
      const ws = Math.floor(r() * 10);
      const move = { rootMotion: segs, targeting: { turnRateDegPerSec: 0, trackUntilFrame: 0, warp: { startFrame: ws, endFrame: ws + Math.floor(r() * 20), maxMeters: 1 + r() * 6, stopDistance: r() * 2 } }, totalFrames: 50 };
      const path = sampleTargetedPath(move, tgt(-2 + r() * 4, -3 + r() * 8));
      let prev = -Infinity;
      for (const s of path) {
        expect(s.offset[2]).toBeGreaterThanOrEqual(prev - 1e-12);
        prev = s.offset[2];
        if (s.warpScale !== null) expect(s.warpScale >= 0 && s.warpScale <= MAX_WARP_SCALE).toBe(true);
      }
    }
  });
});
