import type { FeedbackCue, MoveData } from '../../types/combat';
import { getCuesCrossed } from '../../lib/combatMath';
import { lastFrameIndex } from './timelineMath';

/*
 * Feedback-cue firing during playback (used by usePlaybackClock).
 *
 * Rule: cues fire ONLY while the clock is playing.
 * - Play starts at frame f: cues exactly at f fire (so a cue on frame 0 is heard when playing from 0).
 * - The clock advances prev -> next: cues in the half-open interval (prev, next] fire, in frame order.
 * - Loop wrap-around (next < prev): the tail (prev, last] fires first, then the head [0, next].
 * - Manual scrubbing / stepping / jumps while paused never fire cues; a jump of the playhead during
 *   playback (scrub) only resynchronises the clock, nothing between the old and new frame fires.
 */

const byFrame = (a: FeedbackCue, b: FeedbackCue) => a.frame - b.frame;

/** Cues located exactly on `frame`. */
export function cuesAtFrame(move: Pick<MoveData, 'feedbackCues'>, frame: number): FeedbackCue[] {
  return getCuesCrossed(move, frame - 1, frame).sort(byFrame);
}

/** Cues crossed by one clock step from `prev` to `next` (see the rule above). */
export function cuesForPlaybackStep(
  move: Pick<MoveData, 'feedbackCues' | 'totalFrames'>,
  prev: number,
  next: number,
  wrapped: boolean,
): FeedbackCue[] {
  if (wrapped) {
    const last = lastFrameIndex(move.totalFrames);
    return [...getCuesCrossed(move, prev, last).sort(byFrame), ...getCuesCrossed(move, -1, next).sort(byFrame)];
  }
  if (next <= prev) return [];
  return getCuesCrossed(move, prev, next).sort(byFrame);
}
