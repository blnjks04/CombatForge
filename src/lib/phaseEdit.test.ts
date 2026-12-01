import { describe, expect, it } from 'vitest';
import type { FrameWindow, FrameWindowType, MoveData } from '../types/combat';
import { applyTotalFrames } from './frames';
import { getPhaseLength, getPhaseSpan, insertFrames, removeFrames, resizePhase, retimeFromSnapshot, setPhaseLength } from './phaseEdit';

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
const int = (r: Rand, a: number, b: number) => a + Math.floor(r() * (b - a + 1));

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object') {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

const w = (id: string, type: FrameWindowType, s: number, e: number): FrameWindow => ({ id, type, startFrame: s, endFrame: e });
const hb = (id: string, s: number, e: number) => ({
  id,
  name: id,
  shape: 'sphere' as const,
  startFrame: s,
  endFrame: e,
  position: [0, 1, 1] as [number, number, number],
  rotation: [0, 0, 0] as [number, number, number],
  scale: [0.3, 0.3, 0.3] as [number, number, number],
  damageMultiplier: 1,
  poiseMultiplier: 1,
});

function base(total: number, p: Partial<MoveData> = {}): MoveData {
  return {
    id: 'm',
    name: 'Move',
    totalFrames: total,
    fps: 60,
    staminaCost: 10,
    poiseDamage: 10,
    baseDamage: 20,
    hitstopFrames: 4,
    knockback: [0, 0, 2],
    motionType: 'horizontal_slash',
    windows: [],
    hitboxes: [],
    nextCombos: [],
    ...p,
  };
}

/** A random but valid move using every frame-ranged field. */
function randomMove(r: Rand, total = int(r, 10, 120)): MoveData {
  const last = total - 1;
  const range = () => {
    const s = int(r, 0, last);
    return [s, Math.min(last, s + int(r, 0, 15))] as const;
  };
  const types: FrameWindowType[] = ['startup', 'active', 'recovery', 'dodge_cancel', 'attack_cancel', 'hyper_armor', 'iframe', 'move_cancel'];
  const ws = Array.from({ length: int(r, 0, 6) }, (_, i) => {
    const [s, e] = range();
    return w(`w${i}`, types[int(r, 0, types.length - 1)], s, e);
  });
  return base(total, {
    windows: ws,
    hitboxes: Array.from({ length: int(r, 0, 3) }, (_, i) => {
      const [s, e] = range();
      return hb(`h${i}`, s, e);
    }),
    rootMotion: Array.from({ length: int(r, 0, 2) }, (_, i) => {
      const [s, e] = range();
      return { id: `rm${i}`, startFrame: s, endFrame: e, forwardMeters: 1, lateralMeters: 0, yawDeg: 0, easing: 'linear' as const };
    }),
    feedbackCues: Array.from({ length: int(r, 0, 4) }, (_, i) => ({ id: `c${i}`, frame: int(r, 0, last), type: 'sfx_swing' as const, intensity: 1 })),
    animSpeed: Array.from({ length: int(r, 0, 2) }, (_, i) => {
      const [s, e] = range();
      return { id: `as${i}`, startFrame: s, endFrame: e, rate: 1.5 };
    }),
    hurtboxWindows: Array.from({ length: int(r, 0, 2) }, (_, i) => {
      const [s, e] = range();
      return { id: `hw${i}`, startFrame: s, endFrame: e, heightScale: 0.5, radiusScale: 1 };
    }),
    charge: { holdFrame: int(r, 0, last), maxHoldFrames: 60, damageScaleMax: 1.8, poiseScaleMax: 1.6, staminaPerSec: 10 },
    targeting: (() => {
      const [s, e] = range();
      return { turnRateDegPerSec: 360, trackUntilFrame: int(r, 0, last), warp: { startFrame: s, endFrame: e, maxMeters: 3, stopDistance: 1.2 } };
    })(),
    nextCombos: Array.from({ length: int(r, 0, 3) }, (_, i) => ({
      id: `l${i}`,
      targetMoveId: 'x',
      input: 'light' as const,
      ...(r() < 0.6 ? { cancelFrame: int(r, 1, total) } : {}),
    })),
  });
}

