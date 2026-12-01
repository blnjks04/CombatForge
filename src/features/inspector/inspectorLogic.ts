import type { DamageContext } from '../../lib/combatMath';
import {
  clamp,
  computeMoveOutput,
  coveredFrameCount,
  firstWindowStart,
  framesToSeconds,
} from '../../lib/combatMath';
import type { FeelOptions, FrameWindowType, HitboxShape, MoveData, Vec3 } from '../../types/combat';
import { computeFrameAdvantage, computeHitConfirm, type HitConfirmReport } from '../../lib/frameAdvantage';
import { buildFeelTimeline, predictContacts, realTimeOf, type ContactEvent } from '../../lib/feelTimeline';
import { resolveHitstop, resolveInputBuffer } from '../../lib/hitFeel';
import { analyzeTickRate, type TickRateReport } from '../../lib/tickRate';

/** Moved to lib/frames.ts (shared with the viewport); re-exported for compatibility. */
export { MIN_TOTAL_FRAMES, MAX_TOTAL_FRAMES, applyTotalFrames } from '../../lib/frames';

/** Sanitised [start, end] for a window/hitbox edit of one end (keeps start <= end, inside the move). */
export function editRangeEdge(
  range: { startFrame: number; endFrame: number },
  edge: 'start' | 'end',
  value: number,
  totalFrames: number,
): { startFrame: number; endFrame: number } {
  const last = Math.max(0, Math.round(totalFrames) - 1);
  const v = clamp(Math.round(value), 0, last);
  if (edge === 'start') return { startFrame: v, endFrame: Math.max(v, clamp(range.endFrame, 0, last)) };
  return { startFrame: Math.min(v, clamp(range.startFrame, 0, last)), endFrame: v };
}

const DEFAULT_WINDOW_LENGTH: Record<FrameWindowType, number> = {
  startup: 10,
  active: 6,
  recovery: 16,
  dodge_cancel: 0,
  attack_cancel: 0,
  hyper_armor: 12,
  iframe: 8,
  move_cancel: 0,
  jump_cancel: 0,
};

/**
 * Sensible range for a new window of `type`, starting at the playhead.
 * Cancel windows run until the end of the move.
 */
export function defaultWindowRange(
  type: FrameWindowType,
  totalFrames: number,
  currentFrame: number,
): { startFrame: number; endFrame: number } {
  const last = Math.max(0, Math.round(totalFrames) - 1);
  const start = clamp(Math.round(currentFrame), 0, last);
  const len = DEFAULT_WINDOW_LENGTH[type];
  const end = len <= 0 ? last : clamp(start + len - 1, start, last);
  return { startFrame: start, endFrame: end };
}

/** PascalCase identifier segment for GameplayTags ("Light Attack 1" -> "LightAttack1"). */
export function tagSegment(name: string): string {
  const parts = name
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const seg = parts.map((p) => p[0].toUpperCase() + p.slice(1)).join('');
  return seg || 'Unnamed';
}

/** Default GameplayTag shown as placeholder when the move has none: Combat.Move.<Weapon>.<Move>. */
export function deriveGameplayTag(weaponName: string, moveName: string): string {
  return `Combat.Move.${tagSegment(weaponName)}.${tagSegment(moveName)}`;
}

export interface MoveSummary {
  totalFrames: number;
  totalSeconds: number;
  staminaPerSecond: number;
  activeFrames: number;
  activeMs: number;
  /** First active frame (= startup length) or null without an active window. */
  startupFrames: number | null;
  attackCancelFrame: number | null;
  dodgeCancelFrame: number | null;
  hits: number;
  damage: number;
  poise: number;
  damagePerStamina: number | null;
  hyperArmorFrames: number;
  iframeFrames: number;
}

export function computeMoveSummary(move: MoveData, ctx: DamageContext): MoveSummary {
  const totalFrames = Math.max(1, Math.round(move.totalFrames));
  const totalSeconds = framesToSeconds(totalFrames, move.fps);
  const activeFrames = coveredFrameCount(move, 'active');
  const out = computeMoveOutput(move, ctx);
  return {
    totalFrames,
    totalSeconds,
    staminaPerSecond: totalSeconds > 0 ? move.staminaCost / totalSeconds : 0,
    activeFrames,
    activeMs: framesToSeconds(activeFrames, move.fps) * 1000,
    startupFrames: firstWindowStart(move, 'active'),
    attackCancelFrame: firstWindowStart(move, 'attack_cancel'),
    dodgeCancelFrame: firstWindowStart(move, 'dodge_cancel'),
    hits: out.hits,
    damage: out.damage,
    poise: out.poise,
    damagePerStamina: move.staminaCost > 0 ? out.damage / move.staminaCost : null,
    hyperArmorFrames: coveredFrameCount(move, 'hyper_armor'),
    iframeFrames: coveredFrameCount(move, 'iframe'),
  };
}

