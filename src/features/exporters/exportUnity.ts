/**
 * Unity exporter.
 *
 * Output: CombatMoveData.cs / CombatWeaponData.cs (ScriptableObjects),
 * Editor/CombatForgeImporter.cs (menu "Tools/CombatForge/Import JSON") and one
 * JsonUtility-compatible bundle per weapon (combatforge_<weapon>.json).
 *
 * Coordinate conversion (CombatForge -> Unity):
 *   CombatForge: meters, Y-up, right-handed, character faces +Z, character right = -X.
 *   Unity:       meters, Y-up, left-handed, forward = +Z, right = +X.
 *   unity.x = -x, unity.y = y, unity.z = z   (mirror X)
 *   Rotations: R_unity = S·R·S with S = diag(-1, 1, 1), decomposed into Unity Euler angles
 *   (Quaternion.Euler order Z, X, Y => R = Ry·Rx·Rz). Hitbox scale is unchanged:
 *   sphere radius = scale.x; capsule radius = scale.x, cylinder length = scale.y (CapsuleCollider
 *   direction = Y-Axis, height = scale.y + 2 * scale.x); box size = scale.
 */
import type { CombatProject, WeaponArchetype } from '../../types/combat';
import { getLinkStartFrame } from '../../lib/combatMath';
import {
  GENERATOR_BANNER,
  INPUT_ENUM,
  INPUT_ENUM_ORDER,
  MOTION_ENUM,
  MOTION_ENUM_ORDER,
  SHAPE_ENUM,
  SHAPE_ENUM_ORDER,
  WINDOW_ENUM,
  WINDOW_ENUM_ORDER,
  buildMoveNaming,
  linkTargetName,
  moveTraitTags,
  num,
  selectWeapons,
  toUnityEuler,
  toUnityVector,
  weaponFileStem,
  type ExportFile,
  type ExportOptions,
} from './exportCommon';
import type { Vec3 } from '../../types/combat';

const vec = (v: Vec3) => ({ x: Number(num(v[0])), y: Number(num(v[1])), z: Number(num(v[2])) });

export function generateUnityMoveScript(): string {
  const en = (name: string, values: string[]) => `    public enum ${name}\n    {\n${values.map((v) => `        ${v},`).join('\n')}\n    }`;
  return `// ${GENERATOR_BANNER}: combat move ScriptableObject.
// Units: meters, Y-up, +Z forward, +X right. Frames are 0-based, inclusive on both ends.
using System;
using System.Collections.Generic;
using UnityEngine;

namespace CombatForge
{
${en('CombatWindowType', WINDOW_ENUM_ORDER.map((t) => WINDOW_ENUM[t]))}

${en('CombatHitboxShape', SHAPE_ENUM_ORDER.map((s) => SHAPE_ENUM[s]))}

${en('CombatMotionType', MOTION_ENUM_ORDER.map((m) => MOTION_ENUM[m]))}

${en('CombatComboInput', INPUT_ENUM_ORDER.map((i) => INPUT_ENUM[i]))}

    [Serializable]
    public class CombatFrameWindow
    {
        public CombatWindowType type;
        public int startFrame;
        public int endFrame;

        public bool Contains(int frame) => frame >= startFrame && frame <= endFrame;
    }

    /// <summary>
    /// Hit volume relative to the character root. scale: sphere radius = x;
    /// capsule radius = x, cylinder length = y (Y-axis); box size = (x, y, z).
    /// </summary>
    [Serializable]
    public class CombatHitbox
    {
        public string name;
        public CombatHitboxShape shape = CombatHitboxShape.Capsule;
        public int startFrame;
        public int endFrame;
        public Vector3 position;
        public Vector3 eulerRotation;
        public Vector3 scale = new Vector3(0.3f, 1f, 0.3f);
        public float damageMultiplier = 1f;
        public float poiseMultiplier = 1f;

        public Quaternion Rotation => Quaternion.Euler(eulerRotation);
        public float CapsuleHeight => scale.y + 2f * scale.x;
    }

    [Serializable]
    public class CombatComboLink
    {
        /// <summary>moveId of the target CombatMoveData (same weapon).</summary>
        public string targetMoveId;
        public CombatComboInput input = CombatComboInput.Light;
        /// <summary>Resolved source frame at which the target move may start.</summary>
        public int cancelFrame;
    }

    [CreateAssetMenu(fileName = "NewCombatMove", menuName = "CombatForge/Combat Move Data", order = 0)]
    public class CombatMoveData : ScriptableObject
    {
        [Header("Identity")]
        public string moveId;
        public string displayName;
        public string weaponId;
        public List<string> traits = new List<string>();

        [Header("Timing")]
        public CombatMotionType motionType = CombatMotionType.HorizontalSlash;
        [Min(1)] public int totalFrames = 40;
        public int fps = 60;
        public int hitstopFrames;

        [Header("Cost & Damage")]
        public float staminaCost;
        public float baseDamage;
        public float poiseDamage;
        /// <summary>Knockback impulse, m/s, character space.</summary>
        public Vector3 knockback;

        [Header("Data")]
        public List<CombatFrameWindow> windows = new List<CombatFrameWindow>();
        public List<CombatHitbox> hitboxes = new List<CombatHitbox>();
        public List<CombatComboLink> nextCombos = new List<CombatComboLink>();

        [TextArea] public string description;

        public float DurationSeconds => fps > 0 ? (float)totalFrames / fps : 0f;

        public bool IsInWindow(CombatWindowType type, int frame)
        {
            foreach (var window in windows)
            {
                if (window.type == type && window.Contains(frame)) return true;
            }
            return false;
        }

        public CombatComboLink FindLink(CombatComboInput input)
        {
            return nextCombos.Find(link => link.input == input);
        }

        public IEnumerable<CombatHitbox> ActiveHitboxesAt(int frame)
        {
            foreach (var hitbox in hitboxes)
            {
                if (frame >= hitbox.startFrame && frame <= hitbox.endFrame) yield return hitbox;
            }
        }
    }
}
`;
}

