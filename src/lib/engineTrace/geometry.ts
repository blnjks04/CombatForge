/**
 * Studio-side GEOMETRIC contact prediction for a scenario (`contacts: "geometry"`): which hitbox touches the dummy on
 * which move frame, or that it misses and by how much. It answers "does the hit land where the studio says?" with the
 * hit test the Studio viewport and the Duel use (`createStudioHitTest`, features/viewport3d/studioHits), so step 0
 * until its first contact is what the viewport shows for that move.
 *
 * Space: the studio's three.js axes, meters, origin = the attacker's root at tick 0, +Z = its facing, +Y up, the
 * attacker's right = −X (ARCHITECTURE §10.2; UE X = studio z, UE Y = −studio x). The conventions are G1–G13 of
 * docs/phase5-contract.md §4.2, pinned for both sides (this file and the Unreal plugin's FCFScenarioRunner);
 * `GEOMETRY_CONVENTIONS` lists them one line each:
 * - G1 / G12: dummy root on the ground at `[−lateralMeters, 0, distanceMeters]` (default 1.6 / 0, `dummyPlacementFromLab`),
 *   facing the attacker's tick-0 root (yaw 180 straight ahead); that yaw holds for the whole scenario.
 * - G2: the default body capsule (radius 0.35, height 1.8, feet on the ground), or `victim.enemyId`'s authored
 *   hurtboxes; hurtbox windows do not apply (the dummy performs no move).
 * - G3 / G10 / G11: hitboxes follow the step's root transform: authored root motion plus targeting (tracking turn, warp,
 *   `getRootSampler` = lib/targeting) toward the victim's root on the step's move_start tick, fixed for the step. Step 0
 *   faces forward as placed; a later step without targeting turns to face that point, with targeting it keeps the
 *   carried facing and tracks.
 * - G4 / G13: the victim moves on every tick: its root is the tick-0 placement plus the feel timeline's victim
 *   displacement after that tick's advance (knockback along the attacker's facing at the contact after the victim
 *   hitstop, eased over knockbackFrames, launch arc), one victim state for the whole scenario (as the plugin's sim):
 *   every contact restarts it from the current offset and height, and it advances by the global time scale of the
 *   execution running on that tick, through hand-overs.
 * - G5: forward simulation. Move frame f is tested on the tick that first shows f (the move clock of the execution
 *   under the contacts so far, `predictExecution`), against the victim on that tick; discrete per shown frame, no
 *   sweep; a hitbox lands at most once per execution, on its first overlapping frame; the weak point wins (G8).
 * - G6: step k+1 starts where step k's root stood on its last shown frame (c − 1, the move_end frame).
 * - G7: bone / socket hitboxes are tested in root space and flagged `predictable: false`.
 * - G9: a hitbox that grazes within 1 mm of touching or missing on its deciding frame is `marginal` (a warning).
 * Checked against the plugin: unreal/Fixtures/feel_showcase/*_geometry goldens and the -GeometryTest cases
 * (geometry.cfgeomtest.json: roots within 0.01 cm / 0.01 deg per shown frame), geometry.test.ts.
 */
import type { CombatProject, ComboLink, FeelOptions, HitReaction, HitboxVolume, HurtboxVolume, MoveData, Vec3 } from '../../types/combat';
import { clamp, getAttachBone, lastFrame } from '../combatMath';
import { ROOT_BONE } from '../constants';
import type { ContactEvent } from '../feelTimeline';
import { resolveHitReaction, resolveHitstop } from '../hitFeel';
import { applyEasing, evaluateRootMotion } from '../../features/feel/rootMotion';
import { resolveHurtboxes, testHitboxAgainstHurtboxes, type HurtboxPlacement } from '../hurtbox';
import { bearingDeg } from '../targeting';
import { dummyPlacementFromLab, legacyHitEnv, type StudioHitEnv } from '../../features/viewport3d/studioEnv';
import { computeHitAnalysis, createStudioHitTest } from '../../features/viewport3d/studioHits';
import { getRootSampler, hasRootTransform, withRootSampler } from '../../features/viewport3d/rootMotionFrame';
import { hitboxInFrame } from '../../features/viewport3d/gizmoMath';
import { predictExecution, predictTransition, type CarriedStop, type PredictedExecution } from './predict';
import type { TraceScenario } from './schema';

