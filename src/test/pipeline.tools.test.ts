// @vitest-environment node
import { mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { run, runError, sessionFor, toolDef } from '../mcp/testUtil';
import { SERVER_INSTRUCTIONS } from '../mcp/instructions';
import { buildBrief, converge } from '../lib/pipeline/testFixtures';

const GS = { category: 'greatsword', hits: 3, ending: 'knockdown', names: ['Greatsword Slash 1', 'Greatsword Slash 2', 'Greatsword Finisher'] };
const TMP = mkdtempSync(path.join(os.tmpdir(), 'cf-pipeline-tools-'));

describe('pipeline_gate', () => {
  it('is registered read-only, with every argument described', () => {
    const t = toolDef('pipeline_gate');
    expect(t.readOnly).toBe(true);
    for (const [k, v] of Object.entries(t.input)) expect((v as { description?: string }).description, k).toBeTruthy();
  });

  it('returns the compact verdict, first-stage actions with ready calls, and the current exportId', async () => {
    const s = sessionFor('blank_project');
    const { weaponId } = await buildBrief(s, GS);
    const g = await run(s, 'pipeline_gate', { weaponId, brief: { hits: 3, ending: 'knockdown' } });
    expect(g.revision).toBe(s.revision);
    expect(g.done).toBe(false);
    expect(Object.keys(g.criteria)).toEqual(['baseline', 'rules', 'engine']);
    expect(g.criteria.rules.threshold).toBe('info');
    expect(g.criteria.engine.expectedExportId).toMatch(/\S/);
    expect(g.nextActions.length).toBeGreaterThan(0);
    expect(g.nextActions.every((a: { stage: string }) => a.stage === g.nextStage)).toBe(true);
    expect(g.nextActionsTotal).toBeGreaterThanOrEqual(g.nextActions.length);
    const all = await run(s, 'pipeline_gate', { weaponId, allStages: true, maxActions: 200 });
    expect(all.nextActions.length).toBe(all.nextActionsTotal);
    expect(all.nextActions.some((a: { stage: string }) => a.stage === 'engine')).toBe(true);
    expect(g.stages.frames).toMatch(/phase lengths/);
  });

  it('reads real engine traces with their scenario file or the route ue_run_scenario ran', async () => {
    const dir = path.resolve(__dirname, '../../unreal/Fixtures/feel_showcase');
    const s = sessionFor('feel_showcase');
    const g = await run(s, 'pipeline_gate', {
      weaponId: 'wpn_fs_longsword',
      routeIds: ['rt_fs_chain', 'rt_fs_whirl'],
      traces: [
        { tracePath: path.join(dir, 'chain_hit.cftrace.jsonl'), scenarioPath: path.join(dir, 'chain_hit.cfscenario.json') },
        { tracePath: path.join(dir, 'whirl_route_hit.cftrace.jsonl'), routeId: 'rt_fs_whirl' },
      ],
    });
    // forced runs verify the timing only: without a geometry run the hits were never seen landing in the engine
    expect(g.criteria.engine.units.map((u: { status: string; timing: string; placement: string }) => [u.status, u.timing, u.placement])).toEqual([
      ['timing_only', 'verified', 'not_run'],
      ['timing_only', 'verified', 'not_run'],
    ]);
    expect(g.criteria.engine.pass).toBe(false);
    expect(g.criteria.engine.requirePlacement).toBe(true);
    // the studio's own geometry (G1-G13: carried root, the victim moving every tick): both routes land at 1.6 m
    expect(g.criteria.engine.units.map((u: { studioPlacement?: string }) => u.studioPlacement)).toEqual(['lands', 'lands']);
    const t = await run(s, 'pipeline_gate', {
      weaponId: 'wpn_fs_longsword',
      routeIds: ['rt_fs_chain', 'rt_fs_whirl'],
      requirePlacement: false,
      traces: [
        { tracePath: path.join(dir, 'chain_hit.cftrace.jsonl'), scenarioPath: path.join(dir, 'chain_hit.cfscenario.json') },
        { tracePath: path.join(dir, 'whirl_route_hit.cftrace.jsonl'), routeId: 'rt_fs_whirl' },
      ],
    });
    expect(t.criteria.engine.units.map((u: { status: string }) => u.status)).toEqual(['verified', 'verified']);
    expect(t.criteria.engine.pass).toBe(true);
    expect(t.criteria.engine.standIn).toBe(false);
    expect((await runError(s, 'pipeline_gate', { traces: [{ tracePath: path.join(dir, 'chain_hit.cftrace.jsonl'), routeId: 'nope' }] })).code).toBe('not_found');
  });

  it('the UE 5.7 geometry goldens of the four showcase routes verify timing AND placement (G1-G13 on both sides)', async () => {
    const dir = path.resolve(__dirname, '../../unreal/Fixtures/feel_showcase');
    const s = sessionFor('feel_showcase');
    const routeIds = ['rt_fs_chain', 'rt_fs_whirl', 'rt_fs_launch', 'rt_fs_step'];
    const traces = ['chain', 'whirl', 'launch', 'step'].map((n) => ({ tracePath: path.join(dir, `${n}_geometry.cftrace.jsonl`), scenarioPath: path.join(dir, `${n}_geometry.cfscenario.json`) }));
    const g = await run(s, 'pipeline_gate', { weaponId: 'wpn_fs_longsword', routeIds, traces });
    expect(g.criteria.engine.units.map((u: { id: string; status: string; timing: string; placement: string }) => [u.id, u.status, u.timing, u.placement])).toEqual(
      ['rt_fs_chain', 'rt_fs_launch', 'rt_fs_whirl', 'rt_fs_step'].map((id) => [id, 'verified', 'verified', 'verified']), // the weapon's route order
    );
    expect(g.criteria.engine.pass).toBe(true);
    expect(g.criteria.engine.requirePlacement).toBe(true);
    expect(g.criteria.engine.notJudged.length).toBeGreaterThan(3);
  });

  it('reports unknown routes, unreadable and malformed traces', async () => {
    const s = sessionFor('blank_project');
    const { weaponId } = await buildBrief(s, GS);
    expect((await runError(s, 'pipeline_gate', { weaponId, routeIds: ['nope'] })).code).toBe('not_found');
    expect((await runError(s, 'pipeline_gate', { weaponId, traces: [{ tracePath: path.join(TMP, 'missing.cftrace.jsonl') }] })).code).toBe('io_error');
    const bad = path.join(TMP, 'bad.cftrace.jsonl');
    writeFileSync(bad, '{"type":"nope"}\n');
    const g = await run(s, 'pipeline_gate', { weaponId, traces: [{ tracePath: bad }] });
    expect(g.traceErrors[0]).toMatch(/not a combatforge\.trace\.v1 file/);
    expect(g.criteria.engine.pass).toBe(false);
  });
});

describe('pipeline_apply_plan', () => {
  it('needs a route with attacks', async () => {
    const s = sessionFor('blank_project');
    const w = await run(s, 'weapon_edit', { action: 'create', fields: { name: 'X', category: 'greatsword' }, emptyMoves: true });
    expect((await runError(s, 'pipeline_apply_plan', { weaponId: w.weaponId })).code).toBe('invalid_argument');
    expect((await runError(s, 'pipeline_apply_plan', { weaponId: w.weaponId, routeId: 'nope' })).code).toBe('not_found');
  });

  it('writes the plan at the new tuning as one undo step and leaves hitstun / windows to the gate', async () => {
    const s = sessionFor('blank_project');
    const { weaponId, ids } = await buildBrief(s, GS);
    await converge(s, weaponId, { hits: 3, ending: 'knockdown' });
    const before = structuredClone(s.project);
    await run(s, 'baseline_assign', { weaponId, adjustments: ['heavier'] });
    const rev = s.revision;
    const r = await run(s, 'pipeline_apply_plan', { weaponId });
    expect(r.revision).toBe(rev + 1);
    expect(r.intensity).toBe(1.25);
    expect(r.ending).toBe('knockdown');
    expect(r.moves.map((m: { moveId: string }) => m.moveId)).toEqual(ids);
    expect(r.moves.some((m: { changed: object }) => Object.keys(m.changed).length > 0)).toBe(true);
    const moveOf = (p: typeof before, id: string) => p.weapons.find((w) => w.id === weaponId)!.moves.find((m) => m.id === id)!;
    for (const id of ids) {
      expect(moveOf(s.project, id).hitReaction!.hitstunFrames).toBe(moveOf(before, id).hitReaction!.hitstunFrames);
      expect(moveOf(s.project, id).windows).toEqual(moveOf(before, id).windows); // weight only: no retime
    }
    await run(s, 'project_history', { action: 'undo' });
    for (const id of ids) expect(moveOf(s.project, id).hitstop).toEqual(moveOf(before, id).hitstop);
  });
});

describe('server instructions', () => {
  it('tell every client about the gate loop and when to stop', () => {
    expect(SERVER_INSTRUCTIONS).toMatch(/pipeline_gate/);
    expect(SERVER_INSTRUCTIONS).toMatch(/nextStage/);
    expect(SERVER_INSTRUCTIONS).toMatch(/readyForPerson/);
    expect(SERVER_INSTRUCTIONS).toMatch(/pipeline_apply_plan/);
  });

  it('name only tools that exist (motion_*, ue_*, trace_*, pipeline_*, baseline_*)', () => {
    const named = new Set(SERVER_INSTRUCTIONS.match(/\b(?:motion|ue|trace|pipeline|baseline)_[a-z_]*[a-z]\b/g) ?? []);
    expect(named.size).toBeGreaterThan(8);
    for (const n of named) expect(() => toolDef(n), n).not.toThrow();
  });
});
