import { describe, expect, it } from 'vitest';
import { Group, Matrix4, Vector3 } from 'three';
import { createMove, createWindow } from '../../lib/factories';
import { IDLE_POSE, computePose } from './pose';
import { getHandMatrix } from './skeleton';
import { PROCEDURAL_SOCKETS, getProceduralSocketMatrix, isProceduralSocket } from './proceduralSockets';
import { getAttachBoneOptions, type LoadedModel } from './modelStore';
import { resolveAttach } from './attachTargets';

const pos = (m: Matrix4) => new Vector3().setFromMatrixPosition(m);

describe('procedural sockets', () => {
  const move = createMove({
    motionType: 'horizontal_slash',
    totalFrames: 40,
    windows: [createWindow('startup', 0, 11), createWindow('active', 12, 17), createWindow('recovery', 18, 39)],
  });

  it('weapon_r / weapon_l match the trail / weapon grip FK exactly', () => {
    for (const frame of [0, 8, 14, 30]) {
      const pose = computePose(move, frame);
      expect(getProceduralSocketMatrix(pose, 'weapon_r').elements).toEqual(getHandMatrix(pose, 'R').elements);
      expect(getProceduralSocketMatrix(pose, 'weapon_l').elements).toEqual(getHandMatrix(pose, 'L').elements);
    }
  });

  it('places sockets anatomically in the idle pose (character right = -X)', () => {
    const p = (s: (typeof PROCEDURAL_SOCKETS)[number]) => pos(getProceduralSocketMatrix(IDLE_POSE, s));
    expect(p('head').y).toBeGreaterThan(1.5);
    expect(p('head').y).toBeLessThan(1.85);
    expect(p('pelvis').y).toBeGreaterThan(0.85);
    expect(p('spine_03').y).toBeGreaterThan(p('pelvis').y);
    expect(p('hand_r').x).toBeLessThan(0);
    expect(p('hand_l').x).toBeGreaterThan(0);
    expect(p('lowerarm_r').distanceTo(p('hand_r'))).toBeCloseTo(0.26, 6); // forearm length
    expect(p('foot_r').y).toBeLessThan(0.2);
    expect(p('foot_l').x).toBeGreaterThan(0);
    for (const s of PROCEDURAL_SOCKETS) expect(getProceduralSocketMatrix(IDLE_POSE, s).elements.every(Number.isFinite)).toBe(true);
  });

  it('sockets follow the animation (the right hand moves during the slash)', () => {
    const a = pos(getProceduralSocketMatrix(computePose(move, 0), 'hand_r'));
    const b = pos(getProceduralSocketMatrix(computePose(move, 14), 'hand_r'));
    expect(a.distanceTo(b)).toBeGreaterThan(0.1);
  });

  it('isProceduralSocket', () => {
    expect(isProceduralSocket('hand_r')).toBe(true);
    expect(isProceduralSocket('root')).toBe(false);
    expect(isProceduralSocket('RightHand')).toBe(false);
  });
});

describe('attach options + resolution', () => {
  const scene = new Group();
  const bone = new Group();
  bone.name = 'hand_r';
  scene.add(bone);
  const model: LoadedModel = {
    id: 'm1',
    fileName: 'x.glb',
    scene,
    clips: [],
    bones: [
      { name: 'root', parent: null, depth: 0, isBone: true },
      { name: 'hand_r', parent: 'root', depth: 1, isBone: true },
    ],
    fitScale: 1,
  };

  it("lists 'root' first, then sockets (procedural) or model bones (custom)", () => {
    expect(getAttachBoneOptions({ mode: 'procedural', model: null })).toEqual(['root', ...PROCEDURAL_SOCKETS]);
    expect(getAttachBoneOptions({ mode: 'custom', model })).toEqual(['root', 'hand_r']);
    expect(getAttachBoneOptions({ mode: 'procedural', model })).toEqual(['root', ...PROCEDURAL_SOCKETS]);
  });

  it('resolves to the model bone, a socket, or falls back to root', () => {
    expect(resolveAttach('hand_r', { mode: 'custom', model })).toEqual({ kind: 'bone', node: bone });
    expect(resolveAttach('spine_03', { mode: 'custom', model })).toEqual({ kind: 'root' }); // not in the GLB
    expect(resolveAttach('hand_r', { mode: 'procedural', model })).toEqual({ kind: 'socket', socket: 'hand_r' });
    expect(resolveAttach('Unknown', { mode: 'procedural', model: null })).toEqual({ kind: 'root' });
    expect(resolveAttach('root', { mode: 'custom', model })).toEqual({ kind: 'root' });
  });
});
