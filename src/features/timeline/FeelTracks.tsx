import { memo, useMemo, useRef, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { Footprints, Sparkles } from 'lucide-react';
import type { FeedbackCue, FeedbackCueType, MoveData, RootMotionSegment } from '../../types/combat';
import { CUE_TRIGGER_META, FEEDBACK_CUE_META, ROOT_MOTION_COLOR } from '../../lib/constants';
import { CUE_DEFAULT_TICKS, getWhiffFrame, type ContactEvent } from '../../lib/feelTimeline';
import { getCueDelay, getCueTrigger } from '../../lib/hitFeel';
import { FEEL_LIMITS } from '../../lib/feelDefaults';
import { getStudioContacts } from '../../store/studioBridge';
import { useCombatStore } from '../../store/useCombatStore';
import { segmentProgress, toCharacterSpace, totalRootMotion } from '../feel/rootMotion';
import { SHAKE_DEFAULT_DURATION } from '../feel/cameraShake';
import { layoutLanes, newWindowRange, pxToFrame, type DragMode } from './timelineMath';
import { startRangeDrag } from './rangeDrag';
import { markSelected } from './selectionFocus';
import { gridBackground, keyboardSelectProps, maybeStartRipple, RangeBlock } from './Tracks';
import { GUTTER_W, ROW_H } from './layout';
import { useStudioBridgeVersion } from './useStudioBridgeVersion';

/** Default length (frames) of a root-motion segment created by clicking the empty track. */
export const NEW_ROOT_MOTION_LENGTH = 12;
const CUE_LANE_H = 13;
const CUE_SIZE = 10;
/** Pixel width reserved for a cue's short label (for sub-lane packing). */
const CUE_LABEL_W = 34;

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
export function useLaneAdd(ppf: number, totalFrames: number, onAdd: (frame: number) => void) {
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
    if (maybeStartRipple(e, mode, moveId, 'rootMotion', seg.id, ppf, `root motion ${mode}`)) return;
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
          <span className="num ml-auto shrink-0 text-[11px] text-forge-300" data-testid="timeline-rootmotion-total">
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
              onSelect={() => {
                useCombatStore.getState().selectRootMotion(seg.id);
                markSelected('rootMotion');
              }}
              overlay={<ProgressCurve seg={seg} width={w} height={height} ppf={ppf} />}
            />
          );
        })}
      </div>
    </div>
  );
});

// ----------------------------------------------------------------------------- cues

/** Glyph per cue kind (drawn before the short label). */
export const CUE_GLYPHS: Record<FeedbackCueType, string> = {
  camera_shake: '〰',
  sfx_swing: '♪',
  sfx_impact: '♪',
  vfx_spark: '✦',
  rumble: '≋',
  hit_flash: '✸',
  screen_flash: '▣',
  fov_kick: '◎',
  slow_mo: '⧗',
};

export interface CueMarker {
  cue: FeedbackCue;
  trigger: NonNullable<FeedbackCue['trigger']>;
  delay: number;
  /** Move frame the trigger happens at (contact / whiff / cue.frame), null when it cannot be predicted. */
  anchor: number | null;
  /** Where the marker is drawn: anchor + delay (or the cue.frame hint when there is no anchor). */
  drawFrame: number;
  /** Whether the cue fires in the Studio preview with the current contacts. */
  live: boolean;
  /** Number of contacts that fire it (on_hit / on_block). */
  contactCount: number;
}

/**
 * Where each cue is drawn on the timeline. Frame cues sit on their frame. on_hit / on_block cues sit
 * at the first predicted contact frame (respecting `hitboxId`) + delay; on_whiff at the whiff frame +
 * delay. Without a predictable moment the `frame` hint is used and the marker is dimmed.
 */
export function placeCueMarkers(
  move: Pick<MoveData, 'feedbackCues' | 'windows' | 'hitboxes' | 'totalFrames'>,
  contacts: readonly ContactEvent[],
): CueMarker[] {
  const whiff = getWhiffFrame(move);
  return (move.feedbackCues ?? []).map((cue) => {
    const trigger = getCueTrigger(cue);
    const delay = getCueDelay(cue);
    if (trigger === 'frame') return { cue, trigger, delay, anchor: cue.frame, drawFrame: cue.frame + delay, live: true, contactCount: 0 };
    if (trigger === 'on_whiff') {
      if (whiff === null) return { cue, trigger, delay, anchor: null, drawFrame: cue.frame, live: false, contactCount: 0 };
      return { cue, trigger, delay, anchor: whiff, drawFrame: whiff + delay, live: contacts.length === 0, contactCount: 0 };
    }
    const wantBlocked = trigger === 'on_block';
    const all = contacts.filter((c) => !cue.hitboxId || c.hitboxId === cue.hitboxId);
    const matching = all.filter((c) => !!c.blocked === wantBlocked);
    const first = matching[0] ?? all[0];
    if (!first) return { cue, trigger, delay, anchor: null, drawFrame: cue.frame, live: false, contactCount: 0 };
    return { cue, trigger, delay, anchor: first.frame, drawFrame: first.frame + delay, live: matching.length > 0, contactCount: matching.length };
  });
}

