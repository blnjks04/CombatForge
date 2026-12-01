/**
 * Legacy-equivalence harness (tests only): runs every preset weapon against every preset enemy
 * with the autoplay bot for a fixed seed and hashes the complete event stream + judgement log +
 * final numbers. The hashes in `duelEngine.legacy.test.ts` were captured BEFORE the Phase 4 engine
 * changes; any drift means a legacy fight changed.
 */
import { createDefaultProject } from '../../data/presets/defaultPresets';
import { createDuel, runDuel } from './duelEngine';
import { botInput, createBot } from './duelBot';
import type { DuelEvent } from './duelEvents';

/** FNV-1a 32-bit over a string. */
export function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export interface LegacyFightDigest {
  key: string;
  frames: number;
  result: string | null;
  hash: string;
}

/** One fight: weapon × enemy, bot accuracy, seed. */
export function legacyFightDigest(weaponIdx: number, enemyIdx: number, accuracy: number, seed: number, maxFrames = 60 * 60 * 6): LegacyFightDigest {
  const project = createDefaultProject();
  const weapon = project.weapons[weaponIdx];
  const enemy = project.enemies[enemyIdx];
  const d = createDuel({ weapon, enemy, player: project.player, seed });
  const bot = createBot({ accuracy, seed: seed * 7919 + 13 });
  const events: DuelEvent[] = runDuel(d, maxFrames, (x) => botInput(bot, x));
  const s = d.state;
  const payload = JSON.stringify({
    events: events.map((e) => [e.type, e.frame, e.actor, e.intensity, e.position, e.sourceId ?? null, e.damage ?? null, e.unguardable ?? null]),
    log: s.log.map((l) => [l.frame, l.kind, l.text, l.detail ?? null, l.offset ?? null, l.playerFrame ?? null]),
    end: [s.frame, s.status, s.result, s.player.hp, s.player.stamina, s.player.x, s.player.z, s.enemy.hp, s.enemy.poise, s.enemy.x, s.enemy.z],
  });
  return { key: `${weapon.id}×${enemy.id}@${accuracy}/${seed}`, frames: s.frame, result: s.result, hash: fnv1a(payload) };
}

export function allLegacyDigests(): LegacyFightDigest[] {
  const project = createDefaultProject();
  const out: LegacyFightDigest[] = [];
  for (let w = 0; w < project.weapons.length; w++)
    for (let e = 0; e < project.enemies.length; e++)
      for (const [acc, seed] of [
        [0.9, 1],
        [0.5, 3],
      ] as const)
        out.push(legacyFightDigest(w, e, acc, seed));
  return out;
}
