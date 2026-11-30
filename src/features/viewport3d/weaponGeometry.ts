/**
 * Procedural weapon dimensions (pure) + blade geometry builder.
 * Grip-local space: the blade runs along +Z from the guard; width along Y, thickness along X.
 */
import { BufferAttribute, BufferGeometry } from 'three';
import type { WeaponArchetype, WeaponCategory } from '../../types/combat';

export interface WeaponSpec {
  /** Blade (or spear head) start distance from the grip along +Z. */
  bladeStart: number;
  bladeLength: number;
  width: number;
  thickness: number;
  /** Curve height at the tip, as a fraction of the blade length (katana). */
  curve: number;
  /** Fraction of the blade that tapers into the point. */
  tip: number;
  handleLength: number;
  handleRadius: number;
  guard: 'cross' | 'wide' | 'tsuba' | 'none';
  /** Spear: shaft runs from the grip to the head. */
  shaft: boolean;
}

export function getWeaponSpec(weapon: Pick<WeaponArchetype, 'category' | 'bladeLength'>): WeaponSpec {
  const L = Math.max(0.05, Number.isFinite(weapon.bladeLength) ? weapon.bladeLength : 1);
  const c: WeaponCategory = weapon.category;
  switch (c) {
    case 'greatsword':
      return { bladeStart: 0.09, bladeLength: L, width: 0.15, thickness: 0.035, curve: 0, tip: 0.12, handleLength: 0.34, handleRadius: 0.022, guard: 'wide', shaft: false };
    case 'katana':
      return { bladeStart: 0.06, bladeLength: L, width: 0.036, thickness: 0.011, curve: 0.045, tip: 0.07, handleLength: 0.27, handleRadius: 0.016, guard: 'tsuba', shaft: false };
    case 'twin_daggers':
      return { bladeStart: 0.05, bladeLength: L, width: 0.042, thickness: 0.012, curve: 0, tip: 0.3, handleLength: 0.1, handleRadius: 0.016, guard: 'cross', shaft: false };
    case 'spear': {
      const head = Math.min(0.4, L * 0.25);
      return { bladeStart: L - head, bladeLength: head, width: 0.07, thickness: 0.02, curve: 0, tip: 0.55, handleLength: 0.55, handleRadius: 0.018, guard: 'none', shaft: true };
    }
    default:
      return { bladeStart: 0.07, bladeLength: L, width: 0.055, thickness: 0.014, curve: 0, tip: 0.14, handleLength: 0.18, handleRadius: 0.017, guard: 'cross', shaft: false };
  }
}

/** Distance (grip-local +Z) of the weapon tip. */
export function getWeaponTipDistance(spec: WeaponSpec): number {
  return spec.bladeStart + spec.bladeLength;
}

/** Faceted diamond-section blade swept along +Z with optional curve and a pointed tip. */
export function createBladeGeometry(spec: Pick<WeaponSpec, 'bladeStart' | 'bladeLength' | 'width' | 'thickness' | 'curve' | 'tip'>): BufferGeometry {
  const segs = 16;
  const L = spec.bladeLength;
  const rings: number[][] = [];
  for (let i = 0; i <= segs; i++) {
    const s = i / segs;
    const z = spec.bladeStart + L * s;
    const tipStart = 1 - spec.tip;
    const taper = s <= tipStart ? 1 : Math.sqrt(Math.max(0, 1 - (s - tipStart) / Math.max(1e-6, spec.tip)));
    const w = (spec.width / 2) * taper;
    const t = (spec.thickness / 2) * Math.max(taper, i === segs ? 0 : 0.15);
    const yOff = spec.curve * L * s * s;
    // spine (+Y), side +X, edge (-Y), side -X
    rings.push([0, yOff + w * 0.8, z, t, yOff, z, 0, yOff - w, z, -t, yOff, z]);
  }
  const tris: number[] = [];
  const v = (r: number, k: number) => rings[r].slice(k * 3, k * 3 + 3);
  for (let i = 0; i < segs; i++) {
    for (let k = 0; k < 4; k++) {
      const k2 = (k + 1) % 4;
      const a = v(i, k);
      const b = v(i, k2);
      const c = v(i + 1, k2);
      const d = v(i + 1, k);
      tris.push(...a, ...b, ...c, ...a, ...c, ...d);
    }
  }
  // base cap
  tris.push(...v(0, 0), ...v(0, 2), ...v(0, 1), ...v(0, 0), ...v(0, 3), ...v(0, 2));
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(tris), 3));
  g.computeVertexNormals();
  return g;
}
