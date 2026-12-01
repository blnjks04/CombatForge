/**
 * Duel bot fights: the Duel Arena's autoplay without a screen. One fight = `createDuel` with the config the Duel tab
 * builds (weapon, enemy, player, project feel options and player hurtboxes, enemy count, seed, Lab conditions with
 * dropSeed = seed) + the autoplay bot (`createBot`, seed `botSeedFor(seed)`), stepped with `stepDuel` until the fight
 * ends — exactly what `duelRuntime` does per frame when autoplay is on. Same seed and inputs ⇒ same result.
 */
import { z } from 'zod';
import type { CombatProject, EnemyProfile, WeaponArchetype } from '../../types/combat';
import { DUEL_FPS, MAX_FIGHT_FRAMES, createDuel, getDuelTelemetry, stepDuel, type DuelLabOptions, type DuelTelemetry } from '../../features/duel/duelEngine';
import { botInput, botSeedFor, createBot } from '../../features/duel/duelBot';
import { defineTool, type ToolModule } from '../toolkit';
import { requireEnemy, requireWeapon } from '../lookup';

export interface BotFightOptions {
  weapon: WeaponArchetype;
  enemy: EnemyProfile;
  seed: number;
  accuracy: number;
  enemyCount?: number;
  maxFrames?: number;
  lab?: Partial<Omit<DuelLabOptions, 'dropSeed'>>;
}

export interface BotFight {
  seed: number;
  telemetry: DuelTelemetry;
  /** The fight hit maxFrames before the engine's own end (K.O., death or the 15 min time-out). */
  capped: boolean;
}

