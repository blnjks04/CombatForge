import { useState } from 'react';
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
}: {
  value: T;
  options: { id: T; label: string }[];
  onChange: (v: T) => void;
  testId: string;
}) {
  return (
    <div className="flex rounded border border-forge-600 p-0.5" role="group" data-testid={testId}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide uppercase transition-colors ${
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

// ============================================================================ weapon comparison

export function WeaponCompareChart({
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
    <div className="grid h-full min-h-0 grid-cols-2 gap-2" data-testid="chart-weapon-compare" data-rows={height}>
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
                <LabelList dataKey="dpsLabel" position="right" fill={CHART.text} fontSize={10} />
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
                <LabelList dataKey="ttkLabel" position="right" fill={CHART.text} fontSize={10} />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}

// ============================================================================ timeline

export function TimelineChart({ result, maxPoise, maxStamina }: { result: SimResult; maxPoise: number; maxStamina: number }) {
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
    <div className="flex h-full min-h-0 flex-col gap-1" data-testid="chart-timeline">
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
                label={{ value: `TTK ${result.ttkSec.toFixed(2)}s`, position: 'insideTopLeft', fill: CHART.ttk, fontSize: 10 }}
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
                label={{ value: `max poise ${fmtNum(maxPoise, 0)}`, position: 'insideBottomRight', fill: CHART.poiseBreak, fontSize: 10 }}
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
                label={{ value: 'Stamina 0', position: 'insideTopLeft', fill: CHART.staminaOut, fontSize: 10 }}
              />
            )}
            {result.firstPoiseBreakAtSec !== null && (
              <ReferenceLine
                x={result.firstPoiseBreakAtSec}
                stroke={CHART.poiseBreak}
                strokeDasharray="4 3"
                label={{ value: 'Break', position: 'insideTopRight', fill: CHART.poiseBreak, fontSize: 10 }}
              />
            )}
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

// ============================================================================ scaling

type ApMetric = 'dps' | 'ttk';
type StMetric = 'dps' | 'out';

export function ScalingChart({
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
    <div className="grid h-full min-h-0 grid-cols-2 gap-3" data-testid="chart-scaling">
      <div className="flex min-h-0 flex-col">
        <div className="flex items-center justify-between gap-2 px-1 pb-1">
          <span className="text-[11px] font-medium text-slate-400">Attack power → {apName}</span>
          <MetricToggle
            value={apMetric}
            onChange={setApMetric}
            testId="scaling-ap-metric"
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
                label={{ value: 'current', position: 'insideTopRight', fill: CHART.muted, fontSize: 10 }}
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
                label={{ value: 'current', position: 'insideTopRight', fill: CHART.muted, fontSize: 10 }}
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
    </div>
  );
}
