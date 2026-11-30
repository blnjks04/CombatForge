import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { BufferAttribute, BufferGeometry, DoubleSide, Line, LineBasicMaterial, LineDashedMaterial, type Mesh, Vector3 } from 'three';
import type { MoveData } from '../../../types/combat';
import { ROOT_MOTION_COLOR } from '../../../lib/constants';
import { selectActiveMove, useActiveMove, useCombatStore } from '../../../store/useCombatStore';
import { evaluateRootMotion } from '../../feel/rootMotion';
import { rulerOverlay } from '../RootMotionRuler';
import { hasRootMotion } from '../rootMotionFrame';
import { useViewportUi } from '../viewStore';

const Y = 0.012;
const PATH_SAMPLES_PER_FRAME = 1;
const MAX_PATH_POINTS = 601;
const noRaycast = () => null;
const tmp = new Vector3();

/** Ground path of the move's root motion (frame 0 .. last), world space. */
function buildPath(move: MoveData): Float32Array {
  const last = Math.max(0, move.totalFrames - 1);
  const n = Math.min(MAX_PATH_POINTS, last * PATH_SAMPLES_PER_FRAME + 1);
  const out = new Float32Array(Math.max(2, n) * 3);
  for (let i = 0; i < Math.max(2, n); i++) {
    const f = n > 1 ? (last * i) / (n - 1) : 0;
    const rm = evaluateRootMotion(move, f);
    out.set([rm.offset[0], Y, rm.offset[2]], i * 3);
  }
  return out;
}

/**
 * Root motion guides (world space, outside CharacterRoot), shown while the active move has root
 * motion and the viewport's root-motion toggle is on:
 * - origin ghost: translucent footprint ring + facing arrow at the move's start transform,
 * - dashed path of the whole move,
 * - distance ruler from the origin to the current root position (+ projected DOM label, see
 *   RootMotionRuler.tsx: drei <Html> is avoided on purpose).
 */
export function RootMotionGuides() {
  const move = useActiveMove();
  const enabled = useViewportUi((s) => s.showRootMotion);
  if (!move || !enabled || !hasRootMotion(move)) return null;
  return <Guides move={move} />;
}

function Guides({ move }: { move: MoveData }) {
  const path = useMemo(() => {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(buildPath(move), 3));
    const line = new Line(g, new LineDashedMaterial({ color: ROOT_MOTION_COLOR, dashSize: 0.06, gapSize: 0.05, transparent: true, opacity: 0.55, depthWrite: false, toneMapped: false }));
    line.computeLineDistances();
    line.raycast = noRaycast;
    line.renderOrder = 2;
    return line;
  }, [move]);
  const ruler = useMemo(() => {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array([0, Y, 0, 0, Y, 0]), 3));
    const line = new Line(g, new LineBasicMaterial({ color: ROOT_MOTION_COLOR, transparent: true, opacity: 0.95, depthWrite: false, toneMapped: false }));
    line.raycast = noRaycast;
    line.renderOrder = 3;
    line.frustumCulled = false;
    return line;
  }, []);
  useEffect(
    () => () => {
      path.geometry.dispose();
      (path.material as LineDashedMaterial).dispose();
    },
    [path],
  );
  useEffect(
    () => () => {
      ruler.geometry.dispose();
      (ruler.material as LineBasicMaterial).dispose();
    },
    [ruler],
  );
  const headRef = useRef<Mesh>(null);

  useFrame(({ camera, size }) => {
    const s = useCombatStore.getState();
    const m = selectActiveMove(s);
    if (!m) return;
    const rm = evaluateRootMotion(m, s.currentFrame);
    const [x, , z] = rm.offset;
    const pos = ruler.geometry.getAttribute('position') as BufferAttribute;
    if (pos.getX(1) !== x || pos.getZ(1) !== z) {
      pos.setXYZ(1, x, Y, z);
      pos.needsUpdate = true;
      ruler.geometry.computeBoundingSphere();
    }
    const head = headRef.current;
    if (head) {
      head.position.set(x, Y, z);
      head.visible = Math.hypot(x, z) > 1e-4;
    }
    // Project the ruler midpoint for the DOM label.
    const el = rulerOverlay.el;
    if (el) {
      tmp.set(x / 2, 0.06, z / 2).project(camera);
      el.style.setProperty('--rx', (((tmp.x + 1) / 2) * size.width).toFixed(1));
      el.style.setProperty('--ry', (((1 - tmp.y) / 2) * size.height).toFixed(1));
      el.style.visibility = tmp.z > -1 && tmp.z < 1 ? 'visible' : 'hidden';
    }
  });

  return (
    <group name="root-motion-guides">
      {/* origin ghost: footprint ring + facing arrow (+Z) */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, Y, 0]} raycast={noRaycast} renderOrder={2}>
        <ringGeometry args={[0.3, 0.36, 48]} />
        <meshBasicMaterial color={ROOT_MOTION_COLOR} transparent opacity={0.35} depthWrite={false} toneMapped={false} side={DoubleSide} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, Y, 0]} raycast={noRaycast} renderOrder={2}>
        <circleGeometry args={[0.3, 48]} />
        <meshBasicMaterial color={ROOT_MOTION_COLOR} transparent opacity={0.07} depthWrite={false} toneMapped={false} side={DoubleSide} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, Y + 0.001, 0.47]} raycast={noRaycast} renderOrder={2}>
        <circleGeometry args={[0.09, 3, -Math.PI / 2]} />
        <meshBasicMaterial color={ROOT_MOTION_COLOR} transparent opacity={0.55} depthWrite={false} toneMapped={false} side={DoubleSide} />
      </mesh>
      <primitive object={path} />
      <primitive object={ruler} />
      {/* current root position marker */}
      <mesh ref={headRef} rotation={[-Math.PI / 2, 0, 0]} raycast={noRaycast} renderOrder={3} visible={false}>
        <ringGeometry args={[0.05, 0.08, 24]} />
        <meshBasicMaterial color={ROOT_MOTION_COLOR} transparent opacity={0.9} depthWrite={false} toneMapped={false} side={DoubleSide} />
      </mesh>
    </group>
  );
}
