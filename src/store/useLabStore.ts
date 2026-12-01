import { create } from 'zustand';
import type { MoveData } from '../types/combat';
import { DUMMY, LAB_STORAGE_KEY, PREVIEW_FPS_OPTIONS, type PreviewFps } from '../lib/constants';
import { DEFAULT_HUMAN_REACTION_FRAMES } from '../lib/feelDefaults';
import { createId } from '../lib/id';
import { normalizeMove } from '../lib/projectIO';

/* =============================================================================
 * Feel Lab store (Phase 4, schema-independent).
 *
 * Test conditions, Studio dummy setup, Duel options, display toggles, drawer state and A/B move
 * snapshots. Persisted in localStorage (LAB_STORAGE_KEY = "combatforge3d.lab.v1"), NOT undoable and
 * NOT part of the project file. Defaults reproduce the pre-Phase-4 behaviour exactly (60 fps, no
 * latency, no frame drops, sweep on, hitstop playback on, one enemy, nothing extra drawn).
 * Stored data is sanitized field by field on load: anything unreadable falls back to the default.
 * ========================================================================== */

export type DummyBehavior = 'idle' | 'guard';
export const DUMMY_BEHAVIORS: readonly DummyBehavior[] = ['idle', 'guard'];

export type DuelEnemyCount = 1 | 2 | 3;

/** Drawer sections (the Lab UI decides how to present them). */
export const LAB_SECTIONS = ['conditions', 'dummy', 'duel', 'display', 'feel', 'ab', 'batch', 'checklist', 'baseline'] as const;
export type LabSection = (typeof LAB_SECTIONS)[number];

export interface LabDummySettings {
  /** Meters in front of the player root (+Z). Default = DUMMY.position z (1.6). */
  distance: number;
  /** Meters to the player's right (+ = right, i.e. three.js -X at yaw 0). */
  lateralOffset: number;
  behavior: DummyBehavior;
}

export interface LabDuelSettings {
  /** The enemy never attacks (training mode). */
  passiveEnemy: boolean;
  /** Neither fighter can die (HP floors at 1). */
  infiniteHp: boolean;
  enemyCount: DuelEnemyCount;
  /** Project edits apply to a running fight without a reset when possible. */
  hotApply: boolean;
}

export interface LabSnapshot {
  id: string;
  label: string;
  /** The move this snapshot was taken from (A/B compares against the live move with this id). */
  moveId: string;
  weaponId: string;
  /** Full copy of the move at snapshot time. */
  move: MoveData;
  /** Date.now() at creation. */
  createdAt: number;
}

export interface LabCompare {
  moveId: string;
  snapshotId: string;
}

/** Everything that is persisted. */
export interface LabData {
  previewFps: PreviewFps;
  /** 0..50: percent of ticks dropped (frame-drop simulation). */
  frameDropPct: number;
  /** 0..12: frames between an input and the game seeing it. */
  inputLatencyFrames: number;
  /** Interpolated hit sub-steps between ticks (off = discrete checks only). */
  sweepHits: boolean;
  /** Hit-confirm reference reaction time (frames at 60 Hz). */
  humanReactionFrames: number;
  /** Studio playback walks hitstop (off = pure frame-data review). */
  hitstopPlayback: boolean;
  dummy: LabDummySettings;
  duel: LabDuelSettings;
  showHurtboxes: boolean;
  showSpeedGraph: boolean;
  /** Draw the A/B snapshot as a ghost (only while `compare` is set). */
  showGhost: boolean;
  /** Drawer visibility. NOT restored on boot: the drawer always starts closed. */
  labOpen: boolean;
  labSection: LabSection;
  snapshots: LabSnapshot[];
  compare: LabCompare | null;
}

