import { describe, expect, it } from 'vitest';
import { createFeedbackCue, createHitbox, createMove, createWindow } from '../../lib/factories';
import { resizePhase } from '../../lib/phaseEdit';
import type { MoveData } from '../../types/combat';
import { insertAtBoundary, rippleEdge } from './ripple';
import { constrainToGap, freeRangeAt } from './timelineMath';

function mk(): MoveData {
  const m = createMove({ totalFrames: 40 });
  return {
    ...m,
    windows: [
      { ...createWindow('startup', 0, 9), id: 'su' },
      { ...createWindow('active', 10, 13), id: 'ac' },
      { ...createWindow('recovery', 14, 39), id: 'rc' },
      { ...createWindow('attack_cancel', 20, 30), id: 'ca' },
    ],
    hitboxes: [{ ...createHitbox({ startFrame: 10, endFrame: 13 }), id: 'hb' }],
    feedbackCues: [{ ...createFeedbackCue({ frame: 25 }), id: 'cue' }],
    nextCombos: [{ id: 'l', targetMoveId: 'x', input: 'light', cancelFrame: 22 }],
  };
}
const win = (m: MoveData, id: string) => m.windows.find((w) => w.id === id)!;

describe('rippleEdge', () => {
  it('end edge later: the range (and ranges ending with it) stretch, everything after shifts', () => {
    const m = mk();
    const copy = structuredClone(m);
    const r = rippleEdge(m, 'window', 'ac', 'end', 3);
    expect(r.totalFrames).toBe(43);
    expect(win(r, 'ac')).toMatchObject({ startFrame: 10, endFrame: 16 });
    expect(r.hitboxes[0]).toMatchObject({ startFrame: 10, endFrame: 16 });
    expect(win(r, 'rc')).toMatchObject({ startFrame: 17, endFrame: 42 });
    expect(win(r, 'ca')).toMatchObject({ startFrame: 23, endFrame: 33 });
    expect(r.feedbackCues![0].frame).toBe(28);
    expect(r.nextCombos[0].cancelFrame).toBe(25);
    // same as phaseEdit.resizePhase for a phase window
    expect(r).toEqual(resizePhase(m, 'active', 3));
    // the snapshot is never mutated
    expect(m).toEqual(copy);
  });

  it('end edge earlier: removes the range tail (≥ 1 frame kept), everything after shifts back', () => {
    const m = mk();
    const r = rippleEdge(m, 'window', 'ac', 'end', -2);
    expect(r.totalFrames).toBe(38);
    expect(win(r, 'ac')).toMatchObject({ startFrame: 10, endFrame: 11 });
    expect(win(r, 'rc')).toMatchObject({ startFrame: 12, endFrame: 37 });
    const min = rippleEdge(m, 'window', 'ac', 'end', -99);
    expect(win(min, 'ac')).toMatchObject({ startFrame: 10, endFrame: 10 });
    expect(min.totalFrames).toBe(37);
  });

  it('start edge later lengthens the previous phase; earlier shortens it (stops at frame 0)', () => {
    const m = mk();
    const later = rippleEdge(m, 'window', 'ac', 'start', 2);
    expect(win(later, 'su')).toMatchObject({ startFrame: 0, endFrame: 11 });
    expect(win(later, 'ac')).toMatchObject({ startFrame: 12, endFrame: 15 });
    expect(later.totalFrames).toBe(42);
    const earlier = rippleEdge(m, 'window', 'ac', 'start', -3);
    expect(win(earlier, 'su')).toMatchObject({ startFrame: 0, endFrame: 6 });
    expect(win(earlier, 'ac')).toMatchObject({ startFrame: 7, endFrame: 10 });
    expect(earlier.totalFrames).toBe(37);
    const all = rippleEdge(m, 'window', 'ac', 'start', -50);
    expect(win(all, 'ac').startFrame).toBe(0);
    expect(all.windows.some((w) => w.id === 'su')).toBe(false); // the startup lay entirely inside the removed span
  });

  it('a gesture is always recomputed from the snapshot (grow → shrink → back loses nothing)', () => {
    const m = mk();
    for (const d of [5, -3, 12, -1, 0]) rippleEdge(m, 'hitbox', 'hb', 'end', d);
    expect(rippleEdge(m, 'hitbox', 'hb', 'end', 0)).toEqual(m);
    expect(rippleEdge(m, 'window', 'missing', 'end', 3)).toEqual(m);
  });

  it('insertAtBoundary stretches ranges ending right before the boundary', () => {
    const m = mk();
    const r = insertAtBoundary(m, 10, 4);
    expect(win(r, 'su')).toMatchObject({ startFrame: 0, endFrame: 13 });
    expect(win(r, 'ac')).toMatchObject({ startFrame: 14, endFrame: 17 });
  });
});

describe('anim speed gap helpers', () => {
  const others = [
    { startFrame: 0, endFrame: 4 },
    { startFrame: 20, endFrame: 25 },
  ];
  const orig = { startFrame: 8, endFrame: 11 };
  it('constrainToGap keeps a dragged segment between its neighbours', () => {
    expect(constrainToGap({ startFrame: 2, endFrame: 5 }, orig, others, 'move', 40)).toEqual({ startFrame: 5, endFrame: 8 });
    expect(constrainToGap({ startFrame: 18, endFrame: 21 }, orig, others, 'move', 40)).toEqual({ startFrame: 16, endFrame: 19 });
    expect(constrainToGap({ startFrame: 8, endFrame: 30 }, orig, others, 'end', 40)).toEqual({ startFrame: 8, endFrame: 19 });
    expect(constrainToGap({ startFrame: 1, endFrame: 11 }, orig, others, 'start', 40)).toEqual({ startFrame: 5, endFrame: 11 });
  });
  it('freeRangeAt starts at the click and stops before the next segment; null inside one', () => {
    expect(freeRangeAt(15, others, 40, 8)).toEqual({ startFrame: 15, endFrame: 19 });
    expect(freeRangeAt(30, others, 40, 8)).toEqual({ startFrame: 30, endFrame: 37 });
    expect(freeRangeAt(22, others, 40, 8)).toBeNull();
  });
});
