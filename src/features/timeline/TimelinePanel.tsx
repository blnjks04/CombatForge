import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Activity, Film } from 'lucide-react';
import type { AnimSpeedSegment, FeedbackCue, FrameWindow, FrameWindowType, HurtboxWindow, MoveData, RootMotionSegment } from '../../types/combat';
import { WINDOW_TYPES } from '../../lib/constants';
import { useActiveMove, useCombatStore } from '../../store/useCombatStore';
import { useLabStore } from '../../store/useLabStore';
import { getStudioTipSpeed } from '../../store/studioBridge';
import { anchoredScrollLeft, clampZoom, DEFAULT_PX_PER_FRAME, fitZoom, zoomIn, zoomOut } from './timelineMath';
import { GUTTER_W, RULER_H, SECTION_H, TAIL_FRAMES } from './layout';
import { TransportBar } from './TransportBar';
import { Ruler } from './Ruler';
import { PlayheadLine } from './Playhead';
import { HitboxLane, WindowTrack } from './Tracks';
import { SelectionStrip } from './SelectionStrip';
import { CueTrack, RootMotionTrack } from './FeelTracks';
import { AnimSpeedTrack, HurtboxWindowTrack, MarkersLane, SpeedGraphLane } from './ExtraTracks';
import { FeelPlaybackBar } from './PlaybackControls';
import { useStudioBridgeVersion } from './useStudioBridgeVersion';

/** Bottom-center Studio panel: 60 fps frame-window timeline editor. */
export function TimelinePanel() {
  const move = useActiveMove();
  return (
    // contain:inline-size: the (wide, scrollable) timeline content must not widen the layout's grid column
    <section className="panel h-full w-full [contain:inline-size]" data-testid="timeline-panel" aria-labelledby="timeline-title">
      <h3 id="timeline-title" className="sr-only">
        Timeline
      </h3>
      {move ? <TimelineEditor move={move} /> : <EmptyState />}
    </section>
  );
}

function EmptyState() {
  return (
    <>
      <div className="panel-header" aria-hidden="true">
        Timeline
      </div>
      <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center" data-testid="timeline-empty">
        <Film size={28} className="text-forge-500" aria-hidden="true" />
        <div className="text-sm font-semibold text-slate-300">No move selected</div>
        <div className="max-w-sm text-xs text-forge-300">
          Select a move in the weapon list on the left (or add one) to edit its startup, active, recovery, cancel,
          armor and i-frame windows on a 60 fps frame timeline.
        </div>
      </div>
    </>
  );
}

const EMPTY: FrameWindow[] = [];
const NO_SEGMENTS: RootMotionSegment[] = [];
const NO_CUES: FeedbackCue[] = [];
const NO_ANIM: AnimSpeedSegment[] = [];
const NO_HBW: HurtboxWindow[] = [];

