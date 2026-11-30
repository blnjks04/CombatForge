/**
 * Multi-engine export entry point. All generators are pure and deterministic.
 * See the header comment of each engine file for its coordinate conversion:
 *   exportUE5.ts   (cm, Z-up, X-forward, left-handed: UE.X = z*100, UE.Y = -x*100, UE.Z = y*100)
 *   exportUnity.ts (m, Y-up, +Z forward, left-handed: unity.x = -x)
 *   exportGodot.ts (m, Y-up, -Z forward, right-handed: gx = -x, gz = -z)
 */
import type { CombatProject } from '../../types/combat';
import type { ExportFile, ExportOptions, ExportTarget } from './exportCommon';
import { exportUE5 } from './exportUE5';
import { exportUnity } from './exportUnity';
import { exportGodot } from './exportGodot';

export type { ExportFile, ExportOptions, ExportTarget } from './exportCommon';
export { exportUE5 } from './exportUE5';
export { exportUnity } from './exportUnity';
export { exportGodot } from './exportGodot';

export const EXPORT_TARGETS: readonly { id: ExportTarget; label: string; short: string }[] = [
  { id: 'ue5', label: 'Unreal Engine 5', short: 'UE5' },
  { id: 'unity', label: 'Unity', short: 'Unity' },
  { id: 'godot', label: 'Godot 4', short: 'Godot' },
];

export function generateExport(target: ExportTarget, project: CombatProject, opts?: ExportOptions): ExportFile[] {
  switch (target) {
    case 'ue5':
      return exportUE5(project, opts);
    case 'unity':
      return exportUnity(project, opts);
    case 'godot':
      return exportGodot(project, opts);
    default:
      return [];
  }
}
