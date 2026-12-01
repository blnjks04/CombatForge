import { beforeEach, describe, expect, it } from 'vitest';
import { resetCombatStore, useCombatStore } from '../../store/useCombatStore';
import { resetLabStore, useLabStore } from '../../store/useLabStore';
import { createAnimSpeedSegment, createHurtboxWindow } from '../../lib/factories';
import { navigateToIssue } from './navigateToIssue';
import { ALL_ISSUE_CODE_LABELS, V3_ISSUE_CODE_LABELS, issueCategory, validateProject, type ValidationIssue } from './index';

const st = () => useCombatStore.getState();
const issue = (p: Partial<ValidationIssue>): ValidationIssue => ({ id: 'x', severity: 'error', code: 'FEEL_RANGE_OUT_OF_MOVE', message: '', weaponId: '', ...p });

describe('navigateToIssue (v3 targets)', () => {
  beforeEach(() => {
    resetCombatStore();
    resetLabStore();
  });

  const otherMove = () => {
    const w = st().project.weapons[1];
    return { weaponId: w.id, move: w.moves[0] };
  };

  it('animSpeed / hurtboxWindow: selects the move and the segment / window in the Studio', () => {
    const { weaponId, move } = otherMove();
    st().mutateMove(move.id, 'seed', (m) => {
      m.animSpeed = [createAnimSpeedSegment({ id: 'as_x', startFrame: 0, endFrame: 3 })];
      m.hurtboxWindows = [createHurtboxWindow({ id: 'hbw_x', startFrame: 0, endFrame: 3 })];
    });
    st().setActiveTab('export');
    navigateToIssue(issue({ weaponId, moveId: move.id, targetKind: 'animSpeed', targetId: 'as_x' }));
    expect(st().project.activeMoveId).toBe(move.id);
    expect(st().selectedAnimSpeedId).toBe('as_x');
    expect(st().activeTab).toBe('studio');
    navigateToIssue(issue({ weaponId, moveId: move.id, targetKind: 'hurtboxWindow', targetId: 'hbw_x' }));
    expect(st().selectedHurtboxWindowId).toBe('hbw_x');
  });

  it('cue / window / hitbox targets keep working', () => {
    const { weaponId, move } = otherMove();
    const winId = move.windows[0].id;
    navigateToIssue(issue({ weaponId, moveId: move.id, targetKind: 'window', targetId: winId }));
    expect(st().project.activeMoveId).toBe(move.id);
    expect(st().selectedWindowId).toBe(winId);
    const cueId = st().addFeedbackCue(move.id, { frame: 2 })!;
    st().selectCue(null);
    navigateToIssue(issue({ weaponId, moveId: move.id, targetKind: 'cue', targetId: cueId }));
    expect(st().selectedCueId).toBe(cueId);
  });

  it('enemy hurtbox: selects the enemy (Studio dummy) + hurtbox, shows hurtboxes, no weapon change', () => {
    const enemy = st().project.enemies[2];
    const hb = st().addEnemyHurtbox(enemy.id)!;
    st().selectHurtbox(null);
    const weaponBefore = st().project.activeWeaponId;
    const moveBefore = st().project.activeMoveId;
    st().setActiveTab('export');
    navigateToIssue(issue({ weaponId: st().project.weapons[0].id, enemyId: enemy.id, targetKind: 'hurtbox', targetId: hb, code: 'HURTBOX_INVALID' }));
    expect(st().project.activeEnemyId).toBe(enemy.id);
    expect(st().selectedHurtboxId).toBe(hb);
    expect(useLabStore.getState().showHurtboxes).toBe(true);
    expect(st().activeTab).toBe('studio');
    expect(st().project.activeWeaponId).toBe(weaponBefore);
    expect(st().project.activeMoveId).toBe(moveBefore);
  });

  it('player hurtbox: selected without an enemy change', () => {
    const enemyBefore = st().project.activeEnemyId;
    const hb = st().addPlayerHurtbox();
    st().selectHurtbox(null);
    navigateToIssue(issue({ targetKind: 'hurtbox', targetId: hb, code: 'HURTBOX_INVALID' }));
    expect(st().selectedHurtboxId).toBe(hb);
    expect(st().project.activeEnemyId).toBe(enemyBefore);
  });

  it('player guard → Duel Arena; feel options → Lab drawer "feel" section; enemy pattern → Duel with the enemy', () => {
    navigateToIssue(issue({ targetKind: 'player', code: 'GUARD_OUT_OF_RANGE' }));
    expect(st().activeTab).toBe('duel');
    st().setActiveTab('export');
    navigateToIssue(issue({ targetKind: 'feel', code: 'FEEL_VALUE_OUT_OF_RANGE' }));
    expect(useLabStore.getState().labOpen).toBe(true);
    expect(useLabStore.getState().labSection).toBe('feel');
    expect(st().activeTab).toBe('export');
    const enemy = st().project.enemies[1];
    navigateToIssue(issue({ targetKind: 'enemy', enemyId: enemy.id, targetId: enemy.patterns?.[0]?.id, code: 'PATTERN_TRACKS_DURING_HIT' }));
    expect(st().project.activeEnemyId).toBe(enemy.id);
    expect(st().activeTab).toBe('duel');
  });

  it('every issue the validator emits for v3 data navigates without throwing', () => {
    const { move } = otherMove();
    st().mutateMove(move.id, 'seed', (m) => {
      m.animSpeed = [createAnimSpeedSegment({ id: 'as_bad', startFrame: 5, endFrame: 999 })];
      m.hurtboxWindows = [createHurtboxWindow({ id: 'hbw_bad', startFrame: -2, endFrame: 3 })];
    });
    const issues = validateProject(st().project);
    const v3 = issues.filter((i) => i.code in V3_ISSUE_CODE_LABELS);
    expect(v3.length).toBeGreaterThan(0);
    for (const i of issues) expect(() => navigateToIssue(i)).not.toThrow();
    const as = v3.find((i) => i.targetKind === 'animSpeed')!;
    navigateToIssue(as);
    expect(st().selectedAnimSpeedId).toBe('as_bad');
  });
});

describe('exporters index re-exports', () => {
  it('exposes the v3 labels and the category helper', () => {
    expect(ALL_ISSUE_CODE_LABELS.HIT_CONFIRM_TIGHT).toBe(V3_ISSUE_CODE_LABELS.HIT_CONFIRM_TIGHT);
    expect(issueCategory('HIT_CONFIRM_TIGHT')).toBe('combo');
  });
});
