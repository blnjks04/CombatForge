import { describe, expect, it } from 'vitest';
import type { EnemyProfile, FrameWindow, HitboxVolume, MoveData, PlayerStats, WeaponArchetype } from '../../types/combat';
import {
  createComboLink,
  createEmptyProject,
  createEnemy,
  createHitbox,
  createMove,
  createPlayerStats,
  createRoute,
  createWeapon,
  createWindow,
} from '../../lib/factories';
import { computeHitDamage, computeRouteStats } from '../../lib/combatMath';
import {
  compareWeapons,
  computeMoveEfficiency,
  computeScalingCurves,
  getDefaultRoute,
  rateSafety,
  simulateCombat,
  type SimInput,
} from './simEngine';

// ---------------------------------------------------------------- fixtures

interface SimpleMoveOpts {
  totalFrames?: number;
  hitFrames?: number[];
  baseDamage?: number;
  staminaCost?: number;
  poiseDamage?: number;
  windows?: FrameWindow[];
  hitboxes?: HitboxVolume[];
}

/** A move with only startup/active/recovery windows (no cancel, no defensive windows). */
function simpleMove(o: SimpleMoveOpts = {}): MoveData {
  const totalFrames = o.totalFrames ?? 60;
  const hitFrames = o.hitFrames ?? [10];
  return createMove({
    totalFrames,
    baseDamage: o.baseDamage ?? 100,
    staminaCost: o.staminaCost ?? 0,
    poiseDamage: o.poiseDamage ?? 0,
    windows: o.windows ?? [
      createWindow('startup', 0, hitFrames[0] - 1),
      createWindow('active', hitFrames[0], hitFrames[0] + 5),
      createWindow('recovery', hitFrames[0] + 6, totalFrames - 1),
    ],
    hitboxes: o.hitboxes ?? hitFrames.map((f) => createHitbox({ startFrame: f, endFrame: f + 3 })),
    nextCombos: [],
  });
}

function weaponOf(moves: MoveData[], extra: Partial<WeaponArchetype> = {}): WeaponArchetype {
  return createWeapon({ moves, comboRoutes: [], ...extra });
}

const tankEnemy = (p: Partial<EnemyProfile> = {}): EnemyProfile =>
  createEnemy({ maxHp: 1_000_000, maxPoise: 0, poiseRegenPerSec: 0, defense: 0, attackCadenceSec: 0, attackDamage: 50, ...p });

const freePlayer = (p: Partial<PlayerStats> = {}): PlayerStats =>
  createPlayerStats({ attackPower: 100, maxStamina: 100, staminaRegenPerSec: 40, staminaRegenDelaySec: 0.5, ...p });

function sim(weapon: WeaponArchetype, route: string[], enemy: EnemyProfile, player: PlayerStats, extra: Partial<SimInput> = {}) {
  return simulateCombat({ weapon, routeMoveIds: route, enemy, player, ...extra });
}

// ---------------------------------------------------------------- tests

