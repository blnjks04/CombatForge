import { type ReactNode, memo, useMemo, useRef, useState } from 'react';
import { type ThreeEvent, useFrame } from '@react-three/fiber';
import type { HurtboxVolume } from '../../../types/combat';
import { ROOT_BONE } from '../../../lib/constants';
import { DEFAULT_HURTBOX_ID, applyHurtboxWindows, resolveHurtboxes } from '../../../lib/hurtbox';
import { notify } from '../../../lib/notify';
import { type CombatState, selectActiveEnemy, useActiveEnemy, useActiveMove, useCombatStore } from '../../../store/useCombatStore';
import { useLabStore } from '../../../store/useLabStore';
import { type DisplayFeel, getDisplayFeel, useDisplayFrameInt } from '../displayFeel';
import { dummyPlacementFromLab } from '../studioEnv';
import { isGizmoClickGuarded, useViewportUi } from '../viewStore';
import { AttachFrame } from './AttachFrame';
import { type GizmoTarget, TransformGizmo } from './TransformGizmo';

export const HURTBOX_COLORS = {
  player: '#22d3ee',
  dummy: '#a3e635',
  weak: '#f472b6',
  armor: '#94a3b8',
  selected: '#facc15',
};

const DEG = Math.PI / 180;
const noRaycast = () => null;

type Owner = 'player' | 'dummy';

/**
 * True when the selected hurtbox is one the viewport draws (player body or the ACTIVE enemy, which
 * the Studio dummy stands in for) and hurtboxes are shown: that hurtbox owns the gizmo.
 */
export function selectDrawnHurtboxSelection(s: CombatState): boolean {
  const id = s.selectedHurtboxId;
  if (!id) return false;
  if (s.project.playerHurtboxes?.some((h) => h.id === id)) return true;
  return !!selectActiveEnemy(s)?.hurtboxes?.some((h) => h.id === id);
}

function Geometry({ v, wire }: { v: HurtboxVolume; wire: boolean }) {
  const r = Math.max(0.001, Math.abs(v.scale[0]));
  if (v.shape === 'sphere') return <sphereGeometry args={wire ? [r, 12, 8] : [r, 24, 16]} />;
  if (v.shape === 'capsule') return <capsuleGeometry args={wire ? [r, Math.max(0, v.scale[1]), 3, 10] : [r, Math.max(0, v.scale[1]), 6, 18]} />;
  return <boxGeometry args={[Math.max(0.001, Math.abs(v.scale[0])), Math.max(0.001, Math.abs(v.scale[1])), Math.max(0.001, Math.abs(v.scale[2]))]} />;
}

function colorOf(v: HurtboxVolume, owner: Owner, selected: boolean): string {
  if (selected) return HURTBOX_COLORS.selected;
  const m = Number.isFinite(v.damageMultiplier) ? v.damageMultiplier : 1;
  if (m > 1) return HURTBOX_COLORS.weak;
  if (m < 1) return HURTBOX_COLORS.armor;
  return owner === 'player' ? HURTBOX_COLORS.player : HURTBOX_COLORS.dummy;
}

/** Metres the victim is displaced from its rest placement (knockback offset, shake excluded). */
export function victimDisplacement(victim: Pick<DisplayFeel['tick']['victim'], 'offset'>): number {
  const [x, y, z] = victim.offset;
  const d = Math.hypot(x, y, z);
  return Number.isFinite(d) ? d : 0;
}

/** Above this the dummy visibly stands away from where its hurtboxes are tested. */
export const DISPLACED_EPS_M = 0.02;

/**
 * True while the displayed victim state moves the dummy away from its rest placement (authored
 * knockback). Read per render frame from the display feel; re-renders only when it flips.
 */
function useVictimDisplaced(): boolean {
  const [displaced, setDisplaced] = useState(false);
  const last = useRef(false);
  useFrame(() => {
    const d = victimDisplacement(getDisplayFeel().tick.victim) > DISPLACED_EPS_M;
    if (d !== last.current) {
      last.current = d;
      setDisplaced(d);
    }
  });
  return displaced;
}

const HurtboxMesh = memo(function HurtboxMesh({ v, owner, selected, ghost = false }: { v: HurtboxVolume; owner: Owner; selected: boolean; ghost?: boolean }) {
  const implicit = v.id === DEFAULT_HURTBOX_ID;
  const color = colorOf(v, owner, selected);
  const onClick = (e: ThreeEvent<MouseEvent>) => {
    // Hitboxes inside a body volume stay clickable: let the hitbox behind handle it.
    if (e.intersections.some((i) => i.object.name.startsWith('hitbox-'))) return;
    e.stopPropagation();
    if (isGizmoClickGuarded()) return;
    if (implicit) {
      notify('info', '기본 허트박스', '인스펙터에서 허트박스를 추가하면 뷰포트에서 선택·편집할 수 있습니다.');
      return;
    }
    const st = useCombatStore.getState();
    st.selectHurtbox(v.id);
    if (st.selectedHitboxId) st.selectHitbox(null);
  };
  return (
    <group position={v.position} rotation={[v.rotation[0] * DEG, v.rotation[1] * DEG, v.rotation[2] * DEG, 'XYZ']}>
      <mesh
        name={`hurtbox-${v.id}`}
        renderOrder={2}
        onClick={onClick}
        onPointerOver={(e) => {
          if (e.intersections.some((i) => i.object.name.startsWith('hitbox-'))) return;
          e.stopPropagation();
          document.body.style.cursor = 'pointer';
        }}
        onPointerOut={() => {
          document.body.style.cursor = '';
        }}
      >
        <Geometry v={v} wire={false} />
        <meshBasicMaterial color={color} transparent opacity={ghost ? 0.03 : selected ? 0.2 : implicit ? 0.05 : 0.1} depthWrite={false} toneMapped={false} />
      </mesh>
      <mesh raycast={noRaycast} renderOrder={3}>
        <Geometry v={v} wire />
        <meshBasicMaterial
          color={color}
          wireframe
          transparent
          opacity={(selected ? 0.9 : implicit ? 0.35 : 0.6) * (ghost ? 0.4 : 1)}
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>
    </group>
  );
});

