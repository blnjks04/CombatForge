import { useState } from 'react';
import { Layers, Plus, Trash2 } from 'lucide-react';
import { CANCEL_CONDITIONS, CANCEL_CONDITION_META, WINDOW_TYPES, WINDOW_TYPE_META } from '../../lib/constants';
import { rangeLength } from '../../lib/combatMath';
import { isCancelWindowType } from '../../lib/hitFeel';
import { useCombatStore } from '../../store/useCombatStore';
import type { CancelCondition, FrameWindowType, MoveData } from '../../types/combat';
import { defaultWindowRange } from './inspectorLogic';
import { ColorDot, RangeInputs, Section, legibleOnDark } from './ui';
import { markSelected } from '../timeline/selectionFocus';

const st = () => useCombatStore.getState();

/** Frame windows grouped by type: numeric start/end, select, delete, add at playhead. */
export function WindowsSection({ move }: { move: MoveData }) {
  const selectedWindowId = useCombatStore((s) => s.selectedWindowId);
  const [newType, setNewType] = useState<FrameWindowType>('active');

  const add = () => {
    const { currentFrame } = st();
    const r = defaultWindowRange(newType, move.totalFrames, currentFrame);
    st().addWindow(move.id, newType, r.startFrame, r.endFrame);
  };

  return (
    <Section
      title={`Frame windows (${move.windows.length})`}
      icon={<Layers className="h-3 w-3" />}
      testId="inspector-windows"
    >
      <div className="flex items-center gap-1.5">
        <select
          className="input h-6 flex-1 text-[11px]"
          aria-label="New window type"
          data-testid="select-new-window-type"
          value={newType}
          onChange={(e) => setNewType(e.target.value as FrameWindowType)}
        >
          {WINDOW_TYPES.map((t) => (
            <option key={t} value={t}>
              {WINDOW_TYPE_META[t].label}
            </option>
          ))}
        </select>
        <button
          className="btn h-6 px-2"
          data-testid="btn-add-window"
          title="플레이헤드 위치에 새 윈도우 추가"
          onClick={add}
        >
          <Plus className="h-3 w-3" /> Add
        </button>
      </div>

      <div className="space-y-1.5">
        {WINDOW_TYPES.map((type) => {
          const list = move.windows.filter((w) => w.type === type).sort((a, b) => a.startFrame - b.startFrame);
          if (list.length === 0) return null;
          const meta = WINDOW_TYPE_META[type];
          return (
            <div key={type}>
              <div className="mb-0.5 flex items-center gap-1.5 text-[10px] font-semibold tracking-wide text-slate-400 uppercase">
                <ColorDot color={meta.color} />
                <span title={meta.description}>{meta.label}</span>
                <span className="text-forge-400">{list.length > 1 ? `×${list.length}` : ''}</span>
              </div>
              <ul className="space-y-0.5">
                {list.map((w) => {
                  const selected = w.id === selectedWindowId;
                  return (
                    <li
                      key={w.id}
                      data-testid={`window-item-${w.id}`}
                      aria-selected={selected}
                      onClick={() => {
                        st().selectWindow(w.id);
                        markSelected('window');
                      }}
                      className={`flex cursor-pointer items-center gap-1.5 rounded border px-1.5 py-0.5 transition-colors ${
                        selected ? 'border-ember-500/60 bg-ember-500/10' : 'border-transparent hover:bg-forge-800'
                      }`}
                      style={{ boxShadow: `inset 2px 0 0 ${meta.color}` }}
                    >
                      <span className="w-6 shrink-0 font-mono text-[10px]" style={{ color: legibleOnDark(meta.color) }}>
                        {meta.short}
                      </span>
                      <RangeInputs
                        label={meta.label}
                        range={w}
                        totalFrames={move.totalFrames}
                        startTestId={`window-start-${w.id}`}
                        endTestId={`window-end-${w.id}`}
                        onChange={(r) => st().updateWindow(move.id, w.id, r, { coalesceKey: `win-range-${w.id}` })}
                      />
                      {isCancelWindowType(w.type) && (
                        <select
                          className="input h-6 w-[52px] flex-none px-0.5 text-[10px] font-semibold"
                          style={{ color: legibleOnDark(CANCEL_CONDITION_META[w.condition ?? 'always'].color) }}
                          aria-label={`${meta.label} condition`}
                          title={`캔슬 조건: ${CANCEL_CONDITION_META[w.condition ?? 'always'].description}`}
                          data-testid={`window-condition-${w.id}`}
                          value={w.condition ?? 'always'}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => {
                            const c = e.target.value as CancelCondition;
                            st().updateWindow(move.id, w.id, { condition: c === 'always' ? undefined : c });
                          }}
                        >
                          {CANCEL_CONDITIONS.map((c) => (
                            <option key={c} value={c} title={CANCEL_CONDITION_META[c].description}>
                              {CANCEL_CONDITION_META[c].short}
                            </option>
                          ))}
                        </select>
                      )}
                      <span className="num ml-auto text-[10px] text-forge-300">{rangeLength(w)}f</span>
                      <button
                        className="btn btn-ghost btn-icon h-6 w-6 hover:text-red-300"
                        title="윈도우 삭제"
                        aria-label={`Delete ${meta.label} window`}
                        data-testid={`btn-delete-window-${w.id}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          st().removeWindow(move.id, w.id);
                        }}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
        {move.windows.length === 0 && (
          <div className="rounded border border-dashed border-forge-600 px-2 py-3 text-center text-[11px] text-forge-300">
            프레임 윈도우가 없습니다. 타입을 고르고 Add를 누르세요.
          </div>
        )}
      </div>
    </Section>
  );
}
