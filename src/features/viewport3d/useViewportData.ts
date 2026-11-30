import { useMemo } from 'react';
import type { CombatState } from '../../store/useCombatStore';
import { selectActiveEnemy, selectActiveMove, useCombatStore } from '../../store/useCombatStore';
import { findMove } from '../../lib/combatMath';
import type { WeaponArchetype } from '../../types/combat';
import { computeHitEvents, type HitEvent } from './hits';

/** Weapon that owns the active move (falls back to the active weapon). Stable store reference. */
export const selectMoveWeapon = (s: CombatState): WeaponArchetype | undefined =>
  findMove(s.project, s.project.activeMoveId)?.weapon ?? s.project.weapons.find((w) => w.id === s.project.activeWeaponId);

export function useMoveWeapon(): WeaponArchetype | undefined {
  return useCombatStore(selectMoveWeapon);
}

/** All hits the active move would land on the dummy (memoized on move / enemy / player). */
export function useHitEvents(): HitEvent[] {
  const move = useCombatStore(selectActiveMove);
  const enemy = useCombatStore(selectActiveEnemy);
  const player = useCombatStore((s) => s.project.player);
  return useMemo(() => (move ? computeHitEvents(move, { enemy, player }) : []), [move, enemy, player]);
}