/** "ATK f28 · DODGE f30" style label of the earliest cancel points. */
export function formatCancelPoints(s: Pick<MoveSummary, 'attackCancelFrame' | 'dodgeCancelFrame'>): string {
  const atk = s.attackCancelFrame === null ? 'ATK —' : `ATK f${s.attackCancelFrame}`;
  const dodge = s.dodgeCancelFrame === null ? 'DODGE —' : `DODGE f${s.dodgeCancelFrame}`;
  return `${atk} · ${dodge}`;
}

/** Number formatting for dense stat readouts. */
export function fmt(n: number, digits = 1): string {
  if (!Number.isFinite(n)) return '—';
  const r = Number(n.toFixed(digits));
  return Number.isInteger(r) ? String(r) : r.toFixed(digits);
}

/** Local full extents [width, height, depth] of a hitbox volume (meters). */
export function hitboxExtents(shape: HitboxShape, scale: Vec3): Vec3 {
  if (shape === 'sphere') return [scale[0] * 2, scale[0] * 2, scale[0] * 2];
  if (shape === 'capsule') return [scale[0] * 2, scale[1] + scale[0] * 2, scale[0] * 2];
  return [scale[0], scale[1], scale[2]];
}

/** Converts `scale` when the shape changes so the new volume roughly keeps the old envelope. */
export function convertHitboxScale(from: HitboxShape, to: HitboxShape, scale: Vec3): Vec3 {
  if (from === to) return [...scale] as Vec3;
  const [w, h, d] = hitboxExtents(from, scale);
  const r3 = (v: number) => Math.round(Math.max(0.01, v) * 1000) / 1000;
  if (to === 'sphere') {
    const r = r3((w + h + d) / 6);
    return [r, r, r];
  }
  if (to === 'capsule') {
    const r = r3(Math.max(w, d) / 2);
    return [r, Math.round(Math.max(0, h - 2 * r) * 1000) / 1000, r];
  }
  return [r3(w), r3(h), r3(d)];
}

// ----------------------------------------------------------------------------- v3: anim speed segments

/**
 * Limits for editing segment `id` so it never overlaps its neighbours (segments sorted by start):
 * [previous end + 1, next start − 1] inside the move. null when the data already overlaps
 * (no extra limits then; the validator / issue list reports it).
 */
export function segmentBounds(
  segments: readonly { id: string; startFrame: number; endFrame: number }[],
  id: string,
  totalFrames: number,
): { min: number; max: number } | null {
  const last = Math.max(0, Math.round(totalFrames) - 1);
  const sorted = [...segments].sort((a, b) => a.startFrame - b.startFrame || a.endFrame - b.endFrame);
  const i = sorted.findIndex((s) => s.id === id);
  if (i < 0) return null;
  const min = i > 0 ? sorted[i - 1].endFrame + 1 : 0;
  const max = i < sorted.length - 1 ? sorted[i + 1].startFrame - 1 : last;
  const self = sorted[i];
  if (min > max || self.startFrame < min || self.endFrame > max) return null;
  return { min, max: Math.min(max, last) };
}

/**
 * First free (non-overlapping) slot of up to `length` frames starting at or after `from`
 * (wrapping to frame 0 when the rest of the move is full). null when every frame is covered.
 */
export function findFreeSegmentSlot(
  segments: readonly { startFrame: number; endFrame: number }[],
  from: number,
  length: number,
  totalFrames: number,
): { startFrame: number; endFrame: number } | null {
  const last = Math.max(0, Math.round(totalFrames) - 1);
  const covered = (f: number) => segments.some((s) => f >= s.startFrame && f <= s.endFrame);
  const start0 = clamp(Math.round(from), 0, last);
  const order = [...Array.from({ length: last - start0 + 1 }, (_, k) => start0 + k), ...Array.from({ length: start0 }, (_, k) => k)];
  const s = order.find((f) => !covered(f));
  if (s === undefined) return null;
  let e = s;
  while (e + 1 <= last && e - s + 1 < Math.max(1, length) && !covered(e + 1)) e++;
  return { startFrame: s, endFrame: e };
}

// ----------------------------------------------------------------------------- v3: feel summary

