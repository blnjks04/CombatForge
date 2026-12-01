import { CANCEL_CONDITIONS, CANCEL_CONDITION_META, INPUT_DIRECTIONS, INPUT_DIRECTION_META } from '../../lib/constants';
import { FEEL_LIMITS } from '../../lib/feelDefaults';
import { effectiveStartup } from '../../lib/frameAdvantage';
import { resolveFeelOptions } from '../../lib/hitFeel';
import { useMemo } from 'react';
import { getStudioContacts, hasContactProvider } from '../../store/studioBridge';
import { useCombatStore } from '../../store/useCombatStore';
import { useStudioBridgeVersion } from '../timeline/useStudioBridgeVersion';
import type { CancelCondition, ComboLink, InputDirection, MoveData } from '../../types/combat';
import { MiniNumberInput, legibleOnDark } from '../inspector/ui';
import { linkBadge } from './graphLogic';

const st = () => useCombatStore.getState();

/**
 * v3 link fields shared by the inspector link list and the combo-graph edge editor:
 * condition (absent = always), blend frames (absent = 0, visual only), direction (absent = any),
 * plus the true-combo classification of source → target.
 */
export function LinkFeelFields({
  source,
  link,
  target,
  ids,
}: {
  source: MoveData;
  link: ComboLink;
  target: MoveData | undefined;
  /** data-testids of the four controls. */
  ids: { condition: string; blend: string; direction: string; kind: string };
}) {
  const feelOptions = useCombatStore((s) => s.project.feelOptions);
  const cond = link.condition ?? 'always';
  const dir = link.direction ?? 'any';
  const activeMoveId = useCombatStore((s) => s.project.activeMoveId);
  // the Studio's real (geometry) contacts when the source is the active move, like the inspector
  // badges; the provider's answer changes with the Lab dummy / rig, so key on the bridge version
  const bridgeVersion = useStudioBridgeVersion();
  const badge = useMemo(() => {
    void bridgeVersion;
    if (!target) return null;
    const studio = source.id === activeMoveId && hasContactProvider() ? getStudioContacts(source) : null;
    return linkBadge(source, link, target, resolveFeelOptions({ feelOptions }), { source: studio });
  }, [source, link, target, feelOptions, activeMoveId, bridgeVersion]);
  const startup = target ? effectiveStartup(target, link) : null;
  return (
    <div className="space-y-1">
      <div className="grid grid-cols-[1fr_1fr_64px] gap-1">
        <label className="flex min-w-0 flex-col gap-0.5" title={`링크 조건: ${CANCEL_CONDITION_META[cond].description} (캔슬 창 조건과 AND)`}>
          <span className="text-[11px] font-semibold tracking-wide text-slate-400 uppercase">Condition</span>
          <select
            className="input h-6 w-full px-0.5 text-[11px] font-semibold"
            style={{ color: legibleOnDark(CANCEL_CONDITION_META[cond].color) }}
            aria-label="Link condition"
            data-testid={ids.condition}
            value={cond}
            onChange={(e) => {
              const c = e.target.value as CancelCondition;
              st().updateComboLink(source.id, link.id, { condition: c === 'always' ? undefined : c });
            }}
          >
            {CANCEL_CONDITIONS.map((c) => (
              <option key={c} value={c}>
                {CANCEL_CONDITION_META[c].label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-w-0 flex-col gap-0.5" title={`필요한 방향 입력: ${INPUT_DIRECTION_META[dir].description}`}>
          <span className="text-[11px] font-semibold tracking-wide text-slate-400 uppercase">Direction</span>
          <select
            className="input h-6 w-full px-0.5 text-[11px]"
            aria-label="Link direction"
            data-testid={ids.direction}
            value={dir}
            onChange={(e) => {
              const d = e.target.value as InputDirection;
              st().updateComboLink(source.id, link.id, { direction: d === 'any' ? undefined : d });
            }}
          >
            {INPUT_DIRECTIONS.map((d) => (
              <option key={d} value={d}>
                {INPUT_DIRECTION_META[d].short} {INPUT_DIRECTION_META[d].label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-w-0 flex-col gap-0.5" title="다음 모션으로 넘어갈 때 크로스페이드 프레임 (보이는 것만, 게임플레이 타이밍은 그대로). 비우면 0.">
          <span className="text-[11px] font-semibold tracking-wide text-slate-400 uppercase">Blend f</span>
          <MiniNumberInput
            ariaLabel="Link blend frames"
            testId={ids.blend}
            value={link.blendFrames ?? null}
            allowEmpty
            placeholder="0"
            min={FEEL_LIMITS.blendFrames.min}
            max={FEEL_LIMITS.blendFrames.max}
            className="w-full"
            onChange={(v) =>
              st().updateComboLink(source.id, link.id, { blendFrames: v === null || v === 0 ? undefined : v }, { coalesceKey: `link-blend-${link.id}` })
            }
          />
        </label>
      </div>
      {badge && (
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span
            className="num rounded px-1 py-px font-bold tracking-wide"
            style={{ color: legibleOnDark(badge.color), background: `${badge.color}22`, border: `1px solid ${badge.color}66` }}
            data-testid={ids.kind}
            data-kind={badge.kind}
            title={badge.reason}
          >
            {badge.label}
          </span>
          {startup && startup.startupFrames !== null && (
            <span
              className="num text-forge-300"
              title={`후속 기술 선딜 ${startup.startupFrames}f${startup.blendFrames ? `, 블렌드 ${startup.blendFrames}f` : ''}. 체감 선딜 = max(선딜, 블렌드)${
                startup.blendHidesStartup ? ' — 블렌드가 끝나기 전에 판정이 나와 공격이 잘 안 보일 수 있습니다' : ''
              }`}
            >
              startup {startup.perceivedStartupFrames}f{startup.blendHidesStartup ? ' (blend!)' : ''}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
