import type {
  AnimSpeedSegment,
  CancelCondition,
  ChargeSettings,
  ClipBinding,
  ComboInput,
  ComboLink,
  ComboRoute,
  CombatProject,
  CueTrigger,
  EnemyAttackPattern,
  EnemyProfile,
  EnemyTier,
  FeedbackCue,
  FeedbackCueType,
  FeelOptions,
  FrameWindow,
  FrameWindowType,
  GuardSettings,
  HitboxShape,
  HitboxVolume,
  HitReaction,
  HitReactionType,
  HitstopMode,
  HitstopSettings,
  HurtboxVolume,
  HurtboxWindow,
  InputDirection,
  MotionType,
  MoveData,
  PlayerStats,
  RootMotionEasing,
  RootMotionSegment,
  TargetingSettings,
  Vec3,
  WeaponArchetype,
  WeaponCategory,
} from '../types/combat';
import { PROJECT_SCHEMA_VERSION } from '../types/combat';
import {
  CANCEL_CONDITIONS,
  COMBO_INPUTS,
  CUE_TRIGGERS,
  DEFAULT_FPS,
  ENEMY_TIERS,
  FEEDBACK_CUE_TYPES,
  HIT_REACTION_TYPES,
  HITBOX_SHAPES,
  HITSTOP_MODES,
  INPUT_DIRECTIONS,
  MOTION_TYPES,
  ROOT_BONE,
  ROOT_MOTION_EASINGS,
  WEAPON_CATEGORIES,
  WINDOW_TYPES,
} from './constants';
import { createPlayerStats } from './factories';
import { DEFAULT_FEEL_OPTIONS, FEEL_LIMITS, NEW_CHARGE, NEW_GUARD, NEW_HIT_REACTION, NEW_HITSTOP, NEW_TARGETING, NEW_WARP } from './feelDefaults';
import { MAX_TOTAL_FRAMES } from './frames';
import { createId } from './id';
import { normBaseline } from './baseline/sanitize';

/** Project (de)serialization with tolerant normalization of user-supplied JSON. */

export type ParseResult =
  | {
      ok: true;
      project: CombatProject;
      warnings: string[];
      /** Schema version of the source data when it was migrated (1 or 2), else undefined. */
      migratedFrom?: number;
    }
  | { ok: false; error: string };

export function serializeProject(project: CombatProject): string {
  return JSON.stringify(project, null, 2);
}

type Obj = Record<string, unknown>;
type Limit = { readonly min: number; readonly max: number };
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const num = (v: unknown, d: number): number => (isNum(v) ? v : d);
const str = (v: unknown, d: string): string => (typeof v === 'string' ? v : d);
const oneOf = <T extends string>(v: unknown, list: readonly T[], d: T): T =>
  typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : d;
/** The value when it is a member of `list`, else undefined (unknown enum values are dropped). */
const optOneOf = <T extends string>(v: unknown, list: readonly T[]): T | undefined =>
  typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : undefined;
const vec3 = (v: unknown, d: Vec3): Vec3 =>
  Array.isArray(v) && v.length >= 3 ? [num(v[0], d[0]), num(v[1], d[1]), num(v[2], d[2])] : [...d];
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const clampTo = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
/** Finite number clamped into `l` (`d` when missing / not finite). */
const lim = (v: unknown, l: Limit, d: number): number => clampTo(num(v, d), l.min, l.max);
/** Integer clamped into `l`. */
const limInt = (v: unknown, l: Limit, d: number): number => Math.round(lim(v, l, d));
const nonNeg = (v: unknown, d: number): number => Math.max(0, num(v, d));
const HEX_COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
/** Guard startup frames have no FEEL_LIMITS entry; one second is plenty. */
const GUARD_STARTUP_LIMIT: Limit = { min: 0, max: 60 };

