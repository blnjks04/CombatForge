/**
 * Profile lookup and resolution: which profile a weapon is held to, with which tuning, and the
 * effective (inherited + tuned) target ranges.
 *
 * - Built-in profiles (`default_light|medium|heavy`) always exist and are never stored.
 * - Stored profiles (`project.baseline.profiles`): `custom` (authored) or `reference` (imported
 *   measurements). A stored profile that `inherits` a weight class takes every metric it does not
 *   define from that default class (per role, per metric); without `inherits` an undefined metric is
 *   simply not checked.
 * - Weapon setting (`project.baseline.weapons[weaponId]`): profile id (absent / unknown = the default
 *   class of the weapon's category), intensity and tempo (absent = 1).
 */
import type {
  BaselineHitTargets,
  BaselineProfile,
  BaselineRole,
  BaselineWeaponSetting,
  BaselineWeightClass,
  CombatProject,
  WeaponArchetype,
} from '../../types/combat';
import { type BaselineTuning, clampIntensity, clampTempo, tuneProfile } from './adjust';
import { BASELINE_ROLES, CATEGORY_CLASS, DEFAULT_PROFILE_IDS, defaultProfile, defaultProfileClass, defaultProfiles } from './defaultTable';

/** Default weight class of a weapon (from its category). */
export function weaponClass(weapon: Pick<WeaponArchetype, 'category'>): BaselineWeightClass {
  return CATEGORY_CLASS[weapon.category] ?? 'medium';
}

/** Built-in profiles followed by the project's stored ones. */
export function listProfiles(project: Pick<CombatProject, 'baseline'>): BaselineProfile[] {
  return [...defaultProfiles(), ...(project.baseline?.profiles ?? []).map((p) => structuredClone(p))];
}

/** A profile by id (built-in or stored), as stored (not inherited / tuned), or null. */
export function findProfile(project: Pick<CombatProject, 'baseline'>, id: string): BaselineProfile | null {
  const cls = defaultProfileClass(id);
  if (cls) return defaultProfile(cls);
  const p = project.baseline?.profiles?.find((x) => x.id === id);
  return p ? structuredClone(p) : null;
}

/** `profile` with the metrics it leaves undefined filled from its `inherits` class (pure). */
export function mergeInherited(profile: BaselineProfile): BaselineProfile {
  if (!profile.inherits || profile.source === 'default') return structuredClone(profile);
  const base = defaultProfile(profile.inherits);
  const roles: BaselineProfile['roles'] = {};
  for (const role of BASELINE_ROLES) {
    const own = profile.roles[role];
    const inh = base.roles[role];
    if (!own && !inh) continue;
    roles[role] = { ...(inh ?? {}), ...(own ?? {}) } as BaselineHitTargets;
  }
  return { ...structuredClone(profile), roles, route: { ...(base.route ?? {}), ...(profile.route ?? {}) } };
}

export interface BaselineOverride {
  profileId?: string;
  intensity?: number;
  tempo?: number;
}

export interface ResolvedBaseline {
  weaponId: string | null;
  /** The profile actually used (an unknown stored id falls back to the weapon's default class). */
  profileId: string;
  profileName: string;
  source: BaselineProfile['source'];
  /** Default class of the weapon (category); medium without a weapon. */
  weaponClass: BaselineWeightClass;
  /** Class the profile stands for: a default profile's class, else its `inherits`, else the weapon class (plan recipe intensity). */
  profileClass: BaselineWeightClass;
  tuning: BaselineTuning;
  /** Inherited + tuned: the ranges the evaluator checks. */
  profile: BaselineProfile;
  /** Set when the requested / assigned profile id does not exist. */
  fallbackFrom?: string;
}

/** The stored setting of a weapon (empty object when none). */
export function weaponSetting(project: Pick<CombatProject, 'baseline'>, weaponId: string | null | undefined): BaselineWeaponSetting {
  return (weaponId && project.baseline?.weapons?.[weaponId]) || {};
}

/**
 * Effective baseline of a weapon: stored setting, then `override` on top (tool arguments). Without a
 * weapon (`weapon` null) the class defaults to medium unless the override names a profile.
 */
export function resolveBaseline(
  project: Pick<CombatProject, 'baseline'>,
  weapon: Pick<WeaponArchetype, 'id' | 'category'> | null | undefined,
  override: BaselineOverride = {},
): ResolvedBaseline {
  const setting = weaponSetting(project, weapon?.id);
  const cls = weapon ? weaponClass(weapon) : 'medium';
  const wanted = override.profileId ?? setting.profileId ?? DEFAULT_PROFILE_IDS[cls];
  let stored = findProfile(project, wanted);
  let fallbackFrom: string | undefined;
  if (!stored) {
    fallbackFrom = wanted;
    stored = defaultProfile(cls);
  }
  const tuning: BaselineTuning = {
    intensity: clampIntensity(override.intensity ?? setting.intensity ?? 1),
    tempo: clampTempo(override.tempo ?? setting.tempo ?? 1),
  };
  const profile = tuneProfile(mergeInherited(stored), tuning);
  const out: ResolvedBaseline = {
    weaponId: weapon?.id ?? null,
    profileId: stored.id,
    profileName: stored.name,
    source: stored.source,
    weaponClass: cls,
    profileClass: defaultProfileClass(stored.id) ?? stored.inherits ?? cls,
    tuning,
    profile,
  };
  if (fallbackFrom) out.fallbackFrom = fallbackFrom;
  return out;
}

/** The targets of one role in a resolved profile (null = the profile does not cover the role). */
export function roleTargets(resolved: ResolvedBaseline, role: BaselineRole): BaselineHitTargets | null {
  return resolved.profile.roles[role] ?? null;
}
