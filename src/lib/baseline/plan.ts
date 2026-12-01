/**
 * Plan: a target sheet per hit for a short brief ("greatsword, heavy, 3 hits, last one knocks down"),
 * so the agent starts from a sensible draft instead of from zero.
 *
 * Roles: 1 hit → heavy (launcher when it launches, opener when it only flinches); n ≥ 2 hits →
 * opener, followup…, then the ender: `launch` → launcher, `flinch` → followup (a string that does
 * not end big), otherwise finisher with the requested reaction (default knockdown).
 *
 * Suggested values: frame data in the middle of the (tuned) range; hit feel from the role's feel
 * recipe scaled by the class's recipe intensity × the profile intensity (exactly what
 * `applyFeelRecipe(move, recipe, recipeIntensity)` writes), clamped into the range; hitstop is
 * then made to escalate along the string. Hitstun is the recipe's table value — the recipe raises
 * it on the real move until `advantageOnHit` reaches its minimum.
 */
import type { BaselineHitTargets, BaselineRange, BaselineRole, HitReactionType } from '../../types/combat';
import { getRecipe, scaledRecipeValues } from '../../features/inspector/feelRecipes';
import { CLASS_RECIPE_INTENSITY, ROLE_RECIPE } from './defaultTable';
import type { ResolvedBaseline } from './profiles';

export type PlanEnding = 'flinch' | 'stagger' | 'launch' | 'knockdown';

export interface PlanInput {
  hits: number;
  /** How the last hit ends. Default knockdown (n ≥ 2) / stagger (1 hit). */
  ending?: PlanEnding;
}

export interface PlanSuggestion {
  startup: number | null;
  active: number | null;
  recovery: number | null;
  total: number | null;
  hitstopAttacker: number;
  hitstopVictim: number;
  hitstopMode: 'freeze' | 'slow';
  hitstun: number;
  blockstun: number;
  knockback: number;
  hitShake: number;
  reactionType: HitReactionType;
  cueImpact: number | null;
  cueShake: number | null;
}

export interface PlanHit {
  index: number;
  role: BaselineRole;
  /** Feel recipe that writes this hit's feel, and the intensity to apply it with. */
  recipe: string;
  recipeIntensity: number;
  targets: BaselineHitTargets;
  suggested: PlanSuggestion;
}

export interface PlanLink {
  from: number;
  to: number;
  /** For a TRUE COMBO the next hit must land within this many ticks after this hit's contact: victim hitstop + hitstun (suggested values). */
  maxTicksContactToNextContact: number;
  hint: string;
}

