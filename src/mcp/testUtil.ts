/**
 * Test helpers for the MCP tools (used by the *.test.ts files only): call a tool handler directly, with the arguments
 * parsed by its zod shape the way the server does, and the result passed through JSON like the wire.
 */
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { getPresetById } from '../data/presets/defaultPresets';
import type { CombatProject } from '../types/combat';
import { ToolError, type ToolContext, type ToolDef } from './toolkit';
import { collectTools } from './tools/index';
import { McpStudioSession } from './session';

const ALL = new Map(collectTools().map((t) => [t.name, t]));

export function toolDef(name: string): ToolDef {
  const t = ALL.get(name);
  if (!t) throw new Error(`no tool ${name}`);
  return t;
}

export function presetProject(id: string): CombatProject {
  const p = getPresetById(id);
  if (!p) throw new Error(`no preset ${id}`);
  return p.build();
}

export function sessionFor(presetOrProject: string | CombatProject = 'soulslike_sample'): McpStudioSession {
  return new McpStudioSession(typeof presetOrProject === 'string' ? presetProject(presetOrProject) : presetOrProject);
}

export function ctxFor(session: McpStudioSession, cwd: string = os.tmpdir()): ToolContext {
  return { session, resolvePath: (p) => path.resolve(cwd, p) };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

/** Calls a tool like the server: zod-parsed arguments, JSON round-tripped result. Throws ToolError as is. */
export async function run(session: McpStudioSession, name: string, args: Record<string, unknown> = {}, cwd?: string): Promise<Json> {
  const def = toolDef(name);
  const parsed = z.object(def.input).parse(args);
  const out = await def.handler(parsed, ctxFor(session, cwd));
  return out === undefined ? null : JSON.parse(JSON.stringify(out));
}

/** Calls a tool that must fail and returns its ToolError. */
export async function runError(session: McpStudioSession, name: string, args: Record<string, unknown> = {}): Promise<ToolError> {
  try {
    await run(session, name, args);
  } catch (e) {
    if (e instanceof ToolError) return e;
    throw e;
  }
  throw new Error(`${name} should have failed`);
}
