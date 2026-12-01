import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { editRangeEdge } from './inspectorLogic';
import { useEditGesture } from './gesture';

const SECTION_STORAGE_KEY = 'combatforge3d.inspector.sections.v1';
const sectionMemory = new Map<string, boolean>();
let sectionMemoryLoaded = false;

function loadSectionMemory() {
  if (sectionMemoryLoaded) return;
  sectionMemoryLoaded = true;
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(SECTION_STORAGE_KEY) : null;
    const obj = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    for (const [k, v] of Object.entries(obj)) if (typeof v === 'boolean') sectionMemory.set(k, v);
  } catch {
    /* corrupt / unavailable storage: defaults */
  }
}

function rememberSection(key: string, open: boolean) {
  sectionMemory.set(key, open);
  try {
    localStorage.setItem(SECTION_STORAGE_KEY, JSON.stringify(Object.fromEntries(sectionMemory)));
  } catch {
    /* ignore */
  }
}

/** Opens / closes a persisted section from outside (e.g. right after its feature is switched on / off). */
export function setSectionOpen(key: string, open: boolean) {
  loadSectionMemory();
  rememberSection(key, open);
}

/** Test helper: forget remembered open / closed states. */
export function __resetSectionMemory() {
  sectionMemory.clear();
  sectionMemoryLoaded = true;
  try {
    localStorage.removeItem(SECTION_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Collapsible inspector section with a compact header. With `persistKey` the open state the
 * designer chose is remembered (per browser); until then `defaultOpen` applies.
 */
export function Section({
  title,
  icon,
  right,
  defaultOpen = true,
  persistKey,
  testId,
  children,
}: {
  title: string;
  icon?: ReactNode;
  right?: ReactNode;
  defaultOpen?: boolean;
  persistKey?: string;
  testId?: string;
  children: ReactNode;
}) {
  if (persistKey) loadSectionMemory();
  const remembered = persistKey ? sectionMemory.get(persistKey) : undefined;
  const [localOpen, setLocalOpen] = useState<boolean | null>(null);
  const open = localOpen ?? remembered ?? defaultOpen;
  const toggle = () => {
    const next = !open;
    setLocalOpen(next);
    if (persistKey) rememberSection(persistKey, next);
  };
  return (
    <section className="border-b border-forge-700" data-testid={testId} data-open={open}>
      <div className="flex h-8 items-center gap-1.5 pr-2 pl-1.5">
        <button
          type="button"
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded px-1 py-1 text-left hover:bg-forge-800"
          aria-expanded={open}
          data-testid={testId ? `${testId}-header` : undefined}
          onClick={toggle}
        >
          {open ? (
            <ChevronDown className="h-3 w-3 shrink-0 text-forge-300" />
          ) : (
            <ChevronRight className="h-3 w-3 shrink-0 text-forge-300" />
          )}
          {icon && <span className="shrink-0 text-forge-300">{icon}</span>}
          <span className="section-title truncate">{title}</span>
        </button>
        {right && <div className="flex shrink-0 items-center gap-1">{right}</div>}
      </div>
      {open && <div className="space-y-2 px-3 pt-0.5 pb-3">{children}</div>}
    </section>
  );
}

/**
 * Small inline numeric input (no label) for dense rows. Commits valid values on every
 * keystroke like NumberField; invalid / empty text stays local until blur.
 * `allowEmpty` lets the user clear the field (onChange(null)), used for optional overrides.
 * `onEditStart` / `onEditEnd(cancelled)` bracket a typing session (first change while focused →
 * blur / Enter; Esc = cancelled). A change without focus (programmatic) is a one-shot session.
 */
export function MiniNumberInput({
  value,
  onChange,
  min,
  max,
  step = 1,
  integer = true,
  allowEmpty = false,
  placeholder,
  ariaLabel,
  title,
  testId,
  className = 'w-14',
  disabled,
  onEditStart,
  onEditEnd,
}: {
  value: number | null;
  onChange: (v: number | null) => void;
  min?: number;
  max?: number;
  step?: number;
  integer?: boolean;
  allowEmpty?: boolean;
  placeholder?: string;
  ariaLabel: string;
  title?: string;
  testId?: string;
  className?: string;
  disabled?: boolean;
  onEditStart?: () => void;
  onEditEnd?: (cancelled: boolean) => void;
}) {
  const [text, setText] = useState(() => (value === null ? '' : String(value)));
  const [focused, setFocused] = useState(false);
  const session = useRef(false);

  useEffect(() => {
    if (!focused) setText(value === null ? '' : String(value));
  }, [value, focused]);

  const endSession = (cancelled: boolean) => {
    if (!session.current) return;
    session.current = false;
    onEditEnd?.(cancelled);
  };

  /** Runs `fn` inside the typing session (opened lazily; one-shot when the field is not focused). */
  const inSession = (el: HTMLInputElement, fn: () => void) => {
    if (!session.current) {
      session.current = true;
      onEditStart?.();
    }
    fn();
    if (typeof document !== 'undefined' && document.activeElement !== el) endSession(false);
  };

  const commit = (raw: number, el: HTMLInputElement) => {
    let v = integer ? Math.round(raw) : raw;
    if (min !== undefined) v = Math.max(min, v);
    if (max !== undefined) v = Math.min(max, v);
    if (v !== value) inSession(el, () => onChange(v));
  };

  return (
    <input
      type="number"
      className={`input num h-6 px-1.5 text-[11px] ${className}`}
      value={text}
      min={min}
      max={max}
      step={step}
      placeholder={placeholder}
      aria-label={ariaLabel}
      title={title}
      data-testid={testId}
      disabled={disabled}
      onClick={(e) => e.stopPropagation()}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false);
        endSession(false);
        setText(value === null ? '' : String(value));
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          endSession(true);
          (e.target as HTMLInputElement).blur();
        }
      }}
      onChange={(e) => {
        const el = e.target;
        const t = el.value;
        setText(t);
        if (t.trim() === '') {
          if (allowEmpty && value !== null) inSession(el, () => onChange(null));
          return;
        }
        const n = Number(t);
        if (Number.isFinite(n)) commit(n, el);
      }}
    />
  );
}

