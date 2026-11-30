/**
 * Twin Daggers (dual wield): very fast multi-hit flurries, one hitbox per blade strike.
 * 60 fps. Character faces +Z; the RIGHT blade sits at -X, the LEFT blade at +X.
 * Training dummy at z = 1.6.
 */
import type { MoveData, WeaponArchetype } from '../../types/combat';
import { createWeapon } from '../../lib/factories';
import { buildMove, buildRoute, grid } from './presetBuilders';
import { type FeelSpec, attackCues, withFeel } from './presetFeel';

export const TD = {
  l1: 'mv_td_l1',
  l2: 'mv_td_l2',
  l3: 'mv_td_l3',
  l4: 'mv_td_l4',
  spin: 'mv_td_spin',
  lunge: 'mv_td_lunge',
  quickstep: 'mv_td_quickstep',
} as const;

const R = -0.22;
const L = 0.22;

/** Phase 3-2 demo feel (cues, root motion): light, high-pitched flurries; quickstep / lunge travel. */
const FEEL: Record<string, (m: MoveData) => FeelSpec> = {
  [TD.l1]: (m) => ({ cues: attackCues(m, { swing: 0.45, impact: 0.5, pitch: 1.25 }) }),
  [TD.l2]: (m) => ({ cues: attackCues(m, { swing: 0.45, impact: 0.5, pitch: 1.3 }) }),
  [TD.l3]: (m) => ({ cues: attackCues(m, { swing: 0.5, impact: 0.55, spark: 0.5, pitch: 1.25 }) }),
  [TD.l4]: (m) => ({ cues: attackCues(m, { swing: 0.55, impact: 0.7, shake: 0.4, spark: 0.8, pitch: 1.15 }) }),
  [TD.spin]: (m) => ({ cues: attackCues(m, { swing: 0.5, impact: 0.55, shake: 0.35, pitch: 1.2 }) }),
  [TD.lunge]: (m) => ({
    cues: attackCues(m, { swing: 0.55, impact: 0.7, spark: 0.7, pitch: 1.2 }),
    rootMotion: [{ startFrame: 0, endFrame: 10, forwardMeters: 0.5, easing: 'ease_out' }],
  }),
  [TD.quickstep]: () => ({ rootMotion: [{ startFrame: 1, endFrame: 14, forwardMeters: 1.4, easing: 'ease_out' }] }),
};

