import { create } from 'zustand';
import { type BatchEditEntry, type BatchEditKey, type BatchForm, createBatchForm } from './batchLogic';

/**
 * Transient UI state of the Lab drawer (not persisted, not undoable): drawer width and the batch
 * edit form (kept while switching sections; the checklist can prefill the weapon filter).
 */
interface LabUiState {
  wide: boolean;
  batch: BatchForm;
  setWide: (wide: boolean) => void;
  patchBatch: (patch: Partial<Omit<BatchForm, 'edits'>>) => void;
  setBatchEdit: (key: BatchEditKey, patch: Partial<BatchEditEntry>) => void;
  clearBatchEdits: () => void;
}

export const useLabUi = create<LabUiState>()((set, get) => ({
  wide: false,
  batch: createBatchForm(),
  setWide: (wide) => set({ wide }),
  patchBatch: (patch) => set({ batch: { ...get().batch, ...patch } }),
  setBatchEdit: (key, patch) => {
    const b = get().batch;
    set({ batch: { ...b, edits: { ...b.edits, [key]: { ...b.edits[key], ...patch } } } });
  },
  clearBatchEdits: () => {
    const b = get().batch;
    set({ batch: { ...b, edits: createBatchForm().edits } });
  },
}));

/** Tests. */
export function resetLabUi(): void {
  useLabUi.setState({ wide: false, batch: createBatchForm() });
}
