import type { ReactNode } from 'react';

/** Where a Lab setting takes effect. */
export type LabScope = 'Studio' | 'Duel' | 'Inspector' | 'Timeline' | 'Viewport' | 'Sim';

export function ScopeTags({ scopes }: { scopes: readonly LabScope[] }) {
  return (
    <span className="flex shrink-0 gap-1">
      {scopes.map((s) => (
        <span key={s} className="rounded border border-forge-600 px-1 text-[11px] leading-4 font-semibold text-forge-300 uppercase">
          {s}
        </span>
      ))}
    </span>
  );
}

/** One line of Korean help under a control. */
export function Help({ children }: { children: ReactNode }) {
  return <p className="text-[11px] leading-snug text-forge-300">{children}</p>;
}

/** A setting block: title row (+ scope tags + right slot), control, help line. */
export function Setting({
  title,
  scopes,
  right,
  help,
  children,
  testId,
}: {
  title: string;
  scopes?: readonly LabScope[];
  right?: ReactNode;
  help?: ReactNode;
  children?: ReactNode;
  testId?: string;
}) {
  return (
    <div className="space-y-1 rounded border border-forge-700/70 bg-forge-900/40 px-2.5 py-2" data-testid={testId}>
      <div className="flex items-center gap-2">
        <span className="text-xs font-medium text-slate-200">{title}</span>
        {scopes && <ScopeTags scopes={scopes} />}
        {right && <div className="ml-auto flex items-center gap-1">{right}</div>}
      </div>
      {children}
      {help && <Help>{help}</Help>}
    </div>
  );
}

/** On / off switch (role=switch, aria-checked): a 32×24 hit area around the 28×16 track. */
export function Switch({ checked, onChange, testId, label }: { checked: boolean; onChange: (v: boolean) => void; testId: string; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      data-testid={testId}
      onClick={() => onChange(!checked)}
      onKeyDown={(e) => {
        // Space is the switch key; preventDefault also keeps the Studio Space (play) hotkey out of it
        if (e.key !== ' ') return;
        e.preventDefault();
        if (!e.repeat) onChange(!checked);
      }}
      className="inline-flex h-6 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full focus-visible:ring-2 focus-visible:ring-ember-500/60 focus-visible:outline-none"
    >
      <span
        aria-hidden="true"
        className={`relative h-4 w-7 rounded-full border transition-colors ${checked ? 'border-ember-500 bg-ember-600' : 'border-forge-500 bg-forge-800'}`}
      >
        <span className={`absolute top-0.5 h-2.5 w-2.5 rounded-full bg-white transition-all ${checked ? 'left-3.5' : 'left-0.5'}`} />
      </span>
    </button>
  );
}

/** Segmented buttons; each gets `${testIdPrefix}-${value}` and aria-pressed. */
export function Segmented<T extends string | number>({
  options,
  value,
  onChange,
  testIdPrefix,
  label,
}: {
  options: readonly { value: T; label: string; title?: string }[];
  value: T;
  onChange: (v: T) => void;
  testIdPrefix: string;
  label: string;
}) {
  return (
    <div className="flex gap-1" role="group" aria-label={label}>
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          className={`btn h-6 px-2 text-[11px] ${o.value === value ? 'btn-active' : ''}`}
          aria-pressed={o.value === value}
          title={o.title}
          data-testid={`${testIdPrefix}-${o.value}`}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

const SEV_STYLE: Record<'error' | 'warning' | 'info', string> = {
  error: 'bg-red-500/20 text-red-300 border-red-500/50',
  warning: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
  info: 'bg-sky-500/15 text-sky-300 border-sky-500/40',
};

export function SeverityBadge({ severity }: { severity: 'error' | 'warning' | 'info' }) {
  return <span className={`rounded border px-1 text-[11px] leading-4 font-semibold uppercase ${SEV_STYLE[severity]}`}>{severity}</span>;
}

export function severityClass(severity: 'error' | 'warning' | 'info'): string {
  return SEV_STYLE[severity];
}
