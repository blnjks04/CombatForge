import { create } from 'zustand';
import { produce, type Draft } from 'immer';
import type {
  AnimSpeedSegment,
  BaselineProfile,
  BaselineRole,
  ChargeSettings,
  ClipBinding,
  ComboInput,
  ComboLink,
  ComboRoute,
  CombatProject,
  EnemyAttackPattern,
  EnemyProfile,
  FeedbackCue,
  FeelOptions,
  FrameWindow,
  FrameWindowType,
  HitboxVolume,
  HitReaction,
  HitstopSettings,
  HurtboxVolume,
  HurtboxWindow,
  MoveData,
  PlayerStats,
  RootMotionSegment,
  TargetingSettings,
  WeaponArchetype,
} from '../types/combat';
import { CORRUPT_STORAGE_KEY, HISTORY_LIMIT, STORAGE_KEY, type PlaybackSpeed, type TabId } from '../lib/constants';
import { removeProfile, setMoveRole, setWeaponBaseline, upsertProfile, type WeaponBaselinePatch } from '../lib/baseline/edit';
import {
  cloneMoveWithNewIds,
  cloneWeaponWithNewIds,
  createAnimSpeedSegment,
  createChargeSettings,
  createComboLink,
  createEnemy,
  createEnemyPattern,
  createFeedbackCue,
  createFeelOptions,
  createHitbox,
  createHitReaction,
  createHitstopSettings,
  createHurtbox,
  createHurtboxWindow,
  createMove,
  createRootMotionSegment,
  createRoute,
  createTargetingSettings,
  createWarpSettings,
  createWeapon,
  createWindow,
} from '../lib/factories';
import { createId } from '../lib/id';
import { findEnemy, findMove, findWeapon, lastFrame } from '../lib/combatMath';
import { parseProjectJSON, sanitizeSelection, serializeProject, type ParseResult } from '../lib/projectIO';
import { downloadTextFile, pickTextFile } from '../lib/download';
import { notify } from '../lib/notify';
import { createDefaultProject, getPresetById } from '../data/presets/defaultPresets';

/* =============================================================================
 * CombatForge central store (Zustand + immer snapshots)
 *
 * - `project` is immutable; every edit goes through an action that records an
 *   undo snapshot (HistoryEntry) unless it is a selection-only change.
 * - Continuous gestures (drags): call beginBatch() on pointer-down, mutate freely,
 *   endBatch() on pointer-up -> exactly ONE undo step.
 * - Sliders / typing: pass { coalesceKey } so rapid edits collapse into one step.
 * - Selection (active weapon / move / enemy) lives in `project` (it is persisted)
 *   but never creates undo steps.
 * ========================================================================== */

export interface HistoryEntry {
  project: CombatProject;
  label: string;
  at: number;
}

export interface MutateOptions {
  /** Consecutive mutations sharing this key within COALESCE_MS collapse into one undo step. */
  coalesceKey?: string;
  /** Apply without recording an undo step. */
  skipHistory?: boolean;
}

export const COALESCE_MS = 800;

type MovePatch = Partial<Omit<MoveData, 'id'>>;
type WindowPatch = Partial<Omit<FrameWindow, 'id'>>;
type HitboxPatch = Partial<Omit<HitboxVolume, 'id'>>;
type WeaponPatch = Partial<Omit<WeaponArchetype, 'id' | 'moves'>>;
type EnemyPatch = Partial<Omit<EnemyProfile, 'id'>>;
type LinkPatch = Partial<Omit<ComboLink, 'id'>>;
type RoutePatch = Partial<Omit<ComboRoute, 'id'>>;
type RootMotionPatch = Partial<Omit<RootMotionSegment, 'id'>>;
type CuePatch = Partial<Omit<FeedbackCue, 'id'>>;
type PatternPatch = Partial<Omit<EnemyAttackPattern, 'id'>>;
type AnimSpeedPatch = Partial<Omit<AnimSpeedSegment, 'id'>>;
type HurtboxWindowPatch = Partial<Omit<HurtboxWindow, 'id'>>;
type HurtboxPatch = Partial<Omit<HurtboxVolume, 'id'>>;
export type WarpSettings = NonNullable<TargetingSettings['warp']>;

/** One entry of `applyMoveBatch`: the move with id `moveId` is replaced by `move` (its id is forced to `moveId`). */
export interface MoveBatchEdit {
  moveId: string;
  move: MoveData;
}

/** Where a hurtbox lives (see `findHurtbox`). */
export type HurtboxOwner = { kind: 'player' } | { kind: 'enemy'; enemyId: string };

export interface CombatState {
  // ---- data
  project: CombatProject;
  past: HistoryEntry[];
  future: HistoryEntry[];

  // ---- ui / playback
  activeTab: TabId;
  currentFrame: number;
  isPlaying: boolean;
  playbackSpeed: PlaybackSpeed;
  isLooping: boolean;
  selectedWindowId: string | null;
  selectedHitboxId: string | null;
  activeRouteId: string | null;
  /** v2: selected root motion segment / feedback cue of the active move (timeline + inspector). */
  selectedRootMotionId: string | null;
  selectedCueId: string | null;
  /** v3: selected anim speed segment / hurtbox window of the active move. */
  selectedAnimSpeedId: string | null;
  selectedHurtboxWindowId: string | null;
  /** v3: selected hurtbox volume (player or any enemy; ids are project-wide unique, see findHurtbox). */
  selectedHurtboxId: string | null;
  lastSavedAt: number | null;

  // ---- internal (do not use from UI)
  _batch: { base: CombatProject; label: string } | null;
  _lastCoalesce: { key: string; at: number } | null;

  // ---- navigation & selection (no history)
  setActiveTab: (tab: TabId) => void;
  selectWeapon: (weaponId: string) => void;
  selectMove: (moveId: string) => void;
  selectEnemy: (enemyId: string) => void;
  selectWindow: (windowId: string | null) => void;
  selectHitbox: (hitboxId: string | null) => void;
  setActiveRoute: (routeId: string | null) => void;
  selectRootMotion: (segmentId: string | null) => void;
  selectCue: (cueId: string | null) => void;
  selectAnimSpeed: (segmentId: string | null) => void;
  selectHurtboxWindow: (windowId: string | null) => void;
  selectHurtbox: (hurtboxId: string | null) => void;

  // ---- playback (no history)
  setCurrentFrame: (frame: number) => void;
  stepFrame: (delta: number) => void;
  play: () => void;
  pause: () => void;
  togglePlay: () => void;
  setPlaybackSpeed: (speed: PlaybackSpeed) => void;
  toggleLoop: () => void;
  setLooping: (loop: boolean) => void;

  // ---- history
  undo: () => void;
  redo: () => void;
  beginBatch: (label: string) => void;
  endBatch: () => void;
  cancelBatch: () => void;
  clearHistory: () => void;

  // ---- generic mutation
  mutate: (label: string, recipe: (draft: Draft<CombatProject>) => void, opts?: MutateOptions) => void;

  // ---- project
  renameProject: (name: string) => void;
  loadProject: (project: CombatProject, label?: string) => void;
  loadPreset: (presetId: string) => boolean;
  importProjectJSON: (text: string) => ParseResult;
  exportProjectJSON: () => string;
  saveProjectToFile: () => void;
  openProjectFile: () => Promise<boolean>;

  // ---- weapons
  addWeapon: (partial?: Partial<WeaponArchetype>) => string;
  duplicateWeapon: (weaponId: string) => string | null;
  updateWeapon: (weaponId: string, patch: WeaponPatch, opts?: MutateOptions) => void;
  removeWeapon: (weaponId: string) => boolean;

  // ---- moves
  addMove: (weaponId: string, partial?: Partial<MoveData>) => string | null;
  duplicateMove: (moveId: string) => string | null;
  updateMove: (moveId: string, patch: MovePatch, opts?: MutateOptions) => void;
  mutateMove: (moveId: string, label: string, recipe: (move: Draft<MoveData>) => void, opts?: MutateOptions) => void;
  removeMove: (moveId: string) => boolean;
  reorderMove: (weaponId: string, fromIndex: number, toIndex: number) => void;
  setMoveGraphPosition: (moveId: string, pos: { x: number; y: number }, opts?: MutateOptions) => void;

