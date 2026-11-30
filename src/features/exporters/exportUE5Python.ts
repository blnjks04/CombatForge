/**
 * UE5 Editor Python importer (`import_combatforge.py`, UE 5.3+).
 *
 * The script is self-contained: the per-move notify plan (see exportUE5Pipeline.ts) is
 * embedded as a JSON string literal and parsed with json.loads. It
 *   1. reimports DT_CombatMoves.json into the DataTable,
 *   2. rebuilds the CombatForge-owned (CF_*) notify tracks of every move's AnimMontage
 *      (windows, hitboxes, feedback cues), never touching user tracks,
 *   3. saves the modified assets and prints a summary.
 * Output is deterministic (no dates, no random values).
 */
import type { WeaponArchetype } from '../../types/combat';
import { GENERATOR_BANNER } from './exportCommon';
import {
  DEFAULT_CPP_MODULE,
  DEFAULT_DATA_TABLE_PATH,
  DEFAULT_MONTAGE_FOLDER,
  TRACK_PREFIX,
  UE_FPS,
  UE_JSON_FILENAME,
  buildPipelineMoves,
  type PipelineMove,
} from './exportUE5Pipeline';

export interface UEPythonOptions {
  /** True when only a subset of the project's weapons is exported (DataTable reimport then defaults to off). */
  scoped?: boolean;
}

