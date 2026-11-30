import { beforeEach, describe, expect, it } from 'vitest';
import type { CombatProject, MoveData } from '../../types/combat';
import { PROJECT_SCHEMA_VERSION } from '../../types/combat';
import { createEnemy, createEnemyPattern, createFeedbackCue, createMove, createPlayerStats, createRootMotionSegment, createWeapon } from '../../lib/factories';
import { PROJECT_PRESETS, createDefaultProject } from '../../data/presets/defaultPresets';
import { resetCombatStore, useCombatStore } from '../../store/useCombatStore';
import { ISSUE_CODE_LABELS, V1_ISSUE_CODE_LABELS, V2_ISSUE_CODE_LABELS, enemyPatternProblem, issueCodeLabel, validateProject, type ValidationIssueCode } from './validator';
import { montagePathProblem } from './exportUE5Pipeline';
import { navigateToIssue } from './navigateToIssue';

function cleanProject(): CombatProject {
  const a = createMove({ id: 'mv_a', name: 'Alpha' });
  const b = createMove({ id: 'mv_b', name: 'Bravo' });
  a.nextCombos = [{ id: 'lnk_ab', targetMoveId: 'mv_b', input: 'light' }];
  const weapon = createWeapon({ id: 'wpn_t', name: 'Test', moves: [a, b], comboRoutes: [{ id: 'rt_ab', name: 'A-B', moveIds: ['mv_a', 'mv_b'] }] });
  const enemy = createEnemy({ id: 'enm_t', name: 'Grunt' });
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

const find = (p: CombatProject, code: ValidationIssueCode) => validateProject(p).filter((i) => i.code === code);

describe('validator: schema v2 rules', () => {
  it('valid v2 data produces no issues; every preset stays error-free', () => {
    const p = withMove((m) => {
      m.rootMotion = [createRootMotionSegment({ id: 'rm_1', startFrame: 0, endFrame: 11 })];
      m.feedbackCues = [createFeedbackCue({ id: 'cue_1', frame: 12, pitch: 1.1, durationFrames: 6 })];
      m.ueMontagePath = '/Game/Combat/Montages/AM_Alpha';
    });
    p.weapons[0].moves[1].ueMontagePath = '/MyPlugin/Anims/AM_Bravo.AM_Bravo';
    p.enemies[0].patterns = [createEnemyPattern({ id: 'pat_ok' })];
    expect(validateProject(p)).toEqual([]);
    expect(validateProject(createDefaultProject())).toEqual([]);
    for (const preset of PROJECT_PRESETS) expect(validateProject(preset.build()).filter((i) => i.severity === 'error')).toEqual([]);
  });

  it('IssueCode labels = the 14 v1 codes + the 6 v2 codes (merged in Phase 3-2)', () => {
    expect(Object.keys(V1_ISSUE_CODE_LABELS)).toHaveLength(14);
    expect(Object.keys(V2_ISSUE_CODE_LABELS)).toHaveLength(6);
    expect(Object.keys(V2_ISSUE_CODE_LABELS).every((k) => !(k in V1_ISSUE_CODE_LABELS))).toBe(true);
    expect(Object.keys(ISSUE_CODE_LABELS).sort()).toEqual([...Object.keys(V1_ISSUE_CODE_LABELS), ...Object.keys(V2_ISSUE_CODE_LABELS)].sort());
    expect(ISSUE_CODE_LABELS.CUE_OUT_OF_RANGE).toBe(V2_ISSUE_CODE_LABELS.CUE_OUT_OF_RANGE);
    expect(issueCodeLabel('CUE_OUT_OF_RANGE')).toBe(V2_ISSUE_CODE_LABELS.CUE_OUT_OF_RANGE);
    expect(issueCodeLabel('FRAME_OUT_OF_RANGE')).toBe(ISSUE_CODE_LABELS.FRAME_OUT_OF_RANGE);
  });

  it('ROOT_MOTION_OUT_OF_RANGE for segments past the end, inverted or non-finite', () => {
    const p = withMove((m) => {
      m.rootMotion = [
        createRootMotionSegment({ id: 'rm_late', startFrame: 30, endFrame: 45 }),
        createRootMotionSegment({ id: 'rm_inv', startFrame: 10, endFrame: 4 }),
        createRootMotionSegment({ id: 'rm_nan', startFrame: 0, endFrame: 5, forwardMeters: Number.NaN }),
      ];
    });
    const issues = find(p, 'ROOT_MOTION_OUT_OF_RANGE');
    expect(issues.map((i) => i.targetId).sort()).toEqual(['rm_inv', 'rm_late', 'rm_nan']);
    expect(issues.every((i) => i.severity === 'error' && i.targetKind === 'rootMotion' && i.moveId === 'mv_a')).toBe(true);
    expect(issues.find((i) => i.targetId === 'rm_late')!.message).toContain('45');
  });

  it('CUE_OUT_OF_RANGE (error) and CUE_INVALID_VALUE (warning)', () => {
    const p = withMove((m) => {
      m.feedbackCues = [
        createFeedbackCue({ id: 'cue_late', frame: 40 }),
        createFeedbackCue({ id: 'cue_neg', frame: -1 }),
        createFeedbackCue({ id: 'cue_frac', frame: 2.5 }),
        createFeedbackCue({ id: 'cue_bad', frame: 5, intensity: -0.2, pitch: 0 }),
      ];
    });
    const range = find(p, 'CUE_OUT_OF_RANGE');
    expect(range.map((i) => i.targetId).sort()).toEqual(['cue_frac', 'cue_late', 'cue_neg']);
    expect(range.every((i) => i.severity === 'error' && i.targetKind === 'cue')).toBe(true);
    const values = find(p, 'CUE_INVALID_VALUE');
    expect(values).toHaveLength(1);
    expect(values[0]).toMatchObject({ severity: 'warning', targetId: 'cue_bad' });
    expect(values[0].message).toContain('-0.2');
  });

  it('montage path format rule', () => {
    expect(montagePathProblem('/Game/Combat/Montages/AM_GS_Light1')).toBeNull();
    expect(montagePathProblem('/Game/Combat/AM_X.AM_X')).toBeNull();
    expect(montagePathProblem('/MyPlugin/AM_X')).toBeNull();
    expect(montagePathProblem('   ')).toBeNull();
    expect(montagePathProblem('Game/Combat/AM_X')).toContain('/Game/');
    expect(montagePathProblem('/Game/My Montage')).not.toBeNull();
    expect(montagePathProblem('/Game//AM_X')).not.toBeNull();
    expect(montagePathProblem('/AM_X')).not.toBeNull();
    expect(montagePathProblem('/Game/AM_X.AM_Y')).toContain('AM_Y');
    expect(montagePathProblem('C:\\Content\\AM_X.uasset')).not.toBeNull();

    const p = withMove((m) => (m.ueMontagePath = 'Content/AM_Alpha'));
    const issues = find(p, 'MONTAGE_PATH_INVALID');
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ severity: 'warning', moveId: 'mv_a', targetKind: 'move' });
    expect(find(withMove((m) => (m.ueMontagePath = '  ')), 'MONTAGE_PATH_INVALID')).toHaveLength(0);
  });

  it('MONTAGE_PATH_DUPLICATE when two moves resolve to the same montage', () => {
    const p = withMove((m, proj) => {
      m.ueMontagePath = '/Game/Anims/AM_Shared';
      proj.weapons[0].moves[1].ueMontagePath = '/game/anims/am_shared'; // UE paths are case-insensitive
    });
    expect(find(p, 'MONTAGE_PATH_DUPLICATE').map((i) => i.moveId).sort()).toEqual(['mv_a', 'mv_b']);
    // an explicit path equal to another move's default path
    const q = withMove((m) => (m.ueMontagePath = '/Game/Combat/Montages/AM_Test_Bravo'));
    const dup = find(q, 'MONTAGE_PATH_DUPLICATE');
    expect(dup).toHaveLength(1);
    expect(dup[0].moveId).toBe('mv_a');
    expect(dup[0].message).toContain('Bravo');
  });

  it('ENEMY_PATTERN_INVALID for every broken invariant', () => {
    const ok = createEnemyPattern();
    expect(enemyPatternProblem(ok)).toBeNull();
    expect(enemyPatternProblem({ ...ok, telegraphStart: 30 })).toContain('예고');
    expect(enemyPatternProblem({ ...ok, activeEnd: ok.activeStart - 1 })).not.toBeNull();
    expect(enemyPatternProblem({ ...ok, recoveryEnd: ok.totalFrames })).not.toBeNull();
    expect(enemyPatternProblem({ ...ok, telegraphStart: -1 })).not.toBeNull();
    expect(enemyPatternProblem({ ...ok, parryStart: 28, parryEnd: 20 })).toContain('패리');
    expect(enemyPatternProblem({ ...ok, parryEnd: ok.totalFrames + 3 })).toContain('패리');
    expect(enemyPatternProblem({ ...ok, totalFrames: 0 })).not.toBeNull();
    expect(enemyPatternProblem({ ...ok, activeStart: 24.5 })).not.toBeNull();
    expect(enemyPatternProblem({ ...ok, damage: -5 })).not.toBeNull();
    expect(enemyPatternProblem({ ...ok, phaseThresholdHpPct: 150 })).not.toBeNull();
    expect(enemyPatternProblem({ ...ok, phaseThresholdHpPct: 50 })).toBeNull();

    const p = cleanProject();
    p.enemies[0].patterns = [createEnemyPattern({ id: 'pat_ok' }), createEnemyPattern({ id: 'pat_bad', name: 'Slam', activeStart: 50, activeEnd: 40 })];
    const issues = find(p, 'ENEMY_PATTERN_INVALID');
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ severity: 'error', enemyId: 'enm_t', targetId: 'pat_bad', targetKind: 'enemy', weaponId: 'wpn_t' });
    expect(issues[0].message).toContain('Slam');
    expect(issues[0].moveId).toBeUndefined();
  });

  it('DUPLICATE_ID also covers root motion, cues and enemy patterns', () => {
    const p = withMove((m, proj) => {
      m.feedbackCues = [createFeedbackCue({ id: 'dup_x', frame: 3 })];
      proj.weapons[0].moves[1].rootMotion = [createRootMotionSegment({ id: 'dup_x' })];
      proj.enemies[0].patterns = [createEnemyPattern({ id: 'dup_x' })];
    });
    const dups = find(p, 'DUPLICATE_ID');
    expect(dups).toHaveLength(2);
    expect(dups.some((i) => i.targetKind === 'enemy' && i.enemyId === 'enm_t')).toBe(true);
    expect(new Set(validateProject(p).map((i) => i.id)).size).toBe(validateProject(p).length);
  });
});

