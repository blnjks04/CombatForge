// @vitest-environment node
/**
 * Golden traces: what the studio predicts for a scenario (src/lib/engineTrace, built on `buildFeelTimeline`) must equal
 * what the CombatForge plugin's 60 Hz clock recorded in a real Unreal Engine 5.7 run of the same scenario.
 *
 * The fixtures live in unreal/Fixtures/feel_showcase/: `<name>.cfscenario.json` (input) and `<name>.cftrace.jsonl`
 * (the trace UE wrote). Every scenario of GOLDEN_SCENARIOS below needs both files.
 *
 * Regenerate (after a change to the feel_showcase preset, the compiler or the clock), see unreal/Fixtures/README.md:
 *   1. CF_UE_FIXTURE_DIR=unreal/Fixtures/feel_showcase npx vitest run src/test/ue5Golden.test.ts
 *      (writes CombatForgeData.cfue + the scenarios; the .cfue is not checked in)
 *   2. bash unreal/Fixtures/run-golden.sh "<UE 5.7 folder>" "<project.uproject with the plugin>"
 *      (runs -run=CombatForgeScenario per scenario and writes the .cftrace.jsonl files next to them)
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { getPresetById } from '../data/presets/defaultPresets';
import { UE_DATA_FILENAME, computeExportId, generateUEDataFile } from '../features/exporters/ueData';
import { UE_DAMAGE_FILENAME, generateDamageExpectationsFile } from '../features/exporters/ueDamage';
import { UE_GEOMETRY_FILENAME, generateGeometryExpectationsFile } from '../features/exporters/ueGeometry';
import { compareEngineTrace } from '../lib/engineTrace/compare';
import { parseEngineTrace } from '../lib/engineTrace/parse';
import { predictScenarioTrace, scenarioFromRoute } from '../lib/engineTrace/scenario';
import type { TraceEvent, TraceScenario } from '../lib/engineTrace/schema';
import type { CombatProject } from '../types/combat';

const FIXTURE_DIR = path.resolve(__dirname, '../../unreal/Fixtures/feel_showcase');

interface GoldenScenario {
  file: string;
  scenario: TraceScenario;
}

/** The golden set: chains through links (rules 1-10), block, whiff, slow multi-hit, launch, geometry contacts. */
export function goldenScenarios(p: CombatProject): GoldenScenario[] {
  const exportId = computeExportId(p);
  const route = (file: string, moveIds: string[], victim: TraceScenario['victim']['mode'], contacts: TraceScenario['contacts'] = 'forced') => ({
    file,
    scenario: scenarioFromRoute(p, { moveIds, victim, contacts, exportId, name: file }),
  });
  return [
    route('chain_hit', ['mv_fs_l1', 'mv_fs_l2', 'mv_fs_l3', 'mv_fs_finisher'], 'hit'),
    route('whirl_route_hit', ['mv_fs_l1', 'mv_fs_l2', 'mv_fs_l3', 'mv_fs_whirl'], 'hit'),
    route('launch_route_hit', ['mv_fs_l1', 'mv_fs_l2', 'mv_fs_launcher', 'mv_fs_finisher'], 'hit'),
    route('step_route_hit', ['mv_fs_step', 'mv_fs_lunge', 'mv_fs_l2', 'mv_fs_l3'], 'hit'),
    route('light1_block', ['mv_fs_l1'], 'block'),
    route('heavy_block', ['mv_fs_heavy'], 'block'),
    route('heavy_whiff', ['mv_fs_heavy'], 'absent'),
    route('whirl_hit', ['mv_fs_whirl'], 'hit'),
    route('light12_geometry', ['mv_fs_l1', 'mv_fs_l2'], 'hit', 'geometry'),
    // geometry contacts along the showcase routes: chain carry (G6), the victim sliding under knockback (G4, G13), whirl's
    // second hit tested against the moved victim, launch height, the step's warp / lunge
    route('chain_geometry', ['mv_fs_l1', 'mv_fs_l2', 'mv_fs_l3', 'mv_fs_finisher'], 'hit', 'geometry'),
    route('whirl_geometry', ['mv_fs_l1', 'mv_fs_l2', 'mv_fs_l3', 'mv_fs_whirl'], 'hit', 'geometry'),
    route('launch_geometry', ['mv_fs_l1', 'mv_fs_l2', 'mv_fs_launcher', 'mv_fs_finisher'], 'hit', 'geometry'),
    route('step_geometry', ['mv_fs_step', 'mv_fs_lunge', 'mv_fs_l2', 'mv_fs_l3'], 'hit', 'geometry'),
  ];
}

