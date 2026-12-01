/**
 * CombatForge MCP server (Phase 5, docs/phase5-contract.md §3): a thin stdio shell over the studio code.
 *
 * Registers every `ToolDef` of the registry (`./tools/index.ts`) on an `McpServer`. Results go out as compact JSON
 * text plus `structuredContent`; a `ToolError` becomes an MCP tool error carrying its code and message. Only the MCP
 * protocol is written to stdout: console output of the studio code is redirected to stderr.
 *
 * Run: `npm run mcp:build && npm run mcp` (bundle in dist-mcp/server.mjs, registered in .mcp.json as `combatforge`).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { ToolError, type ToolContext, type ToolDef } from './toolkit';
import { collectTools } from './tools/index';
import { McpStudioSession } from './session';
import { SERVER_INSTRUCTIONS } from './instructions';

export const SERVER_NAME = 'combatforge';
export const SERVER_VERSION = '1.0.0';

export interface StudioServerOptions {
  /** Base for relative paths. Default: process.cwd(). */
  cwd?: string;
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** JSON round trip: drops undefined, turns -0 into 0, refuses non-finite numbers silently (null). */
function toJson(value: unknown): { text: string; data: unknown } {
  const text = JSON.stringify(value === undefined ? null : value, (_k, v) => (typeof v === 'number' && !Number.isFinite(v) ? null : v));
  return { text, data: JSON.parse(text) };
}

export function toolResult(value: unknown): CallToolResult {
  const { text, data } = toJson(value);
  return { content: [{ type: 'text', text }], structuredContent: isPlainObject(data) ? data : { result: data } };
}

export function toolErrorResult(err: unknown): CallToolResult {
  const error =
    err instanceof ToolError
      ? { code: err.code, message: err.message, ...(err.details !== undefined ? { details: err.details } : {}) }
      : { code: 'internal', message: err instanceof Error ? err.message : String(err) };
  return { isError: true, content: [{ type: 'text', text: toJson({ error }).text }] };
}

/** Runs one tool handler and maps the outcome to an MCP result. Exported for tests. */
export async function callTool(def: ToolDef, args: unknown, ctx: ToolContext): Promise<CallToolResult> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return toolResult(await def.handler((args ?? {}) as any, ctx));
  } catch (err) {
    if (!(err instanceof ToolError)) console.error(`[combatforge-mcp] ${def.name} failed:`, err);
    return toolErrorResult(err);
  }
}

/** Builds the server. Throws when the tool list has a duplicate / badly named tool (see `collectTools`). */
export function createStudioServer(session: McpStudioSession, tools: ToolDef[] = collectTools(), opts: StudioServerOptions = {}): McpServer {
  const names = new Set<string>();
  for (const t of tools) {
    if (names.has(t.name)) throw new Error(`CombatForge MCP: duplicate tool name "${t.name}".`);
    names.add(t.name);
  }
  const cwd = opts.cwd ?? process.cwd();
  const ctx: ToolContext = { session, resolvePath: (p: string) => path.resolve(cwd, p) };
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION }, { instructions: SERVER_INSTRUCTIONS, capabilities: { tools: {} } });
  for (const def of tools) {
    server.registerTool(
      def.name,
      {
        title: def.title,
        description: def.description,
        inputSchema: def.input,
        annotations: { title: def.title, readOnlyHint: !!def.readOnly, destructiveHint: false, openWorldHint: false },
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ((args: unknown) => callTool(def, args, ctx)) as any,
    );
  }
  return server;
}

/** Keeps stdout for the protocol: studio code that logs with console.log / info / debug writes to stderr instead. */
function redirectConsoleToStderr() {
  const toErr = (...a: unknown[]) => console.error(...a);
  console.log = toErr;
  console.info = toErr;
  console.debug = toErr;
}

export async function main(): Promise<void> {
  redirectConsoleToStderr();
  const session = McpStudioSession.fromPreset('blank_project');
  const server = createStudioServer(session);
  await server.connect(new StdioServerTransport());
  console.error(`[combatforge-mcp] ready (${SERVER_NAME} ${SERVER_VERSION}) on stdio`);
}

const isEntry = (() => {
  try {
    return !!process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();

if (isEntry) {
  main().catch((err) => {
    console.error('[combatforge-mcp] failed to start:', err);
    process.exit(1);
  });
}
