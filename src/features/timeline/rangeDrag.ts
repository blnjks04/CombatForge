import type { PointerEvent as ReactPointerEvent } from 'react';
import { useCombatStore } from '../../store/useCombatStore';
import type { MoveData } from '../../types/combat';
import { applyDrag, pxDeltaToFrames, type DragMode, type FrameRange } from './timelineMath';
import { rippleEdge, type RippleItemKind } from './ripple';

export interface RangeDragOptions {
  mode: DragMode;
  /** Range at pointer-down. */
  range: FrameRange;
  totalFrames: number;
  ppf: number;
  /** Undo-step label. */
  label: string;
  /** Writes a new range (called only when it actually changes). */
  apply: (next: FrameRange) => void;
  /** Optional extra constraint on every candidate range (e.g. no overlap with neighbours). */
  constrain?: (next: FrameRange) => FrameRange;
}

const CURSORS: Record<DragMode, string> = { move: 'grabbing', start: 'ew-resize', end: 'ew-resize' };

/**
 * Starts a pointer-captured drag that edits a frame range. One drag = one undo step:
 * beginBatch on pointer-down, endBatch on pointer-up, cancelBatch on Escape / pointercancel.
 */
export function startRangeDrag(e: ReactPointerEvent<HTMLElement>, opts: RangeDragOptions): void {
  if (e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  const el = e.currentTarget;
  const pointerId = e.pointerId;
  try {
    el.setPointerCapture(pointerId);
  } catch {
    /* capture is best-effort (synthetic events in tests) */
  }
  const store = useCombatStore.getState();
  store.beginBatch(opts.label);

  const x0 = e.clientX;
  const orig = { startFrame: opts.range.startFrame, endFrame: opts.range.endFrame };
  let last = orig;
  let done = false;
  const prevCursor = document.body.style.cursor;
  document.body.style.cursor = CURSORS[opts.mode];
  el.dataset.dragging = 'true';

  const onMove = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    const delta = pxDeltaToFrames(ev.clientX - x0, opts.ppf);
    const raw = applyDrag(orig, opts.mode, delta, opts.totalFrames);
    const next = opts.constrain ? opts.constrain(raw) : raw;
    if (next.startFrame === last.startFrame && next.endFrame === last.endFrame) return;
    last = next;
    opts.apply(next);
  };
  const finish = (commit: boolean) => {
    if (done) return;
    done = true;
    el.removeEventListener('pointermove', onMove);
    el.removeEventListener('pointerup', onUp);
    el.removeEventListener('pointercancel', onCancel);
    el.removeEventListener('lostpointercapture', onUp);
    window.removeEventListener('keydown', onKey, true);
    try {
      if (el.hasPointerCapture?.(pointerId)) el.releasePointerCapture(pointerId);
    } catch {
      /* ignore */
    }
    document.body.style.cursor = prevCursor;
    delete el.dataset.dragging;
    const s = useCombatStore.getState();
    if (commit) s.endBatch();
    else s.cancelBatch();
  };
  const onUp = (ev: PointerEvent) => {
    if (ev.pointerId === pointerId) finish(true);
  };
  const onCancel = (ev: PointerEvent) => {
    if (ev.pointerId === pointerId) finish(false);
  };
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key !== 'Escape') return;
    ev.preventDefault();
    ev.stopPropagation(); // capture phase: the global Escape (deselect) handler never sees it
    finish(false);
  };

  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerup', onUp);
  el.addEventListener('pointercancel', onCancel);
  el.addEventListener('lostpointercapture', onUp);
  window.addEventListener('keydown', onKey, true);
}

// ----------------------------------------------------------------------------- ripple (Alt + edge drag)

export interface RippleDragOptions {
  edge: 'start' | 'end';
  kind: RippleItemKind;
  itemId: string;
  moveId: string;
  /** The move at pointer-down: every intermediate state is recomputed from it (never destroys data mid-gesture). */
  snapshot: MoveData;
  ppf: number;
  label: string;
}

/**
 * Alt + drag on a range edge: ripple edit (see ripple.ts). Live preview while dragging (the whole
 * move is replaced from the snapshot on every frame change), ONE undo step on release, Escape /
 * pointercancel restores the snapshot without an undo step.
 */
export function startRippleDrag(e: ReactPointerEvent<HTMLElement>, opts: RippleDragOptions): void {
  if (e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  const el = e.currentTarget;
  const pointerId = e.pointerId;
  try {
    el.setPointerCapture(pointerId);
  } catch {
    /* best-effort */
  }
  useCombatStore.getState().beginBatch(opts.label);
  const x0 = e.clientX;
  let lastDelta = 0;
  let done = false;
  const prevCursor = document.body.style.cursor;
  document.body.style.cursor = 'col-resize';
  el.dataset.dragging = 'true';
  el.dataset.ripple = 'true';

  const onMove = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    const delta = pxDeltaToFrames(ev.clientX - x0, opts.ppf);
    if (delta === lastDelta) return;
    lastDelta = delta;
    useCombatStore.getState().replaceMove(opts.moveId, rippleEdge(opts.snapshot, opts.kind, opts.itemId, opts.edge, delta), opts.label);
  };
  const finish = (commit: boolean) => {
    if (done) return;
    done = true;
    el.removeEventListener('pointermove', onMove);
    el.removeEventListener('pointerup', onUp);
    el.removeEventListener('pointercancel', onCancel);
    el.removeEventListener('lostpointercapture', onUp);
    window.removeEventListener('keydown', onKey, true);
    try {
      if (el.hasPointerCapture?.(pointerId)) el.releasePointerCapture(pointerId);
    } catch {
      /* ignore */
    }
    document.body.style.cursor = prevCursor;
    delete el.dataset.dragging;
    delete el.dataset.ripple;
    const s = useCombatStore.getState();
    if (commit) s.endBatch();
    else s.cancelBatch();
  };
  const onUp = (ev: PointerEvent) => {
    if (ev.pointerId === pointerId) finish(true);
  };
  const onCancel = (ev: PointerEvent) => {
    if (ev.pointerId === pointerId) finish(false);
  };
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key !== 'Escape') return;
    ev.preventDefault();
    ev.stopPropagation();
    finish(false);
  };
  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerup', onUp);
  el.addEventListener('pointercancel', onCancel);
  el.addEventListener('lostpointercapture', onUp);
  window.addEventListener('keydown', onKey, true);
}