/*
 * Frame-range sanitizing.
 *
 * Legacy ranges (windows, hitboxes, root motion, cues, link cancel frames) are repaired so that
 * nothing downstream can blow up (a frame of 1e99 / -5 / NaN / "12" used to reach the Timeline and
 * crash it with "Invalid array length"): integers, never negative, start <= end, and any value beyond
 * the tool's hard frame limit (MAX_TOTAL_FRAMES) is pulled to the move's last frame. A merely stale
 * value inside that limit (e.g. a recovery window ending at 70 on a 62-frame move, saved by an older
 * build) is KEPT on purpose, so the validator still reports it (FRAME_OUT_OF_RANGE, CUE_OUT_OF_RANGE …)
 * and the designer can jump to it, exactly as before (an existing E2E spec relies on this).
 *
 * v3 ranges (anim speed, hurtbox windows, warp, charge hold frame, tracking frames) have no legacy
 * files to preserve, so they are clamped strictly into [0, totalFrames - 1].
 */
function legacyFrame(v: unknown, d: number, total: number): number {
  const hardLast = Math.max(total, MAX_TOTAL_FRAMES) - 1;
  const f = Math.round(num(v, d));
  if (f < 0) return 0;
  if (f > hardLast) return Math.max(0, total - 1);
  return f;
}

function legacyRange(sv: unknown, ev: unknown, total: number): { startFrame: number; endFrame: number } {
  const startFrame = legacyFrame(sv, 0, total);
  const endFrame = Math.max(startFrame, legacyFrame(ev, startFrame, total));
  return { startFrame, endFrame };
}

function strictFrame(v: unknown, d: number, total: number): number {
  return clampTo(Math.round(num(v, d)), 0, Math.max(0, total - 1));
}

function strictRange(sv: unknown, ev: unknown, total: number, dStart = 0): { startFrame: number; endFrame: number } {
  const startFrame = strictFrame(sv, dStart, total);
  const endFrame = clampTo(Math.round(num(ev, startFrame)), startFrame, Math.max(0, total - 1));
  return { startFrame, endFrame };
}

function normWindow(v: unknown, total: number): FrameWindow | null {
  if (!isObj(v)) return null;
  const range = legacyRange(v.startFrame, v.endFrame, total);
  const w: FrameWindow = {
    id: str(v.id, createId('win')),
    type: oneOf<FrameWindowType>(v.type, WINDOW_TYPES, 'active'),
    startFrame: range.startFrame,
    endFrame: range.endFrame,
  };
  const condition = optOneOf<CancelCondition>(v.condition, CANCEL_CONDITIONS);
  if (condition) w.condition = condition;
  return w;
}

function normHitbox(v: unknown, total: number): HitboxVolume | null {
  if (!isObj(v)) return null;
  const range = legacyRange(v.startFrame, v.endFrame, total);
  return {
    id: str(v.id, createId('hb')),
    name: str(v.name, 'Hitbox'),
    shape: oneOf<HitboxShape>(v.shape, HITBOX_SHAPES, 'sphere'),
    startFrame: range.startFrame,
    endFrame: range.endFrame,
    position: vec3(v.position, [0, 1, 1]),
    rotation: vec3(v.rotation, [0, 0, 0]),
    scale: vec3(v.scale, [0.3, 0.3, 0.3]),
    damageMultiplier: num(v.damageMultiplier, 1),
    poiseMultiplier: num(v.poiseMultiplier, 1),
    ...(typeof v.attachBone === 'string' ? { attachBone: v.attachBone } : {}),
  };
}

function normRootMotion(v: unknown, total: number): RootMotionSegment | null {
  if (!isObj(v)) return null;
  const range = legacyRange(v.startFrame, v.endFrame, total);
  return {
    id: str(v.id, createId('rm')),
    startFrame: range.startFrame,
    endFrame: range.endFrame,
    forwardMeters: num(v.forwardMeters, 0),
    lateralMeters: num(v.lateralMeters, 0),
    yawDeg: num(v.yawDeg, 0),
    easing: oneOf<RootMotionEasing>(v.easing, ROOT_MOTION_EASINGS, 'linear'),
  };
}

