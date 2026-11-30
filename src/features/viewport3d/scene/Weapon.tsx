import { useEffect, useMemo } from 'react';
import { Color, DoubleSide, MeshStandardMaterial } from 'three';
import type { WeaponArchetype } from '../../../types/combat';
import { createBladeGeometry, getWeaponSpec } from '../weaponGeometry';

const HALF_PI = Math.PI / 2;

/** Weapon mesh in grip-local space (blade along +Z). Geometry/materials are memoized by shape and color. */
export function Weapon({ weapon }: { weapon: Pick<WeaponArchetype, 'category' | 'bladeLength' | 'color'> }) {
  const { category, bladeLength } = weapon;
  // Keyed on shape inputs only: editing moves (which replaces the weapon object) must not rebuild geometry.
  const spec = useMemo(() => getWeaponSpec({ category, bladeLength }), [category, bladeLength]);
  const blade = useMemo(() => createBladeGeometry(spec), [spec]);
  useEffect(() => () => blade.dispose(), [blade]);

  const mats = useMemo(() => {
    const accent = new Color(weapon.color || '#f97316');
    return {
      blade: new MeshStandardMaterial({
        color: '#c7cfda',
        metalness: 0.55,
        roughness: 0.28,
        emissive: accent,
        emissiveIntensity: 0.16,
        side: DoubleSide,
        flatShading: true,
      }),
      accent: new MeshStandardMaterial({ color: accent, emissive: accent, emissiveIntensity: 1.4, roughness: 0.4, toneMapped: false }),
      handle: new MeshStandardMaterial({ color: '#2a2320', roughness: 0.85 }),
      metal: new MeshStandardMaterial({ color: '#6b6f78', metalness: 0.7, roughness: 0.35 }),
    };
  }, [weapon.color]);
  useEffect(() => () => Object.values(mats).forEach((m) => m.dispose()), [mats]);

  const tipZ = spec.bladeStart + spec.bladeLength;
  const fullerLen = spec.bladeLength * (1 - spec.tip) * 0.85;
  const fullerZ = spec.bladeStart + 0.04 + fullerLen / 2;
  const fullerW = Math.max(0.006, spec.width * 0.14);

  return (
    <group>
      {/* handle */}
      <mesh
        material={mats.handle}
        position={[0, 0, (spec.shaft ? -spec.handleLength + spec.bladeStart : -spec.handleLength + 0.07) / 2]}
        rotation={[HALF_PI, 0, 0]}
        castShadow
      >
        <cylinderGeometry
          args={[spec.handleRadius, spec.handleRadius, spec.shaft ? spec.handleLength + spec.bladeStart : spec.handleLength + 0.07, 10]}
        />
      </mesh>
      {/* pommel */}
      <mesh material={mats.metal} position={[0, 0, -spec.handleLength]} castShadow>
        <sphereGeometry args={[spec.handleRadius * 1.5, 12, 8]} />
      </mesh>
      {/* guard */}
      {spec.guard === 'wide' && (
        <mesh material={mats.metal} position={[0, 0, spec.bladeStart - 0.02]} castShadow>
          <boxGeometry args={[0.05, 0.36, 0.04]} />
        </mesh>
      )}
      {spec.guard === 'cross' && (
        <mesh material={mats.metal} position={[0, 0, spec.bladeStart - 0.015]} castShadow>
          <boxGeometry args={[0.03, Math.max(0.1, spec.width * 3), 0.025]} />
        </mesh>
      )}
      {spec.guard === 'tsuba' && (
        <mesh material={mats.metal} position={[0, 0, spec.bladeStart - 0.008]} rotation={[HALF_PI, 0, 0]} castShadow>
          <cylinderGeometry args={[0.045, 0.045, 0.012, 20]} />
        </mesh>
      )}
      {spec.guard !== 'none' && (
        <mesh material={mats.accent} position={[0, 0, spec.bladeStart - 0.015]}>
          <sphereGeometry args={[Math.max(0.012, spec.handleRadius * 0.9), 10, 8]} />
        </mesh>
      )}
      {/* blade */}
      <mesh geometry={blade} material={mats.blade} castShadow />
      {/* emissive fuller inlay on both faces */}
      {!spec.shaft &&
        [1, -1].map((sx) => (
          <mesh key={sx} material={mats.accent} position={[sx * (spec.thickness / 2 + 0.0015), 0, fullerZ]}>
            <boxGeometry args={[0.002, fullerW, fullerLen]} />
          </mesh>
        ))}
      {spec.shaft && (
        <mesh material={mats.accent} position={[0, 0, spec.bladeStart + 0.01]} rotation={[HALF_PI, 0, 0]}>
          <cylinderGeometry args={[spec.handleRadius * 1.6, spec.handleRadius * 1.6, 0.05, 12]} />
        </mesh>
      )}
      {/* glowing tip marker (also helps reading the arc) */}
      <mesh material={mats.accent} position={[0, spec.curve * spec.bladeLength, tipZ - 0.01]}>
        <sphereGeometry args={[0.012, 8, 6]} />
      </mesh>
    </group>
  );
}
