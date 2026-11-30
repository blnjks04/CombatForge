import { describe, expect, it } from 'vitest';
import type { CombatProject } from '../types/combat';
import { PROJECT_SCHEMA_VERSION } from '../types/combat';
import {
  createComboLink,
  createEnemy,
  createEnemyPattern,
  createFeedbackCue,
  createHitbox,
  createMove,
  createPlayerStats,
  createRootMotionSegment,
  createRoute,
  createWeapon,
  createWindow,
} from '../lib/factories';
import { PROJECT_PRESETS } from '../data/presets/defaultPresets';
import { ISSUE_CODE_LABELS, SEVERITY_ORDER, countBySeverity, issueCodeLabel, validateProject, type IssueCode } from '../features/exporters/validator';

/** Clean 2-weapon project: 3 linked attacks + 1 move on a second weapon. No issues at all. */
function clean(): CombatProject {
  const a = createMove({ id: 'mv_a', name: 'A', staminaCost: 15 });
  const b = createMove({ id: 'mv_b', name: 'B', staminaCost: 16 });
  const c = createMove({ id: 'mv_c', name: 'C', staminaCost: 17 });
  a.nextCombos = [{ ...createComboLink('mv_b', 'light'), id: 'lnk_ab' }];
  b.nextCombos = [{ ...createComboLink('mv_c', 'light'), id: 'lnk_bc' }];
  const w1 = createWeapon({ id: 'wpn_1', name: 'W1', moves: [a, b, c], comboRoutes: [{ ...createRoute('ABC', ['mv_a', 'mv_b', 'mv_c']), id: 'rt_abc' }] });
  const w2 = createWeapon({ id: 'wpn_2', name: 'W2', moves: [createMove({ id: 'mv_x', name: 'X' })], comboRoutes: [] });
  return {
    version: PROJECT_SCHEMA_VERSION,
    name: 'Clean',
    weapons: [w1, w2],
    enemies: [createEnemy({ id: 'enm_1' })],
    player: createPlayerStats({ maxStamina: 120 }),
    activeWeaponId: 'wpn_1',
    activeMoveId: 'mv_a',
    activeEnemyId: 'enm_1',
  };
}

const mv = (p: CombatProject, id: string) => p.weapons.flatMap((w) => w.moves).find((m) => m.id === id)!;

/** One crafted mutation per issue code. */
const CASES: Record<IssueCode, (p: CombatProject) => void> = {
  FRAME_OUT_OF_RANGE: (p) => {
    mv(p, 'mv_a').windows[2].endFrame = 40; // totalFrames 40 -> last valid 39
  },
  INVALID_TOTAL_FRAMES: (p) => {
    mv(p, 'mv_a').totalFrames = 0;
  },
  NO_ACTIVE_WINDOW: (p) => {
    const m = mv(p, 'mv_a');
    m.windows = m.windows.filter((w) => w.type !== 'active');
  },
  HITBOX_INVALID_SIZE: (p) => {
    mv(p, 'mv_a').hitboxes[0].scale = [0, 1, 0.2];
  },
  BROKEN_COMBO_LINK: (p) => {
    mv(p, 'mv_c').nextCombos.push({ id: 'lnk_ghost', targetMoveId: 'mv_ghost', input: 'heavy' });
  },
  DUPLICATE_LINK: (p) => {
    mv(p, 'mv_a').nextCombos.push({ id: 'lnk_ab2', targetMoveId: 'mv_b', input: 'light' });
  },
  STAMINA_ANOMALY: (p) => {
    mv(p, 'mv_a').staminaCost = -1;
  },
  HITBOX_OUTSIDE_ACTIVE: (p) => {
    mv(p, 'mv_a').hitboxes.push(createHitbox({ id: 'hb_late', startFrame: 30, endFrame: 35 }));
  },
  ROUTE_BROKEN: (p) => {
    p.weapons[0].comboRoutes[0].moveIds = ['mv_c', 'mv_a'];
  },
  LINK_CANCEL_OUT_OF_RANGE: (p) => {
    mv(p, 'mv_a').nextCombos[0].cancelFrame = 41;
  },
  LINK_NO_CANCEL_WINDOW: (p) => {
    const m = mv(p, 'mv_a');
    m.windows = m.windows.filter((w) => w.type !== 'attack_cancel');
  },
  DUPLICATE_ID: (p) => {
    mv(p, 'mv_x').hitboxes[0].id = mv(p, 'mv_a').hitboxes[0].id;
  },
  EMPTY_WEAPON: (p) => {
    p.weapons[1].moves = [];
  },
  NEGATIVE_VALUE: (p) => {
    mv(p, 'mv_b').hitstopFrames = -2;
  },
  // ---- schema v2 rules (merged into IssueCode in Phase 3-2)
  ROOT_MOTION_OUT_OF_RANGE: (p) => {
    mv(p, 'mv_b').rootMotion = [createRootMotionSegment({ id: 'rm_late', startFrame: 30, endFrame: 45 })];
  },
  CUE_OUT_OF_RANGE: (p) => {
    mv(p, 'mv_b').feedbackCues = [...(mv(p, 'mv_b').feedbackCues ?? []), createFeedbackCue({ id: 'cue_late', frame: 40 })];
  },
  CUE_INVALID_VALUE: (p) => {
    mv(p, 'mv_c').feedbackCues = [createFeedbackCue({ id: 'cue_bad', frame: 5, intensity: -0.5 })];
  },
  MONTAGE_PATH_INVALID: (p) => {
    mv(p, 'mv_c').ueMontagePath = 'Content/Anims/AM_C';
  },
  MONTAGE_PATH_DUPLICATE: (p) => {
    mv(p, 'mv_a').ueMontagePath = '/Game/Anims/AM_Shared';
    mv(p, 'mv_x').ueMontagePath = '/Game/Anims/AM_Shared';
  },
  ENEMY_PATTERN_INVALID: (p) => {
    p.enemies[0].patterns = [createEnemyPattern({ id: 'pat_bad', activeStart: 50, activeEnd: 40 })];
  },
};

