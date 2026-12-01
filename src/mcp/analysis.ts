/**
 * Move / link / route numbers for the MCP tools, computed by exactly the functions the web UI calls:
 * - inspector badges: `computeMoveSummary` + `computeFeelSummary` (features/inspector/inspectorLogic), fed like
 *   `SummaryBadges` (feel = `resolveFeelOptions(project)`, 30 fps tick-rate check, Lab sweep / human reaction);
 * - timeline readout / cue firings / contacts: `buildFeelTimeline` + `realTimeOf` (lib/feelTimeline);
 * - combo link editor badge: `linkBadge` (features/combos/graphLogic) → `classifyLink` (lib/frameAdvantage);
 * - combo route panel: `computeRouteStats` (lib/combatMath) with the enemy / player, `computeRouteFeel`, `poiseBreakStep`.
 *
 * Contact basis: always `predictContacts` (first frame of each hitbox; no hitbox → first active frame), the
 * geometry-free basis the Balance Sim, the validator and the combo route panel use (ARCHITECTURE §11.5). The Studio
 * viewport's 3D hit test is not available headless; when the active move's hitboxes miss the Lab dummy in 3D the web
 * inspector shows "predicted (3D: miss)" and its real-time badge then differs.
 */
import type { CombatProject, ComboLink, EnemyProfile, FeelOptions, MoveData, PlayerStats, WeaponArchetype } from '../types/combat';
import { computeRouteStats, findEnemy, findLink, findMove, firstWindowStart } from '../lib/combatMath';
import { DEFAULT_HUMAN_REACTION_FRAMES } from '../lib/feelDefaults';
import { buildFeelTimeline, computeRealTime, predictContacts } from '../lib/feelTimeline';
import { classifyLink } from '../lib/frameAdvantage';
import { resolveFeelOptions, resolveHitReaction, resolveHitstop } from '../lib/hitFeel';
import { getPhaseSpan } from '../lib/phaseEdit';
import { computeFeelSummary, computeMoveSummary } from '../features/inspector/inspectorLogic';
import { computeRouteFeel, linkBadge, poiseBreakStep } from '../features/combos/graphLogic';

export const CONTACT_BASIS_NOTE = 'contacts = predictContacts (first frame of each hitbox), the basis of Balance Sim / validator / route panel, not the 3D viewport hit test';

export interface AnalysisContext {
  feel: FeelOptions;
  enemy?: EnemyProfile;
  player: PlayerStats;
  humanReactionFrames: number;
  tickFps: number;
  sweep: boolean;
}

/** Context the inspector would use: project feel options, the active (or given) enemy, Lab defaults. */
export function analysisContext(
  project: CombatProject,
  opts: { enemyId?: string; humanReactionFrames?: number; tickFps?: number; sweep?: boolean } = {},
): AnalysisContext {
  return {
    feel: resolveFeelOptions(project),
    enemy: findEnemy(project, opts.enemyId ?? project.activeEnemyId) ?? project.enemies[0],
    player: project.player,
    humanReactionFrames: opts.humanReactionFrames ?? DEFAULT_HUMAN_REACTION_FRAMES,
    tickFps: opts.tickFps ?? 30,
    sweep: opts.sweep ?? true,
  };
}

const phaseOf = (move: MoveData, p: 'startup' | 'active' | 'recovery') => {
  const s = getPhaseSpan(move, p);
  return s ? { start: s.startFrame, end: s.endFrame, length: s.endFrame - s.startFrame + 1, derived: s.derived } : null;
};

/** One compact row per move: the key frame data an agent scans (project_summary, echoes after edits). */
export function moveDigest(move: MoveData, ctx: AnalysisContext) {
  const s = computeMoveSummary(move, { enemy: ctx.enemy, player: ctx.player });
  const f = computeFeelSummary(move, { feel: ctx.feel, humanReactionFrames: ctx.humanReactionFrames, fps: ctx.tickFps, sweep: ctx.sweep });
  const hs = resolveHitstop(move, ctx.feel);
  const rx = resolveHitReaction(move);
  return {
    id: move.id,
    name: move.name,
    motion: move.motionType,
    totalFrames: s.totalFrames,
    startup: f.startupFrames,
    active: phaseOf(move, 'active')?.length ?? 0,
    recovery: phaseOf(move, 'recovery')?.length ?? 0,
    hits: s.hits,
    damage: round(s.damage),
    poise: round(s.poise),
    stamina: move.staminaCost,
    hitstop: hs.authored ? `${hs.attackerFrames}/${hs.victimFrames} ${hs.mode}` : `${hs.attackerFrames} legacy`,
    reaction: rx ? `${rx.type} ${rx.hitstunFrames}/${rx.blockstunFrames}` : null,
    onHit: f.onHit,
    onBlock: f.onBlock,
    onHitCancel: f.onHitCancel,
    hitConfirm: f.hitConfirm.verdict === 'none' ? null : f.hitConfirm.windowTicks,
    realTicks: f.realTicks,
    attackCancel: s.attackCancelFrame,
    dodgeCancel: s.dodgeCancelFrame,
    links: move.nextCombos.map((l) => `${l.input}->${l.targetMoveId}`),
  };
}

