import { describe, expect, it } from 'vitest';
import type { EnemyAttackPattern, EnemyProfile, MoveData, WeaponArchetype } from '../types/combat';
import { createEnemy, createEnemyPattern, createHitbox, createMove, createPlayerStats, createWeapon, createWindow } from '../lib/factories';
import {
  DEFAULT_PARRY,
  HITSTUN_FRAMES,
  INPUT_BUFFER_FRAMES,
  MAX_FIGHT_FRAMES,
  PARRY_STUN_FRAMES,
  PERFECT_PARRY_STUN_FRAMES,
  type DuelConfig,
  type DuelEngine,
  type DuelInput,
  type DuelLogKind,
  createDuel,
  getDuelTelemetry,
  getPlayerMove,
  getPlayerPhase,
  resolveTransition,
  runDuel,
  stepDuel,
} from '../features/duel/duelEngine';

/*
 * Duel engine state-machine edge cases that complement src/features/duel/duelEngine.test.ts:
 * same-frame input priority, buffer overwrite/expiry around hitstun and hitstop, parry from inside
 * an attack (cancel windows only), parry stun → punish, ripostes, stamina boundaries, unguardable
 * vs i-frames, and the ended / timeout states. Fixtures mirror the ones of duelEngine.test.ts.
 */

const blade = (start: number, end: number) =>
  createHitbox({ name: 'Blade', shape: 'capsule', startFrame: start, endFrame: end, position: [0, 1.2, 1.2], rotation: [0, 0, 90], scale: [0.2, 1.2, 0.2] });

const attack = (id: string, partial: Partial<MoveData>): MoveData => createMove({ id, name: id, hitstopFrames: 0, staminaCost: 10, ...partial });

interface WeaponOpts {
  hitstop?: number;
  /** Adds a parry move with a riposte (input 'parry' link, cancelFrame 6) into 'rip'. */
  riposte?: boolean;
}

/** l1 → (light) l2, l1 → (heavy) hv, l1 → (dodge) roll [+ parry move 'pm' → riposte 'rip']. */
function testWeapon(opts: WeaponOpts = {}): WeaponArchetype {
  const hs = opts.hitstop ?? 0;
  const l1 = attack('l1', {
    totalFrames: 30,
    baseDamage: 50,
    poiseDamage: 10,
    hitstopFrames: hs,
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
    hitstopFrames: hs,
    windows: [createWindow('startup', 0, 7), createWindow('active', 8, 10), createWindow('recovery', 11, 29), createWindow('attack_cancel', 14, 24)],
    hitboxes: [blade(8, 10)],
    nextCombos: [],
  });
  const hv = attack('hv', {
    totalFrames: 50,
    baseDamage: 100,
    poiseDamage: 30,
    staminaCost: 20,
    motionType: 'vertical_slam',
    windows: [createWindow('startup', 0, 19), createWindow('active', 20, 23), createWindow('recovery', 24, 49), createWindow('hyper_armor', 5, 23)],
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
    windows: [createWindow('startup', 0, 2), createWindow('recovery', 3, 29), createWindow('attack_cancel', 16, 29), createWindow('iframe', 3, 14)],
    hitboxes: [],
    nextCombos: [],
  });
  const moves = [l1, l2, hv, roll];
  if (opts.riposte) {
    moves.push(
      createMove({
        id: 'pm',
        name: 'Guard Parry',
        totalFrames: 30,
        staminaCost: 8,
        baseDamage: 0,
        poiseDamage: 0,
        motionType: 'horizontal_slash',
        windows: [createWindow('startup', 0, 2), createWindow('recovery', 3, 29), createWindow('attack_cancel', 20, 29)],
        hitboxes: [],
        nextCombos: [{ id: 'k_rip', targetMoveId: 'rip', input: 'parry', cancelFrame: 6 }],
      }),
      attack('rip', {
        totalFrames: 40,
        baseDamage: 150,
        poiseDamage: 0,
        windows: [createWindow('startup', 0, 5), createWindow('active', 6, 9), createWindow('recovery', 10, 39)],
        hitboxes: [blade(6, 9)],
        nextCombos: [],
      }),
    );
  }
  return createWeapon({ id: 'wpn_test', moves, comboRoutes: [{ id: 'r', name: 'r', moveIds: ['l1', 'l2'] }] });
}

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

