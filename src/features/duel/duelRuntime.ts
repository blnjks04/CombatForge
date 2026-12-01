/**
 * Real-time driver around the pure duel engine: one runtime per app (the Duel Arena tab), a
 * fixed-timestep accumulator fed by requestAnimationFrame, the autoplay bot, input queueing and a
 * small zustand store with throttled HUD snapshots (the 3D scene reads the engine directly).
 *
 * v3: every simulated step receives the presses queued since the previous step PLUS the current
 * stick (WASD / left stick) and held buttons (charge / guard), so movement, charge and guard are
 * part of the per-frame input record (deterministic replays). Lab conditions come from
 * `useLabStore` (latency, preview fps, frame drops, sweep, passive enemy, infinite HP, hot apply)
 * and are pushed into the running engine immediately (they only affect future steps).
 *
 * HOT APPLY (`useLabStore.duel.hotApply`): a data edit while a fight is running / paused calls
 * `hotApplyDuel`; when the engine reports it safe (same weapon + enemy, current move / pattern still
 * exist and are long enough) the fight continues on the new data, otherwise the fight keeps its data
 * and the "Data changed — reset to apply" badge shows, exactly like with hot apply off.
 *
 * 1 : N (Phase 4-2): `useLabStore.duel.enemyCount` is part of the DuelConfig. An idle fight is
 * rebuilt at once; a started fight is marked stale (hot apply refuses a count change) until reset.
 * The "simultaneous attacks" training toggle is local Duel UI state (`simultaneous`) and reaches the
 * engine as a Lab option immediately. `queueDuelTargetCycle` = Q / gamepad R3 (next target).
 */
import { create } from 'zustand';
import type { EnemyAttackPattern, HitReactionType, MoveData, Vec3 } from '../../types/combat';
import { useLabStore } from '../../store/useLabStore';
import {
  DUEL_FPS,
  type DuelAction,
  type DuelConfig,
  type DuelEnemyState,
  type DuelEngine,
  type DuelHeld,
  type DuelInput,
  type DuelLabOptions,
  type DuelLogEntry,
  type DuelStick,
  type DuelTelemetry,
  INPUT_BUFFER_FRAMES,
  type PlayerPhase,
  createDuel,
  getDuelTelemetry,
  getEnemyAttack,
  getGuardState,
  getTargetEnemy,
  getThreatEnemy,
  getPlayerHitState,
  getPlayerMove,
  getPlayerPhase,
  hotApplyDuel,
  isEnemyInvulnerable,
  resolveEnemyCount,
  isPlayerInvulnerable,
  setDuelLabOptions,
  stepDuel,
} from './duelEngine';
import { type DuelBot, botInput, botSeedFor, createBot } from './duelBot';
import { type DuelEvent, publishDuelEvents } from './duelEvents';
import { type PatternPhase, isInParryWindow } from './patternMath';
import { hasWindowAtFrame } from '../../lib/combatMath';
import { resolveInputBuffer } from '../../lib/hitFeel';

export type DuelStatus = 'idle' | 'running' | 'paused' | 'ended';
export const DUEL_SPEEDS = [0.25, 0.5, 1, 2, 4] as const;
export type DuelSpeed = (typeof DUEL_SPEEDS)[number];
/** Max simulated steps per animation frame at 1× (a hitch never fast-forwards more than this). */
export const MAX_CATCHUP_STEPS = 6;
const HUD_INTERVAL_MS = 50; // ≈20 Hz
const TELEMETRY_INTERVAL_MS = 250;
const LOG_UI_LIMIT = 250;

export interface DuelHud {
  frame: number;
  seconds: number;
  player: {
    hp: number;
    maxHp: number;
    stamina: number;
    maxStamina: number;
    state: 'idle' | 'move' | 'hitstun' | 'dead' | 'guard' | 'blockstun';
    moveName: string | null;
    moveFrame: number;
    moveTotal: number;
    phase: PlayerPhase;
    invulnerable: boolean;
    armored: boolean;
    buffer: { action: DuelAction; framesLeft: number } | null;
    /** v3 */
    bufferMax: number;
    hitState: 'none' | 'hit' | 'blocked';
    guard: ReturnType<typeof getGuardState>;
    charge: { held: number; max: number; active: boolean } | null;
    hitstop: number;
    airborne: boolean;
  };
  /** The lock-on target (E1 with one enemy). */
  enemy: DuelEnemyHud;
  /** 1 : N: every enemy (index order). */
  enemies: DuelEnemyHud[];
  /** 1 : N: index of the target in `enemies`. */
  target: number;
  /** The enemy the telegraph bar follows: the most imminent attacker, else the target. */
  threat: DuelEnemyHud;
  /** v3: world freeze ticks left, current true combo, Lab sampling state. */
  freeze: number;
  combo: number;
  sampled: boolean;
}

