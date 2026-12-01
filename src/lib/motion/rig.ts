/**
 * glTF → normalized rig, shared by the viewport importer (features/viewport3d/modelLoader `buildLoadedModel`) and the
 * headless motion reader (`motionAsset.ts`). Everything that decides a number lives here once:
 * - fit-to-height (~1.8 m, feet on y = 0, centred in X/Z, glTF +Z forward kept) from the model's bounds,
 * - bone scan + name de-duplication (`scanRig`: the names hitboxes and clip tracks bind to),
 * - clip name de-duplication,
 * - the rest pose captured on the wrapper.
 * Pure three.js scene graph: no DOM, no store.
 */
import { type AnimationClip, Box3, Group, type Object3D, type SkinnedMesh, Vector3 } from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { computeFitTransform, scanRig, uniqueClipNames } from '../../features/viewport3d/gltfImport';
import type { RigBoneInfo } from '../../features/viewport3d/modelStore';
import { captureRestPose } from './restPose';

/** Name of the wrapper group CustomRig mounts (normalization lives on its child). */
export const CUSTOM_RIG_NAME = 'custom-rig';
/** Name of the wrapper's child that carries the fit scale / offset. */
export const CUSTOM_RIG_FIT_NAME = 'custom-rig-fit';

export interface RigModel {
  /** Wrapper (`custom-rig`) > fit group (`custom-rig-fit`, scale + offset) > glTF scene. */
  scene: Object3D;
  clips: AnimationClip[];
  bones: RigBoneInfo[];
  /** Uniform scale applied so the model stands ~1.8 m tall (1 = as authored). */
  fitScale: number;
  /** What the fit was computed from: the mesh bounds (viewport), the skeleton (no usable mesh), or nothing. */
  boundsSource: 'mesh' | 'skeleton' | 'none';
  /** Height of the bounds the fit used, in the file's own units (meters per glTF spec). */
  authoredHeight: number;
}

/** World-space bounds of a (possibly skinned) hierarchy in its current pose. */
export function computeModelBounds(root: Object3D): Box3 {
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    const s = o as SkinnedMesh;
    if (s.isSkinnedMesh) {
      s.skeleton.update();
      s.computeBoundingBox();
    }
  });
  return new Box3().setFromObject(root);
}

/** Bounds of every bone / named node origin (used when no mesh gives bounds, e.g. a skeleton-only or Draco file). */
export function computeSkeletonBounds(root: Object3D): Box3 {
  root.updateMatrixWorld(true);
  const box = new Box3();
  const v = new Vector3();
  root.traverse((o) => {
    if ((o as { isBone?: boolean }).isBone) box.expandByPoint(v.setFromMatrixPosition(o.matrixWorld));
  });
  return box;
}

export interface BuildRigOptions {
  /**
   * When the meshes give no bounds, fit the skeleton instead (headless reader). Default false = the viewport's
   * historic behaviour (no bounds → scale 1).
   */
  skeletonFallback?: boolean;
}

/** Wraps + normalizes a parsed glTF (mutates `gltf.scene` names and `gltf.animations` names in place). */
export function buildRig(gltf: GLTF, opts: BuildRigOptions = {}): RigModel {
  const content = gltf.scene;
  let box = computeModelBounds(content);
  let boundsSource: RigModel['boundsSource'] = box.isEmpty() ? 'none' : 'mesh';
  if (box.isEmpty() && opts.skeletonFallback) {
    const sk = computeSkeletonBounds(content);
    if (!sk.isEmpty() && sk.max.y - sk.min.y > 1e-6) {
      box = sk;
      boundsSource = 'skeleton';
    }
  }
  const fit = box.isEmpty()
    ? { scale: 1, offset: [0, 0, 0] as [number, number, number] }
    : computeFitTransform({ min: box.min.toArray(), max: box.max.toArray() });

  const fitGroup = new Group();
  fitGroup.name = CUSTOM_RIG_FIT_NAME;
  fitGroup.scale.setScalar(fit.scale);
  fitGroup.position.set(fit.offset[0], fit.offset[1], fit.offset[2]);
  fitGroup.add(content);
  const wrapper = new Group();
  wrapper.name = CUSTOM_RIG_NAME;
  wrapper.add(fitGroup);

  const bones = scanRig(content);
  const clips: AnimationClip[] = gltf.animations ?? [];
  uniqueClipNames(clips.map((c) => c.name)).forEach((n, i) => {
    clips[i].name = n;
  });
  captureRestPose(wrapper);
  return {
    scene: wrapper,
    clips,
    bones,
    fitScale: fit.scale,
    boundsSource,
    authoredHeight: box.isEmpty() ? 0 : box.max.y - box.min.y,
  };
}
