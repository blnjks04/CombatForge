import { describe, expect, it } from 'vitest';
import { DEFAULT_PRESET_ID, PROJECT_PRESETS, createDefaultProject, getPresetById } from './defaultPresets';
import { validateProject } from '../../features/exporters/validator';
import { computeRouteStats, getWindowsOfType, lastFrame } from '../../lib/combatMath';
import type { CombatProject } from '../../types/combat';

function allIds(p: CombatProject): string[] {
  const ids: string[] = [];
  for (const w of p.weapons) {
    ids.push(w.id);
    for (const m of w.moves) {
      ids.push(m.id, ...m.windows.map((x) => x.id), ...m.hitboxes.map((x) => x.id), ...m.nextCombos.map((x) => x.id));
    }
    ids.push(...w.comboRoutes.map((r) => r.id));
  }
  ids.push(...p.enemies.map((e) => e.id));
  return ids;
}

describe('project presets', () => {
  it('exposes the contract ids', () => {
    expect(DEFAULT_PRESET_ID).toBe('soulslike_sample');
    expect(PROJECT_PRESETS.map((p) => p.id)).toEqual([
      'soulslike_sample',
      'greatsword_only',
      'katana_only',
      'twin_daggers_only',
      'feel_showcase',
      'blank_project',
    ]);
    expect(getPresetById('nope')).toBeUndefined();
  });

  it('default project has 3 weapons, 4 enemies and the expected selection', () => {
    const p = createDefaultProject();
    expect(p.weapons.map((w) => w.id)).toEqual(['wpn_greatsword', 'wpn_katana', 'wpn_twin_daggers']);
    expect(p.enemies.map((e) => e.id)).toEqual(['enm_grunt', 'enm_shield_knight', 'enm_assassin', 'enm_world_boss']);
    expect(p.activeWeaponId).toBe('wpn_greatsword');
    expect(p.activeMoveId).toBe('mv_gs_l1');
    expect(p.activeEnemyId).toBe('enm_grunt');
    expect(p.weapons.find((w) => w.id === 'wpn_twin_daggers')!.dualWield).toBe(true);
  });

  it('move ids use the weapon prefixes', () => {
    const p = createDefaultProject();
    const prefix: Record<string, string> = { wpn_greatsword: 'mv_gs_', wpn_katana: 'mv_kt_', wpn_twin_daggers: 'mv_td_' };
    for (const w of p.weapons) for (const m of w.moves) expect(m.id.startsWith(prefix[w.id])).toBe(true);
  });

  it('single-weapon presets contain one weapon and all enemies', () => {
    for (const [id, wid] of [
      ['greatsword_only', 'wpn_greatsword'],
      ['katana_only', 'wpn_katana'],
      ['twin_daggers_only', 'wpn_twin_daggers'],
    ]) {
      const p = getPresetById(id)!.build();
      expect(p.weapons.map((w) => w.id)).toEqual([wid]);
      expect(p.enemies).toHaveLength(4);
    }
  });

  for (const preset of PROJECT_PRESETS) {
    describe(preset.id, () => {
      const project = preset.build();

      it('builds with unique ids project-wide', () => {
        const ids = allIds(project);
        expect(new Set(ids).size).toBe(ids.length);
      });

      it('has zero validator errors and warnings', () => {
        const issues = validateProject(project);
        expect(issues.filter((i) => i.severity === 'error')).toEqual([]);
        expect(issues.filter((i) => i.severity === 'warning')).toEqual([]);
      });

      it('every move has windows within range', () => {
        for (const w of project.weapons) {
          for (const m of w.moves) {
            expect(m.windows.length).toBeGreaterThan(0);
            for (const win of m.windows) {
              expect(win.startFrame).toBeGreaterThanOrEqual(0);
              expect(win.endFrame).toBeLessThanOrEqual(lastFrame(m));
              expect(win.startFrame).toBeLessThanOrEqual(win.endFrame);
            }
            if (m.baseDamage > 0) expect(getWindowsOfType(m, 'active').length).toBeGreaterThan(0);
          }
        }
      });

      it('all combo routes are valid', () => {
        for (const w of project.weapons) {
          for (const r of w.comboRoutes) expect(computeRouteStats(w, r.moveIds).valid, `${w.id}/${r.name}`).toBe(true);
        }
      });
    });
  }

  it('sample weapons are believable', () => {
    const p = createDefaultProject();
    for (const w of p.weapons) {
      expect(w.moves.length).toBeGreaterThanOrEqual(6);
      expect(w.comboRoutes.length).toBeGreaterThanOrEqual(2);
      expect(w.comboRoutes.length).toBeLessThanOrEqual(4);
      for (const m of w.moves) {
        expect(m.description).toBeTruthy();
        expect(m.graphPosition).toBeDefined();
        expect(m.fps).toBe(60);
      }
    }
    const daggers = p.weapons[2];
    expect(daggers.moves.some((m) => getWindowsOfType(m, 'active').length > 1 && m.hitboxes.length > 1)).toBe(true);
    const katanaParry = p.weapons[1].moves.find((m) => m.id === 'mv_kt_parry')!;
    expect(katanaParry.nextCombos.some((l) => l.input === 'parry' && l.targetMoveId === 'mv_kt_riposte')).toBe(true);
  });

  it('build() is deterministic', () => {
    for (const id of ['soulslike_sample', 'greatsword_only', 'katana_only', 'twin_daggers_only', 'feel_showcase']) {
      expect(JSON.stringify(getPresetById(id)!.build())).toBe(JSON.stringify(getPresetById(id)!.build()));
    }
  });
});
