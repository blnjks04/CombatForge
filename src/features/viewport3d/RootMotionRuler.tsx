import { useCallback, useMemo } from 'react';
import { useActiveMove } from '../../store/useCombatStore';
import { useLabStore } from '../../store/useLabStore';
import { ROOT_MOTION_COLOR } from '../../lib/constants';
import { useDisplayFrameInt } from './displayFeel';
import { formatRootMotionReadout, getRootSampler, hasRootTransform } from './rootMotionFrame';
import { dummyPositionFromLab } from './studioEnv';
import { useViewportUi } from './viewStore';

/** Overlay element registered by RootMotionRuler; RootMotionGuides (in the Canvas) writes its screen position. */
export const rulerOverlay: { el: HTMLDivElement | null } = { el: null };

/**
 * DOM label of the root motion distance ruler ("1.20 m · 15°"), a sibling of the <Canvas>.
 * The text is React-rendered from (move, displayed frame); the in-canvas guide projects the ruler
 * midpoint into the CSS variables --rx / --ry every frame (no drei <Html>, see HitPopupsOverlay).
 * Rendered only while the active move moves the root (root motion / targeting) and the toggle is on.
 * Phase 4: with targeting the readout includes tracking + warp (`data-warp` = warp scale, if any).
 */
export function RootMotionRuler() {
  const move = useActiveMove();
  const enabled = useViewportUi((s) => s.showRootMotion);
  const frame = useDisplayFrameInt();
  const dummy = useLabStore((s) => s.dummy);
  const target = useMemo(() => (move?.targeting ? dummyPositionFromLab(dummy) : null), [move, dummy]);
  const register = useCallback((el: HTMLDivElement | null) => {
    rulerOverlay.el = el;
  }, []);
  if (!move || !enabled || !hasRootTransform(move, target)) return null;
  const rm = getRootSampler(move, target).at(frame);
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
        data-tracking={rm.trackingYawDeg.toFixed(1)}
        data-warp={rm.warpScale === null ? '' : rm.warpScale.toFixed(2)}
        title="Root motion: distance from the move's start position · accumulated yaw (+ = right); targeting adds tracking / warp"
      >
        {formatRootMotionReadout(rm)}
        {target && rm.trackingYawDeg !== 0 && <span className="ml-1 text-sky-300">track {Math.round(rm.trackingYawDeg)}°</span>}
        {target && rm.warpScale !== null && <span className="ml-1 text-sky-300">warp ×{rm.warpScale.toFixed(2)}</span>}
      </div>
    </div>
  );
}
