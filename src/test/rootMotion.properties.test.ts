import { describe, expect, it } from 'vitest';
import type { RootMotionEasing, RootMotionSegment } from '../types/combat';
import { ROOT_MOTION_EASINGS } from '../lib/constants';
import { applyEasing, evaluateRootMotion, segmentProgress, toCharacterSpace, totalRootMotion } from '../features/feel/rootMotion';

/*
 * Property-style invariants of the root-motion integrator (src/features/feel/rootMotion.ts), driven by
 * a seeded PRNG so failures are reproducible. Conventions (see the file header):
 *   forward(ψ) = (-sin ψ, 0, cos ψ), right(ψ) = (-cos ψ, 0, -sin ψ), yaw > 0 = turn right.
 */

/** mulberry32: tiny deterministic PRNG. */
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

const DEG = Math.PI / 180;
const RUNS = 40;

type Rand = () => number;
const between = (r: Rand, a: number, b: number) => a + (b - a) * r();
const intBetween = (r: Rand, a: number, b: number) => Math.floor(between(r, a, b + 1));
const pick = <T,>(r: Rand, list: readonly T[]) => list[Math.floor(r() * list.length)];

let segCounter = 0;
function seg(partial: Partial<RootMotionSegment>): RootMotionSegment {
  return { id: `rm_${segCounter++}`, startFrame: 0, endFrame: 10, forwardMeters: 0, lateralMeters: 0, yawDeg: 0, easing: 'linear', ...partial };
}

function randomSeg(r: Rand, opts: { minStart?: number; maxStart?: number; yaw?: boolean; easing?: RootMotionEasing } = {}): RootMotionSegment {
  const s = intBetween(r, opts.minStart ?? 0, opts.maxStart ?? 40);
  return seg({
    startFrame: s,
    endFrame: s + intBetween(r, 0, 25),
    forwardMeters: between(r, -2, 3),
    lateralMeters: between(r, -1.5, 1.5),
    yawDeg: opts.yaw === false ? 0 : between(r, -180, 180),
    easing: opts.easing ?? pick(r, ROOT_MOTION_EASINGS),
  });
}

const randomSegs = (r: Rand, n: number, opts?: Parameters<typeof randomSeg>[1]) => Array.from({ length: n }, () => randomSeg(r, opts));
const lastEnd = (segs: RootMotionSegment[]) => Math.max(0, ...segs.map((s) => Math.max(s.startFrame, s.endFrame) + 1));
const len = (v: readonly number[]) => Math.hypot(v[0], v[1], v[2]);
const sub = (a: readonly number[], b: readonly number[]) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
/** Rotates a world-space XZ vector by a turn of θ degrees to the right (same as the heading rotation). */
const rotate = (v: readonly number[], deg: number) => {
  const s = Math.sin(deg * DEG);
  const c = Math.cos(deg * DEG);
  return [v[0] * c - v[2] * s, 0, v[0] * s + v[2] * c];
};

describe('root motion: closed forms', () => {
  it('a linear forward + yaw segment is a circular arc: chord = F·sin(Y/2)/(Y/2), pointing along heading Y/2', () => {
    const r = rng(1);
    for (let i = 0; i < RUNS; i++) {
      const F = between(r, 0.2, 4);
      const Y = between(r, 10, 300) * (r() < 0.5 ? -1 : 1);
      const s = intBetween(r, 0, 10);
      const e = s + intBetween(r, 4, 40);
      const move = { rootMotion: [seg({ startFrame: s, endFrame: e, forwardMeters: F, yawDeg: Y })] };
      const out = evaluateRootMotion(move, e + 5);
      const y = Y * DEG;
      expect(len(out.offset)).toBeCloseTo((F * Math.sin(y / 2)) / (y / 2), 4);
      // direction = forward(Y/2)
      const dir = [-Math.sin(y / 2), 0, Math.cos(y / 2)];
      const unit = out.offset.map((v) => v / len(out.offset));
      expect(unit[0]).toBeCloseTo(dir[0], 4);
      expect(unit[2]).toBeCloseTo(dir[2], 4);
      expect(out.yawDeg).toBeCloseTo(Y, 9);
    }
  });

  it('a linear lateral + yaw segment integrates right(ψ): offset = L·(-sin Y / Y, 0, (cos Y - 1) / Y)', () => {
    const r = rng(2);
    for (let i = 0; i < RUNS; i++) {
      const L = between(r, -2, 2);
      const Y = between(r, 15, 200) * (r() < 0.5 ? -1 : 1);
      const move = { rootMotion: [seg({ startFrame: 0, endFrame: 30, lateralMeters: L, yawDeg: Y })] };
      const out = evaluateRootMotion(move, 30);
      const y = Y * DEG;
      // ∫0^1 right(y·p) dp = (-(sin y)/y, 0, (cos y - 1)/y)
      expect(out.offset[0]).toBeCloseTo((L * -Math.sin(y)) / y, 4);
      expect(out.offset[2]).toBeCloseTo((L * (Math.cos(y) - 1)) / y, 4);
    }
  });

  it('splitting a linear turning segment in two halves gives the same path', () => {
    const r = rng(3);
    for (let i = 0; i < RUNS; i++) {
      const F = between(r, -2, 3);
      const L = between(r, -1, 1);
      const Y = between(r, -170, 170);
      const s = intBetween(r, 0, 10);
      const half = intBetween(r, 2, 15);
      const whole = { rootMotion: [seg({ startFrame: s, endFrame: s + 2 * half, forwardMeters: F, lateralMeters: L, yawDeg: Y })] };
      const split = {
        rootMotion: [
          seg({ startFrame: s, endFrame: s + half, forwardMeters: F / 2, lateralMeters: L / 2, yawDeg: Y / 2 }),
          seg({ startFrame: s + half, endFrame: s + 2 * half, forwardMeters: F / 2, lateralMeters: L / 2, yawDeg: Y / 2 }),
        ],
      };
      for (const f of [s + half / 2, s + half, s + 1.5 * half, s + 2 * half + 3]) {
        const a = evaluateRootMotion(whole, f);
        const b = evaluateRootMotion(split, f);
        expect(len(sub(a.offset, b.offset))).toBeLessThan(1e-9);
        expect(a.yawDeg).toBeCloseTo(b.yawDeg, 9);
      }
    }
  });
});

