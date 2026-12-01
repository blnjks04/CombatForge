/**
 * Balance Sim tool: the Balance Sim tab's numbers (features/simulator: simulateCombat twice — legacy and with hitstop
 * counted — analyzeRouteFeel, hitstopCost, computeMoveEfficiency), with the tab's own defaults.
 */
import { z } from 'zod';
import { simulateCombat, computeMoveEfficiency, type SimResult, type StaminaRegenMode } from '../../features/simulator/simEngine';
import { analyzeRouteFeel, hitstopCost } from '../../features/simulator/simFeel';
import { DEFAULT_HUMAN_REACTION_FRAMES } from '../../lib/feelDefaults';
import { defineTool, type ToolModule } from '../toolkit';
import { requireEnemy, requireWeapon, resolveRouteMoveIds } from '../lookup';

const r2 = (v: number | null) => (v === null ? null : Math.round(v * 100) / 100);

function kpis(r: SimResult) {
  return {
    dps: r2(r.dps),
    sustainedDps: r2(r.sustainedDps),
    ttkSec: r2(r.ttkSec),
    totalDamage: r2(r.totalDamage),
    totalHits: r.totalHits,
    movesExecuted: r.movesExecuted,
    cycleSec: r2(r.cycleSec),
    staminaDepletedAtSec: r2(r.staminaDepletedAtSec),
    idleFrames: r.idleFrames,
    firstPoiseBreakAtSec: r2(r.firstPoiseBreakAtSec),
    poiseBreakCount: r.poiseBreakCount,
    enemyHpAtEnd: r2(r.enemyHpAtEnd),
    guardedHits: r.guardedHits,
    hitstopSec: r2(r.hitstopSec),
    slowMoSec: r2(r.slowMoSec),
    conditionBlocks: r.conditionBlocks,
  };
}

