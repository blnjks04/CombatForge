// @vitest-environment node
/**
 * Headless motion intake in real Node (no DOM): reading, root motion extraction against ground truth (incl. a right
 * turn and a rightward step, centimeters / scaled armature, another facing axis, hips fallback, in place) and the
 * swing proposal against the known peak.
 */
import { describe, expect, it } from 'vitest';
import { evaluateRootMotion } from '../../features/feel/rootMotion';
import { buildSampleGlb } from '../../features/viewport3d/sampleRig';
import { createMove, createWindow, createHitbox } from '../factories';
import { normalizeMove } from '../projectIO';
import { analyzeClip, describeMotionAsset, extractClipRootMotion, fitMoveToClip, MotionIntakeError, readMotionAsset } from './motionAsset';
import { buildFixtureGlb, STEP_TURN_FRAMES, STEP_TURN_TRUTH, SWING_PEAK_FRAME } from './testGlb';

describe('headless GLB reading (Node, no DOM)', () => {
  it('runs without a DOM', () => {
    expect(typeof (globalThis as { document?: unknown }).document).toBe('undefined');
    expect(typeof (globalThis as { self?: unknown }).self).toBe('undefined');
  });

  it('reads a textured GLB: skeleton, clips, frames at 60 fps', async () => {
    const asset = await readMotionAsset(buildFixtureGlb({ texture: true }), 'fixture.glb');
    expect(asset.texturesSkipped).toBeGreaterThan(0);
    const d = describeMotionAsset(asset);
    expect(d.boundsSource).toBe('mesh');
    expect(d.fitScale).toBeCloseTo(1, 5);
    const names = d.bones.map((b) => b.name);
    expect(names).toEqual(expect.arrayContaining(['Armature', 'root', 'pelvis', 'spine_01', 'upperarm_l', 'upperarm_r', 'lowerarm_r', 'hand_r']));
    expect(d.bones.find((b) => b.name === 'hand_r')).toMatchObject({ parent: 'lowerarm_r', isBone: true });
    expect(d.bones.find((b) => b.name === 'pelvis')!.rest.t).toEqual([0, 0.95, 0]);
    const clips = Object.fromEntries(d.clips.map((c) => [c.name, c]));
    expect(clips.StepTurn).toMatchObject({ durationSec: 1, frames: 60 });
    expect(clips.StepTurn.animatedBones).toEqual(['root', 'upperarm_r']);
    expect(clips.Swing.animatedBones).toEqual(['upperarm_r']);
    expect(d.tipBone).toBe('hand_r');
  });

  it('reads the viewport sample rig the same way the viewport names it', async () => {
    const asset = await readMotionAsset(buildSampleGlb(), 'sample.glb');
    const d = describeMotionAsset(asset);
    expect(d.bones.filter((b) => b.isBone).map((b) => b.name)).toEqual(['pelvis', 'spine_01', 'upperarm_r', 'lowerarm_r', 'hand_r']);
    expect(d.clips.map((c) => [c.name, c.frames])).toEqual([
      ['Slash', 60],
      ['Idle', 120],
    ]);
  });

  it('rejects garbage with an actionable error', async () => {
    await expect(readMotionAsset(new Uint8Array([1, 2, 3, 4, 5]), 'x.glb')).rejects.toBeInstanceOf(MotionIntakeError);
  });
});

function truthAt(f: number) {
  const r = evaluateRootMotion({ rootMotion: STEP_TURN_TRUTH }, f);
  return { forward: r.offset[2], right: -r.offset[0], yawDeg: r.yawDeg };
}

