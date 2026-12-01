/**
 * Swing analysis of a weapon-tip path: a PROPOSAL of where the wind-up ends, which frames actually cut, where recovery
 * begins, plus the evidence (peak speed, thresholds). Pure math on per-frame arrays; the tip path and speeds come from
 * `tipPath.ts` (the same function as the timeline's tip-speed graph).
 *
 * Conventions: frames are move frames (60 Hz). `speeds[f]` is the backward difference |tip(f) − tip(f−1)| × 60 (m/s,
 * frame 0 = 0), i.e. the speed with which the tip ARRIVES at frame f. Positions are frame-0 root space (meters,
 * +Z = forward at frame 0, −X = right, +Y = up); `root[f]` is the character root at f (offset, yaw) from the move's
 * root motion, so "forward" and "reach" follow the character when it travels or turns.
 *
 * Algorithm (one proposal per swing):
 * 1. Peaks: local maxima of the speed at or above `peakFloor = max(minPeakSpeed, peakFraction × global max)`.
 *    Neighbouring peaks are ONE swing unless the speed between them drops below `valleyFraction` × the smaller peak.
 * 2. Cutting frames: the contiguous run around the swing's peak where speed ≥ `cutFraction` × that peak.
 * 3. Wind-up end: walking back from the cutting start while the speed keeps falling — the valley ("hold" at the top
 *    of the wind-up) right before the strike. Startup = from frame 0 (or the slowest frame between the previous cut
 *    and this one) to the frame before the cutting start; recovery = from the frame after the cutting end to the
 *    frame before the next swing's startup (or the last frame).
 * 4. Evidence per swing: peak speed / frame, threshold used, arc swept by the tip around the chest point (root + 1.35 m
 *    up) over the cutting frames, tip path length, reach (max forward distance of the tip from the root, in the root's
 *    current heading) during the cutting frames, and the dominant direction of the tip's travel → a `motionType`.
 */
import type { MotionType, Vec3 } from '../../types/combat';

export interface SwingOptions {
  /** Cutting frames: speed ≥ cutFraction × the swing's peak. Default 0.6. */
  cutFraction?: number;
  /** A peak must reach this share of the clip's top speed to count as a swing (a wind-up is usually slower). Default 0.5. */
  peakFraction?: number;
  /** …and at least this speed (m/s). Default 2. */
  minPeakSpeed?: number;
  /** Two peaks are separate swings when the speed between them drops below this share of the smaller one. Default 0.5. */
  valleyFraction?: number;
  /** Height of the arc pivot above the root (meters, fit-normalized 1.8 m character). Default 1.35. */
  pivotHeight?: number;
}

export interface RootAt {
  /** three.js offset of the character root (meters). */
  offset: Vec3;
  /** Studio yaw (degrees, + = right). */
  yawDeg: number;
}

export interface SwingProposal {
  index: number;
  peakFrame: number;
  peakSpeed: number;
  /** cutFraction × peakSpeed. */
  thresholdSpeed: number;
  /** Speed valley right before the cut (top of the wind-up). */
  windupEndFrame: number;
  /** Proposed startup window (null when the cut starts on frame 0). */
  startup: { startFrame: number; endFrame: number } | null;
  /** Proposed active window = the frames that cut. */
  active: { startFrame: number; endFrame: number };
  /** First recovery frame (null when the cut lasts to the end). */
  recoveryStartFrame: number | null;
  /** Proposed recovery window, up to the frame before the next swing's startup (or the last frame). */
  recovery: { startFrame: number; endFrame: number } | null;
  /** Angle swept around the chest pivot during the cutting frames (degrees). */
  arcDeg: number;
  /** Tip path length during the cutting frames (meters). */
  pathMeters: number;
  /** Max forward distance of the tip from the root (root's current heading) during the cutting frames (meters). */
  reachMeters: number;
  /** Share of the tip's travel during the cut along each character axis (0..1, sums to 1). */
  direction: { lateral: number; vertical: number; forward: number };
  motionType: MotionType;
}

export interface SwingAnalysis {
  frames: number;
  maxSpeed: number;
  maxSpeedFrame: number;
  /** Peak floor used to accept swings (m/s). */
  peakFloor: number;
  /** Max forward distance of the tip from the root over the whole move (meters). */
  maxReachMeters: number;
  swings: SwingProposal[];
  /** Empty when swings were found; otherwise why none was. */
  note: string;
}

const RAD = 180 / Math.PI;

function forwardOf(yawDeg: number): [number, number] {
  const y = yawDeg / RAD;
  return [-Math.sin(y), Math.cos(y)];
}
function rightOf(yawDeg: number): [number, number] {
  const y = yawDeg / RAD;
  return [-Math.cos(y), -Math.sin(y)];
}

/** Forward distance of `tip` from the root at `r` (meters, along the root's heading). */
export function forwardReach(tip: Vec3, r: RootAt): number {
  const [fx, fz] = forwardOf(r.yawDeg);
  return (tip[0] - r.offset[0]) * fx + (tip[2] - r.offset[2]) * fz;
}

function angleBetween(a: Vec3, b: Vec3): number {
  const la = Math.hypot(a[0], a[1], a[2]);
  const lb = Math.hypot(b[0], b[1], b[2]);
  if (la < 1e-9 || lb < 1e-9) return 0;
  const c = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (la * lb);
  return Math.acos(Math.min(1, Math.max(-1, c))) * RAD;
}

function suggestMotionType(dir: SwingProposal['direction'], arcDeg: number): MotionType {
  if (arcDeg >= 240) return 'spin';
  if (dir.forward >= 0.5) return 'thrust';
  if (dir.vertical >= dir.lateral) return 'vertical_slam';
  return 'horizontal_slash';
}