  // ---- frame windows
  addWindow: (moveId: string, type: FrameWindowType, startFrame: number, endFrame: number) => string | null;
  updateWindow: (moveId: string, windowId: string, patch: WindowPatch, opts?: MutateOptions) => void;
  removeWindow: (moveId: string, windowId: string) => void;

  // ---- hitboxes
  addHitbox: (moveId: string, partial?: Partial<HitboxVolume>) => string | null;
  duplicateHitbox: (moveId: string, hitboxId: string) => string | null;
  updateHitbox: (moveId: string, hitboxId: string, patch: HitboxPatch, opts?: MutateOptions) => void;
  removeHitbox: (moveId: string, hitboxId: string) => void;

  // ---- combo links & routes
  addComboLink: (sourceMoveId: string, targetMoveId: string, input?: ComboInput, cancelFrame?: number) => string | null;
  updateComboLink: (sourceMoveId: string, linkId: string, patch: LinkPatch, opts?: MutateOptions) => void;
  removeComboLink: (sourceMoveId: string, linkId: string) => void;
  addRoute: (weaponId: string, name: string, moveIds: string[]) => string | null;
  updateRoute: (weaponId: string, routeId: string, patch: RoutePatch, opts?: MutateOptions) => void;
  removeRoute: (weaponId: string, routeId: string) => void;

  // ---- enemies & player
  addEnemy: (partial?: Partial<EnemyProfile>) => string;
  duplicateEnemy: (enemyId: string) => string | null;
  updateEnemy: (enemyId: string, patch: EnemyPatch, opts?: MutateOptions) => void;
  removeEnemy: (enemyId: string) => boolean;
  updatePlayer: (patch: Partial<PlayerStats>, opts?: MutateOptions) => void;

  // ---- v2: root motion, feedback cues, bone attach, montage path, enemy patterns
  addRootMotionSegment: (moveId: string, partial?: Partial<RootMotionSegment>) => string | null;
  updateRootMotionSegment: (moveId: string, segmentId: string, patch: RootMotionPatch, opts?: MutateOptions) => void;
  removeRootMotionSegment: (moveId: string, segmentId: string) => void;
  addFeedbackCue: (moveId: string, partial?: Partial<FeedbackCue>) => string | null;
  updateFeedbackCue: (moveId: string, cueId: string, patch: CuePatch, opts?: MutateOptions) => void;
  removeFeedbackCue: (moveId: string, cueId: string) => void;
  /** null or 'root' detaches (stored as 'root'); any other name attaches to that GLB bone/socket. */
  setHitboxAttachBone: (moveId: string, hitboxId: string, bone: string | null) => void;
  /** Empty string / null clears the override (exporters derive a default path). */
  setMoveMontagePath: (moveId: string, path: string | null, opts?: MutateOptions) => void;
  addEnemyPattern: (enemyId: string, partial?: Partial<EnemyAttackPattern>) => string | null;
  duplicateEnemyPattern: (enemyId: string, patternId: string) => string | null;
  updateEnemyPattern: (enemyId: string, patternId: string, patch: PatternPatch, opts?: MutateOptions) => void;
  removeEnemyPattern: (enemyId: string, patternId: string) => void;
  reorderEnemyPattern: (enemyId: string, fromIndex: number, toIndex: number) => void;

  // ---- v3: hit feel (all undoable; the store does not clamp, editors clamp with FEEL_LIMITS)
  /** Enables authored hitstop (seeded from the move's legacy hitstopFrames) and/or patches it. */
  setHitstop: (moveId: string, patch?: Partial<HitstopSettings>, opts?: MutateOptions) => void;
  /** Back to the legacy `hitstopFrames` behaviour. */
  clearHitstop: (moveId: string) => void;
  setHitReaction: (moveId: string, patch?: Partial<HitReaction>, opts?: MutateOptions) => void;
  clearHitReaction: (moveId: string) => void;
  addAnimSpeedSegment: (moveId: string, partial?: Partial<AnimSpeedSegment>) => string | null;
  updateAnimSpeedSegment: (moveId: string, segmentId: string, patch: AnimSpeedPatch, opts?: MutateOptions) => void;
  removeAnimSpeedSegment: (moveId: string, segmentId: string) => void;
  /** Replaces the binding; `null` (or an empty clipName) clears it. */
  setClipBinding: (moveId: string, binding: ClipBinding | null, opts?: MutateOptions) => void;
  clearClipBinding: (moveId: string) => void;
  setCharge: (moveId: string, patch?: Partial<ChargeSettings>, opts?: MutateOptions) => void;
  clearCharge: (moveId: string) => void;
  /** `null` clears (legacy 10-frame buffer). */
  setInputBuffer: (moveId: string, frames: number | null, opts?: MutateOptions) => void;
  /** Enables / patches targeting (turn rate, tracking frames). `warp` in the patch is ignored: use setTargetingWarp. */
  setTargeting: (moveId: string, patch?: Partial<Omit<TargetingSettings, 'warp'>>, opts?: MutateOptions) => void;
  /** Removes targeting including its warp. */
  clearTargeting: (moveId: string) => void;
  /** Enables / patches motion warping (creates default targeting first when the move has none). */
  setTargetingWarp: (moveId: string, patch?: Partial<WarpSettings>, opts?: MutateOptions) => void;
  clearTargetingWarp: (moveId: string) => void;
  addHurtboxWindow: (moveId: string, partial?: Partial<HurtboxWindow>) => string | null;
  updateHurtboxWindow: (moveId: string, windowId: string, patch: HurtboxWindowPatch, opts?: MutateOptions) => void;
  removeHurtboxWindow: (moveId: string, windowId: string) => void;
  /**
   * Adds a hurtbox and selects it. On an enemy without authored hurtboxes the first add is the body
   * capsule; when the first added volume is NOT the default body (other shape / size / place / ×),
   * the implicit default body is materialised first so body hits keep landing (one undo step).
   */
  addEnemyHurtbox: (enemyId: string, partial?: Partial<HurtboxVolume>) => string | null;
  updateEnemyHurtbox: (enemyId: string, hurtboxId: string, patch: HurtboxPatch, opts?: MutateOptions) => void;
  removeEnemyHurtbox: (enemyId: string, hurtboxId: string) => void;
  /** Same first-add rule as `addEnemyHurtbox` on `project.playerHurtboxes`. */
  addPlayerHurtbox: (partial?: Partial<HurtboxVolume>) => string;
  updatePlayerHurtbox: (hurtboxId: string, patch: HurtboxPatch, opts?: MutateOptions) => void;
  removePlayerHurtbox: (hurtboxId: string) => void;
  /** Merges into project.feelOptions (created from the all-1 defaults when absent). */
  setFeelOptions: (patch: Partial<FeelOptions>, opts?: MutateOptions) => void;
  /** Removes project.feelOptions (= all 1, legacy). */
  clearFeelOptions: () => void;
  /**
   * Replaces a whole move in place (id kept). One undo step; rapid calls with the same
   * `opts.coalesceKey` merge into one step (drag gestures). Returns false for an unknown move.
   */
  replaceMove: (moveId: string, nextMove: MoveData, label?: string, opts?: MutateOptions) => boolean;
  /** Replaces many moves at once as ONE undo step. Unknown ids are skipped. Returns the number replaced. */
  applyMoveBatch: (label: string, edits: readonly MoveBatchEdit[]) => number;

  // ------------------------------------------------------------ Phase 5: baseline (project.baseline, lib/baseline/edit)
  /** Sets / clears (null) a weapon's baseline profile, intensity, tempo. One undo step; empty settings are pruned. */
  setBaselineWeapon: (weaponId: string, patch: WeaponBaselinePatch, opts?: MutateOptions) => void;
  /** Sets the baseline role of a move (`null` = inferred again). */
  setBaselineMoveRole: (moveId: string, role: BaselineRole | null) => void;
  /** Adds or replaces (same id) a stored custom / reference profile (sanitized). Returns its id. */
  upsertBaselineProfile: (profile: BaselineProfile) => string;
  /** Removes a stored profile and every weapon assignment to it. */
  removeBaselineProfile: (profileId: string) => void;
  /** Removes `project.baseline` (default table, inferred roles). */
  clearBaseline: () => void;
}

// ----------------------------------------------------------------------------- helpers

