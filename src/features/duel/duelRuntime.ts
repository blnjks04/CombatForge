/**
 * Real-time driver around the pure duel engine: one runtime per app (the Duel Arena tab), a
 * fixed-timestep accumulator fed by requestAnimationFrame, the autoplay bot, input queueing and a
 * small zustand store with throttled HUD snapshots (the 3D scene reads the engine directly).
 */
import { create } from 'zustand';
import type { EnemyAttackPattern, MoveData, Vec3 } from '../../types/combat';
import {
  DUEL_FPS,
  type DuelAction,
  type DuelConfig,
  type DuelEngine,
  type DuelInput,
  type DuelLogEntry,
  type DuelTelemetry,
  type PlayerPhase,
  createDuel,
  getDuelTelemetry,
  getEnemyAttack,
  getPlayerMove,
  getPlayerPhase,
  isPlayerInvulnerable,
  stepDuel,
} from './duelEngine';
import { type DuelBot, botInput, createBot } from './duelBot';
import { type DuelEvent, publishDuelEvents } from './duelEvents';
import { type PatternPhase, isInParryWindow } from './patternMath';
import { hasWindowAtFrame } from '../../lib/combatMath';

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
    state: 'idle' | 'move' | 'hitstun' | 'dead';
    moveName: string | null;
    moveFrame: number;
    moveTotal: number;
    phase: PlayerPhase;
    invulnerable: boolean;
    armored: boolean;
    buffer: { action: DuelAction; framesLeft: number } | null;
  };
  enemy: {
    hp: number;
    maxHp: number;
    poise: number;
    maxPoise: number;
    ai: 'approach' | 'attack' | 'parried' | 'stagger' | 'dead';
    phase: 1 | 2;
    pattern: EnemyAttackPattern | null;
    patternFrame: number;
    patternPhase: PatternPhase | 'none';
    inParryWindow: boolean;
    stunLeft: number;
  };
}

export function snapshotHud(d: DuelEngine): DuelHud {
  const s = d.state;
  const pm = getPlayerMove(d);
  const atk = getEnemyAttack(d);
  const a = s.player.action;
  const ai = s.enemy.ai;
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
    },
    enemy: {
      hp: s.enemy.hp,
      maxHp: s.enemy.maxHp,
      poise: s.enemy.poise,
      maxPoise: s.enemy.maxPoise,
      ai: ai.kind,
      phase: s.enemy.phase,
      pattern: atk?.pattern ?? null,
      patternFrame: atk?.frame ?? 0,
      patternPhase: atk?.phase ?? 'none',
      inParryWindow: !!atk && isInParryWindow(atk.pattern, atk.frame),
      stunLeft: ai.kind === 'parried' || ai.kind === 'stagger' ? ai.total - ai.frame : 0,
    },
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
}));

// ----------------------------------------------------------------------------- runtime singleton

interface Runtime {
  engine: DuelEngine | null;
  config: DuelConfig | null;
  bot: DuelBot | null;
  pending: DuelInput;
  acc: number;
  lastHud: number;
  lastTelemetry: number;
  lastLogId: number;
  fx: DuelFx[];
  fxId: number;
}

const rt: Runtime = {
  engine: null,
  config: null,
  bot: null,
  pending: {},
  acc: 0,
  lastHud: 0,
  lastTelemetry: 0,
  lastLogId: 0,
  fx: [],
  fxId: 0,
};

/** Current engine (the 3D scene reads it every animation frame; never mutate it from the UI). */
export function getDuelEngine(): DuelEngine | null {
  return rt.engine;
}

/** Recent visual effects (last ~24). */
export function getDuelFx(): readonly DuelFx[] {
  return rt.fx;
}

const FX_TYPES = new Set<DuelEvent['type']>(['hit', 'perfect_parry', 'parry', 'player_hurt', 'evade', 'enemy_stagger', 'ko', 'death']);

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function makeBot(): DuelBot {
  const ui = useDuelStore.getState();
  return createBot({ accuracy: ui.botAccuracy, seed: ui.seed * 7919 + 13 });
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
  rt.engine = createDuel({ ...config, seed: ui.seed });
  rt.bot = ui.autoplay ? makeBot() : null;
  rt.pending = {};
  rt.acc = 0;
  rt.lastLogId = 0;
  rt.lastHud = 0;
  rt.lastTelemetry = 0;
  rt.fx = [];
  useDuelStore.setState({ status: 'idle', log: [], stale: false, hud: snapshotHud(rt.engine), telemetry: report ?? getDuelTelemetry(rt.engine) });
}

/** Drops the current fight and restores the default UI settings (tests / new project). */
export function resetDuelRuntime(): void {
  Object.assign(rt, { engine: null, config: null, bot: null, pending: {}, acc: 0, lastHud: 0, lastTelemetry: 0, lastLogId: 0, fx: [] });
  useDuelStore.setState({ status: 'idle', autoplay: false, botAccuracy: 0.9, speed: 1, seed: 1, hud: null, log: [], telemetry: null, stale: false });
}

/** Re-creates the idle fight when data changed; marks a started fight as stale instead. */
export function syncDuelConfig(config: DuelConfig): void {
  const cur = rt.config;
  const same = !!cur && cur.weapon === config.weapon && cur.enemy === config.enemy && cur.player === config.player;
  if (same && rt.engine) return;
  const status = useDuelStore.getState().status;
  if (!rt.engine || status === 'idle') resetDuel(config);
  else {
    // The started fight keeps the data it was created with; the next reset / restart uses the new data.
    rt.config = config;
    useDuelStore.setState({ stale: true });
  }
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

/** Queues a press for the next simulated step (ignored unless running, and while autoplay plays). */
export function queueDuelInput(action: DuelAction): boolean {
  const ui = useDuelStore.getState();
  if (ui.status !== 'running' || ui.autoplay || !rt.engine) return false;
  rt.pending[action] = true;
  return true;
}

function simulate(steps: number): void {
  const d = rt.engine;
  if (!d) return;
  for (let i = 0; i < steps && d.state.status === 'running'; i++) {
    const input: DuelInput = rt.bot ? botInput(rt.bot, d) : rt.pending;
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
  rt.acc += dt * ui.speed * DUEL_FPS;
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

/** Pattern-synthesised move of the current enemy attack (for the 3D pose). */
export function getEnemyPoseSource(d: DuelEngine): { move: MoveData | null; frame: number } {
  const ai = d.state.enemy.ai;
  if (ai.kind === 'attack') return { move: d.patternMoves.get(ai.patternId) ?? null, frame: ai.frame };
  if (ai.kind === 'parried') {
    const m = d.patternMoves.get(ai.patternId) ?? null;
    const p = d.patternById.get(ai.patternId);
    // Hold the follow-through pose of the deflected swing.
    return { move: m, frame: p ? Math.min(p.totalFrames - 1, p.activeEnd + 3) : 0 };
  }
  return { move: null, frame: 0 };
}
