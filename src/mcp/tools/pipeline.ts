/**
 * Pipeline tools (Phase 5, docs/AI_PIPELINE.md): the gate that answers "is it done?" for a weapon over the three
 * machine criteria of the intent (baseline ranges, validator + checklist, engine trace = studio prediction) and lists
 * the next actions as ready-made calls of the ordinary edit tools. Pure logic: `src/lib/pipeline`; the Lab "Baseline"
 * tab shows the same verdict.
 */
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import type { CombatProject, HitReactionType, MoveData } from '../../types/combat';
import { parseEngineTrace, parseScenarioText, scenarioFromRoute, type TraceScenario } from '../../lib/engineTrace';
import { STAGE_DOC, STAGES, runGate, type GateResult, type GateTraceInput } from '../../lib/pipeline';
import { planBaseline, resolveBaseline, type PlanEnding } from '../../lib/baseline';
import { getPhaseLength, setPhaseLength, type PhaseName } from '../../lib/phaseEdit';
import { isAttack } from '../../features/lab/labMetrics';
import { ToolError, defineTool, type ToolContext, type ToolModule } from '../toolkit';
import { requireWeapon, revisionOf } from '../lookup';
import { applyMovePatch, type ItemOp } from '../moveEdit';
import { sanitizeMove, type Adjustment } from '../sanitize';
import * as rules from '../editRules';

/**
 * exportId of the project's UE data (worker C's `computeExportId`, a content hash of the compiled data). Loaded lazily
 * so the registry never depends on the exporter module at import time; null when it is not available.
 */
async function currentExportId(project: CombatProject): Promise<string | null> {
  try {
    const mod = (await import('../../features/exporters/ueData')) as { computeExportId?: (p: CombatProject) => string };
    return typeof mod.computeExportId === 'function' ? mod.computeExportId(project) : null;
  } catch {
    return null;
  }
}

async function readText(ctx: ToolContext, path: string, what: string): Promise<{ path: string; text: string }> {
  const abs = ctx.resolvePath(path);
  try {
    return { path: abs, text: await readFile(abs, 'utf8') };
  } catch (e) {
    throw new ToolError('io_error', `Cannot read the ${what} ${abs}: ${(e as Error).message}.`);
  }
}

/** Compact agent form: verdict, per-criterion counts, the next actions (only the first stage unless `allStages`). */
export function compactGate(g: GateResult, opts: { allStages?: boolean; maxActions?: number } = {}) {
  const { baseline, rules, engine } = g.criteria;
  const max = opts.maxActions ?? 30;
  const shown = (opts.allStages ? g.nextActions : g.nextActions.filter((a) => a.stage === g.nextStage)).slice(0, max);
  return {
    done: g.done,
    readyForPerson: g.readyForPerson,
    weaponId: g.weaponId,
    scope: g.scope,
    criteria: {
      baseline: {
        pass: baseline.pass,
        profileId: baseline.profileId,
        intensity: baseline.intensity,
        tempo: baseline.tempo,
        moves: baseline.moves,
        routes: baseline.routes,
        failingMetrics: baseline.failingMetrics,
        missingMetrics: baseline.missingMetrics,
        issues: baseline.issues.slice(0, 20),
        ...(baseline.brief.checked ? { brief: baseline.brief } : {}),
        ...(baseline.blockers.length ? { blockers: baseline.blockers } : {}),
      },
      rules: {
        pass: rules.pass,
        threshold: rules.threshold,
        validator: rules.validator,
        checklist: rules.checklist,
        rulesNotRun: rules.rulesNotRun,
        issues: rules.issues.slice(0, 20),
      },
      engine: {
        pass: engine.pass,
        status: engine.status,
        expectedExportId: engine.expectedExportId,
        units: engine.units,
        ...(engine.traces.length ? { traces: engine.traces } : {}),
        requirePlacement: engine.requirePlacement,
        notJudged: engine.notJudged,
        standIn: engine.standIn,
        note: engine.note,
      },
    },
    remaining: g.remaining,
    nextStage: g.nextStage,
    nextActionsTotal: g.nextActions.length,
    nextActions: shown,
    ...(g.stuck.length ? { stuck: g.stuck } : {}),
    basis: g.basis,
  };
}

