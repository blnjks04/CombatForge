/**
 * The default baseline table: target ranges per weapon weight class and per role (60 Hz frames,
 * meters, authored cue intensity). It is the reference an AI agent tunes toward when nobody has
 * given it measured values of a reference game (`reference.ts` builds a profile from those).
 *
 * Where the numbers come from
 * - 60 fps action-game frame data. A hit inside ~12 frames (200 ms) of the press cannot be reacted
 *   to and reads as snappy; the median human visual reaction is ~13 frames (DEFAULT_HUMAN_REACTION_FRAMES,
 *   also the hit-confirm minimum below). Souls-like light attacks sit around 10–20 frames of startup,
 *   heavies 25–45; dagger-like weapons 5–10. Total length ≈ startup + 1–2× recovery.
 * - The six feel recipes (`features/inspector/feelRecipes.ts`) and the Feel Showcase preset they
 *   were taken from: role ↔ recipe = opener ↔ light, followup ↔ medium, heavy, launcher, finisher,
 *   multi. A recipe applied at the class's recipe intensity (`CLASS_RECIPE_INTENSITY`: light 0.75,
 *   medium 1, heavy 1.25) lands inside its role's hitstop / hit shake / knockback / reaction /
 *   advantage ranges (pinned by `baseline.test.ts`). The on-hit advantage minimum of every role IS
 *   the recipe's `onHitAdvantage` (+1 / +2 / +3 / +5 / +7 / +1), measured the way the recipe
 *   measures it (after the earliest cancel, outright for launcher / finisher).
 * - The Lab checklist (`features/lab/checklist.ts`): active ≥ 2 frames (`active_too_short_30fps`),
 *   hitstop of light-string hits ≤ 12 f (`light_long_hitstop`, also under intensity), heavy hits
 *   always stop (`heavy_no_hitstop`; the checklist's 8 f fix is inside the medium heavy range), hit
 *   confirm ≥ human reaction (`hit_confirm_tight`), never minus on hit (`minus_on_hit`), impact cues
 *   on on_hit (`impact_on_frame_trigger`), a swing cue before the contact (`slow_startup_no_anticipation`),
 *   escalating hitstop along a route (`flat_hitstop_rhythm`).
 * - The presets: the medium table is the Feel Showcase longsword (every v3 move passes); the frame
 *   data / hitstop ranges of the light / medium / heavy class contain the hand-tuned twin daggers,
 *   katana and greatsword of the Soulslike Sample (those are pre-v3: their v3 metrics report
 *   "missing", see the report in `baseline.test.ts`).
 *
 * The widths are deliberate: about ±40 % around the hand-tuned values for frame data (an agent that
 * aims at the middle never oscillates across a bound), tighter for the numbers that decide whether a
 * hit reads at all (hitstop, advantage minimum, hit confirm).
 *
 * There is no fourth "colossal" class: a heavier-than-greatsword feel is the heavy class with
 * intensity > 1 and tempo < 1 (`adjust.ts`), which keeps one table to defend instead of two.
 */
import type {
  BaselineHitTargets,
  BaselineProfile,
  BaselineRange,
  BaselineRole,
  BaselineRouteTargets,
  BaselineWeightClass,
  WeaponCategory,
} from '../../types/combat';
import { DEFAULT_HUMAN_REACTION_FRAMES } from '../feelDefaults';

export const BASELINE_ROLES: readonly BaselineRole[] = ['opener', 'followup', 'heavy', 'launcher', 'finisher', 'multi'];
export const BASELINE_WEIGHT_CLASSES: readonly BaselineWeightClass[] = ['light', 'medium', 'heavy'];

/** Feel recipe that writes a role's hit feel (feelRecipes.ts ids). */
export const ROLE_RECIPE: Record<BaselineRole, 'light' | 'medium' | 'heavy' | 'launcher' | 'finisher' | 'multi'> = {
  opener: 'light',
  followup: 'medium',
  heavy: 'heavy',
  launcher: 'launcher',
  finisher: 'finisher',
  multi: 'multi',
};

/** Recipe intensity that matches a weight class at baseline intensity 1 (recipes were tuned on a medium longsword). */
export const CLASS_RECIPE_INTENSITY: Record<BaselineWeightClass, number> = { light: 0.75, medium: 1, heavy: 1.25 };

/** Default class per weapon category. Spear / straight sword / katana / custom are medium. */
export const CATEGORY_CLASS: Record<WeaponCategory, BaselineWeightClass> = {
  twin_daggers: 'light',
  katana: 'medium',
  straight_sword: 'medium',
  spear: 'medium',
  custom: 'medium',
  greatsword: 'heavy',
};

