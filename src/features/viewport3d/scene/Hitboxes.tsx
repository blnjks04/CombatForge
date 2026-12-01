import { type ReactNode, memo, useEffect, useMemo } from 'react';
import type { ThreeEvent } from '@react-three/fiber';
import { BoxGeometry, EdgesGeometry } from 'three';
import type { HitboxVolume } from '../../../types/combat';
import { getAttachBone, isFrameInRange } from '../../../lib/combatMath';
import { ROOT_BONE } from '../../../lib/constants';
import { useActiveMove, useCombatStore } from '../../../store/useCombatStore';
import { useDisplayFrameInt } from '../displayFeel';
import { isGizmoClickGuarded, useViewportUi } from '../viewStore';
import { AttachFrame } from './AttachFrame';

export const HITBOX_COLORS = {
  activeSolid: '#ef4444',
  activeWire: '#ff8a4c',
  ghostWire: '#7c8aa3',
  selected: '#facc15',
  selectedWire: '#fde047',
};

const DEG = Math.PI / 180;
const noRaycast = () => null;

interface HitboxMeshProps {
  hb: HitboxVolume;
  active: boolean;
  selected: boolean;
}

function SolidGeometry({ hb }: { hb: HitboxVolume }) {
  const r = Math.max(0.001, Math.abs(hb.scale[0]));
  if (hb.shape === 'sphere') return <sphereGeometry args={[r, 28, 18]} />;
  if (hb.shape === 'capsule') return <capsuleGeometry args={[r, Math.max(0, hb.scale[1]), 6, 20]} />;
  return (
    <boxGeometry
      args={[Math.max(0.001, Math.abs(hb.scale[0])), Math.max(0.001, Math.abs(hb.scale[1])), Math.max(0.001, Math.abs(hb.scale[2]))]}
    />
  );
}

function BoxEdges({ sx, sy, sz, color, opacity }: { sx: number; sy: number; sz: number; color: string; opacity: number }) {
  const edges = useMemo(() => {
    const box = new BoxGeometry(Math.max(0.001, Math.abs(sx)), Math.max(0.001, Math.abs(sy)), Math.max(0.001, Math.abs(sz)));
    const e = new EdgesGeometry(box);
    box.dispose();
    return e;
  }, [sx, sy, sz]);
  useEffect(() => () => edges.dispose(), [edges]);
  return (
    <lineSegments geometry={edges} raycast={noRaycast} renderOrder={4}>
      <lineBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} toneMapped={false} />
    </lineSegments>
  );
}

function WireGeometry({ hb }: { hb: HitboxVolume }) {
  const r = Math.max(0.001, Math.abs(hb.scale[0]));
  if (hb.shape === 'sphere') return <sphereGeometry args={[r, 14, 9]} />;
  return <capsuleGeometry args={[r, Math.max(0, hb.scale[1]), 3, 12]} />;
}

/** One hitbox volume. Geometry is rebuilt only when its shape/size args change. */
const HitboxMesh = memo(function HitboxMesh({ hb, active, selected }: HitboxMeshProps) {
  const solidColor = selected ? HITBOX_COLORS.selected : active ? HITBOX_COLORS.activeSolid : HITBOX_COLORS.ghostWire;
  const solidOpacity = active ? (selected ? 0.3 : 0.24) : selected ? 0.08 : 0.025;
  const wireColor = selected ? HITBOX_COLORS.selectedWire : active ? HITBOX_COLORS.activeWire : HITBOX_COLORS.ghostWire;
  const wireOpacity = active ? 0.95 : selected ? 0.75 : 0.32;

  const onClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    // The click that ends a gizmo drag must not select another hitbox behind the handle.
    if (isGizmoClickGuarded()) return;
    const st = useCombatStore.getState();
    st.selectHitbox(hb.id);
    // One gizmo at a time: picking a hitbox releases a hurtbox selection.
    if (st.selectedHurtboxId) st.selectHurtbox(null);
  };

  return (
    <group position={hb.position} rotation={[hb.rotation[0] * DEG, hb.rotation[1] * DEG, hb.rotation[2] * DEG, 'XYZ']}>
      <mesh
        onClick={onClick}
        onPointerOver={(e) => {
          e.stopPropagation();
          document.body.style.cursor = 'pointer';
        }}
        onPointerOut={() => {
          document.body.style.cursor = '';
        }}
        renderOrder={3}
        name={`hitbox-${hb.id}`}
      >
        <SolidGeometry hb={hb} />
        <meshBasicMaterial color={solidColor} transparent opacity={solidOpacity} depthWrite={false} toneMapped={false} />
      </mesh>
      {hb.shape === 'box' ? (
        <BoxEdges sx={hb.scale[0]} sy={hb.scale[1]} sz={hb.scale[2]} color={wireColor} opacity={wireOpacity} />
      ) : (
        <mesh raycast={noRaycast} renderOrder={4}>
          <WireGeometry hb={hb} />
          <meshBasicMaterial color={wireColor} wireframe transparent opacity={wireOpacity} depthWrite={false} toneMapped={false} />
        </mesh>
      )}
    </group>
  );
});

/**
 * Hitbox volumes of the active move. Root hitboxes live in fixed character-root space (they do
 * not follow procedural root motion); hitboxes with an `attachBone` follow that GLB bone /
 * mannequin socket (falling back to root space when it does not exist). Active ones are solid +
 * bright wire, inactive ones faint ghosts.
 */
export function Hitboxes() {
  const move = useActiveMove();
  const frame = useDisplayFrameInt();
  const selectedId = useCombatStore((s) => s.selectedHitboxId);
  const showHitboxes = useViewportUi((s) => s.showHitboxes);
  const showGhosts = useViewportUi((s) => s.showGhosts);

  useEffect(
    () => () => {
      document.body.style.cursor = '';
    },
    [],
  );

  if (!move || !showHitboxes) return null;
  const rootItems: ReactNode[] = [];
  const byBone = new Map<string, ReactNode[]>();
  for (const hb of move.hitboxes) {
    const active = isFrameInRange(frame, hb);
    const selected = hb.id === selectedId;
    if (!active && !showGhosts && !selected) continue;
    const el = <HitboxMesh key={hb.id} hb={hb} active={active} selected={selected} />;
    const bone = getAttachBone(hb);
    if (bone === ROOT_BONE) rootItems.push(el);
    else byBone.set(bone, [...(byBone.get(bone) ?? []), el]);
  }
  return (
    <group name="hitboxes">
      {rootItems}
      {[...byBone].map(([bone, items]) => (
        <AttachFrame key={bone} bone={bone} name={`hitboxes-${bone}`}>
          {items}
        </AttachFrame>
      ))}
    </group>
  );
}