describe('simulateCombat: damage & kill', () => {
  it('total damage equals the sum of computeHitDamage over all landed hits', () => {
    const move = simpleMove({
      hitboxes: [
        createHitbox({ startFrame: 10, endFrame: 12, damageMultiplier: 1 }),
        createHitbox({ startFrame: 20, endFrame: 22, damageMultiplier: 0.5 }),
      ],
    });
    const weapon = weaponOf([move]);
    const enemy = tankEnemy({ defense: 25 });
    const player = freePlayer({ attackPower: 130 });
    const r = sim(weapon, [move.id], enemy, player, { durationSec: 10 });
    const perExec = move.hitboxes.reduce((s, hb) => s + computeHitDamage(move, hb, { enemy, player }), 0);
    // 600 frames / 60-frame move = 10 executions, both hits land each time
    expect(r.movesExecuted).toBe(10);
    expect(r.totalHits).toBe(20);
    expect(r.totalDamage).toBeCloseTo(perExec * 10, 6);
    expect(r.sustainedDps).toBeCloseTo((perExec * 10) / 10, 6);
    const hitEvents = r.events.filter((e) => e.type === 'hit');
    expect(hitEvents).toHaveLength(20);
    expect(hitEvents.reduce((s, e) => s + (e.value ?? 0), 0)).toBeCloseTo(perExec * 10, 2);
  });

  it('TTK matches the frame of the killing hit in a single-hit loop', () => {
    const move = simpleMove({ baseDamage: 100, hitFrames: [10] });
    const weapon = weaponOf([move]);
    const enemy = tankEnemy({ maxHp: 1000, defense: 0 });
    const r = sim(weapon, [move.id], enemy, freePlayer());
    // 10 hits of 100: hits at frames 10, 70, ..., 550
    expect(r.ttkSec).toBeCloseTo(550 / 60, 6);
    expect(r.dps).toBeCloseTo(1000 / (550 / 60), 6);
    expect(r.events.filter((e) => e.type === 'kill')).toHaveLength(1);
    // sim keeps running to the full duration against a "dummy"
    expect(r.totalDamage).toBeCloseTo(30 * 100, 6);
    expect(r.enemyHpAtEnd).toBe(0);
    const last = r.samples[r.samples.length - 1];
    expect(last.t).toBe(30);
    expect(last.enemyHp).toBe(0);
    expect(last.cumulativeDamage).toBeCloseTo(3000, 6);
  });

  it('ttk is null and dps uses the whole duration when the enemy survives', () => {
    const move = simpleMove({ baseDamage: 10 });
    const weapon = weaponOf([move]);
    const r = sim(weapon, [move.id], tankEnemy({ maxHp: 99999 }), freePlayer(), { durationSec: 20 });
    expect(r.ttkSec).toBeNull();
    expect(r.dps).toBeCloseTo(r.totalDamage / 20, 6);
    expect(r.dps).toBeCloseTo(10, 6);
  });

  it('agrees with computeRouteStats per cycle when stamina is not a factor', () => {
    const a = simpleMove({ baseDamage: 40, windows: [createWindow('attack_cancel', 30, 59)] });
    const b = simpleMove({ baseDamage: 70, hitFrames: [15], totalFrames: 90 });
    a.nextCombos = [createComboLink(b.id, 'light')];
    const weapon = weaponOf([a, b]);
    const enemy = tankEnemy({ defense: 10 });
    const player = freePlayer();
    const stats = computeRouteStats(weapon, [a.id, b.id], { enemy, player });
    expect(stats.totalFrames).toBe(120); // 30 + 90
    const r = sim(weapon, [a.id, b.id], enemy, player, { durationSec: 30 }); // 1800 frames = 15 cycles
    expect(r.cycleSec).toBeCloseTo(2, 6);
    expect(r.totalDamage).toBeCloseTo(stats.totalDamage * 15, 6);
    expect(r.sustainedDps).toBeCloseTo(stats.dps, 6);
  });
});

