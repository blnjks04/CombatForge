/**
 * Types of the pipeline gate (Phase 5, docs/AI_PIPELINE.md): one "is it done?" verdict for a weapon (or some of its
 * routes) over the three machine criteria of docs/intent/ai-agent-pipeline.md, and the ordered list of next actions.
 */
import type { HitReactionType } from '../../types/combat';
import type { EngineTrace, TraceScenario } from '../engineTrace';
import type { TraceProblem } from '../engineTrace/parse';

export type Severity = 'error' | 'warning' | 'info';

/**
 * Order in which next actions are applied. One round applies every action of the FIRST stage that has any, then runs
 * the gate again: a later stage is computed on values an earlier stage may still change (a link gap depends on the
 * target's startup and both hitstops; hit confirm depends on the attacker hitstop; cue frames follow the contact).
 */
export const STAGES = ['structure', 'frames', 'hitstop', 'windows', 'reaction', 'route', 'cues', 'engine'] as const;
export type Stage = (typeof STAGES)[number];

export const STAGE_DOC: Record<Stage, string> = {
  structure: 'data that must exist before any number means something: moves, hitboxes, links, an authored hit reaction / hitstop, validator errors without an automatic fix',
  frames: 'phase lengths (startup, active, recovery) under the total, real-time, block-advantage and 30 fps constraints',
  hitstop: 'attacker / victim hitstop and hit shake, with the victim ≥ attacker split and the route escalation',
  windows: 'cancel windows: hit-confirm length, cancels before the contact, a cancel in a long recovery',
  reaction: 'hitstun (range, advantage on hit, TRUE COMBO into the next hit), blockstun (range, advantage on block), knockback, reaction type',
  route: 'damage escalation and route tempo',
  cues: 'feedback cues: swing before the contact, on_hit impact, camera shake, finisher accents, intensities',
  engine: 'export, run the route scenarios in Unreal, give the traces to the gate',
};

/** A ready-made call of an ordinary edit tool. `null` on an action = it needs judgement (read `hint`). */
export interface ToolCall {
  tool: string;
  args: Record<string, unknown>;
}

export interface NextAction {
  /** 1-based position in the list. */
  step: number;
  stage: Stage;
  /** Stable key: `<moveId>:<field>` (or `<routeId>:...` / `engine:<routeId>`); one action per key. */
  key: string;
  moveId?: string;
  routeId?: string;
  /** The authored field (MoveData path) or the thing to do. */
  field: string;
  current: number | string | null;
  target: number | string | null;
  /** "+11", "−3", "set knockdown", "add sfx_swing @17", ... */
  change: string;
  /** Which checks ask for it (baseline metric / route metric / checklist rule / validator code), with their numbers. */
  because: string[];
  /** One line for the agent: what and why (the source hints, merged). */
  hint: string;
  /** Constraints on this field that cannot be met together with the others (the value honours the earlier ones). */
  unmet?: string[];
  apply: ToolCall | null;
}

export interface BaselineCriterion {
  pass: boolean;
  profileId: string;
  intensity: number;
  tempo: number;
  /** Attack moves of the scope per verdict (movement moves are `n/a` and do not count). */
  moves: { pass: number; fail: number; incomplete: number; na: number };
  routes: { pass: number; fail: number; incomplete: number; na: number };
  /** Failing + missing metrics over moves and routes. */
  failingMetrics: number;
  missingMetrics: number;
  /** One line per failing / missing metric: "mv_x hitstun 14f [16, 40] → +2". */
  issues: string[];
  /** Brief checks (attack count, ending reaction per route), when a brief was given. */
  brief: { checked: boolean; ok: boolean; problems: string[] };
  /** Why the criterion cannot pass regardless of the metrics (nothing to evaluate, a route without attacks, ...). */
  blockers: string[];
}

export interface RulesCriterion {
  pass: boolean;
  /** Issues at or above this severity are violations (default info = everything the validator and checklist say). */
  threshold: Severity;
  validator: { error: number; warning: number; info: number; violations: number; outOfScope: number };
  checklist: { error: number; warning: number; info: number; violations: number };
  /** Checklist rules that ran headlessly, and those that cannot run here (with the reason). */
  rulesRun: string[];
  rulesNotRun: { rule: string; why: string }[];
  /** One line per violation: "[warning] checklist recovery_no_cancel mv_x: 후딜 29–72f (44f)". */
  issues: string[];
}

/** Timing (rule conformance) of a unit: the best forced or geometry run of its moves. */
export type EngineTimingStatus = 'verified' | 'not_run' | 'stale' | 'mismatch' | 'stand_in' | 'not_verified';

/**
 * Placement of a unit: the best `geometry` run of its moves. verified = the engine's contacts equal the studio's
 * geometric prediction AND every hit the route schedules lands; misses = both agree but a hit does not land (change the
 * data or the spacing); differs = the engine's contacts are not the studio's (plugin / convention problem, not tuning);
 * not_predictable = a bone / socket hitbox the studio cannot place without the rig.
 */
export type EnginePlacementStatus = 'verified' | 'not_run' | 'stale' | 'differs' | 'misses' | 'not_predictable' | 'stand_in' | 'not_verified';

/**
 * Overall: `verified` needs timing AND placement verified (unless `requirePlacement: false`). `timing_only` = the
 * timing is verified but no geometry run shows the hits landing in the engine; `placement_mismatch`, `misses`,
 * `not_predictable` = the placement status of a unit whose timing is verified.
 */
