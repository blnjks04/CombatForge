/**
 * Unreal Engine 5 exporter.
 *
 * Output: CombatMoveData.h (row struct + enums), DT_CombatMoves.csv / .json
 * (DataTable import formats) and DefaultGameplayTags.ini (tag list snippet), followed by the
 * production pipeline: import_combatforge.py (Editor Python: DataTable reimport + montage
 * notifies, see exportUE5Python.ts) and the GAS runtime CombatNotifyStates.h/.cpp +
 * GA_CombatMove.h/.cpp (see exportUE5GAS.ts).
 *
 * Coordinate conversion (CombatForge -> UE):
 *   CombatForge: meters, Y-up, right-handed, character faces +Z, character right = -X.
 *   UE:          centimeters, Z-up, left-handed, actor forward = +X, right = +Y.
 *   UE.X = z * 100   (forward)
 *   UE.Y = -x * 100  (character right = +Y)
 *   UE.Z = y * 100   (up)
 *   Rotations are converted through matrices (R_ue = M·R·Mᵀ) into FRotator (Pitch, Yaw, Roll),
 *   so a hitbox's local axes map the same way: our local Y (capsule axis) -> UE local Z
 *   (UCapsuleComponent axis). Knockback (m/s) -> cm/s with the same mapping.
 */
import type { CombatProject, MoveData, WeaponArchetype } from '../../types/combat';
import { getLinkStartFrame } from '../../lib/combatMath';
import {
  GENERATOR_BANNER,
  INPUT_ENUM,
  INPUT_ENUM_ORDER,
  MOTION_ENUM,
  MOTION_ENUM_ORDER,
  SHAPE_ENUM,
  SHAPE_ENUM_ORDER,
  TRAIT_TAG_COMMENTS,
  WINDOW_ENUM,
  WINDOW_ENUM_ORDER,
  buildMoveNaming,
  inputTag,
  linkTargetName,
  moveTraitTags,
  num,
  pascalIdent,
  selectWeapons,
  toUERotator,
  toUEScale,
  toUEVector,
  type ExportFile,
  type ExportOptions,
  type MoveNaming,
} from './exportCommon';
import type { Vec3 } from '../../types/combat';
import { generateUEPythonScript } from './exportUE5Python';
import { exportUE5GASFiles } from './exportUE5GAS';
import { pipelineTags } from './exportUE5Pipeline';

const CSV_COLUMNS = [
  '---',
  'DisplayName',
  'Weapon',
  'MoveTag',
  'Traits',
  'MotionType',
  'TotalFrames',
  'FPS',
  'StaminaCost',
  'BaseDamage',
  'PoiseDamage',
  'HitstopFrames',
  'Knockback',
  'Windows',
  'Hitboxes',
  'NextCombos',
  'Description',
] as const;

// ---------------------------------------------------------------- UE text helpers

const ueVec = (v: Vec3) => `(X=${num(v[0], 3)},Y=${num(v[1], 3)},Z=${num(v[2], 3)})`;
const ueStr = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
const ueTag = (tag: string) => `(TagName=${ueStr(tag)})`;
const ueTagContainer = (tags: string[]) => `(GameplayTags=(${tags.map(ueTag).join(',')}))`;

