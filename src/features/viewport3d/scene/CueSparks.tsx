import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, DataTexture, type Points, PointsMaterial, RGBAFormat } from 'three';
import type { Vec3 } from '../../../types/combat';
import { FEEDBACK_CUE_META } from '../../../lib/constants';
import { useActiveMove } from '../../../store/useCombatStore';
import { createAttachFrames } from '../attachSampler';
import { getDisplayFeel } from '../displayFeel';
import { SPARK_PARTICLES, activeSparkBursts, layoutSparkBursts, sparkParticlePosition } from '../cueSparks';
import { selectUsesCustomRig, useModelStore } from '../modelStore';
import { useHitEvents, useMoveWeapon } from '../useViewportData';
import { useViewportUi } from '../viewStore';

const MAX_BURSTS = 4;
const COUNT = MAX_BURSTS * SPARK_PARTICLES;
const SPARK = new Color(FEEDBACK_CUE_META.vfx_spark.color);
const HOT = new Color('#fff7e0');

/** 32x32 soft round sprite generated in code (no texture files). */
function makeSprite(): DataTexture {
  const n = 32;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const d = Math.hypot(x - (n - 1) / 2, y - (n - 1) / 2) / (n / 2);
      const a = Math.max(0, 1 - d) ** 2;
      data.set([255, 255, 255, Math.round(a * 255)], (y * n + x) * 4);
    }
  const t = new DataTexture(data, n, n, RGBAFormat);
  t.needsUpdate = true;
  return t;
}

/**
 * Additive particle bursts for the move's `vfx_spark` cues (world space, outside CharacterRoot),
 * frame-deterministic like the rest of the viewport: scrubbing shows the same sparks as playback.
 */
export function CueSparks() {
  const move = useActiveMove();
  const weapon = useMoveWeapon();
  const hits = useHitEvents();
  const mode = useModelStore((s) => s.mode);
  const model = useModelStore((s) => s.model);
  const activeClipName = useModelStore((s) => s.activeClipName);
  const rootMotion = useViewportUi((s) => s.showRootMotion);

  const bursts = useMemo(() => {
    if (!move) return [];
    const rig = { mode, model, activeClipName };
    return layoutSparkBursts(move, {
      weapon,
      procedural: !selectUsesCustomRig(rig),
      hits,
      attachFrames: createAttachFrames(move, rig),
      rootMotion,
    });
  }, [move, weapon, hits, mode, model, activeClipName, rootMotion]);
  const burstsRef = useRef(bursts);
  burstsRef.current = bursts;

  const { geometry, material } = useMemo(() => {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(COUNT * 3), 3));
    g.setAttribute('color', new BufferAttribute(new Float32Array(COUNT * 3), 3));
    g.setDrawRange(0, 0);
    const m = new PointsMaterial({
      size: 0.13,
      map: makeSprite(),
      vertexColors: true,
      transparent: true,
      blending: AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    });
    return { geometry: g, material: m };
  }, []);
  useEffect(
    () => () => {
      geometry.dispose();
      material.map?.dispose();
      material.dispose();
    },
    [geometry, material],
  );

  const ref = useRef<Points>(null);
  const last = useRef<{ frame: number; bursts: unknown }>({ frame: -1, bursts: null });
  const p: Vec3 = useMemo(() => [0, 0, 0], []);
  const c = useMemo(() => new Color(), []);

  useFrame(() => {
    const frame = getDisplayFeel().frameInt;
    const list = burstsRef.current;
    if (last.current.frame === frame && last.current.bursts === list) return;
    last.current = { frame, bursts: list };
    const pts = ref.current;
    if (!pts) return;
    const live = activeSparkBursts(list, frame).slice(-MAX_BURSTS);
    if (!live.length) {
      pts.visible = false;
      return;
    }
    const pos = geometry.getAttribute('position') as BufferAttribute;
    const col = geometry.getAttribute('color') as BufferAttribute;
    let n = 0;
    for (const { burst, age } of live) {
      const life = 1 - age / burst.duration;
      const bright = Math.min(2, 0.8 + burst.intensity) * life ** 1.2;
      for (let k = 0; k < SPARK_PARTICLES; k++) {
        sparkParticlePosition(burst, k, age, p);
        pos.setXYZ(n, p[0], p[1], p[2]);
        c.copy(SPARK).lerp(HOT, Math.max(0, life - 0.4)).multiplyScalar(bright);
        col.setXYZ(n, c.r, c.g, c.b);
        n++;
      }
    }
    pos.needsUpdate = true;
    col.needsUpdate = true;
    geometry.setDrawRange(0, n);
    geometry.computeBoundingSphere();
    pts.visible = true;
  });

  return <points ref={ref} geometry={geometry} material={material} frustumCulled={false} renderOrder={13} visible={false} />;
}
