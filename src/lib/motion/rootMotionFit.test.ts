// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { RootMotionSegment } from '../../types/combat';
import { evaluateRootMotion } from '../../features/feel/rootMotion';
import { fitRootMotion, type RootPathSample } from './rootMotionFit';

const seg = (p: Partial<RootMotionSegment>): RootMotionSegment => ({
  id: 'x',
  startFrame: 0,
  endFrame: 10,
  forwardMeters: 0,
  lateralMeters: 0,
  yawDeg: 0,
  easing: 'linear',
  ...p,
});

function sampleOf(rootMotion: RootMotionSegment[], frames: number): RootPathSample[] {
  return Array.from({ length: frames }, (_, f) => {
    const r = evaluateRootMotion({ rootMotion }, f);
    return { x: r.offset[0], z: r.offset[2], yawDeg: r.yawDeg };
  });
}

describe('fitRootMotion', () => {
  it('returns nothing for a still path', () => {
    const r = fitRootMotion(Array.from({ length: 30 }, () => ({ x: 0, z: 0, yawDeg: 0 })));
    expect(r.segments).toEqual([]);
    expect(r.error.maxMeters).toBe(0);
  });

  it('recovers a single eased step exactly', () => {
    const truth = [seg({ startFrame: 5, endFrame: 20, forwardMeters: 1.2, lateralMeters: -0.3, easing: 'ease_out' })];
    const r = fitRootMotion(sampleOf(truth, 40));
    expect(r.segments).toHaveLength(1);
    expect(r.segments[0]).toMatchObject({ startFrame: 5, endFrame: 20, forwardMeters: 1.2, lateralMeters: -0.3, yawDeg: 0, easing: 'ease_out' });
    expect(r.error.maxMeters).toBeLessThan(1e-4);
  });

  it('recovers a forward arc with a right turn (yaw + = right)', () => {
    const truth = [seg({ startFrame: 0, endFrame: 24, forwardMeters: 2, yawDeg: 90, easing: 'ease_in_out' })];
    const p = sampleOf(truth, 30);
    // turned right: the character's right is −X, so the arc bends toward −X
    expect(p[29].x).toBeLessThan(-0.5);
    expect(p[29].yawDeg).toBeCloseTo(90, 6);
    const r = fitRootMotion(p);
    expect(r.segments.length).toBeGreaterThanOrEqual(1);
    expect(r.error.maxMeters).toBeLessThan(0.01);
    expect(r.error.maxYawDeg).toBeLessThan(1);
    const sumYaw = r.segments.reduce((a, s) => a + s.yawDeg, 0);
    expect(sumYaw).toBeCloseTo(90, 1);
  });

  it('fits a path outside the easing family (bobbing walk + drifting turn) within tolerance', () => {
    const p: RootPathSample[] = Array.from({ length: 120 }, (_, f) => ({
      x: -0.15 * Math.sin((f / 120) * Math.PI) + 0.03 * Math.sin((2 * Math.PI * f) / 20),
      z: 1.8 * (f / 120) + 0.04 * Math.sin((2 * Math.PI * f) / 20),
      yawDeg: 25 * (1 - Math.cos((f / 120) * Math.PI)) / 2,
    }));
    for (const tol of [0.01, 0.003]) {
      const r = fitRootMotion(p, { toleranceMeters: tol, toleranceDeg: 0.5 });
      expect(r.error.maxMeters).toBeLessThanOrEqual(tol * 1.05 + 1e-4);
      expect(r.error.maxYawDeg).toBeLessThanOrEqual(0.55);
      expect(r.segments.length).toBeGreaterThan(1);
    }
  });

  it('fits a multi-phase path within tolerance and reports the error', () => {
    const truth = [
      seg({ startFrame: 0, endFrame: 8, forwardMeters: 0.4, easing: 'ease_in' }),
      seg({ startFrame: 12, endFrame: 30, forwardMeters: 1.5, lateralMeters: 0.5, yawDeg: -45, easing: 'ease_out' }),
      seg({ startFrame: 30, endFrame: 44, lateralMeters: -0.6, easing: 'linear' }),
    ];
    const p = sampleOf(truth, 60);
    const r = fitRootMotion(p, { toleranceMeters: 0.005, toleranceDeg: 0.5 });
    expect(r.error.maxMeters).toBeLessThan(0.006);
    expect(r.error.maxYawDeg).toBeLessThan(0.6);
    expect(r.segments.length).toBeLessThanOrEqual(8);
    for (const s of r.segments) expect(s.endFrame).toBeGreaterThan(s.startFrame);
  });
});
