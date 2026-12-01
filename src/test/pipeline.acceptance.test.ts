// @vitest-environment node
/**
 * Acceptance run of the AI hit-feel pipeline (docs/AI_PIPELINE.md, docs/intent/ai-agent-pipeline.md criteria 1–3).
 *
 * A scripted agent — no LLM, only tool handlers called through the real registry on a real session — starts from an
 * empty project with a short brief, asks the baseline for a plan, authors the moves with links and a route using the
 * ordinary edit tools, then loops: pipeline_gate → apply every action of the gate's first stage (each action carries a
 * ready call of move_update / move_retime / move_link / move_recipe) → pipeline_gate, until criteria 1 and 2 pass. The
 * loop is bounded; when it does not converge the test fails with the remaining violations. An action without an
 * automatic call (apply null) also fails the run: the agent would have to stop and think, which is exactly what this
 * test exists to rule out for these briefs.
 *
 * Criterion 3 is exercised with the studio's own predicted trace standing in for the engine (trace_scenario_from_route
 * + trace_predict with the gate's exportId): a forced run verifies the timing only (timing_only); a geometry run is
 * needed for the placement, and before it the gate's reach fixes (the studio's geometry says the authored hitboxes stop
 * short of the dummy) are applied like any other action. Negative cases: a perturbed trace, a stale trace, a stand-in
 * that is not allowed. The engine itself is worker C's: nothing here claims the Unreal plugin matches.
 */
import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { run, sessionFor } from '../mcp/testUtil';
import type { McpStudioSession } from '../mcp/session';
import { resolveHitstop } from '../lib/hitFeel';
import { authorFromPlan, newWeapon } from '../lib/pipeline/testFixtures';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const MAX_ROUNDS = 12;
/** Set PIPELINE_REPORT=<file> to append every loop's round log there (the numbers of the worker report). */
const REPORT = process.env.PIPELINE_REPORT;
/** Perturbed copies per brief (PIPELINE_SEEDS=<n> for a longer hunt). */
const SEEDS = Number(process.env.PIPELINE_SEEDS) || 25;
const TMP = mkdtempSync(path.join(os.tmpdir(), 'cf-pipeline-'));

interface LoopResult {
  /** Edit rounds applied (gate calls − 1). */
  rounds: number;
  gate: Json;
  log: string[];
}

/** The scripted agent's loop (see the file header). */
async function agentLoop(s: McpStudioSession, weaponId: string, brief?: Json): Promise<LoopResult> {
  const log: string[] = [];
  for (let round = 0; round <= MAX_ROUNDS; round++) {
    const g = await run(s, 'pipeline_gate', { weaponId, ...(brief ? { brief } : {}) });
    const { baseline, rules } = g.criteria;
    log.push(`round ${round}: baseline ${baseline.pass ? 'pass' : `${baseline.failingMetrics}+${baseline.missingMetrics}`} rules ${rules.pass ? 'pass' : rules.validator.violations + rules.checklist.violations} → ${g.nextStage}: ${g.nextActions.map((a: Json) => `${a.moveId ?? a.routeId ?? ''} ${a.field} ${a.change}`).join(' | ')}`);
    if (baseline.pass && rules.pass) {
      if (REPORT) {
        const moves = s.project.weapons.find((w) => w.id === weaponId)?.moves ?? [];
        const final = moves.map((m) => ({
          name: m.name,
          total: m.totalFrames,
          hitstop: m.hitstop && [m.hitstop.attackerFrames, m.hitstop.victimFrames],
          reaction: m.hitReaction && [m.hitReaction.type, m.hitReaction.hitstunFrames, m.hitReaction.blockstunFrames],
        }));
        appendFileSync(REPORT, `\n## ${moves[0]?.name ?? weaponId} (${round} rounds)\n${log.join('\n')}\nfinal: ${JSON.stringify(final)}\n`);
      }
      return { rounds: round, gate: g, log };
    }
    if (g.nextStage === 'engine' || !g.nextActions.length)
      throw new Error(`gate stuck after ${round} rounds:\n${[...baseline.issues, ...rules.issues, ...(g.stuck ?? [])].join('\n')}\n${log.join('\n')}`);
    const manual = g.nextActions.filter((a: Json) => !a.apply);
    if (manual.length) throw new Error(`round ${round}: actions without an automatic fix:\n${manual.map((a: Json) => `${a.because.join('; ')} → ${a.hint}`).join('\n')}\n${log.join('\n')}`);
    for (const a of g.nextActions) await run(s, a.apply.tool, a.apply.args);
  }
  const g = await run(s, 'pipeline_gate', { weaponId, ...(brief ? { brief } : {}) });
  throw new Error(`no convergence in ${MAX_ROUNDS} rounds. Remaining:\n${[...g.criteria.baseline.issues, ...g.criteria.rules.issues].join('\n')}\n${log.join('\n')}`);
}

