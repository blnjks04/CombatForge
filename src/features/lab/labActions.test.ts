import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LAB_STORAGE_KEY } from '../../lib/constants';
import { findMove } from '../../lib/combatMath';
import { resetCombatStore, useCombatStore } from '../../store/useCombatStore';
import { resetLabStore, useLabStore } from '../../store/useLabStore';
import { diffMoves } from './abDiff';
import { createBatchForm } from './batchLogic';
import { applyBatchForm, previewBatchForm, restoreSnapshot, runChecklistAction, swapWithSnapshot, takeSnapshot } from './labActions';
import { resetLabUi, useLabUi } from './useLabUi';

const S = () => useCombatStore.getState();
const L = () => useLabStore.getState();
const move = (id: string) => findMove(S().project, id)!.move;
const LIGHT1 = () => S().project.weapons.find((w) => w.id === 'wpn_greatsword')!.moves.find((m) => m.name === 'Light 1')!.id;

beforeEach(() => {
  resetCombatStore();
  resetLabStore();
  resetLabUi();
});

describe('A/B snapshot → edit → diff → swap → undo', () => {
  it('round trip', () => {
    const id = LIGHT1();
    const snapId = takeSnapshot(id)!;
    expect(L().snapshots[0]).toMatchObject({ id: snapId, moveId: id, weaponId: 'wpn_greatsword' });
    expect(L().snapshots[0].label).toMatch(/^Light 1 @ \d\d:\d\d:\d\d$/);

    S().updateMove(id, { baseDamage: 99 });
    L().setCompare({ moveId: id, snapshotId: snapId });
    const rows = diffMoves(L().snapshots[0].move, move(id));
    expect(rows.find((r) => r.key === 's.damage')).toMatchObject({ after: 99 });

    const past = S().past.length;
    expect(swapWithSnapshot(snapId)).toBe(true);
    expect(S().past.length).toBe(past + 1); // ONE undo step
    expect(move(id).baseDamage).toBe(L().snapshots[0].move.baseDamage);
    expect(move(id).id).toBe(id);
    // the previous live version is kept as a new snapshot and becomes the comparison target
    expect(L().snapshots).toHaveLength(2);
    const prev = L().snapshots[1];
    expect(prev.move.baseDamage).toBe(99);
    expect(L().compare).toEqual({ moveId: id, snapshotId: prev.id });

    S().undo();
    expect(move(id).baseDamage).toBe(99);
    S().redo();
    expect(move(id).baseDamage).not.toBe(99);
  });

  it('swap drops links to moves deleted since the snapshot', () => {
    const id = LIGHT1();
    const target = move(id).nextCombos[0]?.targetMoveId;
    expect(target).toBeTruthy();
    const snapId = takeSnapshot(id)!;
    S().removeMove(target!);
    expect(swapWithSnapshot(snapId)).toBe(true);
    expect(move(id).nextCombos.some((l) => l.targetMoveId === target)).toBe(false);
  });

  it('a snapshot whose move was deleted cannot be swapped but can be restored as a new move', () => {
    const id = LIGHT1();
    const snapId = takeSnapshot(id)!;
    S().removeMove(id);
    expect(swapWithSnapshot(snapId)).toBe(false);
    const snap = L().snapshots[0];
    const newId = restoreSnapshot(snap)!;
    expect(newId).not.toBe(id);
    expect(move(newId).name).toBe('Light 1 (restored)');
    expect(move(newId).hitboxes.map((h) => h.id)).not.toEqual(snap.move.hitboxes.map((h) => h.id));
  });

  it('snapshots survive a store reset + reload (localStorage)', async () => {
    const id = LIGHT1();
    takeSnapshot(id, 'before tweak');
    L().setPreviewFps(30);
    L().setInputLatencyFrames(4);
    L().setDummy({ behavior: 'guard', distance: 2.5 });
    const stored = window.localStorage.getItem(LAB_STORAGE_KEY);
    expect(stored).toBeTruthy();
    vi.resetModules();
    const fresh = await import('../../store/useLabStore');
    const s = fresh.useLabStore.getState();
    expect(s.previewFps).toBe(30);
    expect(s.inputLatencyFrames).toBe(4);
    expect(s.dummy).toMatchObject({ behavior: 'guard', distance: 2.5 });
    expect(s.snapshots[0]).toMatchObject({ label: 'before tweak', moveId: id });
    expect(s.labOpen).toBe(false);
  });
});

