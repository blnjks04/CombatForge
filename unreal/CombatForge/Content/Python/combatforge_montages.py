"""
CombatForge montage stamping (plugin editor step, data format combatforge.ue.v1).

Reads a compiled CombatForgeData.cfue and stamps every move's montage with display-only notifies of the CombatForge
plugin (CF3 Window / CF3 Hitbox / CF3 Cue) on tracks named CF3_*. Only CF3_* tracks are removed and recreated; the
CF_* tracks of the pre-v3 import_combatforge.py and your own tracks are left alone.

Unlike the pre-v3 script, notifies are placed at the MONTAGE time of their frame (montageTimeByFrame, i.e. after the
move's anim speed segments), which is where the combat clock puts the montage on that frame. Hit-triggered cues are
placed where the studio predicts them (predicted contact frame + delay) and are labelled with their trigger.

Notifies of one kind that start at the same time go on extra lanes (CF3_Windows_2, ...), because UE would otherwise
move them to the next track. A move whose clipBinding has a rootMotionBone (the studio extracted the clip's travel into
the move's root motion) gets a root-motion montage (UCombatForgeEditorLibrary.set_montage_root_motion): the montage
plays in place and the combat clock moves the actor, so the travel is applied once.

The notifies never drive gameplay: UCombatForgeSubsystem reads the same .cfue and runs the 60 Hz clock.

Usage (Output Log, Python):
    import combatforge_montages
    combatforge_montages.run(r"C:/path/CombatForgeData.cfue")             # stamp and save
    combatforge_montages.run(r"C:/path/CombatForgeData.cfue", dry_run=True)
With no path it uses Project Settings > Plugins > CombatForge > Data File Path.
"""
import json
import os

import unreal

FORMAT = "combatforge.ue.v1"
TICK_RATE = 60.0
TRACK_PREFIX = "CF3_"
TRACKS = (
    ("Windows", (0.25, 0.55, 1.0, 1.0)),
    ("Hitboxes", (1.0, 0.3, 0.25, 1.0)),
    ("Cues", (1.0, 0.8, 0.2, 1.0)),
)
CLASS_PATHS = {
    "window": "/Script/CombatForge.CFAnimNotifyState_Window",
    "hitbox": "/Script/CombatForge.CFAnimNotifyState_Hitbox",
    "cue": "/Script/CombatForge.CFAnimNotify_Cue",
}


def log(msg):
    unreal.log("[CombatForge] " + msg)


def warn(msg):
    unreal.log_warning("[CombatForge] " + msg)


def settings_data_path():
    try:
        settings = unreal.get_default_object(unreal.load_class(None, "/Script/CombatForge.CombatForgeSettings"))
        path = str(settings.get_editor_property("data_file_path") or "").strip()
    except Exception:
        return ""
    if path and not os.path.isabs(path):
        path = os.path.join(unreal.Paths.project_dir(), path)
    return path


def load_data(path):
    with open(path, "r", encoding="utf-8") as f:
        data = json.load(f)
    if data.get("format") != FORMAT:
        raise ValueError("{} is not a {} file (format = {})".format(path, FORMAT, data.get("format")))
    return data


def montage_time(move, frame):
    """Montage seconds where the combat clock shows `frame` (frame 0 = 0 s)."""
    times = move.get("montageTimeByFrame")
    frame = max(0, min(frame, move["totalFrames"]))
    if times:
        return float(times[frame])
    return frame / TICK_RATE


def montage_span(move, start_frame, end_frame):
    """Inclusive frame range -> (start s, duration s)."""
    start = montage_time(move, start_frame)
    return start, max(1.0 / TICK_RATE / 4.0, montage_time(move, end_frame + 1) - start)


def predicted_cue_frame(move, cue):
    """Move frame a cue fires on (None when it never fires without other context)."""
    trig = cue["trigger"]
    if trig == "frame":
        return cue["frame"] + cue["delayFrames"]
    if trig == "on_whiff":
        return None if move.get("whiffFrame") is None else move["whiffFrame"] + cue["delayFrames"]
    contacts = [c for c in move.get("contacts", []) if not cue.get("hitboxId") or c["hitboxId"] == cue["hitboxId"]]
    if not contacts:
        return None
    return contacts[0]["frame"] + cue["delayFrames"]


