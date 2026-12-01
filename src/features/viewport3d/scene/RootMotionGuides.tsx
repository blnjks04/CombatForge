import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  Line,
  LineBasicMaterial,
  LineDashedMaterial,
  LineSegments,
  type Mesh,
  Vector3,
} from 'three';
import type { MoveData, Vec3 } from '../../../types/combat';
import { ROOT_MOTION_COLOR } from '../../../lib/constants';
import { useActiveMove } from '../../../store/useCombatStore';
import { useLabStore } from '../../../store/useLabStore';
import { evaluateRootMotion } from '../../feel/rootMotion';
import { getDisplayFeel } from '../displayFeel';
import { rulerOverlay } from '../RootMotionRuler';
import { getRootSampler, hasRootTransform } from '../rootMotionFrame';
import { dummyPositionFromLab } from '../studioEnv';
import { useViewportUi } from '../viewStore';

const Y = 0.012;
const PATH_SAMPLES_PER_FRAME = 1;
const MAX_PATH_POINTS = 601;
/** Tracked heading rays (turn toward target) and the authored-vs-warped path. */
export const TRACKING_COLOR = '#38bdf8';
const AUTHORED_COLOR = '#94a3b8';
const HEADING_RAY = 0.42;
const noRaycast = () => null;
const tmp = new Vector3();

/** Ground path of the move's AUTHORED root motion (frame 0 .. last), world space. */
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

/** Ground path of the TARGETED root motion (tracking + warp), one point per frame. */
function buildTargetedPath(move: MoveData, target: Vec3): Float32Array {
  const path = getRootSampler(move, target).path();
  const out = new Float32Array(Math.max(2, path.length) * 3);
  path.forEach((s, i) => out.set([s.offset[0], Y, s.offset[2]], i * 3));
  if (path.length === 1) out.set([path[0].offset[0], Y, path[0].offset[2]], 3);
  return out;
}

/** Heading rays every 2 frames from frame 0 to trackUntilFrame (the tracked facing). */
function buildHeadingRays(move: MoveData, target: Vec3): Float32Array {
  const path = getRootSampler(move, target).path();
  const until = Math.min(path.length - 1, Math.max(0, Math.round(move.targeting?.trackUntilFrame ?? 0)));
  const frames: number[] = [];
  for (let f = 0; f <= until; f += 2) frames.push(f);
  if (frames[frames.length - 1] !== until) frames.push(until);
  const out = new Float32Array(frames.length * 6);
  frames.forEach((f, i) => {
    const s = path[f];
    const yaw = (s.yawDeg * Math.PI) / 180;
    const [x, , z] = s.offset;
    out.set([x, Y + 0.002, z, x - Math.sin(yaw) * HEADING_RAY, Y + 0.002, z + Math.cos(yaw) * HEADING_RAY], i * 6);
  });
  return out;
}

function makeLine(points: Float32Array, color: string, dashed: boolean, opacity: number): Line {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(points, 3));
  const mat = dashed
    ? new LineDashedMaterial({ color, dashSize: 0.06, gapSize: 0.05, transparent: true, opacity, depthWrite: false, toneMapped: false })
    : new LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false, toneMapped: false });
  const line = new Line(g, mat);
  if (dashed) line.computeLineDistances();
  line.raycast = noRaycast;
  line.renderOrder = 2;
  return line;
}

function disposeLine(l: Line | LineSegments): void {
  l.geometry.dispose();
  (l.material as LineBasicMaterial).dispose();
}

/**
 * Root motion guides (world space, outside CharacterRoot), shown while the active move moves the
 * character root (root motion, or Phase 4 targeting toward the Lab dummy) and the viewport's
 * root-motion toggle is on:
 * - origin ghost: translucent footprint ring + facing arrow at the move's start transform,
 * - dashed path of the whole move (targeted = tracking + warp applied),
 * - with targeting: the authored path (grey, dashed), tracked heading rays until trackUntilFrame
 *   and a faint line from the current root to the target,
 * - distance ruler from the origin to the current root position (+ projected DOM label, see
 *   RootMotionRuler.tsx: drei <Html> is avoided on purpose).
 */