const gateTool = defineTool({
  name: 'pipeline_gate',
  title: 'Is it done? (baseline + rules + engine)',
  description:
    'The one "are we done?" check of the AI hit-feel pipeline for a weapon (or some of its routes). Three criteria side by side: ' +
    'baseline (every attack move in its role and every route inside the weapon\'s target ranges; incomplete = missing v3 data = not a pass; with `brief` each route must also have that many attacks and end with that reaction), ' +
    'rules (validator issues of the scope + Lab checklist findings at or above `threshold`, default info = strict: anything either says is a violation; slow_response needs the 3D rig and is reported as not run), ' +
    'engine (every route needs, on the current exportId and against a dummy taking the hits: timing = a forced or geometry run whose rule checks pass, AND placement = a geometry run whose contacts equal the studio\'s geometric prediction (the viewport hit test, dummy at the scenario distance) with every scheduled hit landing; ' +
    'per unit: status, timing, placement, placementDetail (distances), misses / studioMisses (closest approach, forwardFixMeters); timing alone = timing_only = not done; never run / stale / no exportId / mismatch / misses / placement_mismatch / not_predictable = not verified). ' +
    'done = all three; readyForPerson = done with a real engine recording (criterion 4: hand it to the person). ' +
    `When not done: nextActions, each {step, stage, moveId, field, current, target, change, because[], hint, apply: {tool, args} | null}. Stages run in this order: ${STAGES.join(' → ')}. ` +
    'Apply EVERY action of nextStage (each `apply` is a ready call of move_update / move_retime / move_link / move_recipe; null = read the hint and decide), then call pipeline_gate again: later stages are recomputed on the new values. ' +
    'Values are chosen inside every constraint on that field (its range, advantage, TRUE COMBO gap, checklist limits), so applying them does not break the numbers that already pass. stuck lists what has no automatic fix. ' +
    'Engine evidence: pass traces [{tracePath, scenarioPath? | routeId?}] (.cftrace.jsonl recorded by the CombatForge Unreal plugin): after ue_run_scenario {routeId} (forced: timing only) pass {tracePath: its trace, routeId}; for the placement write a geometry scenario (trace_scenario_from_route {routeId, contacts: "geometry", outPath}), run ue_run_scenario {scenarioPath} and pass the same scenarioPath (a geometry run without its scenario is not recognised). ' +
    'When the studio\'s own geometry already says a hit misses (studioPlacement "misses"), the engine stage starts with ready move_update reach fixes. expectedExportId defaults to the current project\'s UE export id (returned as criteria.engine.expectedExportId: write it into the scenario / export).',
  input: {
    weaponId: z.string().optional().describe('Weapon to judge. Default: the active weapon.'),
    routeIds: z.array(z.string()).optional().describe('Limit the scope to these routes and their moves. Default: every route and every move of the weapon.'),
    threshold: z.enum(['error', 'warning', 'info']).optional().describe('Validator / checklist issues at or above this severity are violations. Default info (strict).'),
    brief: z
      .object({
        hits: z.number().int().min(1).max(12).optional().describe('Attacks each route of the scope must contain.'),
        ending: z.enum(['none', 'flinch', 'stagger', 'launch', 'knockdown']).optional().describe('Reaction of each route\'s last attack.'),
      })
      .optional()
      .describe('The brief the result must still match (e.g. {hits: 3, ending: "knockdown"}).'),
    traces: z
      .array(
        z.object({
          tracePath: z.string().describe('Engine trace file (.cftrace.jsonl).'),
          scenarioPath: z.string().optional().describe('The scenario it was recorded from (.cfscenario.json); optional.'),
          routeId: z
            .string()
            .optional()
            .describe('Instead of scenarioPath: the route ue_run_scenario {routeId} ran; the gate rebuilds the same scenario (forced contacts, hit dummy).'),
        }),
      )
      .optional()
      .describe('Engine recordings to verify criterion 3 with.'),
    expectedExportId: z.string().optional().describe('exportId the engine must have run. Default: the current project\'s (computed like the UE export).'),
    allowStandIn: z.boolean().optional().describe('Accept the studio\'s own predicted trace (trace_predict) as engine evidence: a dry run of the comparison. readyForPerson stays false. Default false.'),
    requirePlacement: z
      .boolean()
      .optional()
      .describe('Default true: a route is verified only when a geometry run shows its hits landing where the studio predicts. false = timing only (forced runs suffice; the placement is still reported). Only when the person accepts unchecked placement.'),
    humanReactionFrames: z.number().int().min(1).max(60).optional().describe('Hit-confirm minimum. Default 13.'),
    allStages: z.boolean().optional().describe('List the actions of every stage, not only nextStage (later ones are provisional). Default false.'),
    maxActions: z.number().int().min(1).max(200).optional().describe('Max actions listed. Default 30.'),
  },
  readOnly: true,
  handler: async (args, ctx) => {
    const p = ctx.session.project;
    const weapon = requireWeapon(p, args.weaponId);
    const missing = (args.routeIds ?? []).filter((id) => !weapon.comboRoutes.some((r) => r.id === id));
    if (missing.length) throw new ToolError('not_found', `Not routes of ${weapon.id}: ${missing.join(', ')}. Routes: ${weapon.comboRoutes.map((r) => r.id).join(', ') || '(none)'}.`);
    const expectedExportId = args.expectedExportId ?? (await currentExportId(p));
    const traces: GateTraceInput[] = [];
    const parseErrors: string[] = [];
    for (const t of args.traces ?? []) {
      const { path, text } = await readText(ctx, t.tracePath, 'trace');
      const parsed = parseEngineTrace(text);
      if (!parsed.ok || !parsed.trace) {
        const e = parsed.problems.find((x) => x.severity === 'error');
        parseErrors.push(`${path}: not a combatforge.trace.v1 file (line ${e?.line}: ${e?.message})`);
        continue;
      }
      let scenario: TraceScenario | null = null;
      if (t.scenarioPath) {
        const s = await readText(ctx, t.scenarioPath, 'scenario');
        const sc = parseScenarioText(s.text, p);
        if (!sc.scenario) throw new ToolError('invalid_argument', `The scenario ${s.path} is invalid: ${sc.problems.map((x) => x.message).join('; ')}`);
        scenario = sc.scenario;
      } else if (t.routeId) {
        if (!p.weapons.some((w) => w.comboRoutes.some((r) => r.id === t.routeId))) throw new ToolError('not_found', `No combo route ${t.routeId} in the project (traces[].routeId).`);
        scenario = scenarioFromRoute(p, { routeId: t.routeId, exportId: expectedExportId ?? undefined });
      }
      traces.push({ trace: parsed.trace, scenario, label: path, lines: parsed.lines, parseProblems: parsed.problems });
    }
    const g = runGate(p, {
      weaponId: weapon.id,
      routeIds: args.routeIds,
      threshold: args.threshold,
      humanReactionFrames: args.humanReactionFrames,
      brief: args.brief ? { hits: args.brief.hits, ending: args.brief.ending as HitReactionType | undefined } : undefined,
      engine: { expectedExportId, traces, allowStandIn: args.allowStandIn, requirePlacement: args.requirePlacement },
    });
    return {
      revision: ctx.session.revision,
      ...compactGate(g, { allStages: args.allStages, maxActions: args.maxActions }),
      ...(parseErrors.length ? { traceErrors: parseErrors } : {}),
      stages: STAGE_DOC,
    };
  },
});

