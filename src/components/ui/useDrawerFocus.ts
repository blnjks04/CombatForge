import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Focus handling for a non-modal drawer that is mounted while `open`:
 * on open, focus moves into it (the selected tab inside, else its first focusable control);
 * on close, focus goes back to the element that had it before (else `fallbackSelector`),
 * but only when focus was inside the drawer or got lost with it, so clicking elsewhere
 * in the app while the drawer is open is never undone.
 */
export function useDrawerFocus(open: boolean, hostRef: RefObject<HTMLElement | null>, fallbackSelector: string): void {
  const openerRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement;
    openerRef.current = prev instanceof HTMLElement && prev !== document.body ? prev : null;
    const raf = requestAnimationFrame(() => {
      const host = hostRef.current;
      if (!host || host.contains(document.activeElement)) return;
      const target =
        host.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ?? host.querySelector<HTMLElement>(FOCUSABLE);
      target?.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(raf);
      const active = document.activeElement;
      const lost = !active || active === document.body || !active.isConnected;
      if (!lost && !hostRef.current?.contains(active)) return;
      const opener = openerRef.current;
      const back =
        opener && opener.isConnected && !hostRef.current?.contains(opener)
          ? opener
          : document.querySelector<HTMLElement>(fallbackSelector);
      back?.focus({ preventScroll: true });
    };
  }, [open, hostRef, fallbackSelector]);
}
