/**
 * Balance Sim, Phase 4 analysis on top of the engine (pure, no React / store):
 * - `analyzeRouteFeel`: classifies every step of the route with `classifyLink` (TRUE COMBO / GAP nf /
 *   MOVE LINK / needs hit / whiff only / unreachable / unknown) and finds the longest guaranteed
 *   (true-combo) chain (a movement link — no hit on one side — never extends a chain);
 * - `computeHitstopScaling`: hitstop frames → real DPS (hitstop counted), on-hit advantage and
 *   hit-confirm window of the route, so the cost / benefit of more hitstop is visible.
 */
import type { EnemyProfile, FeelOptions, MoveData, PlayerStats, WeaponArchetype } from '../../types/combat';
import { classifyLink, type LinkKind } from '../../lib/frameAdvantage';
import { getLinkWindow, isLinkBlocked } from '../../lib/hitFeel';
import { createFeelPlanner, simulateCombat, type SimResult, type SweepOptions } from './simEngine';
import { computeMoveFeel, withHitstopFrames } from './simFeelCore';

export type RouteStepKind = LinkKind | 'no_link' | 'loop';

export interface RouteStepFeel {
  index: number;
  moveId: string;
  name: string;
  nextMoveId: string | null;
  nextName: string | null;
  linkId: string | null;
  kind: RouteStepKind;
  /** "TRUE COMBO", "GAP 3f", "MOVE LINK", "UNREACHABLE", "UNKNOWN" (+ " · HIT ONLY"), "NO LINK", "LOOP". */
  label: string;
  /** Korean explanation. */
  reason: string;
  gapFrames: number | null;
  /** The link is only usable after a clean hit (on-hit cancel / link). */
  onlyOnHit: boolean;
  /** The link is only usable when the move whiffs (on_whiff): the route breaks whenever this step hits. */
  onWhiff: boolean;
  /** Damage this step deals before its transition (clean hits). */
  damage: number;
}

export interface GuaranteedChain {
  startIndex: number;
  /** Number of moves in the chain (true-combo links + 1). */
  moves: number;
  moveIds: string[];
  /** Damage of the chain once its first hit lands (clean hits, before each transition). */
  damage: number;
}

export interface RouteFeelReport {
  steps: RouteStepFeel[];
  trueCombos: number;
  gaps: number;
  needsHit: number;
  whiffOnly: number;
  unknown: number;
  unreachable: number;
  /** Movement / cancel links (`no_hit`: a move without hitbox → attack, or attack → dodge). */
  moveLinks: number;
  longestChain: GuaranteedChain | null;
}

export interface RouteFeelOptions {
  feel?: FeelOptions | null;
  chargeLevel?: number;
}

/** Classifies each consecutive pair of the route (on a clean hit) and finds the longest true-combo chain. */
export function analyzeRouteFeel(
  weapon: WeaponArchetype,
  routeMoveIds: string[],
  ctx: { enemy: EnemyProfile; player: PlayerStats },
  opts: RouteFeelOptions = {},
): RouteFeelReport {
  const planner = createFeelPlanner(weapon, routeMoveIds, ctx, { feel: opts.feel, chargeLevel: opts.chargeLevel });
  const moves = planner.moves;
  const steps: RouteStepFeel[] = moves.map((move, i) => {
    const plan = planner.firstCycle.steps[i];
    const damage = plan.hits.reduce((s, h) => s + h.damage, 0);
    const next: MoveData | undefined = moves[i + 1];
    const base = {
      index: i,
      moveId: move.id,
      name: move.name,
      nextMoveId: next?.id ?? null,
      nextName: next?.name ?? null,
      gapFrames: null,
      onlyOnHit: false,
      onWhiff: false,
      damage,
    };
    if (!next) return { ...base, linkId: null, kind: 'loop', label: 'LOOP', reason: '루트 끝: 처음 기술로 다시 시작 (중립 재시작)' };
    const link = move.nextCombos.find((l) => l.targetMoveId === next.id) ?? null;
    if (!link) return { ...base, linkId: null, kind: 'no_link', label: 'NO LINK', reason: '콤보 링크 없음: 기술이 끝난 뒤 중립에서 다음 기술 시작' };
    const c = classifyLink(move, link, next, { feel: opts.feel });
    const onWhiff = isLinkBlocked(getLinkWindow(move, link, 'hit')) && !isLinkBlocked(getLinkWindow(move, link, 'none'));
    return {
      ...base,
      linkId: link.id,
      kind: c.kind,
      label: onWhiff ? `${c.label} · WHIFF ONLY` : c.label,
      reason: onWhiff ? `${c.reason} — 헛쳤을 때만 이어지는 링크 (적중하면 루트가 끊김)` : c.reason,
      gapFrames: c.gapFrames,
      onlyOnHit: c.onlyOnHit,
      onWhiff,
    };
  });
  let longest: GuaranteedChain | null = null;
  for (let i = 0; i < steps.length; ) {
    if (steps[i].kind !== 'true_combo') {
      i++;
      continue;
    }
    let j = i;
    while (j < steps.length && steps[j].kind === 'true_combo') j++;
    // links i..j-1 are true combos → moves i..j
    const ids = steps.slice(i, j + 1).map((s) => s.moveId);
    const dmg = steps.slice(i, j + 1).reduce((s, x) => s + x.damage, 0);
    if (!longest || ids.length > longest.moves || (ids.length === longest.moves && dmg > longest.damage)) {
      longest = { startIndex: i, moves: ids.length, moveIds: ids, damage: dmg };
    }
    i = j;
  }
  const count = (k: RouteStepKind) => steps.filter((s) => s.kind === k).length;
  return {
    steps,
    trueCombos: count('true_combo'),
    gaps: count('link_gap'),
    needsHit: steps.filter((s) => s.onlyOnHit).length,
    whiffOnly: steps.filter((s) => s.onWhiff).length,
    unknown: count('unknown'),
    unreachable: count('unreachable'),
    moveLinks: count('no_hit'),
    longestChain: longest,
  };
}

