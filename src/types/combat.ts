/**
 * CombatForge 3D — core combat data contract.
 *
 * FROZEN in Phase 0, extended with optional fields only in Phase 3-0 (v2) and Phase 4-0 (v3).
 * Feature workers must NOT edit this file; request changes
 * from the orchestrator instead. See docs/ARCHITECTURE.md for semantics.
 *
 * Conventions
 * - Frames are 0-based integers. `startFrame` and `endFrame` are BOTH INCLUSIVE.
 *   A valid range satisfies 0 <= startFrame <= endFrame <= totalFrames - 1.
 * - World space: meters, Y-up, the player character root stands at the origin
 *   facing +Z. Hitbox transforms are relative to the character root.
 * - Rotations are Euler XYZ in DEGREES.
 */

export type Vec3 = [number, number, number];

/** Procedural animation family used by the 3D viewport mannequin. */
export type MotionType = 'horizontal_slash' | 'vertical_slam' | 'thrust' | 'spin' | 'dodge';

/** Timeline track kinds. Each kind is rendered as its own timeline row. */
export type FrameWindowType =
  | 'startup'
  | 'active'
  | 'recovery'
  | 'dodge_cancel'
  | 'attack_cancel'
  | 'hyper_armor'
  | 'iframe'
  /** v3. Locomotion input ends the move early (walk / run out of recovery). */
  | 'move_cancel'
  /** v3. Jump input ends the move early. */
  | 'jump_cancel';

/**
 * v3. When a cancel window / combo link / feedback cue is allowed to fire.
 * 'on_hit' = at least one hitbox of this move execution has landed on an unguarded target,
 * 'on_block' = it was guarded, 'on_whiff' = nothing has connected so far. Undefined = 'always'.
 */
export type CancelCondition = 'always' | 'on_hit' | 'on_whiff' | 'on_block';

export interface FrameWindow {
  id: string;
  type: FrameWindowType;
  /** Inclusive, 0-based. */
  startFrame: number;
  /** Inclusive, 0-based. */
  endFrame: number;
  /** v3. Only meaningful on cancel windows (dodge / attack / move / jump cancel). Undefined = 'always'. */
  condition?: CancelCondition;
}

export type HitboxShape = 'sphere' | 'capsule' | 'box';

/**
 * Hit volume, active for frames [startFrame, endFrame] (inclusive).
 *
 * `scale` meaning per shape (meters):
 * - sphere : radius = scale[0]              (scale[1], scale[2] ignored)
 * - capsule: radius = scale[0], cylinder segment length = scale[1] along local +Y
 *            (total tip-to-tip length = scale[1] + 2 * scale[0])
 * - box    : full size = [scale[0], scale[1], scale[2]]  (width, height, depth)
 *
 * Each hitbox lands at most ONE hit per move execution.
 */
export interface HitboxVolume {
  id: string;
  name: string;
  shape: HitboxShape;
  startFrame: number;
  endFrame: number;
  position: Vec3;
  /** Euler XYZ, degrees. */
  rotation: Vec3;
  scale: Vec3;
  damageMultiplier: number;
  poiseMultiplier: number;
  /**
   * v2. Bone / socket the hitbox is attached to. Undefined or 'root' = character root space
   * (follows root motion). Any other name = that bone of the loaded GLB rig (position/rotation
   * are then relative to the bone). Falls back to root when the bone does not exist.
   */
  attachBone?: string;
}

/** v2. Easing applied to a root motion segment's progress. */
export type RootMotionEasing = 'linear' | 'ease_in' | 'ease_out' | 'ease_in_out';

/**
 * v2. Authored root motion over frames [startFrame, endFrame] (inclusive).
 * Displacement is in character space at the segment's heading: +forward = facing direction,
 * +lateral = character's right. `yawDeg` > 0 turns RIGHT (clockwise seen from above, UE
 * convention; in three.js that is rotation.y = -yaw). Segments may overlap and accumulate.
 */
export interface RootMotionSegment {
  id: string;
  startFrame: number;
  endFrame: number;
  forwardMeters: number;
  lateralMeters: number;
  yawDeg: number;
  easing: RootMotionEasing;
}

