import { useEffect, useId, useState } from 'react';

export interface NumberFieldProps {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
  /** Displayed after the value (e.g. "f", "s", "%"). */
  unit?: string;
  /** Render a range slider next to the numeric input. Requires min & max. */
  slider?: boolean;
  /** Round to an integer before calling onChange. */
  integer?: boolean;
  /** Clamp typed values to [min, max]. Default true. */
  clampInput?: boolean;
  disabled?: boolean;
  title?: string;
  testId?: string;
  className?: string;
}

/**
 * Labeled numeric input with optional slider. Typed values are committed on
 * every valid keystroke; invalid text is kept locally until blur.
 */
export function NumberField({
  label,
  value,
  onChange,
  min,
  max,
  step = 1,
  unit,
  slider = false,
  integer = false,
  clampInput = true,
  disabled,
  title,
  testId,
  className = '',
}: NumberFieldProps) {
  const id = useId();
  const [text, setText] = useState(() => format(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) setText(format(value));
  }, [value, focused]);

  const commit = (raw: number) => {
    let v = integer ? Math.round(raw) : raw;
    if (clampInput) {
      if (min !== undefined) v = Math.max(min, v);
      if (max !== undefined) v = Math.min(max, v);
    }
    if (v !== value) onChange(v);
  };

  return (
    <div className={`flex flex-col gap-1 ${className}`} title={title}>
      <label htmlFor={id} className="label flex items-center justify-between">
        <span>{label}</span>
        {unit && <span className="text-forge-400">{unit}</span>}
      </label>
      <div className="flex items-center gap-2">
        {slider && min !== undefined && max !== undefined && (
          <input
            type="range"
            className="range flex-1"
            min={min}
            max={max}
            step={step}
            value={Number.isFinite(value) ? value : 0}
            disabled={disabled}
            aria-label={`${label} slider`}
            data-testid={testId ? `${testId}-slider` : undefined}
            onChange={(e) => commit(Number(e.target.value))}
          />
        )}
        <input
          id={id}
          type="number"
          className={`input num ${slider ? 'w-20 flex-none' : ''}`}
          value={text}
          min={min}
          max={max}
          step={step}
          disabled={disabled}
          data-testid={testId}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            setText(format(value));
          }}
          onChange={(e) => {
            setText(e.target.value);
            const n = Number(e.target.value);
            if (e.target.value.trim() !== '' && Number.isFinite(n)) commit(n);
          }}
        />
      </div>
    </div>
  );
}

function format(v: number): string {
  if (!Number.isFinite(v)) return '0';
  return String(Math.round(v * 1000) / 1000);
}
