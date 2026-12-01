/**
 * Phase 4 animation time warping (pure). Gameplay frames stay authoritative (60 Hz); `animSpeed`
 * segments only change WHICH SOURCE CLIP TIME is shown at a move frame:
 *
 *   sourceTime(f) = startTimeSec + (1/60) · ∫_0^f rate(τ) dτ,   rate(τ) = rate of the segment
 *   containing frame floor(τ) (inclusive [startFrame, endFrame] covers τ ∈ [start, end+1)), else 1.
 *
 * So the frame at the start of a segment still shows the un-warped time; the segment's frames each
 * advance `rate/60` s. Overlapping segments are invalid (see validateAnimSpeed); if present, the one
 * with the earlier start (then earlier in the list) wins on the shared frames. Rates are clamped to
 * FEEL_LIMITS.animRate (0.1..4), non-finite → 1. No segments and no clipBinding → exactly frame / 60.
 */
import type { AnimSpeedSegment, MoveData } from '../types/combat';
import { clamp } from './combatMath';
import { DEFAULT_FPS } from './constants';
import { FEEL_LIMITS } from './feelDefaults';

type WarpMove = Pick<MoveData, 'animSpeed' | 'clipBinding'>;

interface Interval {
  a: number;
  /** Exclusive end. */
  b: number;
  rate: number;
}

const rateOf = (r: unknown) =>
  typeof r === 'number' && Number.isFinite(r) ? clamp(r, FEEL_LIMITS.animRate.min, FEEL_LIMITS.animRate.max) : 1;

/** Non-overlapping, sorted [a, b) intervals with their rate (earlier start wins on overlaps). */
function intervals(segs: readonly AnimSpeedSegment[] | undefined): Interval[] {
  if (!segs || segs.length === 0) return [];
  const list = segs
    .map((s, i) => ({ a: Math.min(s.startFrame, s.endFrame), b: Math.max(s.startFrame, s.endFrame) + 1, rate: rateOf(s.rate), i }))
    .filter((s) => Number.isFinite(s.a) && Number.isFinite(s.b))
    .sort((x, y) => x.a - y.a || x.i - y.i);
  const out: Interval[] = [];
  let cursor = -Infinity;
  for (const s of list) {
    const a = Math.max(s.a, cursor);
    if (a < s.b) out.push({ a, b: s.b, rate: s.rate });
    cursor = Math.max(cursor, s.b);
  }
  return out;
}

/** Σ over intervals of |[a,b) ∩ [0,f)| · (rate − 1). */
function extra(iv: readonly Interval[], f: number): number {
  let sum = 0;
  for (const s of iv) {
    const lo = Math.max(0, s.a);
    const hi = Math.min(f, s.b);
    if (hi > lo) sum += (hi - lo) * (s.rate - 1);
  }
  return sum;
}

const startTime = (m: WarpMove) => {
  const t = m.clipBinding?.startTimeSec;
  return typeof t === 'number' && Number.isFinite(t) ? t : 0;
};

/** Play rate of the animation at a move frame (1 outside every segment). */
export function animRateAtFrame(move: WarpMove, frame: number): number {
  const f = Math.floor(frame);
  for (const s of intervals(move.animSpeed)) if (f >= s.a && f < s.b) return s.rate;
  return 1;
}

/** Source clip time (seconds) shown at move frame `frame` (fractional allowed), incl. clipBinding.startTimeSec. */
export function sourceTimeAtFrame(move: WarpMove, frame: number): number {
  const f = Number.isFinite(frame) ? frame : 0;
  const iv = intervals(move.animSpeed);
  const warped = iv.length ? f + extra(iv, f) : f;
  return warped / DEFAULT_FPS + startTime(move);
}

/** Inverse of sourceTimeAtFrame (the timeline is strictly increasing). Before startTimeSec it extrapolates at rate 1. */
export function frameAtSourceTime(move: WarpMove, sourceTimeSec: number): number {
  const x = ((Number.isFinite(sourceTimeSec) ? sourceTimeSec : 0) - startTime(move)) * DEFAULT_FPS;
  if (x <= 0) return x;
  let c = 0;
  let w = 0;
  for (const s of intervals(move.animSpeed)) {
    if (s.b <= 0) continue;
    const a = Math.max(0, s.a);
    if (x <= w + (a - c)) return c + (x - w);
    w += a - c;
    c = a;
    const span = (s.b - a) * s.rate;
    if (x <= w + span) return a + (x - w) / s.rate;
    w += span;
    c = s.b;
  }
  return c + (x - w);
}

