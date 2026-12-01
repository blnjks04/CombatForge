/**
 * Engine trace ⇔ studio prediction (docs/phase5-contract.md §4).
 *
 * The report has two separate parts:
 * - **Rule conformance**: the engine's own contacts (frame, hitbox, blocked) are the input of the studio's prediction
 *   (`predictExecution` / `assembleTrace`, i.e. `buildFeelTimeline`); everything that follows from them — contact
 *   ticks, attacker / victim `hitstop_end` (tick, heldTicks, contact / start tick, mode), `victim_actionable` (tick,
 *   contact tick, reaction), every cue firing, `move_end` (tick, frame, reason), the link transition frame and the
 *   target's start tick, and the move clock when `frame` samples are present — must be what the studio computes.
 *   Each execution is compared relative to its own `move_start`; each executions' window (start → next start) is the
 *   engine's, so one late hand-over fails exactly the `target_start_tick` / `transition_frame` checks and nothing
 *   downstream. Default tolerance 0 ticks (frames and strings are always exact).
 * - **Contact prediction**: where the engine's contacts differ from the scenario's contacts (forced mode: an error — the
 *   runner must inject exactly those; geometry mode: the studio's geometric prediction of ./geometry.ts, an error for
 *   every hitbox the studio can place, with the distances involved in `geometry`), from contacts the caller passes in
 *   (errors), or from `predictContacts` without a scenario (warnings). Separate from the timing rules: `rulesOk` can
 *   hold while `contactsOk` does not.
 * Plus trace-level findings: stale data (`exportId`), moves / links / hitboxes the project does not have, executions
 * without an end, a trace that stops before the prediction does, contacts the rules never allow, scenario structure.
 */
import type { CombatProject, MoveData } from '../../types/combat';
import { predictContacts, type ContactEvent } from '../feelTimeline';
import { resolveFeelOptions } from '../hitFeel';
import type { TraceProblem } from './parse';
import {
  assembleTrace,
  predictExecution,
  predictTransition,
  projectMoves,
  type AssembledExecution,
  type CarriedStop,
  type ExecutionEnd,
  type PredictedExecution,
} from './predict';
import { scenarioContacts, scenarioGeometry } from './scenario';
import { GEOMETRY_CONVENTIONS, type HitboxGeometry, type ScenarioGeometry } from './geometry';
import type {
  EngineTrace,
  TraceContact,
  TraceCue,
  TraceEvent,
  TraceFrameSample,
  TraceHitstopEnd,
  TraceMoveEnd,
  TraceMoveStart,
  TraceScenario,
  TraceVictimActionable,
} from './schema';

// ============================================================================ types

export interface CompareOptions {
  /** `computeExportId(project)` of the data the engine should have run; a different header id = stale data. */
  expectedExportId?: string;
  /** Allowed |delta| for tick metrics (default 0). Frames, strings and booleans are always exact. */
  toleranceTicks?: number;
  /** The scenario the trace was recorded from: checks its structure and supplies the expected contacts. */
  scenario?: TraceScenario | null;
  /** Expected contacts for some executions (override the scenario / `predictContacts`). */
  expectedContacts?: { actor?: string; exec: number; contacts: ContactEvent[] }[];
  /** Source lines of the events (`parseEngineTrace(...).lines`), echoed in checks and findings. */
  lines?: Map<TraceEvent, number>;
  /** Parse warnings to fold into the findings. */
  parseProblems?: TraceProblem[];
  /** How many worst checks the summary lists (default 5). */
  worst?: number;
}

export type CheckValue = number | string | boolean | null;

export interface TraceCheck {
  /** e.g. `contact_tick`, `attacker_hitstop_end_tick`, `victim_actionable_tick`, `cue_tick`, `target_start_tick`. */
  metric: string;
  /** What it is about: hitbox id, `stop @T`, `sfx_impact #1`, ... (ticks are absolute). */
  subject: string;
  expected: CheckValue;
  actual: CheckValue;
  /** actual − expected for numbers, else null. */
  delta: number | null;
  ok: boolean;
  /** "missing in trace", "not predicted", ... */
  note?: string;
  /** Source line of the engine event. */
  line?: number;
}

export interface ExecutionReport {
  actor: string;
  exec: number;
  moveId: string;
  startTick: number;
  endReason: TraceMoveEnd['reason'] | null;
  /** Transition frame the engine used out of this execution (null = not left through a link). */
  transitionFrame: number | null;
  checks: TraceCheck[];
  failed: number;
}

export interface ContactDifference {
  actor: string;
  exec: number;
  moveId: string;
  kind: 'missing' | 'extra' | 'frame' | 'blocked' | 'hurtbox';
  hitboxId: string;
  expected: number | boolean | null;
  actual: number | boolean | null;
  severity: 'error' | 'warning';
  message: string;
  line?: number;
  /** Geometry scenarios: the studio's distances for this hitbox (what to change). */
  geometry?: ContactGeometry;
  /**
   * G9 `marginal_placement`: the hitbox grazes within 1 mm of the other outcome on its deciding frame and the engine
   * differs from the studio by one frame there (float types / units differ between the two sides): a warning.
   */
  marginal?: boolean;
}

