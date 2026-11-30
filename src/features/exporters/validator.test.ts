import { describe, expect, it } from 'vitest';
import type { CombatProject, MoveData } from '../../types/combat';
import { PROJECT_SCHEMA_VERSION } from '../../types/combat';
import { createEnemy, createHitbox, createMove, createPlayerStats, createWeapon, createWindow } from '../../lib/factories';
import { createDefaultProject } from '../../data/presets/defaultPresets';
import { validateProject, type IssueCode } from './validator';

/** Clean two-move weapon: a -> b via light, one valid route. */
function cleanProject(): CombatProject {
  const a = createMove({ id: 'mv_a', name: 'Alpha' });
  const b = createMove({ id: 'mv_b', name: 'Bravo' });
  a.nextCombos = [{ id: 'lnk_ab', targetMoveId: 'mv_b', input: 'light' }];
  const weapon = createWeapon({ id: 'wpn_t', name: 'Test', moves: [a, b], comboRoutes: [{ id: 'rt_ab', name: 'A-B', moveIds: ['mv_a', 'mv_b'] }] });
  const enemy = createEnemy({ id: 'enm_t' });
  return {
    version: PROJECT_SCHEMA_VERSION,
    name: 'T',
    weapons: [weapon],
    enemies: [enemy],
    player: createPlayerStats(),
    activeWeaponId: weapon.id,
    activeMoveId: a.id,
    activeEnemyId: enemy.id,
  };
}

function withMove(edit: (m: MoveData, p: CombatProject) => void): CombatProject {
  const p = cleanProject();
  edit(p.weapons[0].moves[0], p);
  return p;
}

const codes = (p: CombatProject) => validateProject(p).map((i) => i.code);
const find = (p: CombatProject, code: IssueCode) => validateProject(p).filter((i) => i.code === code);