export function generateUnityWeaponScript(): string {
  return `// ${GENERATOR_BANNER}: weapon archetype ScriptableObject.
using System;
using System.Collections.Generic;
using UnityEngine;

namespace CombatForge
{
    [Serializable]
    public class CombatComboRoute
    {
        public string routeId;
        public string name;
        public List<string> moveIds = new List<string>();
    }

    [CreateAssetMenu(fileName = "NewCombatWeapon", menuName = "CombatForge/Combat Weapon Data", order = 1)]
    public class CombatWeaponData : ScriptableObject
    {
        public string weaponId;
        public string displayName;
        public string category;
        [TextArea] public string description;
        public Color color = Color.white;
        public float bladeLength = 1f;
        public bool dualWield;

        public List<CombatMoveData> moves = new List<CombatMoveData>();
        public List<CombatComboRoute> comboRoutes = new List<CombatComboRoute>();

        public CombatMoveData FindMove(string moveId)
        {
            return moves.Find(m => m != null && m.moveId == moveId);
        }
    }
}
`;
}

export function generateUnityImporterScript(): string {
  return `// ${GENERATOR_BANNER}: editor importer for combatforge_<weapon>.json bundles.
// Place under Assets/CombatForge/Editor/. Menu: Tools > CombatForge > Import JSON.
#if UNITY_EDITOR
using System;
using System.Collections.Generic;
using System.IO;
using UnityEditor;
using UnityEngine;

namespace CombatForge.EditorTools
{
    public static class CombatForgeImporter
    {
        const string OutputRoot = "Assets/CombatForge/Data";

        [MenuItem("Tools/CombatForge/Import JSON")]
        public static void ImportJsonMenu()
        {
            string path = EditorUtility.OpenFilePanel("Import CombatForge JSON", Application.dataPath, "json");
            if (string.IsNullOrEmpty(path)) return;
            var weapon = Import(File.ReadAllText(path));
            if (weapon != null)
            {
                Selection.activeObject = weapon;
                EditorGUIUtility.PingObject(weapon);
                Debug.Log($"[CombatForge] Imported {weapon.moves.Count} moves into {AssetDatabase.GetAssetPath(weapon)}");
            }
        }

        /// <summary>Creates or updates the weapon + move .asset files described by the JSON bundle.</summary>
        public static CombatWeaponData Import(string json)
        {
            var bundle = JsonUtility.FromJson<WeaponBundle>(json);
            if (bundle == null || string.IsNullOrEmpty(bundle.weaponId))
            {
                Debug.LogError("[CombatForge] Invalid JSON bundle (missing weaponId).");
                return null;
            }

            string folder = $"{OutputRoot}/{bundle.weaponId}";
            EnsureFolder(folder);

            string weaponPath = $"{folder}/{bundle.weaponId}.asset";
            var weapon = AssetDatabase.LoadAssetAtPath<CombatWeaponData>(weaponPath);
            if (weapon == null)
            {
                weapon = ScriptableObject.CreateInstance<CombatWeaponData>();
                AssetDatabase.CreateAsset(weapon, weaponPath);
            }

            weapon.weaponId = bundle.weaponId;
            weapon.displayName = bundle.displayName;
            weapon.category = bundle.category;
            weapon.description = bundle.description;
            weapon.bladeLength = bundle.bladeLength;
            weapon.dualWield = bundle.dualWield;
            if (ColorUtility.TryParseHtmlString(bundle.color, out var color)) weapon.color = color;

            weapon.moves.Clear();
            foreach (var src in bundle.moves)
            {
                string movePath = $"{folder}/{src.assetName}.asset";
                var move = AssetDatabase.LoadAssetAtPath<CombatMoveData>(movePath);
                if (move == null)
                {
                    move = ScriptableObject.CreateInstance<CombatMoveData>();
                    AssetDatabase.CreateAsset(move, movePath);
                }
                Fill(move, src, bundle.weaponId);
                EditorUtility.SetDirty(move);
                weapon.moves.Add(move);
            }

            weapon.comboRoutes.Clear();
            foreach (var r in bundle.comboRoutes)
            {
                weapon.comboRoutes.Add(new CombatComboRoute { routeId = r.routeId, name = r.name, moveIds = new List<string>(r.moveIds) });
            }

            EditorUtility.SetDirty(weapon);
            AssetDatabase.SaveAssets();
            AssetDatabase.Refresh();
            return weapon;
        }

        static void Fill(CombatMoveData move, MoveJson src, string weaponId)
        {
            move.moveId = src.moveId;
            move.displayName = src.displayName;
            move.weaponId = weaponId;
            move.traits = new List<string>(src.traits ?? Array.Empty<string>());
            move.motionType = ParseEnum(src.motionType, CombatMotionType.HorizontalSlash);
            move.totalFrames = src.totalFrames;
            move.fps = src.fps;
            move.hitstopFrames = src.hitstopFrames;
            move.staminaCost = src.staminaCost;
            move.baseDamage = src.baseDamage;
            move.poiseDamage = src.poiseDamage;
            move.knockback = src.knockback;
            move.description = src.description;

            move.windows.Clear();
            foreach (var w in src.windows)
            {
                move.windows.Add(new CombatFrameWindow { type = ParseEnum(w.type, CombatWindowType.Active), startFrame = w.startFrame, endFrame = w.endFrame });
            }

            move.hitboxes.Clear();
            foreach (var h in src.hitboxes)
            {
                move.hitboxes.Add(new CombatHitbox
                {
                    name = h.name,
                    shape = ParseEnum(h.shape, CombatHitboxShape.Capsule),
                    startFrame = h.startFrame,
                    endFrame = h.endFrame,
                    position = h.position,
                    eulerRotation = h.eulerRotation,
                    scale = h.scale,
                    damageMultiplier = h.damageMultiplier,
                    poiseMultiplier = h.poiseMultiplier,
                });
            }

            move.nextCombos.Clear();
            foreach (var l in src.nextCombos)
            {
                move.nextCombos.Add(new CombatComboLink { targetMoveId = l.targetMoveId, input = ParseEnum(l.input, CombatComboInput.Light), cancelFrame = l.cancelFrame });
            }
        }

        static T ParseEnum<T>(string value, T fallback) where T : struct
        {
            return Enum.TryParse(value, true, out T result) ? result : fallback;
        }

        static void EnsureFolder(string path)
        {
            string[] parts = path.Split('/');
            string current = parts[0];
            for (int i = 1; i < parts.Length; i++)
            {
                string next = $"{current}/{parts[i]}";
                if (!AssetDatabase.IsValidFolder(next)) AssetDatabase.CreateFolder(current, parts[i]);
                current = next;
            }
        }

        // ---- JsonUtility DTOs (enums are strings so the JSON stays readable)
        [Serializable] class WindowJson { public string type; public int startFrame; public int endFrame; }
        [Serializable] class HitboxJson { public string name; public string shape; public int startFrame; public int endFrame; public Vector3 position; public Vector3 eulerRotation; public Vector3 scale; public float damageMultiplier; public float poiseMultiplier; }
        [Serializable] class LinkJson { public string targetMoveId; public string targetAssetName; public string input; public int cancelFrame; }
        [Serializable] class RouteJson { public string routeId; public string name; public string[] moveIds; }
        [Serializable]
        class MoveJson
        {
            public string moveId; public string assetName; public string displayName; public string[] traits; public string motionType;
            public int totalFrames; public int fps; public int hitstopFrames; public float staminaCost; public float baseDamage; public float poiseDamage;
            public Vector3 knockback; public string description;
            public WindowJson[] windows; public HitboxJson[] hitboxes; public LinkJson[] nextCombos;
        }
        [Serializable]
        class WeaponBundle
        {
            public string generator; public int schemaVersion; public string weaponId; public string displayName; public string category; public string description;
            public string color; public float bladeLength; public bool dualWield; public MoveJson[] moves; public RouteJson[] comboRoutes;
        }
    }
}
#endif
`;
}

