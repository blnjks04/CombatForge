import {
  memo,
  useMemo,
  useRef,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { Crosshair } from 'lucide-react';
import type { FrameWindow, FrameWindowType, HitboxVolume } from '../../types/combat';
import { CANCEL_CONDITION_META, WINDOW_TYPE_META } from '../../lib/constants';
import { findMove } from '../../lib/combatMath';
import { isCancelWindowType } from '../../lib/hitFeel';
import { useCombatStore } from '../../store/useCombatStore';
import { layoutLanes, newWindowRange, pxToFrame, readableTextColor, tickSpacing, type DragMode, type FrameRange } from './timelineMath';
import { startRangeDrag, startRippleDrag } from './rangeDrag';
import type { RippleItemKind } from './ripple';
import { markSelected } from './selectionFocus';
import { GUTTER_W, HANDLE_W, HITBOX_COLOR, HITBOX_ROW_H, ROW_H, SMALL_BLOCK_PX, SUB_LANE_H } from './layout';

/** Frame grid painted behind a lane (minor = every frame, major = label step). */
export function gridBackground(ppf: number): CSSProperties {
  const { major } = tickSpacing(ppf);
  const layers = [`repeating-linear-gradient(to right, rgba(86,99,126,0.55) 0 1px, transparent 1px ${major * ppf}px)`];
  if (ppf >= 8) layers.push(`repeating-linear-gradient(to right, rgba(54,67,92,0.35) 0 1px, transparent 1px ${ppf}px)`);
  return { backgroundImage: layers.join(',') };
}

// ----------------------------------------------------------------------------- block

function relLum(hex: string): number | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const [r, g, bl] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
}

