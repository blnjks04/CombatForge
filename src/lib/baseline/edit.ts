/**
 * Edits of `project.baseline`, written as mutations of a draft project so the store (immer
 * `commit`) and the MCP tools (`session.mutate`) apply exactly the same change. Every edit prunes
 * what it leaves empty (an empty weapon setting, an empty map, an empty `baseline`), so "nothing
 * assigned" is always the absent field.
 */
import type { BaselineProfile, BaselineRole, BaselineSettings, BaselineWeaponSetting, CombatProject } from '../../types/combat';
import { clampIntensity, clampTempo } from './adjust';
import { normBaseline } from './sanitize';

/** `null` removes the key (back to the default), `undefined` leaves it as it is. */
export interface WeaponBaselinePatch {
  profileId?: string | null;
  intensity?: number | null;
  tempo?: number | null;
}

function ensure(d: CombatProject): BaselineSettings {
  if (!d.baseline) d.baseline = {};
  return d.baseline;
}

/** Removes empty containers; deletes `baseline` when nothing is left. */
export function pruneBaseline(d: CombatProject): void {
  const b = d.baseline;
  if (!b) return;
  if (b.weapons) {
    for (const [id, s] of Object.entries(b.weapons)) if (!s || Object.keys(s).length === 0) delete b.weapons[id];
    if (Object.keys(b.weapons).length === 0) delete b.weapons;
  }
  if (b.moveRoles && Object.keys(b.moveRoles).length === 0) delete b.moveRoles;
  if (b.profiles && b.profiles.length === 0) delete b.profiles;
  if (Object.keys(b).length === 0) delete d.baseline;
}

/** Sets / clears the profile, intensity and tempo of a weapon (values clamped like the sanitizer). */
export function setWeaponBaseline(d: CombatProject, weaponId: string, patch: WeaponBaselinePatch): void {
  const b = ensure(d);
  if (!b.weapons) b.weapons = {};
  const cur: BaselineWeaponSetting = { ...(b.weapons[weaponId] ?? {}) };
  if (patch.profileId === null) delete cur.profileId;
  else if (patch.profileId !== undefined) cur.profileId = patch.profileId;
  if (patch.intensity === null) delete cur.intensity;
  else if (patch.intensity !== undefined) cur.intensity = clampIntensity(patch.intensity);
  if (patch.tempo === null) delete cur.tempo;
  else if (patch.tempo !== undefined) cur.tempo = clampTempo(patch.tempo);
  // keep the key order of the sanitizer (round trips compare deep-equal anyway)
  const ordered: BaselineWeaponSetting = {};
  if (cur.profileId !== undefined) ordered.profileId = cur.profileId;
  if (cur.intensity !== undefined && cur.intensity !== 1) ordered.intensity = cur.intensity;
  if (cur.tempo !== undefined && cur.tempo !== 1) ordered.tempo = cur.tempo;
  b.weapons[weaponId] = ordered;
  pruneBaseline(d);
}

/** Sets the role of a move (`null` = infer it again). */
export function setMoveRole(d: CombatProject, moveId: string, role: BaselineRole | null): void {
  const b = ensure(d);
  if (!b.moveRoles) b.moveRoles = {};
  if (role === null) delete b.moveRoles[moveId];
  else b.moveRoles[moveId] = role;
  pruneBaseline(d);
}

/** Adds or replaces (same id) a stored profile; it goes through the file sanitizer first. Returns the stored copy. */
export function upsertProfile(d: CombatProject, profile: BaselineProfile): BaselineProfile {
  const clean = normBaseline({ profiles: [profile] })?.profiles?.[0];
  if (!clean) throw new Error(`invalid profile (id must be set and must not be a default id): ${profile.id}`);
  const b = ensure(d);
  if (!b.profiles) b.profiles = [];
  const i = b.profiles.findIndex((p) => p.id === clean.id);
  if (i >= 0) b.profiles[i] = clean;
  else b.profiles.push(clean);
  return clean;
}

/** Removes a stored profile and every weapon assignment pointing at it. Returns false when absent. */
export function removeProfile(d: CombatProject, profileId: string): boolean {
  const b = d.baseline;
  const i = b?.profiles?.findIndex((p) => p.id === profileId) ?? -1;
  if (!b || i < 0) return false;
  b.profiles!.splice(i, 1);
  for (const s of Object.values(b.weapons ?? {})) if (s.profileId === profileId) delete s.profileId;
  pruneBaseline(d);
  return true;
}