function TimelineEditor({ move }: { move: MoveData }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [ppf, setPpf] = useState(DEFAULT_PX_PER_FRAME);
  const [viewW, setViewW] = useState(0);
  const fitMode = useRef(true);
  const pendingScroll = useRef<number | null>(null);
  const ppfRef = useRef(ppf);
  const frameAreaW = Math.max(0, viewW - GUTTER_W);
  const frameAreaRef = useRef(frameAreaW);
  useLayoutEffect(() => {
    ppfRef.current = ppf;
    frameAreaRef.current = frameAreaW;
  });

  // ---- measure the visible width
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => setViewW(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // ---- fit: on move switch, and while in fit mode when size / length changes
  const fitNow = useCallback(() => {
    const avail = frameAreaRef.current;
    if (avail <= 0) return;
    const next = fitZoom(avail - 8, move.totalFrames);
    if (next === ppfRef.current) {
      if (scrollRef.current) scrollRef.current.scrollLeft = 0;
      return;
    }
    pendingScroll.current = 0;
    setPpf(next);
  }, [move.totalFrames]);

  useLayoutEffect(() => {
    fitMode.current = true;
    if (scrollRef.current) scrollRef.current.scrollLeft = 0;
  }, [move.id]);

  useLayoutEffect(() => {
    // not during a drag (ripple edits change the length live): the cursor would slide off the edge
    if (fitMode.current && frameAreaW > 0 && !useCombatStore.getState()._batch) fitNow();
  }, [frameAreaW, move.id, fitNow]);

  // ---- zoom with an anchor (cursor, else visible playhead, else left edge)
  const zoomTo = useCallback((nextRaw: number, anchorClientX?: number) => {
    const el = scrollRef.current;
    const cur = ppfRef.current;
    const next = clampZoom(nextRaw);
    if (!el || next === cur) return;
    fitMode.current = false;
    const area = frameAreaRef.current;
    let anchor = 0;
    if (anchorClientX !== undefined) {
      anchor = Math.max(0, Math.min(area, anchorClientX - el.getBoundingClientRect().left - GUTTER_W));
    } else {
      const playPx = useCombatStore.getState().currentFrame * cur - el.scrollLeft;
      if (playPx >= 0 && playPx <= area) anchor = playPx;
    }
    pendingScroll.current = anchoredScrollLeft(el.scrollLeft, anchor, cur, next);
    setPpf(next);
  }, []);

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && pendingScroll.current !== null) {
      el.scrollLeft = pendingScroll.current;
      pendingScroll.current = null;
    }
  }, [ppf]);

  // ---- Ctrl/Cmd + wheel zoom (native listener: React wheel handlers are passive)
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const cur = ppfRef.current;
      zoomTo(e.deltaY < 0 ? zoomIn(cur) : zoomOut(cur), e.clientX);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomTo]);

  // ---- keep the playhead in view during playback (no React re-render)
  useEffect(() => {
    return useCombatStore.subscribe((s, prev) => {
      if (s.currentFrame === prev.currentFrame || !s.isPlaying) return;
      const el = scrollRef.current;
      if (!el) return;
      const px = s.currentFrame * ppfRef.current;
      const area = frameAreaRef.current;
      if (px < el.scrollLeft) el.scrollLeft = Math.max(0, px - 16);
      else if (px > el.scrollLeft + area - 24) el.scrollLeft = px - 24;
    });
  }, []);

  const onZoomIn = useCallback(() => zoomTo(zoomIn(ppfRef.current)), [zoomTo]);
  const onZoomOut = useCallback(() => zoomTo(zoomOut(ppfRef.current)), [zoomTo]);
  const onFit = useCallback(() => {
    fitMode.current = true;
    fitNow();
  }, [fitNow]);

  return (
    <>
      <TransportBar
        moveName={move.name}
        totalFrames={move.totalFrames}
        fps={move.fps}
        ppf={ppf}
        onZoomIn={onZoomIn}
        onZoomOut={onZoomOut}
        onFit={onFit}
      />
      <FeelPlaybackBar move={move} />
      <div
        ref={scrollRef}
        className="relative min-h-0 flex-1 overflow-auto bg-forge-950"
        data-testid="timeline-scroll"
        role="group"
        aria-label="Timeline tracks"
      >
        <TrackArea move={move} ppf={ppf} frameAreaW={frameAreaW} />
      </div>
      <SelectionStrip move={move} />
    </>
  );
}

interface TrackAreaProps {
  move: MoveData;
  ppf: number;
  frameAreaW: number;
}

