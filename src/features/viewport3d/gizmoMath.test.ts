import { describe, expect, it } from 'vitest';
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import type { HitboxVolume, Vec3 } from '../../types/combat';
import { createHitbox } from '../../lib/factories';
import {
  MAX_HITBOX_SIZE,
  MIN_HITBOX_SIZE,
  attachedHitboxMatrix,
  boneAttachMatrix,
  dominantFactor,
  eulerDegFromQuaternion,
  gizmoPatch,
  hitboxToProxy,
  patchChangesHitbox,
  quaternionFromEulerDeg,
  rigidMatrix,
  scaleFromGizmo,
  unwrapDegrees,
} from './gizmoMath';

const hb = (p: Partial<HitboxVolume> = {}) => createHitbox({ position: [0.2, 1.1, 0.9], rotation: [90, 0, 0], scale: [0.2, 1, 0.2], ...p });
const close = (a: number[], b: number[], d = 6) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i], d));

describe('rotation conversion', () => {
  it('unwrapDegrees picks the turn closest to the reference', () => {
    expect(unwrapDegrees(-90, 270)).toBe(270);
    expect(unwrapDegrees(170, -170)).toBe(-190);
    expect(unwrapDegrees(10, 0)).toBe(10);
  });

  it('Euler XYZ degrees -> quaternion -> degrees round-trips (and unwraps to the start value)', () => {
    for (const r of [
      [0, 0, 0],
      [90, 0, 0],
      [30, -45, 60],
      [-120, 20, 170],
    ] as Vec3[]) {
      close(eulerDegFromQuaternion(quaternionFromEulerDeg(r), r), r, 5);
    }
    close(eulerDegFromQuaternion(quaternionFromEulerDeg([0, 0, 270]), [0, 0, 270]), [0, 0, 270], 5);
  });

  it('near gimbal lock it keeps the representation closest to the start (no 180 degree flips)', () => {
    const start: Vec3 = [0, 88, 90];
    const out = eulerDegFromQuaternion(quaternionFromEulerDeg([0, 91.5, 90]), start);
    close(out, [0, 91.5, 90], 4);
    // same orientation, other branch requested explicitly
    const other = eulerDegFromQuaternion(quaternionFromEulerDeg([0, 91.5, 90]), [180, 88.5, 270]);
    close(other, [180, 88.5, 270], 4);
  });

  it('hitboxToProxy uses the hitbox transform and unit scale', () => {
    const p = hitboxToProxy(hb());
    expect(p.position).toEqual([0.2, 1.1, 0.9]);
    expect(p.scale).toEqual([1, 1, 1]);
    const q = new Quaternion().setFromEuler(new Euler(Math.PI / 2, 0, 0, 'XYZ'));
    close(p.quaternion, [q.x, q.y, q.z, q.w]);
  });
});

describe('scale semantics', () => {
  it('dominantFactor returns the factor furthest from 1', () => {
    expect(dominantFactor(1, 1.5, 1)).toBe(1.5);
    expect(dominantFactor(0.5, 1.2, 1)).toBe(0.5);
    expect(dominantFactor(1, 1, 1)).toBe(1);
    expect(dominantFactor(-2, 1, 1)).toBe(2);
  });

  it('sphere stays uniform: radius from the dragged axis', () => {
    expect(scaleFromGizmo('sphere', [0.3, 0.3, 0.3], [1, 2, 1])).toEqual([0.6, 0.6, 0.6]);
    expect(scaleFromGizmo('sphere', [0.3, 9, 9], [1.5, 1.5, 1.5])).toEqual([0.45, 0.45, 0.45]);
    expect(scaleFromGizmo('sphere', [0.3, 0.3, 0.3], [0, 0, 0])).toEqual([MIN_HITBOX_SIZE, MIN_HITBOX_SIZE, MIN_HITBOX_SIZE]);
    // a grab right on the centre of the uniform handle can yield absurd factors: clamped
    expect(scaleFromGizmo('sphere', [0.3, 0.3, 0.3], [1e7, 1e7, 1e7])).toEqual([MAX_HITBOX_SIZE, MAX_HITBOX_SIZE, MAX_HITBOX_SIZE]);
    expect(scaleFromGizmo('capsule', [0.2, 1, 0.2], [1e7, 1e7, 1e7])).toEqual([MAX_HITBOX_SIZE, MAX_HITBOX_SIZE, MAX_HITBOX_SIZE]);
  });

  it('capsule: X/Z scale the radius, Y scales the tip-to-tip length', () => {
    // radius only: segment length unchanged
    expect(scaleFromGizmo('capsule', [0.2, 1, 0.2], [1.5, 1, 1])).toEqual([0.3, 1, 0.3]);
    expect(scaleFromGizmo('capsule', [0.2, 1, 0.2], [1, 1, 0.5])).toEqual([0.1, 1, 0.1]);
    // length: total 1.4 * 2 = 2.8 -> segment 2.4
    expect(scaleFromGizmo('capsule', [0.2, 1, 0.2], [1, 2, 1])).toEqual([0.2, 2.4, 0.2]);
    // a zero-length capsule can be stretched
    expect(scaleFromGizmo('capsule', [0.2, 0, 0.2], [1, 2, 1])).toEqual([0.2, 0.4, 0.2]);
    // never negative
    expect(scaleFromGizmo('capsule', [0.2, 1, 0.2], [1, 0.1, 1])[1]).toBe(0);
  });

  it('box scales per axis with a minimum edge', () => {
    expect(scaleFromGizmo('box', [0.4, 0.2, 1], [2, 1, 0.5])).toEqual([0.8, 0.2, 0.5]);
    expect(scaleFromGizmo('box', [0.4, 0.2, 1], [-1, 0, 1])).toEqual([0.4, MIN_HITBOX_SIZE, 1]);
  });
});

