#!/usr/bin/env node
/**
 * End-to-end run of the AI hit-feel pipeline (docs/AI_PIPELINE.md, docs/intent/ai-agent-pipeline.md), played by a
 * scripted agent over MCP exactly as an AI agent would: an SDK client over stdio against the built server
 * (dist-mcp/server.mjs, `npm run mcp:build` first). No internal function is called; every number comes from a tool.
 *
 *   1. brief: "greatsword, heavy, 3 hits, the last one knocks down"
 *   2. motion: a real .glb with three attack clips (written from src/lib/motion/testGlb.ts), read with motion_inspect,
 *      motion_analyze_clip and fitted with motion_apply_clip, so the frame data starts from the motion
 *   3. baseline_plan → author moves / links / route → loop pipeline_gate → apply nextActions until criteria 1 + 2 pass
 *   4. engine: first the gate's reach fixes (the studio's own geometry: does every hit land on the dummy 1.6 m ahead?),
 *      then Unreal: ue_install_plugin into a UE project, build it, a forced run (ue_run_scenario {routeId}: timing only,
 *      the gate must say timing_only), then a geometry run (trace_scenario_from_route contacts "geometry" →
 *      ue_run_scenario {scenarioPath}: the engine's own overlap tests) → pipeline_gate → timing + placement verified,
 *      done + readyForPerson
 *   4b. a deliberate miss: the finisher's blade pulled back 0.6 m. The studio predicts the miss, the engine reports it
 *      (no contact, comparison clean), the gate says "misses" with a ready reach fix; applying it lands the hit again
 *   5. feedback "더 묵직하게": baseline_assign + pipeline_apply_plan, loop again, reach fixes, re-export (ue_write_data),
 *      re-run the geometry scenario on the exported file; the old trace must now be stale and the new one verified
 *   6. project_save and a summary table
 *
 * Usage:
 *   node scripts/pipeline-e2e.mjs [--project <.uproject or its folder>] [--out <dir>] [--engine <UE folder>]
 *   env CF_UE_PROJECT / CF_PIPELINE_OUT / CF_UE_ROOT do the same. Without a project the engine steps are skipped (a
 *   dry run of criterion 3 with the studio's own predicted trace is done instead) and the run says so.
 * The UE project needs a C++ toolchain; unreal/HostProject copied outside the repo works (see unreal/README.md).
 * Exits non-zero on the first failed expectation. This script is the regression check for the whole pipeline.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

// ------------------------------------------------------------------------------------------------ settings

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = path.join(ROOT, 'dist-mcp', 'server.mjs');
const BRIEF = { text: 'greatsword, heavy, 3 hits, the last one knocks down', category: 'greatsword', hits: 3, ending: 'knockdown' };
const MOVE_NAMES = ['Greatsword Slash 1', 'Greatsword Slash 2', 'Greatsword Finisher'];
const CLIPS = ['GS_Slash1', 'GS_Slash2', 'GS_Finisher']; // GREATSWORD_ATTACK_CLIPS of src/lib/motion/testGlb.ts
const FEEDBACK = '더 묵직하게';
const MAX_ROUNDS = 12;

function argOf(name) {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
}
const UE_PROJECT = argOf('--project') ?? process.env.CF_UE_PROJECT;
const UE_ROOT = argOf('--engine') ?? process.env.CF_UE_ROOT ?? 'C:/Program Files/Epic Games/UE_5.7';
const OUT = argOf('--out') ?? process.env.CF_PIPELINE_OUT;

// ------------------------------------------------------------------------------------------------ helpers

const log = (...a) => console.log(...a);
const section = (title) => log(`\n=== ${title} ${'='.repeat(Math.max(0, 100 - title.length))}`);
const fail = (msg) => {
  throw new Error(msg);
};
const expect = (cond, msg) => cond || fail(msg);
const secs = (ms) => `${(ms / 1000).toFixed(1)} s`;

const client = new Client({ name: 'combatforge-pipeline-e2e', version: '1.0.0' });
let serverStderr = '';

/** Calls a tool; a tool error fails the run (the message says which call). Returns the parsed JSON body. */
async function call(name, args = {}) {
  const res = await client.callTool({ name, arguments: args }, undefined, { timeout: 3_600_000 });
  const text = res.content?.[0]?.text ?? '';
  if (res.isError) fail(`${name} ${JSON.stringify(args).slice(0, 300)} → tool error: ${text}`);
  return JSON.parse(text);
}

