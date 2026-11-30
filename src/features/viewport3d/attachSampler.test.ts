import { beforeAll, describe, expect, it } from 'vitest';
import { Matrix4, Vector3 } from 'three';
import type { HitboxVolume } from '../../types/combat';
import { createHitbox, createMove, createWindow } from '../../lib/factories';
import { createAttachFrames } from './attachSampler';
import { TimelineClipPlayer } from './clipPlayer';
import { getDummyCapsule, intersectHitboxCapsule } from './collision';
import { hitboxInFrame, rigidMatrix } from './gizmoMath';
import { computeHitEvents } from './hits';
import { buildLoadedModel, getModelNode, parseGltf } from './modelLoader';
import type { LoadedModel } from './modelStore';
import { computePose } from './pose';
import { getProceduralSocketMatrix } from './proceduralSockets';
import { buildSampleGlb } from './sampleRig';

const move = (hitboxes: HitboxVolume[]) =>
  createMove({
    motionType: 'horizontal_slash',
    totalFrames: 60,
    windows: [createWindow('startup', 0, 11), createWindow('active', 12, 20), createWindow('recovery', 21, 59)],
    hitboxes,
  });

let model: LoadedModel;
beforeAll(async () => {
  model = buildLoadedModel(await parseGltf(buildSampleGlb()), 'sample.glb');
});

describe('hitboxInFrame', () => {
  it('identity keeps the hitbox; a frame transforms position + rotation, not scale', () => {
    const hb = createHitbox({ position: [0, 0, 0.5], rotation: [90, 0, 0], scale: [0.1, 0.4, 0.1] });
    const same = hitboxInFrame(hb, new Matrix4());
    same.position.forEach((v, i) => expect(v).toBeCloseTo(hb.position[i], 6));
    same.rotation.forEach((v, i) => expect(v).toBeCloseTo(hb.rotation[i], 4));
    const moved = hitboxInFrame(hb, new Matrix4().makeTranslation(1, 2, 3).multiply(new Matrix4().makeRotationY(Math.PI / 2)));
    [1.5, 2, 3].forEach((v, i) => expect(moved.position[i]).toBeCloseTo(v, 6));
    expect(moved.scale).toEqual(hb.scale);
  });
});

describe('createAttachFrames', () => {
  it('root-only moves keep the frame-independent fast path', () => {
    expect(createAttachFrames(move([createHitbox()]), { mode: 'procedural', model: null, activeClipName: null })).toBeUndefined();
    expect(createAttachFrames(move([createHitbox({ attachBone: 'root' })]), { mode: 'custom', model, activeClipName: 'Slash' })).toBeUndefined();
  });

  it('procedural: socket frames come from computePose at each frame; unknown bones stay in root space', () => {
    const hb = createHitbox({ attachBone: 'weapon_r' });
    const m = move([hb]);
    const frames = createAttachFrames(m, { mode: 'procedural', model: null, activeClipName: null })!;
    const at = frames(hb)!;
    for (const f of [0, 14, 30]) expect(at(f)!.elements).toEqual(getProceduralSocketMatrix(computePose(m, f), 'weapon_r').elements);
    expect(frames(createHitbox({ attachBone: 'Bip01_R_Hand' }))).toBeUndefined();
    expect(frames(createHitbox())).toBeUndefined();
  });

  it('custom: bone frames match the viewport pose at that frame without disturbing the live model', () => {
    const hb = createHitbox({ attachBone: 'hand_r' });
    const frames = createAttachFrames(move([hb]), { mode: 'custom', model, activeClipName: 'Slash' })!;
    const at = frames(hb)!;
    const live = new TimelineClipPlayer(model.scene);
    const hand = getModelNode(model, 'hand_r')!;
    live.update(model.clips.find((c) => c.name === 'Slash')!, 18);
    model.scene.updateMatrixWorld(true);
    const expected = rigidMatrix(hand.matrixWorld);
    const livePos = new Vector3().setFromMatrixPosition(hand.matrixWorld);
    const sampled = at(18)!;
    sampled.elements.forEach((v, i) => expect(v).toBeCloseTo(expected.elements[i], 6));
    at(40); // sampling another frame uses the clone, never the live model
    model.scene.updateMatrixWorld(true);
    expect(new Vector3().setFromMatrixPosition(hand.matrixWorld).distanceTo(livePos)).toBeLessThan(1e-9);
    live.dispose();
    // a bone the GLB does not have falls back to root space
    expect(frames(createHitbox({ attachBone: 'spine_03' }))).toBeUndefined();
  });

  it('computeHitEvents tests attached hitboxes frame by frame (first overlapping frame wins)', () => {
    // a big sphere on the right weapon grip, active over the whole slash
    const hb = createHitbox({ shape: 'sphere', attachBone: 'weapon_r', position: [0, 0, 1.0], rotation: [0, 0, 0], scale: [0.3, 0.3, 0.3], startFrame: 0, endFrame: 59 });
    const m = move([hb]);
    const attach = createAttachFrames(m, { mode: 'procedural', model: null, activeClipName: null })!;
    const events = computeHitEvents(m, {}, undefined, attach);
    let expected: number | null = null;
    for (let f = 0; f <= 59 && expected === null; f++) {
      const world = hitboxInFrame(hb, getProceduralSocketMatrix(computePose(m, f), 'weapon_r'));
      if (intersectHitboxCapsule(world, getDummyCapsule()).hit) expected = f;
    }
    expect(expected).not.toBeNull();
    expect(events).toHaveLength(1);
    expect(events[0].contactFrame).toBe(expected);
    // the same data read as plain root space gives a different answer (no contact at all here)
    expect(computeHitEvents(m)[0]?.contactFrame ?? null).not.toBe(expected);
  });
});
