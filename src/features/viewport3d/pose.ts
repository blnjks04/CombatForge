/**
 * Procedural mannequin pose: a PURE function of (move, frame).
 *
 * The motion of every move is described as a key-pose track over a normalized
 * "motion time" u in [0, 4]:
 *
 *   u = 0   combat idle            (start of startup)
 *   u = 1   wind-up / anticipation (end of startup = first active frame)
 *   u = 1.5 mid-swing              (inside the active window)
 *   u = 2   strike end             (last active frame)
 *   u = 3   follow-through         (early recovery)
 *   u = 4   combat idle            (end of recovery)
 *
 * Frames are mapped to u with the FIRST startup / active / recovery windows of
 * the move (with fallbacks when windows are missing: multi-hit moves swing from
 * the first active start to the last active end; moves without an active window
 * use their first i-frame window; otherwise a share of the move), and the key poses are
 * interpolated with a non-uniform cubic Hermite spline so motion stays smooth
 * when scrubbing and at any playback speed. Fractional frames are allowed
 * (the sword trail samples sub-frames).
 */
import type { MotionType, MoveData, Vec3 } from '../../types/combat';
import { clamp, getWindowsOfType, lastFrame } from '../../lib/combatMath';
import { getBodyMinY } from './skeleton';

export const JOINT_NAMES = [
  'pelvis',
  'spine',
  'neck',
  'shoulderR',
  'elbowR',
  'wristR',
  'shoulderL',
  'elbowL',
  'wristL',
  'hipR',
  'kneeR',
  'ankleR',
  'hipL',
  'kneeL',
  'ankleL',
] as const;
export type JointName = (typeof JOINT_NAMES)[number];

/** Joint rotations are Euler XYZ in RADIANS (three.js convention). */
export interface Pose {
  /** Root translation in character space (meters). */
  rootOffset: Vec3;
  /** Root rotation around +Y (radians). */
  rootYaw: number;
  /** Whole-body roll around the local X axis through ROLL_PIVOT_HEIGHT (radians, + = tip forward). */
  rootPitch: number;
  joints: Record<JointName, Vec3>;
}

export type MotionPhase = 'idle' | 'startup' | 'active' | 'recovery';

export interface MotionTiming {
  startupStart: number;
  activeStart: number;
  activeEnd: number;
  recoveryEnd: number;
  last: number;
  /** True when the move has at least one real `active` window (not a fallback). */
  hasActiveWindow: boolean;
}

export interface MotionSample {
  phase: MotionPhase;
  /** Normalized progress inside the phase, 0..1. */
  progress: number;
  /** Motion time on the key track, 0..4. */
  u: number;
}

// ---------------------------------------------------------------- timing

/** Phase timing derived from the first startup/active/recovery windows (with fallbacks). */
export function getMotionTiming(move: MoveData): MotionTiming {
  const last = lastFrame(move);
  const su = getWindowsOfType(move, 'startup')[0];
  const actives = getWindowsOfType(move, 'active');
  const ac = actives[0];
  const rc = getWindowsOfType(move, 'recovery')[0];
  // Moves without an active window (dodges, parries) use their first i-frame window as the
  // "action" span, so a roll lasts exactly as long as its invincibility.
  const evade = ac ? undefined : getWindowsOfType(move, 'iframe')[0];

  let activeStart: number;
  if (ac) activeStart = ac.startFrame;
  else if (evade) activeStart = evade.startFrame;
  else if (su) activeStart = su.endFrame + 1;
  else activeStart = Math.round(last * 0.35);
  activeStart = clamp(Math.round(activeStart), 0, last);

  // Multi-hit moves: the swing spans every active window (first start .. last end).
  let activeEnd = ac
    ? Math.max(...actives.map((w) => w.endFrame))
    : evade
      ? evade.endFrame
      : activeStart + Math.max(1, Math.round((last + 1) * 0.12));
  activeEnd = clamp(Math.round(activeEnd), activeStart, last);

  const startupStart = clamp(Math.round(su ? Math.min(su.startFrame, activeStart) : 0), 0, activeStart);

  let recoveryEnd = rc ? rc.endFrame : last;
  recoveryEnd = clamp(Math.round(recoveryEnd), activeEnd, last);

  return { startupStart, activeStart, activeEnd, recoveryEnd, last, hasActiveWindow: !!ac };
}

