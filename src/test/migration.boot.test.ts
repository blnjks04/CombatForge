import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultProject } from '../data/presets/defaultPresets';
import { serializeProject } from '../lib/projectIO';
import { STORAGE_KEY } from '../lib/constants';

/*
 * v1 → v2 migration end to end:
 *  - the LocalStorage boot path (a v1 project saved by the old app is migrated when the store
 *    module initialises, keeps its data, and is written back as v2 by the autosave),
 *  - openProjectFile (file picker → import → success + migration info toast, warnings, errors).
 * Every test re-imports the store with fresh module state (vi.resetModules) so the boot code runs.
 */

const picked = vi.hoisted(() => ({ file: null as null | { name: string; text: string } }));
vi.mock('../lib/download', async (importOriginal) => {
  const orig = await importOriginal<typeof import('../lib/download')>();
  return { ...orig, pickTextFile: vi.fn(async () => picked.file), downloadTextFile: vi.fn() };
});

/** The default project as the v1 app wrote it, with distinctive user edits. */
function v1Project(opts: { withVersion?: boolean } = {}) {
  const p = JSON.parse(serializeProject(createDefaultProject()));
  if (opts.withVersion === false) delete p.version;
  else p.version = 1;
  p.name = 'Legacy Souls Project';
  for (const w of p.weapons) {
    for (const m of w.moves) {
      delete m.rootMotion;
      delete m.feedbackCues;
      delete m.ueMontagePath;
      for (const h of m.hitboxes) delete h.attachBone;
    }
  }
  for (const e of p.enemies) delete e.patterns;
  const kt2 = p.weapons[1].moves[1];
  kt2.name = 'Legacy Iaido';
  kt2.baseDamage = 123;
  kt2.hitboxes[0].position = [0.11, 1.22, 1.33];
  p.enemies[2].maxHp = 4321;
  p.player.attackPower = 135;
  p.activeWeaponId = p.weapons[1].id;
  p.activeMoveId = kt2.id;
  p.activeEnemyId = p.enemies[2].id;
  return p;
}

async function bootStore() {
  const store = await import('../store/useCombatStore');
  const toasts = await import('../lib/notify');
  return { ...store, useToastStore: toasts.useToastStore };
}

