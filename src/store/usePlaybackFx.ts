import { create } from 'zustand';
import type { HitstopMode, Vec3 } from '../types/combat';

/* =============================================================================
 * Transient presentation state of the Studio playback (Phase 4). Never persisted, never undoable.
 *
 * The Studio clock (timeline owner) PUBLISHES the current presentation every tick, computed from
 * lib/feelTimeline; the viewport RENDERS from it. When nothing plays, the clock keeps it mirroring
 * the playhead: `frame === currentFrame`, no hitstop, timeScale 1, victim idle, no camera fx.
 * Dependency-free on purpose (types only) so lib/feelTimeline can produce compatible data.
 * ========================================================================== */

export type VictimPhase = 'idle' | 'hitstop' | 'hitstun' | 'blockstun' | 'launch' | 'knockdown';

export interface PlaybackHitstopState {
  /** True while the attacker is held by hitstop this tick. */
  active: boolean;
  /** 0..1 through the current hitstop (0 when inactive). */
  progress: number;
  mode: HitstopMode;
}

export interface PlaybackVictimState {
  phase: VictimPhase;
  /** Knockback / launch displacement in world meters (relative to the dummy's rest position). */
  offset: Vec3;
  /** Hit-shake displacement in world meters (added on top of `offset`). */
  shake: Vec3;
  /** Material flash strength 0..1. */
  flash: number;
  /** Flash color (hex). */
  flashColor: string;
}

export interface PlaybackCameraFx {
  /** Degrees added to the camera FOV right now (+ = wider). */
  fovKickDeg: number;
  screenFlash: { opacity: number; color: string };
  /** Controller / on-screen rumble strength 0..1. */
  rumble: number;
}

export interface PlaybackFxState {
  /** 'playing' while the Studio clock walks the feel timeline, 'idle' otherwise. */
  source: 'idle' | 'playing';
  /** Real 60 Hz tick index since playback start (0 while idle). */
  tick: number;
  /** Exact (float) move frame shown this tick; integer = currentFrame while idle. */
  frame: number;
  /** Attacker hitstop. */
  hitstop: PlaybackHitstopState;
  /** Global time scale this tick (slow_mo cues), 1 = normal. */
  timeScale: number;
  victim: PlaybackVictimState;
  camera: PlaybackCameraFx;
  /** Ids of the feedback cues that fired on this tick (empty when none). */
  cuesFired: string[];
}

export interface PlaybackFxStore extends PlaybackFxState {
  /** Shallow top-level merge (nested objects such as `victim` / `camera` are replaced as a whole). */
  publish: (partial: Partial<PlaybackFxState>) => void;
  /** Back to the idle defaults (frame 0). */
  reset: () => void;
}

export function createIdlePlaybackFx(frame = 0): PlaybackFxState {
  return {
    source: 'idle',
    tick: 0,
    frame,
    hitstop: { active: false, progress: 0, mode: 'freeze' },
    timeScale: 1,
    victim: { phase: 'idle', offset: [0, 0, 0], shake: [0, 0, 0], flash: 0, flashColor: '#ffffff' },
    camera: { fovKickDeg: 0, screenFlash: { opacity: 0, color: '#ffffff' }, rumble: 0 },
    cuesFired: [],
  };
}

export const usePlaybackFx = create<PlaybackFxStore>()((set) => ({
  ...createIdlePlaybackFx(),
  publish: (partial) => set(partial),
  reset: () => set(createIdlePlaybackFx()),
}));

/** Non-React getter (useFrame loops read this instead of subscribing). */
export const getPlaybackFx = (): PlaybackFxState => usePlaybackFx.getState();