function normCue(v: unknown, total: number, hitboxIds: ReadonlySet<string>): FeedbackCue | null {
  if (!isObj(v)) return null;
  const cue: FeedbackCue = {
    id: str(v.id, createId('cue')),
    frame: legacyFrame(v.frame, 0, total),
    type: oneOf<FeedbackCueType>(v.type, FEEDBACK_CUE_TYPES, 'sfx_swing'),
    intensity: Math.max(0, num(v.intensity, 0.6)),
  };
  if (isNum(v.durationFrames)) cue.durationFrames = Math.max(0, Math.round(v.durationFrames));
  if (isNum(v.pitch) && v.pitch > 0) cue.pitch = v.pitch;
  // v3
  const trigger = optOneOf<CueTrigger>(v.trigger, CUE_TRIGGERS);
  if (trigger) cue.trigger = trigger;
  if (isNum(v.delayFrames)) cue.delayFrames = limInt(v.delayFrames, FEEL_LIMITS.cueDelayFrames, 0);
  // a filter on a hitbox that does not exist would silently never fire: drop it
  if (typeof v.hitboxId === 'string' && hitboxIds.has(v.hitboxId)) cue.hitboxId = v.hitboxId;
  if (isNum(v.timeScale)) cue.timeScale = lim(v.timeScale, FEEL_LIMITS.slowMoTimeScale, 1);
  if (isNum(v.fovDeg)) cue.fovDeg = lim(v.fovDeg, FEEL_LIMITS.fovDeg, 0);
  if (typeof v.color === 'string' && HEX_COLOR.test(v.color)) cue.color = v.color;
  return cue;
}

function normPattern(v: unknown): EnemyAttackPattern | null {
  if (!isObj(v)) return null;
  const totalFrames = Math.max(1, Math.round(num(v.totalFrames, 60)));
  const f = (x: unknown, d: number) => Math.round(num(x, d));
  const p: EnemyAttackPattern = {
    id: str(v.id, createId('pat')),
    name: str(v.name, 'Attack'),
    totalFrames,
    telegraphStart: f(v.telegraphStart, 0),
    parryStart: f(v.parryStart, 0),
    parryEnd: f(v.parryEnd, 0),
    activeStart: f(v.activeStart, 0),
    activeEnd: f(v.activeEnd, 0),
    recoveryEnd: f(v.recoveryEnd, totalFrames - 1),
    unguardable: typeof v.unguardable === 'boolean' ? v.unguardable : false,
    damage: num(v.damage, 0),
    poiseDamage: num(v.poiseDamage, 0),
    motionType: oneOf<MotionType>(v.motionType, MOTION_TYPES, 'horizontal_slash'),
  };
  if (isNum(v.phaseThresholdHpPct)) p.phaseThresholdHpPct = v.phaseThresholdHpPct;
  // v3 (each optional; absent = legacy duel behaviour)
  if (isNum(v.trackUntilFrame)) p.trackUntilFrame = strictFrame(v.trackUntilFrame, 0, totalFrames);
  if (isNum(v.turnRateDegPerSec)) p.turnRateDegPerSec = lim(v.turnRateDegPerSec, FEEL_LIMITS.turnRateDegPerSec, 0);
  if (isNum(v.hitstopFrames)) p.hitstopFrames = limInt(v.hitstopFrames, FEEL_LIMITS.hitstopFrames, 0);
  if (isNum(v.playerHitstunFrames)) p.playerHitstunFrames = limInt(v.playerHitstunFrames, FEEL_LIMITS.hitstunFrames, 0);
  if (isNum(v.playerBlockstunFrames)) p.playerBlockstunFrames = limInt(v.playerBlockstunFrames, FEEL_LIMITS.hitstunFrames, 0);
  if (isNum(v.guardStaminaDamage)) p.guardStaminaDamage = Math.max(0, v.guardStaminaDamage);
  if (isNum(v.knockbackMeters)) p.knockbackMeters = lim(v.knockbackMeters, FEEL_LIMITS.knockbackMeters, 0);
  return p;
}