export interface DuelEnemyHud {
  /** 1 : N: index in `state.enemies` (E1 = 0). */
  index: number;
  hp: number;
  maxHp: number;
  poise: number;
  maxPoise: number;
  ai: 'approach' | 'attack' | 'parried' | 'stagger' | 'dead' | 'reaction';
  phase: 1 | 2;
  pattern: EnemyAttackPattern | null;
  patternFrame: number;
  patternPhase: PatternPhase | 'none';
  inParryWindow: boolean;
  stunLeft: number;
  /** v3 */
  reaction: HitReactionType | null;
  blocking: boolean;
  invulnerable: boolean;
  hitstop: number;
  tracking: boolean;
  /** 1 : N: holds the attack token / combo count against it. */
  token: boolean;
  combo: number;
}

function snapshotEnemy(d: DuelEngine, e: DuelEnemyState): DuelEnemyHud {
  const atk = getEnemyAttack(d, e);
  const ai = e.ai;
  const tracking = !!atk && (atk.pattern.trackUntilFrame !== undefined ? atk.frame <= atk.pattern.trackUntilFrame : atk.frame < atk.pattern.activeStart);
  return {
    index: e.index ?? 0,
    hp: e.hp,
    maxHp: e.maxHp,
    poise: e.poise,
    maxPoise: e.maxPoise,
    ai: ai.kind,
    phase: e.phase,
    pattern: atk?.pattern ?? null,
    patternFrame: atk?.frame ?? 0,
    patternPhase: atk?.phase ?? 'none',
    inParryWindow: !!atk && isInParryWindow(atk.pattern, atk.frame),
    // Ticks still spent in the state, the current one included (parried / stagger: frames frame..total−1).
    // v3 reaction: frame 0 = contact / victim hitstop, 1..stun stun ticks (frame === stun is STILL stunned,
    // the enemy acts on the next tick), then the get-up; so the last stun tick shows 1, never 0.
    stunLeft:
      ai.kind === 'parried' || ai.kind === 'stagger'
        ? ai.total - ai.frame
        : ai.kind === 'reaction'
          ? Math.max(0, ai.stun + ai.getup - Math.max(1, ai.frame) + 1)
          : 0,
    reaction: ai.kind === 'reaction' && !ai.blocked ? ai.type : null,
    blocking: ai.kind === 'reaction' && ai.blocked,
    invulnerable: isEnemyInvulnerable(d, e),
    hitstop: e.stop?.left ?? 0,
    tracking,
    token: d.state.token === (e.index ?? 0),
    combo: e.combo?.count ?? 0,
  };
}

export function snapshotHud(d: DuelEngine): DuelHud {
  const s = d.state;
  const pm = getPlayerMove(d);
  const a = s.player.action;
  const enemies = s.enemies.map((e) => snapshotEnemy(d, e));
  const target = enemies[s.target] ?? enemies[0];
  const threat = getThreatEnemy(d);
  return {
    frame: s.frame,
    seconds: s.frame / DUEL_FPS,
    player: {
      hp: s.player.hp,
      maxHp: s.player.maxHp,
      stamina: s.player.stamina,
      maxStamina: s.player.maxStamina,
      state: a.kind,
      moveName: pm?.move.name ?? null,
      moveFrame: pm?.frame ?? 0,
      moveTotal: pm?.move.totalFrames ?? 0,
      phase: getPlayerPhase(d),
      invulnerable: isPlayerInvulnerable(d),
      armored: !!pm && hasWindowAtFrame(pm.move, 'hyper_armor', pm.frame),
      buffer: s.player.buffer ? { action: s.player.buffer.action, framesLeft: s.player.buffer.framesLeft } : null,
      bufferMax: s.player.buffer?.total ?? (pm ? resolveInputBuffer(pm.move) : INPUT_BUFFER_FRAMES),
      hitState: getPlayerHitState(d),
      guard: getGuardState(d),
      charge: a.kind === 'move' && a.charge ? { ...a.charge } : null,
      hitstop: s.player.stop?.left ?? 0,
      airborne: (s.player.y ?? 0) > 0,
    },
    enemy: target,
    enemies,
    target: s.target,
    threat: threat ? enemies[threat.index ?? 0] : target,
    freeze: s.freeze,
    combo: getTargetEnemy(d).combo?.count ?? 0,
    sampled: s.sampled !== false,
  };
}