/** The studio's geometric numbers behind one contact difference (meters, move frames). */
export interface ContactGeometry {
  /** Frame the studio predicts the hitbox lands on; null = the studio predicts a miss. */
  studioFrame: number | null;
  /** Frame the engine reported; null = the engine reported no contact. */
  engineFrame: number | null;
  /** engineFrame − studioFrame when both landed (+ = the engine is late). */
  framesLate: number | null;
  /** Studio hitbox-to-hurtbox separation on the studio's contact frame (<= 0 = overlap). */
  distanceAtStudioFrame: number | null;
  /** Studio separation on the engine's contact frame (> 0 = the studio says it does not touch there yet). */
  distanceAtEngineFrame: number | null;
  /** Closest approach over the hitbox window. */
  closest: { frame: number; distance: number } | null;
  /** False for bone / socket hitboxes (not predictable without the rig): the difference is a warning. */
  predictable: boolean;
  /** Where the dummy stood in that step's frame-0 space (x = −right, z = forward) on the tick of the engine's frame
   * (else the studio's, else the step's first tick): the victim moves (G4). */
  dummyAt: [number, number, number];
  /** G9: the hitbox is within 1 mm of the other outcome on this frame (`gap` = the studio's separation, m). */
  marginal?: { frame: number; gap: number };
}

export interface TraceFinding {
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
  actor?: string;
  exec?: number;
  line?: number;
}

export interface WorstCheck {
  actor: string;
  exec: number;
  moveId: string;
  metric: string;
  subject: string;
  expected: CheckValue;
  actual: CheckValue;
  delta: number | null;
  note?: string;
}

export interface TraceReportSummary {
  /** Everything matches: no failed rule check, no error finding, no error contact difference. */
  ok: boolean;
  rulesOk: boolean;
  contactsOk: boolean;
  executions: number;
  checks: number;
  failedChecks: number;
  contactDifferences: number;
  errors: number;
  warnings: number;
  toleranceTicks: number;
  exportId: { expected: string | null; actual: string | null; stale: boolean };
  /** Failed checks, the worst first (missing / unexpected events, then by |delta|). */
  worst: WorstCheck[];
}

export interface TraceReport {
  ok: boolean;
  summary: TraceReportSummary;
  executions: ExecutionReport[];
  contactPrediction: {
    /** Where the expected contacts came from. */
    source: 'scenario_forced' | 'scenario_geometry' | 'caller' | 'predict_contacts';
    ok: boolean;
    differences: ContactDifference[];
    /** Geometry scenarios: the studio's geometric prediction the engine's contacts were compared with. */
    geometry?: ScenarioGeometry;
    /** Geometry scenarios: the placement conventions the prediction uses. */
    conventions?: readonly string[];
  };
  findings: TraceFinding[];
  /** A short human-readable report (a few lines). */
  text: string;
}

interface ExecGroup {
  actor: string;
  exec: number;
  moveId: string;
  start: TraceMoveStart;
  events: TraceEvent[];
  end: TraceMoveEnd | null;
}

// ============================================================================ compare