function normLink(v: unknown, total: number): ComboLink | null {
  if (!isObj(v) || typeof v.targetMoveId !== 'string') return null;
  const link: ComboLink = {
    id: str(v.id, createId('lnk')),
    targetMoveId: v.targetMoveId,
    input: oneOf<ComboInput>(v.input, COMBO_INPUTS, 'light'),
  };
  if (isNum(v.cancelFrame)) {
    // valid cancel frames are [1, total]; only negatives / garbage beyond the hard limit are repaired
    const c = Math.round(v.cancelFrame);
    link.cancelFrame = c < 0 ? 0 : c > Math.max(total, MAX_TOTAL_FRAMES) ? total : c;
  }
  // v3
  const condition = optOneOf<CancelCondition>(v.condition, CANCEL_CONDITIONS);
  if (condition) link.condition = condition;
  if (isNum(v.blendFrames)) link.blendFrames = limInt(v.blendFrames, FEEL_LIMITS.blendFrames, 0);
  const direction = optOneOf<InputDirection>(v.direction, INPUT_DIRECTIONS);
  if (direction) link.direction = direction;
  return link;
}

// ----------------------------------------------------------------------------- v3 sanitizers
// Each returns undefined / is skipped when the field is absent (absent = legacy behaviour). Missing
// sub-fields of an authored object fall back to the NEW_* defaults the editor would have written.

function normHitstop(v: unknown, legacyFrames: number): HitstopSettings | undefined {
  if (!isObj(v)) return undefined;
  const L = FEEL_LIMITS;
  const d = clampTo(Math.round(legacyFrames), L.hitstopFrames.min, L.hitstopFrames.max);
  return {
    attackerFrames: limInt(v.attackerFrames, L.hitstopFrames, d),
    victimFrames: limInt(v.victimFrames, L.hitstopFrames, d),
    mode: oneOf<HitstopMode>(v.mode, HITSTOP_MODES, NEW_HITSTOP.mode),
    slowScale: lim(v.slowScale, L.slowScale, NEW_HITSTOP.slowScale),
    shakeAmplitude: lim(v.shakeAmplitude, L.shakeAmplitude, NEW_HITSTOP.shakeAmplitude),
    attackerShakeAmplitude: lim(v.attackerShakeAmplitude, L.shakeAmplitude, NEW_HITSTOP.attackerShakeAmplitude),
  };
}

function normHitReaction(v: unknown): HitReaction | undefined {
  if (!isObj(v)) return undefined;
  const L = FEEL_LIMITS;
  const D = NEW_HIT_REACTION;
  return {
    type: oneOf<HitReactionType>(v.type, HIT_REACTION_TYPES, D.type),
    hitstunFrames: limInt(v.hitstunFrames, L.hitstunFrames, D.hitstunFrames),
    blockstunFrames: limInt(v.blockstunFrames, L.hitstunFrames, D.blockstunFrames),
    knockbackMeters: lim(v.knockbackMeters, L.knockbackMeters, D.knockbackMeters),
    knockbackFrames: limInt(v.knockbackFrames, L.knockbackFrames, D.knockbackFrames),
    knockbackEasing: oneOf<RootMotionEasing>(v.knockbackEasing, ROOT_MOTION_EASINGS, D.knockbackEasing),
    launchHeightMeters: lim(v.launchHeightMeters, L.launchHeightMeters, D.launchHeightMeters),
    guardStaminaDamage: nonNeg(v.guardStaminaDamage, D.guardStaminaDamage),
  };
}

function normAnimSpeed(v: unknown, total: number): AnimSpeedSegment | null {
  if (!isObj(v)) return null;
  const range = strictRange(v.startFrame, v.endFrame, total);
  return {
    id: str(v.id, createId('as')),
    startFrame: range.startFrame,
    endFrame: range.endFrame,
    rate: lim(v.rate, FEEL_LIMITS.animRate, 1),
  };
}

