import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Euler, type PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { evaluateCameraShake } from '../../feel/cameraShake';
import { getDisplayFeel } from '../displayFeel';
import { writeScreenFlash } from '../ScreenFlashOverlay';
import { useHitEvents } from '../useViewportData';
import { useViewportUi } from '../viewStore';

/**
 * Restore step: runs before CharacterRoot (-2), the GLB mixer (-1) and drei's OrbitControls
 * update (-1), so controls / CameraRig always see the un-shaken camera.
 */
export const SHAKE_RESTORE_PRIORITY = -3;

/** Camera state saved / restored around the per-frame feedback (exported for tests). */
export interface CameraFxState {
  applied: boolean;
  basePos: Vector3;
  baseQuat: Quaternion;
  shakenPos: Vector3;
  shakenQuat: Quaternion;
  delta: Vector3;
  rot: Quaternion;
  euler: Euler;
  fovApplied: boolean;
  baseFov: number;
  kickedFov: number;
}

export function createCameraFxState(): CameraFxState {
  return {
    applied: false,
    basePos: new Vector3(),
    baseQuat: new Quaternion(),
    shakenPos: new Vector3(),
    shakenQuat: new Quaternion(),
    delta: new Vector3(),
    rot: new Quaternion(),
    euler: new Euler(0, 0, 0, 'XYZ'),
    fovApplied: false,
    baseFov: 0,
    kickedFov: 0,
  };
}

type Cam = Pick<PerspectiveCamera, 'position' | 'quaternion' | 'fov' | 'updateProjectionMatrix'>;

/**
 * Removes last frame's shake / fov kick. Exact restore when nothing touched the camera in between;
 * if something moved it (OrbitControls pointer handler) only our position delta is subtracted, and a
 * fov that someone else changed is left alone (never accumulates, never fights presets / controls).
 */
export function restoreCameraFx(camera: Cam, st: CameraFxState): void {
  if (st.applied) {
    st.applied = false;
    if (camera.position.equals(st.shakenPos)) camera.position.copy(st.basePos);
    else camera.position.sub(st.delta);
    if (camera.quaternion.equals(st.shakenQuat)) camera.quaternion.copy(st.baseQuat);
  }
  if (st.fovApplied) {
    st.fovApplied = false;
    if (camera.fov === st.kickedFov) {
      camera.fov = st.baseFov;
      camera.updateProjectionMatrix();
    }
  }
}

/** Applies a fov kick (degrees, + = wider) on top of the current (clean) fov. */
export function applyFovKick(camera: Cam, st: CameraFxState, kickDeg: number): void {
  if (!kickDeg || !Number.isFinite(kickDeg)) return;
  st.baseFov = camera.fov;
  camera.fov = Math.min(170, Math.max(1, camera.fov + kickDeg));
  camera.updateProjectionMatrix();
  st.kickedFov = camera.fov;
  st.fovApplied = true;
}

/**
 * PHASE 3 INTEGRATION SLOT (Worker E, Phase 3-2) + Phase 4 camera / screen feedback.
 *
 * Shake: while the Studio clock plays, the feel tick's camera shake (hitstop / slow-mo aware,
 * camera_shake cues at their fire ticks + impact kicks, × FeelOptions.shakeScale); while idle /
 * scrubbing the frame-deterministic `evaluateCameraShake(activeMove, currentFrame, { impactFrames,
 * scale: shakeScale })` (identical to pre-v3 with the default FeelOptions).
 * FOV kick (fov_kick cues) and the full-screen flash overlay (screen_flash cues) come from the
 * same tick (sampled at `tickAtMoveFrame(currentFrame)` while idle), already scaled by FeelOptions.
 *
 * Reversible, never accumulating, never fighting OrbitControls / CameraRig:
 * 1. priority -3 (first of the frame): remove last frame's shake + fov kick (restoreCameraFx).
 * 2. OrbitControls.update (-1) and CameraRig (0, mounted earlier) run on the clean camera.
 * 3. priority 0, mounted after CameraRig (Scene.tsx): save the base transform / fov and apply.
 * Nothing is applied while trauma and kick are 0 (or the toolbar toggle is off).
 *
 * Test hooks on the canvas element: `data-shake-trauma` (3 decimals), `data-camera` (rendered
 * camera position, 4 decimals), `data-fov-kick` (2 decimals), `data-fov` (rendered fov, 2 decimals),
 * `data-screen-flash` (opacity, 3 decimals).
 */
export function CameraShakeRig() {
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const gl = useThree((s) => s.gl);
  const events = useHitEvents();
  const impactFrames = useMemo(() => events.map((e) => e.contactFrame), [events]);
  const impactRef = useRef(impactFrames);
  impactRef.current = impactFrames;

  const st = useMemo(createCameraFxState, []);
  const hooks = useMemo(() => ({ trauma: '', cam: '', kick: '', fov: '', flash: '' }), []);

  // Unmount (toggle / tab switch) never leaves a shaken / kicked camera behind.
  useEffect(() => () => restoreCameraFx(camera, st), [camera, st]);

  useFrame(() => restoreCameraFx(camera, st), SHAKE_RESTORE_PRIORITY);

  useFrame(() => {
    const d = getDisplayFeel();
    const move = d.move;
    let trauma = 0;
    let kick = 0;
    if (move && useViewportUi.getState().cameraShake) {
      const shake = d.playing
        ? d.tick.camera.shake
        : evaluateCameraShake(move, d.frameInt, { impactFrames: impactRef.current, scale: d.feel.shakeScale });
      trauma = shake.trauma;
      if (trauma > 0) {
        st.basePos.copy(camera.position);
        st.baseQuat.copy(camera.quaternion);
        st.delta.set(shake.offset[0], shake.offset[1], shake.offset[2]).applyQuaternion(camera.quaternion);
        camera.position.add(st.delta);
        st.euler.set(shake.rotation[0], shake.rotation[1], shake.rotation[2], 'XYZ');
        camera.quaternion.multiply(st.rot.setFromEuler(st.euler));
        st.shakenPos.copy(camera.position);
        st.shakenQuat.copy(camera.quaternion);
        st.applied = true;
      }
      kick = move ? d.tick.camera.fovKickDeg : 0;
      applyFovKick(camera, st, kick);
    }
    const flash = move ? d.tick.camera.screenFlash : null;
    writeScreenFlash(flash ? flash.opacity : 0, flash ? flash.color : '#ffffff');

    const el = gl.domElement;
    const t = trauma.toFixed(3);
    if (t !== hooks.trauma) el.dataset.shakeTrauma = hooks.trauma = t;
    const p = camera.position;
    const c = `${p.x.toFixed(4)},${p.y.toFixed(4)},${p.z.toFixed(4)}`;
    if (c !== hooks.cam) el.dataset.camera = hooks.cam = c;
    const k = kick.toFixed(2);
    if (k !== hooks.kick) el.dataset.fovKick = hooks.kick = k;
    const f = camera.fov.toFixed(2);
    if (f !== hooks.fov) el.dataset.fov = hooks.fov = f;
    const fl = (flash ? flash.opacity : 0).toFixed(3);
    if (fl !== hooks.flash) el.dataset.screenFlash = hooks.flash = fl;
  });

  return null;
}
