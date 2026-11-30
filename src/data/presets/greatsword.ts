/**
 * Soulslike Greatsword: slow, heavy, hyper-armored swings with big poise damage.
 * 60 fps. Character faces +Z, the character's right is -X. Training dummy at z = 1.6.
 */
import type { MoveData, WeaponArchetype } from '../../types/combat';
import { createWeapon } from '../../lib/factories';
import { buildMove, buildRoute, grid } from './presetBuilders';
import { type FeelSpec, attackCues, withFeel } from './presetFeel';

export const GS = {
  l1: 'mv_gs_l1',
  l2: 'mv_gs_l2',
  l3: 'mv_gs_l3',
  heavy: 'mv_gs_heavy',
  jump: 'mv_gs_jump',
  roll: 'mv_gs_roll',
  rollAtk: 'mv_gs_roll_atk',
} as const;

/**
 * Phase 3-2 demo feel (cues, root motion): heavy, low-pitched swings; slams shake the camera.
 * Hitboxes stay in root space (their arcs are authored as static volumes), so they travel with
 * the root motion exactly like the character.
 */
const FEEL: Record<string, (m: MoveData) => FeelSpec> = {
  // Light 1 (the move selected on boot) stays a plain, cue-free baseline: hits still shake the camera.
  [GS.l2]: (m) => ({
    cues: attackCues(m, { swing: 0.7, impact: 0.8, pitch: 0.78 }),
    rootMotion: [{ startFrame: 6, endFrame: 24, forwardMeters: 0.3 }],
  }),
  [GS.l3]: (m) => ({
    cues: attackCues(m, { swing: 0.75, impact: 0.9, shake: 0.55, spark: 1, pitch: 0.72 }),
    rootMotion: [{ startFrame: 6, endFrame: 26, forwardMeters: 0.4, easing: 'ease_in_out' }],
  }),
  [GS.heavy]: (m) => ({
    cues: attackCues(m, { swing: 0.85, impact: 1, shake: 0.9, shakeFrames: 22, spark: 1.2, pitch: 0.65 }),
    rootMotion: [{ startFrame: 30, endFrame: 46, forwardMeters: 0.5, easing: 'ease_in' }],
  }),
  [GS.jump]: (m) => ({
    cues: attackCues(m, { swing: 0.7, impact: 0.95, shake: 0.7, shakeFrames: 18, spark: 1, pitch: 0.75 }),
    rootMotion: [{ startFrame: 4, endFrame: 30, forwardMeters: 1.0, easing: 'ease_in_out' }],
  }),
  [GS.roll]: () => ({ rootMotion: [{ startFrame: 3, endFrame: 26, forwardMeters: 2.2, easing: 'ease_out' }] }),
  [GS.rollAtk]: (m) => ({
    cues: attackCues(m, { swing: 0.6, impact: 0.8, spark: 0.9, pitch: 0.85 }),
    rootMotion: [{ startFrame: 0, endFrame: 16, forwardMeters: 0.8, easing: 'ease_out' }],
  }),
};

