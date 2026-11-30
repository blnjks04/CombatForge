import { Grid, OrbitControls } from '@react-three/drei';
import { CAMERA_PRESETS } from '../viewStore';
import { useViewportUi } from '../viewStore';
import { CameraRig } from './CameraRig';
import { Hitboxes } from './Hitboxes';
import { Mannequin } from './Mannequin';
import { SwordTrail } from './SwordTrail';
import { TrainingDummy } from './TrainingDummy';
import { PopupProjector } from '../HitPopupsOverlay';

const BG = '#0a0e15';

/** Full viewport scene: studio lighting, ground grid, mannequin, trail, hitboxes, dummy. */
export function Scene() {
  const showTrail = useViewportUi((s) => s.showTrail);
  const showDummy = useViewportUi((s) => s.showDummy);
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

      <Mannequin />
      {showTrail && (
        <>
          <SwordTrail side="R" />
          <SwordTrail side="L" />
        </>
      )}
      <Hitboxes />
      {showDummy && (
        <>
          <TrainingDummy />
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
    </>
  );
}
