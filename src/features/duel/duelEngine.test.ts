import { describe, expect, it } from 'vitest';
import type { EnemyAttackPattern, EnemyProfile, MoveData, WeaponArchetype } from '../../types/combat';
import { createEnemy, createEnemyPattern, createHitbox, createMove, createPlayerStats, createWeapon, createWindow } from '../../lib/factories';
import { buildKatana } from '../../data/presets/katana';
import { buildGreatsword } from '../../data/presets/greatsword';
import { buildEnemies } from '../../data/presets/enemies';
import {
  DEFAULT_PARRY,
  DEFAULT_ROLL,
  type DuelConfig,
  type DuelEngine,
  type DuelInput,
  type DuelLogKind,
  INPUT_BUFFER_FRAMES,
  PERFECT_PARRY_POISE_PCT,
  createDuel,
  getDuelTelemetry,
  getPlayerMove,
  resolveMoveSet,
  runDuel,
  stepDuel,
} from './duelEngine';
import { createBot, botInput } from './duelBot';

// ----------------------------------------------------------------------------- fixtures

const blade = (start: number, end: number) =>
  createHitbox({ name: 'Blade', shape: 'capsule', startFrame: start, endFrame: end, position: [0, 1.2, 1.2], rotation: [0, 0, 90], scale: [0.2, 1.2, 0.2] });

function attack(id: string, partial: Partial<MoveData>): MoveData {
  return createMove({ id, name: id, hitstopFrames: 0, staminaCost: 10, ...partial });
}

/** l1 → (light) l2, l1 → (heavy) hv, l1 → (dodge) roll. l2 has no light link (string end). */
function testWeapon(opts: { rollIFrames?: boolean } = {}): WeaponArchetype {
  const l1 = attack('l1', {
    totalFrames: 30,
    baseDamage: 50,
    poiseDamage: 10,
    windows: [
      createWindow('startup', 0, 7),
      createWindow('active', 8, 10),
      createWindow('recovery', 11, 29),
      createWindow('attack_cancel', 14, 24),
      createWindow('dodge_cancel', 12, 29),
    ],
    hitboxes: [blade(8, 10)],
    nextCombos: [
      { id: 'k1', targetMoveId: 'l2', input: 'light' },
      { id: 'k2', targetMoveId: 'hv', input: 'heavy' },
      { id: 'k3', targetMoveId: 'roll', input: 'dodge' },
    ],
  });
  const l2 = attack('l2', {
    totalFrames: 30,
    baseDamage: 60,
    poiseDamage: 10,
    windows: [
      createWindow('startup', 0, 7),
      createWindow('active', 8, 10),
      createWindow('recovery', 11, 29),
      createWindow('attack_cancel', 14, 24),
    ],
    hitboxes: [blade(8, 10)],
    nextCombos: [],
  });
  const hv = attack('hv', {
    totalFrames: 50,
    baseDamage: 100,
    poiseDamage: 30,
    staminaCost: 20,
    motionType: 'vertical_slam',
    windows: [
      createWindow('startup', 0, 19),
      createWindow('active', 20, 23),
      createWindow('recovery', 24, 49),
      createWindow('hyper_armor', 5, 23),
    ],
    hitboxes: [blade(20, 23)],
    nextCombos: [],
  });
  const roll = createMove({
    id: 'roll',
    name: 'Roll',
    totalFrames: 30,
    staminaCost: 12,
    baseDamage: 0,
    poiseDamage: 0,
    motionType: 'dodge',
    windows: [
      createWindow('startup', 0, 2),
      createWindow('recovery', 3, 29),
      createWindow('attack_cancel', 16, 29),
      ...(opts.rollIFrames === false ? [] : [createWindow('iframe', 3, 14)]),
    ],
    hitboxes: [],
    nextCombos: [],
  });
  return createWeapon({ id: 'wpn_test', moves: [l1, l2, hv, roll], comboRoutes: [{ id: 'r', name: 'r', moveIds: ['l1', 'l2'] }] });
}

