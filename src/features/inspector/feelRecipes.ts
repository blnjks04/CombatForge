/**
 * Feel recipes: one-click starting points for a move's hit feel (pure).
 *
 * A recipe writes, in ONE undo step (`replaceMove`), an authored `hitstop`, a `hitReaction` and the
 * on_hit / on_block / on_whiff cues that fit the intent. It never touches frame data (total, windows,
 * hitboxes), damage, links or the legacy `hitstopFrames`.
 *
 * Values come from RECIPES below (reference: the Feel Showcase preset, data/presets/feelShowcase.ts).
 * Two things are derived from the move itself, so the result is valid on any move:
 * - cue frames: on_hit cues sit on the first predicted contact (per hitbox for multi-hit), on_whiff
 *   on the whiff frame, the anticipation swing `swingLead` frames before contact; delayed cues use the
 *   recipe's own hitstop / knockback numbers (slow-mo when the victim's freeze ends, floor thud when
 *   the knockdown lands).
 * - hitstun: at least the table value, raised when needed so the hit is plus by `onHitAdvantage`
 *   (after the earliest cancel the hit allows, or at the very end for `outright` recipes). A long
 *   souls-like recovery would otherwise make every recipe "minus on hit" (Lab checklist / validator).
 *
 * Cues: recipe-made cues carry the id prefix `cue_rcp_<recipeId>_`; re-applying (any recipe) replaces
 * exactly those. User cues are kept: frame-triggered impact cues (sfx_impact / vfx_spark / hit_flash)
 * are switched to on_hit (they would fire on a whiff too: Lab checklist `impact_on_frame_trigger`),
 * and a recipe cue is skipped when a user cue already plays that role (same kind on the same trigger).
 */
import type {
  CueTrigger,
  FeedbackCue,
  FeedbackCueType,
  HitReaction,
  HitReactionType,
  HitstopMode,
  HitstopSettings,
  MoveData,
  RootMotionEasing,
} from '../../types/combat';
import { FEEL_LIMITS } from '../../lib/feelDefaults';
import { computeFrameAdvantage } from '../../lib/frameAdvantage';
import { getWhiffFrame, predictContacts } from '../../lib/feelTimeline';
import { getCueDelay, getCueTrigger, resolveHitstop } from '../../lib/hitFeel';
import { createId } from '../../lib/id';

export type FeelRecipeId = 'light' | 'medium' | 'heavy' | 'launcher' | 'finisher' | 'multi';

/** When a delayed recipe cue fires, derived from the recipe's own numbers. */
type CueDelayRule = 'victim_release' | 'landing';

interface RecipeCue {
  type: FeedbackCueType;
  trigger: Exclude<CueTrigger, 'frame'>;
  intensity: number;
  pitch?: number;
  durationFrames?: number;
  color?: string;
  fovDeg?: number;
  timeScale?: number;
  delay?: CueDelayRule;
  /** Multi-hit: one cue per hitbox ('each', intensity / pitch ramp to `rampTo`) or only on the last hitbox. */
  perHitbox?: 'each' | 'last';
  rampTo?: { intensity: number; pitch?: number };
}

export interface FeelRecipe {
  id: FeelRecipeId;
  label: string;
  /** One line (Korean): the intent. */
  description: string;
  /** Why these numbers (Korean, tooltip). */
  reasoning: string;
  hitstop: HitstopSettings;
  reaction: HitReaction;
  /** Target on-hit advantage (frames) the hitstun is raised to, if needed. */
  onHitAdvantage: number;
  /** true = the advantage must hold at the end of the move (no cancel needed: launcher / knockdown). */
  outright: boolean;
  /** Anticipation swing: frames before the first contact (null = none). */
  swingLead: number | null;
  swing: { intensity: number; pitch: number };
  cues: RecipeCue[];
}

const hs = (attackerFrames: number, victimFrames: number, shakeAmplitude: number, attackerShakeAmplitude = 0, mode: HitstopMode = 'freeze', slowScale = 0.1): HitstopSettings => ({
  attackerFrames,
  victimFrames,
  mode,
  slowScale,
  shakeAmplitude,
  attackerShakeAmplitude,
});

