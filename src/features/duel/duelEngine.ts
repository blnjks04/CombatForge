/**
 * Duel Arena engine: a deterministic fixed-step (60 Hz) state machine. 1 step = 1 frame = 1/60 s,
 * exactly the frame unit of the app's MoveData / EnemyAttackPattern data. No React / three.js here
 * (collision math comes from viewport3d/collision.ts, root motion from feel).
 *
 * Usage: `const duel = createDuel(config)`, then `stepDuel(duel, input)` once per frame. `stepDuel`
 * mutates `duel.state` and returns the step's combat events. Same config + seed + inputs ⇒ same
 * state, log and telemetry.
 *
 * ── Player ─────────────────────────────────────────────────────────────────────────────────────
 * - Move set (`resolveMoveSet`): light entry = first attack of the weapon's first combo route
 *   (else first root attack); heavy entry = target of the light entry's `heavy` link (else another
 *   root attack); dodge = the light entry's `dodge` link target / first `dodge` move, else
 *   DEFAULT_ROLL; parry = the weapon's parry move (name contains "parry" or has a `parry` link and
 *   no hitboxes), else DEFAULT_PARRY.
 * - Chaining: while a move plays, an input follows the move's ComboLink with that input once the
 *   frame reaches `getLinkStartFrame` (cancelFrame → attack/dodge-cancel window start → end of
 *   move) and until that cancel window closes. Inside an AttackCancel window an attack input with
 *   no link restarts the entry move; inside a DodgeCancel window a dodge starts the dodge move;
 *   parry is possible from idle or any cancel window. After a successful parry, light/heavy follow
 *   the parry move's `parry` link (e.g. Riposte).
 * - Input buffer: one slot, INPUT_BUFFER_FRAMES (10) frames. A press is retried on its own frame and
 *   the next 9; a newer press replaces it. Hitstop does not age the buffer.
 * - Hyper armor windows: hits deal damage but do not flinch. I-frame windows: enemy strikes that
 *   overlap the player are evaded ("I-FRAME EVADE"). Stamina: move.staminaCost; an action needs
 *   stamina > 0 (it may go to 0); regen = player.staminaRegenPerSec after staminaRegenDelaySec.
 * - Root motion: position = move origin + evaluateRootMotion(move, frame) rotated by the origin yaw.
 * - Hits: every active hitbox (attachBone is treated as root space) is tested against the enemy's
 *   vertical hurt capsule with collision.ts; each hitbox lands once per move. Damage =
 *   computeHitDamage (base × mult × ATK%/100 × 100/(100+DEF)), poise = computeHitPoise
 *   (× COUNTER_POISE_MULT on a counter hit = during the enemy's windup/telegraph).
 *
 * ── Enemy ──────────────────────────────────────────────────────────────────────────────────────
 * approach (walk to engage distance, wait a cadence-derived gap) → attack (pattern frames
 * 0..totalFrames-1; turns to track the player until activeStart, then locked) → approach.
 * A parry → `parried` recoil (PARRY_STUN_FRAMES / PERFECT_PARRY_STUN_FRAMES), poise break →
 * `stagger` (STAGGER_FRAMES, poise refills afterwards). Poise regenerates poiseRegenPerSec after
 * POISE_REGEN_DELAY_FRAMES without poise damage. Pattern choice: seeded mulberry32 RNG over the
 * patterns available at the current HP% (threshold patterns weigh ×2 once unlocked, the previous
 * pattern ×0.5); no patterns → deriveFallbackPattern. Phase 2 halves the idle gap.
 *
 * ── Parry ──────────────────────────────────────────────────────────────────────────────────────
 * Judged on the frame the parry action starts, against the enemy's current pattern frame f:
 * unguardable → PARRY FAILED; f < parryStart → TOO EARLY (−(parryStart−f)f); f > parryEnd (≤ activeEnd)
 * → TOO LATE (+(f−parryEnd)f); otherwise success with offset f−parryStart, PERFECT when the offset is
 * < PERFECT_PARRY_FRAMES (3). Success cancels the attack and deals 25% (perfect 50%) of max poise.
 */