/** Every range / point of the move lies inside [0, totalFrames-1] (cancel boundaries in [1, totalFrames]). */
function expectValid(m: MoveData) {
  const last = m.totalFrames - 1;
  const ranges = [...m.windows, ...m.hitboxes, ...(m.rootMotion ?? []), ...(m.animSpeed ?? []), ...(m.hurtboxWindows ?? [])];
  if (m.targeting?.warp) ranges.push(m.targeting.warp as unknown as FrameWindow);
  for (const x of ranges) {
    expect(x.startFrame).toBeGreaterThanOrEqual(0);
    expect(x.startFrame).toBeLessThanOrEqual(x.endFrame);
    expect(x.endFrame).toBeLessThanOrEqual(last);
  }
  for (const c of m.feedbackCues ?? []) expect(c.frame >= 0 && c.frame <= last).toBe(true);
  if (m.charge) expect(m.charge.holdFrame >= 0 && m.charge.holdFrame <= last).toBe(true);
  if (m.targeting) expect(m.targeting.trackUntilFrame >= 0 && m.targeting.trackUntilFrame <= last).toBe(true);
  for (const l of m.nextCombos) if (l.cancelFrame !== undefined) expect(l.cancelFrame >= 1 && l.cancelFrame <= m.totalFrames).toBe(true);
}

describe('retimeFromSnapshot (safe Total Frames)', () => {
  const original = deepFreeze(
    base(62, {
      windows: [w('su', 'startup', 0, 11), w('ac', 'active', 12, 15), w('rc', 'recovery', 16, 61), w('at', 'attack_cancel', 30, 61), w('dc', 'dodge_cancel', 20, 40)],
      hitboxes: [hb('h', 12, 15)],
      feedbackCues: [{ id: 'c', frame: 50, type: 'sfx_swing', intensity: 1 }],
      nextCombos: [{ id: 'l', targetMoveId: 'x', input: 'light', cancelFrame: 62 }],
    }),
  );
  it('62 → 8 → 80 during one gesture keeps every window (anchored ranges follow the end)', () => {
    let current = original;
    for (const typed of [6, 8, 80]) current = retimeFromSnapshot(original, typed);
    expect(current.totalFrames).toBe(80);
    expect(current.windows).toEqual([w('su', 'startup', 0, 11), w('ac', 'active', 12, 15), w('rc', 'recovery', 16, 79), w('at', 'attack_cancel', 30, 79), w('dc', 'dodge_cancel', 20, 40)]);
    expect(current.hitboxes[0]).toMatchObject({ startFrame: 12, endFrame: 15 });
    expect(current.feedbackCues![0].frame).toBe(50);
    expect(current.nextCombos[0].cancelFrame).toBe(80);
    expectValid(current);
    // back to the original length → the original, exactly
    expect(retimeFromSnapshot(original, 62)).toEqual(original);
  });
  it('the old destructive chain loses data (why the snapshot matters)', () => {
    const m = structuredClone(original) as MoveData;
    applyTotalFrames(m, 8);
    applyTotalFrames(m, 80);
    expect(m.windows.map((x) => x.id)).toEqual(['su']);
  });
  it('intermediate short value is valid on its own', () => {
    const short = retimeFromSnapshot(original, 8);
    expect(short.windows).toEqual([w('su', 'startup', 0, 7)]);
    expect(short.hitboxes[0]).toMatchObject({ startFrame: 7, endFrame: 7 });
    expect(short.feedbackCues![0].frame).toBe(7);
    expectValid(short);
  });
  it('equals applyTotalFrames on windows / hitboxes / cancel overrides (seeded property)', () => {
    const r = rng(3);
    for (let run = 0; run < 200; run++) {
      const m = randomMove(r);
      for (const l of m.nextCombos) if (l.cancelFrame === m.totalFrames) delete l.cancelFrame; // the one documented difference
      const next = int(r, -5, 160);
      const ours = retimeFromSnapshot(deepFreeze(structuredClone(m)), next);
      const ref = structuredClone(m) as MoveData;
      applyTotalFrames(ref, next);
      expect(ours.totalFrames).toBe(ref.totalFrames);
      expect(ours.windows).toEqual(ref.windows);
      expect(ours.hitboxes).toEqual(ref.hitboxes);
      expect(ours.nextCombos).toEqual(ref.nextCombos);
      expectValid(ours);
    }
  });
});

