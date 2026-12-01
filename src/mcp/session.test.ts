import { describe, expect, it } from 'vitest';
import { serializeProject } from '../lib/projectIO';
import { PROJECT_SCHEMA_VERSION } from '../types/combat';
import { McpStudioSession, asMcpSession } from './session';
import { presetProject } from './testUtil';

describe('McpStudioSession', () => {
  it('starts frozen at revision 0, clean, with no history', () => {
    const s = McpStudioSession.fromPreset('soulslike_sample');
    expect(s.revision).toBe(0);
    expect(s.dirty).toBe(false);
    expect(s.projectPath).toBeNull();
    expect(s.history).toEqual({ undo: [], redo: [] });
    expect(Object.isFrozen(s.project)).toBe(true);
    expect(Object.isFrozen(s.project.weapons[0].moves[0].windows)).toBe(true);
    expect(() => {
      (s.project as { name: string }).name = 'x';
    }).toThrow();
  });

  it('fromPreset falls back to the default preset for an unknown id', () => {
    expect(McpStudioSession.fromPreset('nope').project.weapons.length).toBeGreaterThan(0);
  });

  it('mutate = one undo step, bumps the revision, returns the recipe value', () => {
    const s = McpStudioSession.fromPreset('soulslike_sample');
    const before = s.project;
    const out = s.mutate('rename', (d) => {
      d.name = 'Renamed';
      return 42;
    });
    expect(out).toBe(42);
    expect(s.project.name).toBe('Renamed');
    expect(before.name).not.toBe('Renamed');
    expect(s.revision).toBe(1);
    expect(s.dirty).toBe(true);
    expect(s.history.undo).toEqual(['rename']);
  });

  it('a recipe that changes nothing records no step', () => {
    const s = McpStudioSession.fromPreset('soulslike_sample');
    s.mutate('noop', () => undefined);
    expect(s.revision).toBe(0);
    expect(s.history.undo).toEqual([]);
  });

  it('a recipe that throws leaves the project untouched', () => {
    const s = McpStudioSession.fromPreset('soulslike_sample');
    const before = s.project;
    expect(() =>
      s.mutate('boom', (d) => {
        d.name = 'half';
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect(s.project).toBe(before);
    expect(s.revision).toBe(0);
  });

  it('undo / redo walk the history and a new edit clears redo', () => {
    const s = McpStudioSession.fromPreset('soulslike_sample');
    const original = s.project.name;
    s.mutate('a', (d) => void (d.name = 'A'));
    s.mutate('b', (d) => void (d.name = 'B'));
    expect(s.undo()).toBe(true);
    expect(s.project.name).toBe('A');
    expect(s.history).toEqual({ undo: ['a'], redo: ['b'] });
    expect(s.undo()).toBe(true);
    expect(s.project.name).toBe(original);
    expect(s.undo()).toBe(false);
    expect(s.redo()).toBe(true);
    expect(s.project.name).toBe('A');
    s.mutate('c', (d) => void (d.name = 'C'));
    expect(s.redo()).toBe(false);
    expect(s.history).toEqual({ undo: ['a', 'c'], redo: [] });
    expect(s.revision).toBe(6);
  });

  it('caps the history', () => {
    const s = new McpStudioSession(presetProject('blank_project'), null, { historyLimit: 3 });
    for (let i = 0; i < 6; i++) s.mutate(`e${i}`, (d) => void (d.name = `n${i}`));
    expect(s.history.undo).toEqual(['e3', 'e4', 'e5']);
  });

  it('load replaces the project, clears history and marks it saved', () => {
    const s = McpStudioSession.fromPreset('soulslike_sample');
    s.mutate('a', (d) => void (d.name = 'A'));
    s.load(presetProject('feel_showcase'), '/tmp/x.json');
    expect(s.history).toEqual({ undo: [], redo: [] });
    expect(s.projectPath).toBe('/tmp/x.json');
    expect(s.dirty).toBe(false);
    expect(s.revision).toBe(2);
  });

  it('serialize / parse round-trip is the web app format', () => {
    const s = McpStudioSession.fromPreset('feel_showcase');
    const text = s.serialize();
    expect(text).toBe(serializeProject(s.project));
    const res = McpStudioSession.parse(text);
    expect(res.ok).toBe(true);
    if (res.ok) expect(serializeProject(res.project)).toBe(text);
  });

  it('parse migrates v2 files and refuses a project without weapons', () => {
    const p = JSON.parse(serializeProject(presetProject('soulslike_sample')));
    const v2 = { ...p, version: 2 };
    const res = McpStudioSession.parse(JSON.stringify(v2));
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.project.version).toBe(PROJECT_SCHEMA_VERSION);
      expect(res.migratedFrom).toBe(2);
    }
    const none = McpStudioSession.parse(JSON.stringify({ ...p, weapons: [] }));
    expect(none.ok).toBe(false);
    expect(McpStudioSession.parse('{oops').ok).toBe(false);
  });

  it('markSaved sets the path and clears dirty; asMcpSession recognizes the class', () => {
    const s = McpStudioSession.fromPreset('blank_project');
    s.mutate('a', (d) => void (d.name = 'A'));
    s.markSaved('/tmp/a.json');
    expect(s.dirty).toBe(false);
    expect(s.projectPath).toBe('/tmp/a.json');
    expect(asMcpSession(s)).toBe(s);
  });
});
