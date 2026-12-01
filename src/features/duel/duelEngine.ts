/**
 * Duel Arena engine: a deterministic fixed-step (60 Hz) state machine. 1 step = 1 frame = 1/60 s,
 * exactly the frame unit of the app's MoveData / EnemyAttackPattern data. No React / three.js here
 * (collision math comes from viewport3d/collision.ts + lib/hurtbox, root motion from feel).
 *
 * Usage: `const duel = createDuel(config)`, then `stepDuel(duel, input)` once per frame. `stepDuel`
 * mutates `duel.state` and returns the step's combat events. Same config + seed + inputs (+ Lab
 * options) ⇒ same state, log and telemetry. Never `Math.random()` / wall-clock in here.
 *
 * ── Player ─────────────────────────────────────────────────────────────────────────────────────
 * - Move set (`resolveMoveSet`): light entry = first attack of the weapon's first combo route
 *   (else first root attack); heavy entry = target of the light entry's `heavy` link (else another
 *   root attack); dodge = the light entry's `dodge` link target / first `dodge` move, else
 *   DEFAULT_ROLL; parry = the weapon's parry move (name contains "parry" or has a `parry` link and
 *   no hitboxes), else DEFAULT_PARRY; jump (v3 input) = DEFAULT_JUMP unless a `jump` link applies.
 * - Chaining: while a move plays, an input follows the move's ComboLink with that input once the
 *   frame reaches `getLinkStartFrame` (cancelFrame → attack/dodge-cancel window start → end of
 *   move) and until that cancel window closes (lib/hitFeel `canTakeLinkAt`, which adds the v3 link
 *   and window conditions). Inside an AttackCancel window an attack input with no link restarts the
 *   entry move; inside a DodgeCancel window a dodge starts the dodge move; parry is possible from
 *   idle or any cancel window. After a successful parry, light/heavy follow the parry move's
 *   `parry` link (e.g. Riposte). v3: links with a `direction` need that stick direction
 *   (relative to the facing; a matching directional link beats an `any` link with the same input).
 * - Input buffer: one slot, `resolveInputBuffer(current move)` frames (legacy 10). A press is retried
 *   on its own frame and the following ones; a newer press replaces it. Hitstop does not age it.
 * - Hyper armor windows: hits deal damage but do not flinch. I-frame windows: enemy strikes that
 *   overlap the player are evaded ("I-FRAME EVADE"). Stamina: move.staminaCost; an action needs
 *   stamina > 0 (it may go to 0); regen = player.staminaRegenPerSec after staminaRegenDelaySec.
 * - Root motion: position = move origin + evaluateRootMotion(move, frame) rotated by the origin yaw.
 *   v3 `move.targeting`: the move keeps the current facing (no auto lock-on snap), turns toward the
 *   enemy's position at move start at `turnRateDegPerSec` until `trackUntilFrame`, and motion warp
 *   rescales the forward root motion (lib/targeting `sampleTargetedPath`).
 * - Hits: every active hitbox (attachBone is treated as root space) is tested against the enemy's
 *   vertical hurt capsule with collision.ts (v3: against `enemy.hurtboxes` via lib/hurtbox; the
 *   best overlapped volume's damageMultiplier scales the damage = weak points); each hitbox lands
 *   once per move. Damage = computeHitDamage, poise = computeHitPoise (× COUNTER_POISE_MULT on a
 *   counter hit = during the enemy's windup/telegraph), × charge scale (v3).
 *
 * ── v3 player rules (all gated on authored data / Lab options) ───────────────────────────────────
 * - Hitstop: `resolveHitstop(move, feel)`. freeze: the world freezes min(attacker, victim) ticks
 *   (legacy = both equal = the old global freeze) and the fighter with the longer stop stays held
 *   for the difference while the other one acts; slow: each fighter's clock advances `slowScale`
 *   per tick for its own stop length, except a victim in an authored reaction, which is held for its
 *   whole stop (its stun starts after the victim hitstop, as in lib/feelTimeline). Hit checks of a
 *   held fighter are paused.
 * - Hit reaction (`resolveHitReaction(move)`, see `applyEnemyReaction`): ARMOR RULE — an enemy that
 *   is attacking inside [telegraphStart, activeEnd] keeps attacking through `none` / `flinch`
 *   reactions while it still has poise after the hit ("ARMORED"); `stagger` / `launch` /
 *   `knockdown` always interrupt; outside those frames every authored reaction interrupts. The
 *   reaction = `hitstunFrames` of stun (knockdown / launch add KNOCKDOWN_GETUP_FRAMES of
 *   invulnerable get-up; launch = airborne arc of `launchHeightMeters`, juggle hits relaunch from
 *   the current height). Knockback travels `knockbackMeters` along the attacker's facing over
 *   `knockbackFrames` with the authored easing, after the victim hitstop. A poise break still
 *   staggers (STAGGER_FRAMES) — launch / knockdown hits replace that stagger and refill poise on
 *   get-up. No reaction authored = legacy (no stun, no push).
 * - Reaction timing = the frame-rule contract of lib/frameAdvantage / feelTimeline: contact on tick
 *   T, victim hitstop T..T+Nv, stun on the next S ticks, get-up (launch / knockdown) on the next
 *   KNOCKDOWN_GETUP_FRAMES ticks, first able to act on the tick after (T+Nv+S+1 without get-up).
 * - True combo: a hit that lands while the enemy is still in hitstop / hitstun / airborne from the
 *   previous hit (up to and including its last stun tick) extends the combo; logged as
 *   "TRUE COMBO ×n" when the stun is over.
 * - Cancels: `move_cancel` windows end the move on a stick input; `jump_cancel` windows allow the
 *   `jump` input; window `condition`s use the move's hit state (none / hit / blocked).
 * - Charge (`move.charge`): while the button that started the move is held, the move pauses at
 *   `holdFrame` for up to `maxHoldFrames` (draining `staminaPerSec`); releasing (or max / empty
 *   stamina) continues; damage / poise × (1 + (scaleMax − 1) · held / max).
 * - Guard (`player.guard`): hold guard from idle (or a cancel window); raised after `startupFrames`;
 *   blocks guardable strikes from the front: stamina −(guardStaminaDamage ?? poiseDamage) ×
 *   (1 − stability%), HP −damage × chip%, blockstun (pattern or 12f); stamina ≤ 0 → GUARD BREAK
 *   (GUARD_BREAK_FRAMES stagger).
 * - Hurtboxes: `project.playerHurtboxes` + the current move's `hurtboxWindows` (low profile).
 *
 * ── Enemy ──────────────────────────────────────────────────────────────────────────────────────
 * approach (walk to engage distance, wait a cadence-derived gap) → attack (pattern frames
 * 0..totalFrames-1; turns to track the player until activeStart, then locked — v3: until
 * `trackUntilFrame` at `turnRateDegPerSec`, then the heading is committed: a sidestep makes it
 * whiff, "WHIFFED BY SIDESTEP") → approach. A parry → `parried` recoil (PARRY_STUN_FRAMES /
 * PERFECT_PARRY_STUN_FRAMES), poise break → `stagger` (STAGGER_FRAMES, poise refills afterwards).
 * Poise regenerates poiseRegenPerSec after POISE_REGEN_DELAY_FRAMES without poise damage. Pattern
 * choice: seeded mulberry32 RNG over the patterns available at the current HP% (threshold patterns
 * weigh ×2 once unlocked, the previous pattern ×0.5); no patterns → deriveFallbackPattern. Phase 2
 * halves the idle gap. v3 pattern fields on a landed strike: `hitstopFrames` (both fighters),
 * `playerHitstunFrames` (else 22), `knockbackMeters` (12f ease-out push along the enemy facing).
 *
 * ── Parry ──────────────────────────────────────────────────────────────────────────────────────
 * Judged on the frame the parry action starts, against the enemy's current pattern frame f:
 * unguardable → PARRY FAILED; f < parryStart → TOO EARLY (−(parryStart−f)f); f > parryEnd (≤ activeEnd)
 * → TOO LATE (+(f−parryEnd)f); otherwise success with offset f−parryStart, PERFECT when the offset is
 * < PERFECT_PARRY_FRAMES (3). Success cancels the attack and deals 25% (perfect 50%) of max poise.
 *
 * ── Lab conditions (DuelLabOptions, all off by default) ──────────────────────────────────────
 * - inputLatencyFrames n: an input recorded for step t is delivered at step t+n (presses OR'd,
 *   held buttons / stick = latest delivered).
 * - previewFps F < 60 and frameDropPct: step t is a SAMPLE tick iff t % (60/F) === 0 and
 *   `isTickDropped(t, pct, dropSeed)` is false. Inputs are only read on sample ticks (presses
 *   accumulate until then). Hit detection runs on every tick when `sweepHits` is on (sweep = the
 *   60 Hz sub-steps between game ticks), else only on sample ticks; a hit that a skipped tick would
 *   have landed and that never landed later is logged "MISSED @F fps".
 * - passiveEnemy: the enemy keeps spacing but never attacks. infiniteHp: HP floors at 1 and HP /
 *   poise refill after TRAINING_REFILL_FRAMES without damage. enemyGuards: the idle enemy blocks
 *   player hits from the front (training for on_block conditions). All three apply to every enemy.
 *
 * ── 1 : N (Phase 4-2, `config.enemyCount` 1–3; 1 = the duel above, bit-identical) ──────────────
 * - State: `state.enemies[]` (E1..En, each with its own HP, poise, AI / pattern, reaction, knockback,
 *   hitstop, combo and hurtboxes); `state.enemy` stays an alias of `enemies[0]` (same object).
 * - Spawn (index-based, deterministic): N copies of the enemy profile on an arc in front of the
 *   player (`spawnLayout`): N=2 at ±SPAWN_ARC_DEG/2, N=3 E1 centre and E2/E3 at ±SPAWN_ARC_DEG
 *   (flanks SPAWN_FLANK_EXTRA m farther); first attacks staggered by SPAWN_WAIT_STAGGER frames.
 * - ATTACK TOKEN (default, `lab.simultaneousAttacks` off): at most one enemy holds the token and
 *   only the holder walks in to the engage distance and attacks. It keeps the token while it
 *   approaches and while its attack is at frame ≤ activeEnd (so two enemies are never in
 *   wind-up / telegraph / active at once); it frees on recovery, parry, stagger, a reaction or
 *   death. A free token goes to the enemy whose cadence wait ran out first (`readyAt`), ties to
 *   the lowest index. Non-holders hold a ring at engageDistance + RING_EXTRA (back off at half
 *   speed when closer) while their wait keeps counting. Passive enemies all close in (multi-hit
 *   practice). simultaneousAttacks on: every enemy behaves like the single duel enemy.
 * - Player hits: every hitbox is tested against every living enemy and lands at most once per
 *   (hitbox, enemy) per execution. Contacts of one tick: each victim gets its own damage,
 *   reaction, knockback and VICTIM hitstop; the ATTACKER hitstop is applied once = the max over
 *   the tick's contacts (never summed). Hit state: 'hit' if any contact hit, 'blocked' only when
 *   every contact was blocked (on_hit / on_block conditions); on_hit / on_block cues fire once
 *   per hitbox per tick. Hitstop with N > 1 is per fighter (attacker + victims stop, freeze or
 *   slow): the uninvolved enemies keep acting, which is the group-pressure cost of a long stop.
 * - Target (`state.target`): lock-on, auto facing, targeting / warp, stick space, the camera and
 *   the bot use it. Default = nearest living enemy within ±90° of the player's facing (else the
 *   nearest); re-picked when the target dies; the `target` input press cycles to the next
 *   living enemy (index order, wrapping).
 * - Parry: judged against the attacking enemy whose strike is parryable now (in its window),
 *   else the most imminent one (smallest activeStart − frame), ties to the lowest index.
 * - End: K.O. when every enemy is dead (each death logs "En · DOWN"); log lines name the enemy
 *   ("E2 · …") only when N > 1. Telemetry aggregates (`enemies` = per-enemy HP / damage).
 */
import type {
  ComboLink,
  EnemyAttackPattern,
  EnemyProfile,
  EnemyTier,
  FeedbackCue,
  FeelOptions,
  HitReaction,
  HitReactionType,
  HitboxVolume,
  HurtboxVolume,
  InputDirection,
  MoveData,
  PlayerStats,
  RootMotionEasing,
  Vec3,
  WeaponArchetype,
} from '../../types/combat';
import {
  computeHitDamage,
  computeHitPoise,
  getActiveHitboxesAtFrame,
  getLinkStartFrame,
  getPhaseAtFrame,
  getRootMoves,
  getWindowsOfType,
  hasWindowAtFrame,
} from '../../lib/combatMath';
import { DEFAULT_FPS, DUMMY } from '../../lib/constants';
import { deriveFallbackPattern } from '../../lib/factories';
import { FEEL_LIMITS, LEGACY_PLAYER_BLOCKSTUN_FRAMES } from '../../lib/feelDefaults';
import {
  type HitState,
  canTakeLinkAt,
  conditionAllows,
  getCancelWindowsAt,
  getCueDelay,
  getCueTrigger,
  mergeHitState,
  resolveHitReaction,
  resolveHitstop,
  resolveInputBuffer,
} from '../../lib/hitFeel';
import { applyHurtboxWindows, resolveHurtboxes, testHitboxAgainstHurtboxes } from '../../lib/hurtbox';
import { type TargetedRootMotionSample, sampleTargetedPath } from '../../lib/targeting';
import { isTickDropped } from '../../lib/tickRate';
import { applyEasing, evaluateRootMotion } from '../feel';
import { type Capsule, intersectHitboxCapsule } from '../viewport3d/collision';
import type { DuelEvent, DuelEventType } from './duelEvents';
import {
  type PatternPhase,
  buildPatternMove,
  getAvailablePatterns,
  getEnemyPatterns,
  getEnemyPhase,
  getEnemyStrikeHitbox,
  getPatternPhase,
  perfectParryEnd,
} from './patternMath';

// ============================================================================ constants

export const DUEL_FPS = DEFAULT_FPS;
export const INPUT_BUFFER_FRAMES = 10;
/** PlayerStats has no HP: the duel uses a fixed pool. */
export const PLAYER_MAX_HP = 1000;
export const HITSTUN_FRAMES = 22;
export const PARRY_STUN_FRAMES = 45;
export const PERFECT_PARRY_STUN_FRAMES = 75;
export const STAGGER_FRAMES = 100;
/** Share of the enemy's max poise removed by a parry / perfect parry. */
export const PARRY_POISE_PCT = 0.25;
export const PERFECT_PARRY_POISE_PCT = 0.5;
export const COUNTER_POISE_MULT = 1.5;
export const POISE_REGEN_DELAY_FRAMES = 60;
/** Safety cap: a fight ends as `timeout` after 15 minutes of fight time. */
export const MAX_FIGHT_FRAMES = DUEL_FPS * 60 * 15;
export const ARENA_RADIUS = 9;
export const PLAYER_RADIUS = DUMMY.radius;
export const PLAYER_HEIGHT = DUMMY.height;
export const ENEMY_START_DISTANCE = 4;
export const ENEMY_BODY_SCALE: Record<EnemyTier, number> = { mob: 1, elite: 1.08, boss: 1.45 };
const ENEMY_WALK_SPEED: Record<EnemyTier, number> = { mob: 1.9, elite: 2.1, boss: 1.5 };
const ENEMY_TURN_RATE = 0.09; // rad / frame
const PLAYER_TURN_RATE = 0.22; // rad / frame
const INITIAL_ENEMY_WAIT = 50;

// v3 constants
/** Player walk speed (m/s) at full stick deflection; ×GUARD_WALK_FACTOR while guarding. */
export const PLAYER_WALK_SPEED = 3.2;
export const GUARD_WALK_FACTOR = 0.4;
/** Stick magnitude below which the stick counts as neutral. */
export const STICK_DEADZONE = 0.35;
/** Stagger after the guard is broken. */
export const GUARD_BREAK_FRAMES = 60;
/** Invulnerable get-up after a knockdown / launch landing. */
export const KNOCKDOWN_GETUP_FRAMES = 24;
/** Frames over which a pattern's `knockbackMeters` push is travelled (ease-out). */
export const PLAYER_KNOCKBACK_FRAMES = 12;
/** Training (infiniteHp): HP / poise refill after this many frames without damage. */
export const TRAINING_REFILL_FRAMES = 90;
/** Default jump arc height (m). */
export const JUMP_HEIGHT = 0.55;

/** Default roll used when the weapon has no `dodge` move: 36f, i-frames 4–15, 0.8 m forward. */
export const DEFAULT_ROLL: MoveData = {
  id: '__duel_default_roll',
  name: 'Roll (default)',
  totalFrames: 36,
  fps: DUEL_FPS,
  staminaCost: 15,
  poiseDamage: 0,
  baseDamage: 0,
  hitstopFrames: 0,
  knockback: [0, 0, 0],
  motionType: 'dodge',
  windows: [
    { id: '__dr_su', type: 'startup', startFrame: 0, endFrame: 3 },
    { id: '__dr_rc', type: 'recovery', startFrame: 4, endFrame: 35 },
    { id: '__dr_if', type: 'iframe', startFrame: 4, endFrame: 15 },
    { id: '__dr_at', type: 'attack_cancel', startFrame: 22, endFrame: 30 },
    { id: '__dr_dc', type: 'dodge_cancel', startFrame: 28, endFrame: 35 },
  ],
  hitboxes: [],
  nextCombos: [],
  rootMotion: [{ id: '__dr_rm', startFrame: 2, endFrame: 18, forwardMeters: 0.8, lateralMeters: 0, yawDeg: 0, easing: 'ease_out' }],
};

