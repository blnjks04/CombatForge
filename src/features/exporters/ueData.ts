/**
 * Compiled Unreal data, format `combatforge.ue.v1` (Phase 5, docs/phase5-contract.md §5).
 *
 * ONE JSON document in which the studio has already resolved every number the CombatForge Unreal plugin
 * (`unreal/CombatForge`) needs, using the studio's own resolvers (`resolveHitstop`, `resolveHitReaction`,
 * `getLinkWindow`, `resolveInputBuffer`, `predictContacts`, `getWhiffFrame`, `getCueDelay`, ...). The plugin never
 * re-derives a default: an absent v3 field reaches Unreal as the legacy value the resolver returned, so "absent field =
 * legacy behaviour" survives the trip.
 *
 * Units and spaces (everything the plugin reads):
 * - frames / ticks: 60 Hz integers (move frames are 0-based, ranges inclusive, ARCHITECTURE §11.2);
 * - distances: UE centimeters in the character's root space, X forward, Y right, Z up (`exportCommon.toUEVector`);
 *   field names end in `Cm`; rotations are FRotator degrees;
 * - `...Sec` seconds, `...Deg` degrees, `...Pct` percent.
 *
 * Array order is meaningful where the timing rules break ties: `moves[i].cues` is in the order buildFeelTimeline uses
 * (frame, then authoring order), `contacts` is sorted by frame.
 *
 * `exportId` is a content hash of the document without the `exportId` field (`computeExportId`). The plugin copies it
 * into every trace header so a trace recorded on stale data is detected.
 */
import type {
  CombatProject,
  EnemyAttackPattern,
  EnemyProfile,
  FeedbackCue,
  FeedbackCueType,
  HitboxShape,
  HurtboxVolume,
  MoveData,
  WeaponArchetype,
} from '../../types/combat';
import { computeHitDamage, computeHitPoise, getAttachBone, getLinkStartFrame, getRootMoves } from '../../lib/combatMath';
import { FEEL_LIMITS, LEGACY_PLAYER_BLOCKSTUN_FRAMES, LEGACY_PLAYER_HITSTUN_FRAMES } from '../../lib/feelDefaults';
import {
  type HitState,
  getCueDelay,
  getCueTrigger,
  getLinkWindow,
  isLinkBlocked,
  resolveFeelOptions,
  resolveHitReaction,
  resolveHitstop,
  resolveInputBuffer,
} from '../../lib/hitFeel';
import { CUE_DEFAULT_TICKS, DEFAULT_FLASH_COLOR, effectiveSlowMoScale, getWhiffFrame, predictContacts } from '../../lib/feelTimeline';
import { computeFrameAdvantage } from '../../lib/frameAdvantage';
import { sourceTimeAtFrame } from '../../lib/animWarp';
import { hurtboxScaleAt, resolveHurtboxes } from '../../lib/hurtbox';
import { evaluateRootMotion, segmentProgress } from '../feel/rootMotion';
import {
  GENERATOR_BANNER,
  INPUT_ENUM,
  SHAPE_ENUM,
  WINDOW_ENUM,
  buildMoveNaming,
  inputTag,
  num,
  selectWeapons,
  toUERotator,
  toUEScale,
  toUEVector,
  type ExportOptions,
} from './exportCommon';
import { CUE_ENUM, cueTag, resolveMontagePath, windowTag } from './exportUE5Pipeline';

export const UE_DATA_FORMAT = 'combatforge.ue.v1';
/** File name of the compiled data inside the UE5 export (JSON content; the editor factory imports `*.cfue`). */
export const UE_DATA_FILENAME = 'CombatForgeData.cfue';
export const UE_TICK_RATE = 60;
/** Duel get-up after launch / knockdown (`duelEngine.KNOCKDOWN_GETUP_FRAMES`, pinned by ueData.test). The scenario dummy has none. */
export const DUEL_KNOCKDOWN_GETUP_FRAMES = 24;

// ============================================================================ document types

export type UECondition = 'always' | 'on_hit' | 'on_whiff' | 'on_block';

export interface UEVec {
  X: number;
  Y: number;
  Z: number;
}
export interface UERot {
  Pitch: number;
  Yaw: number;
  Roll: number;
}

/** A volume (hitbox / hurtbox) in UE space, ready for an overlap test or a notify. */
export interface UEVolume {
  id: string;
  name: string;
  shape: 'Sphere' | 'Capsule' | 'Box';
  /** Bone / socket; '' = the character's root (ground point, actor rotation). */
  socket: string;
  offset: UEVec;
  rotation: UERot;
  /** Sphere / capsule radius (cm); 0 for boxes. */
  radiusCm: number;
  /** UE capsule half height incl. the hemispheres (cm); 0 unless capsule. */
  halfHeightCm: number;
  /** Box half extent (cm, UE local axes); zero unless box. */
  boxExtentCm: UEVec;
  damageMultiplier: number;
}

