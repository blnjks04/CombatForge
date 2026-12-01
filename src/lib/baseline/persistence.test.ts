import { describe, expect, it } from 'vitest';
import type { BaselineSettings, CombatProject } from '../../types/combat';
import { PROJECT_SCHEMA_VERSION } from '../../types/combat';
import { PROJECT_PRESETS } from '../../data/presets/defaultPresets';
import { normalizeProject, parseProjectJSON, serializeProject } from '../projectIO';
import { buildReferenceProfile, normBaseline, pruneBaseline, removeProfile, setMoveRole, setWeaponBaseline, upsertProfile } from './index';

const showcase = (): CombatProject => PROJECT_PRESETS.find((p) => p.id === 'feel_showcase')!.build();
const roundTrip = (p: CombatProject): CombatProject => {
  const r = parseProjectJSON(serializeProject(p));
  if (!r.ok) throw new Error(r.error);
  return r.project;
};

function withBaseline(): CombatProject {
  const p = showcase();
  const ref = buildReferenceProfile({ name: 'Ref', inherits: 'medium', moves: [{ role: 'opener', startup: 12, hitstop: 4 }] });
  if (!ref.ok) throw new Error(ref.error);
  upsertProfile(p, ref.profile);
  setWeaponBaseline(p, 'wpn_fs_longsword', { profileId: 'ref_ref', intensity: 1.25, tempo: 0.9 });
  setMoveRole(p, 'mv_fs_slide', 'opener');
  return p;
}

describe('project.baseline persistence', () => {
  it('absent: every preset serialises exactly as before (no baseline key), version stays 3', () => {
    expect(PROJECT_SCHEMA_VERSION).toBe(3);
    for (const preset of PROJECT_PRESETS) {
      const p = preset.build();
      const text = serializeProject(p);
      expect(text).not.toContain('"baseline"');
      const back = roundTrip(p);
      expect(back.baseline).toBeUndefined();
      expect(serializeProject(back)).toBe(serializeProject(roundTrip(back)));
    }
  });

  it('present: round trip is stable and deep-equal', () => {
    const p = withBaseline();
    const once = roundTrip(p);
    expect(once.baseline).toEqual(p.baseline);
    expect(serializeProject(roundTrip(once))).toBe(serializeProject(once));
    expect(once.version).toBe(3);
    expect(once.baseline?.weapons?.wpn_fs_longsword).toEqual({ profileId: 'ref_ref', intensity: 1.25, tempo: 0.9 });
    expect(once.baseline?.moveRoles).toEqual({ mv_fs_slide: 'opener' });
  });

  it('sanitizes like every v3 field: unknown values dropped, knobs clamped, ranges ordered', () => {
    const raw = JSON.parse(serializeProject(showcase()));
    raw.baseline = {
      profiles: [
        { id: 'default_medium', name: 'shadow a built-in', roles: {} },
        { id: 'c1', name: 'Custom', source: 'bogus', inherits: 'colossal', roles: { opener: { startup: [20, 8], hitstun: [null, null], knockback: ['a', 1], reactionTypes: ['flinch', 'explode'], junk: 1 }, jab: {} }, route: { hitstopRise: [1, null], requireTrueCombos: 'yes' } },
        { id: 'c1', name: 'duplicate', roles: {} },
        { name: 'no id' },
      ],
      weapons: { wpn_fs_longsword: { profileId: 'c1', intensity: 9, tempo: -1, extra: true }, w2: 'nope' },
      moveRoles: { mv_fs_l1: 'finisher', mv_fs_l2: 'boss' },
      extra: 1,
    };
    const r = normalizeProject(raw);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const b = r.project.baseline as BaselineSettings;
    expect(b.profiles).toEqual([{ id: 'c1', name: 'Custom', source: 'custom', roles: { opener: { startup: [8, 20], reactionTypes: ['flinch'] } }, route: { hitstopRise: [1, null] } }]);
    expect(b.weapons).toEqual({ wpn_fs_longsword: { profileId: 'c1', intensity: 1.5, tempo: 0.5 } });
    expect(b.moveRoles).toEqual({ mv_fs_l1: 'finisher' });
    expect(normBaseline(b)).toEqual(b); // idempotent
    expect(normBaseline('x')).toBeUndefined();
  });

  it('edits prune what they leave empty, so "nothing assigned" is the absent field', () => {
    const p = withBaseline();
    setWeaponBaseline(p, 'wpn_fs_longsword', { profileId: null, intensity: null, tempo: null });
    setMoveRole(p, 'mv_fs_slide', null);
    expect(p.baseline?.weapons).toBeUndefined();
    expect(p.baseline?.moveRoles).toBeUndefined();
    expect(removeProfile(p, 'ref_ref')).toBe(true);
    expect(p.baseline).toBeUndefined();
    expect(removeProfile(p, 'ref_ref')).toBe(false);
    // removing a profile drops the weapon assignment to it
    const q = withBaseline();
    removeProfile(q, 'ref_ref');
    expect(q.baseline?.weapons?.wpn_fs_longsword).toEqual({ intensity: 1.25, tempo: 0.9 });
    pruneBaseline(q);
    expect(() => upsertProfile(q, { id: 'default_light', name: 'x', source: 'custom', roles: {} })).toThrow(/default/);
  });
});