/** Criterion 3 with the studio's own predicted trace standing in for the engine. */
async function standInTrace(s: McpStudioSession, routeId: string, exportId: string, tag: string, contacts: 'forced' | 'geometry' = 'geometry'): Promise<{ tracePath: string; scenarioPath: string }> {
  const scenarioPath = path.join(TMP, `${tag}.cfscenario.json`);
  const tracePath = path.join(TMP, `${tag}.cftrace.jsonl`);
  const sc = await run(s, 'trace_scenario_from_route', { routeId, victim: 'hit', contacts, exportId, outPath: scenarioPath });
  expect(sc.ok).toBe(true);
  await run(s, 'trace_predict', { scenarioPath, outPath: tracePath, exportId });
  return { tracePath, scenarioPath };
}

const stopOf = (m: Json) => Math.max(resolveHitstop(m).attackerFrames, resolveHitstop(m).victimFrames);

describe('pipeline acceptance: brief → plan → author → gate loop', () => {
  // ------------------------------------------------------------------------- 1. the intent's own brief
  it('greatsword, heavy, 3 hits, last one knocks down: criteria 1 and 2 converge, criterion 3 with a stand-in trace', async () => {
    const s = sessionFor('blank_project');
    const weaponId = await newWeapon(s, 'Greatsword', 'greatsword');
    const plan = await run(s, 'baseline_plan', { weaponId, hits: 3, ending: 'knockdown' });
    expect(plan.profileId).toBe('default_heavy');
    expect(plan.hits.map((h: Json) => h.role)).toEqual(['opener', 'followup', 'finisher']);
    const ids = await authorFromPlan(s, weaponId, plan, ['Greatsword Slash 1', 'Greatsword Slash 2', 'Greatsword Finisher']);
    const brief = { hits: 3, ending: 'knockdown' };

    const before = await run(s, 'pipeline_gate', { weaponId, brief });
    expect(before.done).toBe(false);

    const r = await agentLoop(s, weaponId, brief);
    expect(r.rounds).toBeLessThanOrEqual(MAX_ROUNDS);
    const g = r.gate;
    expect(g.criteria.baseline.moves).toEqual({ pass: 3, fail: 0, incomplete: 0, na: 0 });
    expect(g.criteria.baseline.routes.pass).toBe(1);
    expect(g.criteria.rules.validator.violations + g.criteria.rules.checklist.violations).toBe(0);
    expect(g.criteria.rules.rulesNotRun.map((x: Json) => x.rule)).toEqual(['slow_response']);
    // criteria 1 and 2 pass, but without engine evidence the gate is not done
    expect(g.done).toBe(false);
    expect(g.criteria.engine.status).toBe('not_verified');
    expect(g.criteria.engine.units[0].status).toBe('not_run');
    expect(g.nextStage).toBe('engine');
    // the studio's geometry: the plan's hitboxes stop short of the dummy at 1.6 m, so the engine stage starts with the
    // reach fixes (ready move_update calls); a geometry run could not show the hits landing before that
    expect(g.criteria.engine.units[0].studioPlacement).toBe('misses');
    const reach = g.nextActions.filter((a: Json) => a.stage === 'engine' && a.apply);
    expect(reach.length).toBeGreaterThan(0);
    expect(reach.every((a: Json) => a.apply.tool === 'move_update' && /reach \+/.test(a.change))).toBe(true);
    // apply, gate again (a step the chain does not reach yet gets its fix once the earlier hits land)
    let fixed = g;
    for (let round = 0; round < 4; round++) {
      const acts = fixed.nextActions.filter((x: Json) => x.stage === 'engine' && x.apply);
      if (!acts.length) break;
      for (const x of acts) await run(s, x.apply.tool, x.apply.args);
      fixed = await run(s, 'pipeline_gate', { weaponId, brief });
    }
    expect(fixed.criteria.baseline.pass && fixed.criteria.rules.pass).toBe(true);
    expect(fixed.criteria.engine.units[0].studioPlacement).toBe('lands');
    expect(fixed.nextActions.find((a: Json) => a.stage === 'engine').hint).toMatch(/contacts: "geometry"/);
    // every link of the string is a TRUE COMBO, the ender knocks down
    const route = await run(s, 'analyze_route', { weaponId, moveIds: ids });
    expect(route.totals.trueCombos).toBe(2);
    const finisher = s.project.weapons.find((w) => w.id === weaponId)!.moves.find((m) => m.id === ids[2])!;
    expect(finisher.hitReaction?.type).toBe('knockdown');

    // ---- criterion 3: stand-in trace on the current exportId
    const routeId = g.scope.routeIds[0];
    const exportId = fixed.criteria.engine.expectedExportId;
    expect(exportId).toMatch(/\S+/);
    // timing alone (a forced run) is not done
    const forced = await standInTrace(s, routeId, exportId, 'gs-forced', 'forced');
    const timing = await run(s, 'pipeline_gate', { weaponId, brief, traces: [forced], allowStandIn: true });
    expect(timing.done).toBe(false);
    expect(timing.criteria.engine.units[0]).toMatchObject({ status: 'timing_only', timing: 'verified', placement: 'not_run' });

    const { tracePath, scenarioPath } = await standInTrace(s, routeId, exportId, 'gs');
    const notAllowed = await run(s, 'pipeline_gate', { weaponId, brief, traces: [{ tracePath, scenarioPath }] });
    expect(notAllowed.done).toBe(false);
    expect(notAllowed.criteria.engine.units[0].status).toBe('stand_in');

    const ok = await run(s, 'pipeline_gate', { weaponId, brief, traces: [{ tracePath, scenarioPath }], allowStandIn: true });
    expect(ok.criteria.engine.units[0]).toMatchObject({ timing: 'verified', placement: 'verified' });
    expect(ok.criteria.engine.pass).toBe(true);
    expect(ok.criteria.engine.units[0].status).toBe('verified');
    expect(ok.done).toBe(true);
    expect(ok.readyForPerson).toBe(false); // a stand-in is not an engine recording
    expect(ok.nextActions).toEqual([]);

    // ---- negative: a perturbed trace (victim free one tick later than the rules say)
    const lines = readFileSync(tracePath, 'utf8').split('\n');
    const i = lines.findIndex((l) => l.includes('"victim_actionable"'));
    expect(i).toBeGreaterThan(0);
    const ev = JSON.parse(lines[i]);
    ev.tick += 1;
    lines[i] = JSON.stringify(ev);
    const perturbed = path.join(TMP, 'gs-perturbed.cftrace.jsonl');
    writeFileSync(perturbed, lines.join('\n'));
    const bad = await run(s, 'pipeline_gate', { weaponId, brief, traces: [{ tracePath: perturbed, scenarioPath }], allowStandIn: true });
    expect(bad.done).toBe(false);
    expect(bad.criteria.engine.units[0].status).toBe('mismatch');
    expect(bad.criteria.engine.units[0].failedChecks).toBeGreaterThan(0);
    expect(bad.nextActions.find((a: Json) => a.stage === 'engine').hint).toMatch(/not a tuning problem/);

    // ---- negative: stale data (one number changed after the trace was recorded)
    await run(s, 'move_update', { moveId: ids[0], patch: { baseDamage: 41 } });
    const stale = await run(s, 'pipeline_gate', { weaponId, brief, traces: [{ tracePath, scenarioPath }], allowStandIn: true });
    expect(stale.criteria.engine.expectedExportId).not.toBe(exportId);
    expect(stale.criteria.engine.units[0].status).toBe('stale');
    expect(stale.done).toBe(false);
    expect(stale.criteria.baseline.pass).toBe(true);
  });

  // ------------------------------------------------------------------------- 2. light, many hits, fast
  it('twin daggers, light, 5 hits, fast: converges', async () => {
    const s = sessionFor('blank_project');
    const weaponId = await newWeapon(s, 'Twin Daggers', 'twin_daggers');
    await run(s, 'baseline_assign', { weaponId, adjustments: ['snappier'] });
    const plan = await run(s, 'baseline_plan', { weaponId, hits: 5, ending: 'stagger' });
    expect(plan.profileId).toBe('default_light');
    expect(plan.tempo).toBeGreaterThan(1);
    await authorFromPlan(s, weaponId, plan, ['Dagger Jab 1', 'Dagger Jab 2', 'Dagger Jab 3', 'Dagger Jab 4', 'Dagger Finisher']);
    const r = await agentLoop(s, weaponId, { hits: 5, ending: 'stagger' });
    expect(r.rounds).toBeLessThanOrEqual(MAX_ROUNDS);
    expect(r.gate.criteria.baseline.moves.pass).toBe(5);
    // light-string hitstop stays ≤ 12 f
    for (const m of s.project.weapons.find((w) => w.id === weaponId)!.moves.slice(0, 4)) expect(stopOf(m)).toBeLessThanOrEqual(12);
  });

  // ------------------------------------------------------------------------- 3. two hits into a launcher
  it('katana, medium, 2 hits, the last one launches: converges', async () => {
    const s = sessionFor('blank_project');
    const weaponId = await newWeapon(s, 'Katana', 'katana');
    const plan = await run(s, 'baseline_plan', { weaponId, hits: 2, ending: 'launch' });
    expect(plan.hits.map((h: Json) => h.role)).toEqual(['opener', 'launcher']);
    const ids = await authorFromPlan(s, weaponId, plan, ['Katana Cut', 'Katana Rising Slash']);
    const r = await agentLoop(s, weaponId, { hits: 2, ending: 'launch' });
    expect(r.rounds).toBeLessThanOrEqual(MAX_ROUNDS);
    const launcher = s.project.weapons.find((w) => w.id === weaponId)!.moves.find((m) => m.id === ids[1])!;
    expect(launcher.hitReaction?.type).toBe('launch');
  });

  // ------------------------------------------------------------------------- 4. a rough draft: no recipe, template frames
  it('a rough draft (template moves, no hit feel) is driven to the baseline by the gate alone', async () => {
    const s = sessionFor('blank_project');
    const weaponId = await newWeapon(s, 'Greatsword', 'greatsword');
    const ids: string[] = [];
    for (const name of ['Greatsword Slash 1', 'Greatsword Slash 2', 'Greatsword Finisher']) ids.push((await run(s, 'move_create', { weaponId, move: { name } })).moveId);
    for (let i = 0; i + 1 < ids.length; i++) await run(s, 'move_link', { action: 'add', sourceMoveId: ids[i], targetMoveId: ids[i + 1], input: 'light', condition: 'on_hit' });
    await run(s, 'route_edit', { action: 'create', weaponId, name: 'Main string', moveIds: ids });
    const first = await run(s, 'pipeline_gate', { weaponId, brief: { hits: 3, ending: 'knockdown' } });
    expect(first.nextStage).toBe('structure');
    expect(first.nextActions.every((a: Json) => a.apply?.tool === 'move_recipe')).toBe(true);
    const r = await agentLoop(s, weaponId, { hits: 3, ending: 'knockdown' });
    expect(r.rounds).toBeLessThanOrEqual(MAX_ROUNDS);
    expect(r.gate.criteria.baseline.moves.pass).toBe(3);
  });

  // ------------------------------------------------------------------------- 5. "make it heavier" on a passing result
  it('"heavier" follow-up: baseline_assign + pipeline_apply_plan + loop gives a heavier result that passes', async () => {
    const s = sessionFor('blank_project');
    const weaponId = await newWeapon(s, 'Greatsword', 'greatsword');
    const plan = await run(s, 'baseline_plan', { weaponId, hits: 3, ending: 'knockdown' });
    const ids = await authorFromPlan(s, weaponId, plan, ['Greatsword Slash 1', 'Greatsword Slash 2', 'Greatsword Finisher']);
    const brief = { hits: 3, ending: 'knockdown' };
    await agentLoop(s, weaponId, brief);
    const movesOf = () => ids.map((id) => s.project.weapons.find((w) => w.id === weaponId)!.moves.find((m) => m.id === id)!);
    const before = movesOf().map((m) => ({ stop: stopOf(m), shake: m.hitstop!.shakeAmplitude, kb: m.hitReaction!.knockbackMeters, startup: m.windows.find((w) => w.type === 'active')!.startFrame }));

    // the person says "더 묵직하게": the word is an adjustment of the weapon's tuning
    const assigned = await run(s, 'baseline_assign', { weaponId, adjustments: ['묵직하게'] });
    expect(assigned.adjustments).toEqual(['heavier']);
    expect(assigned.intensity).toBe(1.25);
    expect(assigned.tempo).toBe(0.9);
    // the old result mostly still sits inside the shifted ranges: the gate alone would only nudge the few numbers that
    // fell out (the opener's hitstop by 1 f), which a person would not feel as "heavier"
    const unchanged = await run(s, 'pipeline_gate', { weaponId, brief });
    expect(unchanged.criteria.baseline.failingMetrics).toBeLessThanOrEqual(2);
    const applied = await run(s, 'pipeline_apply_plan', { weaponId, parts: ['weight', 'timing'] });
    expect(applied.intensity).toBe(1.25);
    const r = await agentLoop(s, weaponId, brief);
    expect(r.rounds).toBeLessThanOrEqual(MAX_ROUNDS);
    const after = movesOf().map((m) => ({ stop: stopOf(m), shake: m.hitstop!.shakeAmplitude, kb: m.hitReaction!.knockbackMeters, startup: m.windows.find((w) => w.type === 'active')!.startFrame }));
    const sum = (xs: { [k: string]: number }[], k: string) => xs.reduce((t, x) => t + x[k], 0);
    expect(sum(after, 'stop')).toBeGreaterThan(sum(before, 'stop'));
    expect(sum(after, 'shake')).toBeGreaterThan(sum(before, 'shake'));
    expect(sum(after, 'kb')).toBeGreaterThan(sum(before, 'kb'));
    expect(sum(after, 'startup')).toBeGreaterThanOrEqual(sum(before, 'startup')); // heavier = a little slower, never snappier
    for (let i = 0; i < 3; i++) expect(after[i].stop).toBeGreaterThanOrEqual(before[i].stop);
  });
});

