// @vitest-environment node
/**
 * Presentation golden: the CombatForge plugin's clock computes the studio's per-tick presentation (victim knockback /
 * launch / hit shake, attacker shake, hit flash, screen flash, FOV kick, rumble, camera shake) with the same formulas as
 * `buildFeelTimeline`. The fixture unreal/Fixtures/feel_showcase/presentation.cfpresent.jsonl was written by a real
 * UE 5.7 run of every feel_showcase move (hit and guarded, forced contacts against a dummy):
 *
 *   UnrealEditor-Cmd <host>.uproject -run=CombatForgeScenario -Data=<feel_showcase CombatForgeData.cfue>
 *       -Present=unreal/Fixtures/feel_showcase/presentation.cfpresent.jsonl -unattended -nullrhi -nosplash -nopause
 *
 * (run-golden.sh does it too). Units: victim offset / shakes in cm, UE axes (X = studio z, Y = -studio x, Z = studio y);
 * camera shake in the studio's units (m, rad).
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { getPresetById } from '../data/presets/defaultPresets';
import { computeExportId } from '../features/exporters/ueData';
import { buildFeelTimeline, predictContacts, type FeelTick } from '../lib/feelTimeline';
import type { Vec3 } from '../types/combat';

const FIXTURE = path.resolve(__dirname, '../../unreal/Fixtures/feel_showcase/presentation.cfpresent.jsonl');

interface Row {
  move: string;
  blocked: boolean;
  tick: number;
  phase: string;
  vo: Vec3;
  vs: Vec3;
  as: Vec3;
  fl: number;
  sf: number;
  fov: number;
  ru: number;
  tr: number;
  co: Vec3;
  cr: Vec3;
}

/** Studio meters (three.js axes) to UE cm. */
const ue = (v: Vec3): Vec3 => [v[2] * 100, -v[0] * 100, v[1] * 100];

function close(a: number, b: number, tol: number): boolean {
  return Math.abs(a - b) <= tol;
}

function diffs(row: Row, tk: FeelTick): string[] {
  const out: string[] = [];
  const vec = (name: string, got: Vec3, want: Vec3, tol: number) => {
    for (let i = 0; i < 3; i++) if (!close(got[i], want[i], tol)) out.push(`${name}[${i}] ${got[i]} != ${want[i]}`);
  };
  const num = (name: string, got: number, want: number, tol: number) => {
    if (!close(got, want, tol)) out.push(`${name} ${got} != ${want}`);
  };
  // cm values: the compiled data rounds cm to 0.001 (knockback, launch, shake peaks)
  vec('victimOffsetCm', row.vo, ue(tk.victim.offset), 0.01);
  vec('victimShakeCm', row.vs, ue(tk.victim.shake), 0.01);
  vec('attackerShakeCm', row.as, ue(tk.attackerShake), 0.01);
  if (row.phase !== tk.victim.phase) out.push(`phase ${row.phase} != ${tk.victim.phase}`);
  // intensities are rounded to 1e-4 in the data
  num('hitFlash', row.fl, tk.victim.flash, 1e-3);
  num('screenFlash', row.sf, tk.camera.screenFlash.opacity, 1e-3);
  num('fovKickDeg', row.fov, tk.camera.fovKickDeg, 1e-2);
  num('rumble', row.ru, tk.camera.rumble, 1e-3);
  num('trauma', row.tr, tk.camera.shake.trauma, 1e-3);
  vec('cameraOffsetM', row.co, tk.camera.shake.offset, 1e-4);
  vec('cameraRotationRad', row.cr, tk.camera.shake.rotation, 1e-4);
  return out;
}

describe.runIf(existsSync(FIXTURE))('presentation golden: studio buildFeelTimeline == UE 5.7 plugin clock (feel_showcase)', () => {
  const p = getPresetById('feel_showcase')!.build();
  const lines = existsSync(FIXTURE) ? readFileSync(FIXTURE, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  const header = lines[0] ?? {};
  const rows = lines.slice(1) as Row[];

  it('was recorded by UE 5.7 from the current feel_showcase export', () => {
    expect(header.format).toBe('combatforge.presentation.v1');
    expect(header.engine).toMatch(/^UE 5\.7/);
    expect(header.exportId, 'stale presentation fixture: regenerate it (see the header of this file)').toBe(computeExportId(p));
  });

  const moves = p.weapons.flatMap((w) => w.moves);
  for (const move of moves) {
    for (const blocked of [false, true]) {
      it(`${move.id} ${blocked ? 'guarded' : 'hit'}`, () => {
        const mine = rows.filter((r) => r.move === move.id && r.blocked === blocked).sort((a, b) => a.tick - b.tick);
        expect(mine.length, 'move missing from the fixture').toBeGreaterThan(0);
        const tl = buildFeelTimeline(move, predictContacts(move, { blocked }), { feel: p.feelOptions });
        // the plugin records until everything settled; past its last row the studio must be settled too (that row holds)
        const problems: string[] = [];
        for (const tk of tl.ticks) {
          const row = mine[Math.min(tk.tick, mine.length - 1)];
          for (const d of diffs(row, tk)) problems.push(`tick ${tk.tick}: ${d}`);
          if (problems.length > 12) break;
        }
        expect(problems).toEqual([]);
        // and something actually moved: a hit with a reaction displaces the victim, every contact kicks the camera
        if (tl.contacts.length) expect(mine.some((r) => r.tr > 0)).toBe(true);
      });
    }
  }
});
