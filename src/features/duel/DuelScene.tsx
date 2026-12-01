/**
 * Duel Arena 3D view (R3F). Everything is read from the duel engine inside `useFrame`, so the
 * fight never re-renders React. Fighters reuse the Studio mannequin + pose system:
 * - player: the engine's current MoveData + frame, positioned / rotated by the engine;
 * - enemy: a MoveData synthesised from the running pattern (`buildPatternMove`).
 * - 1 : N: MAX_DUEL_ENEMIES enemy slots are mounted; slot i follows `state.enemies[i]` and hides when
 *   the fight has fewer enemies. A cyan ring marks the lock-on target (only with several enemies);
 *   the camera frames the player + target and pulls back for the group's spread.
 *
 * Camera: `DuelCameraRig` computes a third-person follow camera, then adds `duelCameraOffset`
 * (position + look-at offsets, meters). Phase 3-2 camera shake: write the shake sample into
 * `duelCameraOffset` every frame (e.g. from `evaluateCameraShake`, driven by `subscribeDuelEvents`);
 * nothing else needs to change here.
 */
import { Component, type ErrorInfo, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Grid } from '@react-three/drei';
import { AdditiveBlending, Color, DoubleSide, type Group, type Mesh, MeshBasicMaterial, PCFShadowMap, type PerspectiveCamera, Vector3 } from 'three';
import type { EnemyTier, WeaponArchetype } from '../../types/combat';
import { duelCameraOffset } from './duelCamera';
import { duelCueFx, enemyHitFlash, fxLevel, isHitFlashTarget } from './duelCueFx';
import { DuelShakeDriver } from './duelFeel';
import { Mannequin, type MannequinSource } from '../viewport3d/scene/Mannequin';
import { ARENA_RADIUS, type DuelEngine, MAX_DUEL_ENEMIES, getEnemyAttack, getPlayerMove, getTargetEnemy } from './duelEngine';
import { getDuelEngine, getDuelFx, getEnemyPoseSource, useDuelStore } from './duelRuntime';
import { isInParryWindow } from './patternMath';

const BG = '#0a0e15';
const PLAYER_COLOR = '#a59c8e';


type WeaponLook = Pick<WeaponArchetype, 'category' | 'bladeLength' | 'color' | 'dualWield'>;

export interface DuelSceneProps {
  weapon: WeaponLook | null;
  enemyColor: string;
  enemyTier: EnemyTier;
}

// ----------------------------------------------------------------------------- fighters

function PlayerFighter({ weapon }: { weapon: WeaponLook | null }) {
  const root = useRef<Group>(null);
  const tilt = useRef<Group>(null);
  const source = useCallback((): MannequinSource => {
    const d = getDuelEngine();
    const pm = d ? getPlayerMove(d) : null;
    return pm ? { move: pm.move, frame: pm.frame } : { move: null, frame: 0 };
  }, []);
  useFrame(() => {
    const d = getDuelEngine();
    if (!d || !root.current || !tilt.current) return;
    const p = d.state.player;
    root.current.position.set(p.x, p.y ?? 0, p.z);
    root.current.rotation.y = p.yaw;
    const a = p.action;
    // v3: guard = slight forward crouch, blockstun = pushed back.
    tilt.current.rotation.x =
      a.kind === 'hitstun'
        ? -0.38 * (1 - a.frame / a.total)
        : a.kind === 'dead'
          ? -1.35
          : a.kind === 'guard'
            ? 0.14
            : a.kind === 'blockstun'
              ? -0.18 * (1 - a.frame / Math.max(1, a.total))
              : 0;
  });
  return (
    <group ref={root}>
      <group ref={tilt}>
        <Mannequin source={source} weapon={weapon} color={PLAYER_COLOR} visorColor="#38bdf8" name="duel-player" />
      </group>
    </group>
  );
}

const SLOTS = Array.from({ length: MAX_DUEL_ENEMIES }, (_, i) => i);
const enemyAt = (d: DuelEngine | null, i: number) => d?.state.enemies[i] ?? null;

