/**
 * The studio's damage numbers for the Unreal plugin's damage test (`-DamageTest`, CombatForgeDamageTest.cpp).
 *
 * Each case is one hit of a feel_showcase move on a victim, with the health / poise / stamina the victim must lose in
 * Unreal: computeHitDamage / computeHitPoise (src/lib/combatMath.ts) with the Duel's charge scale, weak-point multiplier
 * (src/lib/hurtbox.ts testHitboxAgainstHurtboxes), training guard and player guard (src/features/duel/duelEngine.ts). The
 * engine reads `damage.cfdamage.json` from unreal/Fixtures/feel_showcase and compares what the victim's attributes
 * actually lost; src/test/ue5Data.test.ts checks that the checked-in file equals what this module computes today, so the
 * studio and the plugin test cannot drift apart.
 */
import type { CombatProject, EnemyProfile, HitboxVolume, MoveData, PlayerStats } from '../../types/combat';
import { computeHitDamage, computeHitPoise, getRootMoves } from '../../lib/combatMath';
import { testHitboxAgainstHurtboxes } from '../../lib/hurtbox';
import { POISE_REGEN_DELAY_FRAMES, STAGGER_FRAMES } from '../duel/duelEngine';
import { compileUEData } from './ueData';

export const UE_DAMAGE_FORMAT = 'combatforge.damage.v1';
export const UE_DAMAGE_FILENAME = 'damage.cfdamage.json';

export interface UEDamageCase {
  id: string;
  moveId: string;
  hitboxId: string;
  /** Attack power of the attacker (percent); the project's player.attackPower unless the case changes it. */
  attackPower: number;
  victim: { kind: 'enemy'; enemyId: string } | { kind: 'player' };
  /** forced: the move's predicted contact; geometry: the hitbox against the victim's hurtboxes at `distanceCm` (no root motion). */
  contact: 'forced' | 'geometry';
  /** Victim feet distance along the attacker's facing, cm; the victim faces the attacker. */
  distanceCm: number;
  /** 0 = no hold, 1 = held to maxHoldFrames. */
  charge: number;
  /** none, or raised (a training guard for an enemy, the player's guard for the player). */
  guard: 'none' | 'raised';
  /**
   * What the victim's attributes lose on the contact tick. poiseDamage is the studio's poise damage of the hit; poise is
   * what the pool loses (capped by the pool, the Duel's max(0, poise - amount); a player has no poise pool).
   */
  expect: { health: number; poise: number; poiseDamage: number; stamina: number; hurtMultiplier: number };
}

export interface UEDamageExpectations {
  format: typeof UE_DAMAGE_FORMAT;
  exportId: string;
  constants: {
    /** duelEngine STAGGER_FRAMES: a poise break lasts this many ticks, then poise refills. */
    poiseBreakTicks: number;
    /** duelEngine POISE_REGEN_DELAY_FRAMES: poise regenerates this many ticks after the last poise damage. */
    poiseRegenDelayTicks: number;
    staminaRegenPerSec: number;
    /** round(player.staminaRegenDelaySec x 60). */
    staminaRegenDelayTicks: number;
  };
  enemies: { id: string; maxHp: number; maxPoise: number; poiseRegenPerSec: number; defense: number }[];
  cases: UEDamageCase[];
}

const DEFAULT_DISTANCE_CM = 160;
const r6 = (v: number) => Math.round(v * 1e6) / 1e6;

function chargeScale(max: number | undefined): number {
  const v = typeof max === 'number' && Number.isFinite(max) ? max : 1;
  return Math.min(5, Math.max(1, v));
}

/** The first move (and hitbox, distance) whose hitbox reaches `enemy`'s strongest weak point first, as the Duel tests it. */
function findWeakPointHit(moves: MoveData[], enemy: EnemyProfile): { move: MoveData; hb: HitboxVolume; distanceCm: number; mult: number } | null {
  const vols = enemy.hurtboxes ?? [];
  const top = Math.max(1, ...vols.map((v) => v.damageMultiplier ?? 1));
  if (top <= 1) return null;
  for (const move of moves) {
    for (const hb of move.hitboxes) {
      for (let cm = 100; cm <= 250; cm += 5) {
        const r = testHitboxAgainstHurtboxes(hb, vols, { position: [0, 0, cm / 100], yawDeg: 180 });
        if (r.best && r.best.damageMultiplier === top) return { move, hb, distanceCm: cm, mult: top };
      }
    }
  }
  return null;
}