/** A root on the ground: position (m) and facing yaw (deg, + = right of +Z), in the attacker's tick-0 space. */
export interface GeometryPose {
  position: Vec3;
  yawDeg: number;
}

export interface HitboxGeometry {
  hitboxId: string;
  startFrame: number;
  endFrame: number;
  /** Bone / socket the hitbox is attached to (set = not predictable without the rig; tested in root space). */
  attachBone?: string;
  predictable: boolean;
  /** First overlapping frame of the window (before any link cut), null = misses. */
  contactFrame: number | null;
  /** Hurtbox the hit lands on (the weak point wins), when it lands. */
  hurtboxId?: string;
  /** Surface separation (m) per move frame of the window, on the tick that shows it (absolute): <= 0 overlaps. */
  distances: { frame: number; tick: number; distance: number }[];
  /** Smallest separation over the window (the closest approach of a miss), null when the window is empty. */
  closest: { frame: number; distance: number } | null;
  /** G9: within 1 mm of touching / missing on the deciding frame; `gap` = the separation there (m). */
  marginal?: { frame: number; gap: number };
  /**
   * G8 not judged: on the contact frame several hurtboxes with the same (highest) damageMultiplier overlap and one of
   * those pairs is box vs box, where the plugin's tie-break separation is not exact (0 / 1): the hurtbox the engine
   * names may differ. The overlapping tied hurtbox ids.
   */
  hurtboxTie?: string[];
}

export interface StepGeometry {
  step: number;
  moveId: string;
  /** Absolute tick of the step's frame 0 (its move_start). */
  startTick: number;
  attacker: GeometryPose;
  /** The victim on the step's move_start tick (tick-0 space). */
  victim: GeometryPose;
  /** The victim in this step's frame-0 space on its move_start tick (= the targeting point of G10). */
  placement: HurtboxPlacement;
  /** The victim (step frame-0 space) on the tick each tested move frame is shown. */
  victimAt: { frame: number; tick: number; position: Vec3 }[];
  /** Geometric contacts of the whole move (first overlapping frame per hitbox), before any link cut. */
  contacts: ContactEvent[];
  hitboxes: HitboxGeometry[];
  /** Transition frame c into the next step under the geometric contacts; null for the last step (or no next step). */
  transitionFrame: number | null;
}

export interface GeometryProblem {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  step?: number;
}

export interface ScenarioGeometry {
  /** False when the chain cannot be played under the geometric contacts (a link needs a hit that misses). */
  ok: boolean;
  /** 'default' (body capsule) or the enemy id whose hurtboxes were used. */
  hurtboxes: string;
  steps: StepGeometry[];
  /** Per step: the prediction the trace is assembled from (same order as `steps`). */
  predictions: PredictedExecution[];
  problems: GeometryProblem[];
  /** Hitboxes the studio cannot place without the rig. */
  unpredictable: { step: number; moveId: string; hitboxId: string; attachBone: string }[];
}

