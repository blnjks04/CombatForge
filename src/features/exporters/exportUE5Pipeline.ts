/**
 * UE5 production pipeline: shared, pure data for the editor Python importer
 * (`exportUE5Python.ts`) and the GAS C++ runtime (`exportUE5GAS.ts`).
 *
 * Rules (documented once, used everywhere):
 * - Montage path: `move.ueMontagePath` when set, otherwise
 *   `/Game/Combat/Montages/AM_<RowName>` (RowName = DataTable row, e.g. Greatsword_Light1).
 * - Notify tracks written by the importer start with `CF_` (the script only ever removes
 *   tracks with that prefix). Names: `CF_Win_<WindowType>`, `CF_Hitbox`, `CF_Cue`; when
 *   notifies of one group overlap in time, extra lanes `_2`, `_3`, ... are used.
 * - Time: notify start = frame / 60.0 s, state duration = (end - start + 1) / 60.0 s
 *   (frames are 0-based and inclusive).
 * - Hitbox socket: attachBone 'root' (or unset) -> no socket (NAME_None): the hitbox lives in
 *   the character's ground-root frame (origin = skeletal mesh component location, axes =
 *   owner actor rotation, X forward / Z up), i.e. exactly the DataTable "actor space" values.
 *   Any other bone name -> socket/bone of the skeletal mesh (offset/rotation relative to it).
 * - Hitbox size (cm): sphere radius = scale[0]; capsule radius = scale[0], half height =
 *   scale[1] / 2 + radius (UE capsule half height includes the hemispheres); box half extent =
 *   full size / 2 (same axes as the CSV Scale column).
 */
import type { FeedbackCueType, FrameWindowType, HitboxVolume, MoveData, WeaponArchetype } from '../../types/combat';
import { FEEDBACK_CUE_META, FEEDBACK_CUE_TYPES, WINDOW_TYPE_META } from '../../lib/constants';
import { getAttachBone, getFeedbackCues } from '../../lib/combatMath';
import {
  SHAPE_ENUM,
  WINDOW_ENUM,
  WINDOW_ENUM_ORDER,
  buildMoveNaming,
  num,
  pascalIdent,
  toUERotator,
  toUEScale,
  toUEVector,
  type MoveNaming,
} from './exportCommon';

export const UE_FPS = 60;
export const TRACK_PREFIX = 'CF_';
export const DEFAULT_MONTAGE_FOLDER = '/Game/Combat/Montages';
export const DEFAULT_DATA_TABLE_PATH = '/Game/Combat/Data/DT_CombatMoves';
export const DEFAULT_CPP_MODULE = 'CombatGame';
export const UE_JSON_FILENAME = 'DT_CombatMoves.json';

// ---------------------------------------------------------------- gameplay tags

export const windowTag = (type: FrameWindowType) => `Combat.Window.${WINDOW_ENUM[type]}`;

export const CUE_ENUM: Record<FeedbackCueType, string> = {
  camera_shake: 'CameraShake',
  sfx_swing: 'SfxSwing',
  sfx_impact: 'SfxImpact',
  vfx_spark: 'VfxSpark',
  rumble: 'Rumble',
  hit_flash: 'HitFlash',
  screen_flash: 'ScreenFlash',
  fov_kick: 'FovKick',
  slow_mo: 'SlowMo',
};
export const cueTag = (type: FeedbackCueType) => `Combat.Cue.${CUE_ENUM[type]}`;

export const HIT_EVENT_TAG = 'Combat.Event.Hit';
export const STATE_ATTACKING_TAG = 'Combat.State.Attacking';
export const DATA_STAMINA_COST_TAG = 'Combat.Data.StaminaCost';
export const DATA_DAMAGE_TAG = 'Combat.Data.Damage';
export const DATA_POISE_TAG = 'Combat.Data.Poise';

const WINDOW_TAG_COMMENTS: Record<FrameWindowType, string> = {
  startup: 'Startup frames (wind-up)',
  active: 'Active frames (hitboxes may connect)',
  recovery: 'Recovery frames',
  dodge_cancel: 'Move can be cancelled into a dodge',
  attack_cancel: 'Move can be cancelled into the next attack',
  hyper_armor: 'Hyper armor: ignore hit stagger',
  iframe: 'Invulnerable: ignore incoming damage',
  move_cancel: 'Move can be cancelled by locomotion input',
  jump_cancel: 'Move can be cancelled into a jump',
};