/** v2 (+ v3 kinds). Hit-feel cue kinds placed on the timeline. */
export type FeedbackCueType =
  | 'camera_shake'
  | 'sfx_swing'
  | 'sfx_impact'
  | 'vfx_spark'
  /** v3. Controller vibration (Gamepad API when available + on-screen indicator). intensity 0..1, durationFrames. */
  | 'rumble'
  /** v3. Victim material flash. intensity = strength, durationFrames, color. */
  | 'hit_flash'
  /** v3. Full-screen flash. intensity = peak opacity (scaled by FeelOptions.flashScale), durationFrames, color. */
  | 'screen_flash'
  /** v3. Camera FOV punch. fovDeg (+ = widen), durationFrames (eases back). */
  | 'fov_kick'
  /** v3. Global slow motion. timeScale (0.05..1), durationFrames measured in REAL 60 Hz ticks. */
  | 'slow_mo';

/**
 * v3. What fires a cue. 'frame' (default) = the playhead crosses `frame`.
 * 'on_hit' / 'on_block' = the moment a hitbox of the move connects (optionally only `hitboxId`),
 * 'on_whiff' = the last active frame ends without any contact. For non-'frame' triggers `frame`
 * is only an editor hint (where the marker is drawn when no contact can be predicted).
 */
export type CueTrigger = 'frame' | 'on_hit' | 'on_whiff' | 'on_block';

/** v2. A single feedback event at `frame` (0-based). */
export interface FeedbackCue {
  id: string;
  frame: number;
  type: FeedbackCueType;
  /** 0..1 (values above 1 are allowed for exaggerated feedback). */
  intensity: number;
  /** Optional duration (camera shake / vfx). */
  durationFrames?: number;
  /** Optional playback-rate multiplier for SFX (1 = neutral). */
  pitch?: number;
  /** v3. Undefined = 'frame'. */
  trigger?: CueTrigger;
  /** v3. Extra delay (move frames, >= 0) after the trigger moment. Hitstop does not consume it. */
  delayFrames?: number;
  /** v3. Restrict an on_hit / on_block cue to one hitbox of the move. */
  hitboxId?: string;
  /** v3. slow_mo only: time scale while active (0.05..1). */
  timeScale?: number;
  /** v3. fov_kick only: degrees added at the peak. */
  fovDeg?: number;
  /** v3. hit_flash / screen_flash: hex color, default white. */
  color?: string;
}

/** v3. How time behaves for a fighter during hitstop. */
export type HitstopMode = 'freeze' | 'slow';

/**
 * v3. Per-move hitstop authoring. When `MoveData.hitstop` is undefined the legacy
 * `MoveData.hitstopFrames` applies to BOTH fighters as a full freeze without shake
 * (exactly the pre-v3 behaviour). Resolve with `resolveHitstop(move)` (lib/hitFeel).
 */
export interface HitstopSettings {
  /** Frames the attacker is held. */
  attackerFrames: number;
  /** Frames the victim is held before its reaction starts. */
  victimFrames: number;
  mode: HitstopMode;
  /** mode 'slow': time scale during the stop (0.02..0.5). Ignored for 'freeze'. */
  slowScale: number;
  /** Victim hit-shake peak amplitude in meters (0 = none); decays to 0 over victimFrames. */
  shakeAmplitude: number;
  /** Attacker hit-shake peak amplitude in meters (usually much smaller; 0 = none). */
  attackerShakeAmplitude: number;
}

export type HitReactionType = 'none' | 'flinch' | 'stagger' | 'launch' | 'knockdown';

/**
 * v3. What a landed hit of this move does to the victim. Undefined = legacy behaviour
 * (no authored hitstun; `MoveData.knockback` impulse drives the dummy recoil).
 * Resolve with `resolveHitReaction(move)` (lib/hitFeel).
 */
export interface HitReaction {
  type: HitReactionType;
  /** Frames the victim cannot act after the victim-side hitstop ends. */
  hitstunFrames: number;
  /** Frames a GUARDING victim cannot act. */
  blockstunFrames: number;
  /** Total push-back distance (meters, along the attacker's facing). */
  knockbackMeters: number;
  /** Frames over which the push-back is travelled. */
  knockbackFrames: number;
  knockbackEasing: RootMotionEasing;
  /** 'launch' only: apex height in meters. */
  launchHeightMeters: number;
  /** Stamina removed from a guarding victim (before its guard stability). */
  guardStaminaDamage: number;
}

/**
 * v3. Animation play-rate over move frames [startFrame, endFrame] (inclusive).
 * Gameplay frames stay authoritative (60 Hz); this only warps which SOURCE animation time is
 * shown: sourceTime(frame) = sum of rate/60 over the frames before it. Frames outside every
 * segment play at rate 1. Segments must not overlap. See lib/animWarp.
 */