export const DEFAULT_PROFILE_IDS: Record<BaselineWeightClass, string> = {
  light: 'default_light',
  medium: 'default_medium',
  heavy: 'default_heavy',
};

/** Hitstop cap of light-string roles (opener / followup / multi): the Lab checklist's `LIGHT_HITSTOP_MAX`. */
export const LIGHT_STRING_HITSTOP_CAP = 12;
/** Light-string roles: their hitstop max never exceeds the cap, whatever the intensity. */
export const LIGHT_STRING_ROLES: readonly BaselineRole[] = ['opener', 'followup', 'multi'];

const r = (min: number | null, max: number | null): BaselineRange => [min, max];

/** Frame data + stun + advantage of one role (the "time" half of the targets). */
interface TimeRow {
  startup: BaselineRange;
  active: BaselineRange;
  recovery: BaselineRange;
  total: BaselineRange;
  hitstun: BaselineRange;
  blockstun: BaselineRange;
  advantageOnBlock: BaselineRange;
}

/** Hitstop / knockback / shake (the "weight" half, scaled by intensity). */
interface WeightRow {
  hitstopAttacker: BaselineRange;
  hitstopVictim: BaselineRange;
  knockback: BaselineRange;
  hitShake: BaselineRange;
  /** Camera shake cue intensity (required for heavy / launcher / finisher). */
  cueShake?: BaselineRange;
}

/*
 * ---------------------------------------------------------------------------------- class-free rules
 *
 * advantageOnHit: min = the recipe target (light +1, medium +2, heavy +3, launcher +5, finisher +7,
 *   multi +1); max keeps the cancel from being absurdly early (a +35 cancel means the follow-up could
 *   start before the victim even left hitstop). Launcher / finisher are measured outright (no
 *   cancel): +5 is the air-chase window, +7 the knockdown get-up lead of the recipes.
 * reactionTypes: opener flinch only (a stagger on the first hit makes the string's escalation
 *   impossible), followup flinch / stagger, heavy stagger / knockdown, launcher launch, finisher
 *   stagger / launch / knockdown (the plan picks one), multi flinch / stagger (Whirl Slash).
 * hitConfirm: ≥ human reaction (13 f), open max. Only checked when an on_hit-gated follow-up exists.
 * hitstopSplit: victim ≥ attacker. A victim released before the attacker reacts while the blade is
 *   still frozen in it, which reads as a stutter; > 12 f of extra victim hold reads as lag.
 * cueSwing: every attack has an anticipation sound before the contact, 0.3..1 (recipes 0.5–0.8).
 * cueImpact: an on_hit impact sound, louder for heavier roles (recipes 0.6 / 0.75 / 1 / 0.8 / 1 / 0.55→0.85).
 * cueAccent: the finisher adds at least one screen-level accent on hit (flash, FOV kick, rumble, slow-mo).
 */
const ADV_HIT: Record<BaselineRole, BaselineRange> = {
  opener: r(1, 30),
  followup: r(2, 35),
  heavy: r(3, 35),
  launcher: r(5, 20),
  finisher: r(7, 30),
  multi: r(1, 30),
};
const REACTIONS: Record<BaselineRole, BaselineHitTargets['reactionTypes']> = {
  opener: ['flinch'],
  followup: ['flinch', 'stagger'],
  heavy: ['stagger', 'knockdown'],
  launcher: ['launch'],
  finisher: ['stagger', 'launch', 'knockdown'],
  multi: ['flinch', 'stagger'],
};
const CUE_IMPACT: Record<BaselineRole, BaselineRange> = {
  opener: r(0.4, 0.85),
  followup: r(0.5, 0.95),
  heavy: r(0.8, 1.3),
  launcher: r(0.6, 1.1),
  finisher: r(0.8, 1.3),
  multi: r(0.4, 1),
};

/*
 * ---------------------------------------------------------------------------------- per class
 * Each row: [startup] [active per hit] [recovery] [total] [hitstun] [blockstun] [adv on block].
 *
 * LIGHT (twin daggers, fists): openers under 12 f (cannot be reacted to), totals 20–46 f, short
 *   recoveries so even the block side is barely minus (−1 … −20). Stun ≈ 0.8× medium.
 * MEDIUM (katana, straight / long sword, spear): the Feel Showcase longsword: openers 10–16 f,
 *   heavies up to 36 f of windup, every attack minus on block (−2 … −36) as a souls-like expects.
 * HEAVY (greatsword): openers 14–26 f (a visible, readable windup), totals ≈ 1.6× medium, heavies
 *   up to 50 f; block disadvantage grows with the longer recoveries.
 */
