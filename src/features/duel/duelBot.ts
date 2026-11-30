/**
 * Autoplay bot: plays the player side of a duel from the engine state (it may read the enemy AI,
 * it is a validation tool, not an opponent). Deterministic for a given seed.
 *
 * - Guardable attacks: with probability `accuracy` it parries inside the window (uniform over the
 *   window, so both perfect and normal parries occur); otherwise it presses 2–5f early or 1–3f late.
 * - Unguardable attacks: it dodges so the dodge move's first i-frame lands one frame before the
 *   attack's activeStart (with probability 1 − accuracy it is 6–10f late).
 * - Punishes: presses light while the enemy is parried / staggered / recovering, and opens with
 *   light when the enemy is still waiting at range. Buffers keep its strings going (one press / 4f).
 */
import { getWindowsOfType } from '../../lib/combatMath';
import { type DuelEngine, type DuelInput, distanceBetween, getEnemyAttack } from './duelEngine';

export interface BotConfig {
  /** 0..1 chance that a defensive read is timed correctly. */
  accuracy: number;
  seed?: number;
}

interface DefensePlan {
  attackStartedAt: number;
  action: 'parry' | 'dodge';
  /** Pattern frame on which the action must start. */
  frame: number;
}

export interface DuelBot {
  config: BotConfig;
  rng: number;
  plan: DefensePlan | null;
  lastAttackPress: number;
}

export function createBot(config: BotConfig): DuelBot {
  return { config: { ...config, accuracy: Math.min(1, Math.max(0, config.accuracy)) }, rng: (config.seed ?? 7) >>> 0, plan: null, lastAttackPress: -1e9 };
}

function rand(bot: DuelBot): number {
  bot.rng = (bot.rng + 0x6d2b79f5) >>> 0;
  let t = bot.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

const ATTACK_PRESS_INTERVAL = 4;
const MIN_STAMINA_TO_OPEN = 25;

/** Input for the next step (call right before `stepDuel`). */
export function botInput(bot: DuelBot, d: DuelEngine): DuelInput {
  const s = d.state;
  if (s.status !== 'running' || s.player.action.kind === 'dead') return {};
  const t = s.frame;
  const ai = s.enemy.ai;
  const atk = getEnemyAttack(d);

  if (atk && ai.kind === 'attack') {
    const p = atk.pattern;
    if (!bot.plan || bot.plan.attackStartedAt !== ai.startedAt) {
      const good = rand(bot) < bot.config.accuracy;
      if (p.unguardable) {
        const iframe = getWindowsOfType(d.moves.dodge, 'iframe')[0];
        const lead = iframe ? iframe.startFrame + 1 : 2;
        const frame = p.activeStart - lead + (good ? 0 : 6 + Math.floor(rand(bot) * 5));
        bot.plan = { attackStartedAt: ai.startedAt, action: 'dodge', frame: Math.max(0, frame) };
      } else {
        // Frames after activeStart only count while the strike has not connected: aim before it lands.
        const lastUseful = Math.max(p.parryStart, Math.min(p.parryEnd, p.activeStart));
        const len = lastUseful - p.parryStart + 1;
        const frame = good
          ? p.parryStart + Math.floor(rand(bot) * len)
          : rand(bot) < 0.5
            ? p.parryStart - 2 - Math.floor(rand(bot) * 4)
            : p.parryEnd + 1 + Math.floor(rand(bot) * 3);
        bot.plan = { attackStartedAt: ai.startedAt, action: 'parry', frame: Math.max(0, frame) };
      }
    }
    // The enemy advances one frame inside the next step before the player acts.
    if (atk.frame + 1 === bot.plan.frame) return { [bot.plan.action]: true };
    // Punish an attack that is already recovering.
    if (atk.frame > p.activeEnd && p.totalFrames - atk.frame > 16) return pressAttack(bot, d, t);
    return {};
  }

  if (ai.kind === 'parried' || ai.kind === 'stagger') return pressAttack(bot, d, t);
  if (ai.kind === 'approach' && ai.wait > 34 && distanceBetween(d) <= d.engageDistance + 0.4) return pressAttack(bot, d, t);
  return {};
}

function pressAttack(bot: DuelBot, d: DuelEngine, t: number): DuelInput {
  const p = d.state.player;
  if (t - bot.lastAttackPress < ATTACK_PRESS_INTERVAL) return {};
  if (p.action.kind === 'idle' && p.stamina < MIN_STAMINA_TO_OPEN) return {};
  if (p.action.kind === 'hitstun') return {};
  bot.lastAttackPress = t;
  return { light: true };
}
