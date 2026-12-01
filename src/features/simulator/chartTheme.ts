/** Shared dark chart styling for the Balance Sim (validated for the forge-900 surface). */
export const CHART = {
  grid: '#1b2331', // forge-700
  axis: '#94a3b8', // slate-400
  axisLine: '#263043', // forge-600
  tooltipBg: '#0f141d',
  tooltipBorder: '#36435c',
  text: '#cbd5e1', // slate-300
  muted: '#8391ab',
  /** Series colors (dark-mode categorical, CVD-validated). */
  damage: '#ea580c',
  hp: '#0ea5e9',
  stamina: '#16a34a',
  poise: '#a855f7',
  /** Event markers. */
  ttk: '#ef4444',
  poiseBreak: '#c084fc',
  staminaOut: '#facc15',
  accent: '#f97316',
} as const;

export const AXIS_TICK = { fill: CHART.axis, fontSize: 11 } as const;

export const TOOLTIP_PROPS = {
  contentStyle: {
    background: CHART.tooltipBg,
    border: `1px solid ${CHART.tooltipBorder}`,
    borderRadius: 6,
    fontSize: 11,
    padding: '6px 8px',
    color: CHART.text,
  },
  labelStyle: { color: '#e2e8f0', fontWeight: 600, marginBottom: 2 },
  itemStyle: { color: CHART.text, padding: 0 },
  cursor: { stroke: CHART.tooltipBorder, strokeWidth: 1 },
  isAnimationActive: false,
} as const;

export const LEGEND_STYLE = { fontSize: 11, color: CHART.text, paddingBottom: 2 } as const;

export const RATING_META = {
  safe: { label: 'Safe', color: '#22c55e', bg: 'rgba(34,197,94,0.12)' },
  risky: { label: 'Risky', color: '#f59e0b', bg: 'rgba(245,158,11,0.12)' },
  dangerous: { label: 'Dangerous', color: '#ef4444', bg: 'rgba(239,68,68,0.12)' },
} as const;

export function fmtNum(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return v.toFixed(digits);
}

export function fmtSec(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  return `${v.toFixed(digits)}s`;
}
