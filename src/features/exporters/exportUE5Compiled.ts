/**
 * Files of the UE5 export that the CombatForge plugin reads (Phase 5). They are appended AFTER the pre-v3 UE5 files
 * (`exportUE5`, unchanged), so the DataTable / notify / GAS workflow keeps working as before:
 *
 * - `CombatForgeData.cfue`: the compiled data (format `combatforge.ue.v1`, see ./ueData.ts) that the plugin's 60 Hz
 *   combat clock runs on (Project Settings > Plugins > CombatForge > Data File Path, or import it as an asset).
 * - `Scenarios/<route>.cfscenario.json`: one `combatforge.scenario.v1` per combo route of the exported weapons (forced
 *   contacts, hit dummy), for the plugin's headless runner (`-run=CombatForgeScenario`). Routes whose chain the studio
 *   cannot play (a missing link or a link that can never be taken) are left out.
 * - `Plugins/CombatForge/...`: the plugin's source (unreal/CombatForge, bundled by unreal/tools/sync-plugin-bundle.mjs).
 *   Copy the folder into the project's Plugins/ and build; it is the same for every project.
 *
 * The plugin source (~320 KB) is passed in rather than imported here, so the web app can load it lazily (only when the
 * UE5 export is shown) while `exporters.ts` / the MCP tools pass `UE_PLUGIN_FILES` synchronously.
 */
import type { CombatProject } from '../../types/combat';
import { scenarioFromRoute, validateScenario } from '../../lib/engineTrace/scenario';
import type { ExportFile, ExportOptions } from './exportCommon';
import { computeExportId, generateUEDataFile, UE_DATA_FILENAME } from './ueData';
import type { UEPluginFile } from './uePluginBundle';

export const UE_SCENARIO_DIR = 'Scenarios';
export const UE_PLUGIN_DIR = 'Plugins/CombatForge';

function pluginLanguage(p: string): ExportFile['language'] {
  if (/\.(h|cpp)$/.test(p)) return 'cpp';
  if (p.endsWith('.cs')) return 'csharp';
  if (p.endsWith('.py')) return 'python';
  if (p.endsWith('.uplugin')) return 'json';
  if (p.endsWith('.ini')) return 'ini';
  return 'text';
}

/** The plugin's source files, under Plugins/CombatForge/. */
export function generateUEPluginFiles(pluginFiles: readonly UEPluginFile[]): ExportFile[] {
  return pluginFiles.map((f) => ({
    filename: `${UE_PLUGIN_DIR}/${f.path}`,
    language: pluginLanguage(f.path),
    mime: f.path.endsWith('.uplugin') ? 'application/json' : 'text/plain',
    content: f.content,
    description: `CombatForge UE plugin source (${f.path})`,
  }));
}

/** Safe file stem for a route id. */
function stem(id: string): string {
  const s = id.toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
  return s || 'route';
}

/** Scenario files (one per playable combo route of the exported weapons). */
export function generateUEScenarioFiles(project: CombatProject, opts?: ExportOptions): ExportFile[] {
  const exportId = computeExportId(project, opts);
  const weapons = opts?.weaponIds ? project.weapons.filter((w) => opts.weaponIds!.includes(w.id)) : project.weapons;
  const used = new Set<string>();
  const files: ExportFile[] = [];
  for (const w of weapons) {
    for (const route of w.comboRoutes ?? []) {
      if (route.moveIds.length === 0) continue;
      let scenario;
      try {
        scenario = scenarioFromRoute(project, { routeId: route.id, exportId, victim: 'hit', contacts: 'forced' });
      } catch {
        continue;
      }
      if (!validateScenario(scenario, project, { expectedExportId: exportId }).ok) continue;
      let name = stem(route.id);
      for (let n = 2; used.has(name); n++) name = `${stem(route.id)}_${n}`;
      used.add(name);
      files.push({
        filename: `${UE_SCENARIO_DIR}/${name}.cfscenario.json`,
        language: 'json',
        mime: 'application/json',
        content: `${JSON.stringify(scenario, null, 2)}\n`,
        description: `Scenario "${route.name}" for the CombatForge plugin's headless runner (-run=CombatForgeScenario)`,
      });
    }
  }
  return files;
}

/**
 * The plugin's files of a UE5 export: compiled data, the route scenarios, then the plugin source (`pluginFiles`, normally
 * `UE_PLUGIN_FILES`; an empty list leaves the source out, e.g. while the web app is still loading it).
 */
export function exportUE5Compiled(project: CombatProject, opts: ExportOptions | undefined, pluginFiles: readonly UEPluginFile[]): ExportFile[] {
  return [
    {
      filename: UE_DATA_FILENAME,
      language: 'json',
      mime: 'application/json',
      content: generateUEDataFile(project, opts),
      description: 'Compiled data (combatforge.ue.v1) for the CombatForge UE plugin: 60 Hz clock, GAS, traces',
    },
    ...generateUEScenarioFiles(project, opts),
    ...generateUEPluginFiles(pluginFiles),
  ];
}