def load_classes():
    classes = {}
    for kind, path in CLASS_PATHS.items():
        cls = unreal.load_class(None, path)
        if cls is None:
            raise RuntimeError("{} not found: enable the CombatForge plugin and restart the editor".format(path))
        classes[kind] = cls
    return classes


def set_props(notify, props):
    for name, value in props:
        try:
            notify.set_editor_property(name, value)
        except Exception as exc:
            warn("could not set {} on {}: {}".format(name, notify.get_name(), exc))


def vec(d):
    return unreal.Vector(d["X"], d["Y"], d["Z"])


def rot(d):
    return unreal.Rotator(roll=d["Roll"], pitch=d["Pitch"], yaw=d["Yaw"])


def clamp_span(start, duration, length):
    if length <= 0.0:
        return start, duration
    if start >= length:
        return None
    return start, min(duration, length - start)


def lane_track(montage, lanes, base, start):
    """Track for a notify of kind `base` starting at `start`.

    UE moves a notify that starts at the same time as another one on its track to the next track
    (UAnimSequenceBase::RefreshCacheData), which could be one of your tracks. Notifies of one kind that start together
    go on lanes CF3_<base>, CF3_<base>_2, ... instead; every lane is a CF3_* track, removed on the next run."""
    used = lanes.setdefault(base, [])
    for i, times in enumerate(used):
        if all(abs(t - start) > 1e-6 for t in times):
            times.append(start)
            return TRACK_PREFIX + base + ("" if i == 0 else "_{}".format(i + 1))
    used.append([start])
    name = TRACK_PREFIX + base + ("" if len(used) == 1 else "_{}".format(len(used)))
    if len(used) > 1:
        r, g, b, a = dict(TRACKS)[base]
        unreal.AnimationLibrary.add_animation_notify_track(montage, name, unreal.LinearColor(r, g, b, a))
    return name


def stamp_move(move, classes, length, montage, dry_run, lanes=None):
    lanes = {} if lanes is None else lanes
    placed = 0
    items = []
    for w in move["windows"]:
        items.append(("window", w, montage_span(move, w["startFrame"], w["endFrame"])))
    for h in move["hitboxes"]:
        items.append(("hitbox", h, montage_span(move, h["startFrame"], h["endFrame"])))
    for c in move["cues"]:
        if not c.get("canFire", True):
            continue
        frame = predicted_cue_frame(move, c)
        if frame is not None:
            items.append(("cue", c, (montage_time(move, frame), 0.0)))
    if dry_run:
        for kind, item, (start, dur) in items:
            log("  [dry run] {} {} {} @ {:.4f}s +{:.4f}s".format(move["row"], kind, item["id"], start, dur))
        return len(items)
    for kind, item, (start, dur) in items:
        if kind == "cue":
            if length > 0.0 and start > length:
                continue
            at = min(start, length) if length > 0 else start
            notify = unreal.AnimationLibrary.add_animation_notify_event(montage, lane_track(montage, lanes, "Cues", at), at, classes["cue"])
            if notify is None:
                continue
            set_props(notify, [
                ("move_id", move["id"]), ("cue_id", item["id"]), ("cue_type", item["type"]), ("trigger", item["trigger"]),
                ("gameplay_cue_tag", unreal.Name(item["gameplayCueTag"])), ("intensity", float(item["intensity"])),
                ("frame", int(item["frame"])), ("delay_frames", int(item["delayFrames"])),
            ])
        else:
            span = clamp_span(start, dur, length)
            if span is None:
                continue
            track = lane_track(montage, lanes, "Windows" if kind == "window" else "Hitboxes", span[0])
            notify = unreal.AnimationLibrary.add_animation_notify_state_event(montage, track, span[0], span[1], classes[kind])
            if notify is None:
                continue
            if kind == "window":
                set_props(notify, [
                    ("move_id", move["id"]), ("window_id", item["id"]), ("window_type", item["type"]),
                    ("condition", item["condition"]), ("window_tag", unreal.Name(item["tag"])),
                    ("start_frame", int(item["startFrame"])), ("end_frame", int(item["endFrame"])),
                ])
            else:
                set_props(notify, [
                    ("move_id", move["id"]), ("hitbox_id", item["id"]), ("hitbox_name", item["name"]),
                    ("shape", item["shape"].lower()), ("socket", unreal.Name(item["socket"] or "None")),
                    ("offset", vec(item["offset"])), ("rotation", rot(item["rotation"])),
                    ("radius", float(item["radiusCm"])), ("half_height", float(item["halfHeightCm"])),
                    ("box_extent", vec(item["boxExtentCm"])), ("damage", float(item["damage"])),
                    ("start_frame", int(item["startFrame"])), ("end_frame", int(item["endFrame"])),
                ])
        placed += 1
    return placed