const rx = (
  type: HitReactionType,
  hitstunFrames: number,
  blockstunFrames: number,
  knockbackMeters: number,
  knockbackFrames: number,
  guardStaminaDamage: number,
  launchHeightMeters = 0,
  knockbackEasing: RootMotionEasing = 'ease_out',
): HitReaction => ({ type, hitstunFrames, blockstunFrames, knockbackMeters, knockbackFrames, knockbackEasing, launchHeightMeters, guardStaminaDamage });

const WARM = '#ffe8b0';
const PALE = '#fff4d6';

/**
 * THE recipe table. Hitstop never exceeds 12f at 100 % (the Lab flags > 12f on light attacks, and a
 * recipe should never be the cause); the heavier recipes get their weight from shake, flash, FOV,
 * rumble and the reaction instead.
 */
export const RECIPES: readonly FeelRecipe[] = [
  {
    id: 'light',
    label: 'Light tap',
    description: '가볍게 끊어 치는 느낌: 짧게 멈추고 바로 다음 타로 넘어간다.',
    reasoning: '쇼케이스 Light 1 기준: 4/4f 정지 + 약한 흔들림, flinch 14f, 타격음·스파크만. 적중 시 캔슬하면 +1.',
    hitstop: hs(4, 4, 0.02),
    reaction: rx('flinch', 14, 9, 0.25, 8, 12),
    onHitAdvantage: 1,
    outright: false,
    swingLead: 3,
    swing: { intensity: 0.5, pitch: 1.15 },
    cues: [
      { type: 'sfx_impact', trigger: 'on_hit', intensity: 0.6, pitch: 1.1 },
      { type: 'vfx_spark', trigger: 'on_hit', intensity: 0.5, durationFrames: 10 },
      { type: 'sfx_impact', trigger: 'on_block', intensity: 0.45, pitch: 1.5 },
    ],
  },
  {
    id: 'medium',
    label: 'Medium hit',
    description: '확실히 맞았다는 표준 타격: 짧은 정지와 손에 남는 반동.',
    reasoning: '쇼케이스 Light 2 기준: 6/7f(피격자 1f 더), 약한 카메라 셰이크, flinch 17f. 적중 시 캔슬하면 +2.',
    hitstop: hs(6, 7, 0.035, 0.005),
    reaction: rx('flinch', 17, 10, 0.35, 10, 16),
    onHitAdvantage: 2,
    outright: false,
    swingLead: 3,
    swing: { intensity: 0.6, pitch: 1 },
    cues: [
      { type: 'sfx_impact', trigger: 'on_hit', intensity: 0.75 },
      { type: 'vfx_spark', trigger: 'on_hit', intensity: 0.65, durationFrames: 12 },
      { type: 'camera_shake', trigger: 'on_hit', intensity: 0.25, durationFrames: 10 },
      { type: 'sfx_impact', trigger: 'on_block', intensity: 0.55, pitch: 1.45 },
    ],
  },
  {
    id: 'heavy',
    label: 'Heavy hit',
    description: '묵직하게 박히는 강타: 길게 멈추고 화면 전체가 반응한다.',
    reasoning: '쇼케이스 Heavy Cleaver 기준: 10/12f 정지 + 큰 흔들림, stagger 30f, 적중 시 플래시·FOV 킥·진동, 가드 시 높은 금속음, 헛치면 바람 소리. 적중 시 캔슬하면 +3.',
    hitstop: hs(10, 12, 0.08, 0.015),
    reaction: rx('stagger', 30, 16, 0.9, 16, 40),
    onHitAdvantage: 3,
    outright: false,
    swingLead: 6,
    swing: { intensity: 0.8, pitch: 0.75 },
    cues: [
      { type: 'sfx_impact', trigger: 'on_hit', intensity: 1, pitch: 0.8 },
      { type: 'vfx_spark', trigger: 'on_hit', intensity: 1, durationFrames: 16 },
      { type: 'camera_shake', trigger: 'on_hit', intensity: 0.6, durationFrames: 16 },
      { type: 'hit_flash', trigger: 'on_hit', intensity: 0.8, durationFrames: 8, color: WARM },
      { type: 'screen_flash', trigger: 'on_hit', intensity: 0.3, durationFrames: 5, color: PALE },
      { type: 'fov_kick', trigger: 'on_hit', intensity: 1, fovDeg: 5, durationFrames: 14 },
      { type: 'rumble', trigger: 'on_hit', intensity: 0.8, durationFrames: 16 },
      { type: 'sfx_impact', trigger: 'on_block', intensity: 0.75, pitch: 1.45 },
      { type: 'rumble', trigger: 'on_block', intensity: 0.4, durationFrames: 8 },
      { type: 'sfx_swing', trigger: 'on_whiff', intensity: 0.7, pitch: 0.6 },
    ],
  },
  {
    id: 'launcher',
    label: 'Launcher',
    description: '띄워 올리는 타격: 상대가 떠오르고 추격할 시간이 생긴다.',
    reasoning: '쇼케이스 Rising Launcher 기준: 7/8f 정지, launch 1.4m · 경직 40f, 작은 FOV 킥과 진동. 캔슬 없이도 +5 (공중 추격 시간).',
    hitstop: hs(7, 8, 0.05),
    reaction: rx('launch', 40, 12, 0.4, 20, 18, 1.4),
    onHitAdvantage: 5,
    outright: true,
    swingLead: 2,
    swing: { intensity: 0.65, pitch: 1.1 },
    cues: [
      { type: 'sfx_impact', trigger: 'on_hit', intensity: 0.8, pitch: 1.05 },
      { type: 'vfx_spark', trigger: 'on_hit', intensity: 0.8, durationFrames: 12 },
      { type: 'camera_shake', trigger: 'on_hit', intensity: 0.3, durationFrames: 10 },
      { type: 'fov_kick', trigger: 'on_hit', intensity: 1, fovDeg: 4, durationFrames: 12 },
      { type: 'rumble', trigger: 'on_hit', intensity: 0.5, durationFrames: 10 },
      { type: 'sfx_impact', trigger: 'on_block', intensity: 0.6, pitch: 1.45 },
      { type: 'sfx_swing', trigger: 'on_whiff', intensity: 0.5, pitch: 0.8 },
    ],
  },
  {
    id: 'finisher',
    label: 'Knockdown finisher',
    description: '콤보를 끝내는 한 방: 상대만 오래 멈추고, 풀리는 순간 짧은 슬로모로 쓰러진다.',
    reasoning: '쇼케이스 Finisher 기준: 공격자 8f / 피격자 12f로 분리(내 손은 먼저 풀림), knockdown 50f · 넉백 1.6m, 피격자 정지가 풀릴 때 0.35배 슬로모 18틱, 착지 순간 바닥 충돌음. 캔슬 없이도 +7.',
    hitstop: hs(8, 12, 0.1, 0.01),
    reaction: rx('knockdown', 50, 18, 1.6, 18, 40),
    onHitAdvantage: 7,
    outright: true,
    swingLead: 4,
    swing: { intensity: 0.8, pitch: 0.85 },
    cues: [
      { type: 'sfx_impact', trigger: 'on_hit', intensity: 1, pitch: 0.85 },
      { type: 'vfx_spark', trigger: 'on_hit', intensity: 1.2, durationFrames: 16 },
      { type: 'camera_shake', trigger: 'on_hit', intensity: 0.8, durationFrames: 20 },
      { type: 'hit_flash', trigger: 'on_hit', intensity: 0.9, durationFrames: 10, color: WARM },
      { type: 'screen_flash', trigger: 'on_hit', intensity: 0.35, durationFrames: 6, color: PALE },
      { type: 'fov_kick', trigger: 'on_hit', intensity: 1, fovDeg: 6, durationFrames: 14 },
      { type: 'rumble', trigger: 'on_hit', intensity: 1, durationFrames: 20 },
      { type: 'slow_mo', trigger: 'on_hit', intensity: 1, timeScale: 0.35, durationFrames: 18, delay: 'victim_release' },
      { type: 'sfx_impact', trigger: 'on_hit', intensity: 0.6, pitch: 0.6, delay: 'landing' },
      { type: 'sfx_impact', trigger: 'on_block', intensity: 0.7, pitch: 1.4 },
      { type: 'sfx_swing', trigger: 'on_whiff', intensity: 0.7, pitch: 0.6 },
    ],
  },
  {
    id: 'multi',
    label: 'Multi-hit',
    description: '여러 번 베는 연타: 칼이 멈추지 않고 통과하며, 타마다 소리가 세진다.',
    reasoning: '쇼케이스 Whirl Slash 기준: slow 히트스톱(0.25배) 5/6f라 칼이 대상을 통과, 히트박스마다 타격음이 점점 무겁게, 마지막 타에만 스파크·셰이크. flinch 18f, 캔슬하면 +1.',
    hitstop: hs(5, 6, 0.03, 0, 'slow', 0.25),
    reaction: rx('flinch', 18, 10, 0.3, 10, 12),
    onHitAdvantage: 1,
    outright: false,
    swingLead: 3,
    swing: { intensity: 0.55, pitch: 1.1 },
    cues: [
      { type: 'sfx_impact', trigger: 'on_hit', intensity: 0.55, pitch: 1.15, perHitbox: 'each', rampTo: { intensity: 0.85, pitch: 0.9 } },
      { type: 'vfx_spark', trigger: 'on_hit', intensity: 0.9, durationFrames: 12, perHitbox: 'last' },
      { type: 'camera_shake', trigger: 'on_hit', intensity: 0.3, durationFrames: 10, perHitbox: 'last' },
      { type: 'sfx_impact', trigger: 'on_block', intensity: 0.5, pitch: 1.5 },
    ],
  },
];

