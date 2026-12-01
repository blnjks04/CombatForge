/**
 * Everything a tool writes goes through the same sanitizers as a loaded project file (`lib/projectIO`:
 * `normalizeMove`, `normalizeProject`, which clamp to `FEEL_LIMITS`), plus the rules the editors apply on top
 * (frame ranges inside the move, project-wide unique ids, links to existing moves). The caller is told what changed:
 * every function here returns `Adjustment`s computed by diffing what the caller asked for with what was stored.
 */
import type {
  CombatProject,
  EnemyProfile,
  FeelOptions,
  HurtboxVolume,
  MoveData,
  PlayerStats,
  WeaponArchetype,
} from '../types/combat';
import { PROJECT_SCHEMA_VERSION } from '../types/combat';
import { normalizeMove, normalizeProject } from '../lib/projectIO';
import { createId } from '../lib/id';

/** One difference between the value a caller sent and the value that was stored. */
export interface Adjustment {
  /** e.g. `hitstop.attackerFrames`, `windows[win_ab12].endFrame`, `feedbackCues[2].hitboxId`. */
  path: string;
  /** What the caller sent (absent = the caller did not send this field). */
  from?: unknown;
  /** What was stored (absent = the field was dropped). */
  to?: unknown;
  /** clamped / dropped / defaulted / renamed_id / cleanup ... */
  note: string;
}

const MAX_ADJUSTMENTS = 60;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const sameScalar = (a: unknown, b: unknown) => Object.is(a, b) || (typeof a === 'number' && typeof b === 'number' && a === b);

function hasIds(list: unknown[]): boolean {
  return list.length > 0 && list.every((x) => isObj(x) && typeof x.id === 'string');
}

/**
 * Lists how `stored` differs from `sent`, only for what `sent` contains (fields the caller did not send are not
 * reported, except missing sub-fields of an object the caller sent, reported as `defaulted` when `reportDefaults`).
 * Array elements are matched by `id` when every element has one, else by index.
 */
export function diffSent(sent: unknown, stored: unknown, path = '', out: Adjustment[] = [], reportDefaults = true): Adjustment[] {
  if (out.length >= MAX_ADJUSTMENTS) return out;
  // undefined = not sent; null = "clear this field" (the tools delete it), nothing to compare
  if (sent === undefined || sent === null) return out;
  if (isObj(sent)) {
    if (!isObj(stored)) {
      out.push({ path, from: sent, to: stored, note: stored === undefined ? 'dropped' : 'replaced' });
      return out;
    }
    for (const [k, v] of Object.entries(sent)) {
      if (v === undefined || v === null) continue;
      const p = path ? `${path}.${k}` : k;
      if (!(k in stored) || stored[k] === undefined) {
        out.push({ path: p, from: v, note: 'dropped (unknown field, invalid value or dangling reference)' });
        continue;
      }
      diffSent(v, stored[k], p, out, reportDefaults);
    }
    if (reportDefaults && path) {
      for (const [k, v] of Object.entries(stored)) {
        if (k === 'id' || k in sent) continue;
        out.push({ path: `${path}.${k}`, to: v, note: 'defaulted' });
      }
    }
    return out;
  }
  if (Array.isArray(sent)) {
    if (!Array.isArray(stored)) {
      out.push({ path, from: sent, to: stored, note: stored === undefined ? 'dropped' : 'replaced' });
      return out;
    }
    if (hasIds(sent)) {
      const byId = new Map<string, unknown>();
      for (const x of stored) if (isObj(x) && typeof x.id === 'string') byId.set(x.id, x);
      for (const x of sent as Record<string, unknown>[]) {
        const id = x.id as string;
        const p = `${path}[${id}]`;
        if (!byId.has(id)) out.push({ path: p, from: x, note: 'dropped (invalid entry, duplicate or dangling reference)' });
        else diffSent(x, byId.get(id), p, out, reportDefaults);
      }
      return out;
    }
    if (sent.length !== stored.length && sent.every((x) => !isObj(x))) {
      out.push({ path, from: sent, to: stored, note: 'changed' });
      return out;
    }
    sent.forEach((x, i) => {
      const p = `${path}[${i}]`;
      if (i >= stored.length) out.push({ path: p, from: x, note: 'dropped (invalid entry)' });
      else diffSent(x, stored[i], p, out, reportDefaults && isObj(x));
    });
    return out;
  }
  if (!sameScalar(sent, stored)) out.push({ path, from: sent, to: stored, note: typeof sent === typeof stored ? 'clamped / rounded' : 'replaced (wrong type)' });
  return out;
}

