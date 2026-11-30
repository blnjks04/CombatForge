import { describe, expect, it } from 'vitest';
import { PROJECT_PRESETS, getPresetById } from '../data/presets/defaultPresets';
import { EXPORT_TARGETS, generateExport, type ExportFile } from '../features/exporters/exporters';

/** Minimal RFC 4180 parser (quoted cells may contain commas, quotes and newlines). */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/** Strips // and /* *\/ comments and string literals so bracket counting only sees code. */
function codeOnly(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '')
    .replace(/"(?:\\.|[^"\\])*"/g, '""');
}
const count = (s: string, ch: string) => s.split(ch).length - 1;
const file = (files: ExportFile[], name: string) => {
  const f = files.find((x) => x.filename === name);
  if (!f) throw new Error(`missing ${name}: ${files.map((x) => x.filename).join(', ')}`);
  return f;
};

const TARGETS = EXPORT_TARGETS.map((t) => t.id);

describe('exporters: every target × every preset', () => {
  it('exposes the three targets', () => {
    expect(TARGETS).toEqual(['ue5', 'unity', 'godot']);
  });

  for (const preset of PROJECT_PRESETS) {
    describe(`preset ${preset.id}`, () => {
      const project = preset.build();
      const moveCount = project.weapons.reduce((s, w) => s + w.moves.length, 0);

      for (const target of TARGETS) {
        it(`${target}: deterministic, non-empty, unique filenames, JSON parses`, () => {
          const a = generateExport(target, preset.build());
          const b = generateExport(target, preset.build());
          if (preset.id !== 'blank_project') expect(a).toEqual(b); // the blank preset uses random ids by design
          expect(a.length).toBeGreaterThan(0);
          expect(new Set(a.map((f) => f.filename)).size).toBe(a.length);
          for (const f of a) {
            expect(f.content.trim().length).toBeGreaterThan(0);
            expect(f.mime.length).toBeGreaterThan(0);
            expect(f.content).not.toMatch(/\bundefined\b|\bNaN\b|\[object Object\]/);
            if (f.language === 'json') expect(() => JSON.parse(f.content)).not.toThrow();
          }
        });
      }

      it('ue5: CSV has the --- header and one row per move, header braces balance', () => {
        const files = generateExport('ue5', project);
        const rows = parseCsv(file(files, 'DT_CombatMoves.csv').content).filter((r) => r.some((c) => c !== ''));
        expect(rows[0][0]).toBe('---');
        expect(rows.length - 1).toBe(moveCount);
        expect(JSON.parse(file(files, 'DT_CombatMoves.json').content)).toHaveLength(moveCount);
        const h = codeOnly(file(files, 'CombatMoveData.h').content);
        expect(count(h, '{')).toBe(count(h, '}'));
        expect(count(h, '(')).toBe(count(h, ')'));
        expect(count(h, '{')).toBeGreaterThan(2);
        expect(file(files, 'CombatMoveData.h').content).toMatch(/struct\s+\w+\s*:\s*public FTableRowBase/);
      });

      it('unity: C# classes are declared and braces balance, one bundle per weapon', () => {
        const files = generateExport('unity', project);
        const cs = files.filter((f) => f.filename.endsWith('.cs'));
        expect(cs.map((f) => f.filename)).toEqual(['CombatMoveData.cs', 'CombatWeaponData.cs', 'Editor/CombatForgeImporter.cs']);
        expect(file(files, 'CombatMoveData.cs').content).toContain('public class CombatMoveData : ScriptableObject');
        expect(file(files, 'CombatWeaponData.cs').content).toContain('public class CombatWeaponData : ScriptableObject');
        expect(file(files, 'Editor/CombatForgeImporter.cs').content).toContain('public static class CombatForgeImporter');
        for (const f of cs) {
          const code = codeOnly(f.content);
          expect(count(code, '{')).toBe(count(code, '}'));
        }
        const bundles = files.filter((f) => f.language === 'json');
        expect(bundles).toHaveLength(project.weapons.length);
        const bundleMoves = bundles.reduce((s, f) => s + (JSON.parse(f.content) as { moves: unknown[] }).moves.length, 0);
        expect(bundleMoves).toBe(moveCount);
      });

      it('godot: one valid .tres per move plus class scripts', () => {
        const files = generateExport('godot', project);
        const tres = files.filter((f) => f.filename.endsWith('.tres'));
        expect(tres).toHaveLength(moveCount);
        for (const f of tres) {
          expect(f.content.startsWith('[gd_resource ')).toBe(true);
          expect(f.content).toContain('[resource]');
          expect(f.filename).toMatch(/^combat\/moves\/[a-z][a-z0-9_]*\.tres$/);
        }
        const gd = files.filter((f) => f.filename.endsWith('.gd'));
        expect(gd.length).toBeGreaterThanOrEqual(1);
        for (const f of gd) expect(f.content).toMatch(/^class_name \w+$/m);
      });
    });
  }
});

describe('exporters: coordinate conversion of a known hitbox', () => {
  // Twin Daggers "Flurry 2" right blade: capsule at [-0.25, 1.2, 1.15], rotation [0,0,90], scale [0.14, 0.5, 0.14]
  const project = getPresetById('twin_daggers_only')!.build();

  it('UE5: cm, X = z, Y = -x, Z = y', () => {
    const rows = parseCsv(file(generateExport('ue5', project), 'DT_CombatMoves.csv').content);
    const row = rows.find((r) => r[0] === 'TwinDaggers_Flurry2')!;
    expect(row).toBeDefined();
    const hb = row[rows[0].indexOf('Hitboxes')];
    expect(hb).toContain('Location=(X=115,Y=25,Z=120)');
    expect(hb).toContain('Scale=(X=14,Y=14,Z=50)');
  });

  it('Unity: meters, x mirrored', () => {
    const bundle = JSON.parse(file(generateExport('unity', project), 'combatforge_twin_daggers.json').content);
    const m = bundle.moves.find((x: { moveId?: string; id?: string }) => (x.moveId ?? x.id) === 'mv_td_l2');
    expect(m).toBeDefined();
    expect(m.hitboxes[0].position).toEqual({ x: 0.25, y: 1.2, z: 1.15 });
  });

  it('Godot: meters, x and z negated', () => {
    const f = file(generateExport('godot', project), 'combat/moves/twin_daggers_flurry_2.tres').content;
    expect(f).toContain('position = Vector3(0.25, 1.2, -1.15)');
  });
});
