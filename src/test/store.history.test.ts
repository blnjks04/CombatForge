import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  COALESCE_MS,
  loadProjectFromStorage,
  resetCombatStore,
  selectActiveMove,
  selectActiveWeapon,
  startAutosave,
  useCombatStore,
} from '../store/useCombatStore';
import { createDefaultProject } from '../data/presets/defaultPresets';
import { HISTORY_LIMIT, STORAGE_KEY } from '../lib/constants';
import { createComboLink, createEnemy, createMove, createPlayerStats, createRoute, createWeapon, createWindow } from '../lib/factories';
import { PROJECT_SCHEMA_VERSION, type CombatProject } from '../types/combat';

/** 2 weapons (A: 3 linked moves + route, B: 1 move), 2 enemies. Fully independent of preset content. */
function fixture(): CombatProject {
  const a1 = createMove({ id: 'mv_a1', name: 'A1', totalFrames: 40 });
  const a2 = createMove({ id: 'mv_a2', name: 'A2', totalFrames: 50, baseDamage: 60 });
  const a3 = createMove({ id: 'mv_a3', name: 'A3', totalFrames: 60, baseDamage: 80 });
  a1.nextCombos = [{ ...createComboLink('mv_a2', 'light'), id: 'lnk_12' }];
  a2.nextCombos = [{ ...createComboLink('mv_a3', 'light'), id: 'lnk_23' }];
  a3.nextCombos = [{ ...createComboLink('mv_a2', 'heavy'), id: 'lnk_32' }];
  const wa = createWeapon({ id: 'wpn_a', name: 'A', moves: [a1, a2, a3], comboRoutes: [{ ...createRoute('A123', ['mv_a1', 'mv_a2', 'mv_a3']), id: 'rt_a' }] });
  const wb = createWeapon({ id: 'wpn_b', name: 'B', moves: [createMove({ id: 'mv_b1', name: 'B1', totalFrames: 30 })], comboRoutes: [] });
  return {
    version: PROJECT_SCHEMA_VERSION,
    name: 'Store Fixture',
    weapons: [wa, wb],
    enemies: [createEnemy({ id: 'enm_1', name: 'E1' }), createEnemy({ id: 'enm_2', name: 'E2', maxHp: 900 })],
    player: createPlayerStats(),
    activeWeaponId: 'wpn_a',
    activeMoveId: 'mv_a1',
    activeEnemyId: 'enm_1',
  };
}

const st = () => useCombatStore.getState();
const moveById = (id: string) => st().project.weapons.flatMap((w) => w.moves).find((m) => m.id === id);
const weaponA = () => st().project.weapons.find((w) => w.id === 'wpn_a')!;

beforeEach(() => resetCombatStore(fixture()));
afterEach(() => vi.useRealTimers());

