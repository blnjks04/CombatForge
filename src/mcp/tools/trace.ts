/**
 * Engine trace tools (Phase 5, docs/phase5-contract.md §3 / §4): compare what the Unreal plugin recorded with what the
 * studio predicts, write the predicted trace for a scenario, build / validate scenarios. Same code as the web
 * "Engine check" panel (`src/lib/engineTrace`).
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import {
  compareEngineTrace,
  ENGINE_TRACE_EXTENSION,
  GEOMETRY_CONVENTIONS,
  parseEngineTrace,
  parseScenarioText,
  predictScenarioTrace,
  scenarioFromRoute,
  serializeEngineTrace,
  validateScenario,
  type GeometryPose,
  type ScenarioCheck,
  type ScenarioExecutionSummary,
  type ScenarioGeometry,
  type TraceScenario,
} from '../../lib/engineTrace';
import { ToolError, defineTool, type ToolContext, type ToolModule } from '../toolkit';

const MAX_FAILED = 40;
const MAX_DIFFS = 20;

async function readText(ctx: ToolContext, path: string, what: string): Promise<{ path: string; text: string }> {
  const abs = ctx.resolvePath(path);
  try {
    return { path: abs, text: await readFile(abs, 'utf8') };
  } catch (e) {
    throw new ToolError('io_error', `Cannot read the ${what} ${abs}: ${(e as Error).message}. Check the path (relative paths resolve against the server's working directory).`);
  }
}

async function writeText(ctx: ToolContext, path: string, text: string): Promise<string> {
  const abs = ctx.resolvePath(path);
  try {
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, text, 'utf8');
  } catch (e) {
    throw new ToolError('io_error', `Cannot write ${abs}: ${(e as Error).message}.`);
  }
  return abs;
}

/** A scenario from a path or an inline object, validated against the session's project. */
async function loadScenario(ctx: ToolContext, args: { scenarioPath?: string; scenario?: Record<string, unknown> }, expectedExportId?: string): Promise<ScenarioCheck & { path?: string }> {
  if (args.scenarioPath) {
    const { path, text } = await readText(ctx, args.scenarioPath, 'scenario');
    return { ...parseScenarioText(text, ctx.session.project, { expectedExportId }), path };
  }
  if (args.scenario) return validateScenario(args.scenario, ctx.session.project, { expectedExportId });
  throw new ToolError('invalid_argument', 'Pass scenarioPath (a .cfscenario.json file) or scenario (the object). trace_scenario_from_route builds one from a combo route.');
}

const compactExecutions = (xs: ScenarioExecutionSummary[]) =>
  xs.map((x) => ({
    exec: x.exec,
    moveId: x.moveId,
    ...(x.linkId ? { linkId: x.linkId } : {}),
    startTick: x.startTick,
    contactTicks: x.contacts.map((c) => c.tick),
    endTick: x.endTick,
    endReason: x.endReason,
    ...(x.transitionFrame !== null ? { transitionFrame: x.transitionFrame } : {}),
  }));

const r3 = (v: number) => Math.round(v * 1000) / 1000 + 0;
const pose = (x: GeometryPose) => ({ position: x.position.map(r3), yawDeg: r3(x.yawDeg) });

/** Agent form of the geometric contact prediction: per step where both stand and, per hitbox, where it lands or how close it gets. */
export const compactGeometry = (g: ScenarioGeometry) => ({
  ok: g.ok,
  hurtboxes: g.hurtboxes,
  steps: g.steps.map((st) => ({
    step: st.step,
    moveId: st.moveId,
    startTick: st.startTick,
    attacker: pose(st.attacker),
    dummyAtStart: pose(st.victim),
    dummyInStepSpace: { position: st.placement.position.map(r3), yawDeg: r3(st.placement.yawDeg ?? 0) },
    ...(st.transitionFrame !== null ? { transitionFrame: st.transitionFrame } : {}),
    hitboxes: st.hitboxes.map((h) => ({
      hitboxId: h.hitboxId,
      window: [h.startFrame, h.endFrame],
      contactFrame: h.contactFrame,
      closest: h.closest,
      ...(h.hurtboxId ? { hurtboxId: h.hurtboxId } : {}),
      ...(h.marginal ? { marginal: h.marginal } : {}),
      ...(h.predictable ? {} : { predictable: false, attachBone: h.attachBone }),
    })),
  })),
  ...(g.unpredictable.length ? { unpredictable: g.unpredictable } : {}),
  ...(g.problems.length ? { problems: g.problems } : {}),
  conventions: GEOMETRY_CONVENTIONS,
});

