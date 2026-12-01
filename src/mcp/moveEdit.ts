/**
 * Builds the next version of a move from a field patch and item operations (pure; the tools sanitize the result with
 * `sanitizeMove` and write it with `replaceMove`). The rules follow the web editors:
 * - `totalFrames` goes through `retimeFromSnapshot` (the inspector's Total frames field: ranges follow / are clamped);
 * - v3 objects (hitstop, hitReaction, charge, targeting, targeting.warp, clipBinding) MERGE into the current value or
 *   into the factory default the editor writes when the feature is switched on (`createHitstopSettings(move)`, ...);
 * - `null` deletes an optional field (back to the legacy behaviour); arrays are replaced as a whole;
 * - item ops add / update / remove single windows, hitboxes, links, cues, ... by id (new items start from the same
 *   factory defaults as the editor's "add" buttons); removing a hitbox drops cue filters on it (store.removeHitbox).
 */
import type { MoveData } from '../types/combat';
import {
  createAnimSpeedSegment,
  createChargeSettings,
  createComboLink,
  createFeedbackCue,
  createHitReaction,
  createHitbox,
  createHitstopSettings,
  createHurtboxWindow,
  createRootMotionSegment,
  createTargetingSettings,
  createWarpSettings,
  createWindow,
} from '../lib/factories';
import { retimeFromSnapshot } from '../lib/phaseEdit';
import { ToolError } from './toolkit';
import { removeHitbox } from './editRules';
import type { Adjustment } from './sanitize';

export const ITEM_COLLECTIONS = ['windows', 'hitboxes', 'nextCombos', 'feedbackCues', 'rootMotion', 'animSpeed', 'hurtboxWindows'] as const;
export type ItemCollection = (typeof ITEM_COLLECTIONS)[number];

export interface ItemOp {
  collection: ItemCollection;
  op: 'add' | 'update' | 'remove';
  id?: string;
  value?: Record<string, unknown>;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Merges `patch` into `base`; `null` values delete keys (nested objects merge one level deeper for targeting.warp). */
function mergeObject(base: Obj, patch: Obj): Obj {
  const out: Obj = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    if (v === null) delete out[k];
    else out[k] = v;
  }
  return out;
}

/** The factory default an editor writes when a v3 object is switched on. */
function objectDefault(field: string, move: MoveData): Obj | null {
  switch (field) {
    case 'hitstop':
      return { ...createHitstopSettings(move) };
    case 'hitReaction':
      return { ...createHitReaction() };
    case 'charge':
      return { ...createChargeSettings() };
    case 'targeting':
      return { ...createTargetingSettings() };
    case 'clipBinding':
    case 'graphPosition':
      return {};
    default:
      return null;
  }
}

export interface PatchResult {
  move: MoveData;
  /** Ids of items added by item ops, in op order. */
  createdIds: string[];
  /** Side effects of the edit rules (cue filters dropped with a hitbox, ...). */
  cleanup: Adjustment[];
  /** What the caller sent, shaped like the move, for the adjustment report. */
  sent: Obj;
}

export function applyMovePatch(original: MoveData, patch: Obj | undefined, items: readonly ItemOp[] | undefined): PatchResult {
  let move = JSON.parse(JSON.stringify(original)) as MoveData;
  const sent: Obj = {};
  const cleanup: Adjustment[] = [];
  const createdIds: string[] = [];
  const p: Obj = { ...(patch ?? {}) };
  if ('id' in p) {
    cleanup.push({ path: 'id', from: p.id, to: original.id, note: 'ignored (a move id cannot change; duplicate the move instead)' });
    delete p.id;
  }
  if (p.totalFrames !== undefined && p.totalFrames !== null) {
    const n = Number(p.totalFrames);
    if (!Number.isFinite(n)) throw new ToolError('invalid_argument', 'totalFrames must be a number (1..600).');
    move = retimeFromSnapshot(move, n);
    sent.totalFrames = p.totalFrames;
    delete p.totalFrames;
  }
  const m = move as unknown as Obj;
  for (const [k, v] of Object.entries(p)) {
    if (v === undefined) continue;
    if (v === null) {
      delete m[k];
      continue;
    }
    sent[k] = v;
    const def = objectDefault(k, move);
    if (def && isObj(v)) {
      const base = isObj(m[k]) ? (m[k] as Obj) : def;
      const merged = mergeObject(base, v);
      if (k === 'targeting' && isObj(v.warp)) {
        const wBase = isObj((base as Obj).warp) ? ((base as Obj).warp as Obj) : { ...createWarpSettings() };
        merged.warp = mergeObject(wBase, v.warp);
      }
      m[k] = merged;
    } else {
      m[k] = v;
    }
  }
  for (const op of items ?? []) applyItemOp(move, op, sent, createdIds, cleanup);
  return { move, createdIds, cleanup, sent };
}

