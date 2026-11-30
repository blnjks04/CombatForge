/**
 * Pure helpers of the GLB/GLTF importer: source inspection, hierarchy scan + name
 * de-duplication, fit-to-height normalization and clip <-> timeline frame math.
 * No loader, no DOM, no store: everything here is unit tested.
 */
import type { Object3D } from 'three';
import type { Vec3 } from '../../types/combat';
import { DEFAULT_FPS } from '../../lib/constants';
import type { RigBoneInfo } from './modelStore';

/** Height the importer scales every model to (meters). */
export const TARGET_MODEL_HEIGHT = 1.8;

export type ModelFileKind = 'glb' | 'gltf';

/** File kind from the extension (case-insensitive), null when unsupported. */
export function getModelFileKind(fileName: string): ModelFileKind | null {
  const m = /\.(glb|gltf)$/i.exec(fileName.trim());
  return m ? (m[1].toLowerCase() as ModelFileKind) : null;
}

export type GltfSourceInfo =
  | { ok: true; kind: ModelFileKind; externalUris: string[] }
  | { ok: false; reason: string };

const GLB_MAGIC = 0x46546c67; // 'glTF'
const CHUNK_JSON = 0x4e4f534a;

interface UriHolder {
  uri?: unknown;
}

/** Every `buffers[].uri` / `images[].uri` that is not an embedded data URI. */
export function findExternalUris(json: unknown): string[] {
  if (!json || typeof json !== 'object') return [];
  const j = json as { buffers?: UriHolder[]; images?: UriHolder[] };
  const out: string[] = [];
  for (const list of [j.buffers, j.images]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const uri = item && typeof item.uri === 'string' ? item.uri : null;
      if (uri && !/^data:/i.test(uri)) out.push(uri);
    }
  }
  return [...new Set(out)];
}

/**
 * Sniffs a .glb / .gltf payload without the loader: detects the container and lists external
 * references (a self-contained file has none). The magic bytes win over the file extension.
 */
export function inspectGltfSource(buffer: ArrayBuffer): GltfSourceInfo {
  if (buffer.byteLength < 4) return { ok: false, reason: '파일이 비어 있거나 너무 작습니다.' };
  const dv = new DataView(buffer);
  if (dv.getUint32(0, true) === GLB_MAGIC) {
    if (buffer.byteLength < 20) return { ok: false, reason: 'GLB 헤더가 손상되었습니다.' };
    const version = dv.getUint32(4, true);
    if (version !== 2) return { ok: false, reason: `glTF ${version}.x 는 지원하지 않습니다 (glTF 2.0만 지원).` };
    const jsonLen = dv.getUint32(12, true);
    if (dv.getUint32(16, true) !== CHUNK_JSON || 20 + jsonLen > buffer.byteLength) {
      return { ok: false, reason: 'GLB JSON 청크를 읽을 수 없습니다.' };
    }
    try {
      const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, jsonLen)));
      // A GLB buffer without uri is the embedded BIN chunk.
      return { ok: true, kind: 'glb', externalUris: findExternalUris(json) };
    } catch {
      return { ok: false, reason: 'GLB JSON 청크가 올바른 JSON이 아닙니다.' };
    }
  }
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer)));
  } catch {
    return { ok: false, reason: 'glTF/GLB 파일이 아닙니다 (GLB 헤더도, JSON도 아님).' };
  }
  const asset = (json as { asset?: { version?: unknown } } | null)?.asset;
  if (!asset || typeof asset.version !== 'string') return { ok: false, reason: 'glTF asset.version 정보가 없습니다.' };
  if (!asset.version.startsWith('2')) return { ok: false, reason: `glTF ${asset.version} 은 지원하지 않습니다 (glTF 2.0만 지원).` };
  return { ok: true, kind: 'gltf', externalUris: findExternalUris(json) };
}

/** `base`, else `base_1`, `base_2`, ... (first one not in `used`); registers the result in `used`. */
export function uniqueName(base: string, used: Set<string>): string {
  let name = base;
  for (let i = 1; used.has(name); i++) name = `${base}_${i}`;
  used.add(name);
  return name;
}

/** Hierarchy nodes usable as attach targets: bones and plain transform nodes (empties / sockets). */
export function isRigNode(o: Object3D): boolean {
  if ((o as { isBone?: boolean }).isBone) return true;
  return (o.type === 'Object3D' || o.type === 'Group') && o.name.trim() !== '';
}

/**
 * Scans the hierarchy under `root` (root itself excluded) into RigBoneInfo[] in depth-first
 * order. Names are made unique IN PLACE (`hand`, `hand_1`, ...; unnamed bones become `bone_<n>`)
 * so every entry can be found again with getObjectByName. Animation tracks keep binding: the
 * first node in depth-first order keeps its name, unnamed nodes are bound by uuid.
 */
export function scanRig(root: Object3D): RigBoneInfo[] {
  const used = new Set<string>();
  const out: RigBoneInfo[] = [];
  let unnamed = 0;
  const visit = (o: Object3D, parent: string | null, depth: number) => {
    let nextParent = parent;
    let nextDepth = depth;
    if (o !== root && isRigNode(o)) {
      const isBone = (o as { isBone?: boolean }).isBone === true;
      const base = o.name.trim() || `bone_${unnamed++}`;
      const name = uniqueName(base, used);
      o.name = name;
      out.push({ name, parent, depth, isBone });
      nextParent = name;
      nextDepth = depth + 1;
    }
    for (const c of o.children) visit(c, nextParent, nextDepth);
  };
  visit(root, null, 0);
  return out;
}

export interface Bounds {
  min: Vec3;
  max: Vec3;
}

export interface FitTransform {
  /** Uniform scale. */
  scale: number;
  /** Translation applied after scaling (p' = p * scale + offset). */
  offset: Vec3;
}

/**
 * Uniform scale + offset so the bounds stand `targetHeight` tall, feet (min y) on y = 0,
 * centred on the origin in X/Z. Flat or invalid bounds keep scale 1 (only re-centred).
 */
export function computeFitTransform(b: Bounds, targetHeight = TARGET_MODEL_HEIGHT): FitTransform {
  const valid = [...b.min, ...b.max].every(Number.isFinite) && b.max[1] >= b.min[1];
  if (!valid) return { scale: 1, offset: [0, 0, 0] };
  const height = b.max[1] - b.min[1];
  const scale = height > 1e-6 ? targetHeight / height : 1;
  const cx = (b.min[0] + b.max[0]) / 2;
  const cz = (b.min[2] + b.max[2]) / 2;
  return { scale, offset: [-cx * scale, -b.min[1] * scale, -cz * scale] };
}

/** Move length that plays a clip exactly once: max(1, round(duration * fps)). */
export function clipDurationToFrames(durationSec: number, fps: number = DEFAULT_FPS): number {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return 1;
  return Math.max(1, Math.round(durationSec * fps));
}

/** Clip time (seconds) shown at a timeline frame: frame / fps, clamped to [0, duration]. */
export function clipTimeAtFrame(frame: number, durationSec: number, fps: number = DEFAULT_FPS): number {
  const d = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
  const t = (Number.isFinite(frame) ? frame : 0) / fps;
  return t < 0 ? 0 : t > d ? d : t;
}

/** De-duplicates clip names (`Attack`, `Attack_1`, ...) and names unnamed clips `Clip_<n>`. */
export function uniqueClipNames(names: string[]): string[] {
  const used = new Set<string>();
  return names.map((n, i) => uniqueName(n.trim() || `Clip_${i}`, used));
}
