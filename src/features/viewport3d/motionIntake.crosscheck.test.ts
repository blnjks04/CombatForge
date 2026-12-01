/**
 * Phase 5 cross-check: the viewport's loader (browser path) and the headless motion reader (lib/motion) see the same
 * rig, and the timeline's tip-speed graph and the headless swing numbers come from the same function. Also pins the
 * in-place playback: authored root motion + in-place clip ≈ the clip as authored, and an absent
 * `clipBinding.rootMotionBone` leaves every pose and number bit-identical.
 */
import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { createMove } from '../../lib/factories';
import { inPlaceSpecFor } from '../../lib/motion/inPlace';
import { analyzeClip, extractClipRootMotion, fitMoveToClip, readMotionAsset } from '../../lib/motion/motionAsset';
import { buildFixtureGlb } from '../../lib/motion/testGlb';
import { applyMoveRootMotion, poseMoveFrame } from '../../lib/motion/tipPath';
import { getSampler } from './attachSampler';
import { buildLoadedModel, parseGltf } from './modelLoader';
import { sampleGlbTipSpeed } from './motionProbes';

async function viewportModel(bytes: ArrayBuffer) {
  return buildLoadedModel(await parseGltf(bytes.slice(0)), 'fixture.glb');
}

describe('viewport loader ⇔ headless reader', () => {
  it('same bones, clips and fit scale', async () => {
    const bytes = buildFixtureGlb({ texture: false, armatureScale: 0.01 });
    const vp = await viewportModel(bytes);
    const hl = await readMotionAsset(bytes.slice(0));
    expect(hl.rig.bones).toEqual(vp.bones);
    expect(hl.rig.clips.map((c) => [c.name, c.duration])).toEqual(vp.clips.map((c) => [c.name, c.duration]));
    expect(hl.rig.fitScale).toBeCloseTo(vp.fitScale, 10);
  });

  it('timeline tip-speed graph = headless swing speeds (same function)', async () => {
    const bytes = buildFixtureGlb({ texture: false });
    const vp = await viewportModel(bytes);
    const hl = await readMotionAsset(bytes.slice(0));
    const a = analyzeClip(hl, 'Swing');
    const graph = sampleGlbTipSpeed(a.move, { mode: 'custom', model: vp, activeClipName: 'Swing' })!;
    expect(graph).toHaveLength(a.speeds.length);
    graph.forEach((v, i) => expect(v).toBeCloseTo(a.speeds[i], 9));
  });
});

describe('in-place playback (clipBinding.rootMotionBone)', () => {
  it('root motion + in-place clip reproduces the authored clip within the fit error', async () => {
    const bytes = buildFixtureGlb({ texture: false });
    const vp = await viewportModel(bytes);
    const hl = await readMotionAsset(bytes.slice(0));
    const rm = extractClipRootMotion(hl, 'StepTurn');
    const fitted = fitMoveToClip(hl, createMove({ windows: [], hitboxes: [] }), 'StepTurn', { rootMotion: rm }).move;
    expect(fitted.clipBinding?.rootMotionBone).toBe('root');
    const clip = vp.clips.find((c) => c.name === 'StepTurn')!;
    const sampler = getSampler(vp);
    const hand = sampler.node('hand_r')!;
    const pelvis = sampler.node('pelvis')!;
    const asAuthored = { ...fitted, clipBinding: { clipName: 'StepTurn' }, rootMotion: [] };
    let maxDev = 0;
    let maxInPlaceTravel = 0;
    for (let f = 0; f < fitted.totalFrames; f++) {
      poseMoveFrame(sampler, asAuthored, clip, f);
      const want = new Vector3().setFromMatrixPosition(hand.matrixWorld);
      poseMoveFrame(sampler, fitted, clip, f);
      const p = new Vector3().setFromMatrixPosition(pelvis.matrixWorld);
      maxInPlaceTravel = Math.max(maxInPlaceTravel, Math.hypot(p.x, p.z));
      const got = applyMoveRootMotion(fitted, f, new Vector3().setFromMatrixPosition(hand.matrixWorld));
      maxDev = Math.max(maxDev, got.distanceTo(want));
    }
    expect(maxInPlaceTravel).toBeLessThan(1e-4); // the body stays on the spot
    expect(maxDev).toBeLessThan(0.03); // position + yaw fit error at arm's length
  });

  it('absent rootMotionBone: no in-place spec, poses identical to the pre-Phase-5 call', async () => {
    const vp = await viewportModel(buildFixtureGlb({ texture: false }));
    const clip = vp.clips.find((c) => c.name === 'StepTurn')!;
    const move = createMove({ totalFrames: 60, clipBinding: { clipName: 'StepTurn' } });
    expect(inPlaceSpecFor(move, clip)).toBeNull();
    expect(inPlaceSpecFor({ clipBinding: { clipName: 'Other', rootMotionBone: 'root' } }, clip)).toBeNull();
    const s = getSampler(vp);
    const hand = s.node('hand_r')!;
    for (const f of [0, 13, 30, 59]) {
      s.pose(clip, f, f / 60);
      const legacy = hand.matrixWorld.clone();
      poseMoveFrame(s, move, clip, f);
      expect(hand.matrixWorld.equals(legacy)).toBe(true);
    }
  });
});