export interface BaselinePlan {
  profileId: string;
  weaponClass: string;
  intensity: number;
  tempo: number;
  hits: PlanHit[];
  links: PlanLink[];
  route: ResolvedBaseline['profile']['route'];
  notes: string[];
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const mid = (rg: BaselineRange | undefined): number | null => {
  if (!rg) return null;
  if (rg[0] !== null && rg[1] !== null) return Math.round((rg[0] + rg[1]) / 2);
  return rg[0] ?? rg[1];
};
const into = (v: number, rg: BaselineRange | undefined, round = true): number => {
  if (!rg) return v;
  const x = clamp(v, rg[0] ?? -Infinity, rg[1] ?? Infinity);
  return round ? Math.round(x) : r3(x);
};

/** Roles of an n-hit string ending in `ending`. */
export function planRoles(hits: number, ending?: PlanEnding): BaselineRole[] {
  const n = clamp(Math.round(Number.isFinite(hits) ? hits : 1), 1, 12);
  if (n === 1) return [ending === 'launch' ? 'launcher' : ending === 'flinch' ? 'opener' : 'heavy'];
  const last: BaselineRole = ending === 'launch' ? 'launcher' : ending === 'flinch' ? 'followup' : 'finisher';
  return Array.from({ length: n }, (_, i) => (i === 0 ? 'opener' : i === n - 1 ? last : 'followup'));
}

function endingReaction(role: BaselineRole, isLast: boolean, ending: PlanEnding | undefined, t: BaselineHitTargets, recipeType: HitReactionType): HitReactionType {
  const allowed = t.reactionTypes ?? [];
  if (isLast && ending && (allowed.length === 0 || allowed.includes(ending))) return ending;
  if (isLast && role === 'finisher' && allowed.includes('knockdown')) return 'knockdown';
  if (allowed.length === 0 || allowed.includes(recipeType)) return recipeType;
  return allowed[0];
}

/** The target sheet per hit (see the file header). Pure; `resolved` = `resolveBaseline(...)`. */
export function planBaseline(resolved: ResolvedBaseline, input: PlanInput): BaselinePlan {
  const roles = planRoles(input.hits, input.ending);
  const classK = CLASS_RECIPE_INTENSITY[resolved.profileClass];
  const k = r3(clamp(classK * resolved.tuning.intensity, 0.25, 2));
  const notes: string[] = [];
  const hits: PlanHit[] = roles.map((role, index) => {
    const t = resolved.profile.roles[role] ?? {};
    const recipe = getRecipe(ROLE_RECIPE[role]);
    const scaled = scaledRecipeValues(recipe, k);
    const isLast = index === roles.length - 1;
    return {
      index,
      role,
      recipe: recipe.id,
      recipeIntensity: k,
      targets: t,
      suggested: {
        startup: mid(t.startup),
        active: t.active ? (t.active[0] ?? 2) + 1 : null,
        recovery: mid(t.recovery),
        total: mid(t.total),
        hitstopAttacker: into(scaled.hitstop.attackerFrames, t.hitstopAttacker),
        hitstopVictim: into(scaled.hitstop.victimFrames, t.hitstopVictim),
        hitstopMode: scaled.hitstop.mode,
        hitstun: into(recipe.reaction.hitstunFrames, t.hitstun),
        blockstun: into(recipe.reaction.blockstunFrames, t.blockstun),
        knockback: into(scaled.reaction.knockbackMeters, t.knockback, false),
        hitShake: into(scaled.hitstop.shakeAmplitude, t.hitShake, false),
        reactionType: endingReaction(role, isLast, input.ending, t, recipe.reaction.type),
        cueImpact: t.cueImpact ? r3(into(Math.max(...recipe.cues.filter((c) => c.type === 'sfx_impact' && c.trigger === 'on_hit').map((c) => c.intensity), 0.7), t.cueImpact, false)) : null,
        cueShake: t.cueShake ? r3(into((recipe.cues.find((c) => c.type === 'camera_shake')?.intensity ?? 0.4) * k, t.cueShake, false)) : null,
      },
    };
  });

  // escalate: each hit stops at least as long as the previous one, the ender strictly longer than the opener
  for (let i = 1; i < hits.length; i++) {
    const prev = hits[i - 1].suggested;
    const cur = hits[i].suggested;
    const t = hits[i].targets;
    const prevStop = Math.max(prev.hitstopAttacker, prev.hitstopVictim);
    const need = i === hits.length - 1 ? Math.max(prevStop, Math.max(hits[0].suggested.hitstopAttacker, hits[0].suggested.hitstopVictim) + 1) : prevStop;
    if (Math.max(cur.hitstopAttacker, cur.hitstopVictim) < need) {
      cur.hitstopVictim = into(need, t.hitstopVictim);
      if (cur.hitstopVictim < need) notes.push(`hit ${i + 1}: the ${hits[i].role} range caps the victim hitstop at ${cur.hitstopVictim} f, below the previous hit's ${prevStop} f`);
    }
  }

  const links: PlanLink[] = [];
  for (let i = 0; i + 1 < hits.length; i++) {
    const s = hits[i].suggested;
    const budget = s.hitstopVictim + s.hitstun;
    links.push({
      from: i,
      to: i + 1,
      maxTicksContactToNextContact: budget,
      hint: `TRUE COMBO: hit ${i + 2} must connect ≤ ${budget} ticks after hit ${i + 1}'s contact (attacker hitstop ${s.hitstopAttacker} + frames from contact to the cancel + hit ${i + 2}'s startup); gate the cancel with on_hit and keep the window ≥ 13 f after the contact for hit confirm`,
    });
  }
  if (resolved.profile.route?.requireTrueCombos) notes.push('every attack → attack link must be a TRUE COMBO (classifyLink), hitstop / damage / reaction must escalate to the last hit');
  return {
    profileId: resolved.profileId,
    weaponClass: resolved.profileClass,
    intensity: resolved.tuning.intensity,
    tempo: resolved.tuning.tempo,
    hits,
    links,
    route: resolved.profile.route,
    notes,
  };
}
