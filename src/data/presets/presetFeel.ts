/**
 * Phase 3-2 demo "feel" data for the weapon presets: feedback cues and root motion layered on
 * top of `buildMove` (ids stay deterministic: derived from the move id). Frame windows, damage,
 * ids and hitboxes of the moves are never changed here.
 *
 * No preset hitbox is attached to a socket (`attachBone`): the slashes are authored as static
 * arcs in root space (relative to weapon_r they would sit 1.4 m behind the grip and orbit with
 * the hand), and the Duel engine evaluates hitboxes in root space only, so attaching would make
 * Studio and Duel disagree.
 */
import type { FeedbackCue, FeedbackCueType, MoveData, RootMotionSegment } from '../../types/combat';
import { firstWindowStart, getWindowsOfType } from '../../lib/combatMath';

export const CUE_SHORT: Record<FeedbackCueType, string> = {
  camera_shake: 'cam',
  sfx_swing: 'swg',
  sfx_impact: 'imp',
  vfx_spark: 'vfx',
  rumble: 'rmb',
  hit_flash: 'hfl',
  screen_flash: 'sfl',
  fov_kick: 'fov',
  slow_mo: 'slo',
};

export type CueSpec = Omit<FeedbackCue, 'id'>;
export type RootMotionSpec = Omit<RootMotionSegment, 'id' | 'lateralMeters' | 'yawDeg' | 'easing'> & Partial<Pick<RootMotionSegment, 'lateralMeters' | 'yawDeg' | 'easing'>>;

export interface FeelSpec {
  /** Extra cues (frames absolute). */
  cues?: CueSpec[];
  rootMotion?: RootMotionSpec[];
}

export interface AttackCueOptions {
  /** Swing SFX intensity (default 0.6). */
  swing?: number;
  /** Impact SFX intensity at the first active frame (default 0.7). */
  impact?: number;
  /** camera_shake cue at the first active frame: intensity (omit = none). */
  shake?: number;
  shakeFrames?: number;
  /** vfx_spark at the first active frame. */
  spark?: number;
  /** Pitch of the swing (heavier weapons lower). */
  pitch?: number;
}

/**
 * Standard attack cues: swing at the end of startup (first active - 3, never before frame 0),
 * impact at the first active frame, optional camera shake / spark there too, and an extra swing
 * for every further active window (multi-hit moves).
 */
export function attackCues(move: MoveData, o: AttackCueOptions = {}): CueSpec[] {
  const active = getWindowsOfType(move, 'active').sort((a, b) => a.startFrame - b.startFrame);
  const first = firstWindowStart(move, 'active');
  if (first === null || active.length === 0) return [];
  const pitch = o.pitch !== undefined ? { pitch: o.pitch } : {};
  const cues: CueSpec[] = [
    { frame: Math.max(0, first - 3), type: 'sfx_swing', intensity: o.swing ?? 0.6, ...pitch },
    { frame: first, type: 'sfx_impact', intensity: o.impact ?? 0.7 },
  ];
  if (o.shake !== undefined) cues.push({ frame: first, type: 'camera_shake', intensity: o.shake, durationFrames: o.shakeFrames ?? 14 });
  if (o.spark !== undefined) cues.push({ frame: first, type: 'vfx_spark', intensity: o.spark, durationFrames: 14 });
  for (const w of active.slice(1)) cues.push({ frame: Math.max(0, w.startFrame - 2), type: 'sfx_swing', intensity: (o.swing ?? 0.6) * 0.85, ...pitch });
  return cues;
}

/** Returns a copy of `move` with demo cues / root motion (stable ids). */
export function withFeel(move: MoveData, spec: FeelSpec): MoveData {
  const counters = new Map<string, number>();
  const nextId = (short: string) => {
    const n = (counters.get(short) ?? 0) + 1;
    counters.set(short, n);
    return `${move.id}_${short}${n}`;
  };
  // Keys in the same order as lib/projectIO normalisation, so presets round-trip byte-identical.
  const cues = [...(spec.cues ?? [])]
    .sort((a, b) => a.frame - b.frame)
    .map((c): FeedbackCue => {
      const cue: FeedbackCue = { id: nextId(`cue_${CUE_SHORT[c.type]}`), frame: c.frame, type: c.type, intensity: c.intensity };
      if (c.durationFrames !== undefined) cue.durationFrames = c.durationFrames;
      if (c.pitch !== undefined) cue.pitch = c.pitch;
      return cue;
    });
  const rootMotion = (spec.rootMotion ?? []).map(
    (r): RootMotionSegment => ({
      id: nextId('rm'),
      startFrame: r.startFrame,
      endFrame: r.endFrame,
      forwardMeters: r.forwardMeters,
      lateralMeters: r.lateralMeters ?? 0,
      yawDeg: r.yawDeg ?? 0,
      easing: r.easing ?? 'ease_out',
    }),
  );
  return {
    ...move,
    ...(rootMotion.length ? { rootMotion } : {}),
    ...(cues.length ? { feedbackCues: cues } : {}),
  };
}