/** Greedy sub-lane packing so markers + labels never overlap. */
export function layoutCueLanes(
  cues: readonly { id: string; frame: number }[],
  ppf: number,
  labelW = CUE_LABEL_W,
): { lanes: Record<string, number>; laneCount: number } {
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

/** Effect length drawn after a marker (frames, ≈ real ticks); undefined = instantaneous. */
function cueEffectLength(c: FeedbackCue): number | undefined {
  switch (c.type) {
    case 'camera_shake':
      return c.durationFrames ?? SHAKE_DEFAULT_DURATION;
    case 'vfx_spark':
      return c.durationFrames;
    case 'rumble':
    case 'hit_flash':
    case 'screen_flash':
    case 'fov_kick':
    case 'slow_mo':
      return c.durationFrames ?? CUE_DEFAULT_TICKS[c.type];
    default:
      return undefined;
  }
}

/** Marker shape per trigger: frame = diamond, on_hit = down triangle, on_block = square, on_whiff = ring. */
function CueShape({ trigger, color, selected, dim }: { trigger: CueMarker['trigger']; color: string; selected: boolean; dim: boolean }) {
  const ring = selected ? `0 0 0 2px #f8fafc, 0 0 8px ${color}` : `0 0 0 1px rgba(6,8,12,0.8), 0 0 5px ${color}88`;
  const base: CSSProperties = { opacity: dim ? 0.45 : 1 };
  if (trigger === 'frame')
    return (
      <span
        className="block shrink-0 rotate-45 rounded-[2px] transition-transform group-hover:scale-110"
        style={{ ...base, width: CUE_SIZE - 2, height: CUE_SIZE - 2, margin: 1, background: color, boxShadow: ring }}
        data-shape="diamond"
      />
    );
  if (trigger === 'on_block')
    return (
      <span
        className="block shrink-0 rounded-[1px] transition-transform group-hover:scale-110"
        style={{ ...base, width: CUE_SIZE - 1, height: CUE_SIZE - 1, margin: 0.5, background: color, boxShadow: ring, outline: '1px solid #38bdf8' }}
        data-shape="square"
      />
    );
  if (trigger === 'on_whiff')
    return (
      <span
        className="block shrink-0 rounded-full transition-transform group-hover:scale-110"
        style={{ ...base, width: CUE_SIZE, height: CUE_SIZE, border: `2.5px solid ${color}`, boxShadow: selected ? ring : undefined }}
        data-shape="ring"
      />
    );
  // on_hit: downward triangle (the "impact" shape)
  return (
    <svg
      width={CUE_SIZE + 2}
      height={CUE_SIZE}
      viewBox="0 0 12 10"
      className="shrink-0 transition-transform group-hover:scale-110"
      style={base}
      aria-hidden="true"
      data-shape="triangle"
    >
      <polygon points="0,0 12,0 6,10" fill={color} stroke={selected ? '#f8fafc' : 'rgba(6,8,12,0.85)'} strokeWidth={selected ? 1.6 : 0.8} />
    </svg>
  );
}

interface CueTrackProps {
  move: MoveData;
  totalFrames: number;
  ppf: number;
  width: number;
  selectedId: string | null;
}

/**
 * Feedback Cues row. Frame cues: diamonds on their frame (drag = move the frame). Triggered cues
 * (on_hit / on_block / on_whiff): their own shape at the predicted contact / whiff frame + delay,
 * with a dotted delay leader; dragging them changes the delay (0..60). Click empty space to add.
 */
export const CueTrack = memo(function CueTrack({ move, totalFrames, ppf, width, selectedId }: CueTrackProps) {
  const moveId = move.id;
  // provider answers change with the Lab dummy / hurtboxes / rig too: key on the bridge version
  const bridgeVersion = useStudioBridgeVersion();
  const contacts = useMemo(() => {
    void bridgeVersion;
    return getStudioContacts(move);
  }, [move, bridgeVersion]);
  const markers = useMemo(() => placeCueMarkers(move, contacts), [move, contacts]);
  const { lanes, laneCount } = useMemo(
    () => layoutCueLanes(markers.map((m) => ({ id: m.cue.id, frame: m.drawFrame })), ppf),
    [markers, ppf],
  );
  const rowH = cueTrackHeight(laneCount);
  const laneTop = (rowH - laneCount * CUE_LANE_H) / 2;
  const last = Math.max(0, totalFrames - 1);

  const onCueDown = (m: CueMarker) => (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    const cue = m.cue;
    useCombatStore.getState().selectCue(cue.id);
    markSelected('cue');
    if (m.trigger !== 'frame' && m.anchor !== null) {
      const anchor = m.anchor;
      startRangeDrag(e, {
        mode: 'move',
        range: { startFrame: m.drawFrame, endFrame: m.drawFrame },
        totalFrames: Number.MAX_SAFE_INTEGER,
        ppf,
        label: `Cue delay ${FEEDBACK_CUE_META[cue.type].label}`,
        constrain: (r) => {
          const f = Math.max(anchor, Math.min(anchor + FEEL_LIMITS.cueDelayFrames.max, r.startFrame));
          return { startFrame: f, endFrame: f };
        },
        apply: (r) => {
          const d = r.startFrame - anchor;
          useCombatStore.getState().updateFeedbackCue(moveId, cue.id, { delayFrames: d > 0 || cue.delayFrames !== undefined ? d : undefined });
        },
      });
      return;
    }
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

  const count = move.feedbackCues?.length ?? 0;
  return (
    <div className="flex border-b border-forge-800" style={{ height: rowH }}>
      <div
        className="sticky left-0 z-20 flex shrink-0 items-center gap-2 border-r border-forge-700 bg-forge-900 pr-2 pl-2"
        style={{ width: GUTTER_W }}
        title="Feedback cues: 카메라 셰이크 · 효과음 · VFX · 진동 · 플래시 · FOV · 슬로 모션 (재생 중 자동 발동). ◆ 프레임 · ▼ 적중 시 · ■ 가드 시 · ○ 헛칠 때 (적중/헛침 큐는 예측 접촉 프레임 + 지연 위치에 표시, 드래그 = 지연 변경)"
      >
        <Sparkles size={11} className="shrink-0 text-pink-400" aria-hidden="true" />
        <span className="truncate text-[11px] font-semibold text-pink-300">Feedback Cues</span>
        {count > 0 && <span className="num ml-auto text-[11px] text-forge-400">×{count}</span>}
      </div>
      <div
        className="relative shrink-0 cursor-copy"
        style={{ width, ...gridBackground(ppf) }}
        data-testid="timeline-track-cues"
        title="Click to add a feedback cue"
        {...lane}
      >
        {markers.map((m) => {
          const c = m.cue;
          const meta = FEEDBACK_CUE_META[c.type];
          const selected = c.id === selectedId;
          const cx = m.drawFrame * ppf + ppf / 2;
          const top = laneTop + (lanes[c.id] ?? 0) * CUE_LANE_H;
          const dur = cueEffectLength(c);
          const outOfRange = m.trigger === 'frame' && (c.frame < 0 || c.frame > last);
          const trig = CUE_TRIGGER_META[m.trigger];
          const dim = m.trigger !== 'frame' && !m.live;
          const triggered = m.trigger !== 'frame';
          const triggerText = !triggered
            ? ''
            : ` · ${trig.label}${m.anchor !== null ? ` @F${m.anchor}` : ' (no contact predicted)'}${m.delay ? ` +${m.delay}f` : ''}${
                m.contactCount > 1 ? ` ×${m.contactCount}` : ''
              }${!m.live && m.anchor !== null ? ' · not firing in this preview' : ''}`;
          return (
            <div key={c.id} className="contents">
              {triggered && m.anchor !== null && m.delay > 0 && (
                <div
                  className="pointer-events-none absolute border-t border-dotted"
                  style={{ left: m.anchor * ppf + ppf / 2, width: m.delay * ppf, top: top + CUE_LANE_H / 2, borderColor: `${meta.color}cc` }}
                  aria-hidden="true"
                />
              )}
              {dur !== undefined && dur > 0 && (
                <div
                  className="pointer-events-none absolute rounded-r-sm"
                  style={{
                    left: cx,
                    width: dur * ppf,
                    top: top + CUE_LANE_H / 2 - 2,
                    height: 4,
                    opacity: dim ? 0.4 : 1,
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
                data-trigger={m.trigger}
                data-draw-frame={m.drawFrame}
                data-delay={m.delay}
                data-live={m.live}
                data-selected={selected || undefined}
                title={`${meta.label} @F${c.frame} · intensity ${c.intensity}${c.pitch !== undefined ? ` · pitch ${c.pitch}` : ''}${
                  c.durationFrames !== undefined ? ` · ${c.durationFrames}f` : ''
                }${triggerText}${outOfRange ? ' · OUT OF RANGE' : ''} · drag to ${triggered && m.anchor !== null ? 'change the delay' : 'move'}`}
                onPointerDown={onCueDown(m)}
                {...keyboardSelectProps(
                  `${meta.label} cue @F${c.frame}${triggerText}`,
                  selected,
                  () => {
                    useCombatStore.getState().selectCue(c.id);
                    markSelected('cue');
                  },
                )}
              >
                <CueShape trigger={m.trigger} color={meta.color} selected={selected} dim={dim} />
                {ppf >= 5 && (
                  <span
                    className={`pointer-events-none ml-[3px] font-mono text-[11px] leading-none font-bold whitespace-nowrap ${selected ? 'text-slate-50' : ''}`}
                    style={selected ? undefined : { color: meta.color, opacity: dim ? 0.55 : 1 }}
                  >
                    {CUE_GLYPHS[c.type]}
                    {meta.short}
                    {triggered && m.delay > 0 ? `+${m.delay}` : ''}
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
