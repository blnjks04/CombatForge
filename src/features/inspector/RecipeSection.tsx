import { useMemo, useState } from 'react';
import { BookOpen, ChefHat, Lightbulb, Wand2, X } from 'lucide-react';
import { notify } from '../../lib/notify';
import { useCombatStore } from '../../store/useCombatStore';
import type { MoveData } from '../../types/combat';
import {
  DEFAULT_RECIPE_ID,
  RECIPES,
  RECIPE_INTENSITIES,
  appliedRecipeId,
  applyFeelRecipe,
  canTakeRecipe,
  describeRecipeResult,
  getRecipe,
  type FeelRecipeId,
} from './feelRecipes';
import { Field, Hint, Section } from './ui';

const st = () => useCombatStore.getState();

/** Preset id of the worked v3 example (toolbar `preset-select`). */
export const SHOWCASE_PRESET_ID = 'feel_showcase';

// ----------------------------------------------------------------------------- hint dismissal (per browser)

export const FEEL_HINT_STORAGE_KEY = 'combatforge3d.inspector.feelHint.v1';

function readHintDismissed(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(FEEL_HINT_STORAGE_KEY) === 'dismissed';
  } catch {
    return false;
  }
}

function writeHintDismissed(): void {
  try {
    localStorage.setItem(FEEL_HINT_STORAGE_KEY, 'dismissed');
  } catch {
    /* storage unavailable: dismissed for this session only */
  }
}

// ----------------------------------------------------------------------------- actions

/** Applies a recipe to the move as ONE undo step and shows the undo toast. Returns false when nothing changed. */
export function applyRecipeToMove(moveId: string, recipeId: FeelRecipeId, intensity = 1): boolean {
  const s = st();
  const move = s.project.weapons.flatMap((w) => w.moves).find((m) => m.id === moveId);
  if (!move || !canTakeRecipe(move)) return false;
  const r = applyFeelRecipe(move, recipeId, intensity);
  const pct = Math.round(r.intensity * 100);
  const ok = s.replaceMove(moveId, r.move, `Feel recipe: ${r.recipe.label}${pct !== 100 ? ` ${pct}%` : ''}`);
  if (ok)
    notify(
      'success',
      `레시피 적용: ${r.recipe.label}${pct !== 100 ? ` (${pct}%)` : ''} → ${move.name}`,
      `히트스톱·리액션·큐 ${r.added.length}개를 넣었습니다. Ctrl+Z로 되돌리기`,
    );
  return ok;
}

// ----------------------------------------------------------------------------- section

/**
 * Feel recipes: pick an intent (light tap … multi-hit) and an intensity, see what will change, apply
 * as one undo step. Shows a dismissible first-run hint while the move has no authored hitstop /
 * reaction (recipes + the Feel Showcase preset as a worked example).
 */