const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;

/** Map a (possibly fractional) frame to phase, phase progress and key-track time u. */
export function getMotionSample(move: MoveData, frame: number, timing: MotionTiming = getMotionTiming(move)): MotionSample {
  const f = Number.isFinite(frame) ? frame : 0;
  const { startupStart: s0, activeStart: a0, activeEnd: a1, recoveryEnd: r1 } = timing;

  if (f < s0) return { phase: 'idle', progress: 0, u: 0 };
  if (f < a0) {
    const p = clamp((f - s0) / Math.max(1e-6, a0 - s0), 0, 1);
    return { phase: 'startup', progress: p, u: p };
  }
  if (f <= a1) {
    const p = a1 > a0 ? clamp((f - a0) / (a1 - a0), 0, 1) : 1;
    // Fast swing with eased acceleration (the hold key at u=1 adds the ease-in).
    return { phase: 'active', progress: p, u: 1 + p ** 1.25 };
  }
  if (f <= r1) {
    const p = r1 > a1 ? clamp((f - a1) / (r1 - a1), 0, 1) : 1;
    // Quick follow-through, then a slow settle back to idle.
    return { phase: 'recovery', progress: p, u: 2 + 2 * easeOutCubic(p) };
  }
  return { phase: 'idle', progress: 1, u: 4 };
}

// ---------------------------------------------------------------- key poses

type PoseOverrides = Partial<Record<JointName, Vec3>> & {
  rootOffset?: Vec3;
  rootYaw?: number;
  rootPitch?: number;
};

/** Right-handed combat guard. */
export const IDLE_POSE: Pose = {
  rootOffset: [0, -0.03, 0],
  rootYaw: 0,
  rootPitch: 0,
  joints: {
    pelvis: [0, -0.15, 0],
    spine: [0.1, 0.15, 0],
    neck: [-0.05, 0, 0],
    shoulderR: [-0.45, 0, -0.22],
    elbowR: [-1.25, 0, 0],
    wristR: [0.55, 0, 0],
    shoulderL: [-0.3, 0, 0.22],
    elbowL: [-1.1, 0, 0],
    wristL: [0.45, 0, 0],
    hipR: [0.15, 0, -0.06],
    kneeR: [0.2, 0, 0],
    ankleR: [-0.35, 0, 0],
    hipL: [-0.32, 0, 0.06],
    kneeL: [0.38, 0, 0],
    ankleL: [-0.06, 0, 0],
  },
};

function key(o: PoseOverrides): Pose {
  const joints = { ...IDLE_POSE.joints };
  for (const name of JOINT_NAMES) {
    const v = o[name];
    if (v) joints[name] = v;
  }
  return {
    rootOffset: o.rootOffset ?? IDLE_POSE.rootOffset,
    rootYaw: o.rootYaw ?? IDLE_POSE.rootYaw,
    rootPitch: o.rootPitch ?? IDLE_POSE.rootPitch,
    joints,
  };
}

interface Key {
  u: number;
  pose: Pose;
  /** Zero velocity at this key (anticipation holds, rest poses). */
  hold?: boolean;
}

const TAU = Math.PI * 2;