/** Compares an engine trace with what the studio computes for `project`. See the file header. */
export function compareEngineTrace(project: CombatProject, trace: EngineTrace, opts: CompareOptions = {}): TraceReport {
  const tol = Math.max(0, opts.toleranceTicks ?? 0);
  const lineOf = (e: TraceEvent | null | undefined) => (e && opts.lines ? opts.lines.get(e) : undefined);
  const feel = resolveFeelOptions(project);
  const moves = projectMoves(project);
  const findings: TraceFinding[] = [];
  const find = (f: TraceFinding) => findings.push(Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined)) as unknown as TraceFinding);

  for (const p of opts.parseProblems ?? []) find({ severity: p.severity, code: `parse_${p.code}`, message: p.message, line: p.line || undefined });

  // ---------------------------------------------------------------- export id
  const expectedId = opts.expectedExportId ?? opts.scenario?.exportId ?? null;
  const actualId = trace.header.exportId ?? null;
  const stale = !!expectedId && !!actualId && expectedId !== actualId;
  if (stale) find({ severity: 'error', code: 'stale_export', message: `the engine ran export ${actualId}, the studio's data is ${expectedId}: re-export, reload the data in the engine, record again` });
  else if (expectedId && !actualId) find({ severity: 'warning', code: 'export_id_missing', message: `the trace header has no exportId: cannot tell whether the engine ran export ${expectedId}` });

  // ---------------------------------------------------------------- group executions
  const groups: ExecGroup[] = [];
  const byKey = new Map<string, ExecGroup>();
  for (const e of trace.events) {
    const key = `${e.actor}\u0000${e.exec}`;
    if (e.type === 'move_start') {
      const g: ExecGroup = { actor: e.actor, exec: e.exec, moveId: e.moveId, start: e, events: [], end: null };
      groups.push(g);
      byKey.set(key, g);
      continue;
    }
    const g = byKey.get(key);
    if (!g) continue; // parse error already reported
    g.events.push(e);
    if (e.type === 'move_end' && !g.end) g.end = e;
  }
  const lastTraceTick = trace.events.reduce((m, e) => Math.max(m, e.tick), 0);
  const actors = [...new Set(groups.map((g) => g.actor))];

  const contactSource: TraceReport['contactPrediction']['source'] = opts.expectedContacts?.length
    ? 'caller'
    : opts.scenario
      ? opts.scenario.contacts === 'forced'
        ? 'scenario_forced'
        : 'scenario_geometry'
      : 'predict_contacts';
  let geometry: ScenarioGeometry | null = null;
  if (contactSource === 'scenario_geometry' && opts.scenario) geometry = scenarioGeometry(project, opts.scenario);
  /** Geometry scenario: the step whose link the studio says is never taken (the engine stops there too: chain_broken). */
  const brokenAt = geometry?.problems.find((x) => x.code === 'geometry_link_not_taken')?.step;
  const playerCount = groups.filter((g) => g.actor === 'player').length;
  const brokenAgrees = brokenAt !== undefined && playerCount === brokenAt;

  // ---------------------------------------------------------------- scenario structure
  if (opts.scenario) {
    const player = groups.filter((g) => g.actor === 'player');
    const steps = opts.scenario.steps;
    if (brokenAgrees)
      find({ severity: 'info', code: 'chain_broken', message: `the engine stopped after ${player.length} of ${steps.length} steps: the link into step ${brokenAt} needs a hit that does not land, as the studio predicts` });
    else if (player.length !== steps.length)
      find({ severity: 'error', code: 'scenario_mismatch', message: `the scenario has ${steps.length} steps, the trace ${player.length} executions of "player"` });
    steps.forEach((s, i) => {
      const g = player[i];
      if (!g) return;
      if (g.moveId !== s.moveId) find({ severity: 'error', code: 'scenario_mismatch', message: `step ${i}: scenario move ${s.moveId}, engine ran ${g.moveId}`, actor: g.actor, exec: g.exec, line: lineOf(g.start) });
      if (i > 0 && g.start.from?.linkId !== s.linkId)
        find({ severity: 'error', code: 'scenario_mismatch', message: `step ${i}: scenario link ${s.linkId}, engine entered through ${g.start.from?.linkId ?? 'no link'}`, actor: g.actor, exec: g.exec, line: lineOf(g.start) });
    });
    if (trace.header.scenario && trace.header.scenario !== opts.scenario.name)
      find({ severity: 'info', code: 'scenario_name', message: `trace header names scenario "${trace.header.scenario}", compared with "${opts.scenario.name}"` });
  }

  const executions: ExecutionReport[] = [];
  const differences: ContactDifference[] = [];
  let beyondEnd = 0;
  if (contactSource === 'scenario_geometry' && opts.scenario) {
    if (!geometry) find({ severity: 'error', code: 'geometry_unpredicted', message: 'the geometry scenario does not resolve against the project: no geometric prediction to compare the contacts with' });
    // a chain the studio says breaks is an agreement (info) when the engine broke at the same step
    else for (const x of geometry.problems) find({ severity: x.code === 'geometry_link_not_taken' && brokenAgrees ? 'info' : x.severity, code: x.code, message: x.message });
  }
  const playerGroups = groups.filter((g) => g.actor === 'player');
  const playerIndex = (g: ExecGroup) => playerGroups.indexOf(g);

  for (const actor of actors) {
    const list = groups.filter((g) => g.actor === actor);
    type Prepared = {
      g: ExecGroup;
      move: MoveData;
      victim: string;
      engineContacts: ContactEvent[];
      contactEvents: TraceContact[];
      pred: PredictedExecution;
      next: ExecGroup | null;
      transition: { expected: number | null; actual: number; expectedStart: number | null; reason?: string } | null;
    };
    const prepared: Prepared[] = [];
    let carry: CarriedStop | null = null;
    list.forEach((g, j) => {
      const move = moves.get(g.moveId);
      const next = list[j + 1] ?? null;
      const handedOver = !!next?.start.from && next.start.from.exec === g.exec;
      if (!move) {
        find({ severity: 'error', code: 'unknown_move', message: `${actor} exec ${g.exec} ran move ${g.moveId}, which the project does not have (stale data or another project)`, actor, exec: g.exec, line: lineOf(g.start) });
        carry = null;
        return;
      }
      // contacts of the (first) victim
      const contactEvents = g.events.filter((e): e is TraceContact => e.type === 'contact');
      const victims = [...new Set(contactEvents.map((c) => c.victim))];
      const victim = victims[0] ?? 'dummy';
      if (victims.length > 1)
        find({ severity: 'warning', code: 'multiple_victims', message: `${actor} exec ${g.exec} hit ${victims.join(', ')}: only ${victim} is checked (the studio models one victim)`, actor, exec: g.exec });
      const mine = contactEvents.filter((c) => c.victim === victim);
      for (const c of mine)
        if (c.hitboxId !== '' && !move.hitboxes.some((h) => h.id === c.hitboxId))
          find({ severity: 'error', code: 'unknown_hitbox', message: `contact with hitbox ${c.hitboxId}, which ${move.id} does not have (stale data?)`, actor, exec: g.exec, line: lineOf(c) });
      const engineContacts: ContactEvent[] = mine.map((c) => ({ frame: c.frame, hitboxId: c.hitboxId, blocked: c.blocked }));

      let end: ExecutionEnd = { kind: 'finished' };
      let transition: Prepared['transition'] = null;
      if (handedOver && next) {
        const from = next.start.from!;
        end = { kind: 'handover', transitionFrame: from.frame };
        const link = move.nextCombos.find((l) => l.id === from.linkId);
        if (!link) find({ severity: 'error', code: 'unknown_link', message: `${actor} exec ${next.exec} entered through link ${from.linkId}, which ${move.id} does not have`, actor, exec: next.exec, line: lineOf(next.start) });
        else if (link.targetMoveId !== next.moveId)
          find({ severity: 'error', code: 'link_target_mismatch', message: `link ${link.id} of ${move.id} leads to ${link.targetMoveId}, the engine started ${next.moveId}`, actor, exec: next.exec, line: lineOf(next.start) });
        if (link) {
          const tr = predictTransition(move, link, engineContacts);
          let expectedStart: number | null = null;
          if (tr.ok) {
            const pr = predictExecution(move, engineContacts, { feel, end: { kind: 'handover', transitionFrame: tr.transitionFrame }, carryIn: carry });
            expectedStart = pr.handoverTick;
          }
          transition = { expected: tr.ok ? tr.transitionFrame : null, actual: from.frame, expectedStart, ...(tr.ok ? {} : { reason: tr.reason }) };
        }
      } else if (g.end?.reason === 'interrupted') {
        end = { kind: 'cut', tick: g.end.tick - g.start.tick };
        find({ severity: 'info', code: 'interrupted', message: `${actor} exec ${g.exec} (${g.moveId}) was interrupted on frame ${g.end.frame}: compared up to tick ${g.end.tick}`, actor, exec: g.exec, line: lineOf(g.end) });
      } else if (g.end?.reason === 'cancelled')
        find({ severity: 'warning', code: 'cancel_without_link', message: `${actor} exec ${g.exec} ended "cancelled" but no move_start with from.exec ${g.exec} follows: compared as finished`, actor, exec: g.exec, line: lineOf(g.end) });
      if (!g.end) find({ severity: 'error', code: 'no_move_end', message: `${actor} exec ${g.exec} (${g.moveId}) has no move_end (recording cut short?)`, actor, exec: g.exec, line: lineOf(g.start) });

      const hasFrames = g.events.some((e) => e.type === 'frame');
      const pred = predictExecution(move, engineContacts, { feel, end, frames: hasFrames, carryIn: carry });
      for (const w of pred.warnings) find({ severity: 'warning', code: 'not_modelled', message: `${actor} exec ${g.exec}: ${w}`, actor, exec: g.exec });
      for (const ig of pred.ignoredContacts) {
        const ev = mine.find((c) => c.frame === Math.round(ig.contact.frame) && c.hitboxId === ig.contact.hitboxId);
        const why =
          ig.reason === 'duplicate_hitbox'
            ? `hitbox ${ig.contact.hitboxId} landed twice (each hitbox lands at most once per execution)`
            : ig.reason === 'frame_out_of_range'
              ? `frame ${ig.contact.frame} is outside the move (0..${pred.totalFrames - 1})`
              : `frame ${ig.contact.frame} is at / after the transition frame ${(end as { transitionFrame: number }).transitionFrame} (the source never shows it)`;
        find({ severity: 'error', code: 'contact_not_allowed', message: `${actor} exec ${g.exec}: ${why}; the studio ignores it`, actor, exec: g.exec, line: lineOf(ev) });
      }
      prepared.push({ g, move, victim, engineContacts, contactEvents: mine, pred, next: handedOver ? next : null, transition });
      carry = handedOver ? (pred.carryOut ?? null) : null;
    });

    // predicted events, every execution anchored at its actual move_start
    const assembled: AssembledExecution[] = prepared.map((p) => ({
      actor,
      exec: p.g.exec,
      startTick: p.g.start.tick,
      victim: p.victim,
      prediction: p.pred,
      ...(p.g.start.from ? { from: p.g.start.from } : {}),
    }));
    const predicted = assembleTrace(assembled);

    for (const p of prepared) {
      const { g } = p;
      const checks: TraceCheck[] = [];
      const add = (metric: string, subject: string, expected: CheckValue, actual: CheckValue, line?: number, note?: string, tickMetric = true) => {
        const delta = typeof expected === 'number' && typeof actual === 'number' ? actual - expected : null;
        const ok = expected !== null && actual !== null && (delta !== null ? Math.abs(delta) <= (tickMetric ? tol : 0) : expected === actual);
        checks.push({ metric, subject, expected, actual, delta, ok, ...(note ? { note } : {}), ...(line !== undefined ? { line } : {}) });
      };
      const mineP = predicted.filter((e) => e.exec === g.exec && e.actor === actor);
      const mineA = g.events.filter((e) => {
        if (e.type === 'hitstop_end' && e.side === 'victim') return e.subject === p.victim;
        if (e.type === 'victim_actionable') return e.victim === p.victim;
        if (e.type === 'contact') return e.victim === p.victim;
        return e.type !== 'frame';
      });
      const missing = (metric: string, subject: string, e: TraceEvent, expected: CheckValue) => {
        if (e.tick > lastTraceTick) beyondEnd++;
        else add(metric, subject, expected, null, undefined, 'missing in trace');
      };
      const extra = (metric: string, subject: string, e: TraceEvent, actual: CheckValue) => add(metric, subject, null, actual, lineOf(e), 'not predicted');

      // contacts (the engine's own, so only the tick is a rule output)
      const pc = mineP.filter((e): e is TraceContact => e.type === 'contact');
      const ac = [...p.contactEvents];
      for (const e of pc) {
        const i = ac.findIndex((a) => a.hitboxId === e.hitboxId && a.frame === e.frame);
        if (i < 0) {
          missing('contact_tick', `${e.hitboxId || 'active'} f${e.frame}`, e, e.tick);
          continue;
        }
        const a = ac.splice(i, 1)[0];
        add('contact_tick', `${e.hitboxId || 'active'} f${e.frame}`, e.tick, a.tick, lineOf(a));
      }

      // hitstop_end, per side: pair by contact tick, then in order
      for (const side of ['attacker', 'victim'] as const) {
        const ps = mineP.filter((e): e is TraceHitstopEnd => e.type === 'hitstop_end' && e.side === side);
        const as = mineA.filter((e): e is TraceHitstopEnd => e.type === 'hitstop_end' && e.side === side);
        for (const [e, a] of pairBy(ps, as, (x) => x.contactTick)) {
          const subject = `stop @${(e ?? a)!.contactTick}`;
          if (e && !a) missing(`${side}_hitstop_end_tick`, subject, e, e.tick);
          else if (!e && a) extra(`${side}_hitstop_end_tick`, subject, a, a.tick);
          else if (e && a) {
            const ln = lineOf(a);
            add(`${side}_hitstop_end_tick`, subject, e.tick, a.tick, ln);
            add(`${side}_held_ticks`, subject, e.heldTicks, a.heldTicks, ln);
            if (e.contactTick !== a.contactTick) add(`${side}_hitstop_contact_tick`, subject, e.contactTick, a.contactTick, ln);
            const aStart = a.startTick ?? a.contactTick;
            if ((e.startTick ?? e.contactTick) !== aStart) add(`${side}_hitstop_start_tick`, subject, e.startTick ?? e.contactTick, aStart, ln);
            if (e.mode !== a.mode) add(`${side}_hitstop_mode`, subject, e.mode, a.mode, ln, undefined, false);
          }
        }
      }

      // victim_actionable
      {
        const ps = mineP.filter((e): e is TraceVictimActionable => e.type === 'victim_actionable');
        const as = mineA.filter((e): e is TraceVictimActionable => e.type === 'victim_actionable');
        for (const [e, a] of pairBy(ps, as, (x) => x.contactTick)) {
          const subject = `after contact @${(e ?? a)!.contactTick}`;
          if (e && !a) missing('victim_actionable_tick', subject, e, e.tick);
          else if (!e && a) extra('victim_actionable_tick', subject, a, a.tick);
          else if (e && a) {
            const ln = lineOf(a);
            add('victim_actionable_tick', subject, e.tick, a.tick, ln);
            if (e.contactTick !== a.contactTick) add('victim_actionable_contact_tick', subject, e.contactTick, a.contactTick, ln);
            if (e.reaction !== a.reaction) add('victim_reaction', subject, e.reaction, a.reaction, ln, undefined, false);
          }
        }
      }

      // cues: per cue id, in order
      {
        const ps = mineP.filter((e): e is TraceCue => e.type === 'cue');
        const as = mineA.filter((e): e is TraceCue => e.type === 'cue');
        const ids = [...new Set([...ps, ...as].map((e) => e.cueId))];
        for (const id of ids) {
          const pp = ps.filter((e) => e.cueId === id);
          const aa = as.filter((e) => e.cueId === id);
          for (let k = 0; k < Math.max(pp.length, aa.length); k++) {
            const e = pp[k];
            const a = aa[k];
            const subject = `${id} #${k + 1}`;
            if (e && !a) missing('cue_tick', subject, e, e.tick);
            else if (!e && a) extra('cue_tick', subject, a, a.tick);
            else if (e && a) {
              add('cue_tick', subject, e.tick, a.tick, lineOf(a));
              if (e.trigger !== a.trigger) add('cue_trigger', subject, e.trigger, a.trigger, lineOf(a), undefined, false);
              if (e.cueType !== a.cueType) add('cue_type', subject, e.cueType, a.cueType, lineOf(a), undefined, false);
            }
          }
        }
      }

      // move_end (link hand-over: the rule's transition, not the engine's)
      {
        const pe = mineP.find((e): e is TraceMoveEnd => e.type === 'move_end')!;
        let expected = { tick: pe.tick, frame: pe.frame, reason: pe.reason as string };
        if (p.transition && p.transition.expected !== null && p.transition.expectedStart !== null)
          expected = { tick: g.start.tick + p.transition.expectedStart, frame: p.transition.expected - 1, reason: 'cancelled' };
        const a = g.end;
        if (a) {
          const ln = lineOf(a);
          add('move_end_tick', g.moveId, expected.tick, a.tick, ln);
          add('move_end_frame', g.moveId, expected.frame, a.frame, ln, undefined, false);
          if (expected.reason !== a.reason) add('move_end_reason', g.moveId, expected.reason, a.reason, ln, undefined, false);
        }
      }

      // link: transition frame and target start tick
      if (p.transition && p.next) {
        const ln = lineOf(p.next.start);
        const subj = `${g.moveId} → ${p.next.moveId} (${p.next.start.from?.linkId})`;
        add('transition_frame', subj, p.transition.expected, p.transition.actual, ln, p.transition.reason, false);
        add(
          'target_start_tick',
          subj,
          p.transition.expectedStart,
          p.next.start.tick - g.start.tick,
          ln,
          p.transition.expectedStart === null ? p.transition.reason : 'ticks after the source move_start',
        );
      }

      // move clock (only when the engine wrote frame samples)
      const samples = g.events.filter((e): e is TraceFrameSample => e.type === 'frame');
      if (samples.length && p.pred.frames) {
        const pf = p.pred.frames;
        let bad = 0;
        let first: { s: TraceFrameSample; exp: number } | null = null;
        for (const s of samples) {
          const rel = s.tick - g.start.tick;
          const ref = pf[Math.min(Math.max(0, rel), pf.length - 1)];
          if (!ref) continue;
          if (Math.abs(ref.frame - s.frame) > 1e-3) {
            bad++;
            if (!first) first = { s, exp: ref.frame };
          }
        }
        if (first) add('move_clock', `${bad} of ${samples.length} samples, first @${first.s.tick}`, round3(first.exp), round3(first.s.frame), lineOf(first.s), undefined, false);
        else add('move_clock', `${samples.length} samples`, samples.length, samples.length, undefined, undefined, false);
      }

      executions.push({
        actor,
        exec: g.exec,
        moveId: g.moveId,
        startTick: g.start.tick,
        endReason: g.end?.reason ?? null,
        transitionFrame: p.next?.start.from?.frame ?? null,
        checks,
        failed: checks.filter((c) => !c.ok).length,
      });

      // ---------------------------------------------------------------- contact prediction
      const caller = opts.expectedContacts?.find((x) => x.exec === g.exec && (x.actor ?? 'player') === actor);
      let expected: ContactEvent[];
      let blockedKnown = true;
      if (caller) expected = caller.contacts;
      else if (opts.scenario && actor === 'player' && contactSource === 'scenario_geometry') expected = geometry?.steps[playerIndex(g)]?.contacts ?? [];
      else if (opts.scenario && actor === 'player') expected = scenarioContacts(p.move, opts.scenario);
      else {
        expected = predictContacts(p.move);
        blockedKnown = false;
      }
      const limit =
        p.next?.start.from !== undefined
          ? (f: number) => f < p.next!.start.from!.frame
          : g.end?.reason === 'interrupted'
            ? (f: number) => f <= g.end!.frame
            : () => true;
      expected = expected.filter((c) => limit(Math.round(c.frame)));
      const severity: 'error' | 'warning' = contactSource === 'predict_contacts' ? 'warning' : 'error';
      const step = contactSource === 'scenario_geometry' && actor === 'player' ? geometry?.steps[playerIndex(g)] : undefined;
      const geoOf = (hitboxId: string, studioFrame: number | null, engineFrame: number | null): ContactGeometry | undefined => {
        const h = step?.hitboxes.find((x) => x.hitboxId === hitboxId);
        if (!step || !h) return undefined;
        const vf = engineFrame ?? studioFrame;
        const dummy = (vf !== null ? step.victimAt.find((x) => x.frame === vf)?.position : undefined) ?? step.placement.position;
        return {
          studioFrame,
          engineFrame,
          framesLate: studioFrame !== null && engineFrame !== null ? engineFrame - studioFrame : null,
          distanceAtStudioFrame: distanceAt(h, studioFrame),
          distanceAtEngineFrame: distanceAt(h, engineFrame),
          closest: h.closest,
          predictable: h.predictable,
          dummyAt: [round3(dummy[0]), round3(dummy[1]), round3(dummy[2])],
          ...(h.marginal ? { marginal: h.marginal } : {}),
        };
      };
      // G9: a one-frame difference on the deciding frame of a hitbox within 1 mm of the other outcome
      const isMarginal = (gm: ContactGeometry | undefined): boolean => {
        const mg = gm?.marginal;
        if (!gm || !mg) return false;
        if (gm.studioFrame !== null && gm.engineFrame !== null) return Math.abs(gm.engineFrame - gm.studioFrame) === 1;
        const f = gm.engineFrame ?? gm.studioFrame;
        return f !== null && Math.abs(f - mg.frame) <= 1;
      };
      const sev = (gm: ContactGeometry | undefined): 'error' | 'warning' => (gm && (!gm.predictable || isMarginal(gm)) ? 'warning' : severity);
      const mtag = (gm: ContactGeometry | undefined) => (isMarginal(gm) ? { marginal: true } : {});
      const mtext = (gm: ContactGeometry | undefined) => (isMarginal(gm) ? 'marginal_placement: ' : '');
      const actual = [...p.contactEvents];
      const base = { actor, exec: g.exec, moveId: g.moveId };
      for (const e of expected) {
        const i = actual.findIndex((a) => a.hitboxId === e.hitboxId);
        const ef = Math.round(e.frame);
        if (i < 0) {
          const gm = geoOf(e.hitboxId, ef, null);
          differences.push({ ...base, severity: sev(gm), kind: 'missing', hitboxId: e.hitboxId, expected: ef, actual: null, message: `${mtext(gm)}expected ${e.hitboxId || 'a contact'} on frame ${ef}, the engine reported none${geoText(gm)}`, ...(gm ? { geometry: gm } : {}), ...mtag(gm) });
          continue;
        }
        const a = actual.splice(i, 1)[0];
        if (a.frame !== ef) {
          const gm = geoOf(e.hitboxId, ef, a.frame);
          differences.push({ ...base, severity: sev(gm), kind: 'frame', hitboxId: e.hitboxId, expected: ef, actual: a.frame, line: lineOf(a), message: `${mtext(gm)}${e.hitboxId || 'contact'} on frame ${a.frame}, expected ${ef} (${signed(a.frame - ef)})${geoText(gm)}`, ...(gm ? { geometry: gm } : {}), ...mtag(gm) });
        }
        // G8: the engine names the hurtbox it hit (optional field): it must be the studio's (the weak point wins)
        const sh = step?.hitboxes.find((x) => x.hitboxId === e.hitboxId);
        const studioHurt = sh?.hurtboxId;
        if (step && a.hurtboxId !== undefined && studioHurt !== undefined && a.hurtboxId !== studioHurt && a.frame === ef) {
          const tie = !!sh?.hurtboxTie?.includes(a.hurtboxId);
          differences.push({
            ...base,
            severity: tie ? 'warning' : severity,
            kind: 'hurtbox',
            hitboxId: e.hitboxId,
            expected: null,
            actual: null,
            line: lineOf(a),
            message: tie
              ? `${e.hitboxId} hit hurtbox ${a.hurtboxId} on frame ${a.frame}, the studio picks ${studioHurt}: a box vs box tie among equal damageMultipliers (${sh!.hurtboxTie!.join(', ')}), not judged`
              : `${e.hitboxId} hit hurtbox ${a.hurtboxId} on frame ${a.frame}, the studio predicts ${studioHurt} (the highest damageMultiplier among the overlapping ones wins)`,
          });
        }
        if (blockedKnown && a.blocked !== !!e.blocked)
          differences.push({ ...base, severity, kind: 'blocked', hitboxId: e.hitboxId, expected: !!e.blocked, actual: a.blocked, line: lineOf(a), message: `${e.hitboxId || 'contact'} ${a.blocked ? 'blocked' : 'hit'}, expected ${e.blocked ? 'blocked' : 'hit'}` });
      }
      for (const a of actual) {
        const gm = geoOf(a.hitboxId, null, a.frame);
        differences.push({ ...base, severity: sev(gm), kind: 'extra', hitboxId: a.hitboxId, expected: null, actual: a.frame, line: lineOf(a), message: `${mtext(gm)}unexpected contact ${a.hitboxId || '(no hitbox)'} on frame ${a.frame}${geoText(gm)}`, ...(gm ? { geometry: gm } : {}), ...mtag(gm) });
      }
    }
  }
  if (beyondEnd > 0)
    find({ severity: 'error', code: 'trace_ends_early', message: `${beyondEnd} predicted event(s) lie after the last recorded tick ${lastTraceTick}: record until the victim is actionable and every cue fired` });

  // ---------------------------------------------------------------- summary
  const all = executions.flatMap((x) => x.checks.map((c) => ({ x, c })));
  const failed = all.filter(({ c }) => !c.ok);
  const errors = findings.filter((f) => f.severity === 'error').length + differences.filter((d) => d.severity === 'error').length;
  const warnings = findings.filter((f) => f.severity === 'warning').length + differences.filter((d) => d.severity === 'warning').length;
  const weight = (c: TraceCheck) => (c.delta === null ? Infinity : Math.abs(c.delta));
  const worst = failed
    .sort((a, b) => weight(b.c) - weight(a.c) || a.c.metric.localeCompare(b.c.metric))
    .slice(0, opts.worst ?? 5)
    .map(({ x, c }) => ({ actor: x.actor, exec: x.exec, moveId: x.moveId, metric: c.metric, subject: c.subject, expected: c.expected, actual: c.actual, delta: c.delta, ...(c.note ? { note: c.note } : {}) }));
  const rulesOk = failed.length === 0;
  const contactsOk = differences.length === 0;
  const ok = rulesOk && errors === 0;
  const summary: TraceReportSummary = {
    ok,
    rulesOk,
    contactsOk,
    executions: executions.length,
    checks: all.length,
    failedChecks: failed.length,
    contactDifferences: differences.length,
    errors,
    warnings,
    toleranceTicks: tol,
    exportId: { expected: expectedId, actual: actualId, stale },
    worst,
  };
  const report: TraceReport = {
    ok,
    summary,
    executions,
    contactPrediction: { source: contactSource, ok: contactsOk, differences, ...(geometry ? { geometry, conventions: GEOMETRY_CONVENTIONS } : {}) },
    findings,
    text: '',
  };
  report.text = formatTraceReport(report);
  return report;
}

