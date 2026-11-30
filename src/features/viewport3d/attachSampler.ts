/**
 * Per-frame attach frames of bone/socket-attached hitboxes, for the dummy collision (hits.ts):
 * the same character-root-space frames the viewport renders, but evaluated at ANY move frame
 * without touching the live scene.
 * - procedural mode: mannequin sockets from computePose(move, frame) (pure FK),
 * - custom mode: bones of a graph-only clone of the loaded model posed by its own
 *   TimelineClipPlayer with the active clip (frame / 60, clamped like the viewport).
 */
import { type AnimationClip, Matrix4, type Object3D } from 'three';
import type { HitboxVolume, MoveData } from '../../types/combat';
import { getAttachBone } from '../../lib/combatMath';
import { ROOT_BONE } from '../../lib/constants';
import { TimelineClipPlayer } from './clipPlayer';
import type { AttachFrameAt } from './collision';
import { rigidMatrix } from './gizmoMath';
import { cloneWithRestPose } from './modelLoader';
import { getActiveClip, type LoadedModel, type ModelState, selectUsesCustomRig } from './modelStore';
import { computePose, getMotionTiming } from './pose';
import { getProceduralSocketMatrix, isProceduralSocket } from './proceduralSockets';

class BoneSampler {
  private readonly root: Object3D;
  private readonly player: TimelineClipPlayer;
  private readonly nodes = new Map<string, Object3D | null>();

  constructor(private readonly model: LoadedModel) {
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
  frameAt(clip: AnimationClip | null, frame: number, node: Object3D): Matrix4 {
    this.player.update(clip, frame);
    this.root.updateMatrixWorld(true);
    return rigidMatrix(node.matrixWorld, new Matrix4());
  }
}

const samplers = new WeakMap<LoadedModel, BoneSampler>();

function getSampler(model: LoadedModel): BoneSampler {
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
    const clip = getActiveClip(rig);
    return (hb) => {
      const bone = getAttachBone(hb);
      const node = bone === ROOT_BONE ? null : sampler.node(bone);
      return node ? (frame) => sampler.frameAt(clip, frame, node) : undefined;
    };
  }

  const timing = getMotionTiming(move);
  return (hb) => {
    const bone = getAttachBone(hb);
    if (!isProceduralSocket(bone)) return undefined;
    return (frame) => getProceduralSocketMatrix(computePose(move, frame, timing), bone);
  };
}