describe('validateProject', () => {
  it('clean fixture has no issues', () => {
    expect(validateProject(cleanProject())).toEqual([]);
  });

  it('default sample project has no issues at all', () => {
    expect(validateProject(createDefaultProject())).toEqual([]);
  });

  it('FRAME_OUT_OF_RANGE for windows past the end and inverted hitboxes', () => {
    const p = withMove((m) => {
      m.windows[2].endFrame = 70;
      m.hitboxes[0].startFrame = 18;
      m.hitboxes[0].endFrame = 14;
    });
    const issues = find(p, 'FRAME_OUT_OF_RANGE');
    expect(issues).toHaveLength(2);
    expect(issues.every((i) => i.severity === 'error')).toBe(true);
    const win = issues.find((i) => i.targetKind === 'window')!;
    expect(win.targetId).toBe(p.weapons[0].moves[0].windows[2].id);
    expect(win.moveId).toBe('mv_a');
    expect(win.message).toContain('Alpha');
    expect(win.message).toContain('70');
    expect(issues.find((i) => i.targetKind === 'hitbox')!.message).toContain('18');
  });

  it('FRAME_OUT_OF_RANGE for negative start', () => {
    const p = withMove((m) => {
      m.windows[0].startFrame = -2;
    });
    expect(codes(p)).toContain('FRAME_OUT_OF_RANGE');
  });

  it('INVALID_TOTAL_FRAMES for zero / non-integer', () => {
    expect(find(withMove((m) => (m.totalFrames = 0)), 'INVALID_TOTAL_FRAMES')).toHaveLength(1);
    expect(find(withMove((m) => (m.totalFrames = 40.5)), 'INVALID_TOTAL_FRAMES')[0].severity).toBe('error');
  });

  it('NO_ACTIVE_WINDOW for attacks, but pure dodges are exempt', () => {
    const p = withMove((m) => {
      m.windows = m.windows.filter((w) => w.type !== 'active');
    });
    expect(find(p, 'NO_ACTIVE_WINDOW')).toHaveLength(1);
    const dodge = withMove((m) => {
      m.motionType = 'dodge';
      m.baseDamage = 0;
      m.hitboxes = [];
      m.windows = [createWindow('startup', 0, 3), createWindow('recovery', 4, 39), createWindow('iframe', 4, 14), createWindow('attack_cancel', 20, 39)];
    });
    expect(codes(dodge)).not.toContain('NO_ACTIVE_WINDOW');
  });

  it('HITBOX_INVALID_SIZE per shape semantics', () => {
    const p = withMove((m) => {
      m.hitboxes = [
        createHitbox({ id: 'hb_s', shape: 'sphere', scale: [0, 1, 1], startFrame: 12, endFrame: 17 }),
        createHitbox({ id: 'hb_c', shape: 'capsule', scale: [0.2, -0.1, 0.2], startFrame: 12, endFrame: 17 }),
        createHitbox({ id: 'hb_b', shape: 'box', scale: [1, 0, 1], startFrame: 12, endFrame: 17 }),
        createHitbox({ id: 'hb_ok', shape: 'capsule', scale: [0.2, 0, 0], startFrame: 12, endFrame: 17 }),
      ];
    });
    expect(find(p, 'HITBOX_INVALID_SIZE').map((i) => i.targetId).sort()).toEqual(['hb_b', 'hb_c', 'hb_s']);
  });

  it('BROKEN_COMBO_LINK for missing and cross-weapon targets', () => {
    const p = withMove((m, proj) => {
      m.nextCombos.push({ id: 'lnk_missing', targetMoveId: 'mv_nope', input: 'heavy' });
      const other = createWeapon({ id: 'wpn_o', moves: [createMove({ id: 'mv_o' })] });
      proj.weapons.push(other);
      m.nextCombos.push({ id: 'lnk_cross', targetMoveId: 'mv_o', input: 'jump' });
    });
    const issues = find(p, 'BROKEN_COMBO_LINK');
    expect(issues.map((i) => i.targetId).sort()).toEqual(['lnk_cross', 'lnk_missing']);
    expect(issues.every((i) => i.targetKind === 'link' && i.severity === 'error')).toBe(true);
  });

  it('DUPLICATE_LINK warning', () => {
    const p = withMove((m) => m.nextCombos.push({ id: 'lnk_dup', targetMoveId: 'mv_b', input: 'light' }));
    const issues = find(p, 'DUPLICATE_LINK');
    expect(issues).toHaveLength(1);
    expect(issues[0].severity).toBe('warning');
  });

  it('STAMINA_ANOMALY: negative = error, zero attack = warning, over max = warning, outlier = info', () => {
    expect(find(withMove((m) => (m.staminaCost = -5)), 'STAMINA_ANOMALY')[0].severity).toBe('error');
    expect(find(withMove((m) => (m.staminaCost = 0)), 'STAMINA_ANOMALY')[0].severity).toBe('warning');
    expect(find(withMove((m) => (m.staminaCost = 999)), 'STAMINA_ANOMALY')[0].severity).toBe('warning');
    const outlier = withMove((m, proj) => {
      proj.weapons[0].moves.push(createMove({ id: 'mv_c', staminaCost: 15 }), createMove({ id: 'mv_d', staminaCost: 15 }));
      m.staminaCost = 100;
    });
    const info = find(outlier, 'STAMINA_ANOMALY');
    expect(info).toHaveLength(1);
    expect(info[0].severity).toBe('info');
  });

  it('HITBOX_OUTSIDE_ACTIVE warning', () => {
    const p = withMove((m) => {
      m.hitboxes[0].startFrame = 30;
      m.hitboxes[0].endFrame = 35;
    });
    expect(find(p, 'HITBOX_OUTSIDE_ACTIVE')[0].severity).toBe('warning');
  });

  it('ROUTE_BROKEN for missing links and unknown move ids', () => {
    const p = cleanProject();
    p.weapons[0].comboRoutes.push({ id: 'rt_bad', name: 'Bad', moveIds: ['mv_b', 'mv_a', 'mv_ghost'] });
    const issues = find(p, 'ROUTE_BROKEN');
    expect(issues.length).toBe(2);
    expect(issues.every((i) => i.targetId === 'rt_bad' && i.targetKind === 'route')).toBe(true);
  });

  it('LINK_CANCEL_OUT_OF_RANGE warning', () => {
    const p = withMove((m) => (m.nextCombos[0].cancelFrame = 99));
    expect(find(p, 'LINK_CANCEL_OUT_OF_RANGE')).toHaveLength(1);
  });

  it('DUPLICATE_ID error', () => {
    const p = withMove((m, proj) => {
      proj.weapons[0].moves[1].windows[0].id = m.windows[0].id;
    });
    expect(find(p, 'DUPLICATE_ID')[0].severity).toBe('error');
  });

  it('EMPTY_WEAPON warning', () => {
    const p = cleanProject();
    p.weapons.push(createWeapon({ id: 'wpn_empty', name: 'Empty', moves: [] }));
    expect(find(p, 'EMPTY_WEAPON')[0].weaponId).toBe('wpn_empty');
  });

  it('NEGATIVE_VALUE error for damage / poise / hitstop', () => {
    const p = withMove((m) => {
      m.poiseDamage = -1;
      m.hitstopFrames = -3;
    });
    const issues = find(p, 'NEGATIVE_VALUE');
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toContain('-3');
  });

  it('sorts by severity, ids are unique', () => {
    const p = withMove((m) => {
      m.staminaCost = 0; // warning
      m.windows[0].endFrame = 999; // error
      m.nextCombos.push({ id: 'lnk_dup', targetMoveId: 'mv_b', input: 'light' }); // warning
    });
    const issues = validateProject(p);
    const order = { error: 0, warning: 1, info: 2 } as const;
    for (let i = 1; i < issues.length; i++) expect(order[issues[i - 1].severity]).toBeLessThanOrEqual(order[issues[i].severity]);
    expect(issues[0].severity).toBe('error');
    expect(new Set(issues.map((i) => i.id)).size).toBe(issues.length);
  });
});