const TIME: Record<BaselineWeightClass, Record<BaselineRole, TimeRow>> = {
  light: {
    opener: { startup: r(4, 12), active: r(2, 6), recovery: r(10, 28), total: r(20, 44), hitstun: r(8, 20), blockstun: r(5, 12), advantageOnBlock: r(-20, -1) },
    followup: { startup: r(4, 12), active: r(2, 6), recovery: r(10, 30), total: r(20, 46), hitstun: r(10, 24), blockstun: r(6, 13), advantageOnBlock: r(-22, -1) },
    heavy: { startup: r(10, 26), active: r(2, 7), recovery: r(18, 40), total: r(36, 70), hitstun: r(18, 40), blockstun: r(10, 20), advantageOnBlock: r(-30, -6) },
    launcher: { startup: r(6, 16), active: r(2, 6), recovery: r(14, 34), total: r(26, 56), hitstun: r(26, 50), blockstun: r(7, 15), advantageOnBlock: r(-26, -4) },
    finisher: { startup: r(6, 18), active: r(2, 7), recovery: r(16, 40), total: r(30, 64), hitstun: r(24, 60), blockstun: r(10, 22), advantageOnBlock: r(-30, -4) },
    multi: { startup: r(4, 14), active: r(2, 7), recovery: r(10, 32), total: r(20, 64), hitstun: r(8, 24), blockstun: r(5, 13), advantageOnBlock: r(-24, -1) },
  },
  medium: {
    opener: { startup: r(8, 18), active: r(2, 6), recovery: r(16, 34), total: r(28, 56), hitstun: r(10, 24), blockstun: r(6, 14), advantageOnBlock: r(-26, -2) },
    followup: { startup: r(8, 18), active: r(2, 6), recovery: r(18, 36), total: r(30, 58), hitstun: r(12, 32), blockstun: r(7, 16), advantageOnBlock: r(-28, -2) },
    heavy: { startup: r(10, 36), active: r(2, 7), recovery: r(26, 50), total: r(44, 90), hitstun: r(22, 45), blockstun: r(12, 24), advantageOnBlock: r(-36, -8) },
    launcher: { startup: r(10, 20), active: r(2, 6), recovery: r(24, 40), total: r(38, 64), hitstun: r(30, 60), blockstun: r(8, 18), advantageOnBlock: r(-32, -6) },
    finisher: { startup: r(10, 24), active: r(2, 7), recovery: r(26, 52), total: r(40, 80), hitstun: r(36, 70), blockstun: r(12, 26), advantageOnBlock: r(-36, -6) },
    multi: { startup: r(6, 18), active: r(2, 7), recovery: r(20, 40), total: r(34, 72), hitstun: r(12, 28), blockstun: r(6, 14), advantageOnBlock: r(-30, -2) },
  },
  heavy: {
    opener: { startup: r(14, 26), active: r(3, 8), recovery: r(26, 44), total: r(46, 74), hitstun: r(14, 32), blockstun: r(8, 17), advantageOnBlock: r(-34, -6) },
    followup: { startup: r(14, 28), active: r(3, 8), recovery: r(28, 48), total: r(48, 80), hitstun: r(16, 40), blockstun: r(9, 20), advantageOnBlock: r(-36, -6) },
    heavy: { startup: r(24, 50), active: r(3, 9), recovery: r(30, 56), total: r(64, 110), hitstun: r(26, 56), blockstun: r(14, 30), advantageOnBlock: r(-46, -12) },
    launcher: { startup: r(16, 30), active: r(3, 8), recovery: r(30, 50), total: r(52, 86), hitstun: r(34, 70), blockstun: r(10, 22), advantageOnBlock: r(-40, -10) },
    finisher: { startup: r(16, 34), active: r(3, 9), recovery: r(32, 56), total: r(56, 96), hitstun: r(40, 80), blockstun: r(14, 32), advantageOnBlock: r(-46, -10) },
    multi: { startup: r(14, 34), active: r(3, 8), recovery: r(28, 50), total: r(50, 96), hitstun: r(14, 36), blockstun: r(8, 17), advantageOnBlock: r(-40, -6) },
  },
};

