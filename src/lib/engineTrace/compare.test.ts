import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CombatProject } from '../../types/combat';
import { buildFeelShowcaseProject } from '../../data/presets/feelShowcase';
import { compareEngineTrace, type TraceReport } from './compare';
import { parseEngineTrace, serializeEngineTrace } from './parse';
import { buildPredictedTrace, predictExecution } from './predict';
import { predictScenarioTrace, scenarioFromRoute } from './scenario';
import type { EngineTrace, TraceEvent, TraceScenario } from './schema';
import { cue, example1, example2, hitbox, mkMove, projectOf } from './testMoves';

const fixture = (name: string) => readFileSync(resolve(process.cwd(), 'src/lib/engineTrace/fixtures', name), 'utf8');
const clone = (t: EngineTrace): EngineTrace => JSON.parse(JSON.stringify(t));
const failed = (r: TraceReport) => r.executions.flatMap((x) => x.checks.filter((c) => !c.ok).map((c) => ({ exec: x.exec, ...c })));
const sc = (steps: TraceScenario['steps'], mode: TraceScenario['victim']['mode'] = 'hit', contacts: TraceScenario['contacts'] = 'forced'): TraceScenario => ({
  format: 'combatforge.scenario.v1',
  name: 't',
  victim: { mode },
  contacts,
  steps,
});

function generated(project: CombatProject, scenario: TraceScenario, frames = false): EngineTrace {
  const r = predictScenarioTrace(project, scenario, { frames });
  expect(r.ok, JSON.stringify(r.problems)).toBe(true);
  return r.trace!;
}
/** Through the text format, like a real file. */
function check(project: CombatProject, trace: EngineTrace, opts: Parameters<typeof compareEngineTrace>[2] = {}) {
  const p = parseEngineTrace(serializeEngineTrace(trace));
  expect(p.ok, JSON.stringify(p.problems)).toBe(true);
  return compareEngineTrace(project, p.trace!, { ...opts, lines: p.lines });
}

const ex2 = (start = 16) => {
  const { source, target } = example2(start);
  return { project: projectOf([source, target]), scenario: sc([{ moveId: source.id }, { moveId: target.id, linkId: 'lk_1' }]) };
};

describe('generator → comparator round trip (must be all green)', () => {
  const cases: [string, () => { project: CombatProject; scenario: TraceScenario }][] = [
    ['example 1 hit', () => ({ project: projectOf([example1()]), scenario: sc([{ moveId: 'mv_ex1' }]) })],
    ['example 1 block', () => ({ project: projectOf([example1()]), scenario: sc([{ moveId: 'mv_ex1' }], 'block') })],
    ['example 1 absent', () => ({ project: projectOf([example1()]), scenario: sc([{ moveId: 'mv_ex1' }], 'absent') })],
    ['example 2 chain', () => ex2(16)],
    ['example 2 gap', () => ex2(17)],
  ];
  const fs = buildFeelShowcaseProject();
  for (const route of fs.weapons.flatMap((w) => w.comboRoutes))
    for (const mode of ['hit', 'block', 'absent'] as const) {
      cases.push([`showcase ${route.id} ${mode}`, () => {
        try {
          return { project: fs, scenario: scenarioFromRoute(fs, { routeId: route.id, victim: mode }) };
        } catch {
          return { project: fs, scenario: sc([{ moveId: route.moveIds[0] }], mode) };
        }
      }]);
    }
  for (const [name, make] of cases)
    it(name, () => {
      const { project, scenario } = make();
      const pr = predictScenarioTrace(project, scenario, { frames: true });
      if (!pr.ok) {
        // only an on_hit route against an absent / guarding dummy may be impossible (covered by the scenario tests)
        expect(name, JSON.stringify(pr.problems)).not.toMatch(/ hit$/);
        expect(pr.problems.map((p) => p.code)).toContain('link_never_allowed');
        return;
      }
      const r = check(project, pr.trace!, { scenario });
      expect(failed(r)).toEqual([]);
      expect(r.findings.filter((f) => f.severity !== 'info')).toEqual([]);
      expect(r.contactPrediction.differences).toEqual([]);
      expect(r.ok).toBe(true);
      expect(r.summary.checks).toBeGreaterThan(0);
      expect(r.text.startsWith('Engine trace vs studio: PASS')).toBe(true);
    });
});

