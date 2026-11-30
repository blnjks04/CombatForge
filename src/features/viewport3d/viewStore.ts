import { create } from 'zustand';
import type { Vec3 } from '../../types/combat';
import type { GizmoMode, GizmoSpace } from './gizmoMath';

/** Viewport-local UI state (toggles + camera preset requests). Not part of the project / undo history. */
export type CameraPresetId = 'front' | 'side' | 'top' | 'iso';

export interface CameraPreset {
  id: CameraPresetId;
  label: string;
  position: Vec3;
  target: Vec3;
}

export const CAMERA_TARGET: Vec3 = [0, 0.95, 0.8];

export const CAMERA_PRESETS: Record<CameraPresetId, CameraPreset> = {
  // Slightly off-axis so the dummy (in front of the character) does not hide the mannequin.
  front: { id: 'front', label: 'Front', position: [-3.5, 1.7, 5.5], target: CAMERA_TARGET },
  side: { id: 'side', label: 'Side', position: [-5.8, 1.3, 0.8], target: CAMERA_TARGET },
  top: { id: 'top', label: 'Top', position: [0, 7.2, 0.81], target: [0, 0, 0.8] },
  iso: { id: 'iso', label: 'Iso', position: [-4.8, 3.0, 2.6], target: CAMERA_TARGET },
};

export const CAMERA_PRESET_ORDER: CameraPresetId[] = ['front', 'side', 'top', 'iso'];

export type ViewportToggleKey = 'showHitboxes' | 'showGhosts' | 'showTrail' | 'showDummy' | 'showRootMotion' | 'cameraShake';

interface ViewportUiState {
  showHitboxes: boolean;
  showGhosts: boolean;
  showTrail: boolean;
  showDummy: boolean;
  /** Apply the move's root motion in the viewport (+ origin ghost and distance ruler). Off = in-place preview. */
  showRootMotion: boolean;
  /** Camera shake from camera_shake cues and landed hits (scrub-deterministic, reversible). */
  cameraShake: boolean;
  cameraPreset: CameraPresetId;
  /** Incremented on every preset request so re-clicking the same preset re-frames. */
  cameraRequest: number;
  /** Transform gizmo on the selected hitbox ('off' = no gizmo, click-select only). */
  gizmoMode: GizmoMode | 'off';
  /** Axis orientation of translate/rotate handles (scale is always local). */
  gizmoSpace: GizmoSpace;
  toggle: (key: ViewportToggleKey) => void;
  requestCamera: (id: CameraPresetId) => void;
  setGizmoMode: (mode: GizmoMode | 'off') => void;
  toggleGizmoSpace: () => void;
}

export const useViewportUi = create<ViewportUiState>()((set) => ({
  showHitboxes: true,
  showGhosts: true,
  showTrail: true,
  showDummy: true,
  showRootMotion: true,
  cameraShake: true,
  cameraPreset: 'iso',
  cameraRequest: 0,
  gizmoMode: 'translate',
  gizmoSpace: 'world',
  toggle: (key) => set((s) => ({ [key]: !s[key] }) as Partial<ViewportUiState>),
  requestCamera: (id) => set((s) => ({ cameraPreset: id, cameraRequest: s.cameraRequest + 1 })),
  setGizmoMode: (mode) => set({ gizmoMode: mode }),
  toggleGizmoSpace: () => set((s) => ({ gizmoSpace: s.gizmoSpace === 'world' ? 'local' : 'world' })),
}));

/**
 * Transient drag state of the gizmo, shared with hitbox click handling (a click that ends a gizmo
 * drag must not select a different hitbox behind the handle). Not reactive on purpose.
 */
export const gizmoDrag: { active: boolean; endedAt: number; cancel: (() => void) | null } = {
  active: false,
  endedAt: 0,
  /** Reverts the running drag (Escape). Set by the gizmo while a drag is active. */
  cancel: null,
};

/** True while a gizmo drag is running or just ended (the trailing click of that drag). */
export function isGizmoClickGuarded(now: number = performance.now()): boolean {
  return gizmoDrag.active || now - gizmoDrag.endedAt < 250;
}
