import { describe, expect, it } from 'vitest';
import { createDefaultProject, getPresetById } from '../../data/presets/defaultPresets';
import type { Vec3 } from '../../types/combat';
import { exportGodot, exportUE5, exportUnity, generateExport, type ExportFile } from './exporters';
import {
  BASIS_GODOT,
  BASIS_UE,
  BASIS_UNITY,
  buildMoveNaming,
  changeBasis,
  eulerXYZToMatrix,
  toGodotEuler,
  toGodotVector,
  toUERotator,
  toUEScale,
  toUEVector,
  toUnityEuler,
  toUnityVector,
  type Mat3,
} from './exportCommon';
import { csvField } from './exportUE5';
import { tokenizeLines } from './syntaxHighlight';

/** Minimal RFC 4180 parser for assertions. */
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

const byName = (files: ExportFile[], name: string) => {
  const f = files.find((x) => x.filename === name);
  if (!f) throw new Error(`missing ${name}: ${files.map((x) => x.filename).join(', ')}`);
  return f;
};
const close = (a: number, b: number, eps = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(eps);
const closeVec = (a: Vec3, b: Vec3, eps = 1e-6) => a.forEach((v, i) => close(v, b[i], eps));
const DEG = Math.PI / 180;

/** R = Ry·Rx·Rz from degrees [x, y, z] (Unity / Godot YXZ). */
function yxz([x, y, z]: Vec3): Mat3 {
  const [cx, sx, cy, sy, cz, sz] = [Math.cos(x * DEG), Math.sin(x * DEG), Math.cos(y * DEG), Math.sin(y * DEG), Math.cos(z * DEG), Math.sin(z * DEG)];
  const ry: Mat3 = [cy, 0, sy, 0, 1, 0, -sy, 0, cy];
  const rx: Mat3 = [1, 0, 0, 0, cx, -sx, 0, sx, cx];
  const rz: Mat3 = [cz, -sz, 0, sz, cz, 0, 0, 0, 1];
  const mul = (a: Mat3, b: Mat3) => {
    const o = new Array(9).fill(0) as Mat3;
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) o[r * 3 + c] += a[r * 3 + k] * b[k * 3 + c];
    return o;
  };
  return mul(mul(ry, rx), rz);
}

const SAMPLE_ROTATIONS: Vec3[] = [
  [0, 0, 0],
  [90, 0, 0],
  [0, 0, 90],
  [20, 35, -50],
  [-70, 10, 160],
  [45, 90, 0],
];

