/**
 * The pipeline gate (Phase 5): ONE answer to "is it done?" for a weapon (optionally limited to some of its routes),
 * with the three machine criteria of docs/intent/ai-agent-pipeline.md side by side and, when it is not done, the
 * ordered next actions (`actions.ts`). Pure and deterministic: same project + options → same result. The MCP tool
 * `pipeline_gate` and the Lab "Baseline" tab call this function, so the agent and the person see the same numbers.
 *
 * Criterion 1 — baseline. Every attack move of the scope is evaluated in its role against the weapon's resolved
 *   profile (`evaluateMoveAgainst`), every route of the scope with `evaluateRoute`. Passes only when every attack move
 *   is `pass` (not `incomplete`: missing v3 data is not a pass), every route is `pass` (route metrics AND steps), the
 *   scope has at least one attack, every route of the scope has at least one attack, and the brief (when given)
 *   matches: each route has exactly `hits` attacks and its last attack reacts with `ending`. This is what keeps the
 *   gate from being passed by deleting things: the role targets require a swing cue, an on_hit impact cue, a hit
 *   reaction, hitstop; a move without them fails or is incomplete; an empty scope is a blocker.
 * Criterion 2 — rules. `validateProject` issues of the scope (the weapon's moves, the weapon itself, project-level
 *   settings; enemy issues are out of scope and only counted) and the Lab checklist findings of every move of the
 *   scope, at or above `threshold` (default `info`: strict, everything either tool says is a violation; the Export
 *   tab only blocks on errors, the gate is deliberately stricter). The checklist runs headlessly: `slow_response`
 *   needs the viewport's rig and never runs here (reported in `rulesNotRun`).
 * Criterion 3 — engine (`engine.ts`). Every route of the scope (and every attack move outside the routes) needs, on
 *   the current exportId and against a dummy that takes the hits: TIMING verified (a forced or geometry run whose rule
 *   checks pass) and, by default, PLACEMENT verified (a geometry run whose contacts equal the studio's geometric
 *   prediction and in which every scheduled hit lands). Timing alone is `timing_only`; not run / stale / no exportId /
 *   mismatch / misses / placement_mismatch / not_predictable = not verified, which is not a pass.
 *
 * Basis: criteria 1 and 2 use PREDICTED contacts (geometry-free: the first frame of each hitbox), like the validator,
 * the Balance Sim and every MCP analysis tool. The engine check compares rule conformance with the engine's OWN
 * contacts (timing) and, in a `geometry` scenario, the engine's contacts with the studio's geometric prediction
 * (placement: the viewport's hit test with the dummy at the scenario's distance) — two separate verdicts.
 */
import type { CombatProject, HitReactionType, MoveData } from '../../types/combat';
import { DEFAULT_HUMAN_REACTION_FRAMES } from '../feelDefaults';
import { resolveFeelOptions } from '../hitFeel';
import {
  evaluateMoveAgainst,
  evaluateRoute,
  inferMoveRole,
  metricLine,
  resolveBaseline,
  type MoveEvaluation,
  type RouteEvaluation,
  type Verdict,
} from '../baseline';
import { isAttack } from '../../features/lab/labMetrics';
import { CHECKLIST_RULES, runChecklist, SEVERITY_ORDER, type Finding } from '../../features/lab/checklist';
import { validateProject, type ValidationIssue } from '../../features/exporters/validator';
import { planActions, type PlannerInput } from './actions';
import { evaluateEngine } from './engine';
import { STAGES, type BaselineCriterion, type EngineMiss, type EngineUnit, type GateOptions, type GateResult, type NextAction, type RulesCriterion, type Severity } from './types';