/** Runs a process, returns {code, ms, out}. A .bat goes through cmd.exe (Node refuses to spawn one directly). */
function run(exe, args) {
  return new Promise((resolve) => {
    const t0 = performance.now();
    let out = '';
    const bat = /\.(bat|cmd)$/i.test(exe);
    const line = [exe, ...args].map((a) => `"${a}"`).join(' ');
    const p = bat
      ? spawn('cmd.exe', ['/d', '/s', '/c', `"${line}"`], { windowsHide: true, windowsVerbatimArguments: true })
      : spawn(exe, args, { windowsHide: true });
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('close', (code) => resolve({ code, ms: performance.now() - t0, out }));
    p.on('error', (e) => resolve({ code: -1, ms: performance.now() - t0, out: String(e) }));
  });
}

/** Writes the three-clip greatsword GLB (the motion "given" to the agent) with the repo's procedural builder. */
async function writeMotionGlb(file) {
  const { runnerImport } = await import('vite');
  const { module } = await runnerImport(path.join(ROOT, 'src/lib/motion/testGlb.ts'), { configFile: false, logLevel: 'error', root: ROOT });
  await writeFile(file, Buffer.from(module.buildFixtureGlb({ attackClips: module.GREATSWORD_ATTACK_CLIPS })));
}

/** Gate summary in one line. */
function gateLine(g) {
  const b = g.criteria.baseline;
  const r = g.criteria.rules;
  const e = g.criteria.engine;
  const units = e.units.map((u) => `${u.id}:${u.status}`).join(',');
  return (
    `baseline ${b.pass ? 'PASS' : `fail ${b.failingMetrics} / missing ${b.missingMetrics}`} (moves ${b.moves.pass}/${b.moves.pass + b.moves.fail + b.moves.incomplete})` +
    ` · rules ${r.pass ? 'PASS' : `${r.validator.violations + r.checklist.violations} violations`}` +
    ` · engine ${e.pass ? 'PASS' : units || 'no units'} · done ${g.done} ready ${g.readyForPerson}`
  );
}

const rounds = []; // per gate call: {phase, round, line, stage, actions}

/**
 * The agent's loop for criteria 1 and 2 (AI_PIPELINE §4): pipeline_gate → apply EVERY action of nextStage → again,
 * until baseline and rules pass. Bounded; an action without a ready call or no convergence fails loudly.
 */
async function gateLoop(phase, weaponId) {
  for (let round = 0; round <= MAX_ROUNDS; round++) {
    const g = await call('pipeline_gate', { weaponId, brief: { hits: BRIEF.hits, ending: BRIEF.ending } });
    const acts = g.nextActions.map((a) => `${a.moveId ?? a.routeId ?? ''} ${a.field} ${a.change}`);
    rounds.push({ phase, round, line: gateLine(g), stage: g.nextStage, actions: acts });
    log(`  round ${round}: ${gateLine(g)}`);
    if (g.criteria.baseline.pass && g.criteria.rules.pass) {
      expect(g.nextStage === 'engine', `criteria 1+2 pass but nextStage is ${g.nextStage}`);
      return { gate: g, rounds: round };
    }
    log(`    → ${g.nextStage}: ${acts.join(' | ') || '(no actions)'}`);
    const manual = g.nextActions.filter((a) => !a.apply);
    if (g.nextStage === 'engine' || !g.nextActions.length || manual.length)
      fail(
        `gate needs a decision after ${round} rounds:\n` +
          [...g.criteria.baseline.issues, ...g.criteria.rules.issues, ...(g.stuck ?? []).map((s) => JSON.stringify(s)), ...manual.map((a) => `${a.because.join('; ')} → ${a.hint}`)].join('\n'),
      );
    for (const a of g.nextActions) await call(a.apply.tool, a.apply.args);
  }
  const g = await call('pipeline_gate', { weaponId, brief: { hits: BRIEF.hits, ending: BRIEF.ending } });
  fail(`no convergence in ${MAX_ROUNDS} rounds. Remaining:\n${[...g.criteria.baseline.issues, ...g.criteria.rules.issues].join('\n')}`);
}

/** Units of the engine criterion in one line: status (timing / placement) per unit. */
const unitsLine = (g) =>
  g.criteria.engine.units.map((u) => `${u.id}: ${u.status} (timing ${u.timing}, placement ${u.placement}${u.studioPlacement ? `, studio ${u.studioPlacement}` : ''})`).join('; ');

