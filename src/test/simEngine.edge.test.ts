import { describe, expect, it } from 'vitest';
import type { EnemyProfile, FrameWindow, MoveData, PlayerStats, WeaponArchetype } from '../types/combat';
import { createComboLink, createEnemy, createHitbox, createMove, createPlayerStats, createWeapon, createWindow } from '../lib/factories';
import { computeHitDamage, computeRouteStats } from '../lib/combatMath';
import { createDefaultProject } from '../data/presets/defaultPresets';
import { compareWeapons, computeScalingCurves, getPrimaryRoute, planRoute, rangeValues, simulateCombat } from '../features/simulator/simEngine';

/** 60-frame move, single hit at frame 10, no cancel windows, free stamina. */
function move60(extraWindows: FrameWindow[] = [], o: Partial<MoveData> = {}): MoveData {
  return createMove({
    totalFrames: 60,
    baseDamage: 100,
    staminaCost: 0,
    poiseDamage: 0,
    windows: [createWindow('startup', 0, 9), createWindow('active', 10, 15), createWindow('recovery', 16, 59), ...extraWindows],
    hitboxes: [createHitbox({ startFrame: 10, endFrame: 13 })],
    nextCombos: [],
    ...o,
  });
}
const weaponOf = (moves: MoveData[]): WeaponArchetype => createWeapon({ moves, comboRoutes: [] });
const enemyOf = (p: Partial<EnemyProfile> = {}): EnemyProfile =>
  createEnemy({ maxHp: 1e7, maxPoise: 0, poiseRegenPerSec: 0, defense: 0, attackCadenceSec: 0, attackDamage: 50, ...p });
const player = (p: Partial<PlayerStats> = {}) => createPlayerStats({ attackPower: 100, maxStamina: 100, ...p });

describe('simEngine: damage scaling', () => {
  it('zero vs high defense scales total damage by exactly the computeHitDamage ratio', () => {
    const m = move60();
    const w = weaponOf([m]);
    const lo = enemyOf({ defense: 0 });
    const hi = enemyOf({ defense: 150 });
    const a = simulateCombat({ weapon: w, routeMoveIds: [m.id], enemy: lo, player: player(), durationSec: 10 });
    const b = simulateCombat({ weapon: w, routeMoveIds: [m.id], enemy: hi, player: player(), durationSec: 10 });
    const ratio = computeHitDamage(m, m.hitboxes[0], { enemy: hi }) / computeHitDamage(m, m.hitboxes[0], { enemy: lo });
    expect(ratio).toBeCloseTo(100 / 250, 12);
    expect(a.totalHits).toBe(b.totalHits);
    expect(b.totalDamage / a.totalDamage).toBeCloseTo(ratio, 10);
    expect(a.totalDamage).toBeCloseTo(10 * 100, 9); // 10 cycles of 1 s, 100 damage each
  });

  it('attack-power scaling is monotonic non-decreasing for every preset weapon', () => {
    const p = createDefaultProject();
    const enemy = p.enemies.find((e) => e.id === 'enm_shield_knight')!;
    for (const w of p.weapons) {
      const curves = computeScalingCurves(w, getPrimaryRoute(w).moveIds, enemy, p.player, { durationSec: 20 });
      expect(curves.attackPower.map((x) => x.attackPower)).toEqual(rangeValues({ min: 50, max: 200, step: 10 }));
      for (let i = 1; i < curves.attackPower.length; i++) {
        expect(curves.attackPower[i].sustainedDps).toBeGreaterThanOrEqual(curves.attackPower[i - 1].sustainedDps - 1e-9);
      }
      // without stamina-driven changes damage is linear in attack power: 200% doubles 100%
      const at = (ap: number) => curves.attackPower.find((x) => x.attackPower === ap)!.sustainedDps;
      expect(at(200) / at(100)).toBeCloseTo(2, 9);
    }
  });

  it('compareWeapons returns one row per sample weapon using its first route', () => {
    const p = createDefaultProject();
    const rows = compareWeapons(p, p.enemies[0], p.player, { durationSec: 20 });
    expect(rows.map((r) => r.id)).toEqual(['wpn_greatsword', 'wpn_katana', 'wpn_twin_daggers']);
    expect(rows.map((r) => r.routeName)).toEqual(['Light 1-2-3', 'Light 1-2-3-4', 'Flurry 1-2-3-4']);
    for (const r of rows) {
      expect(r.dps).toBeGreaterThan(0);
      expect(r.totalDamage).toBeGreaterThan(0);
      expect(r.ttkSec).not.toBeNull(); // the grunt (420 HP) dies within 20 s against every weapon
      expect(r.dodgeSafetyScore).toBeGreaterThanOrEqual(0);
      expect(r.dodgeSafetyScore).toBeLessThanOrEqual(1);
    }
    const override = compareWeapons(p, p.enemies[0], p.player, { routeOverrides: { wpn_katana: ['mv_kt_parry', 'mv_kt_riposte'] } });
    expect(override[1].routeName).toBe('Parry → Riposte');
    expect(override[1].moveIds).toEqual(['mv_kt_parry', 'mv_kt_riposte']);
  });
});

