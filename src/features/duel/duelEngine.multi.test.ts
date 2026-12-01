/**
 * Phase 4-2: 1 : N duel (enemyCount 2 / 3). Count 1 is pinned bit-identical by
 * duelEngine.legacy.test.ts; these tests cover the group rules (see the duelEngine.ts header).
 */
import { describe, expect, it } from 'vitest';
import type { EnemyAttackPattern, EnemyProfile, MoveData, WeaponArchetype } from '../../types/combat';
import { createDefaultProject } from '../../data/presets/defaultPresets';
import { createEnemy, createEnemyPattern, createHitReaction, createHitbox, createHitstopSettings, createMove, createPlayerStats, createWeapon, createWindow } from '../../lib/factories';
import {
  type DuelConfig,
  type DuelEngine,
  type DuelInput,
  type DuelLabOptions,
  createDuel,
  getDuelTelemetry,
  getTargetEnemy,
  hotApplyDuel,
  runDuel,
  stepDuel,
} from './duelEngine';
import { botInput, createBot } from './duelBot';
import { fnv1a } from './duelLegacyHarness';
import type { DuelEvent } from './duelEvents';

// ----------------------------------------------------------------------------- fixtures

/** A wide horizontal sweep in front of the player (box 3.2 m wide, 1.2 m deep, centred 1.3 m ahead). */
const sweep = (start: number, end: number) => createHitbox({ id: 'hb_sweep', name: 'Sweep', shape: 'box', startFrame: start, endFrame: end, position: [0, 1.0, 1.3], rotation: [0, 0, 0], scale: [3.2, 1.0, 1.2] });

function weapon(l1: Partial<MoveData> = {}): WeaponArchetype {
  const m = createMove({
    id: 'l1',
    name: 'Wide Sweep',
    totalFrames: 30,
    baseDamage: 50,
    poiseDamage: 5,
    hitstopFrames: 0,
    staminaCost: 10,
    windows: [createWindow('startup', 0, 7), createWindow('active', 8, 10), createWindow('recovery', 11, 29)],
    hitboxes: [sweep(8, 10)],
    nextCombos: [],
    ...l1,
  });
  return createWeapon({ id: 'wpn_multi', moves: [m], comboRoutes: [{ id: 'r', name: 'r', moveIds: ['l1'] }] });
}

function pattern(partial: Partial<EnemyAttackPattern> = {}): EnemyAttackPattern {
  return createEnemyPattern({
    id: 'pat_t',
    name: 'Test Swing',
    totalFrames: 60,
    telegraphStart: 5,
    parryStart: 20,
    parryEnd: 27,
    activeStart: 24,
    activeEnd: 29,
    recoveryEnd: 59,
    damage: 40,
    poiseDamage: 20,
    motionType: 'horizontal_slash',
    ...partial,
  });
}

function enemy(partial: Partial<EnemyProfile> = {}): EnemyProfile {
  return createEnemy({ id: 'enm_t', name: 'Tester', tier: 'mob', maxHp: 1000, maxPoise: 100, poiseRegenPerSec: 0, defense: 0, attackCadenceSec: 2, attackDamage: 40, patterns: [pattern()], ...partial });
}

function duel(count: number, over: Partial<DuelConfig> = {}, lab: Partial<DuelLabOptions> = {}): DuelEngine {
  return createDuel({ weapon: weapon(), enemy: enemy(), player: createPlayerStats(), seed: 1, startDistance: 2.5, initialEnemyWait: 10, lab, enemyCount: count, ...over });
}

const PASSIVE: Partial<DuelLabOptions> = { passiveEnemy: true };

function stepUntil(d: DuelEngine, pred: (d: DuelEngine) => boolean, max = 3000, input: (d: DuelEngine) => DuelInput = () => ({})): void {
  for (let i = 0; i < max; i++) {
    if (pred(d)) return;
    stepDuel(d, input(d));
  }
  throw new Error('stepUntil: condition not reached');
}

