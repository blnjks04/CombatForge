import { create } from 'zustand';
import { produce, type Draft } from 'immer';
import type {
  ComboInput,
  ComboLink,
  ComboRoute,
  CombatProject,
  EnemyAttackPattern,
  EnemyProfile,
  FeedbackCue,
  FrameWindow,
  FrameWindowType,
  HitboxVolume,
  MoveData,
  PlayerStats,
  RootMotionSegment,
  WeaponArchetype,
} from '../types/combat';
import { HISTORY_LIMIT, STORAGE_KEY, type PlaybackSpeed, type TabId } from '../lib/constants';
import {
  cloneMoveWithNewIds,
  cloneWeaponWithNewIds,
  createComboLink,
  createEnemy,
  createEnemyPattern,
  createFeedbackCue,
  createHitbox,
  createMove,
  createRootMotionSegment,
  createRoute,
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

export function loadProjectFromStorage(): CombatProject | null {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const text = window.localStorage.getItem(STORAGE_KEY);
    if (!text) return null;
    const res = parseProjectJSON(text);
    return res.ok && res.project.weapons.length > 0 ? res.project : null;
  } catch {
    return null;
  }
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
  return sanitizeSelection(loadProjectFromStorage() ?? createDefaultProject());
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
        if (w) Object.assign(w, patch);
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
        if (m) Object.assign(m, patch);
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
        if (w) Object.assign(w, patch);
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
        if (h) Object.assign(h, patch);
      }, opts),

    removeHitbox: (moveId, hitboxId) =>
      commit('Delete hitbox', (d) => {
        const m = draftMove(d, moveId);
        if (m) m.hitboxes = m.hitboxes.filter((h) => h.id !== hitboxId);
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
        Object.assign(l, patch);
        if ('cancelFrame' in patch && patch.cancelFrame === undefined) delete l.cancelFrame;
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
        if (r) Object.assign(r, patch);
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
        if (e) Object.assign(e, patch);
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
        Object.assign(d.player, patch);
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
        if (r) Object.assign(r, patch);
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
        Object.assign(c, patch);
        if ('durationFrames' in patch && patch.durationFrames === undefined) delete c.durationFrames;
        if ('pitch' in patch && patch.pitch === undefined) delete c.pitch;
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
        Object.assign(p, patch);
        if ('phaseThresholdHpPct' in patch && patch.phaseThresholdHpPct === undefined) delete p.phaseThresholdHpPct;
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
  };
});


// ----------------------------------------------------------------------------- selectors

export const selectActiveWeapon = (s: CombatState): WeaponArchetype | undefined => findWeapon(s.project, s.project.activeWeaponId);
export const selectActiveMove = (s: CombatState): MoveData | undefined => findMove(s.project, s.project.activeMoveId)?.move;
export const selectActiveEnemy = (s: CombatState): EnemyProfile | undefined => findEnemy(s.project, s.project.activeEnemyId);
export const selectActiveRoute = (s: CombatState): ComboRoute | undefined =>
  selectActiveWeapon(s)?.comboRoutes.find((r) => r.id === s.activeRouteId);
export const selectCanUndo = (s: CombatState): boolean => s.past.length > 0;
export const selectCanRedo = (s: CombatState): boolean => s.future.length > 0;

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