describe('navigateToIssue: v2 targets', () => {
  beforeEach(() => resetCombatStore());

  it('cue and root motion issues select the move and the item in the studio', () => {
    const project = createDefaultProject();
    const move = project.weapons[1].moves[1];
    move.feedbackCues = [createFeedbackCue({ id: 'cue_far', frame: 999 })];
    move.rootMotion = [createRootMotionSegment({ id: 'rm_far', startFrame: 5, endFrame: 999 })];
    resetCombatStore(project);
    useCombatStore.getState().setActiveTab('export');
    const issues = validateProject(useCombatStore.getState().project);

    navigateToIssue(issues.find((i) => i.code === 'CUE_OUT_OF_RANGE')!);
    let st = useCombatStore.getState();
    expect(st.project.activeMoveId).toBe(move.id);
    expect(st.selectedCueId).toBe('cue_far');
    expect(st.activeTab).toBe('studio');

    st.setActiveTab('export');
    navigateToIssue(issues.find((i) => i.code === 'ROOT_MOTION_OUT_OF_RANGE')!);
    st = useCombatStore.getState();
    expect(st.selectedRootMotionId).toBe('rm_far');
    expect(st.activeTab).toBe('studio');
  });

  it('enemy pattern issues select the enemy and open the Duel Arena', () => {
    const project = createDefaultProject();
    const enemy = project.enemies[1];
    enemy.patterns = [createEnemyPattern({ id: 'pat_broken', telegraphStart: 40, activeStart: 10 })];
    resetCombatStore(project);
    const issue = validateProject(useCombatStore.getState().project).find((i) => i.code === 'ENEMY_PATTERN_INVALID')!;
    expect(issue.enemyId).toBe(enemy.id);
    navigateToIssue(issue);
    const st = useCombatStore.getState();
    expect(st.project.activeEnemyId).toBe(enemy.id);
    expect(st.activeTab).toBe('duel');
  });
});
