import type {
  AnimSpeedSegment,
  ChargeSettings,
  ComboLink,
  ComboRoute,
  CombatProject,
  EnemyAttackPattern,
  EnemyProfile,
  FeedbackCue,
  FeelOptions,
  FrameWindow,
  FrameWindowType,
  GuardSettings,
  HitboxVolume,
  HitReaction,
  HitstopSettings,
  HurtboxVolume,
  HurtboxWindow,
  MoveData,
  PlayerStats,
  RootMotionSegment,
  TargetingSettings,
  WeaponArchetype,
} from '../types/combat';
import { PROJECT_SCHEMA_VERSION } from '../types/combat';
import { DEFAULT_FPS } from './constants';
import {
  DEFAULT_FEEL_OPTIONS,
  DEFAULT_HURTBOX_HEIGHT,
  DEFAULT_HURTBOX_RADIUS,
  FEEL_LIMITS,
  NEW_CHARGE,
  NEW_GUARD,
  NEW_HIT_REACTION,
  NEW_HITSTOP,
  NEW_TARGETING,
  NEW_WARP,
} from './feelDefaults';
import { createId } from './id';

/** Factory helpers that produce valid, fully-populated combat data objects. */

export function createWindow(type: FrameWindowType, startFrame: number, endFrame: number): FrameWindow {
  return { id: createId('win'), type, startFrame, endFrame };
}

export function createHitbox(partial: Partial<HitboxVolume> = {}): HitboxVolume {
  return {
    id: createId('hb'),
    name: 'Blade',
    shape: 'capsule',
    startFrame: 12,
    endFrame: 17,
    position: [0.25, 1.15, 0.95],
    rotation: [90, 0, 0],
    scale: [0.22, 1.0, 0.22],
    damageMultiplier: 1,
    poiseMultiplier: 1,
    ...partial,
  };
}

export function createComboLink(targetMoveId: string, input: ComboLink['input'] = 'light', cancelFrame?: number): ComboLink {
  const link: ComboLink = { id: createId('lnk'), targetMoveId, input };
  if (cancelFrame !== undefined) link.cancelFrame = cancelFrame;
  return link;
}

/**
 * Creates a sensible default attack: 40 frames, startup 0-11, active 12-17,
 * recovery 18-39, attack cancel from 28, dodge cancel from 30, one blade hitbox.
 */
export function createMove(partial: Partial<MoveData> = {}): MoveData {
  const totalFrames = partial.totalFrames ?? 40;
  const base: MoveData = {
    id: createId('mv'),
    name: 'New Attack',
    totalFrames,
    fps: DEFAULT_FPS,
    staminaCost: 15,
    poiseDamage: 10,
    baseDamage: 40,
    hitstopFrames: 4,
    knockback: [0, 0.5, 2],
    motionType: 'horizontal_slash',
    windows: [
      createWindow('startup', 0, 11),
      createWindow('active', 12, 17),
      createWindow('recovery', 18, totalFrames - 1),
      createWindow('attack_cancel', Math.min(28, totalFrames - 1), totalFrames - 1),
      createWindow('dodge_cancel', Math.min(30, totalFrames - 1), totalFrames - 1),
    ],
    hitboxes: [createHitbox({ startFrame: 12, endFrame: 17 })],
    nextCombos: [],
  };
  return { ...base, ...partial };
}

export function createRoute(name: string, moveIds: string[]): ComboRoute {
  return { id: createId('route'), name, moveIds: [...moveIds] };
}

export function createWeapon(partial: Partial<WeaponArchetype> = {}): WeaponArchetype {
  return {
    id: createId('wpn'),
    name: 'New Weapon',
    category: 'custom',
    description: '',
    color: '#f97316',
    bladeLength: 1.0,
    dualWield: false,
    moves: partial.moves ?? [createMove({ name: 'Light Attack 1' })],
    comboRoutes: [],
    ...partial,
  };
}

export function createEnemy(partial: Partial<EnemyProfile> = {}): EnemyProfile {
  return {
    id: createId('enm'),
    name: 'New Enemy',
    tier: 'mob',
    maxHp: 500,
    maxPoise: 50,
    poiseRegenPerSec: 10,
    defense: 20,
    attackCadenceSec: 2.5,
    attackDamage: 60,
    ...partial,
  };
}

export function createPlayerStats(partial: Partial<PlayerStats> = {}): PlayerStats {
  return {
    attackPower: 100,
    maxStamina: 120,
    staminaRegenPerSec: 40,
    staminaRegenDelaySec: 0.6,
    ...partial,
  };
}

