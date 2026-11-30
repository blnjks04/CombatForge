import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Film } from 'lucide-react';
import type { FeedbackCue, FrameWindow, FrameWindowType, MoveData, RootMotionSegment } from '../../types/combat';
import { WINDOW_TYPES } from '../../lib/constants';
import { useActiveMove, useCombatStore } from '../../store/useCombatStore';
import { anchoredScrollLeft, clampZoom, DEFAULT_PX_PER_FRAME, fitZoom, zoomIn, zoomOut } from './timelineMath';
import { GUTTER_W, RULER_H, SECTION_H, TAIL_FRAMES } from './layout';
import { TransportBar } from './TransportBar';
import { Ruler } from './Ruler';
import { PlayheadLine } from './Playhead';
import { HitboxLane, WindowTrack } from './Tracks';
import { SelectionStrip } from './SelectionStrip';
import { CueTrack, RootMotionTrack } from './FeelTracks';

/** Bottom-center Studio panel: 60 fps frame-window timeline editor. */
export function TimelinePanel() {
  const move = useActiveMove();
  return (
    // contain:inline-size: the (wide, scrollable) timeline content must not widen the layout's grid column
    <section className="panel h-full w-full [contain:inline-size]" data-testid="timeline-panel">
      {move ? <TimelineEditor move={move} /> : <EmptyState />}
    </section>
  );
}

function EmptyState() {
  return (
    <>
      <div className="panel-header">Timeline</div>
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
    if (fitMode.current && frameAreaW > 0) fitNow();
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
      <div ref={scrollRef} className="relative min-h-0 flex-1 overflow-auto bg-forge-950" data-testid="timeline-scroll">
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
  const segments = move.rootMotion ?? NO_SEGMENTS;
  const cues = move.feedbackCues ?? NO_CUES;
  const total = Math.max(1, Math.round(move.totalFrames));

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
    for (const c of cues) m = Math.max(m, c.frame);
    return m;
  }, [move.windows, move.hitboxes, segments, cues, total]);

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
          <span className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">Frames</span>
          <span className="num text-[9px] text-forge-400">{move.fps || 60} fps · 1f = {(1000 / (move.fps || 60)).toFixed(1)}ms</span>
        </div>
        <Ruler ppf={ppf} totalFrames={total} fps={move.fps || 60} width={contentW} />
      </div>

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
        />
      ))}

      {/* hitbox section */}
      <div className="flex border-y border-forge-700 bg-forge-850" style={{ height: SECTION_H }}>
        <div
          className="sticky left-0 z-20 flex shrink-0 items-center border-r border-forge-700 bg-forge-850 px-2 text-[10px] font-semibold tracking-wider text-slate-400 uppercase"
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
          className="sticky left-0 z-20 flex shrink-0 items-center border-r border-forge-700 bg-forge-850 px-2 text-[10px] font-semibold tracking-wider text-slate-400 uppercase"
          style={{ width: GUTTER_W }}
        >
          Motion & Feel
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
      <CueTrack cues={cues} moveId={move.id} totalFrames={total} ppf={ppf} width={contentW} selectedId={selectedCueId} />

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
