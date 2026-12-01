/**
 * Phase 4-1 duel rules (v3 data / Lab options). Every test authors the v3 data it needs on top of
 * a legacy fixture; the legacy fights themselves are pinned by duelEngine.legacy.test.ts.
 */
import { describe, expect, it } from 'vitest';
import type { EnemyAttackPattern, EnemyProfile, MoveData, WeaponArchetype } from '../../types/combat';
import {
  createChargeSettings,
  createEnemy,
  createEnemyPattern,
  createGuardSettings,
  createHitReaction,
  createHitbox,
  createHitstopSettings,
  createHurtbox,
  createHurtboxWindow,
  createMove,
  createPlayerStats,
  createWeapon,
  createWindow,
} from '../../lib/factories';
import {
  DEFAULT_JUMP,
  type DuelConfig,
  type DuelEngine,
  type DuelInput,
  type DuelLabOptions,
  type DuelLogKind,
  createDuel,
  distanceBetween,
  getDuelTelemetry,
  getGuardState,
  getPlayerHitState,
  getPlayerMove,
  hotApplyDuel,
  isEnemyInvulnerable,
  runDuel,
  stepDuel,
} from './duelEngine';
import { botInput, createBot } from './duelBot';
import { snapshotHud } from './duelRuntime';

// ----------------------------------------------------------------------------- fixtures

const blade = (start: number, end: number) =>
  createHitbox({ name: 'Blade', shape: 'capsule', startFrame: start, endFrame: end, position: [0, 1.2, 1.2], rotation: [0, 0, 90], scale: [0.2, 1.2, 0.2] });

function attack(id: string, partial: Partial<MoveData>): MoveData {
  return createMove({ id, name: id, hitstopFrames: 0, staminaCost: 10, ...partial });
}

interface WeaponOpts {
  l1?: Partial<MoveData>;
  l2?: Partial<MoveData>;
  extra?: MoveData[];
}

/** l1 → (light) l2 · l1 → (light, left) side. */
function weapon(o: WeaponOpts = {}): WeaponArchetype {
  const l1 = attack('l1', {
    totalFrames: 30,
    baseDamage: 50,
    poiseDamage: 10,
    windows: [createWindow('startup', 0, 7), createWindow('active', 8, 10), createWindow('recovery', 11, 29), createWindow('attack_cancel', 14, 24)],
    hitboxes: [blade(8, 10)],
    nextCombos: [{ id: 'k1', targetMoveId: 'l2', input: 'light' }],
    ...o.l1,
  });
  const l2 = attack('l2', {
    totalFrames: 30,
    baseDamage: 60,
    poiseDamage: 10,
    windows: [createWindow('startup', 0, 5), createWindow('active', 6, 8), createWindow('recovery', 9, 29)],
    hitboxes: [blade(6, 8)],
    nextCombos: [],
    ...o.l2,
  });
  const side = attack('side', {
    totalFrames: 30,
    baseDamage: 40,
    windows: [createWindow('startup', 0, 7), createWindow('active', 8, 10), createWindow('recovery', 11, 29)],
    hitboxes: [blade(8, 10)],
    nextCombos: [],
  });
  return createWeapon({ id: 'wpn_v3', moves: [l1, l2, side, ...(o.extra ?? [])], comboRoutes: [{ id: 'r', name: 'r', moveIds: ['l1', 'l2'] }] });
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
    damage: 100,
    poiseDamage: 20,
    motionType: 'horizontal_slash',
    ...partial,
  });
}

function enemy(partial: Partial<EnemyProfile> = {}): EnemyProfile {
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
    patterns: [pattern()],
    ...partial,
  });
}

function duel(over: Partial<DuelConfig> = {}, lab: Partial<DuelLabOptions> = {}): DuelEngine {
  return createDuel({ weapon: weapon(), enemy: enemy(), player: createPlayerStats(), seed: 1, startDistance: 1.6, initialEnemyWait: 10, lab, ...over });
}

const PASSIVE: Partial<DuelLabOptions> = { passiveEnemy: true };

function stepUntil(d: DuelEngine, pred: (d: DuelEngine) => boolean, max = 3000, input: (d: DuelEngine) => DuelInput = () => ({})): void {
  for (let i = 0; i < max; i++) {
    if (pred(d)) return;
    stepDuel(d, input(d));
  }
  throw new Error('stepUntil: condition not reached');
}