/** Default parry used when the weapon has no parry move: 28f, cancellable from 10f. */
export const DEFAULT_PARRY: MoveData = {
  id: '__duel_default_parry',
  name: 'Parry (default)',
  totalFrames: 28,
  fps: DUEL_FPS,
  staminaCost: 10,
  poiseDamage: 0,
  baseDamage: 0,
  hitstopFrames: 0,
  knockback: [0, 0, 0],
  motionType: 'horizontal_slash',
  windows: [
    { id: '__dp_su', type: 'startup', startFrame: 0, endFrame: 2 },
    { id: '__dp_rc', type: 'recovery', startFrame: 3, endFrame: 27 },
    { id: '__dp_at', type: 'attack_cancel', startFrame: 10, endFrame: 27 },
    { id: '__dp_dc', type: 'dodge_cancel', startFrame: 14, endFrame: 27 },
  ],
  hitboxes: [],
  nextCombos: [],
};

/** v3 jump (the `jump` input; jump_cancel windows): 32f hop, airborne f4–27 (JUMP_HEIGHT), no i-frames. */
export const DEFAULT_JUMP: MoveData = {
  id: '__duel_default_jump',
  name: 'Jump (default)',
  totalFrames: 32,
  fps: DUEL_FPS,
  staminaCost: 8,
  poiseDamage: 0,
  baseDamage: 0,
  hitstopFrames: 0,
  knockback: [0, 0, 0],
  motionType: 'dodge',
  windows: [
    { id: '__dj_su', type: 'startup', startFrame: 0, endFrame: 3 },
    { id: '__dj_rc', type: 'recovery', startFrame: 4, endFrame: 31 },
    { id: '__dj_at', type: 'attack_cancel', startFrame: 22, endFrame: 31 },
    { id: '__dj_dc', type: 'dodge_cancel', startFrame: 26, endFrame: 31 },
  ],
  hitboxes: [],
  nextCombos: [],
};
const JUMP_AIR_START = 4;
const JUMP_AIR_END = 27;

// 1 : N constants
export const MAX_DUEL_ENEMIES = 3;
/** Angular spread of the spawn arc (degrees, see `spawnLayout`). */
export const SPAWN_ARC_DEG = 40;
/** Flank enemies (N = 3) spawn this much farther than E1. */
export const SPAWN_FLANK_EXTRA = 0.6;
/** Extra frames before the first attack, per enemy index. */
export const SPAWN_WAIT_STAGGER = 24;
/** Enemies without the attack token hold this far beyond the engage distance. */
export const RING_EXTRA = 1.4;
/** Minimum gap kept between two living enemies' bodies. */
const ENEMY_GAP = 0.08;

// ============================================================================ types

export type DuelAction = 'light' | 'heavy' | 'dodge' | 'parry' | 'jump';
export const DUEL_ACTIONS: readonly DuelAction[] = ['light', 'heavy', 'dodge', 'parry', 'jump'];
/** Same-frame press priority (later wins): parry > dodge > jump > heavy > light. */
const PRESS_ORDER: readonly DuelAction[] = ['light', 'heavy', 'jump', 'dodge', 'parry'];

export interface DuelStick {
  /** Right (+) / left (−), −1..1, relative to the lock-on direction. */
  x: number;
  /** Toward the enemy (+) / away (−), −1..1. */
  y: number;
}

export interface DuelHeld {
  light: boolean;
  heavy: boolean;
  guard: boolean;
}

/**
 * Input delivered to one step: presses (rising edges) plus, optionally, the current stick and held
 * buttons. An absent `stick` / `held` keeps the previous value (legacy callers only send presses).
 */
export interface DuelInput extends Partial<Record<DuelAction, boolean>> {
  stick?: DuelStick;
  held?: Partial<DuelHeld>;
  /** 1 : N: press = cycle the lock-on target to the next living enemy (no effect with one enemy). */
  target?: boolean;
}
export type DuelResult = 'ko' | 'death' | 'timeout';
export type PlayerPhase = 'startup' | 'active' | 'recovery' | 'idle';
export const PLAYER_PHASES: readonly PlayerPhase[] = ['startup', 'active', 'recovery', 'idle'];
export type ParryGrade = 'perfect' | 'normal';

/** Test conditions (lab store); every default reproduces the pre-v3 fight. */
export interface DuelLabOptions {
  inputLatencyFrames: number;
  previewFps: number;
  frameDropPct: number;
  sweepHits: boolean;
  passiveEnemy: boolean;
  infiniteHp: boolean;
  /** Training: the idle enemy blocks player hits from the front. */
  enemyGuards: boolean;
  /** Seed of the frame-drop schedule (`isTickDropped`). */
  dropSeed: number;
  /** 1 : N training: no attack token, every enemy may attack at the same time. */
  simultaneousAttacks: boolean;
}

export const DEFAULT_DUEL_LAB: DuelLabOptions = {
  inputLatencyFrames: 0,
  previewFps: 60,
  frameDropPct: 0,
  sweepHits: true,
  passiveEnemy: false,
  infiniteHp: false,
  enemyGuards: false,
  dropSeed: 1,
  simultaneousAttacks: false,
};

export interface DuelConfig {
  weapon: WeaponArchetype;
  enemy: EnemyProfile;
  player: PlayerStats;
  seed?: number;
  playerMaxHp?: number;
  /** Initial distance between the fighters (meters). Default ENEMY_START_DISTANCE. */
  startDistance?: number;
  /** Frames the enemy waits before its first attack. Default 50. */
  initialEnemyWait?: number;
  /** v3 `project.feelOptions` (hitstop scale). Undefined = all 1. */
  feel?: FeelOptions | null;
  /** v3 `project.playerHurtboxes`. Undefined / empty = the legacy body capsule. */
  playerHurtboxes?: HurtboxVolume[];
  /** Lab test conditions (merged over DEFAULT_DUEL_LAB). */
  lab?: Partial<DuelLabOptions>;
  /** 1 : N: number of copies of `enemy` (1–3, default 1 = the classic duel). */
  enemyCount?: number;
}

export interface DuelMoveSet {
  light: MoveData | null;
  heavy: MoveData | null;
  dodge: MoveData;
  parry: MoveData;
  jump: MoveData;
  dodgeIsDefault: boolean;
  parryIsDefault: boolean;
}

export interface ChargeState {
  held: number;
  max: number;
  active: boolean;
}

export interface PlayerMoveAction {
  kind: 'move';
  moveId: string;
  frame: number;
  via: DuelAction | 'link';
  originX: number;
  originZ: number;
  originYaw: number;
  /** Hitbox ids that already connected during this execution. */
  landed: string[];
  /** Set on parry moves once judged successful. */
  parry: ParryGrade | null;
  /** v3: what this execution's hitboxes have done so far (cancel / link conditions). */
  hitState?: HitState;
  /** v3: the button that started this execution (charge hold). */
  input?: DuelAction | null;
  charge?: ChargeState | null;
  /** v3 targeting: per-frame targeted root motion sampled at move start. */
  path?: TargetedRootMotionSample[] | null;
  /** v3 fps sampling: hitboxes a skipped tick would have landed / already reported. */
  shadow?: string[];
  missReported?: string[];
  /** v3 cues waiting for their move frame (on_hit / delayed). */
  cueQueue?: { cueId: string; at: number }[];
  cuesFired?: string[];
  whiffChecked?: boolean;
}

export type PlayerAction =
  | { kind: 'idle' }
  | PlayerMoveAction
  | { kind: 'hitstun'; frame: number; total: number; guardBreak?: boolean }
  | { kind: 'guard'; frame: number }
  | { kind: 'blockstun'; frame: number; total: number }
  | { kind: 'dead' };

export interface BufferedInput {
  action: DuelAction;
  /** Remaining attempts (frames) before the press expires. */
  framesLeft: number;
  pressedAt: number;
  /** v3: buffer length this press started with (HUD bar). */
  total?: number;
}

/** A fighter's own hitstop (the part that is not the shared world freeze). */
export interface FighterStop {
  left: number;
  total: number;
  mode: 'freeze' | 'slow';
  scale: number;
  acc: number;
}

/** Knockback travel in progress (world xz direction, meters over frames with easing). */
export interface Knock {
  dirX: number;
  dirZ: number;
  meters: number;
  frames: number;
  easing: RootMotionEasing;
  k: number;
}

export interface DuelPlayerState {
  x: number;
  z: number;
  /** three.js rotation.y; facing direction = (sin yaw, cos yaw). */
  yaw: number;
  hp: number;
  maxHp: number;
  stamina: number;
  maxStamina: number;
  lastSpendFrame: number;
  action: PlayerAction;
  buffer: BufferedInput | null;
  /** v3: height above the floor (jump). */
  y?: number;
  stop?: FighterStop | null;
  knock?: Knock | null;
  lastDamageFrame?: number;
}

export interface EnemyAttackState {
  kind: 'attack';
  patternId: string;
  frame: number;
  startedAt: number;
  hitPlayer: boolean;
  evaded: boolean;
  dodgedDuringActive: boolean;
  reachedActive: boolean;
  /** v3 */
  blocked?: boolean;
  shadowHit?: boolean;
  lowProfile?: boolean;
}

export interface EnemyReactionState {
  kind: 'reaction';
  type: HitReactionType;
  frame: number;
  /** Stun frames (hitstun / blockstun / airborne). */
  stun: number;
  /** Invulnerable get-up frames after the stun (knockdown / launch). */
  getup: number;
  launch: { y0: number; h: number } | null;
  refillPoise: boolean;
  /** Blockstun of the training guard. */
  blocked: boolean;
}

export type EnemyAi =
  /** `readyAt` (1 : N token mode): frame the cadence wait ran out (token queue order). */
  | { kind: 'approach'; wait: number; readyAt?: number }
  | EnemyAttackState
  | { kind: 'parried'; frame: number; total: number; patternId: string }
  | { kind: 'stagger'; frame: number; total: number }
  | EnemyReactionState
  | { kind: 'dead' };

export interface DuelEnemyState {
  x: number;
  z: number;
  yaw: number;
  hp: number;
  maxHp: number;
  poise: number;
  maxPoise: number;
  lastPoiseHitFrame: number;
  ai: EnemyAi;
  phase: 1 | 2;
  scale: number;
  radius: number;
  height: number;
  lastPatternId: string | null;
  /** v3 */
  y?: number;
  stop?: FighterStop | null;
  knock?: Knock | null;
  lastDamageFrame?: number;
  /** 1 : N: position in `state.enemies` (E1 = 0). */
  index?: number;
  /** Current true combo against this enemy (`state.combo` is E1's). */
  combo?: { count: number; damage: number };
  /** Damage this enemy took (telemetry). */
  damageTaken?: number;
}

export type DuelLogKind =
  | 'perfect_parry'
  | 'parry'
  | 'parry_early'
  | 'parry_late'
  | 'parry_fail'
  | 'evade'
  | 'player_hurt'
  | 'counter_hit'
  | 'punish'
  | 'hit'
  | 'poise_break'
  | 'phase'
  | 'ko'
  | 'death'
  | 'info'
  // v3
  | 'blocked'
  | 'guard_break'
  | 'combo'
  | 'sidestep'
  | 'fps_miss'
  | 'input'
  | 'charge'
  | 'training';

export interface DuelLogEntry {
  id: number;
  frame: number;
  kind: DuelLogKind;
  text: string;
  detail?: string;
  /** Parry offset in frames (negative = early). */
  offset?: number;
  patternId?: string;
  /** Player move frame (hits taken / dealt). */
  playerFrame?: number;
  playerPhase?: PlayerPhase;
  /** 1 : N (only with more than one enemy): index of the enemy the line is about. */
  enemy?: number;
}

export interface DuelStats {
  parryAttempts: number;
  parrySuccess: number;
  parryPerfect: number;
  parryEarly: number;
  parryLate: number;
  parryUnguardable: number;
  attacksFaced: number;
  attacksParried: number;
  attacksEvaded: number;
  attacksHit: number;
  attacksWhiffed: number;
  hitsTakenByPhase: Record<PlayerPhase, number>;
  damageDealt: number;
  damageTaken: number;
  hitsLanded: number;
  counterHits: number;
  punishes: number;
  poiseBreaks: number;
  /** Player move frame → count, when the player was hit during a move. */
  playerHurtFrames: Record<number, number>;
  /** Player move frame → count, when the player's hit connected. */
  enemyHurtFrames: Record<number, number>;
  // v3
  blocks: number;
  guardBreaks: number;
  chipDamage: number;
  enemyBlocks: number;
  interrupts: number;
  armorHolds: number;
  launches: number;
  knockdowns: number;
  maxCombo: number;
  trueCombos: number;
  sidestepWhiffs: number;
  lowProfileEvades: number;
  weakPointHits: number;
  charges: number;
  fpsMissedHits: number;
  fpsMissedStrikes: number;
}

export interface DuelState {
  /** Number of steps simulated (= index of the next frame). */
  frame: number;
  /** Remaining hitstop frames (both fighters frozen). */
  freeze: number;
  status: 'running' | 'ended';
  result: DuelResult | null;
  rng: number;
  player: DuelPlayerState;
  /** E1 = `enemies[0]` (the same object; kept for the 1 : 1 API). */
  enemy: DuelEnemyState;
  /** 1 : N: every enemy (length = enemy count). */
  enemies: DuelEnemyState[];
  /** 1 : N: index of the lock-on target in `enemies`. */
  target: number;
  /** 1 : N token mode: index of the enemy holding the attack token. */
  token?: number | null;
  log: DuelLogEntry[];
  nextLogId: number;
  stats: DuelStats;
  lastNoStaminaLog: number;
  /** v3: sampled stick / held buttons. */
  ctrl?: { stick: DuelStick; held: DuelHeld };
  /** v3: latency delay line. */
  inQueue?: { at: number; pressedAt: number; input: DuelInput }[];
  /** v3: presses waiting for the next sample tick. */
  pendingSample?: DuelInput | null;
  /** v3: was the last simulated step a sample tick (HUD). */
  sampled?: boolean;
  /** v3: current true-combo count against the enemy (E1's `combo`, same object). */
  combo?: { count: number; damage: number };
}

export interface DuelEngine {
  config: DuelConfig;
  moves: DuelMoveSet;
  moveById: Map<string, MoveData>;
  patterns: EnemyAttackPattern[];
  patternById: Map<string, EnemyAttackPattern>;
  /** Synthetic MoveData per pattern (enemy pose + strike hitbox). */
  patternMoves: Map<string, MoveData>;
  engageDistance: number;
  state: DuelState;
  /** v3: resolved Lab conditions (mutable through setDuelLabOptions). */
  lab: DuelLabOptions;
}

// ============================================================================ math helpers

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const clampN = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const finiteOr = (v: unknown, fb: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fb);

function wrapAngle(a: number): number {
  let r = (a + Math.PI) % TAU;
  if (r < 0) r += TAU;
  return r - Math.PI;
}

function turnToward(current: number, target: number, rate: number): number {
  const d = wrapAngle(target - current);
  return Math.abs(d) <= rate ? target : current + Math.sign(d) * rate;
}

/** three.js yaw that faces from (x1,z1) towards (x2,z2). */
export function yawTowards(x1: number, z1: number, x2: number, z2: number): number {
  return Math.atan2(x2 - x1, z2 - z1);
}

/** Rotates a local (x,z) vector by yaw (three.js rotation.y) into world space. */
function rotY(x: number, z: number, yaw: number): [number, number] {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [x * c + z * s, -x * s + z * c];
}

/** Inverse of rotY. */
function unrotY(x: number, z: number, yaw: number): [number, number] {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return [x * c - z * s, x * s + z * c];
}

