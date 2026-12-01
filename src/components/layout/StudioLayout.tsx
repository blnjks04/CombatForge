import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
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
  /** null = automatic (38% of the column, 45% under 760px, ≥ 260px). */
  timeline?: number | null;
  /** Side panel hidden (toggle on the splitter) to give the viewport / timeline more room. */
  leftCollapsed?: boolean;
  rightCollapsed?: boolean;
}

/** Defaults scale down on narrow screens (< 1440px, more under 1200px). */
function defaultWidths(): { left: number; right: number } {
  const w = typeof window !== 'undefined' ? window.innerWidth : 1600;
  if (w < 1200) return { left: 216, right: 296 };
  return w < 1440 ? { left: 236, right: 312 } : { left: 264, right: 344 };
}

function defaultTimeline(columnH: number): number {
  // Short screens: the transport / feel bars wrap onto two rows, so the timeline gets a bit more.
  const share = columnH > 0 && columnH < 760 ? 0.45 : 0.38;
  return Math.max(260, Math.round(columnH * share));
}

function loadLayout(): StoredLayout {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const v = JSON.parse(raw) as StoredLayout;
    const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : undefined);
    return {
      left: num(v.left),
      right: num(v.right),
      timeline: num(v.timeline) ?? null,
      leftCollapsed: v.leftCollapsed === true,
      rightCollapsed: v.rightCollapsed === true,
    };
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
  const [leftCollapsed, setLeftCollapsed] = useState(initial.leftCollapsed === true);
  const [rightCollapsed, setRightCollapsed] = useState(initial.rightCollapsed === true);
  const [rootRef, rootSize] = useElementSize<HTMLDivElement>();
  const [colRef, colSize] = useElementSize<HTMLDivElement>();

  // Effective sizes: keep the center column usable when the window is narrow.
  const innerW = rootSize.w > 0 ? rootSize.w - PAD * 2 - SPLIT * 2 : 0;
  const sideBudget = innerW > 0 ? Math.max(LEFT.min + RIGHT.min, innerW - MIN_CENTER_W) : Infinity;
  let effLeft = Math.min(Math.max(left, LEFT.min), LEFT.max);
  let effRight = Math.min(Math.max(right, RIGHT.min), RIGHT.max);
  if (!leftCollapsed && !rightCollapsed && effLeft + effRight > sideBudget) {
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
  const toggleLeft = useCallback(() => {
    setLeftCollapsed((c) => {
      saveLayout({ leftCollapsed: !c });
      return !c;
    });
  }, []);
  const toggleRight = useCallback(() => {
    setRightCollapsed((c) => {
      saveLayout({ rightCollapsed: !c });
      return !c;
    });
  }, []);
  const leftCol = leftCollapsed ? 0 : effLeft;
  const rightCol = rightCollapsed ? 0 : effRight;

  const RAIL = 24; // gutter width while a side panel is hidden (holds the "show" toggle)
  return (
    <div
      ref={rootRef}
      className="grid h-full min-h-0"
      style={{
        gridTemplateColumns: `${leftCol}px ${leftCollapsed ? RAIL : SPLIT}px minmax(0,1fr) ${rightCollapsed ? RAIL : SPLIT}px ${rightCol}px`,
        padding: PAD,
      }}
      data-testid="studio-layout"
    >
      <div className="min-h-0 min-w-0" hidden={leftCollapsed} id="studio-left-panel">
        <ErrorBoundary name="Weapons & Moves" id="weapon-move-list">
          <WeaponMoveList />
        </ErrorBoundary>
      </div>
      <div className="relative min-h-0">
        {!leftCollapsed && (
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
        )}
        <PanelToggle side="left" collapsed={leftCollapsed} onToggle={toggleLeft} label="Weapons & Moves" controls="studio-left-panel" />
      </div>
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
      <div className="relative min-h-0">
        {!rightCollapsed && (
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
        )}
        <PanelToggle side="right" collapsed={rightCollapsed} onToggle={toggleRight} label="Inspector" controls="studio-right-panel" />
      </div>
      <div className="relative min-h-0 min-w-0" hidden={rightCollapsed} id="studio-right-panel">
        <ErrorBoundary name="Inspector" id="inspector">
          <InspectorPanel />
        </ErrorBoundary>
      </div>
    </div>
  );
}

/**
 * Small round button pinned to the top of a side splitter: hides / shows that side panel
 * (more room for the viewport and timeline on narrow screens). Remembered with the layout.
 */
function PanelToggle({
  side,
  collapsed,
  onToggle,
  label,
  controls,
}: {
  side: 'left' | 'right';
  collapsed: boolean;
  onToggle: () => void;
  label: string;
  controls: string;
}) {
  // Points toward where the panel goes (hide) or comes from (show).
  const pointsLeft = side === 'left' ? !collapsed : collapsed;
  const Icon = pointsLeft ? ChevronLeft : ChevronRight;
  return (
    <button
      type="button"
      className="btn btn-icon absolute top-1.5 left-1/2 z-30 h-6 w-6 -translate-x-1/2 rounded-full border-forge-600 bg-forge-850 px-0 text-slate-300 shadow"
      onClick={onToggle}
      aria-expanded={!collapsed}
      aria-controls={controls}
      aria-label={collapsed ? `Show ${label}` : `Hide ${label}`}
      title={collapsed ? `${label} 패널 보이기` : `${label} 패널 숨기기 (뷰포트·타임라인을 넓게)`}
      data-testid={`btn-toggle-${side}-panel`}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
    </button>
  );
}
