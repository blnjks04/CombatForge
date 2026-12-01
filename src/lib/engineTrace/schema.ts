/**
 * Engine trace format `combatforge.trace.v1` (Phase 5 contract, see docs/phase5-contract.md §4).
 *
 * The Unreal plugin (`unreal/CombatForge`) WRITES this file, the studio (`src/lib/engineTrace`) READS it and compares it
 * with what `buildFeelTimeline` / `classifyLink` predict. One JSON object per line (JSON Lines, UTF-8, `\n`), file
 * extension `.cftrace.jsonl`. The first line is the header; every other line is one event, in tick order.
 *
 * Tick = one step of the engine's fixed 60 Hz combat clock (ARCHITECTURE §11.2 "tick"). Tick numbers count from the
 * start of the trace and are integers. `t` is engine real time in seconds since the trace started (diagnostics only:
 * every comparison is done on ticks).
 *
 * An **execution** is one run of one move by one actor, identified by (`actor`, `exec`); `exec` is an integer that the
 * actor increments each time it starts a move. Every event of an execution carries both.
 *
 * Types only: no logic in this file. It is frozen for Phase 5-1 (ask the orchestrator to change it); additive
 * optional fields are allowed and must be ignored by readers that do not know them.
 */

export const ENGINE_TRACE_FORMAT = 'combatforge.trace.v1';
export const ENGINE_TRACE_EXTENSION = '.cftrace.jsonl';

export interface TraceHeader {
  type: 'header';
  format: typeof ENGINE_TRACE_FORMAT;
  /** e.g. "UE 5.7.1". */
  engine: string;
  /** Combat clock rate. Must be 60. */
  tickRate: number;
  /** `exportId` of the CombatForge data the engine had loaded (the UE data file carries it). Detects stale data. */
  exportId?: string;
  /** Free text: map / test script name. */
  scenario?: string;
  /** ISO 8601. */
  startedAt?: string;
}

interface TraceEventBase {
  /** Combat-clock tick (integer, 60 Hz, since trace start). */
  tick: number;
  /** Engine real time in seconds since trace start. */
  t: number;
  /** Stable id of the actor running the move (attacker). */
  actor: string;
  /** Execution counter of that actor. */
  exec: number;
}

/** The tick that shows frame 0 of the move. */
export interface TraceMoveStart extends TraceEventBase {
  type: 'move_start';
  moveId: string;
  /**
   * Set when the move was entered through a combo link: the previous execution, the link taken and the SOURCE frame
   * that was replaced by this move's frame 0 (ARCHITECTURE §11.2 "link transition").
   */
  from?: { exec: number; moveId: string; linkId: string; frame: number };
}

/** A hitbox touched a victim: the first tick whose move clock is >= `frame` (§11.2 "contact tick T"). */
export interface TraceContact extends TraceEventBase {
  type: 'contact';
  moveId: string;
  /** Move frame F of the contact (integer). */
  frame: number;
  hitboxId: string;
  victim: string;
  blocked: boolean;
  /**
   * Optional (additive, geometry runs): the victim hurtbox the hit landed on; when several overlap on the contact frame
   * the one with the highest damageMultiplier wins (G8). Compared with the studio's geometric prediction when present.
   */
  hurtboxId?: string;
}

/**
 * A hitstop finished. Emitted once per stop and side, on the first tick that is no longer stopped
 * (attacker freeze: T + N_a + 1; victim: T + N_v + 1). `heldTicks` is what the engine actually held, measured by the
 * plugin (attacker: N_a; victim: N_v), after `FeelOptions.hitstopScale`.
 */
export interface TraceHitstopEnd extends TraceEventBase {
  type: 'hitstop_end';
  side: 'attacker' | 'victim';
  /** The stopped actor (= `actor` for the attacker side, the victim's id for the victim side). */
  subject: string;
  /** Tick of the contact that started (or last extended) this stop. */
  contactTick: number;
  /**
   * Tick of the contact that STARTED this stop (differs from `contactTick` only when a later contact extended it).
   * `heldTicks = tick - startTick - 1`. Optional: absent means `startTick = contactTick`.
   */
  startTick?: number;
  heldTicks: number;
  mode: 'freeze' | 'slow';
}