function EnemyFighter({ color, tier, index }: { color: string; tier: EnemyTier; index: number }) {
  const root = useRef<Group>(null);
  const tilt = useRef<Group>(null);
  const weapon = useMemo<WeaponLook>(
    () => ({ category: tier === 'boss' ? 'greatsword' : 'straight_sword', bladeLength: tier === 'boss' ? 1.5 : 1.0, color, dualWield: false }),
    [tier, color],
  );
  const source = useCallback((): MannequinSource => {
    const d = getDuelEngine();
    const e = enemyAt(d, index);
    return d && e ? getEnemyPoseSource(d, e) : { move: null, frame: 0 };
  }, [index]);
  // v3 hit_flash cue: also tint the hit enemy's body (the additive shell stays around it)
  const flash = useCallback(() => {
    const d = getDuelEngine();
    return d ? enemyHitFlash(d.state.enemies, index) : null;
  }, [index]);
  useFrame(() => {
    const d = getDuelEngine();
    if (!root.current || !tilt.current) return;
    const e = enemyAt(d, index);
    root.current.visible = !!e;
    if (!e) return;
    root.current.position.set(e.x, e.y ?? 0, e.z);
    root.current.rotation.y = e.yaw;
    root.current.scale.setScalar(e.scale);
    const ai = e.ai;
    let rx = 0;
    if (ai.kind === 'parried') rx = -0.28 * (1 - ai.frame / ai.total);
    else if (ai.kind === 'stagger') rx = -0.32 * Math.abs(Math.sin(ai.frame * 0.22)) * (1 - ai.frame / ai.total) - 0.12;
    else if (ai.kind === 'dead') rx = -1.35;
    else if (ai.kind === 'reaction') {
      // v3 authored reactions: flinch / stagger rock back, launch tumbles, knockdown lies then gets up.
      const stunK = Math.min(1, ai.frame / Math.max(1, ai.stun));
      if (ai.blocked) rx = 0.12;
      else if (ai.type === 'flinch') rx = -0.22 * (1 - stunK);
      else if (ai.type === 'stagger') rx = -0.32 * Math.abs(Math.sin(ai.frame * 0.22)) * (1 - stunK) - 0.12;
      else if (ai.type === 'launch' || ai.type === 'knockdown') {
        if (ai.frame <= ai.stun) rx = ai.type === 'launch' ? -0.6 - 0.75 * stunK : -1.35 * Math.min(1, ai.frame / 6);
        else rx = -1.35 * (1 - Math.min(1, (ai.frame - ai.stun) / Math.max(1, ai.getup)));
      }
    }
    tilt.current.rotation.x = rx;
  });
  return (
    <group ref={root}>
      <group ref={tilt}>
        <Mannequin source={source} weapon={weapon} color={color} visorColor="#ef4444" name={index === 0 ? 'duel-enemy' : `duel-enemy-${index + 1}`} flash={flash} />
      </group>
    </group>
  );
}

// ----------------------------------------------------------------------------- telegraph

const AMBER = new Color('#facc15');
const RED = new Color('#ef4444');
const MAGENTA = new Color('#e879f9');
const WHITE = new Color('#ffffff');