/** total 60 · telegraph 5 · parry 20–27 · active 24–29 · recovery → 59 · 100 dmg. */
function testPattern(partial: Partial<EnemyAttackPattern> = {}): EnemyAttackPattern {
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
    damage: 100,
    poiseDamage: 20,
    motionType: 'horizontal_slash',
    ...partial,
  });
}

function testEnemy(partial: Partial<EnemyProfile> = {}): EnemyProfile {
  return createEnemy({
    id: 'enm_t',
    name: 'Tester',
    tier: 'mob',
    maxHp: 1000,
    maxPoise: 100,
    poiseRegenPerSec: 0,
    defense: 0,
    attackCadenceSec: 2,
    attackDamage: 50,
    patterns: [testPattern()],
    ...partial,
  });
}

function duel(over: Partial<DuelConfig> = {}): DuelEngine {
  return createDuel({ weapon: testWeapon(), enemy: testEnemy(), player: createPlayerStats(), seed: 1, startDistance: 1.6, initialEnemyWait: 10, ...over });
}

function stepUntil(d: DuelEngine, pred: (d: DuelEngine) => boolean, max = 5000, input: (d: DuelEngine) => DuelInput = () => ({})): void {
  for (let i = 0; i < max; i++) {
    if (pred(d)) return;
    stepDuel(d, input(d));
  }
  throw new Error('stepUntil: condition not reached');
}

const enemyFrame = (d: DuelEngine) => (d.state.enemy.ai.kind === 'attack' ? d.state.enemy.ai.frame : -1);
const moveFrame = (d: DuelEngine) => getPlayerMove(d)?.frame ?? -1;

/** Delivers `input` on the step in which the enemy pattern reaches `frame`. */
function pressAtEnemyFrame(d: DuelEngine, frame: number, input: DuelInput): void {
  stepUntil(d, (x) => enemyFrame(x) === frame - 1);
  stepDuel(d, input);
  // A successful parry ends the attack; otherwise the pattern is on `frame` now.
  if (d.state.enemy.ai.kind === 'attack') expect(enemyFrame(d)).toBe(frame);
}

/** Delivers `input` on the step in which the player's current move reaches `frame`. */
function pressAtMoveFrame(d: DuelEngine, moveId: string, frame: number, input: DuelInput): void {
  stepUntil(d, (x) => getPlayerMove(x)?.move.id === moveId && moveFrame(x) === frame - 1);
  stepDuel(d, input);
}

const kinds = (d: DuelEngine): DuelLogKind[] => d.state.log.map((l) => l.kind);
const lastOf = (d: DuelEngine, kind: DuelLogKind) => [...d.state.log].reverse().find((l) => l.kind === kind);

// ----------------------------------------------------------------------------- parry