const scenarioArgs = {
  scenarioPath: z.string().optional().describe('Path of a scenario file (combatforge.scenario.v1 JSON). Relative paths resolve against the server cwd.'),
  scenario: z.record(z.string(), z.unknown()).optional().describe('The scenario object itself, instead of scenarioPath.'),
};

const compareTool = defineTool({
  name: 'trace_compare',
  title: 'Compare an engine trace with the studio',
  description:
    'Reads a .cftrace.jsonl the Unreal CombatForge plugin recorded and checks it against the session project, tick for tick (60 Hz combat-clock ticks). Two separate verdicts: ' +
    'rules (summary.rulesOk): with the ENGINE\'s own contacts as input, are contact ticks, attacker / victim hitstop_end (tick, heldTicks), victim_actionable (tick, reaction), every cue tick, move_end (tick, frame), link transition frame and target start tick what the studio computes? Each check is {metric, subject, expected (studio), actual (engine), delta = actual − expected, ok}; ' +
    'contacts (summary.contactsOk): did the engine hit on the frames the studio predicts? forced scenario: exactly the injected contacts; geometry scenario: the studio\'s GEOMETRIC prediction (conventions G1-G13: the viewport hit test, dummy at distanceMeters / lateralMeters moving every tick by knockback / launch, root motion, targeting, chain carry, a forward simulation per shown frame; field geometry), each difference with its distances (studioFrame, engineFrame, framesLate, separation in m on both frames, closest approach, where the dummy stood) — an error, except bone-attached hitboxes (not predictable without the rig) and marginal_placement (a one-frame difference on a hitbox within 1 mm of the other outcome): warnings; a contact naming another hurtboxId than the studio\'s weak point: kind hurtbox; no scenario: predictContacts, warnings. ' +
    'Findings: stale_export (header exportId differs from expectedExportId: re-export and reload), unknown_move / unknown_link / unknown_hitbox, no_move_end, trace_ends_early, contact_not_allowed, scenario_mismatch, not_modelled. ' +
    'Result: ok (branch on it), summary (counts, worst = the biggest failed checks), text (a few lines for a person), findings, failedChecks (first 40), contactDifferences (first 20); verbose adds every check per execution. A trace that does not parse returns ok false, stage "parse" and the problems with line numbers.',
  input: {
    tracePath: z.string().describe(`Path of the engine trace (${ENGINE_TRACE_EXTENSION}).`),
    expectedExportId: z.string().optional().describe('exportId of the data the engine should have loaded (the UE export of the current project). Default: the scenario\'s exportId, if any.'),
    toleranceTicks: z.number().int().min(0).max(10).optional().describe('Allowed |delta| for tick metrics. Default 0 (the contract).'),
    ...scenarioArgs,
    verbose: z.boolean().optional().describe('Include every check of every execution. Default false.'),
  },
  readOnly: true,
  handler: async (args, ctx) => {
    const { path, text } = await readText(ctx, args.tracePath, 'trace');
    const parsed = parseEngineTrace(text);
    if (!parsed.ok || !parsed.trace) {
      const errors = parsed.problems.filter((p) => p.severity === 'error');
      return {
        ok: false,
        stage: 'parse',
        path,
        problemCount: parsed.problems.length,
        problems: parsed.problems.slice(0, 20),
        text: `The trace does not follow combatforge.trace.v1: ${errors.length} error(s), first on line ${errors[0]?.line}: ${errors[0]?.message}`,
      };
    }
    let scenario: TraceScenario | null = null;
    if (args.scenarioPath || args.scenario) {
      const sc = await loadScenario(ctx, args, args.expectedExportId);
      if (!sc.scenario) throw new ToolError('invalid_argument', `The scenario is invalid: ${sc.problems.map((p) => p.message).join('; ')}`, sc.problems);
      scenario = sc.scenario;
    }
    const r = compareEngineTrace(ctx.session.project, parsed.trace, {
      expectedExportId: args.expectedExportId,
      toleranceTicks: args.toleranceTicks,
      scenario,
      lines: parsed.lines,
      parseProblems: parsed.problems,
    });
    const failedChecks = r.executions.flatMap((x) => x.checks.filter((c) => !c.ok).map((c) => ({ actor: x.actor, exec: x.exec, moveId: x.moveId, ...c })));
    return {
      ok: r.ok,
      path,
      revision: ctx.session.revision,
      summary: r.summary,
      text: r.text,
      findings: r.findings,
      failedChecks: failedChecks.slice(0, MAX_FAILED),
      ...(failedChecks.length > MAX_FAILED ? { failedChecksOmitted: failedChecks.length - MAX_FAILED } : {}),
      contactSource: r.contactPrediction.source,
      ...(r.contactPrediction.geometry ? { geometry: compactGeometry(r.contactPrediction.geometry) } : {}),
      contactDifferences: r.contactPrediction.differences.slice(0, MAX_DIFFS),
      ...(r.contactPrediction.differences.length > MAX_DIFFS ? { contactDifferencesOmitted: r.contactPrediction.differences.length - MAX_DIFFS } : {}),
      ...(args.verbose ? { executions: r.executions } : {}),
    };
  },
});

