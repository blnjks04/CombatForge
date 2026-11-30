import { type ReactNode, useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import {
  AdditiveBlending,
  BoxGeometry,
  CapsuleGeometry,
  Color,
  CylinderGeometry,
  type Group,
  MeshStandardMaterial,
  ShaderMaterial,
  SphereGeometry,
} from 'three';
import type { MoveData } from '../../../types/combat';
import { hasWindowAtFrame } from '../../../lib/combatMath';
import { WINDOW_TYPE_META } from '../../../lib/constants';
import { selectActiveMove, useCombatStore } from '../../../store/useCombatStore';
import { IDLE_POSE, JOINT_NAMES, type JointName, computePose } from '../pose';
import { BONES, GRIP_OFFSET, ROLL_PIVOT_HEIGHT } from '../skeleton';
import { useMoveWeapon } from '../useViewportData';
import { Weapon } from './Weapon';

// Shared, allocated once.
const GEO = {
  pelvis: new CapsuleGeometry(0.105, 0.12, 4, 12),
  abdomen: new CapsuleGeometry(0.105, 0.1, 4, 12),
  chest: new CapsuleGeometry(0.15, 0.16, 6, 16),
  neck: new CylinderGeometry(0.045, 0.052, 0.1, 10),
  head: new SphereGeometry(0.11, 20, 16),
  visor: new BoxGeometry(0.15, 0.035, 0.05),
  shoulder: new SphereGeometry(0.068, 14, 10),
  upperArm: new CapsuleGeometry(0.052, 0.18, 4, 10),
  joint: new SphereGeometry(0.047, 12, 8),
  foreArm: new CapsuleGeometry(0.044, 0.16, 4, 10),
  hand: new BoxGeometry(0.075, 0.095, 0.09),
  thigh: new CapsuleGeometry(0.075, 0.29, 4, 12),
  knee: new SphereGeometry(0.062, 12, 8),
  shin: new CapsuleGeometry(0.06, 0.3, 4, 10),
  foot: new BoxGeometry(0.1, 0.065, 0.25),
  aura: new CapsuleGeometry(0.42, 0.95, 8, 24),
};

const BASE_COLOR = new Color('#8b93a1');
const IFRAME_COLOR = new Color('#dff4ff');
const HYPER_COLOR = new Color(WINDOW_TYPE_META.hyper_armor.color);

function createAuraMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { uColor: { value: HYPER_COLOR.clone() }, uOpacity: { value: 0.5 } },
    vertexShader: /* glsl */ `
      varying vec3 vN; varying vec3 vV;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; uniform float uOpacity;
      varying vec3 vN; varying vec3 vV;
      void main() {
        float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.2);
        gl_FragColor = vec4(uColor, (0.06 + f) * uOpacity);
      }`,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  });
}

type JointRefs = Partial<Record<JointName | 'root' | 'roll', Group | null>>;

function Arm({ side, refs, material, children }: { side: 'R' | 'L'; refs: JointRefs; material: MeshStandardMaterial; children?: ReactNode }) {
  const s = side;
  return (
    <group ref={(g) => void (refs[`shoulder${s}`] = g)} position={s === 'R' ? BONES.shoulderR : BONES.shoulderL}>
      <mesh geometry={GEO.shoulder} material={material} castShadow />
      <mesh geometry={GEO.upperArm} material={material} position={[0, -BONES.upperArm / 2, 0]} castShadow />
      <group ref={(g) => void (refs[`elbow${s}`] = g)} position={[0, -BONES.upperArm, 0]}>
        <mesh geometry={GEO.joint} material={material} castShadow />
        <mesh geometry={GEO.foreArm} material={material} position={[0, -BONES.foreArm / 2, 0]} castShadow />
        <group ref={(g) => void (refs[`wrist${s}`] = g)} position={[0, -BONES.foreArm, 0]}>
          <mesh geometry={GEO.hand} material={material} position={[0, -0.05, 0]} castShadow />
          <group position={GRIP_OFFSET}>{children}</group>
        </group>
      </group>
    </group>
  );
}

function Leg({ side, refs, material }: { side: 'R' | 'L'; refs: JointRefs; material: MeshStandardMaterial }) {
  const s = side;
  return (
    <group ref={(g) => void (refs[`hip${s}`] = g)} position={s === 'R' ? BONES.hipR : BONES.hipL}>
      <mesh geometry={GEO.thigh} material={material} position={[0, -BONES.thigh / 2, 0]} castShadow />
      <group ref={(g) => void (refs[`knee${s}`] = g)} position={[0, -BONES.thigh, 0]}>
        <mesh geometry={GEO.knee} material={material} castShadow />
        <mesh geometry={GEO.shin} material={material} position={[0, -BONES.shin / 2, 0]} castShadow />
        <group ref={(g) => void (refs[`ankle${s}`] = g)} position={[0, -BONES.shin, 0]}>
          <mesh geometry={GEO.foot} material={material} position={[0, -0.028, 0.055]} castShadow />
        </group>
      </group>
    </group>
  );
}

