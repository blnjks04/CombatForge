import { describe, expect, it } from 'vitest';
import { Bone, Group, Mesh, Object3D } from 'three';
import {
  clipDurationToFrames,
  clipTimeAtFrame,
  computeFitTransform,
  findExternalUris,
  getModelFileKind,
  inspectGltfSource,
  scanRig,
  uniqueClipNames,
  uniqueName,
} from './gltfImport';

const enc = (o: unknown) => new TextEncoder().encode(typeof o === 'string' ? o : JSON.stringify(o)).buffer as ArrayBuffer;

describe('getModelFileKind', () => {
  it('accepts .glb / .gltf case-insensitively, rejects others', () => {
    expect(getModelFileKind('Hero.GLB')).toBe('glb');
    expect(getModelFileKind('rig.gltf')).toBe('gltf');
    expect(getModelFileKind('rig.fbx')).toBeNull();
    expect(getModelFileKind('glb')).toBeNull();
  });
});

describe('inspectGltfSource', () => {
  it('detects a self-contained .gltf (data URIs only)', () => {
    const json = { asset: { version: '2.0' }, buffers: [{ uri: 'data:application/octet-stream;base64,AAAA', byteLength: 3 }] };
    expect(inspectGltfSource(enc(json))).toEqual({ ok: true, kind: 'gltf', externalUris: [] });
  });

  it('lists external buffer / image references', () => {
    const json = {
      asset: { version: '2.0' },
      buffers: [{ uri: 'scene.bin', byteLength: 10 }],
      images: [{ uri: 'tex/albedo.png' }, { uri: 'tex/albedo.png' }, { bufferView: 0 }],
    };
    const info = inspectGltfSource(enc(json));
    expect(info).toEqual({ ok: true, kind: 'gltf', externalUris: ['scene.bin', 'tex/albedo.png'] });
    expect(findExternalUris(null)).toEqual([]);
  });

  it('rejects non-glTF payloads and glTF 1.0', () => {
    expect(inspectGltfSource(new ArrayBuffer(0)).ok).toBe(false);
    expect(inspectGltfSource(enc('hello world')).ok).toBe(false);
    expect(inspectGltfSource(enc({ foo: 1 })).ok).toBe(false);
    expect(inspectGltfSource(enc({ asset: { version: '1.0' } })).ok).toBe(false);
  });

  it('reads the JSON chunk of a GLB and rejects a truncated one', () => {
    const json = new TextEncoder().encode(JSON.stringify({ asset: { version: '2.0' }, images: [{ uri: 'a.png' }] }) + '  ');
    const len = Math.ceil(json.byteLength / 4) * 4;
    const buf = new ArrayBuffer(20 + len);
    const dv = new DataView(buf);
    dv.setUint32(0, 0x46546c67, true);
    dv.setUint32(4, 2, true);
    dv.setUint32(8, buf.byteLength, true);
    dv.setUint32(12, len, true);
    dv.setUint32(16, 0x4e4f534a, true);
    new Uint8Array(buf).fill(0x20, 20);
    new Uint8Array(buf).set(json, 20);
    expect(inspectGltfSource(buf)).toEqual({ ok: true, kind: 'glb', externalUris: ['a.png'] });
    expect(inspectGltfSource(buf.slice(0, 24)).ok).toBe(false);
  });
});

describe('uniqueName / uniqueClipNames', () => {
  it('suffixes duplicates', () => {
    const used = new Set<string>();
    expect(['hand', 'hand', 'hand', 'hand_1'].map((n) => uniqueName(n, used))).toEqual(['hand', 'hand_1', 'hand_2', 'hand_1_1']);
    expect(uniqueClipNames(['Attack', '', 'Attack', ' '])).toEqual(['Attack', 'Clip_1', 'Attack_1', 'Clip_3']);
  });
});