export interface UEHitbox extends UEVolume {
  startFrame: number;
  endFrame: number;
  poiseMultiplier: number;
  /**
   * BaseDamage × damageMultiplier × player attack power, before the victim's defense (display / notifies). The plugin
   * applies attack power and defense as attributes in UCFDamageExecution (SetByCaller Combat.Data.Damage = baseDamage ×
   * damageMultiplier), which equals computeHitDamage for the same stats (src/features/exporters/ueDamage.ts).
   */
  damage: number;
  /** PoiseDamage × poiseMultiplier. SetByCaller Combat.Data.Poise. */
  poise: number;
}

export interface UEWindow {
  id: string;
  /** Studio key, e.g. 'attack_cancel'. */
  type: string;
  /** UE enum name, e.g. 'AttackCancel'. */
  typeName: string;
  tag: string;
  startFrame: number;
  endFrame: number;
  /** Cancel windows only; 'always' for everything else. */
  condition: UECondition;
}

export interface UELinkRange {
  startFrame: number;
  endFrame: number;
  /** The link only happens when the source ends (start = end = totalFrames). */
  atMoveEnd: boolean;
}

export interface UELink {
  id: string;
  targetMoveId: string;
  targetRow: string;
  input: string;
  inputName: string;
  inputTag: string;
  direction: string;
  condition: UECondition;
  /** Visual cross-fade only (0..30), never changes gameplay ticks. */
  blendFrames: number;
  /** Explicit cancel frame, or null (derived from the windows). */
  cancelFrame: number | null;
  /** `getLinkWindow` for each hit state of the source execution; `{blocked}` = the link cannot be taken then. */
  windows: Record<HitState, UELinkRange | { blocked: 'link_condition' | 'window_condition' }>;
}

export interface UECue {
  id: string;
  type: FeedbackCueType;
  /** UE enum name, e.g. 'SfxImpact'. */
  typeName: string;
  /** Combat.Cue.* tag (the pre-v3 pipeline's cue event tag). */
  tag: string;
  /** GameplayCue tag the plugin executes (defined natively by the plugin). */
  gameplayCueTag: string;
  trigger: 'frame' | 'on_hit' | 'on_whiff' | 'on_block';
  /** Authored frame (frame cues: the firing frame; other triggers: an editor hint). */
  frame: number;
  /** `getCueDelay`: move frames after the trigger moment, on the move clock (a freeze does not consume it). */
  delayFrames: number;
  /** on_hit / on_block only: fire only for this hitbox (null = any). */
  hitboxId: string | null;
  /** Frame cues: false when `frame` is outside [0, totalFrames − 1] (never fires). */
  canFire: boolean;
  intensity: number;
  /** Effect length in REAL ticks (authored, else the studio default for the kind); null = instantaneous (sfx / vfx). */
  durationTicks: number | null;
  pitch: number;
  /** slow_mo: authored time scale (0.05..1), null otherwise. */
  timeScale: number | null;
  /** slow_mo: `effectiveSlowMoScale` after FeelOptions.slowMoScale (1 = no slow-mo); null otherwise. */
  effectiveTimeScale: number | null;
  fovDeg: number | null;
  /** hit_flash / screen_flash color, '#rrggbb'. */
  color: string | null;
  /** Which FeelOptions multiplier scales this cue's strength ('flash' | 'rumble' | 'shake' | 'slowMo'), or null. */
  feelScale: 'flash' | 'rumble' | 'shake' | 'slowMo' | null;
}

export interface UEHitstop {
  /** True when `move.hitstop` is authored; false = legacy `hitstopFrames` for both sides, freeze, no shake. */
  authored: boolean;
  /** Frames BEFORE FeelOptions.hitstopScale (what the designer authored). Engine comfort setting: round(base × scale). */
  baseAttackerFrames: number;
  baseVictimFrames: number;
  /** FeelOptions.hitstopScale the ticks below were computed with. */
  scale: number;
  /** N_a = `resolveHitstop(move, feel).attackerFrames` (ticks). */
  attackerTicks: number;
  /** N_v (ticks). */
  victimTicks: number;
  mode: 'freeze' | 'slow';
  /** Move frames per tick during a slow stop (0.02..0.5). */
  slowScale: number;
  /** Hit-shake peaks after FeelOptions.shakeScale (cm). */
  victimShakeCm: number;
  attackerShakeCm: number;
}

