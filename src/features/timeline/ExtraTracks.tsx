import { memo, useMemo, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { Activity, Gauge, PersonStanding, Pin } from 'lucide-react';
import type { AnimSpeedSegment, HurtboxWindow, MoveData } from '../../types/combat';
import { useCombatStore } from '../../store/useCombatStore';
import { constrainToGap, freeRangeAt, layoutLanes, type DragMode } from './timelineMath';
import { startRangeDrag } from './rangeDrag';
import { markSelected } from './selectionFocus';
import { gridBackground, maybeStartRipple, RangeBlock } from './Tracks';
import { useLaneAdd } from './FeelTracks';
import { GUTTER_W, ROW_H } from './layout';

/*
 * Phase 4 timeline rows (worker A): Anim Speed (editable, no overlaps), Hurtbox Windows (editable),
 * read-only markers (charge hold, tracking, warp) and the weapon-tip speed graph.
 */

export const ANIM_SPEED_COLOR = '#c084fc';
export const HURTBOX_WINDOW_COLOR = '#34d399';
export const MARKER_COLORS = { charge: '#fbbf24', tracking: '#60a5fa', warp: '#f472b6' } as const;
export const SPEED_GRAPH_COLOR = '#22d3ee';
/** Default length of an anim speed segment / hurtbox window created by clicking the empty track. */
export const NEW_ANIM_SPEED_LENGTH = 8;
export const NEW_HURTBOX_WINDOW_LENGTH = 12;

const fmtRate = (r: number) => `×${(Math.round(r * 100) / 100).toFixed(2)}`;

function Gutter({ icon, label, color, title, extra }: { icon: ReactNode; label: string; color: string; title: string; extra?: ReactNode }) {
  return (
    <div
      className="sticky left-0 z-20 flex shrink-0 items-center gap-2 border-r border-forge-700 bg-forge-900 pr-2 pl-2"
      style={{ width: GUTTER_W }}
      title={title}
    >
      <span className="shrink-0" style={{ color }} aria-hidden="true">
        {icon}
      </span>
      <span className="truncate text-[11px] font-semibold" style={{ color }}>
        {label}
      </span>
      {extra}
    </div>
  );
}

// ----------------------------------------------------------------------------- anim speed

interface RangeTrackProps<T> {
  items: readonly T[];
  move: MoveData;
  ppf: number;
  width: number;
  selectedId: string | null;
}

/** Anim Speed row: play-rate segments (no overlaps). Click empty space to add, drag / resize, Alt+edge ripple. */
export const AnimSpeedTrack = memo(function AnimSpeedTrack({ items, move, ppf, width, selectedId }: RangeTrackProps<AnimSpeedSegment>) {
  const total = Math.max(1, Math.round(move.totalFrames));
  const moveId = move.id;

  const onBlockDown = (seg: AnimSpeedSegment) => (e: ReactPointerEvent<HTMLElement>, mode: DragMode) => {
    if (e.button !== 0) return;
    useCombatStore.getState().selectAnimSpeed(seg.id);
    markSelected('animSpeed');
    if (maybeStartRipple(e, mode, moveId, 'animSpeed', seg.id, ppf, `anim speed ${mode}`)) return;
    const others = items.filter((s) => s.id !== seg.id);
    startRangeDrag(e, {
      mode,
      range: seg,
      totalFrames: total,
      ppf,
      label: mode === 'move' ? 'Move anim speed' : 'Resize anim speed',
      constrain: (r) => constrainToGap(r, seg, others, mode, total),
      apply: (r) => useCombatStore.getState().updateAnimSpeedSegment(moveId, seg.id, r),
    });
  };

  const lane = useLaneAdd(ppf, total, (frame) => {
    const r = freeRangeAt(frame, items, total, NEW_ANIM_SPEED_LENGTH);
    if (!r) return;
    useCombatStore.getState().addAnimSpeedSegment(moveId, r);
    markSelected('animSpeed');
  });

  return (
    <div className="flex border-b border-forge-800" style={{ height: ROW_H + 2 }}>
      <Gutter
        icon={<Gauge size={11} />}
        label="Anim Speed"
        color={ANIM_SPEED_COLOR}
        title="Anim Speed: 애니메이션 재생 속도 구간 (게임플레이 프레임은 그대로, 보이는 소스 시간만 왜곡). 구간끼리 겹칠 수 없음"
        extra={items.length > 0 ? <span className="num ml-auto text-[11px] text-forge-400">×{items.length}</span> : undefined}
      />
      <div
        className="relative shrink-0 cursor-copy"
        style={{ width, ...gridBackground(ppf) }}
        data-testid="timeline-track-anim_speed"
        title="Click to add an anim speed segment"
        {...lane}
      >
        {items.map((seg) => (
          <RangeBlock
            key={seg.id}
            testId={`timeline-animspeed-${seg.id}`}
            range={seg}
            ppf={ppf}
            top={3}
            height={ROW_H - 4}
            selected={seg.id === selectedId}
            variant="rootmotion"
            color={ANIM_SPEED_COLOR}
            label={fmtRate(seg.rate)}
            tooltip={`Anim speed F${seg.startFrame}–F${seg.endFrame} · rate ${fmtRate(seg.rate)} · drag to move, edges to resize, Alt+edge = ripple`}
            onHandleDown={onBlockDown(seg)}
            onSelect={() => {
              useCombatStore.getState().selectAnimSpeed(seg.id);
              markSelected('animSpeed');
            }}
          />
        ))}
      </div>
    </div>
  );
});

// ----------------------------------------------------------------------------- hurtbox windows

/** Hurtbox Windows row: low-profile / reshaped hurtbox frames of the performer (overlaps allowed). */
export const HurtboxWindowTrack = memo(function HurtboxWindowTrack({ items, move, ppf, width, selectedId }: RangeTrackProps<HurtboxWindow>) {
  const total = Math.max(1, Math.round(move.totalFrames));
  const moveId = move.id;
  const { lanes, laneCount } = useMemo(() => layoutLanes(items), [items]);
  const rowH = Math.max(ROW_H + 2, laneCount * 16 + 6);
  const laneH = (rowH - 4) / laneCount;

  const onBlockDown = (w: HurtboxWindow) => (e: ReactPointerEvent<HTMLElement>, mode: DragMode) => {
    if (e.button !== 0) return;
    useCombatStore.getState().selectHurtboxWindow(w.id);
    markSelected('hurtboxWindow');
    if (maybeStartRipple(e, mode, moveId, 'hurtboxWindow', w.id, ppf, `hurtbox window ${mode}`)) return;
    startRangeDrag(e, {
      mode,
      range: w,
      totalFrames: total,
      ppf,
      label: mode === 'move' ? 'Move hurtbox window' : 'Resize hurtbox window',
      apply: (r) => useCombatStore.getState().updateHurtboxWindow(moveId, w.id, r),
    });
  };

  const lane = useLaneAdd(ppf, total, (frame) => {
    useCombatStore.getState().addHurtboxWindow(moveId, { startFrame: frame, endFrame: Math.min(total - 1, frame + NEW_HURTBOX_WINDOW_LENGTH - 1) });
    markSelected('hurtboxWindow');
  });

  return (
    <div className="flex border-b border-forge-800" style={{ height: rowH }}>
      <Gutter
        icon={<PersonStanding size={11} />}
        label="Hurtbox Win."
        color={HURTBOX_WINDOW_COLOR}
        title="Hurtbox windows: 이 구간 동안 자신의 피격 판정 크기 변경 (높이 × / 반경 ×, 로우 프로파일 등)"
        extra={items.length > 0 ? <span className="num ml-auto text-[11px] text-forge-400">×{items.length}</span> : undefined}
      />
      <div
        className="relative shrink-0 cursor-copy"
        style={{ width, ...gridBackground(ppf) }}
        data-testid="timeline-track-hurtbox_windows"
        title="Click to add a hurtbox window"
        {...lane}
      >
        {items.map((w) => (
          <RangeBlock
            key={w.id}
            testId={`timeline-hurtboxwindow-${w.id}`}
            range={w}
            ppf={ppf}
            top={2 + (lanes[w.id] ?? 0) * laneH + (laneCount > 1 ? 1 : 0)}
            height={laneH - (laneCount > 1 ? 2 : 0)}
            selected={w.id === selectedId}
            variant="rootmotion"
            color={HURTBOX_WINDOW_COLOR}
            label={`h${fmtRate(w.heightScale)} r${fmtRate(w.radiusScale)}`}
            tooltip={`Hurtbox window F${w.startFrame}–F${w.endFrame} · height ${fmtRate(w.heightScale)} · radius ${fmtRate(w.radiusScale)} · drag to move, edges to resize`}
            onHandleDown={onBlockDown(w)}
            onSelect={() => {
              useCombatStore.getState().selectHurtboxWindow(w.id);
              markSelected('hurtboxWindow');
            }}
          />
        ))}
      </div>
    </div>
  );
});

// ----------------------------------------------------------------------------- read-only markers

/** Charge hold / tracking / warp markers (read-only; edited in the inspector). Null when the move has none. */
export const MarkersLane = memo(function MarkersLane({ move, ppf, width }: { move: MoveData; ppf: number; width: number }) {
  const { charge, targeting } = move;
  if (!charge && !targeting) return null;
  const warp = targeting?.warp;
  const bar = (testId: string, s: number, e: number, top: number, color: string, label: string, title: string) => (
    <div
      className="pointer-events-auto absolute flex items-center overflow-visible rounded-sm"
      style={{
        left: s * ppf,
        width: Math.max(2, (e - s + 1) * ppf),
        top,
        height: 7,
        background: `repeating-linear-gradient(90deg, ${color}aa 0 4px, ${color}44 4px 8px)`,
        boxShadow: `inset 0 0 0 1px ${color}`,
      }}
      data-testid={testId}
      data-start={s}
      data-end={e}
      title={title}
    >
      {(e - s + 1) * ppf >= 34 && (
        <span className="pointer-events-none ml-1 font-mono text-[11px] leading-none font-bold whitespace-nowrap" style={{ color, transform: 'translateY(-7px)' }}>
          {label}
        </span>
      )}
    </div>
  );
  return (
    <div className="flex border-b border-forge-800" style={{ height: ROW_H + 4 }}>
      <Gutter
        icon={<Pin size={11} />}
        label="Charge / Track"
        color={MARKER_COLORS.charge}
        title="읽기 전용 마커: 차지 홀드 프레임 · 추적(트래킹) 구간 · 모션 워핑 구간 (편집은 인스펙터)"
      />
      <div className="relative shrink-0" style={{ width, ...gridBackground(ppf) }} data-testid="timeline-track-markers">
        {targeting &&
          bar(
            'timeline-marker-tracking',
            0,
            Math.max(0, targeting.trackUntilFrame),
            5,
            MARKER_COLORS.tracking,
            `TRACK ${Math.round(targeting.turnRateDegPerSec)}°/s`,
            `Tracking F0–F${targeting.trackUntilFrame} · ${targeting.turnRateDegPerSec}°/s (inspector)`,
          )}
        {warp &&
          bar(
            'timeline-marker-warp',
            warp.startFrame,
            warp.endFrame,
            16,
            MARKER_COLORS.warp,
            `WARP ≤${warp.maxMeters}m`,
            `Motion warp F${warp.startFrame}–F${warp.endFrame} · max ${warp.maxMeters} m · stop ${warp.stopDistance} m (inspector)`,
          )}
        {charge && (
          <div
            className="absolute top-0 bottom-0 flex flex-col items-center"
            style={{ left: charge.holdFrame * ppf, width: Math.max(ppf, 2) }}
            data-testid="timeline-marker-charge"
            data-frame={charge.holdFrame}
            title={`Charge hold @F${charge.holdFrame} · up to +${charge.maxHoldFrames}f held · damage ×${charge.damageScaleMax} (inspector)`}
          >
            <div className="h-full w-[2px]" style={{ background: MARKER_COLORS.charge, boxShadow: `0 0 6px ${MARKER_COLORS.charge}` }} />
            <span
              className="absolute top-[2px] left-[4px] rounded-sm px-[3px] font-mono text-[11px] leading-[10px] font-bold whitespace-nowrap text-forge-950"
              style={{ background: MARKER_COLORS.charge }}
            >
              HOLD +{charge.maxHoldFrames}f
            </span>
          </div>
        )}
      </div>
    </div>
  );
});

// ----------------------------------------------------------------------------- speed graph

export interface SpeedGraphStats {
  peak: number;
  peakFrame: number;
  /** Mean tip speed over the active windows (null without active windows). */
  activeMean: number | null;
}

/** Peak speed and mean speed inside the active windows (pure). */
export function speedGraphStats(speeds: readonly number[], move: Pick<MoveData, 'windows'>): SpeedGraphStats {
  let peak = 0;
  let peakFrame = 0;
  speeds.forEach((v, i) => {
    if (Number.isFinite(v) && v > peak) {
      peak = v;
      peakFrame = i;
    }
  });
  let sum = 0;
  let n = 0;
  for (const w of move.windows)
    if (w.type === 'active')
      for (let f = Math.max(0, w.startFrame); f <= Math.min(speeds.length - 1, w.endFrame); f++)
        if (Number.isFinite(speeds[f])) {
          sum += speeds[f];
          n++;
        }
  return { peak, peakFrame, activeMean: n ? sum / n : null };
}

const SPEED_ROW_H = 46;

/**
 * How the speed lane DRAWS the samples (Phase 4-2 readability). The data is never changed: the
 * peak text, `data-peak` and the tooltip keep the true values.
 * - Isolated single-frame spikes (more than 2× both neighbours) are drawn at the higher neighbour
 *   and get a dashed stem with a ▲ cap at the top, so one procedural blip does not flatten the
 *   whole curve.
 * - When the drawn ceiling is still more than 4× the median moving speed, the lane switches to a
 *   square-root scale with gridlines labelled in real m/s (`scale: 'sqrt'`).
 * Ordinary curves stay linear against the peak, exactly as before.
 */
export interface SpeedGraphScale {
  scale: 'linear' | 'sqrt';
  /** The m/s value drawn at the top of the lane. */
  displayMax: number;
  /** Frames whose sample is an isolated spike, drawn softened (true value in the stem / tooltip). */
  spikes: number[];
  /** Per-frame drawn value (m/s): the sample, or the higher neighbour for a spike. */
  drawn: number[];
  /** Real m/s values to draw gridlines at (sqrt scale only). */
  gridlines: number[];
  /** 0..1 height of a m/s value under this scale (clamped). */
  norm: (v: number) => number;
}

const SPIKE_RATIO = 2;
const SQRT_RANGE = 4;

export function speedGraphScale(speeds: readonly number[]): SpeedGraphScale {
  const vals = speeds.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
  const spikes: number[] = [];
  const drawn = vals.map((v, i) => {
    if (i === 0 || i === vals.length - 1) return v;
    const nb = Math.max(vals[i - 1], vals[i + 1]);
    if (v > 0 && v > SPIKE_RATIO * nb) {
      spikes.push(i);
      return nb;
    }
    return v;
  });
  const displayMax = Math.max(0, ...drawn);
  const moving = drawn.filter((v) => v > 0.05).sort((a, b) => a - b);
  const median = moving.length ? moving[Math.floor(moving.length / 2)] : 0;
  const scale: SpeedGraphScale['scale'] = displayMax > 0 && median > 0 && displayMax > SQRT_RANGE * median ? 'sqrt' : 'linear';
  const max = displayMax > 0 ? displayMax : 1;
  const norm = (v: number) => {
    const r = Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0) / max);
    return scale === 'sqrt' ? Math.sqrt(r) : r;
  };
  const gridlines: number[] = [];
  if (scale === 'sqrt')
    for (const g of [1, 2, 5, 10, 20, 50, 100, 200, 500]) if (g < displayMax * 0.85 && g >= displayMax * 0.04) gridlines.push(g);
  return { scale, displayMax, spikes, drawn, gridlines, norm };
}

