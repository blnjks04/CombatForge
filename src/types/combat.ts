/**
 * CombatForge 3D — core combat data contract.
 *
 * FROZEN in Phase 0. Feature workers must NOT edit this file; request changes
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

export const PROJECT_SCHEMA_VERSION = 1;
