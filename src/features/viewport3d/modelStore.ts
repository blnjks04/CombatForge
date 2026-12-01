import { useMemo } from 'react';
import { create } from 'zustand';
import type { AnimationClip, Object3D } from 'three';
import type { MoveData } from '../../types/combat';
import { ROOT_BONE } from '../../lib/constants';
import { PROCEDURAL_SOCKETS } from './proceduralSockets';

/*
 * Runtime-only store for an imported GLB/GLTF character (Phase 3).
 *
 * NEVER persisted: it holds live three.js objects (scene graph, AnimationClips) that cannot be
 * serialized into the project JSON / LocalStorage. The project only references bones by NAME
 * (HitboxVolume.attachBone), so a project stays valid when no model is loaded (falls back to root).
 *
 * Contract (Phase 3-0): Worker A (gltf-gizmo) owns the importer and may EXTEND this store, but
 * must keep these exports and their meaning: RigMode, RigBoneInfo, LoadedModel, useModelStore
 * (mode/model/activeClipName/status/error + setters), selectBoneNames, useAttachBoneOptions.
 * Worker B (inspector) reads `useAttachBoneOptions()` for the hitbox bone dropdown.
 */

export type RigMode = 'procedural' | 'custom';

export interface RigBoneInfo {
  /** Object3D name, unique within the model (the importer de-duplicates names). */
  name: string;
  /** Parent bone/object name, null for the top-level node. */
  parent: string | null;
  /** Depth in the hierarchy (0 = top). */
  depth: number;
  /** True for THREE.Bone, false for a plain Object3D usable as a socket/empty. */
  isBone: boolean;
}

export interface LoadedModel {
  /** Unique id per load (changes when the same file is re-imported). */
  id: string;
  fileName: string;
  /** Root of the imported scene graph. Owned by the store; dispose when replaced. */
  scene: Object3D;
  clips: AnimationClip[];
  bones: RigBoneInfo[];
  /** Uniform scale the importer applies so the model stands ~1.8 m tall (1 = as authored). */
  fitScale: number;
}

export type ModelStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface ModelState {
  /** 'procedural' = built-in mannequin, 'custom' = the loaded GLB (only valid when `model` is set). */
  mode: RigMode;
  model: LoadedModel | null;
  /** Name of the AnimationClip synced to the timeline (null = bind pose). */
  activeClipName: string | null;
  status: ModelStatus;
  error: string | null;
  setMode: (mode: RigMode) => void;
  /** Replaces the loaded model (switches to 'custom' mode and selects the first clip). */
  setModel: (model: LoadedModel | null) => void;
  setActiveClip: (name: string | null) => void;
  setStatus: (status: ModelStatus, error?: string | null) => void;
  /** Unloads the model and returns to the procedural mannequin. */
  clear: () => void;
}

export const useModelStore = create<ModelState>()((set, get) => ({
  mode: 'procedural',
  model: null,
  activeClipName: null,
  status: 'idle',
  error: null,
  setMode: (mode) => set({ mode: mode === 'custom' && !get().model ? 'procedural' : mode }),
  setModel: (model) =>
    set({
      model,
      mode: model ? 'custom' : 'procedural',
      activeClipName: model?.clips[0]?.name ?? null,
      status: model ? 'ready' : 'idle',
      error: null,
    }),
  setActiveClip: (name) => set({ activeClipName: name }),
  setStatus: (status, error = null) => set({ status, error }),
  clear: () => set({ model: null, mode: 'procedural', activeClipName: null, status: 'idle', error: null }),
}));

/** Bone / socket names of the loaded model (empty when none is loaded). */
export const selectBoneNames = (s: ModelState): string[] => (s.model ? s.model.bones.map((b) => b.name) : []);

/** True when the custom GLB rig is the one shown (and bone names resolve against it). */
export const selectUsesCustomRig = (s: Pick<ModelState, 'mode' | 'model'>): boolean => s.mode === 'custom' && s.model !== null;

/**
 * Attach targets for the current rig, 'root' first: the loaded model's bones/sockets in custom
 * mode, otherwise the procedural mannequin's sockets (hand_r, weapon_r, ...).
 */
export function getAttachBoneOptions(s: Pick<ModelState, 'mode' | 'model'>): string[] {
  const names = selectUsesCustomRig(s) && s.model ? s.model.bones.map((b) => b.name) : [...PROCEDURAL_SOCKETS];
  return [ROOT_BONE, ...names.filter((n) => n !== ROOT_BONE)];
}

/**
 * Options for HitboxVolume.attachBone: 'root' first, then every bone/socket of the loaded model
 * (custom mode) or the procedural mannequin sockets (procedural mode).
 */
export function useAttachBoneOptions(): string[] {
  const model = useModelStore((s) => s.model);
  const mode = useModelStore((s) => s.mode);
  return useMemo(() => getAttachBoneOptions({ model, mode }), [model, mode]);
}

/** The AnimationClip currently synced to the timeline, if any. */
export function getActiveClip(s: Pick<ModelState, 'model' | 'activeClipName'>): AnimationClip | null {
  if (!s.model || !s.activeClipName) return null;
  return s.model.clips.find((c) => c.name === s.activeClipName) ?? null;
}

/**
 * Phase 4: the clip previewed for `move`: its `clipBinding.clipName` when the loaded model has that
 * clip, otherwise the toolbar's active clip (the pre-v3 behaviour for moves without a binding).
 */
export function getMoveClip(
  s: Pick<ModelState, 'model' | 'activeClipName'>,
  move: Pick<MoveData, 'clipBinding'> | null | undefined,
): AnimationClip | null {
  if (!s.model) return null;
  const bound = move?.clipBinding?.clipName;
  if (bound) {
    const c = s.model.clips.find((x) => x.name === bound);
    if (c) return c;
  }
  return getActiveClip(s);
}
