/**
 * Godot 4 exporter.
 *
 * Output: GDScript resource classes under res://combat/, one text resource (.tres) per
 * move under res://combat/moves/, and a plain JSON dump (combatforge_godot.json).
 * The .tres files use the Godot 4.2+ text format (typed arrays of script classes).
 *
 * Coordinate conversion (CombatForge -> Godot):
 *   CombatForge: meters, Y-up, right-handed, character faces +Z, character right = -X.
 *   Godot:       meters, Y-up, right-handed, forward = -Z, right = +X.
 *   Rotate 180° about Y:  gx = -x, gy = y, gz = -z.
 *   Rotations: R_godot = P·R·P with P = diag(-1, 1, -1), decomposed into Euler YXZ degrees
 *   (Godot's default rotation order, Basis.from_euler). Hitbox scale is unchanged:
 *   sphere radius = scale.x; capsule radius = scale.x, cylinder length = scale.y (CapsuleShape3D
 *   height = scale.y + 2 * scale.x, axis = local Y); box size = scale.
 */
import type { CombatProject, MoveData, Vec3, WeaponArchetype } from '../../types/combat';
import { getLinkStartFrame } from '../../lib/combatMath';
import {
  GENERATOR_BANNER,
  INPUT_ENUM_ORDER,
  MOTION_ENUM_ORDER,
  SHAPE_ENUM_ORDER,
  WINDOW_ENUM_ORDER,
  buildMoveNaming,
  float,
  moveTraitTags,
  num,
  quote,
  selectWeapons,
  toGodotEuler,
  toGodotVector,
  weaponFileStem,
  type ExportFile,
  type ExportOptions,
  type MoveNaming,
} from './exportCommon';

export const GODOT_SCRIPT_DIR = 'res://combat';

const upper = (s: string) => s.toUpperCase();
const enumDecl = (name: string, values: string[]) => `enum ${name} { ${values.map(upper).join(', ')} }`;
const gdVec = (v: Vec3) => `Vector3(${float(v[0])}, ${float(v[1])}, ${float(v[2])})`;
const sname = (s: string) => `&${quote(s)}`;

// ---------------------------------------------------------------- scripts

export function generateGodotWindowScript(): string {
  return `# ${GENERATOR_BANNER}: one frame window (0-based, inclusive on both ends).
class_name CombatFrameWindow
extends Resource

${enumDecl('WindowType', WINDOW_ENUM_ORDER)}

@export var type: WindowType = WindowType.STARTUP
@export var start_frame: int = 0
@export var end_frame: int = 0


func contains(frame: int) -> bool:
	return frame >= start_frame and frame <= end_frame
`;
}

export function generateGodotHitboxScript(): string {
  return `# ${GENERATOR_BANNER}: hit volume relative to the character root (meters, forward = -Z).
# scale: sphere radius = x; capsule radius = x, cylinder length = y (axis = local Y); box size = scale.
class_name CombatHitbox
extends Resource

${enumDecl('HitboxShape', SHAPE_ENUM_ORDER)}

@export var hitbox_name: String = "Blade"
@export var shape: HitboxShape = HitboxShape.CAPSULE
@export var start_frame: int = 0
@export var end_frame: int = 0
@export var position: Vector3 = Vector3.ZERO
@export var rotation_degrees: Vector3 = Vector3.ZERO
@export var scale: Vector3 = Vector3(0.3, 1.0, 0.3)
@export var damage_multiplier: float = 1.0
@export var poise_multiplier: float = 1.0


func is_active(frame: int) -> bool:
	return frame >= start_frame and frame <= end_frame


func make_shape() -> Shape3D:
	match shape:
		HitboxShape.SPHERE:
			var sphere := SphereShape3D.new()
			sphere.radius = scale.x
			return sphere
		HitboxShape.CAPSULE:
			var capsule := CapsuleShape3D.new()
			capsule.radius = scale.x
			capsule.height = scale.y + 2.0 * scale.x
			return capsule
		_:
			var box := BoxShape3D.new()
			box.size = scale
			return box


func make_transform() -> Transform3D:
	var euler := rotation_degrees * (PI / 180.0)
	return Transform3D(Basis.from_euler(euler), position)
`;
}

export function generateGodotLinkScript(): string {
  return `# ${GENERATOR_BANNER}: directed combo edge (source move -> target move).
class_name CombatComboLink
extends Resource

${enumDecl('ComboInput', INPUT_ENUM_ORDER)}

## move_id of the target CombatMoveData (same weapon).
@export var target_move_id: StringName
@export var input: ComboInput = ComboInput.LIGHT
## Resolved source frame at which the target move may start.
@export var cancel_frame: int = 0
`;
}

