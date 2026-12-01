import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { evaluateMove, evaluateRoute, REFERENCE_FORMAT } from '../../lib/baseline';
import { run, runError, sessionFor } from '../testUtil';
import { tools } from './baseline';

describe('baseline tools', () => {
  it('registers snake_case baseline_ tools with described arguments', () => {
    expect(tools.map((t) => t.name)).toEqual([
      'baseline_list_profiles',
      'baseline_get_targets',
      'baseline_plan',
      'baseline_evaluate_move',
      'baseline_evaluate_route',
      'baseline_evaluate_weapon',
      'baseline_assign',
      'baseline_import_reference',
      'baseline_remove_profile',
    ]);
    for (const t of tools) for (const [k, v] of Object.entries(t.input)) expect((v as { description?: string }).description, `${t.name}.${k}`).toBeTruthy();
  });

  it('list: built-in profiles and each weapon\'s default class', async () => {
    const s = sessionFor('soulslike_sample');
    const r = await run(s, 'baseline_list_profiles');
    expect(r.profiles.map((p: { id: string }) => p.id)).toEqual(['default_light', 'default_medium', 'default_heavy']);
    expect(r.weapons.map((w: { weaponId: string; profileId: string }) => [w.weaponId, w.profileId])).toEqual([
      ['wpn_greatsword', 'default_heavy'],
      ['wpn_katana', 'default_medium'],
      ['wpn_twin_daggers', 'default_light'],
    ]);
  });

  it('evaluate_move leads with the verdict and failing metrics; numbers equal the lib', async () => {
    const s = sessionFor('feel_showcase');
    const ok = await run(s, 'baseline_evaluate_move', { moveId: 'mv_fs_l1' });
    expect(ok).toMatchObject({ verdict: 'pass', role: 'opener', roleSource: 'route', profileId: 'default_medium', failing: [], missing: [] });
    expect(ok.passed).toContain('startup 10f [8, 18]');

    const soft = await run(s, 'baseline_evaluate_move', { moveId: 'mv_fs_heavy', adjustments: ['lighter', 'less_impact'] });
    expect(soft.intensity).toBe(0.5);
    expect(soft.adjustments).toEqual(['lighter', 'less_impact']);
    expect(soft.verdict).toBe('fail');
    const lib = evaluateMove(s.project, 'mv_fs_heavy', { intensity: 0.5, tempo: 1.1 });
    expect(soft.failing.map((f: { metric: string }) => f.metric)).toEqual(lib.failing);
    const hv = soft.failing.find((f: { metric: string }) => f.metric === 'hitstopVictim');
    expect(hv).toMatchObject({ value: 16, delta: -7, fields: ['hitstop.victimFrames'] });
    expect(hv.fix).toMatch(/lower hitstop\.victimFrames by 7 f/);

    const legacy = await run(sessionFor('soulslike_sample'), 'baseline_evaluate_move', { moveId: 'mv_kt_l1' });
    expect(legacy.verdict).toBe('fail'); // impact cue on a frame trigger
    expect(legacy.missing.map((m: { metric: string }) => m.metric)).toContain('advantageOnHit');

    const step = await run(s, 'baseline_evaluate_move', { moveId: 'mv_fs_step' });
    expect(step.verdict).toBe('n/a');
  });

  it('evaluate_route / _weapon', async () => {
    const s = sessionFor('feel_showcase');
    const r = await run(s, 'baseline_evaluate_route', {});
    expect(r).toMatchObject({ verdict: 'pass', routeVerdict: 'pass', failing: [] });
    expect(r.realTicks).toBe(evaluateRoute(s.project, 'wpn_fs_longsword', { routeId: s.project.weapons[0].comboRoutes[0].id }).realTicks);
    expect(r.links.every((l: string) => l.includes('TRUE COMBO'))).toBe(true);

    const w = await run(sessionFor('soulslike_sample'), 'baseline_evaluate_weapon', { weaponId: 'wpn_katana' });
    expect(w.verdict).toBe('fail');
    expect(w.moves.find((m: { moveId: string }) => m.moveId === 'mv_kt_riposte').failing).toContain('startup 8f [10, 36] → +2');
    expect(w.routes).toHaveLength(4);
  });

  it('plan: brief → sheet', async () => {
    const s = sessionFor('soulslike_sample');
    const r = await run(s, 'baseline_plan', { weaponId: 'wpn_greatsword', hits: 3, ending: 'knockdown', adjustments: ['묵직하게'] });
    expect(r).toMatchObject({ profileId: 'default_heavy', intensity: 1.25, tempo: 0.9, weaponClass: 'heavy' });
    expect(r.hits.map((h: { role: string }) => h.role)).toEqual(['opener', 'followup', 'finisher']);
    expect(r.hits[2].suggested.reactionType).toBe('knockdown');
    const byClass = await run(s, 'baseline_plan', { weightClass: 'light', hits: 2 });
    expect(byClass.profileId).toBe('default_light');
    expect(byClass.weaponClass).toBe('light');
  });

  it('assign: one undo step, words relative to the stored knobs, roles, errors', async () => {
    const s = sessionFor('feel_showcase');
    const rev = s.revision;
    const r = await run(s, 'baseline_assign', { profileId: 'default_heavy', adjustments: ['heavier'], moveRoles: [{ moveId: 'mv_fs_slide', role: 'opener' }] });
    expect(r).toMatchObject({ revision: rev + 1, profileId: 'default_heavy', intensity: 1.25, tempo: 0.9, moveRoles: { mv_fs_slide: 'opener' } });
    expect(s.project.baseline).toEqual({ weapons: { wpn_fs_longsword: { profileId: 'default_heavy', intensity: 1.25, tempo: 0.9 } }, moveRoles: { mv_fs_slide: 'opener' } });
    const again = await run(s, 'baseline_assign', { adjustments: ['heavier'] });
    expect(again).toMatchObject({ intensity: 1.5, tempo: 0.8 });
    const ev = await run(s, 'baseline_evaluate_move', { moveId: 'mv_fs_slide' });
    expect(ev).toMatchObject({ role: 'opener', roleSource: 'explicit', profileId: 'default_heavy', intensity: 1.5 });
    await run(s, 'baseline_assign', { profileId: null, intensity: null, tempo: null, moveRoles: [{ moveId: 'mv_fs_slide', role: null }] });
    expect(s.project.baseline).toBeUndefined();
    expect(s.undo()).toBe(true);
    expect(s.project.baseline?.weapons?.wpn_fs_longsword).toEqual({ profileId: 'default_heavy', intensity: 1.5, tempo: 0.8 });

    expect((await runError(s, 'baseline_assign', { profileId: 'nope' })).code).toBe('not_found');
    expect((await runError(s, 'baseline_assign', { adjustments: ['wobblier'] })).code).toBe('invalid_argument');
    expect((await runError(s, 'baseline_evaluate_move', { moveId: 'mv_nope' })).code).toBe('not_found');
  });

  it('import_reference from a file, assign, evaluate, remove', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'cf-baseline-'));
    const file = path.join(dir, 'ref.json');
    writeFileSync(
      file,
      JSON.stringify({
        format: REFERENCE_FORMAT,
        name: 'Synthetic sword',
        unit: 'seconds',
        inherits: 'medium',
        moves: [{ role: 'opener', startup: 0.2, active: 0.05, hitstop: 0.05, hitstun: 0.25, reaction: 'flinch' }],
      }),
    );
    const s = sessionFor('feel_showcase');
    const r = await run(s, 'baseline_import_reference', { path: file, assignToWeaponId: 'wpn_fs_longsword' });
    expect(r).toMatchObject({ profileId: 'ref_synthetic_sword', assignedTo: 'wpn_fs_longsword', inherits: 'medium', samples: { opener: 1 } });
    expect(r.roles.opener.startup).toEqual([10, 14]); // 12 f ± 2
    const ev = await run(s, 'baseline_evaluate_move', { moveId: 'mv_fs_l1' });
    expect(ev.profileId).toBe('ref_synthetic_sword');
    expect(ev.failing.map((f: { metric: string }) => f.metric)).toEqual([]); // L1: startup 10, hitstop 4, hitstun 14 — inside 12±2 / 3±2 / 15±2

    const dup = await run(s, 'baseline_import_reference', { data: { name: 'Synthetic sword', moves: [{ role: 'heavy', startup: 30 }] } });
    expect(dup.profileId).toBe('ref_synthetic_sword_2');
    expect((await runError(s, 'baseline_import_reference', { data: { name: 'x', moves: [] } })).code).toBe('invalid_argument');
    expect((await runError(s, 'baseline_import_reference', { path: path.join(dir, 'missing.json') })).code).toBe('io_error');
    expect((await runError(s, 'baseline_import_reference', {})).code).toBe('invalid_argument');

    await run(s, 'baseline_remove_profile', { profileId: 'ref_synthetic_sword' });
    const after = await run(s, 'baseline_list_profiles');
    expect(after.weapons[0].profileId).toBe('default_medium');
    expect((await runError(s, 'baseline_remove_profile', { profileId: 'default_medium' })).code).toBe('not_found');
  });
});