export interface FeelSummary {
  reactionAuthored: boolean;
  onHit: number | null;
  onBlock: number | null;
  /** Advantage when the attacker cancels as early as possible after the hit (null = no cancel / unknown). */
  onHitCancel: number | null;
  contactFrame: number | null;
  hitConfirm: HitConfirmReport;
  /** Real presentation length in 60 Hz ticks incl. attacker hitstop / slow-mo (move end). */
  realTicks: number;
  hitstopTicks: number;
  attackerHitstop: number;
  victimHitstop: number;
  hitstopAuthored: boolean;
  tickRisk: TickRateReport;
  inputBuffer: number;
  inputBufferAuthored: boolean;
  /** First contact frame (= startup) of the move from the contact basis, null = cannot hit. */
  startupFrames: number | null;
  /** Which contacts the numbers above use. */
  basis: ContactBasis;
}

// ----------------------------------------------------------------------------- v3: contact basis

/**
 * Where the contact frames behind the feel badges come from.
 * - `geometry`: the Studio viewport's real hit test (`getStudioContacts` with a registered provider)
 *   found at least one contact; badges, timeline and playback use the same frames.
 * - `predicted`: no provider (tests, other tabs) or the 3D test found no contact (dummy out of range,
 *   no hitbox); the geometry-free prediction (first frame of each hitbox) is used for advantage /
 *   hit confirm. The real-time badge still follows the Studio contacts (a 3D whiff has no hitstop),
 *   exactly like the timeline readout.
 */
export type ContactSource = 'geometry' | 'predicted';

export interface ContactBasis {
  source: ContactSource;
  /** Contacts the Studio timeline / playback uses (= the real-time badge input). */
  timelineContacts: readonly ContactEvent[];
  /** Contact frame for advantage / hit confirm (undefined = the libs' default, the last predicted contact). */
  adviceFrame: number | undefined;
  /** Sorted unique contact frames of the source in use (empty = none). */
  frames: number[];
  /** Sorted unique frames of the geometry-free prediction (what the Balance Sim and the validator use). */
  predictedFrames: number[];
  /** Sorted unique frames of the 3D hit test, null without a provider. */
  geometryFrames: number[] | null;
  /** A provider answered with no contact although the prediction has one (3D whiff). */
  geometryWhiff: boolean;
  /** Geometry and prediction disagree (different frames, or a 3D whiff). */
  differs: boolean;
  /** Every geometric contact is blocked (Lab dummy guards). */
  blocked: boolean;
}

const uniqueFrames = (cs: readonly ContactEvent[]) => [...new Set(cs.map((c) => c.frame))].sort((a, b) => a - b);

/**
 * Resolves which contacts the inspector badges use. `studio` = `getStudioContacts(move)` when a
 * provider is registered (`hasContactProvider()`), else null/undefined (→ exactly today's prediction).
 */
export function resolveContactBasis(move: MoveData, studio?: readonly ContactEvent[] | null): ContactBasis {
  const predicted = predictContacts(move);
  const predictedFrames = uniqueFrames(predicted);
  if (!studio) {
    return {
      source: 'predicted',
      timelineContacts: predicted,
      adviceFrame: undefined,
      frames: predictedFrames,
      predictedFrames,
      geometryFrames: null,
      geometryWhiff: false,
      differs: false,
      blocked: false,
    };
  }
  const geometryFrames = uniqueFrames(studio);
  if (!geometryFrames.length) {
    const whiff = predictedFrames.length > 0;
    return {
      source: 'predicted',
      timelineContacts: studio,
      adviceFrame: undefined,
      frames: predictedFrames,
      predictedFrames,
      geometryFrames,
      geometryWhiff: whiff,
      differs: whiff,
      blocked: false,
    };
  }
  return {
    source: 'geometry',
    timelineContacts: studio,
    adviceFrame: geometryFrames[geometryFrames.length - 1],
    frames: geometryFrames,
    predictedFrames,
    geometryFrames,
    geometryWhiff: false,
    differs: geometryFrames.join(',') !== predictedFrames.join(','),
    blocked: studio.every((c) => !!c.blocked),
  };
}

/** "F23" / "F10, F20" / "F10 … F31 (4)" / "—". */
export function formatContactFrames(frames: readonly number[]): string {
  if (!frames.length) return '—';
  if (frames.length <= 3) return frames.map((f) => `F${f}`).join(', ');
  return `F${frames[0]} … F${frames[frames.length - 1]} (${frames.length})`;
}