function draftMove(d: Draft<CombatProject>, moveId: string): Draft<MoveData> | undefined {
  for (const w of d.weapons) {
    const m = w.moves.find((x) => x.id === moveId);
    if (m) return m;
  }
  return undefined;
}

function draftWeapon(d: Draft<CombatProject>, weaponId: string): Draft<WeaponArchetype> | undefined {
  return d.weapons.find((w) => w.id === weaponId);
}

/**
 * Object.assign that DELETES keys whose patch value is `undefined`, so optional fields can be cleared
 * with `{ field: undefined }` (window.condition, cue.trigger, link.direction, player.guard, ...).
 */
function assignPatch(target: object, patch: object): void {
  const t = target as Record<string, unknown>;
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete t[k];
    else t[k] = v;
  }
}

/** Finds a hurtbox by id in project.playerHurtboxes or any enemy's hurtboxes. */
export function findHurtbox(
  project: CombatProject,
  hurtboxId: string | null | undefined,
): { owner: HurtboxOwner; hurtbox: HurtboxVolume } | undefined {
  if (!hurtboxId) return undefined;
  const p = project.playerHurtboxes?.find((h) => h.id === hurtboxId);
  if (p) return { owner: { kind: 'player' }, hurtbox: p };
  for (const e of project.enemies) {
    const h = e.hurtboxes?.find((x) => x.id === hurtboxId);
    if (h) return { owner: { kind: 'enemy', enemyId: e.id }, hurtbox: h };
  }
  return undefined;
}

/** Re-derives UI state that depends on the project (frame clamp, stale selections). */
function deriveUi(state: CombatState, project: CombatProject): Partial<CombatState> {
  const p = sanitizeSelection(project);
  const found = findMove(p, p.activeMoveId);
  const move = found?.move;
  const maxFrame = move ? lastFrame(move) : 0;
  const weapon = findWeapon(p, p.activeWeaponId);
  const out: Partial<CombatState> = { project: p };
  if (state.currentFrame > maxFrame) out.currentFrame = maxFrame;
  if (state.selectedWindowId && !move?.windows.some((w) => w.id === state.selectedWindowId)) out.selectedWindowId = null;
  if (state.selectedHitboxId && !move?.hitboxes.some((h) => h.id === state.selectedHitboxId)) out.selectedHitboxId = null;
  if (state.selectedRootMotionId && !move?.rootMotion?.some((r) => r.id === state.selectedRootMotionId)) out.selectedRootMotionId = null;
  if (state.selectedCueId && !move?.feedbackCues?.some((c) => c.id === state.selectedCueId)) out.selectedCueId = null;
  if (state.selectedAnimSpeedId && !move?.animSpeed?.some((a) => a.id === state.selectedAnimSpeedId)) out.selectedAnimSpeedId = null;
  if (state.selectedHurtboxWindowId && !move?.hurtboxWindows?.some((h) => h.id === state.selectedHurtboxWindowId)) {
    out.selectedHurtboxWindowId = null;
  }
  if (state.selectedHurtboxId && !findHurtbox(p, state.selectedHurtboxId)) out.selectedHurtboxId = null;
  if (state.activeRouteId && !weapon?.comboRoutes.some((r) => r.id === state.activeRouteId)) {
    out.activeRouteId = weapon?.comboRoutes[0]?.id ?? null;
  } else if (!state.activeRouteId && weapon?.comboRoutes.length) {
    out.activeRouteId = weapon.comboRoutes[0].id;
  }
  return out;
}

function pushPast(past: HistoryEntry[], entry: HistoryEntry): HistoryEntry[] {
  const next = [...past, entry];
  return next.length > HISTORY_LIMIT ? next.slice(next.length - HISTORY_LIMIT) : next;
}

/** Applies the restored snapshot while keeping the current selection when still valid. */
function restoreWithSelection(snapshot: CombatProject, current: CombatProject): CombatProject {
  const keep = {
    ...snapshot,
    activeWeaponId: current.activeWeaponId,
    activeMoveId: current.activeMoveId,
    activeEnemyId: current.activeEnemyId,
  };
  const moveOk = !!findMove(keep, keep.activeMoveId);
  const enemyOk = !!findEnemy(keep, keep.activeEnemyId);
  return sanitizeSelection({
    ...keep,
    activeWeaponId: moveOk ? (findMove(keep, keep.activeMoveId)?.weapon.id ?? null) : snapshot.activeWeaponId,
    activeMoveId: moveOk ? keep.activeMoveId : snapshot.activeMoveId,
    activeEnemyId: enemyOk ? keep.activeEnemyId : snapshot.activeEnemyId,
  });
}

// ----------------------------------------------------------------------------- persistence

export interface StoredProjectRead {
  /** The restored project, or null (nothing stored / unreadable). */
  project: CombatProject | null;
  /** True when something WAS stored but could not be parsed / normalized into a usable project. */
  corrupt: boolean;
  /** The raw stored string (null when nothing was stored or storage is unavailable). */
  raw: string | null;
}

/** Reads the autosave and tells "nothing saved" apart from "saved but unreadable". */
export function readStoredProject(): StoredProjectRead {
  let raw: string | null = null;
  try {
    if (typeof window === 'undefined' || !window.localStorage) return { project: null, corrupt: false, raw: null };
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return { project: null, corrupt: false, raw: null };
  }
  if (!raw) return { project: null, corrupt: false, raw };
  try {
    const res = parseProjectJSON(raw);
    if (res.ok && res.project.weapons.length > 0) return { project: res.project, corrupt: false, raw };
  } catch {
    // fall through: unreadable
  }
  return { project: null, corrupt: true, raw };
}

export function loadProjectFromStorage(): CombatProject | null {
  return readStoredProject().project;
}

/**
 * Keeps an unreadable autosave before anything can overwrite it: copies the raw string to
 * CORRUPT_STORAGE_KEY and warns the user (toast). Returns whether the backup was written.
 */
function backupCorruptAutosave(raw: string): boolean {
  let ok = false;
  try {
    window.localStorage.setItem(CORRUPT_STORAGE_KEY, raw);
    ok = true;
  } catch {
    ok = false;
  }
  notify(
    'warning',
    '저장된 프로젝트를 읽을 수 없습니다',
    ok
      ? `샘플 프로젝트로 시작합니다. 읽지 못한 원본은 브라우저 저장소 "${CORRUPT_STORAGE_KEY}"에 백업해 두었습니다.`
      : '샘플 프로젝트로 시작합니다. 원본 백업에도 실패했습니다 (저장 공간 부족).',
    12000,
  );
  return ok;
}

export function saveProjectToStorage(project: CombatProject): boolean {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(project));
    return true;
  } catch {
    return false;
  }
}

function initialProject(): CombatProject {
  const read = readStoredProject();
  if (read.corrupt && read.raw !== null) backupCorruptAutosave(read.raw);
  return sanitizeSelection(read.project ?? createDefaultProject());
}

function initialData(project: CombatProject) {
  const weapon = findWeapon(project, project.activeWeaponId);
  return {
    project,
    past: [] as HistoryEntry[],
    future: [] as HistoryEntry[],
    activeTab: 'studio' as TabId,
    currentFrame: 0,
    isPlaying: false,
    playbackSpeed: 1 as PlaybackSpeed,
    isLooping: true,
    selectedWindowId: null,
    selectedHitboxId: null,
    activeRouteId: weapon?.comboRoutes[0]?.id ?? null,
    selectedRootMotionId: null,
    selectedCueId: null,
    selectedAnimSpeedId: null,
    selectedHurtboxWindowId: null,
    selectedHurtboxId: null,
    lastSavedAt: null,
    _batch: null,
    _lastCoalesce: null,
  };
}

// ----------------------------------------------------------------------------- store