import type {
  EnemyAttackPattern,
  EnemyProfile,
  EnemyTier,
  HitboxVolume,
  MoveData,
  PlayerStats,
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
  isFrameInRange,
} from '../../lib/combatMath';
import { DEFAULT_FPS, DUMMY } from '../../lib/constants';
import { deriveFallbackPattern } from '../../lib/factories';
import { evaluateRootMotion } from '../feel';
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

// ============================================================================ types

export type DuelAction = 'light' | 'heavy' | 'dodge' | 'parry';
export const DUEL_ACTIONS: readonly DuelAction[] = ['light', 'heavy', 'dodge', 'parry'];
/** Presses (rising edges) delivered to one step. */
export type DuelInput = Partial<Record<DuelAction, boolean>>;
export type DuelResult = 'ko' | 'death' | 'timeout';
export type PlayerPhase = 'startup' | 'active' | 'recovery' | 'idle';
export const PLAYER_PHASES: readonly PlayerPhase[] = ['startup', 'active', 'recovery', 'idle'];
export type ParryGrade = 'perfect' | 'normal';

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
}

export interface DuelMoveSet {
  light: MoveData | null;
  heavy: MoveData | null;
  dodge: MoveData;
  parry: MoveData;
  dodgeIsDefault: boolean;
  parryIsDefault: boolean;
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
}

export type PlayerAction =
  | { kind: 'idle' }
  | PlayerMoveAction
  | { kind: 'hitstun'; frame: number; total: number }
  | { kind: 'dead' };

export interface BufferedInput {
  action: DuelAction;
  /** Remaining attempts (frames) before the press expires. */
  framesLeft: number;
  pressedAt: number;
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
}

export type EnemyAi =
  | { kind: 'approach'; wait: number }
  | EnemyAttackState
  | { kind: 'parried'; frame: number; total: number; patternId: string }
  | { kind: 'stagger'; frame: number; total: number }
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
  | 'info';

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
  enemy: DuelEnemyState;
  log: DuelLogEntry[];
  nextLogId: number;
  stats: DuelStats;
  lastNoStaminaLog: number;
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
}

// ============================================================================ math helpers

const TAU = Math.PI * 2;
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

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

export function distanceBetween(d: DuelEngine): number {
  const { player: p, enemy: e } = d.state;
  return Math.hypot(e.x - p.x, e.z - p.z);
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
  };
}

export function createDuel(config: DuelConfig): DuelEngine {
  const moves = resolveMoveSet(config.weapon);
  const moveById = new Map(config.weapon.moves.map((m) => [m.id, m]));
  moveById.set(moves.dodge.id, moves.dodge);
  moveById.set(moves.parry.id, moves.parry);
  const patterns = getEnemyPatterns(config.enemy);
  const scale = ENEMY_BODY_SCALE[config.enemy.tier] ?? 1;
  const patternById = new Map(patterns.map((p) => [p.id, p]));
  const fallback = deriveFallbackPattern(config.enemy);
  if (!patternById.has(fallback.id)) patternById.set(fallback.id, fallback);
  const patternMoves = new Map([...patternById.values()].map((p) => [p.id, buildPatternMove(p, scale)]));
  const radius = DUMMY.radius * scale;
  const maxHp = Math.max(1, config.playerMaxHp ?? PLAYER_MAX_HP);
  const dist = Math.max(0.5, config.startDistance ?? ENEMY_START_DISTANCE);
  const enemyMaxHp = Math.max(1, config.enemy.maxHp);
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
    },
    enemy: {
      x: 0,
      z: dist,
      yaw: Math.PI,
      hp: enemyMaxHp,
      maxHp: enemyMaxHp,
      poise: Math.max(0, config.enemy.maxPoise),
      maxPoise: Math.max(0, config.enemy.maxPoise),
      lastPoiseHitFrame: -1e9,
      ai: { kind: 'approach', wait: config.initialEnemyWait ?? INITIAL_ENEMY_WAIT },
      phase: getEnemyPhase(patterns, 100),
      scale,
      radius,
      height: DUMMY.height * scale,
      lastPatternId: null,
    },
    log: [],
    nextLogId: 1,
    stats: emptyStats(),
    lastNoStaminaLog: -1e9,
  };
  return { config, moves, moveById, patterns, patternById, patternMoves, engageDistance: 1.25 + radius, state };
}

// ============================================================================ queries

