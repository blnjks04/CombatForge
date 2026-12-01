import { describe, expect, it } from 'vitest';
import { previewBatch, selectMoves } from '../../lib/batchEdit';
import { createDefaultProject } from '../../data/presets/defaultPresets';
import { buildBatchEdit, buildMoveFilter, createBatchForm, flagBatchRows, isEmptyEdit } from './batchLogic';

describe('batch form', () => {
  it('builds the filter', () => {
    expect(buildMoveFilter(createBatchForm({ attacksOnly: false }))).toEqual({});
    expect(buildMoveFilter(createBatchForm({ weaponId: 'w', motionType: 'thrust', nameIncludes: ' Light ', attacksOnly: true }))).toEqual({
      weaponIds: ['w'],
      motionTypes: ['thrust'],
      nameIncludes: 'Light',
      hasHitbox: true,
    });
  });

  it('only non-trivial edits are kept (delta / percent 0 = no edit, set 0 is an edit)', () => {
    const f = createBatchForm();
    expect(isEmptyEdit(buildBatchEdit(f))).toBe(true);
    f.edits.startup = { op: 'delta', value: 0 };
    f.edits.baseDamage = { op: 'percent', value: 0 };
    f.edits.staminaCost = { op: 'set', value: 0 };
    f.edits.recovery = { op: 'delta', value: -2 };
    expect(buildBatchEdit(f)).toEqual({ staminaCost: { op: 'set', value: 0 }, recovery: { op: 'delta', value: -2 } });
  });

  it('flags clamped values and skipped parts', () => {
    const p = createDefaultProject();
    const refs = selectMoves(p, buildMoveFilter(createBatchForm({ weaponId: 'wpn_greatsword', nameIncludes: 'Light' })));
    const f = createBatchForm();
    f.edits.hitstopAttacker = { op: 'delta', value: -50 };
    f.edits.hitstunFrames = { op: 'delta', value: 5 };
    const edit = buildBatchEdit(f);
    const preview = previewBatch(p, refs, edit);
    const flags = flagBatchRows(preview, edit);
    expect(flags.size).toBe(3);
    const first = flags.get(refs[0].moveId)!;
    expect(first.some((t) => t.includes('제한값으로 잘림'))).toBe(true); // 7 − 50 → 0
    expect(first.some((t) => t.includes('리액션 없음'))).toBe(true); // hitstun skipped
  });

  it('flags nothing for a plain edit', () => {
    const p = createDefaultProject();
    const refs = selectMoves(p, { weaponIds: ['wpn_greatsword'], nameIncludes: 'Light' });
    const edit = { startup: { op: 'delta' as const, value: 2 } };
    expect(flagBatchRows(previewBatch(p, refs, edit), edit).size).toBe(0);
  });
});