describe('duel engine: parry judgement (exact frame offsets)', () => {
  it('perfect parry inside the first 3 frames of the window', () => {
    const d = duel();
    pressAtEnemyFrame(d, 21, { parry: true });
    const e = lastOf(d, 'perfect_parry')!;
    expect(e.text).toBe('PERFECT PARRY (+1f)');
    expect(e.offset).toBe(1);
    expect(d.state.enemy.ai.kind).toBe('parried');
    expect(d.state.enemy.poise).toBe(100 - 100 * PERFECT_PARRY_POISE_PCT);
    // the deflected attack never lands
    runDuel(d, 40);
    expect(d.state.player.hp).toBe(d.state.player.maxHp);
  });

  it('normal parry later in the window', () => {
    const d = duel({ enemy: testEnemy({ patterns: [testPattern({ activeStart: 28, activeEnd: 31 })] }) });
    pressAtEnemyFrame(d, 25, { parry: true });
    expect(lastOf(d, 'parry')!.text).toBe('PARRY (+5f)');
    expect(d.state.enemy.ai.kind).toBe('parried');
  });

  it('a press after the strike already connected is no parry (hit at activeStart)', () => {
    const d = duel();
    pressAtEnemyFrame(d, 25, { parry: true });
    expect(d.state.player.hp).toBe(d.state.player.maxHp - 100);
    expect(kinds(d)).not.toContain('parry');
  });

  it('the last perfect frame is +2f, +3f is a normal parry', () => {
    const a = duel();
    pressAtEnemyFrame(a, 22, { parry: true });
    expect(lastOf(a, 'perfect_parry')!.text).toBe('PERFECT PARRY (+2f)');
    const b = duel();
    pressAtEnemyFrame(b, 23, { parry: true });
    expect(lastOf(b, 'parry')!.text).toBe('PARRY (+3f)');
  });

  it('too early: logs the negative offset and the attack still lands', () => {
    const d = duel();
    pressAtEnemyFrame(d, 17, { parry: true });
    const e = lastOf(d, 'parry_early')!;
    expect(e.text).toBe('PARRY TOO EARLY (−3f)');
    expect(e.offset).toBe(-3);
    stepUntil(d, (x) => x.state.player.hp < x.state.player.maxHp);
    // default parry move (the weapon has none): started at enemy f17 → frame 7 at activeStart 24
    expect(lastOf(d, 'player_hurt')!.text).toBe('HIT DURING PARRY f7 (−100)');
  });

  it('too late: logs the positive offset past parryEnd', () => {
    const d = duel({ enemy: testEnemy({ patterns: [testPattern({ parryStart: 10, parryEnd: 14 })] }) });
    pressAtEnemyFrame(d, 16, { parry: true });
    expect(lastOf(d, 'parry_late')!.text).toBe('PARRY TOO LATE (+2f)');
    expect(lastOf(d, 'parry_late')!.offset).toBe(2);
  });

  it('unguardable attacks cannot be parried', () => {
    const d = duel({ enemy: testEnemy({ patterns: [testPattern({ unguardable: true })] }) });
    pressAtEnemyFrame(d, 21, { parry: true });
    expect(lastOf(d, 'parry_fail')!.text).toBe('UNGUARDABLE — PARRY FAILED');
    expect(kinds(d)).not.toContain('perfect_parry');
    stepUntil(d, (x) => x.state.player.hp < x.state.player.maxHp);
    expect(d.state.stats.parryUnguardable).toBe(1);
  });
});

// ----------------------------------------------------------------------------- evade

describe('duel engine: i-frames', () => {
  it('a roll whose i-frames cover the active frames evades', () => {
    const d = duel();
    pressAtEnemyFrame(d, 21, { dodge: true });
    expect(getPlayerMove(d)?.move.id).toBe('roll');
    stepUntil(d, (x) => x.state.enemy.ai.kind === 'approach');
    expect(lastOf(d, 'evade')!.text).toBe('I-FRAME EVADE');
    expect(d.state.player.hp).toBe(d.state.player.maxHp);
    expect(getDuelTelemetry(d).attacks).toMatchObject({ faced: 1, evaded: 1, hit: 0, evadeRate: 1 });
  });

  it('the same roll without i-frames is hit', () => {
    const d = duel({ weapon: testWeapon({ rollIFrames: false }) });
    pressAtEnemyFrame(d, 21, { dodge: true });
    stepUntil(d, (x) => x.state.player.hp < x.state.player.maxHp);
    expect(lastOf(d, 'player_hurt')!.text).toBe('HIT DURING DODGE f3 — NO I-FRAMES (−100)');
    expect(kinds(d)).not.toContain('evade');
  });

  it('uses the documented default roll when the weapon has no dodge move', () => {
    const w = testWeapon();
    const set = resolveMoveSet({ ...w, moves: w.moves.filter((m) => m.motionType !== 'dodge') });
    expect(set.dodge).toBe(DEFAULT_ROLL);
    expect(set.dodgeIsDefault).toBe(true);
    expect(set.parry).toBe(DEFAULT_PARRY);
  });
});

