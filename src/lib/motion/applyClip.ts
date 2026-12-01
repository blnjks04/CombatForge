/**
 * Fits a move to a clip (pure, never mutates the input): what "the motion is given" means for the frame data.
 *
 * - `totalFrames`: the frames that play the clip once on the studio's 60 Hz grid, from `clipBinding.startTimeSec` and
 *   the move's anim speed segments (`frameAtSourceTime(duration)`, rounded; = `clipDurationToFrames` without them),
 *   applied with `retimeFromSnapshot` (the inspector's non-destructive total-frames change).
 * - `clipBinding`: `{ clipName, startTimeSec?, rootMotionBone? }`.
 * - `rootMotion` (optional): the extracted segments replace the move's root motion and `clipBinding.rootMotionBone`
 *   names the bone the clip is then played in place along. An in-place clip (no segments) leaves the move's authored
 *   root motion alone and clears `rootMotionBone`.
 * - phase windows (optional): the startup / active / recovery windows of one swing proposal replace the move's phase
 *   windows; hitboxes are mapped linearly from the old active span onto the new one (their order and relative timing
 *   are kept). Cancel / armor / i-frame windows, damage, links, cues and everything else are not touched (beyond the
 *   clamping `retimeFromSnapshot` does when the length changes).
 */
import type { ClipBinding, FrameWindow, MotionType, MoveData, RootMotionSegment } from '../../types/combat';
import { frameAtSourceTime } from '../animWarp';
import { createWindow } from '../factories';
import { MAX_TOTAL_FRAMES } from '../frames';
import { getPhaseSpan, retimeFromSnapshot } from '../phaseEdit';

export interface FrameRange {
  startFrame: number;
  endFrame: number;
}

export interface PhaseWindowsProposal {
  startup: FrameRange | null;
  active: FrameRange;
  recovery: FrameRange | null;
}

export interface ApplyClipInput {
  clipName: string;
  clipDurationSec: number;
  /** Clip time shown at frame 0. Undefined = keep the move's current offset when it is bound to the same clip, else 0. */
  startTimeSec?: number;
  /** Extracted root motion; undefined = leave root motion and `rootMotionBone` as they are. */
  rootMotion?: { bone: string; segments: RootMotionSegment[] };
  /** Phase windows to write (one swing). Undefined = keep the move's windows. */
  windows?: PhaseWindowsProposal;
  motionType?: MotionType;
}

export interface ApplyClipResult {
  move: MoveData;
  /** Short English notes of what changed (for tool results and toasts). */
  notes: string[];
  /** Frames the clip needs before the MAX_TOTAL_FRAMES clamp. */
  wantedFrames: number;
}

const PHASE_TYPES = new Set(['startup', 'active', 'recovery']);

/** Frames that play `durationSec` of the clip once (start offset and anim speed of `move` included), at least 1. */
export function framesForClip(move: Pick<MoveData, 'animSpeed' | 'clipBinding'>, durationSec: number): number {
  const d = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0;
  return Math.max(1, Math.round(frameAtSourceTime(move, d)));
}

function clampRange(r: FrameRange, last: number): FrameRange | null {
  const s = Math.max(0, Math.round(r.startFrame));
  if (s > last) return null;
  return { startFrame: s, endFrame: Math.min(last, Math.max(s, Math.round(r.endFrame))) };
}