function HurtboxGizmo({ v, owner, enemyId }: { v: HurtboxVolume; owner: Owner; enemyId: string | null }) {
  const mode = useViewportUi((s) => s.gizmoMode);
  const space = useViewportUi((s) => s.gizmoSpace);
  const id = v.id;
  const target = useMemo<GizmoTarget>(
    () => ({
      key: `${owner}:${id}`,
      kind: 'hurtbox',
      read: () => {
        const p = useCombatStore.getState().project;
        const list = owner === 'player' ? p.playerHurtboxes : p.enemies.find((e) => e.id === enemyId)?.hurtboxes;
        return list?.find((h) => h.id === id);
      },
      write: (patch) => {
        const st = useCombatStore.getState();
        if (owner === 'player') st.updatePlayerHurtbox(id, patch);
        else if (enemyId) st.updateEnemyHurtbox(enemyId, id, patch);
      },
    }),
    [owner, id, enemyId],
  );
  if (mode === 'off') return null;
  return <TransformGizmo target={target} volume={v} mode={mode} space={space} />;
}

/**
 * Player hurtboxes (project.playerHurtboxes, default body capsule when none) in CHARACTER-ROOT space
 * (render inside CharacterRoot), reshaped by the active move's hurtbox windows at the displayed
 * frame (a low-profile window visibly shrinks them). Bone-attached volumes follow their bone.
 * Shown while `useLabStore.showHurtboxes`; click selects (`selectHurtbox`), the gizmo edits the
 * selected AUTHORED volume (its un-reshaped data).
 */
export function PlayerHurtboxes() {
  const show = useLabStore((s) => s.showHurtboxes);
  const authored = useCombatStore((s) => s.project.playerHurtboxes);
  const selectedId = useCombatStore((s) => s.selectedHurtboxId);
  const move = useActiveMove();
  const frame = useDisplayFrameInt();
  const volumes = useMemo(() => {
    const base = resolveHurtboxes(authored);
    return move ? applyHurtboxWindows(base, move, frame) : base;
  }, [authored, move, frame]);
  if (!show) return null;
  const root: ReactNode[] = [];
  const byBone = new Map<string, ReactNode[]>();
  volumes.forEach((v, i) => {
    const data = authored?.[i];
    const sel = !!data && data.id === selectedId;
    const el = (
      <group key={v.id}>
        <HurtboxMesh v={v} owner="player" selected={sel} />
        {sel && data && <HurtboxGizmo v={data} owner="player" enemyId={null} />}
      </group>
    );
    const bone = v.attachBone && v.attachBone !== ROOT_BONE ? v.attachBone : ROOT_BONE;
    if (bone === ROOT_BONE) root.push(el);
    else byBone.set(bone, [...(byBone.get(bone) ?? []), el]);
  });
  return (
    <group name="player-hurtboxes">
      {root}
      {[...byBone].map(([bone, items]) => (
        <AttachFrame key={bone} bone={bone} name={`hurtboxes-${bone}`}>
          {items}
        </AttachFrame>
      ))}
    </group>
  );
}

/**
 * Hurtboxes of the active enemy on the Studio dummy (world space, at the Lab dummy placement and
 * facing = exactly where the hit test places them). Shown while `useLabStore.showHurtboxes`.
 *
 * Phase 4-2: the Studio hit test always uses the REST placement, while an authored knockback moves
 * the drawn dummy away. The volumes therefore stay at rest (the truth for the hit test) and turn
 * faint while the dummy is displaced (the `dummy-hurtboxes` group carries `userData.ghost`);
 * the HUD line `viewport-hurtbox-rest` explains it.
 */
export function DummyHurtboxes() {
  const show = useLabStore((s) => s.showHurtboxes);
  const dummy = useLabStore((s) => s.dummy);
  const enemy = useActiveEnemy();
  const selectedId = useCombatStore((s) => s.selectedHurtboxId);
  const placement = useMemo(() => dummyPlacementFromLab(dummy), [dummy]);
  const volumes = useMemo(() => resolveHurtboxes(enemy?.hurtboxes), [enemy?.hurtboxes]);
  const displaced = useVictimDisplaced();
  if (!show) return null;
  return (
    <group name="dummy-hurtboxes" position={placement.position} rotation={[0, -(placement.yawDeg ?? 0) * DEG, 0]} userData={{ ghost: displaced }}>
      {volumes.map((v) => {
        const sel = v.id === selectedId && v.id !== DEFAULT_HURTBOX_ID;
        return (
          <group key={v.id}>
            <HurtboxMesh v={v} owner="dummy" selected={sel} ghost={displaced} />
            {sel && enemy && <HurtboxGizmo v={v} owner="dummy" enemyId={enemy.id} />}
          </group>
        );
      })}
    </group>
  );
}
