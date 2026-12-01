// @vitest-environment node
/**
 * MCP tools of src/mcp/tools/unreal.ts. The real Unreal run is opt-in: set CF_UE_PROJECT to a .uproject with the
 * CombatForge plugin built (and CF_UE_ROOT if UE is not in the default folder).
 */
import { existsSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { UE_PLUGIN_FILES } from '../features/exporters/uePluginBundle';
import { computeExportId, generateUEDataFile } from '../features/exporters/ueData';
import { generateExport } from '../features/exporters/exporters';
import { run, runError, sessionFor } from '../mcp/testUtil';
import { DEFAULT_UE_ROOT, setIniValue } from '../mcp/tools/unreal';

const tmp = () => mkdtempSync(path.join(os.tmpdir(), 'cf-ue5mcp-'));

function fakeProject(): string {
  const dir = tmp();
  writeFileSync(path.join(dir, 'Game.uproject'), JSON.stringify({ FileVersion: 3, EngineAssociation: '5.7', Modules: [{ Name: 'Game', Type: 'Runtime' }] }, null, '\t'));
  return dir;
}

describe('ue_export_files / ue_write_data', () => {
  it('writes every export file of a target, exportId for ue5', async () => {
    const s = sessionFor('feel_showcase');
    const dir = tmp();
    const r = await run(s, 'ue_export_files', { target: 'ue5', dir });
    const expected = generateExport('ue5', s.project);
    expect(r.files.map((f: { filename: string }) => f.filename)).toEqual(expected.map((f) => f.filename));
    expect(r.exportId).toBe(computeExportId(s.project));
    for (const f of expected) expect(readFileSync(path.join(dir, f.filename), 'utf8')).toBe(f.content);
    const g = await run(s, 'ue_export_files', { target: 'godot', dir: tmp() });
    expect(g.exportId).toBeNull();
    expect((await runError(s, 'ue_export_files', { target: 'ue5', dir, weaponIds: ['wpn_nope'] })).code).toBe('not_found');
  });

  it('writes the compiled data to a folder or file and reports an unchanged rewrite', async () => {
    const s = sessionFor('feel_showcase');
    const dir = tmp();
    const a = await run(s, 'ue_write_data', { path: dir });
    expect(a.path).toBe(path.join(dir, 'CombatForgeData.cfue'));
    expect(a.unchanged).toBe(false);
    expect(readFileSync(a.path, 'utf8')).toBe(generateUEDataFile(s.project));
    expect(a.exportId).toBe(computeExportId(s.project));
    const b = await run(s, 'ue_write_data', { path: a.path });
    expect(b.unchanged).toBe(true);
    await run(s, 'project_update', { feelOptions: { hitstopScale: 1.3 } });
    const c = await run(s, 'ue_write_data', { path: a.path });
    expect(c.unchanged).toBe(false);
    expect(c.exportId).not.toBe(a.exportId);
  });
});

describe('ue_install_plugin', () => {
  it('copies the plugin, enables it, writes the data and the settings; a second run changes nothing', async () => {
    const s = sessionFor('feel_showcase');
    const dir = fakeProject();
    mkdirSync(path.join(dir, 'Plugins/CombatForge/Source/CombatForge/Private'), { recursive: true });
    writeFileSync(path.join(dir, 'Plugins/CombatForge/Source/CombatForge/Private/Old.cpp'), '// stale file of an older version');
    const r = await run(s, 'ue_install_plugin', { project: path.join(dir, 'Game.uproject') });
    expect(r.added).toHaveLength(UE_PLUGIN_FILES.length);
    expect(r.removed).toEqual(['Source/CombatForge/Private/Old.cpp']);
    expect(r.uprojectChanged).toBe(true);
    const up = JSON.parse(readFileSync(path.join(dir, 'Game.uproject'), 'utf8'));
    expect(up.Plugins.map((p: { Name: string }) => p.Name)).toEqual(['GameplayAbilities', 'CombatForge']);
    expect(up.Modules).toEqual([{ Name: 'Game', Type: 'Runtime' }]);
    expect(readFileSync(r.dataPath, 'utf8')).toBe(generateUEDataFile(s.project));
    expect(readFileSync(path.join(dir, 'Config/DefaultGame.ini'), 'utf8')).toContain('[/Script/CombatForge.CombatForgeSettings]\nDataFilePath=CombatForge/CombatForgeData.cfue');
    for (const f of UE_PLUGIN_FILES) expect(readFileSync(path.join(dir, 'Plugins/CombatForge', f.path), 'utf8')).toBe(f.content);

    const again = await run(s, 'ue_install_plugin', { project: dir });
    expect(again).toMatchObject({ added: [], updated: [], removed: [], uprojectChanged: false, unchanged: UE_PLUGIN_FILES.length });
  });

  it('refuses a folder without a .uproject', async () => {
    expect((await runError(sessionFor(), 'ue_install_plugin', { project: tmp() })).code).toBe('invalid_argument');
    expect((await runError(sessionFor(), 'ue_install_plugin', { project: path.join(tmp(), 'nope.uproject') })).code).toBe('not_found');
  });

  it('setIniValue adds a section, replaces a key, keeps other sections', () => {
    expect(setIniValue('', '/Script/X.S', 'A', '1')).toBe('[/Script/X.S]\nA=1\n');
    const t = '[Other]\nK=v\n\n[/Script/X.S]\nA=0\nB=2\n';
    expect(setIniValue(t, '/Script/X.S', 'A', '1')).toBe('[Other]\nK=v\n\n[/Script/X.S]\nA=1\nB=2\n');
    expect(setIniValue('[Other]\nK=v\n', '/Script/X.S', 'A', '1')).toBe('[Other]\nK=v\n\n[/Script/X.S]\nA=1\n');
    expect(setIniValue('[/Script/X.S]\nB=2\n\n[Next]\nC=3', '/Script/X.S', 'A', '1')).toBe('[/Script/X.S]\nB=2\nA=1\n\n[Next]\nC=3');
  });
});

describe('ue_run_scenario', () => {
  it('fails clearly without an engine or without the plugin', async () => {
    const s = sessionFor('feel_showcase');
    const dir = fakeProject();
    const noEngine = await runError(s, 'ue_run_scenario', { project: dir, engineRoot: tmp(), routeId: 'rt_fs_chain' });
    expect(noEngine.code).toBe('not_found');
    expect(noEngine.message).toContain('UnrealEditor-Cmd');
    const engine = process.env.CF_UE_ROOT ?? DEFAULT_UE_ROOT;
    if (existsSync(engine)) {
      const noPlugin = await runError(s, 'ue_run_scenario', { project: dir, engineRoot: engine, routeId: 'rt_fs_chain' });
      expect(noPlugin.message).toContain('ue_install_plugin');
    }
  });

  it.runIf(!!process.env.CF_UE_PROJECT)('runs a route in Unreal and the trace matches the studio', async () => {
    const s = sessionFor('feel_showcase');
    const out = path.join(tmp(), 'chain.cftrace.jsonl');
    const r = await run(s, 'ue_run_scenario', { project: process.env.CF_UE_PROJECT!, routeId: 'rt_fs_chain', outPath: out, inWorld: true, timeoutSec: 600 });
    expect(r.ok, JSON.stringify(r.logTail ?? r.error)).toBe(true);
    expect(r.trace).toBe(out);
    expect(r.result.inWorld).toEqual({ ok: true, error: '' });
    expect(r.comparison.ok, r.comparison.text).toBe(true);
  }, 700_000);
});
