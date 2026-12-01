/**
 * Phase 4 batch editing (pure): select moves across a project and preview an edit on each of them.
 * Nothing here touches the project; the caller applies `preview.moves` through ONE store action
 * (one undo step). Phase lengths go through lib/phaseEdit (ripple, every range stays valid).
 */
import type { CombatProject, MotionType, MoveData } from '../types/combat';
import { FEEL_LIMITS, NEW_HITSTOP } from './feelDefaults';
import { resolveHitReaction, resolveHitstop, resolveInputBuffer } from './hitFeel';
import { type PhaseName, getPhaseLength, resizePhase } from './phaseEdit';

// ------------------------------------------------------------------------------------ selection

export interface MoveFilter {
  /** Only these weapons (undefined / empty = all). */
  weaponIds?: readonly string[];
  /** Only these motion types (undefined / empty = all). */
  motionTypes?: readonly MotionType[];
  /** Only these move ids (undefined = all). */
  moveIds?: readonly string[];
  /** Case-insensitive LITERAL substring of the move name (no regex semantics). */
  nameIncludes?: string;
  /** Case-insensitive regular expression on the name; an invalid pattern falls back to a literal substring match. */
  nameRegex?: string;
  /** true = only moves with >= 1 hitbox, false = only moves without. */
  hasHitbox?: boolean;
  /** 'authored' = move.hitstop set, 'legacy' = not set. */
  hitstop?: 'authored' | 'legacy';
  /** true = only moves with an authored hitReaction, false = only without. */
  hasReaction?: boolean;
}

export interface MoveRef {
  weaponId: string;
  moveId: string;
}

/** Compiles the name filter; never throws. */
export function compileNameMatcher(filter: Pick<MoveFilter, 'nameIncludes' | 'nameRegex'>): (name: string) => boolean {
  const sub = filter.nameIncludes?.trim().toLowerCase();
  let re: RegExp | null = null;
  let literal: string | null = null;
  if (filter.nameRegex && filter.nameRegex.trim()) {
    try {
      re = new RegExp(filter.nameRegex, 'i');
    } catch {
      literal = filter.nameRegex.trim().toLowerCase();
    }
  }
  return (name: string) => {
    const n = name.toLowerCase();
    if (sub && !n.includes(sub)) return false;
    if (re && !re.test(name)) return false;
    if (literal !== null && !n.includes(literal)) return false;
    return true;
  };
}

/** Moves matching every given criterion, in project order (weapon order, then move order). */
export function selectMoves(project: Pick<CombatProject, 'weapons'>, filter: MoveFilter = {}): MoveRef[] {
  const nameOk = compileNameMatcher(filter);
  const out: MoveRef[] = [];
  for (const w of project.weapons) {
    if (filter.weaponIds && filter.weaponIds.length && !filter.weaponIds.includes(w.id)) continue;
    for (const m of w.moves) {
      if (filter.motionTypes && filter.motionTypes.length && !filter.motionTypes.includes(m.motionType)) continue;
      if (filter.moveIds && !filter.moveIds.includes(m.id)) continue;
      if (filter.hasHitbox !== undefined && m.hitboxes.length > 0 !== filter.hasHitbox) continue;
      if (filter.hitstop && (filter.hitstop === 'authored') !== !!m.hitstop) continue;
      if (filter.hasReaction !== undefined && !!m.hitReaction !== filter.hasReaction) continue;
      if (!nameOk(m.name)) continue;
      out.push({ weaponId: w.id, moveId: m.id });
    }
  }
  return out;
}

// ------------------------------------------------------------------------------------ edits

/** delta: value + x · set: x · percent: value × (1 + x/100) (e.g. +10 = 10% more, −50 = half). */
export type NumberEdit = { op: 'delta'; value: number } | { op: 'set'; value: number } | { op: 'percent'; value: number };

