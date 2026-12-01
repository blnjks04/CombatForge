import { ArrowRight, RotateCcw, Trash2, X } from 'lucide-react';
import { COMBO_INPUTS, COMBO_INPUT_META } from '../../lib/constants';
import { getLinkStartFrame } from '../../lib/combatMath';
import { notify } from '../../lib/notify';
import { useCombatStore } from '../../store/useCombatStore';
import type { ComboInput, ComboLink, MoveData, WeaponArchetype } from '../../types/combat';
import { MiniNumberInput, legibleOnDark } from '../inspector/ui';
import { LinkFeelFields } from './LinkFeelFields';

const st = () => useCombatStore.getState();

/** Edit panel for the selected combo link (edge). */
export function EdgeEditor({
  weapon,
  source,
  link,
  onClose,
}: {
  weapon: WeaponArchetype;
  source: MoveData;
  link: ComboLink;
  onClose: () => void;
}) {
  const target = weapon.moves.find((m) => m.id === link.targetMoveId);
  const meta = COMBO_INPUT_META[link.input];
  const derived = getLinkStartFrame(source, { input: link.input });
  const effective = getLinkStartFrame(source, link);
  const hasOverride = typeof link.cancelFrame === 'number';

  const setInput = (input: ComboInput) => {
    if (source.nextCombos.some((l) => l.id !== link.id && l.targetMoveId === link.targetMoveId && l.input === input)) {
      notify('warning', '중복 링크', '같은 대상·입력 조합의 링크가 이미 있습니다.');
      return;
    }
    st().updateComboLink(source.id, link.id, { input });
  };

  return (
    <div
      className="space-y-2 rounded-md border bg-forge-850 p-2.5"
      style={{ borderColor: meta.color }}
      data-testid="edge-editor"
    >
      <div className="flex items-center gap-1.5">
        <span className="section-title">Combo link</span>
        <span className="text-[11px] text-forge-400">Del 키로 삭제</span>
        <button className="btn btn-ghost btn-icon ml-auto h-6 w-6" title="선택 해제" aria-label="Close link editor" onClick={onClose}>
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
        <button className="min-h-6 min-w-0 truncate rounded hover:text-ember-300" title="소스 모션 선택" onClick={() => st().selectMove(source.id)}>
          {source.name}
        </button>
        <ArrowRight className="h-3.5 w-3.5 shrink-0" style={{ color: meta.color }} />
        <button
          className="min-h-6 min-w-0 truncate rounded hover:text-ember-300"
          title="대상 모션 선택"
          onClick={() => target && st().selectMove(target.id)}
        >
          {target?.name ?? '(missing move)'}
        </button>
      </div>
      <div className="grid grid-cols-[1fr_auto] items-end gap-2">
        <div className="flex flex-col gap-1">
          <label className="label" htmlFor="edge-input">
            Input
          </label>
          <select
            id="edge-input"
            className="input font-semibold"
            style={{ color: legibleOnDark(meta.color) }}
            value={link.input}
            data-testid="edge-input-select"
            onChange={(e) => setInput(e.target.value as ComboInput)}
          >
            {COMBO_INPUTS.map((i) => (
              <option key={i} value={i}>
                {COMBO_INPUT_META[i].label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <span className="label">Cancel frame</span>
          <div className="flex items-center gap-1">
            <MiniNumberInput
              ariaLabel="Cancel frame override"
              value={hasOverride ? (link.cancelFrame as number) : null}
              allowEmpty
              min={1}
              max={source.totalFrames}
              placeholder={`${derived}`}
              className="h-7! w-16"
              testId="edge-cancel-input"
              title={`비우면 자동 (f${derived})`}
              onChange={(v) =>
                st().updateComboLink(source.id, link.id, { cancelFrame: v === null ? undefined : v }, { coalesceKey: `link-cancel-${link.id}` })
              }
            />
            <button
              className="btn btn-icon"
              title={`오버라이드 해제 (자동 f${derived})`}
              aria-label="Clear cancel frame override"
              disabled={!hasOverride}
              onClick={() => st().updateComboLink(source.id, link.id, { cancelFrame: undefined })}
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
      <LinkFeelFields
        source={source}
        link={link}
        target={target}
        ids={{ condition: 'edge-condition-select', blend: 'edge-blend-input', direction: 'edge-direction-select', kind: 'edge-link-class' }}
      />
      <div className="flex items-center gap-2 text-[11px] text-forge-300">
        <span className="num">
          전환: 소스 <b className="text-slate-200">f{effective}</b> / {source.totalFrames}f
          {hasOverride ? ' (override)' : ` (auto: ${link.input === 'dodge' ? 'dodge cancel' : 'attack cancel'})`}
        </span>
        <button
          className="btn btn-danger ml-auto h-6 px-2"
          data-testid="btn-delete-edge"
          onClick={() => {
            st().removeComboLink(source.id, link.id);
            onClose();
          }}
        >
          <Trash2 className="h-3 w-3" /> Delete
        </button>
      </div>
    </div>
  );
}
