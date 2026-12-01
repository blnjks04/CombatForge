import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FS } from '../../data/presets/feelShowcase';
import { parseEngineTrace, serializeEngineTrace } from '../../lib/engineTrace';
import { run, runError, sessionFor } from '../testUtil';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'cf-mcp-trace-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('trace tools', () => {
  it('route → scenario file → predicted trace file → compare: all green', async () => {
    const s = sessionFor('feel_showcase');
    const sc = await run(s, 'trace_scenario_from_route', { routeId: 'rt_fs_chain', victim: 'hit', exportId: 'exp1', outPath: 'chain.cfscenario.json' }, dir);
    expect(sc.ok).toBe(true);
    expect(sc.scenario.steps.map((x: { moveId: string }) => x.moveId)).toEqual([FS.l1, FS.l2, FS.l3, FS.finisher]);
    expect(sc.predicted.length).toBe(4);
    expect(sc.predicted[0]).toMatchObject({ exec: 0, startTick: 0, endReason: 'cancelled' });

    const v = await run(s, 'trace_validate_scenario', { scenarioPath: 'chain.cfscenario.json', expectedExportId: 'exp1' }, dir);
    expect(v).toMatchObject({ ok: true, problems: [] });

    const pr = await run(s, 'trace_predict', { scenarioPath: 'chain.cfscenario.json', outPath: 'out/chain.cftrace.jsonl' }, dir);
    expect(pr.path).toBe(path.join(dir, 'out', 'chain.cftrace.jsonl'));
    expect(pr.trace).toBeUndefined();
    const text = await readFile(pr.path, 'utf8');
    expect(parseEngineTrace(text).ok).toBe(true);
    expect(text.split('\n')[0]).toContain('"exportId":"exp1"');

    const c = await run(s, 'trace_compare', { tracePath: 'out/chain.cftrace.jsonl', scenarioPath: 'chain.cfscenario.json', expectedExportId: 'exp1' }, dir);
    expect(c.ok).toBe(true);
    expect(c.summary).toMatchObject({ rulesOk: true, contactsOk: true, failedChecks: 0, executions: 4 });
    expect(c.failedChecks).toEqual([]);
    expect(c.executions).toBeUndefined();
    expect(c.text).toMatch(/^Engine trace vs studio: PASS/);
  });

  it('trace_compare: a one-tick-late victim and stale data are reported compactly', async () => {
    const s = sessionFor('feel_showcase');
    const pr = await run(s, 'trace_predict', { scenario: { format: 'combatforge.scenario.v1', name: 'l1', victim: { mode: 'hit' }, contacts: 'forced', steps: [{ moveId: FS.l1 }] }, exportId: 'old' });
    const p = parseEngineTrace(pr.trace);
    const act = p.trace!.events.find((e) => e.type === 'victim_actionable')!;
    act.tick += 1;
    await writeFile(path.join(dir, 'late.cftrace.jsonl'), serializeEngineTrace(p.trace!), 'utf8');
    const c = await run(s, 'trace_compare', { tracePath: 'late.cftrace.jsonl', expectedExportId: 'new', verbose: true }, dir);
    expect(c.ok).toBe(false);
    expect(c.failedChecks).toMatchObject([{ metric: 'victim_actionable_tick', delta: 1, moveId: FS.l1 }]);
    expect(c.findings.map((f: { code: string }) => f.code)).toContain('stale_export');
    expect(c.summary.worst[0].metric).toBe('victim_actionable_tick');
    expect(c.executions[0].checks.length).toBeGreaterThan(3);
  });

  it('trace_compare: an unparsable trace returns the problems with line numbers', async () => {
    await writeFile(path.join(dir, 'bad.cftrace.jsonl'), '{"type":"header","format":"combatforge.trace.v1","engine":"x","tickRate":30}\n', 'utf8');
    const c = await run(sessionFor('feel_showcase'), 'trace_compare', { tracePath: 'bad.cftrace.jsonl' }, dir);
    expect(c).toMatchObject({ ok: false, stage: 'parse', problems: [{ line: 1, code: 'wrong_tick_rate' }] });
  });

  it('errors the caller can fix', async () => {
    const s = sessionFor('feel_showcase');
    expect((await runError(s, 'trace_compare', { tracePath: path.join(dir, 'missing.cftrace.jsonl') })).code).toBe('io_error');
    expect((await runError(s, 'trace_predict', {})).code).toBe('invalid_argument');
    expect((await runError(s, 'trace_scenario_from_route', { routeId: 'nope' })).code).toBe('not_found');
    const bad = await runError(s, 'trace_predict', { scenario: { format: 'combatforge.scenario.v1', name: 'x', victim: { mode: 'hit' }, contacts: 'forced', steps: [{ moveId: 'nope' }] } });
    expect(bad.code).toBe('invalid_argument');
    expect(bad.message).toContain('nope');
    const v = await run(s, 'trace_validate_scenario', { scenario: { format: 'x', steps: [] } });
    expect(v.ok).toBe(false);
    expect(v.problems.length).toBeGreaterThan(1);
  });

  it('geometry scenarios: the studio predicts where each hitbox lands or how close it gets, and compares with distances', async () => {
    const s = sessionFor('feel_showcase');
    const near = await run(s, 'trace_scenario_from_route', { moveIds: [FS.l1, FS.l2], contacts: 'geometry', outPath: 'g.cfscenario.json' }, dir);
    expect(near.ok).toBe(true);
    expect(near.geometry.steps.map((x: { hitboxes: { contactFrame: number }[] }) => x.hitboxes[0].contactFrame)).toEqual([10, 9]);
    expect(near.geometry.steps[1].attacker.position[2]).toBeCloseTo(0.15, 6);
    expect(near.geometry.conventions.length).toBeGreaterThan(3);
    const pr = await run(s, 'trace_predict', { scenarioPath: 'g.cfscenario.json', outPath: 'g.cftrace.jsonl' }, dir);
    expect(pr.geometry.ok).toBe(true);
    // the engine one frame late on the second hit: an error with the distances
    const text = (await readFile(path.join(dir, 'g.cftrace.jsonl'), 'utf8')).split(String.fromCharCode(10));
    const i = text.findIndex((l) => l.includes('"contact"') && l.includes(FS.l2));
    const ev = JSON.parse(text[i]);
    ev.frame += 1;
    text[i] = JSON.stringify(ev);
    await writeFile(path.join(dir, 'late.cftrace.jsonl'), text.join(String.fromCharCode(10)));
    const c = await run(s, 'trace_compare', { tracePath: 'late.cftrace.jsonl', scenarioPath: 'g.cfscenario.json' }, dir);
    expect(c.ok).toBe(false);
    expect(c.summary.contactsOk).toBe(false);
    expect(c.contactDifferences[0]).toMatchObject({ kind: 'frame', severity: 'error', geometry: { studioFrame: 9, engineFrame: 10, framesLate: 1 } });

    // out of reach: the first hit misses, so the on_hit link into Light 2 is never taken (the engine runner fails too)
    const far = await run(s, 'trace_scenario_from_route', { moveIds: [FS.l1, FS.l2], contacts: 'geometry', distanceMeters: 3, outPath: 'far.cfscenario.json' }, dir);
    expect(far.predicted).toBeUndefined();
    expect(far.problems.find((x: { code: string }) => x.code === 'geometry_link_not_taken').message).toMatch(/misses: closest/);
    expect(far.geometry.steps[0].hitboxes[0]).toMatchObject({ contactFrame: null });
    const e = await runError(s, 'trace_predict', { scenarioPath: path.join(dir, 'far.cfscenario.json') });
    expect(e.message).toMatch(/geometry_link_not_taken|cannot be taken under the geometric contacts/);
  });
});
