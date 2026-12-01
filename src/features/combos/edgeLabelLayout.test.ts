import { describe, expect, it } from 'vitest';
import { resolveLabelOffsets, type LabelRect } from './edgeLabelLayout';

const overlap = (a: LabelRect, b: LabelRect) => Math.abs(a.x - b.x) * 2 < a.w + b.w && Math.abs(a.y - b.y) * 2 < a.h + b.h;

describe('resolveLabelOffsets', () => {
  it('leaves separate labels where they are', () => {
    const rects = new Map<string, LabelRect>([
      ['a', { x: 0, y: 0, w: 80, h: 17 }],
      ['b', { x: 200, y: 0, w: 80, h: 17 }],
      ['c', { x: 0, y: 40, w: 80, h: 17 }],
    ]);
    expect(resolveLabelOffsets(rects).size).toBe(0);
  });

  it('nudges crossing labels apart so none overlap, deterministically', () => {
    const rects = new Map<string, LabelRect>([
      ['b', { x: 3, y: 1, w: 80, h: 17 }],
      ['a', { x: 0, y: 0, w: 90, h: 17 }],
      ['c', { x: 5, y: 2, w: 70, h: 17 }],
    ]);
    const off = resolveLabelOffsets(rects);
    expect(off.get('a') ?? 0).toBe(0); // the top-most label keeps its spot
    const moved = [...rects].map(([id, r]) => ({ ...r, y: r.y + (off.get(id) ?? 0) }));
    for (let i = 0; i < moved.length; i++) for (let j = i + 1; j < moved.length; j++) expect(overlap(moved[i], moved[j])).toBe(false);
    expect(resolveLabelOffsets(new Map([...rects].reverse()))).toEqual(off);
  });
});