/** Pairs predicted with actual events: first by an exact key, the rest in order. */
function pairBy<T extends TraceEvent>(pred: T[], act: T[], key: (e: T) => number): [T | null, T | null][] {
  const out: [T | null, T | null][] = [];
  const restA = [...act];
  const restP: T[] = [];
  for (const e of pred) {
    const i = restA.findIndex((a) => key(a) === key(e));
    if (i >= 0) out.push([e, restA.splice(i, 1)[0]]);
    else restP.push(e);
  }
  for (let k = 0; k < Math.max(restP.length, restA.length); k++) out.push([restP[k] ?? null, restA[k] ?? null]);
  return out.sort((a, b) => (a[0] ?? a[1])!.tick - (b[0] ?? b[1])!.tick);
}

const round3 = (v: number) => Math.round(v * 1000) / 1000 + 0;

/** Studio separation of a hitbox on a frame (null outside its window / no frame). */
function distanceAt(h: HitboxGeometry, frame: number | null): number | null {
  if (frame === null) return null;
  return h.distances.find((d) => d.frame === frame)?.distance ?? null;
}

const metres = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(3)} m`;

/** The geometry part of a contact-difference message. */
function geoText(gm: ContactGeometry | undefined): string {
  if (!gm) return '';
  const parts: string[] = [];
  if (gm.framesLate !== null) parts.push(`engine ${Math.abs(gm.framesLate)} frame(s) ${gm.framesLate > 0 ? 'late' : 'early'}`);
  if (gm.distanceAtStudioFrame !== null) parts.push(`studio separation on its frame ${gm.studioFrame}: ${metres(gm.distanceAtStudioFrame)}`);
  if (gm.distanceAtEngineFrame !== null) parts.push(`on the engine's frame ${gm.engineFrame}: ${metres(gm.distanceAtEngineFrame)}`);
  if (gm.studioFrame === null && gm.closest) parts.push(`the studio's closest approach is ${metres(gm.closest.distance)} on frame ${gm.closest.frame}`);
  parts.push(`dummy at x ${gm.dummyAt[0]}, z ${gm.dummyAt[2]} m in the step's space`);
  if (gm.marginal) parts.push(`within 1 mm on frame ${gm.marginal.frame} (${metres(gm.marginal.gap)})`);
  if (!gm.predictable) parts.push('bone-attached hitbox: not predictable without the rig');
  return ` (${parts.join('; ')})`;
}
const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);
const show = (v: CheckValue) => (v === null ? '—' : String(v));

