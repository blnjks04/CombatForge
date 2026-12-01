/**
 * Test fixtures: hand-assembled GLBs with KNOWN motion (ground truth from the studio's own `evaluateRootMotion`), built
 * in memory so no binary is committed. Used by the lib/motion, viewport and MCP motion tests.
 *
 * Character: an `Armature` node (optional uniform scale = "authored in centimeters / scaled armature", optional yaw =
 * "authored facing another axis") holding one skinned box mesh (1.8 m tall, textured with an embedded PNG) and the
 * bones  root > pelvis > spine_01 > {upperarm_l, upperarm_r > lowerarm_r > hand_r}.
 * Clips (keys at 60 fps):
 * - "StepTurn": the ROOT bone follows `STEP_TURN_TRUTH` (forward + right step with a right turn), the arm idles.
 * - "Swing": in place; overhead vertical strike of the right arm: wind-up (frames 0–18), hold (18–24), strike (24–37,
 *   peak tip speed on frame 31 = `SWING_PEAK_FRAME`), recovery (37–60). See `swingArmPitch`.
 * - "HipsWalk": the root has a constant key (static), the PELVIS walks 2 m forward over 60 frames (linear).
 * - "Idle": in place; pelvis sways 2 cm, spine twists ±6°.
 * Optional (`attackClips`): parametric overhead strikes with a forward step of the root, e.g. `GREATSWORD_ATTACK_CLIPS`
 * (used by scripts/pipeline-e2e.mjs to stand in for a real three-hit greatsword motion).
 */
import { Euler, Quaternion } from 'three';
import type { RootMotionSegment } from '../../types/combat';
import { evaluateRootMotion } from '../../features/feel/rootMotion';

type V3 = [number, number, number];
type Q4 = [number, number, number, number];

export const STEP_TURN_TRUTH: RootMotionSegment[] = [
  { id: 't1', startFrame: 4, endFrame: 22, forwardMeters: 1.2, lateralMeters: 0.4, yawDeg: 0, easing: 'ease_out' },
  { id: 't2', startFrame: 22, endFrame: 46, forwardMeters: 0.6, lateralMeters: 0, yawDeg: 90, easing: 'ease_in_out' },
];
export const STEP_TURN_FRAMES = 61; // 1.0 s
export const SWING_PEAK_FRAME = 31;
export const SWING_FRAMES = 61;
export const PNG_1X1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

export interface FixtureOptions {
  /** Uniform scale of the Armature node; translations / mesh are authored in 1/scale units (0.01 = centimeters). */
  armatureScale?: number;
  /** Studio yaw of the character's facing (degrees, + = right): the Armature is turned by it. */
  facingDeg?: number;
  /** Embed a PNG texture on the material (default true). */
  texture?: boolean;
  /** Extra attack clips appended after the built-in ones (default none: the output is unchanged). */
  attackClips?: readonly AttackClipSpec[];
}

/**
 * A parametric overhead strike of the right arm (same pitch curve shape as "Swing"): wind-up 100° → 170° over frames
 * 0..windupEnd, hold, strike 170° → 310° over strikeStart..strikeEnd (fastest in its middle), recovery to 360° by the
 * last frame. The root steps `stepMeters` forward (ease in-out) over stepStart..stepEnd. One key per frame, frames + 1
 * keys (0..frames), so the clip lasts frames / 60 s and `motion_inspect` reports `frames`.
 */
export interface AttackClipSpec {
  name: string;
  /** 60 Hz frames that play the clip once (= motion_apply_clip's totalFrames). */
  frames: number;
  windupEnd: number;
  strikeStart: number;
  strikeEnd: number;
  stepMeters: number;
  stepStart: number;
  stepEnd: number;
}

/** Three greatsword strikes shaped like `baseline_plan` (heavy, 3 hits): totals 60 / 64 / 76, startup ≈ 19 / 20 / 24. */
export const GREATSWORD_ATTACK_CLIPS: readonly AttackClipSpec[] = [
  { name: 'GS_Slash1', frames: 60, windupEnd: 14, strikeStart: 17, strikeEnd: 26, stepMeters: 0.3, stepStart: 12, stepEnd: 26 },
  { name: 'GS_Slash2', frames: 64, windupEnd: 15, strikeStart: 18, strikeEnd: 27, stepMeters: 0.35, stepStart: 12, stepEnd: 27 },
  { name: 'GS_Finisher', frames: 76, windupEnd: 18, strikeStart: 22, strikeEnd: 32, stepMeters: 0.6, stepStart: 14, stepEnd: 32 },
];