/** Deterministic PRNG (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('pipeline convergence under perturbation', () => {
  /**
   * From a passing result, random edits of the numbers the hints touch (phase lengths, hitstop, hitstun, blockstun,
   * knockback, shake): whatever the edit broke, the loop must bring every case back within the bound. A seed that
   * does not converge means two hints pull against each other.
   */
  const BRIEFS = [
    { label: 'greatsword', category: 'greatsword', hits: 3, ending: 'knockdown', names: ['Greatsword Slash 1', 'Greatsword Slash 2', 'Greatsword Finisher'], adjustments: [] as string[] },
    { label: 'daggers', category: 'twin_daggers', hits: 5, ending: 'stagger', names: ['Dagger Jab 1', 'Dagger Jab 2', 'Dagger Jab 3', 'Dagger Jab 4', 'Dagger Finisher'], adjustments: ['snappier'] },
    { label: 'katana', category: 'katana', hits: 2, ending: 'launch', names: ['Katana Cut', 'Katana Rising Slash'], adjustments: [] as string[] },
  ];
  for (const b of BRIEFS)
    it(`${b.label}: ${SEEDS} perturbed copies of a passing result all converge`, async () => {
      const s0 = sessionFor('blank_project');
      const weaponId = await newWeapon(s0, b.label, b.category);
      if (b.adjustments.length) await run(s0, 'baseline_assign', { weaponId, adjustments: b.adjustments });
      const plan = await run(s0, 'baseline_plan', { weaponId, hits: b.hits, ending: b.ending });
      const ids = await authorFromPlan(s0, weaponId, plan, b.names);
      const brief = { hits: b.hits, ending: b.ending };
      await agentLoop(s0, weaponId, brief);
      const rounds: number[] = [];
      for (let seed = 1; seed <= SEEDS; seed++) {
        const s = sessionFor(structuredClone(s0.project));
        const r = rng(seed * 7919);
        const pick = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
        for (const id of ids) {
          const m = s.project.weapons.find((w) => w.id === weaponId)!.moves.find((x) => x.id === id)!;
          if (r() < 0.5) await run(s, 'move_retime', { moveId: id, op: 'resize_phase', phase: 'startup', delta: pick(-4, 6) || 1 });
          if (r() < 0.5) await run(s, 'move_retime', { moveId: id, op: 'resize_phase', phase: 'recovery', delta: pick(-10, 12) || 1 });
          await run(s, 'move_update', {
            moveId: id,
            patch: {
              hitstop: {
                attackerFrames: Math.max(0, m.hitstop!.attackerFrames + pick(-4, 5)),
                victimFrames: Math.max(0, m.hitstop!.victimFrames + pick(-4, 6)),
                shakeAmplitude: Math.round(m.hitstop!.shakeAmplitude * (0.4 + r() * 1.4) * 1000) / 1000,
              },
              hitReaction: {
                hitstunFrames: Math.max(0, m.hitReaction!.hitstunFrames + pick(-15, 15)),
                blockstunFrames: Math.max(0, m.hitReaction!.blockstunFrames + pick(-6, 8)),
                knockbackMeters: Math.round(m.hitReaction!.knockbackMeters * (0.4 + r() * 1.4) * 1000) / 1000,
              },
            },
          });
        }
        try {
          rounds.push((await agentLoop(s, weaponId, brief)).rounds);
        } catch (e) {
          throw new Error(`${b.label} seed ${seed}: ${(e as Error).message}`);
        }
      }
      if (REPORT) appendFileSync(REPORT, `\n## perturbation ${b.label}: rounds per seed ${rounds.join(' ')} (max ${Math.max(...rounds)})\n`);
      expect(Math.max(...rounds)).toBeLessThanOrEqual(MAX_ROUNDS);
    }, 120_000);
});