describe('store: undo/redo per action family', () => {
  it('moves: add / duplicate / remove are each one undoable step', () => {
    const id = st().addMove('wpn_a', { name: 'Added' })!;
    expect(weaponA().moves.map((m) => m.id)).toEqual(['mv_a1', 'mv_a2', 'mv_a3', id]);
    expect(st().project.activeMoveId).toBe(id);
    const dup = st().duplicateMove('mv_a2')!;
    expect(weaponA().moves[2].id).toBe(dup);
    expect(weaponA().moves[2].name).toBe('A2 (Copy)');
    expect(st().past).toHaveLength(2);
    st().undo();
    expect(weaponA().moves.some((m) => m.id === dup)).toBe(false);
    st().undo();
    expect(weaponA().moves).toHaveLength(3);
    st().redo();
    st().redo();
    expect(weaponA().moves).toHaveLength(5);
  });

  it('frame windows: add selects it, update and remove are undoable', () => {
    const winId = st().addWindow('mv_a1', 'iframe', 9, 3)!;
    expect(st().selectedWindowId).toBe(winId);
    const win = () => moveById('mv_a1')!.windows.find((w) => w.id === winId);
    expect(win()).toMatchObject({ type: 'iframe', startFrame: 3, endFrame: 9 });
    st().updateWindow('mv_a1', winId, { endFrame: 20 });
    expect(win()!.endFrame).toBe(20);
    st().removeWindow('mv_a1', winId);
    expect(win()).toBeUndefined();
    st().undo();
    expect(win()!.endFrame).toBe(20);
    st().undo();
    expect(win()!.endFrame).toBe(9);
    st().undo();
    expect(win()).toBeUndefined();
    expect(st().selectedWindowId).toBeNull(); // stale selection is cleared
  });

  it('hitboxes: add defaults to the first active window, update / remove undo', () => {
    const hbId = st().addHitbox('mv_a1')!;
    const hb = () => moveById('mv_a1')!.hitboxes.find((h) => h.id === hbId);
    expect(hb()).toMatchObject({ name: 'Hitbox 2', startFrame: 12, endFrame: 17 });
    expect(st().selectedHitboxId).toBe(hbId);
    st().updateHitbox('mv_a1', hbId, { position: [1, 2, 3] });
    st().removeHitbox('mv_a1', hbId);
    st().undo();
    expect(hb()!.position).toEqual([1, 2, 3]);
    st().undo();
    expect(hb()!.position).toEqual([0.25, 1.15, 0.95]);
    st().undo();
    expect(hb()).toBeUndefined();
  });

  it('combo links: add / update / clear override / remove, duplicates rejected without history', () => {
    expect(st().addComboLink('mv_a1', 'mv_a2', 'light')).toBeNull();
    expect(st().past).toHaveLength(0);
    const lnk = st().addComboLink('mv_a1', 'mv_a3', 'heavy', 22)!;
    const link = () => moveById('mv_a1')!.nextCombos.find((l) => l.id === lnk);
    expect(link()).toMatchObject({ targetMoveId: 'mv_a3', input: 'heavy', cancelFrame: 22 });
    st().updateComboLink('mv_a1', lnk, { cancelFrame: undefined });
    expect(link()).not.toHaveProperty('cancelFrame');
    st().removeComboLink('mv_a1', lnk);
    expect(link()).toBeUndefined();
    st().undo();
    expect(link()).not.toHaveProperty('cancelFrame');
    st().undo();
    expect(link()!.cancelFrame).toBe(22);
  });

  it('routes: add selects the route, update / remove undo and keep activeRouteId valid', () => {
    const rt = st().addRoute('wpn_a', 'Short', ['mv_a1', 'mv_a2'])!;
    expect(st().activeRouteId).toBe(rt);
    st().updateRoute('wpn_a', rt, { name: 'Renamed' });
    st().removeRoute('wpn_a', rt);
    expect(weaponA().comboRoutes.map((r) => r.id)).toEqual(['rt_a']);
    expect(st().activeRouteId).toBe('rt_a');
    st().undo();
    expect(weaponA().comboRoutes.find((r) => r.id === rt)!.name).toBe('Renamed');
    st().undo();
    expect(weaponA().comboRoutes.find((r) => r.id === rt)!.name).toBe('Short');
  });

  it('enemies and player stats are undoable', () => {
    const e = st().addEnemy({ maxHp: 77 });
    expect(st().project.activeEnemyId).toBe(e);
    st().updateEnemy(e, { defense: 55 });
    st().updatePlayer({ attackPower: 150 });
    expect(st().project.player.attackPower).toBe(150);
    st().undo();
    expect(st().project.player.attackPower).toBe(100);
    st().undo();
    expect(st().project.enemies.find((x) => x.id === e)!.defense).toBe(20);
    st().undo();
    expect(st().project.enemies).toHaveLength(2);
    expect(st().project.activeEnemyId).toBe('enm_1');
  });

  it('weapons: add / remove are undoable; removing the last weapon or enemy is refused', () => {
    const w = st().addWeapon({ name: 'Spear' });
    expect(st().project.weapons).toHaveLength(3);
    expect(st().project.activeWeaponId).toBe(w);
    expect(st().removeWeapon(w)).toBe(true);
    expect(st().removeWeapon('wpn_b')).toBe(true);
    expect(st().removeWeapon('wpn_a')).toBe(false);
    expect(st().removeWeapon('nope')).toBe(false);
    expect(st().project.weapons.map((x) => x.id)).toEqual(['wpn_a']);
    expect(st().removeEnemy('enm_2')).toBe(true);
    expect(st().removeEnemy('enm_1')).toBe(false);
    const steps = st().past.length;
    expect(steps).toBe(4); // add weapon, 2 deletes, delete enemy (refusals are not recorded)
    st().undo();
    st().undo();
    expect(st().project.weapons.map((x) => x.id)).toEqual(['wpn_a', 'wpn_b']);
  });

  it('undo restores a deleted move together with its incoming links and route entries', () => {
    st().removeMove('mv_a2');
    expect(weaponA().moves.map((m) => m.id)).toEqual(['mv_a1', 'mv_a3']);
    expect(moveById('mv_a1')!.nextCombos).toHaveLength(0);
    expect(moveById('mv_a3')!.nextCombos).toHaveLength(0);
    expect(weaponA().comboRoutes[0].moveIds).toEqual(['mv_a1', 'mv_a3']);
    st().undo();
    expect(weaponA().moves.map((m) => m.id)).toEqual(['mv_a1', 'mv_a2', 'mv_a3']);
    expect(moveById('mv_a1')!.nextCombos.map((l) => l.id)).toEqual(['lnk_12']);
    expect(moveById('mv_a3')!.nextCombos.map((l) => l.id)).toEqual(['lnk_32']);
    expect(weaponA().comboRoutes[0].moveIds).toEqual(['mv_a1', 'mv_a2', 'mv_a3']);
  });

  it('removing the active move selects its neighbour', () => {
    st().selectMove('mv_a3');
    st().removeMove('mv_a3');
    expect(st().project.activeMoveId).toBe('mv_a2');
    st().selectMove('mv_a1');
    st().removeMove('mv_a1');
    expect(st().project.activeMoveId).toBe('mv_a2');
  });

  it('a new edit after undo clears the redo stack', () => {
    st().updateMove('mv_a1', { baseDamage: 1 });
    st().updateMove('mv_a1', { baseDamage: 2 });
    st().undo();
    expect(st().future).toHaveLength(1);
    st().updateMove('mv_a1', { staminaCost: 99 });
    expect(st().future).toHaveLength(0);
    st().redo(); // no-op
    expect(moveById('mv_a1')!.baseDamage).toBe(1);
    expect(moveById('mv_a1')!.staminaCost).toBe(99);
  });

  it('no-op edits do not create history', () => {
    st().updateMove('does_not_exist', { baseDamage: 5 });
    st().reorderMove('wpn_a', 1, 1);
    st().reorderMove('wpn_a', -1, 2);
    st().undo(); // empty stack: harmless
    expect(st().past).toHaveLength(0);
    st().reorderMove('wpn_a', 0, 2);
    expect(weaponA().moves.map((m) => m.id)).toEqual(['mv_a2', 'mv_a3', 'mv_a1']);
    expect(st().past).toHaveLength(1);
  });

  it('undo keeps the current selection when it still exists in the snapshot', () => {
    st().updateMove('mv_a1', { baseDamage: 3 });
    st().selectMove('mv_b1');
    st().undo();
    expect(st().project.activeMoveId).toBe('mv_b1');
    expect(st().project.activeWeaponId).toBe('wpn_b');
    expect(moveById('mv_a1')!.baseDamage).toBe(40);
  });
});