function mulberry32(state: DuelState): number {
  state.rng = (state.rng + 0x6d2b79f5) >>> 0;
  let t = state.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Distance from the player to `e` (default: the current target = E1 with one enemy). */
export function distanceBetween(d: DuelEngine, e: DuelEnemyState = getTargetEnemy(d)): number {
  const p = d.state.player;
  return Math.hypot(e.x - p.x, e.z - p.z);
}

// ============================================================================ 1 : N helpers

/** Clamps a requested enemy count to 1..MAX_DUEL_ENEMIES (anything invalid = 1). */
export function resolveEnemyCount(n: unknown): number {
  const v = typeof n === 'number' && Number.isFinite(n) ? Math.round(n) : 1;
  return v < 1 ? 1 : v > MAX_DUEL_ENEMIES ? MAX_DUEL_ENEMIES : v;
}

/** The lock-on target (E1 with one enemy). */
export function getTargetEnemy(d: DuelEngine): DuelEnemyState {
  const s = d.state;
  return s.enemies?.[s.target] ?? s.enemy;
}

const isMulti = (d: DuelEngine) => d.state.enemies.length > 1;
const enemyIndex = (e: DuelEnemyState) => e.index ?? 0;

/** "E2" style label of an enemy. */
export function enemyLabel(e: DuelEnemyState): string {
  return `E${enemyIndex(e) + 1}`;
}

export const isEnemyAlive = (e: DuelEnemyState) => e.ai.kind !== 'dead';

/**
 * Default target: the nearest living enemy within ±90° of the player's facing, else the nearest
 * living enemy; ties → lowest index. Returns `fallback` when nobody is alive.
 */
export function pickDefaultTarget(s: DuelState, fallback = s.target ?? 0): number {
  const p = s.player;
  let best = -1;
  let bestFront = false;
  let bestDist = Infinity;
  for (let i = 0; i < s.enemies.length; i++) {
    const e = s.enemies[i];
    if (!isEnemyAlive(e)) continue;
    const dist = Math.hypot(e.x - p.x, e.z - p.z);
    const front = Math.abs(wrapAngle(yawTowards(p.x, p.z, e.x, e.z) - p.yaw)) <= Math.PI / 2;
    if (best < 0 || (front && !bestFront) || (front === bestFront && dist < bestDist - 1e-9)) {
      best = i;
      bestFront = front;
      bestDist = dist;
    }
  }
  return best < 0 ? fallback : best;
}

/** Next living enemy after the current target (index order, wrapping); unchanged with one enemy. */
export function nextTarget(s: DuelState): number {
  const n = s.enemies.length;
  for (let k = 1; k <= n; k++) {
    const i = (s.target + k) % n;
    if (isEnemyAlive(s.enemies[i])) return i;
  }
  return s.target;
}

/**
 * Spawn layout (deterministic, by index): position + facing of enemy `i` of `n` at distance
 * `dist` in front of the player (player at the origin facing +Z). n = 1 → (0, dist) facing −Z.
 */
export function spawnLayout(i: number, n: number, dist: number): { x: number; z: number; yaw: number } {
  if (n <= 1) return { x: 0, z: dist, yaw: Math.PI };
  const deg = n === 2 ? (i === 0 ? -SPAWN_ARC_DEG / 2 : SPAWN_ARC_DEG / 2) : i === 0 ? 0 : i === 1 ? -SPAWN_ARC_DEG : SPAWN_ARC_DEG;
  const r = dist + (n >= 3 && i > 0 ? SPAWN_FLANK_EXTRA : 0);
  const x = Math.sin(deg * DEG) * r;
  const z = Math.cos(deg * DEG) * r;
  return { x, z, yaw: yawTowards(x, z, 0, 0) };
}

/** Token mode is on (several enemies and simultaneous attacks off). */
function usesToken(d: DuelEngine): boolean {
  return d.state.enemies.length > 1 && !d.lab.simultaneousAttacks;
}

/** The enemy that holds the attack token keeps it while approaching and until its activeEnd. */
function holdsToken(d: DuelEngine, e: DuelEnemyState): boolean {
  const ai = e.ai;
  if (ai.kind === 'approach') return true;
  if (ai.kind !== 'attack') return false;
  const pt = d.patternById.get(ai.patternId);
  return !!pt && ai.frame <= pt.activeEnd;
}

/** Releases a stale token and hands a free token to the enemy that has been ready the longest. */
function updateToken(d: DuelEngine): void {
  const s = d.state;
  if (!usesToken(d)) {
    if (s.token != null) s.token = null;
    return;
  }
  if (s.token != null) {
    const h = s.enemies[s.token];
    if (!h || !holdsToken(d, h)) s.token = null;
  }
  if (s.token != null || d.lab.passiveEnemy || s.player.action.kind === 'dead') return;
  let best: DuelEnemyState | null = null;
  for (const e of s.enemies) {
    if (e.ai.kind !== 'approach' || e.ai.readyAt === undefined) continue;
    if (!best || e.ai.readyAt < (best.ai as { readyAt: number }).readyAt) best = e;
  }
  if (best) s.token = enemyIndex(best);
}

/** Living enemies push each other apart (1 : N only), then stay inside the arena. */
function separateEnemies(d: DuelEngine): void {
  const list = d.state.enemies;
  if (list.length < 2) return;
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (!isEnemyAlive(a)) continue;
    for (let j = i + 1; j < list.length; j++) {
      const b = list[j];
      if (!isEnemyAlive(b)) continue;
      const min = a.radius + b.radius + ENEMY_GAP;
      let dx = b.x - a.x;
      let dz = b.z - a.z;
      let dist = Math.hypot(dx, dz);
      if (dist >= min) continue;
      if (dist < 1e-6) {
        // exactly stacked: split along a fixed, index-derived direction
        const ang = (i * 2.399 + j) % TAU;
        dx = Math.sin(ang);
        dz = Math.cos(ang);
        dist = 0;
      } else {
        dx /= dist;
        dz /= dist;
      }
      const push = (min - dist) / 2;
      a.x -= dx * push;
      a.z -= dz * push;
      b.x += dx * push;
      b.z += dz * push;
      clampToArena(a);
      clampToArena(b);
    }
  }
}

/** The attacking enemy whose strike is the most imminent (HUD telegraph, bot defence). */
export function getThreatEnemy(d: DuelEngine): DuelEnemyState | null {
  let best: DuelEnemyState | null = null;
  let bestKey = Infinity;
  for (const e of d.state.enemies) {
    const atk = getEnemyAttack(d, e);
    if (!atk) continue;
    // not yet past its active frames first (by frames to activeStart), then recovering ones
    const key = atk.frame <= atk.pattern.activeEnd ? atk.pattern.activeStart - atk.frame : 1e6 + atk.frame;
    if (key < bestKey) {
      best = e;
      bestKey = key;
    }
  }
  return best;
}

/** Stick direction class relative to the facing (lock-on): neutral inside the dead zone, else the dominant axis. */
export function stickDirection(stick: DuelStick | null | undefined): Exclude<InputDirection, 'any'> {
  if (!stick) return 'neutral';
  const x = finiteOr(stick.x, 0);
  const y = finiteOr(stick.y, 0);
  if (Math.hypot(x, y) < STICK_DEADZONE) return 'neutral';
  if (Math.abs(y) >= Math.abs(x)) return y > 0 ? 'forward' : 'back';
  return x > 0 ? 'right' : 'left';
}

export function directionMatches(required: InputDirection | undefined, stick: DuelStick | null | undefined): boolean {
  if (!required || required === 'any') return true;
  return stickDirection(stick) === required;
}

/** Stick quantised to 1/64 (the per-frame input record stays compact and exact). */
function quantizeStick(s: DuelStick): DuelStick {
  const q = (v: number) => Math.round(clampN(finiteOr(v, 0), -1, 1) * 64) / 64;
  return { x: q(s.x), y: q(s.y) };
}

// ============================================================================ move set

const isAttack = (m: MoveData) => m.hitboxes.length > 0 && m.motionType !== 'dodge';

function isParryMove(m: MoveData): boolean {
  return m.hitboxes.length === 0 && m.motionType !== 'dodge' && (/parry/i.test(m.name) || m.nextCombos.some((l) => l.input === 'parry'));
}

/** Entry moves of a weapon (see the file header for the rules). */
export function resolveMoveSet(weapon: WeaponArchetype): DuelMoveSet {
  const byId = new Map(weapon.moves.map((m) => [m.id, m]));
  const roots = getRootMoves(weapon).filter(isAttack);
  const routeFirst = weapon.comboRoutes
    .map((r) => byId.get(r.moveIds[0] ?? ''))
    .find((m): m is MoveData => !!m && isAttack(m));
  const light = routeFirst ?? roots[0] ?? weapon.moves.find(isAttack) ?? null;
  let heavy: MoveData | null = null;
  if (light) {
    const heavyTargets = light.nextCombos
      .filter((l) => l.input === 'heavy')
      .map((l) => byId.get(l.targetMoveId))
      .filter((m): m is MoveData => !!m && isAttack(m));
    heavy = heavyTargets[0] ?? roots.find((m) => m !== light) ?? light;
  }
  const dl = light?.nextCombos.find((l) => l.input === 'dodge');
  const dlTarget = dl ? byId.get(dl.targetMoveId) : undefined;
  const dodgeData = (dlTarget && dlTarget.motionType === 'dodge' ? dlTarget : undefined) ?? weapon.moves.find((m) => m.motionType === 'dodge');
  const parryData = weapon.moves.find(isParryMove);
  return {
    light,
    heavy,
    dodge: dodgeData ?? DEFAULT_ROLL,
    parry: parryData ?? DEFAULT_PARRY,
    jump: DEFAULT_JUMP,
    dodgeIsDefault: !dodgeData,
    parryIsDefault: !parryData,
  };
}

// ============================================================================ creation

function emptyStats(): DuelStats {
  return {
    parryAttempts: 0,
    parrySuccess: 0,
    parryPerfect: 0,
    parryEarly: 0,
    parryLate: 0,
    parryUnguardable: 0,
    attacksFaced: 0,
    attacksParried: 0,
    attacksEvaded: 0,
    attacksHit: 0,
    attacksWhiffed: 0,
    hitsTakenByPhase: { startup: 0, active: 0, recovery: 0, idle: 0 },
    damageDealt: 0,
    damageTaken: 0,
    hitsLanded: 0,
    counterHits: 0,
    punishes: 0,
    poiseBreaks: 0,
    playerHurtFrames: {},
    enemyHurtFrames: {},
    blocks: 0,
    guardBreaks: 0,
    chipDamage: 0,
    enemyBlocks: 0,
    interrupts: 0,
    armorHolds: 0,
    launches: 0,
    knockdowns: 0,
    maxCombo: 0,
    trueCombos: 0,
    sidestepWhiffs: 0,
    lowProfileEvades: 0,
    weakPointHits: 0,
    charges: 0,
    fpsMissedHits: 0,
    fpsMissedStrikes: 0,
  };
}

/** Resolves (and sanitises) Lab options over the defaults. */
export function resolveDuelLab(lab?: Partial<DuelLabOptions> | null): DuelLabOptions {
  const o = { ...DEFAULT_DUEL_LAB, ...(lab ?? {}) };
  const fps = o.previewFps === 30 || o.previewFps === 20 ? o.previewFps : 60;
  return {
    inputLatencyFrames: Math.round(clampN(finiteOr(o.inputLatencyFrames, 0), 0, 60)),
    previewFps: fps,
    frameDropPct: clampN(finiteOr(o.frameDropPct, 0), 0, 90),
    sweepHits: o.sweepHits !== false,
    passiveEnemy: !!o.passiveEnemy,
    infiniteHp: !!o.infiniteHp,
    enemyGuards: !!o.enemyGuards,
    dropSeed: Math.round(finiteOr(o.dropSeed, 1)),
    simultaneousAttacks: !!o.simultaneousAttacks,
  };
}

interface DuelData {
  moves: DuelMoveSet;
  moveById: Map<string, MoveData>;
  patterns: EnemyAttackPattern[];
  patternById: Map<string, EnemyAttackPattern>;
  patternMoves: Map<string, MoveData>;
  scale: number;
  radius: number;
  engageDistance: number;
}

function buildDuelData(config: DuelConfig): DuelData {
  const moves = resolveMoveSet(config.weapon);
  const moveById = new Map(config.weapon.moves.map((m) => [m.id, m]));
  moveById.set(moves.dodge.id, moves.dodge);
  moveById.set(moves.parry.id, moves.parry);
  if (!moveById.has(DEFAULT_JUMP.id)) moveById.set(DEFAULT_JUMP.id, DEFAULT_JUMP);
  const patterns = getEnemyPatterns(config.enemy);
  const scale = ENEMY_BODY_SCALE[config.enemy.tier] ?? 1;
  const patternById = new Map(patterns.map((p) => [p.id, p]));
  const fallback = deriveFallbackPattern(config.enemy);
  if (!patternById.has(fallback.id)) patternById.set(fallback.id, fallback);
  const patternMoves = new Map([...patternById.values()].map((p) => [p.id, buildPatternMove(p, scale)]));
  const radius = DUMMY.radius * scale;
  return { moves, moveById, patterns, patternById, patternMoves, scale, radius, engageDistance: 1.25 + radius };
}

export function createDuel(config: DuelConfig): DuelEngine {
  const data = buildDuelData(config);
  const { moves, moveById, patterns, patternById, patternMoves, scale, radius } = data;
  const maxHp = Math.max(1, config.playerMaxHp ?? PLAYER_MAX_HP);
  const dist = Math.max(0.5, config.startDistance ?? ENEMY_START_DISTANCE);
  const enemyMaxHp = Math.max(1, config.enemy.maxHp);
  const count = resolveEnemyCount(config.enemyCount);
  const wait0 = config.initialEnemyWait ?? INITIAL_ENEMY_WAIT;
  const enemies: DuelEnemyState[] = Array.from({ length: count }, (_, i) => {
    const at = spawnLayout(i, count, dist);
    return {
      x: at.x,
      z: at.z,
      yaw: at.yaw,
      hp: enemyMaxHp,
      maxHp: enemyMaxHp,
      poise: Math.max(0, config.enemy.maxPoise),
      maxPoise: Math.max(0, config.enemy.maxPoise),
      lastPoiseHitFrame: -1e9,
      ai: { kind: 'approach', wait: wait0 + i * SPAWN_WAIT_STAGGER },
      phase: getEnemyPhase(patterns, 100),
      scale,
      radius,
      height: DUMMY.height * scale,
      lastPatternId: null,
      y: 0,
      stop: null,
      knock: null,
      lastDamageFrame: -1e9,
      index: i,
      combo: { count: 0, damage: 0 },
      damageTaken: 0,
    };
  });
  const state: DuelState = {
    frame: 0,
    freeze: 0,
    status: 'running',
    result: null,
    rng: (config.seed ?? 1) >>> 0,
    player: {
      x: 0,
      z: 0,
      yaw: 0,
      hp: maxHp,
      maxHp,
      stamina: Math.max(0, config.player.maxStamina),
      maxStamina: Math.max(0, config.player.maxStamina),
      lastSpendFrame: -1e9,
      action: { kind: 'idle' },
      buffer: null,
      y: 0,
      stop: null,
      knock: null,
      lastDamageFrame: -1e9,
    },
    enemy: enemies[0],
    enemies,
    target: 0,
    token: null,
    log: [],
    nextLogId: 1,
    stats: emptyStats(),
    lastNoStaminaLog: -1e9,
    ctrl: { stick: { x: 0, y: 0 }, held: { light: false, heavy: false, guard: false } },
    inQueue: [],
    pendingSample: null,
    sampled: true,
    combo: enemies[0].combo,
  };
  state.target = pickDefaultTarget(state, 0);
  return { config, moves, moveById, patterns, patternById, patternMoves, engageDistance: data.engageDistance, state, lab: resolveDuelLab(config.lab) };
}

/** Changes the Lab conditions of a running fight (always safe: they only affect future steps). */
export function setDuelLabOptions(d: DuelEngine, lab: Partial<DuelLabOptions>): void {
  d.lab = resolveDuelLab({ ...d.lab, ...lab });
  d.config = { ...d.config, lab: { ...d.lab } };
}

export interface HotApplyResult {
  ok: boolean;
  reason?: string;
}

/**
 * HOT APPLY: swaps the fight's data for `config` without resetting the state. Safe (ok) when the
 * weapon and the enemy are the same ids, the player's current move still exists with its current
 * frame inside the new length, and the enemy's running pattern (attack / parried) still exists with
 * its frame inside the new length. HP / poise / stamina keep their values clamped to the new maxima.
 * Otherwise nothing changes and `ok` is false (the caller keeps the "reset to apply" badge).
 */
export function hotApplyDuel(d: DuelEngine, config: DuelConfig): HotApplyResult {
  if (config.weapon.id !== d.config.weapon.id) return { ok: false, reason: 'weapon changed' };
  if (config.enemy.id !== d.config.enemy.id) return { ok: false, reason: 'enemy changed' };
  const s = d.state;
  if (resolveEnemyCount(config.enemyCount) !== s.enemies.length) return { ok: false, reason: 'enemy count changed' };
  const next = buildDuelData(config);
  const a = s.player.action;
  if (a.kind === 'move') {
    const m = next.moveById.get(a.moveId);
    if (!m) return { ok: false, reason: 'current move removed' };
    if (a.frame >= m.totalFrames) return { ok: false, reason: 'current move shortened past its frame' };
  }
  for (const en of s.enemies) {
    const ai = en.ai;
    if (ai.kind === 'attack' || ai.kind === 'parried') {
      const p = next.patternById.get(ai.patternId);
      if (!p) return { ok: false, reason: 'running pattern removed' };
      if (ai.kind === 'attack' && ai.frame >= p.totalFrames) return { ok: false, reason: 'running pattern shortened past its frame' };
    }
  }
  d.config = { ...config, seed: d.config.seed, lab: d.config.lab };
  d.moves = next.moves;
  d.moveById = next.moveById;
  d.patterns = next.patterns;
  d.patternById = next.patternById;
  d.patternMoves = next.patternMoves;
  d.engageDistance = next.engageDistance;
  for (const e of s.enemies) {
    e.scale = next.scale;
    e.radius = next.radius;
    e.height = DUMMY.height * next.scale;
    e.maxHp = Math.max(1, config.enemy.maxHp);
    e.hp = Math.min(e.hp, e.maxHp);
    e.maxPoise = Math.max(0, config.enemy.maxPoise);
    e.poise = Math.min(e.poise, e.maxPoise);
  }
  const p = s.player;
  p.maxStamina = Math.max(0, config.player.maxStamina);
  p.stamina = Math.min(p.stamina, p.maxStamina);
  return { ok: true };
}