/** Short-lived visual effects for the scene (stamped with the engine frame). */
export interface DuelFx {
  id: number;
  type: DuelEvent['type'];
  frame: number;
  position: Vec3;
  intensity: number;
  actor: DuelEvent['actor'];
}

interface DuelUiState {
  status: DuelStatus;
  autoplay: boolean;
  botAccuracy: number;
  speed: DuelSpeed;
  seed: number;
  hud: DuelHud | null;
  log: DuelLogEntry[];
  /** Live telemetry (≈4 Hz) or the final report once the fight ended / was reset. */
  telemetry: DuelTelemetry | null;
  /** True when the project data changed after the current fight was created. */
  stale: boolean;
  /** v3 training: the idle enemy blocks player hits from the front (on_block testing). */
  enemyGuards: boolean;
  /** v3: last hot apply ('applied' / reason it was refused) for the badge tooltip. */
  hotApply: { frame: number; ok: boolean; reason?: string } | null;
  /** 1 : N training: no attack token (every enemy may attack at once). */
  simultaneous: boolean;
}

export const useDuelStore = create<DuelUiState>(() => ({
  status: 'idle',
  autoplay: false,
  botAccuracy: 0.9,
  speed: 1,
  seed: 1,
  hud: null,
  log: [],
  telemetry: null,
  stale: false,
  enemyGuards: false,
  hotApply: null,
  simultaneous: false,
}));

// ----------------------------------------------------------------------------- runtime singleton

interface Runtime {
  engine: DuelEngine | null;
  config: DuelConfig | null;
  bot: DuelBot | null;
  pending: DuelInput;
  /** v3: live control state (keyboard + gamepad), sent with every step. */
  held: DuelHeld;
  keysDown: Set<string>;
  padStick: DuelStick;
  acc: number;
  lastHud: number;
  lastTelemetry: number;
  lastLogId: number;
  fx: DuelFx[];
  fxId: number;
  /** v3 slow-mo cue: real-time scale and the real ticks it still lasts. */
  timeScale: number;
  timeScaleTicks: number;
}

const rt: Runtime = {
  engine: null,
  config: null,
  bot: null,
  pending: {},
  held: { light: false, heavy: false, guard: false },
  keysDown: new Set(),
  padStick: { x: 0, y: 0 },
  acc: 0,
  lastHud: 0,
  lastTelemetry: 0,
  lastLogId: 0,
  fx: [],
  fxId: 0,
  timeScale: 1,
  timeScaleTicks: 0,
};

/** Current engine (the 3D scene reads it every animation frame; never mutate it from the UI). */
export function getDuelEngine(): DuelEngine | null {
  return rt.engine;
}

/** Recent visual effects (last ~24). */
export function getDuelFx(): readonly DuelFx[] {
  return rt.fx;
}

const FX_TYPES = new Set<DuelEvent['type']>(['hit', 'perfect_parry', 'parry', 'player_hurt', 'evade', 'enemy_stagger', 'ko', 'death', 'blocked', 'guard_break']);

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function makeBot(): DuelBot {
  const ui = useDuelStore.getState();
  return createBot({ accuracy: ui.botAccuracy, seed: botSeedFor(ui.seed) });
}