export function getPlayerMove(d: DuelEngine): { move: MoveData; frame: number } | null {
  const a = d.state.player.action;
  if (a.kind !== 'move') return null;
  const move = d.moveById.get(a.moveId);
  return move ? { move, frame: a.frame } : null;
}

export function getEnemyAttack(d: DuelEngine): { pattern: EnemyAttackPattern; move: MoveData; frame: number; phase: PatternPhase } | null {
  const ai = d.state.enemy.ai;
  if (ai.kind !== 'attack') return null;
  const pattern = d.patternById.get(ai.patternId);
  const move = d.patternMoves.get(ai.patternId);
  if (!pattern || !move) return null;
  return { pattern, move, frame: ai.frame, phase: getPatternPhase(pattern, ai.frame) };
}

export function getPlayerPhase(d: DuelEngine): PlayerPhase {
  const a = d.state.player.action;
  if (a.kind === 'hitstun') return 'recovery';
  const pm = getPlayerMove(d);
  if (!pm) return 'idle';
  const ph = getPhaseAtFrame(pm.move, pm.frame);
  return ph === 'neutral' ? 'idle' : ph;
}

export function isPlayerInvulnerable(d: DuelEngine): boolean {
  const pm = getPlayerMove(d);
  return !!pm && hasWindowAtFrame(pm.move, 'iframe', pm.frame);
}

function chest(x: number, z: number, h: number): Vec3 {
  return [x, h * 0.62, z];
}

// ============================================================================ logging / events

