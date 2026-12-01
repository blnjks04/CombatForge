/**
 * Pure timeline helpers (no React, no store). Frames are 0-based and inclusive on
 * both ends; frame `f` occupies the pixel cell [f * ppf, (f + 1) * ppf).
 */

export const MIN_PX_PER_FRAME = 4;
export const MAX_PX_PER_FRAME = 48;
export const DEFAULT_PX_PER_FRAME = 14;
export const ZOOM_FACTOR = 1.25;
/** Default length (frames) of a window created by clicking an empty track. */
export const DEFAULT_NEW_WINDOW_LENGTH = 6;

export interface FrameRange {
  startFrame: number;
  endFrame: number;
}

const clampNum = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

/** Last valid frame index for a move length (>= 0). */
export function lastFrameIndex(totalFrames: number): number {
  return Math.max(0, Math.round(totalFrames) - 1);
}

// ---------------------------------------------------------------- frame <-> px

export function frameToPx(frame: number, ppf: number): number {
  return frame * ppf;
}

/** Frame cell that contains pixel `px` (floor). Not clamped. */
export function pxToFrame(px: number, ppf: number): number {
  return Math.floor(px / ppf);
}

/** Pixel -> frame cell, clamped to the move. */
export function pxToFrameClamped(px: number, ppf: number, totalFrames: number): number {
  return clampNum(pxToFrame(px, ppf), 0, lastFrameIndex(totalFrames));
}

/** Pixel delta -> whole-frame delta (rounded, so a drag snaps at half a cell). */
export function pxDeltaToFrames(dpx: number, ppf: number): number {
  const d = Math.round(dpx / ppf);
  return d === 0 ? 0 : d; // avoid -0
}

// ---------------------------------------------------------------- range editing

/** Normalizes and clamps a range into [0, totalFrames-1] with start <= end. */
export function clampRange(r: FrameRange, totalFrames: number): FrameRange {
  const last = lastFrameIndex(totalFrames);
  let s = Math.round(Math.min(r.startFrame, r.endFrame));
  let e = Math.round(Math.max(r.startFrame, r.endFrame));
  s = clampNum(s, 0, last);
  e = clampNum(e, s, last);
  return { startFrame: s, endFrame: e };
}

/** Moves a range by `delta` frames, preserving its length, clamped to the move. */
export function moveRange(orig: FrameRange, delta: number, totalFrames: number): FrameRange {
  const last = lastFrameIndex(totalFrames);
  const len = Math.max(1, Math.min(orig.endFrame - orig.startFrame + 1, last + 1));
  const s = clampNum(Math.round(orig.startFrame + delta), 0, last - len + 1);
  return { startFrame: s, endFrame: s + len - 1 };
}

/** Sets a new start frame (min length 1: start <= end), clamped to the move. */
export function resizeRangeStart(orig: FrameRange, newStart: number, totalFrames: number): FrameRange {
  const last = lastFrameIndex(totalFrames);
  const end = clampNum(Math.round(orig.endFrame), 0, last);
  return { startFrame: clampNum(Math.round(newStart), 0, end), endFrame: end };
}

/** Sets a new end frame (min length 1: end >= start), clamped to the move. */
export function resizeRangeEnd(orig: FrameRange, newEnd: number, totalFrames: number): FrameRange {
  const last = lastFrameIndex(totalFrames);
  const start = clampNum(Math.round(orig.startFrame), 0, last);
  return { startFrame: start, endFrame: clampNum(Math.round(newEnd), start, last) };
}

export type DragMode = 'move' | 'start' | 'end';

/** Applies a drag of `deltaFrames` in `mode` to the range captured at pointer-down. */
export function applyDrag(orig: FrameRange, mode: DragMode, deltaFrames: number, totalFrames: number): FrameRange {
  if (mode === 'move') return moveRange(orig, deltaFrames, totalFrames);
  if (mode === 'start') return resizeRangeStart(orig, orig.startFrame + deltaFrames, totalFrames);
  return resizeRangeEnd(orig, orig.endFrame + deltaFrames, totalFrames);
}

