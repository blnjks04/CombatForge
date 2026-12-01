import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { useToastStore, type Toast, type ToastKind } from '../../lib/notify';

const ICONS: Record<ToastKind, typeof Info> = {
  success: CheckCircle2,
  error: XCircle,
  info: Info,
  warning: AlertTriangle,
};

const TONE: Record<ToastKind, { card: string; icon: string; bar: string }> = {
  success: { card: 'border-emerald-700/70', icon: 'text-emerald-300', bar: 'bg-emerald-400' },
  error: { card: 'border-red-700/80', icon: 'text-red-300', bar: 'bg-red-400' },
  info: { card: 'border-sky-700/70', icon: 'text-sky-300', bar: 'bg-sky-400' },
  warning: { card: 'border-amber-700/70', icon: 'text-amber-300', bar: 'bg-amber-400' },
};

const EXIT_MS = 170;

interface Item {
  toast: Toast;
  leaving: boolean;
}

/**
 * Bottom-right toast stack (newest at the bottom). Mounted once in App. Use `notify()` from
 * lib/notify to push toasts. Toasts slide in, show their remaining lifetime as a progress bar
 * and slide out when dismissed or expired.
 */
export function Toaster() {
  const toasts = useToastStore((s) => s.toasts);
  const dismiss = useToastStore((s) => s.dismiss);
  const [items, setItems] = useState<Item[]>([]);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  // Reconcile the store with what is rendered: keep removed toasts around briefly for the exit animation.
  useEffect(() => {
    const live = new Set(toasts.map((t) => t.id));
    setItems((prev) => {
      const known = new Set(prev.map((i) => i.toast.id));
      const next = prev.map((i) => (live.has(i.toast.id) || i.leaving ? i : { ...i, leaving: true }));
      for (const t of toasts) if (!known.has(t.id)) next.push({ toast: t, leaving: false });
      for (const i of next) {
        if (!i.leaving || timers.current.has(i.toast.id)) continue;
        const id = i.toast.id;
        timers.current.set(
          id,
          setTimeout(() => {
            timers.current.delete(id);
            setItems((cur) => cur.filter((x) => x.toast.id !== id));
          }, EXIT_MS),
        );
      }
      return next;
    });
  }, [toasts]);

  useEffect(() => {
    const map = timers.current;
    return () => {
      for (const t of map.values()) clearTimeout(t);
      map.clear();
    };
  }, []);

  // Toasts pushed in this render but not reconciled yet are shown immediately.
  const known = new Set(items.map((i) => i.toast.id));
  const view: Item[] = [...items, ...toasts.filter((t) => !known.has(t.id)).map((t) => ({ toast: t, leaving: false }))];

  return (
    <div
      className="pointer-events-none fixed right-4 bottom-4 z-[100] flex w-[22rem] max-w-[calc(100vw-2rem)] flex-col justify-end gap-2"
      aria-live="polite"
      data-testid="toaster"
    >
      {view.map(({ toast: t, leaving }) => {
        const Icon = ICONS[t.kind];
        const tone = TONE[t.kind];
        return (
          <div
            key={t.id}
            role={t.kind === 'error' ? 'alert' : 'status'}
            aria-hidden={leaving || undefined}
            data-testid={leaving ? undefined : `toast-${t.kind}`}
            data-state={leaving ? 'closing' : 'open'}
            className={`pointer-events-auto relative overflow-hidden rounded-md border bg-forge-850/95 shadow-xl shadow-black/50 backdrop-blur ${tone.card} ${
              leaving ? 'toast-exit' : 'toast-enter'
            }`}
          >
            <div className="flex items-start gap-2.5 px-3 py-2.5">
              <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${tone.icon}`} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold break-words text-slate-100">{t.title}</div>
                {t.message && <div className="mt-0.5 text-[11px] break-words text-slate-300">{t.message}</div>}
              </div>
              <button
                type="button"
                className="-mt-1 -mr-1.5 flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-400 transition-colors hover:bg-forge-700 hover:text-slate-100"
                onClick={() => dismiss(t.id)}
                aria-label="Dismiss"
                title="닫기"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            {t.durationMs > 0 && (
              <div className="absolute right-0 bottom-0 left-0 h-0.5 bg-forge-700/60" aria-hidden="true">
                <div className={`toast-progress h-full opacity-70 ${tone.bar}`} style={{ animationDuration: `${t.durationMs}ms` }} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