function TelegraphRing({ index }: { index: number }) {
  const ring = useRef<Mesh>(null);
  const parry = useRef<Mesh>(null);
  const group = useRef<Group>(null);
  const mats = useMemo(
    () => ({
      ring: new MeshBasicMaterial({ color: AMBER, transparent: true, opacity: 0.6, blending: AdditiveBlending, depthWrite: false, toneMapped: false, side: DoubleSide }),
      parry: new MeshBasicMaterial({ color: MAGENTA, transparent: true, opacity: 0.35, blending: AdditiveBlending, depthWrite: false, toneMapped: false, side: DoubleSide }),
    }),
    [],
  );
  useEffect(() => () => Object.values(mats).forEach((m) => m.dispose()), [mats]);
  useFrame(() => {
    const d = getDuelEngine();
    const g = group.current;
    if (!g || !ring.current || !parry.current) return;
    const e = enemyAt(d, index);
    if (!d || !e) {
      g.visible = false;
      return;
    }
    const atk = getEnemyAttack(d, e);
    g.position.set(e.x, 0.015, e.z);
    if (!atk || atk.phase === 'windup' || atk.phase === 'tail') {
      g.visible = false;
      return;
    }
    g.visible = true;
    const p = atk.pattern;
    const base = p.unguardable ? RED : AMBER;
    if (atk.phase === 'telegraph') {
      const span = Math.max(1, p.activeStart - p.telegraphStart);
      const k = Math.min(1, (atk.frame - p.telegraphStart) / span);
      ring.current.scale.setScalar(e.scale * (1.9 - 0.9 * k));
      mats.ring.color.copy(base);
      mats.ring.opacity = 0.25 + 0.55 * k;
    } else if (atk.phase === 'active') {
      ring.current.scale.setScalar(e.scale * 1.05);
      mats.ring.color.copy(base).lerp(WHITE, 0.35);
      mats.ring.opacity = 0.95;
    } else {
      ring.current.scale.setScalar(e.scale);
      mats.ring.color.copy(base);
      mats.ring.opacity = 0.15;
    }
    const inParry = !p.unguardable && isInParryWindow(p, atk.frame);
    parry.current.visible = inParry;
    parry.current.scale.setScalar(e.scale);
  });
  return (
    <group ref={group} visible={false}>
      <mesh ref={ring} rotation={[-Math.PI / 2, 0, 0]} material={mats.ring}>
        <ringGeometry args={[0.78, 0.98, 48]} />
      </mesh>
      <mesh ref={parry} rotation={[-Math.PI / 2, 0, 0]} material={mats.parry} visible={false}>
        <circleGeometry args={[0.7, 40]} />
      </mesh>
    </group>
  );
}

// ----------------------------------------------------------------------------- 1 : N target marker

const CYAN = '#22d3ee';

/** A cyan ring + chevron under the lock-on target (only when the fight has several enemies). */
function TargetMarker() {
  const group = useRef<Group>(null);
  const mat = useMemo(() => new MeshBasicMaterial({ color: CYAN, transparent: true, opacity: 0.7, blending: AdditiveBlending, depthWrite: false, toneMapped: false, side: DoubleSide }), []);
  useEffect(() => () => mat.dispose(), [mat]);
  useFrame((state) => {
    const d = getDuelEngine();
    const g = group.current;
    if (!g) return;
    const e = d && d.state.enemies.length > 1 ? getTargetEnemy(d) : null;
    g.visible = !!e && e.ai.kind !== 'dead';
    if (!e || !g.visible) return;
    g.position.set(e.x, 0.02, e.z);
    g.scale.setScalar(e.scale);
    mat.opacity = 0.5 + 0.25 * Math.sin(state.clock.elapsedTime * 6);
  });
  return (
    <group ref={group} visible={false} name="duel-target-marker">
      <mesh rotation={[-Math.PI / 2, 0, 0]} material={mat}>
        <ringGeometry args={[0.55, 0.64, 40]} />
      </mesh>
      <mesh position={[0, 2.35, 0]} rotation={[Math.PI, 0, 0]} material={mat}>
        <coneGeometry args={[0.09, 0.18, 4]} />
      </mesh>
    </group>
  );
}

// ----------------------------------------------------------------------------- hit sparks

const FX_SLOTS = 10;
const FX_LIFE = 18;
const FX_COLORS: Record<string, string> = {
  hit: '#fb923c',
  player_hurt: '#ef4444',
  perfect_parry: '#e0f2fe',
  parry: '#38bdf8',
  evade: '#f8fafc',
  enemy_stagger: '#c084fc',
  ko: '#facc15',
  death: '#ef4444',
  blocked: '#93c5fd',
  guard_break: '#f43f5e',
};

