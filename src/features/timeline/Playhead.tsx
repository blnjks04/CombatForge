import { memo } from 'react';
import { useCombatStore } from '../../store/useCombatStore';
import { RULER_H } from './layout';

/**
 * Vertical playhead line across all tracks (inside the overlay layer).
 * Positioned with a CSS transform; only this component re-renders per frame.
 */
export const PlayheadLine = memo(function PlayheadLine({ ppf }: { ppf: number }) {
  const frame = useCombatStore((s) => s.currentFrame);
  return (
    <div
      className="pointer-events-none absolute top-0 bottom-0 left-0"
      style={{ transform: `translate3d(${frame * ppf}px,0,0)`, width: ppf, willChange: 'transform' }}
      data-testid="timeline-playhead"
      data-frame={frame}
      aria-hidden="true"
    >
      {/* current-frame column */}
      <div className="absolute inset-y-0 left-0 bg-ember-400/10" style={{ width: ppf, top: RULER_H }} />
      <div className="absolute top-0 bottom-0 left-0 w-px bg-ember-400 shadow-[0_0_6px_rgba(251,146,60,0.8)]" />
    </div>
  );
});

/** Draggable head in the (sticky) ruler; dragging is handled by the ruler scrub. */
export const PlayheadHead = memo(function PlayheadHead({ ppf }: { ppf: number }) {
  const frame = useCombatStore((s) => s.currentFrame);
  const nearStart = frame * ppf < 12; // keep the label inside the ruler at frame 0
  return (
    <div
      className="pointer-events-none absolute top-0 left-0 z-10"
      style={{ transform: `translate3d(${frame * ppf}px,0,0)`, willChange: 'transform' }}
      data-testid="timeline-playhead-head"
      aria-hidden="true"
    >
      <div
        className={`num absolute top-[3px] ${nearStart ? '' : '-translate-x-1/2'} cursor-ew-resize rounded-sm bg-ember-500 px-1 font-mono text-[10px] leading-[14px] font-bold text-forge-950 shadow`}
        style={{ left: 0 }}
      >
        {frame}
      </div>
      <div
        className="absolute h-0 w-0 -translate-x-1/2 border-x-[5px] border-t-[6px] border-x-transparent border-t-ember-500"
        style={{ left: 0, top: 17 }}
      />
      <div className="absolute w-px bg-ember-400" style={{ left: 0, top: 22, height: RULER_H - 22 }} />
    </div>
  );
});