export const useCombatStore = create<CombatState>()((set, get) => {
  /** Core commit: applies a recipe to the project and records history. */
  const commit = (label: string, recipe: (draft: Draft<CombatProject>) => void, opts: MutateOptions = {}): void => {
    const state = get();
    const next = produce(state.project, recipe);
    if (next === state.project) return;
    const ui = deriveUi(state, next);
    if (opts.skipHistory || state._batch) {
      set(ui);
      return;
    }
    const now = Date.now();
    const last = state._lastCoalesce;
    if (opts.coalesceKey && last && last.key === opts.coalesceKey && now - last.at < COALESCE_MS && state.past.length > 0) {
      set({ ...ui, future: [], _lastCoalesce: { key: opts.coalesceKey, at: now } });
      return;
    }
    set({
      ...ui,
      past: pushPast(state.past, { project: state.project, label, at: now }),
      future: [],
      _lastCoalesce: opts.coalesceKey ? { key: opts.coalesceKey, at: now } : null,
    });
  };

  /** Selection-only update: never recorded in history. */
  const setSelection = (patch: Partial<Pick<CombatProject, 'activeWeaponId' | 'activeMoveId' | 'activeEnemyId'>>) => {
    const state = get();
    const project = sanitizeSelection({ ...state.project, ...patch });
    set(deriveUi(state, project));
  };

  return {
    ...initialData(initialProject()),

    // ------------------------------------------------------------ navigation
    setActiveTab: (tab) => set({ activeTab: tab }),

    selectWeapon: (weaponId) => {
      const s = get();
      const weapon = findWeapon(s.project, weaponId);
      if (!weapon) return;
      if (s.project.activeWeaponId === weaponId) return;
      set({
        currentFrame: 0,
        selectedWindowId: null,
        selectedHitboxId: null,
        selectedRootMotionId: null,
        selectedCueId: null,
        selectedAnimSpeedId: null,
        selectedHurtboxWindowId: null,
        activeRouteId: weapon.comboRoutes[0]?.id ?? null,
      });
      setSelection({ activeWeaponId: weaponId, activeMoveId: weapon.moves[0]?.id ?? null });
    },

    selectMove: (moveId) => {
      const s = get();
      const found = findMove(s.project, moveId);
      if (!found) return;
      if (s.project.activeMoveId === moveId) return;
      const weaponChanged = found.weapon.id !== s.project.activeWeaponId;
      set({
        currentFrame: 0,
        selectedWindowId: null,
        selectedHitboxId: null,
        selectedRootMotionId: null,
        selectedCueId: null,
        selectedAnimSpeedId: null,
        selectedHurtboxWindowId: null,
        ...(weaponChanged ? { activeRouteId: found.weapon.comboRoutes[0]?.id ?? null } : {}),
      });
      setSelection({ activeWeaponId: found.weapon.id, activeMoveId: moveId });
    },

    selectEnemy: (enemyId) => {
      if (!findEnemy(get().project, enemyId)) return;
      setSelection({ activeEnemyId: enemyId });
    },

    selectWindow: (windowId) => set({ selectedWindowId: windowId }),
    selectHitbox: (hitboxId) => set({ selectedHitboxId: hitboxId }),
    setActiveRoute: (routeId) => set({ activeRouteId: routeId }),
    selectRootMotion: (segmentId) => set({ selectedRootMotionId: segmentId }),
    selectCue: (cueId) => set({ selectedCueId: cueId }),
    selectAnimSpeed: (segmentId) => set({ selectedAnimSpeedId: segmentId }),
    selectHurtboxWindow: (windowId) => set({ selectedHurtboxWindowId: windowId }),
    selectHurtbox: (hurtboxId) => set({ selectedHurtboxId: hurtboxId }),

    // ------------------------------------------------------------ playback
    setCurrentFrame: (frame) => {
      const s = get();
      const move = findMove(s.project, s.project.activeMoveId)?.move;
      const max = move ? lastFrame(move) : 0;
      const f = Math.max(0, Math.min(max, Math.round(Number.isFinite(frame) ? frame : 0)));
      if (f !== s.currentFrame) set({ currentFrame: f });
    },

    stepFrame: (delta) => {
      const s = get();
      const move = findMove(s.project, s.project.activeMoveId)?.move;
      if (!move) return;
      const len = Math.max(1, Math.round(move.totalFrames));
      let f = s.currentFrame + Math.round(delta);
      if (s.isLooping) f = ((f % len) + len) % len;
      else f = Math.max(0, Math.min(len - 1, f));
      set({ currentFrame: f });
    },

    play: () => {
      const s = get();
      const move = findMove(s.project, s.project.activeMoveId)?.move;
      // restart from the beginning when at the end of a non-looping move
      if (move && !s.isLooping && s.currentFrame >= lastFrame(move)) set({ currentFrame: 0 });
      set({ isPlaying: true });
    },
    pause: () => set({ isPlaying: false }),
    togglePlay: () => (get().isPlaying ? get().pause() : get().play()),
    setPlaybackSpeed: (speed) => set({ playbackSpeed: speed }),
    toggleLoop: () => set({ isLooping: !get().isLooping }),
    setLooping: (loop) => set({ isLooping: loop }),

    // ------------------------------------------------------------ history
    undo: () => {
      const s = get();
      if (s._batch) get().endBatch();
      const st = get();
      const prev = st.past[st.past.length - 1];
      if (!prev) return;
      const restored = restoreWithSelection(prev.project, st.project);
      set({
        ...deriveUi(st, restored),
        past: st.past.slice(0, -1),
        future: [{ project: st.project, label: prev.label, at: Date.now() }, ...st.future],
        _lastCoalesce: null,
      });
    },

    redo: () => {
      const s = get();
      if (s._batch) get().endBatch();
      const st = get();
      const nextEntry = st.future[0];
      if (!nextEntry) return;
      const restored = restoreWithSelection(nextEntry.project, st.project);
      set({
        ...deriveUi(st, restored),
        past: pushPast(st.past, { project: st.project, label: nextEntry.label, at: Date.now() }),
        future: st.future.slice(1),
        _lastCoalesce: null,
      });
    },

    beginBatch: (label) => {
      if (get()._batch) return;
      set({ _batch: { base: get().project, label }, _lastCoalesce: null });
    },

    endBatch: () => {
      const s = get();
      if (!s._batch) return;
      const { base, label } = s._batch;
      if (base === s.project) {
        set({ _batch: null });
        return;
      }
      set({ _batch: null, past: pushPast(s.past, { project: base, label, at: Date.now() }), future: [], _lastCoalesce: null });
    },

    cancelBatch: () => {
      const s = get();
      if (!s._batch) return;
      const base = s._batch.base;
      set({ ...deriveUi(s, base), _batch: null });
    },

    clearHistory: () => set({ past: [], future: [], _lastCoalesce: null, _batch: null }),

    mutate: (label, recipe, opts) => commit(label, recipe, opts),

    // ------------------------------------------------------------ project
    renameProject: (name) =>
      commit('Rename project', (d) => {
        d.name = name;
      }, { coalesceKey: 'project-name' }),

    loadProject: (project, label = 'Load project') => {
      const s = get();
      const p = sanitizeSelection(project);
      const weapon = findWeapon(p, p.activeWeaponId);
      set({
        ...deriveUi({ ...s, currentFrame: 0, selectedHitboxId: null, selectedWindowId: null, activeRouteId: null }, p),
        currentFrame: 0,
        isPlaying: false,
        selectedHitboxId: null,
        selectedWindowId: null,
        selectedRootMotionId: null,
        selectedCueId: null,
        selectedAnimSpeedId: null,
        selectedHurtboxWindowId: null,
        selectedHurtboxId: null,
        activeRouteId: weapon?.comboRoutes[0]?.id ?? null,
        past: pushPast(s.past, { project: s.project, label, at: Date.now() }),
        future: [],
        _batch: null,
        _lastCoalesce: null,
      });
    },

    loadPreset: (presetId) => {
      const preset = getPresetById(presetId);
      if (!preset) return false;
      get().loadProject(preset.build(), `Load preset: ${preset.name}`);
      return true;
    },

    importProjectJSON: (text) => {
      const res = parseProjectJSON(text);
      if (res.ok) {
        if (res.project.weapons.length === 0) return { ok: false, error: '무기가 하나도 없는 프로젝트입니다.' };
        get().loadProject(res.project, 'Import project');
      }
      return res;
    },

    exportProjectJSON: () => serializeProject(get().project),

    saveProjectToFile: () => {
      const s = get();
      const safe = (s.project.name || 'project').replace(/[^a-z0-9_-]+/gi, '_').replace(/^_+|_+$/g, '') || 'project';
      downloadTextFile(`${safe}.combatforge.json`, serializeProject(s.project), 'application/json');
      saveProjectToStorage(s.project);
      set({ lastSavedAt: Date.now() });
      notify('success', '프로젝트 저장 완료', `${safe}.combatforge.json`);
    },

    openProjectFile: async () => {
      const file = await pickTextFile('.json,application/json');
      if (!file) return false;
      const res = get().importProjectJSON(file.text);
      if (res.ok) {
        notify('success', '프로젝트 불러오기 완료', file.name);
        if (res.migratedFrom !== undefined) {
          notify('info', `스키마 v${res.migratedFrom} → v${res.project.version} 자동 마이그레이션`, '기존 데이터는 유지하고 신규 필드에 기본값을 채웠습니다.');
        }
        for (const w of res.warnings) notify('warning', '불러오기 경고', w);
        return true;
      }
      notify('error', '프로젝트 불러오기 실패', res.error, 5000);
      return false;
    },

    // ------------------------------------------------------------ weapons
    addWeapon: (partial) => {
      const weapon = createWeapon(partial);
      commit('Add weapon', (d) => {
        d.weapons.push(weapon);
        d.activeWeaponId = weapon.id;
        d.activeMoveId = weapon.moves[0]?.id ?? null;
      });
      set({ currentFrame: 0, activeRouteId: weapon.comboRoutes[0]?.id ?? null });
      return weapon.id;
    },

    duplicateWeapon: (weaponId) => {
      const src = findWeapon(get().project, weaponId);
      if (!src) return null;
      const copy = cloneWeaponWithNewIds(src);
      commit('Duplicate weapon', (d) => {
        const idx = d.weapons.findIndex((w) => w.id === weaponId);
        d.weapons.splice(idx + 1, 0, copy);
        d.activeWeaponId = copy.id;
        d.activeMoveId = copy.moves[0]?.id ?? null;
      });
      set({ currentFrame: 0, activeRouteId: copy.comboRoutes[0]?.id ?? null });
      return copy.id;
    },

    updateWeapon: (weaponId, patch, opts) =>
      commit('Edit weapon', (d) => {
        const w = draftWeapon(d, weaponId);
        if (w) assignPatch(w, patch);
      }, opts),

    removeWeapon: (weaponId) => {
      const s = get();
      if (s.project.weapons.length <= 1 || !findWeapon(s.project, weaponId)) return false;
      commit('Delete weapon', (d) => {
        d.weapons = d.weapons.filter((w) => w.id !== weaponId);
        if (d.activeWeaponId === weaponId) {
          d.activeWeaponId = d.weapons[0]?.id ?? null;
          d.activeMoveId = d.weapons[0]?.moves[0]?.id ?? null;
        }
      });
      return true;
    },

    // ------------------------------------------------------------ moves
    addMove: (weaponId, partial) => {
      const weapon = findWeapon(get().project, weaponId);
      if (!weapon) return null;
      const n = weapon.moves.length;
      const move = createMove({
        name: `New Attack ${n + 1}`,
        graphPosition: { x: 40 + (n % 4) * 240, y: 60 + Math.floor(n / 4) * 160 },
        ...partial,
      });
      commit('Add move', (d) => {
        draftWeapon(d, weaponId)?.moves.push(move);
        d.activeWeaponId = weaponId;
        d.activeMoveId = move.id;
      });
      set({ currentFrame: 0, selectedHitboxId: null, selectedWindowId: null });
      return move.id;
    },

    duplicateMove: (moveId) => {
      const found = findMove(get().project, moveId);
      if (!found) return null;
      const copy = cloneMoveWithNewIds(found.move);
      commit('Duplicate move', (d) => {
        const w = draftWeapon(d, found.weapon.id);
        if (!w) return;
        const idx = w.moves.findIndex((m) => m.id === moveId);
        w.moves.splice(idx + 1, 0, copy);
        d.activeWeaponId = w.id;
        d.activeMoveId = copy.id;
      });
      set({ currentFrame: 0, selectedHitboxId: null, selectedWindowId: null });
      return copy.id;
    },

    updateMove: (moveId, patch, opts) =>
      commit('Edit move', (d) => {
        const m = draftMove(d, moveId);
        if (m) assignPatch(m, patch);
      }, opts),

    mutateMove: (moveId, label, recipe, opts) =>
      commit(label, (d) => {
        const m = draftMove(d, moveId);
        if (m) recipe(m);
      }, opts),

    removeMove: (moveId) => {
      const found = findMove(get().project, moveId);
      if (!found) return false;
      commit('Delete move', (d) => {
        const w = draftWeapon(d, found.weapon.id);
        if (!w) return;
        const idx = w.moves.findIndex((m) => m.id === moveId);
        w.moves.splice(idx, 1);
        for (const m of w.moves) m.nextCombos = m.nextCombos.filter((l) => l.targetMoveId !== moveId);
        for (const r of w.comboRoutes) r.moveIds = r.moveIds.filter((id) => id !== moveId);
        if (d.activeMoveId === moveId) d.activeMoveId = w.moves[Math.min(idx, w.moves.length - 1)]?.id ?? null;
      });
      return true;
    },

    reorderMove: (weaponId, fromIndex, toIndex) =>
      commit('Reorder moves', (d) => {
        const w = draftWeapon(d, weaponId);
        if (!w) return;
        if (fromIndex < 0 || fromIndex >= w.moves.length || toIndex < 0 || toIndex >= w.moves.length) return;
        if (fromIndex === toIndex) return;
        const [m] = w.moves.splice(fromIndex, 1);
        w.moves.splice(toIndex, 0, m);
      }),

    setMoveGraphPosition: (moveId, pos, opts) =>
      commit('Move graph node', (d) => {
        const m = draftMove(d, moveId);
        if (m) m.graphPosition = { x: Math.round(pos.x), y: Math.round(pos.y) };
      }, opts ?? { coalesceKey: `graph-pos-${moveId}` }),

    // ------------------------------------------------------------ windows
    addWindow: (moveId, type, startFrame, endFrame) => {
      if (!findMove(get().project, moveId)) return null;
      const win = createWindow(type, Math.round(Math.min(startFrame, endFrame)), Math.round(Math.max(startFrame, endFrame)));
      commit('Add frame window', (d) => {
        draftMove(d, moveId)?.windows.push(win);
      });
      set({ selectedWindowId: win.id });
      return win.id;
    },

    updateWindow: (moveId, windowId, patch, opts) =>
      commit('Edit frame window', (d) => {
        const w = draftMove(d, moveId)?.windows.find((x) => x.id === windowId);
        if (w) assignPatch(w, patch);
      }, opts),

    removeWindow: (moveId, windowId) =>
      commit('Delete frame window', (d) => {
        const m = draftMove(d, moveId);
        if (m) m.windows = m.windows.filter((w) => w.id !== windowId);
      }),

    // ------------------------------------------------------------ hitboxes
    addHitbox: (moveId, partial) => {
      const found = findMove(get().project, moveId);
      if (!found) return null;
      const active = found.move.windows.filter((w) => w.type === 'active').sort((a, b) => a.startFrame - b.startFrame)[0];
      const hb = createHitbox({
        name: `Hitbox ${found.move.hitboxes.length + 1}`,
        startFrame: active?.startFrame ?? 0,
        endFrame: active?.endFrame ?? Math.max(0, found.move.totalFrames - 1),
        ...partial,
      });
      commit('Add hitbox', (d) => {
        draftMove(d, moveId)?.hitboxes.push(hb);
      });
      set({ selectedHitboxId: hb.id });
      return hb.id;
    },

    duplicateHitbox: (moveId, hitboxId) => {
      const found = findMove(get().project, moveId);
      const src = found?.move.hitboxes.find((h) => h.id === hitboxId);
      if (!src) return null;
      const copy: HitboxVolume = {
        ...structuredClone(src),
        id: createId('hb'),
        name: `${src.name} (Copy)`,
        position: [src.position[0] + 0.15, src.position[1], src.position[2]],
      };
      commit('Duplicate hitbox', (d) => {
        draftMove(d, moveId)?.hitboxes.push(copy);
      });
      set({ selectedHitboxId: copy.id });
      return copy.id;
    },

    updateHitbox: (moveId, hitboxId, patch, opts) =>
      commit('Edit hitbox', (d) => {
        const h = draftMove(d, moveId)?.hitboxes.find((x) => x.id === hitboxId);
        if (h) assignPatch(h, patch);
      }, opts),

    removeHitbox: (moveId, hitboxId) =>
      commit('Delete hitbox', (d) => {
        const m = draftMove(d, moveId);
        if (!m) return;
        m.hitboxes = m.hitboxes.filter((h) => h.id !== hitboxId);
        // v3: a cue filtered on the deleted hitbox falls back to "any hitbox of the move"
        for (const c of m.feedbackCues ?? []) if (c.hitboxId === hitboxId) delete c.hitboxId;
      }),

    // ------------------------------------------------------------ combos
    addComboLink: (sourceMoveId, targetMoveId, input = 'light', cancelFrame) => {
      const p = get().project;
      const src = findMove(p, sourceMoveId);
      const dst = findMove(p, targetMoveId);
      if (!src || !dst) return null;
      if (src.move.nextCombos.some((l) => l.targetMoveId === targetMoveId && l.input === input)) return null;
      const link = createComboLink(targetMoveId, input, cancelFrame);
      commit('Add combo link', (d) => {
        draftMove(d, sourceMoveId)?.nextCombos.push(link);
      });
      return link.id;
    },

    updateComboLink: (sourceMoveId, linkId, patch, opts) =>
      commit('Edit combo link', (d) => {
        const l = draftMove(d, sourceMoveId)?.nextCombos.find((x) => x.id === linkId);
        if (!l) return;
        assignPatch(l, patch);
      }, opts),

    removeComboLink: (sourceMoveId, linkId) =>
      commit('Delete combo link', (d) => {
        const m = draftMove(d, sourceMoveId);
        if (m) m.nextCombos = m.nextCombos.filter((l) => l.id !== linkId);
      }),

    addRoute: (weaponId, name, moveIds) => {
      if (!findWeapon(get().project, weaponId)) return null;
      const route = createRoute(name, moveIds);
      commit('Add combo route', (d) => {
        draftWeapon(d, weaponId)?.comboRoutes.push(route);
      });
      set({ activeRouteId: route.id });
      return route.id;
    },

    updateRoute: (weaponId, routeId, patch, opts) =>
      commit('Edit combo route', (d) => {
        const r = draftWeapon(d, weaponId)?.comboRoutes.find((x) => x.id === routeId);
        if (r) assignPatch(r, patch);
      }, opts),

    removeRoute: (weaponId, routeId) =>
      commit('Delete combo route', (d) => {
        const w = draftWeapon(d, weaponId);
        if (w) w.comboRoutes = w.comboRoutes.filter((r) => r.id !== routeId);
      }),

    // ------------------------------------------------------------ enemies & player
    addEnemy: (partial) => {
      const enemy = createEnemy({ name: `Enemy ${get().project.enemies.length + 1}`, ...partial });
      commit('Add enemy', (d) => {
        d.enemies.push(enemy);
        d.activeEnemyId = enemy.id;
      });
      return enemy.id;
    },

    duplicateEnemy: (enemyId) => {
      const src = findEnemy(get().project, enemyId);
      if (!src) return null;
      const copy: EnemyProfile = { ...structuredClone(src), id: createId('enm'), name: `${src.name} (Copy)` };
      if (copy.patterns) copy.patterns = copy.patterns.map((p) => ({ ...p, id: createId('pat') }));
      if (copy.hurtboxes) copy.hurtboxes = copy.hurtboxes.map((h) => ({ ...h, id: createId('hurt') }));
      commit('Duplicate enemy', (d) => {
        const idx = d.enemies.findIndex((e) => e.id === enemyId);
        d.enemies.splice(idx + 1, 0, copy);
        d.activeEnemyId = copy.id;
      });
      return copy.id;
    },

    updateEnemy: (enemyId, patch, opts) =>
      commit('Edit enemy', (d) => {
        const e = d.enemies.find((x) => x.id === enemyId);
        if (e) assignPatch(e, patch);
      }, opts),

    removeEnemy: (enemyId) => {
      const s = get();
      if (s.project.enemies.length <= 1 || !findEnemy(s.project, enemyId)) return false;
      commit('Delete enemy', (d) => {
        d.enemies = d.enemies.filter((e) => e.id !== enemyId);
        if (d.activeEnemyId === enemyId) d.activeEnemyId = d.enemies[0]?.id ?? null;
      });
      return true;
    },

    updatePlayer: (patch, opts) =>
      commit('Edit player stats', (d) => {
        assignPatch(d.player, patch);
      }, opts),

    // ------------------------------------------------------------ v2: root motion
    addRootMotionSegment: (moveId, partial) => {
      const found = findMove(get().project, moveId);
      if (!found) return null;
      const last = Math.max(0, found.move.totalFrames - 1);
      const startFrame = Math.min(partial?.startFrame ?? get().currentFrame, last);
      const seg = createRootMotionSegment({ startFrame, endFrame: Math.min(last, startFrame + 11), ...partial });
      commit('Add root motion', (d) => {
        const m = draftMove(d, moveId);
        if (!m) return;
        (m.rootMotion ??= []).push(seg);
      });
      set({ selectedRootMotionId: seg.id });
      return seg.id;
    },

    updateRootMotionSegment: (moveId, segmentId, patch, opts) =>
      commit('Edit root motion', (d) => {
        const r = draftMove(d, moveId)?.rootMotion?.find((x) => x.id === segmentId);
        if (r) assignPatch(r, patch);
      }, opts),

    removeRootMotionSegment: (moveId, segmentId) =>
      commit('Delete root motion', (d) => {
        const m = draftMove(d, moveId);
        if (m?.rootMotion) m.rootMotion = m.rootMotion.filter((r) => r.id !== segmentId);
      }),

    // ------------------------------------------------------------ v2: feedback cues
    addFeedbackCue: (moveId, partial) => {
      const found = findMove(get().project, moveId);
      if (!found) return null;
      const cue = createFeedbackCue({ frame: Math.min(get().currentFrame, Math.max(0, found.move.totalFrames - 1)), ...partial });
      commit('Add feedback cue', (d) => {
        const m = draftMove(d, moveId);
        if (!m) return;
        (m.feedbackCues ??= []).push(cue);
      });
      set({ selectedCueId: cue.id });
      return cue.id;
    },

    updateFeedbackCue: (moveId, cueId, patch, opts) =>
      commit('Edit feedback cue', (d) => {
        const c = draftMove(d, moveId)?.feedbackCues?.find((x) => x.id === cueId);
        if (!c) return;
        assignPatch(c, patch);
      }, opts),

    removeFeedbackCue: (moveId, cueId) =>
      commit('Delete feedback cue', (d) => {
        const m = draftMove(d, moveId);
        if (m?.feedbackCues) m.feedbackCues = m.feedbackCues.filter((c) => c.id !== cueId);
      }),

    // ------------------------------------------------------------ v2: bone attach & montage path
    setHitboxAttachBone: (moveId, hitboxId, bone) =>
      commit('Attach hitbox to bone', (d) => {
        const h = draftMove(d, moveId)?.hitboxes.find((x) => x.id === hitboxId);
        if (!h) return;
        const name = bone?.trim();
        h.attachBone = name ? name : 'root';
      }),

    setMoveMontagePath: (moveId, path, opts) =>
      commit('Edit montage path', (d) => {
        const m = draftMove(d, moveId);
        if (!m) return;
        const v = path?.trim();
        if (v) m.ueMontagePath = v;
        else delete m.ueMontagePath;
      }, opts ?? { coalesceKey: `montage-path-${moveId}` }),

    // ------------------------------------------------------------ v2: enemy patterns
    addEnemyPattern: (enemyId, partial) => {
      const enemy = findEnemy(get().project, enemyId);
      if (!enemy) return null;
      const pattern = createEnemyPattern({ name: `Attack ${(enemy.patterns?.length ?? 0) + 1}`, ...partial });
      commit('Add enemy pattern', (d) => {
        const e = d.enemies.find((x) => x.id === enemyId);
        if (e) (e.patterns ??= []).push(pattern);
      });
      return pattern.id;
    },

    duplicateEnemyPattern: (enemyId, patternId) => {
      const src = findEnemy(get().project, enemyId)?.patterns?.find((p) => p.id === patternId);
      if (!src) return null;
      const copy: EnemyAttackPattern = { ...structuredClone(src), id: createId('pat'), name: `${src.name} (Copy)` };
      commit('Duplicate enemy pattern', (d) => {
        const e = d.enemies.find((x) => x.id === enemyId);
        if (!e?.patterns) return;
        const idx = e.patterns.findIndex((p) => p.id === patternId);
        e.patterns.splice(idx + 1, 0, copy);
      });
      return copy.id;
    },

    updateEnemyPattern: (enemyId, patternId, patch, opts) =>
      commit('Edit enemy pattern', (d) => {
        const p = d.enemies.find((x) => x.id === enemyId)?.patterns?.find((x) => x.id === patternId);
        if (!p) return;
        assignPatch(p, patch);
      }, opts),

    removeEnemyPattern: (enemyId, patternId) =>
      commit('Delete enemy pattern', (d) => {
        const e = d.enemies.find((x) => x.id === enemyId);
        if (e?.patterns) e.patterns = e.patterns.filter((p) => p.id !== patternId);
      }),

    reorderEnemyPattern: (enemyId, fromIndex, toIndex) =>
      commit('Reorder enemy patterns', (d) => {
        const list = d.enemies.find((x) => x.id === enemyId)?.patterns;
        if (!list) return;
        if (fromIndex < 0 || fromIndex >= list.length || toIndex < 0 || toIndex >= list.length || fromIndex === toIndex) return;
        const [p] = list.splice(fromIndex, 1);
        list.splice(toIndex, 0, p);
      }),

    // ------------------------------------------------------------ v3: hitstop & hit reaction
    setHitstop: (moveId, patch = {}, opts) =>
      commit('Edit hitstop', (d) => {
        const m = draftMove(d, moveId);
        if (!m) return;
        if (!m.hitstop) m.hitstop = createHitstopSettings(m);
        assignPatch(m.hitstop, patch);
      }, opts),

    clearHitstop: (moveId) =>
      commit('Use legacy hitstop', (d) => {
        const m = draftMove(d, moveId);
        if (m?.hitstop) delete m.hitstop;
      }),

    setHitReaction: (moveId, patch = {}, opts) =>
      commit('Edit hit reaction', (d) => {
        const m = draftMove(d, moveId);
        if (!m) return;
        if (!m.hitReaction) m.hitReaction = createHitReaction();
        assignPatch(m.hitReaction, patch);
      }, opts),

    clearHitReaction: (moveId) =>
      commit('Clear hit reaction', (d) => {
        const m = draftMove(d, moveId);
        if (m?.hitReaction) delete m.hitReaction;
      }),

    // ------------------------------------------------------------ v3: anim speed
    addAnimSpeedSegment: (moveId, partial) => {
      const found = findMove(get().project, moveId);
      if (!found) return null;
      const last = Math.max(0, found.move.totalFrames - 1);
      const startFrame = Math.min(partial?.startFrame ?? get().currentFrame, last);
      const seg = createAnimSpeedSegment({ startFrame, endFrame: Math.min(last, startFrame + 7), ...partial });
      commit('Add anim speed', (d) => {
        const m = draftMove(d, moveId);
        if (!m) return;
        (m.animSpeed ??= []).push(seg);
      });
      set({ selectedAnimSpeedId: seg.id });
      return seg.id;
    },

    updateAnimSpeedSegment: (moveId, segmentId, patch, opts) =>
      commit('Edit anim speed', (d) => {
        const a = draftMove(d, moveId)?.animSpeed?.find((x) => x.id === segmentId);
        if (a) assignPatch(a, patch);
      }, opts),

    removeAnimSpeedSegment: (moveId, segmentId) =>
      commit('Delete anim speed', (d) => {
        const m = draftMove(d, moveId);
        if (m?.animSpeed) m.animSpeed = m.animSpeed.filter((a) => a.id !== segmentId);
      }),

    // ------------------------------------------------------------ v3: clip binding, charge, input buffer
    setClipBinding: (moveId, binding, opts) =>
      commit(binding?.clipName ? 'Bind clip' : 'Unbind clip', (d) => {
        const m = draftMove(d, moveId);
        if (!m) return;
        if (!binding?.clipName) {
          if (m.clipBinding) delete m.clipBinding;
          return;
        }
        const next: ClipBinding = { clipName: binding.clipName };
        if (binding.startTimeSec !== undefined) next.startTimeSec = binding.startTimeSec;
        m.clipBinding = next;
      }, opts),

    clearClipBinding: (moveId) => get().setClipBinding(moveId, null),

    setCharge: (moveId, patch = {}, opts) =>
      commit('Edit charge', (d) => {
        const m = draftMove(d, moveId);
        if (!m) return;
        if (!m.charge) m.charge = createChargeSettings();
        assignPatch(m.charge, patch);
      }, opts),

    clearCharge: (moveId) =>
      commit('Remove charge', (d) => {
        const m = draftMove(d, moveId);
        if (m?.charge) delete m.charge;
      }),

    setInputBuffer: (moveId, frames, opts) =>
      commit('Edit input buffer', (d) => {
        const m = draftMove(d, moveId);
        if (!m) return;
        if (frames === null || !Number.isFinite(frames)) {
          if (m.inputBufferFrames !== undefined) delete m.inputBufferFrames;
        } else {
          m.inputBufferFrames = frames;
        }
      }, opts),

    // ------------------------------------------------------------ v3: targeting & motion warp
    setTargeting: (moveId, patch = {}, opts) =>
      commit('Edit targeting', (d) => {
        const m = draftMove(d, moveId);
        if (!m) return;
        if (!m.targeting) m.targeting = createTargetingSettings();
        const rest: Partial<TargetingSettings> = { ...patch };
        delete rest.warp;
        assignPatch(m.targeting, rest);
      }, opts),

    clearTargeting: (moveId) =>
      commit('Remove targeting', (d) => {
        const m = draftMove(d, moveId);
        if (m?.targeting) delete m.targeting;
      }),

    setTargetingWarp: (moveId, patch = {}, opts) =>
      commit('Edit motion warp', (d) => {
        const m = draftMove(d, moveId);
        if (!m) return;
        if (!m.targeting) m.targeting = createTargetingSettings();
        if (!m.targeting.warp) m.targeting.warp = createWarpSettings();
        assignPatch(m.targeting.warp, patch);
      }, opts),

    clearTargetingWarp: (moveId) =>
      commit('Remove motion warp', (d) => {
        const t = draftMove(d, moveId)?.targeting;
        if (t?.warp) delete t.warp;
      }),

    // ------------------------------------------------------------ v3: hurtbox windows (move)
    addHurtboxWindow: (moveId, partial) => {
      const found = findMove(get().project, moveId);
      if (!found) return null;
      const last = Math.max(0, found.move.totalFrames - 1);
      const startFrame = Math.min(partial?.startFrame ?? get().currentFrame, last);
      const win = createHurtboxWindow({ startFrame, endFrame: Math.min(last, startFrame + 11), ...partial });
      commit('Add hurtbox window', (d) => {
        const m = draftMove(d, moveId);
        if (!m) return;
        (m.hurtboxWindows ??= []).push(win);
      });
      set({ selectedHurtboxWindowId: win.id });
      return win.id;
    },

    updateHurtboxWindow: (moveId, windowId, patch, opts) =>
      commit('Edit hurtbox window', (d) => {
        const h = draftMove(d, moveId)?.hurtboxWindows?.find((x) => x.id === windowId);
        if (h) assignPatch(h, patch);
      }, opts),

    removeHurtboxWindow: (moveId, windowId) =>
      commit('Delete hurtbox window', (d) => {
        const m = draftMove(d, moveId);
        if (m?.hurtboxWindows) m.hurtboxWindows = m.hurtboxWindows.filter((h) => h.id !== windowId);
      }),

    // ------------------------------------------------------------ v3: hurtbox volumes (enemy / player)
    addEnemyHurtbox: (enemyId, partial) => {
      const enemy = findEnemy(get().project, enemyId);
      if (!enemy) return null;
      const added = hurtboxesToAdd(enemy.hurtboxes?.length ?? 0, partial);
      const hb = added[added.length - 1];
      commit('Add enemy hurtbox', (d) => {
        const e = d.enemies.find((x) => x.id === enemyId);
        if (e) (e.hurtboxes ??= []).push(...added);
      });
      set({ selectedHurtboxId: hb.id });
      return hb.id;
    },

    updateEnemyHurtbox: (enemyId, hurtboxId, patch, opts) =>
      commit('Edit enemy hurtbox', (d) => {
        const h = d.enemies.find((x) => x.id === enemyId)?.hurtboxes?.find((x) => x.id === hurtboxId);
        if (h) assignPatch(h, patch);
      }, opts),

    removeEnemyHurtbox: (enemyId, hurtboxId) =>
      commit('Delete enemy hurtbox', (d) => {
        const e = d.enemies.find((x) => x.id === enemyId);
        if (e?.hurtboxes) e.hurtboxes = e.hurtboxes.filter((h) => h.id !== hurtboxId);
      }),

    addPlayerHurtbox: (partial) => {
      const added = hurtboxesToAdd(get().project.playerHurtboxes?.length ?? 0, partial);
      const hb = added[added.length - 1];
      commit('Add player hurtbox', (d) => {
        (d.playerHurtboxes ??= []).push(...added);
      });
      set({ selectedHurtboxId: hb.id });
      return hb.id;
    },

    updatePlayerHurtbox: (hurtboxId, patch, opts) =>
      commit('Edit player hurtbox', (d) => {
        const h = d.playerHurtboxes?.find((x) => x.id === hurtboxId);
        if (h) assignPatch(h, patch);
      }, opts),

    removePlayerHurtbox: (hurtboxId) =>
      commit('Delete player hurtbox', (d) => {
        if (d.playerHurtboxes) d.playerHurtboxes = d.playerHurtboxes.filter((h) => h.id !== hurtboxId);
      }),

    // ------------------------------------------------------------ v3: feel options
    setFeelOptions: (patch, opts) =>
      commit('Edit feel options', (d) => {
        if (!d.feelOptions) d.feelOptions = createFeelOptions();
        assignPatch(d.feelOptions, patch);
      }, opts),

    clearFeelOptions: () =>
      commit('Reset feel options', (d) => {
        if (d.feelOptions) delete d.feelOptions;
      }),

    // ------------------------------------------------------------ Phase 5: baseline
    setBaselineWeapon: (weaponId, patch, opts) =>
      commit('Edit baseline', (d) => setWeaponBaseline(d as CombatProject, weaponId, patch), opts),

    setBaselineMoveRole: (moveId, role) => commit('Set baseline role', (d) => setMoveRole(d as CombatProject, moveId, role)),

    upsertBaselineProfile: (profile) => {
      let id = profile.id;
      commit('Save baseline profile', (d) => {
        id = upsertProfile(d as CombatProject, profile).id;
      });
      return id;
    },

    removeBaselineProfile: (profileId) => commit('Remove baseline profile', (d) => void removeProfile(d as CombatProject, profileId)),

    clearBaseline: () =>
      commit('Reset baseline', (d) => {
        if (d.baseline) delete d.baseline;
      }),

    // ------------------------------------------------------------ v3: whole-move replacement (A/B swap, batch edit)
    replaceMove: (moveId, nextMove, label = 'Replace move', opts) => {
      if (!findMove(get().project, moveId)) return false;
      commit(
        label,
        (d) => {
          for (const w of d.weapons) {
            const idx = w.moves.findIndex((m) => m.id === moveId);
            if (idx >= 0) {
              w.moves[idx] = { ...nextMove, id: moveId } as Draft<MoveData>;
              return;
            }
          }
        },
        opts,
      );
      return true;
    },

    applyMoveBatch: (label, edits) => {
      const p = get().project;
      const valid = edits.filter((e) => !!findMove(p, e.moveId));
      if (valid.length === 0) return 0;
      commit(label, (d) => {
        for (const e of valid) {
          for (const w of d.weapons) {
            const idx = w.moves.findIndex((m) => m.id === e.moveId);
            if (idx >= 0) {
              w.moves[idx] = { ...e.move, id: e.moveId } as Draft<MoveData>;
              break;
            }
          }
        }
      });
      return valid.length;
    },
  };
});

