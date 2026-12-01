import { Grid, OrbitControls } from '@react-three/drei';
import { CAMERA_PRESETS } from '../viewStore';
import { useViewportUi } from '../viewStore';
import { CameraRig } from './CameraRig';
import { CameraShakeRig } from './CameraShakeRig';
import { CharacterRoot } from './CharacterRoot';
import { CustomRig } from './CustomRig';
import { HitboxGizmo } from './HitboxGizmo';
import { Hitboxes } from './Hitboxes';
import { Mannequin } from './Mannequin';
import { useModelStore } from '../modelStore';
import { SwordTrail } from './SwordTrail';
import { TrainingDummy } from './TrainingDummy';
import { PopupProjector } from '../HitPopupsOverlay';
import { RootMotionGuides } from './RootMotionGuides';
import { CueSparks } from './CueSparks';
import { SceneErrorBoundary } from './SceneErrorBoundary';
import { DummyHurtboxes, PlayerHurtboxes } from './Hurtboxes';

const BG = '#0a0e15';

/** Full viewport scene: studio lighting, ground grid, mannequin, trail, hitboxes, dummy. */
export function Scene() {
  const showTrail = useViewportUi((s) => s.showTrail);
  const showDummy = useViewportUi((s) => s.showDummy);
  const customRig = useModelStore((s) => s.mode === 'custom' && s.model !== null);
  const modelId = useModelStore((s) => s.model?.id ?? null);
  return (
    <>
      <color attach="background" args={[BG]} />
      <fog attach="fog" args={[BG, 11, 26]} />

      <hemisphereLight args={['#c4d2ec', '#1b1512', 0.75]} />
      <directionalLight
        position={[-3.5, 7, 5]}
        intensity={2.3}
        color="#fff3e2"
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-4}
        shadow-camera-right={4}
        shadow-camera-top={4}
        shadow-camera-bottom={-4}
        shadow-camera-near={0.5}
        shadow-camera-far={20}
        shadow-bias={-0.0004}
        shadow-normalBias={0.02}
        shadow-radius={5}
      />
      {/* rim light from behind */}
      <directionalLight position={[2.5, 3.5, -6]} intensity={1.6} color="#7fb4ff" />
      <directionalLight position={[5, 2, 2]} intensity={0.35} color="#ffb27a" />

      {/* ground: shadow catcher + grid */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.002, 0]} receiveShadow>
        <circleGeometry args={[30, 64]} />
        <meshStandardMaterial color="#0e131b" roughness={0.95} />
      </mesh>
      <Grid
        position={[0, 0.001, 0]}
        args={[30, 30]}
        cellSize={0.25}
        cellThickness={0.6}
        cellColor="#1c2533"
        sectionSize={1}
        sectionThickness={1}
        sectionColor="#2f3d55"
        fadeDistance={16}
        fadeStrength={1.6}
        infiniteGrid
        followCamera={false}
      />
      {/* forward (+Z) axis hint */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.003, 0.55]}>
        <planeGeometry args={[0.02, 1.1]} />
        <meshBasicMaterial color="#f97316" transparent opacity={0.45} toneMapped={false} />
      </mesh>

      {/* Phase 3: CharacterRoot applies root motion (E); CustomRig + HitboxGizmo (A) work in its local space. */}
      <CharacterRoot>
        {customRig ? (
          // A broken GLB (bad skin / clip) falls back to the procedural mannequin, not a dead viewport.
          <SceneErrorBoundary name="GLB rig" resetKey={modelId} fallback={<Mannequin />}>
            <CustomRig />
          </SceneErrorBoundary>
        ) : (
          <Mannequin />
        )}
        {showTrail && (
          <>
            <SwordTrail side="R" />
            <SwordTrail side="L" />
          </>
        )}
        <Hitboxes />
        <SceneErrorBoundary name="Player hurtboxes">
          <PlayerHurtboxes />
        </SceneErrorBoundary>
        <SceneErrorBoundary name="Hitbox gizmo">
          <HitboxGizmo />
        </SceneErrorBoundary>
      </CharacterRoot>
      {/* World-space feel overlays (outside CharacterRoot): origin ghost / path / ruler, vfx_spark bursts. */}
      <SceneErrorBoundary name="Root motion guides">
        <RootMotionGuides />
      </SceneErrorBoundary>
      <SceneErrorBoundary name="Spark VFX">
        <CueSparks />
      </SceneErrorBoundary>
      {showDummy && (
        <>
          <TrainingDummy />
          <SceneErrorBoundary name="Dummy hurtboxes">
            <DummyHurtboxes />
          </SceneErrorBoundary>
          <PopupProjector />
        </>
      )}

      <OrbitControls
        makeDefault
        enableDamping
        dampingFactor={0.12}
        target={CAMERA_PRESETS.iso.target}
        minDistance={1.2}
        maxDistance={18}
        maxPolarAngle={Math.PI * 0.495}
      />
      <CameraRig />
      {/* Must stay after CameraRig: its apply step (priority 0) runs after the preset animation. */}
      <CameraShakeRig />
    </>
  );
}