export const RECIPE_IDS: readonly FeelRecipeId[] = RECIPES.map((r) => r.id);
export const DEFAULT_RECIPE_ID: FeelRecipeId = 'medium';
export const RECIPE_INTENSITIES = [0.5, 0.75, 1, 1.25, 1.5] as const;

export function getRecipe(id: FeelRecipeId): FeelRecipe {
  return RECIPES.find((r) => r.id === id) ?? RECIPES[1];
}

// ----------------------------------------------------------------------------- cue tagging

/** Id prefix of every recipe-made cue. */
export const RECIPE_CUE_PREFIX = 'cue_rcp_';
const RECIPE_CUE_RE = /^cue_rcp_([a-z]+)_/;

export const isRecipeCue = (cue: Pick<FeedbackCue, 'id'>): boolean => cue.id.startsWith(RECIPE_CUE_PREFIX);

/** The recipe whose cues the move currently carries (null = none / user cues only). */
export function appliedRecipeId(move: Pick<MoveData, 'feedbackCues'>): FeelRecipeId | null {
  for (const c of move.feedbackCues ?? []) {
    const m = RECIPE_CUE_RE.exec(c.id);
    if (m && (RECIPE_IDS as readonly string[]).includes(m[1])) return m[1] as FeelRecipeId;
  }
  return null;
}