// ----------------------------------------------------------------------------- ids

/** Every id in the project (weapons, moves and their parts, routes, enemies, patterns, hurtboxes), optionally minus one move. */
export function collectProjectIds(project: CombatProject, skipMoveId?: string): Set<string> {
  const ids = new Set<string>();
  for (const w of project.weapons) {
    ids.add(w.id);
    for (const r of w.comboRoutes) ids.add(r.id);
    for (const m of w.moves) {
      if (m.id === skipMoveId) continue;
      for (const id of moveIds(m)) ids.add(id);
    }
  }
  for (const e of project.enemies) {
    ids.add(e.id);
    for (const p of e.patterns ?? []) ids.add(p.id);
    for (const h of e.hurtboxes ?? []) ids.add(h.id);
  }
  for (const h of project.playerHurtboxes ?? []) ids.add(h.id);
  return ids;
}

function moveIds(m: MoveData): string[] {
  return [
    m.id,
    ...m.windows.map((x) => x.id),
    ...m.hitboxes.map((x) => x.id),
    ...m.nextCombos.map((x) => x.id),
    ...(m.rootMotion ?? []).map((x) => x.id),
    ...(m.feedbackCues ?? []).map((x) => x.id),
    ...(m.animSpeed ?? []).map((x) => x.id),
    ...(m.hurtboxWindows ?? []).map((x) => x.id),
  ];
}

const ID_PREFIX = { windows: 'win', hitboxes: 'hb', nextCombos: 'lnk', rootMotion: 'rm', feedbackCues: 'cue', animSpeed: 'as', hurtboxWindows: 'hbw' } as const;

/**
 * Gives every id of `move` that is already used elsewhere in the project (or twice inside the move) a fresh one,
 * remapping cue `hitboxId` filters to renamed hitboxes. Mutates `move`; returns the renames.
 */
export function ensureUniqueMoveIds(move: MoveData, taken: Set<string>): Adjustment[] {
  const out: Adjustment[] = [];
  const used = new Set(taken);
  const fresh = (prefix: string, id: string, path: string): string => {
    if (!used.has(id)) {
      used.add(id);
      return id;
    }
    const next = createId(prefix);
    used.add(next);
    out.push({ path, from: id, to: next, note: 'renamed_id (id already used in the project)' });
    return next;
  };
  move.id = fresh('mv', move.id, 'id');
  const hbMap = new Map<string, string>();
  for (const key of Object.keys(ID_PREFIX) as (keyof typeof ID_PREFIX)[]) {
    const list = move[key] as { id: string }[] | undefined;
    if (!list) continue;
    for (const item of list) {
      const before = item.id;
      item.id = fresh(ID_PREFIX[key], item.id, `${key}[${before}].id`);
      if (key === 'hitboxes' && before !== item.id) hbMap.set(before, item.id);
    }
  }
  if (hbMap.size) for (const c of move.feedbackCues ?? []) if (c.hitboxId && hbMap.has(c.hitboxId)) c.hitboxId = hbMap.get(c.hitboxId);
  return out;
}

// ----------------------------------------------------------------------------- frame ranges

const clampTo = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/**
 * Pulls the legacy frame ranges of a move (windows, hitboxes, root motion, cue frames, link cancel frames) into the
 * move, as the inspector / timeline editors do when they write (`projectIO` keeps stale in-range values of loaded
 * files on purpose so the validator can report them; a tool write is an editor write). v3 ranges are already
 * clamped strictly by `normalizeMove`. Mutates `move`; returns what changed.
 */
