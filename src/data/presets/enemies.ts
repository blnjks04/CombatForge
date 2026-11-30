import type { EnemyAttackPattern, EnemyProfile } from '../../types/combat';
import { createEnemy, createEnemyPattern } from '../../lib/factories';

/**
 * Frame-based attack patterns (60 fps, 0-based inclusive) used by the Duel Arena.
 * Invariant (ARCHITECTURE §10.2): 0 <= telegraphStart <= activeStart <= activeEnd <= recoveryEnd <= totalFrames-1,
 * parryStart <= parryEnd inside [0, totalFrames-1]. Stable ids `pat_<enemy>_<name>`.
 */
function pat(p: Omit<EnemyAttackPattern, 'unguardable'> & { unguardable?: boolean }): EnemyAttackPattern {
  return createEnemyPattern({ ...p, unguardable: p.unguardable ?? false });
}

/** Mob: one slow, readable overhead (wide 12f parry window) and a quick jab. */
function gruntPatterns(): EnemyAttackPattern[] {
  return [
    pat({
      id: 'pat_grunt_overhead',
      name: 'Slow Overhead',
      totalFrames: 84,
      telegraphStart: 6,
      parryStart: 34,
      parryEnd: 45,
      activeStart: 40,
      activeEnd: 46,
      recoveryEnd: 83,
      damage: 55,
      poiseDamage: 25,
      motionType: 'vertical_slam',
    }),
    pat({
      id: 'pat_grunt_jab',
      name: 'Quick Jab',
      totalFrames: 46,
      telegraphStart: 4,
      parryStart: 14,
      parryEnd: 19,
      activeStart: 17,
      activeEnd: 20,
      recoveryEnd: 45,
      damage: 30,
      poiseDamage: 12,
      motionType: 'thrust',
    }),
  ];
}

/** Elite: shield bash, lance thrust and a delayed overhead that punishes early parries. */
function shieldKnightPatterns(): EnemyAttackPattern[] {
  return [
    pat({
      id: 'pat_sk_bash',
      name: 'Shield Bash',
      totalFrames: 58,
      telegraphStart: 6,
      parryStart: 18,
      parryEnd: 24,
      activeStart: 22,
      activeEnd: 26,
      recoveryEnd: 57,
      damage: 70,
      poiseDamage: 40,
      motionType: 'thrust',
    }),
    pat({
      id: 'pat_sk_thrust',
      name: 'Lance Thrust',
      totalFrames: 66,
      telegraphStart: 8,
      parryStart: 26,
      parryEnd: 32,
      activeStart: 30,
      activeEnd: 34,
      recoveryEnd: 65,
      damage: 95,
      poiseDamage: 35,
      motionType: 'thrust',
    }),
    pat({
      id: 'pat_sk_delayed',
      name: 'Delayed Overhead',
      totalFrames: 100,
      telegraphStart: 6,
      parryStart: 52,
      parryEnd: 58,
      activeStart: 56,
      activeEnd: 61,
      recoveryEnd: 99,
      damage: 120,
      poiseDamage: 50,
      motionType: 'vertical_slam',
    }),
  ];
}

/** Elite: three fast attacks with tight 4f windows, one with a long feint delay. */
function assassinPatterns(): EnemyAttackPattern[] {
  return [
    pat({
      id: 'pat_as_flicker',
      name: 'Flicker Slash',
      totalFrames: 34,
      telegraphStart: 2,
      parryStart: 9,
      parryEnd: 12,
      activeStart: 11,
      activeEnd: 13,
      recoveryEnd: 33,
      damage: 45,
      poiseDamage: 10,
      motionType: 'horizontal_slash',
    }),
    pat({
      id: 'pat_as_lunge',
      name: 'Shadow Lunge',
      totalFrames: 40,
      telegraphStart: 3,
      parryStart: 12,
      parryEnd: 15,
      activeStart: 14,
      activeEnd: 17,
      recoveryEnd: 39,
      damage: 55,
      poiseDamage: 14,
      motionType: 'thrust',
    }),
    pat({
      id: 'pat_as_feint',
      name: 'Feint Cut (delayed)',
      totalFrames: 56,
      telegraphStart: 2,
      parryStart: 30,
      parryEnd: 33,
      activeStart: 32,
      activeEnd: 34,
      recoveryEnd: 55,
      damage: 65,
      poiseDamage: 16,
      motionType: 'horizontal_slash',
    }),
  ];
}

/**
 * Boss with two phases: phase-1 patterns are always available; phase-2 patterns
 * (`phaseThresholdHpPct: 50`) join below 50% HP and are shorter / faster. Two unguardables (evade only).
 */