// ----------------------------------------------------------------------------- build

const IMPACT_TYPES: readonly FeedbackCueType[] = ['sfx_impact', 'vfx_spark', 'hit_flash'];
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const L = FEEL_LIMITS;

/** A move that can hit (has a hitbox or an active window). */
export function canTakeRecipe(move: Pick<MoveData, 'hitboxes' | 'windows'>): boolean {
  return move.hitboxes.length > 0 || move.windows.some((w) => w.type === 'active');
}

/** Hitstop / reaction of `recipe` scaled by `intensity` (0.5–1.5): frames, shakes, knockback, launch height. */
export function scaledRecipeValues(recipe: FeelRecipe, intensity: number): { hitstop: HitstopSettings; reaction: HitReaction; shakeScale: number } {
  const k = clamp(Number.isFinite(intensity) ? intensity : 1, 0.25, 2);
  const frames = (v: number) => (v <= 0 ? 0 : clamp(Math.round(v * k), 1, L.hitstopFrames.max));
  const h = recipe.hitstop;
  const hitstop: HitstopSettings = {
    ...h,
    attackerFrames: frames(h.attackerFrames),
    victimFrames: frames(h.victimFrames),
    shakeAmplitude: r3(clamp(h.shakeAmplitude * k, L.shakeAmplitude.min, L.shakeAmplitude.max)),
    attackerShakeAmplitude: r3(clamp(h.attackerShakeAmplitude * k, L.shakeAmplitude.min, L.shakeAmplitude.max)),
  };
  const r = recipe.reaction;
  const reaction: HitReaction = {
    ...r,
    knockbackMeters: r3(clamp(r.knockbackMeters * k, L.knockbackMeters.min, L.knockbackMeters.max)),
    launchHeightMeters: r3(clamp(r.launchHeightMeters * k, L.launchHeightMeters.min, L.launchHeightMeters.max)),
  };
  return { hitstop, reaction, shakeScale: k };
}