const project = () => getPresetById('feel_showcase')!.build();

/** Events without `t` (engine real time) and frame samples, as plain objects. */
function comparable(events: readonly TraceEvent[]): Record<string, unknown>[] {
  return events
    .filter((e) => e.type !== 'frame')
    .map((e) => {
      const { t: _t, ...rest } = e as TraceEvent & { t?: number };
      return JSON.parse(JSON.stringify(rest)) as Record<string, unknown>;
    });
}

describe('golden traces: studio prediction == UE 5.7 plugin trace (feel_showcase)', () => {
  const p = project();
  const exportId = computeExportId(p);
  for (const g of goldenScenarios(p)) {
    const tracePath = path.join(FIXTURE_DIR, `${g.file}.cftrace.jsonl`);
    it.runIf(existsSync(tracePath))(g.file, () => {
      const parsed = parseEngineTrace(readFileSync(tracePath, 'utf8'));
      expect(parsed.problems.filter((x) => x.severity === 'error')).toEqual([]);
      const trace = parsed.trace!;
      expect(trace.header.engine).toMatch(/^UE 5\.7/);
      expect(trace.header.exportId, `stale fixture ${g.file}: regenerate it (see the header of this file)`).toBe(exportId);
      const report = compareEngineTrace(p, trace, { scenario: g.scenario, expectedExportId: exportId, lines: parsed.lines });
      expect(report.summary.worst, report.text).toEqual([]);
      expect(report.ok, report.text).toBe(true);
      if (g.scenario.contacts === 'forced') {
        // forced contacts: the whole event list is the prediction, event for event
        const predicted = predictScenarioTrace(p, g.scenario, { exportId });
        expect(predicted.ok).toBe(true);
        expect(comparable(trace.events)).toEqual(comparable(predicted.trace!.events));
      }
    });
  }

  it('every golden scenario has a checked-in scenario file equal to the generated one', () => {
    for (const g of goldenScenarios(p)) {
      const file = path.join(FIXTURE_DIR, `${g.file}.cfscenario.json`);
      if (!existsSync(file)) continue;
      expect(JSON.parse(readFileSync(file, 'utf8')), g.file).toEqual(JSON.parse(JSON.stringify(g.scenario)));
    }
  });
});

describe.runIf(!!process.env.CF_UE_FIXTURE_DIR)('writes the plugin test inputs (CF_UE_FIXTURE_DIR)', () => {
  it('feel_showcase CombatForgeData.cfue + golden scenarios + damage + geometry expectations', () => {
    const dir = path.resolve(process.env.CF_UE_FIXTURE_DIR!);
    mkdirSync(dir, { recursive: true });
    const p = project();
    writeFileSync(path.join(dir, UE_DATA_FILENAME), generateUEDataFile(p));
    writeFileSync(path.join(dir, UE_DAMAGE_FILENAME), generateDamageExpectationsFile(p));
    writeFileSync(path.join(dir, UE_GEOMETRY_FILENAME), generateGeometryExpectationsFile());
    for (const g of goldenScenarios(p)) writeFileSync(path.join(dir, `${g.file}.cfscenario.json`), `${JSON.stringify(g.scenario, null, 2)}\n`);
  });
});
