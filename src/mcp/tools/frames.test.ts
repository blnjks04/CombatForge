import { describe, expect, it } from 'vitest';
import { resizePhase, setPhaseLength, insertFrames, removeFrames, getPhaseLength } from '../../lib/phaseEdit';
import { previewBatch, selectMoves } from '../../lib/batchEdit';
import { applyFeelRecipe } from '../../features/inspector/feelRecipes';
import { run, runError, sessionFor } from '../testUtil';

const strip = (v: unknown) => JSON.parse(JSON.stringify(v));

describe('move_retime', () => {
  it('each op equals the phaseEdit function and is one undo step', async () => {
    const s = sessionFor('soulslike_sample');
    const m0 = s.project.weapons[0].moves[0];

    let r = await run(s, 'move_retime', { moveId: m0.id, op: 'resize_phase', phase: 'recovery', delta: 4 });
    let expected = resizePhase(m0, 'recovery', 4);
    expect(strip(s.project.weapons[0].moves[0])).toEqual(strip(expected));
    expect(r.after.recovery).toBe(r.before.recovery + 4);
    expect(r.after.totalFrames).toBe(m0.totalFrames + 4);

    const m1 = s.project.weapons[0].moves[0];
    await run(s, 'move_retime', { moveId: m0.id, op: 'set_phase_length', phase: 'startup', length: 8 });
    expected = setPhaseLength(m1, 'startup', 8);
    expect(strip(s.project.weapons[0].moves[0])).toEqual(strip(expected));
    expect(getPhaseLength(s.project.weapons[0].moves[0], 'startup')).toBe(8);

    const m2 = s.project.weapons[0].moves[0];
    await run(s, 'move_retime', { moveId: m0.id, op: 'insert_frames', atFrame: 2, count: 3 });
    expect(strip(s.project.weapons[0].moves[0])).toEqual(strip(insertFrames(m2, 2, 3)));

    const m3 = s.project.weapons[0].moves[0];
    await run(s, 'move_retime', { moveId: m0.id, op: 'remove_frames', fromFrame: 2, count: 3 });
    expect(strip(s.project.weapons[0].moves[0])).toEqual(strip(removeFrames(m3, 2, 3)));

    await run(s, 'move_retime', { moveId: m0.id, op: 'set_total_frames', totalFrames: 50 });
    expect(s.project.weapons[0].moves[0].totalFrames).toBe(50);
    expect(s.history.undo).toHaveLength(5);
  });

  it('missing arguments → invalid_argument, nothing changes', async () => {
    const s = sessionFor('soulslike_sample');
    const e = await runError(s, 'move_retime', { moveId: s.project.weapons[0].moves[0].id, op: 'resize_phase', phase: 'active' });
    expect(e.code).toBe('invalid_argument');
    expect(s.revision).toBe(0);
  });
});

describe('move_batch', () => {
  it('dry run previews, apply equals previewBatch in one step', async () => {
    const s = sessionFor('soulslike_sample');
    const filter = { hasHitbox: true };
    const edit = { baseDamage: { op: 'percent', value: 10 }, recovery: { op: 'delta', value: -1 } } as const;
    const expected = previewBatch(s.project, selectMoves(s.project, filter), edit);
    const dry = await run(s, 'move_batch', { filter, edit, dryRun: true });
    expect(dry.changedCount).toBe(expected.changedCount);
    expect(s.revision).toBe(0);
    const r = await run(s, 'move_batch', { filter, edit });
    expect(r.changedCount).toBe(expected.changedCount);
    expect(s.history.undo).toHaveLength(1);
    for (const m of expected.moves) {
      const now = s.project.weapons.flatMap((w) => w.moves).find((x) => x.id === m.id)!;
      expect(strip(now)).toEqual(strip(m));
    }
  });
});

describe('move_recipe', () => {
  it('applies the recipe exactly like applyFeelRecipe and skips moves that cannot hit', async () => {
    const s = sessionFor('soulslike_sample');
    const w = s.project.weapons[0];
    const attack = w.moves.find((m) => m.hitboxes.length > 0)!;
    const expected = applyFeelRecipe(attack, 'heavy', 1.2).move;
    const dry = await run(s, 'move_recipe', { moveIds: [attack.id, 'mv_nope'], recipe: 'heavy', intensity: 1.2, dryRun: true });
    expect(dry.skipped).toEqual([{ moveId: 'mv_nope', reason: 'not_found' }]);
    expect(s.revision).toBe(0);
    const r = await run(s, 'move_recipe', { moveIds: [attack.id], recipe: 'heavy', intensity: 1.2 });
    expect(r.revision).toBe(1);
    const now = s.project.weapons[0].moves.find((m) => m.id === attack.id)!;
    // recipe cue ids are random (cue_rcp_<recipe>_<random>): compare with them masked
    const mask = (v: unknown) => JSON.parse(JSON.stringify(v).replace(/cue_rcp_heavy_[a-z0-9]+/g, 'cue_rcp_heavy_*'));
    expect(mask(now)).toEqual(mask(expected));
    expect(r.digests[0].hitstop).not.toBe('');
  });
});
