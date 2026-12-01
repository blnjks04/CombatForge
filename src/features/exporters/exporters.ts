/**
 * Multi-engine export entry point. All generators are pure and deterministic.
 * See the header comment of each engine file for its coordinate conversion:
 *   exportUE5.ts   (cm, Z-up, X-forward, left-handed: UE.X = z*100, UE.Y = -x*100, UE.Z = y*100)
 *   exportUnity.ts (m, Y-up, +Z forward, left-handed: unity.x = -x)
 *   exportGodot.ts (m, Y-up, -Z forward, right-handed: gx = -x, gz = -z)
 */
import type { CombatProject } from '../../types/combat';
import type { ExportFile, ExportOptions, ExportTarget } from './exportCommon';
import { generateExportWith } from './exportersCore';
import { UE_PLUGIN_FILES } from './uePluginBundle';

export type { ExportFile, ExportOptions, ExportTarget } from './exportCommon';
export { exportUE5 } from './exportUE5';
export { exportUE5Compiled } from './exportUE5Compiled';
export { compileUEData, computeExportId, generateUEDataFile, UE_DATA_FILENAME, UE_DATA_FORMAT } from './ueData';
export { exportUnity } from './exportUnity';
export { exportGodot } from './exportGodot';
export { EXPORT_TARGETS, generateExportWith } from './exportersCore';

/** Every file of an export, the UE plugin source included (synchronous; the web app uses `generateExportWith`). */
export function generateExport(target: ExportTarget, project: CombatProject, opts?: ExportOptions): ExportFile[] {
  return generateExportWith(target, project, opts, UE_PLUGIN_FILES);
}
