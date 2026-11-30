import { beforeEach, describe, expect, it } from 'vitest';
import { resetCombatStore, selectActiveMove, useCombatStore } from './useCombatStore';
import { computeRouteStats, getLinkStartFrame } from '../lib/combatMath';
import { createComboLink, createEnemy, createMove, createPlayerStats, createRoute, createWeapon } from '../lib/factories';
import { PROJECT_SCHEMA_VERSION, type CombatProject } from '../types/combat';

/** Self-contained fixture: 1 weapon, 2 linked moves, 1 route (independent of preset content). */
function fixture(): CombatProject {
  const a = createMove({ id: 'mv_a', name: 'A' });
  const b = createMove({ id: 'mv_b', name: 'B', baseDamage: 45 });
  a.nextCombos = [createComboLink(b.id, 'light')];
  const weapon = createWeapon({ id: 'wpn_t', moves: [a, b], comboRoutes: [createRoute('A-B', [a.id, b.id])] });
  const enemy = createEnemy({ id: 'enm_t' });
  return {
    version: PROJECT_SCHEMA_VERSION,
    name: 'Fixture',
    weapons: [weapon],
    enemies: [enemy],
    player: createPlayerStats(),
    activeWeaponId: weapon.id,
    activeMoveId: a.id,
    activeEnemyId: enemy.id,
  };
}

const st = () => useCombatStore.getState();

describe('store smoke (phase 0)', () => {
  beforeEach(() => resetCombatStore(fixture()));

  it('undo / redo a move edit', () => {
    const move = selectActiveMove(st())!;
    st().updateMove(move.id, { baseDamage: 999 });
    expect(selectActiveMove(st())!.baseDamage).toBe(999);
    st().undo();
    expect(selectActiveMove(st())!.baseDamage).toBe(move.baseDamage);
    st().redo();
    expect(selectActiveMove(st())!.baseDamage).toBe(999);
  });

  it('batch collapses many edits into one undo step', () => {
    const move = selectActiveMove(st())!;
    const win = move.windows[0];
    st().beginBatch('drag');
    for (let i = 1; i <= 5; i++) st().updateWindow(move.id, win.id, { endFrame: win.endFrame + i });
    st().endBatch();
    expect(st().past.length).toBe(1);
    st().undo();
    expect(selectActiveMove(st())!.windows[0].endFrame).toBe(win.endFrame);
  });

  it('coalesceKey merges slider edits', () => {
    const move = selectActiveMove(st())!;
    for (let i = 0; i < 4; i++) st().updateMove(move.id, { staminaCost: 10 + i }, { coalesceKey: 'k' });
    expect(st().past.length).toBe(1);
  });

  it('selection changes are not undo steps and frame clamps', () => {
    const weapon = st().project.weapons[0];
    st().selectMove(weapon.moves[1].id);
    expect(st().past.length).toBe(0);
    st().setCurrentFrame(10_000);
    expect(st().currentFrame).toBe(weapon.moves[1].totalFrames - 1);
  });

  it('removing a move cleans links and routes, undo restores', () => {
    const weapon = st().project.weapons[0];
    const target = weapon.moves[1];
    st().removeMove(target.id);
    const w = st().project.weapons[0];
    expect(w.moves.some((m) => m.nextCombos.some((l) => l.targetMoveId === target.id))).toBe(false);
    expect(w.comboRoutes[0].moveIds).not.toContain(target.id);
    st().undo();
    expect(st().project.weapons[0].moves).toHaveLength(2);
  });

  it('route stats cut at link start frame', () => {
    const weapon = st().project.weapons[0];
    const [a, b] = weapon.moves;
    const stats = computeRouteStats(weapon, [a.id, b.id]);
    expect(stats.valid).toBe(true);
    expect(stats.totalFrames).toBe(getLinkStartFrame(a, a.nextCombos[0]) + b.totalFrames);
  });

  it('json round-trip', () => {
    const json = st().exportProjectJSON();
    const res = st().importProjectJSON(json);
    expect(res.ok).toBe(true);
    expect(st().project.weapons[0].moves).toHaveLength(2);
  });
});
