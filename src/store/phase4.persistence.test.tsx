import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { CORRUPT_STORAGE_KEY, LAB_STORAGE_KEY, STORAGE_KEY } from '../lib/constants';
import { createDefaultProject } from '../data/presets/defaultPresets';
import { serializeProject } from '../lib/projectIO';
import { DEFAULT_HUMAN_REACTION_FRAMES } from '../lib/feelDefaults';

/*
 * Phase 4-0: corrupt-autosave handling on boot, Lab store persistence (combatforge3d.lab.v1),
 * the transient playback-fx store, and the Lab drawer open/close wiring (toolbar button + Esc).
 * Boot tests re-import the stores with fresh module state (vi.resetModules) so their init code runs.
 */

async function bootCombat() {
  const store = await import('./useCombatStore');
  const toasts = await import('../lib/notify');
  return { ...store, useToastStore: toasts.useToastStore };
}

beforeEach(() => {
  vi.resetModules();
  window.localStorage.clear();
});

describe('corrupt autosave on boot', () => {
  it('keeps the unreadable string in the backup key, falls back to the sample and warns', async () => {
    for (const bad of ['{not json', '"text"', '[]', JSON.stringify({ name: 'x', weapons: [] }), JSON.stringify({ weapons: 'nope' })]) {
      vi.resetModules();
      window.localStorage.clear();
      window.localStorage.setItem(STORAGE_KEY, bad);
      const { useCombatStore, useToastStore } = await bootCombat();
      expect(useCombatStore.getState().project.name).toBe(createDefaultProject().name);
      expect(window.localStorage.getItem(CORRUPT_STORAGE_KEY)).toBe(bad);
      const warnings = useToastStore.getState().toasts.filter((t) => t.kind === 'warning');
      expect(warnings).toHaveLength(1);
      expect(warnings[0].title).toContain('읽을 수 없습니다');
      expect(warnings[0].message).toContain(CORRUPT_STORAGE_KEY);
    }
  });

  it('the backup survives the autosave that overwrites the main key', async () => {
    vi.useFakeTimers();
    window.localStorage.setItem(STORAGE_KEY, '{broken');
    const { startAutosave } = await bootCombat();
    const stop = startAutosave(50);
    vi.advanceTimersByTime(100);
    stop();
    vi.useRealTimers();
    expect(JSON.parse(window.localStorage.getItem(STORAGE_KEY)!).weapons.length).toBeGreaterThan(0);
    expect(window.localStorage.getItem(CORRUPT_STORAGE_KEY)).toBe('{broken');
  });

  it('no toast and no backup on a clean first boot or a readable save', async () => {
    let s = await bootCombat();
    expect(s.useToastStore.getState().toasts).toEqual([]);
    expect(window.localStorage.getItem(CORRUPT_STORAGE_KEY)).toBeNull();

    vi.resetModules();
    const p = createDefaultProject();
    p.name = 'Mine';
    window.localStorage.setItem(STORAGE_KEY, serializeProject(p));
    s = await bootCombat();
    expect(s.useCombatStore.getState().project.name).toBe('Mine');
    expect(s.useToastStore.getState().toasts).toEqual([]);
    expect(window.localStorage.getItem(CORRUPT_STORAGE_KEY)).toBeNull();
  });

  it('readStoredProject tells "nothing saved" from "unreadable"', async () => {
    const { readStoredProject } = await bootCombat();
    expect(readStoredProject()).toEqual({ project: null, corrupt: false, raw: null });
    window.localStorage.setItem(STORAGE_KEY, '{x');
    expect(readStoredProject()).toEqual({ project: null, corrupt: true, raw: '{x' });
  });

  it('an out-of-range autosaved window no longer reaches the store unclamped', async () => {
    const p = JSON.parse(serializeProject(createDefaultProject()));
    p.weapons[0].moves[0].windows[0].endFrame = 1e99;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(p));
    const { useCombatStore } = await bootCombat();
    const m = useCombatStore.getState().project.weapons[0].moves[0];
    expect(m.windows[0].endFrame).toBe(m.totalFrames - 1);
  });
});

