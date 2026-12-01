/**
 * Project presets (ARCHITECTURE §7). The exported API is a contract used by the
 * store and the toolbar:
 *
 *   ProjectPreset, PROJECT_PRESETS, DEFAULT_PRESET_ID, getPresetById(), createDefaultProject()
 *
 * Every preset except `blank_project` is fully deterministic (stable ids everywhere).
 */
import type { CombatProject, WeaponArchetype } from '../../types/combat';
import { PROJECT_SCHEMA_VERSION } from '../../types/combat';
import { createEmptyProject, createPlayerStats } from '../../lib/factories';
import { buildGreatsword } from './greatsword';
import { buildKatana } from './katana';
import { buildTwinDaggers } from './twinDaggers';
import { buildEnemies } from './enemies';
import { buildFeelShowcaseProject } from './feelShowcase';

export interface ProjectPreset {
  id: string;
  name: string;
  description: string;
  /** Builds a fresh project. Must be deterministic (stable ids) so tests can target ids. */
  build: () => CombatProject;
}

function assemble(name: string, weapons: WeaponArchetype[]): CombatProject {
  const enemies = buildEnemies();
  const weapon = weapons[0];
  return {
    version: PROJECT_SCHEMA_VERSION,
    name,
    weapons,
    enemies,
    player: createPlayerStats(),
    activeWeaponId: weapon?.id ?? null,
    activeMoveId: weapon?.moves[0]?.id ?? null,
    activeEnemyId: enemies[0]?.id ?? null,
  };
}

export const PROJECT_PRESETS: ProjectPreset[] = [
  {
    id: 'soulslike_sample',
    name: 'Soulslike Sample (3 Weapons)',
    description: '대검 · 카타나 · 쌍단검 + 적 4종',
    build: () => assemble('Soulslike Sample', [buildGreatsword(), buildKatana(), buildTwinDaggers()]),
  },
  {
    id: 'greatsword_only',
    name: 'Greatsword Only',
    description: '대검 1종 + 적 4종',
    build: () => assemble('Greatsword Study', [buildGreatsword()]),
  },
  {
    id: 'katana_only',
    name: 'Katana Only',
    description: '카타나 1종 + 적 4종',
    build: () => assemble('Katana Study', [buildKatana()]),
  },
  {
    id: 'twin_daggers_only',
    name: 'Twin Daggers Only',
    description: '쌍단검 1종 + 적 4종',
    build: () => assemble('Twin Daggers Study', [buildTwinDaggers()]),
  },
  {
    id: 'feel_showcase',
    name: 'Feel Showcase',
    description: 'v3 타격감 예제 장검 1종 + 적 6종',
    build: buildFeelShowcaseProject,
  },
  {
    id: 'blank_project',
    name: 'Blank Project',
    description: '기본 무기 1종 + 훈련용 더미',
    build: () => createEmptyProject('Blank Project'),
  },
];

export const DEFAULT_PRESET_ID = 'soulslike_sample';

export function getPresetById(id: string): ProjectPreset | undefined {
  return PROJECT_PRESETS.find((p) => p.id === id);
}

export function createDefaultProject(): CombatProject {
  return (getPresetById(DEFAULT_PRESET_ID) ?? PROJECT_PRESETS[0]).build();
}
