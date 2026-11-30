import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Billboard } from '@react-three/drei';
import { AdditiveBlending, Color, type Group, type Mesh, MeshBasicMaterial, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import { DUMMY } from '../../../lib/constants';
import { selectActiveMove, useCombatStore } from '../../../store/useCombatStore';
import { IMPACT_FRAMES, type HitEvent, getDummyReaction } from '../hits';
import { useHitEvents } from '../useViewportData';

const WHITE = new Color('#ffffff');
const RED = new Color('#ff2a1a');
const SPARK_COUNT = 10;

/**
 * Training dummy (post + body capsule) at DUMMY.position with deterministic hit feedback:
 * hitstop flash, knockback recoil and an impact spark/ring, all derived from currentFrame.
 */
export function TrainingDummy() {
  const events = useHitEvents();
  const eventsRef = useRef(events);
  eventsRef.current = events;
  const recoilRef = useRef<Group>(null);
  const impactRef = useRef<Group>(null);
  const ringRef = useRef<Mesh>(null);
  const sparksRef = useRef<Group>(null);
  const last = useRef<{ frame: number; events: HitEvent[] | null; move: unknown }>({ frame: -1, events: null, move: null });

  const mats = useMemo(
    () => ({
      body: new MeshStandardMaterial({ color: '#8a6b47', roughness: 0.85, emissive: new Color('#000000') }),
      band: new MeshStandardMaterial({ color: '#3b2c1e', roughness: 0.9 }),
      base: new MeshStandardMaterial({ color: '#2a2f38', roughness: 0.7, metalness: 0.3 }),
      target: new MeshBasicMaterial({ color: '#ef4444', transparent: true, opacity: 0.85, toneMapped: false }),
      ring: new MeshBasicMaterial({ color: '#ffd29a', transparent: true, blending: AdditiveBlending, depthWrite: false, toneMapped: false }),
      spark: new MeshBasicMaterial({ color: '#ffb366', transparent: true, blending: AdditiveBlending, depthWrite: false, toneMapped: false }),
    }),
    [],
  );
  useEffect(() => () => Object.values(mats).forEach((m) => m.dispose()), [mats]);

  const tmp = useMemo(() => ({ q: new Quaternion(), axis: new Vector3() }), []);
  const sparkDirs = useMemo(
    () => Array.from({ length: SPARK_COUNT }, (_, i) => (i / SPARK_COUNT) * Math.PI * 2 + (i % 2 ? 0.2 : 0)),
    [],
  );

  useFrame(() => {
    const s = useCombatStore.getState();
    const move = selectActiveMove(s);
    const frame = s.currentFrame;
    const evs = eventsRef.current;
    const l = last.current;
    if (l.frame === frame && l.events === evs && l.move === move) return;
    last.current = { frame, events: evs, move };

    const recoil = recoilRef.current;
    if (!move || !recoil) return;
    const r = getDummyReaction(move, evs, frame);
    recoil.position.set(r.offset[0], r.offset[1], r.offset[2]);
    tmp.axis.set(r.tiltAxis[0], r.tiltAxis[1], r.tiltAxis[2]);
    recoil.quaternion.copy(tmp.q.setFromAxisAngle(tmp.axis, r.tiltAngle));

    if (r.flash > 0) {
      mats.body.emissive.copy(WHITE).lerp(RED, r.flashHue);
      mats.body.emissiveIntensity = 1.6 * r.flash;
    } else {
      mats.body.emissiveIntensity = 0;
    }

    const impact = impactRef.current;
    if (impact) {
      if (r.impact) {
        const t = r.impact.age / IMPACT_FRAMES;
        const p = r.impact.event.point;
        impact.visible = true;
        impact.position.set(p[0], p[1], p[2]);
        ringRef.current?.scale.setScalar(0.6 + t * 3.2);
        mats.ring.opacity = Math.max(0, 1 - t) * 0.9;
        mats.spark.opacity = Math.max(0, 1 - t * 1.3);
        const sp = sparksRef.current;
        if (sp) {
          sp.children.forEach((c, i) => {
            const a = sparkDirs[i];
            const d = 0.08 + t * (0.45 + (i % 3) * 0.12);
            c.position.set(Math.cos(a) * d, Math.sin(a) * d, 0);
            c.rotation.set(0, 0, a);
            c.scale.set(1 + (1 - t) * 1.5, 1, 1);
          });
        }
      } else {
        impact.visible = false;
      }
    }
  });

  const r = DUMMY.radius;
  const h = Math.max(DUMMY.height, 2 * r);
  return (
    <group name="training-dummy">
      <group position={DUMMY.position}>
        <mesh material={mats.base} position={[0, 0.03, 0]} receiveShadow castShadow>
          <cylinderGeometry args={[r * 1.25, r * 1.4, 0.06, 32]} />
        </mesh>
        <group ref={recoilRef}>
          {/* post */}
          <mesh material={mats.band} position={[0, 0.25, 0]} castShadow>
            <cylinderGeometry args={[0.06, 0.07, 0.5, 12]} />
          </mesh>
          {/* body capsule = collision volume */}
          <mesh material={mats.body} position={[0, h / 2, 0]} castShadow receiveShadow>
            <capsuleGeometry args={[r, h - 2 * r, 8, 24]} />
          </mesh>
          {[0.55, 1.05, 1.42].map((y) => (
            <mesh key={y} material={mats.band} position={[0, y, 0]} rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[r + 0.005, 0.018, 8, 32]} />
            </mesh>
          ))}
          {/* target mark facing the character (-Z) */}
          <mesh material={mats.target} position={[0, 1.22, -r - 0.004]} rotation={[0, Math.PI, 0]}>
            <ringGeometry args={[0.07, 0.11, 32]} />
          </mesh>
          <mesh material={mats.target} position={[0, 1.22, -r - 0.004]} rotation={[0, Math.PI, 0]}>
            <circleGeometry args={[0.03, 16]} />
          </mesh>
        </group>
      </group>
      <group ref={impactRef} visible={false}>
        <Billboard>
          <mesh ref={ringRef} material={mats.ring} renderOrder={12}>
            <ringGeometry args={[0.07, 0.1, 40]} />
          </mesh>
          <group ref={sparksRef}>
            {sparkDirs.map((a) => (
              <mesh key={a} material={mats.spark} renderOrder={12}>
                <planeGeometry args={[0.09, 0.012]} />
              </mesh>
            ))}
          </group>
        </Billboard>
      </group>
    </group>
  );
}