function duel(over: Partial<DuelConfig> & { weaponOpts?: WeaponOpts } = {}): DuelEngine {
  const { weaponOpts, ...rest } = over;
  return createDuel({ weapon: testWeapon(weaponOpts), enemy: testEnemy(), player: createPlayerStats(), seed: 1, startDistance: 1.6, initialEnemyWait: 10, ...rest });
}
const calm = (over: Parameters<typeof duel>[0] = {}) => duel({ initialEnemyWait: 1e6, ...over });

function stepUntil(d: DuelEngine, pred: (d: DuelEngine) => boolean, max = 5000, input: (d: DuelEngine) => DuelInput = () => ({})): void {
  for (let i = 0; i < max; i++) {
    if (pred(d)) return;
    stepDuel(d, input(d));
  }
  throw new Error('stepUntil: condition not reached');
}

const enemyFrame = (d: DuelEngine) => (d.state.enemy.ai.kind === 'attack' ? d.state.enemy.ai.frame : -1);
const moveId = (d: DuelEngine) => getPlayerMove(d)?.move.id ?? null;
const moveFrame = (d: DuelEngine) => getPlayerMove(d)?.frame ?? -1;
const hitstunFrame = (d: DuelEngine) => (d.state.player.action.kind === 'hitstun' ? d.state.player.action.frame : -1);

function pressAtEnemyFrame(d: DuelEngine, frame: number, input: DuelInput): void {
  stepUntil(d, (x) => enemyFrame(x) === frame - 1);
  stepDuel(d, input);
}
function pressAtMoveFrame(d: DuelEngine, id: string, frame: number, input: DuelInput): void {
  stepUntil(d, (x) => moveId(x) === id && moveFrame(x) === frame - 1);
  stepDuel(d, input);
}
/** Puts the player into hitstun by attacking into the enemy's active frames ("HIT IN STARTUP"). */
function getHit(d: DuelEngine): void {
  pressAtEnemyFrame(d, 20, { light: true });
  stepUntil(d, (x) => x.state.player.action.kind === 'hitstun');
  expect(hitstunFrame(d)).toBe(0);
}

const kinds = (d: DuelEngine): DuelLogKind[] => d.state.log.map((l) => l.kind);
const lastOf = (d: DuelEngine, kind: DuelLogKind) => [...d.state.log].reverse().find((l) => l.kind === kind);

// ----------------------------------------------------------------------------- input buffer

describe('duel state machine: input buffer', () => {
  it('same-frame presses resolve by priority parry > dodge > heavy > light', () => {
    const cases: [DuelInput, string][] = [
      [{ light: true, heavy: true }, 'hv'],
      [{ light: true, heavy: true, dodge: true }, 'roll'],
      [{ light: true, dodge: true, parry: true }, DEFAULT_PARRY.id],
    ];
    for (const [input, expected] of cases) {
      const d = calm();
      stepDuel(d, input);
      expect(moveId(d), JSON.stringify(input)).toBe(expected);
    }
  });

  it('a newer press replaces the buffered one (latest intent wins)', () => {
    const d = calm();
    stepDuel(d, { light: true });
    pressAtMoveFrame(d, 'l1', 9, { light: true });
    expect(d.state.player.buffer?.action).toBe('light');
    pressAtMoveFrame(d, 'l1', 11, { heavy: true });
    expect(d.state.player.buffer).toMatchObject({ action: 'heavy', framesLeft: INPUT_BUFFER_FRAMES - 1 });
    stepUntil(d, (x) => moveId(x) !== 'l1');
    expect(moveId(d)).toBe('hv');
  });

  it(`each failed attempt costs one frame of the ${INPUT_BUFFER_FRAMES}-frame buffer`, () => {
    const d = calm();
    stepDuel(d, { light: true });
    pressAtMoveFrame(d, 'l1', 2, { light: true });
    expect(d.state.player.buffer?.framesLeft).toBe(INPUT_BUFFER_FRAMES - 1);
    stepDuel(d);
    stepDuel(d);
    expect(d.state.player.buffer?.framesLeft).toBe(INPUT_BUFFER_FRAMES - 3);
    runDuel(d, INPUT_BUFFER_FRAMES);
    expect(d.state.player.buffer).toBeNull();
    expect(moveId(d)).toBe('l1'); // never chained: the press expired before the cancel window (14)
  });

  it('hitstop freezes the buffer: a press during the freeze still chains after it', () => {
    const d = calm({ weaponOpts: { hitstop: 20 } });
    stepDuel(d, { light: true });
    stepUntil(d, (x) => x.state.stats.hitsLanded > 0);
    expect(d.state.freeze).toBe(20);
    const frozenAt = moveFrame(d);
    stepDuel(d, { heavy: true }); // pressed during the freeze
    const buffered = d.state.player.buffer!;
    expect(buffered.action).toBe('heavy');
    runDuel(d, 15);
    // nothing advanced for the player, and the buffer did not tick
    expect(moveFrame(d)).toBe(frozenAt);
    expect(d.state.player.buffer?.framesLeft).toBe(INPUT_BUFFER_FRAMES);
    stepUntil(d, (x) => moveId(x) !== 'l1');
    expect(moveId(d)).toBe('hv'); // l1 → hv heavy link at the attack-cancel start
  });
});

