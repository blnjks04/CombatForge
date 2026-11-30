import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Vector3 } from 'three';
import { CAMERA_PRESETS, useViewportUi } from '../viewStore';

interface OrbitLike {
  target: Vector3;
  update: () => void;
}

const DURATION = 0.65;
const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/** Smoothly animates camera position + OrbitControls target to the requested preset. */
export function CameraRig() {
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls) as unknown as OrbitLike | null;
  const anim = useRef<{ fromPos: Vector3; fromTarget: Vector3; toPos: Vector3; toTarget: Vector3; t: number } | null>(null);

  useEffect(
    () =>
      useViewportUi.subscribe((s, prev) => {
        if (s.cameraRequest === prev.cameraRequest) return;
        const preset = CAMERA_PRESETS[s.cameraPreset];
        const fromTarget = controls?.target.clone() ?? new Vector3(...preset.target);
        anim.current = {
          fromPos: camera.position.clone(),
          fromTarget,
          toPos: new Vector3(...preset.position),
          toTarget: new Vector3(...preset.target),
          t: 0,
        };
      }),
    [camera, controls],
  );

  useFrame((_, delta) => {
    const a = anim.current;
    if (!a) return;
    a.t = Math.min(1, a.t + Math.min(delta, 0.05) / DURATION);
    const k = easeInOutCubic(a.t);
    camera.position.lerpVectors(a.fromPos, a.toPos, k);
    if (controls) {
      controls.target.lerpVectors(a.fromTarget, a.toTarget, k);
      controls.update();
    } else {
      camera.lookAt(a.toTarget);
    }
    if (a.t >= 1) anim.current = null;
  });

  return null;
}
