#!/usr/bin/env node
/**
 * Smoke test of the built CombatForge MCP server (dist-mcp/server.mjs, `npm run mcp:build` first).
 * Starts it over stdio with the MCP SDK client, lists the tools and drives one session:
 * new from preset → edit a move → analyze → validate → duel → save to a temp dir → reopen.
 * Exits non-zero on the first failure.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverPath = path.join(root, 'dist-mcp', 'server.mjs');
/** Tools the server registers (src/mcp/tools/*); change it together with the registry. */
const EXPECTED_TOOLS = 46;

const log = (...a) => console.log(...a);
const short = (v, n = 220) => {
  const s = JSON.stringify(v);
  return s.length > n ? `${s.slice(0, n)}…` : s;
};

const client = new Client({ name: 'combatforge-smoke', version: '1.0.0' });
const transport = new StdioClientTransport({ command: process.execPath, args: [serverPath], cwd: root, stderr: 'pipe' });
let stderr = '';
transport.stderr?.on('data', (d) => (stderr += d));

async function call(name, args = {}, { expectError = false } = {}) {
  const t0 = performance.now();
  const res = await client.callTool({ name, arguments: args });
  const ms = Math.round(performance.now() - t0);
  const body = JSON.parse(res.content[0].text);
  if (!!res.isError !== expectError) throw new Error(`${name} ${expectError ? 'should have failed' : 'failed'}: ${res.content[0].text}`);
  if (!expectError && JSON.stringify(res.structuredContent) !== JSON.stringify(body) && !('result' in (res.structuredContent ?? {})))
    throw new Error(`${name}: structuredContent differs from the text content`);
  return { body, ms };
}

let tmp;
try {
  await client.connect(transport);
  const info = client.getServerVersion();
  log(`server: ${info.name} ${info.version}; instructions ${client.getInstructions()?.length ?? 0} chars`);

  const { tools } = await client.listTools();
  log(`tools (${tools.length}):`);
  // a stale dist-mcp bundle (or a tool module that silently failed to register) shows up here first
  if (tools.length !== EXPECTED_TOOLS)
    throw new Error(`expected ${EXPECTED_TOOLS} tools, the server lists ${tools.length}: rebuild (npm run mcp:build) or update EXPECTED_TOOLS`);
  for (const t of tools) log(`  ${t.name}${t.annotations?.readOnlyHint ? ' [read-only]' : ''} — ${t.title}`);

  let r = await call('project_new', { preset: 'feel_showcase' });
  const summary = r.body.summary;
  log(`project_new feel_showcase → rev ${r.body.revision}, ${summary.weapons.length} weapon(s), ${summary.enemies.length} enemy(ies) [${r.ms} ms]`);
  const weapon = summary.weapons[0];
  const move = weapon.moves[0];
  log(`  first move: ${short(move, 300)}`);

  r = await call('analyze_move', { moveId: move.id });
  const before = r.body;
  log(`analyze_move ${move.id} → startup ${short(before.phases.startup, 80)}, onHit ${before.advantage.onHit}, onBlock ${before.advantage.onBlock}, hitConfirm ${short(before.hitConfirm, 120)} [${r.ms} ms]`);

  const newDamage = 30;
  r = await call('move_update', { moveId: move.id, patch: { baseDamage: newDamage, hitstop: { attackerFrames: 9, victimFrames: 11 } } });
  log(`move_update baseDamage=${newDamage}, hitstop 9/11 → rev ${r.body.revision}, adjustments ${short(r.body.adjustments ?? [], 200)} [${r.ms} ms]`);

  r = await call('move_retime', { moveId: move.id, op: 'resize_phase', phase: 'recovery', delta: -2 });
  log(`move_retime recovery −2 → rev ${r.body.revision}, ${short(r.body.before)} → ${short(r.body.after)} [${r.ms} ms]`);

  r = await call('analyze_move', { moveId: move.id });
  log(`analyze_move after edit → hitstop ${short(r.body.hitstop, 160)}, damage ${short(r.body.damage, 160)} [${r.ms} ms]`);

  r = await call('analyze_route', { weaponId: weapon.id });
  log(`analyze_route → valid ${r.body.valid}, totals ${short(r.body.totals, 260)} [${r.ms} ms]`);

  r = await call('sim_run', { weaponId: weapon.id, durationSec: 30 });
  log(`sim_run 30 s → legacy dps ${r.body.legacy.dps}, real dps ${r.body.real?.dps}, hitstopCost ${r.body.hitstopCost}%, ttk ${r.body.legacy.ttkSec}s [${r.ms} ms]`);

  r = await call('validate_project', { limit: 5 });
  log(`validate_project → ${short(r.body.counts)}; first: ${short(r.body.issues.slice(0, 3).map((i) => `${i.code}@${i.moveId ?? i.enemyId ?? ''}`), 200)} [${r.ms} ms]`);

  r = await call('validate_checklist', { weaponId: weapon.id });
  log(`validate_checklist → checked ${r.body.checked}, counts ${short(r.body.counts)}, clean ${r.body.clean.length} [${r.ms} ms]`);

  r = await call('duel_run', { weaponId: weapon.id, fights: 5, seed: 1 });
  log(`duel_run 5 fights → winRate ${r.body.winRate}, wins ${r.body.wins}, deaths ${r.body.deaths}, ttk ${short(r.body.ttkSec)} [${r.ms} ms]`);
  const again = await call('duel_run', { weaponId: weapon.id, fights: 5, seed: 1 });
  if (JSON.stringify(again.body) !== JSON.stringify(r.body)) throw new Error('duel_run is not deterministic');
  log('duel_run repeated with the same seed → identical result');

  r = await call('analyze_move', { moveId: 'no_such_move' }, { expectError: true });
  log(`analyze_move unknown id → tool error ${r.body.error.code}: ${r.body.error.message.slice(0, 100)}`);

  tmp = await mkdtemp(path.join(os.tmpdir(), 'combatforge-mcp-smoke-'));
  const file = path.join(tmp, 'smoke.combatforge.json');
  r = await call('project_save', { path: file });
  const saved = JSON.parse(await readFile(file, 'utf8'));
  log(`project_save → ${file} (${r.body.bytes} bytes, version ${saved.version}) [${r.ms} ms]`);

  r = await call('project_history', { action: 'undo' });
  log(`project_history undo → rev ${r.body.revision}`);
  r = await call('project_open', { path: file });
  log(`project_open saved file → rev ${r.body.revision}, migratedFrom ${r.body.migratedFrom ?? 'none'}`);
  r = await call('analyze_move', { moveId: move.id });
  // the save happened after the edits; undo after saving must not leak into the reopened file
  if (r.body.hitstop.attackerFrames !== 9 || r.body.hitstop.victimFrames !== 11) throw new Error(`reopened file lost the edit: ${short(r.body.hitstop)}`);
  log(`analyze_move after reopen → hitstop ${r.body.hitstop.attackerFrames}/${r.body.hitstop.victimFrames} (edit survived save / open)`);
  log('SMOKE OK');
} catch (err) {
  console.error('SMOKE FAILED:', err?.message ?? err);
  if (stderr) console.error('--- server stderr ---\n' + stderr);
  process.exitCode = 1;
} finally {
  await client.close().catch(() => {});
  if (tmp) await rm(tmp, { recursive: true, force: true }).catch(() => {});
}
