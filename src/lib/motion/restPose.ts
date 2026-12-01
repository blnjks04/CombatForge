/**
 * Rest (import-time) pose of an imported glTF hierarchy: captured once when the model is built, restored before a clip
 * is (re)applied, and copied onto graph-only clones so they can be posed independently of the live model.
 *
 * Shared by the viewport (features/viewport3d/modelLoader re-exports these) and the headless motion reader
 * (lib/motion/motionAsset), so both pose a clip from the same starting transforms. Pure three.js scene-graph code:
 * no DOM, no store.
 */
import type { Object3D, Quaternion, Vector3 } from 'three';

interface RestPose {
  nodes: Object3D[];
  pos: Vector3[];
  quat: Quaternion[];
  scl: Vector3[];
}

const restPoses = new WeakMap<Object3D, RestPose>();

function capture(root: Object3D): RestPose {
  const rest: RestPose = { nodes: [], pos: [], quat: [], scl: [] };
  root.traverse((o) => {
    rest.nodes.push(o);
    rest.pos.push(o.position.clone());
    rest.quat.push(o.quaternion.clone());
    rest.scl.push(o.scale.clone());
  });
  return rest;
}

/** Records the current transforms of every node under `root` as its rest pose. */
export function captureRestPose(root: Object3D): void {
  restPoses.set(root, capture(root));
}

/** Restores every node of an imported model to its transform at import time (bind / rest pose). */
export function restoreRestPose(root: Object3D): void {
  const rest = restPoses.get(root);
  if (!rest) return;
  rest.nodes.forEach((o, i) => {
    o.position.copy(rest.pos[i]);
    o.quaternion.copy(rest.quat[i]);
    o.scale.copy(rest.scl[i]);
  });
}

/**
 * Graph-only copy of an imported model (meshes share geometry/materials, never rendered) whose rest pose is the
 * original's import-time pose, so it can be posed independently of the live model (e.g. sampling bone matrices at
 * arbitrary frames for collision or motion analysis).
 */
export function cloneWithRestPose(root: Object3D): Object3D {
  const clone = root.clone(true);
  const rest = restPoses.get(root);
  if (rest) {
    const nodes: Object3D[] = [];
    clone.traverse((o) => void nodes.push(o));
    nodes.forEach((o, i) => {
      if (i >= rest.nodes.length) return;
      o.position.copy(rest.pos[i]);
      o.quaternion.copy(rest.quat[i]);
      o.scale.copy(rest.scl[i]);
    });
  }
  restPoses.set(clone, capture(clone));
  return clone;
}
