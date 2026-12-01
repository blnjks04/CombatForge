/**
 * GLB/GLTF import pipeline (runtime): sniff -> GLTFLoader.parse -> normalize (~1.8 m, feet on
 * y=0, centred, glTF +Z forward kept) -> bone scan -> modelStore.setModel. Also unloading /
 * disposal, the rest pose used for "bind pose" playback and the "fit move to clip" action.
 */
import {
  type AnimationClip,
  Box3,
  Group,
  type Material,
  type Mesh,
  type Object3D,
  Quaternion,
  type SkinnedMesh,
  type Texture,
  Vector3,
} from 'three';
import { type GLTF, GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { createId } from '../../lib/id';
import { notify } from '../../lib/notify';
import { selectActiveMove, useCombatStore } from '../../store/useCombatStore';
import { applyTotalFrames, MAX_TOTAL_FRAMES } from '../../lib/frames';
import {
  clipDurationToFrames,
  computeFitTransform,
  getModelFileKind,
  inspectGltfSource,
  scanRig,
  uniqueClipNames,
} from './gltfImport';
import { clearCachedModel, loadCachedModel, saveCachedModel } from './modelPersistence';
import { getMoveClip, type LoadedModel, useModelStore } from './modelStore';
import { buildSampleGlb, SAMPLE_RIG_FILE_NAME } from './sampleRig';

/** Name of the wrapper group CustomRig mounts (normalization lives on its child). */
export const CUSTOM_RIG_NAME = 'custom-rig';

// ----------------------------------------------------------------------------- rest pose

interface RestPose {
  nodes: Object3D[];
  pos: Vector3[];
  quat: Quaternion[];
  scl: Vector3[];
}

const restPoses = new WeakMap<Object3D, RestPose>();

function captureRestPose(root: Object3D): RestPose {
  const rest: RestPose = { nodes: [], pos: [], quat: [], scl: [] };
  root.traverse((o) => {
    rest.nodes.push(o);
    rest.pos.push(o.position.clone());
    rest.quat.push(o.quaternion.clone());
    rest.scl.push(o.scale.clone());
  });
  return rest;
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
 * Graph-only copy of an imported model (meshes share geometry/materials, never rendered) whose
 * rest pose is the original's import-time pose, so it can be posed independently of the live
 * model (e.g. sampling bone matrices at arbitrary frames for collision).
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
  restPoses.set(clone, captureRestPose(clone));
  return clone;
}

// ----------------------------------------------------------------------------- bone lookup

const nodeCache = new WeakMap<LoadedModel, Map<string, Object3D | null>>();

/** Node of the loaded model by (de-duplicated) bone name, cached per model. */
export function getModelNode(model: LoadedModel, name: string): Object3D | null {
  let cache = nodeCache.get(model);
  if (!cache) {
    cache = new Map();
    nodeCache.set(model, cache);
  }
  if (!cache.has(name)) {
    const known = model.bones.some((b) => b.name === name);
    cache.set(name, known ? (model.scene.getObjectByName(name) ?? null) : null);
  }
  return cache.get(name) ?? null;
}

// ----------------------------------------------------------------------------- dispose

function disposeMaterial(m: Material): void {
  for (const value of Object.values(m)) {
    if (value && typeof value === 'object' && (value as Texture).isTexture) (value as Texture).dispose();
  }
  m.dispose();
}

/** Frees GPU resources (geometries, materials, textures, skeleton bone textures) of a model. */
export function disposeObject3D(root: Object3D): void {
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry?.dispose();
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) if (m) disposeMaterial(m);
    const skinned = o as SkinnedMesh;
    if (skinned.isSkinnedMesh) skinned.skeleton?.dispose();
  });
}

// ----------------------------------------------------------------------------- parse + normalize

export function parseGltf(buffer: ArrayBuffer): Promise<GLTF> {
  return new Promise((resolve, reject) => {
    try {
      new GLTFLoader().parse(buffer, '', resolve, (err) => reject(err));
    } catch (err) {
      reject(err);
    }
  });
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === 'object' && 'message' in err && typeof (err as { message: unknown }).message === 'string') {
    return (err as { message: string }).message;
  }
  return String(err);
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

/** Wraps + normalizes a parsed glTF into a LoadedModel (does not touch the store). */
export function buildLoadedModel(gltf: GLTF, fileName: string): LoadedModel {
  const content = gltf.scene;
  const box = computeModelBounds(content);
  const fit = box.isEmpty()
    ? { scale: 1, offset: [0, 0, 0] as [number, number, number] }
    : computeFitTransform({ min: box.min.toArray(), max: box.max.toArray() });

  const fitGroup = new Group();
  fitGroup.name = 'custom-rig-fit';
  fitGroup.scale.setScalar(fit.scale);
  fitGroup.position.set(fit.offset[0], fit.offset[1], fit.offset[2]);
  fitGroup.add(content);
  const wrapper = new Group();
  wrapper.name = CUSTOM_RIG_NAME;
  wrapper.add(fitGroup);

  const bones = scanRig(content);
  content.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    // Bounds of skinned meshes are bind-pose bounds; animated limbs must not be culled.
    if ((o as SkinnedMesh).isSkinnedMesh) mesh.frustumCulled = false;
  });

  const clips: AnimationClip[] = gltf.animations ?? [];
  uniqueClipNames(clips.map((c) => c.name)).forEach((n, i) => {
    clips[i].name = n;
  });

  restPoses.set(wrapper, captureRestPose(wrapper));
  return { id: createId('model'), fileName, scene: wrapper, clips, bones, fitScale: fit.scale };
}

// ----------------------------------------------------------------------------- store actions

let loadToken = 0;

