/**
 * Headless motion intake: read a GLB (bytes, no DOM, no WebGL) and turn its clips into numbers an agent can decide on.
 *
 * - `readMotionAsset(bytes)`: GLTFLoader in headless mode (lib/motion/gltfLoader: no textures, Draco meshes empty) →
 *   `buildRig` (the viewport's own fit-to-1.8 m, bone scan, clip naming) → a posable clone (viewport3d BoneSampler,
 *   the same sampler the collision and tip-speed probes use).
 * - `describeMotionAsset`: skeleton (names, hierarchy, rest pose) and clips (duration, frames at 60 fps, animated bones).
 * - `extractClipRootMotion`: root (or hips) delta per frame (lib/motion/inPlace `measureRootDelta`, the definition the
 *   in-place playback removes) → character frame → `fitRootMotion` segments + fit error.
 * - `analyzeClip`: extraction + the move fitted to the clip (`applyClipToMove`) + tip path / speed of that move
 *   (`sampleRigTipPath`, the timeline graph's function) + `analyzeSwing`.
 *
 * Units: meters in the fit-normalized rig (the model stands ~1.8 m tall, like in the viewport), degrees, 60 Hz frames.
 */
import { type AnimationClip, Matrix4, type Object3D, PropertyBinding, Vector3 } from 'three';
import type { MotionType, MoveData, RootMotionSegment, Vec3 } from '../../types/combat';
import { DEFAULT_FPS } from '../constants';
import { createMove } from '../factories';
import { evaluateRootMotion } from '../../features/feel/rootMotion';
import { clipTimeForMove } from '../../features/viewport3d/animTime';
import { type BoneSampler, getSampler } from '../../features/viewport3d/attachSampler';
import { clipDurationToFrames, inspectGltfSource } from '../../features/viewport3d/gltfImport';
import type { RigBoneInfo } from '../../features/viewport3d/modelStore';
import { applyClipToMove, type ApplyClipResult, framesForClip, type PhaseWindowsProposal } from './applyClip';
import { parseGltfBuffer } from './gltfLoader';
import { measureRootDelta, wrapDeg180 } from './inPlace';
import { buildRig, type RigModel } from './rig';
import { fitRootMotion, type RootMotionFitError, type RootPathSample } from './rootMotionFit';
import { analyzeSwing, type RootAt, type SwingAnalysis, type SwingOptions } from './swing';
import { pickTipBoneName, sampleRigTipPath, tipSpeedsFromPath } from './tipPath';

export class MotionIntakeError extends Error {
  readonly code: 'invalid_file' | 'not_found' | 'invalid_argument';
  constructor(code: MotionIntakeError['code'], message: string) {
    super(message);
    this.name = 'MotionIntakeError';
    this.code = code;
  }
}

export interface MotionAsset {
  fileName: string;
  rig: RigModel;
  sampler: BoneSampler;
  /** Things the reader skipped or guessed (textures are always skipped and not listed). */
  warnings: string[];
  texturesSkipped: number;
  dracoSkipped: number;
}