describe('root motion extraction', () => {
  it('recovers a rightward step and a right turn (signs: lateral + = right, yaw + = right)', async () => {
    const asset = await readMotionAsset(buildFixtureGlb(), 'fixture.glb');
    const rm = extractClipRootMotion(asset, 'StepTurn');
    expect(rm).toMatchObject({ bone: 'root', boneRole: 'root', inPlace: false });
    expect(rm.facing).toMatchObject({ facingDeg: 0, source: 'skeleton' });
    // first segment = the step: forward and to the RIGHT
    const step = rm.segments.filter((s) => s.endFrame <= 22);
    expect(step.reduce((a, s) => a + s.lateralMeters, 0)).toBeCloseTo(0.4, 2);
    expect(step.reduce((a, s) => a + s.forwardMeters, 0)).toBeCloseTo(1.2, 2);
    // total yaw = +90 (turned right)
    expect(rm.segments.reduce((a, s) => a + s.yawDeg, 0)).toBeCloseTo(90, 1);
    // the fitted segments reproduce the ground truth path frame by frame
    for (let f = 0; f < STEP_TURN_FRAMES - 1; f++) {
      const got = evaluateRootMotion({ rootMotion: rm.segments }, f);
      const want = truthAt(f);
      expect(Math.hypot(got.offset[2] - want.forward, -got.offset[0] - want.right)).toBeLessThan(0.012);
      expect(Math.abs(got.yawDeg - want.yawDeg)).toBeLessThan(1.1);
    }
    expect(rm.error!.maxMeters).toBeLessThanOrEqual(0.0101);
    expect(rm.error!.maxYawDeg).toBeLessThanOrEqual(1.01);
  });

  it('gives the same result for centimeters / a scaled armature', async () => {
    const m = extractClipRootMotion(await readMotionAsset(buildFixtureGlb()), 'StepTurn');
    const cm = extractClipRootMotion(await readMotionAsset(buildFixtureGlb({ armatureScale: 0.01 })), 'StepTurn');
    expect(cm.travel!.forwardMeters).toBeCloseTo(m.travel!.forwardMeters, 4);
    expect(cm.travel!.lateralMeters).toBeCloseTo(m.travel!.lateralMeters, 4);
    expect(cm.travel!.yawDeg).toBeCloseTo(90, 2);
  });

  it('expresses travel in the character facing when the clip is authored facing another axis', async () => {
    const asset = await readMotionAsset(buildFixtureGlb({ facingDeg: 90 }));
    const rm = extractClipRootMotion(asset, 'StepTurn');
    expect(rm.facing).toMatchObject({ facingDeg: 90, source: 'skeleton' });
    const t = truthAt(STEP_TURN_FRAMES - 1);
    expect(rm.travel!.forwardMeters).toBeCloseTo(t.forward, 3);
    expect(rm.travel!.lateralMeters).toBeCloseTo(t.right, 3);
    expect(rm.travel!.yawDeg).toBeCloseTo(90, 2);
    expect(rm.warnings.join(' ')).toMatch(/faces 90°/);
  });

  it('falls back to the hips when the root is static', async () => {
    const rm = extractClipRootMotion(await readMotionAsset(buildFixtureGlb()), 'HipsWalk');
    expect(rm).toMatchObject({ bone: 'pelvis', boneRole: 'hips', inPlace: false });
    expect(rm.reason).toMatch(/static/);
    expect(rm.travel!.forwardMeters).toBeCloseTo((2 * 59) / 60, 3); // last frame 59 shows t = 59/60
    expect(rm.error!.maxMeters).toBeLessThan(0.011);
  });

  it('returns an empty result with a reason for an in-place clip', async () => {
    const asset = await readMotionAsset(buildFixtureGlb());
    for (const clip of ['Idle', 'Swing']) {
      const rm = extractClipRootMotion(asset, clip);
      expect(rm.inPlace).toBe(true);
      expect(rm.segments).toEqual([]);
      expect(rm.reason).toMatch(/in place/);
    }
  });

  it('samples on the move grid: clip start offset and a caller-chosen bone', async () => {
    const asset = await readMotionAsset(buildFixtureGlb());
    const rm = extractClipRootMotion(asset, 'StepTurn', {
      bone: 'root',
      move: { totalFrames: 31, clipBinding: { clipName: 'StepTurn', startTimeSec: 0.5 }, animSpeed: undefined },
    });
    expect(rm.boneRole).toBe('override');
    // the move's frame 0 shows clip frame 30: travel = truth(60) − truth(30) in the frame-30 heading
    const a = evaluateRootMotion({ rootMotion: STEP_TURN_TRUTH }, 30);
    const b = evaluateRootMotion({ rootMotion: STEP_TURN_TRUTH }, 60);
    expect(rm.travel!.yawDeg).toBeCloseTo(b.yawDeg - a.yawDeg, 1);
    expect(rm.frames).toBe(31);
  });
});