// ============================================================================ queries

export function getPlayerMove(d: DuelEngine): { move: MoveData; frame: number } | null {
  const a = d.state.player.action;
  if (a.kind !== 'move') return null;
  const move = d.moveById.get(a.moveId);
  return move ? { move, frame: a.frame } : null;
}

/** The running attack of `e` (default E1). */
export function getEnemyAttack(d: DuelEngine, e: DuelEnemyState = d.state.enemy): { pattern: EnemyAttackPattern; move: MoveData; frame: number; phase: PatternPhase } | null {
  const ai = e.ai;
  if (ai.kind !== 'attack') return null;
  const pattern = d.patternById.get(ai.patternId);
  const move = d.patternMoves.get(ai.patternId);
  if (!pattern || !move) return null;
  return { pattern, move, frame: ai.frame, phase: getPatternPhase(pattern, ai.frame) };
}

export function getPlayerPhase(d: DuelEngine): PlayerPhase {
  const a = d.state.player.action;
  if (a.kind === 'hitstun' || a.kind === 'blockstun') return 'recovery';
  const pm = getPlayerMove(d);
  if (!pm) return 'idle';
  const ph = getPhaseAtFrame(pm.move, pm.frame);
  return ph === 'neutral' ? 'idle' : ph;
}

export function isPlayerInvulnerable(d: DuelEngine): boolean {
  const pm = getPlayerMove(d);
  return !!pm && hasWindowAtFrame(pm.move, 'iframe', pm.frame);
}

/** Hit state of the player's current move execution ('none' when not in a move). */
export function getPlayerHitState(d: DuelEngine): HitState {
  const a = d.state.player.action;
  return a.kind === 'move' ? (a.hitState ?? 'none') : 'none';
}

/** Guard status for the HUD. */
export function getGuardState(d: DuelEngine): 'off' | 'down' | 'startup' | 'raised' | 'blockstun' | 'broken' {
  const g = d.config.player.guard;
  if (!g) return 'off';
  const a = d.state.player.action;
  if (a.kind === 'guard') return a.frame >= guardStartup(d) ? 'raised' : 'startup';
  if (a.kind === 'blockstun') return 'blockstun';
  if (a.kind === 'hitstun' && a.guardBreak) return 'broken';
  return 'down';
}

function guardStartup(d: DuelEngine): number {
  return Math.max(0, Math.round(finiteOr(d.config.player.guard?.startupFrames, 0)));
}

/** True when the enemy (default E1) cannot be hit (knockdown get-up). */
export function isEnemyInvulnerable(d: DuelEngine, e: DuelEnemyState = d.state.enemy): boolean {
  const ai = e.ai;
  return ai.kind === 'reaction' && ai.getup > 0 && ai.frame > ai.stun;
}

function chest(x: number, z: number, h: number): Vec3 {
  return [x, h * 0.62, z];
}

// ============================================================================ logging / events

interface StepCtx {
  d: DuelEngine;
  t: number;
  events: DuelEvent[];
  /**
   * 1 : N player contacts of this tick (set while `playerHits` runs with several enemies): the
   * attacker stop is collected here (max) and applied once after every contact landed.
   */
  multiHit?: { atk: { frames: number; mode: 'freeze' | 'slow'; scale: number } | null; cues: { hbId: string; frame: number; blocked: boolean }[] } | null;
}

const MAX_LOG = 400;

function log(c: StepCtx, kind: DuelLogKind, text: string, extra: Partial<DuelLogEntry> = {}): void {
  const s = c.d.state;
  s.log.push({ id: s.nextLogId++, frame: c.t, kind, text, ...extra });
  if (s.log.length > MAX_LOG) s.log.splice(0, s.log.length - MAX_LOG);
}

function emit(c: StepCtx, type: DuelEventType, actor: 'player' | 'enemy', position: Vec3, intensity: number, extra: Partial<DuelEvent> = {}): void {
  c.events.push({ type, frame: c.t, actor, position, intensity: clamp01(intensity), ...extra });
}

/** `log` about enemy `e`: with more than one enemy the text is prefixed "E2 · " and `enemy` is set. */
function logE(c: StepCtx, e: DuelEnemyState, kind: DuelLogKind, text: string, extra: Partial<DuelLogEntry> = {}): void {
  if (!isMulti(c.d)) log(c, kind, text, extra);
  else log(c, kind, `${enemyLabel(e)} · ${text}`, { ...extra, enemy: enemyIndex(e) });
}

/** `emit` about enemy `e` (`enemy` index only with more than one enemy). */
function emitE(c: StepCtx, e: DuelEnemyState, type: DuelEventType, actor: 'player' | 'enemy', position: Vec3, intensity: number, extra: Partial<DuelEvent> = {}): void {
  emit(c, type, actor, position, intensity, isMulti(c.d) ? { ...extra, enemy: enemyIndex(e) } : extra);
}

// ============================================================================ hitstop / knockback (v3)

function setStop(f: DuelPlayerState | DuelEnemyState, ticks: number, mode: 'freeze' | 'slow', scale: number): void {
  if (ticks <= 0) return;
  const cur = f.stop;
  if (cur && cur.left >= ticks && cur.mode === mode) return;
  f.stop = { left: ticks, total: ticks, mode, scale, acc: 0 };
}

/** Advances a fighter's own stop by one tick; returns true when the fighter acts this tick. */
function tickStop(f: DuelPlayerState | DuelEnemyState): boolean {
  const st = f.stop;
  if (!st) return true;
  st.left--;
  let go = false;
  if (st.mode === 'slow') {
    st.acc += st.scale;
    if (st.acc >= 1 - 1e-9) {
      st.acc -= 1;
      go = true;
    }
  }
  if (st.left <= 0) f.stop = null;
  return go;
}

/**
 * Contact hitstop between the player and enemy `e`. freeze: world freeze = min(attacker, victim)
 * (legacy: both equal → exactly the old global freeze); the longer side keeps its own stop for the
 * difference. slow: own stops only. 1 : N: freeze becomes per-fighter stops too (the other enemies
 * keep acting), and a player attacker's stop is collected in `c.multiHit` (applied once, max).
 */
function applyContactHitstop(c: StepCtx, attacker: 'player' | 'enemy', e: DuelEnemyState, attackerFrames: number, victimFrames: number, mode: 'freeze' | 'slow', slowScale: number): void {
  const s = c.d.state;
  const atk = attacker === 'player' ? s.player : e;
  const vic = attacker === 'player' ? e : s.player;
  if (isMulti(c.d)) {
    const scale = mode === 'freeze' ? 0 : slowScale;
    setStop(vic, victimFrames, mode, scale);
    if (attacker === 'player' && c.multiHit) {
      const cur = c.multiHit.atk;
      if (!cur || attackerFrames > cur.frames) c.multiHit.atk = { frames: attackerFrames, mode, scale };
    } else setStop(atk, attackerFrames, mode, scale);
    return;
  }
  if (mode === 'freeze') {
    const g = Math.min(attackerFrames, victimFrames);
    s.freeze = Math.max(s.freeze, g);
    setStop(atk, attackerFrames - g, 'freeze', 0);
    setStop(vic, victimFrames - g, 'freeze', 0);
    return;
  }
  setStop(atk, attackerFrames, 'slow', slowScale);
  setStop(vic, victimFrames, 'slow', slowScale);
}

function startKnock(f: DuelPlayerState | DuelEnemyState, dirYaw: number, meters: number, frames: number, easing: RootMotionEasing): void {
  if (!(meters > 0)) return;
  f.knock = { dirX: Math.sin(dirYaw), dirZ: Math.cos(dirYaw), meters, frames: Math.max(1, Math.round(frames)), easing, k: 0 };
}

/** Advances knockback by one frame; returns the world displacement. */
function stepKnock(f: DuelPlayerState | DuelEnemyState): [number, number] {
  const kn = f.knock;
  if (!kn) return [0, 0];
  kn.k++;
  const a = applyEasing((kn.k - 1) / kn.frames, kn.easing);
  const b = applyEasing(kn.k / kn.frames, kn.easing);
  const dist = kn.meters * (b - a);
  if (kn.k >= kn.frames) f.knock = null;
  return [kn.dirX * dist, kn.dirZ * dist];
}

function clampToArena(f: { x: number; z: number }): void {
  const r = Math.hypot(f.x, f.z);
  if (r > ARENA_RADIUS) {
    const k = ARENA_RADIUS / r;
    f.x *= k;
    f.z *= k;
  }
}

// ============================================================================ cues (v3 kinds / triggers only)

const V3_CUE_TYPES = new Set<FeedbackCue['type']>(['rumble', 'hit_flash', 'screen_flash', 'fov_kick', 'slow_mo']);
/** Only v3 cues reach the duel event stream (legacy frame cues stay silent here, as before). */
function isDuelCue(cue: FeedbackCue): boolean {
  return cue.trigger !== undefined || V3_CUE_TYPES.has(cue.type);
}

function fireCue(c: StepCtx, move: MoveData, cue: FeedbackCue): void {
  const p = c.d.state.player;
  const a = p.action;
  if (a.kind === 'move') {
    a.cuesFired = a.cuesFired ?? [];
    if (a.cuesFired.includes(cue.id) && getCueTrigger(cue) === 'frame') return;
    a.cuesFired.push(cue.id);
  }
  emit(c, 'cue', 'player', chest(p.x, p.z, PLAYER_HEIGHT), clamp01(cue.intensity), {
    sourceId: move.id,
    cue: {
      id: cue.id,
      type: cue.type,
      intensity: cue.intensity,
      durationFrames: cue.durationFrames,
      timeScale: cue.timeScale,
      fovDeg: cue.fovDeg,
      color: cue.color,
      pitch: cue.pitch,
    },
  });
}

/** Frame cues (+ delay) crossed when the move clock reaches `frame`; queued trigger cues due. */
function playerCuesAtFrame(c: StepCtx, move: MoveData, frame: number): void {
  const a = c.d.state.player.action;
  if (a.kind !== 'move' || !move.feedbackCues?.length) return;
  for (const cue of move.feedbackCues) {
    if (!isDuelCue(cue) || getCueTrigger(cue) !== 'frame') continue;
    if (cue.frame < 0 || cue.frame > move.totalFrames - 1) continue;
    if (cue.frame + getCueDelay(cue) === frame) fireCue(c, move, cue);
  }
  if (a.cueQueue?.length) {
    const due = a.cueQueue.filter((q) => q.at <= frame);
    if (due.length) {
      a.cueQueue = a.cueQueue.filter((q) => q.at > frame);
      for (const q of due) {
        const cue = move.feedbackCues.find((x) => x.id === q.cueId);
        if (cue) fireCue(c, move, cue);
      }
    }
  }
  // on_whiff: the execution passed its last active frame without contact
  if (!a.whiffChecked && (a.hitState ?? 'none') === 'none') {
    const lastActive = Math.max(-1, ...getWindowsOfType(move, 'active').map((w) => w.endFrame), ...(getWindowsOfType(move, 'active').length ? [] : move.hitboxes.map((h) => h.endFrame)));
    if (lastActive >= 0 && frame >= Math.min(lastActive + 1, move.totalFrames - 1)) {
      a.whiffChecked = true;
      for (const cue of move.feedbackCues) if (isDuelCue(cue) && getCueTrigger(cue) === 'on_whiff') queueCue(c, move, cue, frame);
    }
  }
}

function queueCue(c: StepCtx, move: MoveData, cue: FeedbackCue, atFrame: number): void {
  const a = c.d.state.player.action;
  if (a.kind !== 'move') return;
  const delay = getCueDelay(cue);
  if (delay === 0) fireCue(c, move, cue);
  else (a.cueQueue = a.cueQueue ?? []).push({ cueId: cue.id, at: atFrame + delay });
}

function contactCues(c: StepCtx, move: MoveData, hitboxId: string, blocked: boolean, frame: number): void {
  const a = c.d.state.player.action;
  if (a.kind !== 'move' || !move.feedbackCues?.length) return;
  a.whiffChecked = true;
  const want = blocked ? 'on_block' : 'on_hit';
  for (const cue of move.feedbackCues) {
    if (getCueTrigger(cue) !== want) continue;
    if (cue.hitboxId && cue.hitboxId !== hitboxId) continue;
    queueCue(c, move, cue, frame);
  }
}

// ============================================================================ player actions

function canChainAt(move: MoveData, link: ComboLink, frame: number, hitState: HitState): boolean {
  return canTakeLinkAt(move, link, frame, hitState);
}

/** The link a press of `action` follows (directional links beat `any` links). */
function pickLink(d: DuelEngine, move: MoveData, input: ComboLink['input']): ComboLink | undefined {
  const stick = d.state.ctrl?.stick;
  let anyLink: ComboLink | undefined;
  for (const l of move.nextCombos) {
    if (l.input !== input) continue;
    const dir = l.direction;
    if (!dir || dir === 'any') {
      if (!anyLink) anyLink = l;
    } else if (directionMatches(dir, stick)) return l;
  }
  return anyLink;
}

function hasCancel(move: MoveData, frame: number, hitState: HitState, type: 'attack_cancel' | 'dodge_cancel' | 'move_cancel' | 'jump_cancel'): boolean {
  return getCancelWindowsAt(move, frame, hitState, [type]).length > 0;
}

/** Move the player would start now for `action`, or null when it is not possible this frame. */
export function resolveTransition(d: DuelEngine, action: DuelAction): MoveData | null {
  const a = d.state.player.action;
  const { moves } = d;
  if (a.kind === 'idle' || a.kind === 'guard') {
    if (action === 'light') return moves.light;
    if (action === 'heavy') return moves.heavy;
    if (action === 'jump') return moves.jump;
    return action === 'dodge' ? moves.dodge : moves.parry;
  }
  if (a.kind !== 'move') return null;
  const move = d.moveById.get(a.moveId);
  if (!move) return null;
  const f = a.frame;
  const hs: HitState = a.hitState ?? 'none';
  const target = (id: string) => d.moveById.get(id) ?? null;
  if (action === 'light' || action === 'heavy') {
    if (a.parry) {
      const riposte = move.nextCombos.find((l) => l.input === 'parry');
      if (riposte && target(riposte.targetMoveId) && f >= getLinkStartFrame(move, riposte)) return target(riposte.targetMoveId);
    }
    const link = pickLink(d, move, action);
    if (link && target(link.targetMoveId) && canChainAt(move, link, f, hs)) return target(link.targetMoveId);
    if (hasCancel(move, f, hs, 'attack_cancel')) return action === 'light' ? moves.light : moves.heavy;
    return null;
  }
  if (action === 'dodge') {
    const link = pickLink(d, move, 'dodge');
    const dest = (link && target(link.targetMoveId)) || moves.dodge;
    if (hasCancel(move, f, hs, 'dodge_cancel')) return dest;
    if (link && canChainAt(move, link, f, hs)) return dest;
    return null;
  }
  if (action === 'jump') {
    const link = pickLink(d, move, 'jump');
    const dest = (link && target(link.targetMoveId)) || moves.jump;
    if (hasCancel(move, f, hs, 'jump_cancel')) return dest;
    if (link && canChainAt(move, link, f, hs)) return dest;
    return null;
  }
  // parry
  if (hasCancel(move, f, hs, 'attack_cancel') || hasCancel(move, f, hs, 'dodge_cancel')) return moves.parry;
  return null;
}

function startMove(c: StepCtx, move: MoveData, via: DuelAction | 'link', input: DuelAction | null = null): boolean {
  const s = c.d.state;
  const p = s.player;
  const cost = Math.max(0, move.staminaCost);
  if (cost > 0 && p.stamina <= 0) {
    if (c.t - s.lastNoStaminaLog > 30) {
      s.lastNoStaminaLog = c.t;
      log(c, 'info', `NO STAMINA — ${move.name} blocked`);
    }
    return false;
  }
  if (cost > 0) {
    p.stamina = Math.max(0, p.stamina - cost);
    p.lastSpendFrame = c.t;
  }
  let path: TargetedRootMotionSample[] | null = null;
  const tg = getTargetEnemy(c.d);
  if (move.targeting) {
    // v3 targeting: keep the current facing, track the target's position at move start (frame-0 space).
    const [lx, lz] = unrotY(tg.x - p.x, tg.z - p.z, p.yaw);
    path = sampleTargetedPath(move, { position: [lx, 0, lz] });
  } else {
    // Auto lock-on: every action starts facing the target.
    p.yaw = yawTowards(p.x, p.z, tg.x, tg.z);
  }
  p.action = {
    kind: 'move',
    moveId: move.id,
    frame: 0,
    via,
    originX: p.x,
    originZ: p.z,
    originYaw: p.yaw,
    landed: [],
    parry: null,
    hitState: 'none',
    input,
    charge: null,
    path,
  };
  if (move.motionType === 'dodge') emit(c, 'dodge', 'player', chest(p.x, p.z, PLAYER_HEIGHT), 0.5, { sourceId: move.id });
  if (via === 'parry') judgeParry(c);
  maybeStartCharge(c, move);
  playerCuesAtFrame(c, move, 0);
  return true;
}

