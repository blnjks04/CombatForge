import { type AnimationAction, type AnimationClip, AnimationMixer, LoopOnce, Matrix4, type Object3D, Quaternion, Vector3 } from 'three';
import { DEFAULT_FPS } from '../../lib/constants';
import { applyInPlace, type InPlaceSpec, rigSpaceMatrix } from '../../lib/motion/inPlace';
import { restoreRestPose } from '../../lib/motion/restPose';
import { clipTimeAtFrame } from './gltfImport';

/**
 * Poses an imported model from (clip, timeline frame): clip time = frame / 60, clamped to the
 * clip's duration (held on the last pose beyond it). No time accumulates inside the mixer, so
 * scrubbing, stepping and playback all give the same pose for the same frame. `clip = null`
 * shows the rest (bind) pose captured at import.
 *
 * Phase 5: an optional `InPlaceSpec` (lib/motion/inPlace, from `clipBinding.rootMotionBone`) removes that bone's
 * horizontal travel and yaw relative to the reference clip time, because the move's `rootMotion` carries it. Without
 * it the pose is exactly the pre-Phase-5 pose.
 */
export class TimelineClipPlayer {
  readonly mixer: AnimationMixer;
  private action: AnimationAction | null = null;
  private clip: AnimationClip | null | undefined = undefined;
  private frame = Number.NaN;
  private inPlaceKey = '';
  private inPlaceRef: { key: string; node: Object3D; ref: Matrix4 } | null = null;
  /**
   * The local transform the MIXER last wrote to the in-place bone, before applyInPlace changed it. three's
   * PropertyMixer only writes a property when its value changed, so it must find that value again on the next update.
   */
  private mixerLocal: { node: Object3D; p: Vector3; q: Quaternion; s: Vector3 } | null = null;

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
   * `inPlace` (Phase 5) plays the clip in place along that bone; null / undefined = as authored.
   */
  update(clip: AnimationClip | null, frame: number, timeSec?: number, inPlace?: InPlaceSpec | null): boolean {
    if (clip !== this.clip) {
      this.mixerLocal = null;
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
      this.inPlaceRef = null;
    }
    let t = 0;
    if (clip) {
      const d = Number.isFinite(clip.duration) && clip.duration > 0 ? clip.duration : 0;
      t = timeSec === undefined ? clipTimeAtFrame(frame, clip.duration, this.fps) : Math.min(d, Math.max(0, Number.isFinite(timeSec) ? timeSec : 0));
    }
    const ipKey = clip && inPlace ? `${inPlace.bone}\u0000${inPlace.refTimeSec}` : '';
    if (frame === this.frame && t === this.time && ipKey === this.inPlaceKey) return false;
    this.frame = frame;
    this.time = t;
    this.inPlaceKey = ipKey;
    const a = this.action;
    if (a && clip) {
      a.enabled = true;
      a.paused = false;
      this.restoreMixerLocal();
      const ref = ipKey ? this.inPlaceReference(a, ipKey, inPlace!) : null;
      a.time = t;
      this.mixer.update(0);
      if (ref) {
        const n = ref.node;
        this.mixerLocal = { node: n, p: n.position.clone(), q: n.quaternion.clone(), s: n.scale.clone() };
        this.root.updateMatrixWorld(true);
        applyInPlace(this.root, n, ref.ref);
      }
    }
    return true;
  }

  /** Rig-space matrix of the in-place bone at the reference time (cached per clip / bone / time). */
  private inPlaceReference(a: AnimationAction, key: string, spec: InPlaceSpec) {
    if (this.inPlaceRef?.key === key) return this.inPlaceRef;
    const node = this.root.getObjectByName(spec.bone);
    if (!node || node === this.root) {
      this.inPlaceRef = null;
      return null;
    }
    const d = this.clip && Number.isFinite(this.clip.duration) ? Math.max(0, this.clip.duration) : 0;
    a.time = Math.min(d, Math.max(0, Number.isFinite(spec.refTimeSec) ? spec.refTimeSec : 0));
    this.mixer.update(0);
    this.root.updateMatrixWorld(true);
    this.inPlaceRef = { key, node, ref: rigSpaceMatrix(this.root, node, new Matrix4()) };
    return this.inPlaceRef;
  }

  private restoreMixerLocal(): void {
    const m = this.mixerLocal;
    if (!m) return;
    m.node.position.copy(m.p);
    m.node.quaternion.copy(m.q);
    m.node.scale.copy(m.s);
    this.mixerLocal = null;
  }

  /** Forces the next update() to re-apply (e.g. after a remount). */
  invalidate(): void {
    this.restoreMixerLocal();
    this.clip = undefined;
    this.frame = Number.NaN;
    this.time = Number.NaN;
    this.inPlaceKey = '';
    this.inPlaceRef = null;
  }

  dispose(): void {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.root);
    this.action = null;
    this.invalidate();
  }
}
