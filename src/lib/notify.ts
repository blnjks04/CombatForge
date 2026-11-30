import { create } from 'zustand';
import { createId } from './id';

export type ToastKind = 'success' | 'error' | 'info' | 'warning';

export interface Toast {
  id: string;
  kind: ToastKind;
  title: string;
  message?: string;
  durationMs: number;
}

interface ToastState {
  toasts: Toast[];
  push: (t: Omit<Toast, 'id' | 'durationMs'> & { durationMs?: number }) => string;
  dismiss: (id: string) => void;
}

export const useToastStore = create<ToastState>((set, get) => ({
  toasts: [],
  push: (t) => {
    const id = createId('toast');
    const toast: Toast = { ...t, durationMs: t.durationMs ?? 2800, id };
    set({ toasts: [...get().toasts.slice(-4), toast] });
    if (toast.durationMs > 0) {
      setTimeout(() => get().dismiss(id), toast.durationMs);
    }
    return id;
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((x) => x.id !== id) }),
}));

/** Fire-and-forget toast notification usable from anywhere (components, store, utils). */
export function notify(kind: ToastKind, title: string, message?: string, durationMs?: number): string {
  return useToastStore.getState().push({ kind, title, message, durationMs });
}
