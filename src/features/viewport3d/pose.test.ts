import { describe, expect, it } from 'vitest';
import type { FrameWindow, MotionType, MoveData } from '../../types/combat';
import { MOTION_TYPES } from '../../lib/constants';
import { IDLE_POSE, JOINT_NAMES, type Pose, computePose, getMotionSample, getMotionTiming, samplePoseAt } from './pose';
import { getBladeSegment, getBodyMinY } from './skeleton';

let wid = 0;
const w = (type: FrameWindow['type'], startFrame: number, endFrame: number): FrameWindow => ({ id: `w${wid++}`, type, startFrame, endFrame });

function move(partial: Partial<MoveData> = {}): MoveData {
  return {
    id: 'mv',
    name: 'Test',
    totalFrames: 40,
    fps: 60,
    staminaCost: 10,
    poiseDamage: 10,
    baseDamage: 40,
    hitstopFrames: 4,
    knockback: [0, 0.5, 2],
    motionType: 'horizontal_slash',
    windows: [w('startup', 0, 11), w('active', 12, 17), w('recovery', 18, 39)],
    hitboxes: [],
    nextCombos: [],
    ...partial,
  };
}

function flatten(p: Pose): number[] {
  return [...p.rootOffset, p.rootYaw, p.rootPitch, ...JOINT_NAMES.flatMap((n) => p.joints[n])];
}

function maxDiff(a: Pose, b: Pose): number {
  const fa = flatten(a);
  const fb = flatten(b);
  return Math.max(...fa.map((v, i) => Math.abs(v - fb[i])));
}

describe('getMotionTiming', () => {
  it('reads the first startup/active/recovery windows', () => {
    expect(getMotionTiming(move())).toMatchObject({ startupStart: 0, activeStart: 12, activeEnd: 17, recoveryEnd: 39, hasActiveWindow: true });
  });
  it('multi-hit moves swing from the first active start to the last active end', () => {
    const m = move({ windows: [w('startup', 0, 5), w('active', 6, 8), w('active', 11, 13), w('recovery', 14, 39)] });
    expect(getMotionTiming(m)).toMatchObject({ activeStart: 6, activeEnd: 13 });
  });
  it('falls back sensibly when windows are missing', () => {
    const none = getMotionTiming(move({ windows: [] }));
    expect(none.hasActiveWindow).toBe(false);
    expect(none.activeStart).toBeGreaterThan(0);
    expect(none.activeEnd).toBeGreaterThan(none.activeStart);
    expect(none.recoveryEnd).toBe(39);
    const onlyStartup = getMotionTiming(move({ windows: [w('startup', 0, 9)] }));
    expect(onlyStartup.activeStart).toBe(10);
    // dodge without active window: the i-frame window is the action span
    const roll = getMotionTiming(move({ motionType: 'dodge', windows: [w('startup', 0, 3), w('recovery', 4, 39), w('iframe', 4, 16)] }));
    expect(roll).toMatchObject({ activeStart: 4, activeEnd: 16, hasActiveWindow: false });
  });
  it('clamps out-of-range / inverted windows into the move', () => {
    const t = getMotionTiming(move({ totalFrames: 20, windows: [w('active', 30, 50), w('recovery', 10, 5)] }));
    expect(t.activeStart).toBeLessThanOrEqual(19);
    expect(t.activeEnd).toBeLessThanOrEqual(19);
    expect(t.activeEnd).toBeGreaterThanOrEqual(t.activeStart);
    expect(t.recoveryEnd).toBeGreaterThanOrEqual(t.activeEnd);
  });
});

describe('getMotionSample (phase mapping)', () => {
  const m = move();
  it('maps frames to startup -> active -> recovery -> idle with monotonic u', () => {
    expect(getMotionSample(m, 0)).toMatchObject({ phase: 'startup', u: 0 });
    expect(getMotionSample(m, 6).phase).toBe('startup');
    expect(getMotionSample(m, 12)).toMatchObject({ phase: 'active', u: 1 });
    expect(getMotionSample(m, 17)).toMatchObject({ phase: 'active', u: 2 });
    expect(getMotionSample(m, 18).phase).toBe('recovery');
    expect(getMotionSample(m, 39)).toMatchObject({ phase: 'recovery', u: 4 });
    let prev = -1;
    for (let f = 0; f <= 39; f += 0.25) {
      const s = getMotionSample(m, f);
      expect(s.u).toBeGreaterThanOrEqual(prev);
      expect(s.progress).toBeGreaterThanOrEqual(0);
      expect(s.progress).toBeLessThanOrEqual(1);
      prev = s.u;
    }
  });
  it('frames before a late startup and after recovery are idle', () => {
    const late = move({ windows: [w('startup', 5, 11), w('active', 12, 17), w('recovery', 18, 30)] });
    expect(getMotionSample(late, 2)).toMatchObject({ phase: 'idle', u: 0 });
    expect(getMotionSample(late, 35)).toMatchObject({ phase: 'idle', u: 4 });
  });
});

