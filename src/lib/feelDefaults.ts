/**
 * Phase 4 (schema v3) shared numeric defaults. Orchestrator-owned, frozen.
 *
 * Two different kinds of values live here; do not mix them up:
 * - LEGACY_*: what the pre-v3 code did. Resolvers return these when a v3 field is ABSENT, so old
 *   projects behave bit-identically.
 * - NEW_*: what the editor writes when the designer ENABLES / ADDS a v3 feature (factories).
 */
import type {
  ChargeSettings,
  FeelOptions,
  GuardSettings,
  HitReaction,
  HitstopSettings,
  TargetingSettings,
} from '../types/combat';

/** Pre-v3 Duel constants (kept in sync with features/duel/duelEngine.ts). */
export const LEGACY_INPUT_BUFFER_FRAMES = 10;
export const LEGACY_PLAYER_HITSTUN_FRAMES = 22;
export const LEGACY_PLAYER_BLOCKSTUN_FRAMES = 12;

/** Limits used by sanitizers, number fields and validators. */
export const FEEL_LIMITS = {
  hitstopFrames: { min: 0, max: 60 },
  slowScale: { min: 0.02, max: 0.5 },
  shakeAmplitude: { min: 0, max: 0.3 },
  hitstunFrames: { min: 0, max: 180 },
  knockbackMeters: { min: 0, max: 10 },
  knockbackFrames: { min: 1, max: 120 },
  launchHeightMeters: { min: 0, max: 5 },
  animRate: { min: 0.1, max: 4 },
  inputBufferFrames: { min: 0, max: 30 },
  blendFrames: { min: 0, max: 30 },
  turnRateDegPerSec: { min: 0, max: 1440 },
  warpMeters: { min: 0, max: 10 },
  chargeHoldFrames: { min: 1, max: 240 },
  chargeScale: { min: 1, max: 5 },
  hurtboxScale: { min: 0.2, max: 1.5 },
  cueDelayFrames: { min: 0, max: 60 },
  slowMoTimeScale: { min: 0.05, max: 1 },
  fovDeg: { min: -30, max: 30 },
  feelScale: { min: 0, max: 2 },
  guardPct: { min: 0, max: 100 },
} as const;

/** Written by "enable authored hitstop" (derived from the move's legacy hitstopFrames by the factory). */
export const NEW_HITSTOP: Omit<HitstopSettings, 'attackerFrames' | 'victimFrames'> = {
  mode: 'freeze',
  slowScale: 0.1,
  shakeAmplitude: 0.04,
  attackerShakeAmplitude: 0,
};

export const NEW_HIT_REACTION: HitReaction = {
  type: 'flinch',
  hitstunFrames: 16,
  blockstunFrames: 10,
  knockbackMeters: 0.35,
  knockbackFrames: 12,
  knockbackEasing: 'ease_out',
  launchHeightMeters: 0,
  guardStaminaDamage: 20,
};

export const NEW_CHARGE: ChargeSettings = {
  holdFrame: 8,
  maxHoldFrames: 60,
  damageScaleMax: 1.8,
  poiseScaleMax: 1.6,
  staminaPerSec: 10,
};

export const NEW_TARGETING: TargetingSettings = {
  turnRateDegPerSec: 360,
  trackUntilFrame: 10,
};

export const NEW_WARP: NonNullable<TargetingSettings['warp']> = {
  startFrame: 0,
  endFrame: 12,
  maxMeters: 3,
  stopDistance: 1.2,
};

export const NEW_GUARD: GuardSettings = {
  stabilityPct: 50,
  chipDamagePct: 10,
  startupFrames: 4,
};

export const DEFAULT_FEEL_OPTIONS: FeelOptions = {
  shakeScale: 1,
  flashScale: 1,
  hitstopScale: 1,
  rumbleScale: 1,
  slowMoScale: 1,
};

/** Typical human visual reaction time used by the hit-confirm metric (frames at 60 Hz). */
export const DEFAULT_HUMAN_REACTION_FRAMES = 13;

/** Default single-capsule hurtbox (matches lib/constants DUMMY: radius 0.35, height 1.8). */
export const DEFAULT_HURTBOX_RADIUS = 0.35;
export const DEFAULT_HURTBOX_HEIGHT = 1.8;
