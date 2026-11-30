import { describe, expect, it } from 'vitest';
import {
  advanceClock,
  anchoredScrollLeft,
  applyDrag,
  clampRange,
  clampZoom,
  fitZoom,
  frameToPx,
  layoutLanes,
  majorTicks,
  MAX_PX_PER_FRAME,
  MIN_PX_PER_FRAME,
  moveRange,
  newWindowRange,
  pxDeltaToFrames,
  pxToFrame,
  pxToFrameClamped,
  readableTextColor,
  resizeRangeEnd,
  resizeRangeStart,
  tickSpacing,
  zoomIn,
  zoomOut,
} from './timelineMath';

describe('frame <-> px', () => {
  it('converts frames to px and back to the containing cell', () => {
    expect(frameToPx(10, 12)).toBe(120);
    expect(pxToFrame(120, 12)).toBe(10);
    expect(pxToFrame(131.9, 12)).toBe(10);
    expect(pxToFrame(-1, 12)).toBe(-1);
  });
  it('clamps to the move', () => {
    expect(pxToFrameClamped(-50, 10, 40)).toBe(0);
    expect(pxToFrameClamped(10_000, 10, 40)).toBe(39);
  });
  it('rounds drag deltas to whole frames without -0', () => {
    expect(pxDeltaToFrames(14, 10)).toBe(1);
    expect(pxDeltaToFrames(4, 10)).toBe(0);
    expect(Object.is(pxDeltaToFrames(-4, 10), 0)).toBe(true);
    expect(pxDeltaToFrames(-26, 10)).toBe(-3);
  });
});

describe('range editing', () => {
  const total = 40; // frames 0..39
  it('clampRange normalizes order and bounds', () => {
    expect(clampRange({ startFrame: 50, endFrame: -3 }, total)).toEqual({ startFrame: 0, endFrame: 39 });
    expect(clampRange({ startFrame: 5.4, endFrame: 9.6 }, total)).toEqual({ startFrame: 5, endFrame: 10 });
  });
  it('moveRange preserves length and clamps at both ends', () => {
    expect(moveRange({ startFrame: 10, endFrame: 15 }, 5, total)).toEqual({ startFrame: 15, endFrame: 20 });
    expect(moveRange({ startFrame: 10, endFrame: 15 }, -100, total)).toEqual({ startFrame: 0, endFrame: 5 });
    expect(moveRange({ startFrame: 10, endFrame: 15 }, 100, total)).toEqual({ startFrame: 34, endFrame: 39 });
  });
  it('moveRange shrinks a range longer than the move', () => {
    expect(moveRange({ startFrame: 0, endFrame: 59 }, 3, total)).toEqual({ startFrame: 0, endFrame: 39 });
  });
  it('resize keeps min length 1 and clamps', () => {
    expect(resizeRangeStart({ startFrame: 10, endFrame: 15 }, 20, total)).toEqual({ startFrame: 15, endFrame: 15 });
    expect(resizeRangeStart({ startFrame: 10, endFrame: 15 }, -5, total)).toEqual({ startFrame: 0, endFrame: 15 });
    expect(resizeRangeEnd({ startFrame: 10, endFrame: 15 }, 2, total)).toEqual({ startFrame: 10, endFrame: 10 });
    expect(resizeRangeEnd({ startFrame: 10, endFrame: 15 }, 99, total)).toEqual({ startFrame: 10, endFrame: 39 });
  });
  it('applyDrag dispatches by mode', () => {
    const r = { startFrame: 10, endFrame: 15 };
    expect(applyDrag(r, 'move', 2, total)).toEqual({ startFrame: 12, endFrame: 17 });
    expect(applyDrag(r, 'start', -3, total)).toEqual({ startFrame: 7, endFrame: 15 });
    expect(applyDrag(r, 'end', 3, total)).toEqual({ startFrame: 10, endFrame: 18 });
  });
  it('newWindowRange defaults to 6 frames clipped at the move end', () => {
    expect(newWindowRange(10, total)).toEqual({ startFrame: 10, endFrame: 15 });
    expect(newWindowRange(37, total)).toEqual({ startFrame: 37, endFrame: 39 });
    expect(newWindowRange(-4, total)).toEqual({ startFrame: 0, endFrame: 5 });
    expect(newWindowRange(0, 3)).toEqual({ startFrame: 0, endFrame: 2 });
  });
});