function normClipBinding(v: unknown): ClipBinding | undefined {
  if (!isObj(v) || typeof v.clipName !== 'string' || !v.clipName) return undefined;
  const b: ClipBinding = { clipName: v.clipName };
  if (isNum(v.startTimeSec)) b.startTimeSec = Math.max(0, v.startTimeSec);
  // Phase 5 (lib/motion): bone whose travel was extracted into rootMotion; non-empty, at most 128 chars.
  if (typeof v.rootMotionBone === 'string' && v.rootMotionBone.trim()) b.rootMotionBone = v.rootMotionBone.trim().slice(0, 128);
  return b;
}

function normCharge(v: unknown, total: number): ChargeSettings | undefined {
  if (!isObj(v)) return undefined;
  const L = FEEL_LIMITS;
  return {
    holdFrame: strictFrame(v.holdFrame, NEW_CHARGE.holdFrame, total),
    maxHoldFrames: limInt(v.maxHoldFrames, L.chargeHoldFrames, NEW_CHARGE.maxHoldFrames),
    damageScaleMax: lim(v.damageScaleMax, L.chargeScale, NEW_CHARGE.damageScaleMax),
    poiseScaleMax: lim(v.poiseScaleMax, L.chargeScale, NEW_CHARGE.poiseScaleMax),
    staminaPerSec: nonNeg(v.staminaPerSec, NEW_CHARGE.staminaPerSec),
  };
}

function normTargeting(v: unknown, total: number): TargetingSettings | undefined {
  if (!isObj(v)) return undefined;
  const L = FEEL_LIMITS;
  const t: TargetingSettings = {
    turnRateDegPerSec: lim(v.turnRateDegPerSec, L.turnRateDegPerSec, NEW_TARGETING.turnRateDegPerSec),
    trackUntilFrame: strictFrame(v.trackUntilFrame, NEW_TARGETING.trackUntilFrame, total),
  };
  if (isObj(v.warp)) {
    const w = v.warp;
    const range = strictRange(w.startFrame, w.endFrame, total, NEW_WARP.startFrame);
    t.warp = {
      startFrame: range.startFrame,
      endFrame: range.endFrame,
      maxMeters: lim(w.maxMeters, L.warpMeters, NEW_WARP.maxMeters),
      stopDistance: lim(w.stopDistance, L.warpMeters, NEW_WARP.stopDistance),
    };
  }
  return t;
}

function normHurtboxWindow(v: unknown, total: number): HurtboxWindow | null {
  if (!isObj(v)) return null;
  const range = strictRange(v.startFrame, v.endFrame, total);
  return {
    id: str(v.id, createId('hbw')),
    startFrame: range.startFrame,
    endFrame: range.endFrame,
    heightScale: lim(v.heightScale, FEEL_LIMITS.hurtboxScale, 1),
    radiusScale: lim(v.radiusScale, FEEL_LIMITS.hurtboxScale, 1),
  };
}

function normHurtbox(v: unknown): HurtboxVolume | null {
  if (!isObj(v)) return null;
  return {
    id: str(v.id, createId('hurt')),
    name: str(v.name, 'Hurtbox'),
    shape: oneOf<HitboxShape>(v.shape, HITBOX_SHAPES, 'capsule'),
    position: vec3(v.position, [0, 0.9, 0]),
    rotation: vec3(v.rotation, [0, 0, 0]),
    scale: vec3(v.scale, [0.35, 1.1, 0.35]),
    ...(typeof v.attachBone === 'string' ? { attachBone: v.attachBone } : {}),
    damageMultiplier: nonNeg(v.damageMultiplier, 1),
  };
}

const normHurtboxList = (v: unknown): HurtboxVolume[] => arr(v).map(normHurtbox).filter((x): x is HurtboxVolume => !!x);

function normGuard(v: unknown): GuardSettings | undefined {
  if (!isObj(v)) return undefined;
  return {
    stabilityPct: lim(v.stabilityPct, FEEL_LIMITS.guardPct, NEW_GUARD.stabilityPct),
    chipDamagePct: lim(v.chipDamagePct, FEEL_LIMITS.guardPct, NEW_GUARD.chipDamagePct),
    startupFrames: limInt(v.startupFrames, GUARD_STARTUP_LIMIT, NEW_GUARD.startupFrames),
  };
}

