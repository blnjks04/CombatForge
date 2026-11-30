import { useEffect } from 'react';
import { create } from 'zustand';

interface HelpState {
  open: boolean;
  setOpen: (open: boolean) => void;
  toggle: () => void;
}

/** Visibility of the keyboard shortcut help dialog (toolbar button + `?` key). */
export const useHelpStore = create<HelpState>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
  toggle: () => set((s) => ({ open: !s.open })),
}));

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.tagName !== 'string') return false;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable === true;
}

/** `?` (Shift+/) on any layout, ignoring Ctrl/Alt/Meta combos. */
export function isHelpKey(e: KeyboardEvent): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey) return false;
  return e.key === '?' || (e.code === 'Slash' && e.shiftKey);
}

/** Global `?` listener that toggles the shortcut help. Mounted once in App. */
export function useHelpHotkey(): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || !isHelpKey(e) || isTyping(e.target)) return;
      // While open, the dialog's own (capture) handler closes it.
      if (useHelpStore.getState().open) return;
      e.preventDefault();
      useHelpStore.getState().setOpen(true);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