function fail(message: string): void {
  useModelStore.getState().setStatus('error', message);
  notify('error', '모델 불러오기 실패', message, 5000);
}

/** Replaces the current model (disposing the old one). */
function installModel(model: LoadedModel | null): void {
  const old = useModelStore.getState().model;
  useModelStore.getState().setModel(model);
  if (old && old !== model) disposeObject3D(old.scene);
}

/**
 * Imports a .glb / self-contained .gltf from memory. Resolves with the model (null on error or
 * when a newer import superseded this one). Status + toasts go through modelStore / notify.
 */
export async function importModelBuffer(
  buffer: ArrayBuffer,
  fileName: string,
  opts: { quiet?: boolean; persist?: boolean } = {},
): Promise<LoadedModel | null> {
  // Phase 4: keep a copy of the bytes for the IndexedDB cache (the parser may detach / consume them).
  const persistCopy = opts.persist === false ? null : buffer.slice(0);
  const token = ++loadToken;
  useModelStore.getState().setStatus('loading');
  const info = inspectGltfSource(buffer);
  if (!info.ok) {
    fail(`${fileName}: ${info.reason}`);
    return null;
  }
  if (info.externalUris.length) {
    const list = info.externalUris.slice(0, 3).join(', ') + (info.externalUris.length > 3 ? ' …' : '');
    fail(`${fileName}: 외부 파일(${list})을 참조하는 .gltf는 브라우저에서 불러올 수 없습니다. .glb 또는 데이터가 임베드된 .gltf로 내보내 주세요.`);
    return null;
  }
  let gltf: GLTF;
  try {
    gltf = await parseGltf(buffer);
  } catch (err) {
    if (token === loadToken) fail(`${fileName}: glTF 파싱 실패 (${errorMessage(err)})`);
    return null;
  }
  if (token !== loadToken) {
    disposeObject3D(gltf.scene);
    return null;
  }
  let model: LoadedModel;
  try {
    model = buildLoadedModel(gltf, fileName);
  } catch (err) {
    disposeObject3D(gltf.scene);
    fail(`${fileName}: 모델 정리 실패 (${errorMessage(err)})`);
    return null;
  }
  installModel(model);
  if (persistCopy) void saveCachedModel(fileName, persistCopy);
  if (!opts.quiet) {
    const boneCount = model.bones.filter((b) => b.isBone).length;
    notify('success', '모델을 불러왔습니다', `${fileName} · 본 ${boneCount}개 · 클립 ${model.clips.length}개`);
  }
  return model;
}

/** Imports a dropped / picked file (.glb or .gltf). */
export async function importModelFile(file: File): Promise<LoadedModel | null> {
  if (!getModelFileKind(file.name)) {
    ++loadToken;
    fail(`${file.name}: 지원하지 않는 형식입니다. .glb 또는 .gltf 파일을 선택하세요.`);
    return null;
  }
  let buffer: ArrayBuffer;
  try {
    buffer = await file.arrayBuffer();
  } catch (err) {
    ++loadToken;
    fail(`${file.name}: 파일을 읽을 수 없습니다 (${errorMessage(err)})`);
    return null;
  }
  return importModelBuffer(buffer, file.name);
}

/** Loads the built-in sample rig through the same pipeline as a file import. */
export function loadSampleRig(): Promise<LoadedModel | null> {
  return importModelBuffer(buildSampleGlb(), SAMPLE_RIG_FILE_NAME);
}

/** Unloads the model (disposing it) and returns to the procedural mannequin. */
export function unloadModel(): void {
  ++loadToken;
  const old = useModelStore.getState().model;
  useModelStore.getState().clear();
  if (old) disposeObject3D(old.scene);
  void clearCachedModel();
}

let restoreStarted = false;

/**
 * Phase 4: restores the model cached in IndexedDB (last import of this browser) once per session.
 * No-op when a model is already loaded / loading, nothing is cached, or IndexedDB is unavailable.
 */
export async function restoreCachedModel(opts: { force?: boolean } = {}): Promise<LoadedModel | null> {
  if (restoreStarted && !opts.force) return null;
  restoreStarted = true;
  const cached = await loadCachedModel();
  const st = useModelStore.getState();
  if (!cached || st.model || st.status === 'loading') return null;
  const model = await importModelBuffer(cached.buffer, cached.fileName, { quiet: true, persist: false });
  if (model) notify('info', '이전 모델을 복원했습니다', `${cached.fileName} (브라우저 캐시)`);
  return model;
}

/**
 * Sets the active move's totalFrames to the active clip's length (60 fps) through the same
 * range-preserving logic as the inspector's "Total frames" field. Exactly one undo step.
 */
export function fitActiveMoveToClip(): boolean {
  const s = useCombatStore.getState();
  const move = selectActiveMove(s);
  const clip = getMoveClip(useModelStore.getState(), move);
  if (!move || !clip) return false;
  const wanted = clipDurationToFrames(clip.duration);
  const frames = Math.min(wanted, MAX_TOTAL_FRAMES);
  if (frames === move.totalFrames) {
    notify('info', '이미 클립 길이와 같습니다', `${clip.name} · ${frames}f`);
    return false;
  }
  s.mutateMove(move.id, `Fit move to clip "${clip.name}"`, (m) => applyTotalFrames(m, frames));
  if (wanted > MAX_TOTAL_FRAMES) {
    notify('warning', '클립이 최대 길이보다 깁니다', `${clip.name}: ${wanted}f → ${MAX_TOTAL_FRAMES}f로 제한`);
  } else {
    notify('success', '무브 길이를 클립에 맞췄습니다', `${move.name}: ${frames}f (${clip.duration.toFixed(2)}s)`);
  }
  return true;
}
