/**
 * Duel Arena feel wiring (Phase 3-2, Worker E): combat events -> procedural SFX + camera shake.
 *
 * - `mapDuelEventToFeel(event)` (pure): which sound to play and how much camera trauma to add.
 *     swing -> 'swing' · hit / player_hurt -> 'impact' (intensity from the event) ·
 *     parry -> 'parry' · perfect_parry -> 'parry' (louder, higher pitch) · dodge / evade -> 'dodge' ·
 *     ko -> heavy 'impact'. Trauma is largest on player_hurt, perfect_parry, enemy_stagger, ko, death.
 * - `createDuelShake()` (pure): trauma accumulator (capped at 1, linear decay per real second),
 *   amplitude = trauma², smooth seeded value noise per axis (deterministic for a given time).
 * - `useDuelFeel()`: subscribes to `subscribeDuelEvents` once while the Duel tab is mounted
 *   (unsubscribes on unmount), resumes the AudioContext on the first gesture in the tab, and
 *   pauses a running fight when the shortcut help opens.
 * - `DuelShakeDriver` (inside the duel Canvas, mounted before DuelCameraRig): decays the shake
 *   every animation frame and writes it into `duelCameraOffset`, which the follow camera adds
 *   after its shot. Reset to zeros on unmount.
 * Audio respects `useAudioSettings` (mute / volume) inside `playSfx`; voice limiting (B) keeps
 * Autoplay at 4× from piling up sounds.
 *
 * v3 (Phase 4-1): blocked / guard_break / reaction / charge events have their own sounds and
 * trauma; 'cue' events (v3 cue kinds or trigger-based cues of the player's move) go through
 * `applyDuelCue`: camera_shake / sfx_* as before, rumble (Gamepad vibrationActuator when present +
 * on-screen indicator), screen_flash, hit_flash (victim), fov_kick (duelCueFx) and slow_mo
 * (`setDuelTimeScale`, real ticks). Every v3 output is scaled by the project's FeelOptions
 * (`resolveFeelOptions`); camera trauma by shakeScale (absent options = 1 = legacy).
 */
import { useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import type { FeelOptions, Vec3 } from '../../types/combat';
import { resolveFeelOptions } from '../../lib/hitFeel';
import { useCombatStore } from '../../store/useCombatStore';
import { useHelpStore } from '../../components/ui/useHelpHotkey';
import { playSfx, resumeAudio, type SfxKind } from '../feel/audioSynth';
import { smoothNoise } from '../feel/cameraShake';
import { duelCameraOffset } from './duelCamera';
import { type DuelCuePayload, type DuelEvent, subscribeDuelEvents } from './duelEvents';
import { pauseDuel, setDuelTimeScale, useDuelStore } from './duelRuntime';
import { duelCueFx, resetDuelCueFx, triggerFx } from './duelCueFx';

export interface DuelFeelResponse {
  sfx: { kind: SfxKind; intensity: number; pitch: number } | null;
  /** Camera trauma to add (0..1). */
  trauma: number;
}

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);

/** Sound + camera trauma for one duel event (pure). */
export function mapDuelEventToFeel(e: Pick<DuelEvent, 'type' | 'intensity' | 'actor'> & Pick<Partial<DuelEvent>, 'reaction'>): DuelFeelResponse {
  const i = clamp01(e.intensity);
  switch (e.type) {
    case 'swing':
      return { sfx: { kind: 'swing', intensity: 0.35 + 0.45 * i, pitch: e.actor === 'enemy' ? 0.82 : 1 }, trauma: 0 };
    case 'hit':
      return { sfx: { kind: 'impact', intensity: 0.5 + 0.5 * i, pitch: 1 }, trauma: 0.18 + 0.3 * i };
    case 'player_hurt':
      return { sfx: { kind: 'impact', intensity: 0.65 + 0.35 * i, pitch: 0.8 }, trauma: 0.45 + 0.35 * i };
    case 'parry':
      return { sfx: { kind: 'parry', intensity: 0.7, pitch: 1 }, trauma: 0.22 };
    case 'perfect_parry':
      return { sfx: { kind: 'parry', intensity: 1, pitch: 1.25 }, trauma: 0.5 };
    case 'dodge':
      return { sfx: { kind: 'dodge', intensity: 0.6, pitch: 1 }, trauma: 0 };
    case 'evade':
      return { sfx: { kind: 'dodge', intensity: 0.45, pitch: 1.2 }, trauma: 0 };
    case 'enemy_stagger':
      return { sfx: null, trauma: 0.45 };
    case 'ko':
      return { sfx: { kind: 'impact', intensity: 1, pitch: 0.7 }, trauma: 0.85 };
    case 'death':
      return { sfx: null, trauma: 0.7 };
    case 'blocked':
      return { sfx: { kind: 'parry', intensity: 0.45 + 0.35 * i, pitch: 0.7 }, trauma: 0.12 + 0.12 * i };
    case 'guard_break':
      return { sfx: { kind: 'impact', intensity: 0.95, pitch: 0.6 }, trauma: 0.6 };
    case 'reaction':
      return { sfx: null, trauma: e.reaction === 'knockdown' ? 0.35 : e.reaction === 'launch' ? 0.28 : e.reaction === 'stagger' ? 0.2 : 0 };
    case 'charge':
      return { sfx: { kind: 'swing', intensity: 0.3 + 0.5 * i, pitch: 0.6 + 0.4 * i }, trauma: 0.05 * i };
    default:
      return { sfx: null, trauma: 0 };
  }
}

