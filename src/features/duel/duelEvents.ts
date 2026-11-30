/**
 * Duel Arena combat event hook (for audio / camera shake wiring, ARCHITECTURE §10.5).
 *
 * The engine (`stepDuel`) returns the events of every fixed 60 Hz step; the real-time loop in
 * `duelRuntime.ts` publishes them here after each step, in order. Nothing in Duel Arena plays
 * sounds or shakes the camera itself; subscribe instead:
 *
 * ```ts
 * import { subscribeDuelEvents } from '../duel';
 * const off = subscribeDuelEvents((e) => {
 *   if (e.type === 'hit') playSfx('impact', { intensity: e.intensity });
 * });
 * // later: off();
 * ```
 *
 * Events are only published by the live loop (not by unit tests or headless simulations), and
 * never while the duel is paused. Listener errors are caught so one listener cannot break the loop.
 */
import type { Vec3 } from '../../types/combat';

export type DuelEventType =
  /** A fighter's attack reached its first active frame (player move or enemy pattern). */
  | 'swing'
  /** The player's hitbox connected with the enemy. */
  | 'hit'
  | 'perfect_parry'
  | 'parry'
  /** Parry pressed too early / too late, or against an unguardable attack. */
  | 'parry_fail'
  /** An enemy attack was avoided (i-frames or spacing). */
  | 'evade'
  /** The player started a dodge (roll / step). */
  | 'dodge'
  /** The enemy's attack connected with the player. */
  | 'player_hurt'
  /** The enemy was staggered (poise break or parry recoil). */
  | 'enemy_stagger'
  /** An enemy attack started telegraphing (`unguardable` tells red vs normal). */
  | 'telegraph'
  /** The boss entered a new phase. */
  | 'phase_change'
  /** The enemy was defeated. */
  | 'ko'
  /** The player died. */
  | 'death';

export interface DuelEvent {
  type: DuelEventType;
  /** Engine frame (0-based fixed step index) the event happened on. */
  frame: number;
  /** 0..1 suggested strength (damage / poise relative to the fighter's pool). */
  intensity: number;
  /** World position (meters, three.js coords) where it happened: contact point or fighter chest. */
  position: Vec3;
  /** Who performed the action. */
  actor: 'player' | 'enemy';
  /** Pattern id for enemy-driven events, move id for player-driven events. */
  sourceId?: string;
  unguardable?: boolean;
  /** Damage dealt by `hit` / `player_hurt`. */
  damage?: number;
}

export type DuelEventListener = (event: DuelEvent) => void;

const listeners = new Set<DuelEventListener>();

/** Registers a listener for live duel events. Returns the unsubscribe function. */
export function subscribeDuelEvents(listener: DuelEventListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Publishes events to every listener (called by the duel runtime). */
export function publishDuelEvents(events: readonly DuelEvent[]): void {
  if (events.length === 0 || listeners.size === 0) return;
  for (const e of events) {
    for (const l of [...listeners]) {
      try {
        l(e);
      } catch {
        // A faulty listener must not stop the fight loop.
      }
    }
  }
}

/** Number of active listeners (diagnostics / tests). */
export function duelEventListenerCount(): number {
  return listeners.size;
}
