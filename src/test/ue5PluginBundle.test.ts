// @vitest-environment node
/**
 * The plugin source shipped in the web UE5 export (src/features/exporters/uePluginBundle.ts) must equal
 * unreal/CombatForge on disk. When this fails, run `node unreal/tools/sync-plugin-bundle.mjs`.
 */
import { describe, expect, it } from 'vitest';
import { UE_PLUGIN_FILES } from '../features/exporters/uePluginBundle';
import { generateExport } from '../features/exporters/exporters';
import { getPresetById } from '../data/presets/defaultPresets';
// @ts-expect-error plain ESM helper without type declarations
import { readPluginFiles } from '../../unreal/tools/sync-plugin-bundle.mjs';

describe('UE plugin bundle', () => {
  it('equals unreal/CombatForge on disk (run node unreal/tools/sync-plugin-bundle.mjs)', () => {
    const disk = readPluginFiles() as { path: string; content: string }[];
    expect(UE_PLUGIN_FILES.map((f) => f.path)).toEqual(disk.map((f) => f.path));
    for (const f of disk) expect(UE_PLUGIN_FILES.find((x) => x.path === f.path)?.content, f.path).toBe(f.content);
  });

  it('has the runtime and editor modules, no build products', () => {
    const paths = UE_PLUGIN_FILES.map((f) => f.path);
    expect(paths).toContain('CombatForge.uplugin');
    expect(paths).toContain('Source/CombatForge/CombatForge.Build.cs');
    expect(paths).toContain('Source/CombatForgeEditor/CombatForgeEditor.Build.cs');
    expect(paths).toContain('Content/Python/combatforge_montages.py');
    expect(paths.some((p) => /Binaries|Intermediate|Saved/.test(p))).toBe(false);
    const plugin = JSON.parse(UE_PLUGIN_FILES.find((f) => f.path === 'CombatForge.uplugin')!.content);
    expect(plugin.Modules.map((m: { Name: string; Type: string }) => [m.Name, m.Type])).toEqual([
      ['CombatForge', 'Runtime'],
      ['CombatForgeEditor', 'Editor'],
    ]);
  });

  it('ships in the UE5 export under Plugins/CombatForge/', () => {
    const files = generateExport('ue5', getPresetById('feel_showcase')!.build());
    const plugin = files.filter((f) => f.filename.startsWith('Plugins/CombatForge/'));
    expect(plugin).toHaveLength(UE_PLUGIN_FILES.length);
    expect(plugin.find((f) => f.filename.endsWith('CombatForgeSim.h'))?.language).toBe('cpp');
  });
});