// ----------------------------------------------------------------------------- hitstun

describe('duel state machine: hitstun', () => {
  it(`hitstun lasts ${HITSTUN_FRAMES} frames, reports the recovery phase and clears any buffered press`, () => {
    const e = duel();
    pressAtEnemyFrame(e, 20, { light: true });
    stepUntil(e, (x) => x.state.player.hp < x.state.player.maxHp);
    expect(e.state.player.action).toMatchObject({ kind: 'hitstun', frame: 0, total: HITSTUN_FRAMES });
    expect(getPlayerPhase(e)).toBe('recovery');
    expect(e.state.player.buffer).toBeNull();
    runDuel(e, HITSTUN_FRAMES - 1);
    expect(e.state.player.action.kind).toBe('hitstun');
    stepDuel(e);
    expect(e.state.player.action.kind).toBe('idle');
  });

  it('nothing can be started from hitstun; an early dodge expires, a late one fires on the first free frame', () => {
    const early = duel();
    getHit(early);
    expect(resolveTransition(early, 'dodge')).toBeNull();
    expect(resolveTransition(early, 'parry')).toBeNull();
    stepUntil(early, (x) => hitstunFrame(x) === 4);
    stepDuel(early, { dodge: true }); // attempts at hitstun frames 5..14
    stepUntil(early, (x) => x.state.player.action.kind !== 'hitstun');
    expect(early.state.player.action.kind).toBe('idle');
    expect(early.state.player.buffer).toBeNull();

    const late = duel();
    getHit(late);
    stepUntil(late, (x) => hitstunFrame(x) === HITSTUN_FRAMES - 5);
    stepDuel(late, { dodge: true });
    expect(late.state.player.buffer?.action).toBe('dodge');
    stepUntil(late, (x) => x.state.player.action.kind !== 'hitstun');
    expect(moveId(late)).toBe('roll');
    expect(moveFrame(late)).toBe(0);
  });
});

// ----------------------------------------------------------------------------- parry state machine