export type EngineUnitStatus =
  | 'verified'
  | 'not_run'
  | 'stale'
  | 'mismatch'
  | 'stand_in'
  | 'not_verified'
  | 'timing_only'
  | 'placement_mismatch'
  | 'misses'
  | 'not_predictable';

/** A hit of the unit that does not land in the geometry run, and the smallest forward hitbox shift that makes it land. */
export interface EngineMiss {
  step: number;
  moveId: string;
  hitboxId: string;
  /** Closest approach (studio separation, m) and its frame. */
  closest: { frame: number; distance: number } | null;
  /** Dummy distance / lateral offset of the run (m). */
  distanceMeters: number;
  lateralMeters: number;
  /** Smallest forward shift of the hitbox (m, 0.01 steps, up to 2 m) with which the studio's hit test lands; null = none. */
  forwardFixMeters: number | null;
  /** The hitbox's current position (root space, m). */
  position: [number, number, number] | null;
}

export interface EngineUnit {
  /** A stored route of the scope, or a single attack move that no route of the scope contains. */
  kind: 'route' | 'move';
  id: string;
  moveIds: string[];
  status: EngineUnitStatus;
  timing: EngineTimingStatus;
  placement: EnginePlacementStatus;
  /** Which trace decided the timing status (label / path given by the caller). */
  trace?: string;
  /** Which geometry trace decided the placement status. */
  placementTrace?: string;
  failedChecks?: number;
  /** The biggest failed checks: "exec 1 mv_x victim_actionable_tick expected 57 actual 58". */
  worst?: string[];
  /** Placement: contact differences with their distances (differs), or one line per hit that misses (misses). */
  placementDetail?: string[];
  /** Hits that do not land in the geometry run (placement `misses`). */
  misses?: EngineMiss[];
  /**
   * The studio's own geometric prediction of the unit at the default spacing (1.6 m, default body), computed when the
   * placement is not verified yet: `misses` means a geometry run cannot show the hits landing either (fix the reach first).
   */
  studioPlacement?: 'lands' | 'misses' | 'not_predictable';
  studioMisses?: EngineMiss[];
  note?: string;
}

export interface EngineCriterion {
  pass: boolean;
  status: 'verified' | 'not_verified';
  expectedExportId: string | null;
  units: EngineUnit[];
  /** Per trace given: what it covered and its comparison verdict. */
  traces: {
    label: string;
    moveIds: string[];
    victim: string;
    contacts: string;
    ok: boolean;
    rulesOk: boolean;
    /** Contacts equal the expectation (forced: the injected ones; geometry: the studio's geometric prediction). */
    contactsOk: boolean;
    stale: boolean;
    standIn: boolean;
    exportId: string | null;
    failedChecks: number;
    /** Geometry runs: dummy distance / lateral offset (m). */
    distanceMeters?: number;
    lateralMeters?: number;
  }[];
  /** Placement is required for `verified` (default true: a route whose hits were never seen landing in the engine is not done). */
  requirePlacement: boolean;
  /** True when at least one unit is verified only by the studio's own prediction (allowStandIn). */
  standIn: boolean;
  /** What "placement verified" does not cover (the scenario model of G1-G13 that both sides share). */
  notJudged: string[];
  note: string;
}

export interface GateResult {
  weaponId: string;
  weaponName: string;
  scope: { routeIds: string[]; moveIds: string[]; attackMoveIds: string[] };
  /** All three machine criteria pass. */
  done: boolean;
  /** Criterion 4 may start: done, and the engine evidence is a real engine recording (not the studio's stand-in). */
  readyForPerson: boolean;
  criteria: { baseline: BaselineCriterion; rules: RulesCriterion; engine: EngineCriterion };
  /** How contacts were decided for criteria 1 and 2 (and what the engine check means). */
  basis: string;
  /** First stage that has actions (apply all of them, then run the gate again); null when done. */
  nextStage: Stage | null;
  nextActions: NextAction[];
  /** Things the gate cannot turn into an action (no lever, constraints that cannot all hold). */
  stuck: string[];
  /** Totals: violations of criteria 1 + 2 (failing + missing baseline metrics, rule violations). */
  remaining: { baseline: number; rules: number; engineUnits: number };
}

export interface GateTraceInput {
  trace: EngineTrace;
  scenario?: TraceScenario | null;
  /** Shown in the result (a file path, a name). */
  label?: string;
  lines?: Map<import('../engineTrace').TraceEvent, number>;
  parseProblems?: TraceProblem[];
}

export interface GateBrief {
  /** Attacks every route of the scope must contain. */
  hits?: number;
  /** Reaction type of each route's last attack. */
  ending?: HitReactionType;
}

export interface GateOptions {
  weaponId: string;
  /** Limit the scope to these routes (and their moves). Default: the weapon's routes and all its moves. */
  routeIds?: string[];
  /** Validator / checklist issues at or above this severity are violations. Default 'info' (strict). */
  threshold?: Severity;
  /** Human reaction time for hit confirm (validator, checklist, baseline). Default 13. */
  humanReactionFrames?: number;
  brief?: GateBrief;
  engine?: {
    /** exportId of the current data (the UE export of this project). null = cannot tell stale data: nothing verifies. */
    expectedExportId?: string | null;
    traces?: GateTraceInput[];
    /** Accept the studio's own predicted trace as engine evidence (tests / dry runs). readyForPerson stays false. */
    allowStandIn?: boolean;
    toleranceTicks?: number;
    /**
     * Default true: a unit is verified only when a `geometry` run shows its hits landing where the studio predicts
     * (placement) besides the timing. false = timing only (forced runs suffice); the placement is still reported.
     */
    requirePlacement?: boolean;
  };
}