// ----------------------------------------------------------------------------- charge (v3)

function heldButton(d: DuelEngine, input: DuelAction | null | undefined): boolean {
  const h = d.state.ctrl?.held;
  if (!h) return false;
  return input === 'light' ? h.light : input === 'heavy' ? h.heavy : false;
}

function chargeHoldFrame(move: MoveData): number {
  const ch = move.charge!;
  return Math.round(clampN(finiteOr(ch.holdFrame, 0), 0, Math.max(0, move.totalFrames - 1)));
}

function maybeStartCharge(c: StepCtx, move: MoveData): void {
  const a = c.d.state.player.action;
  if (a.kind !== 'move' || !move.charge || a.charge) return;
  if (a.frame !== chargeHoldFrame(move) || !heldButton(c.d, a.input)) return;
  const max = Math.round(clampN(finiteOr(move.charge.maxHoldFrames, 1), FEEL_LIMITS.chargeHoldFrames.min, FEEL_LIMITS.chargeHoldFrames.max));
  a.charge = { held: 0, max, active: true };
}

/** One charging tick; returns true while the move stays paused. */
function continueCharge(c: StepCtx, move: MoveData): boolean {
  const s = c.d.state;
  const p = s.player;
  const a = p.action;
  if (a.kind !== 'move' || !a.charge?.active || !move.charge) return false;
  const ch = a.charge;
  if (heldButton(c.d, a.input) && ch.held < ch.max && p.stamina > 0) {
    ch.held++;
    const drain = Math.max(0, finiteOr(move.charge.staminaPerSec, 0)) / DUEL_FPS;
    if (drain > 0) {
      p.stamina = Math.max(0, p.stamina - drain);
      p.lastSpendFrame = c.t;
    }
    return true;
  }
  ch.active = false;
  const ratio = ch.max > 0 ? ch.held / ch.max : 0;
  s.stats.charges++;
  const dm = 1 + (clampN(finiteOr(move.charge.damageScaleMax, 1), 1, 5) - 1) * ratio;
  log(c, 'charge', `CHARGE ${ch.held}/${ch.max}f · ×${dm.toFixed(2)} dmg`, { detail: `${move.name} released at f${a.frame}`, playerFrame: a.frame });
  emit(c, 'charge', 'player', chest(p.x, p.z, PLAYER_HEIGHT), ratio, { sourceId: move.id });
  return false;
}

function chargeScales(move: MoveData, a: PlayerMoveAction): { dmg: number; poise: number } {
  if (!move.charge || !a.charge || a.charge.max <= 0) return { dmg: 1, poise: 1 };
  const r = a.charge.held / a.charge.max;
  return {
    dmg: 1 + (clampN(finiteOr(move.charge.damageScaleMax, 1), 1, 5) - 1) * r,
    poise: 1 + (clampN(finiteOr(move.charge.poiseScaleMax, 1), 1, 5) - 1) * r,
  };
}

// ----------------------------------------------------------------------------- parry

/**
 * The attack a parry is judged against: among enemies attacking at frame ≤ activeEnd, the first
 * (lowest index) whose guardable strike is inside its parry window now, else the most imminent one
 * (smallest activeStart − frame, ties → lowest index).
 */
function parryCandidate(d: DuelEngine): { e: DuelEnemyState; atk: NonNullable<ReturnType<typeof getEnemyAttack>> } | null {
  let best: { e: DuelEnemyState; atk: NonNullable<ReturnType<typeof getEnemyAttack>> } | null = null;
  for (const e of d.state.enemies) {
    const atk = getEnemyAttack(d, e);
    if (!atk || atk.frame > atk.pattern.activeEnd) continue;
    const pt = atk.pattern;
    if (!pt.unguardable && atk.frame >= pt.parryStart && atk.frame <= pt.parryEnd) return { e, atk };
    if (!best || pt.activeStart - atk.frame < best.atk.pattern.activeStart - best.atk.frame) best = { e, atk };
  }
  return best;
}

function judgeParry(c: StepCtx): void {
  const d = c.d;
  const s = d.state;
  const pick = parryCandidate(d);
  if (!pick) return; // nothing to parry: plain whiff
  const { e, atk } = pick;
  const { pattern: pt, frame: f } = atk;
  const st = s.stats;
  const mid: Vec3 = [(s.player.x + e.x) / 2, 1.2, (s.player.z + e.z) / 2];
  st.parryAttempts++;
  const base = { patternId: pt.id, detail: `${pt.name} · pattern f${f} · window ${pt.parryStart}–${pt.parryEnd}` };
  if (pt.unguardable) {
    st.parryUnguardable++;
    logE(c, e, 'parry_fail', 'UNGUARDABLE — PARRY FAILED', base);
    emitE(c, e, 'parry_fail', 'player', mid, 0.6, { sourceId: pt.id, unguardable: true });
    return;
  }
  if (f < pt.parryStart) {
    const off = pt.parryStart - f;
    st.parryEarly++;
    logE(c, e, 'parry_early', `PARRY TOO EARLY (−${off}f)`, { ...base, offset: -off });
    emitE(c, e, 'parry_fail', 'player', mid, 0.4, { sourceId: pt.id });
    return;
  }
  if (f > pt.parryEnd) {
    const off = f - pt.parryEnd;
    st.parryLate++;
    logE(c, e, 'parry_late', `PARRY TOO LATE (+${off}f)`, { ...base, offset: off });
    emitE(c, e, 'parry_fail', 'player', mid, 0.4, { sourceId: pt.id });
    return;
  }
  const off = f - pt.parryStart;
  const perfect = f <= perfectParryEnd(pt);
  st.parrySuccess++;
  if (perfect) st.parryPerfect++;
  const a = s.player.action;
  if (a.kind === 'move') a.parry = perfect ? 'perfect' : 'normal';
  logE(c, e, perfect ? 'perfect_parry' : 'parry', `${perfect ? 'PERFECT PARRY' : 'PARRY'} (+${off}f)`, { ...base, offset: off });
  emitE(c, e, perfect ? 'perfect_parry' : 'parry', 'player', mid, perfect ? 1 : 0.7, { sourceId: pt.id });
  // The attack is deflected: recoil (punish window), plus poise damage that may break the guard.
  closeAttack(c, e, 'parried');
  e.ai = { kind: 'parried', frame: 0, total: perfect ? PERFECT_PARRY_STUN_FRAMES : PARRY_STUN_FRAMES, patternId: pt.id };
  const broke = applyPoiseDamage(c, e, e.maxPoise * (perfect ? PERFECT_PARRY_POISE_PCT : PARRY_POISE_PCT));
  if (!broke) emitE(c, e, 'enemy_stagger', 'enemy', chest(e.x, e.z, e.height), perfect ? 0.7 : 0.45, { sourceId: pt.id });
}

// ----------------------------------------------------------------------------- input delivery

function registerInput(d: DuelEngine, input: DuelInput, t: number): void {
  // Priority when several presses arrive in the same frame: parry > dodge > jump > heavy > light.
  let len = INPUT_BUFFER_FRAMES;
  const a = d.state.player.action;
  if (a.kind === 'move') {
    const move = d.moveById.get(a.moveId);
    if (move && move.inputBufferFrames !== undefined) len = resolveInputBuffer(move);
  }
  for (const action of PRESS_ORDER) {
    if (input[action]) d.state.player.buffer = len === INPUT_BUFFER_FRAMES ? { action, framesLeft: INPUT_BUFFER_FRAMES, pressedAt: t } : { action, framesLeft: len, pressedAt: t, total: len };
  }
  // 1 : N lock-on cycle (instant, not buffered; a no-op with one enemy)
  if (input.target) d.state.target = nextTarget(d.state);
}

function hasPress(input: DuelInput): boolean {
  return DUEL_ACTIONS.some((k) => !!input[k]);
}

/** Presses OR'd, stick / held = the later value when present. */
function mergeInputs(a: DuelInput | null | undefined, b: DuelInput): DuelInput {
  if (!a) return { ...b };
  const out: DuelInput = { ...a };
  for (const k of DUEL_ACTIONS) if (b[k]) out[k] = true;
  if (b.target) out.target = true;
  if (b.stick) out.stick = b.stick;
  if (b.held) out.held = { ...(a.held ?? {}), ...b.held };
  return out;
}

/** True when step `t` is a game (sample) tick under the Lab fps / frame-drop conditions. */
export function isSampleTick(lab: DuelLabOptions, t: number): boolean {
  const step = Math.round(60 / (lab.previewFps || 60));
  if (step > 1 && t % step !== 0) return false;
  if (lab.frameDropPct > 0 && isTickDropped(t, lab.frameDropPct, lab.dropSeed)) return false;
  return true;
}

function samplingActive(lab: DuelLabOptions): boolean {
  return lab.previewFps !== 60 || lab.frameDropPct > 0;
}

/** Latency delay line + sampling, then the presses enter the buffer and the stick / held state updates. */
function deliverInputs(c: StepCtx, raw: DuelInput): void {
  const d = c.d;
  const s = d.state;
  const L = d.lab;
  let input: DuelInput | null = raw;
  let pressedAt = c.t;
  if (L.inputLatencyFrames > 0 || (s.inQueue && s.inQueue.length > 0)) {
    const q = (s.inQueue = s.inQueue ?? []);
    if (hasPress(raw) || raw.stick || raw.held || raw.target) q.push({ at: c.t + L.inputLatencyFrames, pressedAt: c.t, input: raw });
    input = null;
    while (q.length && q[0].at <= c.t) {
      const e = q.shift()!;
      if (hasPress(e.input)) pressedAt = Math.min(pressedAt, e.pressedAt);
      input = mergeInputs(input, e.input);
    }
    if (input && hasPress(input) && pressedAt < c.t) {
      const which = DUEL_ACTIONS.filter((k) => input![k]).join('+');
      log(c, 'input', `INPUT +${c.t - pressedAt}f LATE — ${which}`, { detail: `pressed f${pressedAt} · latency ${L.inputLatencyFrames}f` });
    }
  }
  if (samplingActive(L)) {
    if (input) s.pendingSample = mergeInputs(s.pendingSample, input);
    s.sampled = isSampleTick(L, c.t);
    if (!s.sampled) return;
    input = s.pendingSample ?? null;
    s.pendingSample = null;
  } else s.sampled = true;
  if (!input) return;
  registerInput(d, input, c.t);
  const ctrl = (s.ctrl = s.ctrl ?? { stick: { x: 0, y: 0 }, held: { light: false, heavy: false, guard: false } });
  if (input.stick) ctrl.stick = quantizeStick(input.stick);
  if (input.held) ctrl.held = { light: input.held.light ?? ctrl.held.light, heavy: input.held.heavy ?? ctrl.held.heavy, guard: input.held.guard ?? ctrl.held.guard };
}

function tryBuffered(c: StepCtx): void {
  const p = c.d.state.player;
  const b = p.buffer;
  if (!b) return;
  if (p.action.kind === 'blockstun') {
    b.framesLeft--;
    if (b.framesLeft <= 0) p.buffer = null;
    return;
  }
  const target = resolveTransition(c.d, b.action);
  if (target) {
    p.buffer = null;
    startMove(c, target, b.action === 'parry' || p.action.kind !== 'move' ? b.action : 'link', b.action);
    return;
  }
  b.framesLeft--;
  if (b.framesLeft <= 0) p.buffer = null;
}

/** v3: guard start (hold) and move cancel (stick) after the buffered press had its chance. */
function tryHoldActions(c: StepCtx): void {
  const d = c.d;
  const s = d.state;
  const p = s.player;
  const a = p.action;
  const ctrl = s.ctrl;
  if (!ctrl) return;
  if (d.config.player.guard && ctrl.held.guard && !p.buffer) {
    if (a.kind === 'idle') {
      p.action = { kind: 'guard', frame: 0 };
      return;
    }
    if (a.kind === 'move') {
      const move = d.moveById.get(a.moveId);
      const hs = a.hitState ?? 'none';
      if (move && (hasCancel(move, a.frame, hs, 'attack_cancel') || hasCancel(move, a.frame, hs, 'dodge_cancel'))) {
        p.action = { kind: 'guard', frame: 0 };
        return;
      }
    }
  }
  if (a.kind === 'move' && stickDirection(ctrl.stick) !== 'neutral') {
    const move = d.moveById.get(a.moveId);
    if (move && hasCancel(move, a.frame, a.hitState ?? 'none', 'move_cancel')) p.action = { kind: 'idle' };
  }
}

function advancePlayer(c: StepCtx): void {
  const d = c.d;
  const p = d.state.player;
  const a = p.action;
  if (a.kind === 'move') {
    const move = d.moveById.get(a.moveId);
    if (move && a.charge?.active && continueCharge(c, move)) return;
    a.frame++;
    if (!move || a.frame >= move.totalFrames) {
      // Links whose start is the end of the move chain on the boundary when the input is buffered.
      const b = p.buffer;
      const hs = a.hitState ?? 'none';
      const link =
        move && b
          ? move.nextCombos.find(
              (l) =>
                l.input === b.action &&
                getLinkStartFrame(move, l) >= move.totalFrames &&
                conditionAllows(l.condition, hs) &&
                directionMatches(l.direction, d.state.ctrl?.stick),
            )
          : undefined;
      const next = link ? d.moveById.get(link.targetMoveId) : undefined;
      p.action = { kind: 'idle' };
      if (next && b) {
        p.buffer = null;
        startMove(c, next, 'link', b.action);
      }
    } else {
      if (move.hitboxes.length > 0 && getWindowsOfType(move, 'active').some((w) => w.startFrame === a.frame)) {
        emit(c, 'swing', 'player', chest(p.x, p.z, PLAYER_HEIGHT), clamp01(move.baseDamage / 150), { sourceId: move.id });
      }
      maybeStartCharge(c, move);
      playerCuesAtFrame(c, move, a.frame);
    }
  } else if (a.kind === 'hitstun') {
    a.frame++;
    if (a.frame >= a.total) p.action = { kind: 'idle' };
  } else if (a.kind === 'guard') {
    a.frame++;
    if (!d.state.ctrl?.held.guard || !d.config.player.guard) p.action = { kind: 'idle' };
  } else if (a.kind === 'blockstun') {
    a.frame++;
    if (a.frame >= a.total) p.action = d.state.ctrl?.held.guard && d.config.player.guard ? { kind: 'guard', frame: guardStartup(d) } : { kind: 'idle' };
  }
}

function updatePlayerTransform(d: DuelEngine, acted: boolean): void {
  const s = d.state;
  const p = s.player;
  const e = getTargetEnemy(d);
  const a = p.action;
  if (a.kind === 'move') {
    const move = d.moveById.get(a.moveId);
    if (move) {
      const path = a.path;
      const rm = path ? path[Math.max(0, Math.min(path.length - 1, a.frame))] : evaluateRootMotion(move, a.frame);
      const [ox, oz] = rotY(rm.offset[0], rm.offset[2], a.originYaw);
      p.x = a.originX + ox;
      p.z = a.originZ + oz;
      p.yaw = a.originYaw - (rm.yawDeg * Math.PI) / 180;
      if (move.id === DEFAULT_JUMP.id) {
        const u = (a.frame - JUMP_AIR_START) / (JUMP_AIR_END - JUMP_AIR_START);
        p.y = u > 0 && u < 1 ? 4 * JUMP_HEIGHT * u * (1 - u) : 0;
      } else if (p.y) p.y = 0;
    }
  } else {
    if (p.y) p.y = 0;
    if (a.kind === 'idle' || a.kind === 'guard') {
      p.yaw = turnToward(p.yaw, yawTowards(p.x, p.z, e.x, e.z), PLAYER_TURN_RATE);
      // v3 locomotion: stick in lock-on space (forward = toward the enemy, right = character right).
      const st = s.ctrl?.stick;
      if (acted && st && stickDirection(st) !== 'neutral') {
        const lock = yawTowards(p.x, p.z, e.x, e.z);
        const mag = Math.min(1, Math.hypot(st.x, st.y));
        const speed = (PLAYER_WALK_SPEED * (a.kind === 'guard' ? GUARD_WALK_FACTOR : 1) * mag) / DUEL_FPS;
        const n = Math.hypot(st.x, st.y) || 1;
        // local (x = −right … three.js), forward +Z: right = −X locally.
        const [wx, wz] = rotY((-st.x / n) * speed, (st.y / n) * speed, lock);
        p.x += wx;
        p.z += wz;
      }
    }
  }
  // v3 knockback (only while the player acts this tick).
  if (acted && p.knock) {
    const [kx, kz] = stepKnock(p);
    p.x += kx;
    p.z += kz;
    if (a.kind === 'move') {
      a.originX += kx;
      a.originZ += kz;
    }
  }
  // Body separation (the player yields to every living enemy, in index order) and arena bounds.
  let shiftX = 0;
  let shiftZ = 0;
  for (const o of s.enemies) {
    if (!isEnemyAlive(o)) continue;
    const minDist = PLAYER_RADIUS + o.radius + 0.1;
    const px = p.x + shiftX;
    const pz = p.z + shiftZ;
    const dx = px - o.x;
    const dz = pz - o.z;
    const dist = Math.hypot(dx, dz);
    if (dist < minDist) {
      const nx = dist > 1e-6 ? dx / dist : -Math.sin(o.yaw + Math.PI);
      const nz = dist > 1e-6 ? dz / dist : -Math.cos(o.yaw + Math.PI);
      shiftX = o.x + nx * minDist - p.x;
      shiftZ = o.z + nz * minDist - p.z;
    }
  }
  const r = Math.hypot(p.x + shiftX, p.z + shiftZ);
  if (r > ARENA_RADIUS) {
    const k = ARENA_RADIUS / r;
    shiftX = (p.x + shiftX) * k - p.x;
    shiftZ = (p.z + shiftZ) * k - p.z;
  }
  if (shiftX !== 0 || shiftZ !== 0) {
    p.x += shiftX;
    p.z += shiftZ;
    if (a.kind === 'move') {
      a.originX += shiftX;
      a.originZ += shiftZ;
    }
  }
}

