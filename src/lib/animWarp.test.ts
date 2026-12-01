import { describe, expect, it } from 'vitest';
import type { AnimSpeedSegment } from '../types/combat';
import {
  animRateAtFrame,
  fitRateToPlaceSourceTime,
  frameAtSourceTime,
  sourceDurationConsumed,
  sourceTimeAtFrame,
  validateAnimSpeed,
} from './animWarp';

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
const seg = (id: string, s: number, e: number, rate: number): AnimSpeedSegment => ({ id, startFrame: s, endFrame: e, rate });

describe('sourceTimeAtFrame', () => {
  it('no segments, no binding → exactly frame / 60 (today)', () => {
    for (let f = 0; f < 200; f += 0.5) expect(sourceTimeAtFrame({}, f)).toBe(f / 60);
    expect(sourceTimeAtFrame({ animSpeed: [] }, 37)).toBe(37 / 60);
  });
  it('clipBinding.startTimeSec offsets the clip', () => {
    expect(sourceTimeAtFrame({ clipBinding: { clipName: 'a', startTimeSec: 0.5 } }, 30)).toBeCloseTo(1, 12);
  });
  it("a segment's frames advance rate/60 each; its first frame still shows the un-warped time", () => {
    const m = { animSpeed: [seg('a', 10, 19, 2)] };
    expect(sourceTimeAtFrame(m, 10)).toBeCloseTo(10 / 60, 12);
    expect(sourceTimeAtFrame(m, 15)).toBeCloseTo(20 / 60, 12);
    expect(sourceTimeAtFrame(m, 20)).toBeCloseTo(30 / 60, 12);
    expect(sourceTimeAtFrame(m, 25)).toBeCloseTo(35 / 60, 12);
    expect(animRateAtFrame(m, 19)).toBe(2);
    expect(animRateAtFrame(m, 20)).toBe(1);
    expect(sourceDurationConsumed({ ...m, totalFrames: 30 })).toBeCloseTo(40 / 60, 12);
  });
  it('rates are clamped to 0.1..4', () => {
    expect(sourceTimeAtFrame({ animSpeed: [seg('a', 0, 9, 99)] }, 10)).toBeCloseTo(40 / 60, 12);
  });
});

describe('frameAtSourceTime', () => {
  it('inverts sourceTimeAtFrame (seeded property, non-overlapping segments)', () => {
    const r = rng(21);
    for (let run = 0; run < 100; run++) {
      const segs: AnimSpeedSegment[] = [];
      let cursor = Math.floor(r() * 5);
      for (let i = 0; i < 3; i++) {
        const s = cursor + Math.floor(r() * 6);
        const e = s + Math.floor(r() * 12);
        segs.push(seg(`s${i}`, s, e, 0.1 + r() * 3.9));
        cursor = e + 1;
      }
      const m = { animSpeed: segs, clipBinding: { clipName: 'c', startTimeSec: r() } };
      for (let k = 0; k < 20; k++) {
        const f = r() * 80;
        expect(frameAtSourceTime(m, sourceTimeAtFrame(m, f))).toBeCloseTo(f, 9);
      }
    }
  });
});

describe('fitRateToPlaceSourceTime', () => {
  it('finds the rate that lands a source time on a target frame', () => {
    const m = { animSpeed: [seg('a', 0, 9, 1), seg('b', 30, 39, 0.5)] };
    const fit = fitRateToPlaceSourceTime(m, { id: 'a', startFrame: 0, endFrame: 9 }, 0.5, 20);
    expect(fit).not.toBeNull();
    expect(fit!.clamped).toBe(false);
    expect(fit!.rate).toBeCloseTo(2, 12);
    const applied = { animSpeed: [seg('a', 0, 9, fit!.rate), seg('b', 30, 39, 0.5)] };
    expect(sourceTimeAtFrame(applied, 20)).toBeCloseTo(0.5, 12);
    expect(fit!.achievedSourceTime).toBeCloseTo(0.5, 12);
  });
  it('impossible requests are clamped and flagged; a segment after the target cannot help', () => {
    const fit = fitRateToPlaceSourceTime({}, { startFrame: 0, endFrame: 9 }, 10, 10);
    expect(fit).toMatchObject({ rate: 4, clamped: true });
    expect(fitRateToPlaceSourceTime({}, { startFrame: 20, endFrame: 29 }, 1, 10)).toBeNull();
  });
});

describe('validateAnimSpeed', () => {
  it('reports overlaps, out-of-range, inverted and bad rates', () => {
    const issues = validateAnimSpeed({ totalFrames: 30, animSpeed: [seg('a', 0, 10, 1), seg('b', 10, 12, 5), seg('c', 40, 35, 1)] });
    const codes = issues.map((i) => `${i.code}:${i.segmentIds.join(',')}`).sort();
    expect(codes).toEqual(['inverted:c', 'out_of_range:c', 'overlap:a,b', 'rate_out_of_range:b'].sort());
    expect(validateAnimSpeed({ totalFrames: 30 })).toEqual([]);
  });
});