describe('UE5 export', () => {
  const project = createDefaultProject();
  const files = exportUE5(project);
  const moveCount = project.weapons.reduce((s, w) => s + w.moves.length, 0);

  it('emits header, csv, json and tags ini (first, in order), then the UE5 pipeline files', () => {
    expect(files.map((f) => f.filename)).toEqual([
      'CombatMoveData.h',
      'DT_CombatMoves.csv',
      'DT_CombatMoves.json',
      'DefaultGameplayTags.ini',
      'import_combatforge.py',
      'CombatNotifyStates.h',
      'CombatNotifyStates.cpp',
      'GA_CombatMove.h',
      'GA_CombatMove.cpp',
    ]);
  });

  it('header is a UE5 row struct', () => {
    const h = byName(files, 'CombatMoveData.h').content;
    expect(h).toContain('#pragma once');
    expect(h).toContain('#include "CoreMinimal.h"');
    expect(h).toContain('#include "Engine/DataTable.h"');
    expect(h).toContain('#include "GameplayTagContainer.h"');
    expect(h).toContain('#include "CombatMoveData.generated.h"');
    expect(h).toContain('USTRUCT(BlueprintType)');
    expect(h).toContain('UENUM(BlueprintType)');
    expect(h).toContain('GENERATED_BODY()');
    expect(h).toContain('struct FCombatMoveRow : public FTableRowBase');
    expect(h).toMatch(/FGameplayTag MoveTag;/);
    expect(h).toMatch(/FGameplayTagContainer Traits;/);
    expect(h).toContain('UPROPERTY(EditAnywhere, BlueprintReadOnly, Category="Combat")');
    expect(h).toContain('FName TargetMove;');
    expect(h).toContain('int32 CancelFrame');
    // the .generated.h include must be the last include
    const includes = [...h.matchAll(/#include "([^"]+)"/g)].map((m) => m[1]);
    expect(includes[includes.length - 1]).toBe('CombatMoveData.generated.h');
  });

  it('csv: --- header, one row per move, consistent columns, proper quoting', () => {
    const csv = byName(files, 'DT_CombatMoves.csv').content;
    const rows = parseCsv(csv);
    expect(rows[0][0]).toBe('---');
    expect(rows.length).toBe(moveCount + 1);
    for (const r of rows) expect(r.length).toBe(rows[0].length);
    const names = rows.slice(1).map((r) => r[0]);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toContain('Greatsword_Light1');
    const l1 = rows.find((r) => r[0] === 'Greatsword_Light1')!;
    const col = (n: string) => l1[rows[0].indexOf(n)];
    expect(col('MoveTag')).toBe('(TagName="Combat.Move.Greatsword.Light1")');
    expect(col('Windows')).toContain('(Type=Startup,StartFrame=0,EndFrame=19)');
    expect(col('NextCombos')).toContain('TargetMove="Greatsword_Light2"');
    expect(col('Knockback')).toBe('(X=250,Y=0,Z=40)');
    // quoting in the raw text: struct cells with quotes are wrapped and quotes doubled
    expect(csv).toContain('"(TagName=""Combat.Move.Greatsword.Light1"")"');
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('plain')).toBe('plain');
  });

  it('csv converts a known hitbox to UE space (cm, X-forward, Z-up)', () => {
    const rows = parseCsv(byName(files, 'DT_CombatMoves.csv').content);
    const l3 = rows.find((r) => r[0] === 'Greatsword_Light3')!;
    const hb = l3[rows[0].indexOf('Hitboxes')];
    // greatsword Light 3: capsule at [0, 0.9, 1.45], rot [90,0,0], scale [0.32, 1.4, 0.32]
    expect(hb).toContain('Location=(X=145,Y=0,Z=90)');
    expect(hb).toContain('Rotation=(Pitch=-90,Yaw=0,Roll=0)');
    expect(hb).toContain('Scale=(X=32,Y=32,Z=140)');
  });

  it('json parses with one Name-keyed row per move', () => {
    const rows = JSON.parse(byName(files, 'DT_CombatMoves.json').content) as { Name: string; MoveTag: { TagName: string } }[];
    expect(rows).toHaveLength(moveCount);
    expect(rows.every((r) => typeof r.Name === 'string' && r.MoveTag.TagName.startsWith('Combat.Move.'))).toBe(true);
  });

  it('gameplay tags ini lists every move tag', () => {
    const ini = byName(files, 'DefaultGameplayTags.ini').content;
    expect(ini).toContain('[/Script/GameplayTags.GameplayTagsSettings]');
    expect(ini).toContain('+GameplayTagList=(Tag="Combat.Move.Greatsword.Light1",DevComment=');
    expect(ini).toContain('+GameplayTagList=(Tag="Combat.Trait.HyperArmor"');
    expect(ini.match(/\+GameplayTagList=\(Tag="Combat\.Move\./g)!.length).toBe(moveCount);
  });

  it('naming is unique even with duplicate move names', () => {
    const p = createDefaultProject();
    p.weapons[0].moves[1].name = p.weapons[0].moves[0].name;
    const naming = buildMoveNaming(p.weapons);
    const rows = [...naming.values()].map((n) => n.rowName);
    const tags = [...naming.values()].map((n) => n.tag);
    expect(new Set(rows).size).toBe(rows.length);
    expect(new Set(tags).size).toBe(tags.length);
  });
});

describe('coordinate conversion', () => {
  it('positions: UE cm / Unity mirror X / Godot rotate 180° about Y', () => {
    // twin daggers right blade: character right = -X
    const p: Vec3 = [-0.22, 1.15, 1.15];
    closeVec(toUEVector(p), [115, 22, 115]);
    closeVec(toUnityVector(p), [0.22, 1.15, 1.15]);
    closeVec(toGodotVector(p), [0.22, 1.15, -1.15]);
  });

  it('UE scale semantics per shape', () => {
    expect(toUEScale('sphere', [0.5, 0, 0])).toEqual([50, 50, 50]);
    expect(toUEScale('capsule', [0.2, 1.0, 0.2])).toEqual([20, 20, 100]);
    expect(toUEScale('box', [1, 2, 3])).toEqual([300, 100, 200]);
  });

  it('Unity / Godot Euler angles rebuild the converted rotation matrix', () => {
    for (const r of SAMPLE_ROTATIONS) {
      const ours = eulerXYZToMatrix(r);
      const expectedUnity = changeBasis(ours, BASIS_UNITY);
      yxz(toUnityEuler(r)).forEach((v, i) => close(v, expectedUnity[i], 1e-6));
      const expectedGodot = changeBasis(ours, BASIS_GODOT);
      yxz(toGodotEuler(r)).forEach((v, i) => close(v, expectedGodot[i], 1e-6));
    }
    closeVec(toUnityEuler([0, 0, 90]), [0, 0, -90]);
  });

  it('UE FRotator rebuilds the converted rotation matrix', () => {
    for (const r of SAMPLE_ROTATIONS) {
      const expected = changeBasis(eulerXYZToMatrix(r), BASIS_UE);
      const { pitch, yaw, roll } = toUERotator(r);
      const [SP, CP, SY, CY, SR, CR] = [Math.sin(pitch * DEG), Math.cos(pitch * DEG), Math.sin(yaw * DEG), Math.cos(yaw * DEG), Math.sin(roll * DEG), Math.cos(roll * DEG)];
      // FRotationMatrix rows = local axes in world space = columns of our column-vector matrix
      const x: Vec3 = [CP * CY, CP * SY, SP];
      const y: Vec3 = [SR * SP * CY - CR * SY, SR * SP * SY + CR * CY, -SR * CP];
      const z: Vec3 = [-(CR * SP * CY + SR * SY), CY * SR - CR * SP * SY, CR * CP];
      closeVec(x, [expected[0], expected[3], expected[6]], 1e-6);
      closeVec(y, [expected[1], expected[4], expected[7]], 1e-6);
      closeVec(z, [expected[2], expected[5], expected[8]], 1e-6);
    }
  });
});

describe('Unity export', () => {
  const project = createDefaultProject();
  const files = exportUnity(project);

  it('emits ScriptableObjects, importer and one bundle per weapon', () => {
    expect(files.map((f) => f.filename)).toEqual([
      'CombatMoveData.cs',
      'CombatWeaponData.cs',
      'Editor/CombatForgeImporter.cs',
      'combatforge_greatsword.json',
      'combatforge_katana.json',
      'combatforge_twin_daggers.json',
    ]);
    const move = byName(files, 'CombatMoveData.cs').content;
    expect(move).toContain('[CreateAssetMenu(');
    expect(move).toContain('public class CombatMoveData : ScriptableObject');
    expect(move).toContain('[Serializable]');
    expect(move).toContain('public Vector3 position;');
    expect(byName(files, 'CombatWeaponData.cs').content).toContain('public List<CombatMoveData> moves');
    const importer = byName(files, 'Editor/CombatForgeImporter.cs').content;
    expect(importer).toContain('[MenuItem("Tools/CombatForge/Import JSON")]');
    expect(importer).toContain('JsonUtility.FromJson<WeaponBundle>');
    expect(importer).toContain('AssetDatabase.CreateAsset');
  });

  it('bundle JSON parses and mirrors X', () => {
    const bundle = JSON.parse(byName(files, 'combatforge_twin_daggers.json').content);
    expect(bundle.weaponId).toBe('wpn_twin_daggers');
    expect(bundle.moves).toHaveLength(project.weapons[2].moves.length);
    const right = bundle.moves[0].hitboxes[0];
    expect(right.position).toEqual({ x: 0.22, y: 1.15, z: 1.15 });
    expect(bundle.moves[0].windows[0]).toEqual({ type: 'Startup', startFrame: 0, endFrame: 5 });
  });
});

describe('Godot export', () => {
  const project = createDefaultProject();
  const files = exportGodot(project);
  const tres = files.filter((f) => f.language === 'tres');

  it('emits gd scripts, one .tres per move and json', () => {
    const moveCount = project.weapons.reduce((s, w) => s + w.moves.length, 0);
    expect(tres).toHaveLength(moveCount);
    expect(byName(files, 'combat/combat_move_data.gd').content).toMatch(/^# .*\nclass_name CombatMoveData\nextends Resource/);
    expect(byName(files, 'combat/combat_move_data.gd').content).toContain('@export var windows: Array[CombatFrameWindow]');
    JSON.parse(byName(files, 'combatforge_godot.json').content);
  });

  it('.tres files are valid Godot 4 text resources', () => {
    for (const f of tres) {
      expect(f.content.startsWith('[gd_resource type="Resource" script_class="CombatMoveData"')).toBe(true);
      expect(f.content).toContain('format=3]');
      expect(f.content).toContain('[ext_resource type="Script" path="res://combat/combat_move_data.gd" id="1_move"]');
      expect(f.content).toContain('[resource]');
      const steps = Number(/load_steps=(\d+)/.exec(f.content)![1]);
      const ext = (f.content.match(/^\[ext_resource /gm) ?? []).length;
      const sub = (f.content.match(/^\[sub_resource /gm) ?? []).length;
      expect(steps).toBe(ext + sub + 1);
      // every referenced SubResource is declared before [resource]
      const declared = new Set([...f.content.matchAll(/\[sub_resource type="Resource" id="([^"]+)"\]/g)].map((m) => m[1]));
      for (const m of f.content.matchAll(/SubResource\("([^"]+)"\)/g)) expect(declared.has(m[1])).toBe(true);
    }
  });

  it('.tres converts a known hitbox (gx = -x, gz = -z)', () => {
    const f = byName(files, 'combat/moves/twin_daggers_flurry_1.tres').content;
    expect(f).toContain('position = Vector3(0.22, 1.15, -1.15)');
    expect(f).toContain('move_id = &"mv_td_l1"');
    expect(f).toMatch(/windows = Array\[ExtResource\("2_window"\)\]\(\[SubResource\("Resource_win0"\)/);
  });
});

describe('generateExport', () => {
  it('is deterministic for every target', () => {
    for (const t of ['ue5', 'unity', 'godot'] as const) {
      expect(generateExport(t, createDefaultProject())).toEqual(generateExport(t, createDefaultProject()));
    }
  });

  it('respects the weapon scope', () => {
    const p = createDefaultProject();
    const csv = byName(generateExport('ue5', p, { weaponIds: ['wpn_katana'] }), 'DT_CombatMoves.csv').content;
    const rows = parseCsv(csv);
    expect(rows.length).toBe(p.weapons[1].moves.length + 1);
    expect(rows.slice(1).every((r) => r[0].startsWith('Katana_'))).toBe(true);
    const unity = generateExport('unity', p, { weaponIds: ['wpn_katana'] });
    expect(unity.filter((f) => f.language === 'json').map((f) => f.filename)).toEqual(['combatforge_katana.json']);
  });

  it('works for the blank preset', () => {
    const p = getPresetById('blank_project')!.build();
    for (const t of ['ue5', 'unity', 'godot'] as const) expect(generateExport(t, p).length).toBeGreaterThan(0);
  });
});

describe('syntax tokenizer', () => {
  it('highlights UE macros, keywords, strings and comments', () => {
    const lines = tokenizeLines('// c\nUPROPERTY(EditAnywhere)\nint32 X = 5; /* a\nb */ FString S = "x";', 'cpp');
    expect(lines[0][0]).toEqual({ kind: 'comment', text: '// c' });
    expect(lines[1][0]).toEqual({ kind: 'macro', text: 'UPROPERTY' });
    expect(lines[2].some((t) => t.kind === 'type' && t.text === 'int32')).toBe(true);
    expect(lines[2].some((t) => t.kind === 'number' && t.text === '5')).toBe(true);
    expect(lines[3][0].kind).toBe('comment');
    expect(lines[3].some((t) => t.kind === 'string' && t.text === '"x"')).toBe(true);
  });

  it('round-trips text for every exported language', () => {
    const p = createDefaultProject();
    for (const t of ['ue5', 'unity', 'godot'] as const) {
      for (const f of generateExport(t, p).slice(0, 6)) {
        const text = tokenizeLines(f.content, f.language)
          .map((l) => l.map((x) => x.text).join(''))
          .join('\n');
        expect(text).toBe(f.content.replace(/\r\n/g, '\n').replace(/\n$/, ''));
      }
    }
  });
});
