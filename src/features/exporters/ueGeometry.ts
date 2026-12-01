/**
 * The studio's numbers for the Unreal plugin's geometry self test (`-GeometryTest`, CombatForgeGeometryTest.cpp): the
 * geometry scenario conventions G1-G13 (docs/phase5-contract.md 4.2) worked out with the studio's own functions only:
 * lib/targeting (evaluateTargetedRootMotion: tracking turn and warp), feel/rootMotion (evaluateRootMotion), lib/feelTimeline
 * (the victim's hit-reaction displacement per tick) and lib/hurtbox (testHitboxAgainstHurtboxes: the overlap test and the
 * weak point). It does not use the engine-trace geometry of src/lib/engineTrace, so the plugin is checked against the
 * definition, not against a second implementation of it.
 *
 * The test project is feel_showcase with its weapon replaced by a few synthetic moves (the enemies stay: the brute has a
 * weak head). Each case is a geometry scenario plus what the engine must report: every contact (frame, tick, hurtbox), the
 * attacker's root and the victim's root on chosen ticks (UE axes, cm, degrees; the attacker's tick-0 space), and the
 * unattached hitboxes. The file embeds the compiled data, so the engine needs nothing else; src/test/ue5Geometry.test.ts
 * checks that the checked-in file equals what this module computes today.
 */
import type { CombatProject, HitboxVolume, MoveData, Vec3 } from '../../types/combat';
import { buildFeelShowcaseProject } from '../../data/presets/feelShowcase';
import { buildShowcaseMove } from '../../data/presets/showcaseBuilders';
import { createWeapon } from '../../lib/factories';
import { buildFeelTimeline, predictContacts, sampleFeelTimeline, tickAtMoveFrame, type FeelTimeline } from '../../lib/feelTimeline';
import { resolveFeelOptions } from '../../lib/hitFeel';
import { resolveHurtboxes, testHitboxAgainstHurtboxes } from '../../lib/hurtbox';
import { bearingDeg, evaluateTargetedRootMotion } from '../../lib/targeting';
import type { TraceScenario } from '../../lib/engineTrace/schema';
import { compileUEData, type UEDataDocument } from './ueData';

export const UE_GEOMETRY_FORMAT = 'combatforge.geometrytest.v1';
export const UE_GEOMETRY_FILENAME = 'geometry.cfgeomtest.json';

export interface UEGeometryContact {
  exec: number;
  moveId: string;
  hitboxId: string;
  frame: number;
  tick: number;
  hurtboxId: string;
}

export interface UEGeometryPose {
  tick: number;
  exec: number;
  moveId: string;
  frame: number;
  /** Attacker root: X cm, Y cm, yaw deg (UE axes, the attacker's tick-0 space). */
  attacker: [number, number, number];
  /** Victim root: X, Y, Z cm (Z = launch height). */
  victim: [number, number, number];
  victimYawDeg: number;
}

export interface UEGeometryCase {
  id: string;
  /** Conventions the case exercises. */
  covers: string[];
  scenario: TraceScenario;
  expect: { contacts: UEGeometryContact[]; poses: UEGeometryPose[]; unattached: { moveId: string; hitboxId: string; bone: string }[] };
  /** Studio-side facts the case was built to show (checked by the vitest, informative for the engine). */
  notes: Record<string, number | string | boolean | null>;
}

export interface UEGeometryExpectations {
  format: typeof UE_GEOMETRY_FORMAT;
  exportId: string;
  /** |got - want| tolerances the engine applies. */
  tolerance: { cm: number; deg: number };
  data: UEDataDocument;
  cases: UEGeometryCase[];
}

// ------------------------------------------------------------------------------------------------ the test project

export const GEO = {
  a: 'mv_geo_a',
  b: 'mv_geo_b',
  c: 'mv_geo_c',
  d: 'mv_geo_d',
} as const;

const SPHERE = (r: number) => ({ shape: 'sphere' as const, rotation: [0, 0, 0] as Vec3, scale: [r, r, r] as Vec3 });
const THRUST = { shape: 'capsule' as const, rotation: [90, 0, 0] as Vec3 };