export function generateUnityBundle(weapon: WeaponArchetype, version: number): string {
  const naming = buildMoveNaming([weapon]);
  const bundle = {
    generator: GENERATOR_BANNER,
    schemaVersion: version,
    weaponId: weapon.id,
    displayName: weapon.name,
    category: weapon.category,
    description: weapon.description,
    color: weapon.color,
    bladeLength: Number(num(weapon.bladeLength)),
    dualWield: weapon.dualWield,
    moves: weapon.moves.map((m) => ({
      moveId: m.id,
      assetName: naming.get(m.id)!.rowName,
      displayName: m.name,
      traits: moveTraitTags(m),
      motionType: MOTION_ENUM[m.motionType],
      totalFrames: Math.round(m.totalFrames),
      fps: Math.round(m.fps),
      hitstopFrames: Math.round(m.hitstopFrames),
      staminaCost: Number(num(m.staminaCost)),
      baseDamage: Number(num(m.baseDamage)),
      poiseDamage: Number(num(m.poiseDamage)),
      knockback: vec(toUnityVector(m.knockback)),
      description: m.description ?? '',
      windows: m.windows.map((w) => ({ type: WINDOW_ENUM[w.type], startFrame: w.startFrame, endFrame: w.endFrame })),
      hitboxes: m.hitboxes.map((h) => ({
        name: h.name,
        shape: SHAPE_ENUM[h.shape],
        startFrame: h.startFrame,
        endFrame: h.endFrame,
        position: vec(toUnityVector(h.position)),
        eulerRotation: vec(toUnityEuler(h.rotation)),
        scale: vec(h.scale),
        damageMultiplier: Number(num(h.damageMultiplier)),
        poiseMultiplier: Number(num(h.poiseMultiplier)),
      })),
      nextCombos: m.nextCombos.map((l) => ({
        targetMoveId: l.targetMoveId,
        targetAssetName: linkTargetName(naming, l.targetMoveId),
        input: INPUT_ENUM[l.input],
        cancelFrame: getLinkStartFrame(m, l),
      })),
    })),
    comboRoutes: weapon.comboRoutes.map((r) => ({ routeId: r.id, name: r.name, moveIds: [...r.moveIds] })),
  };
  return `${JSON.stringify(bundle, null, 2)}\n`;
}