export function RootMotionGuides() {
  const move = useActiveMove();
  const enabled = useViewportUi((s) => s.showRootMotion);
  const dummy = useLabStore((s) => s.dummy);
  const target = useMemo(() => dummyPositionFromLab(dummy), [dummy]);
  const t = move?.targeting ? target : null;
  if (!move || !enabled || !hasRootTransform(move, t)) return null;
  return <Guides move={move} target={t} />;
}

function Guides({ move, target }: { move: MoveData; target: Vec3 | null }) {
  const path = useMemo(
    () => (target ? makeLine(buildTargetedPath(move, target), ROOT_MOTION_COLOR, true, 0.7) : makeLine(buildPath(move), ROOT_MOTION_COLOR, true, 0.55)),
    [move, target],
  );
  const authored = useMemo(() => (target ? makeLine(buildPath(move), AUTHORED_COLOR, true, 0.35) : null), [move, target]);
  const rays = useMemo(() => {
    if (!target || !move.targeting || !(move.targeting.turnRateDegPerSec > 0)) return null;
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(buildHeadingRays(move, target), 3));
    const l = new LineSegments(g, new LineBasicMaterial({ color: TRACKING_COLOR, transparent: true, opacity: 0.75, depthWrite: false, toneMapped: false }));
    l.raycast = noRaycast;
    l.renderOrder = 3;
    l.name = 'tracking-heading-rays';
    return l;
  }, [move, target]);
  const aim = useMemo(() => {
    if (!target) return null;
    const l = makeLine(new Float32Array([0, Y, 0, target[0], Y, target[2]]), TRACKING_COLOR, true, 0.3);
    l.frustumCulled = false;
    return l;
  }, [target]);
  const ruler = useMemo(() => {
    const l = makeLine(new Float32Array([0, Y, 0, 0, Y, 0]), ROOT_MOTION_COLOR, false, 0.95);
    l.renderOrder = 3;
    l.frustumCulled = false;
    return l;
  }, []);
  useEffect(() => () => disposeLine(path), [path]);
  useEffect(() => () => void (authored && disposeLine(authored)), [authored]);
  useEffect(() => () => void (rays && disposeLine(rays)), [rays]);
  useEffect(() => () => void (aim && disposeLine(aim)), [aim]);
  useEffect(() => () => disposeLine(ruler), [ruler]);
  const headRef = useRef<Mesh>(null);

  useFrame(({ camera, size }) => {
    const d = getDisplayFeel();
    const m = d.move;
    if (!m) return;
    const rm = getRootSampler(m, m.targeting ? target : null).at(d.frame);
    const [x, , z] = rm.offset;
    const pos = ruler.geometry.getAttribute('position') as BufferAttribute;
    if (pos.getX(1) !== x || pos.getZ(1) !== z) {
      pos.setXYZ(1, x, Y, z);
      pos.needsUpdate = true;
      ruler.geometry.computeBoundingSphere();
    }
    if (aim && target) {
      const ap = aim.geometry.getAttribute('position') as BufferAttribute;
      if (ap.getX(0) !== x || ap.getZ(0) !== z) {
        ap.setXYZ(0, x, Y, z);
        ap.needsUpdate = true;
        aim.computeLineDistances();
      }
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
      {authored && <primitive object={authored} />}
      <primitive object={path} />
      {rays && <primitive object={rays} />}
      {aim && <primitive object={aim} />}
      <primitive object={ruler} />
      {/* current root position marker */}
      <mesh ref={headRef} rotation={[-Math.PI / 2, 0, 0]} raycast={noRaycast} renderOrder={3} visible={false}>
        <ringGeometry args={[0.05, 0.08, 24]} />
        <meshBasicMaterial color={ROOT_MOTION_COLOR} transparent opacity={0.9} depthWrite={false} toneMapped={false} side={DoubleSide} />
      </mesh>
    </group>
  );
}