function geoMoves(): MoveData[] {
  return [
    // A: steps in and turns right while it swings; a big hit that always lands on its first active frame, then a long slide
    buildShowcaseMove({
      id: GEO.a,
      name: 'Geo A (turning swing)',
      totalFrames: 30,
      staminaCost: 0,
      poiseDamage: 10,
      baseDamage: 40,
      knockback: [0, 0, 0],
      motionType: 'horizontal_slash',
      description: 'geometry self test: carry, lock-on, sliding victim',
      graph: [0, 0],
      windows: [
        ['startup', 0, 7],
        ['active', 8, 10],
        ['recovery', 11, 29],
        ['attack_cancel', 13, 29, 'on_hit'],
      ],
      hitboxes: [{ key: 'big', name: 'Big', ...SPHERE(0.55), startFrame: 8, endFrame: 10, position: [0, 1.0, 0.9] }],
      links: [
        { to: GEO.b, input: 'light', condition: 'on_hit' },
        { to: GEO.c, input: 'heavy', condition: 'on_hit' },
      ],
      rootMotion: [{ startFrame: 2, endFrame: 10, forwardMeters: 0.4, yawDeg: 20, easing: 'ease_out' }],
      cues: [],
      hitstop: { attackerFrames: 3, victimFrames: 3 },
      hitReaction: { type: 'flinch', hitstunFrames: 24, blockstunFrames: 10, knockbackMeters: 0.7, knockbackFrames: 16, knockbackEasing: 'ease_out' },
    }),
    // B: no targeting; walks in with a short thrust over a long window: where it lands depends on the sliding victim (G4)
    buildShowcaseMove({
      id: GEO.b,
      name: 'Geo B (reaching thrust)',
      totalFrames: 30,
      staminaCost: 0,
      poiseDamage: 10,
      baseDamage: 40,
      knockback: [0, 0, 0],
      motionType: 'thrust',
      description: 'geometry self test: follow-up against a sliding victim',
      graph: [1, 0],
      windows: [
        ['startup', 0, 3],
        ['active', 4, 20],
        ['recovery', 21, 29],
      ],
      hitboxes: [{ key: 'reach', name: 'Reach', ...THRUST, startFrame: 4, endFrame: 20, position: [0, 1.0, 0.85], scale: [0.08, 0.3, 0.08] }],
      rootMotion: [{ startFrame: 0, endFrame: 20, forwardMeters: 0.9, easing: 'linear' }],
      cues: [],
      hitstop: { attackerFrames: 2, victimFrames: 2 },
      hitReaction: { type: 'flinch', hitstunFrames: 10, blockstunFrames: 6, knockbackMeters: 0.1, knockbackFrames: 4 },
    }),
    // C: targeting (tracking turn + warp) toward the target point of its start
    buildShowcaseMove({
      id: GEO.c,
      name: 'Geo C (tracking lunge)',
      totalFrames: 36,
      staminaCost: 0,
      poiseDamage: 10,
      baseDamage: 40,
      knockback: [0, 0, 0],
      motionType: 'thrust',
      description: 'geometry self test: tracking turn and warp',
      graph: [1, 1],
      windows: [
        ['startup', 0, 15],
        ['active', 16, 22],
        ['recovery', 23, 35],
      ],
      hitboxes: [{ key: 'tip', name: 'Tip', ...THRUST, startFrame: 16, endFrame: 22, position: [0, 1.0, 0.95], scale: [0.1, 0.35, 0.1] }],
      rootMotion: [{ startFrame: 2, endFrame: 14, forwardMeters: 1.4, easing: 'ease_in_out' }],
      cues: [],
      hitstop: { attackerFrames: 2, victimFrames: 2 },
      hitReaction: { type: 'flinch', hitstunFrames: 10, blockstunFrames: 6, knockbackMeters: 0.1, knockbackFrames: 4 },
      targeting: { turnRateDegPerSec: 300, trackUntilFrame: 10, warp: { startFrame: 2, endFrame: 14, maxMeters: 4, stopDistance: 0.9 } },
    }),
    // D: an overhead that reaches head and body on the same frame, a low cut that only reaches the body, and a hand hitbox
    buildShowcaseMove({
      id: GEO.d,
      name: 'Geo D (overhead + low + hand)',
      totalFrames: 30,
      staminaCost: 0,
      poiseDamage: 10,
      baseDamage: 40,
      knockback: [0, 0, 0],
      motionType: 'vertical_slam',
      description: 'geometry self test: weak point and an unattached hand hitbox',
      graph: [2, 0],
      windows: [
        ['startup', 0, 9],
        ['active', 10, 14],
        ['recovery', 15, 29],
      ],
      hitboxes: [
        { key: 'overhead', name: 'Overhead', ...SPHERE(0.3), startFrame: 10, endFrame: 12, position: [0, 1.5, 1.2] },
        { key: 'low', name: 'Low', ...SPHERE(0.25), startFrame: 10, endFrame: 12, position: [0, 0.5, 1.05] },
        { key: 'hand', name: 'Hand', ...SPHERE(0.1), startFrame: 13, endFrame: 14, position: [0, 1.0, 0.3], attachBone: 'hand_r' },
      ],
      cues: [],
      hitstop: { attackerFrames: 2, victimFrames: 2 },
      hitReaction: { type: 'flinch', hitstunFrames: 10, blockstunFrames: 6, knockbackMeters: 0, knockbackFrames: 4 },
    }),
  ];
}

