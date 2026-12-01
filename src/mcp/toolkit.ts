/**
 * MCP tool contract (Phase 5, see docs/phase5-contract.md §3).
 *
 * Every tool module under `src/mcp/tools/` exports `tools: ToolDef[]` built with `defineTool`. The server
 * (`src/mcp/server.ts`, worker A) registers all of them; tool modules never import the server or the MCP SDK.
 *
 * Frozen for Phase 5-1: ask the orchestrator before changing a signature in this file.
 */
import type { z } from 'zod';
import type { CombatProject } from '../types/combat';

/** The one project the MCP server is working on. Implemented by worker A (`src/mcp/session.ts`). */
export interface StudioSession {
  /** Current project. Treat it as immutable: change it only through `mutate` / `load`. */
  readonly project: CombatProject;
  /** Absolute path of the file the project was opened from / last saved to, or null. */
  readonly projectPath: string | null;
  /** Increases by one on every change (mutate, load, undo, redo). Echo it in tool results. */
  readonly revision: number;
  /**
   * Edit the project with an immer recipe. One call = one undo step. Returns what the recipe returns.
   * The recipe must leave the project valid for `normalizeProject` (ids unique, ranges inside the move, ...).
   */
  mutate<T>(label: string, recipe: (draft: CombatProject) => T): T;
  /** Replace the whole project (open file, preset, import). Clears the undo history. */
  load(project: CombatProject, path?: string | null): void;
  undo(): boolean;
  redo(): boolean;
}

export interface ToolContext {
  session: StudioSession;
  /** Resolve a path given by the caller: absolute paths are kept, relative ones resolve against the server's cwd. */
  resolvePath(path: string): string;
}

/**
 * A tool failure the caller can act on (bad id, value out of range, file missing). The server reports it as an MCP
 * tool error (`isError: true`) with `code` and `message`. Anything else that is thrown is reported as `internal`.
 */
export class ToolError extends Error {
  readonly code: string;
  readonly details?: unknown;
  constructor(code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ToolError';
    this.code = code;
    this.details = details;
  }
}

export interface ToolDef<Shape extends z.ZodRawShape = z.ZodRawShape> {
  /** snake_case with the area prefix: project_ / move_ / analyze_ / sim_ / duel_ / validate_ / baseline_ / trace_ / motion_ / ue_ / pipeline_. */
  name: string;
  /** Short human title. */
  title: string;
  /**
   * Written for an AI agent that has never seen the studio: what the tool does, when to call it, the unit of every
   * number (frames and ticks are 60 Hz; meters; degrees; percent) and what the result fields mean.
   */
  description: string;
  /** zod raw shape of the arguments (`{ moveId: z.string(), ... }`). Use `.describe()` on every field. */
  input: Shape;
  /** True when the tool never changes the project or the disk. */
  readOnly?: boolean;
  /**
   * Returns a JSON-serializable value (plain objects, arrays, numbers, strings, booleans, null). Numbers must come from
   * the shared libs in `src/lib` / the feature engines, never from a re-implementation, so the web UI shows the same.
   */
  handler(args: z.infer<z.ZodObject<Shape>>, ctx: ToolContext): unknown | Promise<unknown>;
}

/** Identity helper that infers the argument type from the shape. */
export function defineTool<Shape extends z.ZodRawShape>(def: ToolDef<Shape>): ToolDef<Shape> {
  return def;
}

/** What a tool module exports. */
export type ToolModule = readonly ToolDef<any>[]; // eslint-disable-line @typescript-eslint/no-explicit-any