function HitSparks() {
  const slots = useRef<(Mesh | null)[]>([]);
  const mats = useMemo(
    () =>
      Array.from(
        { length: FX_SLOTS },
        () => new MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false, toneMapped: false }),
      ),
    [],
  );
  useEffect(() => () => mats.forEach((m) => m.dispose()), [mats]);
  // Sparks age in real time (scaled by the sim speed) so they also fade while paused / after the K.O.
  const born = useRef(new Map<number, number>());
  useFrame((state) => {
    const fx = getDuelFx();
    const t = state.clock.elapsedTime;
    const speed = useDuelStore.getState().speed;
    const seen = born.current;
    for (const f of fx) if (!seen.has(f.id)) seen.set(f.id, t);
    for (const id of seen.keys()) if (!fx.some((f) => f.id === id)) seen.delete(id);
    for (let i = 0; i < FX_SLOTS; i++) {
      const mesh = slots.current[i];
      if (!mesh) continue;
      const f = fx[fx.length - 1 - i];
      const age = f ? (t - (seen.get(f.id) ?? t)) * 60 * Math.max(0.5, speed) : FX_LIFE;
      if (!f || age >= FX_LIFE) {
        mesh.visible = false;
        continue;
      }
      const k = age / FX_LIFE;
      mesh.visible = true;
      mesh.position.set(f.position[0], f.position[1], f.position[2]);
      const big = f.type === 'perfect_parry' || f.type === 'ko' || f.type === 'enemy_stagger' ? 1.35 : 1;
      mesh.scale.setScalar((0.07 + 0.33 * Math.sqrt(k)) * big * (0.6 + 0.4 * Math.min(1, f.intensity)));
      mats[i].color.set(FX_COLORS[f.type] ?? '#ffffff');
      mats[i].opacity = (1 - k) * (1 - k) * 0.85;
    }
  });
  return (
    <>
      {mats.map((m, i) => (
        <mesh key={i} ref={(el) => void (slots.current[i] = el)} material={m} visible={false}>
          <icosahedronGeometry args={[1, 1]} />
        </mesh>
      ))}
    </>
  );
}

// ----------------------------------------------------------------------------- v3 victim hit flash

/** hit_flash cue: an additive shell around the victim (cues come from the player's moves); 1 : N = the enemies hit last. */
function VictimHitFlash({ index }: { index: number }) {
  const mesh = useRef<Mesh>(null);
  const mat = useMemo(() => new MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false, toneMapped: false }), []);
  useEffect(() => () => mat.dispose(), [mat]);
  useFrame(() => {
    const d = getDuelEngine();
    const m = mesh.current;
    if (!d || !m) return;
    const k = fxLevel(duelCueFx.hitFlash);
    const e = enemyAt(d, index);
    m.visible = k > 0 && !!e && isHitFlashTarget(d.state.enemies, index);
    if (!m.visible || !e) return;
    m.position.set(e.x, (e.y ?? 0) + 0.95 * e.scale, e.z);
    m.scale.set(0.42 * e.scale, 1.0 * e.scale, 0.42 * e.scale);
    mat.color.set(duelCueFx.hitFlash.color);
    mat.opacity = 0.75 * duelCueFx.hitFlash.peak * k;
  });
  return (
    <mesh ref={mesh} material={mat} visible={false} name={index === 0 ? 'duel-hit-flash' : `duel-hit-flash-${index + 1}`}>
      <sphereGeometry args={[1, 20, 14]} />
    </mesh>
  );
}

// ----------------------------------------------------------------------------- camera

const BASE_FOV = 42;

