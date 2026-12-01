/** validate_* parity: the Export tab validator and the Lab checklist give the same findings through the tools. */
import { describe, expect, it } from 'vitest';
import { countBySeverity, validateProject } from '../../features/exporters/validator';
import { runChecklist } from '../../features/lab/checklist';
import { run, sessionFor } from '../testUtil';

describe.each(['soulslike_sample', 'feel_showcase'] as const)('validate parity on %s', (preset) => {
  it('validate_project === validateProject', async () => {
    const s = sessionFor(preset);
    const issues = validateProject(s.project, { humanReactionFrames: 13 });
    const r = await run(s, 'validate_project', { limit: 500 });
    expect(r.total).toBe(issues.length);
    expect(r.counts).toEqual(countBySeverity(issues));
    const key = (i: { code: string; moveId?: string; targetId?: string }) => `${i.code}|${i.moveId ?? ''}|${i.targetId ?? ''}`;
    expect(r.issues.map(key).sort()).toEqual(issues.map(key).sort());
  });

  it('validate_checklist === runChecklist for every move', async () => {
    const s = sessionFor(preset);
    const r = await run(s, 'validate_checklist', { humanReactionFrames: 13 });
    let total = 0;
    for (const w of s.project.weapons)
      for (const m of w.moves) {
        const f = runChecklist({ move: m, weaponMoves: w.moves, weaponId: w.id, humanReactionFrames: 13 });
        total += f.length;
        const row = r.moves.find((x: { moveId: string }) => x.moveId === m.id);
        if (!f.length) expect(r.clean).toContain(m.id);
        else expect(row.findings.map((x: { rule: string }) => x.rule)).toEqual(f.map((x) => x.rule));
      }
    expect(r.counts.error + r.counts.warning + r.counts.info).toBe(total);
  });
});

describe('validate filters', () => {
  it('a broken edit shows up, filtered by move and severity', async () => {
    const s = sessionFor('feel_showcase');
    const m = s.project.weapons[0].moves[0];
    // light attack with a long freeze and an impact cue on a frame trigger
    await run(s, 'move_update', { moveId: m.id, patch: { hitReaction: { hitstunFrames: 1 } } });
    const r = await run(s, 'validate_project', { moveId: m.id });
    expect(r.matched).toBe(r.issues.length);
    for (const i of r.issues) expect(i.moveId).toBe(m.id);
    const errOnly = await run(s, 'validate_project', { minSeverity: 'error' });
    for (const i of errOnly.issues) expect(i.severity).toBe('error');
    const c = await run(s, 'validate_checklist', { moveId: m.id });
    expect(c.checked).toBe(1);
    const minus = c.moves[0]?.findings.find((f: { rule: string }) => f.rule === 'minus_on_hit');
    expect(minus).toBeDefined();
  });
});
