import { useState } from 'react';
import { GitBranch, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { COMBO_INPUTS, COMBO_INPUT_META } from '../../lib/constants';
import { getLinkStartFrame } from '../../lib/combatMath';
import { notify } from '../../lib/notify';
import { useCombatStore } from '../../store/useCombatStore';
import type { ComboInput, ComboLink, MoveData, WeaponArchetype } from '../../types/combat';
import { LinkFeelFields } from '../combos/LinkFeelFields';
import { MiniNumberInput, Section, legibleOnDark } from './ui';

const st = () => useCombatStore.getState();

/** Derived transition frame of a link when its override is cleared. */
export function derivedLinkFrame(move: MoveData, input: ComboInput): number {
  return getLinkStartFrame(move, { input });
}

/** Outgoing combo links of the active move. */
export function ComboLinksSection({ move, weapon }: { move: MoveData; weapon?: WeaponArchetype }) {
  const moves = weapon?.moves ?? [move];
  const [target, setTarget] = useState<string>('');
  const [input, setInput] = useState<ComboInput>('light');
  const targetId = moves.some((m) => m.id === target) ? target : (moves.find((m) => m.id !== move.id) ?? move).id;

  const isDuplicate = (link: Pick<ComboLink, 'targetMoveId' | 'input'>, exceptId?: string) =>
    move.nextCombos.some((l) => l.id !== exceptId && l.targetMoveId === link.targetMoveId && l.input === link.input);

  const add = () => {
    const id = st().addComboLink(move.id, targetId, input);
    if (!id) notify('warning', '이미 같은 입력의 링크가 있습니다', '대상과 입력 조합은 하나만 만들 수 있습니다.');
  };

  const patch = (link: ComboLink, p: Partial<Omit<ComboLink, 'id'>>) => {
    const next = { targetMoveId: p.targetMoveId ?? link.targetMoveId, input: p.input ?? link.input };
    if (isDuplicate(next, link.id)) {
      notify('warning', '중복 링크', '같은 대상·입력 조합의 링크가 이미 있습니다.');
      return;
    }
    st().updateComboLink(move.id, link.id, p);
  };

  return (
    <Section title={`Combo links (${move.nextCombos.length})`} icon={<GitBranch className="h-3 w-3" />} testId="inspector-links">
      {move.nextCombos.length === 0 && (
        <div className="rounded border border-dashed border-forge-600 px-2 py-2.5 text-center text-[11px] text-forge-300">
          이 모션에서 이어지는 콤보가 없습니다.
        </div>
      )}
      <ul className="space-y-1">
        {move.nextCombos.map((link) => {
          const color = COMBO_INPUT_META[link.input].color;
          const derived = derivedLinkFrame(move, link.input);
          const effective = getLinkStartFrame(move, link);
          const hasOverride = typeof link.cancelFrame === 'number';
          return (
            <li
              key={link.id}
              data-testid={`link-item-${link.id}`}
              className="space-y-1 rounded border border-forge-700 bg-forge-850 p-1.5"
              style={{ boxShadow: `inset 3px 0 0 ${color}` }}
            >
              <div className="flex items-center gap-1 pl-1">
                <span className="text-[10px] text-forge-300">→</span>
                <select
                  className="input h-6 flex-1 text-[11px]"
                  aria-label="Link target move"
                  value={link.targetMoveId}
                  onChange={(e) => patch(link, { targetMoveId: e.target.value })}
                >
                  {moves.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                      {m.id === move.id ? ' (self)' : ''}
                    </option>
                  ))}
                  {!moves.some((m) => m.id === link.targetMoveId) && (
                    <option value={link.targetMoveId}>(missing move)</option>
                  )}
                </select>
                <button
                  className="btn btn-ghost btn-icon h-6 w-6 hover:text-red-300"
                  title="링크 삭제"
                  aria-label="Delete combo link"
                  data-testid={`btn-delete-link-${link.id}`}
                  onClick={() => st().removeComboLink(move.id, link.id)}
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
              <div className="flex items-center gap-1 pl-1">
                <select
                  className="input h-6 w-[76px] flex-none text-[11px] font-semibold"
                  style={{ color: legibleOnDark(color) }}
                  aria-label="Link input"
                  value={link.input}
                  onChange={(e) => patch(link, { input: e.target.value as ComboInput })}
                >
                  {COMBO_INPUTS.map((i) => (
                    <option key={i} value={i}>
                      {COMBO_INPUT_META[i].label}
                    </option>
                  ))}
                </select>
                <span className="ml-1 text-[10px] text-forge-300">@f</span>
                <MiniNumberInput
                  ariaLabel="Cancel frame override"
                  value={hasOverride ? (link.cancelFrame as number) : null}
                  allowEmpty
                  min={1}
                  max={move.totalFrames}
                  placeholder={`${derived}`}
                  title={`비우면 자동 계산 (현재 f${derived})`}
                  testId={`input-link-cancel-${link.id}`}
                  onChange={(v) =>
                    st().updateComboLink(
                      move.id,
                      link.id,
                      { cancelFrame: v === null ? undefined : v },
                      { coalesceKey: `link-cancel-${link.id}` },
                    )
                  }
                />
                {hasOverride ? (
                  <button
                    className="btn btn-ghost btn-icon h-6 w-6"
                    title={`오버라이드 해제 (자동 f${derived})`}
                    aria-label="Clear cancel frame override"
                    onClick={() => st().updateComboLink(move.id, link.id, { cancelFrame: undefined })}
                  >
                    <RotateCcw className="h-3 w-3" />
                  </button>
                ) : (
                  <span className="text-[10px] text-forge-400">auto</span>
                )}
                <span className="num ml-auto text-[10px] text-forge-300" title="실제 전환 프레임">
                  → f{effective}
                </span>
              </div>
              <div className="pl-1">
                <LinkFeelFields
                  source={move}
                  link={link}
                  target={moves.find((m) => m.id === link.targetMoveId)}
                  ids={{
                    condition: `link-condition-${link.id}`,
                    blend: `input-link-blend-${link.id}`,
                    direction: `link-direction-${link.id}`,
                    kind: `link-class-${link.id}`,
                  }}
                />
              </div>
            </li>
          );
        })}
      </ul>

      <div className="flex items-center gap-1">
        <select
          className="input h-6 min-w-0 flex-1 text-[11px]"
          aria-label="New link target"
          data-testid="select-new-link-target"
          value={targetId}
          onChange={(e) => setTarget(e.target.value)}
        >
          {moves.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
              {m.id === move.id ? ' (self)' : ''}
            </option>
          ))}
        </select>
        <select
          className="input h-6 w-[70px] flex-none text-[11px]"
          aria-label="New link input"
          value={input}
          style={{ color: legibleOnDark(COMBO_INPUT_META[input].color) }}
          onChange={(e) => setInput(e.target.value as ComboInput)}
        >
          {COMBO_INPUTS.map((i) => (
            <option key={i} value={i}>
              {COMBO_INPUT_META[i].label}
            </option>
          ))}
        </select>
        <button className="btn h-6 px-2" data-testid="btn-add-link" title="콤보 링크 추가" onClick={add}>
          <Plus className="h-3 w-3" /> Link
        </button>
      </div>
    </Section>
  );
}