export interface BatchEdit {
  /** Phase lengths (frames), applied startup → active → recovery with resizePhase (ripple). */
  startup?: NumberEdit;
  active?: NumberEdit;
  recovery?: NumberEdit;
  /** Hitstop frames. On a legacy move an identical edit of both keeps it legacy (edits hitstopFrames); otherwise authored hitstop is created (freeze, no shake = legacy look). */
  hitstopAttacker?: NumberEdit;
  hitstopVictim?: NumberEdit;
  baseDamage?: NumberEdit;
  poiseDamage?: NumberEdit;
  staminaCost?: NumberEdit;
  /** Input buffer frames (absent field counts as 10). */
  inputBufferFrames?: NumberEdit;
  /** Hitstun frames; moves without an authored hit reaction are skipped (noted). */
  hitstunFrames?: NumberEdit;
}

export type BatchField =
  | 'totalFrames'
  | 'startup'
  | 'active'
  | 'recovery'
  | 'hitstopAttacker'
  | 'hitstopVictim'
  | 'baseDamage'
  | 'poiseDamage'
  | 'staminaCost'
  | 'inputBufferFrames'
  | 'hitstunFrames';

export interface BatchFieldDiff {
  field: BatchField;
  before: number | null;
  after: number | null;
}

export interface BatchRow {
  weaponId: string;
  moveId: string;
  name: string;
  changed: boolean;
  /** Only the fields whose value changed. */
  diffs: BatchFieldDiff[];
  /** Korean notes about skipped parts. */
  notes: string[];
  before: MoveData;
  after: MoveData;
}

export interface BatchPreview {
  rows: BatchRow[];
  /** New MoveData of every CHANGED move (same ids), to apply in one store action. */
  moves: MoveData[];
  changedCount: number;
}

/** Applies a NumberEdit to a number. */
export function applyNumberEdit(value: number, edit: NumberEdit): number {
  const x = Number.isFinite(edit.value) ? edit.value : 0;
  switch (edit.op) {
    case 'set':
      return x;
    case 'delta':
      return value + x;
    case 'percent':
      return value * (1 + x / 100);
  }
}

const round2 = (v: number) => Math.round(v * 100) / 100;
const frames = (v: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(v)));

function snapshot(m: MoveData): Record<BatchField, number | null> {
  const hs = resolveHitstop(m);
  const r = resolveHitReaction(m);
  return {
    totalFrames: m.totalFrames,
    startup: getPhaseLength(m, 'startup'),
    active: getPhaseLength(m, 'active'),
    recovery: getPhaseLength(m, 'recovery'),
    hitstopAttacker: hs.attackerFrames,
    hitstopVictim: hs.victimFrames,
    baseDamage: m.baseDamage,
    poiseDamage: m.poiseDamage,
    staminaCost: m.staminaCost,
    inputBufferFrames: resolveInputBuffer(m),
    hitstunFrames: r ? r.hitstunFrames : null,
  };
}

const sameEdit = (a?: NumberEdit, b?: NumberEdit) => !!a && !!b && a.op === b.op && a.value === b.value;