/** One action per hit that does not land: its numbers and, when a forward shift lands it, a ready move_update. */
function missActions(u: EngineUnit, misses: readonly EngineMiss[], engineAgrees: boolean, base: Omit<NextAction, 'step' | 'change' | 'hint'>): Omit<NextAction, 'step'>[] {
  const acts: Omit<NextAction, 'step'>[] = [];
  for (const m of misses) {
    const fix = m.forwardFixMeters;
    const pos = m.position;
    const to = pos && fix !== null ? Math.round((pos[2] + fix) * 1000) / 1000 : null;
    acts.push({
      ...base,
      key: `engine:${u.id}:${m.moveId}:${m.hitboxId}`,
      moveId: m.moveId,
      ...(u.kind === 'route' ? { routeId: u.id } : {}),
      field: `hitboxes[${m.hitboxId}].position[2]`,
      current: pos ? pos[2] : null,
      target: to,
      change: fix !== null ? `hit does not land: reach +${fix.toFixed(2)} m` : 'hit does not land: no forward shift up to 2 m reaches',
      because: [
        engineAgrees ? `engine ${u.kind} ${u.id}: misses (the studio and the engine agree)` : `engine ${u.kind} ${u.id}: ${u.status}; the studio's geometry predicts a miss, so a geometry run cannot show this hit landing`,
        `step ${m.step} ${m.moveId} ${m.hitboxId}: closest ${m.closest ? `${m.closest.distance.toFixed(3)} m on frame ${m.closest.frame}` : '— (the chain stops before this step)'} at dummy ${m.distanceMeters} m`,
      ],
      hint:
        `${engineAgrees ? 'the studio and the engine agree that' : 'the studio\'s geometric prediction (the viewport hit test) says'} ${m.hitboxId} of ${m.moveId} does not touch the dummy at ${m.distanceMeters} m${m.lateralMeters ? ` / ${m.lateralMeters} m right` : ''}. ` +
        (fix !== null ? `Moving the hitbox ${fix.toFixed(2)} m forward lands it (apply); a longer hitbox or more forward root motion before frame ${m.closest?.frame ?? '?'} also works. ` : 'Lengthen the hitbox / add forward root motion, or the spacing is wrong. ') +
        'If the spacing is not what the brief means, record the geometry run at the intended victim.distanceMeters instead. Then pipeline_gate again and record the geometry run.',
      apply:
        to !== null && pos ? { tool: 'move_update', args: { moveId: m.moveId, items: [{ collection: 'hitboxes', op: 'update', id: m.hitboxId, value: { position: [pos[0], pos[1], to] } }] } } : null,
    });
  }
  return acts.length ? acts : [{ ...base, change: 'hits do not land', hint: 'see placementDetail' }];
}

/** The engine-stage actions of one unit that is not verified: which run is missing, or what to change. */
function engineUnitActions(u: EngineUnit): Omit<NextAction, 'step'>[] {
  const target = u.kind === 'route' ? { routeId: u.id } : { moveId: u.id };
  const sel = u.kind === 'route' ? `routeId: "${u.id}"` : `moveIds: ["${u.id}"]`;
  const because = [
    `engine ${u.kind} ${u.id}: ${u.status} (timing ${u.timing}, placement ${u.placement})${u.note ? `: ${u.note}` : ''}`,
    ...(u.worst ?? []),
    ...(u.placementDetail ?? []),
  ];
  const base = { stage: 'engine' as const, key: `engine:${u.id}`, ...target, field: 'engine trace', current: u.status, target: 'verified', because, apply: null };
  const geometryRun =
    `record a geometry run: trace_scenario_from_route {${sel}, victim: "hit", contacts: "geometry", outPath: "<name>.cfscenario.json"}, ue_run_scenario {project, scenarioPath: <that file>}, then pipeline_gate with traces [{tracePath: <its trace>, scenarioPath: <that file>}] (a geometry run also verifies the timing)`;
  // the studio's own geometry already says a hit misses at the default spacing: a geometry run cannot pass, fix the reach
  if (u.studioMisses?.length && (u.status === 'timing_only' || u.status === 'not_run' || u.status === 'not_verified' || u.status === 'stand_in'))
    return missActions(u, u.studioMisses, false, base);
  switch (u.status) {
    case 'mismatch':
      return [{ ...base, change: 'engine timing disagrees with the studio: investigate', hint: 'the engine ran the current data but its timing differs from the studio rules (trace_compare lists every failed check). This is a plugin / scenario problem, not a tuning problem: do not change the move data to make it match' }];
    case 'stale':
      return [{ ...base, change: 're-export, reload, record again', hint: `the engine ran older data. ue_run_scenario compiles the session data on each run: run it again (${u.placement === 'stale' ? 'the geometry run' : 'the scenario'}), then pipeline_gate with the new trace` }];
    case 'timing_only':
      return [{ ...base, change: 'run a geometry scenario (hits never seen landing in the engine)', hint: `timing is verified, but no run shows the hits landing where the studio predicts. ${geometryRun}` }];
    case 'placement_mismatch':
      return [{ ...base, change: 'engine contacts differ from the studio geometry: investigate', hint: 'the engine\'s overlap test lands other hits / frames than the studio\'s geometric prediction (placementDetail: hitbox, frames early / late, studio separation in m). A placement-convention / plugin / export problem (where the dummy stands, root motion, targeting, chain carry): report it, do not change the move data to make it match' }];
    case 'not_predictable':
      return [{ ...base, change: 'bone-attached hitbox: placement cannot be predicted without the rig', hint: 'the studio places bone / socket hitboxes only with the 3D rig; the engine places them at the root offset. Verify these hits in the viewport (Studio tab with the GLB) or attach the hitbox to root; the gate cannot judge this placement' }];
    case 'misses':
      return missActions(u, u.misses ?? [], true, base);
    default:
      return [
        {
          ...base,
          change: u.timing === 'verified' ? 'run a geometry scenario' : 'export, run the scenario in Unreal, compare',
          hint:
            u.timing === 'verified'
              ? geometryRun
              : u.kind === 'route'
                ? `run it in Unreal (plugin installed and built: ue_install_plugin). ${geometryRun}. A forced run (ue_run_scenario {project, routeId: "${u.id}"} → pipeline_gate traces [{tracePath, routeId: "${u.id}"}]) verifies the timing only`
                : `run it in Unreal: ${geometryRun}`,
        },
      ];
  }
}

