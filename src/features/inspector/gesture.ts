import { useEffect, useRef } from 'react';
import type { Draft } from 'immer';
import { useCombatStore } from '../../store/useCombatStore';
import type { MoveData } from '../../types/combat';

/**
 * Edit gestures for inspector fields (typing session from focus to blur / Enter, slider drag from
 * pointer-down to pointer-up): ONE undo step through the store batch, Esc restores the state from
 * before the gesture (cancelBatch). Every intermediate value is computed from a snapshot taken
 * when the gesture starts, so an intermediate keystroke can never destroy data.
 */
interface Gesture<S> {
  /** True when this gesture opened the store batch (and therefore must close it). */
  owned: boolean;
  snapshot: S;
}

const store = () => useCombatStore.getState();

function stableStringify(v: unknown): string {
  return JSON.stringify(v);
}

/** Closes a batch this gesture opened; a gesture that changed nothing leaves no undo step. */
function finish(owned: boolean): void {
  if (!owned) return;
  const s = store();
  if (!s._batch) return;
  if (s._batch.base !== s.project && stableStringify(s._batch.base) === stableStringify(s.project)) {
    s.cancelBatch(); // content identical (e.g. 62 → 8 → 62): restore the exact base object, no step
    return;
  }
  s.endBatch();
}

export interface EditGesture<S> {
  /** Starts the gesture if needed (or restarts it after an external undo closed the batch); returns the snapshot. */
  ensure: () => S;
  /** Commits (blur / Enter / pointer-up). */
  end: () => void;
  /** Esc: restores everything to the pre-gesture state. */
  cancel: () => void;
  isActive: () => boolean;
}

/**
 * Hook form. `takeSnapshot` is read at gesture start (always the latest render's closure).
 * The gesture is committed when the component unmounts.
 */
export function useEditGesture<S>(label: string, takeSnapshot: () => S): EditGesture<S> {
  const ref = useRef<Gesture<S> | null>(null);
  const snap = useRef(takeSnapshot);
  snap.current = takeSnapshot;
  const api = useRef<EditGesture<S> | null>(null);
  if (!api.current) {
    api.current = {
      ensure: () => {
        const cur = ref.current;
        if (cur && (!cur.owned || store()._batch)) return cur.snapshot;
        const owned = !store()._batch;
        if (owned) store().beginBatch(label);
        ref.current = { owned, snapshot: snap.current() };
        return ref.current.snapshot;
      },
      end: () => {
        const cur = ref.current;
        ref.current = null;
        if (cur) finish(cur.owned);
      },
      cancel: () => {
        const cur = ref.current;
        ref.current = null;
        if (cur?.owned && store()._batch) store().cancelBatch();
      },
      isActive: () => ref.current !== null,
    };
  }
  useEffect(() => {
    const a = api.current!;
    return () => a.end();
  }, []);
  return api.current;
}

/**
 * Replaces every field of a move draft with `next` (id kept). Inside another recipe only: whole-move
 * recomputations call the store's `replaceMove(moveId, next, label, { coalesceKey })` directly.
 */
export function assignMove(d: Draft<MoveData>, next: MoveData): void {
  const rec = d as unknown as Record<string, unknown>;
  const src = next as unknown as Record<string, unknown>;
  for (const k of Object.keys(rec)) if (k !== 'id' && !(k in src)) delete rec[k];
  for (const [k, v] of Object.entries(src)) if (k !== 'id') rec[k] = v;
}

/** True when two moves have identical content (cheap enough for button clicks / blur). */
export function sameMove(a: MoveData, b: MoveData): boolean {
  return stableStringify({ ...a, id: '' }) === stableStringify({ ...b, id: '' });
}