export interface UEReaction {
  type: 'none' | 'flinch' | 'stagger' | 'launch' | 'knockdown';
  hitstunFrames: number;
  blockstunFrames: number;
  knockbackCm: number;
  knockbackFrames: number;
  knockbackEasing: string;
  launchHeightCm: number;
  guardStaminaDamage: number;
}

export interface UEMove {
  id: string;
  name: string;
  weaponId: string;
  /** DataTable row name of the pre-v3 export (same naming rule). */
  row: string;
  tag: string;
  montage: string;
  explicitMontage: boolean;
  totalFrames: number;
  motionType: string;
  staminaCost: number;
  baseDamage: number;
  poiseDamage: number;
  /** Legacy `move.knockback` impulse (cm/s, UE axes); used only when `reaction` is null. */
  legacyKnockbackCmPerSec: UEVec;
  windows: UEWindow[];
  hitboxes: UEHitbox[];
  /** `predictContacts(move)`: the contacts a `forced` scenario injects (first frame of each hitbox), sorted by frame. */
  contacts: { frame: number; hitboxId: string }[];
  /** `getWhiffFrame(move)`: on_whiff cues fire at whiffFrame + delay when the execution had no contact. null = never. */
  whiffFrame: number | null;
  hitstop: UEHitstop;
  /** `resolveHitReaction(move)`; null = legacy (no stun, legacy knockback recoil). */
  reaction: UEReaction | null;
  cues: UECue[];
  links: UELink[];
  /** `resolveInputBuffer(move)` (frames). */
  inputBufferFrames: number;
  charge: {
    holdFrame: number;
    maxHoldFrames: number;
    damageScaleMax: number;
    poiseScaleMax: number;
    staminaPerSec: number;
  } | null;
  targeting: {
    turnRateDegPerSec: number;
    trackUntilFrame: number;
    warp: {
      startFrame: number;
      endFrame: number;
      maxCm: number;
      stopDistanceCm: number;
      /** Forward root motion authored inside the warp window (cm); scale = clamp((D − stop) / this, 0, 3). */
      authoredForwardCm: number;
    } | null;
  } | null;
  hurtboxWindows: { id: string; startFrame: number; endFrame: number; heightScale: number; radiusScale: number }[];
  /** `hurtboxScaleAt` per frame 0..total−1 as [height, radius]; null when the move has no hurtbox window. */
  hurtboxScaleByFrame: [number, number][] | null;
  rootMotion: { startFrame: number; endFrame: number; forwardCm: number; rightCm: number; yawDeg: number; easing: string }[];
  /**
   * `evaluateRootMotion` per frame 0..total−1 as [X cm, Y cm, yaw deg] relative to the frame-0 root (UE axes:
   * X forward, Y right; yaw + = right). null when the move has no root motion.
   */
  rootMotionByFrame: [number, number, number][] | null;
  animSpeed: { startFrame: number; endFrame: number; rate: number }[];
  /**
   * Montage position (s) at frame 0..total (total + 1 entries, linear in between): `sourceTimeAtFrame` minus the clip
   * start, so frame 0 = montage time 0. null = no anim speed segments: montage time = frame / 60.
   */
  montageTimeByFrame: number[] | null;
  /**
   * rootMotionBone (Phase 5, only when set): the bone whose travel / yaw were extracted into rootMotion. The plugin plays the
   * montage as a root-motion montage (in place) and moves the actor with the clock's root motion, so travel is not doubled.
   */
  clipBinding: { clipName: string; startTimeSec: number; rootMotionBone?: string } | null;
  /** `computeFrameAdvantage(move, {feel})` at the last predicted contact; null numbers = unknown. */
  frameData: { contactFrame: number | null; onHit: number | null; onBlock: number | null };
}

export interface UEPattern {
  id: string;
  name: string;
  totalFrames: number;
  telegraphStart: number;
  parryStart: number;
  parryEnd: number;
  activeStart: number;
  activeEnd: number;
  recoveryEnd: number;
  unguardable: boolean;
  damage: number;
  poiseDamage: number;
  motionType: string;
  phaseThresholdHpPct: number | null;
  /** v3 fields resolved to the Duel's numbers (absent = legacy). */
  hitstopFrames: number;
  playerHitstunFrames: number;
  playerBlockstunFrames: number;
  guardStaminaDamage: number;
  knockbackCm: number | null;
  trackUntilFrame: number | null;
  turnRateDegPerSec: number | null;
}