// ----------------------------------------------------------------------------- chaining

describe('duel engine: combos, buffer, cancels', () => {
  const calm = () => duel({ initialEnemyWait: 1e6 });

  it('chains l1 → l2 through the light ComboLink at the attack-cancel start, via the input buffer', () => {
    const d = calm();
    stepDuel(d, { light: true });
    expect(getPlayerMove(d)?.move.id).toBe('l1');
    pressAtMoveFrame(d, 'l1', 10, { light: true }); // buffered: cancel opens at 14
    expect(d.state.player.buffer?.action).toBe('light');
    stepUntil(d, (x) => getPlayerMove(x)?.move.id !== 'l1');
    expect(getPlayerMove(d)?.move.id).toBe('l2');
    expect(moveFrame(d)).toBe(0);
    // l2 started on the step where l1 reached frame 14: 14 + 1 steps after l1 started
    expect(d.state.player.buffer).toBeNull();
  });

  it(`a press older than ${INPUT_BUFFER_FRAMES} frames expires`, () => {
    const d = calm();
    stepDuel(d, { light: true });
    pressAtMoveFrame(d, 'l1', 3, { light: true }); // tries frames 3..12, cancel opens at 14
    stepUntil(d, (x) => x.state.player.action.kind !== 'move');
    expect(d.state.player.action.kind).toBe('idle');
  });

  it('heavy link from l1 and attack-cancel restart into the entry move', () => {
    const d = calm();
    stepDuel(d, { light: true });
    pressAtMoveFrame(d, 'l1', 15, { heavy: true });
    expect(getPlayerMove(d)?.move.id).toBe('hv');
    const e = calm();
    stepDuel(e, { light: true });
    pressAtMoveFrame(e, 'l1', 14, { light: true });
    expect(getPlayerMove(e)?.move.id).toBe('l2');
    // l2 has no light link, but its AttackCancel window restarts the string
    pressAtMoveFrame(e, 'l2', 15, { light: true });
    expect(getPlayerMove(e)?.move.id).toBe('l1');
  });

  it('DodgeCancel: a dodge pressed before the window is buffered into it; no window = no dodge', () => {
    const d = calm();
    stepDuel(d, { light: true });
    pressAtMoveFrame(d, 'l1', 9, { dodge: true });
    stepUntil(d, (x) => getPlayerMove(x)?.move.id !== 'l1');
    expect(getPlayerMove(d)?.move.id).toBe('roll');
    const e = calm();
    stepDuel(e, { heavy: true });
    expect(getPlayerMove(e)?.move.id).toBe('hv');
    pressAtMoveFrame(e, 'hv', 30, { dodge: true });
    runDuel(e, INPUT_BUFFER_FRAMES + 1);
    expect(getPlayerMove(e)?.move.id).toBe('hv');
    expect(e.state.player.buffer).toBeNull();
  });

  it('stamina is spent per move and blocks actions at 0', () => {
    const d = calm();
    const st0 = d.state.player.stamina;
    stepDuel(d, { light: true });
    expect(d.state.player.stamina).toBe(st0 - 10);
    d.state.player.stamina = 0;
    stepUntil(d, (x) => x.state.player.action.kind === 'idle');
    d.state.player.stamina = 0;
    d.state.player.lastSpendFrame = d.state.frame;
    stepDuel(d, { light: true });
    expect(d.state.player.action.kind).toBe('idle');
    expect(lastOf(d, 'info')!.text).toContain('NO STAMINA');
  });
});

// ----------------------------------------------------------------------------- hits

