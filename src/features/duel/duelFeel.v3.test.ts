import { afterEach, describe, expect, it } from 'vitest';
import { createFeelOptions } from '../../lib/factories';
import { applyDuelCue, duelShake, mapDuelEventToFeel } from './duelFeel';
import { duelCueFx, resetDuelCueFx } from './duelCueFx';
import { getDuelTimeScale, resetDuelRuntime } from './duelRuntime';

afterEach(() => {
  resetDuelCueFx();
  duelShake.reset();
  resetDuelRuntime();
});

describe('duelFeel v3', () => {
  it('maps the new combat events', () => {
    expect(mapDuelEventToFeel({ type: 'blocked', intensity: 1, actor: 'player' }).sfx?.kind).toBe('parry');
    expect(mapDuelEventToFeel({ type: 'guard_break', intensity: 1, actor: 'player' }).trauma).toBeGreaterThan(0.5);
    expect(mapDuelEventToFeel({ type: 'reaction', intensity: 1, actor: 'enemy', reaction: 'knockdown' }).trauma).toBeGreaterThan(0);
    expect(mapDuelEventToFeel({ type: 'reaction', intensity: 1, actor: 'enemy', reaction: 'flinch' }).trauma).toBe(0);
  });

  it('cue kinds are scaled by FeelOptions (0 = off)', () => {
    applyDuelCue({ id: 'c1', type: 'screen_flash', intensity: 0.8, durationFrames: 6 }, createFeelOptions({ flashScale: 0.5 }));
    expect(duelCueFx.flash.peak).toBeCloseTo(0.4);
    expect(duelCueFx.counts.screen_flash).toBe(1);
    applyDuelCue({ id: 'c2', type: 'screen_flash', intensity: 1 }, createFeelOptions({ flashScale: 0 }));
    expect(duelCueFx.counts.screen_flash).toBe(1);

    applyDuelCue({ id: 'c3', type: 'fov_kick', intensity: 1, fovDeg: 8 }, createFeelOptions());
    expect(duelCueFx.fov.peak).toBe(8);
    applyDuelCue({ id: 'c4', type: 'rumble', intensity: 1 }, createFeelOptions({ rumbleScale: 0.25 }));
    expect(duelCueFx.rumble.peak).toBe(0.25);
  });

  it('slow_mo sets the runtime time scale, scaled toward 1 by slowMoScale', () => {
    applyDuelCue({ id: 's', type: 'slow_mo', intensity: 1, timeScale: 0.2, durationFrames: 30 }, createFeelOptions({ slowMoScale: 0.5 }));
    expect(getDuelTimeScale()).toBeCloseTo(0.6);
    resetDuelRuntime();
    applyDuelCue({ id: 's', type: 'slow_mo', intensity: 1, timeScale: 0.2 }, createFeelOptions({ slowMoScale: 0 }));
    expect(getDuelTimeScale()).toBe(1);
  });
});

describe('enemy hit flash override (Phase 4-2, Mannequin flash prop)', () => {
  afterEach(() => resetDuelCueFx());

  it('lights only the most recently damaged enemy, with the cue colour and envelope', async () => {
    const { enemyHitFlash, isHitFlashTarget, triggerFx } = await import('./duelCueFx');
    const enemies = [{ lastDamageFrame: 10 }, { lastDamageFrame: 42 }, { lastDamageFrame: -1e9 }];
    expect(isHitFlashTarget(enemies, 1)).toBe(true);
    expect(isHitFlashTarget(enemies, 0)).toBe(false);
    expect(isHitFlashTarget([{ lastDamageFrame: -1e9 }], 0)).toBe(true);
    expect(isHitFlashTarget(enemies, 7)).toBe(false);
    // idle cue: no override
    expect(enemyHitFlash(enemies, 1)).toBeNull();
    triggerFx(duelCueFx.hitFlash, 0.8, 12, '#ff3300');
    const t = duelCueFx.hitFlash.start + duelCueFx.hitFlash.durMs * 0.12; // envelope peak
    expect(enemyHitFlash(enemies, 1, t)).toEqual({ amount: expect.closeTo(0.8, 5), color: '#ff3300' });
    expect(enemyHitFlash(enemies, 0, t)).toBeNull();
    expect(enemyHitFlash(enemies, 1, duelCueFx.hitFlash.start + duelCueFx.hitFlash.durMs + 1)).toBeNull();
  });
});
