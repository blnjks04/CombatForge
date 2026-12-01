// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { getPresetById } from '../../data/presets/defaultPresets';
import { parseEngineTrace } from '../engineTrace/parse';
import { run, sessionFor } from '../../mcp/testUtil';
import { computeExportId } from '../../features/exporters/ueData';
import { predictScenarioTrace, scenarioFromRoute, type EngineTrace } from '../engineTrace';
import { evaluateRoute } from '../baseline';
import { runGate, STAGES, HEADLESS_SKIPPED_RULES } from './index';
import { buildBrief, converge, fixReach } from './testFixtures';

const GS = { category: 'greatsword', hits: 3, ending: 'knockdown', names: ['Greatsword Slash 1', 'Greatsword Slash 2', 'Greatsword Finisher'] };

async function passingGreatsword() {
  const s = sessionFor('blank_project');
  const b = await buildBrief(s, GS);
  await converge(s, b.weaponId, { hits: 3, ending: 'knockdown' });
  await fixReach(s, b.weaponId, { hits: 3, ending: 'knockdown' });
  return { s, ...b };
}

describe('runGate: criteria', () => {
  it('is deterministic, never done without engine evidence, and names the rules it cannot run', async () => {
    const { s, weaponId } = await passingGreatsword();
    const a = runGate(s.project, { weaponId, brief: { hits: 3, ending: 'knockdown' } });
    const b = runGate(s.project, { weaponId, brief: { hits: 3, ending: 'knockdown' } });
    expect(a).toEqual(b);
    expect(a.criteria.baseline.pass).toBe(true);
    expect(a.criteria.rules.pass).toBe(true);
    expect(a.criteria.engine.pass).toBe(false);
    expect(a.done).toBe(false);
    expect(a.readyForPerson).toBe(false);
    expect(a.criteria.rules.rulesNotRun).toEqual(HEADLESS_SKIPPED_RULES);
    expect(a.criteria.rules.rulesRun).not.toContain('slow_response');
    expect(a.basis).toMatch(/predicted contacts/);
    expect(a.nextStage).toBe('engine');
  });

  it('throws on an unknown weapon or route', () => {
    const s = sessionFor('blank_project');
    expect(() => runGate(s.project, { weaponId: 'nope' })).toThrow(/weapon not found/);
    const w = s.project.weapons[0];
    expect(() => runGate(s.project, { weaponId: w.id, routeIds: ['nope'] })).toThrow(/not a route/);
  });

  it('threshold: issues below it are counted but are not violations', async () => {
    const { s, weaponId, ids } = await passingGreatsword();
    // the finisher without its dodge cancel: recovery_no_cancel (a warning) comes back
    await run(s, 'move_update', { moveId: ids[2], items: [{ collection: 'windows', op: 'remove', id: s.project.weapons.find((w) => w.id === weaponId)!.moves.find((m) => m.id === ids[2])!.windows.find((w) => w.type === 'dodge_cancel')!.id }] });
    const strict = runGate(s.project, { weaponId });
    const lenient = runGate(s.project, { weaponId, threshold: 'error' });
    expect(strict.criteria.rules.threshold).toBe('info');
    expect(strict.criteria.rules.pass).toBe(false);
    expect(strict.criteria.rules.checklist.violations).toBeGreaterThan(0);
    expect(lenient.criteria.rules.pass).toBe(true);
    expect(lenient.criteria.rules.checklist.violations).toBe(0);
    expect(lenient.criteria.rules.checklist.warning + lenient.criteria.rules.checklist.info).toBeGreaterThan(0);
  });

  it('scope: routeIds limits the moves and units; moves outside every route of the scope are engine units of their own', async () => {
    const { s, weaponId, ids, routeId } = await passingGreatsword();
    await run(s, 'route_edit', { action: 'create', weaponId, name: 'Two', moveIds: ids.slice(0, 2) });
    const two = s.project.weapons.find((w) => w.id === weaponId)!.comboRoutes[1].id;
    const g = runGate(s.project, { weaponId, routeIds: [two] });
    expect(g.scope.moveIds).toEqual(ids.slice(0, 2));
    expect(g.criteria.engine.units.map((u) => u.id)).toEqual([two]);
    const all = runGate(s.project, { weaponId });
    expect(all.criteria.engine.units.map((u) => u.id)).toEqual([routeId, two]);
  });
});