export function buildGeometryTestProject(): CombatProject {
  const p = buildFeelShowcaseProject();
  const weapon = createWeapon({
    id: 'wpn_geo_test',
    name: 'Geometry Test',
    category: 'straight_sword',
    description: 'CombatForge plugin geometry self test (src/features/exporters/ueGeometry.ts)',
    color: '#888888',
    bladeLength: 1,
    dualWield: false,
    moves: geoMoves(),
    comboRoutes: [],
  });
  return { ...p, name: 'Geometry Test', weapons: [weapon] };
}

// ------------------------------------------------------------------------------------------------ the conventions, studio side

const DEG = Math.PI / 180;
const r6 = (v: number) => Math.round(v * 1e6) / 1e6 + 0;

interface Pose2 {
  x: number;
  z: number;
  yaw: number;
}

/** Local (move frame-0 space) displacement into the tick-0 space of a step facing `yaw` (three.js rotateY(-yaw)). */
function rot(yawDeg: number, x: number, z: number): [number, number] {
  const c = Math.cos(yawDeg * DEG);
  const s = Math.sin(yawDeg * DEG);
  return [x * c - z * s, x * s + z * c];
}

/** UE axes in cm of a three.js point (X = z, Y = -x, Z = y). */
const ue = (x: number, y: number, z: number): [number, number, number] => [r6(z * 100), r6(-x * 100), r6(y * 100)];

interface StepPlan {
  move: MoveData;
  start: Pose2;
  /** Target in the step's frame-0 space (G10), null = none. */
  target: Vec3 | null;
}

function poseAt(s: StepPlan, frame: number): Pose2 {
  const rm = evaluateTargetedRootMotion(s.move, frame, s.target ? { position: s.target } : null);
  const [dx, dz] = rot(s.start.yaw, rm.offset[0], rm.offset[2]);
  return { x: s.start.x + dx, z: s.start.z + dz, yaw: s.start.yaw + rm.yawDeg };
}

/** G10 / G11: a step starting at `start` against the victim at `victim` (three.js, tick-0 space). */
function planStep(move: MoveData, start: Pose2, victim: Vec3 | null, lockOn: boolean): StepPlan {
  let yaw = start.yaw;
  if (lockOn && victim && !move.targeting) yaw = bearingDeg([start.x, 0, start.z], victim);
  const at = { x: start.x, z: start.z, yaw };
  let target: Vec3 | null = null;
  if (victim) {
    const [lx, lz] = rot(-yaw, victim[0] - start.x, victim[2] - start.z);
    target = [lx, 0, lz];
  }
  return { move, start: at, target };
}

/** G5 / G8: the hitbox on `frame` against the hurtboxes of a victim at `victim` (yaw `victimYaw`). */
function test(hb: HitboxVolume, att: Pose2, victim: Vec3, victimYaw: number, volumes: ReturnType<typeof resolveHurtboxes>) {
  const [lx, lz] = rot(-att.yaw, victim[0] - att.x, victim[2] - att.z);
  return testHitboxAgainstHurtboxes(hb, volumes, { position: [lx, victim[1], lz], yawDeg: victimYaw - att.yaw }).best;
}

interface Placement {
  distanceMeters: number;
  lateralMeters: number;
  enemyId?: string;
}

function victimRest(p: Placement): { pos: Vec3; yaw: number } {
  // G1: ahead and to the right (three.js: right = -X), facing the attacker's start
  const pos: Vec3 = [-p.lateralMeters, 0, p.distanceMeters];
  const yaw = p.lateralMeters === 0 && p.distanceMeters > 0 ? 180 : bearingDeg(pos, [0, 0, 0]);
  return { pos, yaw };
}

function scenarioOf(project: CombatProject, name: string, moveIds: string[], links: string[], placement: Placement): TraceScenario {
  return {
    format: 'combatforge.scenario.v1',
    name,
    exportId: compileUEData(project).exportId,
    victim: {
      mode: 'hit',
      distanceMeters: placement.distanceMeters,
      lateralMeters: placement.lateralMeters,
      ...(placement.enemyId ? { enemyId: placement.enemyId } : {}),
    },
    contacts: 'geometry',
    steps: moveIds.map((moveId, i) => (i === 0 ? { moveId } : { moveId, linkId: links[i - 1] })),
  };
}