/** G1–G13 (docs/phase5-contract.md §4.2), one line each (reported by the tools and the docs). */
export const GEOMETRY_CONVENTIONS: readonly string[] = [
  'G1 tick 0: attacker root at the origin facing forward; dummy root on the ground distanceMeters ahead / lateralMeters right (default 1.6 m / 0), facing the attacker\'s tick-0 root',
  'G2 hurtboxes: the default body capsule (r 0.35 m, h 1.8 m, feet on the ground) or victim.enemyId\'s authored hurtboxes; hurtbox windows do not apply',
  'G3 hitboxes follow the step\'s root transform: root motion plus targeting (tracking turn, warp) as lib/targeting computes it',
  'G4 the victim moves every tick by the feel timeline\'s hit-reaction displacement (knockback after the victim hitstop, launch), one state through the whole scenario, restarted from its current offset and height by every contact',
  'G5 move frame f is tested on the tick that first shows f, against the victim on that tick (forward simulation; no sweep); a hitbox lands once per execution',
  'G6 the next step starts at the root of the previous one\'s last shown frame (c - 1)',
  'G7 bone / socket hitboxes are tested in root space and flagged not predictable without the rig',
  'G8 when several hurtboxes overlap, the highest damageMultiplier wins (contact.hurtboxId)',
  'G9 contact frames must be equal; a hitbox within 1 mm of touching / missing on its deciding frame is marginal (a one-frame difference there is marginal_placement)',
  'G10 targeting point = the victim\'s root on the step\'s move_start tick, fixed for the step',
  'G11 step 0 never turns at tick 0; a later step without targeting turns to face the G10 point, with targeting it keeps the carried facing',
  'G12 the victim keeps its tick-0 yaw',
  'G13 a frame shown on tick t uses the feel timeline\'s victim offset for tick t',
];

/** G9: separation within this of 0 on the deciding frame = marginal (m). */
export const MARGINAL_METERS = 0.001;

const DEG = Math.PI / 180;
const nz = (v: number) => v + 0;

/** Rotates a horizontal displacement from a frame facing `yawDeg` into the frame facing 0 (three.js rotateY(−yaw)). */
function rotate(yawDeg: number, v: Vec3): Vec3 {
  if (yawDeg === 0) return [v[0], v[1], v[2]];
  const c = Math.cos(yawDeg * DEG);
  const s = Math.sin(yawDeg * DEG);
  return [nz(v[0] * c - v[2] * s), v[1], nz(v[0] * s + v[2] * c)];
}

/** `p` (tick-0 space) in the frame of `origin`. */
function toLocal(origin: GeometryPose, p: Vec3): Vec3 {
  const d: Vec3 = [p[0] - origin.position[0], p[1] - origin.position[1], p[2] - origin.position[2]];
  return rotate(-origin.yawDeg, d);
}

const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const r6 = (v: number) => Math.round(v * 1e6) / 1e6 + 0;

/** Hurtboxes of the scenario's victim: `enemyId`'s authored volumes, else the default body. */
export function scenarioHurtboxes(project: Pick<CombatProject, 'enemies'>, scenario: Pick<TraceScenario, 'victim'>): { id: string; volumes: HurtboxVolume[] } | null {
  const enemyId = scenario.victim.enemyId;
  if (!enemyId) return { id: 'default', volumes: resolveHurtboxes(undefined) };
  const enemy = (project.enemies ?? []).find((e) => e.id === enemyId);
  if (!enemy) return null;
  return { id: enemy.id, volumes: resolveHurtboxes(enemy.hurtboxes) };
}

/** The dummy's pose at tick 0 (the Lab dummy settings for the scenario's distance / lateral offset). */
export function scenarioDummyPose(scenario: Pick<TraceScenario, 'victim'>): GeometryPose {
  const p = dummyPlacementFromLab({ distance: scenario.victim.distanceMeters ?? 1.6, lateralOffset: scenario.victim.lateralMeters ?? 0 });
  return { position: [...p.position] as Vec3, yawDeg: p.yawDeg ?? 0 };
}

/**
 * The viewport's view of one move against a dummy that stays at `placement` (the step's frame-0 space): its hit
 * analysis (60 Hz, root transform incl. targeting toward the dummy) plus the per-frame separation of every hitbox.
 * This is what the Studio viewport shows; the scenario prediction (`predictScenarioGeometry`) additionally moves the
 * dummy after each contact (G4).
 */