/**
 * New hurtbox for an owner that already has `count` hurtboxes. The first one is the default body
 * capsule (adding it does not change hit results vs. the implicit default); later ones are a small
 * head-height weak point (x1.5 damage) to be moved / resized where needed.
 */
function newHurtbox(count: number, partial?: Partial<HurtboxVolume>): HurtboxVolume {
  if (count === 0) return createHurtbox(partial);
  return createHurtbox({
    name: `Weak Point ${count}`,
    shape: 'sphere',
    position: [0, 1.6, 0],
    scale: [0.15, 0.15, 0.15],
    damageMultiplier: 1.5,
    ...partial,
  });
}

/** Hit-relevant fields of a hurtbox (everything but id / name). */
const HURTBOX_GEOMETRY_KEYS = ['shape', 'position', 'rotation', 'scale', 'damageMultiplier', 'attachBone'] as const;

/** True when `v` hits exactly like the default body capsule (the implicit hurtbox of an owner without any). */
function isDefaultBody(v: HurtboxVolume): boolean {
  const body = createHurtbox();
  return HURTBOX_GEOMETRY_KEYS.every((k) => JSON.stringify(v[k]) === JSON.stringify(body[k]));
}

/**
 * Volumes to append for one "add hurtbox" on an owner that has `count` authored volumes. The added
 * volume is last. With none authored the owner is hit through the implicit default body; when the
 * new volume is not that body, the body is materialised first so adding e.g. a weak point never
 * makes body hits vanish.
 */