/** Puts the enemies in a row 1.4 m in front of the player (x = −0.9, 0, +0.9), facing it. */
function lineUp(d: DuelEngine): void {
  const xs = [0, -0.9, 0.9];
  d.state.enemies.forEach((e, i) => {
    e.x = xs[i];
    e.z = 1.4;
    e.yaw = Math.atan2(-e.x, -e.z);
  });
}

const hitLines = (d: DuelEngine) => d.state.log.filter((l) => l.kind === 'hit' || l.kind === 'counter_hit' || l.kind === 'punish');

function fightDigest(d: DuelEngine, events: DuelEvent[]): string {
  const s = d.state;
  return fnv1a(
    JSON.stringify({
      ev: events.map((e) => [e.type, e.frame, e.actor, e.intensity, e.position, e.sourceId ?? null, e.damage ?? null, e.enemy ?? null]),
      log: s.log.map((l) => [l.frame, l.kind, l.text]),
      end: [s.frame, s.status, s.result, s.player.hp, ...s.enemies.flatMap((e) => [e.hp, e.x, e.z])],
    }),
  );
}

// ----------------------------------------------------------------------------- count 1 / setup

describe('1 : N setup', () => {
  it('enemyCount 1 (or absent / invalid) is the classic duel: same fight, no E-tags', () => {
    const project = createDefaultProject();
    const run = (enemyCount?: number) => {
      const d = createDuel({ weapon: project.weapons[1], enemy: project.enemies[0], player: project.player, seed: 3, enemyCount });
      const bot = createBot({ accuracy: 0.7, seed: 11 });
      const ev = runDuel(d, 5000, (x) => botInput(bot, x));
      return { hash: fightDigest(d, ev), d };
    };
    const base = run(undefined);
    expect(run(1).hash).toBe(base.hash);
    expect(run(0).hash).toBe(base.hash);
    expect(run(Number.NaN).hash).toBe(base.hash);
    expect(base.d.state.enemies).toHaveLength(1);
    expect(base.d.state.enemy).toBe(base.d.state.enemies[0]);
    expect(base.d.state.log.some((l) => /^E\d · /.test(l.text) || l.enemy !== undefined)).toBe(false);
  });

  it('spawns N copies on an arc in front of the player, each with its own pools; E1 is the default target', () => {
    const d = duel(3);
    const [e1, e2, e3] = d.state.enemies;
    expect(d.state.enemies).toHaveLength(3);
    expect(e1.x).toBeCloseTo(0, 9);
    expect(e1.z).toBeCloseTo(2.5, 9);
    expect(e2.x).toBeLessThan(-1);
    expect(e3.x).toBeGreaterThan(1);
    expect(e2.x).toBeCloseTo(-e3.x, 9);
    for (const e of d.state.enemies) {
      expect(e.hp).toBe(1000);
      expect(e.z).toBeGreaterThan(0);
    }
    expect(e1).not.toBe(e2);
    expect(e1.combo).not.toBe(e2.combo);
    expect(d.state.target).toBe(0);
    expect(createDuel({ ...d.config, enemyCount: 9 }).state.enemies).toHaveLength(3);
  });
});

// ----------------------------------------------------------------------------- multi-hit