/** Hitstun ≥ the table value so that the on-hit advantage reaches the recipe's target (see file header). */
function deriveHitstun(base: MoveData, recipe: FeelRecipe): { hitstun: number; raised: boolean } {
  const min = clamp(Math.round(recipe.reaction.hitstunFrames), L.hitstunFrames.min, L.hitstunFrames.max);
  const measure = (stun: number) => {
    const a = computeFrameAdvantage({ ...base, hitReaction: { ...base.hitReaction!, hitstunFrames: stun } }).onHit;
    if (!a) return null;
    const v = recipe.outright ? a.advantage : (a.advantageOnCancel ?? a.advantage);
    return v;
  };
  const v = measure(min);
  if (v === null || v >= recipe.onHitAdvantage) return { hitstun: min, raised: false };
  // advantage is linear in the hitstun: one correction step, then verify
  let stun = clamp(min + (recipe.onHitAdvantage - v), L.hitstunFrames.min, L.hitstunFrames.max);
  for (let i = 0; i < 4; i++) {
    const w = measure(stun);
    if (w === null || w >= recipe.onHitAdvantage || stun >= L.hitstunFrames.max) break;
    stun = clamp(stun + (recipe.onHitAdvantage - w), L.hitstunFrames.min, L.hitstunFrames.max);
  }
  return { hitstun: stun, raised: stun > min };
}

interface CueRole {
  type: FeedbackCueType;
  trigger: CueTrigger;
  hitboxId?: string;
  delayed: boolean;
}

export interface RecipeResult {
  move: MoveData;
  recipe: FeelRecipe;
  intensity: number;
  /** Recipe cues written. */
  added: FeedbackCue[];
  /** Cues of a previously applied recipe that were replaced. */
  removed: FeedbackCue[];
  /** User cues switched from a frame trigger to on_hit (impact cues). */
  converted: FeedbackCue[];
  /** User cues kept as they are (including the converted ones). */
  kept: FeedbackCue[];
  /** Recipe cue kinds skipped because a user cue already plays that role. */
  skipped: FeedbackCueType[];
  hitstunRaised: boolean;
  /** Hitstun of the table (before raising). */
  hitstunTable: number;
}

/**
 * The move with `recipe` applied at `intensity` (pure; ids of existing cues kept). Throws nothing;
 * a move that cannot hit returns the move unchanged with no cues (check `canTakeRecipe` first).
 */
