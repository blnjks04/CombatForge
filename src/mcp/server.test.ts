/** The MCP shell: tool registration, result / error mapping and the registry checks, over an in-memory transport. */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ToolError, defineTool, type ToolDef } from './toolkit';
import { TOOL_MODULES, collectTools } from './tools/index';
import { McpStudioSession } from './session';
import { SERVER_NAME, createStudioServer } from './server';
import { SERVER_INSTRUCTIONS } from './instructions';

async function connect(tools?: ToolDef[], session = McpStudioSession.fromPreset('feel_showcase')) {
  const server = createStudioServer(session, tools);
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1.0.0' });
  await Promise.all([server.connect(a), client.connect(b)]);
  return { client, server, session };
}

const text = (r: unknown) => JSON.parse((r as { content: { text: string }[] }).content[0].text);

describe('createStudioServer', () => {
  it('lists every registry tool with schema, annotations and the instructions', async () => {
    const { client } = await connect();
    expect(client.getServerVersion()?.name).toBe(SERVER_NAME);
    expect(client.getInstructions()).toBe(SERVER_INSTRUCTIONS);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(collectTools().map((t) => t.name).sort());
    const am = tools.find((t) => t.name === 'analyze_move')!;
    expect(am.annotations?.readOnlyHint).toBe(true);
    expect(am.inputSchema.required).toContain('moveId');
    expect(tools.find((t) => t.name === 'move_update')!.annotations?.readOnlyHint).toBe(false);
    for (const t of tools) {
      expect(t.description!.length).toBeGreaterThan(40);
      for (const [k, prop] of Object.entries((t.inputSchema.properties ?? {}) as Record<string, { description?: string }>))
        expect(prop.description, `${t.name}.${k} has no description`).toBeTruthy();
    }
  });

  it('returns JSON text + structuredContent and shares one session across calls', async () => {
    const { client, session } = await connect();
    const id = session.project.weapons[0].moves[0].id;
    const r = await client.callTool({ name: 'move_update', arguments: { moveId: id, patch: { baseDamage: 77 } } });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toEqual(text(r));
    expect(text(r).revision).toBe(1);
    expect(session.project.weapons[0].moves[0].baseDamage).toBe(77);
    const u = await client.callTool({ name: 'project_history', arguments: { action: 'undo' } });
    expect(u.isError).toBeFalsy();
    expect(session.project.weapons[0].moves[0].baseDamage).not.toBe(77);
  });

  it('maps ToolError to an MCP tool error with code and message', async () => {
    const { client } = await connect();
    const r = await client.callTool({ name: 'analyze_move', arguments: { moveId: 'nope' } });
    expect(r.isError).toBe(true);
    const body = text(r);
    expect(body.error.code).toBe('not_found');
    expect(body.error.message).toMatch(/Moves: /);
  });

  it('rejects arguments that fail the zod shape', async () => {
    const { client } = await connect();
    const r = await client.callTool({ name: 'duel_run', arguments: { fights: 999 } });
    expect(r.isError).toBe(true);
  });

  it('reports other exceptions as internal; arrays / scalars are wrapped in structuredContent', async () => {
    const boom = defineTool({ name: 'test_boom', title: 'b', description: 'throws', input: {}, handler: () => { throw new Error('kaput'); } });
    const list = defineTool({ name: 'test_list', title: 'l', description: 'array', input: { n: z.number().describe('n') }, readOnly: true, handler: (a) => [a.n, Infinity] });
    const err = defineTool({ name: 'test_err', title: 'e', description: 'tool error', input: {}, handler: () => { throw new ToolError('out_of_range', 'too big', { max: 3 }); } });
    const { client } = await connect([boom, list, err]);
    const b = await client.callTool({ name: 'test_boom', arguments: {} });
    expect(b.isError).toBe(true);
    expect(text(b).error).toEqual({ code: 'internal', message: 'kaput' });
    const l = await client.callTool({ name: 'test_list', arguments: { n: 2 } });
    expect(l.structuredContent).toEqual({ result: [2, null] });
    const e = await client.callTool({ name: 'test_err', arguments: {} });
    expect(text(e).error).toEqual({ code: 'out_of_range', message: 'too big', details: { max: 3 } });
  });

  it('works with zero tools', async () => {
    const { client } = await connect([]);
    expect(client.getServerCapabilities()).toBeDefined();
  });

  it('refuses duplicate tool names', () => {
    const t = defineTool({ name: 'test_dup', title: 't', description: 'd', input: {}, handler: () => null });
    expect(() => createStudioServer(McpStudioSession.fromPreset('blank_project'), [t, t])).toThrow(/duplicate tool name "test_dup"/);
  });
});

describe('collectTools (registry)', () => {
  it('the real registry is valid and has the core tools', () => {
    const names = collectTools().map((t) => t.name);
    for (const n of ['project_new', 'project_save', 'move_update', 'move_retime', 'move_recipe', 'analyze_move', 'sim_run', 'duel_run', 'validate_project'])
      expect(names).toContain(n);
    expect(TOOL_MODULES.map((m) => m.module)).toEqual(['project', 'edit', 'frames', 'analyze', 'sim', 'duel', 'validate', 'baseline', 'unreal', 'trace', 'motion', 'pipeline']);
  });

  it('names both modules on a duplicate and rejects bad names', () => {
    const t = defineTool({ name: 'move_x', title: 't', description: 'd', input: {}, handler: () => null });
    const bad = defineTool({ name: 'BadName', title: 't', description: 'd', input: {}, handler: () => null });
    expect(() => collectTools([{ module: 'a', tools: [t] }, { module: 'b', tools: [t] }])).toThrow(/duplicate tool name "move_x" in modules "a" and "b"/);
    expect(() => collectTools([{ module: 'a', tools: [bad] }])).toThrow(/not snake_case/);
    expect(collectTools([{ module: 'empty', tools: [] }])).toEqual([]);
  });
});