export interface AnimSpeedSegment {
  id: string;
  startFrame: number;
  endFrame: number;
  /** 0.1..4; 1 = authored speed. */
  rate: number;
}

/** v3. Which clip of the loaded rig this move previews (the model file itself is cached per browser, not stored in the project). */
export interface ClipBinding {
  clipName: string;
  /** Source time (seconds) shown at move frame 0. */
  startTimeSec?: number;
  /**
   * Phase 5. The bone whose horizontal travel and yaw were extracted from this clip into `move.rootMotion`
   * (lib/motion). When set, the clip is played IN PLACE along that bone (its x/z translation and yaw relative to
   * the clip start are removed), like a root-motion montage in Unreal, so the travel is not shown twice.
   * Undefined = the clip plays as authored (pre-Phase-5 behaviour).
   */
  rootMotionBone?: string;
}

/**
 * v3. Hold / charge input. While the attack input stays held the move pauses at `holdFrame`
 * for up to `maxHoldFrames` extra frames; releasing (or reaching the max) continues the move.
 * Damage / poise scale linearly from 1 (no hold) to the *ScaleMax (full hold).
 */
export interface ChargeSettings {
  holdFrame: number;
  maxHoldFrames: number;
  damageScaleMax: number;
  poiseScaleMax: number;
  /** Extra stamina drained per held second. */
  staminaPerSec: number;
}

/**
 * v3. Attack tracking (aim assist). The attacker turns toward its target at
 * `turnRateDegPerSec` during frames [0, trackUntilFrame]. With `warp` set, the authored forward
 * root motion inside [warp.startFrame, warp.endFrame] is rescaled so the attacker ends
 * `stopDistance` away from the target, when the target is within `maxMeters` (motion warping).
 */
export interface TargetingSettings {
  turnRateDegPerSec: number;
  trackUntilFrame: number;
  warp?: {
    startFrame: number;
    endFrame: number;
    maxMeters: number;
    stopDistance: number;
  };
}

/**
 * v3. A body volume that can be hit. Same shape / scale conventions as HitboxVolume,
 * in the owner's root space (or bone space with `attachBone`).
 */
export interface HurtboxVolume {
  id: string;
  name: string;
  shape: HitboxShape;
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
  attachBone?: string;
  /** Damage multiplier for hits landing here (weak point > 1, armored < 1). */
  damageMultiplier: number;
}

/** v3. Temporarily reshapes the performer's own hurtboxes during a move (low profile, slide, hop). */
export interface HurtboxWindow {
  id: string;
  startFrame: number;
  endFrame: number;
  /** Multiplies hurtbox height (0.2..1.5); 0.5 = ducking under high attacks. */
  heightScale: number;
  /** Multiplies hurtbox radius / width (0.2..1.5). */
  radiusScale: number;
}

/** v3. Directional modifier of a combo input, relative to the character's facing. */
export type InputDirection = 'any' | 'neutral' | 'forward' | 'back' | 'left' | 'right';

/** Player input that triggers a combo transition. */
export type ComboInput = 'light' | 'heavy' | 'dodge' | 'jump' | 'parry';

/**
 * Directed edge source-move -> target-move in the combo graph.
 * The link lives in the SOURCE move's `nextCombos`.
 */
export interface ComboLink {
  id: string;
  targetMoveId: string;
  input: ComboInput;
  /**
   * Optional override: source-move frame (0-based) at which the target move may
   * start. When omitted it is derived (see `getLinkStartFrame` in lib/combatMath):
   * dodge input -> first `dodge_cancel` window start, other inputs -> first
   * `attack_cancel` window start, otherwise the source move's `totalFrames`.
   */
  cancelFrame?: number;
  /** v3. Undefined = 'always'. Combined (AND) with the cancel window's own condition. */
  condition?: CancelCondition;
  /** v3. Cross-fade into the target move, in frames (0..30). Visual only; the target's gameplay frames start at 0. */
  blendFrames?: number;
  /** v3. Required stick / WASD direction. Undefined = 'any'. */
  direction?: InputDirection;
}