/** Range for a window created at `frame` (starts there, clipped at the move end). */
export function newWindowRange(
  frame: number,
  totalFrames: number,
  length: number = DEFAULT_NEW_WINDOW_LENGTH,
): FrameRange {
  const last = lastFrameIndex(totalFrames);
  const s = clampNum(Math.round(frame), 0, last);
  return { startFrame: s, endFrame: clampNum(s + Math.max(1, Math.round(length)) - 1, s, last) };
}

// ---------------------------------------------------------------- zoom

export function clampZoom(ppf: number): number {
  if (!Number.isFinite(ppf)) return DEFAULT_PX_PER_FRAME;
  return clampNum(ppf, MIN_PX_PER_FRAME, MAX_PX_PER_FRAME);
}

export function zoomIn(ppf: number): number {
  return clampZoom(Math.round(ppf * ZOOM_FACTOR * 100) / 100);
}

export function zoomOut(ppf: number): number {
  return clampZoom(Math.round((ppf / ZOOM_FACTOR) * 100) / 100);
}

/** Zoom level that fits the whole move (plus a small tail) into `availablePx`. */
export function fitZoom(availablePx: number, totalFrames: number, tailFrames = 2): number {
  const frames = Math.max(1, Math.round(totalFrames)) + Math.max(0, tailFrames);
  if (!(availablePx > 0)) return DEFAULT_PX_PER_FRAME;
  return clampZoom(Math.floor((availablePx / frames) * 100) / 100);
}

/**
 * New scrollLeft that keeps the timeline position under `anchorPx` (relative to the
 * left edge of the frame area's visible part) fixed while zooming from `oldPpf` to `newPpf`.
 */
export function anchoredScrollLeft(scrollLeft: number, anchorPx: number, oldPpf: number, newPpf: number): number {
  const frameAtAnchor = (scrollLeft + anchorPx) / oldPpf;
  return Math.max(0, frameAtAnchor * newPpf - anchorPx);
}

// ---------------------------------------------------------------- ruler ticks

export interface TickSpacing {
  /** Frames between minor ticks (0 = none). */
  minor: number;
  /** Frames between labeled major ticks. */
  major: number;
  /** Whether a seconds hint fits under each major label. */
  showSeconds: boolean;
}

const MAJOR_STEPS = [5, 10, 20, 50, 100, 200] as const;

/** Tick layout for a zoom level: minor every frame when zoomed in, labels every 5/10/20... */
export function tickSpacing(ppf: number, minLabelPx = 36): TickSpacing {
  const major = MAJOR_STEPS.find((s) => s * ppf >= minLabelPx) ?? MAJOR_STEPS[MAJOR_STEPS.length - 1];
  const minor = ppf >= 6 ? 1 : 5 * ppf >= 6 ? 5 : 0;
  return { minor: minor >= major ? 0 : minor, major, showSeconds: major * ppf >= 60 };
}

/** Major tick frames in [0, upToFrame]. */
export function majorTicks(upToFrame: number, major: number): number[] {
  const out: number[] = [];
  if (major <= 0) return out;
  for (let f = 0; f <= upToFrame; f += major) out.push(f);
  return out;
}

// ---------------------------------------------------------------- overlap lanes

/**
 * Greedy interval partitioning: assigns each range a sub-lane so overlapping ranges
 * never share a lane. Returns lane per id and the number of lanes (>= 1).
 */
export function layoutLanes<T extends FrameRange & { id: string }>(
  items: readonly T[],
): { lanes: Record<string, number>; laneCount: number } {
  const sorted = [...items].sort((a, b) => a.startFrame - b.startFrame || a.endFrame - b.endFrame);
  const laneEnds: number[] = [];
  const lanes: Record<string, number> = {};
  for (const it of sorted) {
    let lane = laneEnds.findIndex((end) => end < it.startFrame);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(it.endFrame);
    } else {
      laneEnds[lane] = it.endFrame;
    }
    lanes[it.id] = lane;
  }
  return { lanes, laneCount: Math.max(1, laneEnds.length) };
}