describe('hand-written §11.9 fixtures', () => {
  it('example 1: parses (unknown field tolerated), matches, and equals the generator up to t / header', () => {
    const p = parseEngineTrace(fixture('example1.cftrace.jsonl'));
    expect(p.ok).toBe(true);
    const project = projectOf([example1()]);
    const r = compareEngineTrace(project, p.trace!, { expectedExportId: 'cfx_example', lines: p.lines });
    expect(failed(r)).toEqual([]);
    expect(r.ok).toBe(true);
    const gen = generated(project, sc([{ moveId: 'mv_ex1' }]));
    const strip = (evs: TraceEvent[]) => evs.map(({ t: _t, ...e }) => ({ ...e, ...('startTick' in e ? { startTick: e.startTick } : {}) }));
    const fixtureEvents = strip(p.trace!.events).map((e) => (e.type === 'hitstop_end' && e.startTick === undefined ? { ...e, startTick: e.contactTick } : e));
    expect(fixtureEvents).toEqual(strip(gen.events));
  });

  it('example 2: the true combo chain matches', () => {
    const p = parseEngineTrace(fixture('example2.cftrace.jsonl'));
    expect(p.ok).toBe(true);
    const { project, scenario } = ex2(16);
    const r = compareEngineTrace(project, p.trace!, { scenario: { ...scenario, exportId: 'cfx_example' }, lines: p.lines });
    expect(failed(r)).toEqual([]);
    expect(r.ok).toBe(true);
    const link = r.executions[0].checks.find((c) => c.metric === 'target_start_tick')!;
    expect(link).toMatchObject({ expected: 20, actual: 20, ok: true, line: 9 });
  });
});

