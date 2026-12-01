import { type ReactNode, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type { Group } from 'three';
import { useLabStore } from '../../../store/useLabStore';
import { getDisplayFeel } from '../displayFeel';
import { getRootSampler, hasRootTransform } from '../rootMotionFrame';
import { dummyPositionFromLab } from '../studioEnv';
import { useViewportUi } from '../viewStore';

/**
 * Runs before the custom rig's mixer (-1), the camera-shake restore step excepted, and before
 * every default (0) callback, so bone followers / gizmo / trails see this frame's root transform.
 */
export const ROOT_MOTION_FRAME_PRIORITY = -2;

const DEG = Math.PI / 180;

/**
 * PHASE 3 INTEGRATION SLOT (Worker E, Phase 3-2) + Phase 4 (viewport).
 *
 * Everything that moves with the character root lives inside this group: the procedural
 * mannequin or the custom GLB rig, weapon trails, hitboxes (root- and bone-attached), the player
 * hurtboxes and the gizmo proxies. Each frame it applies the move's root transform at the DISPLAYED
 * frame (displayFeel: the published float frame while the Studio clock plays, else currentFrame)
 * transiently (no React re-render): position = offset, rotation.y = -yawDeg (ARCHITECTURE §10.2).
 * Phase 4: with `move.targeting` the transform includes turn-toward-target + motion warp toward the
 * Lab dummy (`evaluateTargetedRootMotion`, identical to `evaluateRootMotion` without targeting),
 * and the attacker hit shake of the current feel tick is added on top.
 *
 * Children keep working in character-root space: hitbox / gizmo data stays root-relative (the
 * gizmo's proxy is a child, so TransformControls converts world drags into this space), and
 * bone-attached frames are computed as inverse(parentWorld) x boneWorld, which cancels this
 * transform (no double application). Hit tests against the dummy (outside this group) use the
 * same transform (useViewportData → rootMotionFrame.withRootSampler). With the viewport's root motion
 * toggle off, or for moves without a root transform, the group stays at the identity.
 */
export function CharacterRoot({ children }: { children?: ReactNode }) {
  const ref = useRef<Group>(null);

  useFrame(() => {
    const g = ref.current;
    if (!g) return;
    const d = getDisplayFeel();
    const move = d.move;
    const sh = d.tick.attackerShake;
    const target = move?.targeting ? dummyPositionFromLab(useLabStore.getState().dummy) : null;
    if (!move || !useViewportUi.getState().showRootMotion || !hasRootTransform(move, target)) {
      if (g.position.x !== sh[0] || g.position.y !== sh[1] || g.position.z !== sh[2] || g.rotation.y !== 0) {
        g.position.set(sh[0], sh[1], sh[2]);
        g.rotation.set(0, 0, 0);
      }
      return;
    }
    const rm = getRootSampler(move, target).at(d.frame);
    g.position.set(rm.offset[0] + sh[0], rm.offset[1] + sh[1], rm.offset[2] + sh[2]);
    g.rotation.set(0, -rm.yawDeg * DEG, 0);
  }, ROOT_MOTION_FRAME_PRIORITY);

  return (
    <group ref={ref} name="character-root">
      {children}
    </group>
  );
}