/** Heavy part (rows & blocks). Never re-renders on playback: it does not read currentFrame. */
const TrackArea = memo(function TrackArea({ move, ppf, frameAreaW }: TrackAreaProps) {
  const selectedWindowId = useCombatStore((s) => s.selectedWindowId);
  const selectedHitboxId = useCombatStore((s) => s.selectedHitboxId);
  const selectedRootMotionId = useCombatStore((s) => s.selectedRootMotionId);
  const selectedCueId = useCombatStore((s) => s.selectedCueId);
  const selectedAnimSpeedId = useCombatStore((s) => s.selectedAnimSpeedId);
  const selectedHurtboxWindowId = useCombatStore((s) => s.selectedHurtboxWindowId);
  const showSpeedGraph = useLabStore((s) => s.showSpeedGraph);
  const showGhost = useLabStore((s) => s.showGhost);
  const compare = useLabStore((s) => s.compare);
  const snapshots = useLabStore((s) => s.snapshots);
  const segments = move.rootMotion ?? NO_SEGMENTS;
  const cues = move.feedbackCues ?? NO_CUES;
  const animSpeed = move.animSpeed ?? NO_ANIM;
  const hurtboxWindows = move.hurtboxWindows ?? NO_HBW;
  const total = Math.max(1, Math.round(move.totalFrames));

  // A/B ghost: the compared snapshot's windows (outlines behind the live ones)
  const ghostByType = useMemo(() => {
    if (!showGhost || !compare || compare.moveId !== move.id) return null;
    const snap = snapshots.find((x) => x.id === compare.snapshotId);
    if (!snap) return null;
    const out = {} as Record<FrameWindowType, FrameWindow[]>;
    for (const w of snap.move.windows) (out[w.type] ??= []).push(w);
    return out;
  }, [showGhost, compare, snapshots, move.id]);

  // weapon-tip speed graph (viewport API); hidden when unavailable or switched off
  // (keyed on the bridge version: a GLB rig / clip / weapon change alters the answer for the same move)
  const bridgeVersion = useStudioBridgeVersion();
  const speeds = useMemo(() => {
    void bridgeVersion;
    return showSpeedGraph ? getStudioTipSpeed(move) : null;
  }, [showSpeedGraph, move, bridgeVersion]);

  const byType = useMemo(() => {
    const out = {} as Record<FrameWindowType, FrameWindow[]>;
    for (const w of move.windows) (out[w.type] ??= []).push(w);
    return out;
  }, [move.windows]);

  const maxEnd = useMemo(() => {
    let m = total - 1;
    for (const w of move.windows) m = Math.max(m, w.endFrame);
    for (const h of move.hitboxes) m = Math.max(m, h.endFrame);
    for (const r of segments) m = Math.max(m, r.endFrame);
    for (const c of cues) m = Math.max(m, c.frame + (c.delayFrames ?? 0));
    for (const a of animSpeed) m = Math.max(m, a.endFrame);
    for (const h of hurtboxWindows) m = Math.max(m, h.endFrame);
    return m;
  }, [move.windows, move.hitboxes, segments, cues, animSpeed, hurtboxWindows, total]);

  const contentW = Math.ceil(Math.max(frameAreaW, (Math.max(total, maxEnd + 1) + TAIL_FRAMES) * ppf));
  const endPx = total * ppf;

  return (
    <div className="relative min-h-full" style={{ width: GUTTER_W + contentW }}>
      {/* ruler row (sticky top) */}
      <div className="sticky top-0 z-30 flex" style={{ height: RULER_H }}>
        <div
          className="sticky left-0 z-10 flex shrink-0 flex-col justify-center border-r border-b border-forge-600 bg-forge-850 px-2 leading-tight"
          style={{ width: GUTTER_W }}
        >
          <span className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">Frames</span>
          <span className="num text-[11px] text-forge-400">{move.fps || 60} fps · 1f = {(1000 / (move.fps || 60)).toFixed(1)}ms</span>
        </div>
        <Ruler ppf={ppf} totalFrames={total} fps={move.fps || 60} width={contentW} />
      </div>

      {speeds && speeds.length > 0 && <SpeedGraphLane move={move} speeds={speeds} ppf={ppf} width={contentW} />}
      {WINDOW_TYPES.map((type) => (
        <WindowTrack
          key={type}
          type={type}
          windows={byType[type] ?? EMPTY}
          moveId={move.id}
          totalFrames={total}
          ppf={ppf}
          width={contentW}
          selectedWindowId={selectedWindowId}
          ghosts={ghostByType?.[type]}
        />
      ))}

      {/* hitbox section */}
      <div className="flex border-y border-forge-700 bg-forge-850" style={{ height: SECTION_H }}>
        <div
          className="sticky left-0 z-20 flex shrink-0 items-center border-r border-forge-700 bg-forge-850 px-2 text-[11px] font-semibold tracking-wider text-slate-400 uppercase"
          style={{ width: GUTTER_W }}
        >
          Hitboxes <span className="num ml-1 text-forge-400">({move.hitboxes.length})</span>
        </div>
        <div className="shrink-0" style={{ width: contentW }} />
      </div>
      {move.hitboxes.length === 0 ? (
        <div className="flex h-6 items-center">
          <div className="sticky left-0 shrink-0 px-3 text-[11px] text-forge-400" style={{ width: GUTTER_W + 320 }}>
            No hitboxes on this move. Add one in the Inspector.
          </div>
        </div>
      ) : (
        move.hitboxes.map((hb) => (
          <HitboxLane
            key={hb.id}
            hitbox={hb}
            moveId={move.id}
            totalFrames={total}
            ppf={ppf}
            width={contentW}
            selected={hb.id === selectedHitboxId}
          />
        ))
      )}

      {/* feel section: root motion + feedback cues (appended below the existing rows) */}
      <div className="flex border-y border-forge-700 bg-forge-850" style={{ height: SECTION_H }}>
        <div
          className="sticky left-0 z-20 flex shrink-0 items-center border-r border-forge-700 bg-forge-850 px-2 text-[11px] font-semibold tracking-wider text-slate-400 uppercase"
          style={{ width: GUTTER_W }}
        >
          <span className="flex-1 truncate whitespace-nowrap">Motion & Feel</span>
          <button
            type="button"
            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded normal-case ${showSpeedGraph ? 'bg-cyan-500/20 text-cyan-300' : 'text-forge-400 hover:text-slate-200'}`}
            data-testid="btn-toggle-speed-graph"
            aria-pressed={showSpeedGraph}
            aria-label="Weapon tip speed graph"
            title={
              showSpeedGraph
                ? speeds
                  ? '무기 끝 속도 그래프 숨기기'
                  : '무기 끝 속도 그래프: 뷰포트 속도 데이터 없음 (끄기)'
                : '무기 끝 속도 그래프 표시 (뷰포트가 제공할 때)'
            }
            onClick={() => useLabStore.getState().setDisplay({ showSpeedGraph: !showSpeedGraph })}
          >
            <Activity size={11} aria-hidden="true" />
          </button>
        </div>
        <div className="shrink-0" style={{ width: contentW }} />
      </div>
      <RootMotionTrack
        segments={segments}
        moveId={move.id}
        totalFrames={total}
        ppf={ppf}
        width={contentW}
        selectedId={selectedRootMotionId}
      />
      <CueTrack move={move} totalFrames={total} ppf={ppf} width={contentW} selectedId={selectedCueId} />
      <AnimSpeedTrack items={animSpeed} move={move} ppf={ppf} width={contentW} selectedId={selectedAnimSpeedId} />
      <HurtboxWindowTrack items={hurtboxWindows} move={move} ppf={ppf} width={contentW} selectedId={selectedHurtboxWindowId} />
      <MarkersLane move={move} ppf={ppf} width={contentW} />

      {/* overlay: past-end dim, end boundary, playhead */}
      <div className="pointer-events-none absolute top-0 bottom-0 z-10" style={{ left: GUTTER_W, width: contentW }}>
        <div
          className="absolute right-0 bottom-0"
          style={{
            left: endPx,
            top: RULER_H,
            background:
              'repeating-linear-gradient(135deg, rgba(6,8,12,0.72) 0 6px, rgba(6,8,12,0.6) 6px 12px)',
          }}
        />
        <div className="absolute bottom-0 w-[2px] bg-ember-600/90" style={{ left: endPx - 1, top: RULER_H }} />
        <PlayheadLine ppf={ppf} />
      </div>
    </div>
  );
});
