import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { createDefaultProject } from '../../data/presets/defaultPresets';
import { createFeedbackCue, createHitbox, createMove, createRootMotionSegment, createWindow } from '../../lib/factories';
import { computeHitEvents } from './hits';
import { activeSparkBursts, layoutSparkBursts, sparkParticlePosition } from './cueSparks';
import { formatRootMotionReadout, hasRootMotion, rootMotionMatrix, withRootMotion } from './rootMotionFrame';
import { getViewportHitEvents } from './useViewportData';
import { computePose } from './pose';

const rig = { mode: 'procedural' as const, model: null, activeClipName: null };

/** A thrust whose hitbox starts out of range (dummy front surface at z = 1.25). */
function lunge(forward: number) {
  return createMove({
    id: 'mv_lunge',
    totalFrames: 40,
    windows: [createWindow('startup', 0, 11), createWindow('active', 12, 17), createWindow('recovery', 18, 39)],
    hitboxes: [createHitbox({ id: 'hb', shape: 'sphere', position: [0, 1.1, 0.6], scale: [0.2, 0.2, 0.2], startFrame: 12, endFrame: 17 })],
    rootMotion: forward ? [createRootMotionSegment({ id: 'rm', startFrame: 2, endFrame: 14, forwardMeters: forward, easing: 'linear' })] : [],
  });
}

describe('root motion frame', () => {
  it('hasRootMotion ignores empty / all-zero segments', () => {
    expect(hasRootMotion(createMove({ rootMotion: [] }))).toBe(false);
    expect(hasRootMotion(createMove({ rootMotion: [createRootMotionSegment({ forwardMeters: 0 })] }))).toBe(false);
    expect(hasRootMotion(createMove({ rootMotion: [createRootMotionSegment({ forwardMeters: 0, yawDeg: 30 })] }))).toBe(true);
    expect(hasRootMotion(undefined)).toBe(false);
  });

  it('rootMotionMatrix = translate(offset) x rotateY(-yaw): yaw right turns +Z toward -X', () => {
    const m = rootMotionMatrix({ offset: [0, 0, 1], yawDeg: 90 });
    const fwd = new Vector3(0, 0, 1).applyMatrix4(m);
    expect(fwd.x).toBeCloseTo(-1, 9);
    expect(fwd.z).toBeCloseTo(1, 9);
  });

  it('withRootMotion keeps the fast path for moves without root motion', () => {
    const frames = withRootMotion(lunge(0), undefined);
    expect(frames).toBeUndefined();
    expect(withRootMotion(lunge(1), undefined, false)).toBeUndefined();
  });

  it('a lunge that moves into range registers the hit only with root motion', () => {
    const still = lunge(0);
    expect(computeHitEvents(still, {}, undefined, withRootMotion(still, undefined))).toHaveLength(0);
    const move = lunge(0.9);
    const events = computeHitEvents(move, {}, undefined, withRootMotion(move, undefined));
    expect(events).toHaveLength(1);
    // reach grows with the lunge: first contact lies inside the hitbox range, point on the dummy
    expect(events[0].contactFrame).toBeGreaterThanOrEqual(12);
    expect(events[0].contactFrame).toBeLessThanOrEqual(17);
    expect(events[0].point[2]).toBeGreaterThan(1.2);
    expect(events[0].point[2]).toBeLessThan(1.6);
    // in-place preview (toggle off) is consistent with what is drawn: no hit
    expect(getViewportHitEvents(move, {}, rig, false)).toHaveLength(0);
    expect(getViewportHitEvents(move, {}, rig, true)).toHaveLength(1);
  });

  it('composes bone / socket attach frames with root motion (no double transform)', () => {
    const move = lunge(0.5);
    const hb = move.hitboxes[0];
    const attach = () => () => rootMotionMatrix({ offset: [0.1, 0, 0], yawDeg: 0 });
    const world = withRootMotion(move, attach)!(hb)!;
    const p = new Vector3(0, 0, 0).applyMatrix4(world(14)!);
    expect(p.x).toBeCloseTo(0.1, 9);
    expect(p.z).toBeCloseTo(0.5, 9);
  });

  it('every preset move that hit in place still hits with its demo root motion', () => {
    const project = createDefaultProject();
    for (const w of project.weapons)
      for (const m of w.moves) {
        const inPlace = getViewportHitEvents(m, {}, rig, false);
        const moving = getViewportHitEvents(m, {}, rig, true);
        expect(moving.length, `${m.id} hit count with root motion`).toBe(inPlace.length);
      }
  });

  it('formats the ruler readout', () => {
    expect(formatRootMotionReadout({ offset: [0, 0, 1.2], yawDeg: 15.2 })).toBe('1.20 m · 15°');
    expect(formatRootMotionReadout({ offset: [0, 0, 0], yawDeg: -0.2 })).toBe('0.00 m · 0°');
  });

  it('dodge poses roll in place when the move authors root translation', () => {
    const base = { motionType: 'dodge' as const, totalFrames: 40, hitboxes: [], windows: [createWindow('startup', 0, 3), createWindow('recovery', 4, 39), createWindow('iframe', 4, 16)] };
    const baked = computePose(createMove(base), 30).rootOffset;
    expect(Math.hypot(baked[0], baked[2])).toBeGreaterThan(0.5);
    const inPlace = computePose(createMove({ ...base, rootMotion: [createRootMotionSegment({ forwardMeters: 2 })] }), 30).rootOffset;
    expect(inPlace[0]).toBe(0);
    expect(inPlace[2]).toBe(0);
    expect(inPlace[1]).toBeCloseTo(baked[1], 9);
  });
});

describe('vfx_spark bursts', () => {
  it('snaps to a nearby hit point, otherwise uses the weapon tip moved by root motion', () => {
    const move = { ...lunge(0.9), feedbackCues: [createFeedbackCue({ id: 'c1', type: 'vfx_spark', frame: 13, intensity: 1 }), createFeedbackCue({ id: 'c2', type: 'vfx_spark', frame: 30 })] };
    const hits = getViewportHitEvents(move, {}, rig, true);
    const weapon = createDefaultProject().weapons[0];
    const bursts = layoutSparkBursts(move, { weapon, procedural: true, hits, rootMotion: true });
    expect(bursts.map((b) => b.cueId)).toEqual(['c1', 'c2']);
    if (Math.abs(hits[0].contactFrame - 13) <= 2) expect(bursts[0].origin).toEqual(hits[0].point);
    // frame 30: tip in front of the character, carried 0.9 m forward by the lunge
    const still = layoutSparkBursts(move, { weapon, procedural: true, rootMotion: false });
    expect(bursts[1].origin[2] - still[1].origin[2]).toBeCloseTo(0.9, 6);
  });

  it('is visible only during its duration and deterministic', () => {
    const move = { ...lunge(0), feedbackCues: [createFeedbackCue({ id: 'c', type: 'vfx_spark', frame: 10, durationFrames: 6 })] };
    const [b] = layoutSparkBursts(move, { procedural: false });
    expect(activeSparkBursts([b], 9)).toHaveLength(0);
    expect(activeSparkBursts([b], 10)[0].age).toBe(0);
    expect(activeSparkBursts([b], 15)).toHaveLength(1);
    expect(activeSparkBursts([b], 16)).toHaveLength(0);
    expect(sparkParticlePosition(b, 3, 4)).toEqual(sparkParticlePosition(b, 3, 4));
    expect(sparkParticlePosition(b, 3, 0)).toEqual(b.origin);
  });
});