const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

/** Everything the inspector badges and the timeline readout show for one move (predicted contacts). */
export function analyzeMove(move: MoveData, ctx: AnalysisContext, opts: { verbose?: boolean } = {}) {
  const s = computeMoveSummary(move, { enemy: ctx.enemy, player: ctx.player });
  const f = computeFeelSummary(move, { feel: ctx.feel, humanReactionFrames: ctx.humanReactionFrames, fps: ctx.tickFps, sweep: ctx.sweep });
  const contacts = predictContacts(move);
  const tl = buildFeelTimeline(move, contacts, { feel: ctx.feel, effects: false });
  // THE shared real-time figure (Studio readout, route real time, Balance Sim real DPS)
  const rt = computeRealTime(move, contacts, { feel: ctx.feel });
  const hs = resolveHitstop(move, ctx.feel);
  const rx = resolveHitReaction(move);
  const hc = f.hitConfirm;
  const out = {
    moveId: move.id,
    name: move.name,
    contactBasis: 'predicted',
    phases: {
      startup: phaseOf(move, 'startup'),
      active: phaseOf(move, 'active'),
      recovery: phaseOf(move, 'recovery'),
      totalFrames: s.totalFrames,
      firstContactFrame: f.startupFrames,
      attackCancelFrame: s.attackCancelFrame,
      dodgeCancelFrame: s.dodgeCancelFrame,
      hyperArmorFrames: s.hyperArmorFrames,
      iframeFrames: s.iframeFrames,
    },
    damage: {
      hits: s.hits,
      damage: round(s.damage),
      poise: round(s.poise),
      stamina: move.staminaCost,
      damagePerStamina: s.damagePerStamina === null ? null : round(s.damagePerStamina),
      vsEnemyId: ctx.enemy?.id ?? null,
    },
    hitstop: { attackerFrames: hs.attackerFrames, victimFrames: hs.victimFrames, mode: hs.mode, slowScale: hs.slowScale, authored: hs.authored },
    reaction: rx ? { type: rx.type, hitstunFrames: rx.hitstunFrames, blockstunFrames: rx.blockstunFrames, knockbackMeters: rx.knockbackMeters } : null,
    advantage: {
      contactFrame: f.contactFrame,
      onHit: f.onHit,
      onBlock: f.onBlock,
      onHitCancel: f.onHitCancel,
      reactionAuthored: f.reactionAuthored,
    },
    hitConfirm: { verdict: hc.verdict, windowTicks: hc.windowTicks, hitOnlyWindowTicks: hc.hitOnlyWindowTicks, lastInputFrame: hc.lastInputFrame, humanReactionFrames: hc.humanReactionFrames },
    realTime: { frames: rt.frames, realTicks: rt.realTicks, hitstopTicks: rt.hitstopTicks, slowMoTicks: rt.slowMoTicks, seconds: round(rt.seconds, 3), moveEndTick: tl.moveEndTick, attackerHeldTicks: tl.totalHitstopTicks },
    tickRate: { fps: f.tickRisk.fps, sweep: f.tickRisk.sweep, risk: f.tickRisk.risk, reasons: f.tickRisk.reasons },
    inputBuffer: { frames: f.inputBuffer, authored: f.inputBufferAuthored },
    contacts: tl.contacts.map((c) => ({ frame: c.frame, hitboxId: c.hitboxId, tick: c.tick, victimActionableTick: c.victimActionableTick })),
    whiffFrame: tl.whiffFrame,
    cues: tl.cueFirings.map((c) => ({ cueId: c.cueId, type: c.type, trigger: c.trigger, tick: c.tick, contact: c.contactIndex })),
  };
  if (!opts.verbose) return out;
  return {
    ...out,
    verbose: {
      tickRate: f.tickRisk,
      hitstopResolved: hs,
      reactionResolved: rx,
      firstWindowStarts: Object.fromEntries(
        (['startup', 'active', 'recovery', 'attack_cancel', 'dodge_cancel', 'move_cancel', 'jump_cancel', 'hyper_armor', 'iframe'] as const).map((t) => [t, firstWindowStart(move, t)]),
      ),
    },
  };
}