/** Trauma lost per real second (a full-trauma shake settles in ~0.6 s). */
export const DUEL_TRAUMA_DECAY = 1.7;
/** Max camera position / look-at offsets at trauma 1 (meters, world). */
export const DUEL_SHAKE_POSITION: Vec3 = [0.16, 0.12, 0.16];
export const DUEL_SHAKE_LOOK: Vec3 = [0.1, 0.08, 0.1];
/** Noise lattice points per second. */
const NOISE_HZ = 26;

export interface DuelShake {
  trauma: number;
  time: number;
  /** Adds trauma (capped at 1). */
  add: (t: number) => void;
  /** Advances by `dtSec` (decays trauma) and returns the offsets to apply this frame. */
  step: (dtSec: number) => { position: Vec3; lookAt: Vec3 };
  reset: () => void;
}

export function createDuelShake(seed = 1): DuelShake {
  const s: DuelShake = {
    trauma: 0,
    time: 0,
    add: (t) => {
      if (Number.isFinite(t) && t > 0) s.trauma = Math.min(1, s.trauma + t);
    },
    step: (dtSec) => {
      const dt = Number.isFinite(dtSec) ? Math.max(0, Math.min(dtSec, 0.1)) : 0;
      s.time += dt;
      s.trauma = Math.max(0, s.trauma - DUEL_TRAUMA_DECAY * dt);
      if (s.trauma <= 0) return { position: [0, 0, 0], lookAt: [0, 0, 0] };
      const amp = s.trauma * s.trauma;
      const t = s.time * NOISE_HZ;
      const n = (k: number) => smoothNoise(t + k * 13.7, seed * 7919 + k * 104729);
      return {
        position: [amp * DUEL_SHAKE_POSITION[0] * n(0), amp * DUEL_SHAKE_POSITION[1] * n(1), amp * DUEL_SHAKE_POSITION[2] * n(2)],
        lookAt: [amp * DUEL_SHAKE_LOOK[0] * n(3), amp * DUEL_SHAKE_LOOK[1] * n(4), amp * DUEL_SHAKE_LOOK[2] * n(5)],
      };
    },
    reset: () => {
      s.trauma = 0;
      s.time = 0;
    },
  };
  return s;
}

/** The live arena shake (one Duel tab at a time). */
export const duelShake = createDuelShake();

/** Plays the sound and adds the trauma of one live event (v3: cue events → `applyDuelCue`). */
export function applyDuelFeel(e: DuelEvent, opts: FeelOptions = resolveFeelOptions(useCombatStore.getState().project)): void {
  if (e.type === 'cue') {
    if (e.cue) applyDuelCue(e.cue, opts);
    return;
  }
  const r = mapDuelEventToFeel(e);
  if (r.sfx) playSfx(r.sfx.kind, { intensity: r.sfx.intensity, pitch: r.sfx.pitch });
  duelShake.add(r.trauma * opts.shakeScale);
}

const DEFAULT_CUE_FRAMES: Record<string, number> = { rumble: 12, screen_flash: 8, hit_flash: 6, fov_kick: 14, slow_mo: 20, camera_shake: 8 };