describe('batch edit', () => {
  it('all Greatsword light attacks: preview, then ONE undo step', () => {
    const form = createBatchForm({ weaponId: 'wpn_greatsword', nameIncludes: 'Light', attacksOnly: true });
    form.edits.hitstopAttacker = { op: 'delta', value: 2 };
    form.edits.hitstopVictim = { op: 'delta', value: 2 };
    form.edits.baseDamage = { op: 'percent', value: 10 };
    const { refs, preview } = previewBatchForm(form);
    expect(refs.map((r) => move(r.moveId).name)).toEqual(['Light 1', 'Light 2', 'Light 3']);
    expect(preview.changedCount).toBe(3);
    const before = refs.map((r) => ({ hs: move(r.moveId).hitstopFrames, dmg: move(r.moveId).baseDamage }));

    const past = S().past.length;
    expect(applyBatchForm(form)).toBe(3);
    expect(S().past.length).toBe(past + 1);
    refs.forEach((r, i) => {
      expect(move(r.moveId).hitstopFrames).toBe(before[i].hs + 2); // same edit on both sides of a legacy move stays legacy
      expect(move(r.moveId).hitstop).toBeUndefined();
      expect(move(r.moveId).baseDamage).toBeCloseTo(before[i].dmg * 1.1, 2);
    });
    S().undo();
    refs.forEach((r, i) => expect(move(r.moveId).hitstopFrames).toBe(before[i].hs));
  });

  it('an empty edit applies nothing', () => {
    const past = S().past.length;
    expect(applyBatchForm(createBatchForm())).toBe(0);
    expect(S().past.length).toBe(past);
  });
});

describe('checklist actions', () => {
  it('set_hitstop writes the legacy field or the authored settings', () => {
    const id = LIGHT1();
    runChecklistAction(id, { kind: 'set_hitstop', frames: 10 });
    expect(move(id).hitstopFrames).toBe(10);
    expect(move(id).hitstop).toBeUndefined();
    S().setHitstop(id, { attackerFrames: 3, victimFrames: 5 });
    runChecklistAction(id, { kind: 'set_hitstop', frames: 8 });
    expect(move(id).hitstop).toMatchObject({ attackerFrames: 8, victimFrames: 8 });
  });

  it('cues_on_hit changes every listed cue in one undo step', () => {
    const p = S().project.weapons.find((w) => w.id === 'wpn_greatsword')!;
    const m = p.moves.find((x) => x.name === 'Light 2')!;
    const ids = (m.feedbackCues ?? []).filter((c) => c.type === 'sfx_impact' || c.type === 'vfx_spark').map((c) => c.id);
    expect(ids.length).toBeGreaterThan(0);
    const past = S().past.length;
    runChecklistAction(m.id, { kind: 'cues_on_hit', cueIds: ids });
    expect(S().past.length).toBe(past + 1);
    expect(move(m.id).feedbackCues!.filter((c) => ids.includes(c.id)).every((c) => c.trigger === 'on_hit')).toBe(true);
  });

  it('select_window jumps to the Studio, the window and its first frame', () => {
    const id = LIGHT1();
    const w = move(id).windows.find((x) => x.type === 'active')!;
    S().setActiveTab('duel');
    runChecklistAction(id, { kind: 'select_window', windowId: w.id });
    expect(S().activeTab).toBe('studio');
    expect(S().selectedWindowId).toBe(w.id);
    expect(S().currentFrame).toBe(w.startFrame);
  });

  it('add_reaction / set_hitstun / add_cue / add_window / open_batch', () => {
    const id = LIGHT1();
    runChecklistAction(id, { kind: 'add_reaction' });
    expect(move(id).hitReaction).toBeTruthy();
    runChecklistAction(id, { kind: 'set_hitstun', frames: 25 });
    expect(move(id).hitReaction!.hitstunFrames).toBe(25);
    runChecklistAction(id, { kind: 'add_cue', cue: { type: 'sfx_impact', trigger: 'on_hit', frame: 20 } });
    expect(move(id).feedbackCues!.some((c) => c.type === 'sfx_impact' && c.trigger === 'on_hit')).toBe(true);
    runChecklistAction(id, { kind: 'add_window', type: 'dodge_cancel', startFrame: 40, endFrame: 45 });
    expect(move(id).windows.some((w) => w.type === 'dodge_cancel' && w.startFrame === 40)).toBe(true);
    runChecklistAction(id, { kind: 'open_batch', weaponId: 'wpn_greatsword' });
    expect(L().labSection).toBe('batch');
    expect(useLabUi.getState().batch.weaponId).toBe('wpn_greatsword');
  });

  it('returns false for a deleted move', () => {
    expect(runChecklistAction('nope', { kind: 'add_reaction' })).toBe(false);
  });
});
