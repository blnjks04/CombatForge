import type { FeedbackCue, FeelOptions, MoveData } from '../../types/combat';
import { buildFeelTimeline, CUE_DEFAULT_TICKS, type FeelTick } from '../../lib/feelTimeline';
import { resolveFeelOptions } from '../../lib/hitFeel';
import { useCombatStore } from '../../store/useCombatStore';
import { createIdlePlaybackFx, usePlaybackFx } from '../../store/usePlaybackFx';
import { playCueSound, playSfx, resumeAudio, RUMBLE_DEFAULT_FRAMES, type SfxKind, type SfxOptions, type SoundCue } from './audioSynth';
import { playRumble } from './rumble';

/*
 * "Preview this cue" (timeline selection strip, inspector cue editor). Works for all nine kinds:
 * - sound (sfx_swing / sfx_impact / rumble / slow_mo, see audioSynth.playCueSound);
 * - rumble also drives connected gamepads (Gamepad API) for its duration;
 * - visual kinds (camera_shake, hit_flash, screen_flash, fov_kick, slow_mo, rumble indicator) play a
 *   short one-shot effect: the cue alone is expanded with lib/feelTimeline (so the numbers match
 *   playback exactly, scaled by FeelOptions) and published to usePlaybackFx tick by tick, holding the
 *   current playhead frame. Skipped while the Studio clock is playing (it owns usePlaybackFx).
 *   vfx_spark is drawn by the viewport from the move frame only (no preview fx besides the frame).
 * Everything is scaled by the project's FeelOptions unless `opts.feel` is given. Never throws.
 */

export type PreviewCue = SoundCue & Partial<Pick<FeedbackCue, 'fovDeg' | 'color' | 'id'>>;

export interface PreviewOptions {
  /** Feedback multipliers; default = the active project's (resolved). */
  feel?: FeelOptions | null;
  /** Frame to hold while the effect plays; default = the store's currentFrame. */
  frame?: number;
}

const VISUAL_KINDS = new Set<FeedbackCue['type']>(['camera_shake', 'hit_flash', 'screen_flash', 'fov_kick', 'slow_mo', 'rumble']);

/** Presentation ticks of a cue played on its own (pure; used by the preview and tests). */
export function cuePreviewTicks(cue: PreviewCue, feel?: FeelOptions | null): FeelTick[] {
  if (!VISUAL_KINDS.has(cue.type)) return [];
  // a slow-mo cue has no visible effect besides time scale: the probe move must last its whole duration
  const slowDur = cue.type === 'slow_mo' ? (cue.durationFrames ?? CUE_DEFAULT_TICKS.slow_mo) + 1 : 0;
  const probe: MoveData = {
    id: '__cue_preview',
    name: 'preview',
    totalFrames: Math.max(1, slowDur),
    fps: 60,
    staminaCost: 0,
    poiseDamage: 0,
    baseDamage: 0,
    hitstopFrames: 0,
    knockback: [0, 0, 0],
    motionType: 'horizontal_slash',
    windows: [],
    hitboxes: [],
    nextCombos: [],
    feedbackCues: [
      {
        id: cue.id ?? '__cue',
        frame: 0,
        type: cue.type,
        intensity: cue.intensity,
        ...(cue.durationFrames !== undefined ? { durationFrames: cue.durationFrames } : {}),
        ...(cue.timeScale !== undefined ? { timeScale: cue.timeScale } : {}),
        ...(cue.fovDeg !== undefined ? { fovDeg: cue.fovDeg } : {}),
        ...(cue.color !== undefined ? { color: cue.color } : {}),
      },
    ],
  };
  const tl = buildFeelTimeline(probe, [], { feel: feel ?? null });
  const dur = slowDur || tl.ticks.length;
  return tl.ticks.slice(0, Math.max(1, Math.min(tl.ticks.length, dur)));
}

let previewRaf = 0;

function stopPreviewFx(frame: number): void {
  if (previewRaf && typeof window !== 'undefined') window.cancelAnimationFrame(previewRaf);
  previewRaf = 0;
  if (!useCombatStore.getState().isPlaying) usePlaybackFx.getState().publish(createIdlePlaybackFx(frame));
}

/** Publishes the cue's one-shot effect to usePlaybackFx (real-time, 60 Hz ticks). Returns the tick count. */
export function runCuePreviewFx(cue: PreviewCue, opts: PreviewOptions = {}): number {
  if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') return 0;
  const s = useCombatStore.getState();
  if (s.isPlaying) return 0;
  const feel = opts.feel !== undefined ? opts.feel : resolveFeelOptions(s.project);
  const ticks = cuePreviewTicks(cue, feel);
  if (!ticks.length) return 0;
  const frame = opts.frame ?? s.currentFrame;
  if (previewRaf) window.cancelAnimationFrame(previewRaf);
  let t0: number | null = null;
  const step = (ts: number) => {
    previewRaf = 0;
    if (useCombatStore.getState().isPlaying) return; // the clock took over
    if (t0 === null) t0 = ts;
    const i = Math.floor(((ts - t0) / 1000) * 60);
    if (i >= ticks.length) {
      stopPreviewFx(useCombatStore.getState().currentFrame);
      return;
    }
    const tk = ticks[i];
    usePlaybackFx.getState().publish({
      source: 'playing',
      tick: i,
      frame,
      hitstop: { active: false, progress: 0, mode: 'freeze' },
      timeScale: tk.timeScale,
      victim: { ...tk.victim, phase: 'idle', offset: [0, 0, 0], shake: [0, 0, 0] },
      camera: tk.camera,
      cuesFired: i === 0 ? tk.cuesFired : [],
    });
    previewRaf = window.requestAnimationFrame(step);
  };
  previewRaf = window.requestAnimationFrame(step);
  return ticks.length;
}

/**
 * Previews a cue from a user gesture (preview buttons): resumes / creates the AudioContext, plays
 * its sound, rumbles pads, and plays the visual effect. Never throws.
 */
export function previewCue(cue: PreviewCue, opts: PreviewOptions = {}): Promise<void> {
  let feel: FeelOptions | null = null;
  try {
    feel = opts.feel !== undefined ? opts.feel : resolveFeelOptions(useCombatStore.getState().project);
    if (cue.type === 'rumble') {
      const frames = cue.durationFrames !== undefined && cue.durationFrames > 0 ? cue.durationFrames : RUMBLE_DEFAULT_FRAMES;
      playRumble((Number.isFinite(cue.intensity) ? cue.intensity : 0) * (feel?.rumbleScale ?? 1), (frames * 1000) / 60);
    }
    runCuePreviewFx(cue, { ...opts, feel });
  } catch {
    /* preview is best-effort */
  }
  return resumeAudio().then(() => playCueSound(cue, { feel }));
}

/** Same as playSfx, but resumes the AudioContext first (for buttons). */
export function previewSfx(kind: SfxKind, opts?: SfxOptions): Promise<void> {
  return resumeAudio().then(() => playSfx(kind, opts));
}
