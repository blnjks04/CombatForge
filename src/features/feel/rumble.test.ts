import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from '@testing-library/react';
import { countRumblePads, playRumble, rumbleParams } from './rumble';
import { cuePreviewTicks, previewCue, runCuePreviewFx } from './cuePreview';
import { isSoundCue } from './audioSynth';
import { resetCombatStore, useCombatStore } from '../../store/useCombatStore';
import { usePlaybackFx } from '../../store/usePlaybackFx';

describe('rumble (Gamepad API)', () => {
  const nav = navigator as Navigator & { getGamepads?: () => unknown[] };
  const orig = nav.getGamepads;
  afterEach(() => {
    Object.defineProperty(nav, 'getGamepads', { value: orig, configurable: true, writable: true });
  });

  it('is a silent no-op without the Gamepad API or pads', () => {
    Object.defineProperty(nav, 'getGamepads', { value: undefined, configurable: true, writable: true });
    expect(playRumble(1, 200)).toBe(0);
    expect(countRumblePads()).toBe(0);
    Object.defineProperty(nav, 'getGamepads', { value: () => [null, null], configurable: true, writable: true });
    expect(playRumble(1, 200)).toBe(0);
  });

  it('drives every connected pad with a dual-rumble effect (clamped), tolerating rejections', () => {
    const calls: unknown[] = [];
    const pad = {
      connected: true,
      vibrationActuator: {
        playEffect: (type: string, p: Record<string, number>) => {
          calls.push([type, p]);
          return Promise.reject(new Error('busy'));
        },
      },
    };
    const legacy = { connected: true, hapticActuators: [{ pulse: (v: number, d: number) => (calls.push(['pulse', v, d]), Promise.resolve(true)) }] };
    Object.defineProperty(nav, 'getGamepads', { value: () => [pad, null, legacy, { connected: true }], configurable: true, writable: true });
    expect(countRumblePads()).toBe(2);
    expect(playRumble(1.7, 250)).toBe(2);
    expect(calls[0]).toEqual(['dual-rumble', { startDelay: 0, duration: 250, strongMagnitude: 1, weakMagnitude: 0.6 }]);
    expect(calls[1]).toEqual(['pulse', 1, 250]);
    expect(playRumble(0, 250)).toBe(0);
    expect(rumbleParams(0.5, 1)).toEqual({ strong: 0.5, weak: 0.3, duration: 16 });
  });
});

describe('cue preview (all nine kinds)', () => {
  let cbs: FrameRequestCallback[] = [];
  beforeEach(() => {
    resetCombatStore();
    usePlaybackFx.getState().reset();
    cbs = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => cbs.push(cb));
    vi.stubGlobal('cancelAnimationFrame', () => {});
  });
  afterEach(() => vi.unstubAllGlobals());
  const frame = (ts: number) =>
    act(() => {
      const l = cbs;
      cbs = [];
      for (const cb of l) cb(ts);
    });

  it('expands visual kinds with the feel timeline, scaled by FeelOptions', () => {
    expect(cuePreviewTicks({ type: 'sfx_swing', intensity: 1 })).toEqual([]);
    expect(cuePreviewTicks({ type: 'vfx_spark', intensity: 1 })).toEqual([]);
    const flash = cuePreviewTicks({ type: 'screen_flash', intensity: 0.8, durationFrames: 6 });
    expect(flash[0].camera.screenFlash.opacity).toBeCloseTo(0.8);
    expect(flash.length).toBeGreaterThanOrEqual(6);
    const half = cuePreviewTicks({ type: 'screen_flash', intensity: 0.8 }, { shakeScale: 1, flashScale: 0.5, hitstopScale: 1, rumbleScale: 1, slowMoScale: 1 });
    expect(half[0].camera.screenFlash.opacity).toBeCloseTo(0.4);
    expect(cuePreviewTicks({ type: 'fov_kick', intensity: 1, fovDeg: 8 })[0].camera.fovKickDeg).toBeCloseTo(8);
    expect(cuePreviewTicks({ type: 'hit_flash', intensity: 1, color: '#ff0000' })[0].victim).toMatchObject({ flash: 1, flashColor: '#ff0000' });
    expect(cuePreviewTicks({ type: 'rumble', intensity: 0.6 })[0].camera.rumble).toBeCloseTo(0.6);
    const slow = cuePreviewTicks({ type: 'slow_mo', intensity: 1, timeScale: 0.4, durationFrames: 10 });
    expect(slow.length).toBe(11);
    expect(slow[5].timeScale).toBeCloseTo(0.4);
    expect(cuePreviewTicks({ type: 'camera_shake', intensity: 1 })[1].camera.shake.trauma).toBeGreaterThan(0);
  });

  it('publishes the one-shot effect holding the playhead, then returns to idle', () => {
    useCombatStore.getState().setCurrentFrame(7);
    const n = runCuePreviewFx({ type: 'screen_flash', intensity: 1, durationFrames: 4 }, { feel: null });
    expect(n).toBeGreaterThan(0);
    frame(0);
    expect(usePlaybackFx.getState()).toMatchObject({ source: 'playing', frame: 7 });
    expect(usePlaybackFx.getState().camera.screenFlash.opacity).toBeCloseTo(1);
    frame(1000);
    expect(usePlaybackFx.getState()).toMatchObject({ source: 'idle', frame: 7 });
    // never while the clock plays
    useCombatStore.getState().play();
    expect(runCuePreviewFx({ type: 'screen_flash', intensity: 1 })).toBe(0);
  });

  it('previewCue never throws for any kind; sound kinds are flagged', async () => {
    for (const type of ['camera_shake', 'sfx_swing', 'sfx_impact', 'vfx_spark', 'rumble', 'hit_flash', 'screen_flash', 'fov_kick', 'slow_mo'] as const)
      await expect(previewCue({ type, intensity: 0.5 })).resolves.toBeUndefined();
    expect(['rumble', 'slow_mo', 'sfx_swing', 'sfx_impact'].every((t) => isSoundCue(t as never))).toBe(true);
    expect(['hit_flash', 'screen_flash', 'fov_kick', 'camera_shake', 'vfx_spark'].some((t) => isSoundCue(t as never))).toBe(false);
  });
});