export function moveGeometry(move: MoveData, hurtboxes: HurtboxVolume[], placement: HurtboxPlacement, blocked: boolean): { contacts: ContactEvent[]; hitboxes: HitboxGeometry[] } {
  const env: StudioHitEnv = { ...legacyHitEnv(), hurtboxes, placement, blocked };
  const target = placement.position;
  const sampler = hasRootTransform(move, target) ? getRootSampler(move, target) : null;
  const frames = withRootSampler(undefined, sampler);
  const analysis = computeHitAnalysis(move, {}, frames, env);
  const test = createStudioHitTest(env);
  const last = lastFrame(move);
  const hitboxes: HitboxGeometry[] = move.hitboxes.map((hb: HitboxVolume) => {
    const start = Math.max(0, Math.round(hb.startFrame));
    const end = Math.min(Math.round(hb.endFrame), Math.floor(last));
    const at = frames?.(hb);
    const distances: HitboxGeometry['distances'] = [];
    for (let f = start; f <= end; f++) {
      const m = at ? at(f) : null;
      distances.push({ frame: f, tick: f, distance: r6(test.distance(m ? hitboxInFrame(hb, m) : hb)) });
    }
    const ev = analysis.events.find((e) => e.hitbox.id === hb.id);
    const bone = getAttachBone(hb);
    const h: HitboxGeometry = {
      hitboxId: hb.id,
      startFrame: start,
      endFrame: end,
      ...(bone !== ROOT_BONE ? { attachBone: bone } : {}),
      predictable: bone === ROOT_BONE,
      contactFrame: ev ? ev.contactFrame : null,
      ...(ev?.hurtbox ? { hurtboxId: ev.hurtbox.id } : {}),
      distances,
      closest: closestOf(distances),
    };
    const mg = marginalOf(h);
    return mg ? { ...h, marginal: mg } : h;
  });
  return { contacts: analysis.contacts, hitboxes };
}

function closestOf(d: HitboxGeometry['distances']): HitboxGeometry['closest'] {
  let b: HitboxGeometry['closest'] = null;
  for (const x of d) if (!b || x.distance < b.distance) b = { frame: x.frame, distance: x.distance };
  return b;
}

/**
 * G9: the deciding frame of a hitbox and whether it is within `MARGINAL_METERS` of the other outcome. Lands: the
 * contact frame (penetration under 1 mm) or the frame before it (it missed that frame by under 1 mm). Misses: the
 * closest approach (under 1 mm short).
 */
export function marginalOf(h: Pick<HitboxGeometry, 'contactFrame' | 'distances' | 'closest'>): HitboxGeometry['marginal'] | undefined {
  const at = (f: number) => h.distances.find((d) => d.frame === f)?.distance;
  if (h.contactFrame !== null) {
    const d = at(h.contactFrame);
    if (d !== undefined && d >= -MARGINAL_METERS) return { frame: h.contactFrame, gap: d };
    const before = at(h.contactFrame - 1);
    if (before !== undefined && before <= MARGINAL_METERS) return { frame: h.contactFrame - 1, gap: before };
    return undefined;
  }
  if (h.closest && h.closest.distance <= MARGINAL_METERS) return { frame: h.closest.frame, gap: h.closest.distance };
  return undefined;
}

/** One sentence on a hitbox that misses (or the closest one of a move): where it came closest and by how much. */
export function describeMiss(h: Pick<HitboxGeometry, 'hitboxId' | 'closest'>): string {
  if (!h.closest) return `${h.hitboxId} has no active frame`;
  return `${h.hitboxId} misses: closest ${h.closest.distance.toFixed(3)} m from the hurtbox on frame ${h.closest.frame}`;
}

/**
 * Smallest forward shift (m, steps of `step`, up to `max`) of hitbox `hitboxId`'s position (root space +Z) with which the
 * viewport's hit test lands it against a dummy that stays at `placement`; null when none does. The scenario version,
 * with the moving victim, is `scenarioReachFix` (./scenario.ts).
 */
export function forwardReachFix(
  move: MoveData,
  hitboxId: string,
  hurtboxes: HurtboxVolume[],
  placement: HurtboxPlacement,
  opts: { step?: number; max?: number } = {},
): number | null {
  return searchForwardShift(
    (dz) => {
      const g = moveGeometry(shiftHitbox(move, hitboxId, dz), hurtboxes, placement, false);
      return g.hitboxes.find((h) => h.hitboxId === hitboxId)?.contactFrame !== null;
    },
    opts,
  );
}