const moveId = (d: DuelEngine) => getPlayerMove(d)?.move.id ?? null;
const moveFrame = (d: DuelEngine) => getPlayerMove(d)?.frame ?? -1;
const enemyFrame = (d: DuelEngine) => (d.state.enemy.ai.kind === 'attack' ? d.state.enemy.ai.frame : -1);
const logOf = (d: DuelEngine, kind: DuelLogKind) => d.state.log.filter((l) => l.kind === kind);
const lastOf = (d: DuelEngine, kind: DuelLogKind) => [...d.state.log].reverse().find((l) => l.kind === kind);
/** The log line of the player's last landed hit (hit / counter hit / punish). */
const lastHit = (d: DuelEngine) => [...d.state.log].reverse().find((l) => l.kind === 'hit' || l.kind === 'counter_hit' || l.kind === 'punish');

/** Steps until the player's move `id` reaches `frame - 1`, then delivers `input` (move reaches `frame`). */
function pressAtMoveFrame(d: DuelEngine, id: string, frame: number, input: DuelInput): void {
  stepUntil(d, (x) => moveId(x) === id && moveFrame(x) === frame - 1);
  stepDuel(d, input);
}

/** Lands l1 on a passive enemy and returns right after the first contact. */
function landL1(d: DuelEngine): void {
  stepDuel(d, { light: true });
  stepUntil(d, (x) => x.state.stats.hitsLanded > 0, 40);
}

function digest(d: DuelEngine): string {
  return JSON.stringify({ f: d.state.frame, log: d.state.log.map((l) => [l.frame, l.kind, l.text]), hp: [d.state.player.hp, d.state.enemy.hp], st: d.state.status });
}

// ----------------------------------------------------------------------------- hit reaction

