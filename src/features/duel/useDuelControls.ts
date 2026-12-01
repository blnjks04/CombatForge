import { useEffect } from 'react';
import { useHelpStore } from '../../components/ui/useHelpHotkey';
import type { DuelAction } from './duelEngine';
import {
  type DuelHoldButton,
  type DuelMoveKey,
  queueDuelInput,
  queueDuelTargetCycle,
  releaseDuelControls,
  setDuelHeld,
  setDuelMoveKey,
  setDuelPadStick,
  tickDuel,
  useDuelStore,
} from './duelRuntime';

/** `target` = cycle the lock-on target (1 : N). */
export type DuelKeyAction = DuelAction | 'reset' | 'target';

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.tagName !== 'string') return false;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable === true;
}

/**
 * Key → duel action (ARCHITECTURE §10.6). Matched by `e.code` first so letters also work with a
 * Korean (or any non-Latin) IME / layout, then by `e.key`. v3: `I` = jump. 1 : N: `Q` = next target.
 */
export function mapDuelKey(e: Pick<KeyboardEvent, 'code' | 'key'>): DuelKeyAction | null {
  switch (e.code) {
    case 'KeyJ':
      return 'light';
    case 'KeyK':
      return 'heavy';
    case 'Space':
      return 'dodge';
    case 'KeyF':
    case 'ShiftLeft':
    case 'ShiftRight':
      return 'parry';
    case 'KeyR':
      return 'reset';
    case 'KeyI':
      return 'jump';
    case 'KeyQ':
      return 'target';
  }
  const k = (e.key ?? '').toLowerCase();
  if (k === 'j') return 'light';
  if (k === 'k') return 'heavy';
  if (k === ' ') return 'dodge';
  if (k === 'f' || k === 'shift') return 'parry';
  if (k === 'r') return 'reset';
  if (k === 'i') return 'jump';
  if (k === 'q') return 'target';
  return null;
}

/** v3 held buttons: J / K (charge) and L (guard). */
export function mapDuelHoldKey(e: Pick<KeyboardEvent, 'code' | 'key'>): DuelHoldButton | null {
  if (e.code === 'KeyJ') return 'light';
  if (e.code === 'KeyK') return 'heavy';
  if (e.code === 'KeyL') return 'guard';
  const k = (e.key ?? '').toLowerCase();
  if (k === 'j') return 'light';
  if (k === 'k') return 'heavy';
  if (k === 'l') return 'guard';
  return null;
}

/** v3 movement: WASD (lock-on space: W toward the enemy, D = right). */
export function mapDuelMoveKey(e: Pick<KeyboardEvent, 'code' | 'key'>): DuelMoveKey | null {
  switch (e.code) {
    case 'KeyW':
      return 'up';
    case 'KeyS':
      return 'down';
    case 'KeyA':
      return 'left';
    case 'KeyD':
      return 'right';
  }
  const k = (e.key ?? '').toLowerCase();
  if (k === 'w') return 'up';
  if (k === 's') return 'down';
  if (k === 'a') return 'left';
  if (k === 'd') return 'right';
  return null;
}

/**
 * Duel hotkeys while the Duel Arena tab is mounted: J light, K heavy, Space dodge, F/Shift parry,
 * R reset; v3: I jump, hold L guard, hold J / K to charge, WASD move; 1 : N: Q cycles the target.
 * Ignored while typing, with Ctrl/Meta/Alt, and while the shortcut help is open.
 */