const EXPECTED_SEVERITY: Record<IssueCode, string> = {
  FRAME_OUT_OF_RANGE: 'error',
  INVALID_TOTAL_FRAMES: 'error',
  NO_ACTIVE_WINDOW: 'error',
  HITBOX_INVALID_SIZE: 'error',
  BROKEN_COMBO_LINK: 'error',
  DUPLICATE_LINK: 'warning',
  STAMINA_ANOMALY: 'error',
  HITBOX_OUTSIDE_ACTIVE: 'warning',
  ROUTE_BROKEN: 'warning',
  LINK_CANCEL_OUT_OF_RANGE: 'warning',
  LINK_NO_CANCEL_WINDOW: 'info',
  DUPLICATE_ID: 'error',
  EMPTY_WEAPON: 'warning',
  NEGATIVE_VALUE: 'error',
  ROOT_MOTION_OUT_OF_RANGE: 'error',
  CUE_OUT_OF_RANGE: 'error',
  CUE_INVALID_VALUE: 'warning',
  MONTAGE_PATH_INVALID: 'warning',
  MONTAGE_PATH_DUPLICATE: 'warning',
  ENEMY_PATTERN_INVALID: 'error',
};

describe('validator: every issue code', () => {
  it('the clean fixture and every preset have zero errors', () => {
    expect(validateProject(clean())).toEqual([]);
    for (const preset of PROJECT_PRESETS) {
      const counts = countBySeverity(validateProject(preset.build()));
      expect({ preset: preset.id, errors: counts.error }).toEqual({ preset: preset.id, errors: 0 });
    }
  });

  it('the fixture table covers every IssueCode', () => {
    expect(Object.keys(CASES).sort()).toEqual(Object.keys(ISSUE_CODE_LABELS).sort());
  });

  for (const code of Object.keys(CASES) as IssueCode[]) {
    it(`${code} fires (${EXPECTED_SEVERITY[code]}) on its crafted fixture only`, () => {
      const p = clean();
      CASES[code](p);
      const issues = validateProject(p);
      const hit = issues.filter((i) => i.code === code);
      expect(hit.length).toBeGreaterThanOrEqual(1);
      expect(hit[0].severity).toBe(EXPECTED_SEVERITY[code]);
      expect(hit[0].message.length).toBeGreaterThan(5);
      expect(hit[0].weaponId).toMatch(/^wpn_/);
    });
  }

  it('v2 issues carry their navigation target (root motion / cue / move / enemy)', () => {
    const target = (code: IssueCode) => {
      const p = clean();
      CASES[code](p);
      return validateProject(p).find((i) => i.code === code)!;
    };
    expect(target('ROOT_MOTION_OUT_OF_RANGE')).toMatchObject({ moveId: 'mv_b', targetKind: 'rootMotion', targetId: 'rm_late' });
    expect(target('CUE_OUT_OF_RANGE')).toMatchObject({ moveId: 'mv_b', targetKind: 'cue', targetId: 'cue_late' });
    expect(target('CUE_INVALID_VALUE')).toMatchObject({ moveId: 'mv_c', targetKind: 'cue', targetId: 'cue_bad' });
    expect(target('MONTAGE_PATH_INVALID')).toMatchObject({ moveId: 'mv_c', targetKind: 'move' });
    expect(target('MONTAGE_PATH_DUPLICATE')).toMatchObject({ targetKind: 'move' });
    expect(target('ENEMY_PATTERN_INVALID')).toMatchObject({ enemyId: 'enm_1', targetKind: 'enemy', targetId: 'pat_bad', weaponId: 'wpn_1' });
    expect(target('ENEMY_PATTERN_INVALID').moveId).toBeUndefined();
  });

  it('every IssueCode has a non-empty label (used by ValidatorPanel)', () => {
    for (const code of Object.keys(CASES) as IssueCode[]) expect(issueCodeLabel(code).length).toBeGreaterThan(1);
  });

  it('window issues carry the move id and window id for navigation', () => {
    const p = clean();
    CASES.FRAME_OUT_OF_RANGE(p);
    const [issue] = validateProject(p);
    expect(issue).toMatchObject({ code: 'FRAME_OUT_OF_RANGE', moveId: 'mv_a', targetKind: 'window', targetId: mv(p, 'mv_a').windows[2].id });
    expect(issue.message).toContain('"A"');
  });

  it('a project with every problem at once is sorted error → warning → info with unique ids', () => {
    const p = clean();
    // codes that would mask each other on the same entity are applied to separate entities
    const solo: IssueCode[] = ['INVALID_TOTAL_FRAMES', 'NO_ACTIVE_WINDOW', 'EMPTY_WEAPON'];
    for (const code of Object.keys(CASES) as IssueCode[]) if (!solo.includes(code)) CASES[code](p);
    const c = mv(p, 'mv_c');
    c.windows = c.windows.filter((w) => w.type !== 'active');
    p.weapons.push(createWeapon({ id: 'wpn_empty', name: 'Empty', moves: [], comboRoutes: [] }));
    const issues = validateProject(p);
    const codes = new Set(issues.map((i) => i.code));
    expect([...codes].sort()).toEqual(Object.keys(CASES).filter((x) => x !== 'INVALID_TOTAL_FRAMES').sort());
    for (let i = 1; i < issues.length; i++) {
      expect(SEVERITY_ORDER[issues[i].severity]).toBeGreaterThanOrEqual(SEVERITY_ORDER[issues[i - 1].severity]);
    }
    expect(new Set(issues.map((i) => i.id)).size).toBe(issues.length);
    const counts = countBySeverity(issues);
    expect(counts.error + counts.warning + counts.info).toBe(issues.length);
    expect(counts.info).toBeGreaterThanOrEqual(1);
  });

  it('within a severity, issues follow weapon then move order', () => {
    const p = clean();
    mv(p, 'mv_x').windows[0].endFrame = 99; // weapon 2
    mv(p, 'mv_c').windows[0].endFrame = 99; // weapon 1, move 3
    mv(p, 'mv_a').windows[0].endFrame = 99; // weapon 1, move 1
    const order = validateProject(p).map((i) => i.moveId);
    expect(order).toEqual(['mv_a', 'mv_c', 'mv_x']);
  });

  it('a window inverted in a valid range and a non-integer frame are both reported', () => {
    const p = clean();
    mv(p, 'mv_a').windows.push(createWindow('iframe', 10, 5));
    mv(p, 'mv_b').windows.push(createWindow('iframe', 1.5, 3));
    const issues = validateProject(p).filter((i) => i.code === 'FRAME_OUT_OF_RANGE');
    expect(issues.map((i) => i.moveId)).toEqual(['mv_a', 'mv_b']);
  });
});