describe('duel state machine: parry', () => {
  it('parry from inside an attack only through a cancel window (buffered from startup into dodge-cancel)', () => {
    const d = calm();
    stepDuel(d, { light: true });
    pressAtMoveFrame(d, 'l1', 5, { parry: true });
    expect(moveId(d)).toBe('l1');
    expect(d.state.player.buffer?.action).toBe('parry');
    // l1's earliest cancel window is DodgeCancel 12–29 → the parry starts there
    stepUntil(d, (x) => moveId(x) !== 'l1');
    expect(moveId(d)).toBe(DEFAULT_PARRY.id);
    expect(d.state.player.action.kind === 'move' && d.state.player.action.via).toBe('parry');
    // the parry was a whiff (no attack in progress): no judgement was logged
    expect(d.state.stats.parryAttempts).toBe(0);
  });

  it(`a parry stuns the enemy (${PARRY_STUN_FRAMES}f normal, ${PERFECT_PARRY_STUN_FRAMES}f perfect) and follow-up hits are punishes`, () => {
    const normal = duel({ enemy: testEnemy({ patterns: [testPattern({ activeStart: 28, activeEnd: 31 })] }) });
    pressAtEnemyFrame(normal, 25, { parry: true });
    expect(normal.state.enemy.ai).toMatchObject({ kind: 'parried', total: PARRY_STUN_FRAMES });

    const d = duel();
    pressAtEnemyFrame(d, 21, { parry: true });
    expect(d.state.enemy.ai).toMatchObject({ kind: 'parried', frame: 0, total: PERFECT_PARRY_STUN_FRAMES });
    // light pressed right away: buffered until DEFAULT_PARRY's attack-cancel window (f10)
    stepDuel(d, { light: true });
    stepUntil(d, (x) => moveId(x) === 'l1');
    expect(d.state.enemy.ai.kind).toBe('parried');
    stepUntil(d, (x) => x.state.stats.hitsLanded > 0);
    expect(lastOf(d, 'punish')!.text).toBe('PUNISH −50');
    expect(d.state.stats.punishes).toBe(1);
    // the stun ends into an approach with a short wait
    stepUntil(d, (x) => x.state.enemy.ai.kind !== 'parried');
    expect(d.state.enemy.ai).toMatchObject({ kind: 'approach', wait: 18 });
  });

  it('a successful parry opens the riposte link; a whiffed parry does not', () => {
    const d = duel({ weaponOpts: { riposte: true } });
    expect(d.moves.parry.id).toBe('pm');
    pressAtEnemyFrame(d, 21, { parry: true });
    expect(d.state.player.action.kind === 'move' && d.state.player.action.parry).toBe('perfect');
    pressAtMoveFrame(d, 'pm', 4, { light: true }); // riposte opens at the link's cancelFrame 6
    stepUntil(d, (x) => moveId(x) !== 'pm');
    expect(moveId(d)).toBe('rip');
    expect(d.state.player.action.kind === 'move' && d.state.player.action.via).toBe('link');
    stepUntil(d, (x) => x.state.stats.hitsLanded > 0);
    expect(lastOf(d, 'punish')!.text).toBe('PUNISH −150');

    const whiff = calm({ weaponOpts: { riposte: true } });
    stepDuel(whiff, { parry: true });
    expect(moveId(whiff)).toBe('pm');
    pressAtMoveFrame(whiff, 'pm', 6, { light: true });
    expect(moveId(whiff)).toBe('pm'); // no riposte without a successful parry; attack-cancel only opens at 20
    runDuel(whiff, INPUT_BUFFER_FRAMES);
    expect(whiff.state.player.buffer).toBeNull();
    expect(moveId(whiff)).toBe('pm');
  });

  it('a parry started after the active frames is not judged at all (plain whiff, no stats)', () => {
    const d = duel();
    // the idle player eats the strike at enemy f24 → hitstun until enemy f46; parry buffered from f40
    pressAtEnemyFrame(d, 40, { parry: true });
    expect(d.state.player.action.kind).toBe('hitstun');
    stepUntil(d, (x) => moveId(x) !== null);
    expect(moveId(d)).toBe(DEFAULT_PARRY.id);
    expect(enemyFrame(d)).toBeGreaterThan(29);
    expect(d.state.stats.parryAttempts).toBe(0);
    expect(kinds(d).some((k) => k.startsWith('parry') || k === 'perfect_parry')).toBe(false);
  });
});

// ----------------------------------------------------------------------------- dodge vs unguardable

describe('duel state machine: dodge', () => {
  it('i-frames evade an unguardable attack (the only answer to it)', () => {
    const d = duel({ enemy: testEnemy({ patterns: [testPattern({ unguardable: true })] }) });
    pressAtEnemyFrame(d, 21, { dodge: true });
    expect(moveId(d)).toBe('roll');
    stepUntil(d, (x) => x.state.enemy.ai.kind === 'approach');
    expect(lastOf(d, 'evade')!.text).toBe('I-FRAME EVADE');
    expect(d.state.player.hp).toBe(d.state.player.maxHp);
    expect(getDuelTelemetry(d).attacks).toMatchObject({ faced: 1, evaded: 1, parried: 0, hit: 0 });
    expect(d.state.stats.parryUnguardable).toBe(0);
  });

  it('a dodge from inside an attack needs its dodge-cancel window or the dodge link', () => {
    const d = calm();
    stepDuel(d, { light: true });
    expect(resolveTransition(d, 'dodge')).toBeNull(); // l1 frame 0: startup, no window, link start = 12
    stepUntil(d, (x) => moveFrame(x) === 12);
    expect(resolveTransition(d, 'dodge')?.id).toBe('roll');
  });
});