describe('swing analysis', () => {
  it('finds the known swing peak and proposes windows around it', async () => {
    const asset = await readMotionAsset(buildFixtureGlb());
    const a = analyzeClip(asset, 'Swing');
    expect(a.tip).toMatchObject({ bone: 'hand_r', bladeLength: 0 });
    expect(a.speeds).toHaveLength(60);
    expect(a.swing!.swings).toHaveLength(1);
    const s = a.swing!.swings[0];
    expect(s.peakFrame).toBe(SWING_PEAK_FRAME);
    expect(s.active.startFrame).toBeGreaterThan(24);
    expect(s.active.endFrame).toBeLessThan(37);
    expect(s.active.startFrame).toBeLessThanOrEqual(SWING_PEAK_FRAME);
    expect(s.active.endFrame).toBeGreaterThanOrEqual(SWING_PEAK_FRAME);
    expect(s.windupEndFrame).toBeGreaterThanOrEqual(18);
    expect(s.windupEndFrame).toBeLessThanOrEqual(25);
    expect(s.startup).toEqual({ startFrame: 0, endFrame: s.active.startFrame - 1 });
    expect(s.recoveryStartFrame).toBe(s.active.endFrame + 1);
    expect(s.motionType).toBe('vertical_slam');
    expect(s.arcDeg).toBeGreaterThan(30);
    expect(a.rootMotion!.inPlace).toBe(true);
  });

  it('the same swing authored facing another axis gives the same proposal and reach', async () => {
    const a = analyzeClip(await readMotionAsset(buildFixtureGlb()), 'Swing').swing!.swings[0];
    const b = analyzeClip(await readMotionAsset(buildFixtureGlb({ facingDeg: 90 })), 'Swing').swing!.swings[0];
    expect(b.peakFrame).toBe(a.peakFrame);
    expect(b.active).toEqual(a.active);
    expect(b.reachMeters).toBeCloseTo(a.reachMeters, 3);
    expect(b.motionType).toBe(a.motionType);
  });

  it('a blade length moves the measured tip away from the hand (faster tip)', async () => {
    const asset = await readMotionAsset(buildFixtureGlb());
    const hand = analyzeClip(asset, 'Swing');
    const blade = analyzeClip(asset, 'Swing', { bladeLength: 1, bladeAxis: '-y' });
    expect(blade.swing!.swings[0].peakSpeed).toBeGreaterThan(hand.swing!.swings[0].peakSpeed * 1.5);
    expect(blade.swing!.swings[0].peakFrame).toBe(SWING_PEAK_FRAME);
  });
});

describe('fitting a move to a clip', () => {
  it('sets totalFrames, binding, root motion and windows, and survives normalizeMove', async () => {
    const asset = await readMotionAsset(buildFixtureGlb());
    const base = createMove({
      name: 'Light 1',
      totalFrames: 40,
      baseDamage: 77,
      windows: [createWindow('startup', 0, 9), createWindow('active', 10, 14), createWindow('recovery', 15, 39), createWindow('attack_cancel', 20, 39)],
      hitboxes: [createHitbox({ startFrame: 10, endFrame: 12 }), createHitbox({ startFrame: 13, endFrame: 14 })],
    });
    const rm = extractClipRootMotion(asset, 'StepTurn');
    const res = fitMoveToClip(asset, base, 'StepTurn', {
      rootMotion: rm,
      windows: { startup: { startFrame: 0, endFrame: 19 }, active: { startFrame: 20, endFrame: 29 }, recovery: { startFrame: 30, endFrame: 59 } },
    });
    const m = res.move;
    expect(m.totalFrames).toBe(60);
    expect(m.clipBinding).toEqual({ clipName: 'StepTurn', rootMotionBone: 'root' });
    expect(m.rootMotion).toEqual(rm.segments);
    expect(m.baseDamage).toBe(77);
    expect(m.windows.filter((w) => w.type === 'active')).toMatchObject([{ startFrame: 20, endFrame: 29 }]);
    expect(m.windows.find((w) => w.type === 'attack_cancel')).toMatchObject({ startFrame: 20, endFrame: 59 }); // retime anchor
    expect(m.hitboxes.map((h) => [h.startFrame, h.endFrame])).toEqual([
      [20, 25],
      [27, 29],
    ]);
    expect(normalizeMove(JSON.parse(JSON.stringify(m)))).toEqual(m);
    expect(base.totalFrames).toBe(40); // input untouched
  });

  it('keeps authored root motion for an in-place clip', async () => {
    const asset = await readMotionAsset(buildFixtureGlb());
    const base = createMove({ rootMotion: [{ id: 'rm1', startFrame: 0, endFrame: 5, forwardMeters: 0.3, lateralMeters: 0, yawDeg: 0, easing: 'linear' }] });
    const res = fitMoveToClip(asset, base, 'Idle', { rootMotion: extractClipRootMotion(asset, 'Idle') });
    expect(res.move.rootMotion).toEqual(base.rootMotion);
    expect(res.move.clipBinding).toEqual({ clipName: 'Idle' });
  });
});