// ============================================================================ enemy

function hpPct(e: DuelEnemyState): number {
  return (Math.max(0, e.hp) / e.maxHp) * 100;
}

function choosePattern(c: StepCtx, e: DuelEnemyState): EnemyAttackPattern {
  const d = c.d;
  const avail = getAvailablePatterns(d.patterns, hpPct(e));
  if (avail.length === 0) return d.patternById.get(deriveFallbackPattern(d.config.enemy).id)!;
  const weights = avail.map((p) => (p.phaseThresholdHpPct !== undefined ? 2 : 1) * (p.id === e.lastPatternId && avail.length > 1 ? 0.5 : 1));
  const sum = weights.reduce((a, b) => a + b, 0);
  let r = mulberry32(d.state) * sum;
  for (let i = 0; i < avail.length; i++) {
    r -= weights[i];
    if (r < 0) return avail[i];
  }
  return avail[avail.length - 1];
}

function startAttack(c: StepCtx, e: DuelEnemyState): void {
  const p = choosePattern(c, e);
  e.lastPatternId = p.id;
  e.ai = { kind: 'attack', patternId: p.id, frame: 0, startedAt: c.t, hitPlayer: false, evaded: false, dodgedDuringActive: false, reachedActive: false };
  attackFrameEvents(c, e, p, 0);
}

function attackFrameEvents(c: StepCtx, e: DuelEnemyState, p: EnemyAttackPattern, f: number): void {
  if (f === p.telegraphStart) emitE(c, e, 'telegraph', 'enemy', [e.x, 0.05, e.z], p.unguardable ? 1 : 0.5, { sourceId: p.id, unguardable: p.unguardable });
  if (f === p.activeStart) emitE(c, e, 'swing', 'enemy', chest(e.x, e.z, e.height), clamp01(p.damage / 200), { sourceId: p.id, unguardable: p.unguardable });
}

/** Books the outcome of the current attack of `e` (natural end, parry or poise break). */
function closeAttack(c: StepCtx, e: DuelEnemyState, reason: 'finished' | 'parried' | 'broken'): void {
  const d = c.d;
  const s = d.state;
  const ai = e.ai;
  if (ai.kind !== 'attack') return;
  const st = s.stats;
  if (reason === 'parried') {
    st.attacksFaced++;
    st.attacksParried++;
    return;
  }
  if (!ai.reachedActive) return;
  st.attacksFaced++;
  const p = s.player;
  if (ai.hitPlayer) st.attacksHit++;
  else if (ai.evaded) st.attacksEvaded++;
  else if (ai.dodgedDuringActive) {
    st.attacksEvaded++;
    logE(c, e, 'evade', 'SPACING EVADE', { patternId: ai.patternId, detail: 'Dodged out of reach' });
    emitE(c, e, 'evade', 'player', chest(p.x, p.z, PLAYER_HEIGHT), 0.4, { sourceId: ai.patternId });
  } else st.attacksWhiffed++;
  if (!ai.hitPlayer && ai.shadowHit && !ai.blocked) {
    st.fpsMissedStrikes++;
    logE(c, e, 'fps_miss', `ENEMY STRIKE MISSED @${d.lab.previewFps}fps`, { patternId: ai.patternId, detail: 'A 60 Hz check would have landed it (sweep off / dropped ticks)' });
  }
}

/**
 * v3: on the last active frame of a strike that stopped tracking (`trackUntilFrame`) and never
 * connected, a player standing more than 25° off the committed heading is credited with a
 * sidestep ("WHIFFED BY SIDESTEP", counted as an evade).
 */
function checkSidestep(c: StepCtx, e: DuelEnemyState): void {
  const d = c.d;
  const s = d.state;
  const ai = e.ai;
  if (ai.kind !== 'attack' || s.player.action.kind === 'dead') return;
  const pt = d.patternById.get(ai.patternId);
  if (!pt || pt.trackUntilFrame === undefined || ai.frame !== pt.activeEnd) return;
  if (!ai.reachedActive || ai.hitPlayer || ai.evaded || ai.blocked || !sidestepped(d, e)) return;
  ai.evaded = true;
  s.stats.sidestepWhiffs++;
  const p = s.player;
  logE(c, e, 'sidestep', 'WHIFFED BY SIDESTEP', { patternId: ai.patternId, detail: `${pt.name} stopped tracking at f${pt.trackUntilFrame}` });
  emitE(c, e, 'evade', 'player', chest(p.x, p.z, PLAYER_HEIGHT), 0.5, { sourceId: ai.patternId });
}

/** The player stands more than 25° off the enemy's committed heading. */
function sidestepped(d: DuelEngine, e: DuelEnemyState): boolean {
  const p = d.state.player;
  const off = Math.abs(wrapAngle(yawTowards(e.x, e.z, p.x, p.z) - e.yaw));
  return off > 25 * DEG;
}

function attackGap(c: StepCtx, e: DuelEnemyState, p: EnemyAttackPattern | undefined): number {
  const d = c.d;
  const cadence = Math.round(Math.max(0, d.config.enemy.attackCadenceSec) * DUEL_FPS);
  let gap = Math.min(90, Math.max(12, cadence - (p?.totalFrames ?? 0)));
  if (e.phase === 2) gap = Math.round(gap * 0.5);
  return gap + Math.floor(mulberry32(d.state) * 16);
}

function patternTurnRate(pt: EnemyAttackPattern): number {
  return pt.turnRateDegPerSec !== undefined ? (Math.max(0, finiteOr(pt.turnRateDegPerSec, 0)) * DEG) / DUEL_FPS : ENEMY_TURN_RATE;
}

function isTracking(pt: EnemyAttackPattern, frame: number): boolean {
  return pt.trackUntilFrame !== undefined ? frame <= pt.trackUntilFrame : frame < pt.activeStart;
}

function endCombo(c: StepCtx, e: DuelEnemyState): void {
  const s = c.d.state;
  const cb = e.combo;
  if (!cb) return;
  if (cb.count >= 2) {
    s.stats.trueCombos++;
    logE(c, e, 'combo', `TRUE COMBO ×${cb.count}`, { detail: `${Math.round(cb.damage)} damage without the enemy becoming actionable` });
  }
  cb.count = 0;
  cb.damage = 0;
}

function advanceEnemy(c: StepCtx, e: DuelEnemyState): void {
  const d = c.d;
  const s = d.state;
  const p = s.player;
  if (e.knock) {
    const [kx, kz] = stepKnock(e);
    e.x += kx;
    e.z += kz;
    clampToArena(e);
  }
  if (e.ai.kind === 'reaction' && !advanceReaction(c, e, e.ai)) return;
  const ai = e.ai;
  const targetYaw = yawTowards(e.x, e.z, p.x, p.z);
  if (ai.kind === 'approach') {
    if (p.action.kind === 'dead') return;
    e.yaw = turnToward(e.yaw, targetYaw, ENEMY_TURN_RATE);
    const dist = Math.hypot(e.x - p.x, e.z - p.z);
    const token = usesToken(d);
    const speed = (ENEMY_WALK_SPEED[d.config.enemy.tier] ?? 1.9) / DUEL_FPS;
    if (!token || d.lab.passiveEnemy || s.token === enemyIndex(e)) {
      if (dist > d.engageDistance) {
        const step = Math.min(dist - d.engageDistance, speed);
        e.x += ((p.x - e.x) / dist) * step;
        e.z += ((p.z - e.z) / dist) * step;
      }
    } else {
      // 1 : N without the token: hold the ring (approach to it, back off slowly when closer).
      const ring = d.engageDistance + RING_EXTRA;
      if (dist > ring) {
        const step = Math.min(dist - ring, speed);
        e.x += ((p.x - e.x) / dist) * step;
        e.z += ((p.z - e.z) / dist) * step;
      } else if (dist < ring - 0.25 && dist > 1e-6) {
        const step = Math.min(ring - dist, speed * 0.5);
        e.x -= ((p.x - e.x) / dist) * step;
        e.z -= ((p.z - e.z) / dist) * step;
        clampToArena(e);
      }
    }
    if (d.lab.passiveEnemy) return; // training: spacing only, never attacks
    ai.wait--;
    if (token) {
      if (ai.wait <= 0 && ai.readyAt === undefined) ai.readyAt = c.t;
      if (s.token !== enemyIndex(e)) return;
      // the holder comes in from the ring: strike only once it reached the engage distance
      if (ai.wait <= 0 && Math.hypot(e.x - p.x, e.z - p.z) <= d.engageDistance + 0.02) startAttack(c, e);
      return;
    }
    if (ai.wait <= 0 && Math.hypot(e.x - p.x, e.z - p.z) <= d.engageDistance + 0.35) startAttack(c, e);
    return;
  }
  if (ai.kind === 'attack') {
    const pt = d.patternById.get(ai.patternId);
    ai.frame++;
    if (!pt || ai.frame >= pt.totalFrames) {
      closeAttack(c, e, 'finished');
      e.ai = { kind: 'approach', wait: attackGap(c, e, pt) };
      return;
    }
    if (isTracking(pt, ai.frame)) e.yaw = turnToward(e.yaw, targetYaw, patternTurnRate(pt));
    attackFrameEvents(c, e, pt, ai.frame);
    return;
  }
  if (ai.kind === 'parried' || ai.kind === 'stagger') {
    ai.frame++;
    if (ai.frame >= ai.total) {
      if (ai.kind === 'stagger') e.poise = e.maxPoise;
      e.ai = { kind: 'approach', wait: 18 };
    }
    return;
  }
}

/**
 * One tick of an authored hit / block reaction (frame-rule contract, docs/ARCHITECTURE.md §11.2): the
 * reaction's `frame` is 0 on the contact tick T and during the victim hitstop (the enemy does not
 * advance then), 1..stun on the stun ticks T+Nv+1..T+Nv+stun, stun+1..stun+getup on the get-up
 * ticks; the enemy is FIRST ABLE TO ACT on the tick after the last of them (T+Nv+stun+getup+1):
 * that tick it leaves the reaction and already runs its approach logic. So a player hit landing on
 * the last stun tick still finds the enemy in hitstun (true combo, as `classifyLink` predicts).
 * Returns true when the enemy left the reaction this tick (the caller continues with `approach`).
 */
function advanceReaction(c: StepCtx, e: DuelEnemyState, ai: EnemyReactionState): boolean {
  // the previous tick was the last stun tick: the combo is over (the get-up is invulnerable)
  if (ai.frame === ai.stun && ai.stun > 0) endCombo(c, e);
  if (ai.frame < ai.stun + ai.getup) {
    ai.frame++;
    if (ai.launch) {
      const u = Math.min(1, ai.frame / Math.max(1, ai.stun));
      e.y = u >= 1 ? 0 : ai.launch.y0 * (1 - u) + 4 * ai.launch.h * u * (1 - u);
    }
    return false;
  }
  e.y = 0;
  if (ai.refillPoise) e.poise = e.maxPoise;
  if (ai.stun === 0) endCombo(c, e); // hits during the victim hitstop of a 0f stun still combo
  e.ai = { kind: 'approach', wait: 18 };
  return true;
}

/** Applies poise damage to `e`; returns true on a poise break (enemy staggered). */
function applyPoiseDamage(c: StepCtx, e: DuelEnemyState, amount: number): boolean {
  if (e.maxPoise <= 0 || amount <= 0 || e.ai.kind === 'stagger' || e.ai.kind === 'dead') return false;
  e.poise = Math.max(0, e.poise - amount);
  e.lastPoiseHitFrame = c.t;
  if (e.poise > 0) return false;
  closeAttack(c, e, 'broken');
  e.ai = { kind: 'stagger', frame: 0, total: STAGGER_FRAMES };
  c.d.state.stats.poiseBreaks++;
  logE(c, e, 'poise_break', `POISE BREAK — staggered ${STAGGER_FRAMES}f`);
  emitE(c, e, 'enemy_stagger', 'enemy', chest(e.x, e.z, e.height), 1);
  return true;
}

// ============================================================================ hit reactions (v3)

const REACTION_LABEL: Record<HitReactionType, string> = { none: 'HITSTUN', flinch: 'FLINCH', stagger: 'STAGGER', launch: 'LAUNCH', knockdown: 'KNOCKDOWN' };

/**
 * The authored reaction of a landed player hit (see the ARMOR RULE in the file header). Returns a
 * short suffix for the hit's log line.
 */
function applyEnemyReaction(c: StepCtx, e: DuelEnemyState, r: HitReaction, broke: boolean, hitYaw: number): string {
  const d = c.d;
  const s = d.state;
  const ai = e.ai;
  const st = s.stats;
  if (ai.kind === 'dead') return '';
  const heavy = r.type === 'stagger' || r.type === 'launch' || r.type === 'knockdown';
  const airOrDown = r.type === 'launch' || r.type === 'knockdown';
  if (!broke && ai.kind === 'attack' && !heavy) {
    const pt = d.patternById.get(ai.patternId);
    if (pt && ai.frame >= pt.telegraphStart && ai.frame <= pt.activeEnd && e.poise > 0) {
      st.armorHolds++;
      return ' · ARMORED';
    }
  }
  startKnock(e, hitYaw, r.knockbackMeters, r.knockbackFrames, r.knockbackEasing);
  if ((broke || ai.kind === 'stagger' || ai.kind === 'parried') && !airOrDown) return ' · PUSHED';
  if (ai.kind === 'attack') {
    closeAttack(c, e, 'broken');
    st.interrupts++;
  }
  const stun = r.hitstunFrames;
  const getup = airOrDown ? KNOCKDOWN_GETUP_FRAMES : 0;
  const refill = broke || ai.kind === 'stagger' || (ai.kind === 'reaction' && ai.refillPoise);
  const y0 = e.y ?? 0;
  const prevType = ai.kind === 'reaction' ? ai.type : null;
  if (r.type === 'launch') st.launches++;
  if (r.type === 'knockdown') st.knockdowns++;
  e.ai = {
    kind: 'reaction',
    type: r.type,
    frame: 0,
    stun,
    getup,
    launch: r.type === 'launch' || (prevType === 'launch' && y0 > 0) ? { y0, h: r.type === 'launch' ? Math.max(y0, r.launchHeightMeters) : y0 } : null,
    refillPoise: refill,
    blocked: false,
  };
  emitE(c, e, 'reaction', 'enemy', chest(e.x, e.z, e.height), r.type === 'launch' || r.type === 'knockdown' ? 1 : r.type === 'stagger' ? 0.7 : 0.4, { reaction: r.type });
  return ` · ${REACTION_LABEL[r.type]} ${stun}f`;
}

// ============================================================================ hits

function enemyCapsuleInPlayerSpace(d: DuelEngine, e: DuelEnemyState): Capsule {
  const p = d.state.player;
  const [lx, lz] = unrotY(e.x - p.x, e.z - p.z, p.yaw);
  const y = e.y ?? 0;
  return { a: [lx, e.radius + y, lz], b: [lx, Math.max(e.radius, e.height - e.radius) + y, lz], radius: e.radius };
}

function playerCapsuleInEnemySpace(d: DuelEngine, e: DuelEnemyState): Capsule {
  const p = d.state.player;
  const [lx, lz] = unrotY(p.x - e.x, p.z - e.z, e.yaw);
  return { a: [lx, PLAYER_RADIUS, lz], b: [lx, PLAYER_HEIGHT - PLAYER_RADIUS, lz], radius: PLAYER_RADIUS };
}

function toWorld(originX: number, originZ: number, yaw: number, local: Vec3): Vec3 {
  const [wx, wz] = rotY(local[0], local[2], yaw);
  return [originX + wx, local[1], originZ + wz];
}

interface HurtTest {
  hit: boolean;
  /** Contact point in the attacker's space. */
  point: Vec3;
  mult: number;
  part: string | null;
}

function scaleVolume(v: HurtboxVolume, k: number): HurtboxVolume {
  if (k === 1) return v;
  return { ...v, position: [v.position[0] * k, v.position[1] * k, v.position[2] * k], scale: [v.scale[0] * k, v.scale[1] * k, v.scale[2] * k] };
}