describe('store: batches, coalescing and the history limit', () => {
  it('endBatch records exactly one step labelled with the batch label; empty batches record nothing', () => {
    st().beginBatch('noop');
    st().endBatch();
    expect(st().past).toHaveLength(0);
    st().beginBatch('Drag window');
    st().beginBatch('ignored nested begin');
    for (let i = 0; i < 10; i++) st().updateWindow('mv_a1', moveById('mv_a1')!.windows[1].id, { startFrame: 12 + i, endFrame: 17 + i });
    st().endBatch();
    expect(st().past).toHaveLength(1);
    expect(st().past[0].label).toBe('Drag window');
    expect(moveById('mv_a1')!.windows[1]).toMatchObject({ startFrame: 21, endFrame: 26 });
    st().undo();
    expect(moveById('mv_a1')!.windows[1]).toMatchObject({ startFrame: 12, endFrame: 17 });
  });

  it('cancelBatch reverts every change of the gesture without recording history', () => {
    st().beginBatch('Drag');
    st().updateMove('mv_a1', { totalFrames: 90 });
    st().updateMove('mv_a1', { baseDamage: 1 });
    st().cancelBatch();
    expect(moveById('mv_a1')).toMatchObject({ totalFrames: 40, baseDamage: 40 });
    expect(st().past).toHaveLength(0);
    expect(st()._batch).toBeNull();
  });

  it('undo during an open batch first closes the batch, then undoes it', () => {
    st().beginBatch('Drag');
    st().updateMove('mv_a1', { baseDamage: 7 });
    st().undo();
    expect(st()._batch).toBeNull();
    expect(moveById('mv_a1')!.baseDamage).toBe(40);
    expect(st().future).toHaveLength(1);
  });

  it(`coalesceKey merges edits within ${COALESCE_MS} ms and splits after the window`, () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    st().updateMove('mv_a1', { staminaCost: 1 }, { coalesceKey: 'stam' });
    vi.advanceTimersByTime(COALESCE_MS - 1);
    st().updateMove('mv_a1', { staminaCost: 2 }, { coalesceKey: 'stam' });
    vi.advanceTimersByTime(COALESCE_MS - 1); // window is measured from the LAST edit
    st().updateMove('mv_a1', { staminaCost: 3 }, { coalesceKey: 'stam' });
    expect(st().past).toHaveLength(1);
    vi.advanceTimersByTime(COALESCE_MS);
    st().updateMove('mv_a1', { staminaCost: 4 }, { coalesceKey: 'stam' });
    expect(st().past).toHaveLength(2);
    st().updateMove('mv_a1', { baseDamage: 5 }, { coalesceKey: 'dmg' }); // different key
    expect(st().past).toHaveLength(3);
    st().undo();
    st().undo();
    expect(moveById('mv_a1')!.staminaCost).toBe(3);
    st().undo();
    expect(moveById('mv_a1')!.staminaCost).toBe(15);
  });

  it('an unkeyed edit or an undo breaks the coalescing chain', () => {
    st().updateMove('mv_a1', { staminaCost: 1 }, { coalesceKey: 'k' });
    st().updateMove('mv_a2', { baseDamage: 1 });
    st().updateMove('mv_a1', { staminaCost: 2 }, { coalesceKey: 'k' });
    expect(st().past).toHaveLength(3);
    st().undo();
    st().updateMove('mv_a1', { staminaCost: 3 }, { coalesceKey: 'k' });
    expect(st().past).toHaveLength(3);
  });

  it('skipHistory applies without recording', () => {
    st().updateMove('mv_a1', { baseDamage: 9 }, { skipHistory: true });
    expect(moveById('mv_a1')!.baseDamage).toBe(9);
    expect(st().past).toHaveLength(0);
  });

  it(`history is capped at HISTORY_LIMIT (${HISTORY_LIMIT}) keeping the newest entries`, () => {
    for (let i = 1; i <= HISTORY_LIMIT + 15; i++) st().updateMove('mv_a1', { baseDamage: i });
    expect(st().past).toHaveLength(HISTORY_LIMIT);
    // oldest kept snapshot is the state after edit #15
    expect(st().past[0].project.weapons[0].moves[0].baseDamage).toBe(15);
    for (let i = 0; i < HISTORY_LIMIT + 5; i++) st().undo();
    expect(moveById('mv_a1')!.baseDamage).toBe(15);
    expect(st().future).toHaveLength(HISTORY_LIMIT);
  });

  it('clearHistory empties both stacks', () => {
    st().updateMove('mv_a1', { baseDamage: 1 });
    st().updateMove('mv_a1', { baseDamage: 2 });
    st().undo();
    st().clearHistory();
    expect(st().past).toHaveLength(0);
    expect(st().future).toHaveLength(0);
  });
});