function normFeelOptions(v: unknown): FeelOptions | undefined {
  if (!isObj(v)) return undefined;
  const l = FEEL_LIMITS.feelScale;
  const D = DEFAULT_FEEL_OPTIONS;
  return {
    shakeScale: lim(v.shakeScale, l, D.shakeScale),
    flashScale: lim(v.flashScale, l, D.flashScale),
    hitstopScale: lim(v.hitstopScale, l, D.hitstopScale),
    rumbleScale: lim(v.rumbleScale, l, D.rumbleScale),
    slowMoScale: lim(v.slowMoScale, l, D.slowMoScale),
  };
}

// ----------------------------------------------------------------------------- moves & project

/**
 * Normalizes one move (unknown JSON → valid MoveData) with exactly the rules used for project files.
 * Returns null for non-objects. Also used for Lab A/B snapshots kept in localStorage.
 */
export function normalizeMove(v: unknown): MoveData | null {
  if (!isObj(v)) return null;
  const totalFrames = clampTo(Math.round(num(v.totalFrames, 40)), 1, MAX_TOTAL_FRAMES);
  const hitboxes = arr(v.hitboxes)
    .map((h) => normHitbox(h, totalFrames))
    .filter((x): x is HitboxVolume => !!x);
  const move: MoveData = {
    id: str(v.id, createId('mv')),
    name: str(v.name, 'Move'),
    totalFrames,
    fps: num(v.fps, DEFAULT_FPS),
    staminaCost: num(v.staminaCost, 0),
    poiseDamage: num(v.poiseDamage, 0),
    baseDamage: num(v.baseDamage, 0),
    hitstopFrames: Math.round(num(v.hitstopFrames, 0)),
    knockback: vec3(v.knockback, [0, 0, 0]),
    motionType: oneOf<MotionType>(v.motionType, MOTION_TYPES, 'horizontal_slash'),
    windows: arr(v.windows)
      .map((w) => normWindow(w, totalFrames))
      .filter((x): x is FrameWindow => !!x),
    hitboxes,
    nextCombos: arr(v.nextCombos)
      .map((l) => normLink(l, totalFrames))
      .filter((x): x is ComboLink => !!x),
  };
  if (typeof v.description === 'string') move.description = v.description;
  if (typeof v.gameplayTag === 'string') move.gameplayTag = v.gameplayTag;
  if (isObj(v.graphPosition)) move.graphPosition = { x: num(v.graphPosition.x, 0), y: num(v.graphPosition.y, 0) };
  if (Array.isArray(v.rootMotion)) {
    move.rootMotion = v.rootMotion.map((r) => normRootMotion(r, totalFrames)).filter((x): x is RootMotionSegment => !!x);
  }
  if (Array.isArray(v.feedbackCues)) {
    const ids = new Set(hitboxes.map((h) => h.id));
    move.feedbackCues = v.feedbackCues.map((c) => normCue(c, totalFrames, ids)).filter((x): x is FeedbackCue => !!x);
  }
  if (typeof v.ueMontagePath === 'string') move.ueMontagePath = v.ueMontagePath;
  // v3: every field stays absent unless the file authored it (absent = legacy behaviour)
  const hitstop = normHitstop(v.hitstop, move.hitstopFrames);
  if (hitstop) move.hitstop = hitstop;
  const hitReaction = normHitReaction(v.hitReaction);
  if (hitReaction) move.hitReaction = hitReaction;
  if (Array.isArray(v.animSpeed)) {
    move.animSpeed = v.animSpeed.map((a) => normAnimSpeed(a, totalFrames)).filter((x): x is AnimSpeedSegment => !!x);
  }
  const clipBinding = normClipBinding(v.clipBinding);
  if (clipBinding) move.clipBinding = clipBinding;
  const charge = normCharge(v.charge, totalFrames);
  if (charge) move.charge = charge;
  if (isNum(v.inputBufferFrames)) move.inputBufferFrames = limInt(v.inputBufferFrames, FEEL_LIMITS.inputBufferFrames, 0);
  const targeting = normTargeting(v.targeting, totalFrames);
  if (targeting) move.targeting = targeting;
  if (Array.isArray(v.hurtboxWindows)) {
    move.hurtboxWindows = v.hurtboxWindows.map((h) => normHurtboxWindow(h, totalFrames)).filter((x): x is HurtboxWindow => !!x);
  }
  return move;
}