/** Every tag the Python importer and the GAS C++ reference (always merged into DefaultGameplayTags.ini). */
export function pipelineTags(): [string, string][] {
  return [
    ...WINDOW_ENUM_ORDER.map((t): [string, string] => [windowTag(t), `CombatForge window (loose tag while active): ${WINDOW_TAG_COMMENTS[t]}`]),
    ...FEEDBACK_CUE_TYPES.map((c): [string, string] => [cueTag(c), `CombatForge feedback cue event: ${FEEDBACK_CUE_META[c].label}`]),
    [HIT_EVENT_TAG, 'Gameplay event sent to the attacker when a CombatForge hitbox connects'],
    [STATE_ATTACKING_TAG, 'Owned while a UGA_CombatMove ability is active'],
    [DATA_STAMINA_COST_TAG, 'SetByCaller magnitude: stamina cost of a move (negative = spend)'],
    [DATA_DAMAGE_TAG, 'SetByCaller magnitude: raw hit damage (BaseDamage x hitbox multiplier)'],
    [DATA_POISE_TAG, 'SetByCaller magnitude: poise damage (PoiseDamage x hitbox multiplier)'],
  ];
}

// ---------------------------------------------------------------- montage paths

export function defaultMontagePath(rowName: string): string {
  return `${DEFAULT_MONTAGE_FOLDER}/AM_${rowName}`;
}

/** The montage the pipeline targets for a move (explicit path wins, else the default rule). */
export function resolveMontagePath(move: Pick<MoveData, 'ueMontagePath'>, rowName: string): string {
  const explicit = move.ueMontagePath?.trim();
  return explicit ? explicit : defaultMontagePath(rowName);
}

// ---------------------------------------------------------------- notify plan

export const framesToSecondsUE = (frame: number) => frame / UE_FPS;
/** Duration of an inclusive frame range in seconds. */
export const rangeSecondsUE = (startFrame: number, endFrame: number) => (endFrame - startFrame + 1) / UE_FPS;

interface NotifyBase {
  /** Track name WITHOUT the CF_ prefix (the script prepends TRACK_PREFIX). */
  track: string;
  /** Notify start = startFrame / 60.0 s (computed by the script). */
  startFrame: number;
}

export interface WindowNotify extends NotifyBase {
  kind: 'window';
  /** Inclusive; state duration = (endFrame - startFrame + 1) / 60.0 s. */
  endFrame: number;
  windowType: string;
  tag: string;
}

export interface HitboxNotify extends NotifyBase {
  kind: 'hitbox';
  endFrame: number;
  name: string;
  /** Empty string = root frame (NAME_None). */
  socket: string;
  shape: string;
  offset: { X: number; Y: number; Z: number };
  rotation: { Pitch: number; Yaw: number; Roll: number };
  radius: number;
  halfHeight: number;
  boxExtent: { X: number; Y: number; Z: number };
  damageMultiplier: number;
  poiseMultiplier: number;
  tag: string;
}

export interface CueNotify extends NotifyBase {
  kind: 'cue';
  cueType: string;
  tag: string;
  intensity: number;
  /** 0 when unset; seconds = durationFrames / 60.0. */
  durationFrames: number;
  pitch: number;
}

export type PipelineNotify = WindowNotify | HitboxNotify | CueNotify;

export interface PipelineTrack {
  name: string;
  /** Linear RGBA 0..1 track colour (from the app's timeline colours). */
  color: [number, number, number, number];
}

export interface PipelineMove {
  row: string;
  displayName: string;
  weapon: string;
  montage: string;
  /** True when the path came from move.ueMontagePath. */
  explicitMontage: boolean;
  totalFrames: number;
  tracks: PipelineTrack[];
  notifies: PipelineNotify[];
}

const r3 = (v: number) => Number(num(v, 3));
const r4 = (v: number) => Number(num(v, 4));
const int = (v: number) => (Number.isFinite(v) ? Math.round(v) : 0);

function hexToLinear(hex: string): [number, number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return [1, 1, 1, 1];
  const n = parseInt(m[1], 16);
  const ch = (v: number) => r3(v / 255);
  return [ch((n >> 16) & 255), ch((n >> 8) & 255), ch(n & 255), 1];
}

/**
 * Greedy lane assignment so notifies of one group never overlap on a track.
 * Items keep their order; returns the lane index (0-based) per item.
 */
function assignLanes(items: { startFrame: number; endFrame: number }[]): number[] {
  const order = items.map((_, i) => i).sort((a, b) => items[a].startFrame - items[b].startFrame || a - b);
  const laneEnds: number[] = [];
  const lanes = new Array<number>(items.length).fill(0);
  for (const i of order) {
    const it = items[i];
    let lane = laneEnds.findIndex((end) => end < it.startFrame);
    if (lane < 0) {
      lane = laneEnds.length;
      laneEnds.push(it.endFrame);
    } else laneEnds[lane] = it.endFrame;
    lanes[i] = lane;
  }
  return lanes;
}

const laneName = (base: string, lane: number) => (lane === 0 ? base : `${base}_${lane + 1}`);

