/**
 * The editing rules of `useCombatStore`, as pure functions on a project draft (use them inside
 * `session.mutate`). They mirror the store action of the same name line for line, so an edit made through the MCP
 * server produces the project the web UI would produce; `editRules.test.ts` runs both and compares.
 *
 * Kept here instead of calling the store because the store is a browser singleton (autosave, toasts, playback and
 * selection UI state, wall-clock undo coalescing). What is NOT mirrored: UI-only state (current frame, selected
 * window / hitbox, active route), which is not part of the project.
 */
import type { ComboInput, ComboLink, ComboRoute, CombatProject, EnemyProfile, MoveData, WeaponArchetype } from '../types/combat';
import { cloneMoveWithNewIds, cloneWeaponWithNewIds, createComboLink, createEnemy, createMove, createRoute, createWeapon } from '../lib/factories';
import { createId } from '../lib/id';
import { findEnemy, findMove, findWeapon } from '../lib/combatMath';
import { current, isDraft } from 'immer';

/** A plain (non-proxy) copy of a draft value, so `structuredClone` / the clone factories can read it. */
const plain = <T>(v: T): T => (isDraft(v) ? (current(v as never) as T) : v);

export function draftMove(d: CombatProject, moveId: string): MoveData | undefined {
  for (const w of d.weapons) {
    const m = w.moves.find((x) => x.id === moveId);
    if (m) return m;
  }
  return undefined;
}

export function draftWeapon(d: CombatProject, weaponId: string): WeaponArchetype | undefined {
  return d.weapons.find((w) => w.id === weaponId);
}

/** Object.assign that deletes keys whose patch value is `undefined` (the store's `assignPatch`). */
export function assignPatch(target: object, patch: object): void {
  const t = target as Record<string, unknown>;
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete t[k];
    else t[k] = v;
  }
}

// ----------------------------------------------------------------------------- weapons

/** store.addWeapon: a new weapon (default: one "Light Attack 1" move), selected. */
export function addWeapon(d: CombatProject, partial?: Partial<WeaponArchetype>): WeaponArchetype {
  const weapon = createWeapon(partial);
  d.weapons.push(weapon);
  d.activeWeaponId = weapon.id;
  d.activeMoveId = weapon.moves[0]?.id ?? null;
  return weapon;
}

/** store.duplicateWeapon: deep copy with fresh ids (internal links / routes remapped) right after the source, selected. */
export function duplicateWeapon(d: CombatProject, weaponId: string): WeaponArchetype | null {
  const src = findWeapon(d, weaponId);
  if (!src) return null;
  const copy = cloneWeaponWithNewIds(plain(src));
  const idx = d.weapons.findIndex((w) => w.id === weaponId);
  d.weapons.splice(idx + 1, 0, copy);
  d.activeWeaponId = copy.id;
  d.activeMoveId = copy.moves[0]?.id ?? null;
  return copy;
}

/** store.removeWeapon: refuses the last weapon. */
export function removeWeapon(d: CombatProject, weaponId: string): boolean {
  if (d.weapons.length <= 1 || !findWeapon(d, weaponId)) return false;
  d.weapons = d.weapons.filter((w) => w.id !== weaponId);
  if (d.activeWeaponId === weaponId) {
    d.activeWeaponId = d.weapons[0]?.id ?? null;
    d.activeMoveId = d.weapons[0]?.moves[0]?.id ?? null;
  }
  return true;
}

// ----------------------------------------------------------------------------- moves

/** The move store.addMove(weaponId, partial) would create: the default attack, "New Attack N", a free graph slot. */
export function newMoveFor(weapon: WeaponArchetype, partial?: Partial<MoveData>): MoveData {
  const n = weapon.moves.length;
  return createMove({
    name: `New Attack ${n + 1}`,
    graphPosition: { x: 40 + (n % 4) * 240, y: 60 + Math.floor(n / 4) * 160 },
    ...partial,
  });
}

/** store.addMove: appends `move` to the weapon and selects it. */
export function addMove(d: CombatProject, weaponId: string, move: MoveData): boolean {
  const w = draftWeapon(d, weaponId);
  if (!w) return false;
  w.moves.push(move);
  d.activeWeaponId = weaponId;
  d.activeMoveId = move.id;
  return true;
}

/** store.duplicateMove: copy with fresh ids right after the source, selected. Returns the copy. */
export function duplicateMove(d: CombatProject, moveId: string): MoveData | null {
  const found = findMove(d, moveId);
  if (!found) return null;
  const copy = cloneMoveWithNewIds(plain(found.move));
  if (copy.graphPosition === undefined) delete copy.graphPosition;
  const w = draftWeapon(d, found.weapon.id);
  if (!w) return null;
  const idx = w.moves.findIndex((m) => m.id === moveId);
  w.moves.splice(idx + 1, 0, copy);
  d.activeWeaponId = w.id;
  d.activeMoveId = copy.id;
  return copy;
}

export interface RemoveMoveReport {
  removed: boolean;
  /** Links (in the same weapon) that pointed at the move and were removed: `sourceMoveId/linkId`. */
  linksRemoved: string[];
  /** Routes the move was taken out of. */
  routesChanged: string[];
}