export function createEmptyProject(name = 'Untitled Project'): CombatProject {
  const weapon = createWeapon();
  const enemy = createEnemy({ name: 'Training Dummy' });
  return {
    version: PROJECT_SCHEMA_VERSION,
    name,
    weapons: [weapon],
    enemies: [enemy],
    player: createPlayerStats(),
    activeWeaponId: weapon.id,
    activeMoveId: weapon.moves[0]?.id ?? null,
    activeEnemyId: enemy.id,
  };
}

/**
 * Deep-clones a move, giving the move and every id-bearing child (windows, hitboxes, links, root
 * motion, cues, anim speed segments, hurtbox windows) fresh ids. Link targets are kept; cue
 * `hitboxId` filters are remapped to the cloned hitboxes.
 */
export function cloneMoveWithNewIds(move: MoveData, nameSuffix = ' (Copy)'): MoveData {
  const hitboxIds = new Map<string, string>();
  const hitboxes = move.hitboxes.map((h) => {
    const id = createId('hb');
    hitboxIds.set(h.id, id);
    return {
      ...h,
      id,
      position: [...h.position] as HitboxVolume['position'],
      rotation: [...h.rotation] as HitboxVolume['rotation'],
      scale: [...h.scale] as HitboxVolume['scale'],
    };
  });
  return {
    ...structuredClone(move),
    id: createId('mv'),
    name: `${move.name}${nameSuffix}`,
    windows: move.windows.map((w) => ({ ...w, id: createId('win') })),
    hitboxes,
    nextCombos: move.nextCombos.map((l) => ({ ...l, id: createId('lnk') })),
    ...(move.rootMotion ? { rootMotion: move.rootMotion.map((r) => ({ ...r, id: createId('rm') })) } : {}),
    ...(move.feedbackCues
      ? {
          feedbackCues: move.feedbackCues.map((c) => {
            // Recipe-made cues (`cue_rcp_<recipeId>_…`, features/inspector/feelRecipes) keep their tag so
            // a later recipe on the copy still replaces them instead of treating them as user cues.
            const tag = /^cue_rcp_[a-z]+(?=_)/.exec(c.id)?.[0];
            const cue: FeedbackCue = { ...c, id: createId(tag ?? 'cue') };
            if (c.hitboxId !== undefined) cue.hitboxId = hitboxIds.get(c.hitboxId) ?? c.hitboxId;
            return cue;
          }),
        }
      : {}),
    ...(move.animSpeed ? { animSpeed: move.animSpeed.map((a) => ({ ...a, id: createId('as') })) } : {}),
    ...(move.hurtboxWindows ? { hurtboxWindows: move.hurtboxWindows.map((h) => ({ ...h, id: createId('hbw') })) } : {}),
    graphPosition: move.graphPosition ? { x: move.graphPosition.x + 40, y: move.graphPosition.y + 40 } : undefined,
  };
}

/** Deep-clones a weapon with fresh ids everywhere, remapping internal combo links and routes. */
export function cloneWeaponWithNewIds(weapon: WeaponArchetype, nameSuffix = ' (Copy)'): WeaponArchetype {
  const idMap = new Map<string, string>();
  const moves = weapon.moves.map((m) => {
    const c = cloneMoveWithNewIds(m, '');
    c.graphPosition = m.graphPosition ? { ...m.graphPosition } : undefined;
    idMap.set(m.id, c.id);
    return c;
  });
  for (const m of moves) {
    m.nextCombos = m.nextCombos.map((l) => ({ ...l, targetMoveId: idMap.get(l.targetMoveId) ?? l.targetMoveId }));
  }
  return {
    ...structuredClone(weapon),
    id: createId('wpn'),
    name: `${weapon.name}${nameSuffix}`,
    moves,
    comboRoutes: weapon.comboRoutes.map((r) => ({
      id: createId('route'),
      name: r.name,
      moveIds: r.moveIds.map((id) => idMap.get(id) ?? id),
    })),
  };
}

// ----------------------------------------------------------------------------- v2 (Phase 3)

export function createRootMotionSegment(partial: Partial<RootMotionSegment> = {}): RootMotionSegment {
  return {
    id: createId('rm'),
    startFrame: 0,
    endFrame: 11,
    forwardMeters: 0.5,
    lateralMeters: 0,
    yawDeg: 0,
    easing: 'ease_out',
    ...partial,
  };
}

export function createFeedbackCue(partial: Partial<FeedbackCue> = {}): FeedbackCue {
  return {
    id: createId('cue'),
    frame: 0,
    type: 'sfx_swing',
    intensity: 0.6,
    ...partial,
  };
}

/** A readable mid-speed attack: telegraph 0, parry window right before/at active, 60 frames total. */
export function createEnemyPattern(partial: Partial<EnemyAttackPattern> = {}): EnemyAttackPattern {
  return {
    id: createId('pat'),
    name: 'New Attack',
    totalFrames: 60,
    telegraphStart: 0,
    parryStart: 20,
    parryEnd: 27,
    activeStart: 24,
    activeEnd: 29,
    recoveryEnd: 59,
    unguardable: false,
    damage: 50,
    poiseDamage: 20,
    motionType: 'horizontal_slash',
    ...partial,
  };
}