/** The few lines of `TraceReport.text`. */
export function formatTraceReport(r: TraceReport, maxLines = 8): string {
  const s = r.summary;
  const lines = [
    `Engine trace vs studio: ${s.ok ? 'PASS' : 'FAIL'}. Rules: ${s.checks - s.failedChecks}/${s.checks} checks ok (tolerance ${s.toleranceTicks} ticks). ` +
      `Contacts (${r.contactPrediction.source}): ${s.contactDifferences} difference(s). Findings: ${s.errors} error(s), ${s.warnings} warning(s).`,
  ];
  for (const f of r.findings.filter((x) => x.severity === 'error').slice(0, 3)) lines.push(`! ${f.code}: ${f.message}`);
  for (const w of s.worst) {
    if (lines.length >= maxLines) break;
    const d = w.delta === null ? (w.note ?? '') : `${signed(w.delta)}`;
    lines.push(`x ${w.actor}#${w.exec} ${w.moveId} ${w.metric} [${w.subject}]: studio ${show(w.expected)}, engine ${show(w.actual)} ${d}`.trimEnd());
  }
  for (const d of r.contactPrediction.differences) {
    if (lines.length >= maxLines) break;
    lines.push(`~ ${d.actor}#${d.exec} ${d.moveId}: ${d.message}`);
  }
  return lines.join('\n');
}