describe('duel engine: hits & judgements', () => {
  it('HIT IN STARTUP: attacking into the active frames is unsafe', () => {
    const d = duel();
    pressAtEnemyFrame(d, 20, { light: true });
    stepUntil(d, (x) => x.state.player.hp < x.state.player.maxHp);
    expect(lastOf(d, 'player_hurt')!.text).toBe('HIT IN STARTUP f4 — UNSAFE! (−100)');
    expect(d.state.player.action.kind).toBe('hitstun');
    expect(getDuelTelemetry(d).hitsTakenByPhase.startup).toBe(1);
  });

  it('hyper armor absorbs the flinch', () => {
    const d = duel();
    pressAtEnemyFrame(d, 16, { heavy: true });
    stepUntil(d, (x) => x.state.player.hp < x.state.player.maxHp);
    expect(lastOf(d, 'player_hurt')!.text).toBe('HIT IN STARTUP f8 — UNSAFE! (−100) · HYPER ARMOR');
    expect(getPlayerMove(d)?.move.id).toBe('hv');
  });

  it('counter hit during the telegraph, then punished in recovery', () => {
    const d = duel();
    pressAtEnemyFrame(d, 8, { light: true });
    stepUntil(d, (x) => x.state.stats.hitsLanded > 0);
    const hit = lastOf(d, 'counter_hit')!;
    expect(hit.text).toBe('COUNTER HIT −50');
    expect(hit.playerFrame).toBe(8);
    // poise: 10 × 1.5
    expect(d.state.enemy.poise).toBe(85);
    stepUntil(d, (x) => x.state.player.hp < x.state.player.maxHp);
    expect(lastOf(d, 'player_hurt')!.text).toBe('HIT IN RECOVERY f16 — PUNISHED (−100)');
  });

  it('damage uses the shared formula (base × mult × ATK% × 100/(100+DEF))', () => {
    const d = duel({ enemy: testEnemy({ defense: 25 }), player: createPlayerStats({ attackPower: 120 }), initialEnemyWait: 1e6 });
    stepDuel(d, { light: true });
    stepUntil(d, (x) => x.state.stats.hitsLanded > 0);
    expect(d.state.stats.damageDealt).toBeCloseTo((50 * 1 * 1.2 * 100) / 125, 9);
  });

  it('poise break staggers the enemy and later hits are punishes', () => {
    const d = duel({ enemy: testEnemy({ maxPoise: 20 }), initialEnemyWait: 1e6 });
    stepDuel(d, { light: true });
    pressAtMoveFrame(d, 'l1', 14, { light: true });
    stepUntil(d, (x) => x.state.stats.poiseBreaks > 0);
    expect(lastOf(d, 'poise_break')!.text).toContain('POISE BREAK');
    expect(d.state.enemy.ai.kind).toBe('stagger');
    pressAtMoveFrame(d, 'l2', 15, { light: true });
    stepUntil(d, (x) => x.state.stats.hitsLanded >= 3);
    expect(lastOf(d, 'punish')!.text).toBe('PUNISH −50');
  });
});

// ----------------------------------------------------------------------------- enemy AI

