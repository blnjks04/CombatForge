/**
 * The weight knob: turns the designer's words ("heavier", "snappier", "more impact", "묵직하게") into
 * two numbers the agent can turn, and shifts a profile's ranges by them.
 *
 * - intensity (0.5..1.5, 1 = as tabled) = weight / impact. Multiplies the hitstop ranges (attacker,
 *   victim, split), hit shake, knockback and camera-shake cue ranges, exactly like a feel recipe's
 *   intensity multiplies its values (`scaledRecipeValues`), so "recipe at intensity k" and "table at
 *   intensity k" move together. Light-string hitstop stays ≤ 12 f (Lab checklist).
 * - tempo (0.5..1.5, 1 = as tabled, > 1 = snappier) = speed. Divides the startup, recovery, total,
 *   hitstun, blockstun and route-time ranges (a 1.25 tempo makes a 20 f startup target 16 f). Active
 *   frames (a 30 fps sampling rule), advantage (relative) and hit confirm (human reaction) do not move.
 * - real-time ranges follow both: ÷ tempo, widened by the intensity on the side it moves.
 *
 * Bounds are rounded outward (min floor, max ceil): scaling never makes a range narrower than the
 * table's own rounding.
 */
import type { BaselineHitTargets, BaselineProfile, BaselineRange, BaselineRole, BaselineRouteTargets } from '../../types/combat';
import { LIGHT_STRING_HITSTOP_CAP, LIGHT_STRING_ROLES } from './defaultTable';

export const INTENSITY_LIMITS = { min: 0.5, max: 1.5 } as const;
export const TEMPO_LIMITS = { min: 0.5, max: 1.5 } as const;

export interface BaselineTuning {
  intensity: number;
  tempo: number;
}

export const NEUTRAL_TUNING: BaselineTuning = { intensity: 1, tempo: 1 };

export type BaselineAdjustmentId = 'heavier' | 'lighter' | 'snappier' | 'slower' | 'more_impact' | 'less_impact';

export interface BaselineAdjustment {
  id: BaselineAdjustmentId;
  /** Added to intensity / tempo (then clamped). */
  intensity: number;
  tempo: number;
  /** Words (English / Korean) a designer uses for it. */
  words: readonly string[];
  /** Korean one-liner for people. */
  description: string;
}

/**
 * Named adjustments. "Heavier" is both more weight and a little slower (a heavier swing takes
 * longer); "more impact" is only weight (same timing, harder hits); "snappier" is only tempo.
 */
export const BASELINE_ADJUSTMENTS: readonly BaselineAdjustment[] = [
  { id: 'heavier', intensity: 0.25, tempo: -0.1, words: ['heavier', 'weightier', 'heavy', '묵직하게', '무겁게', '묵직'], description: '히트스톱·흔들림·넉백 ×1.25, 템포 −0.1' },
  { id: 'lighter', intensity: -0.25, tempo: 0.1, words: ['lighter', 'light', '가볍게', '가벼운'], description: '히트스톱·흔들림·넉백 ×0.75, 템포 +0.1' },
  { id: 'snappier', intensity: 0, tempo: 0.2, words: ['snappier', 'snappy', 'faster', 'quicker', '빠르게', '경쾌하게', '날렵하게'], description: '시동·후딜·경직 범위 ÷1.2' },
  { id: 'slower', intensity: 0, tempo: -0.2, words: ['slower', 'sluggish', '느리게', '굼뜨게'], description: '시동·후딜·경직 범위 ÷0.8' },
  { id: 'more_impact', intensity: 0.25, tempo: 0, words: ['more impact', 'punchier', 'harder', 'impactful', '타격감 강하게', '세게', '강하게'], description: '히트스톱·흔들림·넉백 ×1.25 (템포 그대로)' },
  { id: 'less_impact', intensity: -0.25, tempo: 0, words: ['less impact', 'softer', 'subtler', '약하게', '부드럽게'], description: '히트스톱·흔들림·넉백 ×0.75 (템포 그대로)' },
];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const r2 = (v: number) => Math.round(v * 100) / 100;
const r3 = (v: number) => Math.round(v * 1000) / 1000;

export function clampIntensity(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? r2(clamp(v, INTENSITY_LIMITS.min, INTENSITY_LIMITS.max)) : 1;
}
export function clampTempo(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? r2(clamp(v, TEMPO_LIMITS.min, TEMPO_LIMITS.max)) : 1;
}

/**
 * Degree words and request endings a person wraps around a feel word ("더 묵직하게", "좀 더 빠르게 해줘",
 * "a bit snappier, please"). They are stripped before matching; the result is still ONE step of the adjustment.
 * ("more" is not stripped: "more impact" is a word of its own.)
 */
const LEADING_DEGREE = /^(?:(?:좀|조금|약간|훨씬|더|많이|살짝|a bit|a little|a lot|slightly|much|even|way|somewhat)\s*)+/;
const TRAILING_REQUEST = /[\s.!?~,]*(?:해\s*줘|해\s*주세요|해\s*주라|하게\s*해\s*줘|please|plz)?[\s.!?~,]*$/;

/** The adjustment a word names (case-insensitive, exact id or one of its words, degree words ignored), else null. */
export function findAdjustment(word: string): BaselineAdjustment | null {
  const norm = word.trim().toLowerCase().replace(/[-_]+/g, ' ').replace(/\s+/g, ' ');
  const match = (w: string) => BASELINE_ADJUSTMENTS.find((a) => a.id.replace(/_/g, ' ') === w || a.words.some((x) => x.toLowerCase() === w)) ?? null;
  return match(norm) ?? match(norm.replace(/^,?\s*/, '').replace(TRAILING_REQUEST, '').replace(LEADING_DEGREE, '').trim());
}

