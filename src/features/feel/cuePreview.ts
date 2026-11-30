import type { FeedbackCue } from '../../types/combat';
import { playCueSound, playSfx, resumeAudio, type SfxKind, type SfxOptions } from './audioSynth';

/**
 * Plays a cue's sound from a user gesture (preview buttons): resumes / creates the AudioContext
 * first, then plays. Camera shake / VFX cues are silent here (their visuals live in the viewport).
 * Never throws.
 */
export function previewCue(cue: Pick<FeedbackCue, 'type' | 'intensity' | 'pitch'>): Promise<void> {
  return resumeAudio().then(() => playCueSound(cue));
}

/** Same as playSfx, but resumes the AudioContext first (for buttons). */
export function previewSfx(kind: SfxKind, opts?: SfxOptions): Promise<void> {
  return resumeAudio().then(() => playSfx(kind, opts));
}