describe('simulateCombat: stamina', () => {
  it('depletes stamina with a high cost and idles while recovering', () => {
    const move = simpleMove({ staminaCost: 50 });
    const weapon = weaponOf([move]);
    const player = freePlayer({ maxStamina: 100, staminaRegenPerSec: 10, staminaRegenDelaySec: 0.6 });
    const r = sim(weapon, [move.id], tankEnemy(), player);
    expect(r.staminaDepletedAtSec).not.toBeNull();
    expect(r.staminaDepletedAtSec!).toBeLessThan(5);
    expect(r.events.filter((e) => e.type === 'stamina_out')).toHaveLength(1);
    expect(r.idleFrames).toBeGreaterThan(0);
    expect(r.movesExecuted).toBeLessThan(30);
    expect(r.samples.some((s) => s.stamina === 0)).toBe(true);
    expect(r.samples.every((s) => s.stamina >= 0 && s.stamina <= 100)).toBe(true);
  });

  it('never depletes with a tiny cost', () => {
    const move = simpleMove({ staminaCost: 1 });
    const weapon = weaponOf([move]);
    const r = sim(weapon, [move.id], tankEnemy(), freePlayer({ staminaRegenPerSec: 40 }));
    expect(r.staminaDepletedAtSec).toBeNull();
    expect(r.idleFrames).toBe(0);
    expect(r.movesExecuted).toBe(30);
  });

  it('a move may start with any stamina > 0 (last swing allowed, clamps at 0)', () => {
    const move = simpleMove({ staminaCost: 80 });
    const weapon = weaponOf([move]);
    const player = freePlayer({ maxStamina: 100, staminaRegenPerSec: 0, staminaRegenDelaySec: 0 });
    const r = sim(weapon, [move.id], tankEnemy(), player, { durationSec: 10 });
    // 100 -> 20 -> 0 (second swing allowed), then never regenerates
    expect(r.movesExecuted).toBe(2);
    expect(r.staminaDepletedAtSec).toBeCloseTo(1, 6);
  });

  it('a recovery threshold delays the resume', () => {
    const move = simpleMove({ staminaCost: 60 });
    const weapon = weaponOf([move]);
    const player = freePlayer({ maxStamina: 120, staminaRegenPerSec: 30, staminaRegenDelaySec: 0.5 });
    const base = sim(weapon, [move.id], tankEnemy(), player);
    const strict = sim(weapon, [move.id], tankEnemy(), player, { staminaResumeThreshold: 100 });
    expect(strict.idleFrames).toBeGreaterThan(base.idleFrames);
    expect(strict.movesExecuted).toBeLessThanOrEqual(base.movesExecuted);
  });

  it("'after_action' pauses regen during attacks; 'after_spend' regenerates mid-animation", () => {
    const move = simpleMove({ staminaCost: 30, totalFrames: 90 });
    const weapon = weaponOf([move]);
    const player = freePlayer({ maxStamina: 100, staminaRegenPerSec: 30, staminaRegenDelaySec: 0.5 });
    const soulslike = sim(weapon, [move.id], tankEnemy(), player);
    const literal = sim(weapon, [move.id], tankEnemy(), player, { staminaRegenMode: 'after_spend' });
    // literal: +30 regen per 1.5s move (1s after the delay) vs 30 cost -> never runs dry
    expect(literal.staminaDepletedAtSec).toBeNull();
    expect(literal.idleFrames).toBe(0);
    // soulslike: 100 -> 70 -> 40 -> 10 -> 0 on the 4th swing, then waits after the action
    expect(soulslike.staminaDepletedAtSec).toBeCloseTo(270 / 60, 6);
    expect(soulslike.idleFrames).toBeGreaterThan(0);
    expect(soulslike.sustainedDps).toBeLessThan(literal.sustainedDps);
  });

  it('zero max stamina blocks every move', () => {
    const move = simpleMove({ staminaCost: 10 });
    const r = sim(weaponOf([move]), [move.id], tankEnemy(), freePlayer({ maxStamina: 0 }));
    expect(r.movesExecuted).toBe(0);
    expect(r.totalDamage).toBe(0);
    expect(r.staminaDepletedAtSec).toBe(0);
  });
});

describe('simulateCombat: poise', () => {
  it('breaks poise on every hit when poise per hit >= maxPoise', () => {
    const move = simpleMove({ poiseDamage: 60 });
    const weapon = weaponOf([move]);
    const r = sim(weapon, [move.id], tankEnemy({ maxPoise: 50, poiseRegenPerSec: 5 }), freePlayer(), { durationSec: 10 });
    expect(r.firstPoiseBreakAtSec).toBeCloseTo(10 / 60, 6);
    expect(r.poiseBreakCount).toBe(r.totalHits);
    expect(r.events.filter((e) => e.type === 'poise_break')).toHaveLength(r.totalHits);
  });

  it('fast poise regen prevents a break when hits are slow', () => {
    const move = simpleMove({ poiseDamage: 30 }); // one hit per second
    const weapon = weaponOf([move]);
    const noRegen = sim(weapon, [move.id], tankEnemy({ maxPoise: 50, poiseRegenPerSec: 0 }), freePlayer());
    expect(noRegen.firstPoiseBreakAtSec).toBeCloseTo(70 / 60, 6); // 2nd hit: 60 >= 50
    const regen = sim(weapon, [move.id], tankEnemy({ maxPoise: 50, poiseRegenPerSec: 40 }), freePlayer());
    expect(regen.firstPoiseBreakAtSec).toBeNull();
    expect(regen.poiseBreakCount).toBe(0);
  });

  it('maxPoise <= 0 means the enemy cannot be staggered', () => {
    const move = simpleMove({ poiseDamage: 999 });
    const r = sim(weaponOf([move]), [move.id], tankEnemy({ maxPoise: 0 }), freePlayer());
    expect(r.poiseBreakCount).toBe(0);
    expect(r.firstPoiseBreakAtSec).toBeNull();
  });
});