/** The engine's Lab conditions from the lab store (+ the duel's own training guard toggle). */
export function currentLabOptions(): Partial<DuelLabOptions> {
  const l = useLabStore.getState();
  return {
    inputLatencyFrames: l.inputLatencyFrames,
    previewFps: l.previewFps,
    frameDropPct: l.frameDropPct,
    sweepHits: l.sweepHits,
    passiveEnemy: l.duel.passiveEnemy,
    infiniteHp: l.duel.infiniteHp,
    enemyGuards: useDuelStore.getState().enemyGuards,
    dropSeed: useDuelStore.getState().seed,
    simultaneousAttacks: useDuelStore.getState().simultaneous,
  };
}

function publish(force: boolean): void {
  const d = rt.engine;
  if (!d) return;
  const t = now();
  const ui = useDuelStore.getState();
  const patch: Partial<DuelUiState> = {};
  const lastEntry = d.state.log[d.state.log.length - 1];
  if (lastEntry && lastEntry.id !== rt.lastLogId) {
    rt.lastLogId = lastEntry.id;
    patch.log = d.state.log.slice(-LOG_UI_LIMIT);
  } else if (!lastEntry && ui.log.length) patch.log = [];
  if (force || t - rt.lastHud >= HUD_INTERVAL_MS) {
    rt.lastHud = t;
    patch.hud = snapshotHud(d);
  }
  if (force || t - rt.lastTelemetry >= TELEMETRY_INTERVAL_MS) {
    rt.lastTelemetry = t;
    patch.telemetry = getDuelTelemetry(d);
  }
  if (d.state.status === 'ended' && ui.status !== 'ended') patch.status = 'ended';
  if (Object.keys(patch).length) useDuelStore.setState(patch);
}

/** Creates a fresh fight (status idle). The previous fight's telemetry is kept as a `reset` report when it had started. */
export function resetDuel(config: DuelConfig): void {
  const prev = rt.engine;
  const ui = useDuelStore.getState();
  const report = prev && prev.state.frame > 0 && prev.state.status !== 'ended' ? getDuelTelemetry(prev, true) : prev?.state.status === 'ended' ? getDuelTelemetry(prev) : null;
  rt.config = config;
  rt.engine = createDuel({ ...config, seed: ui.seed, lab: currentLabOptions() });
  rt.bot = ui.autoplay ? makeBot() : null;
  rt.pending = {};
  rt.acc = 0;
  rt.lastLogId = 0;
  rt.lastHud = 0;
  rt.lastTelemetry = 0;
  rt.fx = [];
  rt.timeScale = 1;
  rt.timeScaleTicks = 0;
  useDuelStore.setState({ status: 'idle', log: [], stale: false, hotApply: null, hud: snapshotHud(rt.engine), telemetry: report ?? getDuelTelemetry(rt.engine) });
}

/** Drops the current fight and restores the default UI settings (tests / new project). */
export function resetDuelRuntime(): void {
  Object.assign(rt, {
    engine: null,
    config: null,
    bot: null,
    pending: {},
    held: { light: false, heavy: false, guard: false },
    keysDown: new Set(),
    padStick: { x: 0, y: 0 },
    acc: 0,
    lastHud: 0,
    lastTelemetry: 0,
    lastLogId: 0,
    fx: [],
    timeScale: 1,
    timeScaleTicks: 0,
  });
  useDuelStore.setState({ status: 'idle', autoplay: false, botAccuracy: 0.9, speed: 1, seed: 1, hud: null, log: [], telemetry: null, stale: false, enemyGuards: false, hotApply: null, simultaneous: false });
}

function sameConfig(a: DuelConfig, b: DuelConfig): boolean {
  return (
    a.weapon === b.weapon &&
    a.enemy === b.enemy &&
    a.player === b.player &&
    a.feel === b.feel &&
    a.playerHurtboxes === b.playerHurtboxes &&
    resolveEnemyCount(a.enemyCount) === resolveEnemyCount(b.enemyCount)
  );
}

/** Re-creates the idle fight when data changed; a started fight is hot-applied when enabled and safe, else marked stale. */
export function syncDuelConfig(config: DuelConfig): void {
  const cur = rt.config;
  const same = !!cur && sameConfig(cur, config);
  if (same && rt.engine) return;
  const status = useDuelStore.getState().status;
  if (!rt.engine || status === 'idle') {
    resetDuel(config);
    return;
  }
  // The started fight keeps the data it was created with unless hot apply is on and safe.
  rt.config = config;
  if (useLabStore.getState().duel.hotApply) {
    const r = hotApplyDuel(rt.engine, config);
    useDuelStore.setState({ hotApply: { frame: rt.engine.state.frame, ok: r.ok, reason: r.reason }, stale: !r.ok });
    if (r.ok) publish(true);
    return;
  }
  useDuelStore.setState({ stale: true });
}