export function generateGodotMoveScript(): string {
  return `# ${GENERATOR_BANNER}: combat move resource.
class_name CombatMoveData
extends Resource

${enumDecl('MotionType', MOTION_ENUM_ORDER)}

@export var move_id: StringName
@export var display_name: String = ""
@export var weapon_id: StringName
@export var gameplay_tag: StringName
@export var traits: PackedStringArray = PackedStringArray()
@export var motion_type: MotionType = MotionType.HORIZONTAL_SLASH
@export var total_frames: int = 40
@export var fps: int = 60
@export var stamina_cost: float = 0.0
@export var base_damage: float = 0.0
@export var poise_damage: float = 0.0
@export var hitstop_frames: int = 0
## Knockback impulse, m/s, character space (forward = -Z).
@export var knockback: Vector3 = Vector3.ZERO
@export var windows: Array[CombatFrameWindow] = []
@export var hitboxes: Array[CombatHitbox] = []
@export var next_combos: Array[CombatComboLink] = []
@export_multiline var description: String = ""


func get_duration_seconds() -> float:
	return float(total_frames) / float(fps) if fps > 0 else 0.0


func is_in_window(type: CombatFrameWindow.WindowType, frame: int) -> bool:
	for window in windows:
		if window.type == type and window.contains(frame):
			return true
	return false


func find_link(input: CombatComboLink.ComboInput) -> CombatComboLink:
	for link in next_combos:
		if link.input == input:
			return link
	return null


func get_active_hitboxes(frame: int) -> Array[CombatHitbox]:
	var result: Array[CombatHitbox] = []
	for hitbox in hitboxes:
		if hitbox.is_active(frame):
			result.append(hitbox)
	return result
`;
}

// ---------------------------------------------------------------- .tres

export function generateGodotMoveTres(weapon: WeaponArchetype, move: MoveData, naming: Map<string, MoveNaming>): string {
  const ext = [
    ['1_move', 'combat_move_data.gd'],
    ['2_window', 'combat_frame_window.gd'],
    ['3_hitbox', 'combat_hitbox.gd'],
    ['4_link', 'combat_combo_link.gd'],
  ];
  const subs: string[] = [];
  const winIds: string[] = [];
  const hbIds: string[] = [];
  const linkIds: string[] = [];

  move.windows.forEach((w, i) => {
    const id = `Resource_win${i}`;
    winIds.push(id);
    subs.push(
      [
        `[sub_resource type="Resource" id="${id}"]`,
        'script = ExtResource("2_window")',
        `type = ${Math.max(0, WINDOW_ENUM_ORDER.indexOf(w.type))}`,
        `start_frame = ${Math.round(w.startFrame)}`,
        `end_frame = ${Math.round(w.endFrame)}`,
      ].join('\n'),
    );
  });
  move.hitboxes.forEach((h, i) => {
    const id = `Resource_hb${i}`;
    hbIds.push(id);
    subs.push(
      [
        `[sub_resource type="Resource" id="${id}"]`,
        'script = ExtResource("3_hitbox")',
        `hitbox_name = ${quote(h.name)}`,
        `shape = ${Math.max(0, SHAPE_ENUM_ORDER.indexOf(h.shape))}`,
        `start_frame = ${Math.round(h.startFrame)}`,
        `end_frame = ${Math.round(h.endFrame)}`,
        `position = ${gdVec(toGodotVector(h.position))}`,
        `rotation_degrees = ${gdVec(toGodotEuler(h.rotation))}`,
        `scale = ${gdVec(h.scale)}`,
        `damage_multiplier = ${float(h.damageMultiplier)}`,
        `poise_multiplier = ${float(h.poiseMultiplier)}`,
      ].join('\n'),
    );
  });
  move.nextCombos.forEach((l, i) => {
    const id = `Resource_lnk${i}`;
    linkIds.push(id);
    subs.push(
      [
        `[sub_resource type="Resource" id="${id}"]`,
        'script = ExtResource("4_link")',
        `target_move_id = ${sname(l.targetMoveId)}`,
        `input = ${Math.max(0, INPUT_ENUM_ORDER.indexOf(l.input))}`,
        `cancel_frame = ${getLinkStartFrame(move, l)}`,
      ].join('\n'),
    );
  });

  const typed = (scriptId: string, ids: string[]) => `Array[ExtResource("${scriptId}")]([${ids.map((id) => `SubResource("${id}")`).join(', ')}])`;
  const traits = moveTraitTags(move);
  const loadSteps = ext.length + subs.length + 1;

  const parts = [
    `[gd_resource type="Resource" script_class="CombatMoveData" load_steps=${loadSteps} format=3]`,
    ext.map(([id, file]) => `[ext_resource type="Script" path="${GODOT_SCRIPT_DIR}/${file}" id="${id}"]`).join('\n'),
    ...subs,
    [
      '[resource]',
      'script = ExtResource("1_move")',
      `move_id = ${sname(move.id)}`,
      `display_name = ${quote(move.name)}`,
      `weapon_id = ${sname(weapon.id)}`,
      `gameplay_tag = ${sname(naming.get(move.id)?.tag ?? '')}`,
      `traits = PackedStringArray(${traits.map(quote).join(', ')})`,
      `motion_type = ${Math.max(0, MOTION_ENUM_ORDER.indexOf(move.motionType))}`,
      `total_frames = ${Math.round(move.totalFrames)}`,
      `fps = ${Math.round(move.fps)}`,
      `stamina_cost = ${float(move.staminaCost)}`,
      `base_damage = ${float(move.baseDamage)}`,
      `poise_damage = ${float(move.poiseDamage)}`,
      `hitstop_frames = ${Math.round(move.hitstopFrames)}`,
      `knockback = ${gdVec(toGodotVector(move.knockback))}`,
      `windows = ${typed('2_window', winIds)}`,
      `hitboxes = ${typed('3_hitbox', hbIds)}`,
      `next_combos = ${typed('4_link', linkIds)}`,
      `description = ${quote(move.description ?? '')}`,
    ].join('\n'),
  ];
  return `${parts.join('\n\n')}\n`;
}

