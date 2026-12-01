import { describe, expect, it } from 'vitest';
import { buildFeelShowcaseProject, FS } from '../../data/presets/feelShowcase';
import { parseScenarioText, predictScenarioTrace, scenarioFromRoute, validateScenario } from './scenario';
import { example2, projectOf } from './testMoves';

const codes = (r: { problems: { code: string }[] }) => r.problems.map((p) => p.code);

describe('validateScenario', () => {
  const { source, target } = example2(16);
  const project = projectOf([source, target]);
  const ok = { format: 'combatforge.scenario.v1', name: 'x', victim: { mode: 'hit' }, contacts: 'forced', steps: [{ moveId: source.id }, { moveId: target.id, linkId: 'lk_1' }] };

  it('accepts a good scenario and keeps optional fields', () => {
    const r = validateScenario({ ...ok, exportId: 'e1', victim: { mode: 'block', distanceMeters: 2, lateralMeters: -0.5 } }, project);
    expect(r.ok).toBe(true);
    expect(r.scenario).toMatchObject({ exportId: 'e1', victim: { mode: 'block', distanceMeters: 2, lateralMeters: -0.5 } });
  });

  it('reports shape errors', () => {
    expect(codes(validateScenario([], project))).toEqual(['not_an_object']);
    expect(codes(validateScenario({ ...ok, format: 'x', victim: { mode: 'sleep' }, contacts: 'magic', steps: [] }, project))).toEqual(
      expect.arrayContaining(['wrong_format', 'bad_victim_mode', 'bad_contacts_mode', 'no_steps']),
    );
    expect(codes(validateScenario({ ...ok, victim: { mode: 'hit', distanceMeters: -1 } }, project))).toContain('bad_victim_field');
    expect(codes(parseScenarioText('{', project))).toEqual(['invalid_json']);
  });

  it('reports project errors per step', () => {
    expect(validateScenario({ ...ok, steps: [{ moveId: 'nope' }] }, project).problems[0]).toMatchObject({ code: 'unknown_move', step: 0 });
    expect(codes(validateScenario({ ...ok, steps: [{ moveId: source.id }, { moveId: target.id }] }, project))).toContain('missing_link');
    expect(codes(validateScenario({ ...ok, steps: [{ moveId: source.id }, { moveId: target.id, linkId: 'zz' }] }, project))).toContain('unknown_link');
    expect(codes(validateScenario({ ...ok, steps: [{ moveId: source.id }, { moveId: source.id, linkId: 'lk_1' }] }, project))).toContain('link_target_mismatch');
    const w = validateScenario({ ...ok, exportId: 'old', steps: [{ moveId: source.id, linkId: 'lk_1' }] }, project, { expectedExportId: 'new' });
    expect(w.ok).toBe(true);
    expect(codes(w)).toEqual(['stale_export', 'first_step_link']);
  });
});

describe('scenarioFromRoute', () => {
  const project = buildFeelShowcaseProject();

  it('builds a valid scenario from a route, joining moves with links that work under the victim mode', () => {
    const s = scenarioFromRoute(project, { routeId: 'rt_fs_chain', victim: 'hit', exportId: 'e9' });
    expect(s).toMatchObject({ format: 'combatforge.scenario.v1', contacts: 'forced', victim: { mode: 'hit' }, exportId: 'e9' });
    expect(s.steps.map((x) => x.moveId)).toEqual([FS.l1, FS.l2, FS.l3, FS.finisher]);
    expect(s.steps.slice(1).every((x) => typeof x.linkId === 'string')).toBe(true);
    const r = predictScenarioTrace(project, s);
    expect(r.ok).toBe(true);
    expect(r.executions.map((e) => e.endReason)).toEqual(['cancelled', 'cancelled', 'cancelled', 'finished']);
    expect(r.executions[1].startTick).toBeGreaterThan(0);
  });

  it('an on_hit chain against an absent dummy is a scenario error (link never allowed)', () => {
    const s = scenarioFromRoute(project, { routeId: 'rt_fs_chain', victim: 'absent' });
    expect(codes(validateScenario(s, project))).toContain('link_never_allowed');
  });

  it('throws readable errors for a missing route / move / link', () => {
    expect(() => scenarioFromRoute(project, { routeId: 'nope' })).toThrow(/no combo route/);
    expect(() => scenarioFromRoute(project, { moveIds: ['nope'] })).toThrow(/not in the project/);
    expect(() => scenarioFromRoute(project, { moveIds: [FS.finisher, FS.l1] })).toThrow(/has no link/);
  });
});
