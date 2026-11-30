import { useEffect, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';

/** Collapsible inspector section with a compact header. */
export function Section({
  title,
  icon,
  right,
  defaultOpen = true,
  testId,
  children,
}: {
  title: string;
  icon?: ReactNode;
  right?: ReactNode;
  defaultOpen?: boolean;
  testId?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="border-b border-forge-700" data-testid={testId}>
      <div className="flex h-8 items-center gap-1.5 pr-2 pl-1.5">
        <button
          type="button"
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded px-1 py-1 text-left hover:bg-forge-800"
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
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
}) {
  const [text, setText] = useState(() => (value === null ? '' : String(value)));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setText(value === null ? '' : String(value));
  }, [value, focused]);

  const commit = (raw: number) => {
    let v = integer ? Math.round(raw) : raw;
    if (min !== undefined) v = Math.max(min, v);
    if (max !== undefined) v = Math.min(max, v);
    if (v !== value) onChange(v);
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
        setText(value === null ? '' : String(value));
      }}
      onChange={(e) => {
        const t = e.target.value;
        setText(t);
        if (t.trim() === '') {
          if (allowEmpty && value !== null) onChange(null);
          return;
        }
        const n = Number(t);
        if (Number.isFinite(n)) commit(n);
      }}
    />
  );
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
