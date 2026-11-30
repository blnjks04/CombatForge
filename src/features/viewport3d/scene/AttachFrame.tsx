import { type ReactNode, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { type Group, Matrix4 } from 'three';
import type { MoveData } from '../../../types/combat';
import { selectActiveMove, useCombatStore } from '../../../store/useCombatStore';
import { type AttachResolution, resolveAttach } from '../attachTargets';
import { boneAttachMatrix } from '../gizmoMath';
import { useModelStore } from '../modelStore';
import { IDLE_POSE, type Pose, computePose } from '../pose';
import { getProceduralSocketMatrix } from '../proceduralSockets';

/** Reactive resolution (re-resolves when the rig mode / model changes). */
export function useAttachResolution(bone: string): AttachResolution {
  const mode = useModelStore((s) => s.mode);
  const model = useModelStore((s) => s.model);
  return useMemo(() => resolveAttach(bone, { mode, model }), [bone, mode, model]);
}

// One procedural pose per (move, frame), shared by every socket frame in the scene.
const poseCache: { move: MoveData | null | undefined; frame: number; pose: Pose } = { move: undefined, frame: -1, pose: IDLE_POSE };

function currentProceduralPose(): Pose {
  const s = useCombatStore.getState();
  const move = selectActiveMove(s);
  if (move !== poseCache.move || s.currentFrame !== poseCache.frame) {
    poseCache.move = move;
    poseCache.frame = s.currentFrame;
    poseCache.pose = move ? computePose(move, s.currentFrame) : IDLE_POSE;
  }
  return poseCache.pose;
}

/**
 * Group whose local matrix follows a bone / socket, expressed in the parent's (character-root)
 * space: inverse(parentWorld) x rigid(boneWorld). Updated transiently every frame (after the
 * custom rig's mixer, which runs at priority -1), no React re-render.
 */
function FollowFrame({ res, children, name }: { res: Exclude<AttachResolution, { kind: 'root' }>; children: ReactNode; name?: string }) {
  const ref = useRef<Group>(null);
  const tmp = useRef(new Matrix4()).current;

  useFrame(() => {
    const g = ref.current;
    const parent = g?.parent;
    if (!g || !parent) return;
    if (res.kind === 'bone') {
      parent.updateWorldMatrix(true, false);
      res.node.updateWorldMatrix(true, false);
      boneAttachMatrix(parent.matrixWorld, res.node.matrixWorld, g.matrix);
    } else {
      // Socket matrices are already in character-root space (= the parent's space).
      getProceduralSocketMatrix(currentProceduralPose(), res.socket, tmp);
      g.matrix.copy(tmp);
    }
    g.matrixWorldNeedsUpdate = true;
    g.updateMatrixWorld(true);
  });

  return (
    <group ref={ref} matrixAutoUpdate={false} name={name}>
      {children}
    </group>
  );
}

/** Renders `children` in the frame of `bone` (falls back to plain character-root space). */
export function AttachFrame({ bone, children, name }: { bone: string; children: ReactNode; name?: string }) {
  const res = useAttachResolution(bone);
  if (res.kind === 'root') return <>{children}</>;
  return (
    <FollowFrame res={res} name={name}>
      {children}
    </FollowFrame>
  );
}