const TRACKS: Record<MotionType, Key[]> = {
  horizontal_slash: [
    { u: 0, pose: IDLE_POSE, hold: true },
    {
      u: 1,
      hold: true,
      pose: key({
        rootOffset: [0, -0.08, -0.06],
        pelvis: [0, -0.45, 0],
        spine: [0.12, -0.55, 0.05],
        neck: [0, 0.6, 0],
        shoulderR: [-0.1, -0.35, -1.25],
        elbowR: [-0.55, 0, 0],
        wristR: [1.45, 0, 0],
        shoulderL: [-0.75, 0.3, 0.35],
        elbowL: [-1.0, 0, 0],
        wristL: [0.3, 0, 0],
        hipR: [0.25, 0, -0.1],
        kneeR: [0.4, 0, 0],
        ankleR: [-0.6, 0, 0],
        hipL: [-0.45, 0, 0.08],
        kneeL: [0.55, 0, 0],
        ankleL: [-0.1, 0, 0],
      }),
    },
    {
      u: 1.5,
      pose: key({
        rootOffset: [0, -0.07, 0.08],
        pelvis: [0, 0.05, 0],
        spine: [0.15, 0.05, 0],
        neck: [0, -0.05, 0],
        shoulderR: [-0.15, 1.05, -1.4],
        elbowR: [-0.15, 0, 0],
        wristR: [1.2, 0, 0],
        shoulderL: [-0.2, 0, 0.5],
        elbowL: [-1.2, 0, 0],
        hipR: [0.3, 0, -0.1],
        kneeR: [0.3, 0, 0],
        ankleR: [-0.6, 0, 0],
        hipL: [-0.55, 0, 0.08],
        kneeL: [0.6, 0, 0],
        ankleL: [-0.05, 0, 0],
      }),
    },
    {
      u: 2,
      pose: key({
        rootOffset: [0, -0.08, 0.12],
        pelvis: [0, 0.4, 0],
        spine: [0.15, 0.6, -0.05],
        neck: [0, -0.55, 0],
        shoulderR: [-0.05, 1.6, -1.25],
        elbowR: [-0.1, 0, 0],
        wristR: [1.6, 0, 0],
        shoulderL: [0.35, 0, 0.45],
        elbowL: [-1.4, 0, 0],
        hipR: [0.35, 0, -0.1],
        kneeR: [0.3, 0, 0],
        ankleR: [-0.65, 0, 0],
        hipL: [-0.55, 0, 0.08],
        kneeL: [0.6, 0, 0],
        ankleL: [-0.05, 0, 0],
      }),
    },
    {
      u: 3,
      pose: key({
        rootOffset: [0, -0.07, 0.1],
        pelvis: [0, 0.5, 0],
        spine: [0.12, 0.75, -0.05],
        neck: [0, -0.65, 0],
        shoulderR: [0.1, 1.85, -1.05],
        elbowR: [-0.55, 0, 0],
        wristR: [1.35, 0, 0],
        shoulderL: [0.3, 0, 0.4],
        elbowL: [-1.3, 0, 0],
        hipR: [0.3, 0, -0.1],
        kneeR: [0.3, 0, 0],
        ankleR: [-0.6, 0, 0],
        hipL: [-0.5, 0, 0.08],
        kneeL: [0.55, 0, 0],
        ankleL: [-0.05, 0, 0],
      }),
    },
    { u: 4, pose: IDLE_POSE, hold: true },
  ],

  vertical_slam: [
    { u: 0, pose: IDLE_POSE, hold: true },
    {
      u: 1,
      hold: true,
      pose: key({
        rootOffset: [0, 0, -0.08],
        pelvis: [-0.05, 0, 0],
        spine: [-0.22, 0, 0],
        neck: [0.12, 0, 0],
        shoulderR: [-3.15, 0, -0.18],
        elbowR: [-1.4, 0, 0],
        wristR: [1.55, 0, 0],
        shoulderL: [-3.05, 0, 0.3],
        elbowL: [-1.35, 0, 0],
        wristL: [1.2, 0, 0],
        hipR: [0.2, 0, -0.06],
        kneeR: [0.15, 0, 0],
        ankleR: [-0.3, 0, 0],
        hipL: [-0.3, 0, 0.06],
        kneeL: [0.2, 0, 0],
        ankleL: [0.05, 0, 0],
      }),
    },
    {
      u: 1.5,
      pose: key({
        rootOffset: [0, -0.1, 0.05],
        pelvis: [0.1, 0, 0],
        spine: [0.2, 0, 0],
        neck: [-0.1, 0, 0],
        shoulderR: [-1.9, 0, -0.12],
        elbowR: [-0.25, 0, 0],
        wristR: [0.9, 0, 0],
        shoulderL: [-1.8, 0, 0.35],
        elbowL: [-0.4, 0, 0],
        wristL: [0.6, 0, 0],
        hipR: [0.1, 0, -0.06],
        kneeR: [0.5, 0, 0],
        ankleR: [-0.6, 0, 0],
        hipL: [-0.7, 0, 0.06],
        kneeL: [0.8, 0, 0],
        ankleL: [-0.2, 0, 0],
      }),
    },
    {
      u: 2,
      pose: key({
        rootOffset: [0, -0.3, 0.12],
        pelvis: [0.25, 0, 0],
        spine: [0.5, 0, 0],
        neck: [-0.45, 0, 0],
        shoulderR: [-1.1, 0, -0.1],
        elbowR: [-0.2, 0, 0],
        wristR: [1.2, 0, 0],
        shoulderL: [-0.9, 0, 0.35],
        elbowL: [-0.4, 0, 0],
        wristL: [0.5, 0, 0],
        hipR: [-0.1, 0, -0.08],
        kneeR: [1.2, 0, 0],
        ankleR: [-1.3, 0, 0],
        hipL: [-1.2, 0, 0.08],
        kneeL: [1.25, 0, 0],
        ankleL: [-0.3, 0, 0],
      }),
    },
    {
      u: 3,
      pose: key({
        rootOffset: [0, -0.32, 0.12],
        pelvis: [0.3, 0, 0],
        spine: [0.55, 0, 0],
        neck: [-0.5, 0, 0],
        shoulderR: [-1.05, 0, -0.1],
        elbowR: [-0.25, 0, 0],
        wristR: [1.2, 0, 0],
        shoulderL: [-0.8, 0, 0.35],
        elbowL: [-0.45, 0, 0],
        wristL: [0.45, 0, 0],
        hipR: [-0.12, 0, -0.08],
        kneeR: [1.25, 0, 0],
        ankleR: [-1.4, 0, 0],
        hipL: [-1.25, 0, 0.08],
        kneeL: [1.3, 0, 0],
        ankleL: [-0.35, 0, 0],
      }),
    },
    { u: 4, pose: IDLE_POSE, hold: true },
  ],

  thrust: [
    { u: 0, pose: IDLE_POSE, hold: true },
    {
      u: 1,
      hold: true,
      pose: key({
        rootOffset: [0, -0.1, -0.1],
        pelvis: [0, -0.5, 0],
        spine: [0.05, -0.45, 0],
        neck: [0, 0.75, 0],
        shoulderR: [0.45, 0.75, -0.35],
        elbowR: [-1.95, 0, 0],
        wristR: [1.45, 0, 0],
        shoulderL: [-1.1, 0.2, 0.25],
        elbowL: [-0.5, 0, 0],
        wristL: [0.3, 0, 0],
        hipR: [0.3, 0, -0.1],
        kneeR: [0.55, 0, 0],
        ankleR: [-0.85, 0, 0],
        hipL: [-0.5, 0, 0.08],
        kneeL: [0.7, 0, 0],
        ankleL: [-0.2, 0, 0],
      }),
    },
    {
      u: 1.5,
      pose: key({
        rootOffset: [0, -0.14, 0.2],
        pelvis: [0, -0.2, 0],
        spine: [0.2, -0.05, 0],
        neck: [-0.1, 0.25, 0],
        shoulderR: [-0.8, 0.3, -0.2],
        elbowR: [-0.9, 0, 0],
        wristR: [1.2, 0, 0],
        shoulderL: [-0.3, 0, 0.4],
        elbowL: [-0.9, 0, 0],
        hipR: [0.45, 0, -0.1],
        kneeR: [0.4, 0, 0],
        ankleR: [-0.85, 0, 0],
        hipL: [-0.8, 0, 0.08],
        kneeL: [0.85, 0, 0],
        ankleL: [-0.05, 0, 0],
      }),
    },
    {
      u: 2,
      pose: key({
        rootOffset: [0, -0.18, 0.38],
        pelvis: [0.05, 0.1, 0],
        spine: [0.3, 0.1, 0],
        neck: [-0.25, -0.1, 0],
        shoulderR: [-1.5, 0.05, -0.05],
        elbowR: [0, 0, 0],
        wristR: [1.15, 0, 0],
        shoulderL: [0.5, 0, 0.35],
        elbowL: [-0.6, 0, 0],
        hipR: [0.55, 0, -0.1],
        kneeR: [0.35, 0, 0],
        ankleR: [-0.9, 0, 0],
        hipL: [-1.0, 0, 0.08],
        kneeL: [1.05, 0, 0],
        ankleL: [-0.1, 0, 0],
      }),
    },
    {
      u: 3,
      pose: key({
        rootOffset: [0, -0.17, 0.42],
        pelvis: [0.05, 0.12, 0],
        spine: [0.32, 0.12, 0],
        neck: [-0.25, -0.12, 0],
        shoulderR: [-1.4, 0.05, -0.05],
        elbowR: [-0.15, 0, 0],
        wristR: [1.1, 0, 0],
        shoulderL: [0.45, 0, 0.35],
        elbowL: [-0.7, 0, 0],
        hipR: [0.5, 0, -0.1],
        kneeR: [0.35, 0, 0],
        ankleR: [-0.85, 0, 0],
        hipL: [-0.95, 0, 0.08],
        kneeL: [1.0, 0, 0],
        ankleL: [-0.1, 0, 0],
      }),
    },
    { u: 4, pose: IDLE_POSE, hold: true },
  ],

  spin: [
    { u: 0, pose: IDLE_POSE, hold: true },
    {
      u: 1,
      hold: true,
      pose: key({
        rootOffset: [0, -0.12, 0],
        rootYaw: -0.55,
        pelvis: [0, -0.2, 0],
        spine: [0.15, -0.35, 0],
        neck: [0, 0.6, 0],
        shoulderR: [0.1, -0.2, -1.2],
        elbowR: [-0.5, 0, 0],
        wristR: [1.5, 0, 0],
        shoulderL: [-0.6, 0, 0.9],
        elbowL: [-0.8, 0, 0],
        hipR: [0.2, 0, -0.18],
        kneeR: [0.6, 0, 0],
        ankleR: [-0.8, 0, 0],
        hipL: [-0.4, 0, 0.18],
        kneeL: [0.7, 0, 0],
        ankleL: [-0.3, 0, 0],
      }),
    },
    {
      u: 1.5,
      pose: key({
        rootOffset: [0, -0.1, 0.05],
        rootYaw: Math.PI * 0.85,
        pelvis: [0, 0.1, 0],
        spine: [0.12, 0.15, 0],
        neck: [0, -0.1, 0],
        shoulderR: [-0.05, 0.9, -1.45],
        elbowR: [-0.1, 0, 0],
        wristR: [1.35, 0, 0],
        shoulderL: [0, 0, 1.2],
        elbowL: [-0.3, 0, 0],
        hipR: [0.15, 0, -0.18],
        kneeR: [0.5, 0, 0],
        ankleR: [-0.65, 0, 0],
        hipL: [-0.35, 0, 0.18],
        kneeL: [0.6, 0, 0],
        ankleL: [-0.25, 0, 0],
      }),
    },
    {
      u: 2,
      pose: key({
        rootOffset: [0, -0.12, 0.08],
        rootYaw: TAU,
        pelvis: [0, 0.3, 0],
        spine: [0.12, 0.5, 0],
        neck: [0, -0.5, 0],
        shoulderR: [0, 1.3, -1.35],
        elbowR: [-0.1, 0, 0],
        wristR: [1.6, 0, 0],
        shoulderL: [0.3, 0, 0.9],
        elbowL: [-0.8, 0, 0],
        hipR: [0.2, 0, -0.18],
        kneeR: [0.55, 0, 0],
        ankleR: [-0.75, 0, 0],
        hipL: [-0.4, 0, 0.18],
        kneeL: [0.65, 0, 0],
        ankleL: [-0.25, 0, 0],
      }),
    },
    {
      u: 3,
      pose: key({
        rootOffset: [0, -0.1, 0.08],
        rootYaw: TAU + 0.25,
        pelvis: [0, 0.3, 0],
        spine: [0.12, 0.55, 0],
        neck: [0, -0.7, 0],
        shoulderR: [0.1, 1.6, -1.05],
        elbowR: [-0.5, 0, 0],
        wristR: [1.3, 0, 0],
        shoulderL: [0.2, 0, 0.6],
        elbowL: [-1.0, 0, 0],
      }),
    },
    { u: 4, pose: { ...IDLE_POSE, rootYaw: TAU }, hold: true },
  ],

  dodge: [
    { u: 0, pose: IDLE_POSE, hold: true },
    {
      u: 1,
      hold: true,
      pose: key({
        rootOffset: [-0.1, -0.22, 0.12],
        rootYaw: -0.6,
        rootPitch: 0.25,
        pelvis: [0.1, 0, 0],
        spine: [0.55, 0, 0],
        neck: [-0.3, 0, 0],
        shoulderR: [-1.0, 0, -0.3],
        elbowR: [-1.6, 0, 0],
        wristR: [0.9, 0, 0],
        shoulderL: [-1.0, 0, 0.3],
        elbowL: [-1.6, 0, 0],
        hipR: [-0.6, 0, -0.08],
        kneeR: [1.2, 0, 0],
        ankleR: [-0.6, 0, 0],
        hipL: [-1.1, 0, 0.08],
        kneeL: [1.3, 0, 0],
        ankleL: [-0.2, 0, 0],
      }),
    },
    {
      u: 1.5,
      pose: key({
        rootOffset: [-0.5, -0.52, 0.72],
        rootYaw: -0.6,
        rootPitch: Math.PI,
        pelvis: [0.3, 0, 0],
        spine: [1.15, 0, 0],
        neck: [0.6, 0, 0],
        shoulderR: [-1.6, 0, -0.25],
        elbowR: [-2.0, 0, 0],
        wristR: [0.9, 0, 0],
        shoulderL: [-1.6, 0, 0.25],
        elbowL: [-2.0, 0, 0],
        hipR: [-2.0, 0, -0.1],
        kneeR: [2.3, 0, 0],
        ankleR: [-0.3, 0, 0],
        hipL: [-2.0, 0, 0.1],
        kneeL: [2.3, 0, 0],
        ankleL: [-0.3, 0, 0],
      }),
    },
    {
      u: 2,
      pose: key({
        rootOffset: [-0.85, -0.25, 1.28],
        rootYaw: -0.6,
        rootPitch: TAU,
        pelvis: [0.15, 0, 0],
        spine: [0.6, 0, 0],
        neck: [-0.3, 0, 0],
        shoulderR: [-1.1, 0, -0.3],
        elbowR: [-1.5, 0, 0],
        wristR: [0.9, 0, 0],
        shoulderL: [-1.1, 0, 0.3],
        elbowL: [-1.5, 0, 0],
        hipR: [-0.9, 0, -0.08],
        kneeR: [1.5, 0, 0],
        ankleR: [-0.6, 0, 0],
        hipL: [-1.3, 0, 0.08],
        kneeL: [1.6, 0, 0],
        ankleL: [-0.3, 0, 0],
      }),
    },
    {
      u: 3,
      pose: key({
        rootOffset: [-0.92, -0.12, 1.36],
        rootYaw: -0.45,
        rootPitch: TAU,
        pelvis: [0.05, -0.1, 0],
        spine: [0.3, 0.1, 0],
        neck: [-0.15, -0.2, 0],
        hipR: [-0.2, 0, -0.08],
        kneeR: [0.7, 0, 0],
        ankleR: [-0.5, 0, 0],
        hipL: [-0.7, 0, 0.08],
        kneeL: [0.8, 0, 0],
        ankleL: [-0.1, 0, 0],
      }),
    },
    { u: 4, pose: { ...IDLE_POSE, rootOffset: [-0.92, -0.03, 1.36], rootPitch: TAU }, hold: true },
  ],
};