const predictTool = defineTool({
  name: 'trace_predict',
  title: 'Write the trace the studio predicts for a scenario',
  description:
    'Runs a scenario (combatforge.scenario.v1) through the studio\'s timing rules and produces the complete trace the engine should record, in the very same .cftrace.jsonl format: a golden file for the Unreal runner, or something to diff. ' +
    'Actor "player", victim "dummy", exec = step index, steps[0] starts on tick 0; later steps enter through their link at the earliest tick the link can be taken. With outPath the file is written; without it the JSONL text is returned (field "trace"). ' +
    'Contacts: forced = first frame of each hitbox; geometry = the studio\'s geometric prediction (where each hitbox first touches the dummy at the scenario\'s distance, or that it misses: result field geometry with positions and closest approaches). A geometry chain whose link needs a hit that misses cannot run (error geometry_link_not_taken, like the engine). ' +
    'Result: executions (per step: startTick, contactTicks, endTick, endReason, transitionFrame out of it), lastTick, eventCount, warnings (things the studio model cannot express exactly), geometry (geometry scenarios). frames=true adds one "frame" sample per tick (large).',
  input: {
    ...scenarioArgs,
    outPath: z.string().optional().describe(`Where to write the predicted trace (${ENGINE_TRACE_EXTENSION}).`),
    exportId: z.string().optional().describe('exportId to put in the header (default: the scenario\'s).'),
    frames: z.boolean().optional().describe('Add per-tick move-clock samples. Default false.'),
  },
  handler: async (args, ctx) => {
    const sc = await loadScenario(ctx, args, args.exportId);
    if (!sc.ok || !sc.scenario) throw new ToolError('invalid_argument', `The scenario is invalid: ${sc.problems.filter((p) => p.severity === 'error').map((p) => p.message).join('; ')}. trace_validate_scenario shows every problem.`, sc.problems);
    const r = predictScenarioTrace(ctx.session.project, sc.scenario, { frames: args.frames, exportId: args.exportId });
    if (!r.ok || !r.trace)
      throw new ToolError('invalid_argument', `The scenario cannot run: ${r.problems.filter((p) => p.severity === 'error').map((p) => p.message).join('; ')}`, r.geometry ? { problems: r.problems, geometry: compactGeometry(r.geometry) } : r.problems);
    const text = serializeEngineTrace(r.trace);
    const path = args.outPath ? await writeText(ctx, args.outPath, text) : undefined;
    return {
      ok: true,
      revision: ctx.session.revision,
      scenario: sc.scenario.name,
      ...(path ? { path } : {}),
      eventCount: r.trace.events.length,
      lastTick: r.trace.events.reduce((m, e) => Math.max(m, e.tick), 0),
      executions: compactExecutions(r.executions),
      warnings: r.problems.filter((p) => p.severity === 'warning').map((p) => p.message),
      ...(r.geometry ? { geometry: compactGeometry(r.geometry) } : {}),
      ...(path ? {} : { trace: text }),
    };
  },
});