describe('store: selection & playback', () => {
  it('selection changes never create undo steps', () => {
    st().selectWeapon('wpn_b');
    expect(st().project.activeMoveId).toBe('mv_b1');
    expect(st().activeRouteId).toBeNull();
    st().selectMove('mv_a2');
    expect(st().project.activeWeaponId).toBe('wpn_a');
    expect(st().activeRouteId).toBe('rt_a');
    st().selectEnemy('enm_2');
    st().selectEnemy('missing');
    st().selectWindow('x');
    st().selectHitbox('y');
    st().setActiveRoute(null);
    st().setActiveTab('combo');
    st().setPlaybackSpeed(0.5);
    st().toggleLoop();
    expect(st().project.activeEnemyId).toBe('enm_2');
    expect(st().past).toHaveLength(0);
  });

  it('setCurrentFrame clamps to [0, totalFrames-1] and rounds', () => {
    st().setCurrentFrame(-5);
    expect(st().currentFrame).toBe(0);
    st().setCurrentFrame(10.6);
    expect(st().currentFrame).toBe(11);
    st().setCurrentFrame(Number.NaN);
    expect(st().currentFrame).toBe(0);
    st().setCurrentFrame(1e6);
    expect(st().currentFrame).toBe(39);
  });

  it('shrinking totalFrames clamps the playhead; selecting another move resets it', () => {
    st().setCurrentFrame(35);
    st().updateMove('mv_a1', { totalFrames: 20 });
    expect(st().currentFrame).toBe(19);
    st().selectMove('mv_a2');
    expect(st().currentFrame).toBe(0);
  });

  it('stepFrame wraps when looping and clamps otherwise', () => {
    expect(st().isLooping).toBe(true);
    st().stepFrame(-1);
    expect(st().currentFrame).toBe(39);
    st().stepFrame(1);
    expect(st().currentFrame).toBe(0);
    st().stepFrame(85);
    expect(st().currentFrame).toBe(5);
    st().setLooping(false);
    st().stepFrame(-10);
    expect(st().currentFrame).toBe(0);
    st().stepFrame(1000);
    expect(st().currentFrame).toBe(39);
  });

  it('play restarts from frame 0 at the end of a non-looping move only', () => {
    st().setCurrentFrame(39);
    st().play(); // looping: keeps the frame
    expect(st()).toMatchObject({ isPlaying: true, currentFrame: 39 });
    st().pause();
    st().setLooping(false);
    st().play();
    expect(st()).toMatchObject({ isPlaying: true, currentFrame: 0 });
    st().togglePlay();
    expect(st().isPlaying).toBe(false);
    st().setCurrentFrame(20);
    st().togglePlay();
    expect(st()).toMatchObject({ isPlaying: true, currentFrame: 20 });
  });
});