describe('simulateCombat: routes & links', () => {
  it('cancel links shorten the cycle and raise DPS', () => {
    const mk = () => simpleMove({ windows: [createWindow('attack_cancel', 25, 59)] });
    const a = mk();
    const b = mk();
    const unlinked = weaponOf([a, b]);
    const a2 = { ...a, nextCombos: [createComboLink(b.id, 'light')] };
    const linked = weaponOf([a2, b]);
    const enemy = tankEnemy();
    const r0 = sim(unlinked, [a.id, b.id], enemy, freePlayer());
    const r1 = sim(linked, [a.id, b.id], enemy, freePlayer());
    expect(r0.brokenAt).toBe(0);
    expect(r1.brokenAt).toBeNull();
    expect(r1.cycleSec).toBeLessThan(r0.cycleSec);
    expect(r1.sustainedDps).toBeGreaterThan(r0.sustainedDps);
  });

  it('a cancel before a hitbox start drops that hit', () => {
    const a = simpleMove({ hitboxes: [createHitbox({ startFrame: 10, endFrame: 12 }), createHitbox({ startFrame: 40, endFrame: 42 })] });
    const b = simpleMove();
    a.nextCombos = [createComboLink(b.id, 'light', 30)];
    const weapon = weaponOf([a, b]);
    const r = sim(weapon, [a.id, b.id], tankEnemy(), freePlayer(), { durationSec: 1.5 }); // 90 frames = 1 cycle
    expect(r.totalHits).toBe(2); // a's first hit + b's hit; a's frame-40 hit is cancelled
  });

  it('empty route (or unknown ids / no moves) gives a zeroed result', () => {
    const move = simpleMove();
    const weapon = weaponOf([move]);
    for (const route of [[], ['nope']]) {
      const r = sim(weapon, route, tankEnemy({ attackCadenceSec: 1 }), freePlayer());
      expect(r.empty).toBe(true);
      expect(r.dps).toBe(0);
      expect(r.totalDamage).toBe(0);
      expect(r.totalHits).toBe(0);
      expect(r.movesExecuted).toBe(0);
      expect(r.ttkSec).toBeNull();
      expect(r.staminaDepletedAtSec).toBeNull();
      expect(r.firstPoiseBreakAtSec).toBeNull();
      expect(r.dodgeSafety.score).toBe(0);
      expect(r.events.filter((e) => e.type !== 'enemy_attack')).toHaveLength(0);
    }
    const noMoves = weaponOf([]);
    const r = sim(noMoves, getDefaultRoute(noMoves), tankEnemy(), freePlayer());
    expect(r.empty).toBe(true);
    expect(r.dps).toBe(0);
  });

  it('moves without hitboxes deal no damage but still run', () => {
    const move = simpleMove({ hitboxes: [] });
    const r = sim(weaponOf([move]), [move.id], tankEnemy(), freePlayer());
    expect(r.movesExecuted).toBe(30);
    expect(r.totalDamage).toBe(0);
    expect(r.dps).toBe(0);
  });
});

