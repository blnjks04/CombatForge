import { create } from 'zustand';
import type { Vec3 } from '../../types/combat';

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

interface ViewportUiState {
  showHitboxes: boolean;
  showGhosts: boolean;
  showTrail: boolean;
  showDummy: boolean;
  cameraPreset: CameraPresetId;
  /** Incremented on every preset request so re-clicking the same preset re-frames. */
  cameraRequest: number;
  toggle: (key: 'showHitboxes' | 'showGhosts' | 'showTrail' | 'showDummy') => void;
  requestCamera: (id: CameraPresetId) => void;
}

export const useViewportUi = create<ViewportUiState>()((set) => ({
  showHitboxes: true,
  showGhosts: true,
  showTrail: true,
  showDummy: true,
  cameraPreset: 'iso',
  cameraRequest: 0,
  toggle: (key) => set((s) => ({ [key]: !s[key] }) as Partial<ViewportUiState>),
  requestCamera: (id) => set((s) => ({ cameraPreset: id, cameraRequest: s.cameraRequest + 1 })),
}));