/** Swing proposals from per-frame tip positions, speeds and root states (all of length = frames). */
export function analyzeSwing(tips: readonly Vec3[], speeds: readonly number[], root: readonly RootAt[], opts: SwingOptions = {}): SwingAnalysis {
  const n = Math.min(tips.length, speeds.length, root.length);
  const cutFraction = opts.cutFraction ?? 0.6;
  const peakFraction = opts.peakFraction ?? 0.5;
  const minPeak = opts.minPeakSpeed ?? 2;
  const valley = opts.valleyFraction ?? 0.5;
  const pivotH = opts.pivotHeight ?? 1.35;

  let maxSpeed = 0;
  let maxSpeedFrame = 0;
  let maxReach = -Infinity;
  for (let f = 0; f < n; f++) {
    if (speeds[f] > maxSpeed) {
      maxSpeed = speeds[f];
      maxSpeedFrame = f;
    }
    maxReach = Math.max(maxReach, forwardReach(tips[f], root[f]));
  }
  const peakFloor = Math.max(minPeak, peakFraction * maxSpeed);
  const base = { frames: n, maxSpeed, maxSpeedFrame, peakFloor, maxReachMeters: n ? maxReach : 0 };
  if (n < 3 || maxSpeed < minPeak) {
    return { ...base, swings: [], note: n < 3 ? 'too few frames' : `tip never reaches ${minPeak} m/s (max ${maxSpeed.toFixed(2)} m/s): no swing` };
  }

  // 1. peaks, merged into swings
  const peaks: number[] = [];
  for (let f = 1; f < n; f++) {
    const prev = speeds[f - 1];
    const next = f + 1 < n ? speeds[f + 1] : -Infinity;
    if (speeds[f] >= peakFloor && speeds[f] >= prev && speeds[f] > next) peaks.push(f);
  }
  const swingsPeaks: number[] = [];
  for (const p of peaks) {
    const last = swingsPeaks[swingsPeaks.length - 1];
    if (last === undefined) {
      swingsPeaks.push(p);
      continue;
    }
    let low = Infinity;
    for (let f = last; f <= p; f++) low = Math.min(low, speeds[f]);
    if (low >= valley * Math.min(speeds[last], speeds[p])) {
      if (speeds[p] > speeds[last]) swingsPeaks[swingsPeaks.length - 1] = p; // same swing: keep the higher peak
    } else swingsPeaks.push(p);
  }

  // 2. cutting runs
  const runs = swingsPeaks.map((p) => {
    const thr = cutFraction * speeds[p];
    let a = p;
    while (a - 1 >= 1 && speeds[a - 1] >= thr) a--;
    let b = p;
    while (b + 1 < n && speeds[b + 1] >= thr) b++;
    return { p, thr, a, b };
  });

  // 3. + 4. proposals
  const swings: SwingProposal[] = [];
  // Boundary between swing i−1 and i: the slowest frame between the two cuts (recovery i−1 ends before it).
  const boundary = runs.map((r, i) => {
    if (i === 0) return 0;
    let v = runs[i - 1].b + 1;
    for (let f = v; f < r.a; f++) if (speeds[f] < speeds[v]) v = f;
    return Math.min(v, r.a);
  });
  runs.forEach((r, i) => {
    const from = boundary[i];
    // Wind-up end: walking back from the cut while the speed keeps falling ends in the valley just before the strike.
    let windupEnd = r.a;
    while (windupEnd - 1 >= Math.max(from, 1) && speeds[windupEnd - 1] <= speeds[windupEnd]) windupEnd--;
    const nextStart = i + 1 < runs.length ? boundary[i + 1] - 1 : n - 1;

    let arc = 0;
    let path = 0;
    let reach = -Infinity;
    let dl = 0;
    let dv = 0;
    let df = 0;
    const pivot = (f: number): Vec3 => [root[f].offset[0], root[f].offset[1] + pivotH, root[f].offset[2]];
    for (let f = r.a; f <= r.b; f++) {
      reach = Math.max(reach, forwardReach(tips[f], root[f]));
      if (f === 0) continue;
      const pv = pivot(f);
      const a: Vec3 = [tips[f - 1][0] - pv[0], tips[f - 1][1] - pv[1], tips[f - 1][2] - pv[2]];
      const b: Vec3 = [tips[f][0] - pv[0], tips[f][1] - pv[1], tips[f][2] - pv[2]];
      arc += angleBetween(a, b);
      const d: Vec3 = [tips[f][0] - tips[f - 1][0], tips[f][1] - tips[f - 1][1], tips[f][2] - tips[f - 1][2]];
      path += Math.hypot(d[0], d[1], d[2]);
      const [fx, fz] = forwardOf(root[f].yawDeg);
      const [rx, rz] = rightOf(root[f].yawDeg);
      df += Math.abs(d[0] * fx + d[2] * fz);
      dl += Math.abs(d[0] * rx + d[2] * rz);
      dv += Math.abs(d[1]);
    }
    const sum = dl + dv + df || 1;
    const direction = { lateral: dl / sum, vertical: dv / sum, forward: df / sum };
    swings.push({
      index: i,
      peakFrame: r.p,
      peakSpeed: speeds[r.p],
      thresholdSpeed: r.thr,
      windupEndFrame: windupEnd,
      startup: r.a > from ? { startFrame: from, endFrame: r.a - 1 } : null,
      active: { startFrame: r.a, endFrame: r.b },
      recoveryStartFrame: r.b + 1 < n ? r.b + 1 : null,
      recovery: r.b + 1 <= nextStart ? { startFrame: r.b + 1, endFrame: nextStart } : null,
      arcDeg: arc,
      pathMeters: path,
      reachMeters: reach,
      direction,
      motionType: suggestMotionType(direction, arc),
    });
  });
  return { ...base, swings, note: '' };
}
