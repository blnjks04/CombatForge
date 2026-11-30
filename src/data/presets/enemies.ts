import type { EnemyProfile } from '../../types/combat';
import { createEnemy } from '../../lib/factories';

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
    }),
  ];
}