/** `color` lifted toward white until it reads at ≥ 4.5:1 on the dark gutter (forge-900). */
function legibleOnDark(color: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return color;
  const n = parseInt(m[1], 16);
  const rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const bgLum = relLum('#0b0f16') ?? 0;
  for (let t = 0; t <= 1.0001; t += 0.05) {
    const mix = rgb.map((c) => Math.round(c + (255 - c) * t));
    const hex = `#${mix.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
    if (((relLum(hex) ?? 0) + 0.05) / (bgLum + 0.05) >= 4.5) return hex;
  }
  return '#ffffff';
}

/** Black or white label on a window block, whichever contrasts more (mid-tone reds / blues need pure black). */
function blockTextColor(bg: string): string {
  const l = relLum(bg);
  if (l === null) return readableTextColor(bg);
  const onBlack = (l + 0.05) / 0.05;
  const onWhite = 1.05 / (l + 0.05);
  return onBlack >= onWhite ? '#000000' : '#ffffff';
}

interface BlockProps {
  testId: string;
  range: FrameRange;
  ppf: number;
  top: number;
  height: number;
  selected: boolean;
  variant: 'window' | 'hitbox' | 'rootmotion';
  color: string;
  label: string;
  tooltip: string;
  onHandleDown: (e: ReactPointerEvent<HTMLElement>, mode: DragMode) => void;
  /** Decoration drawn inside the block behind the text (e.g. the root-motion curve). */
  overlay?: ReactNode;
  /** Small tag pinned to the block's top-right corner (e.g. a cancel condition). */
  badge?: ReactNode;
  /**
   * Keyboard: the block is focusable (Tab) and Enter / Space selects it, after which the selection
   * strip below the timeline edits its range numerically and Delete removes it.
   */
  onSelect?: () => void;
}

/** Tab-focusable, Enter / Space = select (timeline blocks and cue markers). */
export function keyboardSelectProps(name: string, selected: boolean, onSelect: (() => void) | undefined) {
  if (!onSelect) return {};
  return {
    tabIndex: 0,
    role: 'button' as const,
    'aria-label': name,
    'aria-pressed': selected,
    onKeyDown: (e: ReactKeyboardEvent<HTMLElement>) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault(); // also keeps the Studio Space (play) hotkey from firing
      onSelect();
    },
  };
}

/** One draggable range bar with start / end resize handles. */
export const RangeBlock = memo(function RangeBlock({
  testId,
  range,
  ppf,
  top,
  height,
  selected,
  variant,
  color,
  label,
  tooltip,
  onHandleDown,
  overlay,
  badge,
  onSelect,
}: BlockProps) {
  const left = range.startFrame * ppf;
  const width = Math.max(1, (range.endFrame - range.startFrame + 1) * ppf);
  const small = width < SMALL_BLOCK_PX;
  const len = range.endFrame - range.startFrame + 1;
  const text =
    variant === 'rootmotion'
      ? width >= 40
        ? label
        : ''
      : width >= 78
        ? `${range.startFrame}–${range.endFrame} · ${len}f`
        : width >= 40
          ? `${range.startFrame}–${range.endFrame}`
          : width >= 20
            ? `${len}`
            : '';
  const fg = variant === 'window' ? blockTextColor(color) : '#fff7ed';

  const style: CSSProperties =
    variant === 'window'
      ? {
          left,
          width,
          top,
          height,
          // opaque fill: the label must reach 4.5:1 (a translucent fill over the dark lane dropped it to ~3.6)
          background: color,
          color: fg,
          boxShadow: selected
            ? `0 0 0 2px #f8fafc, 0 0 0 4px ${color}66, 0 2px 8px rgba(0,0,0,0.6)`
            : `inset 0 0 0 1px ${color}, inset 0 1px 0 rgba(255,255,255,0.25)`,
        }
      : variant === 'rootmotion'
        ? {
            left,
            width,
            top,
            height,
            color: fg,
            background: `linear-gradient(to bottom, ${color}70, ${color}38)`,
            boxShadow: selected
              ? `0 0 0 2px #f8fafc, 0 0 0 4px ${color}66, 0 2px 8px rgba(0,0,0,0.6)`
              : `inset 0 0 0 1px ${color}`,
          }
        : {
          left,
          width,
          top,
          height,
          color: fg,
          backgroundImage: `repeating-linear-gradient(135deg, ${color}b0 0 5px, ${color}60 5px 10px)`,
          boxShadow: selected
            ? `0 0 0 2px #f8fafc, 0 0 0 4px ${color}66`
            : `inset 0 0 0 1px ${color}`,
        };

  const handleBase = 'absolute top-0 bottom-0 z-[2] cursor-ew-resize touch-none';
  return (
    <div
      className={`group absolute flex cursor-grab touch-none items-center overflow-visible rounded-[3px] select-none active:cursor-grabbing data-[dragging=true]:cursor-grabbing ${
        selected ? 'z-[6]' : 'z-[3] hover:z-[5] hover:brightness-110'
      }`}
      style={style}
      data-testid={testId}
      data-tl-block="true"
      data-start={range.startFrame}
      data-end={range.endFrame}
      data-selected={selected || undefined}
      title={tooltip}
      onPointerDown={(e) => onHandleDown(e, 'move')}
      {...keyboardSelectProps(tooltip.split(' · drag')[0], selected, onSelect)}
    >
      {overlay}
      {badge}
      {variant === 'hitbox' && width >= 30 && (
        <Crosshair size={10} className="ml-1 shrink-0 opacity-90" aria-hidden="true" />
      )}
      {text && (
        <span
          className={`num pointer-events-none relative truncate px-1.5 font-mono text-[11px] leading-none font-semibold ${
            variant !== 'window' ? 'drop-shadow-[0_1px_1px_rgba(0,0,0,0.9)]' : ''
          }`}
        >
          {variant === 'hitbox' && width >= 120 ? `${label} · ${text}` : text}
        </span>
      )}
      <div
        className={handleBase}
        style={small ? { left: -HANDLE_W, width: HANDLE_W } : { left: 0, width: HANDLE_W }}
        data-testid={`${testId}-handle-start`}
        title={`Start F${range.startFrame} (drag to resize)`}
        onPointerDown={(e) => onHandleDown(e, 'start')}
      >
        <div className={`absolute inset-y-[3px] left-[2px] w-[2px] rounded bg-current opacity-0 transition-opacity group-hover:opacity-60 ${selected ? 'opacity-60' : ''}`} />
      </div>
      <div
        className={handleBase}
        style={small ? { right: -HANDLE_W, width: HANDLE_W } : { right: 0, width: HANDLE_W }}
        data-testid={`${testId}-handle-end`}
        title={`End F${range.endFrame} (drag to resize)`}
        onPointerDown={(e) => onHandleDown(e, 'end')}
      >
        <div className={`absolute inset-y-[3px] right-[2px] w-[2px] rounded bg-current opacity-0 transition-opacity group-hover:opacity-60 ${selected ? 'opacity-60' : ''}`} />
      </div>
    </div>
  );
});

// ----------------------------------------------------------------------------- ripple helper

/**
 * Alt + edge drag = ripple edit (ripple.ts). Returns true when the ripple drag was started (the
 * caller then skips its normal range drag).
 */
export function maybeStartRipple(
  e: ReactPointerEvent<HTMLElement>,
  mode: DragMode,
  moveId: string,
  kind: RippleItemKind,
  itemId: string,
  ppf: number,
  label: string,
): boolean {
  if (!e.altKey || mode === 'move' || e.button !== 0) return false;
  const snapshot = findMove(useCombatStore.getState().project, moveId)?.move;
  if (!snapshot) return false;
  startRippleDrag(e, { edge: mode, kind, itemId, moveId, snapshot, ppf, label: `Ripple ${label}` });
  return true;
}