export const GATE_BASIS =
  'Criteria 1 and 2 use predicted contacts (geometry-free: the first frame of each hitbox), like the validator, the Balance Sim and the analyze_* tools. ' +
  'The engine check (criterion 3) has two parts: timing = the ENGINE\'s contacts fed into the studio\'s timing rules (rule conformance, 0 ticks tolerance; a forced or geometry run), ' +
  'placement = a geometry run whose contacts equal the studio\'s geometric prediction (the viewport hit test, dummy at the scenario distance, root motion / targeting / chain carry) with every scheduled hit landing. Both are required by default.';

/** Checklist rules that cannot run without a screen, and why. */
export const HEADLESS_SKIPPED_RULES: readonly { rule: string; why: string }[] = [
  { rule: 'slow_response', why: 'needs the first frame whose pose visibly changes, measured on the 3D rig in the Studio viewport' },
];

const emptyTally = () => ({ pass: 0, fail: 0, incomplete: 0, na: 0 });
const tallyKey = (v: Verdict): 'pass' | 'fail' | 'incomplete' | 'na' => (v === 'n/a' ? 'na' : v);

function issueLines(prefix: string, ev: Pick<MoveEvaluation, 'metrics'>): string[] {
  return ev.metrics
    .filter((m) => m.status === 'fail' || m.status === 'missing')
    .map((m) => `${prefix}${metricLine(m)}${m.status === 'missing' ? ' (missing)' : m.delta ? ` → ${m.delta > 0 ? '+' : ''}${m.delta}` : ''}`);
}

