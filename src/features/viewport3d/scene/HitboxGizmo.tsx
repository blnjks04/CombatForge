import { useMemo } from 'react';
import type { HitboxVolume } from '../../../types/combat';
import { findMove, getAttachBone } from '../../../lib/combatMath';
import { useActiveMove, useCombatStore } from '../../../store/useCombatStore';
import { useLabStore } from '../../../store/useLabStore';
import { useViewportUi } from '../viewStore';
import { AttachFrame } from './AttachFrame';
import { selectDrawnHurtboxSelection } from './Hurtboxes';
import { type GizmoTarget, TransformGizmo } from './TransformGizmo';

function findHitbox(moveId: string, hitboxId: string): HitboxVolume | undefined {
  return findMove(useCombatStore.getState().project, moveId)?.move.hitboxes.find((h) => h.id === hitboxId);
}

function GizmoForHitbox({ moveId, hb }: { moveId: string; hb: HitboxVolume }) {
  const mode = useViewportUi((s) => s.gizmoMode);
  const space = useViewportUi((s) => s.gizmoSpace);
  const hitboxId = hb.id;
  const target = useMemo<GizmoTarget>(
    () => ({
      key: `${moveId}:${hitboxId}`,
      kind: 'hitbox',
      read: () => findHitbox(moveId, hitboxId),
      write: (patch) => useCombatStore.getState().updateHitbox(moveId, hitboxId, patch),
    }),
    [moveId, hitboxId],
  );
  if (mode === 'off') return null;
  return (
    <AttachFrame bone={getAttachBone(hb)} name="hitbox-gizmo-frame">
      <TransformGizmo target={target} volume={hb} mode={mode} space={space} />
    </AttachFrame>
  );
}

/**
 * 3D transform gizmo (three.js TransformControls) on the selected hitbox (see TransformGizmo).
 * The handle drives an invisible proxy in the hitbox's own space (character root or its
 * bone/socket frame). One undo step per drag; Escape reverts. Hidden while a hurtbox is selected
 * and drawn (that hurtbox gets the gizmo instead, see Hurtboxes.tsx).
 */
export function HitboxGizmo() {
  const move = useActiveMove();
  const selectedId = useCombatStore((s) => s.selectedHitboxId);
  const hurtboxSelected = useCombatStore(selectDrawnHurtboxSelection);
  const showHurtboxes = useLabStore((s) => s.showHurtboxes);
  const mode = useViewportUi((s) => s.gizmoMode);
  const showHitboxes = useViewportUi((s) => s.showHitboxes);
  const hb = move?.hitboxes.find((h) => h.id === selectedId);
  if (!move || !hb || mode === 'off' || !showHitboxes || (hurtboxSelected && showHurtboxes)) return null;
  return <GizmoForHitbox key={`${move.id}:${hb.id}`} moveId={move.id} hb={hb} />;
}