describe('runGate: next actions', () => {
  it('stages are in order, keys are unique, and nextStage is the first stage', async () => {
    const s = sessionFor('blank_project');
    const { weaponId } = await buildBrief(s, GS);
    const g = runGate(s.project, { weaponId, brief: { hits: 3, ending: 'knockdown' } });
    const ranks = g.nextActions.map((a) => STAGES.indexOf(a.stage));
    expect([...ranks].sort((a, b) => a - b)).toEqual(ranks);
    expect(new Set(g.nextActions.map((a) => a.key)).size).toBe(g.nextActions.length);
    expect(g.nextStage).toBe(g.nextActions[0].stage);
    expect(g.nextActions.map((a) => a.step)).toEqual(g.nextActions.map((_, i) => i + 1));
  });

  it('a lever change keeps the field inside every other constraint on it (hitstun vs range, advantage, TRUE COMBO)', async () => {
    const { s, weaponId, ids } = await passingGreatsword();
    // hitstun far above the opener's range: lowering it must not break the TRUE COMBO into hit 2
    await run(s, 'move_update', { moveId: ids[0], patch: { hitReaction: { hitstunFrames: 60 } } });
    const g = runGate(s.project, { weaponId });
    const a = g.nextActions.find((x) => x.key === `${ids[0]}:hitReaction.hitstunFrames`)!;
    expect(a.stage).toBe('reaction');
    expect(a.current).toBe(60);
    expect(a.apply?.tool).toBe('move_update');
    await run(s, a.apply!.tool, a.apply!.args);
    const after = runGate(s.project, { weaponId });
    expect(after.criteria.baseline.pass).toBe(true);
    const w = s.project.weapons.find((x) => x.id === weaponId)!;
    const route = evaluateRoute(s.project, weaponId, { routeId: w.comboRoutes[0].id });
    expect(route.links.every((l) => l.kind === 'true_combo')).toBe(true);
  });

  it('a startup pushed out of range comes back in the frames stage, before any later stage', async () => {
    const { s, weaponId, ids } = await passingGreatsword();
    // +20 f of startup on hit 2: out of its range, and a gap into hit 2 that only a frames fix should cause
    await run(s, 'move_retime', { moveId: ids[1], op: 'resize_phase', phase: 'startup', delta: 20 });
    const g = runGate(s.project, { weaponId });
    expect(g.nextStage).toBe('frames');
    const fix = g.nextActions.find((x) => x.moveId === ids[1] && x.field.startsWith('windows[startup]'))!;
    expect(fix.stage).toBe('frames');
    expect(Number(fix.target)).toBeLessThan(Number(fix.current));
    for (const a of g.nextActions.filter((x) => x.stage === 'frames')) await run(s, a.apply!.tool, a.apply!.args);
    const again = await converge(s, weaponId);
    expect(again.criteria.baseline.pass).toBe(true);
  });

  it('a validator issue mirrored by a lever is attached to that action, not duplicated', async () => {
    const { s, weaponId, ids } = await passingGreatsword();
    // the validator only flags a minus hit without any cancel: the finisher, without its dodge cancel, hitstun 1
    const fin = s.project.weapons.find((w) => w.id === weaponId)!.moves.find((m) => m.id === ids[2])!;
    const dodge = fin.windows.find((w) => w.type === 'dodge_cancel')!;
    await run(s, 'move_update', { moveId: ids[2], patch: { hitReaction: { hitstunFrames: 1 } }, items: [{ collection: 'windows', op: 'remove', id: dodge.id }] });
    const g = runGate(s.project, { weaponId });
    expect(g.criteria.rules.issues.some((i) => i.includes('MINUS_ON_HIT'))).toBe(true);
    const a = g.nextActions.find((x) => x.key === `${ids[2]}:hitReaction.hitstunFrames`)!;
    expect(a.because.some((b) => b.startsWith('validator MINUS_ON_HIT'))).toBe(true);
    expect(g.nextActions.filter((x) => x.because.some((b) => b.startsWith('validator MINUS_ON_HIT')))).toHaveLength(1);
  });
});