function relLum(rgb: number[]): number {
  const [r, g, b] = rgb.map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * `color` lifted toward white until it reads at ≥ 4.5:1 on a selected inspector row (≈ forge-800).
 * Same rule as the timeline's track labels; colours that already pass are returned unchanged.
 */
export function legibleOnDark(color: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return color;
  const n = parseInt(m[1], 16);
  const rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const bg = relLum([0x13, 0x1a, 0x25]);
  for (let t = 0; t <= 1.0001; t += 0.05) {
    const mix = rgb.map((c) => Math.round(c + (255 - c) * t));
    if ((relLum(mix) + 0.05) / (bg + 0.05) >= 4.5) return t === 0 ? color : `#${mix.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
  }
  return '#ffffff';
}

/** Colored square chip for a window type / input color. */
export function ColorDot({ color, className = 'h-2.5 w-2.5' }: { color: string; className?: string }) {
  return <span className={`inline-block shrink-0 rounded-sm ${className}`} style={{ background: color }} />;
}

/** Dense one-line slider row: [label] [range] [number]. Same testId convention as NumberField. */
export function SliderRow({
  label,
  value,
  onChange,
  min,
  max,
  step,
  testId,
  labelWidth = 'w-4',
  labelColor,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  step: number;
  testId?: string;
  labelWidth?: string;
  labelColor?: string;
}) {
  return (
    <div className="flex items-center gap-2">
      <span className={`${labelWidth} shrink-0 text-[10px] font-semibold text-slate-400`} style={labelColor ? { color: labelColor } : undefined}>
        {label}
      </span>
      <input
        type="range"
        className="range flex-1"
        min={min}
        max={max}
        step={step}
        value={Number.isFinite(value) ? value : 0}
        aria-label={`${label} slider`}
        data-testid={testId ? `${testId}-slider` : undefined}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (v !== value) onChange(v);
        }}
      />
      <MiniNumberInput
        ariaLabel={label}
        value={Math.round(value * 1000) / 1000}
        min={min}
        max={max}
        step={step}
        integer={false}
        testId={testId}
        className="w-16"
        onChange={(v) => v !== null && onChange(v)}
      />
    </div>
  );
}

/**
 * Start / end frame pair of a range (window, hitbox, segment …). One typing session = one undo
 * step, and every keystroke is applied to the range as it was when the session started, so the
 * intermediate "2" of "25" can never drag the other edge along (data-loss fix). Esc restores.
 */
export function RangeInputs({
  range,
  totalFrames,
  onChange,
  label,
  startTestId,
  endTestId,
  bounds,
}: {
  range: { startFrame: number; endFrame: number };
  totalFrames: number;
  onChange: (next: { startFrame: number; endFrame: number }) => void;
  label: string;
  startTestId?: string;
  endTestId?: string;
  /** Optional extra limits (e.g. neighbouring segments that must not overlap). */
  bounds?: { min: number; max: number };
}) {
  const g = useEditGesture(`Edit ${label} range`, () => ({ startFrame: range.startFrame, endFrame: range.endFrame }));
  const last = Math.max(0, Math.round(totalFrames) - 1);
  const lo = Math.max(0, Math.min(last, bounds?.min ?? 0));
  const hi = Math.max(lo, Math.min(last, bounds?.max ?? last));
  const edit = (edge: 'start' | 'end', v: number) => {
    const snap = g.ensure();
    const r = editRangeEdge(snap, edge, Math.max(lo, Math.min(hi, v)), totalFrames);
    const s = Math.max(lo, Math.min(hi, r.startFrame));
    const e = Math.max(s, Math.min(hi, r.endFrame));
    onChange({ startFrame: s, endFrame: e });
  };
  const end = (cancelled: boolean) => (cancelled ? g.cancel() : g.end());
  return (
    <>
      <MiniNumberInput
        ariaLabel={`${label} start frame`}
        value={range.startFrame}
        min={0}
        max={last}
        testId={startTestId}
        onEditStart={() => g.ensure()}
        onEditEnd={end}
        onChange={(v) => v !== null && edit('start', v)}
      />
      <span className="text-[10px] text-forge-400">–</span>
      <MiniNumberInput
        ariaLabel={`${label} end frame`}
        value={range.endFrame}
        min={0}
        max={last}
        testId={endTestId}
        onEditStart={() => g.ensure()}
        onEditEnd={end}
        onChange={(v) => v !== null && edit('end', v)}
      />
    </>
  );
}

/** Small "authored / legacy" switch used in section headers. */
export function FeatureToggle({
  on,
  onChange,
  testId,
  onLabel = 'On',
  offLabel = 'Legacy',
  title,
  label,
}: {
  on: boolean;
  onChange: (on: boolean) => void;
  testId: string;
  onLabel?: string;
  offLabel?: string;
  title?: string;
  /** What the switch turns on (accessible name; the visible On / Legacy text is kept in it). */
  label?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label ? `${label}: ${on ? onLabel : offLabel}` : undefined}
      data-testid={testId}
      title={title}
      className={`inline-flex h-6 min-w-6 items-center gap-1 rounded-full border px-2 text-[11px] font-semibold tracking-wide uppercase transition-colors ${
        on ? 'border-ember-500/70 bg-ember-500/20 text-ember-200' : 'border-forge-600 bg-forge-850 text-forge-300 hover:text-slate-200'
      }`}
      onClick={(e) => {
        e.stopPropagation();
        onChange(!on);
      }}
      onKeyDown={(e) => {
        // Space is the switch key; preventDefault also keeps the Studio Space (play) hotkey out of it
        if (e.key !== ' ') return;
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) onChange(!on);
      }}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${on ? 'bg-ember-400' : 'bg-forge-500'}`} />
      {on ? onLabel : offLabel}
    </button>
  );
}

/** Label above a compact control (dense grids). */
export function Field({
  label,
  unit,
  title,
  children,
  className = '',
}: {
  label: string;
  unit?: string;
  title?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    // justify-end: when a long label wraps onto two lines, the controls of a grid row stay aligned
    <label className={`flex min-w-0 flex-col justify-end gap-0.5 ${className}`} title={title}>
      <span className="flex justify-between gap-1 text-[11px] leading-tight font-semibold tracking-wide text-slate-400 uppercase">
        <span className="min-w-0 break-words">{label}</span>
        {unit && <span className="shrink-0 font-normal text-forge-400 normal-case">{unit}</span>}
      </span>
      {children}
    </label>
  );
}

/** Muted helper line inside a section. */
export function Hint({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <p className="text-[10.5px] leading-snug text-forge-300" data-testid={testId}>
      {children}
    </p>
  );
}
