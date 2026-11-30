import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { DuelEvent, DuelEventType } from './duelEvents';
import { duelEventListenerCount, publishDuelEvents } from './duelEvents';
import { DUEL_TRAUMA_DECAY, createDuelShake, duelShake, mapDuelEventToFeel, useDuelFeel } from './duelFeel';
import { useHelpStore } from '../../components/ui/useHelpHotkey';
import { useDuelStore } from './duelRuntime';

vi.mock('../feel/audioSynth', async (orig) => {
  const mod = await orig<typeof import('../feel/audioSynth')>();
  return { ...mod, playSfx: vi.fn(), resumeAudio: vi.fn(() => Promise.resolve()) };
});
const audio = await import('../feel/audioSynth');

const ev = (type: DuelEventType, intensity = 0.5, actor: DuelEvent['actor'] = 'player'): DuelEvent => ({ type, frame: 1, intensity, position: [0, 1, 0], actor });

afterEach(() => {
  vi.mocked(audio.playSfx).mockClear();
  duelShake.reset();
  useHelpStore.setState({ open: false });
  useDuelStore.setState({ status: 'idle' });
});

describe('duel feel mapping', () => {
  it('maps events to the four procedural sounds', () => {
    expect(mapDuelEventToFeel(ev('swing')).sfx?.kind).toBe('swing');
    expect(mapDuelEventToFeel(ev('hit')).sfx?.kind).toBe('impact');
    expect(mapDuelEventToFeel(ev('player_hurt')).sfx?.kind).toBe('impact');
    expect(mapDuelEventToFeel(ev('parry')).sfx?.kind).toBe('parry');
    expect(mapDuelEventToFeel(ev('perfect_parry')).sfx?.kind).toBe('parry');
    expect(mapDuelEventToFeel(ev('dodge')).sfx?.kind).toBe('dodge');
    expect(mapDuelEventToFeel(ev('evade')).sfx?.kind).toBe('dodge');
    for (const t of ['telegraph', 'phase_change', 'parry_fail'] as const) expect(mapDuelEventToFeel(ev(t))).toEqual({ sfx: null, trauma: 0 });
  });

  it('perfect parry is louder / higher than a normal parry; impact intensity follows the event', () => {
    const p = mapDuelEventToFeel(ev('parry')).sfx!;
    const pp = mapDuelEventToFeel(ev('perfect_parry')).sfx!;
    expect(pp.pitch).toBeGreaterThan(p.pitch);
    expect(pp.intensity).toBeGreaterThan(p.intensity);
    expect(mapDuelEventToFeel(ev('hit', 1)).sfx!.intensity).toBeGreaterThan(mapDuelEventToFeel(ev('hit', 0)).sfx!.intensity);
    expect(mapDuelEventToFeel(ev('hit', Number.NaN)).sfx!.intensity).toBeGreaterThan(0);
  });

  it('big moments shake more than normal hits; swings and dodges do not shake', () => {
    const hit = mapDuelEventToFeel(ev('hit')).trauma;
    for (const t of ['player_hurt', 'perfect_parry', 'enemy_stagger', 'ko'] as const) expect(mapDuelEventToFeel(ev(t)).trauma).toBeGreaterThan(hit);
    expect(mapDuelEventToFeel(ev('swing')).trauma).toBe(0);
    expect(mapDuelEventToFeel(ev('dodge')).trauma).toBe(0);
  });
});

describe('duel shake accumulator', () => {
  it('caps trauma at 1, decays linearly and returns exactly zero offsets once settled', () => {
    const s = createDuelShake(3);
    s.add(0.7);
    s.add(0.7);
    expect(s.trauma).toBe(1);
    const o = s.step(0.1);
    expect(s.trauma).toBeCloseTo(1 - DUEL_TRAUMA_DECAY * 0.1, 9);
    expect(Math.hypot(...o.position)).toBeGreaterThan(0);
    for (let i = 0; i < 20; i++) s.step(0.1);
    expect(s.trauma).toBe(0);
    expect(s.step(0.016)).toEqual({ position: [0, 0, 0], lookAt: [0, 0, 0] });
  });

  it('is deterministic for the same seed and time steps and ignores bad input', () => {
    const a = createDuelShake(7);
    const b = createDuelShake(7);
    a.add(0.5);
    b.add(0.5);
    expect(a.step(0.02)).toEqual(b.step(0.02));
    a.add(Number.NaN);
    a.add(-1);
    expect(a.trauma).toBe(b.trauma);
  });
});

describe('useDuelFeel', () => {
  it('subscribes once while mounted, plays sounds, adds trauma and unsubscribes on unmount', () => {
    const before = duelEventListenerCount();
    const { unmount } = renderHook(() => useDuelFeel());
    expect(duelEventListenerCount()).toBe(before + 1);
    publishDuelEvents([ev('hit', 1), ev('perfect_parry')]);
    expect(audio.playSfx).toHaveBeenCalledTimes(2);
    expect(vi.mocked(audio.playSfx).mock.calls[1]).toEqual(['parry', { intensity: 1, pitch: 1.25 }]);
    expect(duelShake.trauma).toBeGreaterThan(0.5);
    unmount();
    expect(duelEventListenerCount()).toBe(before);
    expect(duelShake.trauma).toBe(0);
  });

  it('pauses a running fight when the shortcut help opens', () => {
    renderHook(() => useDuelFeel());
    useDuelStore.setState({ status: 'running' });
    useHelpStore.getState().setOpen(true);
    expect(useDuelStore.getState().status).toBe('paused');
  });
});