/** Player hitbox vs enemy `e`: legacy capsule, or the authored enemy hurtboxes (weak points). */
function testEnemyHurt(d: DuelEngine, e: DuelEnemyState, hb: HitboxVolume): HurtTest {
  const vols = d.config.enemy.hurtboxes;
  if (!vols || vols.length === 0) {
    const res = intersectHitboxCapsule(hb, enemyCapsuleInPlayerSpace(d, e));
    return { hit: res.hit, point: res.point, mult: 1, part: null };
  }
  const p = d.state.player;
  const [lx, lz] = unrotY(e.x - p.x, e.z - p.z, p.yaw);
  const placed = vols.map((v) => scaleVolume(v, e.scale));
  const r = testHitboxAgainstHurtboxes(hb, placed, { position: [lx, e.y ?? 0, lz], yawDeg: -(e.yaw - p.yaw) / DEG });
  if (!r.best) return { hit: false, point: [0, 0, 0], mult: 1, part: null };
  return { hit: true, point: r.best.result.point, mult: r.best.damageMultiplier, part: r.best.volume.name };
}

/** Strike of enemy `e` vs the player: legacy capsule, or authored player hurtboxes reshaped by the move's hurtbox windows. */
function testPlayerHurt(d: DuelEngine, e: DuelEnemyState, strike: HitboxVolume): HurtTest & { lowProfile: boolean } {
  const s = d.state;
  const p = s.player;
  const pm = getPlayerMove(d);
  const authored = (d.config.playerHurtboxes?.length ?? 0) > 0 || !!(pm && pm.move.hurtboxWindows?.length) || !!p.y;
  if (!authored) {
    const res = intersectHitboxCapsule(strike, playerCapsuleInEnemySpace(d, e));
    return { hit: res.hit, point: res.point, mult: 1, part: null, lowProfile: false };
  }
  const [lx, lz] = unrotY(p.x - e.x, p.z - e.z, e.yaw);
  const base = resolveHurtboxes(d.config.playerHurtboxes);
  const vols = pm ? applyHurtboxWindows(base, pm.move, pm.frame) : base;
  const placement = { position: [lx, p.y ?? 0, lz] as Vec3, yawDeg: -(p.yaw - e.yaw) / DEG };
  const r = testHitboxAgainstHurtboxes(strike, vols, placement);
  if (!r.best) {
    // Would the unreshaped body have been hit? → low profile / jump evade.
    const lowProfile = vols !== base || !!p.y ? !!testHitboxAgainstHurtboxes(strike, base, { ...placement, position: [lx, 0, lz] }).best : false;
    return { hit: false, point: [0, 0, 0], mult: 1, part: null, lowProfile };
  }
  return { hit: true, point: r.best.result.point, mult: r.best.damageMultiplier, part: r.best.volume.name, lowProfile: false };
}

/** Hit detection runs this tick (sweep, or a sample tick). */
function hitCheckTick(d: DuelEngine): boolean {
  return d.lab.sweepHits || !samplingActive(d.lab) || d.state.sampled !== false;
}

/** Landing key of a (hitbox, enemy) pair: the hitbox id with one enemy (legacy), `id#index` with several. */
function landKey(d: DuelEngine, hbId: string, e: DuelEnemyState): string {
  return isMulti(d) ? `${hbId}#${enemyIndex(e)}` : hbId;
}

function playerHits(c: StepCtx): void {
  const d = c.d;
  if (isMulti(d)) {
    playerHitsMulti(c);
    return;
  }
  const s = d.state;
  const a = s.player.action;
  const e = s.enemy;
  if (a.kind !== 'move' || e.ai.kind === 'dead') return;
  const move = d.moveById.get(a.moveId);
  if (!move) return;
  if (a.shadow?.length) reportFpsMisses(c, move, a);
  const active = getActiveHitboxesAtFrame(move, a.frame).filter((hb) => !a.landed.includes(hb.id));
  if (active.length === 0) return;
  if (isEnemyInvulnerable(d, e)) return;
  const live = hitCheckTick(d);
  for (const hb of active) {
    const res = testEnemyHurt(d, e, hb);
    if (!res.hit) continue;
    if (!live) {
      // skipped game tick: remember that a 60 Hz check would have landed this hitbox
      if (!(a.shadow ??= []).includes(hb.id)) a.shadow.push(hb.id);
      continue;
    }
    a.landed.push(hb.id);
    landPlayerHit(c, e, move, hb, a.frame, toWorld(s.player.x, s.player.z, s.player.yaw, res.point), res.mult, res.part);
    if (e.hp <= 0) return;
  }
}

/**
 * 1 : N player hits: every active hitbox against every living, hittable enemy (each pair lands
 * once). Victims get their own damage / reaction / victim hitstop as they land; the attacker's
 * hitstop is applied ONCE after the loop (max over this tick's contacts, never summed), and the
 * on_hit / on_block cues of each hitbox fire once (on_block only when all its contacts were blocked).
 */
function playerHitsMulti(c: StepCtx): void {
  const d = c.d;
  const s = d.state;
  const a = s.player.action;
  if (a.kind !== 'move') return;
  const move = d.moveById.get(a.moveId);
  if (!move) return;
  if (a.shadow?.length) reportFpsMisses(c, move, a);
  const active = getActiveHitboxesAtFrame(move, a.frame);
  if (active.length === 0) return;
  const live = hitCheckTick(d);
  c.multiHit = { atk: null, cues: [] };
  for (const hb of active) {
    for (const e of s.enemies) {
      if (!isEnemyAlive(e) || e.hp <= 0 || isEnemyInvulnerable(d, e)) continue;
      const key = landKey(d, hb.id, e);
      if (a.landed.includes(key)) continue;
      const res = testEnemyHurt(d, e, hb);
      if (!res.hit) continue;
      if (!live) {
        if (!(a.shadow ??= []).includes(key)) a.shadow.push(key);
        continue;
      }
      a.landed.push(key);
      landPlayerHit(c, e, move, hb, a.frame, toWorld(s.player.x, s.player.z, s.player.yaw, res.point), res.mult, res.part);
    }
  }
  const mh = c.multiHit;
  c.multiHit = null;
  if (mh.atk) setStop(s.player, mh.atk.frames, mh.atk.mode, mh.atk.scale);
  const done = new Set<string>();
  for (const q of mh.cues) {
    if (done.has(q.hbId)) continue;
    done.add(q.hbId);
    const blocked = mh.cues.every((x) => x.hbId !== q.hbId || x.blocked);
    contactCues(c, move, q.hbId, blocked, q.frame);
  }
}

function reportFpsMisses(c: StepCtx, move: MoveData, a: PlayerMoveAction): void {
  for (const id of a.shadow ?? []) {
    if (a.landed.includes(id) || a.missReported?.includes(id)) continue;
    const hbId = id.includes('#') && isMulti(c.d) ? id.slice(0, id.lastIndexOf('#')) : id;
    const hb = move.hitboxes.find((h) => h.id === hbId);
    if (!hb || a.frame <= hb.endFrame) continue;
    (a.missReported ??= []).push(id);
    c.d.state.stats.fpsMissedHits++;
    const who = hbId !== id ? `E${Number(id.slice(id.lastIndexOf('#') + 1)) + 1} · ` : '';
    log(c, 'fps_miss', `${who}MISSED @${c.d.lab.previewFps}fps — ${hb.name}`, {
      playerFrame: a.frame,
      detail: `${move.name} ${hb.name} f${hb.startFrame}–${hb.endFrame}: a 60 Hz check would have hit (sweep ${c.d.lab.sweepHits ? 'on' : 'off'}, drops ${c.d.lab.frameDropPct}%)`,
    });
  }
}

/** Training guard: the idle enemy `e` blocks player hits from the front. */
function enemyBlocks(d: DuelEngine, e: DuelEnemyState): boolean {
  if (!d.lab.enemyGuards) return false;
  const p = d.state.player;
  const ai = e.ai;
  if (!(ai.kind === 'approach' || (ai.kind === 'reaction' && ai.blocked))) return false;
  const off = Math.abs(wrapAngle(yawTowards(e.x, e.z, p.x, p.z) - e.yaw));
  return off < Math.PI / 2;
}

/** Knockback direction of a player hit: the player's facing (1 : 1, legacy), radial from the player with several enemies. */
function hitYawFor(d: DuelEngine, e: DuelEnemyState): number {
  const p = d.state.player;
  return isMulti(d) ? yawTowards(p.x, p.z, e.x, e.z) : p.yaw;
}

/** Contact cues now (1 : 1) or collected for the end of the tick (1 : N). */
function playerContactCues(c: StepCtx, move: MoveData, hbId: string, blocked: boolean, frame: number): void {
  if (c.multiHit) c.multiHit.cues.push({ hbId, frame, blocked });
  else contactCues(c, move, hbId, blocked, frame);
}

function landPlayerHit(c: StepCtx, e: DuelEnemyState, move: MoveData, hb: HitboxVolume, playerFrame: number, point: Vec3, hurtMult = 1, part: string | null = null): void {
  const d = c.d;
  const s = d.state;
  const st = s.stats;
  const a = s.player.action as PlayerMoveAction;
  const reaction = resolveHitReaction(move);
  const hs = resolveHitstop(move, d.config.feel);
  if (enemyBlocks(d, e)) {
    landBlockedPlayerHit(c, e, move, hb, playerFrame, point, reaction, hs);
    return;
  }
  let dmg = computeHitDamage(move, hb, { enemy: d.config.enemy, player: d.config.player });
  let poise = computeHitPoise(move, hb);
  const cs = chargeScales(move, a);
  if (cs.dmg !== 1) dmg *= cs.dmg;
  if (cs.poise !== 1) poise *= cs.poise;
  if (hurtMult !== 1) {
    dmg *= hurtMult;
    st.weakPointHits++;
  }
  const atk = getEnemyAttack(d, e);
  let kind: DuelLogKind = 'hit';
  if (atk && atk.frame < atk.pattern.activeStart) kind = 'counter_hit';
  else if ((atk && atk.frame > atk.pattern.activeEnd) || e.ai.kind === 'parried' || e.ai.kind === 'stagger') kind = 'punish';
  if (kind === 'counter_hit') poise *= COUNTER_POISE_MULT;
  // true combo: the previous hit's hitstop / stun is still running (frame 0..stun, see advanceReaction)
  const cb = (e.combo = e.combo ?? { count: 0, damage: 0 });
  const inStun = e.ai.kind === 'reaction' && e.ai.frame <= e.ai.stun && !e.ai.blocked;
  if (inStun) {
    cb.count++;
    cb.damage += dmg;
  } else {
    if (cb.count >= 2) endCombo(c, e);
    cb.count = 1;
    cb.damage = dmg;
  }
  if (cb.count > st.maxCombo) st.maxCombo = cb.count;
  e.hp = Math.max(d.lab.infiniteHp ? 1 : 0, e.hp - dmg);
  e.lastDamageFrame = c.t;
  e.damageTaken = (e.damageTaken ?? 0) + dmg;
  st.damageDealt += dmg;
  st.hitsLanded++;
  st.enemyHurtFrames[playerFrame] = (st.enemyHurtFrames[playerFrame] ?? 0) + 1;
  if (kind === 'counter_hit') st.counterHits++;
  if (kind === 'punish') st.punishes++;
  a.hitState = mergeHitState(a.hitState ?? 'none', 'hit');
  const label = kind === 'counter_hit' ? 'COUNTER HIT' : kind === 'punish' ? 'PUNISH' : 'HIT';
  const detail = `${move.name} f${playerFrame} · ${hb.name}${hurtMult !== 1 ? ` · ${part ?? 'hurtbox'} ×${hurtMult}` : ''}${cs.dmg !== 1 ? ` · charge ×${cs.dmg.toFixed(2)}` : ''}`;
  logE(c, e, kind, `${label} −${Math.round(dmg)}`, { playerFrame, detail, patternId: atk?.pattern.id });
  const entry = s.log[s.log.length - 1];
  emitE(c, e, 'hit', 'player', point, dmg / Math.max(1, e.maxHp * 0.08), { sourceId: move.id, damage: dmg });
  applyContactHitstop(c, 'player', e, hs.attackerFrames, hs.victimFrames, hs.mode, hs.slowScale);
  playerContactCues(c, move, hb.id, false, playerFrame);
  if (e.hp > 0) {
    const broke = applyPoiseDamage(c, e, poise);
    let suffix = '';
    if (reaction) suffix = applyEnemyReaction(c, e, reaction, broke, hitYawFor(d, e));
    if (cb.count >= 2) suffix += ` · COMBO ×${cb.count}`;
    if (hurtMult > 1) suffix += ' · WEAK POINT';
    if (suffix && entry) entry.text += suffix;
  }
}

function landBlockedPlayerHit(
  c: StepCtx,
  e: DuelEnemyState,
  move: MoveData,
  hb: HitboxVolume,
  playerFrame: number,
  point: Vec3,
  reaction: HitReaction | null,
  hs: ReturnType<typeof resolveHitstop>,
): void {
  const s = c.d.state;
  const a = s.player.action as PlayerMoveAction;
  s.stats.enemyBlocks++;
  a.hitState = mergeHitState(a.hitState ?? 'none', 'blocked');
  const guardDmg = computeHitPoise(move, hb);
  logE(c, e, 'blocked', `ENEMY BLOCKED — guard −${Math.round(guardDmg)}`, { playerFrame, detail: `${move.name} f${playerFrame} · ${hb.name} (training guard)` });
  emitE(c, e, 'blocked', 'enemy', point, 0.5, { sourceId: move.id });
  applyContactHitstop(c, 'player', e, hs.attackerFrames, hs.victimFrames, hs.mode, hs.slowScale);
  playerContactCues(c, move, hb.id, true, playerFrame);
  const broke = applyPoiseDamage(c, e, guardDmg);
  if (broke) return;
  const stun = reaction ? reaction.blockstunFrames : 0;
  if (reaction) startKnock(e, hitYawFor(c.d, e), reaction.knockbackMeters, reaction.knockbackFrames, reaction.knockbackEasing);
  e.ai = { kind: 'reaction', type: 'none', frame: 0, stun, getup: 0, launch: null, refillPoise: false, blocked: true };
}

function enemyHits(c: StepCtx, e: DuelEnemyState): void {
  enemyStrike(c, e);
  checkSidestep(c, e);
}

function enemyStrike(c: StepCtx, e: DuelEnemyState): void {
  const d = c.d;
  const s = d.state;
  const ai = e.ai;
  if (ai.kind !== 'attack' || s.player.action.kind === 'dead') return;
  const pt = d.patternById.get(ai.patternId);
  if (!pt || ai.frame < pt.activeStart || ai.frame > pt.activeEnd || ai.hitPlayer) return;
  ai.reachedActive = true;
  const pm = getPlayerMove(d);
  if (pm && pm.move.motionType === 'dodge') ai.dodgedDuringActive = true;
  const strike = d.patternMoves.get(pt.id)?.hitboxes[0] ?? getEnemyStrikeHitbox(pt, e.scale);
  const res = testPlayerHurt(d, e, strike);
  const p = s.player;
  if (!res.hit) {
    if (res.lowProfile && !ai.lowProfile && !ai.evaded) {
      ai.lowProfile = true;
      ai.evaded = true;
      s.stats.lowProfileEvades++;
      logE(c, e, 'evade', p.y ? 'JUMPED OVER' : 'LOW PROFILE — UNDER THE STRIKE', { patternId: pt.id, playerFrame: pm?.frame, detail: `${pm?.move.name ?? 'Jump'} f${pm?.frame ?? 0} vs ${pt.name}` });
      emitE(c, e, 'evade', 'player', chest(p.x, p.z, PLAYER_HEIGHT), 0.5, { sourceId: pt.id });
    }
    return;
  }
  if (!hitCheckTick(d)) {
    ai.shadowHit = true;
    return;
  }
  if (isPlayerInvulnerable(d)) {
    if (!ai.evaded) {
      ai.evaded = true;
      logE(c, e, 'evade', 'I-FRAME EVADE', { patternId: pt.id, playerFrame: pm?.frame, detail: `${pm?.move.name ?? ''} f${pm?.frame ?? 0} vs ${pt.name}` });
      emitE(c, e, 'evade', 'player', chest(p.x, p.z, PLAYER_HEIGHT), 0.6, { sourceId: pt.id });
    }
    return;
  }
  const point = toWorld(e.x, e.z, e.yaw, res.point);
  if (tryBlock(c, e, pt, point)) return;
  hurtPlayer(c, e, pt, point, res.mult);
}