describe('runGate: engine criterion', () => {
  async function withTrace(contacts: 'forced' | 'geometry' = 'geometry') {
    const ctx = await passingGreatsword();
    const exportId = computeExportId(ctx.s.project);
    const scenario = scenarioFromRoute(ctx.s.project, { routeId: ctx.routeId, victim: 'hit', contacts, exportId });
    const pred = predictScenarioTrace(ctx.s.project, scenario, { exportId });
    expect(pred.ok).toBe(true);
    return { ...ctx, exportId, scenario, trace: pred.trace! };
  }
  const asEngine = (t: EngineTrace): EngineTrace => ({ ...t, header: { ...t.header, engine: 'UE 5.7.1' } });

  it('timing alone is not done: a forced run is timing_only and the next action names the geometry run', async () => {
    const { s, weaponId, routeId, exportId, scenario, trace } = await withTrace('forced');
    const base = { weaponId, brief: { hits: 3, ending: 'knockdown' as const } };
    const g = runGate(s.project, { ...base, engine: { expectedExportId: exportId, traces: [{ trace: asEngine(trace), scenario }] } });
    const u = g.criteria.engine.units[0];
    expect([u.status, u.timing, u.placement]).toEqual(['timing_only', 'verified', 'not_run']);
    expect(g.done).toBe(false);
    expect(g.nextStage).toBe('engine');
    const a = g.nextActions.find((x) => x.key === `engine:${routeId}`)!;
    expect(a.hint).toMatch(/contacts: "geometry"/);
    // explicitly timing-only: the forced run suffices, the placement is still reported
    const t = runGate(s.project, { ...base, engine: { expectedExportId: exportId, traces: [{ trace: asEngine(trace), scenario }], requirePlacement: false } });
    expect(t.done).toBe(true);
    expect(t.criteria.engine.requirePlacement).toBe(false);
    expect(t.criteria.engine.units[0].placement).toBe('not_run');
  });

  it('placement: a hit that misses in both the studio and the engine says what to change; contacts that differ are a mismatch', async () => {
    const { s, weaponId, routeId, ids } = await withTrace();
    const last = s.project.weapons.flatMap((w) => w.moves).find((m) => m.id === ids[ids.length - 1])!;
    const hb = last.hitboxes[0];
    // the person's data: the finisher's hitbox pulled back out of reach
    await run(s, 'move_update', { moveId: last.id, items: [{ collection: 'hitboxes', op: 'update', id: hb.id, value: { position: [hb.position[0], hb.position[1], hb.position[2] - 1.2] } }] });
    const id2 = computeExportId(s.project);
    const sc2 = scenarioFromRoute(s.project, { routeId, victim: 'hit', contacts: 'geometry', exportId: id2 });
    const pr2 = predictScenarioTrace(s.project, sc2, { exportId: id2 });
    expect(pr2.ok).toBe(true);
    expect(pr2.executions[pr2.executions.length - 1].contacts).toEqual([]);
    const g = runGate(s.project, { weaponId, engine: { expectedExportId: id2, traces: [{ trace: asEngine(pr2.trace!), scenario: sc2 }] } });
    const u = g.criteria.engine.units[0];
    expect([u.status, u.timing, u.placement]).toEqual(['misses', 'verified', 'misses']);
    expect(u.misses![0]).toMatchObject({ moveId: last.id, hitboxId: hb.id, distanceMeters: 1.6 });
    expect(u.misses![0].closest!.distance).toBeGreaterThan(0);
    const fix = u.misses![0].forwardFixMeters!;
    expect(fix).toBeGreaterThan(0);
    const act = g.nextActions.find((x) => x.key === `engine:${routeId}:${last.id}:${hb.id}`)!;
    expect(act.change).toMatch(/reach \+/);
    expect(act.apply?.tool).toBe('move_update');
    // an engine that lands that hit anyway disagrees with the studio: placement_mismatch, with the distances
    const forcedPred = predictScenarioTrace(s.project, { ...sc2, contacts: 'forced' }, { exportId: id2 });
    const gm = runGate(s.project, { weaponId, engine: { expectedExportId: id2, traces: [{ trace: asEngine(forcedPred.trace!), scenario: sc2 }] } });
    const um = gm.criteria.engine.units[0];
    expect(um.status).toBe('placement_mismatch');
    expect(um.placementDetail!.join('\n')).toMatch(/closest approach/);
    // applying the action makes the geometry land again
    await run(s, act.apply!.tool, act.apply!.args);
    const id3 = computeExportId(s.project);
    const sc3 = scenarioFromRoute(s.project, { routeId, victim: 'hit', contacts: 'geometry', exportId: id3 });
    const pr3 = predictScenarioTrace(s.project, sc3, { exportId: id3 });
    expect(pr3.executions[pr3.executions.length - 1].contacts.map((c) => c.hitboxId)).toEqual([hb.id]);

  });

  it('verified only on the expected exportId, with a hit run of exactly the route, recorded by an engine', async () => {
    const { s, weaponId, exportId, scenario, trace } = await withTrace();
    const base = { weaponId, brief: { hits: 3, ending: 'knockdown' as const } };
    expect(runGate(s.project, { ...base, engine: { expectedExportId: exportId, traces: [{ trace, scenario }] } }).criteria.engine.units[0].status).toBe('stand_in');
    const ok = runGate(s.project, { ...base, engine: { expectedExportId: exportId, traces: [{ trace, scenario }], allowStandIn: true } });
    expect(ok.done).toBe(true);
    expect(ok.readyForPerson).toBe(false);
    expect(ok.criteria.engine.standIn).toBe(true);
    // the same trace from "an engine": ready for the person
    const engineTrace = asEngine(trace);
    const real = runGate(s.project, { ...base, engine: { expectedExportId: exportId, traces: [{ trace: engineTrace, scenario }] } });
    expect(real.done).toBe(true);
    expect(real.readyForPerson).toBe(true);
    // unknown expected id: nothing verifies
    expect(runGate(s.project, { ...base, engine: { expectedExportId: null, traces: [{ trace: engineTrace, scenario }] } }).criteria.engine.units[0].status).toBe('not_verified');
    // no exportId in the header
    const { exportId: _drop, ...hdr } = engineTrace.header;
    void _drop;
    expect(runGate(s.project, { ...base, engine: { expectedExportId: exportId, traces: [{ trace: { ...engineTrace, header: hdr } }] } }).criteria.engine.units[0].status).toBe('not_verified');
    // another export
    expect(runGate(s.project, { ...base, engine: { expectedExportId: 'cf1-other', traces: [{ trace: engineTrace, scenario }] } }).criteria.engine.units[0].status).toBe('stale');
  });

  it('a block run or a partial run does not cover the route', async () => {
    const { s, weaponId, routeId, ids, exportId } = await withTrace();
    const blockSc = scenarioFromRoute(s.project, { routeId, victim: 'block', contacts: 'forced', exportId });
    const block = predictScenarioTrace(s.project, blockSc, { exportId });
    const partSc = scenarioFromRoute(s.project, { moveIds: ids.slice(0, 2), victim: 'hit', contacts: 'forced', exportId });
    const part = predictScenarioTrace(s.project, partSc, { exportId });
    const g = runGate(s.project, {
      weaponId,
      engine: {
        expectedExportId: exportId,
        allowStandIn: true,
        traces: [
          ...(block.ok ? [{ trace: block.trace!, scenario: blockSc, label: 'block' }] : []),
          { trace: part.trace!, scenario: partSc, label: 'part' },
        ],
      },
    });
    expect(g.criteria.engine.units[0].status).toBe('not_run');
    expect(g.criteria.engine.pass).toBe(false);
  });
});

