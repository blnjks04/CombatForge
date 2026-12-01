import { describe, expect, it } from 'vitest';
import type { FrameWindow, MoveData } from '../types/combat';
import { analyzeTickRate, frameDropSchedule, isTickDropped, sampledFrames } from './tickRate';

function mkMove(windows: FrameWindow[], hitboxes: MoveData['hitboxes'] = []): MoveData {
  return {
    id: 'm',
    name: 'Move',
    totalFrames: 30,
    fps: 60,
    staminaCost: 10,
    poiseDamage: 10,
    baseDamage: 20,
    hitstopFrames: 0,
    knockback: [0, 0, 2],
    motionType: 'thrust',
    windows,
    hitboxes,
    nextCombos: [],
  };
}
const active = (s: number, e: number, id = 'a'): FrameWindow => ({ id, type: 'active', startFrame: s, endFrame: e });

describe('sampledFrames', () => {
  it('60 fps samples every frame; 30 / 20 fps every 2nd / 3rd from the phase offset', () => {
    expect(sampledFrames(6, 60)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(sampledFrames(10, 30)).toEqual([0, 2, 4, 6, 8]);
    expect(sampledFrames(10, 30, 1)).toEqual([1, 3, 5, 7, 9]);
    expect(sampledFrames(10, 20, 2)).toEqual([2, 5, 8]);
  });
});

describe('analyzeTickRate', () => {
  it('60 fps: nothing can be missed, risk none', () => {
    const r = analyzeTickRate(mkMove([active(10, 10)]), { fps: 60 });
    expect(r.activeWindows[0]).toMatchObject({ minSamples: 1, canBeMissed: false });
    expect(r.risk).toBe('none');
    expect(r.reasons).toEqual([]);
  });
  it('30 fps worst case: a 1-frame active window can be skipped entirely; 2 frames are always seen once', () => {
    const one = analyzeTickRate(mkMove([active(11, 11)]), { fps: 30 });
    expect(one.activeWindows[0]).toMatchObject({ minSamples: 0, maxSamples: 1, canBeMissed: true, samplesAtPhase: 0 });
    expect(one.risk).toBe('high');
    expect(one.reasons[0]).toContain('누락');
    const two = analyzeTickRate(mkMove([active(11, 12)]), { fps: 30 });
    expect(two.activeWindows[0]).toMatchObject({ minSamples: 1, canBeMissed: false });
    expect(two.guaranteedActiveSamples).toBe(1);
    expect(two.risk).toBe('medium');
  });
  it('20 fps: 2 frames can be missed, 3 cannot; hitboxes are analysed too', () => {
    const hb = { id: 'h', name: 'Tip', shape: 'sphere' as const, startFrame: 4, endFrame: 5, position: [0, 1, 1] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], scale: [0.2, 0.2, 0.2] as [number, number, number], damageMultiplier: 1, poiseMultiplier: 1 };
    const r = analyzeTickRate(mkMove([active(10, 12)], [hb]), { fps: 20 });
    expect(r.activeWindows[0].canBeMissed).toBe(false);
    expect(r.hitboxes[0]).toMatchObject({ canBeMissed: true, minSamples: 0 });
    expect(r.risk).toBe('high');
  });
  it('sweep removes hit misses but not short cancel windows', () => {
    const m = mkMove([active(11, 11), { id: 'c', type: 'attack_cancel', startFrame: 20, endFrame: 20 }]);
    const r = analyzeTickRate(m, { fps: 30, sweep: true });
    expect(r.activeWindows[0].canBeMissed).toBe(false);
    expect(r.cancelWindows[0].canBeMissed).toBe(true);
    expect(r.risk).toBe('medium');
  });
  it('long windows at 30 fps: low risk only when the sample count depends on the phase', () => {
    expect(analyzeTickRate(mkMove([active(10, 15)]), { fps: 30 }).risk).toBe('none');
    expect(analyzeTickRate(mkMove([active(10, 14)]), { fps: 30 }).risk).toBe('low');
  });
});

describe('frame drops', () => {
  it('is deterministic per (tick, pct, seed) and close to the requested rate', () => {
    const a = frameDropSchedule(5000, 20, 7);
    expect(frameDropSchedule(5000, 20, 7)).toEqual(a);
    const rate = a.filter(Boolean).length / a.length;
    expect(rate).toBeGreaterThan(0.17);
    expect(rate).toBeLessThan(0.23);
    expect(a.slice(0, 50)).not.toEqual(frameDropSchedule(50, 20, 8));
    expect(frameDropSchedule(100, 0, 7).some(Boolean)).toBe(false);
    expect(isTickDropped(123, 20, 7)).toBe(a[123]);
  });
});
