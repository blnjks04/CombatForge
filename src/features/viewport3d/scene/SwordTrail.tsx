import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, DoubleSide, type Mesh, MeshBasicMaterial, Vector3 } from 'three';
import type { MoveData, WeaponArchetype } from '../../../types/combat';
import { useCombatStore } from '../../../store/useCombatStore';
import { poseFrameAt } from '../animTime';
import { getDisplayFeel } from '../displayFeel';
import { computePose, getMotionTiming } from '../pose';
import { type Side, getBladeSegment } from '../skeleton';
import { getWeaponSpec, getWeaponTipDistance } from '../weaponGeometry';
import { selectMoveWeapon } from '../useViewportData';
import { selectUsesCustomRig, useModelStore } from '../modelStore';

/** Sub-frame samples per frame, for a smooth ribbon even on short active windows. */
const SUBSTEPS = 4;
const MAX_SAMPLES = 400;
/** Frames the trail lingers (fading) after the active window. */
export const TRAIL_FADE_FRAMES = 10;
/** Peak brightness of the additive ribbon. */
const TRAIL_INTENSITY = 0.34;

interface TrailKey {
  move: MoveData | undefined;
  weapon: WeaponArchetype | undefined;
  frame: number;
}

/**
 * Additive ribbon between a point near the hilt and the tip, built by evaluating
 * computePose at past (sub-)frames from the active start up to the current frame.
 * Deterministic, so scrubbing shows exactly the same arc as playback.
 */
export function SwordTrail({ side }: { side: Side }) {
  const meshRef = useRef<Mesh>(null);
  const last = useRef<TrailKey>({ move: undefined, weapon: undefined, frame: -1 });

  const geometry = useMemo(() => {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(MAX_SAMPLES * 2 * 3), 3));
    g.setAttribute('color', new BufferAttribute(new Float32Array(MAX_SAMPLES * 2 * 3), 3));
    const index = new Uint16Array((MAX_SAMPLES - 1) * 6);
    for (let i = 0; i < MAX_SAMPLES - 1; i++) {
      const a = i * 2;
      index.set([a, a + 1, a + 2, a + 1, a + 3, a + 2], i * 6);
    }
    g.setIndex(new BufferAttribute(index, 1));
    g.setDrawRange(0, 0);
    return g;
  }, []);
  const material = useMemo(
    () =>
      new MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        blending: AdditiveBlending,
        depthWrite: false,
        side: DoubleSide,
        toneMapped: false,
      }),
    [],
  );
  useEffect(
    () => () => {
      geometry.dispose();
      material.dispose();
    },
    [geometry, material],
  );

  const tmp = useMemo(() => ({ seg: [new Vector3(), new Vector3()] as [Vector3, Vector3], color: new Color() }), []);

  useFrame(() => {
    // The ribbon traces the procedural mannequin's blade: hide it while the GLB rig is shown.
    if (selectUsesCustomRig(useModelStore.getState())) {
      if (meshRef.current) meshRef.current.visible = false;
      last.current = { move: undefined, weapon: undefined, frame: -1 };
      return;
    }
    const s = useCombatStore.getState();
    const d = getDisplayFeel();
    const move = d.move;
    const weapon = selectMoveWeapon(s);
    const frame = d.frame;
    const k = last.current;
    if (k.move === move && k.weapon === weapon && k.frame === frame) return;
    last.current = { move, weapon, frame };
    const mesh = meshRef.current;
    if (!mesh) return;

    const timing = move ? getMotionTiming(move) : null;
    const wantsTrail =
      !!move && !!weapon && !!timing && timing.hasActiveWindow && (side === 'R' || weapon.dualWield) &&
      frame >= timing.activeStart && frame <= timing.activeEnd + TRAIL_FADE_FRAMES;
    if (!wantsTrail || !move || !weapon || !timing) {
      mesh.visible = false;
      return;
    }

    const spec = getWeaponSpec(weapon);
    const far = getWeaponTipDistance(spec);
    const near = spec.bladeStart + spec.bladeLength * 0.45;
    const end = Math.min(frame, timing.activeEnd);
    // Sample a little before the active start so the ribbon starts with some width.
    const start = Math.max(0, timing.activeStart - 1);
    const n = Math.min(MAX_SAMPLES, Math.max(2, Math.round((end - start) * SUBSTEPS) + 1));
    const fade = frame > timing.activeEnd ? 1 - (frame - timing.activeEnd) / (TRAIL_FADE_FRAMES + 1) : 1;
    const pos = geometry.getAttribute('position') as BufferAttribute;
    const col = geometry.getAttribute('color') as BufferAttribute;
    const base = tmp.color.set(weapon.color || '#f97316');
    const br = base.r;
    const bg = base.g;
    const bb = base.b;
    for (let i = 0; i < n; i++) {
      const f = n > 1 ? start + ((end - start) * i) / (n - 1) : end;
      const pose = computePose(move, poseFrameAt(move, f), timing);
      const [a, b] = getBladeSegment(pose, side, near, far, tmp.seg);
      pos.setXYZ(i * 2, a.x, a.y, a.z);
      pos.setXYZ(i * 2 + 1, b.x, b.y, b.z);
      // newest samples brightest, older ones fade; tip edge brighter than the hilt edge.
      const age = n > 1 ? i / (n - 1) : 1;
      const w = Math.pow(age, 3) * fade * TRAIL_INTENSITY;
      const hot = Math.pow(age, 8) * 0.35;
      col.setXYZ(i * 2, br * w * 0.05, bg * w * 0.05, bb * w * 0.05);
      col.setXYZ(i * 2 + 1, (br + (1 - br) * hot) * w, (bg + (1 - bg) * hot) * w, (bb + (1 - bb) * hot) * w);
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
    geometry.setDrawRange(0, (n - 1) * 6);
    mesh.visible = n > 1;
  });

  return <mesh ref={meshRef} geometry={geometry} material={material} frustumCulled={false} renderOrder={10} visible={false} />;
}