describe('pipeline gate: "done" is not reachable by deleting things', () => {
  it('an empty weapon is not done (blocker), and a stripped move fails until the loop restores it', async () => {
    const s = sessionFor('blank_project');
    const weaponId = await newWeapon(s, 'Greatsword', 'greatsword');
    const empty = await run(s, 'pipeline_gate', { weaponId });
    expect(empty.done).toBe(false);
    expect(empty.criteria.baseline.pass).toBe(false);
    expect(empty.criteria.baseline.blockers.length).toBeGreaterThan(0);

    const plan = await run(s, 'baseline_plan', { weaponId, hits: 3, ending: 'knockdown' });
    const ids = await authorFromPlan(s, weaponId, plan, ['Greatsword Slash 1', 'Greatsword Slash 2', 'Greatsword Finisher']);
    const brief = { hits: 3, ending: 'knockdown' };
    await agentLoop(s, weaponId, brief);

    // strip every cue of the finisher: no cue → no cue problems in the checklist's sense, but the role requires them
    const fin = s.project.weapons.find((w) => w.id === weaponId)!.moves.find((m) => m.id === ids[2])!;
    await run(s, 'move_update', { moveId: fin.id, patch: { feedbackCues: [] } });
    const stripped = await run(s, 'pipeline_gate', { weaponId, brief });
    expect(stripped.criteria.baseline.pass).toBe(false);
    expect(stripped.criteria.baseline.issues.join('\n')).toMatch(/cueSwing|cueImpact/);
    await agentLoop(s, weaponId, brief);

    // remove the hit reaction: incomplete is not a pass
    await run(s, 'move_update', { moveId: ids[1], patch: { hitReaction: null } });
    const noRx = await run(s, 'pipeline_gate', { weaponId, brief });
    expect(noRx.criteria.baseline.pass).toBe(false);
    expect(noRx.criteria.baseline.moves.incomplete).toBe(1);

    // drop the finisher from the route: the brief (3 hits, knockdown) no longer holds
    const routeId = noRx.scope.routeIds[0];
    await run(s, 'route_edit', { action: 'update', weaponId, routeId, moveIds: ids.slice(0, 2) });
    const short = await run(s, 'pipeline_gate', { weaponId, brief, routeIds: [routeId] });
    expect(short.criteria.baseline.brief.ok).toBe(false);
    expect(short.done).toBe(false);
  });
});