export interface UEEnemy {
  id: string;
  name: string;
  tier: string;
  maxHp: number;
  maxPoise: number;
  poiseRegenPerSec: number;
  defense: number;
  attackCadenceSec: number;
  attackDamage: number;
  patterns: UEPattern[];
  /** `resolveHurtboxes` (none authored = the default body capsule). */
  hurtboxes: UEVolume[];
}

export interface UEDataDocument {
  format: typeof UE_DATA_FORMAT;
  /** Content hash of this document without `exportId`. */
  exportId: string;
  generator: string;
  projectName: string;
  tickRate: number;
  units: { distance: 'cm'; time: '60 Hz ticks'; axes: 'UE: X forward, Y right, Z up' };
  /** `resolveFeelOptions(project)`; `authored` false = absent (all 1). */
  feel: { shakeScale: number; flashScale: number; hitstopScale: number; rumbleScale: number; slowMoScale: number; authored: boolean };
  /** Victim reactions `launch` / `knockdown` in the Duel add this many get-up frames before the actionable tick. */
  duelKnockdownGetupFrames: number;
  player: {
    attackPower: number;
    maxStamina: number;
    staminaRegenPerSec: number;
    staminaRegenDelaySec: number;
    guard: { stabilityPct: number; chipDamagePct: number; startupFrames: number } | null;
    hurtboxes: UEVolume[];
  };
  weapons: { id: string; name: string; category: string; moveIds: string[]; rootMoveIds: string[]; routes: { id: string; name: string; moveIds: string[] }[] }[];
  moves: UEMove[];
  enemies: UEEnemy[];
}

// ============================================================================ helpers

const r3 = (v: number) => Number(num(v, 3));
const r4 = (v: number) => Number(num(v, 4));
const r6 = (v: number) => Number(num(v, 6));
const int = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : 0);
const fin = (v: unknown, fb = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fb);
const uevec = (v: [number, number, number]): UEVec => ({ X: r3(v[0]), Y: r3(v[1]), Z: r3(v[2]) });
const cond = (c: string | undefined): UECondition => (c === 'on_hit' || c === 'on_block' || c === 'on_whiff' ? c : 'always');

/** Volume in UE space (same conversion as the pre-v3 hitbox notifies, `exportUE5Pipeline.hitboxNotifyValues`). */
function ueVolume(v: Pick<HurtboxVolume, 'id' | 'name' | 'shape' | 'position' | 'rotation' | 'scale' | 'attachBone' | 'damageMultiplier'>): UEVolume {
  const shape: HitboxShape = v.shape === 'sphere' || v.shape === 'box' ? v.shape : 'capsule';
  const loc = toUEVector(v.position);
  const rot = toUERotator(v.rotation);
  const s = toUEScale(shape, v.scale);
  const bone = getAttachBone(v);
  return {
    id: v.id,
    name: v.name,
    shape: SHAPE_ENUM[shape] as UEVolume['shape'],
    socket: bone === 'root' ? '' : bone,
    offset: uevec(loc),
    rotation: { Pitch: r3(rot.pitch), Yaw: r3(rot.yaw), Roll: r3(rot.roll) },
    radiusCm: r3(shape === 'box' ? 0 : s[0]),
    halfHeightCm: r3(shape === 'capsule' ? s[2] / 2 + s[0] : 0),
    boxExtentCm: shape === 'box' ? { X: r3(s[0] / 2), Y: r3(s[1] / 2), Z: r3(s[2] / 2) } : { X: 0, Y: 0, Z: 0 },
    damageMultiplier: r4(fin(v.damageMultiplier, 1)),
  };
}

function cueFeelScale(type: FeedbackCueType): UECue['feelScale'] {
  switch (type) {
    case 'hit_flash':
    case 'screen_flash':
      return 'flash';
    case 'rumble':
      return 'rumble';
    case 'camera_shake':
    case 'fov_kick':
      return 'shake';
    case 'slow_mo':
      return 'slowMo';
    default:
      return null;
  }
}

function cueDurationTicks(cue: FeedbackCue): number | null {
  const d = cue.durationFrames;
  if (d !== undefined && Number.isFinite(d) && d > 0) return Math.round(d);
  switch (cue.type) {
    case 'slow_mo':
    case 'hit_flash':
    case 'screen_flash':
    case 'fov_kick':
    case 'rumble':
      return CUE_DEFAULT_TICKS[cue.type];
    case 'camera_shake':
      return 12; // feelTimeline registerEffect default
    default:
      return null;
  }
}