interface StepCtx {
  d: DuelEngine;
  t: number;
  events: DuelEvent[];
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

// ============================================================================ player actions

function canChainAt(move: MoveData, link: MoveData['nextCombos'][number], frame: number): boolean {
  const total = Math.max(1, Math.round(move.totalFrames));
  const start = getLinkStartFrame(move, link);
  if (start >= total || frame < start) return false;
  const type = link.input === 'dodge' ? 'dodge_cancel' : 'attack_cancel';
  const win = getWindowsOfType(move, type).find((w) => isFrameInRange(start, w));
  return win ? frame <= win.endFrame : true;
}

/** Move the player would start now for `action`, or null when it is not possible this frame. */
export function resolveTransition(d: DuelEngine, action: DuelAction): MoveData | null {
  const a = d.state.player.action;
  const { moves } = d;
  if (a.kind === 'idle') {
    if (action === 'light') return moves.light;
    if (action === 'heavy') return moves.heavy;
    return action === 'dodge' ? moves.dodge : moves.parry;
  }
  if (a.kind !== 'move') return null;
  const move = d.moveById.get(a.moveId);
  if (!move) return null;
  const f = a.frame;
  const target = (id: string) => d.moveById.get(id) ?? null;
  if (action === 'light' || action === 'heavy') {
    if (a.parry) {
      const riposte = move.nextCombos.find((l) => l.input === 'parry');
      if (riposte && target(riposte.targetMoveId) && f >= getLinkStartFrame(move, riposte)) return target(riposte.targetMoveId);
    }
    const link = move.nextCombos.find((l) => l.input === action);
    if (link && target(link.targetMoveId) && canChainAt(move, link, f)) return target(link.targetMoveId);
    if (hasWindowAtFrame(move, 'attack_cancel', f)) return action === 'light' ? moves.light : moves.heavy;
    return null;
  }
  if (action === 'dodge') {
    const link = move.nextCombos.find((l) => l.input === 'dodge');
    const dest = (link && target(link.targetMoveId)) || moves.dodge;
    if (hasWindowAtFrame(move, 'dodge_cancel', f)) return dest;
    if (link && canChainAt(move, link, f)) return dest;
    return null;
  }
  // parry
  if (hasWindowAtFrame(move, 'attack_cancel', f) || hasWindowAtFrame(move, 'dodge_cancel', f)) return moves.parry;
  return null;
}

function startMove(c: StepCtx, move: MoveData, via: DuelAction | 'link'): boolean {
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
  // Auto lock-on: every action starts facing the enemy.
  p.yaw = yawTowards(p.x, p.z, s.enemy.x, s.enemy.z);
  p.action = { kind: 'move', moveId: move.id, frame: 0, via, originX: p.x, originZ: p.z, originYaw: p.yaw, landed: [], parry: null };
  if (move.motionType === 'dodge') emit(c, 'dodge', 'player', chest(p.x, p.z, PLAYER_HEIGHT), 0.5, { sourceId: move.id });
  if (via === 'parry') judgeParry(c);
  return true;
}

function judgeParry(c: StepCtx): void {
  const d = c.d;
  const s = d.state;
  const atk = getEnemyAttack(d);
  if (!atk || atk.frame > atk.pattern.activeEnd) return; // nothing to parry: plain whiff
  const { pattern: pt, frame: f } = atk;
  const st = s.stats;
  const mid: Vec3 = [(s.player.x + s.enemy.x) / 2, 1.2, (s.player.z + s.enemy.z) / 2];
  st.parryAttempts++;
  const base = { patternId: pt.id, detail: `${pt.name} · pattern f${f} · window ${pt.parryStart}–${pt.parryEnd}` };
  if (pt.unguardable) {
    st.parryUnguardable++;
    log(c, 'parry_fail', 'UNGUARDABLE — PARRY FAILED', base);
    emit(c, 'parry_fail', 'player', mid, 0.6, { sourceId: pt.id, unguardable: true });
    return;
  }
  if (f < pt.parryStart) {
    const off = pt.parryStart - f;
    st.parryEarly++;
    log(c, 'parry_early', `PARRY TOO EARLY (−${off}f)`, { ...base, offset: -off });
    emit(c, 'parry_fail', 'player', mid, 0.4, { sourceId: pt.id });
    return;
  }
  if (f > pt.parryEnd) {
    const off = f - pt.parryEnd;
    st.parryLate++;
    log(c, 'parry_late', `PARRY TOO LATE (+${off}f)`, { ...base, offset: off });
    emit(c, 'parry_fail', 'player', mid, 0.4, { sourceId: pt.id });
    return;
  }
  const off = f - pt.parryStart;
  const perfect = f <= perfectParryEnd(pt);
  st.parrySuccess++;
  if (perfect) st.parryPerfect++;
  const a = s.player.action;
  if (a.kind === 'move') a.parry = perfect ? 'perfect' : 'normal';
  log(c, perfect ? 'perfect_parry' : 'parry', `${perfect ? 'PERFECT PARRY' : 'PARRY'} (+${off}f)`, { ...base, offset: off });
  emit(c, perfect ? 'perfect_parry' : 'parry', 'player', mid, perfect ? 1 : 0.7, { sourceId: pt.id });
  // The attack is deflected: recoil (punish window), plus poise damage that may break the guard.
  closeAttack(c, 'parried');
  const e = s.enemy;
  e.ai = { kind: 'parried', frame: 0, total: perfect ? PERFECT_PARRY_STUN_FRAMES : PARRY_STUN_FRAMES, patternId: pt.id };
  const broke = applyPoiseDamage(c, e.maxPoise * (perfect ? PERFECT_PARRY_POISE_PCT : PARRY_POISE_PCT));
  if (!broke) emit(c, 'enemy_stagger', 'enemy', chest(e.x, e.z, e.height), perfect ? 0.7 : 0.45, { sourceId: pt.id });
}

function registerInput(d: DuelEngine, input: DuelInput, t: number): void {
  // Priority when several presses arrive in the same frame: parry > dodge > heavy > light.
  for (const action of ['light', 'heavy', 'dodge', 'parry'] as const) {
    if (input[action]) d.state.player.buffer = { action, framesLeft: INPUT_BUFFER_FRAMES, pressedAt: t };
  }
}

function tryBuffered(c: StepCtx): void {
  const p = c.d.state.player;
  const b = p.buffer;
  if (!b) return;
  const target = resolveTransition(c.d, b.action);
  if (target) {
    p.buffer = null;
    startMove(c, target, b.action === 'parry' || p.action.kind !== 'move' ? b.action : 'link');
    return;
  }
  b.framesLeft--;
  if (b.framesLeft <= 0) p.buffer = null;
}

function advancePlayer(c: StepCtx): void {
  const d = c.d;
  const p = d.state.player;
  const a = p.action;
  if (a.kind === 'move') {
    const move = d.moveById.get(a.moveId);
    a.frame++;
    if (!move || a.frame >= move.totalFrames) {
      // Links whose start is the end of the move chain on the boundary when the input is buffered.
      const b = p.buffer;
      const link = move && b ? move.nextCombos.find((l) => l.input === b.action && getLinkStartFrame(move, l) >= move.totalFrames) : undefined;
      const next = link ? d.moveById.get(link.targetMoveId) : undefined;
      p.action = { kind: 'idle' };
      if (next && b) {
        p.buffer = null;
        startMove(c, next, 'link');
      }
    } else if (move.hitboxes.length > 0 && getWindowsOfType(move, 'active').some((w) => w.startFrame === a.frame)) {
      emit(c, 'swing', 'player', chest(p.x, p.z, PLAYER_HEIGHT), clamp01(move.baseDamage / 150), { sourceId: move.id });
    }
  } else if (a.kind === 'hitstun') {
    a.frame++;
    if (a.frame >= a.total) p.action = { kind: 'idle' };
  }
}

function updatePlayerTransform(d: DuelEngine): void {
  const s = d.state;
  const p = s.player;
  const e = s.enemy;
  const a = p.action;
  if (a.kind === 'move') {
    const move = d.moveById.get(a.moveId);
    if (move) {
      const rm = evaluateRootMotion(move, a.frame);
      const [ox, oz] = rotY(rm.offset[0], rm.offset[2], a.originYaw);
      p.x = a.originX + ox;
      p.z = a.originZ + oz;
      p.yaw = a.originYaw - (rm.yawDeg * Math.PI) / 180;
    }
  } else if (a.kind === 'idle') {
    p.yaw = turnToward(p.yaw, yawTowards(p.x, p.z, e.x, e.z), PLAYER_TURN_RATE);
  }
  // Body separation (the player yields) and arena bounds.
  const minDist = PLAYER_RADIUS + e.radius + 0.1;
  const dx = p.x - e.x;
  const dz = p.z - e.z;
  const dist = Math.hypot(dx, dz);
  let shiftX = 0;
  let shiftZ = 0;
  if (dist < minDist) {
    const nx = dist > 1e-6 ? dx / dist : -Math.sin(e.yaw + Math.PI);
    const nz = dist > 1e-6 ? dz / dist : -Math.cos(e.yaw + Math.PI);
    shiftX += e.x + nx * minDist - p.x;
    shiftZ += e.z + nz * minDist - p.z;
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

function choosePattern(c: StepCtx): EnemyAttackPattern {
  const d = c.d;
  const e = d.state.enemy;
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

function startAttack(c: StepCtx): void {
  const e = c.d.state.enemy;
  const p = choosePattern(c);
  e.lastPatternId = p.id;
  e.ai = { kind: 'attack', patternId: p.id, frame: 0, startedAt: c.t, hitPlayer: false, evaded: false, dodgedDuringActive: false, reachedActive: false };
  attackFrameEvents(c, p, 0);
}

function attackFrameEvents(c: StepCtx, p: EnemyAttackPattern, f: number): void {
  const e = c.d.state.enemy;
  if (f === p.telegraphStart) emit(c, 'telegraph', 'enemy', [e.x, 0.05, e.z], p.unguardable ? 1 : 0.5, { sourceId: p.id, unguardable: p.unguardable });
  if (f === p.activeStart) emit(c, 'swing', 'enemy', chest(e.x, e.z, e.height), clamp01(p.damage / 200), { sourceId: p.id, unguardable: p.unguardable });
}

/** Books the outcome of the current attack (natural end, parry or poise break). */
function closeAttack(c: StepCtx, reason: 'finished' | 'parried' | 'broken'): void {
  const s = c.d.state;
  const ai = s.enemy.ai;
  if (ai.kind !== 'attack') return;
  const st = s.stats;
  if (reason === 'parried') {
    st.attacksFaced++;
    st.attacksParried++;
    return;
  }
  if (!ai.reachedActive) return;
  st.attacksFaced++;
  if (ai.hitPlayer) st.attacksHit++;
  else if (ai.evaded) st.attacksEvaded++;
  else if (ai.dodgedDuringActive) {
    st.attacksEvaded++;
    const p = s.player;
    log(c, 'evade', 'SPACING EVADE', { patternId: ai.patternId, detail: 'Dodged out of reach' });
    emit(c, 'evade', 'player', chest(p.x, p.z, PLAYER_HEIGHT), 0.4, { sourceId: ai.patternId });
  } else st.attacksWhiffed++;
}

function attackGap(c: StepCtx, p: EnemyAttackPattern | undefined): number {
  const d = c.d;
  const cadence = Math.round(Math.max(0, d.config.enemy.attackCadenceSec) * DUEL_FPS);
  let gap = Math.min(90, Math.max(12, cadence - (p?.totalFrames ?? 0)));
  if (d.state.enemy.phase === 2) gap = Math.round(gap * 0.5);
  return gap + Math.floor(mulberry32(d.state) * 16);
}

function advanceEnemy(c: StepCtx): void {
  const d = c.d;
  const s = d.state;
  const e = s.enemy;
  const p = s.player;
  const ai = e.ai;
  const targetYaw = yawTowards(e.x, e.z, p.x, p.z);
  if (ai.kind === 'approach') {
    if (p.action.kind === 'dead') return;
    e.yaw = turnToward(e.yaw, targetYaw, ENEMY_TURN_RATE);
    const dist = distanceBetween(d);
    if (dist > d.engageDistance) {
      const step = Math.min(dist - d.engageDistance, (ENEMY_WALK_SPEED[d.config.enemy.tier] ?? 1.9) / DUEL_FPS);
      e.x += ((p.x - e.x) / dist) * step;
      e.z += ((p.z - e.z) / dist) * step;
    }
    ai.wait--;
    if (ai.wait <= 0 && distanceBetween(d) <= d.engageDistance + 0.35) startAttack(c);
    return;
  }
  if (ai.kind === 'attack') {
    const pt = d.patternById.get(ai.patternId);
    ai.frame++;
    if (!pt || ai.frame >= pt.totalFrames) {
      closeAttack(c, 'finished');
      e.ai = { kind: 'approach', wait: attackGap(c, pt) };
      return;
    }
    if (ai.frame < pt.activeStart) e.yaw = turnToward(e.yaw, targetYaw, ENEMY_TURN_RATE);
    attackFrameEvents(c, pt, ai.frame);
    return;
  }
  if (ai.kind === 'parried' || ai.kind === 'stagger') {
    ai.frame++;
    if (ai.frame >= ai.total) {
      if (ai.kind === 'stagger') e.poise = e.maxPoise;
      e.ai = { kind: 'approach', wait: 18 };
    }
  }
}

/** Applies poise damage; returns true on a poise break (enemy staggered). */
function applyPoiseDamage(c: StepCtx, amount: number): boolean {
  const e = c.d.state.enemy;
  if (e.maxPoise <= 0 || amount <= 0 || e.ai.kind === 'stagger' || e.ai.kind === 'dead') return false;
  e.poise = Math.max(0, e.poise - amount);
  e.lastPoiseHitFrame = c.t;
  if (e.poise > 0) return false;
  closeAttack(c, 'broken');
  e.ai = { kind: 'stagger', frame: 0, total: STAGGER_FRAMES };
  c.d.state.stats.poiseBreaks++;
  log(c, 'poise_break', `POISE BREAK — staggered ${STAGGER_FRAMES}f`);
  emit(c, 'enemy_stagger', 'enemy', chest(e.x, e.z, e.height), 1);
  return true;
}

// ============================================================================ hits

function enemyCapsuleInPlayerSpace(d: DuelEngine): Capsule {
  const { player: p, enemy: e } = d.state;
  const [lx, lz] = unrotY(e.x - p.x, e.z - p.z, p.yaw);
  return { a: [lx, e.radius, lz], b: [lx, Math.max(e.radius, e.height - e.radius), lz], radius: e.radius };
}

function playerCapsuleInEnemySpace(d: DuelEngine): Capsule {
  const { player: p, enemy: e } = d.state;
  const [lx, lz] = unrotY(p.x - e.x, p.z - e.z, e.yaw);
  return { a: [lx, PLAYER_RADIUS, lz], b: [lx, PLAYER_HEIGHT - PLAYER_RADIUS, lz], radius: PLAYER_RADIUS };
}

function toWorld(originX: number, originZ: number, yaw: number, local: Vec3): Vec3 {
  const [wx, wz] = rotY(local[0], local[2], yaw);
  return [originX + wx, local[1], originZ + wz];
}

function playerHits(c: StepCtx): void {
  const d = c.d;
  const s = d.state;
  const a = s.player.action;
  const e = s.enemy;
  if (a.kind !== 'move' || e.ai.kind === 'dead') return;
  const move = d.moveById.get(a.moveId);
  if (!move) return;
  const active = getActiveHitboxesAtFrame(move, a.frame).filter((hb) => !a.landed.includes(hb.id));
  if (active.length === 0) return;
  const cap = enemyCapsuleInPlayerSpace(d);
  for (const hb of active) {
    const res = intersectHitboxCapsule(hb, cap);
    if (!res.hit) continue;
    a.landed.push(hb.id);
    landPlayerHit(c, move, hb, a.frame, toWorld(s.player.x, s.player.z, s.player.yaw, res.point));
    if (e.hp <= 0) return;
  }
}

function landPlayerHit(c: StepCtx, move: MoveData, hb: HitboxVolume, playerFrame: number, point: Vec3): void {
  const d = c.d;
  const s = d.state;
  const e = s.enemy;
  const st = s.stats;
  const dmg = computeHitDamage(move, hb, { enemy: d.config.enemy, player: d.config.player });
  let poise = computeHitPoise(move, hb);
  const atk = getEnemyAttack(d);
  let kind: DuelLogKind = 'hit';
  if (atk && atk.frame < atk.pattern.activeStart) kind = 'counter_hit';
  else if ((atk && atk.frame > atk.pattern.activeEnd) || e.ai.kind === 'parried' || e.ai.kind === 'stagger') kind = 'punish';
  if (kind === 'counter_hit') poise *= COUNTER_POISE_MULT;
  e.hp = Math.max(0, e.hp - dmg);
  st.damageDealt += dmg;
  st.hitsLanded++;
  st.enemyHurtFrames[playerFrame] = (st.enemyHurtFrames[playerFrame] ?? 0) + 1;
  if (kind === 'counter_hit') st.counterHits++;
  if (kind === 'punish') st.punishes++;
  const label = kind === 'counter_hit' ? 'COUNTER HIT' : kind === 'punish' ? 'PUNISH' : 'HIT';
  log(c, kind, `${label} −${Math.round(dmg)}`, { playerFrame, detail: `${move.name} f${playerFrame} · ${hb.name}`, patternId: atk?.pattern.id });
  emit(c, 'hit', 'player', point, dmg / Math.max(1, e.maxHp * 0.08), { sourceId: move.id, damage: dmg });
  s.freeze = Math.max(s.freeze, Math.max(0, Math.round(move.hitstopFrames)));
  if (e.hp > 0) applyPoiseDamage(c, poise);
}

function enemyHits(c: StepCtx): void {
  const d = c.d;
  const s = d.state;
  const ai = s.enemy.ai;
  if (ai.kind !== 'attack' || s.player.action.kind === 'dead') return;
  const pt = d.patternById.get(ai.patternId);
  if (!pt || ai.frame < pt.activeStart || ai.frame > pt.activeEnd || ai.hitPlayer) return;
  ai.reachedActive = true;
  const pm = getPlayerMove(d);
  if (pm && pm.move.motionType === 'dodge') ai.dodgedDuringActive = true;
  const strike = d.patternMoves.get(pt.id)?.hitboxes[0] ?? getEnemyStrikeHitbox(pt, s.enemy.scale);
  const res = intersectHitboxCapsule(strike, playerCapsuleInEnemySpace(d));
  if (!res.hit) return;
  const p = s.player;
  if (isPlayerInvulnerable(d)) {
    if (!ai.evaded) {
      ai.evaded = true;
      log(c, 'evade', 'I-FRAME EVADE', { patternId: pt.id, playerFrame: pm?.frame, detail: `${pm?.move.name ?? ''} f${pm?.frame ?? 0} vs ${pt.name}` });
      emit(c, 'evade', 'player', chest(p.x, p.z, PLAYER_HEIGHT), 0.6, { sourceId: pt.id });
    }
    return;
  }
  hurtPlayer(c, pt, toWorld(s.enemy.x, s.enemy.z, s.enemy.yaw, res.point));
}

function hurtPlayer(c: StepCtx, pt: EnemyAttackPattern, point: Vec3): void {
  const d = c.d;
  const s = d.state;
  const p = s.player;
  const ai = s.enemy.ai;
  if (ai.kind === 'attack') ai.hitPlayer = true;
  const st = s.stats;
  const phase = getPlayerPhase(d);
  const pm = getPlayerMove(d);
  const dmg = Math.max(0, pt.damage);
  const armored = !!pm && hasWindowAtFrame(pm.move, 'hyper_armor', pm.frame);
  p.hp = Math.max(0, p.hp - dmg);
  st.damageTaken += dmg;
  st.hitsTakenByPhase[phase]++;
  if (pm) st.playerHurtFrames[pm.frame] = (st.playerHurtFrames[pm.frame] ?? 0) + 1;
  const n = Math.round(dmg);
  let text: string;
  if (!pm) text = p.action.kind === 'hitstun' ? `HIT WHILE STUNNED (−${n})` : `HIT TAKEN (−${n})`;
  else if (pm.move.id === d.moves.parry.id) text = `HIT DURING PARRY f${pm.frame} (−${n})`;
  else if (pm.move.motionType === 'dodge') text = `HIT DURING DODGE f${pm.frame} — NO I-FRAMES (−${n})`;
  else if (phase === 'startup') text = `HIT IN STARTUP f${pm.frame} — UNSAFE! (−${n})`;
  else if (phase === 'active') text = `TRADE — HIT IN ACTIVE f${pm.frame} (−${n})`;
  else if (phase === 'recovery') text = `HIT IN RECOVERY f${pm.frame} — PUNISHED (−${n})`;
  else text = `HIT TAKEN f${pm.frame} (−${n})`;
  if (armored) text += ' · HYPER ARMOR';
  log(c, 'player_hurt', text, {
    patternId: pt.id,
    playerFrame: pm?.frame,
    playerPhase: phase,
    detail: `${pt.name}${pm ? ` vs ${pm.move.name}` : ''}${pt.unguardable ? ' · unguardable' : ''}`,
  });
  emit(c, 'player_hurt', 'enemy', point, dmg / Math.max(1, p.maxHp * 0.25), { sourceId: pt.id, damage: dmg, unguardable: pt.unguardable });
  if (p.hp <= 0) return;
  if (!armored) {
    p.action = { kind: 'hitstun', frame: 0, total: HITSTUN_FRAMES };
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
  const e = s.enemy;
  if (e.ai.kind !== 'stagger' && e.ai.kind !== 'dead' && t - e.lastPoiseHitFrame >= POISE_REGEN_DELAY_FRAMES)
    e.poise = Math.min(e.maxPoise, e.poise + Math.max(0, d.config.enemy.poiseRegenPerSec) / DUEL_FPS);
}

function checkPhase(c: StepCtx): void {
  const e = c.d.state.enemy;
  if (e.ai.kind === 'dead') return;
  const ph = getEnemyPhase(c.d.patterns, hpPct(e));
  if (ph !== e.phase) {
    e.phase = ph;
    if (ph === 2) {
      log(c, 'phase', `PHASE 2 — HP ≤ ${Math.round(Math.max(...c.d.patterns.map((p) => p.phaseThresholdHpPct ?? 0)))}%`, {
        detail: 'Phase-2 patterns unlocked',
      });
      emit(c, 'phase_change', 'enemy', chest(e.x, e.z, e.height), 1);
    }
  }
}

function checkEnd(c: StepCtx): void {
  const s = c.d.state;
  const secs = (c.t + 1) / DUEL_FPS;
  if (s.enemy.hp <= 0 && s.enemy.ai.kind !== 'dead') {
    closeAttack(c, 'broken');
    s.enemy.ai = { kind: 'dead' };
    s.status = 'ended';
    s.result = 'ko';
    log(c, 'ko', `K.O. — ${c.d.config.enemy.name} defeated in ${secs.toFixed(1)} s`);
    emit(c, 'ko', 'player', chest(s.enemy.x, s.enemy.z, s.enemy.height), 1);
    return;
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
  registerInput(d, input, c.t);
  if (s.freeze > 0) {
    s.freeze--;
    s.frame++;
    return c.events;
  }
  advanceEnemy(c);
  advancePlayer(c);
  tryBuffered(c);
  updatePlayerTransform(d);
  playerHits(c);
  enemyHits(c);
  regen(d, c.t);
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
    enemyHpPct: hpPct(s.enemy),
    playerHurtFrames: toBins(st.playerHurtFrames),
    enemyHurtFrames: toBins(st.enemyHurtFrames),
  };
}