describe('1 : N player hits', () => {
  it('one wide swing hits every enemy once; the ATTACKER hitstop is applied once (the max), never summed', () => {
    const hs = createHitstopSettings({ hitstopFrames: 0 }, { attackerFrames: 6, victimFrames: 10, mode: 'freeze' });
    const d = duel(3, { weapon: weapon({ hitstop: hs }) }, PASSIVE);
    lineUp(d);
    stepDuel(d, { light: true });
    stepUntil(d, (x) => x.state.stats.hitsLanded > 0, 40);
    const lines = hitLines(d);
    expect(lines).toHaveLength(3);
    expect(new Set(lines.map((l) => l.frame)).size).toBe(1); // same tick
    expect(lines.map((l) => l.enemy).sort()).toEqual([0, 1, 2]);
    expect(lines.every((l) => /^E[123] · HIT −50$/.test(l.text))).toBe(true);
    // attacker: 6 (max of 6, 6, 6), not 18; no world freeze with several enemies
    expect(d.state.player.stop).toMatchObject({ left: 6, mode: 'freeze' });
    expect(d.state.freeze).toBe(0);
    // every victim has its own victim stop
    for (const e of d.state.enemies) expect(e.stop).toMatchObject({ left: 10, mode: 'freeze' });
    // each (hitbox, enemy) pair lands once for the whole execution
    runDuel(d, 30);
    expect(d.state.stats.hitsLanded).toBe(3);
    for (const e of d.state.enemies) expect(e.damageTaken).toBe(50);
  });

  it('legacy hitstopFrames on a group hit: attacker stop = hitstopFrames once, each victim the same', () => {
    const d = duel(2, { weapon: weapon({ hitstopFrames: 9 }) }, PASSIVE);
    lineUp(d);
    stepDuel(d, { light: true });
    stepUntil(d, (x) => x.state.stats.hitsLanded > 0, 40);
    expect(d.state.stats.hitsLanded).toBe(2);
    expect(d.state.player.stop?.left).toBe(9);
    for (const e of d.state.enemies) expect(e.stop?.left).toBe(9);
  });

  it('each victim gets its own reaction and a radial knockback', () => {
    const r = createHitReaction({ type: 'flinch', hitstunFrames: 20, knockbackMeters: 1, knockbackFrames: 10, knockbackEasing: 'linear' });
    const d = duel(3, { weapon: weapon({ hitReaction: r }) }, PASSIVE);
    lineUp(d);
    const before = d.state.enemies.map((e) => ({ x: e.x, z: e.z }));
    stepDuel(d, { light: true });
    stepUntil(d, (x) => x.state.stats.hitsLanded > 0, 40);
    for (const e of d.state.enemies) {
      expect(e.ai.kind).toBe('reaction');
      if (e.ai.kind === 'reaction') expect(e.ai.stun).toBe(20);
    }
    expect(hitLines(d).every((l) => l.text.includes('FLINCH 20f'))).toBe(true);
    runDuel(d, 25);
    const [e1, e2, e3] = d.state.enemies;
    expect(e1.z).toBeGreaterThan(before[0].z + 0.8);
    expect(e2.x).toBeLessThan(before[1].x - 0.3); // pushed away from the player, to its side
    expect(e3.x).toBeGreaterThan(before[2].x + 0.3);
  });

  it('on_hit conditions: one blocked + one hit contact = hit; all blocked = blocked', () => {
    // enemy guard training: approaching enemies block from the front
    const d = duel(2, {}, { ...PASSIVE, enemyGuards: true });
    lineUp(d);
    d.state.enemies[1].ai = { kind: 'stagger', frame: 0, total: 100 }; // E2 cannot block
    stepDuel(d, { light: true });
    stepUntil(d, (x) => x.state.stats.hitsLanded + x.state.stats.enemyBlocks >= 2, 40);
    expect(d.state.player.action.kind === 'move' && d.state.player.action.hitState).toBe('hit');

    const b = duel(2, {}, { ...PASSIVE, enemyGuards: true });
    lineUp(b);
    stepDuel(b, { light: true });
    stepUntil(b, (x) => x.state.stats.enemyBlocks >= 2, 40);
    expect(b.state.player.action.kind === 'move' && b.state.player.action.hitState).toBe('blocked');
  });
});

// ----------------------------------------------------------------------------- token