/** `base` with each named adjustment added in order, clamped. Unknown names are reported, not applied. */
export function applyAdjustments(base: Partial<BaselineTuning>, names: readonly string[]): { tuning: BaselineTuning; applied: BaselineAdjustmentId[]; unknown: string[] } {
  let intensity = clampIntensity(base.intensity ?? 1);
  let tempo = clampTempo(base.tempo ?? 1);
  const applied: BaselineAdjustmentId[] = [];
  const unknown: string[] = [];
  for (const n of names) {
    const a = findAdjustment(n);
    if (!a) {
      unknown.push(n);
      continue;
    }
    intensity = clampIntensity(intensity + a.intensity);
    tempo = clampTempo(tempo + a.tempo);
    applied.push(a.id);
  }
  return { tuning: { intensity, tempo }, applied, unknown };
}

// ------------------------------------------------------------------------------------ range scaling

/** [min × k, max × k] for integers (frames), rounded outward. */
function scaleFrames(rg: BaselineRange | undefined, k: number, cap?: number): BaselineRange | undefined {
  if (!rg) return rg;
  const lo = rg[0] === null ? null : rg[0] > 0 ? Math.max(1, Math.floor(rg[0] * k)) : Math.floor(rg[0] * k);
  let hi = rg[1] === null ? null : Math.ceil(rg[1] * k);
  if (cap !== undefined && hi !== null) hi = Math.min(cap, hi);
  if (cap !== undefined && hi === null) hi = cap;
  return [lo !== null && hi !== null ? Math.min(lo, hi) : lo, hi];
}

/** [min / s, max / s] for integers (frames), rounded outward. */
function divideFrames(rg: BaselineRange | undefined, s: number): BaselineRange | undefined {
  if (!rg) return rg;
  return [rg[0] === null ? null : Math.floor(rg[0] / s), rg[1] === null ? null : Math.ceil(rg[1] / s)];
}

/** [min × k, max × k] for meters / intensities (3 decimals). */
function scaleReal(rg: BaselineRange | undefined, k: number): BaselineRange | undefined {
  if (!rg) return rg;
  return [rg[0] === null ? null : r3(rg[0] * k), rg[1] === null ? null : r3(rg[1] * k)];
}

/** Real time: ÷ tempo, widened by the intensity on the side it moves (more stop → longer max, less → shorter min). */
function scaleRealTicks(rg: BaselineRange | undefined, k: number, s: number): BaselineRange | undefined {
  if (!rg) return rg;
  return [rg[0] === null ? null : Math.floor((rg[0] * Math.min(1, k)) / s), rg[1] === null ? null : Math.ceil((rg[1] * Math.max(1, k)) / s)];
}

/** One role's targets under a tuning (pure; returns a new object). */
export function tuneHitTargets(t: BaselineHitTargets, role: BaselineRole, tuning: BaselineTuning): BaselineHitTargets {
  const k = clampIntensity(tuning.intensity);
  const s = clampTempo(tuning.tempo);
  const cap = LIGHT_STRING_ROLES.includes(role) ? LIGHT_STRING_HITSTOP_CAP : undefined;
  const out: BaselineHitTargets = { ...t };
  if (t.reactionTypes) out.reactionTypes = [...t.reactionTypes];
  if (k !== 1) {
    out.hitstopAttacker = scaleFrames(t.hitstopAttacker, k, cap);
    out.hitstopVictim = scaleFrames(t.hitstopVictim, k, cap);
    out.hitstopSplit = t.hitstopSplit ? [t.hitstopSplit[0], t.hitstopSplit[1] === null ? null : Math.ceil(t.hitstopSplit[1] * Math.max(1, k))] : undefined;
    out.knockback = scaleReal(t.knockback, k);
    out.hitShake = scaleReal(t.hitShake, k);
    out.cueShake = scaleReal(t.cueShake, k);
  }
  if (s !== 1) {
    out.startup = divideFrames(t.startup, s);
    out.recovery = divideFrames(t.recovery, s);
    out.total = divideFrames(t.total, s);
    out.hitstun = divideFrames(t.hitstun, s);
    out.blockstun = divideFrames(t.blockstun, s);
  }
  if (k !== 1 || s !== 1) out.realTicks = scaleRealTicks(t.realTicks, k, s);
  for (const key of Object.keys(out) as (keyof BaselineHitTargets)[]) if (out[key] === undefined) delete out[key];
  return out;
}

export function tuneRouteTargets(t: BaselineRouteTargets, tuning: BaselineTuning): BaselineRouteTargets {
  const s = clampTempo(tuning.tempo);
  const k = clampIntensity(tuning.intensity);
  const out: BaselineRouteTargets = { ...t };
  if (t.ticksPerAttack && (s !== 1 || k !== 1)) out.ticksPerAttack = scaleRealTicks(t.ticksPerAttack, k, s);
  return out;
}

/** The profile with every range shifted by `tuning` (pure). */
export function tuneProfile(profile: BaselineProfile, tuning: BaselineTuning): BaselineProfile {
  const roles: BaselineProfile['roles'] = {};
  for (const [role, t] of Object.entries(profile.roles) as [BaselineRole, BaselineHitTargets | undefined][]) {
    if (t) roles[role] = tuneHitTargets(t, role, tuning);
  }
  const out: BaselineProfile = { ...profile, roles };
  if (profile.route) out.route = tuneRouteTargets(profile.route, tuning);
  return out;
}