export function applyFeelRecipe(move: MoveData, recipeId: FeelRecipeId, intensity = 1): RecipeResult {
  const recipe = getRecipe(recipeId);
  const k = clamp(Number.isFinite(intensity) ? intensity : 1, 0.25, 2);
  const last = Math.max(0, Math.round(move.totalFrames) - 1);
  const { hitstop, reaction } = scaledRecipeValues(recipe, k);

  // ---- hitstop + reaction (hitstun derived from the move's own frames)
  const base: MoveData = structuredClone(move);
  base.hitstop = hitstop;
  base.hitReaction = reaction;
  const { hitstun, raised } = deriveHitstun(base, recipe);
  base.hitReaction = { ...reaction, hitstunFrames: hitstun };

  // ---- cues
  const prev = move.feedbackCues ?? [];
  const removed = prev.filter(isRecipeCue);
  const converted: FeedbackCue[] = [];
  const kept: FeedbackCue[] = prev
    .filter((c) => !isRecipeCue(c))
    .map((c) => {
      if (IMPACT_TYPES.includes(c.type) && getCueTrigger(c) === 'frame' && canTakeRecipe(move)) {
        const next: FeedbackCue = { ...c, trigger: 'on_hit' };
        converted.push(next);
        return next;
      }
      return { ...c };
    });

  const contacts = predictContacts(move);
  const contactFrames = contacts.map((c) => c.frame);
  const firstContact = contactFrames.length ? Math.min(...contactFrames) : null;
  const activeEnds = move.windows.filter((w) => w.type === 'active').map((w) => w.endFrame);
  const impactEnd = Math.max(firstContact ?? 0, ...activeEnds, ...move.hitboxes.map((h) => h.endFrame));
  const roles: CueRole[] = kept.map((c) => ({ type: c.type, trigger: getCueTrigger(c), hitboxId: c.hitboxId, delayed: getCueDelay(c) > 0 }));
  /** A user cue already plays this role: same kind on the same trigger (a frame cue at the impact counts as on_hit). */
  const covered = (type: FeedbackCueType, trigger: CueTrigger, hitboxId: string | undefined) =>
    roles.some((r, i) => {
      if (r.type !== type || r.delayed) return false;
      if (r.trigger === trigger) return !r.hitboxId || !hitboxId || r.hitboxId === hitboxId;
      if (trigger === 'on_hit' && r.trigger === 'frame' && firstContact !== null) {
        const f = kept[i].frame;
        return f >= firstContact && f <= impactEnd;
      }
      return false;
    });

  const added: FeedbackCue[] = [];
  const skipped: FeedbackCueType[] = [];
  const cueId = () => createId(`${RECIPE_CUE_PREFIX}${recipe.id}`);
  const inRange = (f: number) => clamp(Math.round(f), 0, last);
  const victimRelease = Math.max(0, hitstop.victimFrames - (hitstop.mode === 'freeze' ? hitstop.attackerFrames : 0));
  const delays: Record<CueDelayRule, number> = {
    victim_release: clamp(victimRelease, L.cueDelayFrames.min, L.cueDelayFrames.max),
    landing: clamp(victimRelease + reaction.knockbackFrames, L.cueDelayFrames.min, L.cueDelayFrames.max),
  };
  const whiff = getWhiffFrame(move);
  const hitboxes = [...move.hitboxes].sort((a, b) => a.startFrame - b.startFrame || a.endFrame - b.endFrame);

  if (firstContact !== null) {
    // anticipation swing (frame cue): only when the user has no swing sound before the contact
    if (recipe.swingLead !== null && firstContact > 0) {
      const hasSwing = kept.some((c) => c.type === 'sfx_swing' && getCueTrigger(c) === 'frame' && c.frame <= firstContact);
      if (hasSwing) skipped.push('sfx_swing');
      else added.push({ id: cueId(), type: 'sfx_swing', frame: inRange(firstContact - recipe.swingLead), intensity: recipe.swing.intensity, pitch: recipe.swing.pitch });
    }
    for (const rc of recipe.cues) {
      const intensityOf = (i: number, n: number) => {
        const t = n > 1 ? i / (n - 1) : 1;
        const raw = rc.rampTo ? rc.intensity + (rc.rampTo.intensity - rc.intensity) * t : rc.intensity;
        return r3(rc.type === 'camera_shake' ? raw * k : raw);
      };
      const pitchOf = (i: number, n: number) => {
        if (rc.pitch === undefined) return undefined;
        const t = n > 1 ? i / (n - 1) : 1;
        return r3(rc.rampTo?.pitch !== undefined ? rc.pitch + (rc.rampTo.pitch - rc.pitch) * t : rc.pitch);
      };
      const targets: { frame: number; hitboxId?: string; i: number; n: number }[] =
        rc.trigger === 'on_whiff'
          ? whiff === null
            ? []
            : [{ frame: whiff, i: 0, n: 1 }]
          : rc.perHitbox && hitboxes.length > 1
            ? rc.perHitbox === 'each'
              ? hitboxes.map((h, i) => ({ frame: h.startFrame, hitboxId: h.id, i, n: hitboxes.length }))
              : [{ frame: hitboxes[hitboxes.length - 1].startFrame, hitboxId: hitboxes[hitboxes.length - 1].id, i: 0, n: 1 }]
            : [{ frame: firstContact, i: 0, n: 1 }];
      for (const t of targets) {
        if (!rc.delay && covered(rc.type, rc.trigger, t.hitboxId)) {
          if (!skipped.includes(rc.type)) skipped.push(rc.type);
          continue;
        }
        const cue: FeedbackCue = { id: cueId(), type: rc.type, frame: inRange(t.frame), intensity: intensityOf(t.i, t.n), trigger: rc.trigger };
        const pitch = pitchOf(t.i, t.n);
        if (pitch !== undefined) cue.pitch = pitch;
        if (rc.durationFrames !== undefined) cue.durationFrames = rc.durationFrames;
        if (rc.color !== undefined) cue.color = rc.color;
        if (rc.fovDeg !== undefined) cue.fovDeg = rc.fovDeg;
        if (rc.timeScale !== undefined) cue.timeScale = rc.timeScale;
        if (t.hitboxId) cue.hitboxId = t.hitboxId;
        if (rc.delay) {
          const d = delays[rc.delay];
          if (d > 0) cue.delayFrames = d;
        }
        added.push(cue);
      }
    }
  }

  const cues = [...kept, ...added];
  const next: MoveData = { ...base };
  if (cues.length) next.feedbackCues = cues;
  else delete next.feedbackCues;
  return { move: next, recipe, intensity: k, added, removed, converted, kept, skipped, hitstunRaised: raised, hitstunTable: recipe.reaction.hitstunFrames };
}