/** `move` with hitbox `hitboxId` moved `dz` m forward (root space +Z); the move itself when it has no such hitbox. */
export function shiftHitbox(move: MoveData, hitboxId: string, dz: number): MoveData {
  if (!move.hitboxes.some((h) => h.id === hitboxId)) return move;
  return { ...move, hitboxes: move.hitboxes.map((h) => (h.id === hitboxId ? { ...h, position: [h.position[0], h.position[1], r6(h.position[2] + dz)] } : h)) };
}

/**
 * Smallest shift k·step (k ≥ 1, up to `max`) for which `lands(shift)` holds, null when none does. Scans coarsely
 * (10 steps at a time) and refines inside the first coarse interval that lands.
 */
export function searchForwardShift(lands: (dz: number) => boolean, opts: { step?: number; max?: number } = {}): number | null {
  const step = opts.step ?? 0.01;
  const max = opts.max ?? 2;
  const n = Math.floor(max / step + 1e-9);
  const at = (k: number) => Math.round(k * step * 1e6) / 1e6;
  const coarse = 10;
  let prev = 0;
  for (let k = Math.min(coarse, n); ; k = Math.min(k + coarse, n)) {
    if (lands(at(k))) {
      for (let j = prev + 1; j < k; j++) if (lands(at(j))) return at(j);
      return at(k);
    }
    if (k >= n) return null;
    prev = k;
  }
}

export interface ResolvedGeometryStep {
  move: MoveData;
  /** Link INTO this step (null for step 0). */
  link: ComboLink | null;
}

const EPS = 1e-6;

/**
 * The victim's hit-reaction displacement (G4 / G13), one state for the whole scenario: the feel timeline's victim
 * model (`buildFeelTimeline`: hitstop first, then stun / knockback / launch advance by the global time scale of the
 * tick; a contact restarts the knockback from the current offset along the attacker's facing, the launch arc from the
 * current height) carried across executions the way the plugin's sim carries it. Offsets are in tick-0 space (m).
 */
interface VictimSim {
  hsLeft: number;
  stunTotal: number;
  stunLeft: number;
  stunElapsed: number;
  base: [number, number];
  dir: [number, number];
  kbMeters: number;
  kbFrames: number;
  kbEasing: HitReaction['knockbackEasing'];
  kbElapsed: number;
  y0: number;
  launch: number;
}

interface VictimState {
  /** Last tick advanced to. */
  tick: number;
  v: VictimSim | null;
}

const TL_EPS = 1e-9;

function victimOffset(v: VictimSim | null): Vec3 {
  if (!v) return [0, 0, 0];
  const d = v.kbMeters * applyEasing(clamp(v.kbElapsed / v.kbFrames, 0, 1), v.kbEasing);
  const u = v.stunTotal > 0 ? clamp(v.stunElapsed / v.stunTotal, 0, 1) : 1;
  const y = v.y0 * (1 - u) + 4 * v.launch * u * (1 - u);
  return [nz(v.base[0] + v.dir[0] * d), nz(Math.max(0, y)), nz(v.base[1] + v.dir[1] * d)];
}

/** Advances the victim to tick `to`; `g(t)` = the global time scale of tick t (the feel timeline's step t−1 → t). */
function advanceVictim(s: VictimState, to: number, g: (t: number) => number): void {
  while (s.tick < to) {
    s.tick++;
    const v = s.v;
    if (!v) continue;
    let rem = g(s.tick);
    if (v.hsLeft > TL_EPS) {
      const use = Math.min(rem, v.hsLeft);
      v.hsLeft -= use;
      if (v.hsLeft < TL_EPS) v.hsLeft = 0;
      rem -= use;
    }
    if (rem > TL_EPS) {
      v.stunLeft = Math.max(0, v.stunLeft - rem);
      if (v.stunLeft < TL_EPS) v.stunLeft = 0;
      v.stunElapsed = Math.min(v.stunTotal, v.stunElapsed + rem);
      v.kbElapsed += rem;
    }
  }
}

