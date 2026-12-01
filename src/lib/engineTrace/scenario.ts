/**
 * Scenarios (`combatforge.scenario.v1`, see ./schema.ts): validation, the trace the studio predicts for one, and a
 * scenario built from a combo route.
 *
 * Predicted run (docs/phase5-contract.md §4 / §4.1):
 * - actor `player`, victim `dummy`, exec = step index (0-based), steps[0] starts on tick 0.
 * - Contacts of a step: `absent` → none (every move whiffs). `forced`: `predictContacts(move)` (first frame of each
 *   hitbox, `blocked` in block mode). `geometry`: the studio's geometric prediction (./geometry.ts: the viewport's hit
 *   test with the dummy at distanceMeters / lateralMeters, root motion, targeting, chain carry of the attacker's root
 *   and the dummy's knockback); a link that needs a hit the geometry says misses makes the prediction fail
 *   (`geometry_link_not_taken`), like the engine's runner.
 * - Step i+1 is entered through `linkId` at the transition frame of `predictTransition` (rule 1) under the hit state of
 *   step i; contacts of step i at or after that frame never happen. A link that can never be taken is an error.
 * - The last step runs to its last frame; its pending cues and the victim's stun finish on the virtual clock.
 */
import type { CombatProject, ComboLink, MoveData } from '../../types/combat';
import { findLink } from '../combatMath';
import { predictContacts, type ContactEvent } from '../feelTimeline';
import { resolveFeelOptions } from '../hitFeel';
import {
  buildPredictedTrace,
  predictExecution,
  predictTransition,
  projectMoves,
  type AssembledExecution,
  type CarriedStop,
  type PredictedExecution,
} from './predict';
import { TRACE_SCENARIO_FORMAT, type EngineTrace, type TraceScenario } from './schema';
import { predictScenarioGeometry, searchForwardShift, shiftHitbox, type ScenarioGeometry } from './geometry';

export const SCENARIO_ACTOR = 'player';
export const SCENARIO_VICTIM = 'dummy';
export const SCENARIO_EXTENSION = '.cfscenario.json';

export interface ScenarioProblem {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  /** Step index the problem is about. */
  step?: number;
}