describe('perturbations: each check fails with the right message', () => {
  const base = () => {
    const { project, scenario } = ex2(16);
    return { project, scenario, trace: generated(project, scenario) };
  };
  const find = (t: EngineTrace, pred: (e: TraceEvent) => boolean) => t.events.find(pred)!;

  it('victim actionable one tick late', () => {
    const { project, trace } = base();
    const t = clone(trace);
    find(t, (e) => e.type === 'victim_actionable').tick += 1;
    const r = check(project, t);
    expect(r.ok).toBe(false);
    expect(failed(r)).toMatchObject([{ exec: 1, metric: 'victim_actionable_tick', expected: 65, actual: 66, delta: 1 }]);
    expect(r.summary.worst[0]).toMatchObject({ metric: 'victim_actionable_tick', delta: 1 });
    expect(r.text).toContain('victim_actionable_tick');
  });

  it('attacker held 7 instead of 6 (and its end tick one late)', () => {
    const { project, trace } = base();
    const t = clone(trace);
    const e = find(t, (x) => x.type === 'hitstop_end' && x.side === 'attacker' && x.exec === 0) as Extract<TraceEvent, { type: 'hitstop_end' }>;
    e.heldTicks = 7;
    e.tick = 16;
    t.events.sort((a, b) => a.tick - b.tick);
    const r = check(project, t);
    expect(failed(r).map((c) => [c.metric, c.delta])).toEqual([
      ['attacker_hitstop_end_tick', 1],
      ['attacker_held_ticks', 1],
    ]);
  });

  it('victim hitstop_end missing, extra cue, cue on the wrong tick', () => {
    const { project, trace } = base();
    const t = clone(trace);
    t.events = t.events.filter((e) => !(e.type === 'hitstop_end' && e.side === 'victim' && e.exec === 0));
    find(t, (e) => e.type === 'cue' && e.cueId === 'sfx_swing').tick = 7;
    const extra: TraceEvent = { type: 'cue', tick: 30, t: 0.5, actor: 'player', exec: 1, moveId: 'mv_ex2_t', cueId: 'ghost', cueType: 'sfx_swing', trigger: 'frame' };
    t.events.push(extra);
    t.events.sort((a, b) => a.tick - b.tick);
    const r = check(project, t);
    const f = failed(r);
    expect(f.find((c) => c.metric === 'victim_hitstop_end_tick')).toMatchObject({ exec: 0, actual: null, note: 'missing in trace' });
    expect(f.find((c) => c.subject === 'ghost #1')).toMatchObject({ expected: null, actual: 30, note: 'not predicted' });
    expect(f.find((c) => c.subject === 'sfx_swing #1')).toMatchObject({ expected: 6, actual: 7, delta: 1 });
  });

  it('late hand-over: only the link checks fail (target_start_tick, source move_end), not the target internals', () => {
    const { project, trace } = base();
    const t = clone(trace);
    // the whole target runs one tick later (its absolute contact ticks too); the source's move_end with it
    for (const e of t.events) {
      if (!(e.exec === 1 || (e.type === 'move_end' && e.exec === 0))) continue;
      e.tick += 1;
      if (e.type === 'hitstop_end' || e.type === 'victim_actionable') e.contactTick += 1;
      if (e.type === 'hitstop_end' && e.startTick !== undefined) e.startTick += 1;
    }
    t.events.sort((a, b) => a.tick - b.tick);
    const r = check(project, t);
    const f = failed(r);
    expect(f.find((c) => c.metric === 'target_start_tick')).toMatchObject({ exec: 0, expected: 20, actual: 21, delta: 1 });
    expect(f.find((c) => c.metric === 'move_end_tick' && c.exec === 0)).toMatchObject({ delta: 1 });
    expect(f.find((c) => c.metric === 'transition_frame')).toBeUndefined();
    expect(f.filter((c) => c.exec === 1)).toEqual([]);
  });

  it('wrong transition frame', () => {
    const { project, trace } = base();
    const t = clone(trace);
    const ms = find(t, (e) => e.type === 'move_start' && e.exec === 1) as Extract<TraceEvent, { type: 'move_start' }>;
    ms.from!.frame = 15;
    const r = check(project, t);
    expect(failed(r).find((c) => c.metric === 'transition_frame')).toMatchObject({ expected: 14, actual: 15 });
  });

  it('tolerance: one tick off passes with toleranceTicks 1', () => {
    const { project, trace } = base();
    const t = clone(trace);
    find(t, (e) => e.type === 'victim_actionable').tick += 1;
    expect(check(project, t, { toleranceTicks: 1 }).ok).toBe(true);
  });

  it('stale export id, unknown move, unknown link, no move_end, trace cut short', () => {
    const { project, trace } = base();
    const t = clone(trace);
    t.header.exportId = 'old';
    expect(check(project, t, { expectedExportId: 'new' }).findings.map((f) => f.code)).toContain('stale_export');
    expect(check(project, clone(trace), { expectedExportId: 'new' }).findings.map((f) => f.code)).toContain('export_id_missing');

    const u = clone(trace);
    for (const e of u.events) if (e.exec === 1 && 'moveId' in e) (e as { moveId: string }).moveId = 'mv_gone';
    const ru = check(project, u);
    expect(ru.findings.map((f) => f.code)).toEqual(expect.arrayContaining(['unknown_move', 'link_target_mismatch']));
    expect(ru.ok).toBe(false);

    const l = clone(trace);
    (find(l, (e) => e.type === 'move_start' && e.exec === 1) as Extract<TraceEvent, { type: 'move_start' }>).from!.linkId = 'lk_x';
    expect(check(project, l).findings.map((f) => f.code)).toContain('unknown_link');

    const cut = clone(trace);
    cut.events = cut.events.filter((e) => e.tick <= 40);
    const rc = check(project, cut);
    expect(rc.findings.map((f) => f.code)).toEqual(expect.arrayContaining(['no_move_end', 'trace_ends_early']));
    expect(failed(rc)).toEqual([]);
    expect(rc.ok).toBe(false);
  });

  it('scenario structure: wrong move / missing step', () => {
    const { project, trace, scenario } = base();
    const t = clone(trace);
    t.events = t.events.filter((e) => e.exec === 0);
    const r = check(project, t, { scenario });
    expect(r.findings.filter((f) => f.code === 'scenario_mismatch').length).toBeGreaterThan(0);
  });

  it('a hitbox landing twice is reported as a contact the rules never allow', () => {
    const { project, trace } = base();
    const t = clone(trace);
    const c = find(t, (e) => e.type === 'contact' && e.exec === 0) as Extract<TraceEvent, { type: 'contact' }>;
    t.events.push({ ...c, tick: 9, frame: 8 });
    t.events.sort((a, b) => a.tick - b.tick);
    const r = check(project, t);
    expect(r.findings.find((f) => f.code === 'contact_not_allowed')?.message).toContain('landed twice');
  });

  it('move clock samples: a wrong sample fails move_clock', () => {
    const project = projectOf([example1()]);
    const t = clone(generated(project, sc([{ moveId: 'mv_ex1' }]), true));
    const s = t.events.filter((e) => e.type === 'frame')[12] as Extract<TraceEvent, { type: 'frame' }>;
    s.frame += 1;
    const r = check(project, t);
    expect(failed(r)).toMatchObject([{ metric: 'move_clock', delta: 1 }]);
  });
});