/**
 * The engine stage's reach fixes (AI_PIPELINE §4 / §5): while the studio's own geometry says a hit stops short of the
 * dummy, apply the gate's ready move_update (one step at a time: a later hit is judged once the earlier one lands).
 */
async function reachLoop(phase, weaponId, max = 6) {
  for (let round = 0; round <= max; round++) {
    const g = await call('pipeline_gate', { weaponId, brief: { hits: BRIEF.hits, ending: BRIEF.ending } });
    expect(g.criteria.baseline.pass && g.criteria.rules.pass, `reach fixes broke criteria 1 + 2: ${gateLine(g)}`);
    const fixes = g.nextActions.filter((a) => a.stage === 'engine' && a.apply);
    const misses = g.criteria.engine.units.flatMap((u) => u.studioMisses ?? []);
    if (!fixes.length) {
      log(`  reach: ${round ? `${round} fix round(s); ` : ''}studio geometry ${g.criteria.engine.units.map((u) => `${u.id} ${u.studioPlacement ?? '—'}`).join(', ')}`);
      expect(!misses.length, `the studio says hits miss but the gate offers no reach fix: ${JSON.stringify(misses)}`);
      return g;
    }
    for (const m of misses) log(`  reach round ${round}: step ${m.step} ${m.moveId} ${m.hitboxId} misses (closest ${m.closest?.distance} m on frame ${m.closest?.frame}) → +${m.forwardFixMeters} m`);
    rounds.push({ phase, round, line: gateLine(g), stage: g.nextStage, actions: fixes.map((a) => `${a.moveId} ${a.field} ${a.change}`) });
    for (const a of fixes) await call(a.apply.tool, a.apply.args);
  }
  fail(`reach fixes did not converge in ${max} rounds`);
}

/** Writes the route's geometry scenario (the studio predicts its contacts geometrically) and prints the prediction. */
async function geometryScenario(file, routeId, exportId) {
  const scenarioPath = path.join(outDir, file);
  const r = await call('trace_scenario_from_route', { routeId, victim: 'hit', contacts: 'geometry', exportId, outPath: scenarioPath });
  const g = r.geometry;
  expect(g, 'trace_scenario_from_route returned no geometry for a geometry scenario');
  for (const st of g.steps)
    log(
      `    step ${st.step} ${st.moveId} @tick ${st.startTick}: dummy at z ${st.dummyInStepSpace.position[2]} m · ` +
        st.hitboxes.map((h) => (h.contactFrame !== null ? `${h.hitboxId} lands f${h.contactFrame}` : `${h.hitboxId} MISSES (closest ${h.closest?.distance} m f${h.closest?.frame})`)).join(', ') +
        (st.hitboxes.some((h) => h.marginal) ? ' (marginal)' : ''),
    );
  const contacts = g.steps.reduce((n, st) => n + st.hitboxes.filter((h) => h.contactFrame !== null && (st.transitionFrame === undefined || h.contactFrame < st.transitionFrame)).length, 0);
  return { scenarioPath, geometry: g, contacts, problems: r.problems ?? [] };
}

/** One engine verification: ue_run_scenario for the route (forced) or a scenario file (e.g. geometry), timed. */
async function engineRun(label, scenario, dataPath) {
  const t0 = performance.now();
  const r = await call('ue_run_scenario', { project: UE_PROJECT, engineRoot: UE_ROOT, ...scenario, ...(dataPath ? { dataPath } : {}), timeoutSec: 900 });
  const ms = performance.now() - t0;
  if (!r.ok) fail(`ue_run_scenario (${label}) failed: ${r.error}\n${(r.logTail ?? []).join?.('\n') ?? r.logTail}`);
  const res = r.result ?? {};
  log(
    `  ${label}: ${secs(ms)} · trace ${r.trace}\n    exportId ${res.exportId} · ticks ${res.ticks} · executions ${res.executions} · contacts ${res.contacts} · cues ${res.cues} · events ${res.events}` +
      ` · engine vs studio ${r.comparison?.ok ? 'MATCH' : 'MISMATCH'} (${r.comparison?.checks - r.comparison?.failedChecks}/${r.comparison?.checks} rule checks, contacts ${r.comparison?.contactsOk ? 'equal the studio\'s' : 'differ'})`,
  );
  if (r.comparison && !r.comparison.contactsOk) log(`    ${r.comparison.text.split('\n').join('\n    ')}`);
  expect(r.comparison?.ok, `the engine disagrees with the studio (${label}):
${r.comparison?.text ?? JSON.stringify(r.comparison)}`);
  return { ...r, ms };
}