/** Pushes the current Lab conditions into the running engine (no reset needed). */
export function syncDuelLab(): void {
  if (rt.engine) setDuelLabOptions(rt.engine, currentLabOptions());
}

/** The config the next reset will use (latest project data). */
export function getPendingDuelConfig(): DuelConfig | null {
  return rt.config;
}

export function startDuel(): void {
  const s = useDuelStore.getState().status;
  if (!rt.engine) return;
  if (s === 'ended' && rt.config) resetDuel(rt.config);
  rt.acc = 0;
  useDuelStore.setState({ status: 'running' });
}

export function pauseDuel(): void {
  if (useDuelStore.getState().status === 'running') {
    useDuelStore.setState({ status: 'paused' });
    publish(true);
  }
}

/** Start ⇄ pause (ended → restart). */
export function toggleDuel(): void {
  const s = useDuelStore.getState().status;
  if (s === 'running') pauseDuel();
  else startDuel();
}

export function setDuelAutoplay(on: boolean): void {
  rt.bot = on ? makeBot() : null;
  useDuelStore.setState({ autoplay: on });
  if (on) {
    const s = useDuelStore.getState().status;
    if (s === 'idle' || s === 'ended' || s === 'paused') startDuel();
  }
}

export function setDuelBotAccuracy(v: number): void {
  const accuracy = Math.min(1, Math.max(0, v));
  useDuelStore.setState({ botAccuracy: accuracy });
  if (rt.bot) rt.bot.config.accuracy = accuracy;
}

export function setDuelSpeed(speed: DuelSpeed): void {
  useDuelStore.setState({ speed });
}

export function setDuelSeed(seed: number): void {
  useDuelStore.setState({ seed: Math.max(0, Math.round(seed)) >>> 0 });
}

export function setDuelEnemyGuards(on: boolean): void {
  useDuelStore.setState({ enemyGuards: on });
  syncDuelLab();
}

/** 1 : N training: lift the attack token (applies to the running fight immediately). */
export function setDuelSimultaneous(on: boolean): void {
  useDuelStore.setState({ simultaneous: on });
  syncDuelLab();
}

/** 1 : N: queues a lock-on cycle press (Q / gamepad R3); same rules as `queueDuelInput`. */
export function queueDuelTargetCycle(): boolean {
  const ui = useDuelStore.getState();
  if (ui.status !== 'running' || ui.autoplay || !rt.engine) return false;
  rt.pending.target = true;
  return true;
}

/** Queues a press for the next simulated step (ignored unless running, and while autoplay plays). */
export function queueDuelInput(action: DuelAction): boolean {
  const ui = useDuelStore.getState();
  if (ui.status !== 'running' || ui.autoplay || !rt.engine) return false;
  rt.pending[action] = true;
  return true;
}

// ----------------------------------------------------------------------------- held buttons / stick (v3)

export type DuelHoldButton = keyof DuelHeld;
export type DuelMoveKey = 'up' | 'down' | 'left' | 'right';

/** Holds / releases a button source (keyboard key, mouse button, gamepad button). */
export function setDuelHeld(button: DuelHoldButton, down: boolean, source = 'kb'): void {
  const key = `${source}:${button}`;
  if (down) rt.keysDown.add(key);
  else rt.keysDown.delete(key);
  rt.held[button] = [...rt.keysDown].some((k) => k.endsWith(`:${button}`));
}

export function setDuelMoveKey(dir: DuelMoveKey, down: boolean): void {
  const key = `move:${dir}`;
  if (down) rt.keysDown.add(key);
  else rt.keysDown.delete(key);
}

export function setDuelPadStick(x: number, y: number): void {
  rt.padStick = { x, y };
}

/** Releases everything (window blur / tab leave). */
export function releaseDuelControls(): void {
  rt.keysDown.clear();
  rt.held = { light: false, heavy: false, guard: false };
  rt.padStick = { x: 0, y: 0 };
}

