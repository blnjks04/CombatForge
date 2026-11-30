/**
 * Deterministic, hand-assembled sample character (binary glTF 2.0) for trying the GLB rig
 * workflow without a file, and for tests / E2E (write the bytes to disk and upload them).
 *
 * Content: a low-poly box figure (~1.8 m, feet on y=0, facing +Z) as ONE skinned mesh with five
 * joints in a chain  pelvis > spine_01 > upperarm_r > lowerarm_r > hand_r  (UE-style names; the
 * character's right side is -X), a sword rigidly skinned to `hand_r`, vertex colors, and two
 * animation clips: "Slash" (1.0 s overhead slash with the right arm) and "Idle" (2.0 s sway).
 *
 * Pure: no DOM, no randomness. The same call always returns byte-identical output.
 */
import { Euler, Quaternion } from 'three';

type V3 = [number, number, number];

export const SAMPLE_RIG_FILE_NAME = 'combatforge_sample_rig.glb';
export const SAMPLE_RIG_JOINTS = ['pelvis', 'spine_01', 'upperarm_r', 'lowerarm_r', 'hand_r'] as const;
export const SAMPLE_RIG_CLIPS = [
  { name: 'Slash', duration: 1.0 },
  { name: 'Idle', duration: 2.0 },
] as const;

// Joint rest translations (relative to the parent joint) and resulting world positions.
const JOINT_T: Record<(typeof SAMPLE_RIG_JOINTS)[number], V3> = {
  pelvis: [0, 0.95, 0],
  spine_01: [0, 0.12, 0],
  upperarm_r: [-0.21, 0.36, 0],
  lowerarm_r: [0, -0.28, 0],
  hand_r: [0, -0.25, 0],
};
const JOINT_WORLD: V3[] = (() => {
  const out: V3[] = [];
  let acc: V3 = [0, 0, 0];
  for (const j of SAMPLE_RIG_JOINTS) {
    const t = JOINT_T[j];
    acc = [acc[0] + t[0], acc[1] + t[1], acc[2] + t[2]];
    out.push(acc);
  }
  return out;
})();

const BODY: V3 = [0.55, 0.6, 0.68];
const DARK: V3 = [0.25, 0.28, 0.34];
const ACCENT: V3 = [0.98, 0.45, 0.09];
const VISOR: V3 = [0.22, 0.74, 0.97];
const STEEL: V3 = [0.84, 0.87, 0.91];

interface Part {
  center: V3;
  size: V3;
  joint: number;
  color: V3;
}

/** Bind-pose geometry (model space). Joint index refers to SAMPLE_RIG_JOINTS. */
const PARTS: Part[] = [
  { center: [0.1, 0.45, 0], size: [0.13, 0.9, 0.15], joint: 0, color: DARK }, // leg L
  { center: [-0.1, 0.45, 0], size: [0.13, 0.9, 0.15], joint: 0, color: DARK }, // leg R
  { center: [0, 0.98, 0], size: [0.34, 0.16, 0.2], joint: 0, color: DARK }, // hips
  { center: [0, 1.28, 0], size: [0.38, 0.42, 0.22], joint: 1, color: BODY }, // torso
  { center: [0, 1.66, 0], size: [0.2, 0.28, 0.22], joint: 1, color: BODY }, // head (top at 1.80)
  { center: [0, 1.68, 0.115], size: [0.15, 0.04, 0.02], joint: 1, color: VISOR }, // visor
  { center: [0.25, 1.18, 0], size: [0.1, 0.52, 0.1], joint: 1, color: BODY }, // arm L (static)
  { center: [-0.21, 1.29, 0], size: [0.1, 0.28, 0.1], joint: 2, color: BODY }, // upper arm R
  { center: [-0.21, 1.025, 0], size: [0.09, 0.25, 0.09], joint: 3, color: BODY }, // forearm R
  { center: [-0.21, 0.86, 0], size: [0.09, 0.09, 0.1], joint: 4, color: DARK }, // hand R
  { center: [-0.21, 0.86, 0.07], size: [0.18, 0.035, 0.04], joint: 4, color: ACCENT }, // guard
  { center: [-0.21, 0.86, 0.5], size: [0.035, 0.07, 0.82], joint: 4, color: STEEL }, // blade (+Z)
];

// Box faces: normal + two tangent axes (u, v) so that u x v = normal (CCW winding seen from outside).
const FACES: { n: V3; u: V3; v: V3 }[] = [
  { n: [1, 0, 0], u: [0, 0, -1], v: [0, 1, 0] },
  { n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0] },
  { n: [0, 1, 0], u: [1, 0, 0], v: [0, 0, -1] },
  { n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1] },
  { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] },
  { n: [0, 0, -1], u: [-1, 0, 0], v: [0, 1, 0] },
];