/** Condition tag on a cancel window (only when not 'always'). */
function ConditionBadge({ testId, condition }: { testId: string; condition: FrameWindow['condition'] }) {
  if (!condition || condition === 'always') return null;
  const meta = CANCEL_CONDITION_META[condition];
  return (
    <span
      className="pointer-events-none absolute top-[1px] right-1 z-[3] rounded-[2px] px-[3px] font-mono text-[11px] leading-[10px] font-bold text-forge-950 shadow"
      style={{ background: meta.color }}
      data-testid={`${testId}-condition`}
      data-condition={condition}
      title={`${meta.label}: ${meta.description}`}
    >
      {meta.short}
    </span>
  );
}

// ----------------------------------------------------------------------------- window track

interface WindowTrackProps {
  type: FrameWindowType;
  windows: FrameWindow[];
  moveId: string;
  totalFrames: number;
  ppf: number;
  width: number;
  selectedWindowId: string | null;
  /** A/B snapshot windows of this type, drawn as outlines behind the live ones. */
  ghosts?: readonly FrameWindow[];
}

export function windowTrackHeight(laneCount: number): number {
  return Math.max(ROW_H, laneCount * SUB_LANE_H + 6);
}

/** One timeline row for a window type. Click empty space to add a window there. */
export const WindowTrack = memo(function WindowTrack({
  type,
  windows,
  moveId,
  totalFrames,
  ppf,
  width,
  selectedWindowId,
  ghosts,
}: WindowTrackProps) {
  const meta = WINDOW_TYPE_META[type];
  const cancelType = isCancelWindowType(type);
  const { lanes, laneCount } = useMemo(() => layoutLanes(windows), [windows]);
  const rowH = windowTrackHeight(laneCount);
  const laneH = (rowH - 4) / laneCount;

  const onBlockDown = (win: FrameWindow) => (e: ReactPointerEvent<HTMLElement>, mode: DragMode) => {
    if (e.button !== 0) return;
    const s = useCombatStore.getState();
    s.selectWindow(win.id);
    markSelected('window');
    if (maybeStartRipple(e, mode, moveId, 'window', win.id, ppf, `${meta.label} ${mode}`)) return;
    startRangeDrag(e, {
      mode,
      range: win,
      totalFrames,
      ppf,
      label: mode === 'move' ? `Move ${meta.label} window` : `Resize ${meta.label} window`,
      apply: (r) => useCombatStore.getState().updateWindow(moveId, win.id, r),
    });
  };

  // Add on a press + release on empty lane space. (Not `click`: after an Escape-cancelled
  // block drag the browser would fire a click on the lane, the common ancestor.)
  const press = useRef<{ id: number; x: number } | null>(null);
  const onLaneDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    press.current = null;
    if (e.button !== 0 || (e.target as HTMLElement).closest('[data-tl-block]')) return;
    press.current = { id: e.pointerId, x: e.clientX };
  };
  const onLaneUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = press.current;
    press.current = null;
    if (!p || p.id !== e.pointerId || Math.abs(e.clientX - p.x) > 4) return;
    if ((e.target as HTMLElement).closest('[data-tl-block]')) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const frame = pxToFrame(e.clientX - rect.left, ppf);
    if (frame < 0 || frame >= totalFrames) return;
    const r = newWindowRange(frame, totalFrames);
    useCombatStore.getState().addWindow(moveId, type, r.startFrame, r.endFrame);
  };

  return (
    <div className="flex border-b border-forge-800" style={{ height: rowH }}>
      <div
        className="sticky left-0 z-20 flex shrink-0 items-center gap-2 border-r border-forge-700 bg-forge-900 pr-2 pl-2"
        style={{ width: GUTTER_W }}
        title={`${meta.label}: ${meta.description}`}
      >
        <span className="h-3 w-1 shrink-0 rounded-sm" style={{ background: meta.color, boxShadow: `0 0 6px ${meta.color}88` }} />
        <span className="truncate text-[11px] font-semibold" style={{ color: legibleOnDark(meta.color) }}>
          {meta.label}
        </span>
        {windows.length > 1 && <span className="num ml-auto text-[11px] text-forge-400">×{windows.length}</span>}
      </div>
      <div
        className="relative shrink-0 cursor-copy"
        style={{ width, ...gridBackground(ppf) }}
        data-testid={`timeline-track-${type}`}
        title={`Click to add a ${meta.label} window`}
        onPointerDown={onLaneDown}
        onPointerUp={onLaneUp}
        onPointerLeave={() => (press.current = null)}
      >
        {ghosts?.map((g) => (
          <div
            key={`ghost-${g.id}`}
            className="pointer-events-none absolute z-[1] rounded-[3px]"
            style={{
              left: g.startFrame * ppf,
              width: Math.max(1, (g.endFrame - g.startFrame + 1) * ppf),
              top: 1,
              bottom: 1,
              boxShadow: `inset 0 0 0 1.5px ${meta.color}`,
              background: `repeating-linear-gradient(135deg, ${meta.color}1f 0 4px, transparent 4px 8px)`,
              opacity: 0.85,
            }}
            data-testid={`timeline-ghost-${g.id}`}
            data-start={g.startFrame}
            data-end={g.endFrame}
            title={`A/B snapshot: ${meta.label} F${g.startFrame}–F${g.endFrame}`}
            aria-hidden="true"
          />
        ))}
        {windows.map((w) => (
          <RangeBlock
            key={w.id}
            testId={`timeline-window-${w.id}`}
            range={w}
            ppf={ppf}
            top={2 + (lanes[w.id] ?? 0) * laneH + (laneCount > 1 ? 1 : 0)}
            height={laneH - (laneCount > 1 ? 2 : 0)}
            selected={w.id === selectedWindowId}
            variant="window"
            color={meta.color}
            label={meta.label}
            tooltip={`${meta.label} F${w.startFrame}–F${w.endFrame} (${w.endFrame - w.startFrame + 1}f)${
              cancelType && w.condition && w.condition !== 'always' ? ` · ${CANCEL_CONDITION_META[w.condition].label}` : ''
            } · drag to move, edges to resize, Alt+edge = ripple`}
            onHandleDown={onBlockDown(w)}
            onSelect={() => {
              useCombatStore.getState().selectWindow(w.id);
              markSelected('window');
            }}
            badge={cancelType ? <ConditionBadge testId={`timeline-window-${w.id}`} condition={w.condition} /> : undefined}
          />
        ))}
      </div>
    </div>
  );
});