export function buildDamageExpectations(project: CombatProject): UEDamageExpectations {
  const data = compileUEData(project);
  const player: PlayerStats = project.player;
  const moves = project.weapons.flatMap((w) => w.moves);
  const jab = getRootMoves(project.weapons[0])[0] ?? moves.find((m) => m.hitboxes.length > 0)!;
  const jabHb = jab.hitboxes[0];
  const charged = moves.find((m) => m.charge && m.hitboxes.length > 0) ?? null;
  const cases: UEDamageCase[] = [];
  const pool = (c: Omit<UEDamageCase, 'expect'>) => {
    if (c.victim.kind === 'player') return 0;
    const id = c.victim.enemyId;
    return Math.max(0, project.enemies.find((e) => e.id === id)?.maxPoise ?? 0);
  };
  const add = (c: Omit<UEDamageCase, 'expect'>, health: number, poise: number, stamina = 0, hurtMultiplier = 1) =>
    cases.push({
      ...c,
      expect: { health: r6(health), poise: r6(Math.min(pool(c), poise)), poiseDamage: r6(poise), stamina: r6(stamina), hurtMultiplier },
    });
  const base = { attackPower: player.attackPower, contact: 'forced' as const, distanceCm: DEFAULT_DISTANCE_CM, charge: 0, guard: 'none' as const };

  for (const enemy of project.enemies) {
    const victim = { kind: 'enemy' as const, enemyId: enemy.id };
    const ctx = { player, enemy };
    add({ ...base, id: `hit_${enemy.id}`, moveId: jab.id, hitboxId: jabHb.id, victim }, computeHitDamage(jab, jabHb, ctx), computeHitPoise(jab, jabHb));
    if (charged) {
      const hb = charged.hitboxes[0];
      add(
        { ...base, id: `charged_${enemy.id}`, moveId: charged.id, hitboxId: hb.id, victim, charge: 1 },
        computeHitDamage(charged, hb, ctx) * chargeScale(charged.charge!.damageScaleMax),
        computeHitPoise(charged, hb) * chargeScale(charged.charge!.poiseScaleMax),
      );
    }
    // Duel landBlockedPlayerHit (training guard): no health damage, the guard takes computeHitPoise
    add({ ...base, id: `guarded_${enemy.id}`, moveId: jab.id, hitboxId: jabHb.id, victim, guard: 'raised' }, 0, computeHitPoise(jab, jabHb));
    const weak = findWeakPointHit(moves, enemy);
    if (weak) {
      add(
        { ...base, id: `weakpoint_${enemy.id}`, moveId: weak.move.id, hitboxId: weak.hb.id, victim, contact: 'geometry', distanceCm: weak.distanceCm },
        computeHitDamage(weak.move, weak.hb, ctx) * weak.mult,
        computeHitPoise(weak.move, weak.hb),
        0,
        weak.mult,
      );
    }
  }
  // attack power is the attacker's attribute: 150 % on the first enemy
  const first = project.enemies[0];
  if (first) {
    const strong = { ...player, attackPower: 150 };
    add(
      { ...base, id: `attack150_${first.id}`, moveId: jab.id, hitboxId: jabHb.id, victim: { kind: 'enemy', enemyId: first.id }, attackPower: 150 },
      computeHitDamage(jab, jabHb, { player: strong, enemy: first }),
      computeHitPoise(jab, jabHb),
    );
  }
  // a player victim (no defense): a clean hit, then a guarded one (Duel tryBlock: chip, guard stamina x (1 - stability))
  add({ ...base, id: 'hit_player', moveId: jab.id, hitboxId: jabHb.id, victim: { kind: 'player' } }, computeHitDamage(jab, jabHb, { player }), computeHitPoise(jab, jabHb));
  const g = player.guard;
  if (g) {
    const compiled = data.moves.find((m) => m.id === jab.id)!;
    const guardBase = compiled.reaction ? compiled.reaction.guardStaminaDamage : computeHitPoise(jab, jabHb);
    const pct = (v: number) => Math.min(100, Math.max(0, Number.isFinite(v) ? v : 0)) / 100;
    add(
      { ...base, id: 'guarded_player', moveId: jab.id, hitboxId: jabHb.id, victim: { kind: 'player' }, guard: 'raised' },
      computeHitDamage(jab, jabHb, { player }) * pct(g.chipDamagePct),
      0,
      guardBase * (1 - pct(g.stabilityPct)),
    );
  }

  return {
    format: UE_DAMAGE_FORMAT,
    exportId: data.exportId,
    constants: {
      poiseBreakTicks: STAGGER_FRAMES,
      poiseRegenDelayTicks: POISE_REGEN_DELAY_FRAMES,
      staminaRegenPerSec: r6(Math.max(0, player.staminaRegenPerSec)),
      staminaRegenDelayTicks: Math.round(Math.max(0, player.staminaRegenDelaySec) * 60),
    },
    enemies: project.enemies.map((e) => ({ id: e.id, maxHp: e.maxHp, maxPoise: e.maxPoise, poiseRegenPerSec: e.poiseRegenPerSec, defense: e.defense })),
    cases,
  };
}

export function generateDamageExpectationsFile(project: CombatProject): string {
  return `${JSON.stringify(buildDamageExpectations(project), null, 2)}\n`;
}