/** Cues in buildFeelTimeline's order (frame, then authoring order): that order breaks firing ties. */
function compileCues(move: MoveData, feel: ReturnType<typeof resolveFeelOptions>): UECue[] {
  const total = Math.max(1, int(move.totalFrames));
  const list = [...(move.feedbackCues ?? [])].map((cue, i) => ({ cue, i })).sort((a, b) => a.cue.frame - b.cue.frame || a.i - b.i);
  return list.map(({ cue }) => {
    const trigger = getCueTrigger(cue);
    const frame = Math.round(fin(cue.frame, -1));
    const isSlow = cue.type === 'slow_mo';
    return {
      id: cue.id,
      type: cue.type,
      typeName: CUE_ENUM[cue.type],
      tag: cueTag(cue.type),
      gameplayCueTag: `GameplayCue.CombatForge.${CUE_ENUM[cue.type]}`,
      trigger,
      frame,
      delayFrames: getCueDelay(cue),
      hitboxId: trigger === 'on_hit' || trigger === 'on_block' ? (cue.hitboxId ? cue.hitboxId : null) : null,
      canFire: trigger !== 'frame' || (frame >= 0 && frame <= total - 1),
      intensity: r4(Math.max(0, fin(cue.intensity, 0))),
      durationTicks: cueDurationTicks(cue),
      pitch: r4(cue.pitch && cue.pitch > 0 ? cue.pitch : 1),
      timeScale: isSlow ? r4(Math.min(FEEL_LIMITS.slowMoTimeScale.max, Math.max(FEEL_LIMITS.slowMoTimeScale.min, fin(cue.timeScale, 0.3)))) : null,
      effectiveTimeScale: isSlow ? r6(effectiveSlowMoScale(cue, feel.slowMoScale)) : null,
      fovDeg: cue.type === 'fov_kick' ? r3(fin(cue.fovDeg, 0)) : null,
      color: cue.type === 'hit_flash' || cue.type === 'screen_flash' ? (typeof cue.color === 'string' && cue.color ? cue.color : DEFAULT_FLASH_COLOR) : null,
      feelScale: cueFeelScale(cue.type),
    };
  });
}

function compileLink(source: MoveData, link: MoveData['nextCombos'][number], rowOf: (id: string) => string): UELink {
  const range = (hs: HitState): UELink['windows'][HitState] => {
    const w = getLinkWindow(source, link, hs);
    return isLinkBlocked(w) ? { blocked: w.blocked } : { startFrame: w.startFrame, endFrame: w.endFrame, atMoveEnd: w.atMoveEnd };
  };
  // getLinkStartFrame is the legacy rule the windows extend; touching it keeps the import honest for readers.
  void getLinkStartFrame;
  return {
    id: link.id,
    targetMoveId: link.targetMoveId,
    targetRow: rowOf(link.targetMoveId),
    input: link.input,
    inputName: INPUT_ENUM[link.input] ?? link.input,
    inputTag: inputTag(link.input),
    direction: link.direction ?? 'any',
    condition: cond(link.condition),
    blendFrames: Math.max(0, Math.min(FEEL_LIMITS.blendFrames.max, int(fin(link.blendFrames, 0)))),
    cancelFrame: typeof link.cancelFrame === 'number' && Number.isFinite(link.cancelFrame) ? Math.round(link.cancelFrame) : null,
    windows: { none: range('none'), hit: range('hit'), blocked: range('blocked') },
  };
}