export interface MoveData {
  id: string;
  name: string;
  /** Total length of the move in frames (>= 1). */
  totalFrames: number;
  /** Always 60 for this tool; kept for engine export. */
  fps: number;
  staminaCost: number;
  /** Base poise (stagger) damage per hit before hitbox multiplier. */
  poiseDamage: number;
  /** Base damage per hit before hitbox multiplier, attack scaling and defense. */
  baseDamage: number;
  hitstopFrames: number;
  /** Knockback impulse applied to the target, meters/sec in character space. */
  knockback: Vec3;
  motionType: MotionType;
  windows: FrameWindow[];
  hitboxes: HitboxVolume[];
  nextCombos: ComboLink[];
  /** Optional designer notes. */
  description?: string;
  /** Optional explicit GameplayTag (e.g. "Combat.Move.Greatsword.Light1"). Exporters derive one when omitted. */
  gameplayTag?: string;
  /** Node position in the Combo Graph editor (graph-space px). */
  graphPosition?: { x: number; y: number };
  /** v2. Authored root motion (forward / lateral / yaw curves). */
  rootMotion?: RootMotionSegment[];
  /** v2. Camera shake / SFX / VFX cues. */
  feedbackCues?: FeedbackCue[];
  /** v2. UE5 AnimMontage object path, e.g. "/Game/Combat/Montages/AM_GS_Light1". */
  ueMontagePath?: string;
  /** v3. Attacker / victim hitstop, freeze vs slow, hit shake. Undefined = legacy `hitstopFrames` for both. */
  hitstop?: HitstopSettings;
  /** v3. Victim reaction (hitstun, blockstun, knockback curve, launch / knockdown). */
  hitReaction?: HitReaction;
  /** v3. Animation play-rate segments (stretch the startup, snap the swing, ...). */
  animSpeed?: AnimSpeedSegment[];
  /** v3. Clip of the loaded GLB rig previewed for this move. */
  clipBinding?: ClipBinding;
  /** v3. Hold / charge behaviour. */
  charge?: ChargeSettings;
  /** v3. How many frames before a transition point the NEXT input is remembered. Undefined = 10 (legacy constant). */
  inputBufferFrames?: number;
  /** v3. Turn-toward-target and motion warping. */
  targeting?: TargetingSettings;
  /** v3. Low-profile / reshaped hurtbox frames of the performer. */
  hurtboxWindows?: HurtboxWindow[];
}

/** A named, ordered chain of move ids inside one weapon (e.g. "Light 1-2-3"). */
export interface ComboRoute {
  id: string;
  name: string;
  moveIds: string[];
}

export type WeaponCategory = 'greatsword' | 'katana' | 'twin_daggers' | 'straight_sword' | 'spear' | 'custom';

export interface WeaponArchetype {
  id: string;
  name: string;
  category: WeaponCategory;
  description: string;
  /** Accent hex color, e.g. "#f97316". */
  color: string;
  /** Blade length in meters (used by the viewport weapon mesh & trail). */
  bladeLength: number;
  /** True when the mannequin holds one copy of the weapon in each hand. */
  dualWield: boolean;
  moves: MoveData[];
  comboRoutes: ComboRoute[];
}

export type EnemyTier = 'mob' | 'elite' | 'boss';

/**
 * v2. One enemy attack, frame-based at 60fps, all frames 0-based inclusive and ordered:
 * 0 <= telegraphStart <= activeStart <= activeEnd <= recoveryEnd <= totalFrames - 1.
 * The player can parry during [parryStart, parryEnd] (normally overlapping / just before the
 * active frames). `unguardable` attacks cannot be parried or blocked, only evaded.
 * `phaseThresholdHpPct` (0..100): the pattern is only used while enemy HP% <= this value
 * (boss phase 2). Undefined = available in every phase.
 */
export interface EnemyAttackPattern {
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
  motionType: MotionType;
  phaseThresholdHpPct?: number;
  /** v3. The enemy keeps turning toward the player until this frame (inclusive). Undefined = legacy behaviour. */
  trackUntilFrame?: number;
  /** v3. Turn speed while tracking. Undefined = legacy behaviour. */
  turnRateDegPerSec?: number;
  /** v3. Hitstop frames applied to both fighters when this attack lands. Undefined = legacy. */
  hitstopFrames?: number;
  /** v3. Player hitstun when hit. Undefined = legacy constant (22). */
  playerHitstunFrames?: number;
  /** v3. Player blockstun when guarded. Undefined = 12. */
  playerBlockstunFrames?: number;
  /** v3. Stamina removed from a guarding player (before guard stability). Undefined = poiseDamage. */
  guardStaminaDamage?: number;
  /** v3. Push-back applied to the player on hit (meters). Undefined = legacy. */
  knockbackMeters?: number;
}