function poseRecord(tick: number, exec: number, s: StepPlan, frame: number, victim: Vec3, victimYaw: number): UEGeometryPose {
  const a = poseAt(s, frame);
  const [ax, ay] = ue(a.x, 0, a.z);
  return { tick, exec, moveId: s.move.id, frame, attacker: [ax, ay, r6(a.yaw)], victim: ue(victim[0], victim[1], victim[2]), victimYawDeg: r6(victimYaw) };
}

/** First frame of `hb`'s window that lands while the victim stands at `victimAt(frame)`, or null. */
function firstHit(s: StepPlan, hb: HitboxVolume, victimAt: (frame: number) => Vec3, victimYaw: number, volumes: ReturnType<typeof resolveHurtboxes>) {
  for (let f = hb.startFrame; f <= hb.endFrame; f++) {
    const best = test(hb, poseAt(s, f), victimAt(f), victimYaw, volumes);
    if (best) return { frame: f, hurtboxId: best.volume.id };
  }
  return null;
}

/**
 * A single step against a victim at rest: every hitbox's first overlapping frame (no earlier contact moves the victim, so
 * tick = frame; the hitboxes of D land before any knockback of their own could matter: D has none).
 */
function singleStep(project: CombatProject, id: string, moveId: string, placement: Placement, covers: string[]): UEGeometryCase {
  const move = project.weapons[0].moves.find((m) => m.id === moveId)!;
  const enemy = placement.enemyId ? project.enemies.find((e) => e.id === placement.enemyId)! : null;
  const volumes = resolveHurtboxes(enemy?.hurtboxes);
  const rest = victimRest(placement);
  const s = planStep(move, { x: 0, z: 0, yaw: 0 }, rest.pos, false);
  const contacts: UEGeometryContact[] = [];
  for (const hb of move.hitboxes) {
    const hit = firstHit(s, hb, () => rest.pos, rest.yaw, volumes);
    if (hit) contacts.push({ exec: 0, moveId, hitboxId: hb.id, frame: hit.frame, tick: hit.frame, hurtboxId: hit.hurtboxId });
  }
  contacts.sort((a, b) => a.tick - b.tick || move.hitboxes.findIndex((h) => h.id === a.hitboxId) - move.hitboxes.findIndex((h) => h.id === b.hitboxId));
  const last = contacts.length ? contacts[0].tick : move.totalFrames - 1;
  const poses: UEGeometryPose[] = [];
  for (let t = 0; t <= last; t++) poses.push(poseRecord(t, 0, s, t, rest.pos, rest.yaw));
  const unattached = move.hitboxes
    .filter((h) => h.attachBone && h.attachBone !== 'root')
    .map((h) => ({ moveId, hitboxId: h.id, bone: h.attachBone! }));
  const rm = evaluateTargetedRootMotion(move, last, s.target ? { position: s.target } : null);
  return {
    id,
    covers,
    scenario: scenarioOf(project, id, [moveId], [], placement),
    expect: { contacts, poses, unattached },
    notes: { trackingYawDeg: r6(rm.trackingYawDeg), warpScale: rm.warpScale === null ? null : r6(rm.warpScale), victimYawDeg: r6(rest.yaw) },
  };
}

/**
 * Two steps: A lands on its first active frame (its contact is the predicted one, so its feel timeline is the victim's
 * displacement until the second step connects), then the follow-up is tested frame by frame against the sliding victim.
 */
