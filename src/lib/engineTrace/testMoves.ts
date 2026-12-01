/**
 * Small hand-made moves / projects for the engine-trace tests (ARCHITECTURE §11.9 worked examples and variants).
 * Test support only; not exported from the package index.
 */
import type { CombatProject, ComboLink, FeedbackCue, HitboxVolume, MoveData } from '../../types/combat';

export const hitbox = (id: string, startFrame: number, endFrame: number): HitboxVolume => ({
  id,
  name: id,
  shape: 'sphere',
  startFrame,
  endFrame,
  position: [0, 1, 1.2],
  rotation: [0, 0, 0],
  scale: [0.3, 0.3, 0.3],
  damageMultiplier: 1,
  poiseMultiplier: 1,
});

export const cue = (id: string, frame: number, p: Partial<FeedbackCue> = {}): FeedbackCue => ({ id, frame, type: 'sfx_impact', intensity: 1, ...p });

export function mkMove(p: Partial<MoveData> = {}): MoveData {
  return {
    id: 'mv_a',
    name: 'Move',
    totalFrames: 30,
    fps: 60,
    staminaCost: 10,
    poiseDamage: 10,
    baseDamage: 20,
    hitstopFrames: 0,
    knockback: [0, 0, 2],
    motionType: 'horizontal_slash',
    windows: [
      { id: 'su', type: 'startup', startFrame: 0, endFrame: 7 },
      { id: 'ac', type: 'active', startFrame: 8, endFrame: 10 },
      { id: 'rc', type: 'recovery', startFrame: 11, endFrame: 29 },
    ],
    hitboxes: [hitbox('h1', 8, 10)],
    nextCombos: [],
    ...p,
  };
}

/** §11.9 example 1: 30 f, active 8–10, hitstop 6 / 8 freeze, flinch 20 / 10, cues swing @6 and impact on_hit. */
export function example1(p: Partial<MoveData> = {}): MoveData {
  return mkMove({
    id: 'mv_ex1',
    hitstop: { attackerFrames: 6, victimFrames: 8, mode: 'freeze', slowScale: 0.1, shakeAmplitude: 0.04, attackerShakeAmplitude: 0 },
    hitReaction: { type: 'flinch', hitstunFrames: 20, blockstunFrames: 10, knockbackMeters: 0.35, knockbackFrames: 12, knockbackEasing: 'ease_out', launchHeightMeters: 0, guardStaminaDamage: 0 },
    feedbackCues: [cue('sfx_swing', 6, { type: 'sfx_swing' }), cue('sfx_impact', 9, { trigger: 'on_hit' })],
    ...p,
  });
}

/** §11.9 example 2: example 1 + attack_cancel 14–24 and a `light` link into a target whose hitbox starts on `targetStart`. */
export function example2(targetStart = 16): { source: MoveData; target: MoveData; link: ComboLink } {
  const link: ComboLink = { id: 'lk_1', targetMoveId: 'mv_ex2_t', input: 'light' };
  const source = example1({
    id: 'mv_ex2_s',
    windows: [...example1().windows, { id: 'cw', type: 'attack_cancel', startFrame: 14, endFrame: 24 }],
    nextCombos: [link],
  });
  const target = mkMove({
    id: 'mv_ex2_t',
    totalFrames: 40,
    windows: [
      { id: 'su', type: 'startup', startFrame: 0, endFrame: targetStart - 1 },
      { id: 'ac', type: 'active', startFrame: targetStart, endFrame: targetStart + 2 },
      { id: 'rc', type: 'recovery', startFrame: targetStart + 3, endFrame: 39 },
    ],
    hitboxes: [hitbox('t1', targetStart, targetStart + 2)],
    hitstop: { attackerFrames: 4, victimFrames: 4, mode: 'freeze', slowScale: 0.1, shakeAmplitude: 0, attackerShakeAmplitude: 0 },
    hitReaction: { type: 'stagger', hitstunFrames: 24, blockstunFrames: 12, knockbackMeters: 0.5, knockbackFrames: 10, knockbackEasing: 'ease_out', launchHeightMeters: 0, guardStaminaDamage: 0 },
    feedbackCues: [cue('t_impact', 0, { trigger: 'on_hit' })],
  });
  return { source, target, link };
}

/** A project holding `moves` in one weapon (and an optional route over them). */
export function projectOf(moves: MoveData[], routeMoveIds?: string[], extra: Partial<CombatProject> = {}): CombatProject {
  return {
    version: 3,
    name: 'trace test',
    weapons: [
      {
        id: 'wpn_t',
        name: 'Test',
        category: 'custom',
        description: '',
        color: '#f97316',
        bladeLength: 1,
        dualWield: false,
        moves,
        comboRoutes: routeMoveIds ? [{ id: 'rt_t', name: 'Route', moveIds: routeMoveIds }] : [],
      },
    ],
    enemies: [],
    player: { maxHp: 100, maxStamina: 100, staminaRegenPerSec: 30, attackPower: 100, moveSpeed: 4 } as unknown as CombatProject['player'],
    activeWeaponId: 'wpn_t',
    activeMoveId: moves[0]?.id ?? null,
    activeEnemyId: null,
    ...extra,
  };
}