describe('duel engine: enemy patterns', () => {
  it('boss switches to phase 2 at 50% HP and only then uses threshold patterns', () => {
    const boss = buildEnemies().find((e) => e.id === 'enm_world_boss')!;
    const p2 = new Set(boss.patterns!.filter((p) => p.phaseThresholdHpPct !== undefined).map((p) => p.id));
    const d = createDuel({ weapon: buildKatana(), enemy: boss, player: createPlayerStats(), seed: 5, playerMaxHp: 1e9, startDistance: 2 });
    const seen: string[] = [];
    const collect = (n: number) => {
      for (let i = 0; i < n; i++) for (const ev of stepDuel(d)) if (ev.type === 'telegraph' && ev.sourceId) seen.push(ev.sourceId);
    };
    collect(4000);
    expect(seen.length).toBeGreaterThan(10);
    expect(seen.some((id) => p2.has(id))).toBe(false);
    expect(d.state.enemy.phase).toBe(1);
    d.state.enemy.hp = d.state.enemy.maxHp * 0.5;
    stepDuel(d);
    expect(d.state.enemy.phase).toBe(2);
    expect(lastOf(d, 'phase')!.text).toBe('PHASE 2 — HP ≤ 50%');
    seen.length = 0;
    collect(4000);
    expect(seen.some((id) => p2.has(id))).toBe(true);
  });

  it('uses the derived fallback pattern when the enemy has none', () => {
    const d = duel({ enemy: testEnemy({ patterns: [] }) });
    stepUntil(d, (x) => x.state.enemy.ai.kind === 'attack');
    const ai = d.state.enemy.ai;
    expect(ai.kind === 'attack' && ai.patternId).toBe('enm_t_pat_fallback');
  });

  it('is deterministic: same seed + inputs ⇒ identical state', () => {
    const run = (seed: number) => {
      const d = createDuel({ weapon: buildKatana(), enemy: buildEnemies()[2], player: createPlayerStats(), seed });
      const bot = createBot({ accuracy: 0.7, seed: 11 });
      runDuel(d, 3000, (x) => botInput(bot, x));
      return JSON.stringify(d.state);
    };
    expect(run(42)).toBe(run(42));
    expect(run(42)).not.toBe(run(43));
  });
});

// ----------------------------------------------------------------------------- telemetry & bot

describe('duel engine: telemetry & autoplay', () => {
  it('telemetry counts parries, hits by phase and damage', () => {
    const d = duel();
    pressAtEnemyFrame(d, 20, { parry: true }); // perfect +0
    stepUntil(d, (x) => x.state.enemy.ai.kind === 'attack');
    pressAtEnemyFrame(d, 17, { parry: true }); // early −3 → hit during parry f7 (recovery)
    stepUntil(d, (x) => x.state.enemy.ai.kind === 'approach');
    const t = getDuelTelemetry(d);
    expect(t.parry).toMatchObject({ attempts: 2, success: 1, perfect: 1, early: 1, late: 0, successRate: 0.5, perfectRate: 0.5 });
    expect(t.attacks).toMatchObject({ faced: 2, parried: 1, hit: 1, evaded: 0, evadeRate: 0 });
    expect(t.hitsTakenByPhase).toEqual({ startup: 0, active: 0, recovery: 1, idle: 0 });
    expect(t.damageTaken).toBe(100);
    expect(t.playerHurtFrames).toEqual([{ frame: 7, count: 1 }]);
    expect(t.final).toBe(false);
    expect(getDuelTelemetry(d, true)).toMatchObject({ final: true, result: 'reset' });
  });

  it('autoplay beats the grunt with the katana', () => {
    const grunt = buildEnemies()[0];
    const d = createDuel({ weapon: buildKatana(), enemy: grunt, player: createPlayerStats(), seed: 1 });
    const bot = createBot({ accuracy: 1, seed: 1 });
    runDuel(d, 60 * 60 * 5, (x) => botInput(bot, x));
    expect(d.state.status).toBe('ended');
    expect(d.state.result).toBe('ko');
    const t = getDuelTelemetry(d);
    expect(t.final).toBe(true);
    expect(t.parry.success).toBeGreaterThan(0);
    expect(t.parry.successRate).toBe(1);
    expect(t.damageDealt).toBeGreaterThanOrEqual(grunt.maxHp);
    expect(kinds(d)).toContain('ko');
  });

  it('autoplay finishes a boss fight (dodging unguardables) with the greatsword', () => {
    const boss = buildEnemies()[3];
    const d = createDuel({ weapon: buildGreatsword(), enemy: boss, player: createPlayerStats(), seed: 2 });
    const bot = createBot({ accuracy: 0.95, seed: 2 });
    runDuel(d, 60 * 60 * 15, (x) => botInput(bot, x));
    expect(d.state.status).toBe('ended');
    expect(['ko', 'death']).toContain(d.state.result);
    expect(d.state.stats.attacksEvaded).toBeGreaterThan(0);
  });
});