beforeEach(() => {
  vi.resetModules();
  window.localStorage.clear();
  picked.file = null;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('migration: LocalStorage boot path', () => {
  for (const withVersion of [true, false]) {
    it(`a v1 project in ${STORAGE_KEY} (${withVersion ? 'version: 1' : 'no version field'}) is migrated on store init and keeps its data`, async () => {
      expect(STORAGE_KEY).toBe('combatforge3d.project.v1');
      const v1 = v1Project({ withVersion });
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(v1));
      const { useCombatStore, selectActiveMove } = await bootStore();
      const st = useCombatStore.getState();
      const p = st.project;

      expect(p.version).toBe(2);
      expect(p.name).toBe('Legacy Souls Project');
      // selection restored from the stored ids
      expect(p.activeWeaponId).toBe(v1.activeWeaponId);
      expect(p.activeMoveId).toBe(v1.activeMoveId);
      expect(p.activeEnemyId).toBe(v1.activeEnemyId);
      const move = selectActiveMove(st)!;
      expect(move).toMatchObject({ name: 'Legacy Iaido', baseDamage: 123 });
      expect(move.hitboxes[0].position).toEqual([0.11, 1.22, 1.33]);
      expect(p.enemies[2].maxHp).toBe(4321);
      expect(p.player.attackPower).toBe(135);
      // every v1 field is kept (windows, hitboxes, links, routes) …
      expect(p.weapons.map((w) => w.moves.map((m) => m.windows))).toEqual(v1.weapons.map((w: { moves: { windows: unknown }[] }) => w.moves.map((m) => m.windows)));
      expect(p.weapons.map((w) => w.comboRoutes)).toEqual(v1.weapons.map((w: { comboRoutes: unknown }) => w.comboRoutes));
      expect(p.weapons.flatMap((w) => w.moves.map((m) => m.nextCombos))).toEqual(
        v1.weapons.flatMap((w: { moves: { nextCombos: unknown }[] }) => w.moves.map((m) => m.nextCombos)),
      );
      // … and the v2 defaults are injected
      for (const m of p.weapons.flatMap((w) => w.moves)) {
        expect(m.rootMotion).toEqual([]);
        expect(m.feedbackCues).toEqual([]);
        expect(m.ueMontagePath).toBeUndefined();
        expect(m.hitboxes.every((h) => h.attachBone === 'root')).toBe(true);
      }
      expect(p.enemies.every((e) => Array.isArray(e.patterns) && e.patterns.length === 0)).toBe(true);
      // boot is not an undoable step and starts on the studio at frame 0
      expect(st.past).toEqual([]);
      expect(st.future).toEqual([]);
      expect(st.activeTab).toBe('studio');
      expect(st.currentFrame).toBe(0);
    });
  }

  it('the autosave writes the migrated project back as v2 (same key), keeping the edits', async () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(v1Project()));
    vi.useFakeTimers();
    const { startAutosave, useCombatStore } = await bootStore();
    const stop = startAutosave(100);
    vi.advanceTimersByTime(150);
    stop();
    const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY)!);
    expect(saved.version).toBe(2);
    expect(saved.name).toBe('Legacy Souls Project');
    expect(saved.weapons[1].moves[1]).toMatchObject({ name: 'Legacy Iaido', baseDamage: 123, rootMotion: [], feedbackCues: [] });
    expect(saved.weapons[1].moves[1].hitboxes[0].attachBone).toBe('root');
    expect(useCombatStore.getState().lastSavedAt).not.toBeNull();
  });

  it('migrated data is editable with the v2 actions right away (undo returns to the migrated state)', async () => {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(v1Project()));
    const { useCombatStore, selectActiveMove } = await bootStore();
    const move = selectActiveMove(useCombatStore.getState())!;
    useCombatStore.getState().addRootMotionSegment(move.id, { forwardMeters: 1 });
    useCombatStore.getState().addFeedbackCue(move.id, { type: 'sfx_impact' });
    expect(selectActiveMove(useCombatStore.getState())!.rootMotion).toHaveLength(1);
    useCombatStore.getState().undo();
    useCombatStore.getState().undo();
    expect(selectActiveMove(useCombatStore.getState())!.rootMotion).toEqual([]);
    expect(selectActiveMove(useCombatStore.getState())!.feedbackCues).toEqual([]);
  });

  it('a v2 project in storage boots unchanged (no migration round-trip drift)', async () => {
    const p = createDefaultProject();
    p.name = 'Already v2';
    p.weapons[0].moves[0].rootMotion = [{ id: 'rm_keep', startFrame: 2, endFrame: 9, forwardMeters: 0.7, lateralMeters: 0, yawDeg: 10, easing: 'ease_out' }];
    p.weapons[0].moves[0].hitboxes[0].attachBone = 'hand_r';
    window.localStorage.setItem(STORAGE_KEY, serializeProject(p));
    const { useCombatStore } = await bootStore();
    expect(serializeProject(useCombatStore.getState().project)).toBe(serializeProject(p));
  });

  it('corrupt JSON, an empty weapons list or a non-object fall back to the default preset', async () => {
    for (const bad of ['{not json', JSON.stringify({ ...v1Project(), weapons: [] }), '"text"', '[]']) {
      vi.resetModules();
      window.localStorage.setItem(STORAGE_KEY, bad);
      const { useCombatStore } = await bootStore();
      const p = useCombatStore.getState().project;
      expect(p.name).toBe(createDefaultProject().name);
      expect(p.version).toBe(2);
      expect(p.weapons.length).toBeGreaterThan(0);
    }
  });
});