export interface LabState extends LabData {
  setPreviewFps: (fps: PreviewFps) => void;
  setFrameDropPct: (pct: number) => void;
  setInputLatencyFrames: (frames: number) => void;
  setSweepHits: (on: boolean) => void;
  setHumanReactionFrames: (frames: number) => void;
  setHitstopPlayback: (on: boolean) => void;
  setDummy: (patch: Partial<LabDummySettings>) => void;
  setDuelOptions: (patch: Partial<LabDuelSettings>) => void;
  setDisplay: (patch: Partial<Pick<LabData, 'showHurtboxes' | 'showSpeedGraph' | 'showGhost'>>) => void;
  setLabOpen: (open: boolean) => void;
  toggleLab: () => void;
  setLabSection: (section: LabSection) => void;
  /** Stores a deep copy of `move`; returns the snapshot id. Oldest snapshots are dropped past LAB_MAX_SNAPSHOTS. */
  addSnapshot: (move: MoveData, weaponId: string, label?: string) => string;
  renameSnapshot: (id: string, label: string) => void;
  /** Also clears `compare` when it points at this snapshot. */
  removeSnapshot: (id: string) => void;
  /** `null` ends the comparison. Ignored when the snapshot does not exist. */
  setCompare: (compare: LabCompare | null) => void;
}

export const LAB_MAX_SNAPSHOTS = 50;

/** Clamp ranges of the numeric Lab settings (also for the Lab UI's number fields). */
export const LAB_LIMITS = {
  frameDropPct: { min: 0, max: 50 },
  inputLatencyFrames: { min: 0, max: 12 },
  humanReactionFrames: { min: 1, max: 60 },
  dummyDistance: { min: 0.3, max: 10 },
  dummyLateralOffset: { min: -5, max: 5 },
} as const;

export function createDefaultLabData(): LabData {
  return {
    previewFps: 60,
    frameDropPct: 0,
    inputLatencyFrames: 0,
    sweepHits: true,
    humanReactionFrames: DEFAULT_HUMAN_REACTION_FRAMES,
    hitstopPlayback: true,
    dummy: { distance: DUMMY.position[2], lateralOffset: 0, behavior: 'idle' },
    duel: { passiveEnemy: false, infiniteHp: false, enemyCount: 1, hotApply: false },
    showHurtboxes: false,
    showSpeedGraph: false,
    showGhost: true,
    labOpen: false,
    labSection: 'conditions',
    snapshots: [],
    compare: null,
  };
}

// ----------------------------------------------------------------------------- sanitizing

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const clampNum = (v: unknown, l: { min: number; max: number }, d: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(l.max, Math.max(l.min, v)) : d;
const clampInt = (v: unknown, l: { min: number; max: number }, d: number): number => Math.round(clampNum(v, l, d));
const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d);

function sanitizeSnapshot(v: unknown): LabSnapshot | null {
  if (!isObj(v) || typeof v.moveId !== 'string') return null;
  const move = normalizeMove(v.move);
  if (!move) return null;
  return {
    id: typeof v.id === 'string' ? v.id : createId('snap'),
    label: typeof v.label === 'string' ? v.label : move.name,
    moveId: v.moveId,
    weaponId: typeof v.weaponId === 'string' ? v.weaponId : '',
    move,
    createdAt: typeof v.createdAt === 'number' && Number.isFinite(v.createdAt) ? v.createdAt : 0,
  };
}