/** The victim's first actionable tick after a contact (§11.2 "victim": T + N_v + S + 1, plus get-up when any). */
export interface TraceVictimActionable extends TraceEventBase {
  type: 'victim_actionable';
  victim: string;
  contactTick: number;
  /** Reaction that was played ('none' | 'flinch' | 'stagger' | 'launch' | 'knockdown' | 'blockstun'). */
  reaction: string;
}

/** A feedback cue fired. */
export interface TraceCue extends TraceEventBase {
  type: 'cue';
  moveId: string;
  cueId: string;
  cueType: string;
  trigger: 'frame' | 'on_hit' | 'on_whiff' | 'on_block';
}

/**
 * The execution is over. `frame` = last move frame that was shown. `finished` = ran to its last frame,
 * `cancelled` = replaced through a link / cancel window (the next `move_start` carries `from`), `interrupted` = the
 * actor was hit or the ability was ended from outside.
 */
export interface TraceMoveEnd extends TraceEventBase {
  type: 'move_end';
  moveId: string;
  frame: number;
  reason: 'finished' | 'cancelled' | 'interrupted';
}

/** Optional, verbose: the move clock on every tick (float frame). Readers must not require it. */
export interface TraceFrameSample extends TraceEventBase {
  type: 'frame';
  frame: number;
  /** Global time scale on this tick (slow-mo), 1 when none. */
  timeScale?: number;
}

export type TraceEvent =
  | TraceMoveStart
  | TraceContact
  | TraceHitstopEnd
  | TraceVictimActionable
  | TraceCue
  | TraceMoveEnd
  | TraceFrameSample;

export type TraceLine = TraceHeader | TraceEvent;

export interface EngineTrace {
  header: TraceHeader;
  events: TraceEvent[];
}

/**
 * Scenario format `combatforge.scenario.v1`: a scripted run that both sides can execute without a person — the plugin's
 * headless runner plays it in the engine and writes a trace, the studio generates the trace it predicts for the same
 * script. One attacker (`actor` "player") and at most one victim ("dummy").
 *
 * `steps[0]` starts on tick 0. Every later step is entered from the previous one through `linkId`, at the earliest tick
 * the link can be taken under the hit state of the previous execution (§11.2 "link / true combo": transition frame
 * c = max(link start, F + 1) once a contact happened, else the link start; a link whose condition never holds ends the
 * scenario with an error). The last step runs to its last frame, and the run ends when every pending cue has fired and
 * the victim is actionable again.
 */
export const TRACE_SCENARIO_FORMAT = 'combatforge.scenario.v1';

export interface TraceScenario {
  format: typeof TRACE_SCENARIO_FORMAT;
  name: string;
  /** `exportId` of the data this scenario was written for. */
  exportId?: string;
  victim: {
    /** `hit` = takes every hit, `block` = guards every hit, `absent` = nobody there (every move whiffs). */
    mode: 'hit' | 'block' | 'absent';
    /** Distance in front of the attacker at tick 0, meters. Default 1.6 (the studio's training dummy). */
    distanceMeters?: number;
    /** Offset to the attacker's right, meters. Default 0. */
    lateralMeters?: number;
    /**
     * Optional (additive): `geometry` contacts are tested against this enemy's authored hurtboxes instead of the default
     * body capsule (G2; the compiled UE data carries enemy hurtboxes, the plugin's runner uses them too). The victim's
     * hurtbox windows do not apply: the dummy performs no move.
     */
    enemyId?: string;
  };
  /**
   * `forced`: contacts are injected at the frames the studio predicts (`predictContacts`: first frame of each hitbox),
   * no geometry involved — this isolates the timing rules. `geometry`: the engine's own overlap tests decide.
   */
  contacts: 'forced' | 'geometry';
  steps: { moveId: string; linkId?: string }[];
}