function newItem(move: MoveData, c: ItemCollection, value: Obj): Obj {
  const v = value as never;
  switch (c) {
    case 'windows': {
      const w = value as { type?: unknown; startFrame?: unknown; endFrame?: unknown };
      if (typeof w.type !== 'string') throw new ToolError('invalid_argument', 'A new window needs value.type (e.g. "attack_cancel") and startFrame / endFrame.');
      const s = Number(w.startFrame ?? 0);
      const e = Number(w.endFrame ?? s);
      return { ...createWindow(w.type as never, Math.round(Math.min(s, e)), Math.round(Math.max(s, e))), ...value, startFrame: Math.round(Math.min(s, e)), endFrame: Math.round(Math.max(s, e)) };
    }
    case 'hitboxes': {
      // store.addHitbox: named "Hitbox N", spans the first active window (else the whole move)
      const active = move.windows.filter((x) => x.type === 'active').sort((a, b) => a.startFrame - b.startFrame)[0];
      return { ...createHitbox({ name: `Hitbox ${move.hitboxes.length + 1}`, startFrame: active?.startFrame ?? 0, endFrame: active?.endFrame ?? Math.max(0, move.totalFrames - 1) }), ...value };
    }
    case 'nextCombos': {
      const l = value as { targetMoveId?: unknown; input?: unknown };
      if (typeof l.targetMoveId !== 'string') throw new ToolError('invalid_argument', 'A new link needs value.targetMoveId (and usually input).');
      return { ...createComboLink(l.targetMoveId, (typeof l.input === 'string' ? l.input : 'light') as never), ...value };
    }
    case 'feedbackCues':
      return { ...createFeedbackCue(v) };
    case 'rootMotion':
      return { ...createRootMotionSegment(v) };
    case 'animSpeed':
      return { ...createAnimSpeedSegment(v) };
    case 'hurtboxWindows':
      return { ...createHurtboxWindow(v) };
  }
}

function applyItemOp(move: MoveData, op: ItemOp, sent: Obj, createdIds: string[], cleanup: Adjustment[]): void {
  const m = move as unknown as Obj;
  const list = ((m[op.collection] as Obj[] | undefined) ?? []).slice();
  const sentList = ((sent[op.collection] as Obj[] | undefined) ?? []) as Obj[];
  const where = `${op.collection}${op.id ? `[${op.id}]` : ''}`;
  if (op.op === 'add') {
    if (!op.value) throw new ToolError('invalid_argument', `items: add to ${op.collection} needs value.`);
    const item = newItem(move, op.collection, op.value);
    list.push(item);
    m[op.collection] = list;
    createdIds.push(String(item.id));
    sentList.push({ ...op.value, id: item.id });
    sent[op.collection] = sentList;
    return;
  }
  if (!op.id) throw new ToolError('invalid_argument', `items: ${op.op} on ${op.collection} needs id.`);
  const idx = list.findIndex((x) => x.id === op.id);
  if (idx < 0) throw new ToolError('not_found', `${where} does not exist in move ${move.id}. Read the move with project_get to see its ids.`);
  if (op.op === 'remove') {
    if (op.collection === 'hitboxes') {
      const cues = removeHitbox(move, op.id);
      for (const c of cues) cleanup.push({ path: `feedbackCues[${c}].hitboxId`, from: op.id, note: 'cleanup (filter on the removed hitbox dropped: the cue now fires for any hitbox)' });
      return;
    }
    list.splice(idx, 1);
    m[op.collection] = list;
    return;
  }
  if (!op.value) throw new ToolError('invalid_argument', `items: update ${where} needs value.`);
  const { id: _ignored, ...rest } = op.value;
  void _ignored;
  list[idx] = mergeObject(list[idx], rest);
  m[op.collection] = list;
  sentList.push({ ...rest, id: op.id });
  sent[op.collection] = sentList;
}