describe('simulateCombat: dodge-cancel safety', () => {
  it('iframe / dodge_cancel coverage raises the safety score', () => {
    const committed = simpleMove();
    const covered = simpleMove({
      windows: [createWindow('active', 10, 15), createWindow('dodge_cancel', 0, 39), createWindow('iframe', 40, 59)],
    });
    const enemy = tankEnemy({ attackCadenceSec: 0.7, attackDamage: 80 });
    const r0 = sim(weaponOf([committed]), [committed.id], enemy, freePlayer());
    const r1 = sim(weaponOf([covered]), [covered.id], enemy, freePlayer());
    expect(r0.dodgeSafety.score).toBe(0);
    expect(r0.dodgeSafety.rating).toBe('dangerous');
    expect(r0.dodgeSafety.unsafe).toBe(r0.dodgeSafety.attacks);
    expect(r0.dodgeSafety.damageTaken).toBe(80 * r0.dodgeSafety.attacks);
    expect(r0.dodgeSafety.longestCommitFrames).toBe(60);
    expect(r1.dodgeSafety.score).toBe(1);
    expect(r1.dodgeSafety.rating).toBe('safe');
    expect(r1.dodgeSafety.evaded).toBeGreaterThan(0);
    expect(r1.dodgeSafety.dodgeable).toBeGreaterThan(0);
    expect(r1.dodgeSafety.longestCommitFrames).toBe(0);
    // 30s / 0.7s -> attacks at k*0.7 for k = 1..42
    expect(r0.dodgeSafety.attacks).toBe(42);
  });

  it('hyper armor trades (armored) and idle frames count as dodgeable', () => {
    const armored = simpleMove({ windows: [createWindow('hyper_armor', 0, 59)] });
    const r = sim(weaponOf([armored]), [armored.id], tankEnemy({ attackCadenceSec: 1.5, attackDamage: 30 }), freePlayer());
    expect(r.dodgeSafety.armored).toBe(r.dodgeSafety.attacks);
    expect(r.dodgeSafety.damageTaken).toBe(30 * r.dodgeSafety.attacks);

    const tired = simpleMove({ staminaCost: 100 });
    const p = freePlayer({ maxStamina: 100, staminaRegenPerSec: 0 });
    const r2 = sim(weaponOf([tired]), [tired.id], tankEnemy({ attackCadenceSec: 2 }), p);
    expect(r2.movesExecuted).toBe(1);
    expect(r2.dodgeSafety.dodgeable).toBe(r2.dodgeSafety.attacks); // idle from t=1s on
  });

  it('longest commit run spans the route loop boundary', () => {
    // safe window in the middle: committed 0-19 and 40-59 -> run across the wrap = 40
    const m = simpleMove({ windows: [createWindow('dodge_cancel', 20, 39)] });
    const r = sim(weaponOf([m]), [m.id], tankEnemy(), freePlayer());
    expect(r.dodgeSafety.longestCommitFrames).toBe(40);
    expect(r.dodgeSafety.staticSafeFraction).toBeCloseTo(20 / 60, 6);
  });

  it('rateSafety thresholds', () => {
    expect(rateSafety(0.9)).toBe('safe');
    expect(rateSafety(0.5)).toBe('risky');
    expect(rateSafety(0.1)).toBe('dangerous');
  });
});

describe('simulateCombat: samples, determinism, performance', () => {
  it('samples span 0..duration at sampleHz with monotonic cumulative damage', () => {
    const move = simpleMove();
    const r = sim(weaponOf([move]), [move.id], tankEnemy({ maxHp: 500 }), freePlayer(), { durationSec: 10, sampleHz: 20 });
    expect(r.samples).toHaveLength(201);
    expect(r.samples[0]).toEqual({ t: 0, cumulativeDamage: 0, enemyHp: 500, stamina: 100, enemyPoise: 0 });
    expect(r.samples[200].t).toBe(10);
    for (let i = 1; i < r.samples.length; i++) {
      expect(r.samples[i].t).toBeGreaterThan(r.samples[i - 1].t);
      expect(r.samples[i].cumulativeDamage).toBeGreaterThanOrEqual(r.samples[i - 1].cumulativeDamage);
      expect(r.samples[i].enemyHp).toBeGreaterThanOrEqual(0);
    }
  });

  it('is deterministic', () => {
    const a = createMove();
    const b = createMove({ baseDamage: 55, staminaCost: 25 });
    a.nextCombos = [createComboLink(b.id, 'light')];
    const weapon = weaponOf([a, b]);
    const input: SimInput = {
      weapon,
      routeMoveIds: [a.id, b.id],
      enemy: createEnemy({ attackCadenceSec: 1.3 }),
      player: createPlayerStats(),
    };
    expect(simulateCombat(input)).toEqual(simulateCombat(input));
  });

  it('a 30s sim is fast', () => {
    const moves = [createMove(), createMove(), createMove()];
    moves[0].nextCombos = [createComboLink(moves[1].id)];
    moves[1].nextCombos = [createComboLink(moves[2].id)];
    const weapon = weaponOf(moves);
    const input: SimInput = { weapon, routeMoveIds: moves.map((m) => m.id), enemy: createEnemy(), player: createPlayerStats() };
    simulateCombat(input); // warm-up
    const n = 50;
    const t0 = performance.now();
    for (let i = 0; i < n; i++) simulateCombat(input);
    const avg = (performance.now() - t0) / n;
    expect(avg).toBeLessThan(5);
  });
});