describe('gizmoPatch', () => {
  it('translate writes only position (rounded to 0.1 mm)', () => {
    const start = hb();
    const proxy = { ...hitboxToProxy(start), position: [0.512345678, 1.1, -0.3] as Vec3 };
    expect(gizmoPatch('translate', start, proxy)).toEqual({ position: [0.5123, 1.1, -0.3] });
  });

  it('rotate writes Euler XYZ degrees unwrapped next to the start', () => {
    const start = hb({ rotation: [0, 0, 350] });
    const q = new Quaternion().setFromEuler(new Euler(0, 0, (355 * Math.PI) / 180, 'XYZ'));
    const patch = gizmoPatch('rotate', start, { ...hitboxToProxy(start), quaternion: [q.x, q.y, q.z, q.w] });
    expect(patch.position).toBeUndefined();
    close(patch.rotation!, [0, 0, 355], 2);
  });

  it('scale applies the per-shape semantics to the start scale', () => {
    const start = hb({ shape: 'box', scale: [0.5, 0.5, 0.5] });
    expect(gizmoPatch('scale', start, { ...hitboxToProxy(start), scale: [2, 1, 1] })).toEqual({ scale: [1, 0.5, 0.5] });
  });

  it('patchChangesHitbox detects no-op patches', () => {
    const h = hb();
    expect(patchChangesHitbox(h, { position: [...h.position] as Vec3 })).toBe(false);
    expect(patchChangesHitbox(h, { position: [0, 0, 0] })).toBe(true);
    expect(patchChangesHitbox(h, {})).toBe(false);
  });
});

describe('bone space', () => {
  const boneWorld = () =>
    new Matrix4().compose(
      new Vector3(0.4, 1.2, 0.3),
      new Quaternion().setFromEuler(new Euler(0, Math.PI / 2, 0)),
      new Vector3(0.01, 0.01, 0.01), // cm rig import scale
    );

  it('rigidMatrix keeps position + rotation and drops scale', () => {
    const r = rigidMatrix(boneWorld());
    const p = new Vector3();
    const q = new Quaternion();
    const s = new Vector3();
    r.decompose(p, q, s);
    close(p.toArray(), [0.4, 1.2, 0.3]);
    close(s.toArray(), [1, 1, 1]);
  });

  it('attached hitbox world = boneWorld(rigid) x local, expressed in character-root space', () => {
    // character root moved 2 m forward and turned 180 degrees
    const rootWorld = new Matrix4().compose(new Vector3(0, 0, 2), new Quaternion().setFromEuler(new Euler(0, Math.PI, 0)), new Vector3(1, 1, 1));
    const bw = boneWorld();
    const frame = boneAttachMatrix(rootWorld, bw);
    const local = { position: [0, 0, 0.5] as Vec3, rotation: [0, 0, 0] as Vec3 };
    const inRoot = attachedHitboxMatrix(frame, local);
    // back to world: rootWorld x inRoot must equal rigid(bone) x local
    const world = new Vector3().setFromMatrixPosition(new Matrix4().multiplyMatrices(rootWorld, inRoot));
    // the bone's +Z points to world +X after the 90 deg yaw: 0.5 m (not 5 mm) along +X
    close(world.toArray(), [0.9, 1.2, 0.3]);
  });

  it('with an identity character root the frame equals the rigid bone matrix', () => {
    const frame = boneAttachMatrix(new Matrix4(), boneWorld());
    close(frame.elements, rigidMatrix(boneWorld()).elements);
  });
});
