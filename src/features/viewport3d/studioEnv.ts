/**
 * Phase 4: where the Studio training dummy stands and how the preview samples hits, derived from
 * the Lab store (`useLabStore.dummy`, previewFps, frameDropPct, sweepHits) and the active enemy's
 * hurtboxes (the dummy stands in for the active enemy). Pure helpers + one store reader.
 *
 * Coordinates (ARCHITECTURE §10.2): attacker root at the origin facing +Z, lateral + = the
 * attacker's right = three.js −X. Default Lab settings (distance 1.6, lateral 0) reproduce
 * `DUMMY.position` and `DUMMY_HURTBOX_PLACEMENT` exactly.
 */
import type { EnemyProfile, HurtboxVolume, Vec3 } from '../../types/combat';
import { DUMMY } from '../../lib/constants';
import { DUMMY_HURTBOX_PLACEMENT, type HurtboxPlacement, resolveHurtboxes } from '../../lib/hurtbox';
import { bearingDeg } from '../../lib/targeting';
import type { LabDummySettings, LabState } from '../../store/useLabStore';

export interface StudioHitEnv {
  /** Owner-space hurtboxes of the dummy (resolved: never empty). */
  hurtboxes: HurtboxVolume[];
  /** Dummy root in attacker space. */
  placement: HurtboxPlacement;
  /** Simulated tick rate (60 / 30 / 20). */
  fps: number;
  /** Percent of simulation ticks dropped (deterministic, lib/tickRate). */
  frameDropPct: number;
  /** Swept (interpolated sub-steps between ticks) vs discrete hit checks. */
  sweep: boolean;
  /** Lab dummy guards: every contact is blocked. */
  blocked: boolean;
}

/** Dummy root position (attacker frame-0 space) for the Lab dummy settings. */
export function dummyPositionFromLab(d: Pick<LabDummySettings, 'distance' | 'lateralOffset'> | null | undefined): Vec3 {
  if (!d) return [...DUMMY.position] as Vec3;
  const dist = Number.isFinite(d.distance) ? d.distance : DUMMY.position[2];
  const lat = Number.isFinite(d.lateralOffset) ? d.lateralOffset : 0;
  // Exact default: no arithmetic on the untouched values (bit-identical to DUMMY.position).
  if (dist === DUMMY.position[2] && lat === 0) return [...DUMMY.position] as Vec3;
  return [DUMMY.position[0] - lat, DUMMY.position[1], dist];
}

/** Dummy placement: at the Lab position, facing the attacker's start position. */
export function dummyPlacementFromLab(d: Pick<LabDummySettings, 'distance' | 'lateralOffset'> | null | undefined): HurtboxPlacement {
  const position = dummyPositionFromLab(d);
  if (position[0] === DUMMY.position[0] && position[2] === DUMMY.position[2]) {
    return { position: [...DUMMY_HURTBOX_PLACEMENT.position] as Vec3, yawDeg: DUMMY_HURTBOX_PLACEMENT.yawDeg };
  }
  return { position, yawDeg: bearingDeg(position, [0, 0, 0]) };
}

/** three.js rotation.y of the dummy MODEL (authored facing −Z, i.e. already at yaw 180). */
export function dummyModelRotationY(placement: HurtboxPlacement): number {
  const yaw = placement.yawDeg ?? 0;
  return (-(yaw - 180) * Math.PI) / 180;
}

type LabSlice = Pick<LabState, 'dummy' | 'previewFps' | 'frameDropPct' | 'sweepHits'>;

/** Hit environment from the Lab store + the active enemy (absent enemy → default body capsule). */
export function getStudioHitEnv(lab: LabSlice, enemy: Pick<EnemyProfile, 'hurtboxes'> | null | undefined): StudioHitEnv {
  return {
    hurtboxes: resolveHurtboxes(enemy?.hurtboxes),
    placement: dummyPlacementFromLab(lab.dummy),
    fps: lab.previewFps,
    frameDropPct: lab.frameDropPct,
    sweep: lab.sweepHits,
    blocked: lab.dummy.behavior === 'guard',
  };
}

/** The pre-Phase-4 environment (default Lab settings, implicit default hurtbox). */
export function legacyHitEnv(): StudioHitEnv {
  return {
    hurtboxes: resolveHurtboxes(undefined),
    placement: dummyPlacementFromLab(null),
    fps: 60,
    frameDropPct: 0,
    sweep: true,
    blocked: false,
  };
}