function chainStep(project: CombatProject, id: string, second: string, placement: Placement, covers: string[]): UEGeometryCase {
  const moves = project.weapons[0].moves;
  const a = moves.find((m) => m.id === GEO.a)!;
  const b = moves.find((m) => m.id === second)!;
  const link = a.nextCombos.find((l) => l.targetMoveId === second);
  if (!link) throw new Error(`geometry test: ${GEO.a} has no link to ${second}`);
  const volumes = resolveHurtboxes(null);
  const rest = victimRest(placement);
  const feel = resolveFeelOptions(project);

  // step 1 at the origin facing forward (G1, G11: step 0 never turns)
  const s1 = planStep(a, { x: 0, z: 0, yaw: 0 }, rest.pos, false);
  const hbA = a.hitboxes[0];
  const hitA = firstHit(s1, hbA, () => rest.pos, rest.yaw, volumes);
  const predicted = predictContacts(a);
  if (!hitA || hitA.frame !== predicted[0]?.frame) throw new Error(`geometry test: ${GEO.a} must land on its first active frame`);
  const tl: FeelTimeline = buildFeelTimeline(a, predicted, { feel });
  const contactTick = tl.contacts[0].tick;
  // G4 / G13: the victim's root on a tick = rest + the feel timeline's displacement for that tick
  const victimAtTick = (t: number): Vec3 => {
    const o = sampleFeelTimeline(tl, t).victim.offset;
    return [rest.pos[0] + o[0], rest.pos[1] + o[1], rest.pos[2] + o[2]];
  };
  // ARCHITECTURE 11.2: the on_hit attack_cancel opens at max(window start, F + 1); the target's frame 0 shows on the tick that
  // first shows c in the source
  const cancel = a.windows.find((w) => w.type === 'attack_cancel')!;
  const c = Math.max(cancel.startFrame, hitA.frame + 1);
  const ts = tickAtMoveFrame(tl, c);

  // step 2: chain carry from the root of c - 1 (G6), lock-on or carried facing + tracking toward the G10 point
  const carry = poseAt(s1, c - 1);
  const s2 = planStep(b, carry, victimAtTick(ts), true);
  const hbB = b.hitboxes[0];
  const hitB = firstHit(s2, hbB, (f) => victimAtTick(ts + f), rest.yaw, volumes);
  if (!hitB) throw new Error(`geometry test: ${second} must land`);
  // what a runner that samples the victim once at the step start would say (G4 is what tells them apart)
  const once = firstHit(s2, hbB, () => victimAtTick(ts), rest.yaw, volumes);

  const contacts: UEGeometryContact[] = [
    { exec: 0, moveId: a.id, hitboxId: hbA.id, frame: hitA.frame, tick: contactTick, hurtboxId: hitA.hurtboxId },
    { exec: 1, moveId: b.id, hitboxId: hbB.id, frame: hitB.frame, tick: ts + hitB.frame, hurtboxId: hitB.hurtboxId },
  ];
  const poses: UEGeometryPose[] = [];
  for (let t = 0; t <= contactTick; t++) poses.push(poseRecord(t, 0, s1, t, victimAtTick(t), rest.yaw));
  for (let f = 0; f <= hitB.frame; f++) poses.push(poseRecord(ts + f, 1, s2, f, victimAtTick(ts + f), rest.yaw));
  const rm = evaluateTargetedRootMotion(b, hitB.frame, s2.target ? { position: s2.target } : null);
  return {
    id,
    covers,
    scenario: scenarioOf(project, id, [a.id, b.id], [link.id], placement),
    expect: { contacts, poses, unattached: [] },
    notes: {
      transitionFrame: c,
      handOverTick: ts,
      carriedYawDeg: r6(carry.yaw),
      startYawDeg: r6(s2.start.yaw),
      victimSlideAtHandOverCm: r6(Math.hypot(victimAtTick(ts)[0] - rest.pos[0], victimAtTick(ts)[2] - rest.pos[2]) * 100),
      contactFrameIfVictimSampledOnce: once ? once.frame : null,
      trackingYawDeg: r6(rm.trackingYawDeg),
      warpScale: rm.warpScale === null ? null : r6(rm.warpScale),
    },
  };
}

export function buildGeometryExpectations(project: CombatProject = buildGeometryTestProject()): UEGeometryExpectations {
  const data = compileUEData(project);
  const cases: UEGeometryCase[] = [
    chainStep(project, 'carry_lockon_sliding', GEO.b, { distanceMeters: 1.6, lateralMeters: 0 }, ['G4', 'G5', 'G6', 'G11', 'G13']),
    chainStep(project, 'carry_tracking', GEO.c, { distanceMeters: 1.6, lateralMeters: 0 }, ['G3', 'G4', 'G6', 'G10', 'G11']),
    singleStep(project, 'tracking_warp_lateral', GEO.c, { distanceMeters: 2.6, lateralMeters: 0.9 }, ['G1', 'G3', 'G10', 'G11', 'G12']),
    singleStep(project, 'weak_point_enemy', GEO.d, { distanceMeters: 1.6, lateralMeters: 0, enemyId: 'enm_fs_brute' }, ['G2', 'G7', 'G8']),
  ];
  return { format: UE_GEOMETRY_FORMAT, exportId: data.exportId, tolerance: { cm: 0.01, deg: 0.01 }, data, cases };
}

export function generateGeometryExpectationsFile(project?: CombatProject): string {
  return `${JSON.stringify(buildGeometryExpectations(project), null, 2)}\n`;
}