describe('store: project load / import / export', () => {
  it('loadPreset is undoable and rejects unknown ids', () => {
    resetCombatStore(createDefaultProject());
    expect(st().loadPreset('nope')).toBe(false);
    expect(st().past).toHaveLength(0);
    expect(st().loadPreset('katana_only')).toBe(true);
    expect(st().project.weapons.map((w) => w.id)).toEqual(['wpn_katana']);
    expect(st().past[0].label).toBe('Load preset: Katana Only');
    expect(st().activeRouteId).toBe('rt_kt_light');
    expect(st().isPlaying).toBe(false);
    st().undo();
    expect(st().project.weapons.map((w) => w.id)).toEqual(['wpn_greatsword', 'wpn_katana', 'wpn_twin_daggers']);
  });

  it('importProjectJSON rejects invalid JSON, a missing weapons array and empty weapons without touching state', () => {
    const before = st().project;
    const bad = st().importProjectJSON('{ not json');
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toMatch(/JSON/);
    const noWeapons = st().importProjectJSON(JSON.stringify({ name: 'x', enemies: [] }));
    expect(noWeapons.ok).toBe(false);
    if (!noWeapons.ok) expect(noWeapons.error).toContain('weapons');
    expect(st().importProjectJSON('[1,2]').ok).toBe(false);
    expect(st().importProjectJSON(JSON.stringify({ weapons: [] })).ok).toBe(false);
    expect(st().project).toBe(before);
    expect(st().past).toHaveLength(0);
  });

  it('importProjectJSON normalizes partial data and is undoable', () => {
    const partial = {
      name: 'Partial',
      version: 99,
      weapons: [
        {
          id: 'w1',
          moves: [
            { id: 'm1', name: 'Only', windows: [{ type: 'bogus', startFrame: 3.4 }, 'junk'], hitboxes: [{ shape: 'cone' }], nextCombos: [{ input: 'x' }, { targetMoveId: 'm1', cancelFrame: 7.6 }] },
            42,
          ],
        },
        'not a weapon',
      ],
      player: { attackPower: 'strong', maxStamina: 200 },
      activeMoveId: 'missing',
    };
    const res = st().importProjectJSON(JSON.stringify(partial));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.warnings).toHaveLength(1);
    const p = st().project;
    expect(p.version).toBe(PROJECT_SCHEMA_VERSION);
    expect(p.weapons).toHaveLength(1);
    expect(p.weapons[0]).toMatchObject({ id: 'w1', name: 'Weapon', category: 'custom', dualWield: false, comboRoutes: [] });
    const m = p.weapons[0].moves[0];
    expect(p.weapons[0].moves).toHaveLength(1);
    expect(m).toMatchObject({ id: 'm1', totalFrames: 40, fps: 60, baseDamage: 0, motionType: 'horizontal_slash' });
    expect(m.windows).toEqual([expect.objectContaining({ type: 'active', startFrame: 3, endFrame: 3 })]);
    expect(m.hitboxes[0]).toMatchObject({ shape: 'sphere', scale: [0.3, 0.3, 0.3], damageMultiplier: 1 });
    expect(m.nextCombos).toEqual([expect.objectContaining({ targetMoveId: 'm1', input: 'light', cancelFrame: 8 })]);
    expect(p.enemies).toEqual([]);
    expect(p.player).toEqual({ attackPower: 100, maxStamina: 200, staminaRegenPerSec: 40, staminaRegenDelaySec: 0.6 });
    expect(p).toMatchObject({ activeWeaponId: 'w1', activeMoveId: 'm1', activeEnemyId: null });
    st().undo();
    expect(st().project.name).toBe('Store Fixture');
  });

  it('exportProjectJSON round-trips to an equal project', () => {
    for (const project of [fixture(), createDefaultProject()]) {
      resetCombatStore(project);
      const json = st().exportProjectJSON();
      expect(JSON.parse(json)).toEqual(st().project);
      const res = st().importProjectJSON(json);
      expect(res.ok).toBe(true);
      expect(st().project).toEqual(JSON.parse(json));
      expect(st().exportProjectJSON()).toBe(json);
    }
  });

  it('renameProject coalesces typing into one step', () => {
    for (const n of ['M', 'My', 'My P']) st().renameProject(n);
    expect(st().project.name).toBe('My P');
    expect(st().past).toHaveLength(1);
  });
});