/** Current stick: WASD (digital) wins over the gamepad's left stick when any key is down. */
export function getDuelStick(): DuelStick {
  const k = rt.keysDown;
  const x = (k.has('move:right') ? 1 : 0) - (k.has('move:left') ? 1 : 0);
  const y = (k.has('move:up') ? 1 : 0) - (k.has('move:down') ? 1 : 0);
  if (x !== 0 || y !== 0) {
    const n = Math.hypot(x, y);
    return { x: x / n, y: y / n };
  }
  return { ...rt.padStick };
}

export function getDuelHeld(): DuelHeld {
  return { ...rt.held };
}

// ----------------------------------------------------------------------------- simulation

/** Slow-mo cue (from duelFeel): real-time pacing only, the simulation stays deterministic. */
export function setDuelTimeScale(scale: number, realTicks: number): void {
  if (!(scale > 0) || !(realTicks > 0)) return;
  if (rt.timeScaleTicks > 0 && rt.timeScale < scale) {
    rt.timeScaleTicks = Math.max(rt.timeScaleTicks, realTicks);
    return;
  }
  rt.timeScale = Math.min(1, scale);
  rt.timeScaleTicks = realTicks;
}

export function getDuelTimeScale(): number {
  return rt.timeScaleTicks > 0 ? rt.timeScale : 1;
}

function simulate(steps: number): void {
  const d = rt.engine;
  if (!d) return;
  for (let i = 0; i < steps && d.state.status === 'running'; i++) {
    const input: DuelInput = rt.bot ? botInput(rt.bot, d) : { ...rt.pending, stick: getDuelStick(), held: { ...rt.held } };
    rt.pending = {};
    const events = stepDuel(d, input);
    if (events.length) {
      for (const e of events) {
        if (!FX_TYPES.has(e.type)) continue;
        rt.fx.push({ id: ++rt.fxId, type: e.type, frame: e.frame, position: e.position, intensity: e.intensity, actor: e.actor });
      }
      if (rt.fx.length > 24) rt.fx.splice(0, rt.fx.length - 24);
      publishDuelEvents(events);
    }
  }
}

/** Advances by real time `dtSec` (called once per animation frame while running). Returns steps simulated. */
export function tickDuel(dtSec: number): number {
  const ui = useDuelStore.getState();
  if (ui.status !== 'running' || !rt.engine) return 0;
  const dt = Math.min(Math.max(0, dtSec), 0.25);
  const scale = getDuelTimeScale();
  if (rt.timeScaleTicks > 0) rt.timeScaleTicks = Math.max(0, rt.timeScaleTicks - dt * DUEL_FPS);
  rt.acc += dt * ui.speed * DUEL_FPS * scale;
  let steps = Math.floor(rt.acc);
  const cap = Math.ceil(MAX_CATCHUP_STEPS * Math.max(1, ui.speed));
  if (steps > cap) {
    steps = cap;
    rt.acc = 0;
  } else rt.acc -= steps;
  simulate(steps);
  publish(rt.engine.state.status === 'ended');
  return steps;
}

/** Single-frame advance while paused / idle (frame-by-frame inspection). */
export function stepDuelOnce(input: DuelInput = {}): void {
  const ui = useDuelStore.getState();
  if (!rt.engine || ui.status === 'running' || ui.status === 'ended') return;
  rt.pending = { ...rt.pending, ...input };
  if (ui.status === 'idle') useDuelStore.setState({ status: 'paused' });
  simulate(1);
  publish(true);
}

/** Pattern-synthesised move of the current attack of `e` (default E1) for the 3D pose. */
export function getEnemyPoseSource(d: DuelEngine, e: DuelEnemyState = d.state.enemy): { move: MoveData | null; frame: number } {
  const ai = e.ai;
  if (ai.kind === 'attack') return { move: d.patternMoves.get(ai.patternId) ?? null, frame: ai.frame };
  if (ai.kind === 'parried') {
    const m = d.patternMoves.get(ai.patternId) ?? null;
    const p = d.patternById.get(ai.patternId);
    // Hold the follow-through pose of the deflected swing.
    return { move: m, frame: p ? Math.min(p.totalFrames - 1, p.activeEnd + 3) : 0 };
  }
  return { move: null, frame: 0 };
}