export interface EnemyProfile {
  id: string;
  name: string;
  tier: EnemyTier;
  maxHp: number;
  maxPoise: number;
  poiseRegenPerSec: number;
  /** Damage mitigation: final = raw * 100 / (100 + defense). */
  defense: number;
  /** Seconds between the enemy's attacks. */
  attackCadenceSec: number;
  attackDamage: number;
  description?: string;
  /** Optional accent hex color. */
  color?: string;
  /** v2. Frame-based attack patterns used by Duel Arena (fallback: derived from cadence/damage). */
  patterns?: EnemyAttackPattern[];
  /** v3. Body volumes (weak points etc.). Undefined / empty = one default capsule (lib/hurtbox). */
  hurtboxes?: HurtboxVolume[];
}

/** v3. Player guard (hold to block). Undefined = guarding unavailable (legacy). */
export interface GuardSettings {
  /** 0..100: percent of incoming guard stamina damage that is absorbed. */
  stabilityPct: number;
  /** 0..100: percent of the attack's damage that still goes through a guard. */
  chipDamagePct: number;
  /** Frames between pressing guard and the guard becoming active. */
  startupFrames: number;
}

/**
 * v3. Global multipliers for feedback strength (comfort / accessibility options a shipped game
 * should expose). 1 = as authored, 0 = off.
 */
export interface FeelOptions {
  shakeScale: number;
  flashScale: number;
  hitstopScale: number;
  rumbleScale: number;
  /** 0 disables slow-motion cues, 1 = as authored. */
  slowMoScale: number;
}

export interface PlayerStats {
  /** Percent multiplier on raw damage; 100 = baseline. */
  attackPower: number;
  maxStamina: number;
  staminaRegenPerSec: number;
  /** Delay after spending stamina before regeneration resumes. */
  staminaRegenDelaySec: number;
  /** v3. Hold-to-guard parameters. */
  guard?: GuardSettings;
}

// ----------------------------------------------------------------------------- Phase 5: baseline (optional)

/**
 * Phase 5. The part a hit plays in a combo, used to pick its target ranges (lib/baseline).
 * `opener` first hit of a string, `followup` a middle hit, `heavy` a standalone heavy / charged hit,
 * `launcher` puts the victim in the air, `finisher` ends a string, `multi` a multi-hit move (several
 * contacts in one execution). Moves that cannot hit (dodge, step, parry) have no role.
 */
export type BaselineRole = 'opener' | 'followup' | 'heavy' | 'launcher' | 'finisher' | 'multi';

/** Phase 5. Default weight class of the baseline table (lib/baseline/defaultTable). */
export type BaselineWeightClass = 'light' | 'medium' | 'heavy';

/** Phase 5. Inclusive target range; `null` = open on that side. */
export type BaselineRange = [min: number | null, max: number | null];

/**
 * Phase 5. Target ranges of one hit (a move in one role). Every field is optional: an absent field is
 * not checked (or, in a profile that `inherits` a weight class, comes from that class). Frames and
 * ticks are 60 Hz. See lib/baseline/evaluate.ts for the exact definition of every metric.
 */
export interface BaselineHitTargets {
  startup?: BaselineRange;
  /** Active span per hit (the max is multiplied by the number of contacts). */
  active?: BaselineRange;
  recovery?: BaselineRange;
  total?: BaselineRange;
  hitstopAttacker?: BaselineRange;
  hitstopVictim?: BaselineRange;
  /** victim hitstop − attacker hitstop. */
  hitstopSplit?: BaselineRange;
  hitstun?: BaselineRange;
  blockstun?: BaselineRange;
  advantageOnHit?: BaselineRange;
  advantageOnBlock?: BaselineRange;
  hitConfirm?: BaselineRange;
  knockback?: BaselineRange;
  reactionTypes?: HitReactionType[];
  realTicks?: BaselineRange;
  hitShake?: BaselineRange;
  /** Feedback cue strengths (authored intensity). A listed cue is required. */
  cueSwing?: BaselineRange;
  cueImpact?: BaselineRange;
  cueShake?: BaselineRange;
  /** Number of distinct accent cue kinds on hit (hit_flash, screen_flash, fov_kick, rumble, slow_mo). */
  cueAccent?: BaselineRange;
}