function normRoute(v: unknown): ComboRoute | null {
  if (!isObj(v)) return null;
  return {
    id: str(v.id, createId('route')),
    name: str(v.name, 'Route'),
    moveIds: arr(v.moveIds).filter((x): x is string => typeof x === 'string'),
  };
}

function normWeapon(v: unknown): WeaponArchetype | null {
  if (!isObj(v)) return null;
  return {
    id: str(v.id, createId('wpn')),
    name: str(v.name, 'Weapon'),
    category: oneOf<WeaponCategory>(v.category, WEAPON_CATEGORIES, 'custom'),
    description: str(v.description, ''),
    color: str(v.color, '#f97316'),
    bladeLength: num(v.bladeLength, 1),
    dualWield: typeof v.dualWield === 'boolean' ? v.dualWield : false,
    moves: arr(v.moves).map(normalizeMove).filter((x): x is MoveData => !!x),
    comboRoutes: arr(v.comboRoutes).map(normRoute).filter((x): x is ComboRoute => !!x),
  };
}

function normEnemy(v: unknown): EnemyProfile | null {
  if (!isObj(v)) return null;
  const e: EnemyProfile = {
    id: str(v.id, createId('enm')),
    name: str(v.name, 'Enemy'),
    tier: oneOf<EnemyTier>(v.tier, ENEMY_TIERS, 'mob'),
    maxHp: num(v.maxHp, 500),
    maxPoise: num(v.maxPoise, 50),
    poiseRegenPerSec: num(v.poiseRegenPerSec, 10),
    defense: num(v.defense, 0),
    attackCadenceSec: num(v.attackCadenceSec, 2.5),
    attackDamage: num(v.attackDamage, 50),
  };
  if (typeof v.description === 'string') e.description = v.description;
  if (typeof v.color === 'string') e.color = v.color;
  if (Array.isArray(v.patterns)) e.patterns = v.patterns.map(normPattern).filter((x): x is EnemyAttackPattern => !!x);
  if (Array.isArray(v.hurtboxes)) e.hurtboxes = normHurtboxList(v.hurtboxes);
  return e;
}

function normPlayer(v: unknown): PlayerStats {
  const d = createPlayerStats();
  if (!isObj(v)) return d;
  const p: PlayerStats = {
    attackPower: num(v.attackPower, d.attackPower),
    maxStamina: num(v.maxStamina, d.maxStamina),
    staminaRegenPerSec: num(v.staminaRegenPerSec, d.staminaRegenPerSec),
    staminaRegenDelaySec: num(v.staminaRegenDelaySec, d.staminaRegenDelaySec),
  };
  const guard = normGuard(v.guard);
  if (guard) p.guard = guard;
  return p;
}

/** Makes sure active ids point at existing entities (falls back to the first available). */
export function sanitizeSelection(project: CombatProject): CombatProject {
  let weapon = project.weapons.find((w) => w.id === project.activeWeaponId);
  let move = weapon?.moves.find((m) => m.id === project.activeMoveId);
  if (!move && project.activeMoveId) {
    for (const w of project.weapons) {
      const m = w.moves.find((x) => x.id === project.activeMoveId);
      if (m) {
        weapon = w;
        move = m;
        break;
      }
    }
  }
  if (!weapon) weapon = project.weapons[0];
  if (!move) move = weapon?.moves[0];
  const enemy = project.enemies.find((e) => e.id === project.activeEnemyId) ?? project.enemies[0];
  const activeWeaponId = weapon?.id ?? null;
  const activeMoveId = move?.id ?? null;
  const activeEnemyId = enemy?.id ?? null;
  if (
    activeWeaponId === project.activeWeaponId &&
    activeMoveId === project.activeMoveId &&
    activeEnemyId === project.activeEnemyId
  ) {
    return project;
  }
  return { ...project, activeWeaponId, activeMoveId, activeEnemyId };
}

