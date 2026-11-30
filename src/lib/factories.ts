import type {
  ComboLink,
  ComboRoute,
  CombatProject,
  EnemyAttackPattern,
  EnemyProfile,
  FeedbackCue,
  FrameWindow,
  FrameWindowType,
  HitboxVolume,
  MoveData,
  PlayerStats,
  RootMotionSegment,
  WeaponArchetype,
} from '../types/combat';
import { PROJECT_SCHEMA_VERSION } from '../types/combat';
import { DEFAULT_FPS } from './constants';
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

/** Deep-clones a move, giving the move, its windows, hitboxes and links fresh ids. Link targets are kept. */
export function cloneMoveWithNewIds(move: MoveData, nameSuffix = ' (Copy)'): MoveData {
  return {
    ...structuredClone(move),
    id: createId('mv'),
    name: `${move.name}${nameSuffix}`,
    windows: move.windows.map((w) => ({ ...w, id: createId('win') })),
    hitboxes: move.hitboxes.map((h) => ({
      ...h,
      id: createId('hb'),
      position: [...h.position] as HitboxVolume['position'],
      rotation: [...h.rotation] as HitboxVolume['rotation'],
      scale: [...h.scale] as HitboxVolume['scale'],
    })),
    nextCombos: move.nextCombos.map((l) => ({ ...l, id: createId('lnk') })),
    ...(move.rootMotion ? { rootMotion: move.rootMotion.map((r) => ({ ...r, id: createId('rm') })) } : {}),
    ...(move.feedbackCues ? { feedbackCues: move.feedbackCues.map((c) => ({ ...c, id: createId('cue') })) } : {}),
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
