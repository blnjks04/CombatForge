import { describe, expect, it } from 'vitest';
import { allLegacyDigests } from './duelLegacyHarness';

/**
 * Captured with the Phase 3 engine (before any Phase 4 change), preset data, bot accuracy / seed as
 * in the key. Every event (type, frame, actor, intensity, position, source, damage), every log
 * line and the final numbers are hashed: a legacy fight must stay bit-identical.
 */
const BASELINE: Record<string, { frames: number; result: string; hash: string }> = {
  'wpn_greatsword×enm_grunt@0.9/1': { frames: 369, result: 'ko', hash: '85b49853' },
  'wpn_greatsword×enm_grunt@0.5/3': { frames: 387, result: 'ko', hash: '802a6038' },
  'wpn_greatsword×enm_shield_knight@0.9/1': { frames: 1533, result: 'ko', hash: '5f41d15c' },
  'wpn_greatsword×enm_shield_knight@0.5/3': { frames: 1604, result: 'ko', hash: '3b241138' },
  'wpn_greatsword×enm_assassin@0.9/1': { frames: 472, result: 'ko', hash: '13233aec' },
  'wpn_greatsword×enm_assassin@0.5/3': { frames: 543, result: 'ko', hash: 'df32329a' },
  'wpn_greatsword×enm_world_boss@0.9/1': { frames: 7074, result: 'death', hash: 'b441fdaf' },
  'wpn_greatsword×enm_world_boss@0.5/3': { frames: 1148, result: 'death', hash: 'e466f839' },
  'wpn_katana×enm_grunt@0.9/1': { frames: 241, result: 'ko', hash: 'de1174e1' },
  'wpn_katana×enm_grunt@0.5/3': { frames: 279, result: 'ko', hash: '8a0ccd2c' },
  'wpn_katana×enm_shield_knight@0.9/1': { frames: 1207, result: 'ko', hash: 'd87a0f22' },
  'wpn_katana×enm_shield_knight@0.5/3': { frames: 1542, result: 'ko', hash: '4db1e65a' },
  'wpn_katana×enm_assassin@0.9/1': { frames: 335, result: 'ko', hash: '47ae63b4' },
  'wpn_katana×enm_assassin@0.5/3': { frames: 429, result: 'ko', hash: '6ea009e4' },
  'wpn_katana×enm_world_boss@0.9/1': { frames: 7272, result: 'ko', hash: 'bf2c655c' },
  'wpn_katana×enm_world_boss@0.5/3': { frames: 1172, result: 'death', hash: '655cd456' },
  'wpn_twin_daggers×enm_grunt@0.9/1': { frames: 463, result: 'ko', hash: '62024e94' },
  'wpn_twin_daggers×enm_grunt@0.5/3': { frames: 329, result: 'ko', hash: '5dc1adfd' },
  'wpn_twin_daggers×enm_shield_knight@0.9/1': { frames: 2310, result: 'ko', hash: '9ffece35' },
  'wpn_twin_daggers×enm_shield_knight@0.5/3': { frames: 2110, result: 'ko', hash: 'eae1b9f7' },
  'wpn_twin_daggers×enm_assassin@0.9/1': { frames: 743, result: 'ko', hash: '28f9b02f' },
  'wpn_twin_daggers×enm_assassin@0.5/3': { frames: 521, result: 'ko', hash: 'fb03c9d6' },
  'wpn_twin_daggers×enm_world_boss@0.9/1': { frames: 7649, result: 'death', hash: '7ddc373c' },
  'wpn_twin_daggers×enm_world_boss@0.5/3': { frames: 1201, result: 'death', hash: '3620b987' },
};

describe('duel engine: legacy equivalence (captured before Phase 4)', () => {
  it('every preset weapon × preset enemy bot fight is bit-identical to the pre-v3 engine', () => {
    const digests = allLegacyDigests();
    expect(digests).toHaveLength(Object.keys(BASELINE).length);
    for (const d of digests) expect({ key: d.key, frames: d.frames, result: d.result, hash: d.hash }).toEqual({ key: d.key, ...BASELINE[d.key] });
  });
});
