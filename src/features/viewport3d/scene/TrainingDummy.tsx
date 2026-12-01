import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Billboard } from '@react-three/drei';
import { AdditiveBlending, Color, type Group, type Mesh, MeshBasicMaterial, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import type { Vec3 } from '../../../types/combat';
import { DUMMY } from '../../../lib/constants';
import { useLabStore } from '../../../store/useLabStore';
import { type DisplayFeel, getDisplayFeel } from '../displayFeel';
import { IMPACT_FRAMES, type HitEvent, getDummyReaction, landedHits } from '../hits';
import { getRootSampler } from '../rootMotionFrame';
import { dummyModelRotationY, dummyPlacementFromLab } from '../studioEnv';
import { useHitEvents } from '../useViewportData';
import { useViewportUi } from '../viewStore';

const WHITE = new Color('#ffffff');
const RED = new Color('#ff2a1a');
const GUARD = new Color('#60a5fa');
const SPARK_COUNT = 10;
const DEG = Math.PI / 180;

/** Pose of the dummy for an authored reaction: world-space offset, tilt (away from the attacker), flash. */
export interface VictimTransform {
  offset: Vec3;
  /** Horizontal unit direction the dummy leans / is pushed toward (away from the attacker). */
  dir: [number, number];
  tiltAngle: number;
  flash: number;
  flashColor: string;
  /** 0..1 guard shield push-back (blockstun). */
  guardPush: number;
}

const easeOut = (t: number) => 1 - (1 - t) * (1 - t);

/**
 * Pure: how the dummy is drawn for a feel tick with an AUTHORED reaction (lib/feelTimeline
 * victim state). `trackingYawDeg` rotates the knockback (computed along the authored facing) by
 * the attacker's tracking turn at the contact; `away` is the fallback lean direction.
 */
export function victimTransform(victim: DisplayFeel['tick']['victim'], away: [number, number], trackingYawDeg = 0): VictimTransform {
  let [x, y, z] = victim.offset;
  if (trackingYawDeg) {
    const c = Math.cos(trackingYawDeg * DEG);
    const s = Math.sin(trackingYawDeg * DEG);
    [x, z] = [x * c - z * s, x * s + z * c];
  }
  const h = Math.hypot(x, z);
  const dir: [number, number] = h > 1e-4 ? [x / h, z / h] : away;
  const p = Math.min(1, Math.max(0, victim.phaseProgress));
  let tilt = 0;
  let guardPush = 0;
  switch (victim.phase) {
    case 'hitstop':
      tilt = 0.08;
      break;
    case 'hitstun':
      if (victim.reaction === 'stagger') tilt = 0.5 * (1 - p) ** 1.5 + 0.07 * Math.sin(p * Math.PI * 6) * (1 - p);
      else if (victim.reaction === 'none') tilt = 0.12 * (1 - p);
      else tilt = 0.3 * (1 - p) ** 2;
      break;
    case 'blockstun':
      tilt = 0.1 * (1 - p);
      guardPush = 1 - p;
      break;
    case 'launch':
      tilt = 0.9 * Math.sin(Math.PI * p);
      break;
    case 'knockdown':
      tilt = p < 0.2 ? 1.45 * easeOut(p / 0.2) : p < 0.8 ? 1.45 : 1.45 * (1 - (p - 0.8) / 0.2);
      break;
    default:
      tilt = 0;
  }
  // Hitstop flash (white, blue on guard) fading over the stop, combined with hit_flash cues.
  let flash = 0;
  let flashColor = '#ffffff';
  if (victim.phase === 'hitstop') {
    flash = 1 - 0.6 * p;
  }
  if (victim.flash > flash) {
    flash = victim.flash;
    flashColor = victim.flashColor;
  }
  return { offset: [x + victim.shake[0], y + victim.shake[1], z + victim.shake[2]], dir, tiltAngle: tilt, flash, flashColor, guardPush };
}

/**
 * Training dummy (post + body capsule) with deterministic hit feedback.
 * - Placement from the Lab store (distance / lateral offset), facing the attacker's start.
 * - Moves without an authored reaction: today's recoil (hitstop flash, knockback recoil, sparks)
 *   from `getDummyReaction` at the displayed frame, plus the hit shake of authored hitstop.
 * - Authored reaction: the victim state of the current feel tick (hitstop hold + shake, hitstun /
 *   stagger / launch / knockdown pose, knockback offset, blockstun + guard shield, flash + color).
 */
export function TrainingDummy() {
  const events = useHitEvents();
  const eventsRef = useRef(events);
  eventsRef.current = events;
  const placeRef = useRef<Group>(null);
  const recoilRef = useRef<Group>(null);
  const modelRef = useRef<Group>(null);
  const shieldRef = useRef<Group>(null);
  const impactRef = useRef<Group>(null);
  const ringRef = useRef<Mesh>(null);
  const sparksRef = useRef<Group>(null);
  const last = useRef<{ d: DisplayFeel | null; events: HitEvent[] | null; lab: unknown; rm: boolean }>({ d: null, events: null, lab: null, rm: true });

  const mats = useMemo(
    () => ({
      body: new MeshStandardMaterial({ color: '#8a6b47', roughness: 0.85, emissive: new Color('#000000') }),
      band: new MeshStandardMaterial({ color: '#3b2c1e', roughness: 0.9 }),
      base: new MeshStandardMaterial({ color: '#2a2f38', roughness: 0.7, metalness: 0.3 }),
      shield: new MeshStandardMaterial({ color: '#475569', roughness: 0.5, metalness: 0.4, emissive: new Color('#000000') }),
      target: new MeshBasicMaterial({ color: '#ef4444', transparent: true, opacity: 0.85, toneMapped: false }),
      ring: new MeshBasicMaterial({ color: '#ffd29a', transparent: true, blending: AdditiveBlending, depthWrite: false, toneMapped: false }),
      spark: new MeshBasicMaterial({ color: '#ffb366', transparent: true, blending: AdditiveBlending, depthWrite: false, toneMapped: false }),
    }),
    [],
  );
  useEffect(() => () => Object.values(mats).forEach((m) => m.dispose()), [mats]);

  const tmp = useMemo(() => ({ q: new Quaternion(), axis: new Vector3(), c: new Color() }), []);
  const sparkDirs = useMemo(
    () => Array.from({ length: SPARK_COUNT }, (_, i) => (i / SPARK_COUNT) * Math.PI * 2 + (i % 2 ? 0.2 : 0)),
    [],
  );

  useFrame(() => {
    const d = getDisplayFeel();
    const lab = useLabStore.getState();
    const rmOn = useViewportUi.getState().showRootMotion;
    const evs = eventsRef.current;
    const l = last.current;
    if (l.d === d && l.events === evs && l.lab === lab && l.rm === rmOn) return;
    last.current = { d, events: evs, lab, rm: rmOn };

    const move = d.move;
    const recoil = recoilRef.current;
    const place = placeRef.current;
    if (!recoil || !place) return;

    // Lab placement (world translation) + model yaw (the model is authored facing −Z).
    const placement = dummyPlacementFromLab(lab.dummy);
    place.position.set(placement.position[0], placement.position[1], placement.position[2]);
    if (modelRef.current) modelRef.current.rotation.y = dummyModelRotationY(placement);
    const guarding = lab.dummy.behavior === 'guard';
    if (shieldRef.current) shieldRef.current.visible = guarding;

    if (!move) return;
    const r = getDummyReaction(move, evs, d.frameInt);
    const v = d.tick.victim;
    const authored = !!d.timeline?.reaction;
    const ph = Math.hypot(placement.position[0], placement.position[2]);
    const away: [number, number] = ph > 1e-6 ? [placement.position[0] / ph, placement.position[2] / ph] : [0, 1];

    let flash: number;
    let flashColor: Color;
    let guardPush = 0;
    if (!authored) {
      // Pre-v3 recoil (exact), plus the authored hit shake (0 without move.hitstop).
      recoil.position.set(r.offset[0] + v.shake[0], r.offset[1] + v.shake[1], r.offset[2] + v.shake[2]);
      tmp.axis.set(r.tiltAxis[0], r.tiltAxis[1], r.tiltAxis[2]);
      recoil.quaternion.copy(tmp.q.setFromAxisAngle(tmp.axis, r.tiltAngle));
      const landed = landedHits(evs, d.frameInt);
      const latest = landed.length ? landed[landed.length - 1] : undefined;
      flash = r.flash;
      flashColor = tmp.c.copy(WHITE).lerp(latest?.blocked ? GUARD : RED, r.flashHue);
      if (v.flash > flash) {
        flash = v.flash;
        flashColor = tmp.c.set(v.flashColor);
      }
      if (latest?.blocked && r.inHitstop) guardPush = 1;
    } else {
      let tracking = 0;
      const ci = v.contactIndex;
      if (move.targeting && rmOn && ci !== null && d.timeline) {
        const c = d.timeline.contacts[ci];
        const path = getRootSampler(move, placement.position).path();
        if (c && path[c.frame]) tracking = path[c.frame].trackingYawDeg;
      }
      const t = victimTransform(v, away, tracking);
      recoil.position.set(t.offset[0], t.offset[1], t.offset[2]);
      tmp.axis.set(t.dir[1], 0, -t.dir[0]);
      recoil.quaternion.copy(tmp.q.setFromAxisAngle(tmp.axis, t.tiltAngle));
      flash = t.flash;
      flashColor = tmp.c.set(v.phase === 'blockstun' || (v.phase === 'hitstop' && guarding) ? '#60a5fa' : t.flashColor);
      if (v.flash >= t.flash && v.flash > 0) flashColor = tmp.c.set(v.flashColor);
      guardPush = t.guardPush;
    }
    if (flash > 0) {
      mats.body.emissive.copy(flashColor);
      mats.body.emissiveIntensity = 1.6 * flash;
    } else {
      mats.body.emissiveIntensity = 0;
    }
    if (shieldRef.current && guarding) {
      shieldRef.current.position.z = -DUMMY.radius - 0.1 + 0.08 * guardPush;
      mats.shield.emissive.copy(GUARD);
      mats.shield.emissiveIntensity = 1.2 * guardPush;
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
            const dd = 0.08 + t * (0.45 + (i % 3) * 0.12);
            c.position.set(Math.cos(a) * dd, Math.sin(a) * dd, 0);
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
      <group ref={placeRef} position={DUMMY.position}>
        <mesh material={mats.base} position={[0, 0.03, 0]} receiveShadow castShadow>
          <cylinderGeometry args={[r * 1.25, r * 1.4, 0.06, 32]} />
        </mesh>
        <group ref={recoilRef}>
          <group ref={modelRef}>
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
            {/* Lab "guard" behaviour: raised shield in front of the chest (pushed back on blockstun). */}
            <group ref={shieldRef} name="dummy-guard" position={[0, 1.12, -r - 0.1]} visible={false}>
              <mesh material={mats.shield} castShadow>
                <boxGeometry args={[0.46, 0.62, 0.05]} />
              </mesh>
              <mesh material={mats.band} position={[0, 0, -0.03]}>
                <boxGeometry args={[0.05, 0.5, 0.012]} />
              </mesh>
            </group>
          </group>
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