describe('contact prediction (separate from the rules)', () => {
  // the engine's geometry hit one frame late: rules are checked with the engine's contact, so they still pass
  const engineLate = () => {
    const project = projectOf([example1()]);
    const pred = predictExecution(example1(), [{ frame: 9, hitboxId: 'h1' }]);
    const trace = buildPredictedTrace([{ actor: 'player', exec: 0, startTick: 0, victim: 'dummy', prediction: pred }]);
    return { project, trace };
  };

  it('geometry mode: a frame difference against the geometric prediction is a placement error, with distances; the rules still pass', () => {
    const { project, trace } = engineLate();
    const r = check(project, trace, { scenario: sc([{ moveId: 'mv_ex1' }], 'hit', 'geometry') });
    expect(failed(r)).toEqual([]);
    expect(r.contactPrediction).toMatchObject({ source: 'scenario_geometry', ok: false, differences: [{ kind: 'frame', expected: 8, actual: 9, severity: 'error' }] });
    expect(r.contactPrediction.differences[0].geometry).toMatchObject({ studioFrame: 8, engineFrame: 9, framesLate: 1, predictable: true });
    expect(r.contactPrediction.geometry?.steps[0].contacts).toEqual([{ frame: 8, hitboxId: r.contactPrediction.differences[0].hitboxId }]);
    expect(r.summary).toMatchObject({ rulesOk: true, contactsOk: false, ok: false });
  });

  it('forced mode: the same difference is an error (the runner must inject the predicted frames)', () => {
    const { project, trace } = engineLate();
    const r = check(project, trace, { scenario: sc([{ moveId: 'mv_ex1' }], 'hit', 'forced') });
    expect(r.summary).toMatchObject({ rulesOk: true, ok: false });
    expect(r.contactPrediction.differences[0].severity).toBe('error');
  });

  it('blocked vs expected hit, missing and extra contacts; caller-supplied contacts override', () => {
    const move = mkMove({ id: 'mv_two', hitboxes: [hitbox('h1', 8, 10), hitbox('h2', 12, 13)], feedbackCues: [cue('c', 3)] });
    const project = projectOf([move]);
    const pred = predictExecution(move, [{ frame: 8, hitboxId: 'h1', blocked: true }]);
    const trace = buildPredictedTrace([{ actor: 'player', exec: 0, startTick: 0, victim: 'dummy', prediction: pred }]);
    const r = check(project, trace, { scenario: sc([{ moveId: 'mv_two' }], 'hit', 'geometry') });
    expect(r.contactPrediction.differences.map((d) => [d.kind, d.hitboxId])).toEqual([
      ['blocked', 'h1'],
      ['missing', 'h2'],
    ]);
    const r2 = check(project, trace, { expectedContacts: [{ exec: 0, contacts: [{ frame: 8, hitboxId: 'h1', blocked: true }] }] });
    expect(r2.contactPrediction).toMatchObject({ source: 'caller', differences: [] });
    const r3 = check(project, trace);
    expect(r3.contactPrediction.differences.map((d) => d.kind)).toEqual(['missing']); // blocked unknown without a scenario
  });
});