/** Guard (v3): blocks a guardable strike of `e` from the front while the guard is raised (or in blockstun). */
function tryBlock(c: StepCtx, e: DuelEnemyState, pt: EnemyAttackPattern, point: Vec3): boolean {
  const d = c.d;
  const g = d.config.player.guard;
  const s = d.state;
  const p = s.player;
  const a = p.action;
  if (!g) return false;
  const raised = (a.kind === 'guard' && a.frame >= guardStartup(d)) || a.kind === 'blockstun';
  if (!raised || pt.unguardable) return false;
  const off = Math.abs(wrapAngle(yawTowards(p.x, p.z, e.x, e.z) - p.yaw));
  if (off > (100 * Math.PI) / 180) return false;
  const ai = e.ai;
  if (ai.kind === 'attack') {
    ai.hitPlayer = true;
    ai.blocked = true;
  }
  const st = s.stats;
  const stab = clampN(finiteOr(g.stabilityPct, 0), 0, 100) / 100;
  const chipPct = clampN(finiteOr(g.chipDamagePct, 0), 0, 100) / 100;
  const staDmg = Math.max(0, finiteOr(pt.guardStaminaDamage ?? pt.poiseDamage, 0)) * (1 - stab);
  const chip = Math.max(0, pt.damage) * chipPct;
  p.stamina = Math.max(0, p.stamina - staDmg);
  p.lastSpendFrame = c.t;
  p.hp = Math.max(d.lab.infiniteHp ? 1 : 0, p.hp - chip);
  if (chip > 0) p.lastDamageFrame = c.t;
  st.damageTaken += chip;
  st.chipDamage += chip;
  st.blocks++;
  if (pt.hitstopFrames !== undefined) {
    const n = Math.round(clampN(finiteOr(pt.hitstopFrames, 0), 0, 60));
    applyContactHitstop(c, 'enemy', e, n, n, 'freeze', 0);
  }
  if (pt.knockbackMeters !== undefined) startKnock(p, e.yaw, clampN(finiteOr(pt.knockbackMeters, 0), 0, 10) * 0.5, PLAYER_KNOCKBACK_FRAMES, 'ease_out');
  const detail = `${pt.name} · stability ${Math.round(stab * 100)}% · chip ${Math.round(chipPct * 100)}%`;
  if (p.stamina <= 0) {
    st.guardBreaks++;
    p.action = { kind: 'hitstun', frame: 0, total: GUARD_BREAK_FRAMES, guardBreak: true };
    p.buffer = null;
    logE(c, e, 'guard_break', `GUARD BREAK — staggered ${GUARD_BREAK_FRAMES}f (−${Math.round(chip)})`, { patternId: pt.id, detail });
    emitE(c, e, 'guard_break', 'enemy', point, 1, { sourceId: pt.id, damage: chip });
    return true;
  }
  const total = Math.round(clampN(finiteOr(pt.playerBlockstunFrames ?? LEGACY_PLAYER_BLOCKSTUN_FRAMES, LEGACY_PLAYER_BLOCKSTUN_FRAMES), 0, 180));
  p.action = { kind: 'blockstun', frame: 0, total };
  logE(c, e, 'blocked', `BLOCKED −${Math.round(chip)} · STA −${Math.round(staDmg)}`, { patternId: pt.id, detail: `${detail} · blockstun ${total}f` });
  emitE(c, e, 'blocked', 'enemy', point, clamp01(staDmg / Math.max(1, p.maxStamina * 0.3)), { sourceId: pt.id, damage: chip });
  return true;
}

function hurtPlayer(c: StepCtx, e: DuelEnemyState, pt: EnemyAttackPattern, point: Vec3, hurtMult = 1): void {
  const d = c.d;
  const s = d.state;
  const p = s.player;
  const ai = e.ai;
  if (ai.kind === 'attack') ai.hitPlayer = true;
  const st = s.stats;
  const phase = getPlayerPhase(d);
  const pm = getPlayerMove(d);
  const dmg = hurtMult !== 1 ? Math.max(0, pt.damage) * hurtMult : Math.max(0, pt.damage);
  const armored = !!pm && hasWindowAtFrame(pm.move, 'hyper_armor', pm.frame);
  p.hp = Math.max(d.lab.infiniteHp ? 1 : 0, p.hp - dmg);
  p.lastDamageFrame = c.t;
  st.damageTaken += dmg;
  st.hitsTakenByPhase[phase]++;
  if (pm) st.playerHurtFrames[pm.frame] = (st.playerHurtFrames[pm.frame] ?? 0) + 1;
  const n = Math.round(dmg);
  let text: string;
  if (!pm) {
    if (p.action.kind === 'guard') text = pt.unguardable ? `UNGUARDABLE — GUARD PIERCED (−${n})` : `HIT IN GUARD STARTUP f${p.action.frame} (−${n})`;
    else text = p.action.kind === 'hitstun' ? `HIT WHILE STUNNED (−${n})` : `HIT TAKEN (−${n})`;
  } else if (pm.move.id === d.moves.parry.id) text = `HIT DURING PARRY f${pm.frame} (−${n})`;
  else if (pm.move.motionType === 'dodge') text = `HIT DURING DODGE f${pm.frame} — NO I-FRAMES (−${n})`;
  else if (phase === 'startup') text = `HIT IN STARTUP f${pm.frame} — UNSAFE! (−${n})`;
  else if (phase === 'active') text = `TRADE — HIT IN ACTIVE f${pm.frame} (−${n})`;
  else if (phase === 'recovery') text = `HIT IN RECOVERY f${pm.frame} — PUNISHED (−${n})`;
  else text = `HIT TAKEN f${pm.frame} (−${n})`;
  if (armored) text += ' · HYPER ARMOR';
  logE(c, e, 'player_hurt', text, {
    patternId: pt.id,
    playerFrame: pm?.frame,
    playerPhase: phase,
    detail: `${pt.name}${pm ? ` vs ${pm.move.name}` : ''}${pt.unguardable ? ' · unguardable' : ''}`,
  });
  emitE(c, e, 'player_hurt', 'enemy', point, dmg / Math.max(1, p.maxHp * 0.25), { sourceId: pt.id, damage: dmg, unguardable: pt.unguardable });
  // v3 pattern fields: hitstop for both fighters, push-back.
  if (pt.hitstopFrames !== undefined) {
    const hsN = Math.round(clampN(finiteOr(pt.hitstopFrames, 0), 0, 60));
    applyContactHitstop(c, 'enemy', e, hsN, hsN, 'freeze', 0);
  }
  if (pt.knockbackMeters !== undefined && !armored) startKnock(p, e.yaw, clampN(finiteOr(pt.knockbackMeters, 0), 0, 10), PLAYER_KNOCKBACK_FRAMES, 'ease_out');
  if (p.hp <= 0) return;
  if (!armored) {
    const total = pt.playerHitstunFrames !== undefined ? Math.round(clampN(finiteOr(pt.playerHitstunFrames, HITSTUN_FRAMES), 0, 180)) : HITSTUN_FRAMES;
    p.action = total > 0 ? { kind: 'hitstun', frame: 0, total } : { kind: 'idle' };
    p.buffer = null;
  }
}

// ============================================================================ step

function regen(d: DuelEngine, t: number): void {
  const s = d.state;
  const p = s.player;
  const delay = Math.round(Math.max(0, d.config.player.staminaRegenDelaySec) * DUEL_FPS);
  if (t - p.lastSpendFrame >= delay && p.action.kind !== 'dead')
    p.stamina = Math.min(p.maxStamina, p.stamina + Math.max(0, d.config.player.staminaRegenPerSec) / DUEL_FPS);
  for (const e of s.enemies) {
    if (e.ai.kind !== 'stagger' && e.ai.kind !== 'dead' && t - e.lastPoiseHitFrame >= POISE_REGEN_DELAY_FRAMES)
      e.poise = Math.min(e.maxPoise, e.poise + Math.max(0, d.config.enemy.poiseRegenPerSec) / DUEL_FPS);
  }
}

/** Training (infiniteHp): refill HP / poise of every enemy and the player after a quiet period. */
function trainingRefill(c: StepCtx): void {
  const d = c.d;
  if (!d.lab.infiniteHp) return;
  const s = d.state;
  const p = s.player;
  for (const e of s.enemies) {
    if (e.hp < e.maxHp && c.t - (e.lastDamageFrame ?? -1e9) >= TRAINING_REFILL_FRAMES && e.ai.kind !== 'reaction' && e.ai.kind !== 'stagger' && e.ai.kind !== 'dead') {
      e.hp = e.maxHp;
      e.poise = e.maxPoise;
      logE(c, e, 'training', 'TRAINING — enemy HP refilled');
    }
  }
  if (p.hp < p.maxHp && c.t - (p.lastDamageFrame ?? -1e9) >= TRAINING_REFILL_FRAMES) {
    p.hp = p.maxHp;
    log(c, 'training', 'TRAINING — player HP refilled');
  }
}

function checkPhase(c: StepCtx): void {
  for (const e of c.d.state.enemies) {
    if (e.ai.kind === 'dead') continue;
    const ph = getEnemyPhase(c.d.patterns, hpPct(e));
    if (ph !== e.phase) {
      e.phase = ph;
      if (ph === 2) {
        logE(c, e, 'phase', `PHASE 2 — HP ≤ ${Math.round(Math.max(...c.d.patterns.map((p) => p.phaseThresholdHpPct ?? 0)))}%`, {
          detail: 'Phase-2 patterns unlocked',
        });
        emitE(c, e, 'phase_change', 'enemy', chest(e.x, e.z, e.height), 1);
      }
    }
  }
}

function checkEnd(c: StepCtx): void {
  const s = c.d.state;
  const secs = (c.t + 1) / DUEL_FPS;
  let last: DuelEnemyState | null = null;
  const downed: DuelEnemyState[] = [];
  for (const e of s.enemies) {
    if (e.hp <= 0 && e.ai.kind !== 'dead') {
      closeAttack(c, e, 'broken');
      if (e.combo && e.combo.count >= 2) endCombo(c, e);
      e.ai = { kind: 'dead' };
      e.y = 0;
      e.stop = null;
      e.knock = null;
      if (s.token === enemyIndex(e)) s.token = null;
      downed.push(e);
      last = e;
    }
  }
  if (last) {
    const alive = s.enemies.filter(isEnemyAlive).length;
    if (alive === 0) {
      s.status = 'ended';
      s.result = 'ko';
      const n = s.enemies.length;
      log(c, 'ko', n > 1 ? `K.O. — all ${n} ${c.d.config.enemy.name} defeated in ${secs.toFixed(1)} s` : `K.O. — ${c.d.config.enemy.name} defeated in ${secs.toFixed(1)} s`);
      emit(c, 'ko', 'player', chest(last.x, last.z, last.height), 1);
      return;
    }
    for (const e of downed) {
      logE(c, e, 'ko', `DOWN — ${alive} left`, { detail: `${c.d.config.enemy.name} defeated at ${secs.toFixed(1)} s` });
      emitE(c, e, 'ko', 'player', chest(e.x, e.z, e.height), 0.6);
    }
    if (!isEnemyAlive(s.enemies[s.target])) s.target = pickDefaultTarget(s);
  }
  if (s.player.hp <= 0 && s.player.action.kind !== 'dead') {
    s.player.action = { kind: 'dead' };
    s.player.buffer = null;
    s.status = 'ended';
    s.result = 'death';
    log(c, 'death', `YOU DIED — ${secs.toFixed(1)} s`);
    emit(c, 'death', 'enemy', chest(s.player.x, s.player.z, PLAYER_HEIGHT), 1);
    return;
  }
  if (c.t + 1 >= MAX_FIGHT_FRAMES) {
    s.status = 'ended';
    s.result = 'timeout';
    log(c, 'info', `TIME OUT — ${secs.toFixed(1)} s`);
  }
}

/** Simulates exactly one frame. Returns the events of this frame (empty once the fight has ended). */
export function stepDuel(d: DuelEngine, input: DuelInput = {}): DuelEvent[] {
  const s = d.state;
  if (s.status === 'ended') return [];
  const c: StepCtx = { d, t: s.frame, events: [] };
  deliverInputs(c, input);
  if (s.freeze > 0) {
    s.freeze--;
    s.frame++;
    return c.events;
  }
  // Clocks: every enemy (index order), then the player (1 : 1 = the legacy order).
  // A victim in an authored reaction is held for its whole hitstop, also in `slow` mode: the
  // stun starts after the victim hitstop (frame-rule contract, same as feelTimeline / classifyLink).
  const enemyActs = s.enemies.map((e) => {
    const held = !!e.stop && e.ai.kind === 'reaction';
    return tickStop(e) && !held;
  });
  const playerActs = tickStop(s.player);
  updateToken(d);
  for (let i = 0; i < s.enemies.length; i++) if (enemyActs[i]) advanceEnemy(c, s.enemies[i]);
  separateEnemies(d);
  if (playerActs) {
    advancePlayer(c);
    tryBuffered(c);
    tryHoldActions(c);
  }
  updatePlayerTransform(d, playerActs);
  if (playerActs) playerHits(c);
  for (const e of s.enemies) enemyHits(c, e);
  regen(d, c.t);
  trainingRefill(c);
  checkPhase(c);
  checkEnd(c);
  s.frame++;
  return c.events;
}

/** Steps `frames` times with the same per-frame input producer (tests, headless runs). */
export function runDuel(d: DuelEngine, frames: number, input: (d: DuelEngine) => DuelInput = () => ({})): DuelEvent[] {
  const out: DuelEvent[] = [];
  for (let i = 0; i < frames && d.state.status === 'running'; i++) out.push(...stepDuel(d, input(d)));
  return out;
}

// ============================================================================ telemetry

export interface HistogramBin {
  frame: number;
  count: number;
}

export interface DuelTelemetry {
  result: DuelResult | 'reset' | null;
  final: boolean;
  frames: number;
  seconds: number;
  parry: { attempts: number; success: number; perfect: number; early: number; late: number; unguardable: number; successRate: number; perfectRate: number };
  attacks: { faced: number; parried: number; evaded: number; hit: number; whiffed: number; evadeRate: number };
  hitsTakenByPhase: Record<PlayerPhase, number>;
  damageDealt: number;
  damageTaken: number;
  hitsLanded: number;
  counterHits: number;
  punishes: number;
  poiseBreaks: number;
  playerHpPct: number;
  enemyHpPct: number;
  /** Histogram of the player's move frame when the player was hit. */
  playerHurtFrames: HistogramBin[];
  /** Histogram of the player's move frame when the player's hit connected. */
  enemyHurtFrames: HistogramBin[];
  /** v3 */
  guard: { blocks: number; guardBreaks: number; chipDamage: number; enemyBlocks: number };
  combo: { max: number; trueCombos: number };
  reactions: { interrupts: number; armorHolds: number; launches: number; knockdowns: number };
  evades: { sidestep: number; lowProfile: number };
  weakPointHits: number;
  charges: number;
  fps: { missedHits: number; missedStrikes: number };
  /** 1 : N: enemy count, how many are still standing, per-enemy HP % and damage taken. */
  enemies: { count: number; alive: number; list: { index: number; hpPct: number; damageTaken: number; dead: boolean }[] };
}

const ratio = (a: number, b: number) => (b > 0 ? a / b : 0);

function toBins(h: Record<number, number>): HistogramBin[] {
  return Object.entries(h)
    .map(([f, n]) => ({ frame: Number(f), count: n }))
    .sort((a, b) => a.frame - b.frame);
}

/** Telemetry of the fight so far (final once the fight ended, or `reset` when the caller says so). */
export function getDuelTelemetry(d: DuelEngine, reset = false): DuelTelemetry {
  const s = d.state;
  const st = s.stats;
  return {
    result: s.result ?? (reset ? 'reset' : null),
    final: s.status === 'ended' || reset,
    frames: s.frame,
    seconds: s.frame / DUEL_FPS,
    parry: {
      attempts: st.parryAttempts,
      success: st.parrySuccess,
      perfect: st.parryPerfect,
      early: st.parryEarly,
      late: st.parryLate,
      unguardable: st.parryUnguardable,
      successRate: ratio(st.parrySuccess, st.parryAttempts),
      perfectRate: ratio(st.parryPerfect, st.parryAttempts),
    },
    attacks: {
      faced: st.attacksFaced,
      parried: st.attacksParried,
      evaded: st.attacksEvaded,
      hit: st.attacksHit,
      whiffed: st.attacksWhiffed,
      evadeRate: ratio(st.attacksEvaded, st.attacksFaced),
    },
    hitsTakenByPhase: { ...st.hitsTakenByPhase },
    damageDealt: st.damageDealt,
    damageTaken: st.damageTaken,
    hitsLanded: st.hitsLanded,
    counterHits: st.counterHits,
    punishes: st.punishes,
    poiseBreaks: st.poiseBreaks,
    playerHpPct: (s.player.hp / s.player.maxHp) * 100,
    // 1 : N: pooled HP of the whole group
    enemyHpPct: s.enemies.length > 1 ? (s.enemies.reduce((a, e) => a + Math.max(0, e.hp), 0) / s.enemies.reduce((a, e) => a + e.maxHp, 0)) * 100 : hpPct(s.enemy),
    playerHurtFrames: toBins(st.playerHurtFrames),
    enemyHurtFrames: toBins(st.enemyHurtFrames),
    guard: { blocks: st.blocks, guardBreaks: st.guardBreaks, chipDamage: st.chipDamage, enemyBlocks: st.enemyBlocks },
    combo: { max: st.maxCombo, trueCombos: st.trueCombos },
    reactions: { interrupts: st.interrupts, armorHolds: st.armorHolds, launches: st.launches, knockdowns: st.knockdowns },
    evades: { sidestep: st.sidestepWhiffs, lowProfile: st.lowProfileEvades },
    weakPointHits: st.weakPointHits,
    charges: st.charges,
    fps: { missedHits: st.fpsMissedHits, missedStrikes: st.fpsMissedStrikes },
    enemies: {
      count: s.enemies.length,
      alive: s.enemies.filter(isEnemyAlive).length,
      list: s.enemies.map((e, i) => ({ index: i, hpPct: hpPct(e), damageTaken: e.damageTaken ?? 0, dead: !isEnemyAlive(e) })),
    },
  };
}