/** Source seconds consumed by the whole move: sourceTime(totalFrames) − sourceTime(0). */
export function sourceDurationConsumed(move: WarpMove & Pick<MoveData, 'totalFrames'>): number {
  const T = Math.max(1, Math.round(move.totalFrames));
  return sourceTimeAtFrame(move, T) - sourceTimeAtFrame(move, 0);
}

export interface RateFit {
  /** Rate clamped to FEEL_LIMITS.animRate. */
  rate: number;
  /** Exact rate before clamping (may be <= 0 or > 4 when the request is impossible). */
  exactRate: number;
  clamped: boolean;
  /** Source time actually shown at targetFrame with `rate`. */
  achievedSourceTime: number;
}

/**
 * Rate for the segment `segment` (its frames take precedence over overlapping others; an existing
 * segment with the same `id` is replaced) such that `sourceTimeSec` is shown at `targetFrame`.
 * null when the segment has no frame before targetFrame (it cannot influence that frame).
 */
export function fitRateToPlaceSourceTime(
  move: WarpMove,
  segment: Pick<AnimSpeedSegment, 'startFrame' | 'endFrame'> & { id?: string },
  sourceTimeSec: number,
  targetFrame: number,
): RateFit | null {
  const s = Math.min(segment.startFrame, segment.endFrame);
  const e = Math.max(segment.startFrame, segment.endFrame) + 1;
  const f = Number.isFinite(targetFrame) ? targetFrame : 0;
  const n = Math.max(0, Math.min(f, e) - Math.max(0, s));
  if (!(n > 0) || !Number.isFinite(sourceTimeSec)) return null;
  // Others' intervals with the candidate range cut out.
  const others: Interval[] = [];
  for (const iv of intervals((move.animSpeed ?? []).filter((x) => segment.id === undefined || x.id !== segment.id))) {
    if (iv.a < s) others.push({ a: iv.a, b: Math.min(iv.b, s), rate: iv.rate });
    if (iv.b > e) others.push({ a: Math.max(iv.a, e), b: iv.b, rate: iv.rate });
  }
  const base = f + extra(others, f) - n;
  const exactRate = ((sourceTimeSec - startTime(move)) * DEFAULT_FPS - base) / n;
  const rate = clamp(exactRate, FEEL_LIMITS.animRate.min, FEEL_LIMITS.animRate.max);
  const achieved = (base + n * rate) / DEFAULT_FPS + startTime(move);
  return { rate, exactRate, clamped: rate !== exactRate, achievedSourceTime: achieved };
}

export interface AnimSpeedIssue {
  code: 'overlap' | 'out_of_range' | 'inverted' | 'rate_out_of_range';
  segmentIds: string[];
  message: string;
}

/** Problems in move.animSpeed: overlapping pairs, ranges outside the move, inverted ranges, rates outside 0.1..4. */
export function validateAnimSpeed(move: Pick<MoveData, 'animSpeed' | 'totalFrames'>): AnimSpeedIssue[] {
  const segs = move.animSpeed ?? [];
  const last = Math.max(0, Math.round(move.totalFrames) - 1);
  const out: AnimSpeedIssue[] = [];
  for (const s of segs) {
    if (s.startFrame > s.endFrame) out.push({ code: 'inverted', segmentIds: [s.id], message: `구간 시작(${s.startFrame})이 끝(${s.endFrame})보다 뒤` });
    if (Math.min(s.startFrame, s.endFrame) < 0 || Math.max(s.startFrame, s.endFrame) > last)
      out.push({ code: 'out_of_range', segmentIds: [s.id], message: `구간이 기술 범위(0–${last}) 밖` });
    if (!(Number.isFinite(s.rate) && s.rate >= FEEL_LIMITS.animRate.min && s.rate <= FEEL_LIMITS.animRate.max))
      out.push({ code: 'rate_out_of_range', segmentIds: [s.id], message: `재생 속도 ${s.rate}가 0.1–4 범위 밖` });
  }
  for (let i = 0; i < segs.length; i++)
    for (let j = i + 1; j < segs.length; j++) {
      const a = segs[i];
      const b = segs[j];
      if (Math.min(a.startFrame, a.endFrame) <= Math.max(b.startFrame, b.endFrame) && Math.min(b.startFrame, b.endFrame) <= Math.max(a.startFrame, a.endFrame))
        out.push({ code: 'overlap', segmentIds: [a.id, b.id], message: '애니메이션 속도 구간이 겹침' });
    }
  return out;
}
