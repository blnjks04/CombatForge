/**
 * The MCP server's in-memory project (Phase 5, docs/phase5-contract.md §3): one `CombatProject`, immer edits, an
 * undo / redo history and open / save through `lib/projectIO`, so files are interchangeable with the web app's
 * Save / Load (including the v1 / v2 → v3 migration).
 *
 * Design: the session works on pure functions, not on `useCombatStore`. The store module also carries browser state
 * (autosave in localStorage, downloads, toasts, playback / selection UI) and its history coalesces by wall-clock time.
 * The editing rules the store owns (id creation, cleaning links and routes when a move is removed, refusing to delete
 * the last weapon / enemy, ...) are mirrored in `editRules.ts`, and `editRules.test.ts` runs the same edits through
 * the store and through these rules and compares the resulting projects.
 */
import { freeze as immerFreeze, produce } from 'immer';
import type { CombatProject } from '../types/combat';
import { HISTORY_LIMIT } from '../lib/constants';
import { parseProjectJSON, sanitizeSelection, serializeProject, type ParseResult } from '../lib/projectIO';
import { DEFAULT_PRESET_ID, createDefaultProject, getPresetById } from '../data/presets/defaultPresets';
import type { StudioSession } from './toolkit';

export interface HistoryStep {
  label: string;
  project: CombatProject;
}

export interface SessionHistory {
  /** Labels of the steps `undo` would revert, most recent last. */
  undo: string[];
  /** Labels of the steps `redo` would re-apply, next one last. */
  redo: string[];
}

/** `StudioSession` plus what the project / save tools need (history labels, the saved revision). */
export class McpStudioSession implements StudioSession {
  private _project: CombatProject;
  private _path: string | null;
  private _revision = 0;
  private _savedRevision = 0;
  private past: HistoryStep[] = [];
  private future: HistoryStep[] = [];
  private readonly historyLimit: number;

  constructor(project: CombatProject, path: string | null = null, opts: { historyLimit?: number } = {}) {
    this._project = freeze(sanitizeSelection(project));
    this._path = path;
    this.historyLimit = Math.max(1, opts.historyLimit ?? HISTORY_LIMIT);
  }

  get project(): CombatProject {
    return this._project;
  }

  get projectPath(): string | null {
    return this._path;
  }

  get revision(): number {
    return this._revision;
  }

  /** True when the project changed since it was loaded / last saved. */
  get dirty(): boolean {
    return this._revision !== this._savedRevision;
  }

  get history(): SessionHistory {
    return { undo: this.past.map((s) => s.label), redo: this.future.map((s) => s.label) };
  }

  /**
   * One undo step. A recipe that changes nothing records no step and keeps the revision. A recipe that throws leaves
   * the project untouched (immer discards the draft) and the error propagates.
   */
  mutate<T>(label: string, recipe: (draft: CombatProject) => T): T {
    let out: T = undefined as T;
    const next = produce(this._project, (d) => {
      out = recipe(d as CombatProject);
    });
    if (next !== this._project) {
      this.past.push({ label, project: this._project });
      if (this.past.length > this.historyLimit) this.past.splice(0, this.past.length - this.historyLimit);
      this.future = [];
      this._project = next;
      this._revision++;
    }
    return out;
  }

  load(project: CombatProject, path: string | null = null): void {
    this._project = freeze(sanitizeSelection(project));
    this._path = path;
    this.past = [];
    this.future = [];
    this._revision++;
    this._savedRevision = this._revision;
  }

  undo(): boolean {
    const step = this.past.pop();
    if (!step) return false;
    this.future.push({ label: step.label, project: this._project });
    this._project = step.project;
    this._revision++;
    return true;
  }

  redo(): boolean {
    const step = this.future.pop();
    if (!step) return false;
    this.past.push({ label: step.label, project: this._project });
    this._project = step.project;
    this._revision++;
    return true;
  }

  /** Records that the current project was written to `path` (it becomes the default save path). */
  markSaved(path: string): void {
    this._path = path;
    this._savedRevision = this._revision;
  }

  /** The project file text, exactly what the web app's Save writes. */
  serialize(): string {
    return serializeProject(this._project);
  }

  /**
   * Parses a project file with the web app's rules (`parseProjectJSON`: tolerant normalization, v1 / v2 migration).
   * Like the store's import, a project without any weapon is refused. Does not load it.
   */
  /** A session on a fresh project built from a preset (`data/presets`); falls back to the default preset. */
  static fromPreset(presetId: string = 'blank_project'): McpStudioSession {
    const preset = getPresetById(presetId) ?? getPresetById(DEFAULT_PRESET_ID);
    return new McpStudioSession(preset ? preset.build() : createDefaultProject());
  }

  static parse(text: string): ParseResult {
    const res = parseProjectJSON(text);
    if (res.ok && res.project.weapons.length === 0) return { ok: false, error: '무기가 하나도 없는 프로젝트입니다. (The project has no weapon.)' };
    return res;
  }
}

/** Deep-freezes the project the way immer does with its results, so nobody can mutate it outside `mutate`. */
function freeze(project: CombatProject): CombatProject {
  return immerFreeze(project, true);
}

/** The session the tools were given, when it is the server's own (history / save bookkeeping), else null. */
export function asMcpSession(session: StudioSession): McpStudioSession | null {
  return session instanceof McpStudioSession ? session : null;
}