describe('v3 hit reaction on the enemy', () => {
  it('an authored flinch interrupts an idle / spacing enemy and pushes it back with the easing', () => {
    const d = duel({ weapon: weapon({ l1: { hitReaction: createHitReaction({ type: 'flinch', hitstunFrames: 20, knockbackMeters: 1, knockbackFrames: 10, knockbackEasing: 'linear' }) } }) }, PASSIVE);
    const before = distanceBetween(d);
    landL1(d);
    const ai = d.state.enemy.ai;
    expect(ai.kind).toBe('reaction');
    if (ai.kind === 'reaction') {
      expect(ai.type).toBe('flinch');
      expect(ai.stun).toBe(20);
    }
    expect(lastHit(d)!.text).toContain('FLINCH 20f');
    runDuel(d, 12);
    expect(distanceBetween(d)).toBeGreaterThan(before + 0.8);
  });

  it('ARMOR RULE: a flinch does not interrupt an attack inside [telegraphStart, activeEnd]; a stagger does', () => {
    for (const type of ['flinch', 'stagger'] as const) {
      const d = duel({ weapon: weapon({ l1: { hitReaction: createHitReaction({ type, hitstunFrames: 24, knockbackMeters: 0 }) } }) });
      stepUntil(d, (x) => enemyFrame(x) === 4);
      stepDuel(d, { light: true });
      stepUntil(d, (x) => x.state.stats.hitsLanded > 0, 40);
      const hitLine = lastHit(d)!.text;
      if (type === 'flinch') {
        expect(hitLine).toContain('ARMORED');
        expect(d.state.enemy.ai.kind).toBe('attack');
        expect(d.state.stats.armorHolds).toBe(1);
      } else {
        expect(hitLine).toContain('STAGGER 24f');
        expect(d.state.enemy.ai.kind).toBe('reaction');
        expect(d.state.stats.interrupts).toBe(1);
      }
    }
  });

  it('launch lifts the enemy and adds an invulnerable get-up; knockdown lays it down', () => {
    const d = duel({ weapon: weapon({ l1: { hitReaction: createHitReaction({ type: 'launch', hitstunFrames: 30, launchHeightMeters: 1.2, knockbackMeters: 0 }) } }) }, PASSIVE);
    landL1(d);
    runDuel(d, 15);
    expect(d.state.enemy.y ?? 0).toBeGreaterThan(0.5);
    // the last stun tick (frame === stun): landed, still hittable (a juggle there is a true combo)
    stepUntil(d, (x) => x.state.enemy.ai.kind === 'reaction' && x.state.enemy.ai.frame >= x.state.enemy.ai.stun, 60);
    expect(d.state.enemy.y ?? 0).toBe(0);
    expect(isEnemyInvulnerable(d)).toBe(false);
    // the get-up starts on the next tick
    stepDuel(d);
    expect(isEnemyInvulnerable(d)).toBe(true);
    expect(d.state.enemy.y ?? 0).toBe(0);
    expect(d.state.stats.launches).toBe(1);

    const k = duel({ weapon: weapon({ l1: { hitReaction: createHitReaction({ type: 'knockdown', hitstunFrames: 20, knockbackMeters: 0 }) } }) }, PASSIVE);
    landL1(k);
    expect(k.state.stats.knockdowns).toBe(1);
    expect(k.state.enemy.ai.kind === 'reaction' && k.state.enemy.ai.getup).toBe(24);
  });

  it('HUD stunLeft counts the last stun tick (frame === stun shows 1) and hits 0 when the enemy acts', () => {
    const d = duel({ weapon: weapon({ l1: { hitReaction: createHitReaction({ type: 'flinch', hitstunFrames: 12, knockbackMeters: 0 }) } }) }, PASSIVE);
    landL1(d);
    const stunLeft = () => snapshotHud(d).enemies[0].stunLeft;
    expect(stunLeft()).toBe(12); // contact tick / victim hitstop: all 12 stun ticks still ahead
    stepUntil(d, (x) => x.state.enemy.ai.kind === 'reaction' && x.state.enemy.ai.frame === 1, 40);
    expect(stunLeft()).toBe(12);
    stepUntil(d, (x) => x.state.enemy.ai.kind === 'reaction' && x.state.enemy.ai.frame === 12, 40);
    expect(stunLeft()).toBe(1);
    expect(snapshotHud(d).enemies[0].ai).toBe('reaction');
    stepDuel(d);
    expect(d.state.enemy.ai.kind).not.toBe('reaction');
    expect(stunLeft()).toBe(0);
  });

  it('a hit during the previous hitstun extends a TRUE COMBO', () => {
    const r = createHitReaction({ type: 'flinch', hitstunFrames: 40, knockbackMeters: 0 });
    const d = duel({ weapon: weapon({ l1: { hitReaction: r }, l2: { hitReaction: r } }) }, PASSIVE);
    landL1(d);
    pressAtMoveFrame(d, 'l1', 15, { light: true });
    stepUntil(d, (x) => x.state.stats.hitsLanded >= 2, 40);
    expect(d.state.combo?.count).toBe(2);
    stepUntil(d, (x) => logOf(x, 'combo').length > 0, 120);
    expect(lastOf(d, 'combo')!.text).toContain('×2');
    expect(getDuelTelemetry(d).combo.max).toBe(2);
  });
});

// ----------------------------------------------------------------------------- hitstop

describe('v3 hitstop', () => {
  it('freeze: the world freezes min(attacker, victim), the victim keeps its own extra stop', () => {
    const d = duel({ weapon: weapon({ l1: { hitstop: createHitstopSettings({ hitstopFrames: 0 }, { attackerFrames: 2, victimFrames: 8, mode: 'freeze' }) } }) }, PASSIVE);
    landL1(d);
    expect(d.state.freeze).toBe(2);
    expect(d.state.enemy.stop?.left).toBe(6);
    expect(d.state.player.stop).toBeFalsy();
  });

  it('slow: each fighter gets its own slowed clock', () => {
    const d = duel({ weapon: weapon({ l1: { hitstop: createHitstopSettings({ hitstopFrames: 0 }, { attackerFrames: 6, victimFrames: 10, mode: 'slow', slowScale: 0.25 }) } }) }, PASSIVE);
    landL1(d);
    expect(d.state.freeze).toBe(0);
    expect(d.state.player.stop).toMatchObject({ mode: 'slow', left: 6, scale: 0.25 });
    expect(d.state.enemy.stop).toMatchObject({ mode: 'slow', left: 10, scale: 0.25 });
  });

  it('feel.hitstopScale scales authored hitstop', () => {
    const d = duel(
      { weapon: weapon({ l1: { hitstop: createHitstopSettings({ hitstopFrames: 0 }, { attackerFrames: 8, victimFrames: 8 }) } }), feel: { shakeScale: 1, flashScale: 1, hitstopScale: 0.5, rumbleScale: 1, slowMoScale: 1 } },
      PASSIVE,
    );
    landL1(d);
    expect(d.state.freeze).toBe(4);
  });

  it('pattern hitstopFrames / playerHitstunFrames / knockbackMeters apply in reverse on the player', () => {
    const d = duel({ enemy: enemy({ patterns: [pattern({ hitstopFrames: 5, playerHitstunFrames: 40, knockbackMeters: 1 })] }) });
    const before = distanceBetween(d);
    stepUntil(d, (x) => x.state.player.action.kind === 'hitstun');
    expect(d.state.freeze).toBe(5);
    const a = d.state.player.action;
    expect(a.kind === 'hitstun' && a.total).toBe(40);
    runDuel(d, 20);
    expect(distanceBetween(d)).toBeGreaterThan(before + 0.6);
  });
});

