import { beforeAll, describe, expect, it } from 'vitest';
import { AnimationMixer, type Object3D, Vector3 } from 'three';
import { TimelineClipPlayer } from './clipPlayer';
import { buildLoadedModel, getModelNode, parseGltf, restoreRestPose } from './modelLoader';
import type { LoadedModel } from './modelStore';
import { buildSampleGlb } from './sampleRig';

let model: LoadedModel;
beforeAll(async () => {
  model = buildLoadedModel(await parseGltf(buildSampleGlb()), 'sample.glb');
});

const worldOf = (o: Object3D) => {
  model.scene.updateMatrixWorld(true);
  return new Vector3().setFromMatrixPosition(o.matrixWorld);
};
const clip = (name: string) => model.clips.find((c) => c.name === name)!;

/** Reference pose: a fresh mixer sampled at an absolute time. */
function referenceAt(name: string, t: number, node: Object3D): Vector3 {
  restoreRestPose(model.scene);
  const mixer = new AnimationMixer(model.scene);
  const a = mixer.clipAction(clip(name));
  a.play();
  a.time = t;
  mixer.update(0);
  const p = worldOf(node);
  mixer.stopAllAction();
  mixer.uncacheRoot(model.scene);
  return p;
}

describe('TimelineClipPlayer', () => {
  it('maps timeline frame -> clip time = frame / 60 (scrub forward, back, beyond the end)', () => {
    const hand = getModelNode(model, 'hand_r')!;
    const expected18 = referenceAt('Slash', 0.3, hand);
    const expected30 = referenceAt('Slash', 0.5, hand);
    const expectedEnd = referenceAt('Slash', 1.0, hand);
    const player = new TimelineClipPlayer(model.scene);

    expect(player.update(clip('Slash'), 18)).toBe(true);
    expect(worldOf(hand).distanceTo(expected18)).toBeLessThan(1e-6);
    expect(player.update(clip('Slash'), 18)).toBe(false); // unchanged -> no work

    player.update(clip('Slash'), 600); // beyond the clip: held on the last pose
    expect(worldOf(hand).distanceTo(expectedEnd)).toBeLessThan(1e-6);
    player.update(clip('Slash'), 30); // scrubbing back after the end still works
    expect(worldOf(hand).distanceTo(expected30)).toBeLessThan(1e-6);
    player.update(clip('Slash'), 18);
    expect(worldOf(hand).distanceTo(expected18)).toBeLessThan(1e-6);
    player.dispose();
  });

  it('bind pose (null clip) and clip switches restore the rest pose of unanimated bones', () => {
    const forearm = getModelNode(model, 'lowerarm_r')!;
    restoreRestPose(model.scene);
    const rest = forearm.quaternion.clone();
    const player = new TimelineClipPlayer(model.scene);
    player.update(clip('Slash'), 18); // Slash bends the forearm
    expect(forearm.quaternion.angleTo(rest)).toBeGreaterThan(0.2);
    player.update(clip('Idle'), 18); // Idle does not animate lowerarm_r
    expect(forearm.quaternion.angleTo(rest)).toBeLessThan(1e-6);
    player.update(clip('Slash'), 18);
    player.update(null, 18);
    expect(forearm.quaternion.angleTo(rest)).toBeLessThan(1e-6);
    player.dispose();
  });
});