/** Upper-arm pitch of an `AttackClipSpec` clip at frame f (degrees about X, see `swingArmPitch`). */
export function attackArmPitch(c: AttackClipSpec, f: number): number {
  if (f <= c.windupEnd) return 100 + 70 * smooth(f / c.windupEnd);
  if (f <= c.strikeStart) return 170;
  if (f <= c.strikeEnd) return 170 + 140 * smooth((f - c.strikeStart) / (c.strikeEnd - c.strikeStart));
  return 310 + 50 * smooth((f - c.strikeEnd) / Math.max(1, c.frames - c.strikeEnd));
}

class Bin {
  chunks: Uint8Array[] = [];
  length = 0;
  views: Record<string, unknown>[] = [];
  accessors: Record<string, unknown>[] = [];
  view(bytes: Uint8Array): number {
    const byteOffset = this.length;
    this.chunks.push(bytes);
    this.length += bytes.byteLength;
    const pad = (4 - (this.length % 4)) % 4;
    if (pad) {
      this.chunks.push(new Uint8Array(pad));
      this.length += pad;
    }
    this.views.push({ buffer: 0, byteOffset, byteLength: bytes.byteLength });
    return this.views.length - 1;
  }
  acc(data: Float32Array | Uint16Array | Uint8Array, componentType: number, type: string, count: number, extra: Record<string, unknown> = {}): number {
    const v = this.view(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    this.accessors.push({ bufferView: v, componentType, count, type, ...extra });
    return this.accessors.length - 1;
  }
  bytes(): Uint8Array {
    const out = new Uint8Array(this.length);
    let o = 0;
    for (const c of this.chunks) {
      out.set(c, o);
      o += c.byteLength;
    }
    return out;
  }
}

const FLOAT = 5126;
const USHORT = 5123;
const UBYTE = 5121;
const DEG = Math.PI / 180;

function qEuler(x: number, y: number, z: number): Q4 {
  const q = new Quaternion().setFromEuler(new Euler(x * DEG, y * DEG, z * DEG, 'XYZ'));
  return [q.x, q.y, q.z, q.w];
}

const BONES = ['root', 'pelvis', 'spine_01', 'upperarm_l', 'upperarm_r', 'lowerarm_r', 'hand_r'] as const;
type BoneName = (typeof BONES)[number];
const PARENT: Record<BoneName, BoneName | null> = {
  root: null,
  pelvis: 'root',
  spine_01: 'pelvis',
  upperarm_l: 'spine_01',
  upperarm_r: 'spine_01',
  lowerarm_r: 'upperarm_r',
  hand_r: 'lowerarm_r',
};
/** Rest translations in METERS (scaled by 1/armatureScale when written). The character's right is −X. */
const REST_T: Record<BoneName, V3> = {
  root: [0, 0, 0],
  pelvis: [0, 0.95, 0],
  spine_01: [0, 0.12, 0],
  upperarm_l: [0.21, 0.36, 0],
  upperarm_r: [-0.21, 0.36, 0],
  lowerarm_r: [0, -0.28, 0],
  hand_r: [0, -0.25, 0],
};

interface Channel {
  bone: BoneName;
  path: 'translation' | 'rotation';
  /** One key per frame (time = f / 60). */
  keys: (V3 | Q4)[];
}

const smooth = (u: number) => (u <= 0 ? 0 : u >= 1 ? 1 : (1 - Math.cos(Math.PI * u)) / 2);

/**
 * Upper-arm pitch (degrees about X; 0 = arm hanging down, 90 = pointing back, 180 = up, 270 = forward) of the swing
 * clip at frame f: ready stance 100° (raised behind), slow wind-up to 170° (frames 0–18), hold (18–24), overhead
 * strike to 310° = forward-down (24–37, fastest at 30.5 → backward-difference peak on frame 31), slow recovery to 360°.
 */
export function swingArmPitch(f: number): number {
  if (f <= 18) return 100 + 70 * smooth(f / 18);
  if (f <= 24) return 170;
  if (f <= 37) return 170 + 140 * smooth((f - 24) / 13);
  return 310 + 50 * smooth((f - 37) / 23);
}

function clips(s: number, attacks: readonly AttackClipSpec[] = []): Record<string, Channel[]> {
  const frames = (n: number) => Array.from({ length: n }, (_, f) => f);
  const m = (v: V3): V3 => [v[0] / s, v[1] / s, v[2] / s];
  const attackClips = Object.fromEntries(
    attacks.map((c): [string, Channel[]] => [
      c.name,
      [
        { bone: 'upperarm_r', path: 'rotation', keys: frames(c.frames + 1).map((f) => qEuler(attackArmPitch(c, f), 0, 0)) },
        {
          bone: 'root',
          path: 'translation',
          keys: frames(c.frames + 1).map((f) => m([0, 0, c.stepMeters * smooth((f - c.stepStart) / (c.stepEnd - c.stepStart))])),
        },
      ],
    ]),
  );
  return {
    StepTurn: [
      {
        bone: 'root',
        path: 'translation',
        keys: frames(STEP_TURN_FRAMES).map((f) => {
          const r = evaluateRootMotion({ rootMotion: STEP_TURN_TRUTH }, f);
          return m([r.offset[0], 0, r.offset[2]]);
        }),
      },
      {
        bone: 'root',
        path: 'rotation',
        keys: frames(STEP_TURN_FRAMES).map((f) => qEuler(0, -evaluateRootMotion({ rootMotion: STEP_TURN_TRUTH }, f).yawDeg, 0)),
      },
      { bone: 'upperarm_r', path: 'rotation', keys: frames(STEP_TURN_FRAMES).map((f) => qEuler(-10 * Math.sin(f / 10), 0, 0)) },
    ],
    Swing: [{ bone: 'upperarm_r', path: 'rotation', keys: frames(SWING_FRAMES).map((f) => qEuler(swingArmPitch(f), 0, 0)) }],
    HipsWalk: [
      { bone: 'root', path: 'translation', keys: [m([0, 0, 0]), m([0, 0, 0])] },
      { bone: 'pelvis', path: 'translation', keys: frames(61).map((f) => m([0, 0.95 + 0.02 * Math.sin(f / 5), (2 * f) / 60])) },
    ],
    Idle: [
      { bone: 'pelvis', path: 'translation', keys: frames(61).map((f) => m([0.02 * Math.sin((f / 60) * 2 * Math.PI), 0.95, 0])) },
      { bone: 'spine_01', path: 'rotation', keys: frames(61).map((f) => qEuler(0, 6 * Math.sin((f / 60) * 2 * Math.PI), 0)) },
    ],
    ...attackClips,
  };
}

/** Builds the fixture character as a GLB ArrayBuffer. */
export function buildFixtureGlb(opts: FixtureOptions = {}): ArrayBuffer {
  const s = opts.armatureScale ?? 1;
  const texture = opts.texture !== false;
  const b = new Bin();

  // skinned box: x ±0.3, y 0..1.8, z ±0.15 (meters → authored units), every vertex on `pelvis`
  const pos: number[] = [];
  for (const x of [-0.3, 0.3]) for (const y of [0, 1.8]) for (const z of [-0.15, 0.15]) pos.push(x / s, y / s, z / s);
  const idx = [0, 1, 3, 0, 3, 2, 4, 6, 7, 4, 7, 5, 0, 4, 5, 0, 5, 1, 2, 3, 7, 2, 7, 6, 0, 2, 6, 0, 6, 4, 1, 5, 7, 1, 7, 3];
  const uv: number[] = [];
  for (let i = 0; i < 8; i++) uv.push(i & 1, (i >> 1) & 1);
  const pelvisJoint = BONES.indexOf('pelvis');
  const joints = new Uint8Array(8 * 4);
  const weights = new Float32Array(8 * 4);
  for (let i = 0; i < 8; i++) {
    joints[i * 4] = pelvisJoint;
    weights[i * 4] = 1;
  }
  const min = [-0.3 / s, 0, -0.15 / s];
  const max = [0.3 / s, 1.8 / s, 0.15 / s];
  const aPos = b.acc(new Float32Array(pos), FLOAT, 'VEC3', 8, { min, max });
  const aUv = b.acc(new Float32Array(uv), FLOAT, 'VEC2', 8);
  const aJ = b.acc(joints, UBYTE, 'VEC4', 8);
  const aW = b.acc(weights, FLOAT, 'VEC4', 8);
  const aIdx = b.acc(new Uint16Array(idx), USHORT, 'SCALAR', idx.length);

  // inverse bind matrices: joints are unrotated at rest → IBM = translate(−armature-space position)
  const world: Record<string, V3> = {};
  for (const n of BONES) {
    const p = PARENT[n] ? world[PARENT[n]!] : [0, 0, 0];
    const t = REST_T[n];
    world[n] = [p[0] + t[0] / s, p[1] + t[1] / s, p[2] + t[2] / s];
  }
  const ibm: number[] = [];
  for (const n of BONES) ibm.push(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -world[n][0], -world[n][1], -world[n][2], 1);
  const aIbm = b.acc(new Float32Array(ibm), FLOAT, 'MAT4', BONES.length);

  let imageView = -1;
  if (texture) {
    const png = Uint8Array.from(atob(PNG_1X1), (c) => c.charCodeAt(0));
    imageView = b.view(png);
  }

  // nodes: 0 Armature, 1 mesh, 2.. bones
  const B0 = 2;
  const nodeOf = (n: BoneName) => B0 + BONES.indexOf(n);
  const nodes: Record<string, unknown>[] = [
    {
      name: 'Armature',
      children: [1, nodeOf('root')],
      ...(s !== 1 ? { scale: [s, s, s] } : {}),
      ...(opts.facingDeg ? { rotation: qEuler(0, -opts.facingDeg, 0) } : {}),
    },
    { name: 'Body', mesh: 0, skin: 0 },
  ];
  for (const n of BONES) {
    const t = REST_T[n];
    const children = BONES.filter((c) => PARENT[c] === n).map(nodeOf);
    nodes.push({ name: n, translation: [t[0] / s, t[1] / s, t[2] / s], ...(children.length ? { children } : {}) });
  }

  const animations = Object.entries(clips(s, opts.attackClips)).map(([name, chans]) => {
    const samplers: Record<string, unknown>[] = [];
    const channels: Record<string, unknown>[] = [];
    for (const c of chans) {
      const times = c.keys.map((_, i) => i / 60);
      const input = b.acc(new Float32Array(times), FLOAT, 'SCALAR', times.length, { min: [0], max: [Math.fround(times[times.length - 1])] });
      const output = b.acc(new Float32Array(c.keys.flat()), FLOAT, c.path === 'rotation' ? 'VEC4' : 'VEC3', c.keys.length);
      samplers.push({ input, output, interpolation: 'LINEAR' });
      channels.push({ sampler: samplers.length - 1, target: { node: nodeOf(c.bone), path: c.path } });
    }
    return { name, samplers, channels };
  });

  const bin = b.bytes();
  const material: Record<string, unknown> = { name: 'Body', pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1] } };
  if (texture) (material.pbrMetallicRoughness as Record<string, unknown>).baseColorTexture = { index: 0 };
  const json: Record<string, unknown> = {
    asset: { version: '2.0', generator: 'CombatForge motion test fixture' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes,
    meshes: [{ name: 'Body', primitives: [{ attributes: { POSITION: aPos, TEXCOORD_0: aUv, JOINTS_0: aJ, WEIGHTS_0: aW }, indices: aIdx, material: 0 }] }],
    materials: [material],
    skins: [{ inverseBindMatrices: aIbm, joints: BONES.map(nodeOf), skeleton: nodeOf('root') }],
    animations,
    buffers: [{ byteLength: bin.byteLength }],
    bufferViews: b.views,
    accessors: b.accessors,
  };
  if (texture) {
    json.images = [{ bufferView: imageView, mimeType: 'image/png' }];
    json.textures = [{ source: 0, sampler: 0 }];
    json.samplers = [{}];
  }
  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonLen = Math.ceil(jsonBytes.byteLength / 4) * 4;
  const total = 12 + 8 + jsonLen + 8 + bin.byteLength;
  const out = new ArrayBuffer(total);
  const dv = new DataView(out);
  const u8 = new Uint8Array(out);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonLen, true);
  dv.setUint32(16, 0x4e4f534a, true);
  u8.set(jsonBytes, 20);
  u8.fill(0x20, 20 + jsonBytes.byteLength, 20 + jsonLen);
  dv.setUint32(20 + jsonLen, bin.byteLength, true);
  dv.setUint32(24 + jsonLen, 0x004e4942, true);
  u8.set(bin, 28 + jsonLen);
  return out;
}