/** RFC 4180 field quoting (UE's CSV parser follows it). */
export function csvField(value: string | number): string {
  const s = String(value);
  return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const oneLine = (s: string | undefined) => (s ?? '').replace(/\r?\n/g, ' ').trim();

interface UERow {
  name: string;
  displayName: string;
  weapon: string;
  moveTag: string;
  traits: string[];
  motionType: string;
  totalFrames: number;
  fps: number;
  staminaCost: number;
  baseDamage: number;
  poiseDamage: number;
  hitstopFrames: number;
  knockback: Vec3;
  windows: { Type: string; StartFrame: number; EndFrame: number }[];
  hitboxes: {
    Name: string;
    Shape: string;
    StartFrame: number;
    EndFrame: number;
    Location: Vec3;
    Rotation: { pitch: number; yaw: number; roll: number };
    Scale: Vec3;
    DamageMultiplier: number;
    PoiseMultiplier: number;
  }[];
  links: { TargetMove: string; Input: string; InputTag: string; CancelFrame: number }[];
  description: string;
}

function buildRow(weapon: WeaponArchetype, move: MoveData, naming: Map<string, MoveNaming>): UERow {
  const n = naming.get(move.id)!;
  return {
    name: n.rowName,
    displayName: move.name,
    weapon: pascalIdent(weapon.name, 'Weapon'),
    moveTag: n.tag,
    traits: moveTraitTags(move),
    motionType: MOTION_ENUM[move.motionType] ?? 'HorizontalSlash',
    totalFrames: Math.round(move.totalFrames),
    fps: Math.round(move.fps),
    staminaCost: move.staminaCost,
    baseDamage: move.baseDamage,
    poiseDamage: move.poiseDamage,
    hitstopFrames: Math.round(move.hitstopFrames),
    knockback: toUEVector(move.knockback),
    windows: [...move.windows]
      .sort((a, b) => WINDOW_ENUM_ORDER.indexOf(a.type) - WINDOW_ENUM_ORDER.indexOf(b.type) || a.startFrame - b.startFrame)
      .map((w) => ({ Type: WINDOW_ENUM[w.type], StartFrame: w.startFrame, EndFrame: w.endFrame })),
    hitboxes: move.hitboxes.map((h) => ({
      Name: h.name,
      Shape: SHAPE_ENUM[h.shape],
      StartFrame: h.startFrame,
      EndFrame: h.endFrame,
      Location: toUEVector(h.position),
      Rotation: toUERotator(h.rotation),
      Scale: toUEScale(h.shape, h.scale),
      DamageMultiplier: h.damageMultiplier,
      PoiseMultiplier: h.poiseMultiplier,
    })),
    links: move.nextCombos.map((l) => ({
      TargetMove: linkTargetName(naming, l.targetMoveId),
      Input: INPUT_ENUM[l.input],
      InputTag: inputTag(l.input),
      CancelFrame: getLinkStartFrame(move, l),
    })),
    description: oneLine(move.description),
  };
}

function rowsFor(weapons: WeaponArchetype[]): UERow[] {
  const naming = buildMoveNaming(weapons);
  return weapons.flatMap((w) => w.moves.map((m) => buildRow(w, m, naming)));
}

// ---------------------------------------------------------------- header

export function generateUEHeader(): string {
  const enumBlock = (name: string, comment: string, values: string[]) =>
    [
      `/** ${comment} */`,
      'UENUM(BlueprintType)',
      `enum class ${name} : uint8`,
      '{',
      ...values.map((v) => `\t${v} UMETA(DisplayName = "${v}"),`),
      '};',
      '',
    ].join('\n');
  const prop = 'UPROPERTY(EditAnywhere, BlueprintReadOnly, Category="Combat")';

  return `// ${GENERATOR_BANNER}: combat move DataTable row struct.
// Copy into Source/<YourModule>/Public/Combat/ and add "GameplayTags" to
// PublicDependencyModuleNames in <YourModule>.Build.cs.
//
// Units & axes: centimeters, Z-up, actor forward = +X, actor right = +Y.
// Frames are 0-based and inclusive on both ends (StartFrame..EndFrame), FPS = 60.

#pragma once

#include "CoreMinimal.h"
#include "Engine/DataTable.h"
#include "GameplayTagContainer.h"
#include "CombatMoveData.generated.h"

${enumBlock('ECombatWindowType', 'Timeline window kind.', WINDOW_ENUM_ORDER.map((t) => WINDOW_ENUM[t]))}
${enumBlock('ECombatHitboxShape', 'Hit volume primitive.', SHAPE_ENUM_ORDER.map((s) => SHAPE_ENUM[s]))}
${enumBlock('ECombatMotionType', 'Animation family of the move.', MOTION_ENUM_ORDER.map((m) => MOTION_ENUM[m]))}
${enumBlock('ECombatComboInput', 'Player input that triggers a combo transition.', INPUT_ENUM_ORDER.map((i) => INPUT_ENUM[i]))}
/** One frame window (inclusive range). */
USTRUCT(BlueprintType)
struct FCombatFrameWindow
{
	GENERATED_BODY()

	${prop}
	ECombatWindowType Type = ECombatWindowType::Startup;

	${prop}
	int32 StartFrame = 0;

	${prop}
	int32 EndFrame = 0;

	bool Contains(int32 Frame) const { return Frame >= StartFrame && Frame <= EndFrame; }
};

/**
 * Hit volume relative to the actor root.
 * Scale (cm): Sphere -> X = radius; Capsule -> X = radius, Z = cylinder length along local Z;
 * Box -> full size (X, Y, Z). Each hitbox lands at most one hit per move execution.
 */
USTRUCT(BlueprintType)
struct FCombatHitbox
{
	GENERATED_BODY()

	${prop}
	FName Name;

	${prop}
	ECombatHitboxShape Shape = ECombatHitboxShape::Capsule;

	${prop}
	int32 StartFrame = 0;

	${prop}
	int32 EndFrame = 0;

	/** Center, cm, actor space. */
	${prop}
	FVector Location = FVector::ZeroVector;

	${prop}
	FRotator Rotation = FRotator::ZeroRotator;

	${prop}
	FVector Scale = FVector(30.f, 30.f, 100.f);

	${prop}
	float DamageMultiplier = 1.f;

	${prop}
	float PoiseMultiplier = 1.f;

	float GetSphereRadius() const { return Scale.X; }
	float GetCapsuleRadius() const { return Scale.X; }
	/** UCapsuleComponent half height (includes the hemispheres). */
	float GetCapsuleHalfHeight() const { return Scale.Z * 0.5f + Scale.X; }
	FVector GetBoxExtent() const { return Scale * 0.5f; }
};

/** Directed combo edge. CancelFrame is the resolved source frame at which TargetMove may start. */
USTRUCT(BlueprintType)
struct FCombatComboLink
{
	GENERATED_BODY()

	/** Row name of the target move in the same DataTable. */
	${prop}
	FName TargetMove;

	${prop}
	ECombatComboInput Input = ECombatComboInput::Light;

	${prop}
	FGameplayTag InputTag;

	${prop}
	int32 CancelFrame = 0;
};

/** DataTable row: one attack / dodge / parry move. */
USTRUCT(BlueprintType)
struct FCombatMoveRow : public FTableRowBase
{
	GENERATED_BODY()

	${prop}
	FText DisplayName;

	/** Owning weapon archetype (e.g. "Greatsword"). */
	${prop}
	FName Weapon;

	/** Unique move tag, e.g. Combat.Move.Greatsword.Light1. */
	${prop}
	FGameplayTag MoveTag;

	/** Combat.Trait.* tags (HyperArmor, IFrame, MultiHit, Dodge, Parry). */
	${prop}
	FGameplayTagContainer Traits;

	${prop}
	ECombatMotionType MotionType = ECombatMotionType::HorizontalSlash;

	${prop}
	int32 TotalFrames = 40;

	${prop}
	int32 FPS = 60;

	${prop}
	float StaminaCost = 0.f;

	${prop}
	float BaseDamage = 0.f;

	${prop}
	float PoiseDamage = 0.f;

	${prop}
	int32 HitstopFrames = 0;

	/** Knockback impulse, cm/s, actor space. */
	${prop}
	FVector Knockback = FVector::ZeroVector;

	${prop}
	TArray<FCombatFrameWindow> Windows;

	${prop}
	TArray<FCombatHitbox> Hitboxes;

	${prop}
	TArray<FCombatComboLink> NextCombos;

	${prop}
	FString Description;

	float GetDurationSeconds() const { return FPS > 0 ? static_cast<float>(TotalFrames) / static_cast<float>(FPS) : 0.f; }

	bool IsInWindow(ECombatWindowType Type, int32 Frame) const
	{
		for (const FCombatFrameWindow& Window : Windows)
		{
			if (Window.Type == Type && Window.Contains(Frame))
			{
				return true;
			}
		}
		return false;
	}

	const FCombatComboLink* FindLink(ECombatComboInput InInput) const
	{
		return NextCombos.FindByPredicate([InInput](const FCombatComboLink& Link) { return Link.Input == InInput; });
	}
};
`;
}

// ---------------------------------------------------------------- CSV / JSON / INI

export function generateUECsv(weapons: WeaponArchetype[]): string {
  const lines = [CSV_COLUMNS.map(csvField).join(',')];
  for (const r of rowsFor(weapons)) {
    const windows = `(${r.windows.map((w) => `(Type=${w.Type},StartFrame=${w.StartFrame},EndFrame=${w.EndFrame})`).join(',')})`;
    const hitboxes = `(${r.hitboxes
      .map(
        (h) =>
          `(Name=${ueStr(h.Name)},Shape=${h.Shape},StartFrame=${h.StartFrame},EndFrame=${h.EndFrame},Location=${ueVec(h.Location)},` +
          `Rotation=(Pitch=${num(h.Rotation.pitch, 3)},Yaw=${num(h.Rotation.yaw, 3)},Roll=${num(h.Rotation.roll, 3)}),` +
          `Scale=${ueVec(h.Scale)},DamageMultiplier=${num(h.DamageMultiplier)},PoiseMultiplier=${num(h.PoiseMultiplier)})`,
      )
      .join(',')})`;
    const links = `(${r.links
      .map((l) => `(TargetMove=${ueStr(l.TargetMove)},Input=${l.Input},InputTag=${ueTag(l.InputTag)},CancelFrame=${l.CancelFrame})`)
      .join(',')})`;
    const cells: (string | number)[] = [
      r.name,
      r.displayName,
      r.weapon,
      ueTag(r.moveTag),
      ueTagContainer(r.traits),
      r.motionType,
      r.totalFrames,
      r.fps,
      num(r.staminaCost),
      num(r.baseDamage),
      num(r.poiseDamage),
      r.hitstopFrames,
      ueVec(r.knockback),
      windows,
      hitboxes,
      links,
      r.description,
    ];
    lines.push(cells.map(csvField).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

const round = (v: number, d = 3) => Number(num(v, d));
const jsonVec = (v: Vec3) => ({ X: round(v[0]), Y: round(v[1]), Z: round(v[2]) });

export function generateUEJson(weapons: WeaponArchetype[]): string {
  const rows = rowsFor(weapons).map((r) => ({
    Name: r.name,
    DisplayName: r.displayName,
    Weapon: r.weapon,
    MoveTag: { TagName: r.moveTag },
    Traits: ueTagContainer(r.traits),
    MotionType: r.motionType,
    TotalFrames: r.totalFrames,
    FPS: r.fps,
    StaminaCost: round(r.staminaCost, 4),
    BaseDamage: round(r.baseDamage, 4),
    PoiseDamage: round(r.poiseDamage, 4),
    HitstopFrames: r.hitstopFrames,
    Knockback: jsonVec(r.knockback),
    Windows: r.windows,
    Hitboxes: r.hitboxes.map((h) => ({
      Name: h.Name,
      Shape: h.Shape,
      StartFrame: h.StartFrame,
      EndFrame: h.EndFrame,
      Location: jsonVec(h.Location),
      Rotation: { Pitch: round(h.Rotation.pitch), Yaw: round(h.Rotation.yaw), Roll: round(h.Rotation.roll) },
      Scale: jsonVec(h.Scale),
      DamageMultiplier: round(h.DamageMultiplier, 4),
      PoiseMultiplier: round(h.PoiseMultiplier, 4),
    })),
    NextCombos: r.links.map((l) => ({ TargetMove: l.TargetMove, Input: l.Input, InputTag: { TagName: l.InputTag }, CancelFrame: l.CancelFrame })),
    Description: r.description,
  }));
  return `${JSON.stringify(rows, null, 2)}\n`;
}

export function generateUEGameplayTagsIni(weapons: WeaponArchetype[]): string {
  const naming = buildMoveNaming(weapons);
  const entries: [string, string][] = [];
  const seen = new Set<string>();
  const add = (tag: string, comment: string) => {
    if (seen.has(tag)) return;
    seen.add(tag);
    entries.push([tag, comment]);
  };
  for (const w of weapons) {
    add(`Combat.Weapon.${pascalIdent(w.name, 'Weapon')}`, `Weapon archetype: ${w.name}`);
    for (const m of w.moves) add(naming.get(m.id)!.tag, `${w.name} / ${m.name} (${m.totalFrames}f)`);
  }
  for (const i of INPUT_ENUM_ORDER) add(inputTag(i), `Combo input: ${INPUT_ENUM[i]}`);
  const traits = new Set(weapons.flatMap((w) => w.moves.flatMap(moveTraitTags)));
  for (const t of Object.keys(TRAIT_TAG_COMMENTS)) if (traits.has(t)) add(t, TRAIT_TAG_COMMENTS[t]);
  // windows / cues / events / SetByCaller data used by import_combatforge.py and the GAS C++
  for (const [t, c] of pipelineTags()) add(t, c);
  const esc = (s: string) => s.replace(/"/g, "'");
  return [
    `; ${GENERATOR_BANNER}: merge into Config/DefaultGameplayTags.ini`,
    '[/Script/GameplayTags.GameplayTagsSettings]',
    'ImportTagsFromConfig=True',
    ...entries.map(([tag, c]) => `+GameplayTagList=(Tag="${tag}",DevComment="${esc(c)}")`),
    '',
  ].join('\r\n');
}

export function exportUE5(project: CombatProject, opts?: ExportOptions): ExportFile[] {
  const weapons = selectWeapons(project, opts);
  return [
    {
      filename: 'CombatMoveData.h',
      language: 'cpp',
      mime: 'text/x-c++hdr',
      content: generateUEHeader(),
      description: 'FCombatMoveRow (FTableRowBase) 행 구조체와 열거형. 소스 모듈의 Public 폴더에 추가.',
    },
    {
      filename: 'DT_CombatMoves.csv',
      language: 'csv',
      mime: 'text/csv',
      content: generateUECsv(weapons),
      description: `DataTable CSV (행 ${weapons.reduce((s, w) => s + w.moves.length, 0)}개, Row Struct = CombatMoveRow).`,
    },
    {
      filename: 'DT_CombatMoves.json',
      language: 'json',
      mime: 'application/json',
      content: generateUEJson(weapons),
      description: '같은 데이터의 DataTable JSON 형식 (Name 키 = 행 이름).',
    },
    {
      filename: 'DefaultGameplayTags.ini',
      language: 'ini',
      mime: 'text/plain',
      content: generateUEGameplayTagsIni(weapons),
      description: 'MoveTag / Trait / Input / Window / Cue / Event 게임플레이 태그 목록. Config/DefaultGameplayTags.ini에 병합.',
    },
    {
      filename: 'import_combatforge.py',
      language: 'python',
      mime: 'text/x-python',
      content: generateUEPythonScript(weapons, { scoped: weapons.length < project.weapons.length }),
      description: '에디터 Python: DataTable 재임포트 + 몽타주에 CF_ 노티파이 트랙(윈도우/히트박스/큐) 자동 배치.',
    },
    ...exportUE5GASFiles(),
  ];
}