function compileMove(
  project: CombatProject,
  weapon: WeaponArchetype,
  move: MoveData,
  naming: ReturnType<typeof buildMoveNaming>,
  feel: ReturnType<typeof resolveFeelOptions>,
): UEMove {
  const n = naming.get(move.id)!;
  const total = Math.max(1, int(move.totalFrames));
  const hs = resolveHitstop(move, feel);
  const base = move.hitstop
    ? { a: Math.max(0, fin(move.hitstop.attackerFrames, 0)), v: Math.max(0, fin(move.hitstop.victimFrames, 0)) }
    : { a: Math.max(0, fin(move.hitstopFrames, 0)), v: Math.max(0, fin(move.hitstopFrames, 0)) };
  const reaction = resolveHitReaction(move);
  const rowOf = (id: string) => naming.get(id)?.rowName ?? id;
  const adv = computeFrameAdvantage(move, { feel });

  const rm = move.rootMotion ?? [];
  const rmFrames: [number, number, number][] | null = rm.length
    ? Array.from({ length: total }, (_, f) => {
        const s = evaluateRootMotion(move, f);
        const ue = toUEVector(s.offset);
        return [r3(ue[0]), r3(ue[1]), r3(s.yawDeg)];
      })
    : null;
  const hasAnimSpeed = !!move.animSpeed && move.animSpeed.length > 0;
  const t0 = sourceTimeAtFrame(move, 0);
  const montageTimes = hasAnimSpeed ? Array.from({ length: total + 1 }, (_, f) => r6(sourceTimeAtFrame(move, f) - t0)) : null;
  const hbw = move.hurtboxWindows ?? [];

  const tg = move.targeting;
  let targeting: UEMove['targeting'] = null;
  if (tg) {
    const w = tg.warp;
    let warp: NonNullable<UEMove['targeting']>['warp'] = null;
    if (w) {
      // same window and forward integral as lib/targeting (createIntegrator: ws..we, we = ws + max(1, end − ws))
      const ws = Math.min(fin(w.startFrame), fin(w.endFrame));
      const we = ws + Math.max(1, Math.max(fin(w.startFrame), fin(w.endFrame)) - ws);
      let fwd = 0;
      for (const s of rm) if (s.forwardMeters) fwd += fin(s.forwardMeters) * (segmentProgress(s, we) - segmentProgress(s, ws));
      warp = {
        startFrame: int(w.startFrame),
        endFrame: int(w.endFrame),
        maxCm: r3(fin(w.maxMeters) * 100),
        stopDistanceCm: r3(Math.max(0, fin(w.stopDistance)) * 100),
        authoredForwardCm: r3(fwd * 100),
      };
    }
    targeting = { turnRateDegPerSec: r3(Math.max(0, fin(tg.turnRateDegPerSec))), trackUntilFrame: int(tg.trackUntilFrame), warp };
  }

  return {
    id: move.id,
    name: move.name,
    weaponId: weapon.id,
    row: n.rowName,
    tag: n.tag,
    montage: resolveMontagePath(move, n.rowName),
    explicitMontage: !!move.ueMontagePath?.trim(),
    totalFrames: total,
    motionType: move.motionType,
    staminaCost: r4(fin(move.staminaCost)),
    baseDamage: r4(fin(move.baseDamage)),
    poiseDamage: r4(fin(move.poiseDamage)),
    legacyKnockbackCmPerSec: uevec(toUEVector(move.knockback)),
    windows: move.windows.map((w) => ({
      id: w.id,
      type: w.type,
      typeName: WINDOW_ENUM[w.type],
      tag: windowTag(w.type),
      startFrame: int(w.startFrame),
      endFrame: int(w.endFrame),
      condition: cond(w.condition),
    })),
    hitboxes: move.hitboxes.map((hb) => ({
      ...ueVolume({ ...hb, damageMultiplier: hb.damageMultiplier }),
      startFrame: int(hb.startFrame),
      endFrame: int(hb.endFrame),
      poiseMultiplier: r4(fin(hb.poiseMultiplier, 1)),
      damage: r4(computeHitDamage(move, hb, { player: project.player })),
      poise: r4(computeHitPoise(move, hb)),
    })),
    contacts: predictContacts(move).map((c) => ({ frame: c.frame, hitboxId: c.hitboxId })),
    whiffFrame: getWhiffFrame(move),
    hitstop: {
      authored: hs.authored,
      baseAttackerFrames: r4(base.a),
      baseVictimFrames: r4(base.v),
      scale: r4(feel.hitstopScale),
      attackerTicks: hs.attackerFrames,
      victimTicks: hs.victimFrames,
      mode: hs.mode,
      slowScale: r4(hs.slowScale),
      victimShakeCm: r3(hs.shakeAmplitude * 100),
      attackerShakeCm: r3(hs.attackerShakeAmplitude * 100),
    },
    reaction: reaction
      ? {
          type: reaction.type,
          hitstunFrames: reaction.hitstunFrames,
          blockstunFrames: reaction.blockstunFrames,
          knockbackCm: r3(reaction.knockbackMeters * 100),
          knockbackFrames: reaction.knockbackFrames,
          knockbackEasing: reaction.knockbackEasing,
          launchHeightCm: r3(reaction.launchHeightMeters * 100),
          guardStaminaDamage: r4(reaction.guardStaminaDamage),
        }
      : null,
    cues: compileCues(move, feel),
    links: move.nextCombos.map((l) => compileLink(move, l, rowOf)),
    inputBufferFrames: resolveInputBuffer(move),
    charge: move.charge
      ? {
          holdFrame: int(move.charge.holdFrame),
          maxHoldFrames: int(move.charge.maxHoldFrames),
          damageScaleMax: r4(fin(move.charge.damageScaleMax, 1)),
          poiseScaleMax: r4(fin(move.charge.poiseScaleMax, 1)),
          staminaPerSec: r4(fin(move.charge.staminaPerSec, 0)),
        }
      : null,
    targeting,
    hurtboxWindows: hbw.map((w) => ({ id: w.id, startFrame: int(w.startFrame), endFrame: int(w.endFrame), heightScale: r4(fin(w.heightScale, 1)), radiusScale: r4(fin(w.radiusScale, 1)) })),
    hurtboxScaleByFrame: hbw.length
      ? Array.from({ length: total }, (_, f) => {
          const s = hurtboxScaleAt(move, f);
          return [r4(s.heightScale), r4(s.radiusScale)] as [number, number];
        })
      : null,
    rootMotion: rm.map((s) => {
      const ue = toUEVector([-fin(s.lateralMeters), 0, fin(s.forwardMeters)]);
      return { startFrame: int(s.startFrame), endFrame: int(s.endFrame), forwardCm: r3(ue[0]), rightCm: r3(ue[1]), yawDeg: r3(fin(s.yawDeg)), easing: s.easing };
    }),
    rootMotionByFrame: rmFrames,
    animSpeed: (move.animSpeed ?? []).map((s) => ({ startFrame: int(s.startFrame), endFrame: int(s.endFrame), rate: r4(fin(s.rate, 1)) })),
    montageTimeByFrame: montageTimes,
    clipBinding: move.clipBinding
      ? {
          clipName: move.clipBinding.clipName,
          startTimeSec: r6(fin(move.clipBinding.startTimeSec, 0)),
          // absent unless set, so pre-Phase-5 documents (and their exportId) are unchanged
          ...(move.clipBinding.rootMotionBone ? { rootMotionBone: move.clipBinding.rootMotionBone } : {}),
        }
      : null,
    frameData: {
      contactFrame: adv.contactFrame,
      onHit: adv.onHit?.advantage ?? null,
      onBlock: adv.onBlock?.advantage ?? null,
    },
  };
}