describe('useLabStore persistence', () => {
  const bootLab = () => import('./useLabStore');

  it('defaults reproduce the pre-Phase-4 behaviour', async () => {
    const { useLabStore, createDefaultLabData } = await bootLab();
    const s = useLabStore.getState();
    expect(s).toMatchObject(createDefaultLabData());
    expect(s).toMatchObject({
      previewFps: 60,
      frameDropPct: 0,
      inputLatencyFrames: 0,
      sweepHits: true,
      hitstopPlayback: true,
      humanReactionFrames: DEFAULT_HUMAN_REACTION_FRAMES,
      dummy: { distance: 1.6, lateralOffset: 0, behavior: 'idle' },
      duel: { passiveEnemy: false, infiniteHp: false, enemyCount: 1, hotApply: false },
      showHurtboxes: false,
      showSpeedGraph: false,
      labOpen: false,
      snapshots: [],
      compare: null,
    });
  });

  it('setters clamp, persist to combatforge3d.lab.v1, and are restored on the next boot', async () => {
    let lab = await bootLab();
    const s = lab.useLabStore.getState();
    s.setPreviewFps(30);
    s.setPreviewFps(45 as never);
    s.setFrameDropPct(80);
    s.setInputLatencyFrames(3.6);
    s.setSweepHits(false);
    s.setHumanReactionFrames(0);
    s.setHitstopPlayback(false);
    s.setDummy({ distance: 3, lateralOffset: -9, behavior: 'guard' });
    s.setDuelOptions({ passiveEnemy: true, enemyCount: 3, hotApply: true });
    s.setDuelOptions({ enemyCount: 7 as never });
    s.setDisplay({ showHurtboxes: true, showGhost: false });
    s.setLabSection('ab');
    s.setLabOpen(true);
    const stored = JSON.parse(window.localStorage.getItem(LAB_STORAGE_KEY)!);
    expect(stored).toMatchObject({ previewFps: 30, frameDropPct: 50, inputLatencyFrames: 4, humanReactionFrames: 1, labOpen: true });

    vi.resetModules();
    lab = await bootLab();
    expect(lab.useLabStore.getState()).toMatchObject({
      previewFps: 30,
      frameDropPct: 50,
      inputLatencyFrames: 4,
      sweepHits: false,
      humanReactionFrames: 1,
      hitstopPlayback: false,
      dummy: { distance: 3, lateralOffset: -5, behavior: 'guard' },
      duel: { passiveEnemy: true, infiniteHp: false, enemyCount: 3, hotApply: true },
      showHurtboxes: true,
      showGhost: false,
      labSection: 'ab',
      labOpen: false, // the drawer always starts closed
    });
  });

  it('A/B snapshots: add (deep copy) / rename / remove / compare, persisted and sanitized', async () => {
    let lab = await bootLab();
    const move = createDefaultProject().weapons[0].moves[0];
    const s = lab.useLabStore.getState();
    const a = s.addSnapshot(move, 'wpn_greatsword', 'Before');
    const b = s.addSnapshot(move, 'wpn_greatsword');
    move.baseDamage = 1; // the snapshot is a copy
    expect(lab.useLabStore.getState().snapshots[0].move.baseDamage).not.toBe(1);
    expect(lab.useLabStore.getState().snapshots[1].label).toContain(move.name);
    s.renameSnapshot(a, 'Heavier');
    s.setCompare({ moveId: move.id, snapshotId: a });
    s.setCompare({ moveId: move.id, snapshotId: 'missing' }); // ignored
    expect(lab.useLabStore.getState().compare).toEqual({ moveId: move.id, snapshotId: a });

    vi.resetModules();
    lab = await bootLab();
    const restored = lab.useLabStore.getState();
    expect(restored.snapshots.map((x) => x.label)).toEqual(['Heavier', expect.any(String)]);
    expect(restored.snapshots[0].move.windows).toEqual(createDefaultProject().weapons[0].moves[0].windows);
    expect(restored.compare).toEqual({ moveId: move.id, snapshotId: a });
    restored.removeSnapshot(a);
    expect(lab.useLabStore.getState().compare).toBeNull();
    expect(lab.useLabStore.getState().snapshots.map((x) => x.id)).toEqual([b]);
  });

  it('corrupt or hostile stored data falls back field by field', async () => {
    window.localStorage.setItem(LAB_STORAGE_KEY, '{nope');
    let lab = await bootLab();
    expect(lab.useLabStore.getState()).toMatchObject(lab.createDefaultLabData());

    vi.resetModules();
    window.localStorage.setItem(
      LAB_STORAGE_KEY,
      JSON.stringify({
        previewFps: 25,
        frameDropPct: 'lots',
        inputLatencyFrames: -3,
        sweepHits: 'yes',
        dummy: { distance: 1e9, behavior: 'dance' },
        duel: 'x',
        labSection: 'secret',
        snapshots: [{ id: 's1', moveId: 'm', move: { name: 'Ok', totalFrames: 1e9, windows: [{ type: 'active', startFrame: 0, endFrame: 1e99 }] } }, { moveId: 3 }, 'junk'],
        compare: { moveId: 'm', snapshotId: 'gone' },
      }),
    );
    lab = await bootLab();
    const s = lab.useLabStore.getState();
    expect(s).toMatchObject({ previewFps: 60, frameDropPct: 0, inputLatencyFrames: 0, sweepHits: true, labSection: 'conditions', compare: null });
    expect(s.dummy).toEqual({ distance: 10, lateralOffset: 0, behavior: 'idle' });
    expect(s.duel).toEqual(lab.createDefaultLabData().duel);
    expect(s.snapshots).toHaveLength(1);
    expect(s.snapshots[0].move.totalFrames).toBe(600);
    expect(s.snapshots[0].move.windows[0].endFrame).toBe(599);
  });

  it('resetLabStore restores the defaults', async () => {
    const lab = await bootLab();
    lab.useLabStore.getState().setPreviewFps(20);
    lab.resetLabStore();
    expect(lab.useLabStore.getState()).toMatchObject(lab.createDefaultLabData());
  });
});

