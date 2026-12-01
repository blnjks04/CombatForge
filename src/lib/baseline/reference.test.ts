import { describe, expect, it } from 'vitest';
import type { CombatProject } from '../../types/combat';
import { PROJECT_PRESETS } from '../../data/presets/defaultPresets';
import { REFERENCE_FORMAT, buildReferenceProfile, evaluateMove, referenceProfileId, resolveBaseline, toFrames60, upsertProfile, setWeaponBaseline } from './index';

/** Synthetic measurements (no real game's data): a 30 fps capture of a light string. */
const SYNTHETIC = {
  format: REFERENCE_FORMAT,
  name: 'Synthetic 30fps sword',
  game: 'Synthetic',
  unit: 'frames',
  fps: 30,
  toleranceFrames: 2,
  tolerancePct: 10,
  moves: [
    { name: 'A1', role: 'opener', startup: 5, active: 2, recovery: 10, hitstop: 2, hitstun: 7, advantageOnBlock: -6, knockbackMeters: 0.3, reaction: 'flinch' },
    { name: 'A2', role: 'opener', startup: 6, active: 2, recovery: 12, hitstop: 3, hitstun: 8, advantageOnBlock: -8, reaction: 'flinch' },
    { name: 'Big', role: 'finisher', startup: 9, hitstopAttacker: 4, hitstopVictim: 6, reaction: 'knockdown' },
  ],
};

describe('reference profiles', () => {
  it('converts units and fps to 60 Hz frames', () => {
    expect(toFrames60(5, 'frames', 30)).toBe(10);
    expect(toFrames60(0.25, 'seconds')).toBe(15);
    expect(toFrames60(7, 'frames')).toBe(7);
    expect(toFrames60(4, 'frames', 24)).toBe(10);
  });

  it('measured value ± max(toleranceFrames, pct) per role, after conversion', () => {
    const r = buildReferenceProfile(SYNTHETIC);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const { profile } = r;
    expect(profile.id).toBe('ref_synthetic_30fps_sword');
    expect(profile.source).toBe('reference');
    expect(profile.reference).toMatchObject({ game: 'Synthetic', sourceFps: 30, sourceUnit: 'frames', samples: { opener: 2, finisher: 1 } });
    const o = profile.roles.opener!;
    // startup 5, 6 @30 → 10, 12 @60; tol max(2, 10 %) = 2 → [8, 14]
    expect(o.startup).toEqual([8, 14]);
    // recovery 20, 24 → tol max(2, 2.4) = 3 at the top → [18, 27]
    expect(o.recovery).toEqual([18, 27]);
    // hitstop 2, 3 → 4, 6 frames for both sides → [2, 8]
    expect(o.hitstopAttacker).toEqual([2, 8]);
    expect(o.hitstopVictim).toEqual([2, 8]);
    // signed: −12, −16 → [−18, −10]
    expect(o.advantageOnBlock).toEqual([-18, -10]);
    expect(o.knockback).toEqual([0.25, 0.35]);
    expect(o.reactionTypes).toEqual(['flinch']);
    expect(profile.roles.finisher!.hitstopVictim).toEqual([10, 14]);
    expect(profile.roles.finisher!.reactionTypes).toEqual(['knockdown']);
    // nothing measured → not checked, and the import says so
    expect(o.cueImpact).toBeUndefined();
    expect(r.warnings.some((w) => w.includes('inherits'))).toBe(true);
  });

  it('seconds input and inherits: unmeasured metrics come from the default class', () => {
    const r = buildReferenceProfile({ name: 'Sec', unit: 'seconds', inherits: 'medium', moves: [{ role: 'heavy', startup: 0.5, hitstop: 0.2 }] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.profile.roles.heavy!.startup).toEqual([25, 35]); // 30 ± ceil(max(2, 4.5)) = 30 ± 5
    expect(r.profile.inherits).toBe('medium');
    const project: CombatProject = PROJECT_PRESETS.find((p) => p.id === 'feel_showcase')!.build();
    const stored = structuredClone(project);
    const s = upsertProfile(stored, r.profile);
    setWeaponBaseline(stored, 'wpn_fs_longsword', { profileId: s.id });
    const resolved = resolveBaseline(stored, stored.weapons[0]);
    expect(resolved.profileId).toBe('ref_sec');
    expect(resolved.profile.roles.heavy!.startup).toEqual([25, 35]); // measured wins
    expect(resolved.profile.roles.heavy!.cueImpact).toEqual([0.8, 1.3]); // inherited
    // Heavy Cleaver (startup 30, hitstop 12/16) against the reference: startup in, hitstop 12 ± 2 → [10, 14] fails the victim side
    const ev = evaluateMove(stored, 'mv_fs_heavy');
    expect(ev.metrics.find((m) => m.metric === 'startup')!.status).toBe('pass');
    expect(ev.metrics.find((m) => m.metric === 'hitstopVictim')).toMatchObject({ value: 16, min: 10, max: 14, status: 'fail', delta: -2 });
  });

  it('rejects bad input with a message that says what to fix', () => {
    const bad = (raw: unknown) => {
      const r = buildReferenceProfile(raw);
      return r.ok ? '' : r.error;
    };
    expect(bad([])).toMatch(/object/);
    expect(bad({ moves: [{ role: 'opener' }] })).toMatch(/name/);
    expect(bad({ name: 'x', moves: [] })).toMatch(/moves/);
    expect(bad({ name: 'x', fps: 0, moves: [{ role: 'opener' }] })).toMatch(/fps/);
    expect(bad({ name: 'x', unit: 'ms', moves: [{ role: 'opener' }] })).toMatch(/unit/);
    expect(bad({ name: 'x', format: 'other', moves: [{ role: 'opener' }] })).toMatch(/format/);
    expect(bad({ name: 'x', moves: [{ role: 'jab' }] })).toMatch(/role/);
    const partial = buildReferenceProfile({ name: 'x', moves: [{ role: 'opener', startup: -3, active: 'two', reaction: 'explode' }] });
    expect(partial.ok).toBe(true);
    if (partial.ok) expect(partial.warnings.filter((w) => w.startsWith('moves[0]'))).toHaveLength(3);
  });

  it('ids are stable and unique', () => {
    expect(referenceProfileId('My Ref!')).toBe('ref_my_ref');
    expect(referenceProfileId('My Ref!', ['ref_my_ref'])).toBe('ref_my_ref_2');
    expect(buildReferenceProfile(SYNTHETIC, ['ref_synthetic_30fps_sword']).ok && buildReferenceProfile(SYNTHETIC, ['ref_synthetic_30fps_sword'])).toMatchObject({ profile: { id: 'ref_synthetic_30fps_sword_2' } });
  });
});