// ----------------------------------------------------------------------------- hitbox lane

interface HitboxLaneProps {
  hitbox: HitboxVolume;
  moveId: string;
  totalFrames: number;
  ppf: number;
  width: number;
  selected: boolean;
}

export const HitboxLane = memo(function HitboxLane({ hitbox, moveId, totalFrames, ppf, width, selected }: HitboxLaneProps) {
  const onDown = (e: ReactPointerEvent<HTMLElement>, mode: DragMode) => {
    if (e.button !== 0) return;
    const s = useCombatStore.getState();
    s.selectHitbox(hitbox.id);
    s.selectWindow(null);
    markSelected('hitbox');
    if (maybeStartRipple(e, mode, moveId, 'hitbox', hitbox.id, ppf, `hitbox ${hitbox.name} ${mode}`)) return;
    startRangeDrag(e, {
      mode,
      range: hitbox,
      totalFrames,
      ppf,
      label: mode === 'move' ? `Move hitbox ${hitbox.name}` : `Resize hitbox ${hitbox.name}`,
      apply: (r) => useCombatStore.getState().updateHitbox(moveId, hitbox.id, r),
    });
  };

  return (
    <div className="flex border-b border-forge-800" style={{ height: HITBOX_ROW_H }}>
      <button
        type="button"
        className={`sticky left-0 z-20 flex shrink-0 cursor-pointer items-center gap-1.5 border-r border-forge-700 pr-2 pl-3 text-left ${
          selected ? 'bg-ember-500/15' : 'bg-forge-900 hover:bg-forge-850'
        }`}
        style={{ width: GUTTER_W }}
        title={`Hitbox "${hitbox.name}" (${hitbox.shape}) · click to select`}
        onClick={() => {
          const s = useCombatStore.getState();
          s.selectHitbox(hitbox.id);
          s.selectWindow(null);
          markSelected('hitbox');
        }}
      >
        <Crosshair size={11} className="shrink-0" style={{ color: HITBOX_COLOR }} aria-hidden="true" />
        <span className={`truncate text-[11px] ${selected ? 'font-semibold text-ember-300' : 'text-slate-300'}`}>{hitbox.name}</span>
      </button>
      <div className="relative shrink-0" style={{ width, ...gridBackground(ppf) }}>
        <RangeBlock
          testId={`timeline-hitbox-${hitbox.id}`}
          range={hitbox}
          ppf={ppf}
          top={3}
          height={HITBOX_ROW_H - 6}
          selected={selected}
          variant="hitbox"
          color={HITBOX_COLOR}
          label={hitbox.name}
          tooltip={`Hitbox ${hitbox.name} F${hitbox.startFrame}–F${hitbox.endFrame} · drag to move, edges to resize, Alt+edge = ripple`}
          onHandleDown={onDown}
          onSelect={() => {
            const s = useCombatStore.getState();
            s.selectHitbox(hitbox.id);
            s.selectWindow(null);
            markSelected('hitbox');
          }}
        />
      </div>
    </div>
  );
});