describe('insertFrames / removeFrames', () => {
  it('insert then remove at the same place is the identity (seeded property), results stay valid', () => {
    const r = rng(5);
    for (let run = 0; run < 300; run++) {
      const m = deepFreeze(randomMove(r));
      const at = int(r, 0, m.totalFrames);
      const n = int(r, 1, 20);
      const grown = insertFrames(m, at, n);
      expect(grown.totalFrames).toBe(m.totalFrames + n);
      expectValid(grown);
      expect(removeFrames(grown, at, n)).toEqual(m);
    }
  });
  it('remove: trims overlapping ranges, drops ranges entirely inside, keeps points', () => {
    const m = base(30, {
      windows: [w('a', 'active', 5, 12), w('in', 'hyper_armor', 9, 11), w('b', 'recovery', 13, 29)],
      feedbackCues: [{ id: 'c', frame: 10, type: 'sfx_swing', intensity: 1 }],
      nextCombos: [{ id: 'l', targetMoveId: 'x', input: 'light', cancelFrame: 11 }],
    });
    const out = removeFrames(m, 8, 4); // frames 8..11
    expect(out.totalFrames).toBe(26);
    expect(out.windows).toEqual([w('a', 'active', 5, 8), w('b', 'recovery', 9, 25)]);
    expect(out.feedbackCues![0].frame).toBe(8);
    expect(out.nextCombos[0].cancelFrame).toBe(8);
    expectValid(out);
  });
  it('insert stretches a range that straddles the insertion point and shifts later ones', () => {
    const out = insertFrames(base(20, { windows: [w('a', 'active', 5, 9), w('b', 'recovery', 10, 19)] }), 7, 3);
    expect(out.windows).toEqual([w('a', 'active', 5, 12), w('b', 'recovery', 13, 22)]);
  });
  it('never mutates its (frozen) input and respects MAX_TOTAL_FRAMES', () => {
    const m = deepFreeze(base(598, { windows: [w('a', 'active', 0, 597)] }));
    const out = insertFrames(m, 10, 50);
    expect(out.totalFrames).toBe(600);
    expect(m.totalFrames).toBe(598);
    expect(removeFrames(base(1), 0, 5).totalFrames).toBe(1);
  });
});

describe('resizePhase', () => {
  const classic = () =>
    base(40, {
      windows: [w('su', 'startup', 0, 9), w('ac', 'active', 10, 13), w('rc', 'recovery', 14, 39), w('at', 'attack_cancel', 20, 39), w('ha', 'hyper_armor', 10, 13)],
      hitboxes: [hb('h', 10, 13)],
      feedbackCues: [{ id: 'c', frame: 16, type: 'sfx_impact', intensity: 1 }],
    });
  it('growing the active phase stretches what ends on it and ripples the rest', () => {
    const out = resizePhase(classic(), 'active', 3);
    expect(out.totalFrames).toBe(43);
    expect(out.windows).toEqual([w('su', 'startup', 0, 9), w('ac', 'active', 10, 16), w('rc', 'recovery', 17, 42), w('at', 'attack_cancel', 23, 42), w('ha', 'hyper_armor', 10, 16)]);
    expect(out.hitboxes[0]).toMatchObject({ startFrame: 10, endFrame: 16 });
    expect(out.feedbackCues![0].frame).toBe(19);
  });
  it('shrinking startup removes its last frames; a phase keeps at least one frame', () => {
    const out = resizePhase(classic(), 'startup', -4);
    expect(getPhaseSpan(out, 'startup')).toEqual({ startFrame: 0, endFrame: 5, derived: false });
    expect(getPhaseSpan(out, 'active')).toMatchObject({ startFrame: 6, endFrame: 9 });
    expect(getPhaseLength(resizePhase(classic(), 'startup', -100), 'startup')).toBe(1);
    expect(getPhaseLength(setPhaseLength(classic(), 'recovery', 10), 'recovery')).toBe(10);
  });
  it('several active windows form one span; missing phases are derived or left alone (no throw)', () => {
    const multi = base(30, { windows: [w('a1', 'active', 5, 7), w('a2', 'active', 12, 14)], hitboxes: [hb('h1', 5, 7), hb('h2', 12, 14)] });
    expect(getPhaseSpan(multi, 'active')).toEqual({ startFrame: 5, endFrame: 14, derived: false });
    expect(getPhaseSpan(multi, 'startup')).toEqual({ startFrame: 0, endFrame: 4, derived: true });
    expect(getPhaseSpan(multi, 'recovery')).toEqual({ startFrame: 15, endFrame: 29, derived: true });
    const grown = resizePhase(multi, 'active', 2);
    expect(grown.windows).toEqual([w('a1', 'active', 5, 7), w('a2', 'active', 12, 16)]);
    expect(resizePhase(multi, 'startup', 3).windows).toEqual([w('a1', 'active', 8, 10), w('a2', 'active', 15, 17)]);
    const empty = base(10);
    expect(getPhaseSpan(empty, 'active')).toBeNull();
    expect(resizePhase(empty, 'recovery', 5)).toEqual(empty);
  });
  it('+n then −n is the identity (seeded property)', () => {
    const r = rng(9);
    for (let run = 0; run < 200; run++) {
      const m = deepFreeze(randomMove(r));
      for (const phase of ['startup', 'active', 'recovery'] as const) {
        const n = int(r, 1, 12);
        const before = getPhaseLength(m, phase);
        const grown = resizePhase(m, phase, n);
        expectValid(grown);
        if (before > 0) expect(getPhaseLength(grown, phase)).toBe(before + n);
        expect(resizePhase(grown, phase, -n)).toEqual(m);
      }
    }
  });
});