describe('1 : N attack token', () => {
  const attackingNow = (d: DuelEngine) =>
    d.state.enemies.filter((e) => {
      if (e.ai.kind !== 'attack') return false;
      const pt = d.patternById.get(e.ai.patternId)!;
      return e.ai.frame >= pt.telegraphStart && e.ai.frame <= pt.activeEnd;
    }).length;

  it('by default never two enemies in telegraph / active at once, and the token rotates', () => {
    const d = duel(3, {}, { infiniteHp: true });
    const attackers = new Set<number>();
    let max = 0;
    for (let i = 0; i < 3600; i++) {
      stepDuel(d);
      max = Math.max(max, attackingNow(d));
      d.state.enemies.forEach((e, k) => e.ai.kind === 'attack' && attackers.add(k));
    }
    expect(max).toBe(1);
    expect(attackers.size).toBe(3);
    expect(getDuelTelemetry(d).attacks.faced).toBeGreaterThan(10);
  });

  it('enemies without the token hold the ring; simultaneous mode lets them all attack', () => {
    const d = duel(3, {}, { infiniteHp: true });
    stepUntil(d, (x) => x.state.token != null && x.state.enemies[x.state.token].ai.kind === 'attack');
    const holder = d.state.token!;
    const p = d.state.player;
    const others = d.state.enemies.filter((e) => e.index !== holder);
    expect(others).toHaveLength(2);
    for (const e of others) expect(Math.hypot(e.x - p.x, e.z - p.z)).toBeGreaterThan(d.engageDistance + 0.5);
    // the holder strikes from the engage distance, not from the ring
    const h = d.state.enemies[holder];
    expect(Math.hypot(h.x - p.x, h.z - p.z)).toBeLessThanOrEqual(d.engageDistance + 0.05);

    const sim = duel(3, {}, { infiniteHp: true, simultaneousAttacks: true });
    let max = 0;
    for (let i = 0; i < 1800; i++) {
      stepDuel(sim);
      max = Math.max(max, attackingNow(sim));
    }
    expect(max).toBeGreaterThanOrEqual(2);
  });
});

// ----------------------------------------------------------------------------- targeting / end

describe('1 : N targeting and end of fight', () => {
  it('the target press cycles through living enemies (index order); it is a no-op with one enemy', () => {
    const d = duel(3, {}, PASSIVE);
    expect(d.state.target).toBe(0);
    stepDuel(d, { target: true });
    expect(d.state.target).toBe(1);
    stepDuel(d, { target: true });
    expect(getTargetEnemy(d)).toBe(d.state.enemies[2]);
    stepDuel(d, { target: true });
    expect(d.state.target).toBe(0);
    d.state.enemies[1].ai = { kind: 'dead' };
    stepDuel(d, { target: true });
    expect(d.state.target).toBe(2); // E2 is dead: skipped

    const one = duel(1, {}, PASSIVE);
    stepDuel(one, { target: true });
    expect(one.state.target).toBe(0);
  });

  it('target press respects input latency like any other press', () => {
    const d = duel(2, {}, { ...PASSIVE, inputLatencyFrames: 3 });
    stepDuel(d, { target: true });
    runDuel(d, 2);
    expect(d.state.target).toBe(0);
    stepDuel(d);
    expect(d.state.target).toBe(1);
  });

  it('auto-switches the target when it dies; the fight is won only when every enemy is dead', () => {
    const d = duel(2, {}, PASSIVE);
    lineUp(d);
    for (const e of d.state.enemies) e.hp = 20;
    d.state.enemies[1].x = 3; // out of the sweep
    stepDuel(d, { light: true });
    stepUntil(d, (x) => x.state.enemies[0].ai.kind === 'dead', 40);
    expect(d.state.status).toBe('running');
    expect(d.state.target).toBe(1);
    expect(d.state.log.some((l) => l.kind === 'ko' && l.text === 'E1 · DOWN — 1 left')).toBe(true);
    // second kill ends the fight
    stepUntil(d, (x) => x.state.player.action.kind === 'idle', 60);
    const e2 = d.state.enemies[1];
    e2.x = 0;
    e2.z = 1.4;
    stepDuel(d, { light: true });
    stepUntil(d, (x) => x.state.status === 'ended', 60);
    expect(d.state.result).toBe('ko');
    expect(d.state.log[d.state.log.length - 1].text).toMatch(/^K\.O\. — all 2 Tester defeated in/);
    expect(getDuelTelemetry(d).enemies).toMatchObject({ count: 2, alive: 0 });
    expect(getDuelTelemetry(d).enemyHpPct).toBe(0);
  });

  it('a dead enemy no longer blocks the player, attacks or holds the token', () => {
    const d = duel(2, {}, { infiniteHp: false });
    d.state.enemies[0].hp = 0;
    runDuel(d, 2);
    expect(d.state.enemies[0].ai.kind).toBe('dead');
    runDuel(d, 600);
    expect(d.state.token === null || d.state.token === 1).toBe(true);
    expect(d.state.log.filter((l) => l.enemy === 0 && l.kind !== 'ko')).toHaveLength(0);
  });
});