/** Vibrates every connected gamepad that supports it (no-op otherwise). */
function rumblePads(magnitude: number, durMs: number): void {
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { getGamepads?: () => (Gamepad | null)[] }) : null;
  for (const pad of nav?.getGamepads?.() ?? []) {
    const act = (pad as (Gamepad & { vibrationActuator?: { playEffect?: (t: string, p: object) => Promise<unknown> } }) | null)?.vibrationActuator;
    act?.playEffect?.('dual-rumble', { duration: durMs, strongMagnitude: magnitude, weakMagnitude: magnitude * 0.6 })?.catch?.(() => undefined);
  }
}

/** One v3 feedback cue fired by the player's move, scaled by FeelOptions. */
export function applyDuelCue(c: DuelCuePayload, opts: FeelOptions): void {
  const i = Math.max(0, Number.isFinite(c.intensity) ? c.intensity : 0);
  const frames = c.durationFrames && c.durationFrames > 0 ? c.durationFrames : (DEFAULT_CUE_FRAMES[c.type] ?? 8);
  switch (c.type) {
    case 'camera_shake':
      duelShake.add(Math.min(1, 0.5 * i) * opts.shakeScale);
      return;
    case 'sfx_swing':
      playSfx('swing', { intensity: Math.min(1, i), pitch: c.pitch ?? 1 });
      return;
    case 'sfx_impact':
      playSfx('impact', { intensity: Math.min(1, i), pitch: c.pitch ?? 1 });
      return;
    case 'rumble': {
      const m = Math.min(1, i * opts.rumbleScale);
      if (m <= 0) return;
      triggerFx(duelCueFx.rumble, m, frames);
      duelCueFx.counts.rumble++;
      rumblePads(m, (frames * 1000) / 60);
      return;
    }
    case 'screen_flash': {
      const o = Math.min(1, i * opts.flashScale);
      if (o <= 0) return;
      triggerFx(duelCueFx.flash, o, frames, c.color ?? '#ffffff');
      duelCueFx.counts.screen_flash++;
      return;
    }
    case 'hit_flash': {
      const o = Math.min(1, i * opts.flashScale);
      if (o <= 0) return;
      triggerFx(duelCueFx.hitFlash, o, frames, c.color ?? '#ffffff');
      duelCueFx.counts.hit_flash++;
      return;
    }
    case 'fov_kick': {
      const deg = (c.fovDeg ?? 6 * i) * opts.shakeScale;
      if (!deg) return;
      triggerFx(duelCueFx.fov, deg, frames);
      duelCueFx.counts.fov_kick++;
      return;
    }
    case 'slow_mo': {
      const ts = Math.min(1, Math.max(0.05, c.timeScale ?? 0.3));
      const scaled = 1 - (1 - ts) * Math.max(0, Math.min(1, opts.slowMoScale));
      if (scaled >= 1) return;
      setDuelTimeScale(scaled, frames);
      duelCueFx.counts.slow_mo++;
      return;
    }
    default:
      return;
  }
}

/**
 * Duel tab feel wiring: one event subscription while mounted, AudioContext resume on the first
 * pointer / key gesture, and the fight pauses when the shortcut help opens (so `?` = Shift+/
 * cannot let the fight run on behind the dialog).
 */
export function useDuelFeel(): void {
  useEffect(() => {
    const off = subscribeDuelEvents((e) => applyDuelFeel(e));
    const resume = () => void resumeAudio();
    window.addEventListener('pointerdown', resume, true);
    window.addEventListener('keydown', resume, true);
    const offHelp = useHelpStore.subscribe((s, prev) => {
      if (s.open && !prev.open && useDuelStore.getState().status === 'running') pauseDuel();
    });
    return () => {
      off();
      offHelp();
      window.removeEventListener('pointerdown', resume, true);
      window.removeEventListener('keydown', resume, true);
      duelShake.reset();
      resetDuelCueFx();
    };
  }, []);
}

function writeOffset(o: { position: Vec3; lookAt: Vec3 }): void {
  for (let k = 0; k < 3; k++) {
    duelCameraOffset.position[k] = o.position[k];
    duelCameraOffset.lookAt[k] = o.lookAt[k];
  }
}

/** Lives inside the duel <Canvas>, BEFORE <DuelCameraRig/>: writes the decaying shake into duelCameraOffset. */
export function DuelShakeDriver(): null {
  useEffect(
    () => () => {
      duelShake.reset();
      writeOffset({ position: [0, 0, 0], lookAt: [0, 0, 0] });
    },
    [],
  );
  useFrame((_, delta) => writeOffset(duelShake.step(delta)));
  return null;
}