function buildMesh() {
  const pos: number[] = [];
  const nrm: number[] = [];
  const col: number[] = [];
  const joints: number[] = [];
  const weights: number[] = [];
  const idx: number[] = [];
  for (const p of PARTS) {
    const h: V3 = [p.size[0] / 2, p.size[1] / 2, p.size[2] / 2];
    for (const f of FACES) {
      const base = pos.length / 3;
      for (const [su, sv] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ]) {
        for (let k = 0; k < 3; k++) pos.push(p.center[k] + (f.n[k] + su * f.u[k] + sv * f.v[k]) * h[k]);
        nrm.push(...f.n);
        col.push(...p.color);
        joints.push(p.joint, 0, 0, 0);
        weights.push(1, 0, 0, 0);
      }
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  return { pos, nrm, col, joints, weights, idx };
}

const DEG = Math.PI / 180;
function quat(x: number, y: number, z: number): number[] {
  const q = new Quaternion().setFromEuler(new Euler(x * DEG, y * DEG, z * DEG, 'XYZ'));
  // Round so the bytes are platform independent and stable.
  return [q.x, q.y, q.z, q.w].map((v) => Math.round(v * 1e6) / 1e6);
}

interface Track {
  joint: number;
  times: number[];
  /** Euler XYZ degrees per key. */
  keys: V3[];
}

const CLIP_TRACKS: Record<(typeof SAMPLE_RIG_CLIPS)[number]['name'], Track[]> = {
  Slash: [
    {
      joint: 2, // upperarm_r: raise overhead (wind-up), strike down/across, follow through
      times: [0, 0.3, 0.5, 0.65, 1.0],
      keys: [
        [0, 0, 0],
        [-150, 0, -30],
        [-80, 0, 20],
        [-30, 0, 35],
        [0, 0, 0],
      ],
    },
    {
      joint: 3, // lowerarm_r: bend during the wind-up
      times: [0, 0.3, 0.5, 1.0],
      keys: [
        [0, 0, 0],
        [-45, 0, 0],
        [-5, 0, 0],
        [0, 0, 0],
      ],
    },
    {
      joint: 1, // spine_01: twist into the swing
      times: [0, 0.3, 0.55, 1.0],
      keys: [
        [0, 0, 0],
        [-4, 30, 0],
        [6, -30, 0],
        [0, 0, 0],
      ],
    },
  ],
  Idle: [
    {
      joint: 1,
      times: [0, 1.0, 2.0],
      keys: [
        [0, 0, 0],
        [3, 4, 0],
        [0, 0, 0],
      ],
    },
    {
      joint: 2,
      times: [0, 1.0, 2.0],
      keys: [
        [-8, 0, -4],
        [-12, 0, -7],
        [-8, 0, -4],
      ],
    },
  ],
};

/** Binary writer: one bufferView + accessor per array, every view 4-byte aligned. */
class GlbBuilder {
  private chunks: Uint8Array[] = [];
  private length = 0;
  readonly bufferViews: Record<string, unknown>[] = [];
  readonly accessors: Record<string, unknown>[] = [];

  add(
    data: Float32Array | Uint16Array | Uint8Array,
    componentType: number,
    type: 'SCALAR' | 'VEC3' | 'VEC4' | 'MAT4',
    count: number,
    extra: { target?: number; min?: number[]; max?: number[]; normalized?: boolean } = {},
  ): number {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    const byteOffset = this.length;
    this.chunks.push(bytes);
    this.length += bytes.byteLength;
    const pad = (4 - (this.length % 4)) % 4;
    if (pad) {
      this.chunks.push(new Uint8Array(pad));
      this.length += pad;
    }
    const view: Record<string, unknown> = { buffer: 0, byteOffset, byteLength: bytes.byteLength };
    if (extra.target) view.target = extra.target;
    this.bufferViews.push(view);
    const acc: Record<string, unknown> = { bufferView: this.bufferViews.length - 1, componentType, count, type };
    if (extra.normalized) acc.normalized = true;
    if (extra.min) acc.min = extra.min;
    if (extra.max) acc.max = extra.max;
    this.accessors.push(acc);
    return this.accessors.length - 1;
  }

  bin(): Uint8Array {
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
const ARRAY_BUFFER = 34962;
const ELEMENT_ARRAY_BUFFER = 34963;

function minMax(values: number[], stride: number): { min: number[]; max: number[] } {
  const min = new Array<number>(stride).fill(Infinity);
  const max = new Array<number>(stride).fill(-Infinity);
  for (let i = 0; i < values.length; i++) {
    const k = i % stride;
    // Compare as float32, exactly like the stored data.
    const v = Math.fround(values[i]);
    if (v < min[k]) min[k] = v;
    if (v > max[k]) max[k] = v;
  }
  return { min, max };
}

/** Builds the sample rig as a binary glTF (GLB) ArrayBuffer. Deterministic. */
export function buildSampleGlb(): ArrayBuffer {
  const b = new GlbBuilder();
  const m = buildMesh();
  const vcount = m.pos.length / 3;
  const aPos = b.add(new Float32Array(m.pos), FLOAT, 'VEC3', vcount, { target: ARRAY_BUFFER, ...minMax(m.pos, 3) });
  const aNrm = b.add(new Float32Array(m.nrm), FLOAT, 'VEC3', vcount, { target: ARRAY_BUFFER });
  const aCol = b.add(new Float32Array(m.col), FLOAT, 'VEC3', vcount, { target: ARRAY_BUFFER });
  const aJoint = b.add(new Uint8Array(m.joints), UBYTE, 'VEC4', vcount, { target: ARRAY_BUFFER });
  const aWeight = b.add(new Float32Array(m.weights), FLOAT, 'VEC4', vcount, { target: ARRAY_BUFFER });
  const aIdx = b.add(new Uint16Array(m.idx), USHORT, 'SCALAR', m.idx.length, { target: ELEMENT_ARRAY_BUFFER });

  // Inverse bind matrices: joints are unrotated in the bind pose, so IBM = translate(-world). Column-major.
  const ibm: number[] = [];
  for (const w of JOINT_WORLD) ibm.push(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -w[0], -w[1], -w[2], 1);
  const aIbm = b.add(new Float32Array(ibm), FLOAT, 'MAT4', JOINT_WORLD.length);

  const JOINT_NODE0 = 2; // node index of the first joint (see `nodes`)
  const animations = SAMPLE_RIG_CLIPS.map((clip) => {
    const samplers: Record<string, unknown>[] = [];
    const channels: Record<string, unknown>[] = [];
    for (const t of CLIP_TRACKS[clip.name]) {
      const input = b.add(new Float32Array(t.times), FLOAT, 'SCALAR', t.times.length, {
        min: [Math.fround(t.times[0])],
        max: [Math.fround(t.times[t.times.length - 1])],
      });
      const output = b.add(new Float32Array(t.keys.flatMap((k) => quat(k[0], k[1], k[2]))), FLOAT, 'VEC4', t.keys.length);
      samplers.push({ input, output, interpolation: 'LINEAR' });
      channels.push({ sampler: samplers.length - 1, target: { node: JOINT_NODE0 + t.joint, path: 'rotation' } });
    }
    return { name: clip.name, samplers, channels };
  });

  const nodes: Record<string, unknown>[] = [
    { name: 'SampleRig', children: [1, 2] },
    { name: 'SampleRig_Mesh', mesh: 0, skin: 0 },
  ];
  SAMPLE_RIG_JOINTS.forEach((name, i) => {
    const node: Record<string, unknown> = { name, translation: JOINT_T[name] };
    if (i < SAMPLE_RIG_JOINTS.length - 1) node.children = [JOINT_NODE0 + i + 1];
    nodes.push(node);
  });

  const bin = b.bin();
  const json = {
    asset: { version: '2.0', generator: 'CombatForge 3D sample rig' },
    scene: 0,
    scenes: [{ name: 'SampleRigScene', nodes: [0] }],
    nodes,
    meshes: [
      {
        name: 'SampleRig_Mesh',
        primitives: [
          {
            attributes: { POSITION: aPos, NORMAL: aNrm, COLOR_0: aCol, JOINTS_0: aJoint, WEIGHTS_0: aWeight },
            indices: aIdx,
            material: 0,
          },
        ],
      },
    ],
    materials: [
      { name: 'SampleRig_Material', pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0.15, roughnessFactor: 0.6 } },
    ],
    skins: [{ name: 'SampleRig_Skin', inverseBindMatrices: aIbm, joints: SAMPLE_RIG_JOINTS.map((_, i) => JOINT_NODE0 + i), skeleton: JOINT_NODE0 }],
    animations,
    buffers: [{ byteLength: bin.byteLength }],
    bufferViews: b.bufferViews,
    accessors: b.accessors,
  };

  const jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPad = (4 - (jsonBytes.byteLength % 4)) % 4;
  const jsonLen = jsonBytes.byteLength + jsonPad;
  const total = 12 + 8 + jsonLen + 8 + bin.byteLength;
  const out = new ArrayBuffer(total);
  const dv = new DataView(out);
  const u8 = new Uint8Array(out);
  dv.setUint32(0, 0x46546c67, true); // 'glTF'
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonLen, true);
  dv.setUint32(16, 0x4e4f534a, true); // 'JSON'
  u8.set(jsonBytes, 20);
  u8.fill(0x20, 20 + jsonBytes.byteLength, 20 + jsonLen);
  const binHeader = 20 + jsonLen;
  dv.setUint32(binHeader, bin.byteLength, true);
  dv.setUint32(binHeader + 4, 0x004e4942, true); // 'BIN\0'
  u8.set(bin, binHeader + 8);
  return out;
}