describe('root motion: invariants', () => {
  it('fractional frames on straight segments follow the easing exactly (linear = exact interpolation)', () => {
    const r = rng(4);
    for (let i = 0; i < RUNS; i++) {
      const F = between(r, -3, 3);
      const L = between(r, -2, 2);
      const easing = pick(r, ROOT_MOTION_EASINGS);
      const s = intBetween(r, 0, 20);
      const span = intBetween(r, 1, 30);
      const segment = seg({ startFrame: s, endFrame: s + span, forwardMeters: F, lateralMeters: L, easing });
      const f = s + between(r, 0, span);
      const out = evaluateRootMotion({ rootMotion: [segment] }, f);
      const p = applyEasing((f - s) / span, easing);
      expect(segmentProgress(segment, f)).toBeCloseTo(p, 12);
      const cs = toCharacterSpace(out);
      expect(cs.forward).toBeCloseTo(F * p, 12);
      expect(cs.right).toBeCloseTo(L * p, 12);
      if (easing === 'linear') {
        const a = evaluateRootMotion({ rootMotion: [segment] }, Math.floor(f));
        const b = evaluateRootMotion({ rootMotion: [segment] }, Math.floor(f) + 1);
        const t = f - Math.floor(f);
        expect(out.offset[2]).toBeCloseTo(a.offset[2] + (b.offset[2] - a.offset[2]) * t, 12);
      }
    }
  });

  it('translation-only segments superpose (overlaps simply add up)', () => {
    const r = rng(5);
    for (let i = 0; i < RUNS; i++) {
      const segs = randomSegs(r, intBetween(r, 2, 5), { yaw: false });
      const f = between(r, 0, lastEnd(segs) + 5);
      const together = evaluateRootMotion({ rootMotion: segs }, f);
      const sum = segs.map((g) => evaluateRootMotion({ rootMotion: [g] }, f).offset).reduce((acc, o) => [acc[0] + o[0], 0, acc[2] + o[2]], [0, 0, 0]);
      expect(len(sub(together.offset, sum))).toBeLessThan(1e-9);
      expect(together.yawDeg).toBe(0);
    }
  });

  it('|offset| never exceeds the summed path length Σ√(F²+L²); y is always 0', () => {
    const r = rng(6);
    for (let i = 0; i < RUNS; i++) {
      const segs = randomSegs(r, intBetween(r, 1, 5));
      const bound = segs.reduce((s, g) => s + Math.hypot(g.forwardMeters, g.lateralMeters), 0);
      for (let k = 0; k < 6; k++) {
        const out = evaluateRootMotion({ rootMotion: segs }, between(r, 0, lastEnd(segs) + 10));
        expect(len(out.offset)).toBeLessThanOrEqual(bound + 1e-6);
        expect(out.offset[1]).toBe(0);
      }
    }
  });

  it('after every segment has ended: yaw = Σ yaw, the sample is constant, and totalRootMotion equals the last frame', () => {
    const r = rng(7);
    for (let i = 0; i < RUNS; i++) {
      const segs = randomSegs(r, intBetween(r, 1, 4));
      const end = lastEnd(segs);
      const a = evaluateRootMotion({ rootMotion: segs }, end);
      const b = evaluateRootMotion({ rootMotion: segs }, end + between(r, 0.5, 200));
      expect(a.yawDeg).toBeCloseTo(segs.reduce((s, g) => s + g.yawDeg, 0), 9);
      expect(len(sub(a.offset, b.offset))).toBeLessThan(1e-9);
      const totalFrames = intBetween(r, 1, 90);
      const move = { rootMotion: segs, totalFrames };
      expect(totalRootMotion(move)).toEqual(evaluateRootMotion(move, totalFrames - 1));
      if (totalFrames - 1 >= end) expect(len(sub(totalRootMotion(move).offset, a.offset))).toBeLessThan(1e-9);
    }
  });

  it('a pure-yaw turn of θ completed first rotates everything that follows by θ', () => {
    const r = rng(8);
    for (let i = 0; i < RUNS; i++) {
      const theta = between(r, -180, 180);
      const turnEnd = intBetween(r, 1, 10);
      const turn = seg({ startFrame: 0, endFrame: turnEnd, yawDeg: theta, easing: pick(r, ROOT_MOTION_EASINGS) });
      const rest = randomSegs(r, intBetween(r, 1, 3), { minStart: turnEnd, maxStart: turnEnd + 20 });
      const f = between(r, turnEnd, lastEnd(rest) + 5);
      const turned = evaluateRootMotion({ rootMotion: [turn, ...rest] }, f);
      const plain = evaluateRootMotion({ rootMotion: rest }, f);
      expect(len(sub(turned.offset, rotate(plain.offset, theta)))).toBeLessThan(1e-9);
      expect(turned.yawDeg).toBeCloseTo(plain.yawDeg + theta, 9);
    }
  });

  it('mirror symmetry: negating lateral and yaw mirrors x and keeps z', () => {
    const r = rng(9);
    for (let i = 0; i < RUNS; i++) {
      const segs = randomSegs(r, intBetween(r, 1, 4));
      const mirrored = segs.map((g) => ({ ...g, lateralMeters: -g.lateralMeters, yawDeg: -g.yawDeg }));
      const f = between(r, 0, lastEnd(segs) + 3);
      const a = evaluateRootMotion({ rootMotion: segs }, f);
      const b = evaluateRootMotion({ rootMotion: mirrored }, f);
      expect(b.offset[0]).toBeCloseTo(-a.offset[0], 9);
      expect(b.offset[2]).toBeCloseTo(a.offset[2], 9);
      expect(b.yawDeg).toBeCloseTo(-a.yawDeg, 9);
    }
  });

  it('continuity: a tiny frame step moves the root by at most Σ √(F²+L²)·2·δ/span (max easing slope is 2)', () => {
    const r = rng(10);
    const delta = 0.01;
    for (let i = 0; i < RUNS; i++) {
      const segs = randomSegs(r, intBetween(r, 1, 4));
      const bound = segs.reduce((s, g) => s + (Math.hypot(g.forwardMeters, g.lateralMeters) * 2 * delta) / Math.max(1, Math.abs(g.endFrame - g.startFrame)), 0);
      const yawBound = segs.reduce((s, g) => s + (Math.abs(g.yawDeg) * 2 * delta) / Math.max(1, Math.abs(g.endFrame - g.startFrame)), 0);
      for (let k = 0; k < 8; k++) {
        const f = between(r, 0, lastEnd(segs));
        const a = evaluateRootMotion({ rootMotion: segs }, f);
        const b = evaluateRootMotion({ rootMotion: segs }, f + delta);
        expect(len(sub(a.offset, b.offset))).toBeLessThanOrEqual(bound + 1e-6);
        expect(Math.abs(a.yawDeg - b.yawDeg)).toBeLessThanOrEqual(yawBound + 1e-9);
      }
    }
  });

  it('progress is monotonic in the frame for every easing; segment order in the list does not matter', () => {
    const r = rng(11);
    for (let i = 0; i < RUNS; i++) {
      const g = randomSeg(r);
      let prev = -1;
      for (let f = g.startFrame - 2; f <= g.endFrame + 2; f += 0.25) {
        const p = segmentProgress(g, f);
        expect(p).toBeGreaterThanOrEqual(prev);
        expect(p >= 0 && p <= 1).toBe(true);
        prev = p;
      }
      const segs = randomSegs(r, 3);
      const f = between(r, 0, lastEnd(segs));
      const a = evaluateRootMotion({ rootMotion: segs }, f);
      const b = evaluateRootMotion({ rootMotion: [...segs].reverse() }, f);
      expect(len(sub(a.offset, b.offset))).toBeLessThan(1e-9);
      expect(a.yawDeg).toBeCloseTo(b.yawDeg, 9);
    }
  });

  it('frames before every segment start are zero motion', () => {
    const r = rng(12);
    for (let i = 0; i < RUNS; i++) {
      const segs = randomSegs(r, 3, { minStart: 10, maxStart: 30 });
      const first = Math.min(...segs.map((g) => Math.min(g.startFrame, g.endFrame)));
      const out = evaluateRootMotion({ rootMotion: segs }, between(r, 0, first));
      expect(len(out.offset)).toBe(0);
      expect(out.yawDeg).toBe(0);
    }
  });
});
