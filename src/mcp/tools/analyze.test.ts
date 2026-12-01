/**
 * Parity: the analyze_* numbers are the numbers the web UI shows (inspector badges = computeFeelSummary /
 * computeMoveSummary with the Lab defaults, combo editor badge = linkBadge / classifyLink, route panel =
 * computeRouteStats + computeRouteFeel), on the soulslike_sample (pre-v3) and feel_showcase (v3) presets.
 */
import { describe, expect, it } from 'vitest';
import type { FeelOptions } from '../../types/combat';
import { computeRouteStats } from '../../lib/combatMath';
import { classifyLink } from '../../lib/frameAdvantage';
import { computeRealTime, predictContacts } from '../../lib/feelTimeline';
import { resolveFeelOptions } from '../../lib/hitFeel';
import { computeFeelSummary, computeMoveSummary } from '../../features/inspector/inspectorLogic';
import { computeRouteFeel, linkBadge } from '../../features/combos/graphLogic';
import { run, runError, sessionFor } from '../testUtil';

const PRESETS = ['soulslike_sample', 'feel_showcase'] as const;

describe.each(PRESETS)('analyze parity on %s', (preset) => {
  it('analyze_move === inspector badges for every move', async () => {
    const s = sessionFor(preset);
    const p = s.project;
    const feel = resolveFeelOptions(p);
    const enemy = p.enemies.find((e) => e.id === p.activeEnemyId) ?? p.enemies[0];
    for (const w of p.weapons)
      for (const m of w.moves) {
        const r = await run(s, 'analyze_move', { moveId: m.id });
        // SummaryBadges: computeFeelSummary(move, { feel, humanReactionFrames: 13, fps: 30, sweep: true })
        const f = computeFeelSummary(m, { feel, humanReactionFrames: 13, fps: 30, sweep: true });
        const sum = computeMoveSummary(m, { enemy, player: p.player });
        expect(r.advantage.onHit).toBe(f.onHit);
        expect(r.advantage.onBlock).toBe(f.onBlock);
        expect(r.advantage.onHitCancel).toBe(f.onHitCancel);
        expect(r.hitConfirm.verdict).toBe(f.hitConfirm.verdict);
        expect(r.hitConfirm.windowTicks).toBe(f.hitConfirm.windowTicks);
        expect(r.tickRate.risk).toBe(f.tickRisk.risk);
        expect(r.realTime.realTicks).toBe(f.realTicks);
        expect(r.realTime.realTicks).toBe(computeRealTime(m, predictContacts(m), { feel }).realTicks);
        expect(r.phases.firstContactFrame).toBe(f.startupFrames);
        expect(r.damage.hits).toBe(sum.hits);
        expect(r.damage.damage).toBeCloseTo(sum.damage, 2);
        expect(r.damage.poise).toBeCloseTo(sum.poise, 2);
        expect(r.phases.attackCancelFrame).toBe(sum.attackCancelFrame);
        // project_summary rows carry the same numbers
        expect(r.contactBasis).toBe('predicted');
      }
  });

  it('project_summary digests === analyze_move', async () => {
    const s = sessionFor(preset);
    const sum = await run(s, 'project_summary', {});
    for (const row of sum.weapons[0].moves) {
      const r = await run(s, 'analyze_move', { moveId: row.id });
      expect(row.onHit).toBe(r.advantage.onHit);
      expect(row.realTicks).toBe(r.realTime.realTicks);
      expect(row.damage).toBe(r.damage.damage);
    }
  });

  it('analyze_link === combo editor badge for every link', async () => {
    const s = sessionFor(preset);
    const p = s.project;
    const feel = resolveFeelOptions(p) as FeelOptions;
    let n = 0;
    for (const w of p.weapons)
      for (const m of w.moves)
        for (const l of m.nextCombos) {
          const target = w.moves.find((x) => x.id === l.targetMoveId);
          if (!target) continue;
          const r = await run(s, 'analyze_link', { sourceMoveId: m.id, linkId: l.id });
          const c = classifyLink(m, l, target, { feel });
          expect(r.kind).toBe(c.kind);
          expect(r.gapFrames).toBe(c.gapFrames);
          expect(r.label).toBe(linkBadge(m, l, target, feel).label);
          n++;
        }
    expect(n).toBeGreaterThan(0);
  });

  it('analyze_route === route panel for every route', async () => {
    const s = sessionFor(preset);
    const p = s.project;
    const enemy = p.enemies.find((e) => e.id === p.activeEnemyId) ?? p.enemies[0];
    for (const w of p.weapons)
      for (const route of w.comboRoutes) {
        const r = await run(s, 'analyze_route', { weaponId: w.id, routeId: route.id });
        const stats = computeRouteStats(w, route.moveIds, { enemy, player: p.player });
        const feel = computeRouteFeel(w, route.moveIds, resolveFeelOptions(p) as FeelOptions);
        expect(r.valid).toBe(stats.valid);
        expect(r.totals.frames).toBe(stats.totalFrames);
        expect(r.totals.damage).toBeCloseTo(stats.totalDamage, 2);
        expect(r.totals.realTicks).toBe(feel.totalRealTicks);
        expect(r.steps.map((x: { next: { kind: string } | null }) => x.next?.kind ?? null)).toEqual(feel.steps.map((x) => x.next?.kind ?? null));
      }
  });
});

describe('analyze errors', () => {
  it('unknown ids and missing link reference', async () => {
    const s = sessionFor('soulslike_sample');
    expect((await runError(s, 'analyze_move', { moveId: 'x' })).code).toBe('not_found');
    const m = s.project.weapons[0].moves[0];
    expect((await runError(s, 'analyze_link', { sourceMoveId: m.id })).code).toBe('invalid_argument');
    expect((await runError(s, 'analyze_link', { sourceMoveId: m.id, linkId: 'nope' })).code).toBe('not_found');
    expect((await runError(s, 'analyze_route', { routeId: 'nope' })).code).toBe('not_found');
  });

  it('ad-hoc route by moveIds and the default route', async () => {
    const s = sessionFor('soulslike_sample');
    const w = s.project.weapons[0];
    const r = await run(s, 'analyze_route', { moveIds: [w.moves[0].id, w.moves[1].id] });
    expect(r.moveIds).toEqual([w.moves[0].id, w.moves[1].id]);
    const d = await run(s, 'analyze_route', {});
    expect(d.routeId).toBe(w.comboRoutes[0]?.id ?? null);
  });
});