/**
 * Fallback pattern for enemies without `patterns` (v1 data): one generic swing whose length
 * matches the enemy's attack cadence and whose damage matches `attackDamage`.
 */
export function deriveFallbackPattern(enemy: Pick<EnemyProfile, 'id' | 'attackCadenceSec' | 'attackDamage'>): EnemyAttackPattern {
  const total = Math.max(30, Math.round(enemy.attackCadenceSec * 60));
  const activeStart = Math.round(total * 0.4);
  const activeEnd = Math.min(total - 2, activeStart + 6);
  return {
    id: `${enemy.id}_pat_fallback`,
    name: 'Basic Attack',
    totalFrames: total,
    telegraphStart: 0,
    parryStart: Math.max(0, activeStart - 5),
    parryEnd: activeStart + 2,
    activeStart,
    activeEnd,
    recoveryEnd: total - 1,
    unguardable: false,
    damage: enemy.attackDamage,
    poiseDamage: Math.round(enemy.attackDamage * 0.4),
    motionType: 'horizontal_slash',
  };
}

// ----------------------------------------------------------------------------- v3 (Phase 4)
// Factories write the NEW_* defaults (lib/feelDefaults): what the editor stores when the designer
// switches a feature ON. An absent field keeps the legacy behaviour (see LEGACY_* / lib/hitFeel).

/**
 * Authored hitstop for `move`, seeded from its legacy `hitstopFrames` so enabling the feature
 * starts from what the move already feels like (attacker = victim = hitstopFrames, freeze).
 */
export function createHitstopSettings(move: Pick<MoveData, 'hitstopFrames'>, partial: Partial<HitstopSettings> = {}): HitstopSettings {
  const lim = FEEL_LIMITS.hitstopFrames;
  const legacy = Number.isFinite(move.hitstopFrames) ? Math.round(Math.min(lim.max, Math.max(lim.min, move.hitstopFrames))) : 0;
  return { attackerFrames: legacy, victimFrames: legacy, ...NEW_HITSTOP, ...partial };
}

export function createHitReaction(partial: Partial<HitReaction> = {}): HitReaction {
  return { ...NEW_HIT_REACTION, ...partial };
}

/** Default: frames 0-7 at half speed (a stretched wind-up). */
export function createAnimSpeedSegment(partial: Partial<AnimSpeedSegment> = {}): AnimSpeedSegment {
  return { id: createId('as'), startFrame: 0, endFrame: 7, rate: 0.5, ...partial };
}

export function createChargeSettings(partial: Partial<ChargeSettings> = {}): ChargeSettings {
  return { ...NEW_CHARGE, ...partial };
}

/** Turn-toward-target without motion warping (add one with `createWarpSettings`). */
export function createTargetingSettings(partial: Partial<TargetingSettings> = {}): TargetingSettings {
  return { ...NEW_TARGETING, ...partial };
}

export function createWarpSettings(partial: Partial<NonNullable<TargetingSettings['warp']>> = {}): NonNullable<TargetingSettings['warp']> {
  return { ...NEW_WARP, ...partial };
}

/**
 * Default body capsule: radius 0.35 m, total height 1.8 m standing on the ground (matches
 * lib/constants DUMMY). Capsule segment = height - 2 * radius along local +Y, centred at y = 0.9.
 */
export function createHurtbox(partial: Partial<HurtboxVolume> = {}): HurtboxVolume {
  const r = DEFAULT_HURTBOX_RADIUS;
  const h = DEFAULT_HURTBOX_HEIGHT;
  return {
    id: createId('hurt'),
    name: 'Body',
    shape: 'capsule',
    position: [0, h / 2, 0],
    rotation: [0, 0, 0],
    scale: [r, Math.max(0, h - 2 * r), r],
    damageMultiplier: 1,
    ...partial,
  };
}

/** Default: frames 0-11 ducking to half height (low profile). */
export function createHurtboxWindow(partial: Partial<HurtboxWindow> = {}): HurtboxWindow {
  return { id: createId('hbw'), startFrame: 0, endFrame: 11, heightScale: 0.5, radiusScale: 1, ...partial };
}

export function createGuardSettings(partial: Partial<GuardSettings> = {}): GuardSettings {
  return { ...NEW_GUARD, ...partial };
}

/** All multipliers 1 (= as authored). */
export function createFeelOptions(partial: Partial<FeelOptions> = {}): FeelOptions {
  return { ...DEFAULT_FEEL_OPTIONS, ...partial };
}