// ----------------------------------------------------------------------------- determinism / bot / training

describe('1 : N determinism, bot and training', () => {
  const botFight = (seed: number, count: number, frames = 60 * 60 * 4) => {
    const project = createDefaultProject();
    const d = createDuel({ weapon: project.weapons[1], enemy: project.enemies[0], player: project.player, seed, enemyCount: count });
    const bot = createBot({ accuracy: 0.9, seed: seed * 7919 + 13 });
    const ev = runDuel(d, frames, (x) => botInput(bot, x));
    return { d, ev, hash: fightDigest(d, ev) };
  };

  it('count 3: same seed → same event / log hash; another seed differs', () => {
    expect(botFight(5, 3).hash).toBe(botFight(5, 3).hash);
    expect(botFight(5, 3).hash).not.toBe(botFight(6, 3).hash);
  });

  it('the autoplay bot finishes a 3-enemy fight (K.O. of all three)', () => {
    const { d } = botFight(1, 3);
    expect(d.state.result).toBe('ko');
    expect(d.state.enemies.every((e) => e.ai.kind === 'dead')).toBe(true);
    const t = getDuelTelemetry(d);
    expect(t.enemies.alive).toBe(0);
    expect(t.parry.success).toBeGreaterThan(0);
    expect(t.enemies.list.every((e) => e.damageTaken >= 420)).toBe(true);
  });

  it('passive: no enemy ever attacks and all of them close in; infinite HP keeps everyone alive', () => {
    const p = duel(3, {}, PASSIVE);
    runDuel(p, 900);
    expect(getDuelTelemetry(p).attacks.faced).toBe(0);
    for (const e of p.state.enemies) expect(Math.hypot(e.x - p.state.player.x, e.z - p.state.player.z)).toBeLessThan(p.engageDistance + 0.6);

    const inf = duel(3, { enemy: enemy({ patterns: [pattern({ damage: 400 })] }) }, { infiniteHp: true });
    lineUp(inf);
    for (const e of inf.state.enemies) e.hp = 30;
    runDuel(inf, 2400, (x) => (x.state.frame % 40 === 0 ? { light: true } : {}));
    expect(inf.state.status).toBe('running');
    expect(inf.state.player.hp).toBeGreaterThanOrEqual(1);
    for (const e of inf.state.enemies) {
      expect(e.ai.kind).not.toBe('dead');
      expect(e.hp).toBeGreaterThanOrEqual(1);
    }
    expect(getDuelTelemetry(inf).attacks.hit).toBeGreaterThan(3);
  });

  it('hot apply works with N enemies and refuses an enemy-count change', () => {
    const d = duel(3);
    runDuel(d, 5);
    const harder = { ...d.config, enemy: enemy({ maxHp: 500, patterns: [pattern({ damage: 250 })] }) };
    expect(hotApplyDuel(d, harder)).toEqual({ ok: true });
    for (const e of d.state.enemies) expect(e.maxHp).toBe(500);
    expect(hotApplyDuel(d, { ...harder, enemyCount: 2 })).toEqual({ ok: false, reason: 'enemy count changed' });
  });
});