/** The edited copy of one move plus notes (pure). */
export function applyBatchEditToMove(move: MoveData, edit: BatchEdit): { move: MoveData; notes: string[] } {
  const notes: string[] = [];
  let m = structuredClone(move) as MoveData;
  for (const phase of ['startup', 'active', 'recovery'] as PhaseName[]) {
    const e = edit[phase];
    if (!e) continue;
    const cur = getPhaseLength(m, phase);
    if (cur === 0) {
      notes.push(`${phase} 구간 없음 — 건너뜀`);
      continue;
    }
    const next = Math.max(1, Math.round(applyNumberEdit(cur, e)));
    if (next !== cur) m = resizePhase(m, phase, next - cur);
    if (getPhaseLength(m, phase) !== next) notes.push(`${phase} 길이 제한으로 ${getPhaseLength(m, phase)}f`);
  }
  const HS = FEEL_LIMITS.hitstopFrames;
  if (edit.hitstopAttacker || edit.hitstopVictim) {
    if (!m.hitstop && edit.hitstopAttacker && sameEdit(edit.hitstopAttacker, edit.hitstopVictim)) {
      m.hitstopFrames = frames(applyNumberEdit(m.hitstopFrames, edit.hitstopAttacker), HS.min, HS.max);
    } else {
      const base = m.hitstop ?? {
        attackerFrames: m.hitstopFrames,
        victimFrames: m.hitstopFrames,
        mode: 'freeze' as const,
        slowScale: NEW_HITSTOP.slowScale,
        shakeAmplitude: 0,
        attackerShakeAmplitude: 0,
      };
      m.hitstop = {
        ...base,
        attackerFrames: edit.hitstopAttacker ? frames(applyNumberEdit(base.attackerFrames, edit.hitstopAttacker), HS.min, HS.max) : base.attackerFrames,
        victimFrames: edit.hitstopVictim ? frames(applyNumberEdit(base.victimFrames, edit.hitstopVictim), HS.min, HS.max) : base.victimFrames,
      };
    }
  }
  if (edit.baseDamage) m.baseDamage = Math.max(0, round2(applyNumberEdit(m.baseDamage, edit.baseDamage)));
  if (edit.poiseDamage) m.poiseDamage = Math.max(0, round2(applyNumberEdit(m.poiseDamage, edit.poiseDamage)));
  if (edit.staminaCost) m.staminaCost = Math.max(0, round2(applyNumberEdit(m.staminaCost, edit.staminaCost)));
  if (edit.inputBufferFrames) {
    const L = FEEL_LIMITS.inputBufferFrames;
    const cur = resolveInputBuffer(m);
    const next = frames(applyNumberEdit(cur, edit.inputBufferFrames), L.min, L.max);
    if (next !== cur || m.inputBufferFrames !== undefined) m.inputBufferFrames = next;
  }
  if (edit.hitstunFrames) {
    if (!m.hitReaction) notes.push('피격 리액션 없음 — 경직 편집 건너뜀');
    else {
      const L = FEEL_LIMITS.hitstunFrames;
      m.hitReaction = { ...m.hitReaction, hitstunFrames: frames(applyNumberEdit(m.hitReaction.hitstunFrames, edit.hitstunFrames), L.min, L.max) };
    }
  }
  return { move: m, notes };
}

/**
 * Preview of `edit` on the selected moves (refs, or bare move ids). Unknown ids are ignored.
 * Rows keep the selection order; `moves` holds only changed moves.
 */
export function previewBatch(
  project: Pick<CombatProject, 'weapons'>,
  selection: readonly (MoveRef | string)[],
  edit: BatchEdit,
): BatchPreview {
  const index = new Map<string, { weaponId: string; move: MoveData }>();
  for (const w of project.weapons) for (const m of w.moves) index.set(m.id, { weaponId: w.id, move: m });
  const rows: BatchRow[] = [];
  const seen = new Set<string>();
  for (const sel of selection) {
    const id = typeof sel === 'string' ? sel : sel.moveId;
    const hit = index.get(id);
    if (!hit || seen.has(id)) continue;
    seen.add(id);
    const { move: after, notes } = applyBatchEditToMove(hit.move, edit);
    const b = snapshot(hit.move);
    const a = snapshot(after);
    const diffs = (Object.keys(b) as BatchField[]).filter((k) => b[k] !== a[k]).map((k) => ({ field: k, before: b[k], after: a[k] }));
    const changed = JSON.stringify(after) !== JSON.stringify(hit.move);
    rows.push({ weaponId: hit.weaponId, moveId: id, name: hit.move.name, changed, diffs, notes, before: hit.move, after });
  }
  const moves = rows.filter((r) => r.changed).map((r) => r.after);
  return { rows, moves, changedCount: moves.length };
}