/** Python string-literal-safe text for a `"""..."""` (non-raw) literal. */
function pyTripleQuoted(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/"""/g, '\\"\\"\\"');
}

/** Python double-quoted literal (ASCII-safe via JSON escaping, which Python accepts for these escapes). */
const pyStr = (s: string) => JSON.stringify(s);

const commentSafe = (s: string) => s.replace(/[\r\n\u2028\u2029]+/g, ' ').replace(/[^\x20-\x7e]/g, '?');

/** Embedded data: one move per block, one notify per line (readable diffs, valid JSON). */
export function embedPipelineJson(moves: PipelineMove[]): string {
  if (moves.length === 0) return '[]';
  const blocks = moves.map((m) => {
    const head = JSON.stringify({
      row: m.row,
      displayName: m.displayName,
      weapon: m.weapon,
      montage: m.montage,
      explicitMontage: m.explicitMontage,
      totalFrames: m.totalFrames,
    });
    const notifies = m.notifies.map((n) => `      ${JSON.stringify(n)}`).join(',\n');
    return [
      `  ${head.slice(0, -1)},`,
      `    "tracks": ${JSON.stringify(m.tracks)},`,
      `    "notifies": [${notifies ? `\n${notifies}\n    ` : ''}]`,
      '  }',
    ].join('\n');
  });
  return `[\n${blocks.join(',\n')}\n]`;
}

export function generateUEPythonScript(weapons: WeaponArchetype[], opts: UEPythonOptions = {}): string {
  const moves = buildPipelineMoves(weapons);
  const notifyCount = moves.reduce((s, m) => s + m.notifies.length, 0);
  const rowWidth = Math.max(8, ...moves.map((m) => m.row.length));
  const moveList = moves.length
    ? moves
        .map((m) => `#   ${commentSafe(m.row).padEnd(rowWidth)}  ${commentSafe(m.montage)}${m.explicitMontage ? '' : ' (default)'}  ${m.totalFrames}f, ${m.notifies.length} notifies`)
        .join('\n')
    : '#   (no moves)';
  const fps = UE_FPS.toFixed(1);
  const reimport = opts.scoped
    ? `# Weapon-scoped export: the JSON only holds the selected weapon(s) and a reimport REPLACES every
# row of the DataTable, so it is off by default. Set True only if this table holds just these rows.
REIMPORT_DATA_TABLE = False`
    : `# Reimport the DataTable JSON into DATA_TABLE_PATH (replaces every row of the table).
REIMPORT_DATA_TABLE = True`;

  return `# ${GENERATOR_BANNER}: Unreal Editor Python importer (UE 5.3+).
#
# Run it INSIDE the Unreal Editor (Python Editor Script Plugin + Editor Scripting Utilities):
#   Output Log (command box set to "Python")  ->  py "C:/Path/To/import_combatforge.py"
#   or Tools -> Execute Python Script... and pick this file.
#
# What it does
#   1. Reimports ${UE_JSON_FILENAME} (next to this script) into the DataTable DATA_TABLE_PATH.
#   2. For every move: loads its AnimMontage, removes ONLY the notify tracks this script made
#      before (names starting with TRACK_PREFIX = "${TRACK_PREFIX}"; your own tracks are never touched),
#      then places on fresh ${TRACK_PREFIX}* tracks:
#        - AnimNotifyState_CombatWindow   one per frame window (adds Combat.Window.* loose tags)
#        - AnimNotifyState_CombatHitbox   one per hitbox over its active frames (socket sweep trace)
#        - AnimNotify_CombatCue           one per feedback cue (camera shake / SFX / VFX)
#   3. Saves the modified assets and prints a summary (moves processed / skipped / notifies placed).
#
# Montage per move: the move's "UE Montage Path" from CombatForge, otherwise the default
#   ${DEFAULT_MONTAGE_FOLDER}/AM_<RowName>   (RowName = DataTable row, e.g. Greatsword_Light1).
#   Missing montages are skipped with a warning.
# Time base: notify start = frame / ${fps} s, state duration = (end - start + 1) / ${fps} s
#   (CombatForge frames are 0-based and inclusive at ${UE_FPS} fps; the montage must start at frame 0).
# Hitboxes: socket = the hitbox's attach bone; "root" -> no socket (character ground-root frame:
#   skeletal mesh location + actor rotation). Offsets in cm, X forward / Y right / Z up
#   (UE.X = z*100, UE.Y = -x*100, UE.Z = y*100), same values as the DataTable Hitboxes column.
#
# Moves (${moves.length}, ${notifyCount} notifies):
${moveList}

import json
import os

import unreal

# =============================================================================
# CONFIG - edit these to match your project
# =============================================================================
# DataTable asset (Row Structure = CombatMoveRow from CombatMoveData.h). Create it once.
DATA_TABLE_PATH = ${pyStr(DEFAULT_DATA_TABLE_PATH)}
${reimport}
# DataTable JSON exported together with this script.
JSON_FILE_NAME = ${pyStr(UE_JSON_FILENAME)}
# Absolute path of the JSON file; empty = the folder this script is in.
JSON_PATH_OVERRIDE = ""
# C++ module that contains CombatNotifyStates.h (its folder name under Source/).
# Classes are looked up as /Script/<CPP_MODULE_NAME>.<ClassName>.
CPP_MODULE_NAME = ${pyStr(DEFAULT_CPP_MODULE)}
# True = only print what would change; no asset is modified or saved.
DRY_RUN = False
# Prefix of the notify tracks owned by this script. Only these tracks are ever removed.
TRACK_PREFIX = ${pyStr(TRACK_PREFIX)}
# Save the modified montages / DataTable at the end.
SAVE_ASSETS = True
# =============================================================================

FPS = ${fps}
NOTIFY_CLASS_NAMES = {
    "window": "AnimNotifyState_CombatWindow",
    "hitbox": "AnimNotifyState_CombatHitbox",
    "cue": "AnimNotify_CombatCue",
}

# Per-move notify plan generated by CombatForge. Frames are 0-based and inclusive.
CF_DATA_JSON = """
${pyTripleQuoted(embedPipelineJson(moves))}
"""
MOVES = json.loads(CF_DATA_JSON)


def log(msg):
    unreal.log("[CombatForge] " + msg)


def warn(msg):
    unreal.log_warning("[CombatForge] " + msg)


def error(msg):
    unreal.log_error("[CombatForge] " + msg)


def frame_to_seconds(frame):
    """CombatForge frame index -> montage time in seconds."""
    return frame / ${fps}


def range_seconds(start_frame, end_frame):
    """Length of an inclusive frame range in seconds."""
    return (end_frame - start_frame + 1) / ${fps}


def resolve_json_path():
    if JSON_PATH_OVERRIDE:
        return JSON_PATH_OVERRIDE
    script = globals().get("__file__")
    if script:
        return os.path.join(os.path.dirname(os.path.abspath(script)), JSON_FILE_NAME)
    return os.path.join(unreal.Paths.project_dir(), JSON_FILE_NAME)


def load_notify_classes():
    """C++ notify classes from CombatNotifyStates.h, or None when the module is not compiled."""
    classes = {}
    for kind, class_name in NOTIFY_CLASS_NAMES.items():
        path = "/Script/{}.{}".format(CPP_MODULE_NAME, class_name)
        cls = None
        try:
            cls = unreal.load_class(None, path)
        except Exception:
            cls = None
        if cls is None:
            error("C++ class {} not found. Copy CombatNotifyStates.h/.cpp into Source/{}/, compile, "
                  "and check CPP_MODULE_NAME.".format(path, CPP_MODULE_NAME))
            return None
        classes[kind] = cls
    return classes


def enum_value(enum_name, value_name):
    """unreal.<EnumName>.<VALUE> looked up without depending on Python name mangling."""
    enum_type = getattr(unreal, enum_name, None)
    if enum_type is None:
        return None
    key = value_name.replace("_", "").lower()
    for attr in dir(enum_type):
        if attr.replace("_", "").lower() == key:
            return getattr(enum_type, attr)
    return None


def set_props(notify, props):
    for prop, value in props:
        if value is None:
            continue
        try:
            notify.set_editor_property(prop, value)
        except Exception as exc:
            warn("could not set {} on {}: {}".format(prop, notify.get_name(), exc))


def set_tag(notify, prop, tag_name):
    """Sets an FGameplayTag property (import text first, C++ SetTagByName as fallback)."""
    try:
        tag = unreal.GameplayTag()
        tag.import_text('(TagName="{}")'.format(tag_name))
        notify.set_editor_property(prop, tag)
        if tag_name in notify.get_editor_property(prop).export_text():
            return True
    except Exception:
        pass
    try:
        notify.set_tag_by_name(tag_name)
        return True
    except Exception as exc:
        warn("could not set {} = {} on {}: {}".format(prop, tag_name, notify.get_name(), exc))
        return False


def vector(d):
    return unreal.Vector(d["X"], d["Y"], d["Z"])


def rotator(d):
    return unreal.Rotator(roll=d["Roll"], pitch=d["Pitch"], yaw=d["Yaw"])


def montage_length(montage):
    try:
        return float(montage.get_play_length())
    except Exception:
        pass
    try:
        return float(unreal.AnimationLibrary.get_sequence_length(montage))
    except Exception:
        return 0.0


def fit_to_length(start, duration, length):
    """Clamps a notify into the montage. None when it starts after the end."""
    if length <= 0.0:
        return start, duration
    if start >= length:
        return None
    return start, min(duration, length - start)


def track_names(montage):
    return [str(name) for name in unreal.AnimationLibrary.get_animation_notify_track_names(montage)]


def remove_cf_tracks(montage):
    """Removes the tracks (and their notifies) created by a previous run. User tracks stay."""
    removed = 0
    for name in track_names(montage):
        if name.startswith(TRACK_PREFIX):
            if not DRY_RUN:
                unreal.AnimationLibrary.remove_animation_notify_track(montage, name)
            removed += 1
    return removed


def add_cf_tracks(montage, tracks):
    existing = set(track_names(montage))
    for track in tracks:
        name = TRACK_PREFIX + track["name"]
        if name in existing:
            continue
        r, g, b, a = track["color"]
        unreal.AnimationLibrary.add_animation_notify_track(montage, name, unreal.LinearColor(r, g, b, a))
        existing.add(name)


def place_window(montage, cls, item, length):
    span = fit_to_length(frame_to_seconds(item["startFrame"]), range_seconds(item["startFrame"], item["endFrame"]), length)
    if span is None:
        return None
    notify = unreal.AnimationLibrary.add_animation_notify_state_event(
        montage, TRACK_PREFIX + item["track"], span[0], span[1], cls)
    if notify is None:
        return None
    set_tag(notify, "window_tag", item["tag"])
    set_props(notify, [("window_type", enum_value("CombatWindowType", item["windowType"]))])
    return notify


def place_hitbox(montage, cls, item, move, length):
    span = fit_to_length(frame_to_seconds(item["startFrame"]), range_seconds(item["startFrame"], item["endFrame"]), length)
    if span is None:
        return None
    notify = unreal.AnimationLibrary.add_animation_notify_state_event(
        montage, TRACK_PREFIX + item["track"], span[0], span[1], cls)
    if notify is None:
        return None
    set_props(notify, [
        ("hitbox_name", unreal.Name(item["name"])),
        ("move_row_name", unreal.Name(move["row"])),
        ("socket_name", unreal.Name(item["socket"] or "None")),
        ("shape", enum_value("CombatHitboxShape", item["shape"])),
        ("offset", vector(item["offset"])),
        ("rotation", rotator(item["rotation"])),
        ("radius", item["radius"]),
        ("half_height", item["halfHeight"]),
        ("box_extent", vector(item["boxExtent"])),
        ("damage_multiplier", item["damageMultiplier"]),
        ("poise_multiplier", item["poiseMultiplier"]),
    ])
    set_tag(notify, "hit_event_tag", item["tag"])
    return notify


def place_cue(montage, cls, item, length):
    start = frame_to_seconds(item["startFrame"])
    if length > 0.0 and start > length:
        return None
    notify = unreal.AnimationLibrary.add_animation_notify_event(
        montage, TRACK_PREFIX + item["track"], min(start, length) if length > 0.0 else start, cls)
    if notify is None:
        return None
    set_props(notify, [
        ("cue_type", enum_value("CombatCueType", item["cueType"])),
        ("intensity", item["intensity"]),
        ("duration", frame_to_seconds(item["durationFrames"])),
        ("pitch", item["pitch"]),
    ])
    set_tag(notify, "cue_tag", item["tag"])
    return notify


def describe(item):
    if item["kind"] == "cue":
        return "{} cue @ {:.4f}s (frame {})".format(item["cueType"], frame_to_seconds(item["startFrame"]), item["startFrame"])
    label = item["windowType"] if item["kind"] == "window" else "hitbox '{}'".format(item["name"])
    return "{} {:.4f}s + {:.4f}s (frames {}-{})".format(
        label, frame_to_seconds(item["startFrame"]), range_seconds(item["startFrame"], item["endFrame"]),
        item["startFrame"], item["endFrame"])


def reimport_data_table():
    """Step 1. Returns the DataTable when it was modified."""
    if not REIMPORT_DATA_TABLE:
        log("Step 1: DataTable reimport is off (REIMPORT_DATA_TABLE = False).")
        return None
    json_path = resolve_json_path()
    if not os.path.isfile(json_path):
        warn("Step 1: {} not found. Put {} next to this script or set JSON_PATH_OVERRIDE.".format(json_path, JSON_FILE_NAME))
        return None
    if not unreal.EditorAssetLibrary.does_asset_exist(DATA_TABLE_PATH):
        warn("Step 1: DataTable {} does not exist. Create it once (Content Browser > Add > Miscellaneous > "
             "Data Table, Row Structure = CombatMoveRow, or drag in DT_CombatMoves.csv) and run again.".format(DATA_TABLE_PATH))
        return None
    table = unreal.EditorAssetLibrary.load_asset(DATA_TABLE_PATH)
    if not isinstance(table, unreal.DataTable):
        warn("Step 1: {} is not a DataTable.".format(DATA_TABLE_PATH))
        return None
    if DRY_RUN:
        log("Step 1: [dry run] would reimport {} into {}".format(json_path, DATA_TABLE_PATH))
        return None
    if not unreal.DataTableFunctionLibrary.fill_data_table_from_json_file(table, json_path):
        error("Step 1: reimport of {} failed (Row Structure must be CombatMoveRow).".format(json_path))
        return None
    rows = unreal.DataTableFunctionLibrary.get_data_table_row_names(table)
    log("Step 1: DataTable {} reimported ({} rows).".format(DATA_TABLE_PATH, len(rows)))
    return table


def process_move(move, classes, cleaned, stats):
    """Step 2 for one move. Returns the montage when it was modified."""
    path = move["montage"]
    if not unreal.EditorAssetLibrary.does_asset_exist(path):
        warn("{}: montage {} not found, skipped (create it there or set the move's UE Montage Path).".format(move["row"], path))
        stats["skipped"] += 1
        return None
    montage = unreal.EditorAssetLibrary.load_asset(path)
    if not isinstance(montage, unreal.AnimMontage):
        warn("{}: {} is not an AnimMontage, skipped.".format(move["row"], path))
        stats["skipped"] += 1
        return None
    length = montage_length(montage)
    if length > 0.0 and frame_to_seconds(move["totalFrames"]) > length + 0.0001:
        warn("{}: montage is {:.3f}s but the move is {:.3f}s ({} frames); notifies past the end are clamped or skipped.".format(
            move["row"], length, frame_to_seconds(move["totalFrames"]), move["totalFrames"]))
    key = path.lower()
    if key not in cleaned:
        stats["tracks_removed"] += remove_cf_tracks(montage)
        cleaned.add(key)
    stats["processed"] += 1
    if DRY_RUN:
        for item in move["notifies"]:
            log("  [dry run] {} -> {}{}: {}".format(move["row"], TRACK_PREFIX, item["track"], describe(item)))
        return None
    add_cf_tracks(montage, move["tracks"])
    for item in move["notifies"]:
        kind = item["kind"]
        if kind == "window":
            notify = place_window(montage, classes["window"], item, length)
        elif kind == "hitbox":
            notify = place_hitbox(montage, classes["hitbox"], item, move, length)
        else:
            notify = place_cue(montage, classes["cue"], item, length)
        if notify is None:
            warn("{}: could not place {}".format(move["row"], describe(item)))
        else:
            stats["notifies"] += 1
    return montage


def main():
    log("Import started: {} moves, DRY_RUN = {}".format(len(MOVES), DRY_RUN))
    stats = {"processed": 0, "skipped": 0, "notifies": 0, "tracks_removed": 0, "saved": 0}
    classes = load_notify_classes()
    if classes is None and not DRY_RUN:
        error("Aborted: the CombatForge notify classes are missing (nothing was changed).")
        return stats
    modified = {}
    with unreal.ScopedEditorTransaction("CombatForge: import combat notifies"):
        table = reimport_data_table()
        if table is not None:
            modified[table.get_path_name()] = table
        cleaned = set()
        with unreal.ScopedSlowTask(len(MOVES), "CombatForge: placing notifies") as task:
            task.make_dialog(True)
            for move in MOVES:
                if task.should_cancel():
                    warn("Cancelled by the user.")
                    break
                task.enter_progress_frame(1, "CombatForge: {} ({})".format(move["row"], move["montage"]))
                montage = process_move(move, classes, cleaned, stats)
                if montage is not None:
                    modified[montage.get_path_name()] = montage
    if SAVE_ASSETS and not DRY_RUN:
        for name in sorted(modified):
            if unreal.EditorAssetLibrary.save_loaded_asset(modified[name], False):
                stats["saved"] += 1
            else:
                warn("could not save " + name)
    log("Done: {processed} moves processed, {skipped} skipped, {notifies} notifies placed, "
        "{tracks_removed} old {prefix} tracks removed, {saved} assets saved.".format(prefix=TRACK_PREFIX, **stats))
    return stats


main()
`;
}
