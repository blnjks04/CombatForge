import { memo, useMemo, type PointerEvent as ReactPointerEvent } from 'react';
import { useCombatStore } from '../../store/useCombatStore';
import { framesToSeconds } from '../../lib/combatMath';
import { majorTicks, pxToFrameClamped, tickSpacing } from './timelineMath';
import { RULER_H } from './layout';
import { PlayheadHead } from './Playhead';

interface RulerProps {
  ppf: number;
  totalFrames: number;
  fps: number;
  /** Width of the frame area in px (move + dimmed tail). */
  width: number;
}

/** Frame ruler. Click / drag scrubs the playhead (pointer-captured). */
export const Ruler = memo(function Ruler({ ppf, totalFrames, fps, width }: RulerProps) {
  const spacing = tickSpacing(ppf);
  const visibleFrames = Math.ceil(width / ppf);
  const ticks = useMemo(() => majorTicks(visibleFrames, spacing.major), [visibleFrames, spacing.major]);
  const endPx = totalFrames * ppf;

  const scrubTo = (clientX: number, el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    useCombatStore.getState().setCurrentFrame(pxToFrameClamped(clientX - rect.left, ppf, totalFrames));
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget;
    const id = e.pointerId;
    try {
      el.setPointerCapture(id);
    } catch {
      /* best effort */
    }
    const s = useCombatStore.getState();
    if (s.isPlaying) s.pause();
    scrubTo(e.clientX, el);
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId === id) scrubTo(ev.clientX, el);
    };
    const onEnd = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onEnd);
      el.removeEventListener('pointercancel', onEnd);
      el.removeEventListener('lostpointercapture', onEnd);
      try {
        if (el.hasPointerCapture?.(id)) el.releasePointerCapture(id);
      } catch {
        /* ignore */
      }
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onEnd);
    el.addEventListener('pointercancel', onEnd);
    el.addEventListener('lostpointercapture', onEnd);
  };

  const minorPx = spacing.minor * ppf;
  return (
    <div
      className="relative shrink-0 cursor-ew-resize touch-none overflow-hidden border-b border-forge-600 bg-forge-850 select-none"
      style={{ width, height: RULER_H }}
      data-testid="timeline-ruler"
      title="Click or drag to scrub"
      onPointerDown={onPointerDown}
    >
      {/* minor ticks */}
      {minorPx > 0 && (
        <div
          className="pointer-events-none absolute bottom-0 left-0 h-[5px]"
          style={{
            width,
            backgroundImage: `repeating-linear-gradient(to right, rgba(131,145,171,0.45) 0 1px, transparent 1px ${minorPx}px)`,
          }}
        />
      )}
      {/* past-end dim */}
      <div
        className="pointer-events-none absolute inset-y-0 right-0 bg-forge-950/70"
        style={{ left: endPx }}
      />
      {ticks.map((f) => {
        const pastEnd = f >= totalFrames;
        const px = f * ppf;
        if (px > endPx - 2 && px < endPx + 50) return null; // the END marker owns this spot
        return (
          <div
            key={f}
            className="pointer-events-none absolute top-0 bottom-0"
            style={{ left: px }}
          >
            <div className={`absolute bottom-0 left-0 h-[11px] w-px ${pastEnd ? 'bg-forge-500' : 'bg-slate-400'}`} />
            <div
              className={`num absolute top-[2px] left-[3px] font-mono text-[10px] leading-3 whitespace-nowrap ${
                pastEnd ? 'text-forge-500' : 'text-slate-300'
              }`}
            >
              {f}
            </div>
            {spacing.showSeconds && (
              <div
                className={`num absolute top-[13px] left-[3px] font-mono text-[9px] leading-3 whitespace-nowrap ${
                  pastEnd ? 'text-forge-600' : 'text-forge-300'
                }`}
              >
                {framesToSeconds(f, fps).toFixed(2)}s
              </div>
            )}
          </div>
        );
      })}
      {/* move end boundary */}
      <div className="pointer-events-none absolute top-0 bottom-0 w-px bg-ember-600" style={{ left: endPx }}>
        <span className="absolute top-[2px] left-[3px] rounded-sm bg-ember-700/80 px-1 text-[9px] leading-3 font-bold tracking-wide text-white uppercase">
          End {totalFrames}f
        </span>
      </div>
      <PlayheadHead ppf={ppf} />
    </div>
  );
});