export function buildTwinDaggers(): WeaponArchetype {
  const moves = [
    buildMove({
      id: TD.l1,
      name: 'Flurry 1',
      totalFrames: 30,
      staminaCost: 7,
      poiseDamage: 5,
      baseDamage: 22,
      hitstopFrames: 2,
      knockback: [0, 0.1, 0.8],
      motionType: 'horizontal_slash',
      description: '오른손-왼손 2연타. 6f 발동, 첫 타 직후부터 회피 캔슬.',
      graph: grid(0, 0),
      windows: [
        ['startup', 0, 5],
        ['active', 6, 8],
        ['active', 11, 13],
        ['recovery', 14, 29],
        ['attack_cancel', 15, 24],
        ['dodge_cancel', 9, 29],
      ],
      hitboxes: [
        { key: 'right', name: 'Right Blade', shape: 'sphere', startFrame: 6, endFrame: 8, position: [R, 1.15, 1.15], rotation: [0, 0, 0], scale: [0.3, 0.3, 0.3] },
        { key: 'left', name: 'Left Blade', shape: 'sphere', startFrame: 11, endFrame: 13, position: [L, 1.15, 1.15], rotation: [0, 0, 0], scale: [0.3, 0.3, 0.3] },
      ],
      links: [
        [TD.l2, 'light'],
        [TD.lunge, 'heavy'],
        [TD.quickstep, 'dodge'],
      ],
    }),
    buildMove({
      id: TD.l2,
      name: 'Flurry 2',
      totalFrames: 32,
      staminaCost: 7,
      poiseDamage: 5,
      baseDamage: 22,
      hitstopFrames: 2,
      knockback: [0, 0.1, 0.8],
      motionType: 'horizontal_slash',
      description: '교차 수평 2연타. 짧은 후딜로 연타를 이어간다.',
      graph: grid(1, 0),
      windows: [
        ['startup', 0, 5],
        ['active', 6, 8],
        ['active', 10, 12],
        ['recovery', 13, 31],
        ['attack_cancel', 14, 24],
        ['dodge_cancel', 8, 31],
      ],
      hitboxes: [
        { key: 'right', name: 'Right Blade', shape: 'capsule', startFrame: 6, endFrame: 8, position: [R - 0.03, 1.2, 1.15], rotation: [0, 0, 90], scale: [0.14, 0.5, 0.14] },
        { key: 'left', name: 'Left Blade', shape: 'capsule', startFrame: 10, endFrame: 12, position: [L + 0.03, 1.1, 1.15], rotation: [0, 0, 90], scale: [0.14, 0.5, 0.14] },
      ],
      links: [
        [TD.l3, 'light'],
        [TD.lunge, 'heavy'],
        [TD.quickstep, 'dodge'],
      ],
    }),
    buildMove({
      id: TD.l3,
      name: 'Flurry 3',
      totalFrames: 36,
      staminaCost: 9,
      poiseDamage: 4,
      baseDamage: 18,
      hitstopFrames: 2,
      knockback: [0, 0.1, 0.9],
      motionType: 'horizontal_slash',
      description: '오른-왼-오른 3연타. 타당 피해는 낮지만 히트 수가 많다.',
      graph: grid(2, 0),
      windows: [
        ['startup', 0, 6],
        ['active', 7, 9],
        ['active', 11, 13],
        ['active', 15, 17],
        ['recovery', 18, 35],
        ['attack_cancel', 19, 28],
        ['dodge_cancel', 10, 35],
      ],
      hitboxes: [
        { key: 'right', name: 'Right Blade', shape: 'sphere', startFrame: 7, endFrame: 9, position: [R, 1.2, 1.15], rotation: [0, 0, 0], scale: [0.3, 0.3, 0.3] },
        { key: 'left', name: 'Left Blade', shape: 'sphere', startFrame: 11, endFrame: 13, position: [L, 1.1, 1.15], rotation: [0, 0, 0], scale: [0.3, 0.3, 0.3] },
        { key: 'right2', name: 'Right Blade Return', shape: 'sphere', startFrame: 15, endFrame: 17, position: [R, 1.15, 1.2], rotation: [0, 0, 0], scale: [0.3, 0.3, 0.3] },
      ],
      links: [
        [TD.l4, 'light'],
        [TD.spin, 'heavy'],
        [TD.quickstep, 'dodge'],
      ],
    }),
    buildMove({
      id: TD.l4,
      name: 'Cross Finisher',
      totalFrames: 46,
      staminaCost: 11,
      poiseDamage: 10,
      baseDamage: 30,
      hitstopFrames: 4,
      knockback: [0, 0.6, 2],
      motionType: 'vertical_slam',
      description: 'X자 교차 내려베기 2타 마무리. 이후 회전 연무로 캔슬 가능.',
      graph: grid(3, 0),
      windows: [
        ['startup', 0, 8],
        ['active', 9, 11],
        ['active', 13, 16],
        ['recovery', 17, 45],
        ['attack_cancel', 26, 36],
        ['dodge_cancel', 20, 45],
      ],
      hitboxes: [
        { key: 'right', name: 'Right Blade', shape: 'capsule', startFrame: 9, endFrame: 11, position: [R, 1.1, 1.2], rotation: [0, 0, 35], scale: [0.14, 0.55, 0.14] },
        { key: 'left', name: 'Left Blade', shape: 'capsule', startFrame: 13, endFrame: 16, position: [L, 1.1, 1.2], rotation: [0, 0, -35], scale: [0.14, 0.55, 0.14], damageMultiplier: 1.2, poiseMultiplier: 1.2 },
      ],
      links: [
        [TD.spin, 'heavy'],
        [TD.quickstep, 'dodge'],
      ],
    }),
    buildMove({
      id: TD.spin,
      name: 'Spin Flurry',
      totalFrames: 58,
      staminaCost: 14,
      poiseDamage: 6,
      baseDamage: 20,
      hitstopFrames: 2,
      knockback: [0, 0.3, 1.2],
      motionType: 'spin',
      description: '제자리 회전 4연타. 주변 전체를 베며 히트 수로 피해를 누적한다.',
      graph: grid(3, 1),
      windows: [
        ['startup', 0, 9],
        ['active', 10, 13],
        ['active', 17, 20],
        ['active', 24, 27],
        ['active', 31, 34],
        ['recovery', 35, 57],
        ['dodge_cancel', 38, 57],
      ],
      hitboxes: [
        { key: 'spin1', name: 'Spin Hit 1 (R)', shape: 'sphere', startFrame: 10, endFrame: 13, position: [-0.1, 1.1, 0.6], rotation: [0, 0, 0], scale: [1.0, 1.0, 1.0] },
        { key: 'spin2', name: 'Spin Hit 2 (L)', shape: 'sphere', startFrame: 17, endFrame: 20, position: [0.1, 1.1, 0.6], rotation: [0, 0, 0], scale: [1.0, 1.0, 1.0] },
        { key: 'spin3', name: 'Spin Hit 3 (R)', shape: 'sphere', startFrame: 24, endFrame: 27, position: [-0.1, 1.1, 0.6], rotation: [0, 0, 0], scale: [1.0, 1.0, 1.0] },
        { key: 'spin4', name: 'Spin Hit 4 (L)', shape: 'sphere', startFrame: 31, endFrame: 34, position: [0.1, 1.1, 0.6], rotation: [0, 0, 0], scale: [1.0, 1.0, 1.0], damageMultiplier: 1.5, poiseMultiplier: 1.5 },
      ],
      links: [[TD.quickstep, 'dodge']],
    }),
    buildMove({
      id: TD.lunge,
      name: 'Lunge Stab',
      totalFrames: 44,
      staminaCost: 12,
      poiseDamage: 14,
      baseDamage: 45,
      hitstopFrames: 5,
      knockback: [0, 0.3, 2.5],
      motionType: 'thrust',
      description: '양손 돌진 찌르기. 두 칼날이 시간차로 꽂힌다. Flurry 2로 연결.',
      graph: grid(2, 2),
      windows: [
        ['startup', 0, 9],
        ['active', 10, 15],
        ['recovery', 16, 43],
        ['attack_cancel', 22, 32],
        ['dodge_cancel', 18, 43],
      ],
      hitboxes: [
        { key: 'right', name: 'Right Stab', shape: 'capsule', startFrame: 10, endFrame: 13, position: [-0.15, 1.15, 1.35], rotation: [90, 0, 0], scale: [0.12, 0.6, 0.12] },
        { key: 'left', name: 'Left Stab', shape: 'capsule', startFrame: 12, endFrame: 15, position: [0.15, 1.15, 1.35], rotation: [90, 0, 0], scale: [0.12, 0.6, 0.12] },
      ],
      links: [
        [TD.l2, 'light'],
        [TD.quickstep, 'dodge'],
      ],
    }),
    buildMove({
      id: TD.quickstep,
      name: 'Quickstep',
      totalFrames: 24,
      staminaCost: 6,
      poiseDamage: 0,
      baseDamage: 0,
      hitstopFrames: 0,
      knockback: [0, 0, 0],
      motionType: 'dodge',
      description: '긴 무적(2–15f)의 퀵스텝. 10f부터 연무 2타 또는 돌진 찌르기로 연결.',
      graph: grid(4, 1),
      windows: [
        ['startup', 0, 1],
        ['recovery', 2, 23],
        ['attack_cancel', 10, 20],
        ['dodge_cancel', 16, 23],
        ['iframe', 2, 15],
      ],
      links: [
        [TD.l2, 'light'],
        [TD.lunge, 'heavy'],
      ],
    }),
  ];

  return createWeapon({
    id: 'wpn_twin_daggers',
    name: 'Twin Daggers',
    category: 'twin_daggers',
    description: '쌍단검. 아주 빠른 다단 연타와 긴 무적 퀵스텝, 낮은 스태미나·강인도.',
    color: '#a3e635',
    bladeLength: 0.45,
    dualWield: true,
    moves: moves.map((m) => withFeel(m, FEEL[m.id]?.(m) ?? {})),
    comboRoutes: [
      buildRoute('rt_td_flurry', 'Flurry 1-2-3-4', [TD.l1, TD.l2, TD.l3, TD.l4]),
      buildRoute('rt_td_spin', 'Flurry 1-2-3 → Spin Flurry', [TD.l1, TD.l2, TD.l3, TD.spin]),
      buildRoute('rt_td_quickstep', 'Quickstep → Flurry 2-3-4', [TD.quickstep, TD.l2, TD.l3, TD.l4]),
      buildRoute('rt_td_lunge', 'Lunge Stab → Flurry 2-3 → Spin', [TD.lunge, TD.l2, TD.l3, TD.spin]),
    ],
  });
}