export function hitboxNotifyValues(hb: HitboxVolume) {
  const loc = toUEVector(hb.position);
  const rot = toUERotator(hb.rotation);
  const s = toUEScale(hb.shape, hb.scale);
  const radius = hb.shape === 'box' ? 0 : s[0];
  const halfHeight = hb.shape === 'capsule' ? s[2] / 2 + s[0] : 0;
  const ext = hb.shape === 'box' ? [s[0] / 2, s[1] / 2, s[2] / 2] : [0, 0, 0];
  const bone = getAttachBone(hb);
  return {
    socket: bone === 'root' ? '' : bone,
    shape: SHAPE_ENUM[hb.shape],
    offset: { X: r3(loc[0]), Y: r3(loc[1]), Z: r3(loc[2]) },
    rotation: { Pitch: r3(rot.pitch), Yaw: r3(rot.yaw), Roll: r3(rot.roll) },
    radius: r3(radius),
    halfHeight: r3(halfHeight),
    boxExtent: { X: r3(ext[0]), Y: r3(ext[1]), Z: r3(ext[2]) },
  };
}

function buildMovePlan(weapon: WeaponArchetype, move: MoveData, n: MoveNaming): PipelineMove {
  const tracks: PipelineTrack[] = [];
  const notifies: PipelineNotify[] = [];
  const addTrack = (name: string, hex: string) => {
    if (!tracks.some((t) => t.name === name)) tracks.push({ name, color: hexToLinear(hex) });
  };

  // windows: one track per type (plus lanes for overlaps), in timeline row order
  for (const type of WINDOW_ENUM_ORDER) {
    const ws = move.windows.filter((w) => w.type === type).sort((a, b) => a.startFrame - b.startFrame);
    if (ws.length === 0) continue;
    const lanes = assignLanes(ws);
    ws.forEach((w, i) => {
      const track = laneName(`Win_${WINDOW_ENUM[type]}`, lanes[i]);
      addTrack(track, WINDOW_TYPE_META[type].color);
      notifies.push({
        kind: 'window',
        track,
        startFrame: int(w.startFrame),
        endFrame: int(w.endFrame),
        windowType: WINDOW_ENUM[type],
        tag: windowTag(type),
      });
    });
  }

  // hitboxes over their own active frames
  const hbs = move.hitboxes;
  const hbLanes = assignLanes(hbs);
  hbs.forEach((hb, i) => {
    const track = laneName('Hitbox', hbLanes[i]);
    addTrack(track, WINDOW_TYPE_META.active.color);
    notifies.push({
      kind: 'hitbox',
      track,
      startFrame: int(hb.startFrame),
      endFrame: int(hb.endFrame),
      name: hb.name,
      ...hitboxNotifyValues(hb),
      damageMultiplier: r4(hb.damageMultiplier),
      poiseMultiplier: r4(hb.poiseMultiplier),
      tag: HIT_EVENT_TAG,
    });
  });

  // feedback cues (instant notifies; same-frame cues go to extra lanes)
  const cues = getFeedbackCues(move);
  const cueLanes = assignLanes(cues.map((c) => ({ startFrame: int(c.frame), endFrame: int(c.frame) })));
  cues.forEach((c, i) => {
    const track = laneName('Cue', cueLanes[i]);
    addTrack(track, FEEDBACK_CUE_META.camera_shake.color);
    notifies.push({
      kind: 'cue',
      track,
      startFrame: int(c.frame),
      cueType: CUE_ENUM[c.type],
      tag: cueTag(c.type),
      intensity: r4(c.intensity),
      durationFrames: c.durationFrames && c.durationFrames > 0 ? int(c.durationFrames) : 0,
      pitch: r4(c.pitch && c.pitch > 0 ? c.pitch : 1),
    });
  });

  const explicit = !!move.ueMontagePath?.trim();
  const totalFrames = Math.max(1, int(move.totalFrames));
  return {
    row: n.rowName,
    displayName: move.name,
    weapon: pascalIdent(weapon.name, 'Weapon'),
    montage: resolveMontagePath(move, n.rowName),
    explicitMontage: explicit,
    totalFrames,
    tracks,
    notifies,
  };
}

/** Per-move notify plan for the given weapons (DataTable row order). */
export function buildPipelineMoves(weapons: WeaponArchetype[]): PipelineMove[] {
  const naming = buildMoveNaming(weapons);
  return weapons.flatMap((w) => w.moves.map((m) => buildMovePlan(w, m, naming.get(m.id)!)));
}

/** UE long package path check: `/Root/Folder/Asset` or object path `/Root/Folder/Asset.Asset`. */
export function montagePathProblem(path: string): string | null {
  const p = path.trim();
  if (!p) return null;
  if (!p.startsWith('/')) return '"/Game/"처럼 "/"로 시작하는 에셋 경로여야 합니다';
  if (/\s/.test(p)) return '공백을 포함할 수 없습니다';
  const m = /^((?:\/[A-Za-z0-9_-]+){2,})(?:\.([A-Za-z0-9_-]+))?$/.exec(p);
  if (!m) return '"/Game/Folder/AM_Name" 형식이어야 합니다 (영문/숫자/_/- 세그먼트, 빈 세그먼트 불가)';
  const asset = m[1].slice(m[1].lastIndexOf('/') + 1);
  if (m[2] && m[2] !== asset) return `오브젝트 이름 ".${m[2]}"이 에셋 이름 "${asset}"과 다릅니다`;
  return null;
}