/** A contact of `move` on the current tick: the reaction restarts from where the victim is (the feel timeline's contact block). */
function hitVictim(s: VictimState, move: MoveData, feel: FeelOptions, attackerYawDeg: number, blocked: boolean): void {
  const cur = victimOffset(s.v);
  const reaction = resolveHitReaction(move);
  const hs = resolveHitstop(move, feel);
  const stun = reaction ? (blocked ? reaction.blockstunFrames : reaction.hitstunFrames) : 0;
  const yaw = attackerYawDeg * DEG;
  s.v = {
    hsLeft: hs.victimFrames,
    stunTotal: reaction ? stun : 0,
    stunLeft: stun,
    stunElapsed: 0,
    base: [cur[0], cur[2]],
    dir: [nz(-Math.sin(yaw)), nz(Math.cos(yaw))],
    kbMeters: reaction ? reaction.knockbackMeters : 0,
    kbFrames: reaction ? Math.max(1, reaction.knockbackFrames) : 1,
    kbEasing: reaction ? reaction.knockbackEasing : 'linear',
    kbElapsed: 0,
    y0: cur[1],
    launch: reaction && !blocked && reaction.type === 'launch' ? reaction.launchHeightMeters : 0,
  };
}

const cloneVictim = (s: VictimState): VictimState => ({ tick: s.tick, v: s.v ? { ...s.v, base: [...s.v.base], dir: [...s.v.dir] } : null });

/** Time scale of relative tick t from a predicted clock (1 outside it). */
const scaleAt = (clock: readonly { tick: number; timeScale: number }[], t: number): number => clock.find((x) => x.tick === t)?.timeScale ?? 1;

/**
 * Plays the scenario's steps with geometric contacts (G1–G13, see the file header). `steps[i].link` enters step i.
 * Returns the contacts, transition frames and per-step predictions; `ok:false` with a `geometry_link_not_taken` error
 * when a link needs a hit that the geometry says misses (the engine's runner fails the same way: "chain_broken").
 */
