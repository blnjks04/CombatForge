import { describe, expect, it } from 'vitest';
import type { FeedbackCue } from '../../types/combat';
import { evaluateCameraShake, getShakeTrauma, SHAKE_DEFAULT_DURATION, smoothNoise, ZERO_SHAKE } from './cameraShake';

const cue = (p: Partial<FeedbackCue>): FeedbackCue => ({ id: 'c', frame: 10, type: 'camera_shake', intensity: 1, ...p });
const mv = (feedbackCues: FeedbackCue[] | undefined, hitstopFrames = 4) => ({ feedbackCues, hitstopFrames });

describe('evaluateCameraShake', () => {
  it('is zero without cues / impacts and outside cue durations', () => {
    expect(evaluateCameraShake(mv(undefined), 5)).toEqual(ZERO_SHAKE);
    const m = mv([cue({ durationFrames: 8 })]);
    expect(evaluateCameraShake(m, 9)).toEqual(ZERO_SHAKE);
    expect(evaluateCameraShake(m, 18)).toEqual(ZERO_SHAKE);
    expect(evaluateCameraShake(m, 200)).toEqual(ZERO_SHAKE);
    // SFX cues never shake
    expect(evaluateCameraShake(mv([cue({ type: 'sfx_impact' })]), 10)).toEqual(ZERO_SHAKE);
  });

  it('starts at the cue frame and decays to zero (default duration)', () => {
    const m = mv([cue({ intensity: 0.8 })]);
    expect(evaluateCameraShake(m, 10).trauma).toBeCloseTo(0.8, 12);
    let prev = Infinity;
    for (let f = 10; f < 10 + SHAKE_DEFAULT_DURATION; f++) {
      const t = evaluateCameraShake(m, f).trauma;
      expect(t).toBeLessThan(prev);
      expect(t).toBeGreaterThan(0);
      prev = t;
    }
    expect(evaluateCameraShake(m, 10 + SHAKE_DEFAULT_DURATION)).toEqual(ZERO_SHAKE);
  });

  it('amplitude grows with trauma² and stays small', () => {
    const peak = (i: number) => {
      let mx = 0;
      for (let f = 10; f < 22; f += 0.25) {
        const s = evaluateCameraShake(mv([cue({ intensity: i })]), f, { seed: 3 });
        mx = Math.max(mx, ...s.offset.map(Math.abs), ...s.rotation.map(Math.abs));
      }
      return mx;
    };
    expect(peak(1)).toBeGreaterThan(peak(0.5) * 2.5);
    expect(peak(1)).toBeLessThan(0.1);
  });

  it('is deterministic per seed and smooth', () => {
    const m = mv([cue({ intensity: 1, durationFrames: 30 })]);
    expect(evaluateCameraShake(m, 14.5, { seed: 7 })).toEqual(evaluateCameraShake(m, 14.5, { seed: 7 }));
    expect(evaluateCameraShake(m, 14.5, { seed: 7 })).not.toEqual(evaluateCameraShake(m, 14.5, { seed: 8 }));
    // continuity: tiny frame step -> tiny change
    const a = evaluateCameraShake(m, 15, { seed: 7 }).offset[0];
    const b = evaluateCameraShake(m, 15.01, { seed: 7 }).offset[0];
    expect(Math.abs(a - b)).toBeLessThan(0.002);
    for (let t = 0; t < 20; t += 0.37) {
      const n = smoothNoise(t, 5);
      expect(n).toBeGreaterThanOrEqual(-1);
      expect(n).toBeLessThanOrEqual(1);
    }
  });

  it('scale multiplies the shake and 0 disables it', () => {
    const m = mv([cue({ intensity: 1 })]);
    const one = evaluateCameraShake(m, 12, { seed: 2 });
    const half = evaluateCameraShake(m, 12, { seed: 2, scale: 0.5 });
    expect(half.offset[0]).toBeCloseTo(one.offset[0] * 0.5, 12);
    expect(half.rotation[2]).toBeCloseTo(one.rotation[2] * 0.5, 12);
    expect(evaluateCameraShake(m, 12, { scale: 0 })).toEqual(ZERO_SHAKE);
  });

  it('impact frames add trauma scaled by hitstop and decay', () => {
    expect(getShakeTrauma(mv([], 0), 20, [20])).toBeGreaterThan(0);
    expect(getShakeTrauma(mv([], 10), 20, [20])).toBeGreaterThan(getShakeTrauma(mv([], 0), 20, [20]));
    expect(getShakeTrauma(mv([], 4), 19, [20])).toBe(0);
    expect(evaluateCameraShake(mv([], 4), 200, { impactFrames: [20] })).toEqual(ZERO_SHAKE);
    // stacking clamps at 1
    expect(getShakeTrauma(mv([cue({ intensity: 2, frame: 20 })], 30), 20, [20, 20])).toBe(1);
  });
});
