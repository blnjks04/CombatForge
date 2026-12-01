import { createContext, useContext, useEffect, useLayoutEffect, useSyncExternalStore } from 'react';

/** Label box in flow coordinates, centred on (x, y). */
export interface LabelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const GAP = 2;

function overlaps(a: LabelRect, ay: number, b: LabelRect, by: number): boolean {
  return Math.abs(a.x - b.x) * 2 < a.w + b.w + GAP * 2 && Math.abs(ay - by) * 2 < a.h + b.h + GAP * 2;
}

/**
 * Vertical nudges (flow px) that keep edge labels from covering each other. Deterministic and greedy:
 * labels are placed top to bottom (then left to right, then by id); each keeps its own spot when it is
 * free, otherwise takes the nearest free slot one label height up / down (±1, ±2, ±3 rows).
 * Labels without a conflict get no entry (= 0).
 */
export function resolveLabelOffsets(rects: ReadonlyMap<string, LabelRect>): Map<string, number> {
  const order = [...rects.entries()].sort(([ia, a], [ib, b]) => a.y - b.y || a.x - b.x || (ia < ib ? -1 : ia > ib ? 1 : 0));
  const placed: { r: LabelRect; y: number }[] = [];
  const out = new Map<string, number>();
  for (const [id, r] of order) {
    const step = r.h + GAP;
    let dy = 0;
    for (const k of [0, 1, -1, 2, -2, 3, -3]) {
      const y = r.y + k * step;
      if (!placed.some((p) => overlaps(r, y, p.r, p.y))) {
        dy = k * step;
        break;
      }
    }
    placed.push({ r, y: r.y + dy });
    if (dy !== 0) out.set(id, dy);
  }
  return out;
}

/** Shared by the edges of one combo graph: they report their label boxes and read back their nudge. */
export class EdgeLabelLayout {
  private rects = new Map<string, LabelRect>();
  private offsets = new Map<string, number>();
  private listeners = new Set<() => void>();
  private scheduled = false;

  set(id: string, r: LabelRect) {
    const prev = this.rects.get(id);
    if (prev && prev.x === r.x && prev.y === r.y && prev.w === r.w && prev.h === r.h) return;
    this.rects.set(id, r);
    this.schedule();
  }

  remove(id: string) {
    if (this.rects.delete(id)) this.schedule();
  }

  offset(id: string): number {
    return this.offsets.get(id) ?? 0;
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };

  private schedule() {
    if (this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => {
      this.scheduled = false;
      const next = resolveLabelOffsets(this.rects);
      const same = next.size === this.offsets.size && [...next].every(([k, v]) => this.offsets.get(k) === v);
      if (same) return;
      this.offsets = next;
      this.listeners.forEach((l) => l());
    });
  }
}

export const EdgeLabelLayoutContext = createContext<EdgeLabelLayout | null>(null);

/** Registers this edge's label box and returns its vertical nudge (0 without a provider). */
export function useEdgeLabelOffset(id: string, rect: LabelRect): number {
  const layout = useContext(EdgeLabelLayoutContext);
  const { x, y, w, h } = rect;
  useLayoutEffect(() => {
    layout?.set(id, { x, y, w, h });
  }, [layout, id, x, y, w, h]);
  useEffect(() => () => layout?.remove(id), [layout, id]);
  return useSyncExternalStore(
    layout ? layout.subscribe : noopSubscribe,
    () => (layout ? layout.offset(id) : 0),
    () => 0,
  );
}

const noopSubscribe = () => () => {};