export function applyClipToMove(original: MoveData, input: ApplyClipInput): ApplyClipResult {
  const notes: string[] = [];
  const prev = original.clipBinding;
  const startTimeSec =
    input.startTimeSec !== undefined ? Math.max(0, input.startTimeSec) : prev && prev.clipName === input.clipName ? prev.startTimeSec : undefined;
  const binding: ClipBinding = { clipName: input.clipName };
  if (startTimeSec !== undefined && startTimeSec > 0) binding.startTimeSec = startTimeSec;

  // totalFrames: iterate because retiming can clip anim speed segments, which changes the frames needed.
  let wanted = framesForClip({ animSpeed: original.animSpeed, clipBinding: binding }, input.clipDurationSec);
  let move = retimeFromSnapshot(original, Math.min(wanted, MAX_TOTAL_FRAMES));
  for (let i = 0; i < 3; i++) {
    const w = framesForClip({ animSpeed: move.animSpeed, clipBinding: binding }, input.clipDurationSec);
    if (w === wanted) break;
    wanted = w;
    move = retimeFromSnapshot(original, Math.min(wanted, MAX_TOTAL_FRAMES));
  }
  if (move.totalFrames !== original.totalFrames) notes.push(`totalFrames ${original.totalFrames} → ${move.totalFrames}`);
  if (wanted > MAX_TOTAL_FRAMES) notes.push(`clip needs ${wanted} frames; clamped to ${MAX_TOTAL_FRAMES}`);
  const last = move.totalFrames - 1;

  // root motion + binding
  if (input.rootMotion) {
    const segs = input.rootMotion.segments
      .map((s) => {
        const r = clampRange(s, last);
        return r ? { ...s, ...r } : null;
      })
      .filter((s): s is RootMotionSegment => !!s);
    if (segs.length) {
      move.rootMotion = segs;
      binding.rootMotionBone = input.rootMotion.bone;
      notes.push(`rootMotion: ${segs.length} segment(s) from bone "${input.rootMotion.bone}", clip plays in place`);
    } else {
      notes.push('clip has no root travel: rootMotion kept as authored');
    }
  } else if (prev?.rootMotionBone && prev.clipName === input.clipName) {
    binding.rootMotionBone = prev.rootMotionBone;
  }
  move.clipBinding = binding;
  notes.push(`clipBinding "${binding.clipName}"${binding.startTimeSec ? ` @ ${binding.startTimeSec}s` : ''}`);

  // phase windows + hitboxes
  if (input.windows) {
    const active = clampRange(input.windows.active, last);
    if (active) {
      const oldActive = getPhaseSpan(move, 'active');
      const fresh: FrameWindow[] = [];
      const st = input.windows.startup ? clampRange(input.windows.startup, last) : null;
      if (st) fresh.push(createWindow('startup', st.startFrame, st.endFrame));
      fresh.push(createWindow('active', active.startFrame, active.endFrame));
      const rc = input.windows.recovery ? clampRange(input.windows.recovery, last) : null;
      if (rc) fresh.push(createWindow('recovery', rc.startFrame, rc.endFrame));
      move.windows = [...fresh, ...move.windows.filter((w) => !PHASE_TYPES.has(w.type))];
      if (oldActive && move.hitboxes.length) {
        const oLen = oldActive.endFrame - oldActive.startFrame;
        const nLen = active.endFrame - active.startFrame;
        const map = (f: number) => {
          const t = oLen > 0 ? (f - oldActive.startFrame) / oLen : 0;
          return Math.min(last, Math.max(0, Math.round(active.startFrame + t * nLen)));
        };
        move.hitboxes = move.hitboxes.map((h) => {
          const s = map(h.startFrame);
          return { ...h, startFrame: s, endFrame: Math.max(s, map(h.endFrame)) };
        });
      }
      notes.push(
        `windows: ${st ? `startup ${st.startFrame}–${st.endFrame}, ` : ''}active ${active.startFrame}–${active.endFrame}${rc ? `, recovery ${rc.startFrame}–${rc.endFrame}` : ''}`,
      );
    }
  }
  if (input.motionType && input.motionType !== move.motionType) {
    move.motionType = input.motionType;
    notes.push(`motionType ${original.motionType} → ${input.motionType}`);
  }
  return { move, notes, wantedFrames: wanted };
}

/**
 * Writes extracted root motion into a move WITHOUT changing its length (the inspector's "extract from clip"): segments
 * clamped into the move, `clipBinding` = the clip (offset kept when it is the bound clip) with `rootMotionBone`.
 * No segments (in-place clip) → the move unchanged (same object).
 */
export function applyExtractedRootMotion(move: MoveData, clipName: string, bone: string, segments: readonly RootMotionSegment[]): MoveData {
  const last = Math.max(0, Math.round(move.totalFrames) - 1);
  const segs = segments
    .map((s) => {
      const r = clampRange(s, last);
      return r ? { ...s, ...r } : null;
    })
    .filter((s): s is RootMotionSegment => !!s);
  if (!segs.length) return move;
  const prev = move.clipBinding;
  const binding: ClipBinding = { clipName };
  if (prev && prev.clipName === clipName && prev.startTimeSec !== undefined) binding.startTimeSec = prev.startTimeSec;
  binding.rootMotionBone = bone;
  return { ...structuredClone(move), rootMotion: segs, clipBinding: binding };
}
