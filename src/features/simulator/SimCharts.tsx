import { useId, useState, memo, type ReactNode } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ScalingCurves, SimResult, WeaponComparisonRow } from './simEngine';
import type { HitstopScaling } from './simFeel';
import { AXIS_TICK, CHART, LEGEND_STYLE, TOOLTIP_PROPS, fmtNum, fmtSec } from './chartTheme';

const MARGIN = { top: 6, right: 14, bottom: 2, left: 0 };

function toNum(v: unknown): number | null {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Small segmented toggle used to switch a chart's metric (keeps every chart single-axis). */
function MetricToggle<T extends string>({
  value,
  options,
  onChange,
  testId,
  label,
}: {
  value: T;
  options: { id: T; label: string }[];
  onChange: (v: T) => void;
  testId: string;
  /** Accessible name of the button group. */
  label: string;
}) {
  return (
    <div className="flex rounded border border-forge-600 p-0.5" role="group" aria-label={label} data-testid={testId}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          className={`inline-flex h-6 min-w-6 items-center justify-center rounded px-1.5 text-[11px] font-semibold tracking-wide uppercase transition-colors ${
            value === o.id ? 'bg-ember-500/20 text-ember-300' : 'text-slate-400 hover:text-slate-200'
          }`}
          aria-pressed={value === o.id}
          data-testid={`${testId}-${o.id}`}
          onClick={() => onChange(o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/**
 * Accessible wrapper for a chart: a named figure with a short text summary (screen readers only) of the
 * numbers it shows. The SVG itself is unchanged (Recharts' own keyboard / tooltip layer stays).
 */
function ChartFigure({
  label,
  summary,
  className,
  children,
  ...data
}: { label: string; summary: string; className: string; children: ReactNode } & { [k: `data-${string}`]: string | number }) {
  const id = useId();
  return (
    <div className={className} role="figure" aria-label={label} aria-describedby={id} {...data}>
      <p id={id} className="sr-only">
        {summary}
      </p>
      {children}
    </div>
  );
}

const fromTo = (a: number | null | undefined, b: number | null | undefined, unit = '') =>
  `${a === null || a === undefined ? '—' : `${fmtNum(a)}${unit}`} → ${b === null || b === undefined ? '—' : `${fmtNum(b)}${unit}`}`;

// ============================================================================ weapon comparison

/** React.memo: the Balance Sim re-renders it only when its own inputs change. */
export const WeaponCompareChart = memo(WeaponCompareChartView);

function WeaponCompareChartView({
  rows,
  selectedId,
  durationSec,
  onSelect,
}: {
  rows: WeaponComparisonRow[];
  selectedId: string | null;
  durationSec: number;
  onSelect: (weaponId: string) => void;
}) {
  const data = rows.map((r) => ({
    ...r,
    ttkPlot: r.ttkSec ?? durationSec,
    ttkLabel: r.ttkSec === null ? `> ${durationSec}s` : `${r.ttkSec.toFixed(1)}s`,
    dpsLabel: r.dps.toFixed(0),
  }));
  const height = Math.max(1, data.length);
  const cells = (kind: 'dps' | 'ttk') =>
    data.map((r) => {
      const sel = r.id === selectedId;
      const notKilled = kind === 'ttk' && r.ttkSec === null;
      return (
        <Cell
          key={r.id}
          fill={r.color}
          fillOpacity={notKilled ? 0.18 : sel ? 1 : 0.42}
          stroke={sel ? '#f8fafc' : r.color}
          strokeOpacity={sel ? 0.9 : notKilled ? 0.6 : 0}
          strokeDasharray={notKilled ? '3 2' : undefined}
          strokeWidth={sel ? 1.5 : 1}
          cursor="pointer"
        />
      );
    });

  const yAxis = (
    <YAxis
      type="category"
      dataKey="name"
      width={92}
      tick={{ ...AXIS_TICK, fill: CHART.text }}
      axisLine={false}
      tickLine={false}
      interval={0}
    />
  );

  return (
    <ChartFigure
      className="grid h-full min-h-0 grid-cols-2 gap-2"
      data-testid="chart-weapon-compare"
      data-rows={height}
      label="Weapon comparison: DPS until kill and time to kill"
      summary={data
        .map(
          (r) =>
            `${r.name}${r.id === selectedId ? ' (selected)' : ''}: ${fmtNum(r.dps)} DPS, TTK ${r.ttkSec === null ? `over ${durationSec}s (not killed)` : fmtSec(r.ttkSec)}`,
        )
        .join('; ')}
    >
      <div className="flex min-h-0 flex-col">
        <div className="px-1 pb-1 text-[11px] font-medium text-slate-400">DPS (until kill)</div>
        <div className="min-h-0 flex-1">
          <ResponsiveContainer width="100%" height="100%" minHeight={60}>
            <BarChart data={data} layout="vertical" margin={{ top: 2, right: 34, bottom: 2, left: 0 }} barCategoryGap="22%">
              <CartesianGrid stroke={CHART.grid} horizontal={false} />
              <XAxis type="number" tick={AXIS_TICK} axisLine={{ stroke: CHART.axisLine }} tickLine={false} />
              {yAxis}
              <Tooltip
                {...TOOLTIP_PROPS}
                cursor={{ fill: 'rgba(148,163,184,0.06)' }}
                formatter={(v, _n, item) => {
                  const row = (item as { payload?: WeaponComparisonRow }).payload;
                  return [`${fmtNum(toNum(v))} dps (sustained ${fmtNum(row?.sustainedDps)})`, row?.routeName ?? 'DPS'];
                }}
              />
              <Bar
                dataKey="dps"
                radius={[0, 4, 4, 0]}
                maxBarSize={26}
                isAnimationActive={false}
                onClick={(_d, i) => data[i] && onSelect(data[i].id)}
              >
                {cells('dps')}
                <LabelList dataKey="dpsLabel" position="right" fill={CHART.text} fontSize={11} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
      <div className="flex min-h-0 flex-col">
        <div className="px-1 pb-1 text-[11px] font-medium text-slate-400">Time to kill (lower is better)</div>
        <div className="min-h-0 flex-1">
          <ResponsiveContainer width="100%" height="100%" minHeight={60}>
            <BarChart data={data} layout="vertical" margin={{ top: 2, right: 44, bottom: 2, left: 0 }} barCategoryGap="22%">
              <CartesianGrid stroke={CHART.grid} horizontal={false} />
              <XAxis
                type="number"
                domain={[0, durationSec]}
                ticks={[0, durationSec / 3, (2 * durationSec) / 3, durationSec].map((v) => Math.round(v * 10) / 10)}
                tick={AXIS_TICK}
                axisLine={{ stroke: CHART.axisLine }}
                tickLine={false}
                unit="s"
              />
              {yAxis}
              <Tooltip
                {...TOOLTIP_PROPS}
                cursor={{ fill: 'rgba(148,163,184,0.06)' }}
                formatter={(_v, _n, item) => {
                  const row = (item as { payload?: WeaponComparisonRow }).payload;
                  return [row?.ttkSec === null || !row ? `not killed within ${durationSec}s` : fmtSec(row.ttkSec), 'TTK'];
                }}
              />
              <Bar
                dataKey="ttkPlot"
                radius={[0, 4, 4, 0]}
                maxBarSize={26}
                isAnimationActive={false}
                onClick={(_d, i) => data[i] && onSelect(data[i].id)}
              >
                {cells('ttk')}
                <LabelList dataKey="ttkLabel" position="right" fill={CHART.text} fontSize={11} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </ChartFigure>
  );
}

// ============================================================================ timeline

/** React.memo: the Balance Sim re-renders it only when its own inputs change. */
export const TimelineChart = memo(TimelineChartView);

function TimelineChartView({ result, maxPoise, maxStamina }: { result: SimResult; maxPoise: number; maxStamina: number }) {
  const data = result.samples;
  const dur = result.durationSec;
  const xAxisProps = {
    dataKey: 't',
    type: 'number' as const,
    domain: [0, dur] as [number, number],
    tick: AXIS_TICK,
    tickLine: false,
    axisLine: { stroke: CHART.axisLine },
    unit: 's',
    allowDecimals: false,
  };
  const tooltipLabel = (l: unknown) => `t = ${fmtNum(toNum(l), 2)}s`;
  const tooltipValue = (v: unknown) => fmtNum(toNum(v));

  return (
    <ChartFigure
      className="flex h-full min-h-0 flex-col gap-1"
      data-testid="chart-timeline"
      label={`Combat timeline over ${dur}s: cumulative damage, enemy HP, stamina and enemy poise damage`}
      summary={[
        result.ttkSec !== null ? `Enemy killed at ${fmtSec(result.ttkSec)}` : `Enemy not killed within ${dur}s (${fmtNum(result.enemyHpAtEnd, 0)} HP left)`,
        result.staminaDepletedAtSec !== null ? `stamina runs out at ${fmtSec(result.staminaDepletedAtSec)}` : 'stamina never runs out',
        result.firstPoiseBreakAtSec !== null
          ? `first poise break at ${fmtSec(result.firstPoiseBreakAtSec)} (${result.poiseBreakCount} in total)`
          : 'no poise break',
        `${result.totalHits} hits`,
      ].join(', ')}
    >
      <div className="min-h-0 flex-1">
        <ResponsiveContainer width="100%" height="100%" minHeight={60}>
          <LineChart data={data} syncId="sim-timeline" margin={MARGIN}>
            <CartesianGrid stroke={CHART.grid} vertical={false} />
            <XAxis {...xAxisProps} hide />
            <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} width={44} />
            <Tooltip {...TOOLTIP_PROPS} labelFormatter={tooltipLabel} formatter={tooltipValue} />
            <Legend verticalAlign="top" align="right" height={18} iconType="plainline" wrapperStyle={LEGEND_STYLE} />
            <Line
              name="Cumulative damage"
              dataKey="cumulativeDamage"
              stroke={CHART.damage}
              strokeWidth={2}
              dot={false}
              type="linear"
              isAnimationActive={false}
            />
            <Line
              name="Enemy HP"
              dataKey="enemyHp"
              stroke={CHART.hp}
              strokeWidth={2}
              dot={false}
              type="linear"
              isAnimationActive={false}
            />
            {result.ttkSec !== null && (
              <ReferenceLine
                x={result.ttkSec}
                stroke={CHART.ttk}
                strokeDasharray="4 3"
                label={{ value: `TTK ${result.ttkSec.toFixed(2)}s`, position: 'insideTopLeft', fill: CHART.ttk, fontSize: 11 }}
              />
            )}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <div className="min-h-0 flex-1">
        <ResponsiveContainer width="100%" height="100%" minHeight={60}>
          <LineChart data={data} syncId="sim-timeline" margin={MARGIN}>
            <CartesianGrid stroke={CHART.grid} vertical={false} />
            <XAxis {...xAxisProps} />
            <YAxis
              tick={AXIS_TICK}
              axisLine={false}
              tickLine={false}
              width={44}
              domain={[0, (dataMax: number) => Math.ceil(Math.max(dataMax, maxPoise, maxStamina, 1) * 1.05)]}
            />
            <Tooltip {...TOOLTIP_PROPS} labelFormatter={tooltipLabel} formatter={tooltipValue} />
            <Legend verticalAlign="top" align="right" height={18} iconType="plainline" wrapperStyle={LEGEND_STYLE} />
            {maxPoise > 0 && (
              <ReferenceLine
                y={maxPoise}
                stroke={CHART.poise}
                strokeOpacity={0.7}
                strokeDasharray="2 3"
                label={{ value: `max poise ${fmtNum(maxPoise, 0)}`, position: 'insideBottomRight', fill: CHART.poiseBreak, fontSize: 11 }}
              />
            )}
            <Line
              name="Stamina"
              dataKey="stamina"
              stroke={CHART.stamina}
              strokeWidth={2}
              dot={false}
              type="linear"
              isAnimationActive={false}
            />
            <Line
              name="Enemy poise dmg"
              dataKey="enemyPoise"
              stroke={CHART.poise}
              strokeWidth={2}
              dot={false}
              type="linear"
              isAnimationActive={false}
            />
            {result.staminaDepletedAtSec !== null && (
              <ReferenceLine
                x={result.staminaDepletedAtSec}
                stroke={CHART.staminaOut}
                strokeDasharray="4 3"
                label={{ value: 'Stamina 0', position: 'insideTopLeft', fill: CHART.staminaOut, fontSize: 11 }}
              />
            )}
            {result.firstPoiseBreakAtSec !== null && (
              <ReferenceLine
                x={result.firstPoiseBreakAtSec}
                stroke={CHART.poiseBreak}
                strokeDasharray="4 3"
                label={{ value: 'Break', position: 'insideTopRight', fill: CHART.poiseBreak, fontSize: 11 }}
              />
            )}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </ChartFigure>
  );
}

// ============================================================================ scaling

type ApMetric = 'dps' | 'ttk';
type StMetric = 'dps' | 'out';

/** React.memo: the Balance Sim re-renders it only when its own inputs change. */
export const ScalingChart = memo(ScalingChartView);

function ScalingChartView({
  curves,
  attackPower,
  maxStamina,
  durationSec,
}: {
  curves: ScalingCurves;
  attackPower: number;
  maxStamina: number;
  durationSec: number;
}) {
  const [apMetric, setApMetric] = useState<ApMetric>('dps');
  const [stMetric, setStMetric] = useState<StMetric>('dps');
  const apKey = apMetric === 'dps' ? 'dps' : 'ttkSec';
  const stKey = stMetric === 'dps' ? 'sustainedDps' : 'staminaOutSec';
  const apColor = apMetric === 'dps' ? CHART.damage : CHART.ttk;
  const stColor = stMetric === 'dps' ? CHART.damage : CHART.staminaOut;
  const apName = apMetric === 'dps' ? 'DPS' : 'TTK (s)';
  const stName = stMetric === 'dps' ? 'Sustained DPS' : 'Stamina-out (s)';

  const apMin = curves.attackPower[0]?.attackPower ?? 0;
  const apMax = curves.attackPower[curves.attackPower.length - 1]?.attackPower ?? 0;
  const stMin = curves.stamina[0]?.maxStamina ?? 0;
  const stMax = curves.stamina[curves.stamina.length - 1]?.maxStamina ?? 0;

  return (
    <ChartFigure
      className="grid h-full min-h-0 grid-cols-2 gap-3"
      data-testid="chart-scaling"
      label={`Scaling: attack power to ${apName}, max stamina to ${stName}`}
      summary={`Attack power ${apMin}% to ${apMax}%: ${apName} ${fromTo(
        curves.attackPower[0]?.[apKey],
        curves.attackPower[curves.attackPower.length - 1]?.[apKey],
      )} (current ${attackPower}%). Max stamina ${stMin} to ${stMax}: ${stName} ${fromTo(
        curves.stamina[0]?.[stKey],
        curves.stamina[curves.stamina.length - 1]?.[stKey],
      )} (current ${maxStamina}).`}
    >
      <div className="flex min-h-0 flex-col">
        <div className="flex items-center justify-between gap-2 px-1 pb-1">
          <span className="text-[11px] font-medium text-slate-400">Attack power → {apName}</span>
          <MetricToggle
            value={apMetric}
            onChange={setApMetric}
            testId="scaling-ap-metric"
            label="Attack power chart metric"
            options={[
              { id: 'dps', label: 'DPS' },
              { id: 'ttk', label: 'TTK' },
            ]}
          />
        </div>
        <div className="min-h-0 flex-1">
          <ResponsiveContainer width="100%" height="100%" minHeight={60}>
            <LineChart data={curves.attackPower} margin={MARGIN}>
              <CartesianGrid stroke={CHART.grid} vertical={false} />
              <XAxis
                dataKey="attackPower"
                type="number"
                domain={[apMin, apMax]}
                tick={AXIS_TICK}
                tickLine={false}
                axisLine={{ stroke: CHART.axisLine }}
                unit="%"
              />
              <YAxis
                tick={AXIS_TICK}
                axisLine={false}
                tickLine={false}
                width={40}
                domain={apMetric === 'ttk' ? [0, durationSec] : [0, 'auto']}
              />
              <Tooltip
                {...TOOLTIP_PROPS}
                labelFormatter={(l) => `Attack power ${fmtNum(toNum(l), 0)}%`}
                formatter={(v) => [
                  apMetric === 'ttk' ? (toNum(v) === null ? `> ${durationSec}s` : fmtSec(toNum(v))) : fmtNum(toNum(v)),
                  apName,
                ]}
              />
              <ReferenceLine
                x={attackPower}
                stroke={CHART.muted}
                strokeDasharray="3 3"
                label={{ value: 'current', position: 'insideTopRight', fill: CHART.muted, fontSize: 11 }}
              />
              <Line
                name={apName}
                dataKey={apKey}
                stroke={apColor}
                strokeWidth={2}
                dot={{ r: 2.5, fill: apColor, strokeWidth: 0 }}
                activeDot={{ r: 4 }}
                connectNulls={false}
                type="linear"
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
      <div className="flex min-h-0 flex-col">
        <div className="flex items-center justify-between gap-2 px-1 pb-1">
          <span className="text-[11px] font-medium text-slate-400">Max stamina → {stName}</span>
          <MetricToggle
            value={stMetric}
            onChange={setStMetric}
            testId="scaling-stamina-metric"
            label="Max stamina chart metric"
            options={[
              { id: 'dps', label: 'DPS' },
              { id: 'out', label: 'Out' },
            ]}
          />
        </div>
        <div className="min-h-0 flex-1">
          <ResponsiveContainer width="100%" height="100%" minHeight={60}>
            <LineChart data={curves.stamina} margin={MARGIN}>
              <CartesianGrid stroke={CHART.grid} vertical={false} />
              <XAxis
                dataKey="maxStamina"
                type="number"
                domain={[stMin, stMax]}
                tick={AXIS_TICK}
                tickLine={false}
                axisLine={{ stroke: CHART.axisLine }}
              />
              <YAxis
                tick={AXIS_TICK}
                axisLine={false}
                tickLine={false}
                width={40}
                domain={stMetric === 'out' ? [0, durationSec] : [0, 'auto']}
              />
              <Tooltip
                {...TOOLTIP_PROPS}
                labelFormatter={(l) => `Max stamina ${fmtNum(toNum(l), 0)}`}
                formatter={(v) => [
                  stMetric === 'out' ? (toNum(v) === null ? 'never' : fmtSec(toNum(v))) : fmtNum(toNum(v)),
                  stName,
                ]}
              />
              <ReferenceLine
                x={maxStamina}
                stroke={CHART.muted}
                strokeDasharray="3 3"
                label={{ value: 'current', position: 'insideTopRight', fill: CHART.muted, fontSize: 11 }}
              />
              <Line
                name={stName}
                dataKey={stKey}
                stroke={stColor}
                strokeWidth={2}
                dot={{ r: 2.5, fill: stColor, strokeWidth: 0 }}
                activeDot={{ r: 4 }}
                connectNulls={false}
                type="linear"
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
    </ChartFigure>
  );
}

// ============================================================================ hitstop scaling (Phase 4)

type HsMetric = 'dps' | 'adv' | 'confirm';

const HS_META: Record<HsMetric, { name: string; key: 'realDps' | 'onHitAdv' | 'confirmTicks'; color: string; unit: string }> = {
  dps: { name: 'Real DPS (hitstop + slow-mo counted)', key: 'realDps', color: CHART.damage, unit: '' },
  adv: { name: 'On-hit advantage (avg, f)', key: 'onHitAdv', color: '#4ade80', unit: 'f' },
  confirm: { name: 'Hit-confirm window (avg, f)', key: 'confirmTicks', color: CHART.hp, unit: 'f' },
};

/**
 * Hitstop frames (every route move) → real DPS / on-hit advantage / hit-confirm window.
 * The dashed line is the DPS without hitstop (legacy KPI) or the human reaction time.
 */
/** React.memo: the Balance Sim re-renders it only when its own inputs change. */
export const HitstopScalingChart = memo(HitstopScalingChartView);

function HitstopScalingChartView({
  scaling,
  dpsNoHitstop,
  humanReactionFrames,
}: {
  scaling: HitstopScaling;
  dpsNoHitstop: number;
  humanReactionFrames: number;
}) {
  const [metric, setMetric] = useState<HsMetric>('dps');
  const meta = HS_META[metric];
  const pts = scaling.points;
  const xMax = pts[pts.length - 1]?.hitstopFrames ?? 0;
  const hasValues = pts.some((p) => p[meta.key] !== null);
  return (
    <ChartFigure
      className="flex h-full min-h-0 flex-col"
      data-testid="chart-hitstop-scaling"
      data-points={pts.length}
      data-metric={metric}
      label={`Hitstop frames to ${meta.name}`}
      summary={
        hasValues
          ? `Hitstop 0f to ${xMax}f: ${meta.name} ${fromTo(pts[0]?.[meta.key], pts[pts.length - 1]?.[meta.key], meta.unit)} (current ${fmtNum(scaling.current, 1)}f).`
          : 'No values for this metric.'
      }
    >
      <div className="flex items-center justify-between gap-2 px-1 pb-1">
        <span className="text-[11px] font-medium text-slate-400">Hitstop frames (all route moves) → {meta.name}</span>
        <MetricToggle
          value={metric}
          onChange={setMetric}
          testId="hitstop-scaling-metric"
          label="Hitstop chart metric"
          options={[
            { id: 'dps', label: 'Real DPS' },
            { id: 'adv', label: 'Adv' },
            { id: 'confirm', label: 'Confirm' },
          ]}
        />
      </div>
      <div className="relative min-h-0 flex-1">
        {!hasValues && (
          <div className="absolute inset-0 z-10 flex items-center justify-center px-6 text-center text-[11px] text-slate-400" data-testid="hitstop-scaling-empty">
            {metric === 'adv' ? '루트 기술에 피격 리액션(hitstun)이 없어 유리 프레임을 알 수 없습니다.' : '적중 시 이어갈 캔슬/링크가 없습니다.'}
          </div>
        )}
        <ResponsiveContainer width="100%" height="100%" minHeight={60}>
          <LineChart data={pts} margin={MARGIN}>
            <CartesianGrid stroke={CHART.grid} vertical={false} />
            <XAxis
              dataKey="hitstopFrames"
              type="number"
              domain={[0, xMax]}
              tick={AXIS_TICK}
              tickLine={false}
              axisLine={{ stroke: CHART.axisLine }}
              unit="f"
            />
            <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} width={40} domain={metric === 'adv' ? ['auto', 'auto'] : [0, 'auto']} />
            <Tooltip
              {...TOOLTIP_PROPS}
              labelFormatter={(l) => `Hitstop ${fmtNum(toNum(l), 0)}f`}
              formatter={(v) => [`${fmtNum(toNum(v))}${meta.unit}`, meta.name]}
            />
            <ReferenceLine
              x={Math.round(scaling.current * 10) / 10}
              stroke={CHART.muted}
              strokeDasharray="3 3"
              label={{ value: 'current', position: 'insideTopRight', fill: CHART.muted, fontSize: 11 }}
            />
            {metric === 'dps' && dpsNoHitstop > 0 && (
              <ReferenceLine
                y={dpsNoHitstop}
                stroke={CHART.text}
                strokeOpacity={0.5}
                strokeDasharray="4 3"
                label={{ value: `no hitstop ${fmtNum(dpsNoHitstop)}`, position: 'insideBottomLeft', fill: CHART.muted, fontSize: 11 }}
              />
            )}
            {metric === 'confirm' && (
              <ReferenceLine
                y={humanReactionFrames}
                stroke={CHART.staminaOut}
                strokeOpacity={0.7}
                strokeDasharray="4 3"
                label={{ value: `reaction ${humanReactionFrames}f`, position: 'insideBottomRight', fill: CHART.staminaOut, fontSize: 11 }}
              />
            )}
            {metric === 'adv' && <ReferenceLine y={0} stroke={CHART.muted} strokeOpacity={0.6} />}
            <Line
              name={meta.name}
              dataKey={meta.key}
              stroke={meta.color}
              strokeWidth={2}
              dot={{ r: 2.5, fill: meta.color, strokeWidth: 0 }}
              activeDot={{ r: 4 }}
              connectNulls={false}
              type="linear"
              isAnimationActive={false}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </ChartFigure>
  );
}