export function clampLegacyRanges(move: MoveData): Adjustment[] {
  const out: Adjustment[] = [];
  const last = Math.max(0, move.totalFrames - 1);
  const range = (r: { id: string; startFrame: number; endFrame: number }, key: string) => {
    const s = clampTo(Math.min(r.startFrame, r.endFrame), 0, last);
    const e = clampTo(Math.max(r.startFrame, r.endFrame), s, last);
    if (s !== r.startFrame || e !== r.endFrame) {
      out.push({ path: `${key}[${r.id}]`, from: [r.startFrame, r.endFrame], to: [s, e], note: `clamped into the move (frames 0..${last})` });
      r.startFrame = s;
      r.endFrame = e;
    }
  };
  for (const w of move.windows) range(w, 'windows');
  for (const h of move.hitboxes) range(h, 'hitboxes');
  for (const r of move.rootMotion ?? []) range(r, 'rootMotion');
  for (const c of move.feedbackCues ?? []) {
    const f = clampTo(c.frame, 0, last);
    if (f !== c.frame) {
      out.push({ path: `feedbackCues[${c.id}].frame`, from: c.frame, to: f, note: `clamped into the move (frames 0..${last})` });
      c.frame = f;
    }
  }
  for (const l of move.nextCombos) {
    if (typeof l.cancelFrame !== 'number') continue;
    const c = clampTo(l.cancelFrame, 1, move.totalFrames);
    if (c !== l.cancelFrame) {
      out.push({ path: `nextCombos[${l.id}].cancelFrame`, from: l.cancelFrame, to: c, note: `clamped to 1..${move.totalFrames}` });
      l.cancelFrame = c;
    }
  }
  return out;
}

/**
 * Drops links whose target move does not exist in `project`, and later duplicates (same target + input), which the
 * store's `addComboLink` refuses. Mutates `move`.
 */
export function cleanLinks(move: MoveData, project: CombatProject, extraMoveIds: readonly string[] = []): Adjustment[] {
  const out: Adjustment[] = [];
  const exists = new Set([...project.weapons.flatMap((w) => w.moves.map((m) => m.id)), ...extraMoveIds, move.id]);
  const seen = new Set<string>();
  move.nextCombos = move.nextCombos.filter((l) => {
    if (!exists.has(l.targetMoveId)) {
      out.push({ path: `nextCombos[${l.id}]`, from: l.targetMoveId, note: 'dropped (target move does not exist)' });
      return false;
    }
    const key = `${l.targetMoveId}|${l.input}`;
    if (seen.has(key)) {
      out.push({ path: `nextCombos[${l.id}]`, from: key, note: 'dropped (duplicate link: same target and input)' });
      return false;
    }
    seen.add(key);
    return true;
  });
  return out;
}

// ----------------------------------------------------------------------------- whole entities

export interface Sanitized<T> {
  value: T;
  adjustments: Adjustment[];
}

/**
 * A move as a tool may store it: `normalizeMove` (file rules, FEEL_LIMITS), legacy ranges pulled into the move, ids
 * unique project-wide, links to existing moves only. `sent` = what the caller asked for (for the report); `candidate`
 * = the full move before sanitizing (sent merged over the existing move or the new-move template).
 */
export function sanitizeMove(
  candidate: unknown,
  sent: unknown,
  project: CombatProject,
  opts: { replacingMoveId?: string; extraMoveIds?: readonly string[]; reportDefaults?: boolean } = {},
): Sanitized<MoveData> {
  const plain = JSON.parse(JSON.stringify(candidate ?? null)) as unknown;
  const move = normalizeMove(plain);
  if (!move) throw new Error('move must be an object');
  const extra: Adjustment[] = [];
  const renames = ensureUniqueMoveIds(move, collectProjectIds(project, opts.replacingMoveId));
  extra.push(...renames);
  extra.push(...clampLegacyRanges(move));
  extra.push(...cleanLinks(move, project, opts.extraMoveIds));
  // the stored value must be a fixed point of the file sanitizer (contract §3)
  const final = normalizeMove(JSON.parse(JSON.stringify(move))) as MoveData;
  // compare the caller's data under the renamed ids, so a rename is reported once (as renamed_id), not as a drop
  let sentText = JSON.stringify(stripUndefined(sent) ?? null);
  for (const r of renames) sentText = sentText.split(JSON.stringify(r.from)).join(JSON.stringify(r.to));
  const fromSent = diffSent(JSON.parse(sentText), final, '', [], opts.reportDefaults ?? true);
  return { value: final, adjustments: mergeAdjustments(fromSent, extra) };
}