describe('migration: openProjectFile', () => {
  const toastsOf = (store: Awaited<ReturnType<typeof bootStore>>) => store.useToastStore.getState().toasts.map((t) => ({ kind: t.kind, title: t.title }));

  it('a v1 file: success toast + "v1 → v2" migration info toast, data intact, one undo step back', async () => {
    const store = await bootStore();
    picked.file = { name: 'legacy.combatforge.json', text: JSON.stringify(v1Project()) };
    const before = store.useCombatStore.getState().project;
    await expect(store.useCombatStore.getState().openProjectFile()).resolves.toBe(true);

    const toasts = toastsOf(store);
    expect(toasts.filter((t) => t.kind === 'success')).toHaveLength(1);
    const info = toasts.filter((t) => t.kind === 'info');
    expect(info).toHaveLength(1);
    expect(info[0].title).toContain('v1 → v2');
    expect(store.useToastStore.getState().toasts.find((t) => t.kind === 'success')!.message).toBe('legacy.combatforge.json');

    const st = store.useCombatStore.getState();
    expect(st.project.name).toBe('Legacy Souls Project');
    expect(st.project.version).toBe(2);
    expect(store.selectActiveMove(st)).toMatchObject({ name: 'Legacy Iaido', baseDamage: 123, rootMotion: [], feedbackCues: [] });
    expect(st.project.enemies.every((e) => Array.isArray(e.patterns))).toBe(true);
    expect(st.past).toHaveLength(1);
    st.undo();
    // undo restores the data (selection is kept where it still exists, see store.history.test)
    const after = store.useCombatStore.getState().project;
    expect(after.name).toBe(before.name);
    expect(after.weapons).toBe(before.weapons);
    expect(after.enemies).toBe(before.enemies);
  });

  it('a file without a version is migrated from v1 as well', async () => {
    const store = await bootStore();
    picked.file = { name: 'old.json', text: JSON.stringify(v1Project({ withVersion: false })) };
    await store.useCombatStore.getState().openProjectFile();
    expect(toastsOf(store).filter((t) => t.kind === 'info').map((t) => t.title)).toEqual([expect.stringContaining('v1 → v2')]);
  });

  it('a v2 file loads without a migration toast', async () => {
    const store = await bootStore();
    const p = createDefaultProject();
    p.name = 'Fresh v2';
    picked.file = { name: 'fresh.json', text: serializeProject(p) };
    await expect(store.useCombatStore.getState().openProjectFile()).resolves.toBe(true);
    expect(toastsOf(store)).toEqual([{ kind: 'success', title: expect.any(String) }]);
    expect(store.useCombatStore.getState().project.name).toBe('Fresh v2');
  });

  it('a file from a newer schema loads with a warning toast', async () => {
    const store = await bootStore();
    const p = JSON.parse(serializeProject(createDefaultProject()));
    p.version = 3;
    picked.file = { name: 'future.json', text: JSON.stringify(p) };
    await expect(store.useCombatStore.getState().openProjectFile()).resolves.toBe(true);
    const kinds = toastsOf(store).map((t) => t.kind);
    expect(kinds).toContain('success');
    expect(kinds).toContain('warning');
    expect(kinds).not.toContain('info');
    expect(store.useCombatStore.getState().project.version).toBe(2);
  });

  it('invalid JSON or a project without weapons: error toast, state untouched, no history', async () => {
    const store = await bootStore();
    const before = store.useCombatStore.getState().project;
    for (const text of ['{ broken', JSON.stringify({ name: 'x', weapons: [] }), JSON.stringify({ name: 'no weapons key' })]) {
      picked.file = { name: 'bad.json', text };
      await expect(store.useCombatStore.getState().openProjectFile()).resolves.toBe(false);
    }
    const toasts = toastsOf(store);
    expect(toasts.filter((t) => t.kind === 'error')).toHaveLength(3);
    expect(toasts.some((t) => t.kind === 'success' || t.kind === 'info')).toBe(false);
    expect(store.useCombatStore.getState().project).toBe(before);
    expect(store.useCombatStore.getState().past).toEqual([]);
  });

  it('a cancelled picker does nothing', async () => {
    const store = await bootStore();
    picked.file = null;
    await expect(store.useCombatStore.getState().openProjectFile()).resolves.toBe(false);
    expect(toastsOf(store)).toEqual([]);
    expect(store.useCombatStore.getState().past).toEqual([]);
  });
});
