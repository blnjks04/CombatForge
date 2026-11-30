import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mesh } from 'three';
import { createDefaultProject } from '../../data/presets/defaultPresets';
import { selectActiveMove, resetCombatStore, useCombatStore } from '../../store/useCombatStore';
import { useToastStore } from '../../lib/notify';
import { fitActiveMoveToClip, importModelBuffer, importModelFile, loadSampleRig, unloadModel } from './modelLoader';
import { useModelStore } from './modelStore';
import { buildSampleGlb, SAMPLE_RIG_FILE_NAME } from './sampleRig';

const ms = () => useModelStore.getState();
const toasts = () => useToastStore.getState().toasts;
const enc = (o: unknown) => new TextEncoder().encode(JSON.stringify(o)).buffer as ArrayBuffer;

function firstMesh(root: { traverse: (cb: (o: unknown) => void) => void }): Mesh {
  let mesh: Mesh | null = null;
  root.traverse((o) => {
    if (!mesh && (o as Mesh).isMesh) mesh = o as Mesh;
  });
  return mesh as unknown as Mesh;
}

beforeEach(() => {
  unloadModel();
  useToastStore.setState({ toasts: [] });
  resetCombatStore(createDefaultProject());
});

describe('importModelBuffer', () => {
  it('loads the sample rig: custom mode, first clip active, status ready, success toast', async () => {
    const model = await loadSampleRig();
    expect(model).not.toBeNull();
    expect(ms().model).toBe(model);
    expect(ms().mode).toBe('custom');
    expect(ms().status).toBe('ready');
    expect(ms().activeClipName).toBe('Slash');
    expect(model!.fileName).toBe(SAMPLE_RIG_FILE_NAME);
    expect(model!.bones.map((b) => b.name)).toContain('hand_r');
    expect(toasts().at(-1)?.kind).toBe('success');
  });

  it('disposes the replaced model', async () => {
    const first = await loadSampleRig();
    const spy = vi.spyOn(firstMesh(first!.scene).geometry, 'dispose');
    const second = await loadSampleRig();
    expect(second).not.toBe(first);
    expect(spy).toHaveBeenCalled();
    const spy2 = vi.spyOn(firstMesh(second!.scene).geometry, 'dispose');
    unloadModel();
    expect(spy2).toHaveBeenCalled();
    expect(ms().model).toBeNull();
    expect(ms().mode).toBe('procedural');
    expect(ms().status).toBe('idle');
  });

  it('only the latest of two concurrent imports wins', async () => {
    const [a, b] = await Promise.all([loadSampleRig(), importModelBuffer(buildSampleGlb(), 'second.glb')]);
    expect(a).toBeNull();
    expect(b).not.toBeNull();
    expect(ms().model?.fileName).toBe('second.glb');
  });

  it('rejects a .gltf with external files with a clear error + toast', async () => {
    const json = { asset: { version: '2.0' }, buffers: [{ uri: 'hero.bin', byteLength: 12 }], scenes: [{ nodes: [] }], scene: 0 };
    const res = await importModelBuffer(enc(json), 'hero.gltf');
    expect(res).toBeNull();
    expect(ms().status).toBe('error');
    expect(ms().error).toContain('hero.bin');
    expect(ms().model).toBeNull();
    expect(toasts().at(-1)?.kind).toBe('error');
  });

  it('reports parse errors and unsupported files', async () => {
    const bad = new Uint8Array(buildSampleGlb().slice(0, 64)); // truncated GLB
    expect(await importModelBuffer(bad.buffer, 'broken.glb')).toBeNull();
    expect(ms().status).toBe('error');
    expect(await importModelFile(new File(['x'], 'hero.fbx'))).toBeNull();
    expect(ms().error).toContain('.glb');
  });

  it('imports a File (as picked or dropped)', async () => {
    const file = new File([buildSampleGlb()], 'dropped.glb', { type: 'model/gltf-binary' });
    const model = await importModelFile(file);
    expect(model?.fileName).toBe('dropped.glb');
    expect(ms().status).toBe('ready');
  });
});

describe('fitActiveMoveToClip', () => {
  it('sets totalFrames = round(duration * 60) in exactly one undo step and keeps ranges valid', async () => {
    await loadSampleRig(); // Slash, 1.0 s
    const before = selectActiveMove(useCombatStore.getState())!;
    expect(before.totalFrames).not.toBe(60);
    const past = useCombatStore.getState().past.length;
    expect(fitActiveMoveToClip()).toBe(true);
    const after = selectActiveMove(useCombatStore.getState())!;
    expect(after.totalFrames).toBe(60);
    expect(useCombatStore.getState().past.length).toBe(past + 1);
    for (const r of [...after.windows, ...after.hitboxes]) {
      expect(r.startFrame).toBeGreaterThanOrEqual(0);
      expect(r.endFrame).toBeLessThanOrEqual(59);
      expect(r.startFrame).toBeLessThanOrEqual(r.endFrame);
    }
    // already fitted: no extra history entry
    expect(fitActiveMoveToClip()).toBe(false);
    expect(useCombatStore.getState().past.length).toBe(past + 1);
    useCombatStore.getState().undo();
    expect(selectActiveMove(useCombatStore.getState())!.totalFrames).toBe(before.totalFrames);
  });

  it('uses the selected clip and does nothing in bind pose', async () => {
    await loadSampleRig();
    ms().setActiveClip('Idle'); // 2.0 s
    fitActiveMoveToClip();
    expect(selectActiveMove(useCombatStore.getState())!.totalFrames).toBe(120);
    ms().setActiveClip(null);
    expect(fitActiveMoveToClip()).toBe(false);
  });
});