export function useDuelControls(onReset: () => void): void {
  useEffect(() => {
    const blocked = (e: KeyboardEvent) => e.ctrlKey || e.metaKey || e.altKey || useHelpStore.getState().open || isTyping(e.target);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || blocked(e)) return;
      const action = mapDuelKey(e);
      const hold = mapDuelHoldKey(e);
      const move = mapDuelMoveKey(e);
      if (!action && !hold && !move) return;
      // Space must not click the focused button or scroll; the letters must not trigger browser find.
      e.preventDefault();
      if (hold) setDuelHeld(hold, true);
      if (move) setDuelMoveKey(move, true);
      if (e.repeat || !action) return;
      if (action === 'reset') onReset();
      else if (action === 'target') queueDuelTargetCycle();
      else queueDuelInput(action);
    };
    // Space activates a focused <button> on keyup in some browsers: swallow it as well.
    const onKeyUp = (e: KeyboardEvent) => {
      const hold = mapDuelHoldKey(e);
      const move = mapDuelMoveKey(e);
      if (hold) setDuelHeld(hold, false);
      if (move) setDuelMoveKey(move, false);
      if (e.code === 'Space' && !blocked(e)) e.preventDefault();
    };
    const onBlur = () => releaseDuelControls();
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
      releaseDuelControls();
    };
  }, [onReset]);
}

// ----------------------------------------------------------------------------- gamepad (v3)

/** Standard-mapping gamepad buttons → duel presses / holds. */
const PAD_PRESS: Partial<Record<number, DuelAction>> = { 0: 'jump', 1: 'dodge', 2: 'light', 3: 'heavy', 5: 'light', 6: 'parry', 7: 'heavy' };
const PAD_HOLD: Partial<Record<number, DuelHoldButton>> = { 2: 'light', 3: 'heavy', 4: 'guard', 5: 'light', 7: 'heavy' };
/** 1 : N: right-stick click (R3) cycles the lock-on target. */
const PAD_TARGET_BUTTON = 11;
const PAD_DEADZONE = 0.2;
const padPrev = new Map<number, boolean[]>();

/**
 * Polls the Gamepad API once (called from the animation loop): left stick → movement, A jump,
 * B dodge, X / RB light, Y / RT heavy, LT parry, LB guard (hold); light / heavy buttons also hold
 * (charge), R3 next target (1 : N). Rising edges become presses. No-op without a connected pad.
 */
export function pollDuelGamepads(): void {
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { getGamepads?: () => (Gamepad | null)[] }) : null;
  const pads = nav?.getGamepads?.() ?? [];
  let sx = 0;
  let sy = 0;
  for (const pad of pads) {
    if (!pad || !pad.connected) continue;
    const prev = padPrev.get(pad.index) ?? [];
    const now = pad.buttons.map((b) => b.pressed || b.value > 0.5);
    now.forEach((down, i) => {
      const hold = PAD_HOLD[i];
      if (hold && down !== !!prev[i]) setDuelHeld(hold, down, `pad${pad.index}b${i}`);
      const press = PAD_PRESS[i];
      if (press && down && !prev[i]) queueDuelInput(press);
      if (i === PAD_TARGET_BUTTON && down && !prev[i]) queueDuelTargetCycle();
    });
    padPrev.set(pad.index, now);
    const ax = pad.axes[0] ?? 0;
    const ay = pad.axes[1] ?? 0;
    if (Math.hypot(ax, ay) > PAD_DEADZONE) {
      sx = ax;
      sy = -ay;
    }
  }
  setDuelPadStick(sx, sy);
}

/** requestAnimationFrame loop feeding the fixed-step accumulator while `running`. */
export function useDuelLoop(running: boolean): void {
  useEffect(() => {
    if (!running) return;
    const raf: (cb: FrameRequestCallback) => number =
      typeof window.requestAnimationFrame === 'function' ? window.requestAnimationFrame.bind(window) : (cb) => window.setTimeout(() => cb(performance.now()), 16);
    const caf: (id: number) => void = typeof window.cancelAnimationFrame === 'function' ? window.cancelAnimationFrame.bind(window) : (id) => window.clearTimeout(id);
    let last = performance.now();
    let id = 0;
    const frame = (t: number) => {
      const dt = (t - last) / 1000;
      last = t;
      if (!useDuelStore.getState().autoplay) pollDuelGamepads();
      tickDuel(dt);
      id = raf(frame);
    };
    id = raf(frame);
    return () => caf(id);
  }, [running]);
}