/** store.removeMove: also removes links to it from the weapon's moves and drops it from the weapon's routes. */
export function removeMove(d: CombatProject, moveId: string): RemoveMoveReport {
  const found = findMove(d, moveId);
  if (!found) return { removed: false, linksRemoved: [], routesChanged: [] };
  const w = draftWeapon(d, found.weapon.id)!;
  const idx = w.moves.findIndex((m) => m.id === moveId);
  w.moves.splice(idx, 1);
  const linksRemoved: string[] = [];
  for (const m of w.moves) {
    for (const l of m.nextCombos) if (l.targetMoveId === moveId) linksRemoved.push(`${m.id}/${l.id}`);
    m.nextCombos = m.nextCombos.filter((l) => l.targetMoveId !== moveId);
  }
  const routesChanged: string[] = [];
  for (const r of w.comboRoutes) {
    if (r.moveIds.includes(moveId)) routesChanged.push(r.id);
    r.moveIds = r.moveIds.filter((id) => id !== moveId);
  }
  if (d.activeMoveId === moveId) d.activeMoveId = w.moves[Math.min(idx, w.moves.length - 1)]?.id ?? null;
  return { removed: true, linksRemoved, routesChanged };
}

/** store.replaceMove: whole move replaced in place, id kept. */
export function replaceMove(d: CombatProject, moveId: string, next: MoveData): boolean {
  for (const w of d.weapons) {
    const idx = w.moves.findIndex((m) => m.id === moveId);
    if (idx >= 0) {
      w.moves[idx] = { ...next, id: moveId };
      return true;
    }
  }
  return false;
}

/** store.removeHitbox: also drops cue `hitboxId` filters pointing at it. Returns the cue ids that lost their filter. */
export function removeHitbox(move: MoveData, hitboxId: string): string[] {
  move.hitboxes = move.hitboxes.filter((h) => h.id !== hitboxId);
  const cleaned: string[] = [];
  for (const c of move.feedbackCues ?? []) {
    if (c.hitboxId === hitboxId) {
      delete c.hitboxId;
      cleaned.push(c.id);
    }
  }
  return cleaned;
}

// ----------------------------------------------------------------------------- links & routes

/** store.addComboLink: null when either move is missing or a link with the same target + input exists. */
export function addComboLink(d: CombatProject, sourceMoveId: string, targetMoveId: string, input: ComboInput = 'light', cancelFrame?: number): ComboLink | null {
  const src = findMove(d, sourceMoveId);
  const dst = findMove(d, targetMoveId);
  if (!src || !dst) return null;
  if (src.move.nextCombos.some((l) => l.targetMoveId === targetMoveId && l.input === input)) return null;
  const link = createComboLink(targetMoveId, input, cancelFrame);
  draftMove(d, sourceMoveId)!.nextCombos.push(link);
  return link;
}

export function removeComboLink(d: CombatProject, sourceMoveId: string, linkId: string): boolean {
  const m = draftMove(d, sourceMoveId);
  if (!m || !m.nextCombos.some((l) => l.id === linkId)) return false;
  m.nextCombos = m.nextCombos.filter((l) => l.id !== linkId);
  return true;
}

export function addRoute(d: CombatProject, weaponId: string, name: string, moveIds: string[]): ComboRoute | null {
  const w = draftWeapon(d, weaponId);
  if (!w) return null;
  const route = createRoute(name, moveIds);
  w.comboRoutes.push(route);
  return route;
}

export function removeRoute(d: CombatProject, weaponId: string, routeId: string): boolean {
  const w = draftWeapon(d, weaponId);
  if (!w || !w.comboRoutes.some((r) => r.id === routeId)) return false;
  w.comboRoutes = w.comboRoutes.filter((r) => r.id !== routeId);
  return true;
}

// ----------------------------------------------------------------------------- enemies

/** store.addEnemy: "Enemy N" by default, selected. */
export function addEnemy(d: CombatProject, partial?: Partial<EnemyProfile>): EnemyProfile {
  const enemy = createEnemy({ name: `Enemy ${d.enemies.length + 1}`, ...partial });
  d.enemies.push(enemy);
  d.activeEnemyId = enemy.id;
  return enemy;
}

/** store.duplicateEnemy: copy right after the source with fresh pattern / hurtbox ids, selected. */
export function duplicateEnemy(d: CombatProject, enemyId: string): EnemyProfile | null {
  const src = findEnemy(d, enemyId);
  if (!src) return null;
  const copy: EnemyProfile = { ...structuredClone(plain(src)), id: createId('enm'), name: `${src.name} (Copy)` };
  if (copy.patterns) copy.patterns = copy.patterns.map((p) => ({ ...p, id: createId('pat') }));
  if (copy.hurtboxes) copy.hurtboxes = copy.hurtboxes.map((h) => ({ ...h, id: createId('hurt') }));
  const idx = d.enemies.findIndex((e) => e.id === enemyId);
  d.enemies.splice(idx + 1, 0, copy);
  d.activeEnemyId = copy.id;
  return copy;
}

/** store.removeEnemy: refuses the last enemy. */
export function removeEnemy(d: CombatProject, enemyId: string): boolean {
  if (d.enemies.length <= 1 || !findEnemy(d, enemyId)) return false;
  d.enemies = d.enemies.filter((e) => e.id !== enemyId);
  if (d.activeEnemyId === enemyId) d.activeEnemyId = d.enemies[0]?.id ?? null;
  return true;
}