// ----------------------------------------------------------------------------- cancels

describe('v3 cancel rules', () => {
  const onHitWeapon = () => weapon({ l1: { windows: [createWindow('startup', 0, 7), createWindow('active', 8, 10), createWindow('recovery', 11, 29), { ...createWindow('attack_cancel', 14, 24), condition: 'on_hit' }] } });

  it('an on_hit cancel works after a hit', () => {
    const d = duel({ weapon: onHitWeapon() }, PASSIVE);
    landL1(d);
    expect(getPlayerHitState(d)).toBe('hit');
    pressAtMoveFrame(d, 'l1', 15, { light: true });
    expect(moveId(d)).toBe('l2');
  });

  it('and is refused on a whiff (the move keeps playing)', () => {
    const d = duel({ weapon: onHitWeapon(), startDistance: 8 }, PASSIVE);
    stepDuel(d, { light: true });
    pressAtMoveFrame(d, 'l1', 15, { light: true });
    expect(getPlayerHitState(d)).toBe('none');
    expect(moveId(d)).toBe('l1');
    runDuel(d, 6);
    expect(moveId(d)).toBe('l1');
  });

  it('link direction: a directional link beats the `any` link only with that stick', () => {
    const w = weapon();
    w.moves[0].nextCombos.push({ id: 'k_side', targetMoveId: 'side', input: 'light', direction: 'left' });
    const a = duel({ weapon: w }, PASSIVE);
    stepDuel(a, { light: true });
    pressAtMoveFrame(a, 'l1', 15, { light: true, stick: { x: -1, y: 0 } });
    expect(moveId(a)).toBe('side');
    const b = duel({ weapon: w }, PASSIVE);
    stepDuel(b, { light: true });
    pressAtMoveFrame(b, 'l1', 15, { light: true, stick: { x: 0, y: 0 } });
    expect(moveId(b)).toBe('l2');
  });

  it('move_cancel ends the move on a stick input; jump_cancel allows a jump', () => {
    const w = weapon({ l1: { windows: [createWindow('startup', 0, 7), createWindow('active', 8, 10), createWindow('recovery', 11, 29), createWindow('move_cancel', 16, 29), createWindow('jump_cancel', 12, 29)] } });
    const d = duel({ weapon: w }, PASSIVE);
    stepDuel(d, { light: true });
    pressAtMoveFrame(d, 'l1', 13, { stick: { x: 0, y: 1 } });
    expect(moveId(d)).toBe('l1'); // before the move_cancel window
    stepUntil(d, (x) => moveId(x) !== 'l1', 10, () => ({ stick: { x: 0, y: 1 } }));
    expect(d.state.player.action.kind).toBe('idle');

    const j = duel({ weapon: w }, PASSIVE);
    stepDuel(j, { light: true });
    pressAtMoveFrame(j, 'l1', 13, { jump: true });
    expect(moveId(j)).toBe(DEFAULT_JUMP.id);
  });

  it('per-move input buffer: 0 drops an early press, 20 keeps it until the cancel window', () => {
    for (const [buf, expected] of [
      [0, 'l1'],
      [20, 'l2'],
    ] as const) {
      const d = duel({ weapon: weapon({ l1: { inputBufferFrames: buf } }) }, PASSIVE);
      stepDuel(d, { light: true });
      pressAtMoveFrame(d, 'l1', 3, { light: true });
      stepUntil(d, (x) => moveFrame(x) >= 16 || moveId(x) !== 'l1', 40);
      expect(moveId(d)).toBe(expected);
    }
  });
});

