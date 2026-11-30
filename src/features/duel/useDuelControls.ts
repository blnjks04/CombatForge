import { useEffect } from 'react';
import { useHelpStore } from '../../components/ui/useHelpHotkey';
import type { DuelAction } from './duelEngine';
import { queueDuelInput, tickDuel } from './duelRuntime';

export type DuelKeyAction = DuelAction | 'reset';

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.tagName !== 'string') return false;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable === true;
}

/**
 * Key → duel action (ARCHITECTURE §10.6). Matched by `e.code` first so letters also work with a
 * Korean (or any non-Latin) IME / layout, then by `e.key`.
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
  }
  const k = (e.key ?? '').toLowerCase();
  if (k === 'j') return 'light';
  if (k === 'k') return 'heavy';
  if (k === ' ') return 'dodge';
  if (k === 'f' || k === 'shift') return 'parry';
  if (k === 'r') return 'reset';
  return null;
}

/**
 * Duel hotkeys while the Duel Arena tab is mounted: J light, K heavy, Space dodge, F/Shift parry,
 * R reset. Ignored while typing, with Ctrl/Meta/Alt, and while the shortcut help is open.
 */
export function useDuelControls(onReset: () => void): void {
  useEffect(() => {
    const blocked = (e: KeyboardEvent) => e.ctrlKey || e.metaKey || e.altKey || useHelpStore.getState().open || isTyping(e.target);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || blocked(e)) return;
      const action = mapDuelKey(e);
      if (!action) return;
      // Space must not click the focused button or scroll; the letters must not trigger browser find.
      e.preventDefault();
      if (e.repeat) return;
      if (action === 'reset') onReset();
      else queueDuelInput(action);
    };
    // Space activates a focused <button> on keyup in some browsers: swallow it as well.
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !blocked(e)) e.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [onReset]);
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
      tickDuel(dt);
      id = raf(frame);
    };
    id = raf(frame);
    return () => caf(id);
  }, [running]);
}
