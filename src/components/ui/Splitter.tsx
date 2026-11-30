import { useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';

export interface SplitterProps {
  /**
   * `vertical`: a vertical bar between two columns (drag left/right, `col-resize`).
   * `horizontal`: a horizontal bar between two rows (drag up/down, `row-resize`).
   */
  orientation: 'vertical' | 'horizontal';
  /** Current size (px) of the panel this splitter controls. */
  value: number;
  min: number;
  max: number;
  /** Called continuously while dragging / on every key press with the clamped size. */
  onChange: (value: number) => void;
  /** Called once when a drag or key press ends (persist here). */
  onCommit?: (value: number) => void;
  /** Double-click / Enter. */
  onReset: () => void;
  /**
   * The controlled panel sits after the splitter (right column / bottom row), so moving the
   * pointer right/down makes it smaller.
   */
  invert?: boolean;
  label: string;
  testId: string;
  /** Arrow-key step in px (Shift = ×4). */
  step?: number;
  className?: string;
}

const clampTo = (v: number, min: number, max: number) => Math.round(Math.min(max, Math.max(min, v)));

/**
 * Accessible drag handle (`role="separator"`) for resizable layouts: pointer drag with capture,
 * arrow keys when focused (Shift = bigger steps), Enter / double-click resets.
 */
export function Splitter({
  orientation,
  value,
  min,
  max,
  onChange,
  onCommit,
  onReset,
  invert = false,
  label,
  testId,
  step = 16,
  className = '',
}: SplitterProps) {
  const drag = useRef<{ pointerId: number; start: number; startValue: number; last: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const horizontal = orientation === 'horizontal';
  const safeMax = Math.max(min, max);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { pointerId: e.pointerId, start: horizontal ? e.clientY : e.clientX, startValue: value, last: value };
    setDragging(true);
    document.body.style.cursor = horizontal ? 'row-resize' : 'col-resize';
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const delta = (horizontal ? e.clientY : e.clientX) - d.start;
    const next = clampTo(d.startValue + (invert ? -delta : delta), min, safeMax);
    if (next !== d.last) {
      d.last = next;
      onChange(next);
    }
  };

  const endDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    drag.current = null;
    setDragging(false);
    document.body.style.cursor = '';
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    onCommit?.(d.last);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const dec = horizontal ? 'ArrowUp' : 'ArrowLeft';
    const inc = horizontal ? 'ArrowDown' : 'ArrowRight';
    if (e.key === 'Enter') {
      e.preventDefault();
      onReset();
      return;
    }
    if (e.key !== dec && e.key !== inc) return;
    e.preventDefault(); // also keeps global hotkeys from seeing it
    const dir = (e.key === inc ? 1 : -1) * (invert ? -1 : 1);
    const next = clampTo(value + dir * step * (e.shiftKey ? 4 : 1), min, safeMax);
    if (next !== value) {
      onChange(next);
      onCommit?.(next);
    }
  };

  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation={horizontal ? 'horizontal' : 'vertical'}
      aria-label={label}
      aria-valuenow={Math.round(value)}
      aria-valuemin={Math.round(min)}
      aria-valuemax={Math.round(safeMax)}
      title={`${label}: 드래그해서 크기 조절 · 화살표 키 (Shift ×4) · 더블클릭/Enter 초기화`}
      data-testid={testId}
      data-dragging={dragging ? 'true' : 'false'}
      className={`splitter ${horizontal ? 'h-2 w-full' : 'h-full w-2'} ${className}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onLostPointerCapture={endDrag}
      onDoubleClick={(e) => {
        e.preventDefault();
        onReset();
      }}
      onKeyDown={onKeyDown}
    />
  );
}