/** The gate verdict (see the file header). Throws an Error when the weapon / a route id does not exist. */
export function runGate(project: CombatProject, opts: GateOptions): GateResult {
  const weapon = project.weapons.find((w) => w.id === opts.weaponId);
  if (!weapon) throw new Error(`weapon not found: ${opts.weaponId}`);
  for (const id of opts.routeIds ?? []) if (!weapon.comboRoutes.some((r) => r.id === id)) throw new Error(`route ${id} is not a route of ${weapon.id}`);
  const human = opts.humanReactionFrames ?? DEFAULT_HUMAN_REACTION_FRAMES;
  const threshold: Severity = opts.threshold ?? 'info';
  const feel = resolveFeelOptions(project);
  const resolved = resolveBaseline(project, weapon);

  // ---- scope
  const routes = opts.routeIds?.length ? weapon.comboRoutes.filter((r) => opts.routeIds!.includes(r.id)) : weapon.comboRoutes;
  const scopeIds = new Set<string>(opts.routeIds?.length ? routes.flatMap((r) => r.moveIds) : weapon.moves.map((m) => m.id));
  const moves: MoveData[] = weapon.moves.filter((m) => scopeIds.has(m.id));
  const attackMoves = moves.filter(isAttack);

  // ================================================================ criterion 1: baseline
  const moveEvals = new Map<string, MoveEvaluation>();
  for (const m of moves) {
    const inf = inferMoveRole(weapon, m, project.baseline?.moveRoles);
    moveEvals.set(m.id, evaluateMoveAgainst(m, isAttack(m) ? inf.role : null, resolved, { feel, humanReactionFrames: human, roleSource: inf.source }));
  }
  const routeEvals: { route: (typeof routes)[number]; ev: RouteEvaluation }[] = routes.map((route) => ({ route, ev: evaluateRoute(project, weapon.id, { routeId: route.id, feel, humanReactionFrames: human }) }));
  const bMoves = emptyTally();
  for (const m of attackMoves) bMoves[tallyKey(moveEvals.get(m.id)!.verdict)]++;
  const bRoutes = emptyTally();
  for (const { ev } of routeEvals) bRoutes[tallyKey(ev.overall)]++;
  const bIssues: string[] = [];
  let failingMetrics = 0;
  let missingMetrics = 0;
  for (const m of attackMoves) {
    const ev = moveEvals.get(m.id)!;
    failingMetrics += ev.counts.fail;
    missingMetrics += ev.counts.missing;
    bIssues.push(...issueLines(`${m.id} `, ev));
  }
  for (const { route, ev } of routeEvals) {
    failingMetrics += ev.counts.fail;
    missingMetrics += ev.counts.missing;
    bIssues.push(...issueLines(`route ${route.id} `, ev));
  }
  const blockers: string[] = [];
  const manual: PlannerInput['manual'] = [];
  if (!attackMoves.length) {
    blockers.push('the scope has no attack move: nothing meets the baseline');
    manual.push({ key: `${weapon.id}:no_attacks`, stage: 'structure', because: 'no attack move in the scope', hint: 'author the moves of the brief: baseline_plan gives the roles and target values, move_create writes them' });
  }
  for (const { route } of routeEvals) {
    const att = route.moveIds.filter((id) => {
      const m = weapon.moves.find((x) => x.id === id);
      return !!m && isAttack(m);
    });
    if (!att.length) {
      blockers.push(`route ${route.id} has no attack`);
      manual.push({ key: `${route.id}:no_attacks`, stage: 'structure', routeId: route.id, because: `route ${route.id} has no attack`, hint: 'put the attacks of the string into the route (route_edit)' });
    }
  }
  if (!routes.length && attackMoves.length > 1 && opts.brief?.hits && opts.brief.hits > 1) {
    blockers.push(`the brief asks for a ${opts.brief.hits}-hit string but the weapon has no combo route`);
    manual.push({ key: `${weapon.id}:no_route`, stage: 'structure', because: 'no combo route for a multi-hit brief', hint: 'link the moves (move_link, on_hit) and store the string as a route (route_edit create)' });
  }
  // brief
  const briefProblems: string[] = [];
  if (opts.brief && (opts.brief.hits !== undefined || opts.brief.ending !== undefined)) {
    for (const { route } of routeEvals) {
      const att = route.moveIds.map((id) => weapon.moves.find((x) => x.id === id)).filter((m): m is MoveData => !!m && isAttack(m));
      if (opts.brief.hits !== undefined && att.length !== opts.brief.hits) {
        briefProblems.push(`route ${route.id} has ${att.length} attack(s), the brief asks for ${opts.brief.hits}`);
        manual.push({ key: `${route.id}:brief_hits`, stage: 'structure', routeId: route.id, because: `brief: ${opts.brief.hits} hits, route has ${att.length}`, hint: 'add / remove attacks so the route plays the brief (move_create, move_link, route_edit)' });
      }
      const last = att[att.length - 1];
      const end: HitReactionType | undefined = opts.brief.ending;
      if (end && last && last.hitReaction?.type !== end) briefProblems.push(`route ${route.id}: the last hit ${last.id} reacts with ${last.hitReaction?.type ?? 'nothing (no reaction)'}, the brief asks for ${end}`);
    }
    if (!routeEvals.length) briefProblems.push('no route to hold the brief against');
  }
  const briefOk = briefProblems.length === 0;
  const baselinePass =
    blockers.length === 0 &&
    briefOk &&
    attackMoves.every((m) => moveEvals.get(m.id)!.verdict === 'pass') &&
    routeEvals.every(({ ev }) => ev.overall === 'pass' || ev.overall === 'n/a');
  const baseline: BaselineCriterion = {
    pass: baselinePass,
    profileId: resolved.profileId,
    intensity: resolved.tuning.intensity,
    tempo: resolved.tuning.tempo,
    moves: bMoves,
    routes: bRoutes,
    failingMetrics,
    missingMetrics,
    issues: [...bIssues, ...briefProblems.map((p) => `brief: ${p}`)],
    brief: { checked: !!opts.brief, ok: briefOk, problems: briefProblems },
    blockers,
  };

  // ================================================================ criterion 2: rules
  const sevOk = (s: Severity) => SEVERITY_ORDER[s] <= SEVERITY_ORDER[threshold];
  const allIssues = validateProject(project, { humanReactionFrames: human });
  const inScope = (i: ValidationIssue) => {
    if (i.enemyId) return false;
    if (i.moveId) return scopeIds.has(i.moveId);
    if (i.weaponId) return i.weaponId === weapon.id;
    return true; // project-level (feel options, guard, player hurtboxes)
  };
  const scoped = allIssues.filter(inScope);
  const vCount = { error: 0, warning: 0, info: 0, violations: 0, outOfScope: allIssues.length - scoped.length };
  for (const i of scoped) {
    vCount[i.severity]++;
    if (sevOk(i.severity)) vCount.violations++;
  }
  const findings = new Map<string, Finding[]>();
  const cCount = { error: 0, warning: 0, info: 0, violations: 0 };
  const rIssues: string[] = [];
  for (const m of moves) {
    const f = runChecklist({ move: m, weaponMoves: weapon.moves, weaponId: weapon.id, humanReactionFrames: human });
    const counted = f.filter((x) => sevOk(x.severity));
    for (const x of f) cCount[x.severity]++;
    cCount.violations += counted.length;
    if (counted.length) findings.set(m.id, counted);
    for (const x of counted) rIssues.push(`[${x.severity}] checklist ${x.rule} ${m.id}${x.detail ? `: ${x.detail}` : ''}`);
  }
  const countedIssues = scoped.filter((i) => sevOk(i.severity));
  for (const i of countedIssues) rIssues.unshift(`[${i.severity}] validator ${i.code} ${i.moveId ?? i.weaponId ?? 'project'}: ${i.message}`);
  const skipped = new Set(HEADLESS_SKIPPED_RULES.map((r) => r.rule));
  const rules: RulesCriterion = {
    pass: vCount.violations === 0 && cCount.violations === 0,
    threshold,
    validator: vCount,
    checklist: cCount,
    rulesRun: CHECKLIST_RULES.map((r) => r.id).filter((id) => !skipped.has(id)),
    rulesNotRun: [...HEADLESS_SKIPPED_RULES],
    issues: rIssues,
  };

  // ================================================================ criterion 3: engine
  const engine = evaluateEngine(project, weapon, { routeIds: routes.map((r) => r.id), attackMoveIds: attackMoves.map((m) => m.id) }, opts.engine ?? {});

  // ================================================================ next actions
  const { actions, stuck } = planActions({
    weapon,
    feel,
    resolved,
    moves,
    moveEvals,
    routes: routeEvals,
    findings,
    issues: countedIssues,
    brief: opts.brief,
    manual,
  });
  const engineActions = engine.units.filter((u) => u.status !== 'verified').flatMap((u) => engineUnitActions(u));
  const all = [...actions, ...engineActions].map((a, i) => ({ ...a, step: i + 1 }));
  const done = baseline.pass && rules.pass && engine.pass;
  const nextStage = done ? null : (all[0]?.stage ?? null);
  // a note of a later stage than the one to apply now is provisional: it is recomputed after the earlier stages
  const stuckNow = stuck.filter((x) => nextStage === null || STAGES.indexOf(x.stage) <= STAGES.indexOf(nextStage)).map((x) => `[${x.stage}] ${x.text}`);
  const engineUnitsLeft = engine.units.filter((u) => u.status !== 'verified').length;
  return {
    weaponId: weapon.id,
    weaponName: weapon.name,
    scope: { routeIds: routes.map((r) => r.id), moveIds: moves.map((m) => m.id), attackMoveIds: attackMoves.map((m) => m.id) },
    done,
    readyForPerson: done && !engine.standIn,
    criteria: { baseline, rules, engine },
    basis: GATE_BASIS,
    nextStage,
    nextActions: done ? [] : all,
    stuck: done ? [] : stuckNow,
    remaining: { baseline: failingMetrics + missingMetrics + blockers.length + briefProblems.length, rules: vCount.violations + cCount.violations, engineUnits: engineUnitsLeft },
  };
}