function DuelCameraRig() {
  const camera = useThree((s) => s.camera);
  const st = useMemo(() => ({ pos: new Vector3(), target: new Vector3(), desired: new Vector3(), look: new Vector3(), init: false }), []);
  useFrame((_, delta) => {
    const d = getDuelEngine();
    if (!d) return;
    const p = d.state.player;
    const e = getTargetEnemy(d);
    let dx = e.x - p.x;
    let dz = e.z - p.z;
    const len = Math.hypot(dx, dz);
    // 1 : N: pull back for the farthest living enemy and aim a little toward the group's centre.
    let spread = 0;
    let cx = 0;
    let cz = 0;
    let alive = 0;
    for (const o of d.state.enemies) {
      if (o.ai.kind === 'dead') continue;
      spread = Math.max(spread, Math.hypot(o.x - e.x, o.z - e.z));
      cx += o.x;
      cz += o.z;
      alive++;
    }
    const groupK = d.state.enemies.length > 1 && alive > 1 ? 0.3 : 0;
    const fx = groupK ? e.x + (cx / alive - e.x) * groupK : e.x;
    const fz = groupK ? e.z + (cz / alive - e.z) * groupK : e.z;
    if (len < 1e-4) {
      dx = Math.sin(p.yaw);
      dz = Math.cos(p.yaw);
    } else {
      dx /= len;
      dz /= len;
    }
    // Behind the player, over the right shoulder (character right = (-dz, dx)), looking at the fight.
    const back = 4.4 + Math.min(2.5, len * 0.35) + Math.min(2.2, spread * 0.45);
    st.desired.set(p.x - dx * back - dz * 1.5, 2.5 + e.scale * 0.35 + Math.min(1.2, spread * 0.25), p.z - dz * back + dx * 1.5);
    st.look.set(p.x + (fx - p.x) * 0.55, 1.0 + (e.scale - 1) * 0.7, p.z + (fz - p.z) * 0.55);
    if (!st.init) {
      st.pos.copy(st.desired);
      st.target.copy(st.look);
      st.init = true;
    }
    const k = 1 - Math.exp(-Math.min(delta, 0.1) * 5);
    st.pos.lerp(st.desired, k);
    st.target.lerp(st.look, k);
    const o = duelCameraOffset;
    camera.position.set(st.pos.x + o.position[0], st.pos.y + o.position[1], st.pos.z + o.position[2]);
    camera.lookAt(st.target.x + o.lookAt[0], st.target.y + o.lookAt[1], st.target.z + o.lookAt[2]);
    // v3 fov_kick cue (eases back); only touches the projection while a kick is (or was) active.
    const cam = camera as PerspectiveCamera;
    if (cam.isPerspectiveCamera) {
      const fov = BASE_FOV + duelCueFx.fov.peak * fxLevel(duelCueFx.fov);
      if (Math.abs(cam.fov - fov) > 1e-3) {
        cam.fov = fov;
        cam.updateProjectionMatrix();
      }
    }
  });
  return null;
}

// ----------------------------------------------------------------------------- scene

function Arena() {
  return (
    <>
      <color attach="background" args={[BG]} />
      <fog attach="fog" args={[BG, 12, 28]} />
      <hemisphereLight args={['#c4d2ec', '#1b1512', 0.75]} />
      <directionalLight
        position={[-3.5, 8, 5]}
        intensity={2.2}
        color="#fff3e2"
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-7}
        shadow-camera-right={7}
        shadow-camera-top={7}
        shadow-camera-bottom={-7}
        shadow-camera-near={0.5}
        shadow-camera-far={24}
        shadow-bias={-0.0004}
        shadow-normalBias={0.02}
      />
      <directionalLight position={[2.5, 3.5, -6]} intensity={1.5} color="#7fb4ff" />
      <directionalLight position={[5, 2, 2]} intensity={0.35} color="#ffb27a" />
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.002, 0]} receiveShadow>
        <circleGeometry args={[30, 64]} />
        <meshStandardMaterial color="#0e131b" roughness={0.95} />
      </mesh>
      <Grid
        position={[0, 0.001, 0]}
        args={[30, 30]}
        cellSize={0.5}
        cellThickness={0.6}
        cellColor="#1c2533"
        sectionSize={2}
        sectionThickness={1}
        sectionColor="#2f3d55"
        fadeDistance={20}
        fadeStrength={1.6}
        infiniteGrid
        followCamera={false}
      />
      {/* arena boundary */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.004, 0]}>
        <ringGeometry args={[ARENA_RADIUS - 0.05, ARENA_RADIUS + 0.05, 128]} />
        <meshBasicMaterial color="#f97316" transparent opacity={0.35} toneMapped={false} />
      </mesh>
    </>
  );
}