/** Turns unknown (stored) data into valid LabData; every unreadable field falls back to its default. */
export function sanitizeLabData(raw: unknown): LabData {
  const d = createDefaultLabData();
  if (!isObj(raw)) return d;
  const L = LAB_LIMITS;
  const dummy = isObj(raw.dummy) ? raw.dummy : {};
  const duel = isObj(raw.duel) ? raw.duel : {};
  const enemyCount = duel.enemyCount === 2 || duel.enemyCount === 3 ? duel.enemyCount : 1;
  const snapshots = (Array.isArray(raw.snapshots) ? raw.snapshots : [])
    .map(sanitizeSnapshot)
    .filter((x): x is LabSnapshot => !!x)
    .slice(-LAB_MAX_SNAPSHOTS);
  let compare: LabCompare | null = null;
  if (isObj(raw.compare) && typeof raw.compare.moveId === 'string' && typeof raw.compare.snapshotId === 'string') {
    const c = { moveId: raw.compare.moveId, snapshotId: raw.compare.snapshotId };
    if (snapshots.some((s) => s.id === c.snapshotId)) compare = c;
  }
  return {
    previewFps: (PREVIEW_FPS_OPTIONS as readonly unknown[]).includes(raw.previewFps) ? (raw.previewFps as PreviewFps) : d.previewFps,
    frameDropPct: clampNum(raw.frameDropPct, L.frameDropPct, d.frameDropPct),
    inputLatencyFrames: clampInt(raw.inputLatencyFrames, L.inputLatencyFrames, d.inputLatencyFrames),
    sweepHits: bool(raw.sweepHits, d.sweepHits),
    humanReactionFrames: clampInt(raw.humanReactionFrames, L.humanReactionFrames, d.humanReactionFrames),
    hitstopPlayback: bool(raw.hitstopPlayback, d.hitstopPlayback),
    dummy: {
      distance: clampNum(dummy.distance, L.dummyDistance, d.dummy.distance),
      lateralOffset: clampNum(dummy.lateralOffset, L.dummyLateralOffset, d.dummy.lateralOffset),
      behavior: dummy.behavior === 'guard' ? 'guard' : 'idle',
    },
    duel: {
      passiveEnemy: bool(duel.passiveEnemy, d.duel.passiveEnemy),
      infiniteHp: bool(duel.infiniteHp, d.duel.infiniteHp),
      enemyCount,
      hotApply: bool(duel.hotApply, d.duel.hotApply),
    },
    showHurtboxes: bool(raw.showHurtboxes, d.showHurtboxes),
    showSpeedGraph: bool(raw.showSpeedGraph, d.showSpeedGraph),
    showGhost: bool(raw.showGhost, d.showGhost),
    // the drawer always starts closed (never covers the app on boot)
    labOpen: false,
    labSection: (LAB_SECTIONS as readonly unknown[]).includes(raw.labSection) ? (raw.labSection as LabSection) : d.labSection,
    snapshots,
    compare,
  };
}

/** Reads + sanitizes the persisted Lab settings (defaults when missing or unreadable). */
export function loadLabData(): LabData {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return createDefaultLabData();
    const text = window.localStorage.getItem(LAB_STORAGE_KEY);
    if (!text) return createDefaultLabData();
    return sanitizeLabData(JSON.parse(text));
  } catch {
    return createDefaultLabData();
  }
}

function pickData(s: LabState): LabData {
  return {
    previewFps: s.previewFps,
    frameDropPct: s.frameDropPct,
    inputLatencyFrames: s.inputLatencyFrames,
    sweepHits: s.sweepHits,
    humanReactionFrames: s.humanReactionFrames,
    hitstopPlayback: s.hitstopPlayback,
    dummy: s.dummy,
    duel: s.duel,
    showHurtboxes: s.showHurtboxes,
    showSpeedGraph: s.showSpeedGraph,
    showGhost: s.showGhost,
    labOpen: s.labOpen,
    labSection: s.labSection,
    snapshots: s.snapshots,
    compare: s.compare,
  };
}

function saveLabData(data: LabData): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(LAB_STORAGE_KEY, JSON.stringify(data));
  } catch {
    // storage full / unavailable: the Lab keeps working in memory
  }
}

// ----------------------------------------------------------------------------- store