/** One autoplay fight, headless. */
export function runBotFight(project: CombatProject, o: BotFightOptions): BotFight {
  const d = createDuel({
    weapon: o.weapon,
    enemy: o.enemy,
    player: project.player,
    feel: project.feelOptions ?? null,
    playerHurtboxes: project.playerHurtboxes,
    enemyCount: o.enemyCount ?? 1,
    seed: o.seed,
    lab: { ...(o.lab ?? {}), dropSeed: o.seed },
  });
  const bot = createBot({ accuracy: o.accuracy, seed: botSeedFor(o.seed) });
  const max = Math.min(o.maxFrames ?? MAX_FIGHT_FRAMES, MAX_FIGHT_FRAMES);
  for (let i = 0; i < max && d.state.status === 'running'; i++) stepDuel(d, botInput(bot, d));
  return { seed: o.seed, telemetry: getDuelTelemetry(d), capped: d.state.status === 'running' };
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const r2 = (v: number | null) => (v === null ? null : Math.round(v * 100) / 100);

/** Aggregates N fights into the numbers an agent decides on. */
export function summarizeFights(fights: BotFight[]) {
  const t = fights.map((f) => f.telemetry);
  const ko = fights.filter((f) => f.telemetry.result === 'ko');
  const avg = (sel: (x: DuelTelemetry) => number) => r2(mean(t.map(sel)));
  const sum = (sel: (x: DuelTelemetry) => number) => t.reduce((a, x) => a + sel(x), 0);
  const ttk = ko.map((f) => f.telemetry.seconds);
  return {
    fights: fights.length,
    wins: ko.length,
    deaths: t.filter((x) => x.result === 'death').length,
    timeouts: t.filter((x) => x.result === 'timeout').length + fights.filter((f) => f.capped).length,
    winRate: r2(fights.length ? ko.length / fights.length : 0),
    ttkSec: { mean: r2(mean(ttk)), median: r2(median(ttk)), min: ttk.length ? r2(Math.min(...ttk)) : null, max: ttk.length ? r2(Math.max(...ttk)) : null },
    fightSec: { mean: avg((x) => x.seconds) },
    damageDealt: { mean: avg((x) => x.damageDealt), total: r2(sum((x) => x.damageDealt)) },
    damageTaken: { mean: avg((x) => x.damageTaken), total: r2(sum((x) => x.damageTaken)) },
    playerHpPctEnd: { mean: avg((x) => x.playerHpPct) },
    enemyHpPctEnd: { mean: avg((x) => x.enemyHpPct) },
    hitsLanded: { mean: avg((x) => x.hitsLanded), total: sum((x) => x.hitsLanded) },
    counterHits: sum((x) => x.counterHits),
    punishes: sum((x) => x.punishes),
    poiseBreaks: sum((x) => x.poiseBreaks),
    combo: { max: Math.max(0, ...t.map((x) => x.combo.max)), trueCombos: sum((x) => x.combo.trueCombos) },
    parry: { attempts: sum((x) => x.parry.attempts), success: sum((x) => x.parry.success), perfect: sum((x) => x.parry.perfect), early: sum((x) => x.parry.early), late: sum((x) => x.parry.late) },
    enemyAttacks: { faced: sum((x) => x.attacks.faced), parried: sum((x) => x.attacks.parried), evaded: sum((x) => x.attacks.evaded), hit: sum((x) => x.attacks.hit), whiffed: sum((x) => x.attacks.whiffed) },
    hitsTakenByPhase: {
      startup: sum((x) => x.hitsTakenByPhase.startup),
      active: sum((x) => x.hitsTakenByPhase.active),
      recovery: sum((x) => x.hitsTakenByPhase.recovery),
      idle: sum((x) => x.hitsTakenByPhase.idle),
    },
    guard: { blocks: sum((x) => x.guard.blocks), guardBreaks: sum((x) => x.guard.guardBreaks), chipDamage: r2(sum((x) => x.guard.chipDamage)), enemyBlocks: sum((x) => x.guard.enemyBlocks) },
    reactions: { interrupts: sum((x) => x.reactions.interrupts), armorHolds: sum((x) => x.reactions.armorHolds), launches: sum((x) => x.reactions.launches), knockdowns: sum((x) => x.reactions.knockdowns) },
    evades: { sidestep: sum((x) => x.evades.sidestep), lowProfile: sum((x) => x.evades.lowProfile) },
    weakPointHits: sum((x) => x.weakPointHits),
    charges: sum((x) => x.charges),
    fpsMisses: { hits: sum((x) => x.fps.missedHits), strikes: sum((x) => x.fps.missedStrikes) },
  };
}

const duelRun = defineTool({
  name: 'duel_run',
  title: 'Duel Arena bot fights',
  description:
    'Runs N deterministic Duel Arena fights of a weapon against an enemy (1 : 1, or 1 : 2 / 1 : 3 copies of the enemy) with the autoplay bot playing the player (it parries / dodges with probability botAccuracy and punishes with the light combo). ' +
    'Fight i uses seed + i (same seed and data ⇒ same result, also in the web Duel tab with that seed and autoplay). The engine honours every v3 field (separate hitstop, reactions, armor rule, cancel conditions, charge, targeting, hurtboxes, guard) and 3D hit tests against the enemy hurtboxes. ' +
    'Returns aggregates: winRate (K.O. share), wins / deaths / timeouts, ttkSec of the won fights (mean / median / min / max), damage dealt / taken (mean, total), end HP %, hits landed, counter hits, punishes, poise breaks, combo max and true combos, parry and enemy-attack counts, hits taken by player phase, guard, reactions (interrupts, armor holds, launches, knockdowns), evades, weak-point hits; ' +
    'perFight rows with verbose. Each fight is capped at maxSeconds (default 300 s; the engine itself times out at 900 s).',
  input: {
    weaponId: z.string().optional().describe('Player weapon. Default: the active weapon.'),
    enemyId: z.string().optional().describe('Enemy. Default: the active enemy.'),
    enemyCount: z.number().int().min(1).max(3).optional().describe('Copies of the enemy (1 : N). Default 1.'),
    fights: z.number().int().min(1).max(50).optional().describe('Number of fights. Default 10.'),
    seed: z.number().int().min(0).optional().describe('Seed of the first fight. Default 1 (the Duel tab default).'),
    botAccuracy: z.number().min(0).max(1).optional().describe('Bot defensive accuracy 0..1. Default 0.9 (the Duel tab default).'),
    maxSeconds: z.number().min(5).max(900).optional().describe('Cap per fight in seconds. Default 300.'),
    lab: z
      .object({
        inputLatencyFrames: z.number().int().min(0).max(12).optional().describe('Input delay frames.'),
        previewFps: z.union([z.literal(60), z.literal(30), z.literal(20)]).optional().describe('Game tick rate.'),
        frameDropPct: z.number().min(0).max(50).optional().describe('Dropped ticks %.'),
        sweepHits: z.boolean().optional().describe('Swept hit checks between ticks (default true).'),
        passiveEnemy: z.boolean().optional().describe('Enemy never attacks.'),
        infiniteHp: z.boolean().optional().describe('Enemy HP floors at 1 (no K.O.).'),
        enemyGuards: z.boolean().optional().describe('Idle enemy blocks hits from the front.'),
        simultaneousAttacks: z.boolean().optional().describe('1 : N without the attack token.'),
      })
      .optional()
      .describe('Lab test conditions (all off by default, as in the Duel tab).'),
    verbose: z.boolean().optional().describe('Add one row per fight. Default false.'),
  },
  readOnly: true,
  handler: (args, ctx) => {
    const p = ctx.session.project;
    const weapon = requireWeapon(p, args.weaponId);
    const enemy = requireEnemy(p, args.enemyId);
    const n = args.fights ?? 10;
    const seed0 = args.seed ?? 1;
    const accuracy = args.botAccuracy ?? 0.9;
    const maxFrames = Math.round((args.maxSeconds ?? 300) * DUEL_FPS);
    const fights: BotFight[] = [];
    for (let i = 0; i < n; i++) fights.push(runBotFight(p, { weapon, enemy, seed: seed0 + i, accuracy, enemyCount: args.enemyCount, maxFrames, lab: args.lab }));
    return {
      weaponId: weapon.id,
      enemyId: enemy.id,
      enemyCount: args.enemyCount ?? 1,
      seeds: [seed0, seed0 + n - 1],
      botAccuracy: accuracy,
      ...summarizeFights(fights),
      perFight: args.verbose
        ? fights.map((f) => ({
            seed: f.seed,
            result: f.capped ? 'capped' : f.telemetry.result,
            seconds: r2(f.telemetry.seconds),
            damageDealt: r2(f.telemetry.damageDealt),
            damageTaken: r2(f.telemetry.damageTaken),
            hitsLanded: f.telemetry.hitsLanded,
            maxCombo: f.telemetry.combo.max,
            playerHpPct: r2(f.telemetry.playerHpPct),
            enemyHpPct: r2(f.telemetry.enemyHpPct),
          }))
        : undefined,
    };
  },
});

export const tools: ToolModule = [duelRun];