const simRun = defineTool({
  name: 'sim_run',
  title: 'Balance Sim: DPS, TTK, stamina, real DPS, hitstop cost',
  description:
    'Runs the Balance Sim exactly as the web tab does: the player loops a combo route against the enemy (a training dummy that attacks on its cadence) for durationSec. Returns ' +
    '`legacy` (hitstop NOT counted, the tab\'s main KPIs: dps until the kill, sustainedDps, ttkSec (null = not killed in time), totalDamage, hits, cycleSec = one route pass, staminaDepletedAtSec, idleFrames waiting for stamina, poise breaks, enemyHpAtEnd), ' +
    '`real` (same run with hitstop and slow-mo counted as real time when countHitstop: Real DPS / Real TTK, hitstopSec held, slowMoSec), hitstopCost = 1 − real dps / legacy dps (null when countHitstop is false), ' +
    'dodgeSafety (share of enemy attacks the route can avoid, rating safe / risky / dangerous, longest commit frames), routeFeel (per-link class TRUE COMBO / GAP / MOVE / UNREACHABLE, trueCombos, gaps, needsHit, whiffOnly, longestChain = longest guaranteed chain with its damage), ' +
    'and with includeEfficiency one row per move of the weapon (damage, dps, damage per stamina, startup, safety, on-hit / on-block advantage, confirm, realSeconds, 30 fps risk). Geometry-free (predicted contacts). Deterministic.',
  input: {
    weaponId: z.string().optional().describe('Weapon. Default: the active weapon.'),
    routeId: z.string().optional().describe('Route to loop. Default: the weapon\'s first route, else every move in order.'),
    moveIds: z.array(z.string()).optional().describe('Ad-hoc route instead of a stored one.'),
    enemyId: z.string().optional().describe('Enemy. Default: the active enemy.'),
    durationSec: z.number().min(1).max(600).optional().describe('Simulated seconds. Default 30.'),
    staminaRegenMode: z.enum(['after_action', 'after_spend']).optional().describe('after_action (default): regen starts after the move ends + delay; after_spend: after the spend + delay.'),
    guardShare: z.number().min(0).max(1).optional().describe('Share 0..1 of hits the dummy guards (no damage / poise). Default 0.'),
    chargeLevel: z.union([z.literal(0), z.literal(0.5), z.literal(1)]).optional().describe('Charge level for moves with charge (0 / 0.5 / 1). Default 0.'),
    countHitstop: z.boolean().optional().describe('Compute the `real` run with hitstop + slow-mo as real time. Default true (the tab default).'),
    includeEfficiency: z.boolean().optional().describe('Add the per-move efficiency table. Default false.'),
    humanReactionFrames: z.number().int().min(1).max(60).optional().describe('For the efficiency table\'s hit-confirm verdict. Default 13.'),
  },
  readOnly: true,
  handler: (args, ctx) => {
    const p = ctx.session.project;
    const weapon = requireWeapon(p, args.weaponId);
    const enemy = requireEnemy(p, args.enemyId);
    const route = resolveRouteMoveIds(weapon, args);
    const player = p.player;
    const feel = p.feelOptions ?? null;
    const durationSec = args.durationSec ?? 30;
    const staminaRegenMode: StaminaRegenMode = args.staminaRegenMode ?? 'after_action';
    const guardShare = args.guardShare ?? 0;
    const chargeLevel = args.chargeLevel ?? 0;
    const countHitstop = args.countHitstop ?? true;
    const base = { weapon, routeMoveIds: route.moveIds, enemy, player, durationSec, staminaRegenMode, guardShare, chargeLevel };
    const result = simulateCombat(base);
    const real = simulateCombat({ ...base, countHitstop, feel, sampleHz: 0 });
    const routeFeel = analyzeRouteFeel(weapon, route.moveIds, { enemy, player }, { feel, chargeLevel });
    const ds = result.dodgeSafety;
    return {
      weaponId: weapon.id,
      enemyId: enemy.id,
      route,
      durationSec,
      empty: result.empty,
      brokenAt: result.brokenAt,
      feelRules: result.feelRules || real.feelRules,
      legacy: kpis(result),
      real: countHitstop ? kpis(real) : null,
      hitstopCost: countHitstop ? r2(hitstopCost(result, real) * 100) : null,
      hitstopCostUnit: 'percent',
      dodgeSafety: { score: r2(ds.score), rating: ds.rating, attacks: ds.attacks, evaded: ds.evaded, dodgeable: ds.dodgeable, armored: ds.armored, unsafe: ds.unsafe, damageTaken: r2(ds.damageTaken), longestCommitFrames: ds.longestCommitFrames, staticSafeFraction: r2(ds.staticSafeFraction) },
      routeFeel: {
        trueCombos: routeFeel.trueCombos,
        gaps: routeFeel.gaps,
        needsHit: routeFeel.needsHit,
        whiffOnly: routeFeel.whiffOnly,
        unknown: routeFeel.unknown,
        unreachable: routeFeel.unreachable,
        moveLinks: routeFeel.moveLinks,
        longestChain: routeFeel.longestChain ? { ...routeFeel.longestChain, damage: r2(routeFeel.longestChain.damage) } : null,
        steps: routeFeel.steps.map((s) => ({ moveId: s.moveId, next: s.nextMoveId, kind: s.kind, label: s.label, gapFrames: s.gapFrames, damage: r2(s.damage) })),
      },
      efficiency: args.includeEfficiency
        ? computeMoveEfficiency(weapon, enemy, player, { feel, humanReactionFrames: args.humanReactionFrames ?? DEFAULT_HUMAN_REACTION_FRAMES }).map((r) => ({
            moveId: r.moveId,
            name: r.name,
            damage: r2(r.damage),
            dps: r2(r.dps),
            damagePerStamina: r2(r.damagePerStamina),
            startupFrames: r.startupFrames,
            activeFrames: r.activeFrames,
            safety: r2(r.safety),
            onHitAdv: r.onHitAdv,
            onBlockAdv: r.onBlockAdv,
            confirm: r.confirm,
            confirmTicks: r.confirmTicks,
            realSeconds: r2(r.realSeconds),
            risk30: r.risk30,
          }))
        : undefined,
    };
  },
});

export const tools: ToolModule = [simRun];
