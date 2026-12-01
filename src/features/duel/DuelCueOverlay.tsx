import { useEffect, useRef } from 'react';
import { Vibrate } from 'lucide-react';
import { duelCueFx, fxLevel } from './duelCueFx';

/**
 * v3 cue presentation over the arena canvas: full-screen flash (screen_flash cues) and the rumble
 * indicator (rumble cues, shown even without a gamepad). Driven by requestAnimationFrame from
 * `duelCueFx`, so it never re-renders React. data-count = cues of that kind fired since mount.
 */
export function DuelCueOverlay() {
  const flash = useRef<HTMLDivElement>(null);
  const rumble = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const raf: (cb: FrameRequestCallback) => number =
      typeof window.requestAnimationFrame === 'function' ? window.requestAnimationFrame.bind(window) : (cb) => window.setTimeout(() => cb(performance.now()), 16);
    const caf: (id: number) => void = typeof window.cancelAnimationFrame === 'function' ? window.cancelAnimationFrame.bind(window) : (id) => window.clearTimeout(id);
    let id = 0;
    const loop = () => {
      const f = flash.current;
      if (f) {
        const k = fxLevel(duelCueFx.flash);
        f.style.opacity = String(duelCueFx.flash.peak * k);
        f.style.background = duelCueFx.flash.color;
        f.dataset.count = String(duelCueFx.counts.screen_flash);
        f.dataset.active = k > 0 ? 'true' : 'false';
      }
      const r = rumble.current;
      if (r) {
        const k = fxLevel(duelCueFx.rumble);
        r.style.opacity = k > 0 ? String(0.35 + 0.65 * k) : '0';
        r.style.transform = k > 0 ? `translateX(${(Math.sin(performance.now() * 0.09) * 2 * duelCueFx.rumble.peak).toFixed(2)}px)` : '';
        r.dataset.count = String(duelCueFx.counts.rumble);
        r.dataset.active = k > 0 ? 'true' : 'false';
      }
      id = raf(loop);
    };
    id = raf(loop);
    return () => caf(id);
  }, []);
  return (
    <>
      <div ref={flash} className="pointer-events-none absolute inset-0 z-10" style={{ opacity: 0 }} data-testid="duel-screen-flash" data-count={0} data-active="false" />
      <div
        ref={rumble}
        className="pointer-events-none absolute bottom-10 left-2 flex items-center gap-1 rounded bg-forge-950/80 px-1.5 py-0.5 text-[11px] text-amber-200"
        style={{ opacity: 0 }}
        data-testid="duel-rumble-indicator"
        data-count={0}
        data-active="false"
        title="Rumble cue (gamepad vibration when a pad is connected)"
      >
        <Vibrate size={11} /> RUMBLE
      </div>
    </>
  );
}