/*
 * Hitstop (attacker / victim, resolved frames), knockback (m), hit shake (victim shake amplitude, m),
 * camera shake cue intensity. Medium = the recipe values ±~40 %; light ≈ ×0.75 and heavy ≈ ×1.25
 * (CLASS_RECIPE_INTENSITY). Light-string roles never exceed 12 f (checklist). The legacy samples
 * sit inside: daggers 2–5 f, katana 4–8 f (Riposte 14 f as a heavy), greatsword 7–13 f.
 */
const WEIGHT: Record<BaselineWeightClass, Record<BaselineRole, WeightRow>> = {
  light: {
    opener: { hitstopAttacker: r(2, 5), hitstopVictim: r(2, 6), knockback: r(0.05, 0.4), hitShake: r(0.005, 0.03) },
    followup: { hitstopAttacker: r(2, 6), hitstopVictim: r(2, 7), knockback: r(0.1, 0.5), hitShake: r(0.01, 0.05) },
    heavy: { hitstopAttacker: r(5, 10), hitstopVictim: r(6, 12), knockback: r(0.4, 1.2), hitShake: r(0.04, 0.1), cueShake: r(0.3, 0.75) },
    launcher: { hitstopAttacker: r(4, 8), hitstopVictim: r(5, 10), knockback: r(0.15, 0.6), hitShake: r(0.02, 0.06), cueShake: r(0.15, 0.45) },
    finisher: { hitstopAttacker: r(3, 9), hitstopVictim: r(4, 14), knockback: r(0.6, 2), hitShake: r(0.05, 0.12), cueShake: r(0.3, 0.9) },
    multi: { hitstopAttacker: r(1, 5), hitstopVictim: r(1, 6), knockback: r(0.05, 0.45), hitShake: r(0.005, 0.045) },
  },
  medium: {
    opener: { hitstopAttacker: r(3, 7), hitstopVictim: r(3, 8), knockback: r(0.1, 0.5), hitShake: r(0.01, 0.04) },
    followup: { hitstopAttacker: r(4, 10), hitstopVictim: r(4, 12), knockback: r(0.15, 0.7), hitShake: r(0.02, 0.07) },
    heavy: { hitstopAttacker: r(8, 14), hitstopVictim: r(8, 18), knockback: r(0.6, 1.6), hitShake: r(0.05, 0.14), cueShake: r(0.4, 1) },
    launcher: { hitstopAttacker: r(5, 10), hitstopVictim: r(6, 12), knockback: r(0.2, 0.8), hitShake: r(0.03, 0.08), cueShake: r(0.2, 0.6) },
    finisher: { hitstopAttacker: r(6, 12), hitstopVictim: r(6, 20), knockback: r(0.8, 2.5), hitShake: r(0.07, 0.16), cueShake: r(0.4, 1.2) },
    multi: { hitstopAttacker: r(2, 8), hitstopVictim: r(2, 10), knockback: r(0.1, 0.6), hitShake: r(0.01, 0.06) },
  },
  heavy: {
    opener: { hitstopAttacker: r(5, 10), hitstopVictim: r(5, 11), knockback: r(0.15, 0.6), hitShake: r(0.015, 0.05) },
    followup: { hitstopAttacker: r(6, 12), hitstopVictim: r(6, 12), knockback: r(0.2, 0.9), hitShake: r(0.025, 0.09) },
    heavy: { hitstopAttacker: r(10, 18), hitstopVictim: r(10, 22), knockback: r(0.8, 2.2), hitShake: r(0.07, 0.18), cueShake: r(0.5, 1.25) },
    launcher: { hitstopAttacker: r(7, 13), hitstopVictim: r(8, 15), knockback: r(0.3, 1), hitShake: r(0.04, 0.1), cueShake: r(0.25, 0.75) },
    finisher: { hitstopAttacker: r(8, 16), hitstopVictim: r(10, 24), knockback: r(1.2, 3.2), hitShake: r(0.09, 0.2), cueShake: r(0.5, 1.5) },
    multi: { hitstopAttacker: r(4, 12), hitstopVictim: r(4, 12), knockback: r(0.15, 0.8), hitShake: r(0.015, 0.08) },
  },
};

/** Extra real ticks a slow-mo accent may add on top of frames + hitstop (finisher / heavy). */
const SLOW_MO_ALLOWANCE = 24;
/** Contacts a multi-hit move's real-time max allows for. */
const MULTI_HITS_ALLOWANCE = 4;