describe('computePose', () => {
  it('is deterministic: same (move, frame) gives identical output, independent of call order', () => {
    const m = move();
    const a = computePose(m, 14);
    computePose(m, 30);
    computePose(move({ motionType: 'spin' }), 14);
    const b = computePose(m, 14);
    expect(b).toEqual(a);
    expect(computePose(structuredClone(m), 14)).toEqual(a);
  });

  it('frame 0 is (near) the combat idle for every motion type', () => {
    for (const mt of MOTION_TYPES) {
      const p = computePose(move({ motionType: mt }), 0);
      const d = maxDiff(p, IDLE_POSE);
      // dodge snaps the root to the ground: allow a tiny vertical correction
      expect(d).toBeLessThan(mt === 'dodge' ? 0.06 : 1e-9);
    }
  });

  it('produces finite values for every motion type, every (sub)frame and degenerate moves', () => {
    const variants: Partial<MoveData>[] = [
      {},
      { windows: [] },
      { totalFrames: 1, windows: [w('active', 0, 0)] },
      { totalFrames: 3, windows: [w('startup', 0, 0), w('active', 1, 1), w('recovery', 2, 2)] },
      { windows: [w('active', 0, 39)] },
      { windows: [w('recovery', 0, 39)] },
    ];
    for (const mt of MOTION_TYPES as readonly MotionType[]) {
      for (const v of variants) {
        const m = move({ ...v, motionType: mt });
        for (let f = -2; f <= m.totalFrames + 2; f += 0.5) {
          const values = flatten(computePose(m, f));
          expect(values.every(Number.isFinite)).toBe(true);
        }
      }
      expect(flatten(computePose(move({ motionType: mt }), Number.NaN)).every(Number.isFinite)).toBe(true);
    }
  });

  it('active end returns to idle after recovery (spin ends a full turn around)', () => {
    for (const mt of MOTION_TYPES) {
      const p = computePose(move({ motionType: mt }), 39);
      const idleYaw = mt === 'spin' ? Math.PI * 2 : 0;
      for (const n of JOINT_NAMES) expect(p.joints[n]).toEqual(IDLE_POSE.joints[n]);
      expect(p.rootYaw).toBeCloseTo(idleYaw);
    }
  });

  it('motion families have their signature movement', () => {
    const at = (mt: MotionType, f: number) => computePose(move({ motionType: mt }), f);
    // spin: full 360 yaw during active
    expect(at('spin', 17).rootYaw).toBeCloseTo(Math.PI * 2, 5);
    expect(at('spin', 12).rootYaw).toBeLessThan(0); // counter-rotation wind-up
    // thrust: lunge forward (+Z root translation)
    expect(at('thrust', 17).rootOffset[2]).toBeGreaterThan(0.2);
    expect(at('thrust', 12).rootOffset[2]).toBeLessThan(0); // pull back
    // vertical slam: hand overhead at wind-up, low at the slam with bent knees
    const windup = getBladeSegment(at('vertical_slam', 12), 'R', 0, 0)[0];
    const slam = getBladeSegment(at('vertical_slam', 17), 'R', 0, 0)[0];
    expect(windup.y).toBeGreaterThan(1.6);
    expect(slam.y).toBeLessThan(0.9);
    expect(at('vertical_slam', 17).joints.kneeL[0]).toBeGreaterThan(0.8);
    // horizontal slash: torso twists from right (negative yaw) to left (positive yaw), hand sweeps -X -> +X
    expect(at('horizontal_slash', 12).joints.spine[1]).toBeLessThan(0);
    expect(at('horizontal_slash', 17).joints.spine[1]).toBeGreaterThan(0);
    expect(getBladeSegment(at('horizontal_slash', 12), 'R', 0, 0)[0].x).toBeLessThan(0);
    expect(getBladeSegment(at('horizontal_slash', 17), 'R', 0, 0)[0].x).toBeGreaterThan(0);
    // dodge: rolls a full turn and travels
    const roll = at('dodge', 17);
    expect(roll.rootPitch).toBeCloseTo(Math.PI * 2, 5);
    expect(Math.hypot(roll.rootOffset[0], roll.rootOffset[2])).toBeGreaterThan(1);
  });

  it('dodge keeps the rolling body on the ground', () => {
    const m = move({ motionType: 'dodge' });
    for (let f = 0; f <= 39; f += 0.5) expect(getBodyMinY(computePose(m, f))).toBeCloseTo(0, 6);
  });

  it('is continuous when scrubbing (no pops between adjacent sub-frames)', () => {
    for (const mt of MOTION_TYPES) {
      const m = move({ motionType: mt });
      let prev = computePose(m, 0);
      for (let f = 0.25; f <= 39; f += 0.25) {
        const p = computePose(m, f);
        expect(maxDiff(p, prev)).toBeLessThan(0.9);
        prev = p;
      }
    }
  });

  it('samplePoseAt hits the idle key exactly at u=0 and u=4', () => {
    expect(maxDiff(samplePoseAt('thrust', 0), IDLE_POSE)).toBe(0);
    expect(maxDiff(samplePoseAt('thrust', 4), IDLE_POSE)).toBe(0);
  });
});
