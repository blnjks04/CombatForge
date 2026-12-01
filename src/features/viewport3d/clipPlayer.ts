import { type AnimationAction, type AnimationClip, AnimationMixer, LoopOnce, type Object3D } from 'three';
import { DEFAULT_FPS } from '../../lib/constants';
import { clipTimeAtFrame } from './gltfImport';
import { restoreRestPose } from './modelLoader';

/**
 * Poses an imported model from (clip, timeline frame): clip time = frame / 60, clamped to the
 * clip's duration (held on the last pose beyond it). No time accumulates inside the mixer, so
 * scrubbing, stepping and playback all give the same pose for the same frame. `clip = null`
 * shows the rest (bind) pose captured at import.
 */
export class TimelineClipPlayer {
  readonly mixer: AnimationMixer;
  private action: AnimationAction | null = null;
  private clip: AnimationClip | null | undefined = undefined;
  private frame = Number.NaN;

  constructor(
    readonly root: Object3D,
    private readonly fps: number = DEFAULT_FPS,
  ) {
    this.mixer = new AnimationMixer(root);
  }

  private time = Number.NaN;

  /**
   * Applies the pose; returns false when nothing changed since the last call. `timeSec` overrides
   * the clip time (Phase 4 anim speed / clip binding, see animTime.ts); default = frame / 60.
   */
  update(clip: AnimationClip | null, frame: number, timeSec?: number): boolean {
    if (clip !== this.clip) {
      this.mixer.stopAllAction();
      restoreRestPose(this.root);
      this.action = null;
      if (clip) {
        const a = this.mixer.clipAction(clip);
        a.setLoop(LoopOnce, 1);
        a.clampWhenFinished = true;
        a.play();
        this.action = a;
      }
      this.clip = clip;
      this.frame = Number.NaN;
      this.time = Number.NaN;
    }
    let t = 0;
    if (clip) {
      const d = Number.isFinite(clip.duration) && clip.duration > 0 ? clip.duration : 0;
      t = timeSec === undefined ? clipTimeAtFrame(frame, clip.duration, this.fps) : Math.min(d, Math.max(0, Number.isFinite(timeSec) ? timeSec : 0));
    }
    if (frame === this.frame && t === this.time) return false;
    this.frame = frame;
    this.time = t;
    const a = this.action;
    if (a && clip) {
      a.enabled = true;
      a.paused = false;
      a.time = t;
      this.mixer.update(0);
    }
    return true;
  }

  /** Forces the next update() to re-apply (e.g. after a remount). */
  invalidate(): void {
    this.clip = undefined;
    this.frame = Number.NaN;
    this.time = Number.NaN;
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.root);
    this.action = null;
    this.invalidate();
  }
}
