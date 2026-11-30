import { memo, useMemo, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { Footprints, Sparkles } from 'lucide-react';
import type { FeedbackCue, RootMotionSegment } from '../../types/combat';
import { FEEDBACK_CUE_META, ROOT_MOTION_COLOR } from '../../lib/constants';
import { useCombatStore } from '../../store/useCombatStore';
import { segmentProgress, toCharacterSpace, totalRootMotion } from '../feel/rootMotion';
import { SHAKE_DEFAULT_DURATION } from '../feel/cameraShake';
import { layoutLanes, newWindowRange, pxToFrame, type DragMode } from './timelineMath';
import { startRangeDrag } from './rangeDrag';
import { markSelected } from './selectionFocus';
import { gridBackground, RangeBlock } from './Tracks';
import { GUTTER_W, ROW_H } from './layout';

/** Default length (frames) of a root-motion segment created by clicking the empty track. */
export const NEW_ROOT_MOTION_LENGTH = 12;
const CUE_LANE_H = 13;
const CUE_SIZE = 10;
/** Pixel width reserved for a cue's short label (for sub-lane packing). */
const CUE_LABEL_W = 26;

const fmtM = (v: number) => `${Math.abs(v) < 0.005 ? '0.00' : Math.abs(v).toFixed(2)}`;

/** Compact "↑0.50m →0.20m ↻30°" description of a segment (zero parts omitted, forward always shown). */
export function describeRootMotion(seg: Pick<RootMotionSegment, 'forwardMeters' | 'lateralMeters' | 'yawDeg'>): string {
  const parts = [`${seg.forwardMeters < 0 ? '↓' : '↑'}${fmtM(seg.forwardMeters)}m`];
  if (seg.lateralMeters) parts.push(`${seg.lateralMeters < 0 ? '←' : '→'}${fmtM(seg.lateralMeters)}m`);
  if (seg.yawDeg) parts.push(`${seg.yawDeg < 0 ? '↺' : '↻'}${Math.abs(Math.round(seg.yawDeg))}°`);
  return parts.join(' ');
}

/**
 * Press + release on empty lane space (not `click`: after an Escape-cancelled drag the browser
 * would fire a click on the lane). Calls `onAdd(frame)` for frames inside the move.
 */
function useLaneAdd(ppf: number, totalFrames: number, onAdd: (frame: number) => void) {
  const press = useRef<{ id: number; x: number } | null>(null);
  return {
    onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => {
      press.current = null;
      if (e.button !== 0 || (e.target as HTMLElement).closest('[data-tl-block]')) return;
      press.current = { id: e.pointerId, x: e.clientX };
    },
    onPointerUp: (e: ReactPointerEvent<HTMLDivElement>) => {
      const p = press.current;
      press.current = null;
      if (!p || p.id !== e.pointerId || Math.abs(e.clientX - p.x) > 4) return;
      if ((e.target as HTMLElement).closest('[data-tl-block]')) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const frame = pxToFrame(e.clientX - rect.left, ppf);
      if (frame < 0 || frame >= totalFrames) return;
      onAdd(frame);
    },
    onPointerLeave: () => {
      press.current = null;
    },
  };
}

// ----------------------------------------------------------------------------- root motion

interface RootMotionTrackProps {
  segments: RootMotionSegment[];
  moveId: string;
  totalFrames: number;
  ppf: number;
  width: number;
  selectedId: string | null;
}

export function rootMotionTrackHeight(laneCount: number): number {
  return Math.max(ROW_H + 6, laneCount * 18 + 6);
}

/** Eased forward-progress curve drawn inside a segment bar. */
function ProgressCurve({ seg, width, height, ppf }: { seg: RootMotionSegment; width: number; height: number; ppf: number }) {
  if (width < 16 || height < 8) return null;
  const n = Math.max(2, Math.min(48, Math.round(width / 4)));
  const pts: string[] = [];
  for (let i = 0; i <= n; i++) {
    const x = (i / n) * width;
    const p = segmentProgress(seg, seg.startFrame + x / ppf);
    pts.push(`${x.toFixed(1)},${(height - 2 - p * (height - 4)).toFixed(1)}`);
  }
  return (
    <svg className="pointer-events-none absolute inset-0" width={width} height={height} aria-hidden="true">
      <polyline points={pts.join(' ')} fill="none" stroke="rgba(255,247,237,0.75)" strokeWidth={1.25} />
    </svg>
  );
}

/** Root Motion row: segments as bars (drag to move, edges to resize); click empty space to add. */
export const RootMotionTrack = memo(function RootMotionTrack({ segments, moveId, totalFrames, ppf, width, selectedId }: RootMotionTrackProps) {
  const { lanes, laneCount } = useMemo(() => layoutLanes(segments), [segments]);
  const rowH = rootMotionTrackHeight(laneCount);
  const laneH = (rowH - 4) / laneCount;
  const total = useMemo(() => toCharacterSpace(totalRootMotion({ rootMotion: segments, totalFrames })), [segments, totalFrames]);

  const onBlockDown = (seg: RootMotionSegment) => (e: ReactPointerEvent<HTMLElement>, mode: DragMode) => {
    if (e.button !== 0) return;
    useCombatStore.getState().selectRootMotion(seg.id);
    markSelected('rootMotion');
    startRangeDrag(e, {
      mode,
      range: seg,
      totalFrames,
      ppf,
      label: mode === 'move' ? 'Move root motion' : 'Resize root motion',
      apply: (r) => useCombatStore.getState().updateRootMotionSegment(moveId, seg.id, r),
    });
  };

  const lane = useLaneAdd(ppf, totalFrames, (frame) => {
    const r = newWindowRange(frame, totalFrames, NEW_ROOT_MOTION_LENGTH);
    useCombatStore.getState().addRootMotionSegment(moveId, r);
    markSelected('rootMotion');
  });

  return (
    <div className="flex border-b border-forge-800" style={{ height: rowH }}>
      <div
        className="sticky left-0 z-20 flex shrink-0 items-center gap-2 border-r border-forge-700 bg-forge-900 pr-2 pl-2"
        style={{ width: GUTTER_W }}
        title={`Root Motion: 캐릭터 루트 이동/회전 커브 · 합계 전진 ${total.forward.toFixed(2)}m, 우측 ${total.right.toFixed(2)}m, 회전 ${Math.round(total.yawDeg)}°`}
      >
        <Footprints size={11} className="shrink-0" style={{ color: ROOT_MOTION_COLOR }} aria-hidden="true" />
        <span className="truncate text-[11px] font-semibold" style={{ color: ROOT_MOTION_COLOR }}>
          Root Motion
        </span>
        {segments.length > 0 && (
          <span className="num ml-auto shrink-0 text-[10px] text-forge-300" data-testid="timeline-rootmotion-total">
            {total.forward.toFixed(1)}m
          </span>
        )}
      </div>
      <div
        className="relative shrink-0 cursor-copy"
        style={{ width, ...gridBackground(ppf) }}
        data-testid="timeline-track-root_motion"
        title="Click to add a root motion segment"
        {...lane}
      >
        {segments.map((seg) => {
          const top = 2 + (lanes[seg.id] ?? 0) * laneH + (laneCount > 1 ? 1 : 0);
          const height = laneH - (laneCount > 1 ? 2 : 0);
          const w = Math.max(1, (seg.endFrame - seg.startFrame + 1) * ppf);
          const desc = describeRootMotion(seg);
          return (
            <RangeBlock
              key={seg.id}
              testId={`timeline-rootmotion-${seg.id}`}
              range={seg}
              ppf={ppf}
              top={top}
              height={height}
              selected={seg.id === selectedId}
              variant="rootmotion"
              color={ROOT_MOTION_COLOR}
              label={desc}
              tooltip={`Root motion F${seg.startFrame}–F${seg.endFrame} · ${desc} · ${seg.easing} · drag to move, edges to resize`}
              onHandleDown={onBlockDown(seg)}
              overlay={<ProgressCurve seg={seg} width={w} height={height} ppf={ppf} />}
            />
          );
        })}
      </div>
    </div>
  );
});

// ----------------------------------------------------------------------------- cues

interface CueTrackProps {
  cues: FeedbackCue[];
  moveId: string;
  totalFrames: number;
  ppf: number;
  width: number;
  selectedId: string | null;
}

/** Greedy sub-lane packing so diamonds + labels never overlap. */
export function layoutCueLanes(cues: readonly FeedbackCue[], ppf: number, labelW = CUE_LABEL_W): { lanes: Record<string, number>; laneCount: number } {
  const sorted = [...cues].sort((a, b) => a.frame - b.frame || a.id.localeCompare(b.id));
  const ends: number[] = [];
  const lanes: Record<string, number> = {};
  for (const c of sorted) {
    const x0 = c.frame * ppf + ppf / 2 - CUE_SIZE / 2;
    let lane = ends.findIndex((end) => end <= x0);
    if (lane === -1) {
      lane = ends.length;
      ends.push(0);
    }
    ends[lane] = x0 + CUE_SIZE + 3 + labelW;
    lanes[c.id] = lane;
  }
  return { lanes, laneCount: Math.max(1, ends.length) };
}

export function cueTrackHeight(laneCount: number): number {
  return Math.max(ROW_H + 2, laneCount * CUE_LANE_H + 6);
}

/** Feedback Cues row: diamond markers (drag horizontally); click empty space to add a cue. */
export const CueTrack = memo(function CueTrack({ cues, moveId, totalFrames, ppf, width, selectedId }: CueTrackProps) {
  const { lanes, laneCount } = useMemo(() => layoutCueLanes(cues, ppf), [cues, ppf]);
  const rowH = cueTrackHeight(laneCount);
  const laneTop = (rowH - laneCount * CUE_LANE_H) / 2;
  const last = Math.max(0, totalFrames - 1);

  const onCueDown = (cue: FeedbackCue) => (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    useCombatStore.getState().selectCue(cue.id);
    markSelected('cue');
    startRangeDrag(e, {
      mode: 'move',
      range: { startFrame: cue.frame, endFrame: cue.frame },
      totalFrames,
      ppf,
      label: `Move ${FEEDBACK_CUE_META[cue.type].label} cue`,
      apply: (r) => useCombatStore.getState().updateFeedbackCue(moveId, cue.id, { frame: r.startFrame }),
    });
  };

  const lane = useLaneAdd(ppf, totalFrames, (frame) => {
    useCombatStore.getState().addFeedbackCue(moveId, { frame });
    markSelected('cue');
  });

  return (
    <div className="flex border-b border-forge-800" style={{ height: rowH }}>
      <div
        className="sticky left-0 z-20 flex shrink-0 items-center gap-2 border-r border-forge-700 bg-forge-900 pr-2 pl-2"
        style={{ width: GUTTER_W }}
        title="Feedback cues: 카메라 셰이크 · 효과음 · VFX 타이밍 (재생 중 SFX 자동 재생)"
      >
        <Sparkles size={11} className="shrink-0 text-pink-400" aria-hidden="true" />
        <span className="truncate text-[11px] font-semibold text-pink-300">Feedback Cues</span>
        {cues.length > 0 && <span className="num ml-auto text-[10px] text-forge-400">×{cues.length}</span>}
      </div>
      <div
        className="relative shrink-0 cursor-copy"
        style={{ width, ...gridBackground(ppf) }}
        data-testid="timeline-track-cues"
        title="Click to add a feedback cue"
        {...lane}
      >
        {cues.map((c) => {
          const meta = FEEDBACK_CUE_META[c.type];
          const selected = c.id === selectedId;
          const cx = c.frame * ppf + ppf / 2;
          const top = laneTop + (lanes[c.id] ?? 0) * CUE_LANE_H;
          const dur = c.type === 'camera_shake' ? (c.durationFrames ?? SHAKE_DEFAULT_DURATION) : c.type === 'vfx_spark' ? c.durationFrames : undefined;
          const outOfRange = c.frame < 0 || c.frame > last;
          return (
            <div key={c.id} className="contents">
              {dur !== undefined && dur > 0 && (
                <div
                  className="pointer-events-none absolute rounded-r-sm"
                  style={{
                    left: cx,
                    width: dur * ppf,
                    top: top + CUE_LANE_H / 2 - 2,
                    height: 4,
                    background: `linear-gradient(to right, ${meta.color}90, ${meta.color}00)`,
                  }}
                  aria-hidden="true"
                />
              )}
              <div
                className={`group absolute flex cursor-grab touch-none items-center select-none active:cursor-grabbing data-[dragging=true]:cursor-grabbing ${
                  selected ? 'z-[6]' : 'z-[3] hover:z-[5]'
                }`}
                style={{ left: cx - CUE_SIZE / 2, top, height: CUE_LANE_H }}
                data-testid={`timeline-cue-${c.id}`}
                data-tl-block="true"
                data-frame={c.frame}
                data-type={c.type}
                data-selected={selected || undefined}
                title={`${meta.label} @F${c.frame} · intensity ${c.intensity}${c.pitch !== undefined ? ` · pitch ${c.pitch}` : ''}${
                  c.durationFrames !== undefined ? ` · ${c.durationFrames}f` : ''
                }${outOfRange ? ' · OUT OF RANGE' : ''} · drag to move`}
                onPointerDown={onCueDown(c)}
              >
                <span
                  className="block shrink-0 rotate-45 rounded-[2px] transition-transform group-hover:scale-110"
                  style={{
                    width: CUE_SIZE - 2,
                    height: CUE_SIZE - 2,
                    margin: 1,
                    background: meta.color,
                    boxShadow: selected ? `0 0 0 2px #f8fafc, 0 0 8px ${meta.color}` : `0 0 0 1px rgba(6,8,12,0.8), 0 0 5px ${meta.color}88`,
                  }}
                />
                {ppf >= 5 && (
                  <span
                    className={`pointer-events-none ml-[3px] font-mono text-[9px] leading-none font-bold ${selected ? 'text-slate-50' : ''}`}
                    style={selected ? undefined : { color: meta.color }}
                  >
                    {meta.short}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
});
