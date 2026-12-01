/**
 * Lookups shared by the tool modules: find an entity by id or throw a `ToolError` that tells the caller what to do.
 * Other workers' tool modules may use these too (they only depend on the toolkit contract).
 */
import type { CombatProject, EnemyProfile, MoveData, WeaponArchetype } from '../types/combat';
import { findEnemy, findMove, findWeapon } from '../lib/combatMath';
import { getDefaultRoute } from '../features/simulator/simEngine';
import { ToolError, type ToolContext } from './toolkit';

const listIds = (ids: string[], max = 12) => (ids.length > max ? `${ids.slice(0, max).join(', ')}, … (${ids.length})` : ids.join(', ') || '(none)');

export function requireWeapon(project: CombatProject, weaponId: string | undefined | null): WeaponArchetype {
  const id = weaponId ?? project.activeWeaponId;
  const w = findWeapon(project, id) ?? (weaponId ? undefined : project.weapons[0]);
  if (!w) throw new ToolError('not_found', `Weapon "${weaponId}" does not exist. Weapons: ${listIds(project.weapons.map((x) => x.id))}. Call project_summary for ids.`);
  return w;
}

export function requireMove(project: CombatProject, moveId: string): { weapon: WeaponArchetype; move: MoveData } {
  const found = findMove(project, moveId);
  if (!found) {
    const ids = project.weapons.flatMap((w) => w.moves.map((m) => m.id));
    throw new ToolError('not_found', `Move "${moveId}" does not exist. Moves: ${listIds(ids)}. Call project_summary for ids.`);
  }
  return found;
}

export function requireEnemy(project: CombatProject, enemyId: string | undefined | null): EnemyProfile {
  const id = enemyId ?? project.activeEnemyId;
  const e = findEnemy(project, id) ?? (enemyId ? undefined : project.enemies[0]);
  if (!e) throw new ToolError('not_found', `Enemy "${enemyId}" does not exist. Enemies: ${listIds(project.enemies.map((x) => x.id))}.`);
  return e;
}

/** Route move ids: an explicit list, a route id, or the Balance Sim tab's default (first route, else every move). */
export function resolveRouteMoveIds(
  weapon: WeaponArchetype,
  opts: { routeId?: string; moveIds?: string[] },
): { routeId: string | null; name: string; moveIds: string[] } {
  if (opts.moveIds && opts.moveIds.length) return { routeId: null, name: 'custom', moveIds: [...opts.moveIds] };
  if (opts.routeId) {
    const r = weapon.comboRoutes.find((x) => x.id === opts.routeId);
    if (!r) throw new ToolError('not_found', `Route "${opts.routeId}" is not a route of weapon ${weapon.id}. Routes: ${listIds(weapon.comboRoutes.map((x) => x.id))}.`);
    return { routeId: r.id, name: r.name, moveIds: [...r.moveIds] };
  }
  // the Balance Sim tab's default: the weapon's first route (the store's activeRouteId default), else every move
  const first = weapon.comboRoutes[0];
  if (first) return { routeId: first.id, name: first.name, moveIds: [...first.moveIds] };
  return { routeId: null, name: 'All moves (default loop)', moveIds: getDefaultRoute(weapon) };
}

/** Echo of the session state every mutating tool returns. */
export function revisionOf(ctx: ToolContext): { revision: number } {
  return { revision: ctx.session.revision };
}