/** Short label + Korean tooltip describing the contact source of the badges. */
export function describeContactBasis(b: ContactBasis): { label: string; title: string } {
  const fr = formatContactFrames(b.frames);
  const pred = formatContactFrames(b.predictedFrames);
  const simNote = ` Balance Sim과 Validator는 뷰포트 없이 모든 무브를 분석하므로 항상 예측 접촉(${pred})을 씁니다.`;
  if (b.source === 'geometry') {
    const label = `contact ${fr} · 3D hit test${b.blocked ? ' (guard)' : ''}`;
    let title = `유불리·히트 확인·실제 시간은 Studio 뷰포트의 실제 3D 판정 접촉(${fr})으로 계산합니다. 타임라인·재생과 같은 값입니다.`;
    if (b.blocked) title += ' 랩 더미가 가드 중이라 접촉은 가드로 처리됩니다.';
    if (b.differs) title += ` 히트박스 첫 프레임 예측(${pred})과 다릅니다 (본에 붙은 칼날·루트 모션·더미 위치 등 실제 3D 판정 때문).${simNote}`;
    return { label, title };
  }
  if (b.geometryWhiff) {
    return {
      label: `contact ${fr} · predicted (3D: miss)`,
      title: `Studio 뷰포트의 3D 판정에서는 더미에 닿지 않습니다 (빗나감: 더미가 범위 밖이거나 히트박스 위치 문제). 실제 시간은 타임라인처럼 빗나감 기준(히트스톱 없음)이고, 유불리·히트 확인은 적중했다고 가정해 예측 접촉(${pred})으로 계산합니다.${simNote}`,
    };
  }
  if (b.geometryFrames) {
    return {
      label: b.predictedFrames.length ? `contact ${fr} · predicted` : 'no contact',
      title: b.predictedFrames.length
        ? `히트박스가 없어 3D 판정이 없습니다. Active 구간 기준 예측 접촉(${pred})으로 계산합니다.`
        : '이 무브는 판정(히트박스 / Active)이 없어 접촉이 없습니다.',
    };
  }
  return {
    label: b.predictedFrames.length ? `contact ${fr} · predicted` : 'no contact',
    title: b.predictedFrames.length
      ? `3D 뷰포트 판정을 쓸 수 없어(다른 탭 등) 히트박스 첫 프레임 예측 접촉(${pred})으로 계산합니다. Balance Sim·Validator와 같은 기준입니다.`
      : '이 무브는 판정(히트박스 / Active)이 없어 접촉이 없습니다.',
  };
}

/** "How does this feel?" numbers of a move, all through the shared Phase 4 libs. */
export function computeFeelSummary(
  move: MoveData,
  opts: {
    feel?: FeelOptions | null;
    humanReactionFrames?: number;
    fps?: number;
    sweep?: boolean;
    /** Contact basis (see resolveContactBasis); absent = the geometry-free prediction (unchanged behaviour). */
    basis?: ContactBasis;
  } = {},
): FeelSummary {
  const feel = opts.feel ?? null;
  const basis = opts.basis ?? resolveContactBasis(move);
  const contactFrame = basis.adviceFrame;
  const adv = computeFrameAdvantage(move, { feel, contactFrame });
  const hitConfirm = computeHitConfirm(move, { feel, contactFrame, humanReactionFrames: opts.humanReactionFrames });
  const tl = buildFeelTimeline(move, basis.timelineContacts, { feel });
  const hs = resolveHitstop(move, feel);
  const contacts = basis.frames;
  return {
    reactionAuthored: adv.reactionAuthored,
    onHit: adv.onHit?.advantage ?? null,
    onBlock: adv.onBlock?.advantage ?? null,
    onHitCancel: adv.onHit?.advantageOnCancel ?? null,
    contactFrame: adv.contactFrame,
    hitConfirm,
    // shared real-time figure (Studio readout / route real time / Balance Sim real DPS)
    realTicks: realTimeOf(tl).realTicks,
    // ticks the attacker is held / slowed (NOT realTimeOf's hitstopTicks = extra ticks: they differ
    // for slow-mode hitstop and under slow-mo; kept as it was, see the badge tooltip)
    hitstopTicks: tl.totalHitstopTicks,
    attackerHitstop: hs.attackerFrames,
    victimHitstop: hs.victimFrames,
    hitstopAuthored: hs.authored,
    tickRisk: analyzeTickRate(move, { fps: opts.fps ?? 30, sweep: opts.sweep ?? false }),
    inputBuffer: resolveInputBuffer(move),
    inputBufferAuthored: move.inputBufferFrames !== undefined,
    startupFrames: contacts.length ? contacts[0] : null,
    basis,
  };
}

/** "+3" / "−9" / "0" / "—". */
export function formatAdvantage(v: number | null): string {
  if (v === null) return '—';
  if (v > 0) return `+${v}`;
  if (v < 0) return `−${Math.abs(v)}`;
  return '0';
}