/** Phase 5. Targets of a whole combo route (first attack → last attack). */
export interface BaselineRouteTargets {
  /** Stop ticks of the last attack − stop ticks of the first attack. */
  hitstopRise?: BaselineRange;
  /** Stop ticks of the last attack − max stop ticks of the earlier attacks. */
  hitstopPeak?: BaselineRange;
  /** Damage of the last attack / damage of the first attack. */
  damageRise?: BaselineRange;
  /** Reaction rank of the last attack − max rank of the earlier attacks (only when the last attack is a heavy / launcher / finisher). */
  reactionPeak?: BaselineRange;
  /** Every attack → attack link must be a TRUE COMBO on hit. */
  requireTrueCombos?: boolean;
  /** Route real ticks divided by its number of attacks. */
  ticksPerAttack?: BaselineRange;
}

/** Phase 5. Where a reference profile came from (measured values of a reference game). */
export interface BaselineReferenceInfo {
  game?: string;
  /** Frame rate / unit of the source measurements (converted to 60 Hz frames on import). */
  sourceFps: number;
  sourceUnit: 'frames' | 'seconds';
  /** Tolerance used to turn each measured value into a range: ±max(frames, value × pct / 100). */
  toleranceFrames: number;
  tolerancePct: number;
  /** Number of measured moves per role. */
  samples: Partial<Record<BaselineRole, number>>;
}

/** Phase 5. A baseline profile: target ranges per role + route targets. */
export interface BaselineProfile {
  id: string;
  name: string;
  /** `default` = the built-in table (never stored), `custom` = authored, `reference` = imported measurements. */
  source: 'default' | 'custom' | 'reference';
  /** Unchecked metrics fall back to this default class (absent = unmeasured metrics are not checked). */
  inherits?: BaselineWeightClass;
  description?: string;
  roles: Partial<Record<BaselineRole, BaselineHitTargets>>;
  route?: BaselineRouteTargets;
  reference?: BaselineReferenceInfo;
}

/** Phase 5. Which profile a weapon is evaluated against, and how hard (the designer's "heavier / snappier"). */
export interface BaselineWeaponSetting {
  /** A default profile id (`default_light|medium|heavy`) or the id of a stored profile. Absent = from the weapon category. */
  profileId?: string;
  /** Weight / impact knob 0.5..1.5 (1 = as tabled): scales hitstop, hit shake, knockback, camera shake ranges. */
  intensity?: number;
  /** Tempo knob 0.5..1.5 (1 = as tabled, > 1 snappier): divides startup / recovery / total / stun / real-time ranges. */
  tempo?: number;
}

/** Phase 5. Optional project data of the baseline. Absent = defaults everywhere; nothing else changes. */
export interface BaselineSettings {
  /** Custom and reference profiles. */
  profiles?: BaselineProfile[];
  /** Per weapon id. */
  weapons?: Record<string, BaselineWeaponSetting>;
  /** Per move id: the role, when it cannot be inferred (name, hits, route position, damage). */
  moveRoles?: Record<string, BaselineRole>;
}

export interface CombatProject {
  /** Schema version, see PROJECT_SCHEMA_VERSION. */
  version: number;
  name: string;
  weapons: WeaponArchetype[];
  enemies: EnemyProfile[];
  player: PlayerStats;
  activeWeaponId: string | null;
  activeMoveId: string | null;
  activeEnemyId: string | null;
  /** v3. Player body volumes. Undefined / empty = one default capsule (lib/hurtbox). */
  playerHurtboxes?: HurtboxVolume[];
  /** v3. Feedback strength multipliers. Undefined = all 1. */
  feelOptions?: FeelOptions;
  /** Phase 5. Baseline profiles / assignments (lib/baseline). Undefined = the default table, nothing else changes. */
  baseline?: BaselineSettings;
}

/**
 * Schema history:
 * - 1: initial release.
 * - 2: optional hitbox.attachBone, move.rootMotion / feedbackCues / ueMontagePath, enemy.patterns.
 *   v1 files are migrated by lib/projectIO (migrateProjectV1toV2).
 * - 3: hit-feel authoring, optional fields only: window.condition + move_cancel / jump_cancel windows,
 *   move.hitstop / hitReaction / animSpeed / clipBinding / charge / inputBufferFrames / targeting /
 *   hurtboxWindows, cue.trigger (+ rumble / hit_flash / screen_flash / fov_kick / slow_mo kinds),
 *   link.condition / blendFrames / direction, pattern tracking + stun fields, enemy.hurtboxes,
 *   player.guard, project.playerHurtboxes / feelOptions.
 *   RULE: AN ABSENT V3 FIELD MEANS EXACTLY THE PRE-V3 BEHAVIOUR.
 *   Phase 5 adds the optional project.baseline (still version 3: absent = nothing changes).
 */
export const PROJECT_SCHEMA_VERSION = 3;