describe('runGate: real Unreal recordings (unreal/Fixtures/feel_showcase, UE 5.7.4)', () => {
  const DIR = path.resolve(__dirname, '../../../unreal/Fixtures/feel_showcase');
  const load = (name: string) => ({
    trace: parseEngineTrace(readFileSync(path.join(DIR, `${name}.cftrace.jsonl`), 'utf8')).trace!,
    scenario: JSON.parse(readFileSync(path.join(DIR, `${name}.cfscenario.json`), 'utf8')),
    label: name,
  });
  const ROUTES = ['rt_fs_chain', 'rt_fs_launch', 'rt_fs_whirl', 'rt_fs_step'];
  const TRACES = ['chain_hit', 'launch_route_hit', 'whirl_route_hit', 'step_route_hit', 'light1_block', 'whirl_hit'];

  it('verifies the timing of every route of feel_showcase from the engine traces (real recordings); without a geometry run of the route it is timing_only', () => {
    const p = getPresetById('feel_showcase')!.build();
    const exportId = computeExportId(p);
    const g = runGate(p, { weaponId: 'wpn_fs_longsword', routeIds: ROUTES, engine: { expectedExportId: exportId, traces: TRACES.map(load) } });
    expect(g.criteria.engine.units.map((u) => [u.id, u.status, u.timing, u.placement])).toEqual(ROUTES.map((id) => [id, 'timing_only', 'verified', 'not_run']));
    expect(g.criteria.engine.pass).toBe(false);
    const t = runGate(p, { weaponId: 'wpn_fs_longsword', routeIds: ROUTES, engine: { expectedExportId: exportId, traces: TRACES.map(load), requirePlacement: false } });
    expect(t.criteria.engine.units.map((u) => [u.id, u.status])).toEqual(ROUTES.map((id) => [id, 'verified']));
    expect(t.criteria.engine.pass).toBe(true);
    expect(t.criteria.engine.standIn).toBe(false);
    expect(g.criteria.engine.traces.find((t) => t.label === 'light1_block')!.victim).toBe('block');
    // the whole weapon: moves outside every route have no recording of their own
    const all = runGate(p, { weaponId: 'wpn_fs_longsword', engine: { expectedExportId: exportId, traces: TRACES.map(load) } });
    expect(all.criteria.engine.units.filter((u) => u.kind === 'move').every((u) => u.status === 'not_run')).toBe(true);
    expect(all.criteria.engine.pass).toBe(false);
  });

  it('one changed number makes every real recording stale', () => {
    const p = getPresetById('feel_showcase')!.build();
    p.weapons.find((w) => w.id === 'wpn_fs_longsword')!.moves.find((m) => m.id === 'mv_fs_l1')!.hitstop!.attackerFrames += 1;
    const g = runGate(p, { weaponId: 'wpn_fs_longsword', routeIds: ROUTES, engine: { expectedExportId: computeExportId(p), traces: TRACES.map(load) } });
    expect(g.criteria.engine.units.every((u) => u.status === 'stale')).toBe(true);
    expect(g.done).toBe(false);
  });
});