function hurtboxesToAdd(count: number, partial?: Partial<HurtboxVolume>): HurtboxVolume[] {
  const hb = newHurtbox(count, partial);
  if (count > 0 || isDefaultBody(hb)) return [hb];
  return [createHurtbox(), hb];
}

// ----------------------------------------------------------------------------- selectors

export const selectActiveWeapon = (s: CombatState): WeaponArchetype | undefined => findWeapon(s.project, s.project.activeWeaponId);
export const selectActiveMove = (s: CombatState): MoveData | undefined => findMove(s.project, s.project.activeMoveId)?.move;
export const selectActiveEnemy = (s: CombatState): EnemyProfile | undefined => findEnemy(s.project, s.project.activeEnemyId);
export const selectActiveRoute = (s: CombatState): ComboRoute | undefined =>
  selectActiveWeapon(s)?.comboRoutes.find((r) => r.id === s.activeRouteId);
export const selectCanUndo = (s: CombatState): boolean => s.past.length > 0;
export const selectCanRedo = (s: CombatState): boolean => s.future.length > 0;
/** v3: the selected hurtbox and its owner (player / enemy), or undefined. */
export const selectSelectedHurtbox = (s: CombatState): { owner: HurtboxOwner; hurtbox: HurtboxVolume } | undefined =>
  findHurtbox(s.project, s.selectedHurtboxId);