export function exportUnity(project: CombatProject, opts?: ExportOptions): ExportFile[] {
  const weapons = selectWeapons(project, opts);
  return [
    {
      filename: 'CombatMoveData.cs',
      language: 'csharp',
      mime: 'text/x-csharp',
      content: generateUnityMoveScript(),
      description: '[CreateAssetMenu] ScriptableObject 동작 데이터 + 직렬화 타입/열거형.',
    },
    {
      filename: 'CombatWeaponData.cs',
      language: 'csharp',
      mime: 'text/x-csharp',
      content: generateUnityWeaponScript(),
      description: '무기 ScriptableObject (동작 목록 + 콤보 루트).',
    },
    {
      filename: 'Editor/CombatForgeImporter.cs',
      language: 'csharp',
      mime: 'text/x-csharp',
      content: generateUnityImporterScript(),
      description: 'Tools/CombatForge/Import JSON 메뉴: JSON에서 .asset 생성/갱신.',
    },
    ...weapons.map(
      (w): ExportFile => ({
        filename: `combatforge_${weaponFileStem(w)}.json`,
        language: 'json',
        mime: 'application/json',
        content: generateUnityBundle(w, project.version),
        description: `${w.name} 번들 (동작 ${w.moves.length}개, JsonUtility 호환, X축 미러링 적용).`,
      }),
    ),
  ];
}
