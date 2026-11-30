import { type ReactNode, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type { Group } from 'three';
import { selectActiveMove, useCombatStore } from '../../../store/useCombatStore';
import { evaluateRootMotion } from '../../feel/rootMotion';
import { hasRootMotion } from '../rootMotionFrame';
import { useViewportUi } from '../viewStore';

/**
 * Runs before the custom rig's mixer (-1), the camera-shake restore step excepted, and before
 * every default (0) callback, so bone followers / gizmo / trails see this frame's root transform.
 */
export const ROOT_MOTION_FRAME_PRIORITY = -2;

const DEG = Math.PI / 180;

/**
 * PHASE 3 INTEGRATION SLOT (Worker E, Phase 3-2).
 *
 * Everything that moves with the character root lives inside this group: the procedural
 * mannequin or the custom GLB rig, weapon trails, hitboxes (root- and bone-attached) and the
 * hitbox gizmo proxy. Each frame it applies `evaluateRootMotion(activeMove, currentFrame)`
 * transiently (no React re-render): position = offset, rotation.y = -yawDeg (ARCHITECTURE §10.2).
 *
 * Children keep working in character-root space: hitbox / gizmo data stays root-relative (the
 * gizmo's proxy is a child, so TransformControls converts world drags into this space), and
 * bone-attached frames are computed as inverse(parentWorld) x boneWorld, which cancels this
 * transform (no double application). Hit tests against the dummy (outside this group) use the
 * same transform via `withRootMotion` (rootMotionFrame.ts). With the viewport's root motion
 * toggle off, or for moves without root motion, the group stays at the identity.
 */
export function CharacterRoot({ children }: { children?: ReactNode }) {
  const ref = useRef<Group>(null);

  useFrame(() => {
    const g = ref.current;
    if (!g) return;
    const s = useCombatStore.getState();
    const move = selectActiveMove(s);
    if (!move || !useViewportUi.getState().showRootMotion || !hasRootMotion(move)) {
      if (g.position.x !== 0 || g.position.z !== 0 || g.rotation.y !== 0) {
        g.position.set(0, 0, 0);
        g.rotation.set(0, 0, 0);
      }
      return;
    }
    const rm = evaluateRootMotion(move, s.currentFrame);
    g.position.set(rm.offset[0], rm.offset[1], rm.offset[2]);
    g.rotation.set(0, -rm.yawDeg * DEG, 0);
  }, ROOT_MOTION_FRAME_PRIORITY);

  return (
    <group ref={ref} name="character-root">
      {children}
    </group>
  );
}
