import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PROJECT_PRESETS } from '../../data/presets/defaultPresets';
import { serializeProject } from '../../lib/projectIO';
import { run, runError, sessionFor, presetProject } from '../testUtil';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'cf-mcp-project-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('project tools', () => {
  it('project_new loads every preset and returns its summary', async () => {
    const s = sessionFor('blank_project');
    for (const p of PROJECT_PRESETS) {
      const r = await run(s, 'project_new', { preset: p.id });
      expect(r.preset).toBe(p.id);
      expect(r.summary.weapons.length).toBe(presetProject(p.id).weapons.length);
      expect(s.history.undo).toEqual([]);
    }
    const named = await run(s, 'project_new', { preset: 'feel_showcase', name: 'Mine' });
    expect(named.summary.name).toBe('Mine');
  });

  it('project_save writes the web app format; project_open reads it back (relative path)', async () => {
    const s = sessionFor('feel_showcase');
    await run(s, 'project_update', { name: 'Saved' });
    const saved = await run(s, 'project_save', { path: 'sub/out.combatforge.json' }, dir);
    const file = path.join(dir, 'sub', 'out.combatforge.json');
    expect(saved.path).toBe(file);
    expect(await readFile(file, 'utf8')).toBe(serializeProject(s.project));
    expect(s.dirty).toBe(false);

    const t = sessionFor('blank_project');
    const opened = await run(t, 'project_open', { path: file });
    expect(opened.summary.name).toBe('Saved');
    expect(t.projectPath).toBe(file);
    expect(serializeProject(t.project)).toBe(serializeProject(s.project));

    // save without path reuses the opened path
    await run(t, 'project_update', { name: 'Again' });
    const again = await run(t, 'project_save', {});
    expect(again.path).toBe(file);
  });

  it('project_open migrates a v2 file and reports io / parse errors', async () => {
    const v2 = { ...JSON.parse(serializeProject(presetProject('soulslike_sample'))), version: 2 };
    const file = path.join(dir, 'old.json');
    await writeFile(file, JSON.stringify(v2));
    const s = sessionFor('blank_project');
    const r = await run(s, 'project_open', { path: file });
    expect(r.migratedFrom).toBe(2);
    expect((await runError(s, 'project_open', { path: path.join(dir, 'missing.json') })).code).toBe('io_error');
    await writeFile(path.join(dir, 'bad.json'), '{nope');
    expect((await runError(s, 'project_open', { path: path.join(dir, 'bad.json') })).code).toBe('invalid_file');
  });

  it('project_save without any path → no_path', async () => {
    const s = sessionFor('blank_project');
    expect((await runError(s, 'project_save', {})).code).toBe('no_path');
  });

  it('project_summary / project_get', async () => {
    const s = sessionFor('feel_showcase');
    const sum = await run(s, 'project_summary', { includeEnemies: true });
    const w = s.project.weapons[0];
    expect(sum.weapons[0].moves.map((m: { id: string }) => m.id)).toEqual(w.moves.map((m) => m.id));
    const mv = await run(s, 'project_get', { kind: 'move', id: w.moves[0].id });
    expect(mv.move ?? mv.data ?? mv).toMatchObject({ id: w.moves[0].id });
    const e = await runError(s, 'project_get', { kind: 'move', id: 'nope' });
    expect(e.code).toBe('not_found');
  });

  it('project_history undo / redo / list', async () => {
    const s = sessionFor('blank_project');
    await run(s, 'project_update', { name: 'A' });
    await run(s, 'project_update', { name: 'B' });
    const u = await run(s, 'project_history', { action: 'undo', steps: 2 });
    expect(s.project.name).not.toBe('A');
    expect(u.redo ?? u.history?.redo).toBeDefined();
    await run(s, 'project_history', { action: 'redo' });
    expect(s.project.name).toBe('A');
    const l = await run(s, 'project_history', { action: 'list' });
    expect(JSON.stringify(l)).toContain('redo');
  });
});
