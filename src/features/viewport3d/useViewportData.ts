import { useMemo } from 'react';
import type { CombatState } from '../../store/useCombatStore';
import { selectActiveEnemy, selectActiveMove, useCombatStore } from '../../store/useCombatStore';
import { useLabStore } from '../../store/useLabStore';
import type { DamageContext } from '../../lib/combatMath';
import { findMove } from '../../lib/combatMath';
import type { EnemyProfile, MoveData, WeaponArchetype } from '../../types/combat';
import type { HitEvent } from './hits';
import { createAttachFrames } from './attachSampler';
import { type ModelState, useModelStore } from './modelStore';
import { getRootSampler, hasRootTransform, withRootSampler } from './rootMotionFrame';
import { getStudioHitEnv, legacyHitEnv, type StudioHitEnv } from './studioEnv';
import { computeHitAnalysis, type HitAnalysis } from './studioHits';
import { useViewportUi } from './viewStore';

/** Weapon that owns the active move (falls back to the active weapon). Stable store reference. */
export const selectMoveWeapon = (s: CombatState): WeaponArchetype | undefined =>
  findMove(s.project, s.project.activeMoveId)?.weapon ?? s.project.weapons.find((w) => w.id === s.project.activeWeaponId);

export function useMoveWeapon(): WeaponArchetype | undefined {
  return useCombatStore(selectMoveWeapon);
}

type Rig = Pick<ModelState, 'mode' | 'model' | 'activeClipName'>;

interface AnalysisKey {
  enemy: DamageContext['enemy'];
  player: DamageContext['player'];
  mode: Rig['mode'];
  model: Rig['model'];
  activeClipName: Rig['activeClipName'];
  rootMotion: boolean;
  env: StudioHitEnv;
}

const sameKey = (a: AnalysisKey, b: AnalysisKey) =>
  a.enemy === b.enemy &&
  a.player === b.player &&
  a.mode === b.mode &&
  a.model === b.model &&
  a.activeClipName === b.activeClipName &&
  a.rootMotion === b.rootMotion &&
  a.env === b.env;

// Small per-move cache shared by every consumer (HUD, dummy, popups, camera, sparks, the timeline
// through the bridge): a root-motion / targeted / bone-attached scan samples every frame, so it is
// computed once per input change, not per hook or per call.
const MAX_ENTRIES = 4;
const cache = new WeakMap<MoveData, { key: AnalysisKey; analysis: HitAnalysis }[]>();

/**
 * Full Studio hit analysis of `move` in WORLD space: bone / socket attached hitboxes are tested
 * frame by frame where the viewport draws them, and (when `rootMotion`) every hitbox is moved by the
 * move's root transform (root motion + Phase 4 targeting toward the dummy) of that frame, exactly
 * like CharacterRoot moves it on screen. Hurtboxes / placement / tick sampling come from `env`.
 */
export function getViewportHitAnalysis(move: MoveData, ctx: DamageContext, rig: Rig, rootMotion: boolean, env: StudioHitEnv): HitAnalysis {
  const key: AnalysisKey = { enemy: ctx.enemy, player: ctx.player, mode: rig.mode, model: rig.model, activeClipName: rig.activeClipName, rootMotion, env };
  const list = cache.get(move) ?? [];
  const hit = list.find((e) => sameKey(e.key, key));
  if (hit) return hit.analysis;
  const target = env.placement.position;
  const sampler = rootMotion && hasRootTransform(move, target) ? getRootSampler(move, target) : null;
  const frames = withRootSampler(createAttachFrames(move, rig), sampler);
  const analysis = computeHitAnalysis(move, ctx, frames, env);
  list.unshift({ key, analysis });
  if (list.length > MAX_ENTRIES) list.length = MAX_ENTRIES;
  cache.set(move, list);
  return analysis;
}

let legacyEnv: StudioHitEnv | null = null;

/**
 * Hits of `move` on the training dummy (pre-Phase-4 signature). `env` defaults to the legacy
 * environment (default dummy, implicit body capsule, 60 fps).
 */
export function getViewportHitEvents(move: MoveData, ctx: DamageContext, rig: Rig, rootMotion: boolean, env?: StudioHitEnv): HitEvent[] {
  return getViewportHitAnalysis(move, ctx, rig, rootMotion, env ?? (legacyEnv ??= legacyHitEnv())).events;
}

// ----------------------------------------------------------------------------- current-state env

let envCache: { lab: unknown; fps: number; drop: number; sweep: boolean; hurtboxes: unknown; env: StudioHitEnv } | null = null;

/** Hit environment of the current Lab + active enemy (stable reference while those are unchanged). */
export function getCurrentHitEnv(enemy: EnemyProfile | undefined = selectActiveEnemy(useCombatStore.getState())): StudioHitEnv {
  const lab = useLabStore.getState();
  const hurtboxes = enemy?.hurtboxes;
  const c = envCache;
  if (c && c.lab === lab.dummy && c.fps === lab.previewFps && c.drop === lab.frameDropPct && c.sweep === lab.sweepHits && c.hurtboxes === hurtboxes) return c.env;
  const env = getStudioHitEnv(lab, enemy);
  envCache = { lab: lab.dummy, fps: lab.previewFps, drop: lab.frameDropPct, sweep: lab.sweepHits, hurtboxes, env };
  return env;
}

/** Studio hit analysis of `move` with the CURRENT project / rig / Lab state (bridge + hooks). */
export function getStudioHitAnalysis(move: MoveData): HitAnalysis {
  const s = useCombatStore.getState();
  const enemy = selectActiveEnemy(s);
  const m = useModelStore.getState();
  return getViewportHitAnalysis(
    move,
    { enemy, player: s.project.player },
    { mode: m.mode, model: m.model, activeClipName: m.activeClipName },
    useViewportUi.getState().showRootMotion,
    getCurrentHitEnv(enemy),
  );
}

/** Reactive hit analysis of the active move (re-computed when any input changes). */
export function useHitAnalysis(): HitAnalysis | null {
  const move = useCombatStore(selectActiveMove);
  const enemy = useCombatStore(selectActiveEnemy);
  const player = useCombatStore((s) => s.project.player);
  const mode = useModelStore((s) => s.mode);
  const model = useModelStore((s) => s.model);
  const activeClipName = useModelStore((s) => s.activeClipName);
  const rootMotion = useViewportUi((s) => s.showRootMotion);
  const dummy = useLabStore((s) => s.dummy);
  const fps = useLabStore((s) => s.previewFps);
  const drop = useLabStore((s) => s.frameDropPct);
  const sweep = useLabStore((s) => s.sweepHits);
  return useMemo(
    () => (move ? getStudioHitAnalysis(move) : null),
    // The inputs are read inside through getState(); these deps are exactly what it depends on.
    [move, enemy, player, mode, model, activeClipName, rootMotion, dummy, fps, drop, sweep],
  );
}

const NO_EVENTS: HitEvent[] = [];

/**
 * All hits the active move lands on the dummy (memoized on move / enemy / player / rig / root-motion
 * toggle / Lab dummy + tick-rate settings). Root motion moves the hitboxes with the character.
 */
export function useHitEvents(): HitEvent[] {
  return useHitAnalysis()?.events ?? NO_EVENTS;
}