function compilePattern(p: EnemyAttackPattern): UEPattern {
  return {
    id: p.id,
    name: p.name,
    totalFrames: int(p.totalFrames),
    telegraphStart: int(p.telegraphStart),
    parryStart: int(p.parryStart),
    parryEnd: int(p.parryEnd),
    activeStart: int(p.activeStart),
    activeEnd: int(p.activeEnd),
    recoveryEnd: int(p.recoveryEnd),
    unguardable: !!p.unguardable,
    damage: r4(fin(p.damage)),
    poiseDamage: r4(fin(p.poiseDamage)),
    motionType: p.motionType,
    phaseThresholdHpPct: p.phaseThresholdHpPct === undefined ? null : r4(fin(p.phaseThresholdHpPct)),
    // duelEngine: absent hitstop = none; stun 22 / 12; guard stamina = poiseDamage; knockback / tracking = legacy (null)
    hitstopFrames: p.hitstopFrames === undefined ? 0 : Math.round(Math.max(0, Math.min(60, fin(p.hitstopFrames)))),
    playerHitstunFrames:
      p.playerHitstunFrames === undefined ? LEGACY_PLAYER_HITSTUN_FRAMES : Math.round(Math.max(0, Math.min(180, fin(p.playerHitstunFrames, LEGACY_PLAYER_HITSTUN_FRAMES)))),
    playerBlockstunFrames: Math.round(Math.max(0, Math.min(180, fin(p.playerBlockstunFrames ?? LEGACY_PLAYER_BLOCKSTUN_FRAMES, LEGACY_PLAYER_BLOCKSTUN_FRAMES)))),
    guardStaminaDamage: r4(Math.max(0, fin(p.guardStaminaDamage ?? p.poiseDamage, 0))),
    knockbackCm: p.knockbackMeters === undefined ? null : r3(Math.max(0, Math.min(10, fin(p.knockbackMeters))) * 100),
    trackUntilFrame: p.trackUntilFrame === undefined ? null : int(p.trackUntilFrame),
    turnRateDegPerSec: p.turnRateDegPerSec === undefined ? null : r3(fin(p.turnRateDegPerSec)),
  };
}

function compileEnemy(e: EnemyProfile): UEEnemy {
  return {
    id: e.id,
    name: e.name,
    tier: e.tier,
    maxHp: r4(fin(e.maxHp)),
    maxPoise: r4(fin(e.maxPoise)),
    poiseRegenPerSec: r4(fin(e.poiseRegenPerSec)),
    defense: r4(fin(e.defense)),
    attackCadenceSec: r4(fin(e.attackCadenceSec)),
    attackDamage: r4(fin(e.attackDamage)),
    patterns: (e.patterns ?? []).map(compilePattern),
    hurtboxes: resolveHurtboxes(e.hurtboxes).map(ueVolume),
  };
}

// ============================================================================ public API

