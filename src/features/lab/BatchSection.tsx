import { useMemo, useState } from 'react';
import { AlertTriangle, Check, ChefHat, Eraser } from 'lucide-react';
import type { MotionType } from '../../types/combat';
import { MOTION_TYPES, MOTION_TYPE_LABELS } from '../../lib/constants';
import { useCombatStore } from '../../store/useCombatStore';
import { BATCH_EDIT_FIELDS, BATCH_FIELD_LABEL, type EditOp, flagBatchRows, isEmptyEdit } from './batchLogic';
import { applyBatchForm, applyRecipeBatch, previewBatchForm, recipeTargets } from './labActions';
import { RECIPES, type FeelRecipeId } from '../inspector/feelRecipes';
import { Help } from './labUi';
import { useLabUi } from './useLabUi';

const OP_LABEL: Record<EditOp, string> = { delta: 'Δ', set: '=', percent: '%' };

export function BatchSection() {
  const project = useCombatStore((s) => s.project);
  const form = useLabUi((s) => s.batch);
  const ui = useLabUi.getState;

  // recomputed on every project change, so the preview follows edits and undo
  const { refs, edit, preview } = useMemo(() => previewBatchForm(form, project), [form, project]);
  const flags = useMemo(() => flagBatchRows(preview, edit), [preview, edit]);
  const weaponName = new Map(project.weapons.map((w) => [w.id, w.name]));
  const empty = isEmptyEdit(edit);
  const [recipeId, setRecipeId] = useState<FeelRecipeId | ''>('');
  const recipeCount = useMemo(() => recipeTargets(form, project).length, [form, project]);
  const recipe = RECIPES.find((r) => r.id === recipeId);

  return (
    <div className="space-y-2" data-testid="lab-section-batch">
      <Help>필터로 무브를 고르고 값을 한꺼번에 바꿉니다. 구간 길이는 리플 편집(뒤 구간이 함께 밀림)이고, 적용은 한 번의 Undo 단계입니다.</Help>

      <fieldset className="grid grid-cols-2 gap-1.5 rounded border border-forge-700/70 p-2">
        <legend className="section-title px-1">Filter</legend>
        <label className="flex flex-col gap-0.5">
          <span className="label">Weapon</span>
          <select className="input h-6 text-[11px]" value={form.weaponId} data-testid="lab-batch-weapon" onChange={(e) => ui().patchBatch({ weaponId: e.target.value })}>
            <option value="">All weapons</option>
            {project.weapons.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="label">Motion type</span>
          <select
            className="input h-6 text-[11px]"
            value={form.motionType}
            data-testid="lab-batch-motion"
            onChange={(e) => ui().patchBatch({ motionType: e.target.value as MotionType | '' })}
          >
            <option value="">All types</option>
            {MOTION_TYPES.map((m) => (
              <option key={m} value={m}>
                {MOTION_TYPE_LABELS[m]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-0.5">
          <span className="label">Name contains</span>
          <input
            className="input h-6 text-[11px]"
            value={form.nameIncludes}
            placeholder="e.g. Light"
            data-testid="lab-batch-name"
            onChange={(e) => ui().patchBatch({ nameIncludes: e.target.value })}
          />
        </label>
        <label className="flex items-end gap-1.5 pb-1 text-[11px] text-slate-300">
          <input type="checkbox" checked={form.attacksOnly} data-testid="lab-batch-attacks-only" onChange={(e) => ui().patchBatch({ attacksOnly: e.target.checked })} />
          Attacks only (has hitbox)
        </label>
        <div className="col-span-2 text-[11px] text-forge-300" data-testid="lab-batch-count" data-count={refs.length}>
          {refs.length}개 무브 선택됨
        </div>
      </fieldset>

      <fieldset className="space-y-1 rounded border border-forge-700/70 p-2">
        <legend className="section-title px-1">Edits</legend>
        {BATCH_EDIT_FIELDS.map((f) => {
          const e = form.edits[f.key];
          return (
            <div key={f.key} className="flex items-center gap-1.5" title={f.hint}>
              <span className="w-28 shrink-0 truncate text-[11px] text-slate-300">{f.label}</span>
              <select
                className="input h-6 w-12 shrink-0 px-1 text-[11px]"
                value={e.op}
                aria-label={`${f.label} operation`}
                data-testid={`lab-batch-op-${f.key}`}
                onChange={(ev) => ui().setBatchEdit(f.key, { op: ev.target.value as EditOp })}
              >
                {(['delta', 'set', 'percent'] as const).map((op) => (
                  <option key={op} value={op}>
                    {OP_LABEL[op]}
                  </option>
                ))}
              </select>
              <input
                type="number"
                className="input num h-6 w-20 px-1.5 text-[11px]"
                value={e.value ?? ''}
                placeholder="—"
                aria-label={`${f.label} value`}
                data-testid={`lab-batch-value-${f.key}`}
                onChange={(ev) => {
                  const t = ev.target.value.trim();
                  const n = Number(t);
                  ui().setBatchEdit(f.key, { value: t === '' || !Number.isFinite(n) ? null : n });
                }}
              />
              <span className="truncate text-[10px] text-forge-400">{e.op === 'percent' ? '%' : f.unit}</span>
            </div>
          );
        })}
      </fieldset>

      <div className="flex items-center gap-1.5">
        <button type="button" className="btn h-6 px-2 text-[11px]" data-testid="lab-batch-clear" disabled={empty} onClick={() => ui().clearBatchEdits()}>
          <Eraser className="h-3 w-3" /> Clear edits
        </button>
        <span className="text-[11px] text-forge-300">
          {empty ? '바꿀 값을 입력하세요' : `${preview.changedCount} / ${refs.length}개 변경`}
          {flags.size > 0 && <span className="text-amber-300"> · {flags.size}개 주의</span>}
        </span>
        <button
          type="button"
          className="btn btn-primary ml-auto h-6 px-2 text-[11px]"
          data-testid="lab-batch-apply"
          disabled={empty || preview.changedCount === 0}
          onClick={() => applyBatchForm(form)}
        >
          <Check className="h-3 w-3" /> Apply ({preview.changedCount})
        </button>
      </div>

      <fieldset className="space-y-1 rounded border border-forge-700/70 p-2" data-testid="lab-batch-recipe-box">
        <legend className="section-title px-1">Feel recipe</legend>
        <div className="flex items-center gap-1.5">
          <ChefHat className="h-3.5 w-3.5 shrink-0 text-forge-300" aria-hidden="true" />
          <select
            className="input h-6 min-w-0 flex-1 text-[11px]"
            value={recipeId}
            aria-label="Feel recipe for the filtered moves"
            data-testid="lab-batch-recipe"
            onChange={(e) => setRecipeId(e.target.value as FeelRecipeId | '')}
          >
            <option value="">레시피 선택…</option>
            {RECIPES.map((r) => (
              <option key={r.id} value={r.id} title={r.description}>
                {r.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn h-6 shrink-0 px-2 text-[11px]"
            data-testid="lab-batch-recipe-apply"
            data-count={recipeCount}
            disabled={!recipeId || recipeCount === 0}
            title="필터에 걸린 공격 무브마다 히트스톱·리액션·레시피 큐를 넣습니다 (프레임·데미지·링크는 그대로, 사용자 큐 유지). 한 번의 Undo 단계"
            onClick={() => recipeId && applyRecipeBatch(form, recipeId)}
          >
            Apply to {recipeCount}
          </button>
        </div>
        {recipe && <Help>{recipe.description} 경직은 무브마다 적중 시 유리하도록 다시 계산됩니다.</Help>}
      </fieldset>

      {!empty && preview.rows.length > 0 && (
        <div className="overflow-x-auto rounded border border-forge-700">
          <table className="w-full text-[11px]" data-testid="lab-batch-preview">
            <thead className="bg-forge-850 text-forge-300">
              <tr>
                <th className="px-1.5 py-1 text-left font-medium">Move</th>
                <th className="px-1.5 py-1 text-left font-medium">Before → after</th>
              </tr>
            </thead>
            <tbody>
              {preview.rows.map((r) => {
                const fl = flags.get(r.moveId);
                return (
                  <tr
                    key={r.moveId}
                    className={`border-t border-forge-800 align-top ${r.changed ? '' : 'opacity-50'}`}
                    data-testid="lab-batch-row"
                    data-move-id={r.moveId}
                    data-changed={r.changed}
                    data-flagged={!!fl}
                  >
                    <td className="px-1.5 py-1">
                      <div className="truncate text-slate-200">{r.name}</div>
                      <div className="truncate text-[10px] text-forge-400">{weaponName.get(r.weaponId)}</div>
                    </td>
                    <td className="px-1.5 py-1">
                      {r.diffs.length === 0 && <span className="text-forge-400">변경 없음</span>}
                      <div className="flex flex-wrap gap-x-2 gap-y-0.5">
                        {r.diffs.map((d) => (
                          <span key={d.field} className="num whitespace-nowrap">
                            <span className="text-forge-300">{BATCH_FIELD_LABEL[d.field] ?? d.field} </span>
                            <span className="text-forge-200">{d.before ?? '—'}</span>
                            <span className="text-forge-400"> → </span>
                            <span className="text-slate-100">{d.after ?? '—'}</span>
                          </span>
                        ))}
                      </div>
                      {fl?.map((t) => (
                        <div key={t} className="flex items-center gap-1 text-[10px] text-amber-300">
                          <AlertTriangle className="h-3 w-3 shrink-0" /> {t}
                        </div>
                      ))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