describe('zoom', () => {
  it('clamps to the allowed range', () => {
    expect(clampZoom(1)).toBe(MIN_PX_PER_FRAME);
    expect(clampZoom(999)).toBe(MAX_PX_PER_FRAME);
    expect(clampZoom(Number.NaN)).toBeGreaterThan(0);
  });
  it('steps in and out', () => {
    expect(zoomIn(10)).toBeGreaterThan(10);
    expect(zoomOut(10)).toBeLessThan(10);
    expect(zoomIn(MAX_PX_PER_FRAME)).toBe(MAX_PX_PER_FRAME);
    expect(zoomOut(MIN_PX_PER_FRAME)).toBe(MIN_PX_PER_FRAME);
  });
  it('fit makes the move (plus tail) fit the width', () => {
    const ppf = fitZoom(840, 40);
    expect(ppf * 42).toBeLessThanOrEqual(840);
    expect(ppf).toBe(20);
    expect(fitZoom(100, 1000)).toBe(MIN_PX_PER_FRAME);
    expect(fitZoom(0, 40)).toBeGreaterThan(0);
  });
  it('anchored zoom keeps the frame under the cursor fixed', () => {
    const scroll = 200;
    const anchor = 100; // frame at anchor = 300 / 10 = 30
    const next = anchoredScrollLeft(scroll, anchor, 10, 20);
    expect((next + anchor) / 20).toBeCloseTo(30);
    expect(anchoredScrollLeft(0, 0, 10, 4)).toBe(0);
  });
});

describe('ticks', () => {
  it('labels every 5 / 10 / 20 frames depending on zoom', () => {
    expect(tickSpacing(40).major).toBe(5);
    expect(tickSpacing(6).major).toBe(10);
    expect(tickSpacing(4).major).toBe(10);
    expect(tickSpacing(2).major).toBe(20);
  });
  it('minor ticks every frame when zoomed in', () => {
    expect(tickSpacing(12).minor).toBe(1);
    expect(tickSpacing(4).minor).toBe(5);
  });
  it('lists major ticks', () => {
    expect(majorTicks(25, 10)).toEqual([0, 10, 20]);
    expect(majorTicks(10, 0)).toEqual([]);
  });
});

describe('overlap lanes', () => {
  it('puts overlapping ranges on separate lanes and reuses free lanes', () => {
    const { lanes, laneCount } = layoutLanes([
      { id: 'a', startFrame: 0, endFrame: 10 },
      { id: 'b', startFrame: 5, endFrame: 12 },
      { id: 'c', startFrame: 11, endFrame: 20 },
    ]);
    expect(laneCount).toBe(2);
    expect(lanes.a).toBe(0);
    expect(lanes.b).toBe(1);
    expect(lanes.c).toBe(0);
  });
  it('touching inclusive ranges overlap (same frame)', () => {
    const { laneCount } = layoutLanes([
      { id: 'a', startFrame: 0, endFrame: 5 },
      { id: 'b', startFrame: 5, endFrame: 8 },
    ]);
    expect(laneCount).toBe(2);
  });
  it('empty input has one lane', () => {
    expect(layoutLanes([]).laneCount).toBe(1);
  });
});

describe('playback clock', () => {
  it('advances speed * dt * 60 frames, keeping the fraction', () => {
    const a = advanceClock(0, 0.1, 1, 40, true);
    expect(a.position).toBeCloseTo(6);
    expect(a.frame).toBe(6);
    const b = advanceClock(0, 0.01, 0.25, 40, true);
    expect(b.position).toBeCloseTo(0.15);
    expect(b.frame).toBe(0);
    const c = advanceClock(b.position, 0.1, 0.25, 40, true);
    expect(c.frame).toBe(1);
  });
  it('wraps when looping', () => {
    const s = advanceClock(39.5, 1 / 60, 1, 40, true);
    expect(s.ended).toBe(false);
    expect(s.frame).toBe(0);
    expect(s.position).toBeCloseTo(0.5);
  });
  it('stops on the last frame when not looping', () => {
    const s = advanceClock(39.5, 1 / 60, 1, 40, false);
    expect(s).toEqual({ position: 39, frame: 39, ended: true });
  });
});

describe('readableTextColor', () => {
  it('uses dark text on bright colors and light text on dark ones', () => {
    expect(readableTextColor('#facc15')).toBe('#0b0f16');
    expect(readableTextColor('#f8fafc')).toBe('#0b0f16');
    expect(readableTextColor('#1e1b4b')).toBe('#f8fafc');
    expect(readableTextColor('nope')).toBe('#0b0f16');
  });
});
