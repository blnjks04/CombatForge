import { useMemo } from 'react';
import type { CombatState } from '../../store/useCombatStore';
import { selectActiveEnemy, selectActiveMove, useCombatStore } from '../../store/useCombatStore';
import type { DamageContext } from '../../lib/combatMath';
import { findMove } from '../../lib/combatMath';
import type { MoveData, WeaponArchetype } from '../../types/combat';
import { computeHitEvents, type HitEvent } from './hits';
import { createAttachFrames } from './attachSampler';
import { type ModelState, useModelStore } from './modelStore';
import { withRootMotion } from './rootMotionFrame';
import { useViewportUi } from './viewStore';

/** Weapon that owns the active move (falls back to the active weapon). Stable store reference. */
export const selectMoveWeapon = (s: CombatState): WeaponArchetype | undefined =>
  findMove(s.project, s.project.activeMoveId)?.weapon ?? s.project.weapons.find((w) => w.id === s.project.activeWeaponId);

export function useMoveWeapon(): WeaponArchetype | undefined {
  return useCombatStore(selectMoveWeapon);
}

type Rig = Pick<ModelState, 'mode' | 'model' | 'activeClipName'>;

interface HitKey {
  move: MoveData;
  enemy: DamageContext['enemy'];
  player: DamageContext['player'];
  mode: Rig['mode'];
  model: Rig['model'];
  activeClipName: Rig['activeClipName'];
  rootMotion: boolean;
}

// Single-entry cache shared by every consumer (HUD, dummy, popups, camera shake): the hit scan of
// a root-motion move samples every frame, so it is computed once per input change, not per hook.
let cached: { key: HitKey; events: HitEvent[] } | null = null;

const sameKey = (a: HitKey, b: HitKey) =>
  a.move === b.move &&
  a.enemy === b.enemy &&
  a.player === b.player &&
  a.mode === b.mode &&
  a.model === b.model &&
  a.activeClipName === b.activeClipName &&
  a.rootMotion === b.rootMotion;

/**
 * Hits of `move` on the training dummy in WORLD space: bone / socket attached hitboxes are tested
 * frame by frame where the viewport draws them, and (when `rootMotion`) every hitbox is moved by
 * the move's root motion of that frame, exactly like CharacterRoot moves it on screen.
 */
export function getViewportHitEvents(move: MoveData, ctx: DamageContext, rig: Rig, rootMotion: boolean): HitEvent[] {
  const key: HitKey = { move, enemy: ctx.enemy, player: ctx.player, mode: rig.mode, model: rig.model, activeClipName: rig.activeClipName, rootMotion };
  if (cached && sameKey(cached.key, key)) return cached.events;
  const frames = withRootMotion(move, createAttachFrames(move, rig), rootMotion);
  const events = computeHitEvents(move, ctx, undefined, frames);
  cached = { key, events };
  return events;
}

/**
 * All hits the active move would land on the dummy (memoized on move / enemy / player / rig /
 * root-motion toggle). Root motion moves the hitboxes with the character (CharacterRoot).
 */
export function useHitEvents(): HitEvent[] {
  const move = useCombatStore(selectActiveMove);
  const enemy = useCombatStore(selectActiveEnemy);
  const player = useCombatStore((s) => s.project.player);
  const mode = useModelStore((s) => s.mode);
  const model = useModelStore((s) => s.model);
  const activeClipName = useModelStore((s) => s.activeClipName);
  const rootMotion = useViewportUi((s) => s.showRootMotion);
  return useMemo(
    () => (move ? getViewportHitEvents(move, { enemy, player }, { mode, model, activeClipName }, rootMotion) : []),
    [move, enemy, player, mode, model, activeClipName, rootMotion],
  );
}
