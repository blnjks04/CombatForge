import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Euler, Quaternion, Vector3 } from 'three';
import { selectActiveMove, useCombatStore } from '../../../store/useCombatStore';
import { evaluateCameraShake } from '../../feel/cameraShake';
import { useHitEvents } from '../useViewportData';
import { useViewportUi } from '../viewStore';

/**
 * Restore step: runs before CharacterRoot (-2), the GLB mixer (-1) and drei's OrbitControls
 * update (-1), so controls / CameraRig always see the un-shaken camera.
 */
export const SHAKE_RESTORE_PRIORITY = -3;

/**
 * PHASE 3 INTEGRATION SLOT (Worker E, Phase 3-2).
 *
 * Camera shake for the Studio viewport: `evaluateCameraShake(activeMove, currentFrame,
 * { impactFrames })` with the contact frames of the dummy hits (the same events the HUD, popups
 * and dummy use, root motion included) plus the move's camera_shake cues. Deterministic in the
 * frame, so scrubbing / stepping onto an impact frame shows exactly the same offset.
 *
 * Reversible, never accumulating, never fighting OrbitControls / CameraRig:
 * 1. priority -3 (first of the frame): remove last frame's shake. If the camera is still exactly
 *    where we left it, the saved base transform is restored bit for bit; if something moved it in
 *    between (an OrbitControls pointer handler calls update() between frames) only our position
 *    delta is subtracted and the absolute orientation it set (lookAt) is kept.
 * 2. OrbitControls.update (-1) and CameraRig (0, mounted earlier) run on the clean camera.
 * 3. priority 0, mounted after CameraRig (Scene.tsx): save the base transform and add the shake
 *    (camera-local position offset + small pitch / yaw / roll) right before the render.
 * Nothing is applied while trauma is 0 (or the toolbar toggle is off), so the camera is untouched.
 *
 * Test hook: the canvas element carries `data-shake-trauma` (3 decimals) and `data-camera`
 * (rendered camera position, 4 decimals).
 */
export function CameraShakeRig() {
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const events = useHitEvents();
  const impactFrames = useMemo(() => events.map((e) => e.contactFrame), [events]);
  const impactRef = useRef(impactFrames);
  impactRef.current = impactFrames;

  const st = useMemo(
    () => ({
      applied: false,
      basePos: new Vector3(),
      baseQuat: new Quaternion(),
      shakenPos: new Vector3(),
      shakenQuat: new Quaternion(),
      delta: new Vector3(),
      rot: new Quaternion(),
      euler: new Euler(0, 0, 0, 'XYZ'),
      lastTrauma: '',
      lastCam: '',
    }),
    [],
  );

  const restore = () => {
    if (!st.applied) return;
    st.applied = false;
    if (camera.position.equals(st.shakenPos)) camera.position.copy(st.basePos);
    else camera.position.sub(st.delta);
    if (camera.quaternion.equals(st.shakenQuat)) camera.quaternion.copy(st.baseQuat);
  };
  // Unmount (toggle / tab switch) never leaves a shaken camera behind.
  useEffect(() => restore, []);

  useFrame(restore, SHAKE_RESTORE_PRIORITY);

  useFrame(() => {
    const s = useCombatStore.getState();
    const move = selectActiveMove(s);
    let trauma = 0;
    if (move && useViewportUi.getState().cameraShake) {
      const shake = evaluateCameraShake(move, s.currentFrame, { impactFrames: impactRef.current });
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
    }
    const el = gl.domElement;
    const t = trauma.toFixed(3);
    if (t !== st.lastTrauma) {
      st.lastTrauma = t;
      el.dataset.shakeTrauma = t;
    }
    const p = camera.position;
    const c = `${p.x.toFixed(4)},${p.y.toFixed(4)},${p.z.toFixed(4)}`;
    if (c !== st.lastCam) {
      st.lastCam = c;
      el.dataset.camera = c;
    }
  });

  return null;
}
