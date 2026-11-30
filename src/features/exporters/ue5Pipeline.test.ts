import { describe, expect, it } from 'vitest';
import { createDefaultProject, getPresetById } from '../../data/presets/defaultPresets';
import { createFeedbackCue, createHitbox } from '../../lib/factories';
import type { CombatProject, MoveData } from '../../types/combat';
import { exportUE5, generateExport, type ExportFile } from './exporters';
import { buildMoveNaming } from './exportCommon';
import { buildPipelineMoves, defaultMontagePath, framesToSecondsUE, rangeSecondsUE, type HitboxNotify, type PipelineMove } from './exportUE5Pipeline';
import { tokenizeLines } from './syntaxHighlight';

const byName = (files: ExportFile[], name: string) => {
  const f = files.find((x) => x.filename === name);
  if (!f) throw new Error(`missing ${name}: ${files.map((x) => x.filename).join(', ')}`);
  return f;
};
const py = (p: CombatProject, opts?: { weaponIds: string[] }) => byName(exportUE5(p, opts), 'import_combatforge.py').content;

/** Extracts CF_DATA_JSON = """...""" and undoes the Python escapes the generator uses (\\ and \"). */
function embeddedMoves(script: string): PipelineMove[] {
  const m = /^CF_DATA_JSON = """\n([\s\S]*?)\n"""$/m.exec(script);
  if (!m) throw new Error('CF_DATA_JSON literal not found');
  return JSON.parse(m[1].replace(/\\(["\\])/g, '$1')) as PipelineMove[];
}

/** Minimal RFC 4180 parser. */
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

/** CSV hitbox cells of a row: [{Location, Rotation, Scale}] numbers. */
function csvHitboxes(csv: string, rowName: string) {
  const rows = parseCsv(csv);
  const cell = rows.find((r) => r[0] === rowName)![rows[0].indexOf('Hitboxes')];
  const nums = (s: string) => s.split(',').map((kv) => Number(kv.split('=')[1]));
  return [...cell.matchAll(/Location=\(([^)]*)\),Rotation=\(([^)]*)\),Scale=\(([^)]*)\)/g)].map((m) => {
    const [lx, ly, lz] = nums(m[1]);
    const [pitch, yaw, roll] = nums(m[2]);
    const [sx, sy, sz] = nums(m[3]);
    return { loc: { X: lx, Y: ly, Z: lz }, rot: { Pitch: pitch, Yaw: yaw, Roll: roll }, scale: { X: sx, Y: sy, Z: sz } };
  });
}

/** Strips comments and string literals so bracket counting only sees code. */
const codeOnly = (src: string) =>
  src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '')
    .replace(/"(?:\\.|[^"\\])*"/g, '""');
const count = (s: string, ch: string) => s.split(ch).length - 1;

const findMove = (p: CombatProject, id: string): MoveData => p.weapons.flatMap((w) => w.moves).find((m) => m.id === id)!;

