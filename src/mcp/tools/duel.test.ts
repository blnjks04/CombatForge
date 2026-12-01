/**
 * duel_run parity: one headless bot fight (runBotFight) ends exactly like the web Duel tab's autoplay fight with the
 * same seed (duelRuntime: resetDuel → autoplay → tickDuel), and duel_run aggregates are deterministic.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { getDuelTelemetry, type DuelConfig } from '../../features/duel/duelEngine';
import { getDuelEngine, resetDuel, resetDuelRuntime, setDuelAutoplay, setDuelSeed, tickDuel, useDuelStore } from '../../features/duel/duelRuntime';
import { run, runError, sessionFor } from '../testUtil';
import { runBotFight } from './duel';

afterEach(() => resetDuelRuntime());

describe.each(['soulslike_sample', 'feel_showcase'] as const)('duel parity on %s', (preset) => {
  it('runBotFight === the Duel tab autoplay fight with the same seed', () => {
    const s = sessionFor(preset);
    const p = s.project;
    const weapon = p.weapons.find((w) => w.id === p.activeWeaponId) ?? p.weapons[0];
    const enemy = p.enemies.find((e) => e.id === p.activeEnemyId) ?? p.enemies[0];
    const seed = 7;
    const accuracy = useDuelStore.getState().botAccuracy;

    // the web tab: DuelArenaTab's config, the runtime with the Lab store defaults, autoplay on
    resetDuelRuntime();
    setDuelSeed(seed);
    const cfg: DuelConfig = { weapon, enemy, player: p.player, feel: p.feelOptions ?? null, playerHurtboxes: p.playerHurtboxes, enemyCount: 1 };
    resetDuel(cfg);
    setDuelAutoplay(true);
    for (let i = 0; i < 200_000 && useDuelStore.getState().status === 'running'; i++) tickDuel(0.25);
    const web = getDuelTelemetry(getDuelEngine()!);

    const mcp = runBotFight(p, { weapon, enemy, seed, accuracy });
    expect(mcp.capped).toBe(false);
    expect(mcp.telemetry).toEqual(web);
  });
});

describe('duel_run', () => {
  it('is deterministic, counts fights and honours enemyCount / lab options', async () => {
    const s = sessionFor('feel_showcase');
    const a = await run(s, 'duel_run', { fights: 3, seed: 11, verbose: true });
    const b = await run(s, 'duel_run', { fights: 3, seed: 11, verbose: true });
    expect(a).toEqual(b);
    expect(a.fights).toBe(3);
    expect(a.wins + a.deaths + a.timeouts).toBe(3);
    expect(a.perFight.map((f: { seed: number }) => f.seed)).toEqual([11, 12, 13]);
    expect(a.seeds).toEqual([11, 13]);

    const passive = await run(s, 'duel_run', { fights: 2, seed: 1, lab: { passiveEnemy: true } });
    expect(passive.damageTaken.total).toBe(0);
    const pack = await run(s, 'duel_run', { fights: 1, seed: 1, enemyCount: 2 });
    expect(pack.enemyCount).toBe(2);
  });

  it('a capped fight is counted as a timeout', async () => {
    const s = sessionFor('feel_showcase');
    const r = await run(s, 'duel_run', { fights: 1, seed: 1, maxSeconds: 5, verbose: true });
    expect(r.timeouts).toBe(1);
    expect(r.perFight[0].result).toBe('capped');
  });

  it('unknown enemy → not_found', async () => {
    const s = sessionFor('feel_showcase');
    expect((await runError(s, 'duel_run', { enemyId: 'nope' })).code).toBe('not_found');
  });
});