// ---------------------------------------------------------------- interpolation

const CHANNELS = 5 + JOINT_NAMES.length * 3;

function poseToArray(p: Pose): Float64Array {
  const a = new Float64Array(CHANNELS);
  a[0] = p.rootOffset[0];
  a[1] = p.rootOffset[1];
  a[2] = p.rootOffset[2];
  a[3] = p.rootYaw;
  a[4] = p.rootPitch;
  let i = 5;
  for (const name of JOINT_NAMES) {
    const v = p.joints[name];
    a[i++] = v[0];
    a[i++] = v[1];
    a[i++] = v[2];
  }
  return a;
}

function arrayToPose(a: ArrayLike<number>): Pose {
  const joints = {} as Record<JointName, Vec3>;
  let i = 5;
  for (const name of JOINT_NAMES) {
    joints[name] = [a[i], a[i + 1], a[i + 2]];
    i += 3;
  }
  return { rootOffset: [a[0], a[1], a[2]], rootYaw: a[3], rootPitch: a[4], joints };
}

interface CompiledTrack {
  u: number[];
  values: Float64Array[];
  tangents: Float64Array[];
}

function compileTrack(keys: Key[]): CompiledTrack {
  const u = keys.map((k) => k.u);
  const values = keys.map((k) => poseToArray(k.pose));
  const tangents = keys.map((k, i) => {
    const t = new Float64Array(CHANNELS);
    if (k.hold || i === 0 || i === keys.length - 1) return t;
    const du = u[i + 1] - u[i - 1];
    for (let c = 0; c < CHANNELS; c++) t[c] = (values[i + 1][c] - values[i - 1][c]) / du;
    return t;
  });
  return { u, values, tangents };
}