/**
 * Real length (ticks incl. hitstop and slow-mo) = total frames + attacker stop (+ slow-mo for the
 * big hits), derived from the rows above so the two can never disagree.
 */
function realTicksRange(role: BaselineRole, t: TimeRow, w: WeightRow): BaselineRange {
  const hits = role === 'multi' ? MULTI_HITS_ALLOWANCE : 1;
  const slow = role === 'finisher' || role === 'heavy' ? SLOW_MO_ALLOWANCE : 0;
  return [(t.total[0] ?? 0) + (w.hitstopAttacker[0] ?? 0), (t.total[1] ?? 0) + (w.hitstopAttacker[1] ?? 0) * hits + slow];
}

function hitTargets(cls: BaselineWeightClass, role: BaselineRole): BaselineHitTargets {
  const t = TIME[cls][role];
  const w = WEIGHT[cls][role];
  const out: BaselineHitTargets = {
    startup: t.startup,
    active: t.active,
    recovery: t.recovery,
    total: t.total,
    hitstopAttacker: w.hitstopAttacker,
    hitstopVictim: w.hitstopVictim,
    hitstopSplit: r(0, 12),
    hitstun: t.hitstun,
    blockstun: t.blockstun,
    advantageOnHit: ADV_HIT[role],
    advantageOnBlock: t.advantageOnBlock,
    hitConfirm: r(DEFAULT_HUMAN_REACTION_FRAMES, null),
    knockback: w.knockback,
    reactionTypes: [...(REACTIONS[role] ?? [])],
    realTicks: realTicksRange(role, t, w),
    hitShake: w.hitShake,
    cueSwing: r(0.3, 1),
    cueImpact: CUE_IMPACT[role],
  };
  if (w.cueShake) out.cueShake = w.cueShake;
  if (role === 'finisher') out.cueAccent = r(1, null);
  return out;
}

/*
 * Route targets: the last attack stops longer than the first (rise ≥ 1 tick) and at least as long
 * as any earlier one (checklist `flat_hitstop_rhythm`), deals at least the first attack's damage,
 * and a heavy / launcher / finisher ender reacts at least as hard as any earlier hit. Every attack →
 * attack link is a TRUE COMBO on hit (the Feel Showcase routes are). Real time per attack: the
 * cancel points cut most steps, so a light string runs ~14–40 ticks per attack, a greatsword one
 * ~30–80 (the finisher plays out fully).
 */
const ROUTE_TICKS: Record<BaselineWeightClass, BaselineRange> = {
  light: r(14, 40),
  medium: r(20, 60),
  heavy: r(30, 80),
};

function routeTargets(cls: BaselineWeightClass): BaselineRouteTargets {
  return {
    hitstopRise: r(1, null),
    hitstopPeak: r(0, null),
    damageRise: r(1, null),
    reactionPeak: r(0, null),
    requireTrueCombos: true,
    ticksPerAttack: ROUTE_TICKS[cls],
  };
}

const CLASS_LABEL: Record<BaselineWeightClass, string> = { light: 'Light weapons', medium: 'Medium weapons', heavy: 'Heavy weapons' };
const CLASS_DESCRIPTION: Record<BaselineWeightClass, string> = {
  light: '단검·격투류: 12f 안의 빠른 시동, 짧은 히트스톱(2–6f), 연타 위주.',
  medium: '카타나·장검·창: Feel Showcase 장검 기준. 시동 8–18f, 히트스톱 3–12f, 가드 시 불리.',
  heavy: '대검류: 읽히는 예비 동작(14–26f), 긴 히트스톱(5–18f)과 큰 넉백.',
};

/** The built-in profile of a weight class (a fresh copy). */
export function defaultProfile(cls: BaselineWeightClass): BaselineProfile {
  const roles: BaselineProfile['roles'] = {};
  for (const role of BASELINE_ROLES) roles[role] = hitTargets(cls, role);
  return {
    id: DEFAULT_PROFILE_IDS[cls],
    name: CLASS_LABEL[cls],
    source: 'default',
    description: CLASS_DESCRIPTION[cls],
    roles,
    route: routeTargets(cls),
  };
}

/** Every built-in profile (light, medium, heavy). */
export function defaultProfiles(): BaselineProfile[] {
  return BASELINE_WEIGHT_CLASSES.map(defaultProfile);
}

/** The weight class of a default profile id, else null. */
export function defaultProfileClass(id: string): BaselineWeightClass | null {
  return BASELINE_WEIGHT_CLASSES.find((c) => DEFAULT_PROFILE_IDS[c] === id) ?? null;
}