/** Weapon-tip speed per frame (from the viewport API) with the peak marked and the active windows shaded. */
export const SpeedGraphLane = memo(function SpeedGraphLane({ move, speeds, ppf, width }: { move: MoveData; speeds: readonly number[]; ppf: number; width: number }) {
  const stats = useMemo(() => speedGraphStats(speeds, move), [speeds, move]);
  const sc = useMemo(() => speedGraphScale(speeds), [speeds]);
  const h = SPEED_ROW_H - 6;
  const yOf = (v: number) => 3 + h - sc.norm(v) * h;
  const xOf = (i: number) => i * ppf + ppf / 2;
  const pts = sc.drawn.map((v, i) => `${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`).join(' ');
  const actives = move.windows.filter((w) => w.type === 'active');
  const peakY = Math.max(3, yOf(stats.peak));
  return (
    <div className="flex border-b border-forge-800" style={{ height: SPEED_ROW_H }}>
      <Gutter
        icon={<Activity size={11} />}
        label="Tip Speed"
        color={SPEED_GRAPH_COLOR}
        title={`무기 끝 속도 (m/s, 프레임별). 가장 빠른 구간에 판정(Active)을 배치하세요. 최고 ${stats.peak.toFixed(1)} m/s @F${stats.peakFrame}${
          stats.activeMean !== null ? ` · 판정 구간 평균 ${stats.activeMean.toFixed(1)} m/s` : ''
        }${sc.scale === 'sqrt' ? ' · 제곱근 눈금(√): 낮은 속도를 크게 보여 줍니다. 가로줄은 실제 m/s' : ''}${
          sc.spikes.length ? ` · 한 프레임 스파이크 ${sc.spikes.length}개는 이웃 값으로 그리고 ▲(실제 값은 툴팁)로 표시` : ''
        }`}
        extra={
          <span className="num ml-auto shrink-0 text-[11px] text-forge-300">
            {sc.scale === 'sqrt' && <span className="mr-1 text-forge-400">√</span>}
            {stats.peak.toFixed(1)}
          </span>
        }
      />
      <div
        className="relative shrink-0"
        style={{ width, ...gridBackground(ppf) }}
        data-testid="timeline-track-speed"
        data-peak={stats.peak.toFixed(2)}
        data-peak-frame={stats.peakFrame}
        data-active-mean={stats.activeMean === null ? '' : stats.activeMean.toFixed(2)}
        data-scale={sc.scale}
        data-display-max={sc.displayMax.toFixed(2)}
        data-spikes={sc.spikes.join(',')}
      >
        {actives.map((w) => (
          <div
            key={w.id}
            className="pointer-events-none absolute top-0 bottom-0"
            style={{ left: w.startFrame * ppf, width: (w.endFrame - w.startFrame + 1) * ppf, background: 'rgba(239,68,68,0.12)' }}
            aria-hidden="true"
          />
        ))}
        <svg className="pointer-events-none absolute inset-0" width={width} height={SPEED_ROW_H} aria-hidden="true">
          {sc.gridlines.map((g) => (
            <g key={g} data-gridline={g}>
              <line x1={0} x2={width} y1={yOf(g)} y2={yOf(g)} stroke="rgba(148,163,184,0.18)" strokeDasharray="2 3" />
              <text x={2} y={yOf(g) - 1} fill="rgba(148,163,184,0.55)" fontSize={7} fontFamily="monospace">
                {g}
              </text>
            </g>
          ))}
          <polyline points={pts} fill="none" stroke={SPEED_GRAPH_COLOR} strokeWidth={1.5} strokeLinejoin="round" />
          {sc.spikes.map((i) => (
            <g key={i} data-spike-frame={i}>
              <title>{`F${i}: ${speeds[i].toFixed(1)} m/s (한 프레임 스파이크)`}</title>
              <line x1={xOf(i)} x2={xOf(i)} y1={yOf(sc.drawn[i])} y2={Math.max(3, yOf(speeds[i]))} stroke={SPEED_GRAPH_COLOR} strokeWidth={1} strokeDasharray="1 2" opacity={0.8} />
              {speeds[i] > sc.displayMax && <path d={`M${xOf(i) - 3},6 L${xOf(i) + 3},6 L${xOf(i)},1 Z`} fill={SPEED_GRAPH_COLOR} />}
            </g>
          ))}
          {stats.peak > 0 && (
            <>
              <circle cx={xOf(stats.peakFrame)} cy={peakY} r={3} fill={SPEED_GRAPH_COLOR} />
              <text x={xOf(stats.peakFrame) + 5} y={Math.max(11, peakY + 4)} fill={SPEED_GRAPH_COLOR} fontSize={9} fontFamily="monospace" fontWeight={700}>
                {stats.peak.toFixed(1)} m/s @F{stats.peakFrame}
              </text>
            </>
          )}
        </svg>
      </div>
    </div>
  );
});