const COMPILED = Object.fromEntries(
  (Object.keys(TRACKS) as MotionType[]).map((m) => [m, compileTrack(TRACKS[m])]),
) as Record<MotionType, CompiledTrack>;

function sampleTrack(track: CompiledTrack, u: number): Pose {
  const n = track.u.length;
  const uu = clamp(u, track.u[0], track.u[n - 1]);
  let i = 0;
  while (i < n - 2 && uu > track.u[i + 1]) i++;
  const u0 = track.u[i];
  const h = track.u[i + 1] - u0;
  const s = h > 0 ? (uu - u0) / h : 0;
  const s2 = s * s;
  const s3 = s2 * s;
  const h00 = 2 * s3 - 3 * s2 + 1;
  const h10 = s3 - 2 * s2 + s;
  const h01 = -2 * s3 + 3 * s2;
  const h11 = s3 - s2;
  const p0 = track.values[i];
  const p1 = track.values[i + 1];
  const m0 = track.tangents[i];
  const m1 = track.tangents[i + 1];
  const out = new Float64Array(CHANNELS);
  for (let c = 0; c < CHANNELS; c++) out[c] = h00 * p0[c] + h10 * h * m0[c] + h01 * p1[c] + h11 * h * m1[c];
  return arrayToPose(out);
}