describe('import_combatforge.py', () => {
  const project = createDefaultProject();
  const files = exportUE5(project);
  const script = byName(files, 'import_combatforge.py').content;
  const moves = embeddedMoves(script);

  it('is an Unreal Editor Python script with a CONFIG block', () => {
    expect(byName(files, 'import_combatforge.py').language).toBe('python');
    expect(script).toMatch(/^import json$/m);
    expect(script).toMatch(/^import unreal$/m);
    expect(script).toContain('# CONFIG');
    for (const key of ['DATA_TABLE_PATH = "/Game/Combat/Data/DT_CombatMoves"', 'REIMPORT_DATA_TABLE = True', 'CPP_MODULE_NAME = ', 'DRY_RUN = False', 'TRACK_PREFIX = "CF_"', 'JSON_PATH_OVERRIDE = ""']) {
      expect(script).toContain(key);
    }
    expect(script).toContain('os.path.dirname(os.path.abspath(script))');
    expect(script).toContain('unreal.DataTableFunctionLibrary.fill_data_table_from_json_file(table, json_path)');
    expect(script).toContain('"/Script/{}.{}".format(CPP_MODULE_NAME, class_name)');
    expect(script).toContain('unreal.ScopedEditorTransaction(');
    expect(script).toContain('unreal.ScopedSlowTask(');
    expect(script).toContain('unreal.EditorAssetLibrary.save_loaded_asset(');
    expect(script).toContain('MOVES = json.loads(CF_DATA_JSON)');
    expect(script).not.toMatch(/\t/); // Python indentation: spaces only
  });

  it('embeds every move (DataTable row order) as parseable JSON', () => {
    const rows = (JSON.parse(byName(files, 'DT_CombatMoves.json').content) as { Name: string }[]).map((r) => r.Name);
    expect(moves.map((m) => m.row)).toEqual(rows);
    expect(moves).toEqual(buildPipelineMoves(project.weapons));
    const total = moves.reduce((s, m) => s + m.notifies.length, 0);
    expect(script).toContain(`# Moves (${moves.length}, ${total} notifies):`);
  });

  it('times are frame / 60.0 (start) and (end - start + 1) / 60.0 (duration)', () => {
    expect(script).toContain('FPS = 60.0');
    expect(script).toMatch(/def frame_to_seconds\(frame\):\n {4}"""[^\n]*"""\n {4}return frame \/ 60\.0\n/);
    expect(script).toMatch(/def range_seconds\(start_frame, end_frame\):\n {4}"""[^\n]*"""\n {4}return \(end_frame - start_frame \+ 1\) \/ 60\.0\n/);
    expect(script).toContain('frame_to_seconds(item["startFrame"]), range_seconds(item["startFrame"], item["endFrame"])');
    // Greatsword Light 1: active 20-25 -> 0.3333 s + 0.1 s
    const l1 = moves.find((m) => m.row === 'Greatsword_Light1')!;
    const active = l1.notifies.find((n) => n.kind === 'window' && n.windowType === 'Active')!;
    expect(active).toMatchObject({ startFrame: 20, endFrame: 25, track: 'Win_Active', tag: 'Combat.Window.Active' });
    expect(framesToSecondsUE(active.startFrame)).toBe(20 / 60);
    expect(rangeSecondsUE(20, 25)).toBe(6 / 60);
    const hb = l1.notifies.find((n) => n.kind === 'hitbox')!;
    expect([hb.startFrame, (hb as HitboxNotify).endFrame]).toEqual([20, 25]);
    // every window of the move is mapped (incl. startup / recovery / cancels)
    expect(l1.notifies.filter((n) => n.kind === 'window').map((n) => (n.kind === 'window' ? n.windowType : '')).sort()).toEqual(
      ['Active', 'AttackCancel', 'DodgeCancel', 'Recovery', 'Startup'],
    );
  });

  it('removes only CF_ tracks before placing notifies', () => {
    const body = /def remove_cf_tracks\(montage\):[\s\S]*?\n {4}return removed\n/.exec(script)![0];
    expect(body).toContain('if name.startswith(TRACK_PREFIX):');
    expect(body).toContain('unreal.AnimationLibrary.remove_animation_notify_track(montage, name)');
    expect(script.split('remove_animation_notify_track(').length - 1).toBe(1);
    expect(script).toContain('unreal.AnimationLibrary.get_animation_notify_track_names(montage)');
    expect(script).toContain('unreal.AnimationLibrary.add_animation_notify_track(montage, name,');
    expect(script).toContain('unreal.AnimationLibrary.add_animation_notify_state_event(');
    expect(script).toContain('unreal.AnimationLibrary.add_animation_notify_event(');
    // notifies are only placed on tracks the script creates (TRACK_PREFIX + plan track)
    expect(script).toContain('TRACK_PREFIX + item["track"]');
    for (const m of moves) for (const n of m.notifies) expect(m.tracks.map((t) => t.name)).toContain(n.track);
  });

  it('uses the default montage path rule unless ueMontagePath is set', () => {
    const naming = buildMoveNaming(project.weapons);
    for (const w of project.weapons) {
      for (const mv of w.moves) {
        const row = naming.get(mv.id)!.rowName;
        const plan = moves.find((m) => m.row === row)!;
        expect(plan.montage).toBe(defaultMontagePath(row));
        expect(plan.explicitMontage).toBe(false);
      }
    }
    expect(defaultMontagePath('Greatsword_Light1')).toBe('/Game/Combat/Montages/AM_Greatsword_Light1');

    const p = createDefaultProject();
    findMove(p, 'mv_gs_l1').ueMontagePath = '  /Game/Anims/GS/AM_Swing_A  ';
    findMove(p, 'mv_gs_l2').ueMontagePath = '   ';
    const custom = embeddedMoves(py(p));
    expect(custom.find((m) => m.row === 'Greatsword_Light1')).toMatchObject({ montage: '/Game/Anims/GS/AM_Swing_A', explicitMontage: true });
    expect(custom.find((m) => m.row === 'Greatsword_Light2')).toMatchObject({ montage: '/Game/Combat/Montages/AM_Greatsword_Light2', explicitMontage: false });
  });

  it('hitbox notify values equal the DataTable CSV (cm, UE axes, FRotator, size semantics)', () => {
    const csv = byName(files, 'DT_CombatMoves.csv').content;
    for (const row of ['Greatsword_Light3', 'TwinDaggers_Flurry2', 'TwinDaggers_SpinFlurry', 'Katana_Light1']) {
      const plan = moves.find((m) => m.row === row)!.notifies.filter((n): n is HitboxNotify => n.kind === 'hitbox');
      const ref = csvHitboxes(csv, row);
      expect(plan).toHaveLength(ref.length);
      plan.forEach((h, i) => {
        expect(h.offset).toEqual(ref[i].loc);
        expect(h.rotation).toEqual(ref[i].rot);
        if (h.shape === 'Sphere') expect(h.radius).toBe(ref[i].scale.X);
        if (h.shape === 'Capsule') {
          expect(h.radius).toBe(ref[i].scale.X);
          expect(h.halfHeight).toBeCloseTo(ref[i].scale.Z / 2 + ref[i].scale.X, 6);
        }
        expect(h.socket).toBe('');
      });
    }
    // greatsword Light 3: capsule at [0, 0.9, 1.45], rot [90,0,0], scale [0.32, 1.4, 0.32]
    const l3 = moves.find((m) => m.row === 'Greatsword_Light3')!.notifies.find((n): n is HitboxNotify => n.kind === 'hitbox')!;
    expect(l3).toMatchObject({ shape: 'Capsule', offset: { X: 145, Y: 0, Z: 90 }, rotation: { Pitch: -90, Yaw: 0, Roll: 0 }, radius: 32, halfHeight: 102 });

    // box -> half extents of the CSV full size; attach bone -> socket
    const p = createDefaultProject();
    findMove(p, 'mv_gs_l1').hitboxes.push(
      createHitbox({ id: 'hb_box', name: 'Box', shape: 'box', startFrame: 20, endFrame: 25, position: [0.1, 1, 1], rotation: [0, 30, 0], scale: [1, 2, 3], attachBone: 'hand_r' }),
    );
    const files2 = exportUE5(p);
    const box = embeddedMoves(byName(files2, 'import_combatforge.py').content)
      .find((m) => m.row === 'Greatsword_Light1')!
      .notifies.find((n): n is HitboxNotify => n.kind === 'hitbox' && n.name === 'Box')!;
    const ref = csvHitboxes(byName(files2, 'DT_CombatMoves.csv').content, 'Greatsword_Light1')[1];
    expect(box.boxExtent).toEqual({ X: ref.scale.X / 2, Y: ref.scale.Y / 2, Z: ref.scale.Z / 2 });
    expect(box.offset).toEqual(ref.loc);
    expect(box.rotation).toEqual(ref.rot);
    expect(box.socket).toBe('hand_r');
    expect(box.track).toBe('Hitbox_2'); // overlaps the blade hitbox (20-25) -> second lane
  });

  it('overlapping notifies of one group get extra lanes', () => {
    // Twin Daggers Lunge Stab: right 10-13, left 12-15 overlap
    const lunge = moves.find((m) => m.row === 'TwinDaggers_LungeStab')!;
    expect(lunge.notifies.filter((n) => n.kind === 'hitbox').map((n) => n.track)).toEqual(['Hitbox', 'Hitbox_2']);
    expect(lunge.tracks.map((t) => t.name)).toEqual(expect.arrayContaining(['Hitbox', 'Hitbox_2']));
    // Flurry 1: 6-8 and 11-13 share one track
    expect(moves.find((m) => m.row === 'TwinDaggers_Flurry1')!.notifies.filter((n) => n.kind === 'hitbox').map((n) => n.track)).toEqual(['Hitbox', 'Hitbox']);
  });

  it('places feedback cues as AnimNotify_CombatCue events', () => {
    const p = createDefaultProject();
    findMove(p, 'mv_kt_l1').feedbackCues = [
      createFeedbackCue({ id: 'c2', frame: 14, type: 'sfx_impact', intensity: 0.9, pitch: 1.2 }),
      createFeedbackCue({ id: 'c1', frame: 8, type: 'camera_shake', intensity: 0.5, durationFrames: 12 }),
      createFeedbackCue({ id: 'c3', frame: 14, type: 'vfx_spark', intensity: 1 }),
    ];
    const script2 = py(p);
    const kt = embeddedMoves(script2).find((m) => m.row === 'Katana_Light1')!;
    const cues = kt.notifies.filter((n) => n.kind === 'cue');
    expect(cues).toEqual([
      { kind: 'cue', track: 'Cue', startFrame: 8, cueType: 'CameraShake', tag: 'Combat.Cue.CameraShake', intensity: 0.5, durationFrames: 12, pitch: 1 },
      { kind: 'cue', track: 'Cue', startFrame: 14, cueType: 'SfxImpact', tag: 'Combat.Cue.SfxImpact', intensity: 0.9, durationFrames: 0, pitch: 1.2 },
      { kind: 'cue', track: 'Cue_2', startFrame: 14, cueType: 'VfxSpark', tag: 'Combat.Cue.VfxSpark', intensity: 1, durationFrames: 0, pitch: 1 },
    ]);
    expect(script2).toContain('("duration", frame_to_seconds(item["durationFrames"]))');
    expect(script2).toContain('"cue": "AnimNotify_CombatCue"');
  });

  it('escapes names safely inside the Python string literal', () => {
    const p = createDefaultProject();
    findMove(p, 'mv_gs_l1').name = 'Tri """ple \\ back "q"';
    const script2 = py(p);
    const plan = embeddedMoves(script2).find((m) => m.displayName === 'Tri """ple \\ back "q"');
    expect(plan).toBeDefined();
    const literal = /^CF_DATA_JSON = """\n([\s\S]*?)\n"""$/m.exec(script2)![1];
    expect(literal).not.toMatch(/(^|[^\\])"""/);
  });

  it('weapon scope: only the selected weapon, DataTable reimport off by default', () => {
    const p = createDefaultProject();
    const scoped = py(p, { weaponIds: ['wpn_katana'] });
    const rows = embeddedMoves(scoped).map((m) => m.row);
    expect(rows.length).toBe(p.weapons[1].moves.length);
    expect(rows.every((r) => r.startsWith('Katana_'))).toBe(true);
    expect(scoped).toContain('REIMPORT_DATA_TABLE = False');
    expect(script).toContain('REIMPORT_DATA_TABLE = True');
  });

  it('works for the blank preset and is deterministic', () => {
    const blank = getPresetById('blank_project')!.build();
    const s = py(blank);
    expect(embeddedMoves(s).length).toBe(blank.weapons.reduce((n, w) => n + w.moves.length, 0));
    expect(py(createDefaultProject())).toBe(script);
  });
});

describe('GAS C++ (CombatNotifyStates / GA_CombatMove)', () => {
  const files = exportUE5(createDefaultProject());
  const nh = byName(files, 'CombatNotifyStates.h').content;
  const ncpp = byName(files, 'CombatNotifyStates.cpp').content;
  const gh = byName(files, 'GA_CombatMove.h').content;
  const gcpp = byName(files, 'GA_CombatMove.cpp').content;
  const ini = byName(files, 'DefaultGameplayTags.ini').content;
  const script = byName(files, 'import_combatforge.py').content;

  it('declares the UE classes with GENERATED_BODY and proper bases', () => {
    expect(nh).toContain('class UAnimNotifyState_CombatWindow : public UAnimNotifyState');
    expect(nh).toContain('class UAnimNotifyState_CombatHitbox : public UAnimNotifyState');
    expect(nh).toContain('class UAnimNotify_CombatCue : public UAnimNotify');
    expect(nh).toContain('enum class ECombatCueType : uint8');
    expect(gh).toContain('class UGA_CombatMove : public UGameplayAbility');
    expect(gh).toContain('struct FCombatBufferedInput');
    for (const h of [nh, gh]) {
      const reflected = (h.match(/^(UCLASS|USTRUCT)\(/gm) ?? []).length;
      expect(reflected).toBeGreaterThan(0);
      expect((h.match(/^\tGENERATED_BODY\(\)$/gm) ?? []).length).toBe(reflected);
    }
  });

  it('includes: .generated.h last in headers, own header first in sources, CombatMoveData.h reused', () => {
    const includes = (s: string) => [...s.matchAll(/^#include "([^"]+)"/gm)].map((m) => m[1]);
    expect(includes(nh).at(-1)).toBe('CombatNotifyStates.generated.h');
    expect(includes(gh).at(-1)).toBe('GA_CombatMove.generated.h');
    expect(includes(ncpp)[0]).toBe('CombatNotifyStates.h');
    expect(includes(gcpp)[0]).toBe('GA_CombatMove.h');
    expect(includes(nh)).toContain('CombatMoveData.h');
    expect(includes(gh)).toContain('CombatMoveData.h');
    expect(nh).toMatch(/^#pragma once$/m);
    expect(gh).toMatch(/^#pragma once$/m);
  });

  it('braces and parentheses balance in every C++ file', () => {
    for (const f of [nh, ncpp, gh, gcpp]) {
      const code = codeOnly(f);
      expect(count(code, '{')).toBe(count(code, '}'));
      expect(count(code, '(')).toBe(count(code, ')'));
    }
  });

  it('every override / helper declared in a header is defined in its .cpp', () => {
    const pairs: [string, string][] = [
      [nh, ncpp],
      [gh, gcpp],
    ];
    for (const [h, cpp] of pairs) {
      for (const cls of h.matchAll(/^class (U\w+) : public \w+\n\{([\s\S]*?)\n\};/gm)) {
        const [, name, body] = cls;
        const methods = [...body.matchAll(/^\t(?:virtual |static )?[\w:<>*&, ]+?\b(\w+)\((?:[^;]*)\)(?: const)?(?: override)?;$/gm)]
          .map((m) => m[1])
          .filter((m) => !/^(OnCombatHit|OnComboTransition)$/.test(m)); // BlueprintImplementableEvent: no C++ body
        expect(methods.length).toBeGreaterThan(2);
        for (const m of methods) expect(cpp, `${name}::${m}`).toContain(`${name}::${m}(`);
      }
    }
  });

  it('uses UE 5.3 notify signatures and the required runtime APIs', () => {
    expect(nh).toContain('virtual void NotifyBegin(USkeletalMeshComponent* MeshComp, UAnimSequenceBase* Animation, float TotalDuration, const FAnimNotifyEventReference& EventReference) override;');
    expect(nh).toContain('virtual void NotifyTick(USkeletalMeshComponent* MeshComp, UAnimSequenceBase* Animation, float FrameDeltaTime, const FAnimNotifyEventReference& EventReference) override;');
    expect(nh).toContain('virtual void NotifyEnd(USkeletalMeshComponent* MeshComp, UAnimSequenceBase* Animation, const FAnimNotifyEventReference& EventReference) override;');
    expect(nh).toContain('virtual void Notify(USkeletalMeshComponent* MeshComp, UAnimSequenceBase* Animation, const FAnimNotifyEventReference& EventReference) override;');
    expect(nh).toContain('virtual FString GetNotifyName_Implementation() const override;');
    expect(nh).toContain('TMap<TWeakObjectPtr<USkeletalMeshComponent>, FCombatHitboxRuntime> RuntimeByMesh;');
    for (const api of ['AddLooseGameplayTag(WindowTag)', 'RemoveLooseGameplayTag(WindowTag)', 'SweepMultiByChannel(', 'FCollisionShape::MakeCapsule(', 'GetSocketTransform(SocketName, RTS_World)', 'State.HitActors.Contains(HitActor)', 'UAbilitySystemBlueprintLibrary::SendGameplayEventToActor(Owner, EventTag, Payload)', 'DrawDebugCapsule(']) {
      expect(ncpp).toContain(api);
    }
    for (const api of ['UAbilityTask_PlayMontageAndWait::CreatePlayMontageAndWaitProxy(', 'UAbilityTask_WaitGameplayEvent::WaitGameplayEvent(', 'SetSetByCallerMagnitude(CostTag, -Row->StaminaCost)', 'RegisterGameplayTagEvent(', 'Row->FindLink(Input)', 'TryActivateAbility(NextHandle)', 'InputBufferSeconds']) {
      expect(gcpp).toContain(api);
    }
  });

  it('every gameplay tag referenced by the Python or the C++ exists in DefaultGameplayTags.ini', () => {
    const iniTags = [...ini.matchAll(/\+GameplayTagList=\(Tag="([^"]+)"/g)].map((m) => m[1]);
    const exists = (t: string) => iniTags.includes(t) || iniTags.some((x) => x.startsWith(`${t}.`));
    const referenced = new Set<string>();
    for (const src of [nh, ncpp, gh, gcpp, script]) for (const m of src.matchAll(/"(Combat\.[A-Za-z0-9_.]+)"/g)) referenced.add(m[1]);
    expect(referenced.size).toBeGreaterThan(15);
    for (const t of referenced) expect(exists(t), t).toBe(true);
    for (const t of ['Combat.Window.AttackCancel', 'Combat.Window.IFrame', 'Combat.Cue.CameraShake', 'Combat.Event.Hit', 'Combat.Data.StaminaCost']) {
      expect(iniTags).toContain(t);
    }
    expect(new Set(iniTags).size).toBe(iniTags.length);
  });

  it('the Python sets properties / enums / classes that the C++ declares', () => {
    const pascal = (snake: string) => snake.replace(/(^|_)([a-z])/g, (_, __, c: string) => c.toUpperCase());
    const props = new Set([...script.matchAll(/\("([a-z][a-z_]*)", /g), ...script.matchAll(/set_tag\(notify, "([a-z_]+)"/g)].map((m) => m[1]));
    expect(props.size).toBeGreaterThan(12);
    for (const p of props) expect(nh, p).toMatch(new RegExp(`\\b${pascal(p)}( = [^;]+)?;`));
    for (const cls of ['AnimNotifyState_CombatWindow', 'AnimNotifyState_CombatHitbox', 'AnimNotify_CombatCue']) {
      expect(script).toContain(`"${cls}"`);
      expect(nh).toContain(`class U${cls} :`);
    }
    expect(nh.match(/void SetTagByName\(FName TagName\);/g)).toHaveLength(3);
    expect(script).toContain('enum_value("CombatCueType"');
    expect(script).toContain('enum_value("CombatHitboxShape"');
    expect(script).toContain('enum_value("CombatWindowType"');
    const header = byName(files, 'CombatMoveData.h').content;
    expect(header).toContain('enum class ECombatHitboxShape');
    expect(header).toContain('enum class ECombatWindowType');
  });

  it('is identical for every project (generic runtime code)', () => {
    const blank = exportUE5(getPresetById('blank_project')!.build());
    for (const name of ['CombatNotifyStates.h', 'CombatNotifyStates.cpp', 'GA_CombatMove.h', 'GA_CombatMove.cpp']) {
      expect(byName(blank, name).content).toBe(byName(files, name).content);
    }
  });
});

describe('python highlighter', () => {
  it('tokenizes keywords, comments, strings (incl. multi-line triple quotes), decorators and numbers', () => {
    const lines = tokenizeLines('# c\n@dec.x\ndef f(a=1.5):\n    s = """x\ny""" + r\'q\'\n    return None', 'python');
    expect(lines[0]).toEqual([{ kind: 'comment', text: '# c' }]);
    expect(lines[1][0]).toEqual({ kind: 'macro', text: '@dec.x' });
    expect(lines[2][0]).toEqual({ kind: 'keyword', text: 'def' });
    expect(lines[2].some((t) => t.kind === 'func' && t.text === 'f')).toBe(true);
    expect(lines[2].some((t) => t.kind === 'number' && t.text === '1.5')).toBe(true);
    expect(lines[3].at(-1)).toEqual({ kind: 'string', text: '"""x' });
    expect(lines[4][0]).toEqual({ kind: 'string', text: 'y"""' });
    expect(lines[4].some((t) => t.kind === 'string' && t.text === "r'q'")).toBe(true);
    expect(lines[5].some((t) => t.kind === 'keyword' && t.text === 'None')).toBe(true);
  });

  it('round-trips the text of every file of every target', () => {
    const p = createDefaultProject();
    for (const t of ['ue5', 'unity', 'godot'] as const) {
      for (const f of generateExport(t, p)) {
        const text = tokenizeLines(f.content, f.language)
          .map((l) => l.map((x) => x.text).join(''))
          .join('\n');
        expect(text, f.filename).toBe(f.content.replace(/\r\n/g, '\n').replace(/\n$/, ''));
      }
    }
  });

  it('highlights the embedded data block of the generated script as one string', () => {
    const script = byName(exportUE5(createDefaultProject()), 'import_combatforge.py').content;
    const lines = tokenizeLines(script, 'python');
    const src = script.split('\n');
    const start = src.indexOf('CF_DATA_JSON = """');
    const end = src.indexOf('"""', start + 1);
    expect(end).toBeGreaterThan(start + 5);
    for (let i = start + 1; i <= end; i++) expect(lines[i].every((t) => t.kind === 'string'), `line ${i + 1}`).toBe(true);
    expect(lines[end + 1].some((t) => t.kind === 'macro' && t.text === 'MOVES')).toBe(true);
  });
});