/** Per move: the final numbers an agent hands over (analyze_move). */
async function moveTable(moveIds) {
  const rows = [];
  for (const id of moveIds) {
    const a = await call('analyze_move', { moveId: id });
    const p = a.phases;
    rows.push({
      move: a.name ?? id,
      startup: p.startup?.length,
      active: p.active?.length,
      recovery: p.recovery?.length,
      total: p.totalFrames,
      realTicks: a.realTime?.realTicks,
      hitstop: `${a.hitstop.attackerFrames}/${a.hitstop.victimFrames} ${a.hitstop.mode}`,
      reaction: a.reaction ? `${a.reaction.type} ${a.reaction.hitstunFrames}/${a.reaction.blockstunFrames}` : '—',
      onHit: a.advantage.onHit,
      onBlock: a.advantage.onBlock,
    });
  }
  return rows;
}

// ------------------------------------------------------------------------------------------------ the run

const t0 = performance.now();
const outDir = OUT ? path.resolve(OUT) : await mkdtemp(path.join(os.tmpdir(), 'cf-pipeline-e2e-'));
await mkdir(outDir, { recursive: true });
const timings = {};

try {
  expect(existsSync(SERVER), `${SERVER} is missing: run npm run mcp:build first`);
  const transport = new StdioClientTransport({ command: process.execPath, args: [SERVER], cwd: ROOT, stderr: 'pipe' });
  transport.stderr?.on('data', (d) => (serverStderr += d));
  await client.connect(transport);
  log(`server ${client.getServerVersion()?.name} ${client.getServerVersion()?.version} · out ${outDir}`);
  log(UE_PROJECT ? `Unreal project: ${UE_PROJECT} (engine ${UE_ROOT})` : 'Unreal: no project given (--project / CF_UE_PROJECT): the engine steps are SKIPPED, criterion 3 is only dry-run');

  // ---------------------------------------------------------------- 1. brief
  section(`1. brief: "${BRIEF.text}"`);
  await call('project_new', { preset: 'blank_project' });
  const { weaponId } = await call('weapon_edit', { action: 'create', fields: { name: 'Greatsword', category: BRIEF.category }, emptyMoves: true });
  const plan = await call('baseline_plan', { weaponId, hits: BRIEF.hits, ending: BRIEF.ending });
  log(`  weapon ${weaponId} · profile ${plan.profileId} (${plan.weaponClass}) · intensity ${plan.intensity} · tempo ${plan.tempo}`);
  for (const h of plan.hits)
    log(`  hit ${h.index + 1} ${h.role.padEnd(9)} recipe ${h.recipe}@${h.recipeIntensity} · startup ${h.suggested.startup} active ${h.suggested.active} recovery ${h.suggested.recovery} (total ${h.targets.total.join('..')}) · hitstop ${h.suggested.hitstopAttacker}/${h.suggested.hitstopVictim} · ${h.suggested.reactionType}`);

  // ---------------------------------------------------------------- 2. motion
  section('2. motion: GLB → motion_inspect → motion_analyze_clip → motion_apply_clip');
  const glb = path.join(outDir, 'greatsword_attacks.glb');
  await writeMotionGlb(glb);
  const inspected = await call('motion_inspect', { path: glb });
  const clipInfo = Object.fromEntries(inspected.clips.map((c) => [c.name, c]));
  for (const c of CLIPS) expect(clipInfo[c], `clip ${c} missing from ${glb}: ${inspected.clips.map((x) => x.name).join(', ')}`);
  log(`  ${inspected.fileName}: ${inspected.boneCount} bones, tip bone ${inspected.tipBone}, clips ${CLIPS.map((c) => `${c} ${clipInfo[c].frames}f`).join(', ')}`);

  const moveIds = [];
  for (const h of plan.hits) {
    const clip = CLIPS[h.index];
    const last = h.index === plan.hits.length - 1;
    const an = await call('motion_analyze_clip', { path: glb, clip });
    const sw = an.swing.swings[0];
    expect(sw, `${clip}: no swing found`);
    log(`  ${clip}: ${an.totalFrames}f · swing peak f${sw.peakFrame} ${sw.peakSpeed} m/s · active ${sw.active.startFrame}-${sw.active.endFrame} · root ${an.rootMotion.inPlace ? 'in place' : `${an.rootMotion.travel.forwardMeters} m fwd (${an.rootMotion.segments.length} seg, fit ±${(an.rootMotion.fitError.maxMeters * 100).toFixed(1)} cm)`}`);

    // a move with a blade hitbox and the plan's damage step; the clip then decides its length and windows
    const { moveId } = await call('move_create', {
      weaponId,
      move: {
        name: MOVE_NAMES[h.index],
        baseDamage: 40 + h.index * 15,
        hitboxes: [{ name: 'blade', shape: 'capsule', startFrame: 12, endFrame: 17, position: [0, 1, 1], rotation: [0, 0, 0], scale: [0.2, 1.4, 0] }],
        windows: [
          { type: 'startup', startFrame: 0, endFrame: 11 },
          { type: 'active', startFrame: 12, endFrame: 17 },
          { type: 'recovery', startFrame: 18, endFrame: 39 },
        ],
      },
    });
    const fit = await call('motion_apply_clip', { path: glb, clip, moveId, rootMotion: 'extract', windows: 'proposal' });
    const ph = fit.after; // {totalFrames, startup, active, recovery: {startFrame, endFrame}}
    const len = (w) => w.endFrame - w.startFrame + 1;
    log(`    ${MOVE_NAMES[h.index]} (${moveId}) ← ${clip}: total ${fit.before.totalFrames} → ${ph.totalFrames}, startup ${len(ph.startup)} active ${len(ph.active)} recovery ${len(ph.recovery)}`);
    // the next hit is entered through an on_hit attack_cancel right after the active frames (not on the finisher)
    if (!last) {
      const s = ph.active.endFrame + 1;
      await call('move_update', {
        moveId,
        items: [{ collection: 'windows', op: 'add', value: { type: 'attack_cancel', startFrame: s, endFrame: Math.min(ph.totalFrames - 1, s + 14), condition: 'on_hit' } }],
      });
    }
    await call('move_recipe', { moveIds: [moveId], recipe: h.recipe, intensity: Math.min(1.5, Math.max(0.5, h.recipeIntensity)) });
    await call('move_update', {
      moveId,
      patch: { hitstop: { attackerFrames: h.suggested.hitstopAttacker, victimFrames: h.suggested.hitstopVictim }, hitReaction: { type: h.suggested.reactionType } },
    });
    moveIds.push(moveId);
  }
  for (let i = 0; i + 1 < moveIds.length; i++) await call('move_link', { action: 'add', sourceMoveId: moveIds[i], targetMoveId: moveIds[i + 1], input: 'light', condition: 'on_hit' });
  const route = await call('route_edit', { action: 'create', weaponId, name: 'Main string', moveIds });
  const routeId = route.route?.id ?? route.routeId;
  expect(routeId, `route_edit returned no route id: ${JSON.stringify(route).slice(0, 300)}`);
  log(`  route ${routeId}: ${moveIds.join(' → ')}`);

  // ---------------------------------------------------------------- 3. criteria 1 + 2
  section('3. gate loop (criteria 1 + 2)');
  let loop = await gateLoop('brief', weaponId);
  log(`  converged in ${loop.rounds} edit round(s); nextStage ${loop.gate.nextStage}; rules not run: ${loop.gate.criteria.rules.rulesNotRun.map((x) => x.rule).join(', ') || 'none'}`);
  const firstTable = await moveTable(moveIds);
  console.table(firstTable);

  // ---------------------------------------------------------------- 4. criterion 3 in Unreal
  section('4. engine (criterion 3): reach, then timing + placement');
  const reached = await reachLoop('reach', weaponId);
  let firstRun = null;
  let firstScenario = null;
  let installed = null;
  const FINISHER = moveIds[moveIds.length - 1];
  if (UE_PROJECT) {
    installed = await call('ue_install_plugin', { project: UE_PROJECT });
    log(`  ue_install_plugin: +${installed.added.length} ~${installed.updated.length} -${installed.removed.length} =${installed.unchanged.length ?? installed.unchanged} files · data ${installed.dataPath} · exportId ${installed.exportId}`);
    // always build: an up-to-date target takes ~1 s; a changed plugin compiles here (not in the engine run)
    const name = path.basename(installed.uproject, '.uproject');
    const b = await run(path.join(UE_ROOT, 'Engine/Build/BatchFiles/Build.bat'), [`${name}Editor`, 'Win64', 'Development', `-Project=${installed.uproject}`, '-WaitMutex', '-NoHotReload']);
    timings.build = b.ms;
    log(`  build ${name}Editor: exit ${b.code} in ${secs(b.ms)} (${/Target is up to date/.test(b.out) ? 'up to date' : 'compiled'})`);
    expect(b.code === 0, `build failed:\n${b.out.split('\n').slice(-30).join('\n')}`);

    // forced contacts: the timing rules alone; the hits were never seen landing → timing_only, not done
    const forced = await engineRun('run 0 (forced contacts, first run of this process)', { routeId });
    timings.engineRunForced = forced.ms;
    let g = await call('pipeline_gate', { weaponId, brief: { hits: BRIEF.hits, ending: BRIEF.ending }, traces: [{ tracePath: forced.trace, routeId }] });
    rounds.push({ phase: 'engine', round: 0, line: gateLine(g), stage: g.nextStage, actions: [] });
    log(`  pipeline_gate + forced trace: ${gateLine(g)}\n    ${unitsLine(g)}`);
    let unit = g.criteria.engine.units[0];
    expect(!g.done && unit.status === 'timing_only' && unit.timing === 'verified' && unit.placement === 'not_run', `a forced run should verify the timing only: ${unitsLine(g)}`);

    // geometry contacts: the engine's own overlap tests decide; the studio predicts them geometrically
    log('  geometry scenario (studio prediction):');
    firstScenario = await geometryScenario('route.geometry.cfscenario.json', routeId, reached.criteria.engine.expectedExportId);
    expect(firstScenario.geometry.ok && firstScenario.contacts === BRIEF.hits, `the studio's geometry should land all ${BRIEF.hits} hits after the reach fixes`);
    firstRun = await engineRun('run 1 (geometry contacts)', { scenarioPath: firstScenario.scenarioPath });
    timings.engineRun1 = firstRun.ms;
    expect(firstRun.result.contacts === firstScenario.contacts, `the engine reported ${firstRun.result.contacts} contacts, the studio predicts ${firstScenario.contacts}`);
    g = await call('pipeline_gate', { weaponId, brief: { hits: BRIEF.hits, ending: BRIEF.ending }, traces: [{ tracePath: firstRun.trace, scenarioPath: firstScenario.scenarioPath }] });
    rounds.push({ phase: 'engine', round: 1, line: gateLine(g), stage: g.nextStage, actions: [] });
    log(`  pipeline_gate + geometry trace: ${gateLine(g)}\n    ${unitsLine(g)}`);
    unit = g.criteria.engine.units[0];
    expect(g.done && g.readyForPerson && unit.timing === 'verified' && unit.placement === 'verified', `criterion 3 not met with the geometry run: ${JSON.stringify(g.criteria.engine.units)}`);
    expect(g.criteria.engine.expectedExportId === firstRun.result.exportId, 'the gate expects another exportId than the engine ran');
  } else {
    const exportId = reached.criteria.engine.expectedExportId;
    log('  geometry scenario (studio prediction):');
    const sc = await geometryScenario('route.geometry.cfscenario.json', routeId, exportId);
    const tracePath = path.join(outDir, 'route.predicted.cftrace.jsonl');
    await call('trace_predict', { scenarioPath: sc.scenarioPath, outPath: tracePath, exportId });
    const g = await call('pipeline_gate', { weaponId, brief: { hits: BRIEF.hits, ending: BRIEF.ending }, traces: [{ tracePath, scenarioPath: sc.scenarioPath }], allowStandIn: true });
    log(`  SKIPPED Unreal. Dry run with the studio's predicted trace: ${gateLine(g)}\n    ${unitsLine(g)}`);
    expect(g.done && !g.readyForPerson, 'the dry run should be done but not ready for a person');
  }

  // ---------------------------------------------------------------- 4b. a deliberate miss
  section('4b. deliberate miss: the finisher\'s blade pulled back 0.6 m');
  const PULL = 0.6;
  const { move: fin } = await call('project_get', { kind: 'move', id: FINISHER });
  const blade = fin.hitboxes[0];
  await call('move_update', { moveId: FINISHER, items: [{ collection: 'hitboxes', op: 'update', id: blade.id, value: { position: [blade.position[0], blade.position[1], blade.position[2] - PULL] } }] });
  log(`  ${FINISHER} ${blade.id}: z ${blade.position[2]} → ${Math.round((blade.position[2] - PULL) * 1000) / 1000}`);
  const missGate = await call('pipeline_gate', { weaponId, brief: { hits: BRIEF.hits, ending: BRIEF.ending } });
  const studioMiss = missGate.criteria.engine.units[0].studioMisses?.[0];
  expect(missGate.criteria.engine.units[0].studioPlacement === 'misses' && studioMiss?.hitboxId === blade.id, `the studio should predict the finisher's miss: ${unitsLine(missGate)}`);
  log(`  studio: ${unitsLine(missGate)}\n    step ${studioMiss.step} ${studioMiss.moveId} ${studioMiss.hitboxId}: closest ${studioMiss.closest?.distance} m on frame ${studioMiss.closest?.frame}, reach fix +${studioMiss.forwardFixMeters} m`);
  let fixAction = missGate.nextActions.find((a) => a.stage === 'engine' && a.apply && a.moveId === FINISHER);
  expect(fixAction, 'the gate should offer the reach fix as a ready call');
  if (UE_PROJECT) {
    log('  geometry scenario (studio prediction):');
    const missScenario = await geometryScenario('route.miss.cfscenario.json', routeId, missGate.criteria.engine.expectedExportId);
    expect(missScenario.contacts === BRIEF.hits - 1, `the studio should predict ${BRIEF.hits - 1} contacts`);
    const missRun = await engineRun('run 2 (deliberate miss, geometry contacts)', { scenarioPath: missScenario.scenarioPath });
    timings.engineRunMiss = missRun.ms;
    expect(missRun.result.contacts === BRIEF.hits - 1, `the engine should report the miss: ${missRun.result.contacts} contacts`);
    const g = await call('pipeline_gate', { weaponId, brief: { hits: BRIEF.hits, ending: BRIEF.ending }, traces: [{ tracePath: missRun.trace, scenarioPath: missScenario.scenarioPath }] });
    rounds.push({ phase: 'miss', round: 0, line: gateLine(g), stage: g.nextStage, actions: g.nextActions.map((a) => `${a.moveId ?? ''} ${a.field} ${a.change}`) });
    const u = g.criteria.engine.units[0];
    log(`  pipeline_gate + miss trace: ${gateLine(g)}\n    ${unitsLine(g)}\n    ${(u.placementDetail ?? []).join('\n    ')}`);
    expect(!g.done && u.status === 'misses' && u.timing === 'verified' && u.placement === 'misses', `the gate should say "misses": ${unitsLine(g)}`);
    fixAction = g.nextActions.find((a) => a.stage === 'engine' && a.apply && a.moveId === FINISHER);
    expect(fixAction, 'the gate should name the change: a ready reach fix');
  }
  log(`  gate's action: ${fixAction.moveId} ${fixAction.field}: ${fixAction.change} → ${fixAction.apply.tool} ${JSON.stringify(fixAction.apply.args)}`);
  await call(fixAction.apply.tool, fixAction.apply.args);
  const fixedGate = await reachLoop('miss fixed', weaponId);
  expect(fixedGate.criteria.engine.units[0].studioPlacement === 'lands', 'the reach fix should land the finisher again');

  // ---------------------------------------------------------------- 5. feedback
  section(`5. feedback: "${FEEDBACK}"`);
  const assigned = await call('baseline_assign', { weaponId, adjustments: [FEEDBACK] });
  log(`  baseline_assign → ${JSON.stringify(assigned.setting ?? assigned.weapon ?? assigned).slice(0, 200)}`);
  // weight only: the phase lengths come from the clips (AI_PIPELINE §3a: do not stretch a clip by hand)
  const applied = await call('pipeline_apply_plan', { weaponId, routeId, parts: ['weight'] });
  for (const m of applied.moves ?? []) log(`  ${m.moveId}: ${Object.entries(m.changed ?? m.fields ?? {}).map(([k, v]) => `${k} ${JSON.stringify(v)}`).join(', ')}`);
  loop = await gateLoop('feedback', weaponId);
  log(`  converged in ${loop.rounds} edit round(s)`);
  const reachedAgain = await reachLoop('feedback reach', weaponId); // heavier knockback can push the dummy out of reach
  const finalTable = await moveTable(moveIds);

  let secondRun = null;
  if (UE_PROJECT) {
    // re-export: the data file the plugin reads (Data File Path), then run the engine on exactly that file
    const written = await call('ue_write_data', { path: installed.dataPath });
    log(`  ue_write_data → ${written.path} · exportId ${written.exportId} (was ${installed.exportId})`);
    expect(written.exportId !== firstRun.result.exportId, 'the feedback did not change the exported data');
    expect(written.exportId === reachedAgain.criteria.engine.expectedExportId, 'the written data is not the current export');
    log('  geometry scenario (studio prediction):');
    const secondScenario = await geometryScenario('route.feedback.geometry.cfscenario.json', routeId, written.exportId);
    secondRun = await engineRun('run 3 (after the feedback, geometry contacts, on the exported file)', { scenarioPath: secondScenario.scenarioPath }, written.path);
    timings.engineRun3 = secondRun.ms;
    const g = await call('pipeline_gate', {
      weaponId,
      brief: { hits: BRIEF.hits, ending: BRIEF.ending },
      traces: [
        { tracePath: firstRun.trace, scenarioPath: firstScenario.scenarioPath },
        { tracePath: secondRun.trace, scenarioPath: secondScenario.scenarioPath },
      ],
    });
    rounds.push({ phase: 'engine', round: 1, line: gateLine(g), stage: g.nextStage, actions: [] });
    log(`  pipeline_gate + old and new trace: ${gateLine(g)}
    ${unitsLine(g)}`);
    const unit = g.criteria.engine.units[0];
    for (const t of g.criteria.engine.traces ?? [])
      log(`    ${path.basename(t.label)}: exportId ${t.exportId} · ${t.stale ? 'STALE' : t.ok ? 'matches' : 'mismatch'}${t.failedChecks ? ` (${t.failedChecks} checks off against the current data)` : ''}`);
    const old = await call('pipeline_gate', { weaponId, brief: { hits: BRIEF.hits, ending: BRIEF.ending }, traces: [{ tracePath: firstRun.trace, scenarioPath: firstScenario.scenarioPath }] });
    log(`  old trace alone: ${old.criteria.engine.units.map((u) => `${u.id}:${u.status}`).join(', ')}`);
    expect(old.criteria.engine.units.every((u) => u.status === 'stale'), 'the trace recorded before the feedback should be stale');
    expect(g.done && g.readyForPerson && unit.status === 'verified' && unit.placement === 'verified', 'the new geometry trace should verify the route (timing + placement)');
  }

  // ---------------------------------------------------------------- 6. save + report
  section('6. result');
  const saved = await call('project_save', { path: path.join(outDir, 'greatsword.combatforge.json') });
  log(`  saved ${saved.path} (${saved.bytes} bytes)`);
  log('\n  per move (after the feedback):');
  console.table(finalTable);
  log('  per gate call:');
  for (const r of rounds) log(`    [${r.phase} ${r.round}] ${r.line}${r.actions.length ? `\n        → ${r.stage}: ${r.actions.join(' | ')}` : ''}`);
  if (firstRun && secondRun) {
    log('  traces:');
    for (const [k, r] of [['before feedback', firstRun], ['after feedback', secondRun]])
      log(`    ${k}: ${path.basename(r.trace)} · exportId ${r.result.exportId} · ${r.result.ticks} ticks · ${r.result.executions} executions · ${r.result.contacts} contacts · ${r.result.cues} cues · ${r.result.events} events · ${secs(r.ms)}`);
  }
  log(`  timings: ${Object.entries(timings).map(([k, v]) => `${k} ${secs(v)}`).join(' · ') || '—'} · total ${secs(performance.now() - t0)}`);
  log(UE_PROJECT ? '\nPIPELINE E2E OK (with Unreal)' : '\nPIPELINE E2E OK (engine steps skipped: no Unreal project given)');
} catch (err) {
  console.error('\nPIPELINE E2E FAILED:', err?.message ?? err);
  if (serverStderr.trim()) console.error('--- server stderr ---\n' + serverStderr.split('\n').slice(-30).join('\n'));
  process.exitCode = 1;
} finally {
  await client.close().catch(() => {});
}