export interface ScenarioCheck {
  ok: boolean;
  /** The scenario with defaults filled in, or null when its shape is unusable. */
  scenario: TraceScenario | null;
  problems: ScenarioProblem[];
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Contacts the scenario's victim takes from one execution of `move` (before any link cut). */
export function scenarioContacts(move: MoveData, scenario: Pick<TraceScenario, 'victim'>): ContactEvent[] {
  if (scenario.victim.mode === 'absent') return [];
  return predictContacts(move, { blocked: scenario.victim.mode === 'block' });
}

/** Parses scenario JSON text and validates it (`validateScenario`). */
export function parseScenarioText(text: string, project: CombatProject, opts: { expectedExportId?: string } = {}): ScenarioCheck {
  let v: unknown;
  try {
    v = JSON.parse(text.replace(/^﻿/, ''));
  } catch (e) {
    return { ok: false, scenario: null, problems: [{ severity: 'error', code: 'invalid_json', message: `scenario is not valid JSON (${(e as Error).message})` }] };
  }
  return validateScenario(v, project, opts);
}

/**
 * Checks a scenario object against the format and the project: format id, victim mode, contacts mode, steps; every
 * move exists; every later step names a link of the previous move that targets it and can be taken under the
 * scenario's hit state. `expectedExportId` / the scenario's own exportId differing is a warning.
 */
export function validateScenario(value: unknown, project: CombatProject, opts: { expectedExportId?: string } = {}): ScenarioCheck {
  const problems: ScenarioProblem[] = [];
  const err = (code: string, message: string, step?: number) => problems.push({ severity: 'error', code, message, ...(step !== undefined ? { step } : {}) });
  const warn = (code: string, message: string, step?: number) => problems.push({ severity: 'warning', code, message, ...(step !== undefined ? { step } : {}) });
  if (!isObj(value)) {
    err('not_an_object', 'a scenario is one JSON object');
    return { ok: false, scenario: null, problems };
  }
  if (value.format !== TRACE_SCENARIO_FORMAT) err('wrong_format', `format must be "${TRACE_SCENARIO_FORMAT}", got ${JSON.stringify(value.format)}`);
  const name = typeof value.name === 'string' && value.name.trim() ? value.name : 'scenario';
  if (typeof value.name !== 'string' || !value.name.trim()) warn('missing_name', 'name missing: using "scenario"');
  const victim = isObj(value.victim) ? value.victim : {};
  if (!isObj(value.victim)) err('missing_victim', 'victim: {mode: "hit" | "block" | "absent"} is required');
  const mode = victim.mode;
  if (mode !== 'hit' && mode !== 'block' && mode !== 'absent') err('bad_victim_mode', `victim.mode must be "hit", "block" or "absent", got ${JSON.stringify(mode)}`);
  const num = (k: 'distanceMeters' | 'lateralMeters', min: number) => {
    const x = victim[k];
    if (x === undefined) return undefined;
    if (typeof x !== 'number' || !Number.isFinite(x) || x < min) {
      err('bad_victim_field', `victim.${k} must be a number${min > -Infinity ? ` >= ${min}` : ''}, got ${JSON.stringify(x)}`);
      return undefined;
    }
    return x;
  };
  const distanceMeters = num('distanceMeters', 0);
  const lateralMeters = num('lateralMeters', -Infinity);
  let enemyId: string | undefined;
  if (victim.enemyId !== undefined) {
    if (typeof victim.enemyId !== 'string' || !victim.enemyId) err('bad_victim_field', `victim.enemyId must be an enemy id, got ${JSON.stringify(victim.enemyId)}`);
    else if (!(project.enemies ?? []).some((e) => e.id === victim.enemyId)) err('unknown_enemy', `victim.enemyId ${victim.enemyId} is not an enemy of the project`);
    else enemyId = victim.enemyId;
  }
  const contacts = value.contacts;
  if (contacts !== 'forced' && contacts !== 'geometry') err('bad_contacts_mode', `contacts must be "forced" or "geometry", got ${JSON.stringify(contacts)}`);
  if (value.exportId !== undefined && typeof value.exportId !== 'string') err('bad_export_id', 'exportId must be a string');
  const steps: { moveId: string; linkId?: string }[] = [];
  if (!Array.isArray(value.steps) || value.steps.length === 0) err('no_steps', 'steps must be a non-empty array of {moveId, linkId?}');
  else
    value.steps.forEach((s, i) => {
      if (!isObj(s) || typeof s.moveId !== 'string') {
        err('bad_step', `steps[${i}] must be {moveId: string, linkId?: string}`, i);
        return;
      }
      if (s.linkId !== undefined && typeof s.linkId !== 'string') err('bad_step', `steps[${i}].linkId must be a string`, i);
      steps.push({ moveId: s.moveId, ...(typeof s.linkId === 'string' ? { linkId: s.linkId } : {}) });
    });
  if (problems.some((p) => p.severity === 'error')) return { ok: false, scenario: null, problems };

  const scenario: TraceScenario = {
    format: TRACE_SCENARIO_FORMAT,
    name,
    ...(typeof value.exportId === 'string' ? { exportId: value.exportId } : {}),
    victim: {
      mode: mode as TraceScenario['victim']['mode'],
      ...(distanceMeters !== undefined ? { distanceMeters } : {}),
      ...(lateralMeters !== undefined ? { lateralMeters } : {}),
      ...(enemyId !== undefined ? { enemyId } : {}),
    },
    contacts: contacts as TraceScenario['contacts'],
    steps,
  };
  if (opts.expectedExportId && scenario.exportId && scenario.exportId !== opts.expectedExportId)
    warn('stale_export', `scenario was written for export ${scenario.exportId}, the current export is ${opts.expectedExportId}`);
  if (steps[0]?.linkId) warn('first_step_link', 'steps[0].linkId is ignored: the first step starts on tick 0', 0);
  problems.push(...resolveSteps(project, scenario).problems);
  return { ok: !problems.some((p) => p.severity === 'error'), scenario, problems };
}

interface ResolvedStep {
  move: MoveData;
  link: ComboLink | null;
  /** All contacts the victim would take (before the link cut). */
  contacts: ContactEvent[];
  /** Transition frame OUT of this step into the next, null for the last step. */
  transitionFrame: number | null;
}

function resolveSteps(project: CombatProject, scenario: TraceScenario): { steps: ResolvedStep[]; problems: ScenarioProblem[] } {
  const problems: ScenarioProblem[] = [];
  const moves = projectMoves(project);
  const out: ResolvedStep[] = [];
  scenario.steps.forEach((s, i) => {
    const move = moves.get(s.moveId);
    if (!move) {
      problems.push({ severity: 'error', code: 'unknown_move', message: `steps[${i}]: move ${s.moveId} is not in the project`, step: i });
      return;
    }
    let link: ComboLink | null = null;
    if (i > 0) {
      const prev = out[i - 1];
      if (!prev) return;
      if (!s.linkId) problems.push({ severity: 'error', code: 'missing_link', message: `steps[${i}]: linkId is required (the link of ${prev.move.id} into ${s.moveId})`, step: i });
      else {
        link = prev.move.nextCombos.find((l) => l.id === s.linkId) ?? null;
        if (!link) problems.push({ severity: 'error', code: 'unknown_link', message: `steps[${i}]: ${prev.move.id} has no link ${s.linkId}`, step: i });
        else if (link.targetMoveId !== s.moveId)
          problems.push({ severity: 'error', code: 'link_target_mismatch', message: `steps[${i}]: link ${s.linkId} leads to ${link.targetMoveId}, not ${s.moveId}`, step: i });
        else {
          const tr = predictTransition(prev.move, link, prev.contacts);
          if (!tr.ok) problems.push({ severity: 'error', code: 'link_never_allowed', message: `steps[${i}]: link ${s.linkId} from ${prev.move.id}: ${tr.reason}`, step: i });
          else prev.transitionFrame = tr.transitionFrame;
        }
      }
    }
    out.push({ move, link, contacts: scenarioContacts(move, scenario), transitionFrame: null });
  });
  return { steps: out, problems };
}

/**
 * The geometric contact prediction of a (valid) `geometry` scenario, or null when the scenario does not resolve against
 * the project. Same steps / feel as `predictScenarioTrace`.
 */
export function scenarioGeometry(project: CombatProject, scenario: TraceScenario): ScenarioGeometry | null {
  const { steps, problems } = resolveSteps(project, scenario);
  if (problems.some((x) => x.severity === 'error') || steps.length !== scenario.steps.length) return null;
  return predictScenarioGeometry(project, scenario, steps, resolveFeelOptions(project));
}

/**
 * Smallest forward shift (m, 0.01 steps up to `max`, default 2) of hitbox `hitboxId` of move `moveId` (root space +Z,
 * every use of the move) with which the scenario's geometric prediction lands that hitbox in step `step` (the whole
 * chain is played again: the moving victim, the carried root); null when none does.
 */
export function scenarioReachFix(
  project: CombatProject,
  scenario: TraceScenario,
  step: number,
  moveId: string,
  hitboxId: string,
  opts: { step?: number; max?: number } = {},
): number | null {
  const shifted = (dz: number): CombatProject => ({
    ...project,
    weapons: project.weapons.map((w) => (w.moves.some((m) => m.id === moveId) ? { ...w, moves: w.moves.map((m) => (m.id === moveId ? shiftHitbox(m, hitboxId, dz) : m)) } : w)),
  });
  return searchForwardShift((dz) => {
    const g = scenarioGeometry(shifted(dz), scenario);
    return !!g?.predictions[step]?.contacts.some((c) => c.hitboxId === hitboxId);
  }, opts);
}

export interface ScenarioExecutionSummary {
  exec: number;
  moveId: string;
  linkId?: string;
  startTick: number;
  /** Contacts that happen: move frame and absolute tick. */
  contacts: { frame: number; hitboxId: string; tick: number; blocked: boolean }[];
  endTick: number;
  endReason: 'finished' | 'cancelled' | 'interrupted';
  /** Transition frame c out of this step (null for the last). */
  transitionFrame: number | null;
  warnings: string[];
}

export interface ScenarioPrediction {
  ok: boolean;
  problems: ScenarioProblem[];
  trace: EngineTrace | null;
  executions: ScenarioExecutionSummary[];
  /** Per-step predictions (relative ticks), for callers that need more than the trace. */
  predictions: PredictedExecution[];
  /** `geometry` scenarios: the geometric contact prediction (positions, per-hitbox distances). */
  geometry?: ScenarioGeometry;
}

/**
 * The complete trace the studio predicts for `scenario` (same format as the engine's, so it can be written as a golden
 * file, diffed, or compared with `compareEngineTrace`). `frames: true` adds the per-tick `frame` samples.
 */
export function predictScenarioTrace(
  project: CombatProject,
  scenarioValue: unknown,
  opts: { frames?: boolean; exportId?: string } = {},
): ScenarioPrediction {
  const check = validateScenario(scenarioValue, project, { expectedExportId: opts.exportId });
  if (!check.ok || !check.scenario) return { ok: false, problems: check.problems, trace: null, executions: [], predictions: [] };
  const scenario = check.scenario;
  const { steps } = resolveSteps(project, scenario);
  const feel = resolveFeelOptions(project);
  const execs: AssembledExecution[] = [];
  let preds: PredictedExecution[] = [];
  let geometry: ScenarioGeometry | undefined;
  if (scenario.contacts === 'geometry') {
    geometry = predictScenarioGeometry(project, scenario, steps, feel, { frames: !!opts.frames });
    const geoProblems = geometry.problems.map((x) => ({ ...x }));
    if (!geometry.ok) return { ok: false, problems: [...check.problems, ...geoProblems], trace: null, executions: [], predictions: [], geometry };
    check.problems.push(...geoProblems);
    preds = geometry.predictions;
    geometry.steps.forEach((g, i) => (steps[i].transitionFrame = g.transitionFrame));
  } else {
    let carry: CarriedStop | null = null;
    for (const s of steps) {
      const c = s.transitionFrame;
      const p = predictExecution(s.move, s.contacts, {
        feel,
        end: c === null ? { kind: 'finished' } : { kind: 'handover', transitionFrame: c },
        frames: !!opts.frames,
        carryIn: carry,
      });
      preds.push(p);
      carry = p.carryOut ?? null;
    }
  }
  let start = 0;
  preds.forEach((p, i) => {
    const s = steps[i];
    const prev = execs[i - 1];
    execs.push({
      actor: SCENARIO_ACTOR,
      exec: i,
      startTick: start,
      victim: SCENARIO_VICTIM,
      prediction: p,
      ...(prev && s.link ? { from: { exec: prev.exec, moveId: prev.prediction.moveId, linkId: s.link.id, frame: preds[i - 1].moveEnd.frame + 1 } } : {}),
    });
    if (p.handoverTick !== null) start += p.handoverTick;
  });
  const trace = buildPredictedTrace(execs, { exportId: opts.exportId ?? scenario.exportId, scenario: scenario.name });
  const executions: ScenarioExecutionSummary[] = execs.map((x, i) => ({
    exec: x.exec,
    moveId: x.prediction.moveId,
    ...(steps[i].link ? { linkId: steps[i].link!.id } : {}),
    startTick: x.startTick,
    contacts: x.prediction.contacts.map((c) => ({ frame: c.frame, hitboxId: c.hitboxId, tick: x.startTick + c.tick, blocked: c.blocked })),
    endTick: x.startTick + x.prediction.moveEnd.tick,
    endReason: x.prediction.moveEnd.reason,
    transitionFrame: steps[i].transitionFrame,
    warnings: x.prediction.warnings,
  }));
  const problems = [...check.problems, ...preds.flatMap((p, i) => p.warnings.map((w) => ({ severity: 'warning' as const, code: 'not_modelled', message: w, step: i })))];
  return { ok: true, problems, trace, executions, predictions: preds, ...(geometry ? { geometry } : {}) };
}

export interface ScenarioFromRouteOptions {
  /** Route id (`comboRoutes[].id`) of any weapon; or give `moveIds`. */
  routeId?: string;
  moveIds?: string[];
  victim?: TraceScenario['victim']['mode'];
  contacts?: TraceScenario['contacts'];
  name?: string;
  exportId?: string;
  distanceMeters?: number;
  lateralMeters?: number;
  /** Test geometry against this enemy's authored hurtboxes instead of the default body (G2). */
  enemyId?: string;
}

/**
 * A scenario that plays a route (or a list of move ids) against a dummy: consecutive moves are joined by the first link
 * of the previous move that targets the next one and can be taken under the victim mode (else the first such link,
 * which `validateScenario` then reports). Throws an Error with a readable message when the route / a move / a link is
 * missing.
 */
export function scenarioFromRoute(project: CombatProject, opts: ScenarioFromRouteOptions): TraceScenario {
  let moveIds = opts.moveIds;
  let routeName: string | undefined;
  if (opts.routeId) {
    const route = project.weapons.flatMap((w) => w.comboRoutes).find((r) => r.id === opts.routeId);
    if (!route) throw new Error(`no combo route ${opts.routeId} in the project`);
    moveIds = route.moveIds;
    routeName = route.name;
  }
  if (!moveIds || moveIds.length === 0) throw new Error('give routeId or a non-empty moveIds list');
  const moves = projectMoves(project);
  const victim = { mode: opts.victim ?? 'hit' } as TraceScenario['victim'];
  if (opts.distanceMeters !== undefined) victim.distanceMeters = opts.distanceMeters;
  if (opts.lateralMeters !== undefined) victim.lateralMeters = opts.lateralMeters;
  if (opts.enemyId !== undefined) victim.enemyId = opts.enemyId;
  const steps: TraceScenario['steps'] = [];
  moveIds.forEach((id, i) => {
    const move = moves.get(id);
    if (!move) throw new Error(`move ${id} is not in the project`);
    if (i === 0) {
      steps.push({ moveId: id });
      return;
    }
    const prev = moves.get(moveIds![i - 1])!;
    const candidates = prev.nextCombos.filter((l) => l.targetMoveId === id);
    if (candidates.length === 0) throw new Error(`${prev.id} has no link into ${id}`);
    const contacts = scenarioContacts(prev, { victim });
    const link = candidates.find((l) => predictTransition(prev, l, contacts).ok) ?? findLink(prev, id)!;
    steps.push({ moveId: id, linkId: link.id });
  });
  return {
    format: TRACE_SCENARIO_FORMAT,
    name: opts.name ?? `${routeName ?? moveIds.join(' > ')} vs ${victim.mode} dummy`,
    ...(opts.exportId ? { exportId: opts.exportId } : {}),
    victim,
    contacts: opts.contacts ?? 'forced',
    steps,
  };
}
