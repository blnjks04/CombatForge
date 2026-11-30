/**
 * Resolution of `HitboxVolume.attachBone` against the current rig (pure, no React / R3F).
 */
import type { Object3D } from 'three';
import { ROOT_BONE } from '../../lib/constants';
import { getModelNode } from './modelLoader';
import { type LoadedModel, selectUsesCustomRig } from './modelStore';
import { type ProceduralSocket, isProceduralSocket } from './proceduralSockets';

export type AttachResolution =
  | { kind: 'root' }
  | { kind: 'bone'; node: Object3D }
  | { kind: 'socket'; socket: ProceduralSocket };

const ROOT: AttachResolution = { kind: 'root' };

/**
 * Where a hitbox attached to `bone` lives right now: a bone of the loaded GLB (custom mode), a
 * procedural mannequin socket (procedural mode), or the character root (unknown bone / 'root').
 */
export function resolveAttach(bone: string, rig: { mode: 'procedural' | 'custom'; model: LoadedModel | null }): AttachResolution {
  if (!bone || bone === ROOT_BONE) return ROOT;
  if (selectUsesCustomRig(rig) && rig.model) {
    const node = getModelNode(rig.model, bone);
    return node ? { kind: 'bone', node } : ROOT;
  }
  return isProceduralSocket(bone) ? { kind: 'socket', socket: bone } : ROOT;
}

