/**
 * Per-frame attach frames of bone/socket-attached hitboxes, for the dummy collision (hits.ts):
 * the same character-root-space frames the viewport renders, but evaluated at ANY move frame
 * without touching the live scene.
 * - procedural mode: mannequin sockets from computePose(move, frame) (pure FK),
 * - custom mode: bones of a graph-only clone of the loaded model posed by its own
 *   TimelineClipPlayer with the active clip (frame / 60, clamped like the viewport).
 */
import { type AnimationClip, Matrix4, type Object3D, type Vector3 } from 'three';
import type { HitboxVolume, MoveData } from '../../types/combat';
import { getAttachBone } from '../../lib/combatMath';
import { ROOT_BONE } from '../../lib/constants';
import { clipTimeForMove, hasAnimWarp, poseFrameAt } from './animTime';
import { TimelineClipPlayer } from './clipPlayer';
import type { AttachFrameAt } from './collision';
import { rigidMatrix } from './gizmoMath';
import { cloneWithRestPose } from '../../lib/motion/restPose';
import { type InPlaceSpec, inPlaceSpecFor } from '../../lib/motion/inPlace';
import { getMoveClip, type LoadedModel, type ModelState, selectUsesCustomRig } from './modelStore';
import { computePose, getMotionTiming } from './pose';
import { getProceduralSocketMatrix, isProceduralSocket } from './proceduralSockets';

/** Anything with the imported scene graph and its bone list: a LoadedModel (viewport) or a lib/motion RigModel. */
export type SampleableRig = Pick<LoadedModel, 'scene' | 'bones'>;

export class BoneSampler {
  private readonly root: Object3D;
  private readonly player: TimelineClipPlayer;
  private readonly nodes = new Map<string, Object3D | null>();

  constructor(private readonly model: SampleableRig) {
    this.root = cloneWithRestPose(model.scene);
    this.player = new TimelineClipPlayer(this.root);
  }

  node(name: string): Object3D | null {
    if (!this.nodes.has(name)) {
      const known = this.model.bones.some((b) => b.name === name);
      this.nodes.set(name, known ? (this.root.getObjectByName(name) ?? null) : null);
    }
    return this.nodes.get(name) ?? null;
  }

  /** Rigid world matrix of `node` (character-root space: the model wrapper sits at the root). */
  frameAt(clip: AnimationClip | null, frame: number, node: Object3D, timeSec?: number, inPlace?: InPlaceSpec | null): Matrix4 {
    this.pose(clip, frame, timeSec, inPlace);
    return rigidMatrix(node.matrixWorld, new Matrix4());
  }

  /** Poses the clone at (clip, frame / time) and updates its world matrices. `inPlace`: see TimelineClipPlayer. */
  pose(clip: AnimationClip | null, frame: number, timeSec?: number, inPlace?: InPlaceSpec | null): void {
    this.player.update(clip, frame, timeSec, inPlace);
    this.root.updateMatrixWorld(true);
  }

  /** World position (character-root space) of a node after `pose()`. */
  worldPosition(node: Object3D, out: Vector3): Vector3 {
    return out.setFromMatrixPosition(node.matrixWorld);
  }

  /** Every node of the clone (for "did the pose change" checks). */
  allNodes(): Object3D[] {
    const out: Object3D[] = [];
    this.root.traverse((o) => void out.push(o));
    return out;
  }
}

const samplers = new WeakMap<SampleableRig, BoneSampler>();

/** Graph-only posable clone of the loaded model (shared, cached per model). */
export function getSampler(model: SampleableRig): BoneSampler {
  let s = samplers.get(model);
  if (!s) {
    s = new BoneSampler(model);
    samplers.set(model, s);
  }
  return s;
}

/**
 * Attach-frame lookup for `computeHitEvents`, or undefined when every hitbox of the move is in
 * root space (the fast, frame-independent path). Unknown bones resolve to root space.
 */
export function createAttachFrames(
  move: MoveData,
  rig: Pick<ModelState, 'mode' | 'model' | 'activeClipName'>,
): ((hb: HitboxVolume) => AttachFrameAt | undefined) | undefined {
  if (!move.hitboxes.some((hb) => getAttachBone(hb) !== ROOT_BONE)) return undefined;

  if (selectUsesCustomRig(rig) && rig.model) {
    const sampler = getSampler(rig.model);
    // Phase 4: the move's bound clip (fallback: toolbar clip) and its anim-speed warped time.
    const clip = getMoveClip(rig, move);
    const warped = hasAnimWarp(move) || !!move.clipBinding;
    const inPlace = inPlaceSpecFor(move, clip);
    return (hb) => {
      const bone = getAttachBone(hb);
      const node = bone === ROOT_BONE ? null : sampler.node(bone);
      if (!node) return undefined;
      return (frame) => sampler.frameAt(clip, frame, node, warped && clip ? clipTimeForMove(move, frame, clip.duration) : undefined, inPlace);
    };
  }

  const timing = getMotionTiming(move);
  return (hb) => {
    const bone = getAttachBone(hb);
    if (!isProceduralSocket(bone)) return undefined;
    return (frame) => getProceduralSocketMatrix(computePose(move, poseFrameAt(move, frame), timing), bone);
  };
}