// ---------------------------------------------------------------- playback clock

export interface ClockState {
  /** Fractional playhead position in frames. */
  position: number;
}

export interface ClockStep {
  position: number;
  frame: number;
  /** True when a non-looping move reached its end (caller should pause). */
  ended: boolean;
}

/**
 * Advances a fractional playhead by `speed * dtSec * fps` frames.
 * Loops (wraps to 0) or stops on the last frame.
 */
export function advanceClock(
  position: number,
  dtSec: number,
  speed: number,
  totalFrames: number,
  looping: boolean,
  fps = 60,
): ClockStep {
  const total = Math.max(1, Math.round(totalFrames));
  const last = total - 1;
  let pos = position + Math.max(0, speed) * Math.max(0, dtSec) * fps;
  if (pos >= total) {
    if (looping) {
      pos = pos % total;
    } else {
      return { position: last, frame: last, ended: true };
    }
  }
  if (pos < 0) pos = 0;
  return { position: pos, frame: Math.min(last, Math.floor(pos)), ended: false };
}

// ---------------------------------------------------------------- color

/** Dark or light text for a hex background (WCAG relative luminance). */
export function readableTextColor(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return '#0b0f16';
  const n = parseInt(m[1], 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  const lum = 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  // 0.179 is where black and white text have equal contrast
  return lum > 0.179 ? '#0b0f16' : '#f8fafc';
}

// ---------------------------------------------------------------- non-overlapping ranges (anim speed)

/**
 * Keeps a dragged range from overlapping its neighbours. `orig` = the range at pointer-down,
 * `others` = the other ranges of the same list. The free gap around `orig` bounds the result
 * (move: shifted inside the gap, length kept; start / end: clamped to the gap).
 */
export function constrainToGap(next: FrameRange, orig: FrameRange, others: readonly FrameRange[], mode: DragMode, totalFrames: number): FrameRange {
  const last = lastFrameIndex(totalFrames);
  let lo = 0;
  let hi = last;
  for (const o of others) {
    const s = Math.min(o.startFrame, o.endFrame);
    const e = Math.max(o.startFrame, o.endFrame);
    if (e < orig.startFrame) lo = Math.max(lo, e + 1);
    else if (s > orig.endFrame) hi = Math.min(hi, s - 1);
  }
  if (hi < lo) return { startFrame: orig.startFrame, endFrame: orig.endFrame };
  if (mode === 'move') {
    const len = next.endFrame - next.startFrame + 1;
    if (len > hi - lo + 1) return { startFrame: orig.startFrame, endFrame: orig.endFrame };
    const s = clampNum(next.startFrame, lo, hi - len + 1);
    return { startFrame: s, endFrame: s + len - 1 };
  }
  if (mode === 'start') return { startFrame: clampNum(next.startFrame, lo, next.endFrame), endFrame: next.endFrame };
  return { startFrame: next.startFrame, endFrame: clampNum(next.endFrame, next.startFrame, hi) };
}

/**
 * Range for a new item clicked at `frame` that must not overlap `others`: starts at `frame`, ends
 * before the next item (max `length` frames). null when `frame` is already covered.
 */
export function freeRangeAt(frame: number, others: readonly FrameRange[], totalFrames: number, length: number): FrameRange | null {
  const last = lastFrameIndex(totalFrames);
  const f = clampNum(Math.round(frame), 0, last);
  let end = Math.min(last, f + Math.max(1, Math.round(length)) - 1);
  for (const o of others) {
    const s = Math.min(o.startFrame, o.endFrame);
    const e = Math.max(o.startFrame, o.endFrame);
    if (f >= s && f <= e) return null;
    if (s > f) end = Math.min(end, s - 1);
  }
  return { startFrame: f, endFrame: end };
}