def run(path=None, dry_run=False, save=True):
    path = path or settings_data_path()
    if not path or not os.path.isfile(path):
        raise RuntimeError("CombatForge data file not found: {!r} (pass a path or set Project Settings > Plugins > CombatForge)".format(path))
    data = load_data(path)
    classes = None if dry_run else load_classes()
    stats = {"moves": 0, "skipped": 0, "notifies": 0, "rootMotion": 0, "saved": 0}
    modified = {}
    cleaned = set()
    lanes = {}
    log("Stamping montages from {} (exportId {}, {} moves, dry_run={})".format(path, data.get("exportId"), len(data["moves"]), dry_run))
    with unreal.ScopedEditorTransaction("CombatForge: stamp CF3 notifies"):
        for move in data["moves"]:
            mpath = move["montage"]
            if not unreal.EditorAssetLibrary.does_asset_exist(mpath):
                warn("{}: montage {} not found, skipped".format(move["row"], mpath))
                stats["skipped"] += 1
                continue
            montage = unreal.EditorAssetLibrary.load_asset(mpath)
            if not isinstance(montage, unreal.AnimMontage):
                warn("{}: {} is not an AnimMontage, skipped".format(move["row"], mpath))
                stats["skipped"] += 1
                continue
            try:
                length = float(montage.get_play_length())
            except Exception:
                length = 0.0
            if not dry_run and mpath.lower() not in cleaned:
                # A montage shared by several moves is cleaned once, then stamped by each of them.
                cleaned.add(mpath.lower())
                for name in [str(n) for n in unreal.AnimationLibrary.get_animation_notify_track_names(montage)]:
                    if name.startswith(TRACK_PREFIX):
                        unreal.AnimationLibrary.remove_animation_notify_track(montage, name)
                for name, (r, g, b, a) in TRACKS:
                    unreal.AnimationLibrary.add_animation_notify_track(montage, TRACK_PREFIX + name, unreal.LinearColor(r, g, b, a))
            stats["notifies"] += stamp_move(move, classes, length, montage, dry_run, lanes.setdefault(mpath.lower(), {}))
            stats["moves"] += 1
            bone = (move.get("clipBinding") or {}).get("rootMotionBone")
            if bone:
                # The studio extracted this clip's travel / yaw along `bone` into the move's root motion: play the montage
                # in place (root motion enabled) and let the combat clock move the actor, so the travel is not doubled.
                if dry_run:
                    log("  [dry run] {} root motion montage (bone {})".format(move["row"], bone))
                else:
                    unreal.CombatForgeEditorLibrary.set_montage_root_motion(montage, True)
                stats["rootMotion"] += 1
            if not dry_run:
                modified[montage.get_path_name()] = montage
    if save and not dry_run:
        for m in modified.values():
            if unreal.EditorAssetLibrary.save_loaded_asset(m, False):
                stats["saved"] += 1
    log("Done: {moves} moves stamped, {skipped} skipped, {notifies} notifies, {rootMotion} root motion montages, {saved} saved.".format(**stats))
    return stats