export function predictScenarioGeometry(
  project: Pick<CombatProject, 'enemies'>,
  scenario: Pick<TraceScenario, 'victim'>,
  steps: readonly ResolvedGeometryStep[],
  feel: FeelOptions,
  opts: { frames?: boolean } = {},
): ScenarioGeometry {
  const problems: GeometryProblem[] = [];
  const hb = scenarioHurtboxes(project, scenario);
  const out: ScenarioGeometry = { ok: true, hurtboxes: hb?.id ?? String(scenario.victim.enemyId), steps: [], predictions: [], problems, unpredictable: [] };
  if (!hb) {
    problems.push({ severity: 'error', code: 'unknown_enemy', message: `victim.enemyId ${scenario.victim.enemyId} is not an enemy of the project` });
    out.ok = false;
    return out;
  }
  const absent = scenario.victim.mode === 'absent';
  const blocked = scenario.victim.mode === 'block';
  const dummy0 = scenarioDummyPose(scenario);
  const victimYaw = dummy0.yawDeg; // G12

  const victim: VictimState = { tick: 0, v: null };
  const victimPos = (s: VictimState): Vec3 => add(dummy0.position, victimOffset(s.v));

  let attacker: GeometryPose = { position: [0, 0, 0], yawDeg: 0 }; // G1 / G11
  let start = 0;
  let carry: CarriedStop | null = null;

  for (let i = 0; i < steps.length; i++) {
    const { move } = steps[i];
    const pose0 = attacker;
    const v0 = victimPos(victim);
    const placement: HurtboxPlacement = { position: toLocal(pose0, v0), yawDeg: nz(victimYaw - pose0.yawDeg) };
    // G10: the targeting point is the victim on this step's move_start tick, fixed for the step
    const target = placement.position;
    const sampler = hasRootTransform(move, target) ? getRootSampler(move, target) : null;
    const framesOf = withRootSampler(undefined, sampler);
    const worldYawAt = (f: number) => pose0.yawDeg + (sampler ? sampler.at(f).yawDeg : evaluateRootMotion(move, f).yawDeg);

    const last = Math.floor(lastFrame(move));
    const boxes = move.hitboxes
      .map((h) => ({ h, start: Math.max(0, Math.round(h.startFrame)), end: Math.min(Math.round(h.endFrame), last), at: framesOf?.(h) }))
      .filter((b) => b.end >= b.start);
    const geo = new Map<string, HitboxGeometry>();
    for (const b of move.hitboxes) {
      const bone = getAttachBone(b);
      geo.set(b.id, {
        hitboxId: b.id,
        startFrame: Math.max(0, Math.round(b.startFrame)),
        endFrame: Math.min(Math.round(b.endFrame), last),
        ...(bone !== ROOT_BONE ? { attachBone: bone } : {}),
        predictable: bone === ROOT_BONE,
        contactFrame: null,
        distances: [],
        closest: null,
      });
    }

    // ---- G5: forward simulation over the shown frames (on a copy of the victim: contacts past the hand-over never happen)
    const atStart = cloneVictim(victim);
    const sim = cloneVictim(victim);
    const contacts: ContactEvent[] = [];
    let clock = predictExecution(move, contacts, { feel, frames: true, carryIn: carry }).frames ?? [];
    const tickOf = (f: number): number => {
      const s = clock.find((x) => x.frame >= f - EPS);
      return s ? s.tick : clock.length ? clock[clock.length - 1].tick : f;
    };
    const victimTrack: StepGeometry['victimAt'] = [];
    const first = boxes.length ? Math.min(...boxes.map((b) => b.start)) : 0;
    const lastTested = boxes.length ? Math.max(...boxes.map((b) => b.end)) : -1;
    for (let f = first; f <= lastTested; f++) {
      const live = boxes.filter((b) => f >= b.start && f <= b.end);
      if (!live.length) continue;
      const t = tickOf(f);
      advanceVictim(sim, start + t, (T) => scaleAt(clock, T - start));
      const vLocal = toLocal(pose0, victimPos(sim));
      victimTrack.push({ frame: f, tick: start + t, position: [r6(vLocal[0]), r6(vLocal[1]), r6(vLocal[2])] });
      const test = createStudioHitTest({ hurtboxes: hb.volumes, placement: { position: vLocal, yawDeg: placement.yawDeg } });
      const landed: ContactEvent[] = [];
      for (const b of live) {
        const m = b.at ? b.at(f) : null;
        const placed = m ? hitboxInFrame(b.h, m) : b.h;
        const g = geo.get(b.h.id)!;
        g.distances.push({ frame: f, tick: start + t, distance: r6(test.distance(placed)) });
        if (g.contactFrame !== null) continue;
        const best = test.test(placed);
        if (!best) continue;
        g.contactFrame = f;
        g.hurtboxId = best.volume.id;
        const tied = testHitboxAgainstHurtboxes(placed, hb.volumes, { position: vLocal, yawDeg: placement.yawDeg }).hits.filter((x) => x.damageMultiplier === best.damageMultiplier);
        if (tied.length > 1 && b.h.shape === 'box' && tied.some((x) => x.volume.shape === 'box')) g.hurtboxTie = tied.map((x) => x.volume.id);
        if (!absent) landed.push({ frame: f, hitboxId: b.h.id, ...(blocked ? { blocked: true } : {}) });
      }
      if (!landed.length) continue;
      // a contact starts moving the victim and changes the hitstop (which tick shows the later frames)
      for (let k = 0; k < landed.length; k++) hitVictim(sim, move, feel, worldYawAt(f), blocked);
      contacts.push(...landed);
      clock = predictExecution(move, contacts, { feel, frames: true, carryIn: carry }).frames ?? clock;
    }

    const hitboxes = move.hitboxes.map((b) => {
      const g = geo.get(b.id)!;
      g.closest = closestOf(g.distances);
      const mg = marginalOf(g);
      return mg ? { ...g, marginal: mg } : g;
    });
    for (const h of hitboxes) {
      if (h.hurtboxTie)
        problems.push({
          severity: 'warning',
          code: 'hurtbox_tie_not_judged',
          message: `step ${i}: ${move.id} ${h.hitboxId} overlaps ${h.hurtboxTie.join(', ')} with the same damageMultiplier on frame ${h.contactFrame}, a box vs box tie the engine breaks differently: which hurtbox is hit is not judged`,
          step: i,
        });
      if (!h.predictable) out.unpredictable.push({ step: i, moveId: move.id, hitboxId: h.hitboxId, attachBone: h.attachBone! });
      else if (h.marginal && !absent)
        problems.push({
          severity: 'warning',
          code: 'marginal_contact',
          message: `step ${i}: ${move.id} ${h.hitboxId} is within 1 mm of ${h.contactFrame === h.marginal.frame ? 'missing' : 'touching'} on frame ${h.marginal.frame} (separation ${h.marginal.gap.toFixed(4)} m): the engine may decide that frame either way`,
          step: i,
        });
    }

    const next = steps[i + 1];
    let transitionFrame: number | null = null;
    if (next) {
      const tr = next.link ? predictTransition(move, next.link, contacts) : null;
      if (!tr || !tr.ok) {
        const misses = hitboxes.filter((h) => h.contactFrame === null).map(describeMiss);
        problems.push({
          severity: 'error',
          code: 'geometry_link_not_taken',
          message:
            `step ${i + 1}: link ${next.link?.id ?? '(none)'} from ${move.id} cannot be taken under the geometric contacts` +
            `${tr && !tr.ok ? ` (${tr.reason})` : ''}${misses.length ? `: ${misses.join('; ')}` : ''}. The engine's runner stops there too (chain_broken)`,
          step: i + 1,
        });
        out.ok = false;
      } else transitionFrame = tr.transitionFrame;
    }
    const p = predictExecution(move, contacts, {
      feel,
      end: transitionFrame === null ? { kind: 'finished' } : { kind: 'handover', transitionFrame },
      frames: true,
      carryIn: carry,
    });
    const finalClock = p.frames ?? [];
    if (!opts.frames) delete p.frames;
    out.steps.push({
      step: i,
      moveId: move.id,
      startTick: start,
      attacker: pose0,
      victim: { position: v0, yawDeg: victimYaw },
      placement,
      victimAt: victimTrack,
      contacts,
      hitboxes,
      transitionFrame,
    });
    out.predictions.push(p);
    if (!out.ok || transitionFrame === null || p.handoverTick === null) break;

    // ---- replay the victim through the step with the contacts that happened, up to the hand-over tick
    const nextStart = start + p.handoverTick;
    const replay = atStart;
    const sorted = [...p.contacts].sort((a, b) => a.tick - b.tick);
    let ci = 0;
    for (let T = replay.tick; T <= nextStart; T++) {
      advanceVictim(replay, T, (x) => scaleAt(finalClock, x - start));
      while (ci < sorted.length && start + sorted[ci].tick === T) {
        hitVictim(replay, move, feel, worldYawAt(sorted[ci].frame), !!sorted[ci].blocked);
        ci++;
      }
    }
    victim.tick = replay.tick;
    victim.v = replay.v;

    // ---- G6 / G11: carry into step i+1
    const root = (sampler ?? getRootSampler(move, null)).at(Math.max(0, transitionFrame - 1));
    const pos = add(pose0.position, rotate(pose0.yawDeg, root.offset));
    pos[1] = 0;
    const yaw = pose0.yawDeg + root.yawDeg;
    attacker = { position: pos, yawDeg: next.move.targeting ? yaw : bearingDeg(pos, victimPos(victim)) };
    carry = p.carryOut ?? null;
    start = nextStart;
  }
  return out;
}