/**
 * Procedural articulated mannequin. Pose = computePose(move, currentFrame), read transiently
 * inside useFrame so playback does not re-render React.
 */
export function Mannequin() {
  const weapon = useMoveWeapon();
  const refs = useRef<JointRefs>({}).current;
  const auraRef = useRef<Group>(null);
  const last = useRef<{ move: MoveData | undefined | null; frame: number }>({ move: null, frame: -1 });

  const body = useMemo(() => new MeshStandardMaterial({ color: BASE_COLOR.clone(), roughness: 0.62, metalness: 0.06 }), []);
  const visor = useMemo(
    () => new MeshStandardMaterial({ color: '#10151d', emissive: new Color('#38bdf8'), emissiveIntensity: 0.6, roughness: 0.3 }),
    [],
  );
  const aura = useMemo(createAuraMaterial, []);
  useEffect(
    () => () => {
      body.dispose();
      visor.dispose();
      aura.dispose();
    },
    [body, visor, aura],
  );

  useFrame((state) => {
    const s = useCombatStore.getState();
    const move = selectActiveMove(s);
    const frame = s.currentFrame;
    const hyper = !!move && hasWindowAtFrame(move, 'hyper_armor', frame);
    if (auraRef.current) {
      auraRef.current.visible = hyper;
      if (hyper) aura.uniforms.uOpacity.value = 0.45 + 0.2 * Math.sin(state.clock.elapsedTime * 7);
    }
    if (move === last.current.move && frame === last.current.frame) return;
    last.current = { move, frame };

    const pose = move ? computePose(move, frame) : IDLE_POSE;
    const root = refs.root;
    if (root) {
      root.position.set(pose.rootOffset[0], pose.rootOffset[1], pose.rootOffset[2]);
      root.rotation.set(0, pose.rootYaw, 0);
    }
    refs.roll?.rotation.set(pose.rootPitch, 0, 0);
    for (const name of JOINT_NAMES) {
      const g = refs[name];
      const r = pose.joints[name];
      if (g) g.rotation.set(r[0], r[1], r[2]);
    }

    const iframe = !!move && hasWindowAtFrame(move, 'iframe', frame);
    if (iframe) {
      body.color.copy(BASE_COLOR).lerp(IFRAME_COLOR, 0.45);
      body.emissive.set('#9bd7ff');
      body.emissiveIntensity = 0.28;
    } else {
      body.color.copy(BASE_COLOR);
      body.emissive.set('#000000');
      body.emissiveIntensity = 0;
    }
  });

  return (
    <group ref={(g) => void (refs.root = g)} name="mannequin">
      <group position={[0, ROLL_PIVOT_HEIGHT, 0]}>
        <group ref={(g) => void (refs.roll = g)}>
          <group position={[0, -ROLL_PIVOT_HEIGHT, 0]}>
            <group ref={(g) => void (refs.pelvis = g)} position={BONES.pelvis}>
              <mesh geometry={GEO.pelvis} material={body} rotation={[0, 0, Math.PI / 2]} castShadow />
              <group ref={(g) => void (refs.spine = g)} position={BONES.spine}>
                <mesh geometry={GEO.abdomen} material={body} position={[0, 0.1, 0]} castShadow />
                <mesh geometry={GEO.chest} material={body} position={[0, 0.32, 0]} scale={[1.2, 1, 0.75]} castShadow />
                <group ref={(g) => void (refs.neck = g)} position={BONES.neck}>
                  <mesh geometry={GEO.neck} material={body} position={[0, 0.04, 0]} castShadow />
                  <mesh geometry={GEO.head} material={body} position={[0, 0.16, 0.005]} scale={[0.92, 1.06, 1]} castShadow />
                  <mesh geometry={GEO.visor} material={visor} position={[0, 0.18, 0.085]} />
                </group>
                <Arm side="R" refs={refs} material={body}>
                  {weapon && <Weapon weapon={weapon} />}
                </Arm>
                <Arm side="L" refs={refs} material={body}>
                  {weapon?.dualWield && <Weapon weapon={weapon} />}
                </Arm>
              </group>
              <Leg side="R" refs={refs} material={body} />
              <Leg side="L" refs={refs} material={body} />
              <group ref={auraRef} position={[0, 0.3, 0]} visible={false}>
                <mesh geometry={GEO.aura} material={aura} renderOrder={5} />
              </group>
            </group>
          </group>
        </group>
      </group>
    </group>
  );
}
