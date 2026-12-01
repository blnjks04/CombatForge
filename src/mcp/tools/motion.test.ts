// @vitest-environment node
import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { normalizeMove } from '../../lib/projectIO';
import { buildFixtureGlb, STEP_TURN_TRUTH, SWING_PEAK_FRAME } from '../../lib/motion/testGlb';
import { run, runError, sessionFor } from '../testUtil';

const dir = mkdtempSync(path.join(os.tmpdir(), 'cf-motion-'));
const glb = path.join(dir, 'fixture.glb');
writeFileSync(glb, new Uint8Array(buildFixtureGlb({ texture: true })));

describe('motion_inspect', () => {
  it('lists bones and clips compactly', async () => {
    const r = await run(sessionFor(), 'motion_inspect', { path: glb });
    expect(r.fitScale).toBeCloseTo(1, 4);
    expect(r.tipBone).toBe('hand_r');
    expect(r.boneCount).toBe(7);
    expect(r.bones[0]).toEqual({ name: 'Armature', parent: null, depth: 0, isBone: false });
    expect(r.clips.find((c: { name: string }) => c.name === 'StepTurn')).toEqual({ name: 'StepTurn', durationSec: 1, frames: 60, animatedBoneCount: 2 });
    expect(JSON.stringify(r).length).toBeLessThan(2500);
  });

  it('bad path → io_error, not a GLB → invalid_argument', async () => {
    expect((await runError(sessionFor(), 'motion_inspect', { path: path.join(dir, 'missing.glb') })).code).toBe('io_error');
    const junk = path.join(dir, 'junk.glb');
    writeFileSync(junk, 'hello');
    expect((await runError(sessionFor(), 'motion_inspect', { path: junk })).code).toBe('invalid_argument');
    expect((await runError(sessionFor(), 'motion_analyze_clip', { path: glb, clip: 'Nope' })).code).toBe('not_found');
  });
});

describe('motion_analyze_clip', () => {
  it('root motion with fit error, compact by default', async () => {
    const r = await run(sessionFor(), 'motion_analyze_clip', { path: glb, clip: 'StepTurn' });
    expect(r.rootMotion.bone).toBe('root');
    expect(r.rootMotion.inPlace).toBe(false);
    expect(r.rootMotion.travel.yawDeg).toBeCloseTo(90, 0);
    expect(r.rootMotion.segments.reduce((a: number, s: { yawDeg: number }) => a + s.yawDeg, 0)).toBeCloseTo(STEP_TURN_TRUTH[1].yawDeg, 0);
    expect(r.rootMotion.fitError.maxMeters).toBeLessThanOrEqual(0.0101);
    expect(r.perFrame).toBeUndefined();
  });

  it('swing proposal with evidence; verbose adds downsampled arrays', async () => {
    const r = await run(sessionFor(), 'motion_analyze_clip', { path: glb, clip: 'Swing', verbose: true, everyNthFrame: 3 });
    expect(r.rootMotion.inPlace).toBe(true);
    expect(r.swing.swings).toHaveLength(1);
    expect(r.swing.swings[0].peakFrame).toBe(SWING_PEAK_FRAME);
    expect(r.perFrame.tipSpeed.everyNthFrame).toBe(3);
    expect(r.perFrame.tipSpeed.values).toHaveLength(21); // frames 0,3,…,57 + 59
  });
});

describe('motion_apply_clip', () => {
  it('fits a project move in one undo step without touching damage or links', async () => {
    const s = sessionFor('soulslike_sample');
    const m0 = s.project.weapons[0].moves[0];
    const r = await run(s, 'motion_apply_clip', { path: glb, clip: 'StepTurn', moveId: m0.id });
    const m = s.project.weapons[0].moves[0];
    expect(m.totalFrames).toBe(60);
    expect(m.clipBinding).toEqual({ clipName: 'StepTurn', rootMotionBone: 'root' });
    expect(m.rootMotion!.length).toBeGreaterThan(0);
    expect(m.baseDamage).toBe(m0.baseDamage);
    expect(m.nextCombos).toEqual(m0.nextCombos);
    expect(r.revision).toBe(s.revision);
    expect(r.after.totalFrames).toBe(60);
    expect(normalizeMove(JSON.parse(JSON.stringify(m)))).toEqual(JSON.parse(JSON.stringify(m)));
    expect(s.history.undo).toHaveLength(1);
    s.undo();
    expect(s.project.weapons[0].moves[0]).toEqual(m0);
  });

  it('windows=proposal writes the swing windows and motion type', async () => {
    const s = sessionFor('soulslike_sample');
    const id = s.project.weapons[0].moves[0].id;
    const r = await run(s, 'motion_apply_clip', { path: glb, clip: 'Swing', moveId: id, windows: 'proposal', motionType: 'proposal' });
    const m = s.project.weapons[0].moves[0];
    const active = m.windows.filter((w) => w.type === 'active');
    expect(active).toHaveLength(1);
    expect(active[0].startFrame).toBe(r.swing.active.startFrame);
    expect(active[0].endFrame).toBe(r.swing.active.endFrame);
    expect(m.motionType).toBe('vertical_slam');
    for (const h of m.hitboxes) {
      expect(h.startFrame).toBeGreaterThanOrEqual(active[0].startFrame);
      expect(h.endFrame).toBeLessThanOrEqual(active[0].endFrame);
    }
    expect(m.clipBinding).toEqual({ clipName: 'Swing' }); // in place: no rootMotionBone
  });
});
