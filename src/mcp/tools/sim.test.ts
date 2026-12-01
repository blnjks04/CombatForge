/** sim_run parity: the Balance Sim tab's numbers (BalanceSimTab useSimResults) with the tab's defaults. */
import { describe, expect, it } from 'vitest';
import { simulateCombat, computeMoveEfficiency, getDefaultRoute } from '../../features/simulator/simEngine';
import { analyzeRouteFeel, hitstopCost } from '../../features/simulator/simFeel';
import { run, runError, sessionFor } from '../testUtil';

const r2 = (v: number | null) => (v === null ? null : Math.round(v * 100) / 100);

describe.each(['soulslike_sample', 'feel_showcase'] as const)('sim_run parity on %s', (preset) => {
  it('every weapon, default route, tab defaults', async () => {
    const s = sessionFor(preset);
    const p = s.project;
    const enemy = p.enemies.find((e) => e.id === p.activeEnemyId) ?? p.enemies[0];
    const feel = p.feelOptions ?? null;
    for (const weapon of p.weapons) {
      const routeMoveIds = weapon.comboRoutes[0]?.moveIds ?? getDefaultRoute(weapon);
      const base = { weapon, routeMoveIds, enemy, player: p.player, durationSec: 30, staminaRegenMode: 'after_action' as const, guardShare: 0, chargeLevel: 0 as const };
      const legacy = simulateCombat(base);
      const real = simulateCombat({ ...base, countHitstop: true, feel, sampleHz: 0 });
      const rf = analyzeRouteFeel(weapon, routeMoveIds, { enemy, player: p.player }, { feel, chargeLevel: 0 });

      const r = await run(s, 'sim_run', { weaponId: weapon.id, includeEfficiency: true });
      expect(r.route.moveIds).toEqual(routeMoveIds);
      expect(r.legacy.dps).toBe(r2(legacy.dps));
      expect(r.legacy.ttkSec).toBe(r2(legacy.ttkSec));
      expect(r.legacy.totalDamage).toBe(r2(legacy.totalDamage));
      expect(r.legacy.staminaDepletedAtSec).toBe(r2(legacy.staminaDepletedAtSec));
      expect(r.real.dps).toBe(r2(real.dps));
      expect(r.real.hitstopSec).toBe(r2(real.hitstopSec));
      expect(r.hitstopCost).toBe(r2(hitstopCost(legacy, real) * 100));
      expect(r.dodgeSafety.rating).toBe(legacy.dodgeSafety.rating);
      expect(r.routeFeel.trueCombos).toBe(rf.trueCombos);
      expect(r.routeFeel.gaps).toBe(rf.gaps);
      const eff = computeMoveEfficiency(weapon, enemy, p.player, { feel, humanReactionFrames: 13 });
      expect(r.efficiency.map((e: { moveId: string; dps: number }) => [e.moveId, e.dps])).toEqual(eff.map((e) => [e.moveId, r2(e.dps)]));
    }
  });
});

describe('sim_run options', () => {
  it('countHitstop=false drops the real run; ad-hoc route and guard share pass through', async () => {
    const s = sessionFor('feel_showcase');
    const w = s.project.weapons[0];
    const r = await run(s, 'sim_run', { countHitstop: false, moveIds: [w.moves[0].id], guardShare: 0.5, durationSec: 10 });
    expect(r.real).toBeNull();
    expect(r.hitstopCost).toBeNull();
    expect(r.route.moveIds).toEqual([w.moves[0].id]);
    expect(r.legacy.guardedHits).toBeGreaterThan(0);
  });

  it('unknown weapon → not_found', async () => {
    expect((await runError(sessionFor('blank_project'), 'sim_run', { weaponId: 'x' })).code).toBe('not_found');
  });
});
