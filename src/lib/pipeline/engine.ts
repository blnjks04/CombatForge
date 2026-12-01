/**
 * Criterion 3 of the gate: did the engine record what the studio predicts, for every route of the scope, on the data
 * the studio has now? Two questions, answered apart:
 *
 * - **Timing** (rule conformance): a forced or geometry run of the unit's moves, in order, against a dummy that takes
 *   the hits, on the expected exportId, recorded by an engine, whose rule checks all pass (`compareEngineTrace` with
 *   the engine's own contacts; forced runs must also show exactly the injected contacts).
 * - **Placement**: a `geometry` run of the same kind whose contacts equal the studio's GEOMETRIC prediction
 *   (engineTrace/geometry.ts: the viewport's hit test, dummy at the run's distance) and in which every hit the route
 *   schedules (the forced prediction's contacts) lands. Both agreeing on a miss is `misses`: the data (reach) or the
 *   spacing has to change. Contacts that differ are `differs`: a plugin / convention problem, never a tuning one.
 *
 * Honest default (`requirePlacement`, default true): a unit is `verified` only with both — a route whose hits were
 * never seen landing in the engine is not done. The studio's own predicted trace counts only with `allowStandIn`.
 */
import type { CombatProject, WeaponArchetype } from '../../types/combat';
import {
  compareEngineTrace,
  predictedHeader,
  predictScenarioTrace,
  scenarioFromRoute,
  scenarioReachFix,
  type EngineTrace,
  type ScenarioGeometry,
  type TraceReport,
  type TraceScenario,
} from '../engineTrace';
import type {
  EngineCriterion,
  EngineMiss,
  EnginePlacementStatus,
  EngineTimingStatus,
  EngineUnit,
  EngineUnitStatus,
  GateOptions,
  GateTraceInput,
} from './types';

const STAND_IN_ENGINE = predictedHeader().engine;

interface ComparedTrace {
  label: string;
  moveIds: string[];
  victim: string;
  contacts: string;
  scenario: TraceScenario | null;
  report: TraceReport;
  stale: boolean;
  standIn: boolean;
  exportId: string | null;
  /** Rule checks pass and no error finding outside the geometric contact prediction. */
  timingOk: boolean;
  /**
   * Geometry run that stopped where the studio predicts the chain breaks (a link needs a hit that does not land:
   * the plugin's chain_broken): it covers the scenario's moves for placement (they miss), not for timing.
   */
  broken: boolean;
}

/** Moves the main actor ran, in order (the scenario actor "player", else the first actor of the trace). */
function playedMoves(trace: EngineTrace): string[] {
  const starts = trace.events.filter((e) => e.type === 'move_start');
  if (!starts.length) return [];
  const actor = starts.some((e) => e.actor === 'player') ? 'player' : starts[0].actor;
  return starts.filter((e) => e.actor === actor).map((e) => (e as { moveId: string }).moveId);
}

/** Victim behaviour of a trace: the scenario's, else read from the contacts (all blocked = block, none = absent). */
function victimOf(input: GateTraceInput): string {
  if (input.scenario) return input.scenario.victim.mode;
  const contacts = input.trace.events.filter((e) => e.type === 'contact') as { blocked: boolean }[];
  if (!contacts.length) return 'absent';
  if (contacts.every((c) => c.blocked)) return 'block';
  if (contacts.every((c) => !c.blocked)) return 'hit';
  return 'mixed';
}

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const isGeometryFinding = (code: string) => code.startsWith('geometry_');

function describeWorst(r: TraceReport): string[] {
  return r.summary.worst.slice(0, 3).map((w) => `exec ${w.exec} ${w.moveId} ${w.metric} ${w.subject}: expected ${String(w.expected)} actual ${String(w.actual)}`);
}