/** Sanitizes one enemy with the file rules (`normalizeProject` on a one-enemy project). */
export function sanitizeEnemy(candidate: unknown, sent: unknown): Sanitized<EnemyProfile> {
  const res = normalizeProject({ version: PROJECT_SCHEMA_VERSION, weapons: [], enemies: [JSON.parse(JSON.stringify(candidate))] });
  if (!res.ok || !res.project.enemies[0]) throw new Error('enemy must be an object');
  const value = res.project.enemies[0];
  return { value, adjustments: diffSent(stripUndefined(sent), value) };
}

/** Sanitizes weapon header fields (name, category, ...) with the file rules; `moves` / `comboRoutes` are not touched. */
export function sanitizeWeaponFields(candidate: Omit<WeaponArchetype, 'moves' | 'comboRoutes'>, sent: unknown): Sanitized<Omit<WeaponArchetype, 'moves' | 'comboRoutes'>> {
  const res = normalizeProject({ version: PROJECT_SCHEMA_VERSION, weapons: [{ ...JSON.parse(JSON.stringify(candidate)), moves: [], comboRoutes: [] }], enemies: [] });
  if (!res.ok || !res.project.weapons[0]) throw new Error('weapon must be an object');
  const { moves: _m, comboRoutes: _r, ...value } = res.project.weapons[0];
  void _m;
  void _r;
  return { value, adjustments: diffSent(stripUndefined(sent), value) };
}

export interface ProjectSettings {
  name: string;
  player: PlayerStats;
  feelOptions?: FeelOptions;
  playerHurtboxes?: HurtboxVolume[];
}

/** Sanitizes the project-level settings (name, player stats + guard, feel options, player hurtboxes) with the file rules. */
export function sanitizeProjectSettings(candidate: ProjectSettings, sent: unknown): Sanitized<ProjectSettings> {
  const res = normalizeProject({ version: PROJECT_SCHEMA_VERSION, weapons: [], enemies: [], ...JSON.parse(JSON.stringify(candidate)) });
  if (!res.ok) throw new Error(res.error);
  const p = res.project;
  const value: ProjectSettings = { name: p.name, player: p.player };
  if (p.feelOptions) value.feelOptions = p.feelOptions;
  if (p.playerHurtboxes) value.playerHurtboxes = p.playerHurtboxes;
  return { value, adjustments: diffSent(stripUndefined(sent), value) };
}

/** Removes `undefined` values (they mean "not sent"); keeps `null` (it means "clear"). */
export function stripUndefined<T>(v: T): T {
  return v === undefined ? v : (JSON.parse(JSON.stringify(v, (_k, x) => (x === null ? null : x))) as T);
}

function mergeAdjustments(a: Adjustment[], b: Adjustment[]): Adjustment[] {
  const seen = new Set<string>();
  const out: Adjustment[] = [];
  for (const x of [...b, ...a]) {
    const key = `${x.path}|${JSON.stringify(x.to)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(x);
    if (out.length >= MAX_ADJUSTMENTS) break;
  }
  return out;
}

/** Fresh ids for every pattern / hurtbox of a duplicated enemy (as `duplicateEnemy` in the store). */
export function freshEnemyChildIds(e: EnemyProfile): void {
  if (e.patterns) e.patterns = e.patterns.map((p) => ({ ...p, id: createId('pat') }));
  if (e.hurtboxes) e.hurtboxes = e.hurtboxes.map((h) => ({ ...h, id: createId('hurt') }));
}
