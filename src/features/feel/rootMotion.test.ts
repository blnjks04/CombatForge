import { describe, expect, it } from 'vitest';
import type { RootMotionSegment } from '../../types/combat';
import { applyEasing, evaluateRootMotion, segmentProgress, toCharacterSpace, totalRootMotion, ZERO_ROOT_MOTION } from './rootMotion';

const seg = (p: Partial<RootMotionSegment>): RootMotionSegment => ({
  id: p.id ?? 'rm',
  startFrame: 0,
  endFrame: 10,
  forwardMeters: 0,
  lateralMeters: 0,
  yawDeg: 0,
  easing: 'linear',
  ...p,
});
const mv = (rootMotion: RootMotionSegment[] | undefined, totalFrames = 40) => ({ rootMotion, totalFrames });

describe('applyEasing', () => {
  const easings = ['linear', 'ease_in', 'ease_out', 'ease_in_out'] as const;
  it('maps 0 -> 0 and 1 -> 1 and clamps outside', () => {
    for (const e of easings) {
      expect(applyEasing(0, e)).toBe(0);
      expect(applyEasing(1, e)).toBe(1);
      expect(applyEasing(-2, e)).toBe(0);
      expect(applyEasing(3, e)).toBe(1);
      expect(applyEasing(Number.NaN, e)).toBe(0);
    }
  });
  it('is monotonic and shaped as named', () => {
    for (const e of easings) {
      let prev = -1;
      for (let i = 0; i <= 100; i++) {
        const v = applyEasing(i / 100, e);
        expect(v).toBeGreaterThanOrEqual(prev);
        prev = v;
      }
    }
    expect(applyEasing(0.5, 'linear')).toBe(0.5);
    expect(applyEasing(0.25, 'ease_in')).toBeLessThan(0.25);
    expect(applyEasing(0.25, 'ease_out')).toBeGreaterThan(0.25);
    expect(applyEasing(0.5, 'ease_in_out')).toBeCloseTo(0.5, 10);
    expect(applyEasing(0.2, 'ease_in_out')).toBeLessThan(0.2);
    expect(applyEasing(0.8, 'ease_in_out')).toBeGreaterThan(0.8);
  });
});