function worldBossPatterns(): EnemyAttackPattern[] {
  return [
    pat({
      id: 'pat_boss_sweep',
      name: 'Ash Sweep',
      totalFrames: 96,
      telegraphStart: 10,
      parryStart: 42,
      parryEnd: 50,
      activeStart: 46,
      activeEnd: 53,
      recoveryEnd: 95,
      damage: 180,
      poiseDamage: 60,
      motionType: 'horizontal_slash',
    }),
    pat({
      id: 'pat_boss_slam',
      name: 'Colossus Slam',
      totalFrames: 120,
      telegraphStart: 12,
      parryStart: 60,
      parryEnd: 68,
      activeStart: 64,
      activeEnd: 70,
      recoveryEnd: 119,
      damage: 240,
      poiseDamage: 80,
      motionType: 'vertical_slam',
    }),
    pat({
      id: 'pat_boss_grab',
      name: 'Ember Grab (unguardable)',
      totalFrames: 104,
      telegraphStart: 8,
      parryStart: 50,
      parryEnd: 56,
      activeStart: 56,
      activeEnd: 62,
      recoveryEnd: 103,
      unguardable: true,
      damage: 260,
      poiseDamage: 0,
      motionType: 'thrust',
    }),
    pat({
      id: 'pat_boss_p2_flurry',
      name: 'Burning Flurry',
      totalFrames: 64,
      telegraphStart: 6,
      parryStart: 24,
      parryEnd: 29,
      activeStart: 27,
      activeEnd: 32,
      recoveryEnd: 63,
      damage: 150,
      poiseDamage: 40,
      motionType: 'spin',
      phaseThresholdHpPct: 50,
    }),
    pat({
      id: 'pat_boss_p2_cinder',
      name: 'Cinder Slam',
      totalFrames: 70,
      telegraphStart: 4,
      parryStart: 28,
      parryEnd: 33,
      activeStart: 31,
      activeEnd: 36,
      recoveryEnd: 69,
      damage: 200,
      poiseDamage: 60,
      motionType: 'vertical_slam',
      phaseThresholdHpPct: 50,
    }),
    pat({
      id: 'pat_boss_p2_nova',
      name: 'Ash Nova (unguardable)',
      totalFrames: 80,
      telegraphStart: 6,
      parryStart: 36,
      parryEnd: 40,
      activeStart: 40,
      activeEnd: 46,
      recoveryEnd: 79,
      unguardable: true,
      damage: 280,
      poiseDamage: 0,
      motionType: 'spin',
      phaseThresholdHpPct: 50,
    }),
  ];
}

/** Four reference enemies spanning mob → boss. Stable ids (ARCHITECTURE §7). */
export function buildEnemies(): EnemyProfile[] {
  return [
    createEnemy({
      id: 'enm_grunt',
      name: 'Hollow Grunt',
      tier: 'mob',
      maxHp: 420,
      maxPoise: 40,
      poiseRegenPerSec: 12,
      defense: 10,
      attackCadenceSec: 2.8,
      attackDamage: 45,
      description: '일반 잡몹. 낮은 체력·강인도, 느린 공격 주기.',
      color: '#94a3b8',
      patterns: gruntPatterns(),
    }),
    createEnemy({
      id: 'enm_shield_knight',
      name: 'Shield Knight',
      tier: 'elite',
      maxHp: 1400,
      maxPoise: 160,
      poiseRegenPerSec: 30,
      defense: 80,
      attackCadenceSec: 3.2,
      attackDamage: 90,
      description: '방패 기사. 매우 높은 방어력과 강인도, 강인도 회복도 빠르다.',
      color: '#60a5fa',
      patterns: shieldKnightPatterns(),
    }),
    createEnemy({
      id: 'enm_assassin',
      name: 'Shadow Assassin',
      tier: 'elite',
      maxHp: 650,
      maxPoise: 35,
      poiseRegenPerSec: 15,
      defense: 15,
      attackCadenceSec: 1.2,
      attackDamage: 55,
      description: '암살자. 체력은 낮지만 1.2초마다 공격하는 빠른 템포.',
      color: '#c084fc',
      patterns: assassinPatterns(),
    }),
    createEnemy({
      id: 'enm_world_boss',
      name: 'Ashen Colossus',
      tier: 'boss',
      maxHp: 9000,
      maxPoise: 400,
      poiseRegenPerSec: 40,
      defense: 45,
      attackCadenceSec: 4.5,
      attackDamage: 220,
      description: '월드 보스. 거대한 체력·강인도, 느리지만 치명적인 강공격.',
      color: '#f43f5e',
      patterns: worldBossPatterns(),
    }),
  ];
}