// ----------------------------------------------------------------------------- charge

describe('v3 charge', () => {
  it('holding the button pauses at holdFrame and scales the damage', () => {
    const charge = createChargeSettings({ holdFrame: 6, maxHoldFrames: 30, damageScaleMax: 2, poiseScaleMax: 1, staminaPerSec: 0 });
    const dealt = (hold: boolean) => {
      const d = duel({ weapon: weapon({ l1: { charge } }) }, PASSIVE);
      stepDuel(d, { light: true, held: { light: true, heavy: false, guard: false } });
      if (!hold) stepDuel(d, { held: { light: false, heavy: false, guard: false } });
      stepUntil(d, (x) => x.state.stats.hitsLanded > 0, 80);
      return { dmg: getDuelTelemetry(d).damageDealt, charges: d.state.stats.charges, log: logOf(d, 'charge').length };
    };
    const tap = dealt(false);
    const full = dealt(true);
    expect(tap.dmg).toBe(50);
    expect(full.dmg).toBe(100);
    expect(full.charges).toBe(1);
  });
});

// ----------------------------------------------------------------------------- guard

describe('v3 guard', () => {
  const guarded = (g = createGuardSettings({ stabilityPct: 50, chipDamagePct: 10, startupFrames: 4 }), p: Partial<EnemyAttackPattern> = {}) =>
    duel({ player: createPlayerStats({ guard: g }), enemy: enemy({ patterns: [pattern(p)] }) });
  const HOLD: DuelInput = { held: { light: false, heavy: false, guard: true } };

  it('holding guard blocks a frontal strike: stamina × (1 − stability), chip damage, blockstun', () => {
    const d = guarded();
    stepDuel(d, HOLD);
    runDuel(d, 4);
    expect(getGuardState(d)).toBe('raised');
    const st0 = d.state.player.stamina;
    stepUntil(d, (x) => logOf(x, 'blocked').length > 0);
    expect(d.state.player.hp).toBe(d.state.player.maxHp - 10);
    expect(st0 - d.state.player.stamina).toBeCloseTo(10, 5);
    expect(d.state.player.action.kind).toBe('blockstun');
    expect(getDuelTelemetry(d).guard.blocks).toBe(1);
  });

  it('a strike that empties the stamina breaks the guard into a long stagger', () => {
    const d = guarded(undefined, { guardStaminaDamage: 1000 });
    stepDuel(d, HOLD);
    stepUntil(d, (x) => logOf(x, 'guard_break').length > 0);
    const a = d.state.player.action;
    expect(a.kind).toBe('hitstun');
    expect(a.kind === 'hitstun' && a.guardBreak).toBe(true);
    expect(getGuardState(d)).toBe('broken');
  });

  it('no player.guard = the guard button does nothing (legacy)', () => {
    const d = duel();
    stepDuel(d, HOLD);
    stepUntil(d, (x) => x.state.player.action.kind === 'hitstun');
    expect(logOf(d, 'blocked')).toHaveLength(0);
  });
});

// ----------------------------------------------------------------------------- hurtboxes / targeting

