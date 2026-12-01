import { useCallback } from 'react';

/** Overlay element registered by ScreenFlashOverlay; CameraShakeRig (in the Canvas) writes it every frame. */
export const screenFlashOverlay: { el: HTMLDivElement | null } = { el: null };

/** Writes a screen flash (opacity 0..1, CSS color) into the overlay, only when it changed. */
export function writeScreenFlash(opacity: number, color: string): void {
  const el = screenFlashOverlay.el;
  if (!el) return;
  const o = Math.min(1, Math.max(0, Number.isFinite(opacity) ? opacity : 0));
  const key = o > 0 ? `${o.toFixed(3)}|${color}` : '0';
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  el.dataset.opacity = o.toFixed(3);
  el.style.opacity = o > 0 ? String(o) : '0';
  if (o > 0) el.style.background = color;
}

/**
 * Full-screen flash over the 3D canvas (screen_flash cues of the feel timeline, × FeelOptions.flashScale).
 * A plain DOM layer with pointer-events: none; opacity / color are written transiently from the canvas.
 * Test hook: `data-testid="viewport-screen-flash"` with `data-opacity`.
 */
export function ScreenFlashOverlay() {
  const register = useCallback((el: HTMLDivElement | null) => {
    screenFlashOverlay.el = el;
  }, []);
  return (
    <div
      ref={register}
      className="pointer-events-none absolute inset-0 z-20"
      style={{ opacity: 0, background: '#ffffff', mixBlendMode: 'screen' }}
      data-testid="viewport-screen-flash"
      data-opacity="0.000"
      aria-hidden="true"
    />
  );
}