// ----------------------------------------------------------------------------- stamina

describe('duel state machine: stamina boundaries', () => {
  it('any positive stamina allows a move (it clamps at 0); exactly 0 blocks it', () => {
    const d = calm();
    d.state.player.stamina = 10; // exactly l1's cost
    stepDuel(d, { light: true });
    expect(moveId(d)).toBe('l1');
    expect(d.state.player.stamina).toBe(0);

    const e = calm();
    e.state.player.stamina = 3; // less than the cost but > 0
    stepDuel(e, { light: true });
    expect(moveId(e)).toBe('l1');
    expect(e.state.player.stamina).toBe(0);

    const f = calm();
    f.state.player.stamina = 0;
    f.state.player.lastSpendFrame = 0;
    stepDuel(f, { dodge: true });
    expect(f.state.player.action.kind).toBe('idle');
    expect(lastOf(f, 'info')!.text).toBe('NO STAMINA — Roll blocked');
    expect(f.state.player.buffer).toBeNull(); // the press is consumed, not retried
  });

  it('a blocked press logs NO STAMINA at most once per 30 frames', () => {
    const d = calm({ player: createPlayerStats({ staminaRegenPerSec: 0 }) });
    d.state.player.stamina = 0;
    for (let i = 0; i < 40; i++) stepDuel(d, { light: true });
    expect(kinds(d).filter((k) => k === 'info')).toHaveLength(2);
  });

  it('stamina regenerates only after the regen delay', () => {
    const player = createPlayerStats({ staminaRegenPerSec: 60, staminaRegenDelaySec: 0.5 });
    const d = calm({ player });
    stepDuel(d, { light: true });
    const after = d.state.player.stamina;
    runDuel(d, 29);
    expect(d.state.player.stamina).toBe(after);
    runDuel(d, 2);
    expect(d.state.player.stamina).toBeGreaterThan(after);
  });
});

// ----------------------------------------------------------------------------- end states

describe('duel state machine: end states', () => {
  it('after a K.O. the duel ignores inputs and returns no events', () => {
    const d = calm({ enemy: testEnemy({ maxHp: 40 }) });
    stepDuel(d, { light: true });
    stepUntil(d, (x) => x.state.status === 'ended');
    expect(d.state.result).toBe('ko');
    expect(d.state.enemy.ai.kind).toBe('dead');
    const snapshot = JSON.stringify(d.state);
    for (const input of [{ light: true }, { heavy: true }, { dodge: true }, { parry: true }] as DuelInput[]) expect(stepDuel(d, input)).toEqual([]);
    expect(runDuel(d, 100, () => ({ light: true }))).toEqual([]);
    expect(JSON.stringify(d.state)).toBe(snapshot);
    expect(getDuelTelemetry(d)).toMatchObject({ final: true, result: 'ko' });
  });

  it('player death ends the fight with result "death" and a dead action', () => {
    const d = duel({ playerMaxHp: 100 });
    stepUntil(d, (x) => x.state.status === 'ended');
    expect(d.state.result).toBe('death');
    expect(d.state.player.action.kind).toBe('dead');
    expect(lastOf(d, 'death')!.text).toMatch(/^YOU DIED — \d+\.\d s$/);
    expect(stepDuel(d, { dodge: true })).toEqual([]);
  });

  it(`the fight times out after MAX_FIGHT_FRAMES (${MAX_FIGHT_FRAMES})`, () => {
    const d = calm();
    d.state.frame = MAX_FIGHT_FRAMES - 3;
    runDuel(d, 2);
    expect(d.state.status).toBe('running');
    stepDuel(d);
    expect(d.state.status).toBe('ended');
    expect(d.state.result).toBe('timeout');
    expect(lastOf(d, 'info')!.text).toBe(`TIME OUT — ${(MAX_FIGHT_FRAMES / 60).toFixed(1)} s`);
    expect(getDuelTelemetry(d)).toMatchObject({ final: true, result: 'timeout' });
  });
});