/** The combo link editor badge (`linkBadge`) plus the classification numbers behind it. */
export function analyzeLink(source: MoveData, link: ComboLink, target: MoveData, feel: FeelOptions, opts: { blocked?: boolean } = {}) {
  const badge = linkBadge(source, link, target, feel);
  const c = classifyLink(source, link, target, { feel, blocked: opts.blocked });
  return {
    linkId: link.id,
    sourceMoveId: source.id,
    targetMoveId: target.id,
    input: link.input,
    kind: c.kind,
    label: badge.label,
    reason: badge.reason,
    onlyOnHit: c.onlyOnHit,
    gapFrames: c.gapFrames,
    hitState: c.hitState,
    sourceContactFrame: c.sourceContactFrame,
    transitionFrame: c.transitionFrame,
    targetStartTick: c.targetStartTick,
    targetContactFrame: c.targetContactFrame,
    targetContactTick: c.targetContactTick,
    victimActionableTick: c.victimActionableTick,
    linkWindow: c.linkWindow ?? null,
    blendFrames: c.blendFrames ?? 0,
  };
}

/** The combo route panel: totals (route stats vs the enemy), real time per step, link classes, poise break step. */
export function analyzeRoute(weapon: WeaponArchetype, moveIds: string[], project: CombatProject, enemy: EnemyProfile | undefined) {
  const stats = computeRouteStats(weapon, moveIds, { enemy, player: project.player });
  const feel = computeRouteFeel(weapon, moveIds, resolveFeelOptions(project) as FeelOptions);
  const breakIdx = poiseBreakStep(
    stats.steps.map((s) => s.poise),
    enemy?.maxPoise,
  );
  let stepIdx = 0;
  const steps = moveIds.map((id, i) => {
    const found = weapon.moves.find((m) => m.id === id);
    const st = found ? stats.steps[stepIdx++] : undefined;
    const fs = feel.steps[i];
    return {
      index: i,
      moveId: id,
      name: found?.name ?? null,
      missing: !found,
      framesUsed: st?.framesUsed ?? 0,
      startFrame: st?.startFrame ?? null,
      damage: st ? round(st.damage) : 0,
      poise: st ? round(st.poise) : 0,
      stamina: st?.stamina ?? 0,
      realTicks: fs?.realTicks ?? 0,
      hitstopTicks: fs?.hitstopTicks ?? 0,
      slowMoTicks: fs?.slowMoTicks ?? 0,
      next: fs?.next ? { kind: fs.next.kind, label: fs.next.label, gapFrames: fs.next.gapFrames, onlyOnHit: fs.next.onlyOnHit, linkId: st?.link?.id ?? null } : null,
    };
  });
  const kinds = steps.map((s) => s.next?.kind).filter(Boolean);
  return {
    weaponId: weapon.id,
    moveIds,
    valid: stats.valid,
    brokenAt: stats.brokenAt,
    missingMoveIds: stats.missingMoveIds,
    totals: {
      frames: stats.totalFrames,
      seconds: round(stats.totalSeconds, 3),
      realTicks: feel.totalRealTicks,
      realSeconds: round(feel.totalRealTicks / 60, 3),
      hitstopTicks: feel.totalHitstopTicks,
      slowMoTicks: feel.totalSlowMoTicks,
      damage: round(stats.totalDamage),
      poise: round(stats.totalPoise),
      stamina: stats.totalStamina,
      hits: stats.totalHits,
      dps: round(stats.dps),
      overStamina: stats.totalStamina > project.player.maxStamina,
      poiseBreakStep: breakIdx,
      trueCombos: kinds.filter((k) => k === 'true_combo').length,
      gaps: kinds.filter((k) => k === 'link_gap').length,
    },
    vsEnemyId: enemy?.id ?? null,
    steps,
  };
}

/** Source move, link and target of a link id (searched in the source move) or of a source → target pair. */
export function findLinkTriple(project: CombatProject, sourceMoveId: string, ref: { linkId?: string; targetMoveId?: string }) {
  const src = findMove(project, sourceMoveId);
  if (!src) return null;
  const link = ref.linkId ? src.move.nextCombos.find((l) => l.id === ref.linkId) : ref.targetMoveId ? findLink(src.move, ref.targetMoveId) : null;
  if (!link) return { source: src.move, link: null, target: null };
  const target = findMove(project, link.targetMoveId)?.move ?? null;
  return { source: src.move, link, target };
}
