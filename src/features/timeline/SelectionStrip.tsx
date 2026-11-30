import { memo, useEffect, useState } from 'react';
import { Crosshair, Trash2 } from 'lucide-react';
import type { FrameWindowType, MoveData } from '../../types/combat';
import { WINDOW_TYPES, WINDOW_TYPE_META } from '../../lib/constants';
import { framesToSeconds } from '../../lib/combatMath';
import { useCombatStore } from '../../store/useCombatStore';
import { lastFrameIndex, resizeRangeEnd, resizeRangeStart } from './timelineMath';
import { HITBOX_COLOR } from './layout';

interface FrameInputProps {
  label: string;
  value: number;
  min: number;
  max: number;
  testId: string;
  onCommit: (v: number) => void;
}

/** Compact integer frame input; valid keystrokes commit immediately (clamped). */
function FrameInput({ label, value, min, max, testId, onCommit }: FrameInputProps) {
  const [text, setText] = useState(String(value));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(String(value));
  }, [value, focused]);

  return (
    <label className="flex items-center gap-1.5">
      <span className="label">{label}</span>
      <input
        type="number"
        className="input num w-16 font-mono"
        value={text}
        min={min}
        max={max}
        step={1}
        data-testid={testId}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          setText(String(value));
        }}
        onChange={(e) => {
          setText(e.target.value);
          const n = Number(e.target.value);
          if (e.target.value.trim() === '' || !Number.isFinite(n)) return;
          const v = Math.max(min, Math.min(max, Math.round(n)));
          if (v !== value) onCommit(v);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur();
        }}
      />
    </label>
  );
}

/** Inline editor for the selected window (or hitbox range), plus usage hints when nothing is selected. */
export const SelectionStrip = memo(function SelectionStrip({ move }: { move: MoveData }) {
  const selectedWindowId = useCombatStore((s) => s.selectedWindowId);
  const selectedHitboxId = useCombatStore((s) => s.selectedHitboxId);
  const win = selectedWindowId ? move.windows.find((w) => w.id === selectedWindowId) : undefined;
  const hb = !win && selectedHitboxId ? move.hitboxes.find((h) => h.id === selectedHitboxId) : undefined;
  const total = move.totalFrames;
  const last = lastFrameIndex(total);
  const st = useCombatStore.getState;

  const base = 'flex h-9 shrink-0 items-center gap-3 overflow-x-auto overflow-y-hidden border-t border-forge-700 bg-forge-850 px-3 text-xs';

  if (win) {
    const meta = WINDOW_TYPE_META[win.type];
    const len = win.endFrame - win.startFrame + 1;
    return (
      <div className={base} data-testid="timeline-selection">
        <span className="h-3 w-3 shrink-0 rounded-sm" style={{ background: meta.color }} />
        <select
          className="input w-36"
          value={win.type}
          aria-label="Window type"
          data-testid="timeline-window-type"
          onChange={(e) => st().updateWindow(move.id, win.id, { type: e.target.value as FrameWindowType })}
        >
          {WINDOW_TYPES.map((t) => (
            <option key={t} value={t}>
              {WINDOW_TYPE_META[t].label}
            </option>
          ))}
        </select>
        <FrameInput
          label="Start"
          value={win.startFrame}
          min={0}
          max={Math.min(win.endFrame, last)}
          testId="timeline-window-start"
          onCommit={(v) =>
            st().updateWindow(move.id, win.id, resizeRangeStart(win, v, total), { coalesceKey: `tl-win-start-${win.id}` })
          }
        />
        <FrameInput
          label="End"
          value={win.endFrame}
          min={Math.max(0, win.startFrame)}
          max={last}
          testId="timeline-window-end"
          onCommit={(v) =>
            st().updateWindow(move.id, win.id, resizeRangeEnd(win, v, total), { coalesceKey: `tl-win-end-${win.id}` })
          }
        />
        <span className="num shrink-0 text-forge-300">
          {len}f · {framesToSeconds(len, move.fps).toFixed(3)}s
        </span>
        {(win.startFrame < 0 || win.endFrame > last) && (
          <span className="shrink-0 rounded bg-red-950 px-1.5 py-0.5 text-[10px] font-semibold text-red-300 uppercase" title="Range exceeds the move length">
            out of range
          </span>
        )}
        <span className="hidden truncate text-forge-400 xl:inline">{meta.description}</span>
        <button
          type="button"
          className="btn btn-danger ml-auto"
          data-testid="btn-delete-window"
          title="Delete window (Delete)"
          onClick={() => {
            st().removeWindow(move.id, win.id);
            st().selectWindow(null);
          }}
        >
          <Trash2 size={13} /> Delete
        </button>
      </div>
    );
  }

  if (hb) {
    const len = hb.endFrame - hb.startFrame + 1;
    return (
      <div className={base} data-testid="timeline-selection">
        <Crosshair size={13} style={{ color: HITBOX_COLOR }} className="shrink-0" />
        <span className="max-w-40 truncate font-semibold text-slate-100" title={hb.name}>
          {hb.name}
        </span>
        <span className="badge shrink-0">{hb.shape}</span>
        <FrameInput
          label="Start"
          value={hb.startFrame}
          min={0}
          max={Math.min(hb.endFrame, last)}
          testId="timeline-hitbox-start"
          onCommit={(v) =>
            st().updateHitbox(move.id, hb.id, resizeRangeStart(hb, v, total), { coalesceKey: `tl-hb-start-${hb.id}` })
          }
        />
        <FrameInput
          label="End"
          value={hb.endFrame}
          min={Math.max(0, hb.startFrame)}
          max={last}
          testId="timeline-hitbox-end"
          onCommit={(v) =>
            st().updateHitbox(move.id, hb.id, resizeRangeEnd(hb, v, total), { coalesceKey: `tl-hb-end-${hb.id}` })
          }
        />
        <span className="num shrink-0 text-forge-300">
          {len}f · {framesToSeconds(len, move.fps).toFixed(3)}s
        </span>
        <span className="ml-auto shrink-0 text-forge-400">Shape, transform & damage: Inspector</span>
      </div>
    );
  }

  return (
    <div className={`${base} text-forge-400`} data-testid="timeline-selection">
      <Hint k="Click">empty track: add window</Hint>
      <Hint k="Drag">block: move · edges: resize</Hint>
      <Hint k="Space">play</Hint>
      <Hint k=", .">step (Shift ×10)</Hint>
      <Hint k="Del">delete</Hint>
      <Hint k="Ctrl+Wheel">zoom</Hint>
    </div>
  );
});

function Hint({ k, children }: { k: string; children: string }) {
  return (
    <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
      <span className="kbd">{k}</span>
      <span>{children}</span>
    </span>
  );
}