// ---------------------------------------------------------------- JSON

const jv = (v: Vec3) => [Number(num(v[0])), Number(num(v[1])), Number(num(v[2]))];

export function generateGodotJson(project: CombatProject, weapons: WeaponArchetype[]): string {
  const naming = buildMoveNaming(weapons);
  const data = {
    generator: GENERATOR_BANNER,
    schema_version: project.version,
    coordinate_system: 'godot: meters, Y-up, forward -Z (gx = -x, gz = -z)',
    weapons: weapons.map((w) => ({
      weapon_id: w.id,
      display_name: w.name,
      category: w.category,
      color: w.color,
      blade_length: Number(num(w.bladeLength)),
      dual_wield: w.dualWield,
      moves: w.moves.map((m) => ({
        move_id: m.id,
        resource_path: `${GODOT_SCRIPT_DIR}/moves/${naming.get(m.id)!.fileStem}.tres`,
        display_name: m.name,
        gameplay_tag: naming.get(m.id)!.tag,
        traits: moveTraitTags(m),
        motion_type: m.motionType,
        total_frames: Math.round(m.totalFrames),
        fps: Math.round(m.fps),
        stamina_cost: m.staminaCost,
        base_damage: m.baseDamage,
        poise_damage: m.poiseDamage,
        hitstop_frames: Math.round(m.hitstopFrames),
        knockback: jv(toGodotVector(m.knockback)),
        windows: m.windows.map((x) => ({ type: x.type, start_frame: x.startFrame, end_frame: x.endFrame })),
        hitboxes: m.hitboxes.map((h) => ({
          name: h.name,
          shape: h.shape,
          start_frame: h.startFrame,
          end_frame: h.endFrame,
          position: jv(toGodotVector(h.position)),
          rotation_degrees: jv(toGodotEuler(h.rotation)),
          scale: jv(h.scale),
          damage_multiplier: h.damageMultiplier,
          poise_multiplier: h.poiseMultiplier,
        })),
        next_combos: m.nextCombos.map((l) => ({ target_move_id: l.targetMoveId, input: l.input, cancel_frame: getLinkStartFrame(m, l) })),
        description: m.description ?? '',
      })),
      combo_routes: w.comboRoutes.map((r) => ({ route_id: r.id, name: r.name, move_ids: [...r.moveIds] })),
    })),
  };
  return `${JSON.stringify(data, null, 2)}\n`;
}

export function exportGodot(project: CombatProject, opts?: ExportOptions): ExportFile[] {
  const weapons = selectWeapons(project, opts);
  const naming = buildMoveNaming(weapons);
  const script = (file: string, content: string, description: string): ExportFile => ({
    filename: `combat/${file}`,
    language: 'gdscript',
    mime: 'text/x-gdscript',
    content,
    description,
  });
  return [
    script('combat_move_data.gd', generateGodotMoveScript(), 'class_name CombatMoveData (Resource): 동작 데이터 + 헬퍼 함수.'),
    script('combat_frame_window.gd', generateGodotWindowScript(), 'class_name CombatFrameWindow: 프레임 윈도우 리소스.'),
    script('combat_hitbox.gd', generateGodotHitboxScript(), 'class_name CombatHitbox: 히트박스 리소스 (Shape3D/Transform3D 생성).'),
    script('combat_combo_link.gd', generateGodotLinkScript(), 'class_name CombatComboLink: 콤보 링크 리소스.'),
    ...weapons.flatMap((w) =>
      w.moves.map(
        (m): ExportFile => ({
          filename: `combat/moves/${naming.get(m.id)!.fileStem}.tres`,
          language: 'tres',
          mime: 'text/plain',
          content: generateGodotMoveTres(w, m, naming),
          description: `${w.name} / ${m.name}: CombatMoveData 텍스트 리소스 (${m.totalFrames}f).`,
        }),
      ),
    ),
    {
      filename: `combatforge_godot${weapons.length === 1 ? `_${weaponFileStem(weapons[0])}` : ''}.json`,
      language: 'json',
      mime: 'application/json',
      content: generateGodotJson(project, weapons),
      description: 'Godot 좌표계로 변환된 전체 데이터 JSON (JSON.parse_string으로 로드).',
    },
  ];
}