/** The compiled document WITHOUT a meaningful `exportId` (empty string); `compileUEData` fills it in. */
function compileBody(project: CombatProject, opts?: ExportOptions): UEDataDocument {
  const weapons = selectWeapons(project, opts);
  const naming = buildMoveNaming(weapons);
  const feel = resolveFeelOptions(project);
  const guard = project.player.guard;
  return {
    format: UE_DATA_FORMAT,
    exportId: '',
    generator: GENERATOR_BANNER,
    projectName: project.name,
    tickRate: UE_TICK_RATE,
    units: { distance: 'cm', time: '60 Hz ticks', axes: 'UE: X forward, Y right, Z up' },
    feel: { ...feel, authored: !!project.feelOptions },
    duelKnockdownGetupFrames: DUEL_KNOCKDOWN_GETUP_FRAMES,
    player: {
      attackPower: r4(fin(project.player.attackPower, 100)),
      maxStamina: r4(fin(project.player.maxStamina)),
      staminaRegenPerSec: r4(fin(project.player.staminaRegenPerSec)),
      staminaRegenDelaySec: r4(fin(project.player.staminaRegenDelaySec)),
      guard: guard
        ? {
            stabilityPct: r4(Math.max(0, Math.min(100, fin(guard.stabilityPct)))),
            chipDamagePct: r4(Math.max(0, Math.min(100, fin(guard.chipDamagePct)))),
            startupFrames: Math.max(0, int(guard.startupFrames)),
          }
        : null,
      hurtboxes: resolveHurtboxes(project.playerHurtboxes).map(ueVolume),
    },
    weapons: weapons.map((w) => ({
      id: w.id,
      name: w.name,
      category: w.category,
      moveIds: w.moves.map((m) => m.id),
      rootMoveIds: getRootMoves(w).map((m) => m.id),
      routes: w.comboRoutes.map((r) => ({ id: r.id, name: r.name, moveIds: [...r.moveIds] })),
    })),
    moves: weapons.flatMap((w) => w.moves.map((m) => compileMove(project, w, m, naming, feel))),
    enemies: project.enemies.map(compileEnemy),
  };
}

/** JSON with keys in insertion order (the compiler builds every object in a fixed order), no whitespace. */
function canonical(doc: UEDataDocument): string {
  const { exportId: _omit, ...rest } = doc;
  void _omit;
  return JSON.stringify(rest);
}

/** 64-bit FNV-1a over the UTF-16 code units of `text`, as 16 hex digits (two 32-bit halves, no BigInt). */
export function fnv1a64(text: string): string {
  // offset basis 0xcbf29ce484222325, prime 0x100000001b3 — computed on 16-bit limbs
  let h0 = 0x2325, h1 = 0x8422, h2 = 0x9ce4, h3 = 0xcbf2;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h0 ^= c & 0xff;
    h1 ^= c >>> 8; // fold the high byte into the next limb (stable, documented variant)
    // multiply by 0x0000_0100_0000_01b3
    const t0 = h0 * 0x1b3;
    const t1 = h1 * 0x1b3;
    const t2 = h2 * 0x1b3 + (h0 << 8);
    const t3 = h3 * 0x1b3 + (h1 << 8);
    const c1 = t1 + (t0 >>> 16);
    const c2 = t2 + (c1 >>> 16);
    h0 = t0 & 0xffff;
    h1 = c1 & 0xffff;
    h2 = c2 & 0xffff;
    h3 = (t3 + (c2 >>> 16)) & 0xffff;
  }
  const hex = (v: number) => v.toString(16).padStart(4, '0');
  return hex(h3) + hex(h2) + hex(h1) + hex(h0);
}

/** `cf1-` + 16 hex digits: the hash of the compiled document (all weapons unless `opts.weaponIds`). */
function exportIdOf(doc: UEDataDocument): string {
  return `cf1-${fnv1a64(canonical(doc))}`;
}

/** Compiles the project into the `combatforge.ue.v1` document (with its `exportId`). Pure and deterministic. */
export function compileUEData(project: CombatProject, opts?: ExportOptions): UEDataDocument {
  const doc = compileBody(project, opts);
  doc.exportId = exportIdOf(doc);
  return doc;
}

/**
 * Stable content hash of the compiled UE data of `project` (Phase 5 contract §4): equal projects give equal ids, any
 * change of a number the engine reads gives a new one. Same value as `compileUEData(project).exportId`.
 */
export function computeExportId(project: CombatProject, opts?: ExportOptions): string {
  return exportIdOf(compileBody(project, opts));
}

/** The data file text (pretty-printed, `\n` line ends, trailing newline). */
export function generateUEDataFile(project: CombatProject, opts?: ExportOptions): string {
  return `${JSON.stringify(compileUEData(project, opts), null, 1)}\n`;
}
