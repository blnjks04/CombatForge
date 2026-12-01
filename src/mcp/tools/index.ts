/**
 * Registry of every MCP tool module (Phase 5, docs/phase5-contract.md §3). Worker A's modules plus the modules of the
 * baseline (B), unreal (C), trace (D), motion (E) and pipeline (F) workers; any of them may export zero or many tools.
 */
import type { ToolDef, ToolModule } from '../toolkit';
import { tools as project } from './project';
import { tools as edit } from './edit';
import { tools as frames } from './frames';
import { tools as analyze } from './analyze';
import { tools as sim } from './sim';
import { tools as duel } from './duel';
import { tools as validate } from './validate';
import { tools as baseline } from './baseline';
import { tools as unreal } from './unreal';
import { tools as trace } from './trace';
import { tools as motion } from './motion';
import { tools as pipeline } from './pipeline';

export interface NamedToolModule {
  module: string;
  tools: ToolModule;
}

export const TOOL_MODULES: readonly NamedToolModule[] = [
  { module: 'project', tools: project },
  { module: 'edit', tools: edit },
  { module: 'frames', tools: frames },
  { module: 'analyze', tools: analyze },
  { module: 'sim', tools: sim },
  { module: 'duel', tools: duel },
  { module: 'validate', tools: validate },
  { module: 'baseline', tools: baseline },
  { module: 'unreal', tools: unreal },
  { module: 'trace', tools: trace },
  { module: 'motion', tools: motion },
  { module: 'pipeline', tools: pipeline },
];

const NAME_RE = /^[a-z][a-z0-9]*(_[a-z0-9]+)+$/;

/**
 * Flattens the modules into one list. Throws (the server refuses to start) on a duplicate tool name, naming both
 * modules, or on a name that is not snake_case with an area prefix.
 */
export function collectTools(modules: readonly NamedToolModule[] = TOOL_MODULES): ToolDef[] {
  const seen = new Map<string, string>();
  const out: ToolDef[] = [];
  const problems: string[] = [];
  for (const m of modules) {
    for (const t of m.tools ?? []) {
      if (!t || typeof t.name !== 'string' || typeof t.handler !== 'function') {
        problems.push(`module "${m.module}" exports an invalid tool definition`);
        continue;
      }
      if (!NAME_RE.test(t.name)) problems.push(`tool "${t.name}" (module "${m.module}") is not snake_case with an area prefix (e.g. "move_update")`);
      const prev = seen.get(t.name);
      if (prev) problems.push(`duplicate tool name "${t.name}" in modules "${prev}" and "${m.module}"`);
      else seen.set(t.name, m.module);
      out.push(t);
    }
  }
  if (problems.length) throw new Error(`CombatForge MCP tool registry is invalid:\n- ${problems.join('\n- ')}`);
  return out;
}