describe('simEngine: enemy cadence & safety classification', () => {
  // cadence 0.5 s over 3 s -> attacks at frames 30, 60, 90, 120, 150 = 5 attacks
  const run = (m: MoveData) =>
    simulateCombat({ weapon: weaponOf([m]), routeMoveIds: [m.id], enemy: enemyOf({ attackCadenceSec: 0.5, attackDamage: 40 }), player: player(), durationSec: 3 });

  it('fully committed frames make every enemy attack unsafe', () => {
    const r = run(move60());
    expect(r.dodgeSafety).toMatchObject({ attacks: 5, unsafe: 5, evaded: 0, dodgeable: 0, armored: 0, damageTaken: 200, score: 0, rating: 'dangerous' });
    expect(r.dodgeSafety.longestCommitFrames).toBe(60);
    expect(r.dodgeSafety.staticSafeFraction).toBe(0);
  });

  it('iframe coverage evades every attack (and beats dodge_cancel / hyper armor)', () => {
    const r = run(move60([createWindow('iframe', 0, 59), createWindow('dodge_cancel', 0, 59), createWindow('hyper_armor', 0, 59)]));
    expect(r.dodgeSafety).toMatchObject({ attacks: 5, evaded: 5, unsafe: 0, damageTaken: 0, score: 1, rating: 'safe' });
    expect(r.events.filter((e) => e.type === 'enemy_attack').every((e) => e.outcome === 'evaded')).toBe(true);
  });

  it('a partial dodge window splits attacks by local frame', () => {
    // attacks land on local frames 30 and 0 alternately: 30,0,30,0,30 -> dodge window 25-35 catches the three 30s
    const r = run(move60([createWindow('dodge_cancel', 25, 35), createWindow('hyper_armor', 0, 5)]));
    expect(r.dodgeSafety).toMatchObject({ attacks: 5, dodgeable: 3, armored: 2, unsafe: 0, damageTaken: 80 });
    expect(r.dodgeSafety.score).toBeCloseTo(0.6, 12);
    expect(r.dodgeSafety.rating).toBe('risky');
  });

  it('no cadence means no attacks; the static safe fraction is used as the score', () => {
    const m = move60([createWindow('dodge_cancel', 30, 59)]);
    const r = simulateCombat({ weapon: weaponOf([m]), routeMoveIds: [m.id], enemy: enemyOf(), player: player(), durationSec: 3 });
    expect(r.dodgeSafety.attacks).toBe(0);
    expect(r.dodgeSafety.score).toBeCloseTo(0.5, 12);
    expect(r.dodgeSafety.longestCommitFrames).toBe(30);
  });
});

describe('simEngine: duration & routes', () => {
  const m = move60();
  const w = weaponOf([m]);

  it('duration scales totals linearly and a zero / negative duration yields an empty timeline', () => {
    const r10 = simulateCombat({ weapon: w, routeMoveIds: [m.id], enemy: enemyOf(), player: player(), durationSec: 10 });
    const r20 = simulateCombat({ weapon: w, routeMoveIds: [m.id], enemy: enemyOf(), player: player(), durationSec: 20 });
    expect(r10.totalHits).toBe(10);
    expect(r20.totalHits).toBe(20);
    expect(r20.sustainedDps).toBeCloseTo(r10.sustainedDps, 9);
    expect(r10.samples[r10.samples.length - 1].t).toBe(10);
    for (const d of [0, -5]) {
      const r = simulateCombat({ weapon: w, routeMoveIds: [m.id], enemy: enemyOf(), player: player(), durationSec: d });
      expect(r).toMatchObject({ durationSec: 0, totalDamage: 0, totalHits: 0, dps: 0, sustainedDps: 0, movesExecuted: 0, ttkSec: null });
      expect(r.samples).toHaveLength(1);
    }
  });

  it('defaults to a 30 s duration', () => {
    const r = simulateCombat({ weapon: w, routeMoveIds: [m.id], enemy: enemyOf(), player: player() });
    expect(r.durationSec).toBe(30);
    expect(r.totalHits).toBe(30);
  });

  it('a broken route plays full moves, reports brokenAt and matches computeRouteStats per cycle', () => {
    const a = move60();
    const b = move60([], { totalFrames: 30, windows: [createWindow('active', 10, 15)] });
    const c = move60();
    b.nextCombos = [createComboLink(c.id, 'light', 12)];
    const weapon = weaponOf([a, b, c]);
    const ids = [a.id, b.id, c.id];
    const stats = computeRouteStats(weapon, ids);
    expect(stats).toMatchObject({ valid: false, brokenAt: 0, totalFrames: 60 + 12 + 60 });
    const plan = planRoute(weapon, ids, { enemy: enemyOf(), player: player() });
    expect(plan.brokenAt).toBe(0);
    expect(plan.steps.map((s) => s.framesUsed)).toEqual([60, 12, 60]);
    const r = simulateCombat({ weapon, routeMoveIds: ids, enemy: enemyOf(), player: player(), durationSec: 132 / 60 });
    expect(r.brokenAt).toBe(0);
    expect(r.cycleSec).toBeCloseTo(132 / 60, 12);
    expect(r.totalHits).toBe(stats.totalHits);
    expect(r.totalDamage).toBeCloseTo(stats.totalDamage, 9);
  });

  it('unknown ids inside a route are skipped by both planRoute and computeRouteStats', () => {
    const plan = planRoute(w, ['ghost', m.id, 'ghost2'], { enemy: enemyOf(), player: player() });
    expect(plan.steps.map((s) => s.move.id)).toEqual([m.id]);
    expect(computeRouteStats(w, ['ghost', m.id]).missingMoveIds).toEqual(['ghost']);
    const r = simulateCombat({ weapon: w, routeMoveIds: ['ghost', m.id], enemy: enemyOf(), player: player(), durationSec: 2 });
    expect(r.empty).toBe(false);
    expect(r.totalHits).toBe(2);
  });
});
