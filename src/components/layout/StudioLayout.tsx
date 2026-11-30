import { useCallback, useEffect, useRef, useState } from 'react';
import { InspectorPanel } from '../../features/inspector';
import { TimelinePanel } from '../../features/timeline';
import { Viewport3D } from '../../features/viewport3d';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import { Splitter } from '../ui/Splitter';
import { WeaponMoveList } from './WeaponMoveList';

const STORAGE_KEY = 'combatforge3d.studioLayout.v1';

/** Size limits (px). */
const LEFT = { min: 200, max: 420 };
const RIGHT = { min: 280, max: 560 };
const TIMELINE = { min: 180 };
const MIN_CENTER_W = 380;
const MIN_VIEWPORT_H = 180;
const PAD = 8; // p-2
const SPLIT = 8; // splitter thickness (= old gap-2)

interface StoredLayout {
  left?: number;
  right?: number;
  /** null = automatic (38% of the column, ≥ 260px). */
  timeline?: number | null;
}

/** Defaults scale down a little on narrow (≤1440px) screens. */
function defaultWidths(): { left: number; right: number } {
  const narrow = typeof window !== 'undefined' && window.innerWidth < 1440;
  return narrow ? { left: 236, right: 312 } : { left: 264, right: 344 };
}

function defaultTimeline(columnH: number): number {
  return Math.max(260, Math.round(columnH * 0.38));
}

function loadLayout(): StoredLayout {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const v = JSON.parse(raw) as StoredLayout;
    const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : undefined);
    return { left: num(v.left), right: num(v.right), timeline: num(v.timeline) ?? null };
  } catch {
    return {};
  }
}

function saveLayout(patch: StoredLayout) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...loadLayout(), ...patch }));
  } catch {
    /* storage full / disabled: layout just isn't remembered */
  }
}

function useElementSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, size] as const;
}

/**
 * Studio tab: left list | (viewport over timeline) | right inspector, with drag splitters
 * (persisted to localStorage, double-click resets, arrow keys when focused).
 */
export function StudioLayout() {
  const [initial] = useState(loadLayout);
  const [left, setLeft] = useState(() => initial.left ?? defaultWidths().left);
  const [right, setRight] = useState(() => initial.right ?? defaultWidths().right);
  const [timeline, setTimeline] = useState<number | null>(initial.timeline ?? null);
  const [rootRef, rootSize] = useElementSize<HTMLDivElement>();
  const [colRef, colSize] = useElementSize<HTMLDivElement>();

  // Effective sizes: keep the center column usable when the window is narrow.
  const innerW = rootSize.w > 0 ? rootSize.w - PAD * 2 - SPLIT * 2 : 0;
  const sideBudget = innerW > 0 ? Math.max(LEFT.min + RIGHT.min, innerW - MIN_CENTER_W) : Infinity;
  let effLeft = Math.min(Math.max(left, LEFT.min), LEFT.max);
  let effRight = Math.min(Math.max(right, RIGHT.min), RIGHT.max);
  if (effLeft + effRight > sideBudget) {
    const over = effLeft + effRight - sideBudget;
    const leftShare = (effLeft - LEFT.min) / Math.max(1, effLeft - LEFT.min + effRight - RIGHT.min);
    effLeft = Math.max(LEFT.min, Math.round(effLeft - over * leftShare));
    effRight = Math.max(RIGHT.min, Math.round(sideBudget - effLeft));
  }
  const leftMax = Number.isFinite(sideBudget) ? Math.min(LEFT.max, sideBudget - effRight) : LEFT.max;
  const rightMax = Number.isFinite(sideBudget) ? Math.min(RIGHT.max, sideBudget - effLeft) : RIGHT.max;

  const colH = colSize.h;
  const timelineMax = colH > 0 ? Math.max(TIMELINE.min, colH - SPLIT - MIN_VIEWPORT_H) : 2000;
  const autoTimeline = colH > 0 ? Math.min(defaultTimeline(colH), timelineMax) : 300;
  const effTimeline = timeline === null ? autoTimeline : Math.min(Math.max(timeline, TIMELINE.min), timelineMax);

  const resetLeft = useCallback(() => {
    const d = defaultWidths().left;
    setLeft(d);
    saveLayout({ left: d });
  }, []);
  const resetRight = useCallback(() => {
    const d = defaultWidths().right;
    setRight(d);
    saveLayout({ right: d });
  }, []);
  const resetTimeline = useCallback(() => {
    setTimeline(null);
    saveLayout({ timeline: null });
  }, []);

  return (
    <div
      ref={rootRef}
      className="grid h-full min-h-0"
      style={{ gridTemplateColumns: `${effLeft}px ${SPLIT}px minmax(0,1fr) ${SPLIT}px ${effRight}px`, padding: PAD }}
      data-testid="studio-layout"
    >
      <div className="min-h-0 min-w-0">
        <ErrorBoundary name="Weapons & Moves" id="weapon-move-list">
          <WeaponMoveList />
        </ErrorBoundary>
      </div>
      <Splitter
        orientation="vertical"
        label="왼쪽 패널 너비"
        testId="splitter-left"
        value={effLeft}
        min={LEFT.min}
        max={leftMax}
        onChange={setLeft}
        onCommit={(v) => saveLayout({ left: v })}
        onReset={resetLeft}
      />
      <div
        ref={colRef}
        className="grid min-h-0 min-w-0 grid-cols-[minmax(0,1fr)]"
        style={{ gridTemplateRows: `minmax(0,1fr) ${SPLIT}px ${effTimeline}px` }}
      >
        <div className="min-h-0 min-w-0">
          <ErrorBoundary name="3D Viewport" id="viewport">
            <Viewport3D />
          </ErrorBoundary>
        </div>
        <Splitter
          orientation="horizontal"
          label="타임라인 높이"
          testId="splitter-timeline"
          invert
          value={effTimeline}
          min={TIMELINE.min}
          max={timelineMax}
          onChange={setTimeline}
          onCommit={(v) => saveLayout({ timeline: v })}
          onReset={resetTimeline}
        />
        <div className="min-h-0 min-w-0">
          <ErrorBoundary name="Timeline" id="timeline">
            <TimelinePanel />
          </ErrorBoundary>
        </div>
      </div>
      <Splitter
        orientation="vertical"
        label="인스펙터 너비"
        testId="splitter-right"
        invert
        value={effRight}
        min={RIGHT.min}
        max={rightMax}
        onChange={setRight}
        onCommit={(v) => saveLayout({ right: v })}
        onReset={resetRight}
      />
      <div className="min-h-0 min-w-0">
        <ErrorBoundary name="Inspector" id="inspector">
          <InspectorPanel />
        </ErrorBoundary>
      </div>
    </div>
  );
}
