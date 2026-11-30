/**
 * CombatForge 3D — core combat data contract.
 *
 * FROZEN in Phase 0, extended (v2, optional fields only) in Phase 3-0. Feature workers must NOT edit this file; request changes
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
  | 'iframe';

export interface FrameWindow {
  id: string;
  type: FrameWindowType;
  /** Inclusive, 0-based. */
  startFrame: number;
  /** Inclusive, 0-based. */
  endFrame: number;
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

/** v2. Hit-feel cue kinds placed on the timeline. */
export type FeedbackCueType = 'camera_shake' | 'sfx_swing' | 'sfx_impact' | 'vfx_spark';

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
}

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
}

export interface PlayerStats {
  /** Percent multiplier on raw damage; 100 = baseline. */
  attackPower: number;
  maxStamina: number;
  staminaRegenPerSec: number;
  /** Delay after spending stamina before regeneration resumes. */
  staminaRegenDelaySec: number;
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
}

/**
 * Schema history:
 * - 1: initial release.
 * - 2: optional hitbox.attachBone, move.rootMotion / feedbackCues / ueMontagePath, enemy.patterns.
 *   v1 files are migrated by lib/projectIO (migrateProjectV1toV2).
 */
export const PROJECT_SCHEMA_VERSION = 2;