const PLAN_ENDINGS: readonly PlanEnding[] = ['flinch', 'stagger', 'launch', 'knockdown'];
const PHASES: readonly PhaseName[] = ['startup', 'active', 'recovery'];

const applyPlanTool = defineTool({
  name: 'pipeline_apply_plan',
  title: 'Move a route to the plan at the current tuning',
  description:
    "Writes baseline_plan's suggested values onto the attacks of an existing route (in route order: attack i = plan hit i), as ONE undo step. Use it after a feel word changed the weapon's tuning " +
    '(baseline_assign adjustments ["heavier"] / ["snappier"] / ...): the gate only checks ranges, and a result that passed before usually still sits inside the shifted ranges, so "heavier" alone would change nothing. ' +
    'parts: "weight" = hitstop attacker / victim (escalating along the route), hit shake, knockback, the on_hit camera shake intensity; "timing" = startup / active / recovery phase lengths (ripple edit, like move_retime set_phase_length). Default ["weight"]. ' +
    'Moves without an authored hit reaction get only the hitstop. Hitstun, blockstun and cancel windows are NOT touched: they decide the TRUE COMBOs and the advantage, which the gate re-derives. ' +
    'Returns per move the fields changed ([before, after]) and the plan header (profile, intensity, tempo). Next: pipeline_gate until done.',
  input: {
    weaponId: z.string().optional().describe('Weapon. Default: the active weapon.'),
    routeId: z.string().optional().describe("Route whose attacks to update. Default: the weapon's first route."),
    ending: z.enum(['flinch', 'stagger', 'launch', 'knockdown']).optional().describe("Ending of the plan. Default: the route's last attack's current reaction type."),
    parts: z.array(z.enum(['weight', 'timing'])).min(1).optional().describe('What to write. Default ["weight"].'),
  },
  handler: (args, ctx) => {
    const p = ctx.session.project;
    const weapon = requireWeapon(p, args.weaponId);
    const route = args.routeId ? weapon.comboRoutes.find((r) => r.id === args.routeId) : weapon.comboRoutes[0];
    if (!route)
      throw new ToolError(args.routeId ? 'not_found' : 'invalid_argument', args.routeId ? `Route ${args.routeId} is not a route of ${weapon.id}.` : `Weapon ${weapon.id} has no route: create one with route_edit.`);
    const attacks = route.moveIds.map((id) => weapon.moves.find((m) => m.id === id)).filter((m): m is MoveData => !!m && isAttack(m));
    if (!attacks.length) throw new ToolError('invalid_argument', `Route ${route.id} has no attack.`);
    const lastType = attacks[attacks.length - 1].hitReaction?.type;
    const ending = args.ending ?? (PLAN_ENDINGS.includes(lastType as PlanEnding) ? (lastType as PlanEnding) : undefined);
    const plan = planBaseline(resolveBaseline(p, weapon), { hits: attacks.length, ending });
    const parts = new Set(args.parts ?? ['weight']);
    const changes: { moveId: string; role: string; changed: Record<string, [unknown, unknown]>; adjustments: Adjustment[] }[] = [];
    const values: MoveData[] = [];
    attacks.forEach((move, i) => {
      const s = plan.hits[i].suggested;
      const changed: Record<string, [unknown, unknown]> = {};
      let next: MoveData = move;
      if (parts.has('timing'))
        for (const ph of PHASES) {
          const want = s[ph];
          const cur = getPhaseLength(next, ph);
          if (want !== null && cur > 0 && cur !== want) {
            next = setPhaseLength(next, ph, want);
            changed[`phase.${ph}`] = [cur, want];
          }
        }
      if (parts.has('weight')) {
        const hs = { attackerFrames: s.hitstopAttacker, victimFrames: s.hitstopVictim, shakeAmplitude: s.hitShake };
        const before = next.hitstop;
        const patchObj: Record<string, unknown> = { hitstop: hs };
        for (const k of Object.keys(hs) as (keyof typeof hs)[]) if (before?.[k] !== hs[k]) changed[`hitstop.${k}`] = [before?.[k] ?? null, hs[k]];
        if (next.hitReaction && next.hitReaction.knockbackMeters !== s.knockback) {
          patchObj.hitReaction = { knockbackMeters: s.knockback };
          changed['hitReaction.knockbackMeters'] = [next.hitReaction.knockbackMeters, s.knockback];
        }
        const shakes = (next.feedbackCues ?? []).filter((c) => c.type === 'camera_shake' && c.trigger === 'on_hit');
        const itemOps: ItemOp[] =
          s.cueShake === null ? [] : shakes.filter((c) => c.intensity !== s.cueShake).map((c) => ({ collection: 'feedbackCues', op: 'update', id: c.id, value: { intensity: s.cueShake } }));
        for (const op of itemOps) changed[`feedbackCues[${op.id}].intensity`] = [shakes.find((c) => c.id === op.id)?.intensity, s.cueShake];
        next = applyMovePatch(next, patchObj, itemOps).move;
      }
      let res;
      try {
        res = sanitizeMove(next, undefined, p, { replacingMoveId: move.id, reportDefaults: false });
      } catch (e) {
        throw new ToolError('invalid_argument', `${move.id}: ${(e as Error).message}`);
      }
      values.push(res.value);
      changes.push({ moveId: move.id, role: plan.hits[i].role, changed, adjustments: res.adjustments });
    });
    if (changes.some((c) => Object.keys(c.changed).length)) ctx.session.mutate('Pipeline: apply plan', (d) => values.forEach((v) => rules.replaceMove(d, v.id, v)));
    return {
      ...revisionOf(ctx),
      routeId: route.id,
      profileId: plan.profileId,
      intensity: plan.intensity,
      tempo: plan.tempo,
      ending: ending ?? null,
      moves: changes,
      next: 'pipeline_gate until done (the gate re-derives hitstun, blockstun and cancels for the new values)',
    };
  },
});

export const tools: ToolModule = [gateTool, applyPlanTool];