/** Pose at motion time u (0..4) for a motion family. */
export function samplePoseAt(motionType: MotionType, u: number): Pose {
  return sampleTrack(COMPILED[motionType] ?? COMPILED.horizontal_slash, u);
}

/** True when the move authors root motion that translates the character (forward / lateral). */
export function hasRootTranslation(move: Pick<MoveData, 'rootMotion'>): boolean {
  return !!move.rootMotion?.some(
    (s) => (Number.isFinite(s.forwardMeters) && s.forwardMeters !== 0) || (Number.isFinite(s.lateralMeters) && s.lateralMeters !== 0),
  );
}

/**
 * Deterministic mannequin pose for `move` at `frame` (fractional frames allowed).
 * Pure: depends only on (move, frame).
 */
export function computePose(move: MoveData, frame: number, timing?: MotionTiming): Pose {
  const sample = getMotionSample(move, frame, timing ?? getMotionTiming(move));
  const pose = samplePoseAt(move.motionType, sample.u);
  if (move.motionType === 'dodge') {
    // Keep the rolling body on the ground: snap the lowest body point to y = 0.
    pose.rootOffset[1] -= getBodyMinY(pose);
    // The procedural roll bakes ~1.6 m of travel into the pose. When the move authors its own
    // root motion (applied by the viewport's CharacterRoot / the duel engine), roll in place so
    // the travel is not counted twice.
    if (hasRootTranslation(move)) {
      pose.rootOffset[0] = 0;
      pose.rootOffset[2] = 0;
    }
  }
  return pose;
}

/** Copy of the combat idle pose. */
export function idlePose(): Pose {
  return arrayToPose(poseToArray(IDLE_POSE));
}
