/**
 * Multi-engine export without the bundled UE plugin source. `exporters.ts` builds the public, synchronous
 * `generateExport` on top of this by passing `UE_PLUGIN_FILES`; the Export tab calls `generateExportWith` directly and
 * loads the plugin source (`uePluginBundle.ts`, ~80 KB gzipped) as a separate chunk only when the UE5 target is shown.
 * Keep this module free of any static import of `./uePluginBundle` (type imports are fine).
 */
import type { CombatProject } from '../../types/combat';
import type { ExportFile, ExportOptions, ExportTarget } from './exportCommon';
import { exportUE5 } from './exportUE5';
import { exportUE5Compiled } from './exportUE5Compiled';
import { exportUnity } from './exportUnity';
import { exportGodot } from './exportGodot';
import type { UEPluginFile } from './uePluginBundle';

export const EXPORT_TARGETS: readonly { id: ExportTarget; label: string; short: string }[] = [
  { id: 'ue5', label: 'Unreal Engine 5', short: 'UE5' },
  { id: 'unity', label: 'Unity', short: 'Unity' },
  { id: 'godot', label: 'Godot 4', short: 'Godot' },
];

/** `generateExport` with the UE plugin source given explicitly (`[]` leaves the Plugins/CombatForge/ files out). */
export function generateExportWith(
  target: ExportTarget,
  project: CombatProject,
  opts: ExportOptions | undefined,
  uePluginFiles: readonly UEPluginFile[],
): ExportFile[] {
  switch (target) {
    case 'ue5':
      // Pre-v3 files first (unchanged), then the CombatForge plugin's compiled data, scenarios and source.
      return [...exportUE5(project, opts), ...exportUE5Compiled(project, opts, uePluginFiles)];
    case 'unity':
      return exportUnity(project, opts);
    case 'godot':
      return exportGodot(project, opts);
    default:
      return [];
  }
}
