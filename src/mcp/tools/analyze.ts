/**
 * Analysis tools: one move, one link, one route. Same functions as the inspector badges, the timeline readout, the
 * combo link editor and the combo route panel (see `../analysis.ts`).
 */
import { z } from 'zod';
import { resolveFeelOptions } from '../../lib/hitFeel';
import { ToolError, defineTool, type ToolModule } from '../toolkit';
import { requireEnemy, requireMove, requireWeapon, resolveRouteMoveIds } from '../lookup';
import { CONTACT_BASIS_NOTE, analysisContext, analyzeLink, analyzeMove, analyzeRoute, findLinkTriple } from '../analysis';

const analyzeMoveTool = defineTool({
  name: 'analyze_move',
  title: 'Every number of one move',
  description:
    'The numbers the web inspector badges and timeline readout show for a move. All frames / ticks are 60 Hz; a tick is a real update, a frame a move frame (they differ during hitstop / slow-mo). Result: ' +
    'phases (startup / active / recovery spans and lengths, first contact frame, earliest attack / dodge cancel frame, hyper armor / i-frame counts); ' +
    'damage (hits, damage and poise vs the enemy incl. defense and player attack power, stamina); hitstop (resolved attacker / victim frames incl. feelOptions.hitstopScale, mode, authored); reaction (authored hit reaction or null); ' +
    'advantage (onHit / onBlock = victim first actionable tick − attacker end tick, relative to the LAST contact; onHitCancel = vs the earliest cancel after the hit; null = no authored reaction, never guessed); ' +
    'hitConfirm (windowTicks from the visible hit until the last frame a follow-up allowed on hit can be input; verdict ok if >= humanReactionFrames, tight, or none); ' +
    'realTime (frames + hitstopTicks + slowMoTicks = realTicks; seconds; moveEndTick); tickRate (risk none|low|medium|high that a 30 fps game misses the active frames, with reasons); inputBuffer; ' +
    `contacts (frame, hitbox, tick, victim actionable tick) and cues (every cue firing with its tick); ${CONTACT_BASIS_NOTE}. verbose adds the full tick-rate sampling and resolved settings.`,
  input: {
    moveId: z.string().describe('Move to analyze.'),
    enemyId: z.string().optional().describe('Enemy for damage (defense). Default: the active enemy.'),
    humanReactionFrames: z.number().int().min(1).max(60).optional().describe('Human reaction time for hit confirm. Default 13 (Lab default).'),
    tickFps: z.number().int().min(10).max(60).optional().describe('Game tick rate for the tick-rate risk. Default 30 (the inspector badge).'),
    sweep: z.boolean().optional().describe('Assume swept hit checks between ticks (Lab default true; false = discrete checks).'),
    verbose: z.boolean().optional().describe('Add detailed sampling / resolved settings. Default false.'),
  },
  readOnly: true,
  handler: (args, ctx) => {
    const p = ctx.session.project;
    const { move } = requireMove(p, args.moveId);
    if (args.enemyId) requireEnemy(p, args.enemyId);
    return analyzeMove(move, analysisContext(p, args), { verbose: args.verbose });
  },
});

const analyzeLinkTool = defineTool({
  name: 'analyze_link',
  title: 'Classify a combo link',
  description:
    'Is source → target a true combo? Same classification as the combo editor badge (lib/frameAdvantage classifyLink, predicted contacts). F = source contact frame (tick 0); the target starts at transitionFrame c = max(link start, F+1) on targetStartTick and connects on targetContactTick; ' +
    'the victim can act at victimActionableTick; gapFrames = targetContactTick − victimActionableTick + 1. kind: true_combo (gap <= 0), link_gap (victim free gapFrames ticks), no_hit (a movement link: source or target cannot hit), unreachable (condition never holds / window closes too early), unknown (source has no authored hit reaction). ' +
    'onlyOnHit = the link needs a hit. blocked=true evaluates a guarded source hit (block strings). Identify the link by linkId or by targetMoveId.',
  input: {
    sourceMoveId: z.string().describe('Move the link starts from.'),
    linkId: z.string().optional().describe('Link id in the source move.'),
    targetMoveId: z.string().optional().describe('Alternative: the first link from source to this move.'),
    blocked: z.boolean().optional().describe('Evaluate a blocked source hit. Default false.'),
  },
  readOnly: true,
  handler: (args, ctx) => {
    const p = ctx.session.project;
    requireMove(p, args.sourceMoveId);
    if (!args.linkId && !args.targetMoveId) throw new ToolError('invalid_argument', 'Pass linkId or targetMoveId.');
    const t = findLinkTriple(p, args.sourceMoveId, args);
    if (!t?.link) throw new ToolError('not_found', `No such link from ${args.sourceMoveId}. Its links: ${t?.source.nextCombos.map((l) => `${l.id}->${l.targetMoveId}`).join(', ') || '(none)'}.`);
    if (!t.target) throw new ToolError('not_found', `Link ${t.link.id} points at a missing move ${t.link.targetMoveId}; fix or remove it (move_link).`);
    return analyzeLink(t.source, t.link, t.target, resolveFeelOptions(p), { blocked: args.blocked });
  },
});

const analyzeRouteTool = defineTool({
  name: 'analyze_route',
  title: 'Analyze a combo route',
  description:
    'The combo route panel: for a route (routeId) or an ad-hoc chain (moveIds) of one weapon — valid (every consecutive pair linked), brokenAt, totals (frames, seconds, realTicks / realSeconds incl. hitstop and slow-mo, damage and poise vs the enemy, stamina, hits, dps, overStamina vs player max stamina, poiseBreakStep = first step whose cumulative poise breaks the enemy, true combo / gap counts) ' +
    'and per step (frames used until the link hands over, damage, poise, realTicks, the link class into the next step: TRUE COMBO / LINK · GAP nf / MOVE LINK / UNREACHABLE / NO STUN DATA). Predicted contacts. Default route: the weapon\'s first route, else every move in order.',
  input: {
    weaponId: z.string().optional().describe('Weapon. Default: the active weapon.'),
    routeId: z.string().optional().describe('Route id.'),
    moveIds: z.array(z.string()).optional().describe('Ad-hoc chain of move ids instead of a stored route.'),
    enemyId: z.string().optional().describe('Enemy for damage / poise break. Default: the active enemy.'),
  },
  readOnly: true,
  handler: (args, ctx) => {
    const p = ctx.session.project;
    const weapon = requireWeapon(p, args.weaponId);
    const r = resolveRouteMoveIds(weapon, args);
    const enemy = requireEnemy(p, args.enemyId);
    return { routeId: r.routeId, routeName: r.name, ...analyzeRoute(weapon, r.moveIds, p, enemy) };
  },
});

export const tools: ToolModule = [analyzeMoveTool, analyzeLinkTool, analyzeRouteTool];