describe('usePlaybackFx (transient)', () => {
  it('publish merges top-level fields, reset returns to idle, never persisted', async () => {
    const { usePlaybackFx, getPlaybackFx, createIdlePlaybackFx } = await import('./usePlaybackFx');
    expect(getPlaybackFx()).toMatchObject(createIdlePlaybackFx());
    usePlaybackFx.getState().publish({ source: 'playing', tick: 12, frame: 10.5, timeScale: 0.3, cuesFired: ['cue_a'], hitstop: { active: true, progress: 0.5, mode: 'slow' } });
    expect(getPlaybackFx()).toMatchObject({ source: 'playing', tick: 12, frame: 10.5, timeScale: 0.3, cuesFired: ['cue_a'], hitstop: { active: true, progress: 0.5, mode: 'slow' } });
    expect(getPlaybackFx().victim.phase).toBe('idle');
    usePlaybackFx.getState().reset();
    expect(getPlaybackFx()).toMatchObject(createIdlePlaybackFx());
    expect(Object.keys(window.localStorage)).toEqual([]);
  });
});

describe('Lab drawer mount', () => {
  it('btn-lab toggles the drawer (aria-expanded), Esc and the close button close it', async () => {
    const { Toolbar } = await import('../components/layout/Toolbar');
    const { LabDrawer } = await import('../features/lab');
    const { useLabStore } = await import('./useLabStore');
    render(
      <>
        <Toolbar />
        <LabDrawer />
      </>,
    );
    const btn = screen.getByTestId('btn-lab');
    expect(btn).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('lab-drawer')).toBeNull();
    fireEvent.click(btn);
    expect(screen.getByTestId('lab-drawer')).toBeInTheDocument();
    expect(btn).toHaveAttribute('aria-expanded', 'true');
    act(() => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    expect(screen.queryByTestId('lab-drawer')).toBeNull();
    fireEvent.click(btn);
    fireEvent.click(screen.getByTestId('btn-close-lab'));
    expect(screen.queryByTestId('lab-drawer')).toBeNull();
    expect(useLabStore.getState().labOpen).toBe(false);
    // closed: Esc does nothing to the Lab state
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useLabStore.getState().labOpen).toBe(false);
  });
});