function DuelSceneContent({ weapon, enemyColor, enemyTier }: DuelSceneProps) {
  return (
    <>
      <Arena />
      <PlayerFighter weapon={weapon} />
      {SLOTS.map((i) => (
        <EnemyFighter key={`f${i}`} index={i} color={enemyColor} tier={enemyTier} />
      ))}
      {SLOTS.map((i) => (
        <TelegraphRing key={`t${i}`} index={i} />
      ))}
      <TargetMarker />
      <HitSparks />
      {SLOTS.map((i) => (
        <VictimHitFlash key={`h${i}`} index={i} />
      ))}
      {/* Camera shake (duelFeel.ts): updates duelCameraOffset before the follow camera reads it. */}
      <DuelShakeDriver />
      <DuelCameraRig />
    </>
  );
}

function detectWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return !!(canvas.getContext('webgl2') || canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

class SceneBoundary extends Component<{ children: ReactNode; onRetry: () => void }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.warn('[duel] 3D arena failed:', error, info.componentStack);
  }
  render() {
    if (this.state.error)
      return (
        <SceneFallback
          title="3D arena could not start"
          detail={this.state.error.message}
          onRetry={() => {
            this.setState({ error: null });
            this.props.onRetry();
          }}
        />
      );
    return this.props.children;
  }
}

function SceneFallback({ title, detail, onRetry }: { title: string; detail?: string; onRetry?: () => void }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center p-6">
      <div className="max-w-md rounded-md border border-forge-600 bg-forge-850 p-4 text-center">
        <div className="text-sm font-semibold text-slate-200">{title}</div>
        <p className="mt-1.5 text-xs text-slate-400">The duel still runs: HUD, judgement log and telemetry keep working without the 3D view.</p>
        {detail && <pre className="mt-2 max-h-24 overflow-auto rounded bg-forge-950 p-2 text-left text-[11px] whitespace-pre-wrap text-red-300">{detail}</pre>}
        {onRetry && (
          <button type="button" className="btn mt-3" onClick={onRetry}>
            Retry 3D arena
          </button>
        )}
      </div>
    </div>
  );
}

/** The R3F canvas of the arena (fills its parent). */
export function DuelScene(props: DuelSceneProps) {
  const [webgl] = useState(detectWebGL);
  const [attempt, setAttempt] = useState(0);
  if (!webgl) return <SceneFallback title="WebGL is not available" detail="The browser did not provide a WebGL context." />;
  return (
    <SceneBoundary onRetry={() => setAttempt((a) => a + 1)}>
      <Canvas
        key={attempt}
        shadows={{ enabled: true, type: PCFShadowMap }}
        dpr={[1, 2]}
        camera={{ position: [1.5, 3, -5], fov: BASE_FOV, near: 0.05, far: 120 }}
        gl={{ antialias: true, powerPreference: 'high-performance' }}
        onCreated={({ gl }) => {
          // A picture for assistive tech; the HUD panels / status overlay carry the live state as text.
          const c = gl.domElement;
          c.setAttribute('role', 'img');
          c.setAttribute('aria-label', 'Duel arena: player versus enemy in 3D');
          c.setAttribute('aria-describedby', 'duel-hud-player duel-hud-enemy duel-status-text');
        }}
      >
        <DuelSceneContent {...props} />
      </Canvas>
    </SceneBoundary>
  );
}