describe('v3 hurtboxes and tracking', () => {
  it('an enemy weak point multiplies the damage', () => {
    const head = createHurtbox({ id: 'head', name: 'Head', shape: 'sphere', position: [0, 1.2, 0], scale: [0.4, 0.4, 0.4], damageMultiplier: 2 });
    const body = createHurtbox({ id: 'body', name: 'Body' });
    const d = duel({ enemy: enemy({ hurtboxes: [body, head] }) }, PASSIVE);
    landL1(d);
    expect(getDuelTelemetry(d).damageDealt).toBe(100);
    expect(lastHit(d)!.text).toContain('WEAK POINT');
  });

  it('a sidestep after trackUntilFrame makes a committed strike whiff', () => {
    // A thrust is narrow: once committed, an 18f strafe (~0.96 m) leaves its line.
    const p = pattern({ motionType: 'thrust', trackUntilFrame: 5, turnRateDegPerSec: 720 });
    const side = (x: DuelEngine) => ({ stick: enemyFrame(x) >= 6 ? { x: 1, y: 0 } : { x: 0, y: 0 } });
    const d = duel({ enemy: enemy({ patterns: [p] }) });
    stepUntil(d, (x) => enemyFrame(x) === 40, 3000, side);
    expect(d.state.player.hp).toBe(d.state.player.maxHp);
    expect(logOf(d, 'sidestep').length).toBe(1);

    // Same input against a legacy (tracking until activeStart) pattern still connects.
    const legacy = duel({ enemy: enemy({ patterns: [pattern({ motionType: 'thrust' })] }) });
    stepUntil(legacy, (x) => enemyFrame(x) === 40, 3000, side);
    expect(legacy.state.player.hp).toBeLessThan(legacy.state.player.maxHp);
  });

  it('a low-profile hurtbox window ducks under a high strike', () => {
    const w = weapon({ l1: { hurtboxWindows: [createHurtboxWindow({ startFrame: 0, endFrame: 29, heightScale: 0.3, radiusScale: 1 })] } });
    const d = duel({ weapon: w });
    stepUntil(d, (x) => enemyFrame(x) === 10);
    stepDuel(d, { light: true });
    expect(moveId(d)).toBe('l1');
    stepUntil(d, (x) => enemyFrame(x) === 40 || x.state.enemy.ai.kind !== 'attack');
    expect(d.state.player.hp).toBe(d.state.player.maxHp);
    expect(lastOf(d, 'evade')!.text).toBe('LOW PROFILE — UNDER THE STRIKE');
    expect(getDuelTelemetry(d).evades.lowProfile).toBe(1);
  });
});

// ----------------------------------------------------------------------------- lab conditions

describe('v3 lab conditions', () => {
  it('input latency delays a press by n frames and logs it', () => {
    const d = duel({}, { ...PASSIVE, inputLatencyFrames: 4 });
    stepDuel(d, { light: true });
    runDuel(d, 3);
    expect(moveId(d)).toBeNull();
    stepDuel(d);
    expect(moveId(d)).toBe('l1');
    expect(lastOf(d, 'input')!.text).toBe('INPUT +4f LATE — light');
  });

  it('sampling at 20 fps only reads inputs on every third tick', () => {
    const d = duel({}, { ...PASSIVE, previewFps: 20 });
    runDuel(d, 1); // t=0 consumed
    stepDuel(d, { light: true }); // t=1: not a sample tick
    expect(moveId(d)).toBeNull();
    stepDuel(d); // t=2
    expect(moveId(d)).toBeNull();
    stepDuel(d); // t=3: sample
    expect(moveId(d)).toBe('l1');
  });

  it('is deterministic with latency + fps + drops (bot fight twice) and differs from the clean run', () => {
    const run = (lab: Partial<DuelLabOptions>) => {
      const d = createDuel({ weapon: weapon(), enemy: enemy(), player: createPlayerStats(), seed: 3, lab });
      const bot = createBot({ accuracy: 0.8, seed: 99 });
      runDuel(d, 3000, (x) => botInput(bot, x));
      return digest(d);
    };
    const lab = { inputLatencyFrames: 3, previewFps: 30 as const, frameDropPct: 20, sweepHits: false, dropSeed: 7 };
    expect(run(lab)).toBe(run(lab));
    expect(run(lab)).not.toBe(run({}));
  });

  it('passive enemy never attacks; infinite HP keeps both fighters alive', () => {
    const p = duel({}, { passiveEnemy: true });
    runDuel(p, 900);
    expect(getDuelTelemetry(p).attacks.faced).toBe(0);

    const inf = duel({ enemy: enemy({ patterns: [pattern({ damage: 400 })] }) }, { infiniteHp: true });
    runDuel(inf, 2400);
    expect(inf.state.status).toBe('running');
    expect(inf.state.player.hp).toBeGreaterThanOrEqual(1);
    expect(getDuelTelemetry(inf).attacks.hit).toBeGreaterThan(3);
  });

  it('hot apply: safe edits apply to the running fight, unsafe ones are refused', () => {
    const d = duel();
    runDuel(d, 5);
    const harder = { ...d.config, enemy: enemy({ patterns: [pattern({ damage: 250 })] }) };
    expect(hotApplyDuel(d, harder)).toEqual({ ok: true });
    stepUntil(d, (x) => x.state.player.action.kind === 'hitstun');
    expect(d.state.player.hp).toBe(d.state.player.maxHp - 250);
    const other = { ...d.config, weapon: { ...weapon(), id: 'wpn_other' } };
    expect(hotApplyDuel(d, other).ok).toBe(false);
  });
});
