import { describe, expect, it } from 'vitest';
import { AnimationMixer, type Bone, Box3, type SkinnedMesh, Vector3 } from 'three';
import { buildSampleGlb, SAMPLE_RIG_CLIPS, SAMPLE_RIG_FILE_NAME, SAMPLE_RIG_JOINTS } from './sampleRig';
import { inspectGltfSource } from './gltfImport';
import { buildLoadedModel, computeModelBounds, getModelNode, parseGltf, restoreRestPose } from './modelLoader';

describe('buildSampleGlb', () => {
  it('is deterministic and a valid GLB container', () => {
    const a = new Uint8Array(buildSampleGlb());
    const b = new Uint8Array(buildSampleGlb());
    expect(a.byteLength).toBe(b.byteLength);
    expect(a.every((v, i) => v === b[i])).toBe(true);
    const dv = new DataView(a.buffer);
    expect(dv.getUint32(0, true)).toBe(0x46546c67);
    expect(dv.getUint32(4, true)).toBe(2);
    expect(dv.getUint32(8, true)).toBe(a.byteLength);
    expect(a.byteLength % 4).toBe(0);
    const info = inspectGltfSource(a.buffer);
    expect(info).toEqual({ ok: true, kind: 'glb', externalUris: [] });
  });

  it('parses with GLTFLoader into a skinned mesh with 5 joints and 2 clips', async () => {
    const gltf = await parseGltf(buildSampleGlb());
    let skinned: SkinnedMesh | null = null;
    gltf.scene.traverse((o) => {
      if ((o as SkinnedMesh).isSkinnedMesh) skinned = o as SkinnedMesh;
    });
    expect(skinned).not.toBeNull();
    const sk = (skinned as unknown as SkinnedMesh).skeleton;
    expect(sk.bones.map((b: Bone) => b.name)).toEqual([...SAMPLE_RIG_JOINTS]);
    expect(gltf.animations.map((c) => c.name)).toEqual(SAMPLE_RIG_CLIPS.map((c) => c.name));
    for (const c of SAMPLE_RIG_CLIPS) {
      expect(gltf.animations.find((x) => x.name === c.name)!.duration).toBeCloseTo(c.duration, 5);
    }
    // bind pose stands 1.8 m tall, feet on the ground
    const box = computeModelBounds(gltf.scene);
    expect(box.min.y).toBeCloseTo(0, 4);
    expect(box.max.y).toBeCloseTo(1.8, 4);
  });

  it('normalizes into a LoadedModel; the Slash clip moves hand_r and the rest pose restores it', async () => {
    const gltf = await parseGltf(buildSampleGlb());
    const model = buildLoadedModel(gltf, SAMPLE_RIG_FILE_NAME);
    expect(model.fitScale).toBeCloseTo(1, 4);
    expect(model.bones.filter((b) => b.isBone).map((b) => b.name)).toEqual([...SAMPLE_RIG_JOINTS]);
    const hand = getModelNode(model, 'hand_r')!;
    expect(hand).toBeTruthy();
    const world = () => {
      model.scene.updateMatrixWorld(true);
      return new Vector3().setFromMatrixPosition(hand.matrixWorld);
    };
    const rest = world();
    const mixer = new AnimationMixer(model.scene);
    const clip = model.clips.find((c) => c.name === 'Slash')!;
    const action = mixer.clipAction(clip);
    action.play();
    action.time = 0.3; // wind-up: arm raised overhead
    mixer.update(0);
    const up = world();
    expect(up.y).toBeGreaterThan(rest.y + 0.5);
    mixer.stopAllAction();
    restoreRestPose(model.scene);
    expect(world().distanceTo(rest)).toBeLessThan(1e-6);
    // the whole model fits the target height
    const box = new Box3().setFromObject(model.scene);
    expect(box.max.y - box.min.y).toBeGreaterThan(1.7);
  });
});