describe('scanRig', () => {
  it('collects bones + named empties with parent/depth, de-duplicating names in place', () => {
    const root = new Group();
    root.name = 'Scene';
    const armature = new Object3D();
    armature.name = 'Armature';
    const hips = new Bone();
    hips.name = 'hips';
    const handA = new Bone();
    handA.name = 'hand';
    const handB = new Bone();
    handB.name = 'hand';
    const unnamed = new Bone();
    const mesh = new Mesh();
    mesh.name = 'Body';
    const socket = new Object3D();
    socket.name = 'weapon_socket';
    const anon = new Object3D(); // unnamed empty: skipped, its children still scanned
    root.add(armature, mesh);
    armature.add(hips);
    hips.add(handA, handB, anon);
    anon.add(unnamed);
    handA.add(socket);

    const bones = scanRig(root);
    expect(bones).toEqual([
      { name: 'Armature', parent: null, depth: 0, isBone: false },
      { name: 'hips', parent: 'Armature', depth: 1, isBone: true },
      { name: 'hand', parent: 'hips', depth: 2, isBone: true },
      { name: 'weapon_socket', parent: 'hand', depth: 3, isBone: false },
      { name: 'hand_1', parent: 'hips', depth: 2, isBone: true },
      { name: 'bone_0', parent: 'hips', depth: 2, isBone: true },
    ]);
    // renamed in place so lookups by name are unambiguous
    expect(handB.name).toBe('hand_1');
    expect(root.getObjectByName('hand')).toBe(handA);
    expect(root.getObjectByName('bone_0')).toBe(unnamed);
    expect(root.name).toBe('Scene'); // root itself excluded
  });
});

describe('computeFitTransform', () => {
  it('scales to 1.8 m, puts the feet on y=0 and centres X/Z', () => {
    const fit = computeFitTransform({ min: [-50, 10, 20], max: [50, 190, 60] }); // a 180 cm rig, off-centre
    expect(fit.scale).toBeCloseTo(0.01, 10);
    const apply = (p: [number, number, number]) => p.map((v, i) => v * fit.scale + fit.offset[i]);
    const [x0, y0, z0] = apply([-50, 10, 20]);
    const [x1, y1, z1] = apply([50, 190, 60]);
    expect(y0).toBeCloseTo(0, 10);
    expect(y1).toBeCloseTo(1.8, 10);
    expect((x0 + x1) / 2).toBeCloseTo(0, 10);
    expect((z0 + z1) / 2).toBeCloseTo(0, 10);
  });

  it('keeps scale 1 for flat or invalid bounds', () => {
    expect(computeFitTransform({ min: [0, 1, 0], max: [2, 1, 2] })).toEqual({ scale: 1, offset: [-1, -1, -1] });
    expect(computeFitTransform({ min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }).scale).toBe(1);
    expect(computeFitTransform({ min: [0, 0, 0], max: [1, 0.9, 1] }, 1.8).scale).toBeCloseTo(2);
  });
});

describe('clip <-> frames', () => {
  it('clipDurationToFrames = max(1, round(duration * 60))', () => {
    expect(clipDurationToFrames(1)).toBe(60);
    expect(clipDurationToFrames(0.75)).toBe(45);
    expect(clipDurationToFrames(1.2583)).toBe(75);
    expect(clipDurationToFrames(0)).toBe(1);
    expect(clipDurationToFrames(0.001)).toBe(1);
    expect(clipDurationToFrames(Number.NaN)).toBe(1);
  });

  it('clipTimeAtFrame = frame / 60 clamped to the clip', () => {
    expect(clipTimeAtFrame(0, 1)).toBe(0);
    expect(clipTimeAtFrame(18, 1)).toBeCloseTo(0.3);
    expect(clipTimeAtFrame(90, 1)).toBe(1);
    expect(clipTimeAtFrame(-5, 1)).toBe(0);
    expect(clipTimeAtFrame(10, 0)).toBe(0);
  });
});
