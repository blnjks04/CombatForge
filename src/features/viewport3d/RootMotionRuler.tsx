import { useCallback } from 'react';
import { useActiveMove, useCombatStore } from '../../store/useCombatStore';
import { evaluateRootMotion } from '../feel/rootMotion';
import { formatRootMotionReadout, hasRootMotion } from './rootMotionFrame';
import { useViewportUi } from './viewStore';
import { ROOT_MOTION_COLOR } from '../../lib/constants';

/** Overlay element registered by RootMotionRuler; RootMotionGuides (in the Canvas) writes its screen position. */
export const rulerOverlay: { el: HTMLDivElement | null } = { el: null };

/**
 * DOM label of the root motion distance ruler ("1.20 m · 15°"), a sibling of the <Canvas>.
 * The text is React-rendered from (move, currentFrame); the in-canvas guide projects the ruler
 * midpoint into the CSS variables --rx / --ry every frame (no drei <Html>, see HitPopupsOverlay).
 * Rendered only while the active move has root motion and the viewport toggle is on.
 */
export function RootMotionRuler() {
  const move = useActiveMove();
  const enabled = useViewportUi((s) => s.showRootMotion);
  const frame = useCombatStore((s) => s.currentFrame);
  const register = useCallback((el: HTMLDivElement | null) => {
    rulerOverlay.el = el;
  }, []);
  if (!move || !enabled || !hasRootMotion(move)) return null;
  const rm = evaluateRootMotion(move, frame);
  const dist = Math.hypot(rm.offset[0], rm.offset[2]);
  return (
    <div ref={register} className="pointer-events-none absolute inset-0 z-30 overflow-hidden" style={{ visibility: 'hidden' }}>
      <div
        className="num absolute rounded border bg-forge-950/85 px-1.5 py-px font-mono text-[11px] font-semibold whitespace-nowrap shadow"
        style={{
          left: 'calc(var(--rx) * 1px)',
          top: 'calc(var(--ry) * 1px)',
          transform: 'translate(-50%, -140%)',
          color: ROOT_MOTION_COLOR,
          borderColor: `${ROOT_MOTION_COLOR}66`,
        }}
        data-testid="viewport-rootmotion-ruler"
        data-distance={dist.toFixed(3)}
        data-yaw={rm.yawDeg.toFixed(1)}
        title="Root motion: distance from the move's start position · accumulated yaw (+ = right)"
      >
        {formatRootMotionReadout(rm)}
      </div>
    </div>
  );
}
