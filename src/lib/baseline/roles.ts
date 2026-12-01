/**
 * Which role a move plays (opener / followup / heavy / launcher / finisher / multi), so the evaluator
 * knows which row of the profile to hold it to. One role per move, the same in every route, decided by
 * the first rule that applies:
 *
 * 1. `explicit` — `project.baseline.moveRoles[moveId]` (the designer / agent said so).
 * 2. `movement` — the move cannot hit (dodge, step, parry): no role, nothing to check.
 * 3. `name` — "launch / rising / uppercut / 띄우기" → launcher; "finish / ender / breaker / 마무리" →
 *    finisher; the Lab checklist's heavy words ("heavy / charge / slam / smash / 강공 …") → heavy.
 * 4. `multi` — two or more predicted contacts (several hitboxes landing in one execution).
 * 5. `route` — positions in the weapon's combo routes, attacks only (movement steps are skipped):
 *    first → opener, middle → followup, last → finisher; the most frequent wins (tie: followup,
 *    then opener). Routes with a single attack do not vote.
 * 6. `damage` — the checklist's damage rule (`attackWeight`): ≥ 1.4× the weapon's median → heavy,
 *    ≤ 0.8× → opener, else followup.
 */
import type { BaselineRole, CombatProject, MoveData, WeaponArchetype } from '../../types/combat';
import { attackWeight, isAttack } from '../../features/lab/labMetrics';
import { predictContacts } from '../feelTimeline';

export type RoleSource = 'explicit' | 'movement' | 'name' | 'multi' | 'route' | 'damage';

export interface InferredRole {
  /** null = the move cannot hit (movement / cancel move). */
  role: BaselineRole | null;
  source: RoleSource;
}

const LAUNCH_RE = /launch|rising|uppercut|띄우|띄워|런처/i;
const FINISH_RE = /finish|ender|breaker|마무리|피니시/i;

export const ROLE_LABEL: Record<BaselineRole, string> = {
  opener: 'Opener',
  followup: 'Follow-up',
  heavy: 'Heavy',
  launcher: 'Launcher',
  finisher: 'Finisher',
  multi: 'Multi-hit',
};

/** Role vote of the weapon's routes: positions of `moveId` among each route's attacks. */
function routeVote(weapon: WeaponArchetype, moveId: string): BaselineRole | null {
  const byId = new Map(weapon.moves.map((m) => [m.id, m]));
  let first = 0;
  let middle = 0;
  let last = 0;
  for (const route of weapon.comboRoutes) {
    const attacks = route.moveIds.filter((id) => {
      const m = byId.get(id);
      return !!m && isAttack(m);
    });
    if (attacks.length < 2) continue;
    attacks.forEach((id, i) => {
      if (id !== moveId) return;
      if (i === 0) first++;
      else if (i === attacks.length - 1) last++;
      else middle++;
    });
  }
  const best = Math.max(first, middle, last);
  if (best === 0) return null;
  if (middle === best) return 'followup';
  if (first === best) return 'opener';
  return 'finisher';
}

/** The role of `move` inside `weapon` (see the file header). */
export function inferMoveRole(weapon: WeaponArchetype | undefined, move: MoveData, moveRoles?: Readonly<Record<string, BaselineRole>> | null): InferredRole {
  const explicit = moveRoles?.[move.id];
  if (explicit) return { role: explicit, source: 'explicit' };
  if (!isAttack(move)) return { role: null, source: 'movement' };
  if (LAUNCH_RE.test(move.name)) return { role: 'launcher', source: 'name' };
  if (FINISH_RE.test(move.name)) return { role: 'finisher', source: 'name' };
  if (attackWeight(move, []) === 'heavy') return { role: 'heavy', source: 'name' };
  if (predictContacts(move).length >= 2) return { role: 'multi', source: 'multi' };
  const voted = weapon ? routeVote(weapon, move.id) : null;
  if (voted) return { role: voted, source: 'route' };
  const w = attackWeight(move, weapon?.moves ?? []);
  return { role: w === 'heavy' ? 'heavy' : w === 'light' ? 'opener' : 'followup', source: 'damage' };
}

/** Same, looked up in a project (roles from `project.baseline.moveRoles`). */
export function inferProjectMoveRole(project: CombatProject, weapon: WeaponArchetype | undefined, move: MoveData): InferredRole {
  return inferMoveRole(weapon, move, project.baseline?.moveRoles);
}