export const useLabStore = create<LabState>()((set, get) => ({
  ...loadLabData(),

  setPreviewFps: (fps) => {
    if ((PREVIEW_FPS_OPTIONS as readonly number[]).includes(fps)) set({ previewFps: fps });
  },
  setFrameDropPct: (pct) => set({ frameDropPct: clampNum(pct, LAB_LIMITS.frameDropPct, get().frameDropPct) }),
  setInputLatencyFrames: (frames) => set({ inputLatencyFrames: clampInt(frames, LAB_LIMITS.inputLatencyFrames, get().inputLatencyFrames) }),
  setSweepHits: (on) => set({ sweepHits: on }),
  setHumanReactionFrames: (frames) =>
    set({ humanReactionFrames: clampInt(frames, LAB_LIMITS.humanReactionFrames, get().humanReactionFrames) }),
  setHitstopPlayback: (on) => set({ hitstopPlayback: on }),
  setDummy: (patch) => {
    const cur = get().dummy;
    set({
      dummy: {
        distance: patch.distance === undefined ? cur.distance : clampNum(patch.distance, LAB_LIMITS.dummyDistance, cur.distance),
        lateralOffset:
          patch.lateralOffset === undefined ? cur.lateralOffset : clampNum(patch.lateralOffset, LAB_LIMITS.dummyLateralOffset, cur.lateralOffset),
        behavior: patch.behavior === 'guard' || patch.behavior === 'idle' ? patch.behavior : cur.behavior,
      },
    });
  },
  setDuelOptions: (patch) => {
    const cur = get().duel;
    set({
      duel: {
        passiveEnemy: patch.passiveEnemy ?? cur.passiveEnemy,
        infiniteHp: patch.infiniteHp ?? cur.infiniteHp,
        enemyCount: patch.enemyCount === 1 || patch.enemyCount === 2 || patch.enemyCount === 3 ? patch.enemyCount : cur.enemyCount,
        hotApply: patch.hotApply ?? cur.hotApply,
      },
    });
  },
  setDisplay: (patch) => {
    const next: Partial<LabData> = {};
    if (typeof patch.showHurtboxes === 'boolean') next.showHurtboxes = patch.showHurtboxes;
    if (typeof patch.showSpeedGraph === 'boolean') next.showSpeedGraph = patch.showSpeedGraph;
    if (typeof patch.showGhost === 'boolean') next.showGhost = patch.showGhost;
    set(next);
  },
  setLabOpen: (open) => set({ labOpen: open }),
  toggleLab: () => set({ labOpen: !get().labOpen }),
  setLabSection: (section) => {
    if ((LAB_SECTIONS as readonly string[]).includes(section)) set({ labSection: section });
  },

  addSnapshot: (move, weaponId, label) => {
    const snap: LabSnapshot = {
      id: createId('snap'),
      label: label?.trim() || `${move.name} @ ${new Date().toLocaleTimeString()}`,
      moveId: move.id,
      weaponId,
      move: structuredClone(move),
      createdAt: Date.now(),
    };
    set({ snapshots: [...get().snapshots, snap].slice(-LAB_MAX_SNAPSHOTS) });
    const { compare, snapshots } = get();
    if (compare && !snapshots.some((s) => s.id === compare.snapshotId)) set({ compare: null });
    return snap.id;
  },
  renameSnapshot: (id, label) =>
    set({ snapshots: get().snapshots.map((s) => (s.id === id ? { ...s, label } : s)) }),
  removeSnapshot: (id) => {
    const { snapshots, compare } = get();
    set({
      snapshots: snapshots.filter((s) => s.id !== id),
      ...(compare?.snapshotId === id ? { compare: null } : {}),
    });
  },
  setCompare: (compare) => {
    if (compare === null) {
      set({ compare: null });
      return;
    }
    if (!get().snapshots.some((s) => s.id === compare.snapshotId)) return;
    set({ compare: { moveId: compare.moveId, snapshotId: compare.snapshotId } });
  },
}));

// Persist every change of the data part (setters run at human speed; no debounce needed).
useLabStore.subscribe((s, prev) => {
  const a = pickData(s);
  const b = pickData(prev);
  if ((Object.keys(a) as (keyof LabData)[]).some((k) => a[k] !== b[k])) saveLabData(a);
});

/** Non-React getter. */
export const getLabState = (): LabState => useLabStore.getState();

/** Resets every Lab setting to its default (tests; also a "reset Lab" button). Persists the defaults. */
export function resetLabStore(): void {
  useLabStore.setState(createDefaultLabData());
}