describe('compareWeapons / scaling / efficiency', () => {
  it('compareWeapons returns one row per weapon using the first route or the default route', () => {
    const project = createEmptyProject();
    const m1 = createMove({ name: 'A' });
    const m2 = createMove({ name: 'B' });
    m1.nextCombos = [createComboLink(m2.id)];
    const routed = createWeapon({ name: 'Routed', color: '#ff0000', moves: [m1, m2], comboRoutes: [createRoute('A-B', [m1.id, m2.id])] });
    const bare = createWeapon({ name: 'Bare', moves: [createMove(), createMove()] });
    const empty = createWeapon({ name: 'Empty', moves: [] });
    project.weapons = [routed, bare, empty];
    const rows = compareWeapons(project, project.enemies[0], project.player);
    expect(rows.map((r) => r.id)).toEqual([routed.id, bare.id, empty.id]);
    expect(rows[0].routeName).toBe('A-B');
    expect(rows[0].color).toBe('#ff0000');
    expect(rows[1].routeName).toMatch(/All moves/);
    expect(rows[1].moveIds).toEqual(getDefaultRoute(bare));
    expect(rows[1].dps).toBeGreaterThan(0);
    expect(rows[2].dps).toBe(0);
    const single = simulateCombat({ weapon: routed, routeMoveIds: [m1.id, m2.id], enemy: project.enemies[0], player: project.player });
    expect(rows[0].dps).toBeCloseTo(single.dps, 9);
    expect(rows[0].dodgeSafetyScore).toBeCloseTo(single.dodgeSafety.score, 9);

    const overridden = compareWeapons(project, project.enemies[0], project.player, { routeOverrides: { [routed.id]: [m2.id] } });
    expect(overridden[0].moveIds).toEqual([m2.id]);
  });

  it('computeScalingCurves: DPS rises with attack power, stamina scaling is chart-ready', () => {
    const move = simpleMove({ staminaCost: 30 });
    const weapon = weaponOf([move]);
    const enemy = tankEnemy({ maxHp: 2000 });
    const player = freePlayer({ staminaRegenPerSec: 15 });
    const c = computeScalingCurves(weapon, [move.id], enemy, player);
    expect(c.attackPower.map((p) => p.attackPower)).toEqual([50, 60, 70, 80, 90, 100, 110, 120, 130, 140, 150, 160, 170, 180, 190, 200]);
    for (let i = 1; i < c.attackPower.length; i++) {
      expect(c.attackPower[i].sustainedDps).toBeGreaterThan(c.attackPower[i - 1].sustainedDps);
    }
    const ttks = c.attackPower.map((p) => p.ttkSec).filter((x): x is number => x !== null);
    for (let i = 1; i < ttks.length; i++) expect(ttks[i]).toBeLessThanOrEqual(ttks[i - 1]);
    expect(c.stamina.map((p) => p.maxStamina)).toEqual([60, 80, 100, 120, 140, 160, 180, 200, 220, 240]);
    expect(c.stamina[c.stamina.length - 1].sustainedDps).toBeGreaterThanOrEqual(c.stamina[0].sustainedDps);
    const outs = c.stamina.map((p) => p.staminaOutSec);
    expect(outs[0]).not.toBeNull();
  });

  it('computeMoveEfficiency reports per-move numbers', () => {
    const m = createMove({ baseDamage: 60, staminaCost: 20, totalFrames: 40 }); // default windows: dodge cancel 30-39
    const free = createMove({ staminaCost: 0, hitboxes: [] });
    const weapon = weaponOf([m, free]);
    const enemy = tankEnemy({ defense: 0 });
    const rows = computeMoveEfficiency(weapon, enemy, freePlayer());
    expect(rows).toHaveLength(2);
    expect(rows[0].damage).toBeCloseTo(60, 9);
    expect(rows[0].seconds).toBeCloseTo(40 / 60, 9);
    expect(rows[0].dps).toBeCloseTo(60 / (40 / 60), 9);
    expect(rows[0].damagePerStamina).toBeCloseTo(3, 9);
    expect(rows[0].startupFrames).toBe(12);
    expect(rows[0].activeFrames).toBe(6);
    expect(rows[0].safety).toBeCloseTo(10 / 40, 9);
    expect(rows[1].damage).toBe(0);
    expect(rows[1].damagePerStamina).toBeNull();
  });
});