/** Normalizes an unknown value (parsed JSON) into a valid CombatProject (current schema). */
export function normalizeProject(raw: unknown): ParseResult {
  if (!isObj(raw)) return { ok: false, error: '프로젝트 JSON 최상위는 객체여야 합니다.' };
  if (!Array.isArray(raw.weapons)) return { ok: false, error: '"weapons" 배열이 없습니다.' };
  const warnings: string[] = [];
  // A file without a version predates schema versioning, i.e. v1.
  const version = num(raw.version, 1);
  if (version > PROJECT_SCHEMA_VERSION) warnings.push(`더 높은 스키마 버전(${version})의 파일입니다. 일부 필드가 무시될 수 있습니다.`);
  const weapons = raw.weapons.map(normWeapon).filter((x): x is WeaponArchetype => !!x);
  const enemies = arr(raw.enemies).map(normEnemy).filter((x): x is EnemyProfile => !!x);
  let project: CombatProject = {
    version: PROJECT_SCHEMA_VERSION,
    name: str(raw.name, 'Imported Project'),
    weapons,
    enemies,
    player: normPlayer(raw.player),
    activeWeaponId: typeof raw.activeWeaponId === 'string' ? raw.activeWeaponId : null,
    activeMoveId: typeof raw.activeMoveId === 'string' ? raw.activeMoveId : null,
    activeEnemyId: typeof raw.activeEnemyId === 'string' ? raw.activeEnemyId : null,
  };
  if (Array.isArray(raw.playerHurtboxes)) project.playerHurtboxes = normHurtboxList(raw.playerHurtboxes);
  const feelOptions = normFeelOptions(raw.feelOptions);
  if (feelOptions) project.feelOptions = feelOptions;
  // Phase 5: optional baseline profiles / assignments (absent = nothing changes anywhere)
  const baseline = normBaseline(raw.baseline);
  if (baseline) project.baseline = baseline;
  if (version < PROJECT_SCHEMA_VERSION) {
    if (version < 2) project = migrateProjectV1toV2(project);
    project = migrateProjectV2toV3(project);
    return { ok: true, project: sanitizeSelection(project), warnings, migratedFrom: version };
  }
  return { ok: true, project: sanitizeSelection(project), warnings };
}

/**
 * v1 -> v2 migration. Keeps every existing field and injects safe v2 defaults:
 * hitbox.attachBone = 'root', move.rootMotion = [], move.feedbackCues = [], enemy.patterns = [].
 * Values already present are preserved (idempotent). `ueMontagePath` stays unset (exporters derive it).
 * Produces (at least) version 2; `migrateProjectV2toV3` takes it the rest of the way.
 */
export function migrateProjectV1toV2(project: CombatProject): CombatProject {
  return {
    ...project,
    version: Math.max(2, project.version),
    weapons: project.weapons.map((w) => ({
      ...w,
      moves: w.moves.map((m) => ({
        ...m,
        hitboxes: m.hitboxes.map((h) => ({ ...h, attachBone: h.attachBone ?? ROOT_BONE })),
        rootMotion: m.rootMotion ?? [],
        feedbackCues: m.feedbackCues ?? [],
      })),
    })),
    enemies: project.enemies.map((e) => ({ ...e, patterns: e.patterns ?? [] })),
  };
}

/**
 * v2 -> v3 migration: ONLY bumps the version. Every v3 field is optional and its absence means
 * exactly the pre-v3 behaviour, so nothing is injected (idempotent; returns the same object when it
 * is already v3).
 */
export function migrateProjectV2toV3(project: CombatProject): CombatProject {
  return project.version === PROJECT_SCHEMA_VERSION ? project : { ...project, version: PROJECT_SCHEMA_VERSION };
}

export function parseProjectJSON(text: string): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { ok: false, error: `JSON 파싱 실패: ${(e as Error).message}` };
  }
  return normalizeProject(raw);
}