export function RecipeSection({ move }: { move: MoveData }) {
  const [recipeId, setRecipeId] = useState<FeelRecipeId>(DEFAULT_RECIPE_ID);
  const [intensity, setIntensity] = useState(1);
  const [hintDismissed, setHintDismissed] = useState(readHintDismissed);
  const applicable = canTakeRecipe(move);
  const recipe = getRecipe(recipeId);
  const current = appliedRecipeId(move);
  const preview = useMemo(() => {
    if (!applicable) return null;
    const r = applyFeelRecipe(move, recipeId, intensity);
    return { r, text: describeRecipeResult(move, r) };
  }, [move, recipeId, intensity, applicable]);
  const showHint = applicable && !hintDismissed && !move.hitstop && !move.hitReaction;

  return (
    <Section
      title={current ? `Feel recipe · ${getRecipe(current).label}` : 'Feel recipe'}
      icon={<ChefHat className="h-3 w-3" />}
      testId="inspector-recipe"
      persistKey="recipe"
      defaultOpen
    >
      {showHint && (
        <div
          className="space-y-1.5 rounded border border-ember-500/40 bg-ember-500/10 px-2 py-1.5 text-[10.5px] leading-snug text-ember-100"
          data-testid="feel-hint"
          role="note"
        >
          <div className="flex items-start gap-1.5">
            <Lightbulb className="mt-0.5 h-3 w-3 shrink-0 text-ember-300" aria-hidden="true" />
            <p className="flex-1">
              이 무브에는 아직 히트스톱·피격 리액션이 없습니다. 레시피가 손맛의 출발점을 한 번에 채우고, 완성된 예시는 프리셋{' '}
              <b className="text-ember-200">Feel Showcase</b>에 있습니다.
            </p>
            <button
              type="button"
              className="btn btn-ghost btn-icon -mt-1 h-6 w-6 shrink-0"
              title="힌트 닫기 (다시 표시하지 않음)"
              aria-label="Dismiss feel hint"
              data-testid="btn-feel-hint-dismiss"
              onClick={() => {
                writeHintDismissed();
                setHintDismissed(true);
              }}
            >
              <X className="h-3 w-3" />
            </button>
          </div>
          <div className="flex flex-wrap gap-1 pl-[18px]">
            <button
              type="button"
              className="btn btn-primary h-6 px-2 text-[11px]"
              data-testid="btn-feel-hint-apply"
              title={`${recipe.label} 레시피를 이 무브에 적용 (Ctrl+Z로 되돌리기)`}
              onClick={() => applyRecipeToMove(move.id, recipeId, intensity)}
            >
              <Wand2 className="h-3 w-3" /> Apply “{recipe.label}”
            </button>
            <button
              type="button"
              className="btn h-6 px-2 text-[11px]"
              data-testid="btn-feel-hint-showcase"
              title="프로젝트 전체를 Feel Showcase 예제로 바꿉니다. Ctrl+Z 한 번으로 지금 프로젝트로 돌아옵니다."
              onClick={() => {
                if (st().loadPreset(SHOWCASE_PRESET_ID))
                  notify('success', '프리셋 로드: Feel Showcase', 'Ctrl+Z로 이전 프로젝트로 되돌릴 수 있습니다.');
              }}
            >
              <BookOpen className="h-3 w-3" /> Load Feel Showcase
            </button>
          </div>
        </div>
      )}

      {!applicable ? (
        <Hint testId="recipe-not-applicable">판정(히트박스 / Active 구간)이 없는 무브라 레시피를 쓸 수 없습니다.</Hint>
      ) : (
        <>
          <div className="grid grid-cols-[1fr_76px_auto] items-end gap-1.5">
            <Field label="Recipe" title={recipe.reasoning}>
              <select
                className="input h-6 w-full px-1 text-[11px]"
                aria-label="Feel recipe"
                data-testid="select-recipe"
                value={recipeId}
                onChange={(e) => setRecipeId(e.target.value as FeelRecipeId)}
              >
                {RECIPES.map((r) => (
                  <option key={r.id} value={r.id} title={r.description}>
                    {r.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Intensity" title="히트스톱 프레임·흔들림·넉백·띄우기 높이를 함께 스케일 (경직은 유불리 목표에 맞춰 다시 계산)">
              <select
                className="input h-6 w-full px-1 text-[11px]"
                aria-label="Recipe intensity"
                data-testid="select-recipe-intensity"
                value={intensity}
                onChange={(e) => setIntensity(Number(e.target.value))}
              >
                {RECIPE_INTENSITIES.map((k) => (
                  <option key={k} value={k}>
                    {Math.round(k * 100)}%
                  </option>
                ))}
              </select>
            </Field>
            <button
              type="button"
              className="btn btn-primary h-6 px-2 text-[11px]"
              data-testid="btn-apply-recipe"
              title="히트스톱·리액션을 교체하고 레시피 큐를 넣습니다 (프레임·히트박스·데미지·링크는 그대로). 한 번의 Ctrl+Z로 되돌리기"
              onClick={() => applyRecipeToMove(move.id, recipeId, intensity)}
            >
              <Wand2 className="h-3 w-3" /> Apply
            </button>
          </div>
          <Hint testId="recipe-description">
            <span className="text-slate-200">{recipe.description}</span>
          </Hint>
          {preview && (
            <div
              className="num space-y-0.5 rounded border border-forge-700 bg-forge-850 px-2 py-1 text-[10.5px] text-forge-200"
              data-testid="recipe-preview"
              data-added={preview.r.added.length}
              data-removed={preview.r.removed.length}
              data-kept={preview.r.kept.length}
              data-converted={preview.r.converted.length}
              title={recipe.reasoning}
            >
              <PreviewRow label="Hitstop" before={preview.text.hitstop.before} after={preview.text.hitstop.after} />
              <PreviewRow label="Reaction" before={preview.text.reaction.before} after={preview.text.reaction.after} />
              <div className="flex gap-1.5">
                <span className="w-14 shrink-0 text-forge-400">Cues</span>
                <span className="min-w-0 flex-1">{preview.text.cues}</span>
              </div>
              <div className="flex gap-1.5">
                <span className="w-14 shrink-0 text-forge-400">Adv.</span>
                <span className="min-w-0 flex-1">{preview.text.advantage}</span>
              </div>
              {preview.text.notes.map((n) => (
                <div key={n} className="text-[10px] leading-snug text-forge-300">
                  · {n}
                </div>
              ))}
            </div>
          )}
          <Hint>
            프레임·히트박스·데미지·링크는 바꾸지 않습니다. 다른 레시피를 다시 적용하면 이전 레시피 큐만 교체되고 직접 만든 큐는 유지됩니다.
          </Hint>
        </>
      )}
    </Section>
  );
}

function PreviewRow({ label, before, after }: { label: string; before: string; after: string }) {
  return (
    <div className="flex gap-1.5">
      <span className="w-14 shrink-0 text-forge-400">{label}</span>
      <span className="min-w-0 flex-1">
        <span className="text-forge-300">{before}</span>
        <span className="text-forge-400"> → </span>
        <span className="text-slate-100">{after}</span>
      </span>
    </div>
  );
}