const fromRouteTool = defineTool({
  name: 'trace_scenario_from_route',
  title: 'Build a scenario from a combo route',
  description:
    'The common case: "run this combo against a dummy that takes / blocks / is not there". Builds a combatforge.scenario.v1 from a combo route (routeId) or a list of move ids: consecutive moves are joined by the source move\'s link into the next one (one that can be taken under the victim mode). ' +
    'contacts "forced" (default) injects contacts at the studio\'s predicted frames (first frame of each hitbox) to test the timing rules alone; "geometry" lets the engine\'s overlap tests decide, and the studio predicts them geometrically (the placement check of pipeline_gate). With outPath the scenario is written as JSON. ' +
    'Result: scenario, ok + problems (validation against the project), predicted (per step: startTick, contactTicks, endTick, transitionFrame) when it can run, geometry (geometry mode: per step and hitbox where it lands or its closest approach).',
  input: {
    routeId: z.string().optional().describe('Combo route id (any weapon).'),
    moveIds: z.array(z.string()).optional().describe('Alternative: the chain of move ids.'),
    victim: z.enum(['hit', 'block', 'absent']).optional().describe('Dummy behaviour: takes every hit, blocks every hit, or is not there. Default hit.'),
    contacts: z.enum(['forced', 'geometry']).optional().describe('Contact source in the engine. Default forced.'),
    name: z.string().optional().describe('Scenario name. Default: route name + victim mode.'),
    exportId: z.string().optional().describe('exportId of the data the scenario is written for.'),
    distanceMeters: z.number().min(0).max(20).optional().describe('Dummy distance in front of the attacker, meters. Default 1.6 (engine side).'),
    lateralMeters: z.number().min(-10).max(10).optional().describe('Dummy offset to the attacker\'s right, meters. Default 0.'),
    enemyId: z.string().optional().describe('Geometry: test against this enemy\'s authored hurtboxes instead of the default body capsule (both the studio and the Unreal runner).'),
    outPath: z.string().optional().describe('Where to write the scenario (.cfscenario.json).'),
  },
  handler: async (args, ctx) => {
    if (!args.routeId && !args.moveIds?.length) throw new ToolError('invalid_argument', 'Pass routeId or moveIds.');
    let scenario: TraceScenario;
    try {
      scenario = scenarioFromRoute(ctx.session.project, args);
    } catch (e) {
      throw new ToolError('not_found', `${(e as Error).message}. Check the ids with project_get / analyze_route.`);
    }
    const check = validateScenario(scenario, ctx.session.project);
    const path = args.outPath ? await writeText(ctx, args.outPath, JSON.stringify(scenario, null, 2) + '\n') : undefined;
    const pred = check.ok ? predictScenarioTrace(ctx.session.project, scenario) : null;
    return {
      ok: check.ok,
      revision: ctx.session.revision,
      scenario,
      ...(path ? { path } : {}),
      problems: pred ? pred.problems : check.problems,
      ...(pred?.ok ? { predicted: compactExecutions(pred.executions) } : {}),
      ...(pred?.geometry ? { geometry: compactGeometry(pred.geometry) } : {}),
    };
  },
});

const validateTool = defineTool({
  name: 'trace_validate_scenario',
  title: 'Validate a scenario',
  description:
    'Checks a combatforge.scenario.v1 against the format and the session project: format id, victim mode, contacts mode, every move exists, every later step names a link of the previous move into it that can be taken under the victim mode (a link whose condition never holds is an error), exportId vs expectedExportId (warning). ' +
    'Result: ok, problems [{severity, code, message, step}], and when valid the predicted steps (startTick, contactTicks, endTick, transitionFrame in 60 Hz ticks / frames).',
  input: {
    ...scenarioArgs,
    expectedExportId: z.string().optional().describe('Current exportId: a scenario written for another export gets a warning.'),
  },
  readOnly: true,
  handler: async (args, ctx) => {
    const sc = await loadScenario(ctx, args, args.expectedExportId);
    const pred = sc.ok && sc.scenario ? predictScenarioTrace(ctx.session.project, sc.scenario) : null;
    return {
      ok: sc.ok,
      ...(sc.path ? { path: sc.path } : {}),
      problems: pred ? pred.problems : sc.problems,
      ...(pred?.ok ? { steps: compactExecutions(pred.executions) } : {}),
      ...(pred?.geometry ? { geometry: compactGeometry(pred.geometry) } : {}),
    };
  },
});

export const tools: ToolModule = [compareTool, predictTool, fromRouteTool, validateTool];
