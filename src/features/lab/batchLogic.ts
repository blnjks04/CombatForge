/**
 * Feel Lab batch edit: form state → lib/batchEdit filter + edit, and flags for preview rows that
 * would be clamped or end up invalid (pure).
 */
import type { MotionType, MoveData } from '../../types/combat';
import {
  type BatchEdit,
  type BatchPreview,
  type MoveFilter,
  type NumberEdit,
  applyNumberEdit,
} from '../../lib/batchEdit';
import { FEEL_LIMITS } from '../../lib/feelDefaults';
import { MAX_TOTAL_FRAMES } from '../../lib/frames';
import { getPhaseLength } from '../../lib/phaseEdit';

export type BatchEditKey = keyof BatchEdit;
export type EditOp = NumberEdit['op'];

export const BATCH_EDIT_FIELDS: readonly { key: BatchEditKey; label: string; unit: string; defaultOp: EditOp; hint: string }[] = [
  { key: 'startup', label: 'Startup', unit: 'f', defaultOp: 'delta', hint: '선딜 길이 (뒤 구간이 함께 밀림)' },
  { key: 'active', label: 'Active', unit: 'f', defaultOp: 'delta', hint: '판정 길이' },
  { key: 'recovery', label: 'Recovery', unit: 'f', defaultOp: 'delta', hint: '후딜 길이' },
  { key: 'hitstopAttacker', label: 'Hitstop attacker', unit: 'f', defaultOp: 'delta', hint: '공격자 히트스톱' },
  { key: 'hitstopVictim', label: 'Hitstop victim', unit: 'f', defaultOp: 'delta', hint: '피격자 히트스톱' },
  { key: 'baseDamage', label: 'Damage', unit: '', defaultOp: 'percent', hint: '기본 데미지' },
  { key: 'poiseDamage', label: 'Poise', unit: '', defaultOp: 'percent', hint: '강인도 데미지' },
  { key: 'staminaCost', label: 'Stamina', unit: '', defaultOp: 'delta', hint: '스태미나 소모' },
  { key: 'inputBufferFrames', label: 'Input buffer', unit: 'f', defaultOp: 'delta', hint: '선입력 버퍼 (미작성 = 10f)' },
  { key: 'hitstunFrames', label: 'Hitstun', unit: 'f', defaultOp: 'delta', hint: '경직 (리액션 없는 무브는 건너뜀)' },
];

export const BATCH_FIELD_LABEL: Record<string, string> = {
  totalFrames: 'Total',
  ...Object.fromEntries(BATCH_EDIT_FIELDS.map((f) => [f.key, f.label])),
};

export interface BatchEditEntry {
  op: EditOp;
  /** null = no edit. */
  value: number | null;
}

export interface BatchForm {
  /** '' = all weapons. */
  weaponId: string;
  /** '' = all motion types. */
  motionType: MotionType | '';
  nameIncludes: string;
  attacksOnly: boolean;
  edits: Record<BatchEditKey, BatchEditEntry>;
}

export function createBatchForm(partial: Partial<Omit<BatchForm, 'edits'>> = {}): BatchForm {
  const edits = Object.fromEntries(BATCH_EDIT_FIELDS.map((f) => [f.key, { op: f.defaultOp, value: null }])) as Record<BatchEditKey, BatchEditEntry>;
  return { weaponId: '', motionType: '', nameIncludes: '', attacksOnly: true, edits, ...partial };
}

export function buildMoveFilter(form: BatchForm): MoveFilter {
  const f: MoveFilter = {};
  if (form.weaponId) f.weaponIds = [form.weaponId];
  if (form.motionType) f.motionTypes = [form.motionType];
  if (form.nameIncludes.trim()) f.nameIncludes = form.nameIncludes.trim();
  if (form.attacksOnly) f.hasHitbox = true;
  return f;
}

/** Only entries that change something (delta / percent 0 = no edit). */
export function buildBatchEdit(form: BatchForm): BatchEdit {
  const edit: BatchEdit = {};
  for (const { key } of BATCH_EDIT_FIELDS) {
    const e = form.edits[key];
    if (!e || e.value === null || !Number.isFinite(e.value)) continue;
    if (e.op !== 'set' && e.value === 0) continue;
    edit[key] = { op: e.op, value: e.value } as NumberEdit;
  }
  return edit;
}

export const isEmptyEdit = (edit: BatchEdit) => Object.keys(edit).length === 0;

const round2 = (v: number) => Math.round(v * 100) / 100;

/** Ranges that are no longer valid for the move's length. */
export function invalidRanges(move: MoveData): string[] {
  const out: string[] = [];
  const lastF = Math.round(move.totalFrames) - 1;
  for (const w of move.windows) if (w.startFrame < 0 || w.endFrame > lastF || w.startFrame > w.endFrame) out.push(`${w.type} ${w.startFrame}–${w.endFrame}f`);
  for (const h of move.hitboxes) if (h.startFrame < 0 || h.endFrame > lastF || h.startFrame > h.endFrame) out.push(`${h.name} ${h.startFrame}–${h.endFrame}f`);
  return out;
}

/**
 * Korean flags per preview row (by move id): parts skipped / clamped by limits and ranges that would
 * be invalid after applying. Rows without flags are absent.
 */
export function flagBatchRows(preview: BatchPreview, edit: BatchEdit): Map<string, string[]> {
  const flags = new Map<string, string[]>();
  for (const row of preview.rows) {
    const f: string[] = [...row.notes];
    for (const d of row.diffs) {
      const e = edit[d.field as BatchEditKey];
      if (!e || d.before === null || d.after === null) continue;
      let expected: number | null = null;
      if (d.field === 'hitstopAttacker' || d.field === 'hitstopVictim' || d.field === 'inputBufferFrames' || d.field === 'hitstunFrames') {
        expected = Math.round(applyNumberEdit(d.before, e));
      } else if (d.field === 'baseDamage' || d.field === 'poiseDamage' || d.field === 'staminaCost') {
        expected = round2(applyNumberEdit(d.before, e));
      }
      if (expected !== null && expected !== d.after) f.push(`${BATCH_FIELD_LABEL[d.field] ?? d.field} 제한값으로 잘림 (${expected} → ${d.after})`);
    }
    // a field that the edit targets but did not change although it should have (clamped at a limit already)
    const HS = FEEL_LIMITS.hitstopFrames;
    for (const key of ['hitstopAttacker', 'hitstopVictim'] as const) {
      const e = edit[key];
      if (!e || row.diffs.some((d) => d.field === key)) continue;
      const cur = key === 'hitstopAttacker' ? row.before.hitstop?.attackerFrames ?? row.before.hitstopFrames : row.before.hitstop?.victimFrames ?? row.before.hitstopFrames;
      const want = Math.round(applyNumberEdit(cur, e));
      if (want !== cur && (want < HS.min || want > HS.max)) f.push(`${BATCH_FIELD_LABEL[key]} 이미 한계 (${cur}f)`);
    }
    if (row.after.totalFrames >= MAX_TOTAL_FRAMES && row.before.totalFrames < MAX_TOTAL_FRAMES) f.push(`총 길이 최대 ${MAX_TOTAL_FRAMES}f 도달`);
    if (getPhaseLength(row.before, 'active') > 0 && getPhaseLength(row.after, 'active') === 0) f.push('판정 구간이 사라짐');
    const already = invalidRanges(row.before).length;
    const bad = invalidRanges(row.after);
    if (bad.length > already) f.push(`범위 오류: ${bad.join(', ')}`);
    if (f.length) flags.set(row.moveId, f);
  }
  return flags;
}
