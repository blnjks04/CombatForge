import { create } from 'zustand';
import type { ExportTarget } from './exportCommon';
import type { IssueSeverity } from './validator';

/** Export tab UI state, kept outside the component so it survives tab switches. */
interface ExportUiState {
  target: ExportTarget;
  scope: 'all' | 'active';
  fileIndex: number;
  severityFilter: Record<IssueSeverity, boolean>;
  guideOpen: boolean;
  setTarget: (t: ExportTarget) => void;
  setScope: (s: 'all' | 'active') => void;
  setFileIndex: (i: number) => void;
  toggleSeverity: (s: IssueSeverity) => void;
  setGuideOpen: (open: boolean) => void;
}

export const useExportUiStore = create<ExportUiState>((set, get) => ({
  target: 'ue5',
  scope: 'all',
  fileIndex: 0,
  severityFilter: { error: true, warning: true, info: true },
  guideOpen: true,
  setTarget: (target) => set({ target, fileIndex: 0 }),
  setScope: (scope) => set({ scope, fileIndex: 0 }),
  setFileIndex: (fileIndex) => set({ fileIndex }),
  toggleSeverity: (s) => set({ severityFilter: { ...get().severityFilter, [s]: !get().severityFilter[s] } }),
  setGuideOpen: (guideOpen) => set({ guideOpen }),
}));