export const useActiveWeapon = (): WeaponArchetype | undefined => useCombatStore(selectActiveWeapon);
export const useActiveMove = (): MoveData | undefined => useCombatStore(selectActiveMove);
export const useActiveEnemy = (): EnemyProfile | undefined => useCombatStore(selectActiveEnemy);
export const useActiveRoute = (): ComboRoute | undefined => useCombatStore(selectActiveRoute);

// ----------------------------------------------------------------------------- utilities

/** Resets the store to a fresh state (history cleared). Intended for tests and "New project". */
export function resetCombatStore(project?: CombatProject): void {
  useCombatStore.setState(initialData(sanitizeSelection(project ?? createDefaultProject())));
}

/**
 * Starts debounced LocalStorage autosave. Returns a disposer.
 * Called once from main.tsx; tests do not start it.
 */
export function startAutosave(delayMs = 500): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (saveProjectToStorage(useCombatStore.getState().project)) {
      useCombatStore.setState({ lastSavedAt: Date.now() });
    }
  };
  const unsub = useCombatStore.subscribe((s, prev) => {
    if (s.project === prev.project) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, delayMs);
  });
  window.addEventListener('beforeunload', flush);
  // Persist the initial project (preset or restored) right away so the status is accurate.
  timer = setTimeout(flush, delayMs);
  return () => {
    unsub();
    window.removeEventListener('beforeunload', flush);
    if (timer) clearTimeout(timer);
  };
}