// ----------------------------------------------------------------------------- preview

export interface RecipePreview {
  hitstop: { before: string; after: string };
  reaction: { before: string; after: string };
  cues: string;
  advantage: string;
  notes: string[];
}

const fmtSigned = (v: number | null) => (v === null ? '—' : v > 0 ? `+${v}` : v < 0 ? `−${Math.abs(v)}` : '0');

/** Short Korean / English summary of what applying will change (counts and key numbers). */
export function describeRecipeResult(before: MoveData, r: RecipeResult): RecipePreview {
  const hb = resolveHitstop(before);
  const ha = r.move.hitstop!;
  const ra = r.move.hitReaction!;
  const rb = before.hitReaction;
  const adv = computeFrameAdvantage(r.move);
  const hit = adv.onHit;
  const hitText = hit
    ? hit.advantageOnCancel !== null && !r.recipe.outright
      ? `hit ${fmtSigned(hit.advantage)} (cancel ${fmtSigned(hit.advantageOnCancel)})`
      : `hit ${fmtSigned(hit.advantage)}`
    : 'hit —';
  const notes: string[] = [];
  if (r.hitstunRaised)
    notes.push(
      `경직 ${r.hitstunTable}f → ${ra.hitstunFrames}f: 이 무브의 후딜에 맞춰 적중 시 ${fmtSigned(r.recipe.onHitAdvantage)}f가 되도록 늘림 (${r.recipe.outright ? '캔슬 없이' : '가장 빠른 캔슬 기준'}).`,
    );
  if (r.converted.length) notes.push(`사용자 타격 큐 ${r.converted.length}개를 프레임 → on_hit 트리거로 전환 (헛스윙에 소리 안 나게).`);
  if (r.skipped.length) notes.push(`이미 있는 사용자 큐를 유지하고 건너뜀: ${r.skipped.join(', ')}.`);
  return {
    hitstop: {
      before: `${hb.attackerFrames}/${hb.victimFrames}f ${hb.authored ? hb.mode : 'legacy'}`,
      after: `${ha.attackerFrames}/${ha.victimFrames}f ${ha.mode}${ha.mode === 'slow' ? ` ×${ha.slowScale}` : ''} · shake ${ha.shakeAmplitude}m`,
    },
    reaction: {
      before: rb ? `${rb.type} ${rb.hitstunFrames}f` : '—',
      after: `${ra.type} ${ra.hitstunFrames}f · block ${ra.blockstunFrames}f · KB ${ra.knockbackMeters}m${ra.type === 'launch' ? ` · ↑${ra.launchHeightMeters}m` : ''}`,
    },
    cues: `+${r.added.length} recipe${r.removed.length ? ` · −${r.removed.length} old recipe` : ''} · ${r.kept.length} user kept`,
    advantage: `${hitText} · block ${fmtSigned(adv.onBlock?.advantage ?? null)}`,
    notes,
  };
}