export function buildGreatsword(): WeaponArchetype {
  const moves = [
    buildMove({
      id: GS.l1,
      name: 'Light 1',
      totalFrames: 62,
      staminaCost: 22,
      poiseDamage: 28,
      baseDamage: 95,
      hitstopFrames: 7,
      knockback: [0, 0.4, 2.5],
      motionType: 'horizontal_slash',
      description: '오른쪽에서 왼쪽으로 크게 휘두르는 수평 베기. 20f 선딜, 느리지만 묵직한 1타.',
      graph: grid(0, 0),
      windows: [
        ['startup', 0, 19],
        ['active', 20, 25],
        ['recovery', 26, 61],
        ['attack_cancel', 36, 50],
        ['dodge_cancel', 40, 61],
      ],
      hitboxes: [
        { key: 'blade', name: 'Blade Arc', shape: 'capsule', startFrame: 20, endFrame: 25, position: [0, 1.2, 1.3], rotation: [0, 0, 90], scale: [0.3, 1.5, 0.3] },
      ],
      links: [
        [GS.l2, 'light'],
        [GS.heavy, 'heavy'],
        [GS.roll, 'dodge'],
      ],
    }),
    buildMove({
      id: GS.l2,
      name: 'Light 2',
      totalFrames: 66,
      staminaCost: 26,
      poiseDamage: 34,
      baseDamage: 110,
      hitstopFrames: 8,
      knockback: [0, 0.4, 2.8],
      motionType: 'horizontal_slash',
      description: '되돌아오는 대각 백핸드 베기. 선딜 8f부터 슈퍼아머로 맞으면서 휘두른다.',
      graph: grid(1, 0),
      windows: [
        ['startup', 0, 21],
        ['active', 22, 27],
        ['recovery', 28, 65],
        ['attack_cancel', 38, 52],
        ['dodge_cancel', 42, 65],
        ['hyper_armor', 8, 27],
      ],
      hitboxes: [
        { key: 'blade', name: 'Backhand Arc', shape: 'capsule', startFrame: 22, endFrame: 27, position: [0, 1.1, 1.3], rotation: [0, 0, 110], scale: [0.3, 1.5, 0.3] },
      ],
      links: [
        [GS.l3, 'light'],
        [GS.heavy, 'heavy'],
        [GS.roll, 'dodge'],
      ],
    }),
    buildMove({
      id: GS.l3,
      name: 'Light 3',
      totalFrames: 78,
      staminaCost: 32,
      poiseDamage: 48,
      baseDamage: 140,
      hitstopFrames: 10,
      knockback: [0, 1.2, 3.2],
      motionType: 'vertical_slam',
      description: '콤보 마무리 내려찍기. 긴 슈퍼아머와 큰 강인도 피해, 대신 후딜이 길다.',
      graph: grid(2, 0),
      windows: [
        ['startup', 0, 23],
        ['active', 24, 30],
        ['recovery', 31, 77],
        ['dodge_cancel', 50, 77],
        ['hyper_armor', 6, 30],
      ],
      hitboxes: [
        { key: 'blade', name: 'Overhead Blade', shape: 'capsule', startFrame: 24, endFrame: 30, position: [0, 0.9, 1.45], rotation: [90, 0, 0], scale: [0.32, 1.4, 0.32] },
      ],
      links: [[GS.roll, 'dodge']],
    }),
    buildMove({
      id: GS.heavy,
      name: 'Charged Slam',
      totalFrames: 88,
      staminaCost: 42,
      poiseDamage: 90,
      baseDamage: 220,
      hitstopFrames: 13,
      knockback: [0, 2.5, 4],
      motionType: 'vertical_slam',
      description: '강공격. 44f 차지 후 내려찍어 충격파를 낸다. 거의 전 구간 슈퍼아머.',
      graph: grid(2, 1),
      windows: [
        ['startup', 0, 43],
        ['active', 44, 50],
        ['recovery', 51, 87],
        ['dodge_cancel', 66, 87],
        ['hyper_armor', 4, 50],
      ],
      hitboxes: [
        { key: 'blade', name: 'Slam Blade', shape: 'capsule', startFrame: 44, endFrame: 50, position: [0, 0.8, 1.4], rotation: [90, 0, 0], scale: [0.34, 1.5, 0.34] },
        { key: 'shock', name: 'Shockwave', shape: 'sphere', startFrame: 46, endFrame: 50, position: [0, 0.3, 1.7], rotation: [0, 0, 0], scale: [0.8, 0.8, 0.8], damageMultiplier: 0.35, poiseMultiplier: 0.6 },
      ],
      links: [[GS.roll, 'dodge']],
    }),
    buildMove({
      id: GS.jump,
      name: 'Jump Attack',
      totalFrames: 74,
      staminaCost: 35,
      poiseDamage: 60,
      baseDamage: 160,
      hitstopFrames: 10,
      knockback: [0, 1.8, 3],
      motionType: 'vertical_slam',
      description: '도약 내려찍기. 착지 충격으로 추가 강인도 피해, 이후 Light 2로 연결.',
      graph: grid(0, 1),
      windows: [
        ['startup', 0, 27],
        ['active', 28, 34],
        ['recovery', 35, 73],
        ['attack_cancel', 50, 62],
        ['dodge_cancel', 54, 73],
        ['hyper_armor', 10, 34],
      ],
      hitboxes: [
        { key: 'blade', name: 'Plunge Blade', shape: 'capsule', startFrame: 28, endFrame: 34, position: [0, 0.9, 1.35], rotation: [90, 0, 0], scale: [0.32, 1.4, 0.32] },
        { key: 'impact', name: 'Landing Impact', shape: 'sphere', startFrame: 32, endFrame: 34, position: [0, 0.25, 1.4], rotation: [0, 0, 0], scale: [0.6, 0.6, 0.6], damageMultiplier: 0.3, poiseMultiplier: 0.5 },
      ],
      links: [[GS.l2, 'light']],
    }),
    buildMove({
      id: GS.roll,
      name: 'Roll',
      totalFrames: 40,
      staminaCost: 18,
      poiseDamage: 0,
      baseDamage: 0,
      hitstopFrames: 0,
      knockback: [0, 0, 0],
      motionType: 'dodge',
      description: '중량 구르기. 4–16f 무적, 18f부터 구르기 공격으로 연결 가능.',
      graph: grid(3, 1),
      windows: [
        ['startup', 0, 3],
        ['recovery', 4, 39],
        ['attack_cancel', 18, 30],
        ['dodge_cancel', 28, 39],
        ['iframe', 4, 16],
      ],
      links: [[GS.rollAtk, 'light']],
    }),
    buildMove({
      id: GS.rollAtk,
      name: 'Rolling Attack',
      totalFrames: 58,
      staminaCost: 24,
      poiseDamage: 30,
      baseDamage: 105,
      hitstopFrames: 7,
      knockback: [0, 0.3, 3],
      motionType: 'thrust',
      description: '구르기에서 이어지는 돌진 찌르기. 회피 후 반격용, Light 2로 이어진다.',
      graph: grid(3, 0),
      windows: [
        ['startup', 0, 15],
        ['active', 16, 21],
        ['recovery', 22, 57],
        ['attack_cancel', 34, 46],
        ['dodge_cancel', 38, 57],
      ],
      hitboxes: [
        { key: 'blade', name: 'Thrust Blade', shape: 'capsule', startFrame: 16, endFrame: 21, position: [0, 1.1, 1.45], rotation: [90, 0, 0], scale: [0.24, 1.5, 0.24] },
      ],
      links: [[GS.l2, 'light']],
    }),
  ];

  return createWeapon({
    id: 'wpn_greatsword',
    name: 'Greatsword',
    category: 'greatsword',
    description: '소울라이크 대검. 느린 선딜을 슈퍼아머로 버티며 큰 강인도 피해를 준다.',
    color: '#f97316',
    bladeLength: 1.6,
    dualWield: false,
    moves: moves.map((m) => withFeel(m, FEEL[m.id]?.(m) ?? {})),
    comboRoutes: [
      buildRoute('rt_gs_light', 'Light 1-2-3', [GS.l1, GS.l2, GS.l3]),
      buildRoute('rt_gs_heavy', 'Light 1-2 → Charged Slam', [GS.l1, GS.l2, GS.heavy]),
      buildRoute('rt_gs_roll', 'Roll → Rolling Attack → Light 2-3', [GS.roll, GS.rollAtk, GS.l2, GS.l3]),
      buildRoute('rt_gs_jump', 'Jump Attack → Light 2-3', [GS.jump, GS.l2, GS.l3]),
    ],
  });
}