/**
 * The Balance Sim "Hitstop cost" KPI: 1 − real DPS / DPS, i.e. the share of damage output that hitstop and slow-mo
 * cost (`result` = the legacy run, `real` = the same run with `countHitstop`). 0 when the route is empty or deals no DPS.
 */
export function hitstopCost(result: Pick<SimResult, 'empty' | 'dps'>, real: Pick<SimResult, 'dps'>): number {
  return !result.empty && result.dps > 0 ? 1 - real.dps / result.dps : 0;
}

// ============================================================================ hitstop scaling

export interface HitstopScalingPoint {
  hitstopFrames: number;
  /** DPS with hitstop counted as real time. */
  realDps: number;
  /** Real TTK with hitstop counted. */
  realTtkSec: number | null;
  /** Mean on-hit advantage over the route moves with an authored hit reaction; null = none authored. */
  onHitAdv: number | null;
  /** Mean hit-confirm window (ticks) over the route moves that have something to confirm into; null = none. */
  confirmTicks: number | null;
}

export interface HitstopScaling {
  points: HitstopScalingPoint[];
  /** Mean current attacker hitstop of the route moves (marker on the chart). */
  current: number;
}

const mean = (vs: number[]): number | null => (vs.length ? vs.reduce((a, b) => a + b, 0) / vs.length : null);

/**
 * Sweeps "every route move has N frames of hitstop" (N = 0, 2, … ≥ 24 and the current max): legacy
 * moves get `hitstopFrames = N`, authored ones attacker = N with the victim keeping its offset.
 */
export function computeHitstopScaling(
  weapon: WeaponArchetype,
  routeMoveIds: string[],
  enemy: EnemyProfile,
  player: PlayerStats,
  opts: SweepOptions & { humanReactionFrames?: number } = {},
): HitstopScaling {
  const inRoute = new Set(routeMoveIds);
  const routeMoves = weapon.moves.filter((m) => inRoute.has(m.id));
  const currentValues = routeMoves.map((m) => (m.hitstop ? m.hitstop.attackerFrames : m.hitstopFrames)).filter(Number.isFinite);
  const current = mean(currentValues) ?? 0;
  const top = Math.max(24, Math.ceil(Math.max(0, ...currentValues) / 2) * 2);
  const points: HitstopScalingPoint[] = [];
  for (let n = 0; n <= top; n += 2) {
    const w: WeaponArchetype = { ...weapon, moves: weapon.moves.map((m) => (inRoute.has(m.id) ? withHitstopFrames(m, n) : m)) };
    const r = simulateCombat({
      weapon: w,
      routeMoveIds,
      enemy,
      player,
      durationSec: opts.durationSec,
      staminaResumeThreshold: opts.staminaResumeThreshold,
      staminaRegenMode: opts.staminaRegenMode,
      guardShare: opts.guardShare,
      chargeLevel: opts.chargeLevel,
      feel: opts.feel,
      countHitstop: true,
      lean: true,
    });
    const feels = w.moves.filter((m) => inRoute.has(m.id)).map((m) => computeMoveFeel(m, { feel: opts.feel, humanReactionFrames: opts.humanReactionFrames }));
    points.push({
      hitstopFrames: n,
      realDps: r.dps,
      realTtkSec: r.ttkSec,
      onHitAdv: mean(feels.map((f) => f.onHitAdv).filter((v): v is number => v !== null)),
      confirmTicks: mean(feels.map((f) => f.confirmTicks).filter((v): v is number => v !== null)),
    });
  }
  return { points, current };
}