describe('store: persistence', () => {
  it('startAutosave writes the project to localStorage after the debounce delay', () => {
    vi.useFakeTimers();
    window.localStorage.clear();
    const stop = startAutosave(500);
    try {
      expect(window.localStorage.getItem(STORAGE_KEY)).toBeNull();
      vi.advanceTimersByTime(500);
      expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY)!).name).toBe('Store Fixture');
      expect(st().lastSavedAt).not.toBeNull();
      st().updateMove('mv_a1', { baseDamage: 321 });
      st().renameProject('Autosaved');
      vi.advanceTimersByTime(499);
      expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY)!).name).toBe('Store Fixture');
      vi.advanceTimersByTime(1);
      const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY)!) as CombatProject;
      expect(saved.name).toBe('Autosaved');
      expect(saved.weapons[0].moves[0].baseDamage).toBe(321);
    } finally {
      stop();
    }
    // after dispose nothing is written any more
    st().renameProject('After stop');
    vi.advanceTimersByTime(5000);
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY)!).name).toBe('Autosaved');
  });

  it('selection-only changes are autosaved too (project object changes)', () => {
    vi.useFakeTimers();
    const stop = startAutosave(100);
    vi.advanceTimersByTime(100);
    st().selectMove('mv_a3');
    vi.advanceTimersByTime(100);
    stop();
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY)!).activeMoveId).toBe('mv_a3');
  });

  it('loadProjectFromStorage restores a saved project and ignores corrupt or empty data', () => {
    expect(loadProjectFromStorage()).toBeNull();
    window.localStorage.setItem(STORAGE_KEY, '{oops');
    expect(loadProjectFromStorage()).toBeNull();
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ weapons: [] }));
    expect(loadProjectFromStorage()).toBeNull();
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(fixture()));
    const p = loadProjectFromStorage()!;
    expect(p.name).toBe('Store Fixture');
    expect(p.weapons.map((w) => w.id)).toEqual(['wpn_a', 'wpn_b']);
  });

  it('active selectors resolve the selection', () => {
    expect(selectActiveWeapon(st())!.id).toBe('wpn_a');
    expect(selectActiveMove(st())!.id).toBe('mv_a1');
    // windows of the default fixture move (sanity for other tests)
    expect(selectActiveMove(st())!.windows.map((w) => w.type)).toEqual(['startup', 'active', 'recovery', 'attack_cancel', 'dodge_cancel']);
    expect(createWindow('active', 1, 2).type).toBe('active');
  });
});