describe('evaluateRootMotion', () => {
  it('empty / undefined root motion is ZERO', () => {
    expect(evaluateRootMotion(mv(undefined), 10)).toEqual(ZERO_ROOT_MOTION);
    expect(evaluateRootMotion(mv([]), 10)).toEqual(ZERO_ROOT_MOTION);
    expect(totalRootMotion(mv([]))).toEqual(ZERO_ROOT_MOTION);
  });

  it('straight forward ends at exactly +Z·forward', () => {
    for (const easing of ['linear', 'ease_in', 'ease_out', 'ease_in_out'] as const) {
      const m = mv([seg({ startFrame: 4, endFrame: 16, forwardMeters: 1.25, easing })]);
      expect(evaluateRootMotion(m, 16)).toEqual({ offset: [0, 0, 1.25], yawDeg: 0 });
      expect(evaluateRootMotion(m, 30)).toEqual({ offset: [0, 0, 1.25], yawDeg: 0 });
      expect(totalRootMotion(m)).toEqual({ offset: [0, 0, 1.25], yawDeg: 0 });
      expect(evaluateRootMotion(m, 4)).toEqual(ZERO_ROOT_MOTION);
    }
    // linear halfway (fractional frames interpolate)
    const lin = mv([seg({ startFrame: 0, endFrame: 10, forwardMeters: 2 })]);
    expect(evaluateRootMotion(lin, 5).offset[2]).toBeCloseTo(1, 12);
    expect(evaluateRootMotion(lin, 2.5).offset[2]).toBeCloseTo(0.5, 12);
  });

  it('lateral + is the character right = three.js -X', () => {
    const m = mv([seg({ lateralMeters: 0.8 })]);
    const r = evaluateRootMotion(m, 10);
    expect(r.offset[0]).toBeCloseTo(-0.8, 12);
    expect(r.offset[2]).toBe(0);
    expect(toCharacterSpace(r).right).toBeCloseTo(0.8, 12);
  });

  it('pure yaw turns without moving', () => {
    const m = mv([seg({ yawDeg: 90, easing: 'ease_out' })]);
    expect(evaluateRootMotion(m, 10)).toEqual({ offset: [0, 0, 0], yawDeg: 90 });
    expect(evaluateRootMotion(m, 5).yawDeg).toBeCloseTo(90 * applyEasing(0.5, 'ease_out'), 12);
  });

  it('forward after a completed turn goes along the new heading', () => {
    const m = mv([seg({ startFrame: 0, endFrame: 5, yawDeg: 90 }), seg({ id: 'b', startFrame: 5, endFrame: 15, forwardMeters: 2 })]);
    const r = evaluateRootMotion(m, 15);
    // turned right 90°: forward is the old right = -X
    expect(r.offset[0]).toBeCloseTo(-2, 9);
    expect(r.offset[2]).toBeCloseTo(0, 9);
    expect(r.yawDeg).toBe(90);
  });

  it('forward + yaw in one segment makes an arc (integrated along the current heading)', () => {
    const D = 3;
    const psi = Math.PI / 2;
    for (const easing of ['linear', 'ease_in_out'] as const) {
      const m = mv([seg({ startFrame: 0, endFrame: 20, forwardMeters: D, yawDeg: 90, easing })]);
      const r = evaluateRootMotion(m, 20);
      // analytic arc: x = -D(1-cosψ)/ψ, z = D sinψ/ψ
      expect(r.offset[0]).toBeCloseTo((-D * (1 - Math.cos(psi))) / psi, 3);
      expect(r.offset[2]).toBeCloseTo((D * Math.sin(psi)) / psi, 3);
      expect(r.yawDeg).toBe(90);
      // arc length stays D (chord shorter than D)
      expect(Math.hypot(r.offset[0], r.offset[2])).toBeLessThan(D);
    }
    // turning left curves to +X
    const left = evaluateRootMotion(mv([seg({ forwardMeters: 2, yawDeg: -60 })]), 10);
    expect(left.offset[0]).toBeGreaterThan(0);
  });

  it('overlapping segments accumulate', () => {
    const a = seg({ startFrame: 0, endFrame: 10, forwardMeters: 1 });
    const b = seg({ id: 'b', startFrame: 5, endFrame: 15, forwardMeters: 0.5, lateralMeters: 0.25 });
    const r = evaluateRootMotion(mv([a, b]), 15);
    expect(r.offset[2]).toBeCloseTo(1.5, 12);
    expect(r.offset[0]).toBeCloseTo(-0.25, 12);
    const mid = evaluateRootMotion(mv([a, b]), 10);
    expect(mid.offset[2]).toBeCloseTo(1 + 0.25, 12);
  });

  it('out-of-range / invalid frames clamp', () => {
    const m = mv([seg({ startFrame: 2, endFrame: 8, forwardMeters: 1, yawDeg: 30 })], 20);
    expect(evaluateRootMotion(m, -5)).toEqual(ZERO_ROOT_MOTION);
    expect(evaluateRootMotion(m, Number.NaN)).toEqual(ZERO_ROOT_MOTION);
    expect(evaluateRootMotion(m, 1e6)).toEqual(evaluateRootMotion(m, 8));
    expect(totalRootMotion(m)).toEqual(evaluateRootMotion(m, 19));
  });

  it('a one-frame segment (start == end) ramps over one frame; inverted ranges are normalised', () => {
    expect(segmentProgress(seg({ startFrame: 4, endFrame: 4 }), 4)).toBe(0);
    expect(segmentProgress(seg({ startFrame: 4, endFrame: 4 }), 4.5)).toBe(0.5);
    expect(segmentProgress(seg({ startFrame: 4, endFrame: 4 }), 5)).toBe(1);
    const inv = evaluateRootMotion(mv([seg({ startFrame: 10, endFrame: 0, forwardMeters: 1 })]), 10);
    expect(inv.offset[2]).toBe(1);
  });

  it('is deterministic', () => {
    const m = mv([seg({ forwardMeters: 1.3, lateralMeters: -0.4, yawDeg: 47, easing: 'ease_in' })]);
    expect(evaluateRootMotion(m, 7.3)).toEqual(evaluateRootMotion(m, 7.3));
  });
});