const m3 = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(3)} m`;

/**
 * Hits the forced prediction schedules that the geometric prediction does not land (a step the chain never reaches
 * because a link needed a hit counts all its hits as missing, without distances).
 */
export function findMisses(project: CombatProject, sc: TraceScenario, geo: ScenarioGeometry | undefined | null): EngineMiss[] {
  if (!geo) return [];
  const forced = predictScenarioTrace(project, { ...sc, contacts: 'forced' });
  const out: EngineMiss[] = [];
  forced.executions.forEach((x, i) => {
    const step = geo.steps[i];
    const landed = new Set((geo.predictions[i]?.contacts ?? []).map((k) => k.hitboxId));
    for (const k of x.contacts) {
      if (landed.has(k.hitboxId)) continue;
      const h = step?.hitboxes.find((y) => y.hitboxId === k.hitboxId);
      const move = project.weapons.flatMap((w) => w.moves).find((m) => m.id === x.moveId);
      const hb = move?.hitboxes.find((y) => y.id === k.hitboxId);
      out.push({
        step: i,
        moveId: x.moveId,
        hitboxId: k.hitboxId,
        closest: h?.closest ?? null,
        distanceMeters: sc.victim.distanceMeters ?? 1.6,
        lateralMeters: sc.victim.lateralMeters ?? 0,
        forwardFixMeters: step && move && h?.predictable !== false ? scenarioReachFix(project, sc, i, x.moveId, k.hitboxId) : null,
        position: hb ? [hb.position[0], hb.position[1], hb.position[2]] : null,
      });
    }
  });
  return out;
}

/** What a verified placement does not cover: the limits of the G1-G13 scenario model both sides share. */
export const PLACEMENT_NOT_JUDGED: readonly string[] = [
  'only at the scenario spacing (distanceMeters / lateralMeters, default 1.6 m ahead) against the scenario victim (default body or victim.enemyId)',
  'body-to-body blocking: geometry runs disable actor collision on both sides; capsules that block in a game can place fighters differently',
  'lock-on at links (G6 / G11): a game gets it only with the component\'s bLockOnAtLink on (default off); without it later chain steps keep their carried facing',
  'bone / socket hitboxes: tested in root space on both sides (not predictable without the rig; the unit says not_predictable)',
  'which hurtbox is hit when equal damageMultipliers tie on a box vs box pair (warning hurtbox_tie_not_judged)',
  'a hitbox within 1 mm of the other outcome (G9 marginal): a one-frame engine difference there is accepted',
];

export function describeEngineMiss(m: EngineMiss): string {
  const where = `step ${m.step} ${m.moveId} ${m.hitboxId} at dummy ${m.distanceMeters} m${m.lateralMeters ? ` / ${m.lateralMeters} m right` : ''}`;
  const closest = m.closest ? `closest ${m3(m.closest.distance)} on frame ${m.closest.frame}` : 'no active frame';
  const fix = m.forwardFixMeters !== null ? `; lands with the hitbox ${m.forwardFixMeters.toFixed(2)} m further forward` : '; no forward shift up to 2 m lands it';
  return `${where}: misses (${closest})${fix}`;
}

export function evaluateEngine(
  project: CombatProject,
  weapon: WeaponArchetype,
  scope: { routeIds: string[]; attackMoveIds: string[] },
  opts: GateOptions['engine'] = {},
): EngineCriterion {
  const expected = opts.expectedExportId ?? null;
  const allowStandIn = !!opts.allowStandIn;
  const requirePlacement = opts.requirePlacement !== false;
  const compared: ComparedTrace[] = (opts.traces ?? []).map((t, i) => {
    const report = compareEngineTrace(project, t.trace, {
      expectedExportId: expected ?? undefined,
      scenario: t.scenario ?? null,
      toleranceTicks: opts.toleranceTicks,
      lines: t.lines,
      parseProblems: t.parseProblems,
    });
    const geometryRun = t.scenario?.contacts === 'geometry';
    const otherErrors = report.findings.filter((f) => f.severity === 'error' && !(geometryRun && isGeometryFinding(f.code)));
    const contactErrors = geometryRun ? [] : report.contactPrediction.differences.filter((d) => d.severity === 'error');
    const broken = geometryRun && report.findings.some((f) => f.code === 'chain_broken');
    return {
      label: t.label ?? `trace ${i + 1}`,
      moveIds: broken && t.scenario ? t.scenario.steps.map((s) => s.moveId) : playedMoves(t.trace),
      broken,
      victim: victimOf(t),
      contacts: t.scenario?.contacts ?? report.contactPrediction.source,
      scenario: t.scenario ?? null,
      report,
      stale: report.summary.exportId.stale,
      standIn: t.trace.header.engine === STAND_IN_ENGINE,
      exportId: t.trace.header.exportId ?? null,
      timingOk: report.summary.rulesOk && otherErrors.length === 0 && contactErrors.length === 0,
    };
  });

  const units: EngineUnit[] = [];
  const unit = (kind: EngineUnit['kind'], id: string, moveIds: string[]): EngineUnit => ({ kind, id, moveIds, status: 'not_run', timing: 'not_run', placement: 'not_run' });
  for (const id of scope.routeIds) {
    const route = weapon.comboRoutes.find((r) => r.id === id);
    if (route) units.push(unit('route', id, [...route.moveIds]));
  }
  const inRoutes = new Set(units.flatMap((u) => u.moveIds));
  for (const id of scope.attackMoveIds) if (!inRoutes.has(id)) units.push(unit('move', id, [id]));

  /** Freshness verdict shared by both questions; null = fresh and identified. */
  const freshness = (c: ComparedTrace): { status: 'not_verified' | 'stale'; note: string } | null => {
    if (!expected) return { status: 'not_verified', note: 'the expected exportId is unknown: cannot tell whether the engine ran the current data' };
    if (c.stale) return { status: 'stale', note: `the engine ran export ${c.exportId}, the data is now ${expected}: re-export, reload, record again` };
    if (!c.exportId) return { status: 'not_verified', note: 'the trace header has no exportId' };
    return null;
  };

  const tRank: Record<EngineTimingStatus, number> = { verified: 5, stand_in: 4, mismatch: 3, stale: 2, not_verified: 1, not_run: 0 };
  const pRank: Record<EnginePlacementStatus, number> = { verified: 7, stand_in: 6, misses: 5, not_predictable: 4, differs: 3, stale: 2, not_verified: 1, not_run: 0 };
  for (const u of units) {
    const covering = compared.filter((c) => c.victim === 'hit' && sameList(c.moveIds, u.moveIds));

    // ---- timing: the best forced / geometry run
    let tBest: { status: EngineTimingStatus; c: ComparedTrace; note?: string } | null = null;
    for (const c of covering.filter((x) => !x.broken)) {
      const f = freshness(c);
      let status: EngineTimingStatus;
      let note: string | undefined;
      if (f) ({ status, note } = f);
      else if (!c.timingOk) status = 'mismatch';
      else if (c.standIn && !allowStandIn) {
        status = 'stand_in';
        note = 'this is the studio\'s own prediction, not an engine recording';
      } else status = 'verified';
      if (!tBest || tRank[status] > tRank[tBest.status]) tBest = { status, c, note };
    }

    // ---- placement: the best geometry run
    let pBest: { status: EnginePlacementStatus; c: ComparedTrace; note?: string; detail?: string[]; misses?: EngineMiss[] } | null = null;
    for (const c of covering.filter((x) => x.contacts === 'geometry')) {
      const f = freshness(c);
      const geo = c.report.contactPrediction.geometry;
      const diffs = c.report.contactPrediction.differences;
      let status: EnginePlacementStatus;
      let note: string | undefined;
      let detail: string[] | undefined;
      let misses: EngineMiss[] | undefined;
      if (f) ({ status, note } = f);
      else if (!geo) {
        status = 'differs';
        note = 'no geometric prediction for this run (the scenario does not resolve against the project)';
      } else if (geo.unpredictable.length) {
        status = 'not_predictable';
        note = `bone / socket hitboxes cannot be placed without the rig: ${geo.unpredictable.map((x) => `${x.moveId} ${x.hitboxId} (${x.attachBone})`).join(', ')}`;
      } else if (diffs.some((d) => d.severity === 'error') || (!geo.ok && !c.broken)) {
        status = 'differs';
        detail = [...c.report.findings.filter((x) => isGeometryFinding(x.code) && x.severity === 'error').map((x) => `${x.code}: ${x.message}`), ...diffs.map((d) => `exec ${d.exec} ${d.moveId}: ${d.message}`)].slice(0, 6);
        note = `the engine's contacts differ from the studio's geometric prediction in ${diffs.length} place(s)`;
      } else {
        misses = c.scenario ? findMisses(project, c.scenario, geo) : [];
        if (misses.length) {
          status = 'misses';
          detail = misses.map(describeEngineMiss);
          note = `the engine agrees with the studio: ${misses.length} hit(s) of the route do not land at this spacing`;
        } else if (c.standIn && !allowStandIn) {
          status = 'stand_in';
          note = 'this is the studio\'s own prediction, not an engine recording';
        } else status = 'verified';
        const marginal = [
          ...geo.problems.filter((x) => x.code === 'marginal_contact').map((x) => x.message),
          ...diffs.filter((d) => d.marginal).map((d) => `exec ${d.exec} ${d.moveId}: ${d.message}`),
        ];
        if (status === 'verified' && marginal.length) {
          detail = marginal.slice(0, 6);
          note = `verified; ${marginal.length} marginal note(s): a hitbox within 1 mm of the other outcome (G9), where a one-frame engine difference is not a mismatch`;
        }
      }
      if (!pBest || pRank[status] > pRank[pBest.status]) pBest = { status, c, note, detail, misses };
    }

    u.timing = tBest?.status ?? 'not_run';
    u.placement = pBest?.status ?? 'not_run';
    if (tBest) u.trace = tBest.c.label;
    if (pBest) u.placementTrace = pBest.c.label;
    if (tBest?.status === 'mismatch') {
      u.failedChecks = tBest.c.report.summary.failedChecks;
      u.worst = describeWorst(tBest.c.report);
    }
    if (pBest?.detail) u.placementDetail = pBest.detail;
    if (pBest?.misses?.length) u.misses = pBest.misses;

    // ---- the studio's own geometric prediction at the default spacing (no engine needed): misses there mean the
    // engine run cannot show the hits landing either, so the reach is what to change first
    if (u.placement !== 'verified') {
      let sc: TraceScenario | null = null;
      try {
        sc = scenarioFromRoute(project, { moveIds: u.moveIds, victim: 'hit', contacts: 'geometry', name: `${u.id} geometry` });
      } catch {
        sc = null; // a route whose moves are not linked: the timing check reports it
      }
      if (sc) {
        const pr = predictScenarioTrace(project, sc);
        const sm = findMisses(project, sc, pr.geometry);
        u.studioPlacement = pr.geometry?.unpredictable.length ? 'not_predictable' : sm.length ? 'misses' : 'lands';
        if (sm.length) u.studioMisses = sm;
      }
    }

    // ---- overall
    const timingDone = u.timing === 'verified';
    if (!timingDone || !requirePlacement) u.status = u.timing;
    else
      u.status = (
        {
          verified: 'verified',
          not_run: 'timing_only',
          differs: 'placement_mismatch',
          misses: 'misses',
          not_predictable: 'not_predictable',
          stale: 'stale',
          stand_in: 'stand_in',
          not_verified: 'not_verified',
        } as const satisfies Record<EnginePlacementStatus, EngineUnitStatus>
      )[u.placement];

    if (!tBest) {
      const other = compared.find((c) => sameList(c.moveIds, u.moveIds));
      u.note = other ? `only a "${other.victim}" run of these moves was given; the gate needs the dummy taking every hit` : 'no trace plays these moves in this order';
    } else if (u.status === 'mismatch') {
      const errs = tBest.c.report.findings.filter((f) => f.severity === 'error' && !isGeometryFinding(f.code)).map((f) => `${f.code}: ${f.message}`);
      u.note = errs.length ? errs.slice(0, 2).join('; ') : `${tBest.c.report.summary.failedChecks} failed rule checks`;
    } else if (!timingDone) u.note = tBest.note;
    else if (u.status === 'timing_only') u.note = 'timing verified; no geometry run shows these hits landing in the engine yet';
    else if (pBest?.note) u.note = pBest.note;
  }

  const pass = units.length > 0 && units.every((u) => u.status === 'verified');
  const standInOf = (label: string | undefined) => compared.some((c) => c.label === label && c.standIn);
  const standIn = units.some((u) => u.status === 'verified' && (standInOf(u.trace) || (requirePlacement && standInOf(u.placementTrace))));
  const left = units.filter((u) => u.status !== 'verified');
  const note = !units.length
    ? 'nothing to verify: the scope has no route and no attack move'
    : pass
      ? standIn
        ? 'verified against the studio\'s own predicted trace (stand-in): the comparison path works, the engine itself has not been checked'
        : requirePlacement
          ? 'every route of the scope was recorded by the engine on the current export: timing matches the rules and the hits land where the studio predicts'
          : 'every route of the scope was recorded by the engine on the current export and its timing matches (placement not required)'
      : `${left.length} of ${units.length} unit(s) not verified` +
        (left.some((u) => u.status === 'timing_only') ? ` (${left.filter((u) => u.status === 'timing_only').length} with timing verified but no geometry run)` : '');
  return {
    pass,
    status: pass ? 'verified' : 'not_verified',
    expectedExportId: expected,
    units,
    traces: compared.map((c) => ({
      label: c.label,
      moveIds: c.moveIds,
      victim: c.victim,
      contacts: c.contacts,
      ok: c.report.ok,
      rulesOk: c.report.summary.rulesOk,
      contactsOk: c.report.summary.contactsOk,
      stale: c.stale,
      standIn: c.standIn,
      exportId: c.exportId,
      failedChecks: c.report.summary.failedChecks,
      ...(c.contacts === 'geometry' && c.scenario ? { distanceMeters: c.scenario.victim.distanceMeters ?? 1.6, lateralMeters: c.scenario.victim.lateralMeters ?? 0 } : {}),
    })),
    requirePlacement,
    standIn,
    notJudged: [...PLACEMENT_NOT_JUDGED],
    note,
  };
}