function toArrayBuffer(bytes: ArrayBuffer | Uint8Array): ArrayBuffer {
  if (bytes instanceof ArrayBuffer) return bytes;
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

/** Reads a .glb / self-contained .gltf. Throws MotionIntakeError('invalid_file') when it cannot be read. */
export async function readMotionAsset(bytes: ArrayBuffer | Uint8Array, fileName = 'model.glb'): Promise<MotionAsset> {
  const buffer = toArrayBuffer(bytes);
  const info = inspectGltfSource(buffer);
  if (!info.ok) throw new MotionIntakeError('invalid_file', `${fileName}: ${info.reason}`);
  if (info.externalUris.length) {
    throw new MotionIntakeError(
      'invalid_file',
      `${fileName}: references external files (${info.externalUris.slice(0, 3).join(', ')}); export a .glb or a .gltf with embedded data.`,
    );
  }
  let parsed;
  try {
    parsed = await parseGltfBuffer(buffer, { headless: true });
  } catch (err) {
    throw new MotionIntakeError('invalid_file', `${fileName}: glTF parse failed (${err instanceof Error ? err.message : String(err)})`);
  }
  const rig = buildRig(parsed.gltf, { skeletonFallback: true });
  const warnings: string[] = [];
  if (parsed.dracoSkipped) warnings.push(`${parsed.dracoSkipped} Draco-compressed mesh primitive(s) not decoded (skeleton and clips are unaffected)`);
  if (rig.boundsSource === 'skeleton') warnings.push('no mesh bounds: height normalization used the skeleton, so meters may be ~5-10% off the viewport');
  if (rig.boundsSource === 'none') warnings.push('no mesh or bone bounds: model kept at authored scale');
  if (!rig.bones.some((b) => b.isBone)) warnings.push('no skinned skeleton: only plain nodes are animated');
  return { fileName, rig, sampler: getSampler(rig), warnings, texturesSkipped: parsed.texturesSkipped, dracoSkipped: parsed.dracoSkipped };
}

/**
 * A MotionAsset over a rig that is already loaded (the viewport's LoadedModel): same sampler cache as the viewport's
 * collision / tip-speed probes, so the inspector's "extract from clip" measures exactly the model on screen.
 */
export function motionAssetFromRig(fileName: string, rig: Pick<RigModel, 'scene' | 'clips' | 'bones' | 'fitScale'>): MotionAsset {
  return {
    fileName,
    rig: { boundsSource: 'mesh', authoredHeight: 0, ...rig },
    sampler: getSampler(rig),
    warnings: [],
    texturesSkipped: 0,
    dracoSkipped: 0,
  };
}

export function findClip(asset: MotionAsset, name: string): AnimationClip {
  const c = asset.rig.clips.find((x) => x.name === name);
  if (!c) {
    throw new MotionIntakeError('not_found', `clip "${name}" not found; clips: ${asset.rig.clips.map((x) => `"${x.name}"`).join(', ') || '(none)'}`);
  }
  return c;
}

// ----------------------------------------------------------------------------- description

export interface ClipInfo {
  name: string;
  durationSec: number;
  /** Frames that play the clip once at 60 fps (= `clipDurationToFrames`, what "fit to clip" sets). */
  frames: number;
  /** Bones / nodes with at least one track (rig names), in skeleton order. */
  animatedBones: string[];
  trackCount: number;
}

export interface BoneInfo extends RigBoneInfo {
  /** Rest (import-time) local transform: translation (authored units), rotation quaternion [x,y,z,w], scale. */
  rest: { t: Vec3; r: [number, number, number, number]; s: Vec3 };
}

/** Rig names of the nodes the clip's tracks drive (name binding, or uuid binding for unnamed nodes). */
export function clipAnimatedNodes(asset: MotionAsset, clip: AnimationClip): string[] {
  const names = new Set<string>();
  for (const t of clip.tracks) {
    const nodeName = PropertyBinding.parseTrackName(t.name).nodeName;
    if (!nodeName) continue;
    const node = asset.rig.scene.getObjectByName(nodeName) ?? asset.rig.scene.getObjectByProperty('uuid', nodeName);
    if (node?.name) names.add(node.name);
  }
  return asset.rig.bones.map((b) => b.name).filter((n) => names.has(n));
}

export function describeClip(asset: MotionAsset, clip: AnimationClip): ClipInfo {
  return {
    name: clip.name,
    durationSec: clip.duration,
    frames: clipDurationToFrames(clip.duration, DEFAULT_FPS),
    animatedBones: clipAnimatedNodes(asset, clip),
    trackCount: clip.tracks.length,
  };
}

const rnd = (v: number, d = 4) => {
  const k = 10 ** d;
  return Math.round(v * k) / k + 0;
};

export function describeMotionAsset(asset: MotionAsset) {
  const bones: BoneInfo[] = asset.rig.bones.map((b) => {
    const o = asset.rig.scene.getObjectByName(b.name);
    return {
      ...b,
      rest: o
        ? {
            t: o.position.toArray().map((v) => rnd(v)) as Vec3,
            r: o.quaternion.toArray().map((v) => rnd(v, 5)) as [number, number, number, number],
            s: o.scale.toArray().map((v) => rnd(v)) as Vec3,
          }
        : { t: [0, 0, 0], r: [0, 0, 0, 1], s: [1, 1, 1] },
    };
  });
  return {
    fileName: asset.fileName,
    fitScale: asset.rig.fitScale,
    authoredHeight: asset.rig.authoredHeight,
    boundsSource: asset.rig.boundsSource,
    tipBone: pickTipBoneName(asset.rig),
    bones,
    clips: asset.rig.clips.map((c) => describeClip(asset, c)),
    warnings: asset.warnings,
    texturesSkipped: asset.texturesSkipped,
  };
}

// ----------------------------------------------------------------------------- sampling

type SampleMove = Pick<MoveData, 'totalFrames' | 'clipBinding' | 'animSpeed'>;

/** The frame grid a clip is sampled on: the move's (if bound / given) or the clip played once from 0. */
export function clipSampleMove(clip: AnimationClip, move?: SampleMove | null): SampleMove {
  if (move) return { totalFrames: move.totalFrames, clipBinding: move.clipBinding ?? { clipName: clip.name }, animSpeed: move.animSpeed };
  const base = { clipBinding: { clipName: clip.name }, animSpeed: undefined };
  return { ...base, totalFrames: framesForClip(base, clip.duration) };
}

/** Rig-space matrix of `bone` per frame, clip played as authored (never in place). */
function sampleBoneMatrices(asset: MotionAsset, clip: AnimationClip, move: SampleMove, node: Object3D): Matrix4[] {
  const out: Matrix4[] = [];
  const n = Math.max(1, Math.round(move.totalFrames));
  for (let f = 0; f < n; f++) {
    asset.sampler.pose(clip, f, clipTimeForMove(move, f, clip.duration), null);
    out.push(node.matrixWorld.clone());
  }
  return out;
}

// ----------------------------------------------------------------------------- facing

const SIDE_WORD = /(left|right)/i;
const SIDE_TOKEN = /(^|[_.\-\s:])([lr])(?=$|[_.\-\s:\d])/i;

function sideKey(name: string): { key: string; side: 'L' | 'R' } | null {
  const w = SIDE_WORD.exec(name);
  if (w) return { key: name.slice(0, w.index) + '*' + name.slice(w.index + w[0].length), side: w[1].toLowerCase() === 'left' ? 'L' : 'R' };
  const t = SIDE_TOKEN.exec(name);
  if (t) {
    const at = t.index + t[1].length;
    return { key: name.slice(0, at) + '*' + name.slice(at + 1), side: t[2].toLowerCase() === 'l' ? 'L' : 'R' };
  }
  return null;
}

export interface FacingEstimate {
  /** Studio yaw of the character's facing at frame 0 relative to +Z (degrees, + = right). */
  facingDeg: number;
  source: 'skeleton' | 'assumed' | 'override';
  pairs: number;
}

/**
 * Facing of the character in its REST pose (the import-time pose, usually a T- or A-pose, which is symmetric; a
 * clip's first frame is not: a run or a wind-up twists the body) from left / right bone pairs (`LeftArm`/`RightArm`,
 * `hand_l`/`hand_r`, `thigh.L`/`thigh.R`, ...): right = mean(R − L), forward = up × right. Under 15° from +Z it counts
 * as +Z; within 15° of a quarter turn it snaps to it. No pairs → +Z ("assumed", the glTF convention).
 * Root motion is measured relative to frame 0, so only this authored axis matters, not the pose at frame 0.
 */
export function estimateFacing(asset: MotionAsset): FacingEstimate {
  asset.sampler.pose(null, 0);
  const byKey = new Map<string, { L?: Vector3; R?: Vector3 }>();
  for (const b of asset.rig.bones) {
    const k = sideKey(b.name);
    const node = k ? asset.sampler.node(b.name) : null;
    if (!k || !node) continue;
    const e = byKey.get(k.key) ?? {};
    if (!e[k.side]) e[k.side] = new Vector3().setFromMatrixPosition(node.matrixWorld);
    byKey.set(k.key, e);
  }
  let rx = 0;
  let rz = 0;
  let pairs = 0;
  for (const e of byKey.values()) {
    if (!e.L || !e.R) continue;
    const dx = e.R.x - e.L.x;
    const dz = e.R.z - e.L.z;
    const len = Math.hypot(dx, dz);
    if (len < 1e-4) continue;
    rx += dx / len;
    rz += dz / len;
    pairs++;
  }
  if (!pairs || Math.hypot(rx, rz) < 1e-6) return { facingDeg: 0, source: 'assumed', pairs };
  // forward = up × right = (rz, 0, −rx); studio yaw of forward (−sin ψ, cos ψ) → ψ = atan2(−fx, fz)
  let deg = (Math.atan2(-rz, -rx) * 180) / Math.PI;
  deg = wrapDeg180(deg);
  const quarter = Math.round(deg / 90) * 90;
  if (Math.abs(deg) < 15) deg = 0;
  else if (Math.abs(deg - quarter) < 15) deg = wrapDeg180(quarter);
  return { facingDeg: deg, source: 'skeleton', pairs };
}

// ----------------------------------------------------------------------------- root motion

export interface ExtractOptions {
  /** Move whose frame grid (totalFrames, clipBinding.startTimeSec, animSpeed) is sampled; default = the clip once. */
  move?: SampleMove | null;
  /** Bone to extract from; default = auto (root, else hips). */
  bone?: string;
  /** Character facing at frame 0 (studio yaw degrees); default = estimated from the skeleton. */
  facingDeg?: number;
  toleranceMeters?: number;
  toleranceDeg?: number;
  /** Travel below this counts as "in place" (meters). Default 0.01 for a root bone (max distance), 0.15 for hips (net distance at the end). */
  minTravelMeters?: number;
  /** Turn below this counts as "in place" (degrees). Default 1 for a root bone (max), 30 for hips (net at the end). */
  minYawDeg?: number;
}

export interface RootTravel {
  /** Max horizontal distance from the frame-0 position (meters). */
  maxMeters: number;
  /** Character-frame travel at the last frame. */
  forwardMeters: number;
  lateralMeters: number;
  yawDeg: number;
  /** Max |yaw| over the clip (degrees). */
  maxYawDeg: number;
  /** Max vertical change of the bone (meters; not root motion, reported for information). */
  maxVerticalMeters: number;
}

export interface RootMotionExtraction {
  clipName: string;
  bone: string | null;
  boneRole: 'root' | 'hips' | 'override' | null;
  /** Why this bone (and why nothing, when in place). */
  reason: string;
  inPlace: boolean;
  facing: FacingEstimate;
  frames: number;
  travel: RootTravel | null;
  segments: RootMotionSegment[];
  error: RootMotionFitError | null;
  toleranceMeters: number;
  toleranceDeg: number;
  /** Character-frame path that was fitted (forward / lateral meters, yaw degrees), one entry per frame. */
  path: { forward: number; lateral: number; yawDeg: number }[];
  warnings: string[];
}

interface BoneTrack {
  name: string;
  samples: RootPathSample[];
  travel: RootTravel;
}

const ROOT_RE = /root/i;
const HIPS_RE = /hips|pelvis/i;

function trackOf(asset: MotionAsset, clip: AnimationClip, move: SampleMove, name: string, facingDeg: number): BoneTrack | null {
  const node = asset.sampler.node(name);
  if (!node) return null;
  const mats = sampleBoneMatrices(asset, clip, move, node);
  const ref = mats[0];
  const y0 = new Vector3().setFromMatrixPosition(ref).y;
  const fy = (facingDeg * Math.PI) / 180;
  const fwd: [number, number] = [-Math.sin(fy), Math.cos(fy)];
  const right: [number, number] = [-Math.cos(fy), -Math.sin(fy)];
  const samples: RootPathSample[] = [];
  const v = new Vector3();
  let yaw = 0;
  let prevWrapped = 0;
  let maxMeters = 0;
  let maxYaw = 0;
  let maxVert = 0;
  for (const m of mats) {
    const d = measureRootDelta(ref, m);
    yaw += wrapDeg180(d.yawDeg - prevWrapped); // unwrap
    prevWrapped = d.yawDeg;
    const forward = d.dx * fwd[0] + d.dz * fwd[1];
    const lateral = d.dx * right[0] + d.dz * right[1];
    samples.push({ x: -lateral + 0, z: forward + 0, yawDeg: yaw + 0 });
    maxMeters = Math.max(maxMeters, Math.hypot(d.dx, d.dz));
    maxYaw = Math.max(maxYaw, Math.abs(yaw));
    maxVert = Math.max(maxVert, Math.abs(v.setFromMatrixPosition(m).y - y0));
  }
  const last = samples[samples.length - 1];
  return {
    name,
    samples,
    travel: { maxMeters, forwardMeters: last.z, lateralMeters: -last.x, yawDeg: last.yawDeg, maxYawDeg: maxYaw, maxVerticalMeters: maxVert },
  };
}

function minDepth(asset: MotionAsset, names: string[], re?: RegExp): string | null {
  let best: RigBoneInfo | null = null;
  for (const b of asset.rig.bones) {
    if (!names.includes(b.name) || (re && !re.test(b.name))) continue;
    if (!best || b.depth < best.depth) best = b;
  }
  return best?.name ?? null;
}

/** Root motion of one clip (see ExtractOptions). Never throws for an in-place clip: `inPlace` + `reason` instead. */
export function extractClipRootMotion(asset: MotionAsset, clipName: string, opts: ExtractOptions = {}): RootMotionExtraction {
  const clip = findClip(asset, clipName);
  const move = clipSampleMove(clip, opts.move);
  const warnings: string[] = [];
  const facing: FacingEstimate =
    opts.facingDeg !== undefined ? { facingDeg: wrapDeg180(opts.facingDeg), source: 'override', pairs: 0 } : estimateFacing(asset);
  if (facing.facingDeg !== 0) {
    warnings.push(
      `character faces ${facing.facingDeg}° from +Z at frame 0: root motion is expressed in its own facing, but the viewport shows the model as authored (rotate it to face +Z in the DCC tool)`,
    );
  }
  const base = {
    clipName: clip.name,
    facing,
    frames: Math.max(1, Math.round(move.totalFrames)),
    toleranceMeters: opts.toleranceMeters ?? 0.01,
    toleranceDeg: opts.toleranceDeg ?? 1,
  };
  const empty = (reason: string, bone: string | null, role: RootMotionExtraction['boneRole'], travel: RootTravel | null, path: RootMotionExtraction['path'] = []) => ({
    ...base,
    bone,
    boneRole: role,
    reason,
    inPlace: true,
    travel,
    segments: [],
    error: null,
    path,
    warnings,
  });

  const thresholds = (role: 'root' | 'hips' | 'override') => ({
    m: opts.minTravelMeters ?? (role === 'hips' ? 0.15 : 0.01),
    d: opts.minYawDeg ?? (role === 'hips' ? 30 : 1),
  });
  /**
   * A root bone travels when it moves at all. Hips always sway and twist, so they count only with a NET change at the
   * end (or an excursion of more than 0.5 m / 90°): an in-place run or a swing's hip twist is not root motion.
   */
  const significant = (t: RootTravel, role: 'root' | 'hips' | 'override') => {
    const th = thresholds(role);
    if (role !== 'hips') return t.maxMeters >= th.m || t.maxYawDeg >= th.d;
    const net = Math.hypot(t.forwardMeters, t.lateralMeters);
    return net >= th.m || Math.abs(t.yawDeg) >= th.d || t.maxMeters >= Math.max(0.5, th.m) || t.maxYawDeg >= Math.max(90, th.d);
  };

  let chosen: BoneTrack | null = null;
  let role: 'root' | 'hips' | 'override' = 'root';
  let reason = '';
  if (opts.bone) {
    if (!asset.rig.bones.some((b) => b.name === opts.bone)) {
      throw new MotionIntakeError('not_found', `bone "${opts.bone}" not found; bones: ${asset.rig.bones.slice(0, 40).map((b) => b.name).join(', ')}`);
    }
    chosen = trackOf(asset, clip, move, opts.bone, facing.facingDeg);
    role = 'override';
    reason = `bone "${opts.bone}" given by the caller`;
    if (chosen && !significant(chosen.travel, role)) {
      return empty(`in place: "${opts.bone}" travels ${chosen.travel.maxMeters.toFixed(3)} m / ${chosen.travel.maxYawDeg.toFixed(1)}°`, opts.bone, role, chosen.travel);
    }
  } else {
    const animated = clipAnimatedNodes(asset, clip);
    if (!animated.length) return empty('in place: the clip animates no node', null, null, null);
    const rootName = minDepth(asset, animated, ROOT_RE) ?? minDepth(asset, animated);
    const rootRole = rootName && HIPS_RE.test(rootName) && !ROOT_RE.test(rootName) ? 'hips' : 'root';
    const rootTrack = rootName ? trackOf(asset, clip, move, rootName, facing.facingDeg) : null;
    if (rootTrack && significant(rootTrack.travel, rootRole)) {
      chosen = rootTrack;
      role = rootRole;
      reason = rootRole === 'hips' ? `"${rootName}" is the top animated bone (no separate root bone)` : `root bone "${rootName}" travels`;
    } else {
      const hipsName = minDepth(asset, animated.filter((n) => n !== rootName), HIPS_RE);
      const hipsTrack = hipsName ? trackOf(asset, clip, move, hipsName, facing.facingDeg) : null;
      if (hipsTrack && significant(hipsTrack.travel, 'hips')) {
        chosen = hipsTrack;
        role = 'hips';
        reason = `root "${rootName}" is static, hips "${hipsName}" travel`;
      } else {
        const t = hipsTrack ?? rootTrack;
        const th = thresholds('hips');
        const desc = (name: string, tr: RootTravel) =>
          `"${name}" net ${Math.hypot(tr.forwardMeters, tr.lateralMeters).toFixed(3)} m / ${tr.yawDeg.toFixed(1)}°, max ${tr.maxMeters.toFixed(3)} m`;
        const rootDesc = !rootTrack ? 'no root' : rootRole === 'hips' ? `hips ${desc(rootTrack.name, rootTrack.travel)}` : `root "${rootTrack.name}" static`;
        return empty(
          `in place: no root travel (${rootDesc}${hipsTrack ? `, hips ${desc(hipsTrack.name, hipsTrack.travel)}` : ''}; hips need ${th.m} m / ${th.d}° net)`,
          (hipsTrack ?? rootTrack)?.name ?? null,
          null,
          t?.travel ?? null,
        );
      }
    }
  }
  if (!chosen) return empty('bone could not be sampled', null, null, null);
  if (role === 'hips' && chosen.travel.maxYawDeg >= 15 && Math.abs(chosen.travel.yawDeg) < 0.5 * chosen.travel.maxYawDeg) {
    warnings.push(`hips yaw goes out and back (max ${chosen.travel.maxYawDeg.toFixed(0)}°, end ${chosen.travel.yawDeg.toFixed(0)}°): probably body twist; it is extracted as root yaw`);
  }
  const fit = fitRootMotion(chosen.samples, { toleranceMeters: opts.toleranceMeters, toleranceDeg: opts.toleranceDeg });
  return {
    ...base,
    bone: chosen.name,
    boneRole: role,
    reason,
    inPlace: false,
    travel: chosen.travel,
    segments: fit.segments,
    error: fit.error,
    toleranceMeters: fit.toleranceMeters,
    toleranceDeg: fit.toleranceDeg,
    path: chosen.samples.map((s) => ({ forward: s.z, lateral: -s.x, yawDeg: s.yawDeg })),
    warnings,
  };
}

// ----------------------------------------------------------------------------- swing + apply

export type BladeAxis = '+x' | '-x' | '+y' | '-y' | '+z' | '-z';

export interface TipOptions {
  /** Bone / socket holding the weapon; default = the timeline graph's choice (`pickTipBoneName`). */
  tipBone?: string;
  /** Blade length in meters from the bone origin along `bladeAxis`; default 0 = the bone origin (as the graph). */
  bladeLength?: number;
  /** Bone-local axis the blade points along; default '+z'. */
  bladeAxis?: BladeAxis;
}

export interface AnalyzeOptions extends Omit<ExtractOptions, 'move'>, TipOptions {
  /** Clip time shown at frame 0 (seconds); default = the base move's binding offset for this clip, else 0. */
  startTimeSec?: number;
  /** Extract root motion and play the clip in place (default true). False = the clip's own travel stays in the pose. */
  extractRootMotion?: boolean;
  swing?: SwingOptions;
}

export interface ClipAnalysis {
  clip: ClipInfo;
  rootMotion: RootMotionExtraction | null;
  /** The move the swing was measured on (frame grid, binding, root motion). */
  move: MoveData;
  tip: { bone: string; bladeLength: number; bladeAxis: BladeAxis } | null;
  /** Tip speed per frame (m/s), same function as the timeline graph. */
  speeds: number[];
  swing: SwingAnalysis | null;
  warnings: string[];
}

const AXES: Record<BladeAxis, Vec3> = { '+x': [1, 0, 0], '-x': [-1, 0, 0], '+y': [0, 1, 0], '-y': [0, -1, 0], '+z': [0, 0, 1], '-z': [0, 0, -1] };

/** Tip spec with the blade length converted from meters to the bone's local units. */
function tipSpec(asset: MotionAsset, bone: string, length: number, axis: BladeAxis) {
  if (!(length > 0)) return { bone };
  const node = asset.sampler.node(bone);
  const scale = node ? new Vector3().setFromMatrixScale(node.matrixWorld).x || 1 : 1;
  const a = AXES[axis];
  return { bone, localOffset: [(a[0] * length) / scale, (a[1] * length) / scale, (a[2] * length) / scale] as Vec3 };
}

/** Root extraction + fitted move + tip speed + swing proposals for one clip. */
export function analyzeClip(asset: MotionAsset, clipName: string, opts: AnalyzeOptions = {}, baseMove?: MoveData | null): ClipAnalysis {
  const clip = findClip(asset, clipName);
  const warnings = [...asset.warnings];
  const base = baseMove ?? createMove({ name: clip.name, windows: [], hitboxes: [] });
  // Sample on the grid of the move fitted to the clip (its length, binding offset and anim speed).
  const grid = fitMoveToClip(asset, base, clipName, { startTimeSec: opts.startTimeSec }).move;
  const rm = opts.extractRootMotion === false ? null : extractClipRootMotion(asset, clipName, { ...opts, move: grid });
  if (rm) warnings.push(...rm.warnings);
  const move = fitMoveToClip(asset, base, clipName, { rootMotion: rm, startTimeSec: opts.startTimeSec }).move;
  const tipBone = opts.tipBone ?? pickTipBoneName(asset.rig);
  if (opts.tipBone && !asset.sampler.node(opts.tipBone)) throw new MotionIntakeError('not_found', `tip bone "${opts.tipBone}" not found`);
  const axis = opts.bladeAxis ?? '+z';
  const length = Math.max(0, opts.bladeLength ?? 0);
  let speeds: number[] = [];
  let swing: SwingAnalysis | null = null;
  if (tipBone) {
    asset.sampler.pose(clip, 0, clipTimeForMove(move, 0, clip.duration), null);
    const path = sampleRigTipPath(asset.sampler, move, clip, tipSpec(asset, tipBone, length, axis));
    if (path) {
      speeds = tipSpeedsFromPath(path, DEFAULT_FPS);
      // "Forward" for reach / direction = the character's own facing (rest-pose estimate) turned by the root yaw.
      const facingDeg = rm?.facing.facingDeg ?? 0;
      const roots: RootAt[] = path.map((_, f) => {
        const r = evaluateRootMotion(move, f);
        return { offset: r.offset, yawDeg: r.yawDeg + facingDeg };
      });
      swing = analyzeSwing(
        path.map((p) => p.toArray() as Vec3),
        speeds,
        roots,
        opts.swing,
      );
    }
  } else warnings.push('no bone to measure the weapon tip on');
  return {
    clip: describeClip(asset, clip),
    rootMotion: rm,
    move,
    tip: tipBone ? { bone: tipBone, bladeLength: length, bladeAxis: axis } : null,
    speeds,
    swing,
    warnings,
  };
}

export interface FitMoveOptions {
  /** Extraction to write (null / undefined = keep root motion). */
  rootMotion?: RootMotionExtraction | null;
  startTimeSec?: number;
  windows?: PhaseWindowsProposal;
  motionType?: MotionType;
}

/** `applyClipToMove` with the clip's duration from the asset. */
export function fitMoveToClip(asset: MotionAsset, move: MoveData, clipName: string, opts: FitMoveOptions = {}): ApplyClipResult {
  const clip = findClip(asset, clipName);
  const rm = opts.rootMotion;
  return applyClipToMove(move, {
    clipName: clip.name,
    clipDurationSec: clip.duration,
    startTimeSec: opts.startTimeSec,
    rootMotion: rm && rm.bone ? { bone: rm.bone, segments: rm.segments } : rm ? { bone: '', segments: [] } : undefined,
    windows: opts.windows,
    motionType: opts.motionType,
  });
}
