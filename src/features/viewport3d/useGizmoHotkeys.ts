import { useEffect } from 'react';
import { useHelpStore } from '../../components/ui/useHelpHotkey';
import { useCombatStore } from '../../store/useCombatStore';
import type { GizmoMode } from './gizmoMath';
import { gizmoDrag, useViewportUi } from './viewStore';

function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.tagName !== 'string') return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true;
}

/** Letter match by physical key too, so the shortcuts work with a Korean IME active. */
const isLetter = (e: KeyboardEvent, letter: string) => e.key.toLowerCase() === letter || e.code === `Key${letter.toUpperCase()}`;

export const GIZMO_HOTKEYS: { mode: GizmoMode; letter: string }[] = [
  { mode: 'translate', letter: 'w' },
  { mode: 'rotate', letter: 'e' },
  { mode: 'scale', letter: 'r' },
];

/** Gizmo mode for a keydown, or null when the key is not a gizmo hotkey in this context. */
export function gizmoModeForKey(e: KeyboardEvent): GizmoMode | null {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return null;
  if (isTypingTarget(e.target)) return null;
  if (useCombatStore.getState().activeTab !== 'studio') return null;
  if (useHelpStore.getState().open) return null;
  if (gizmoDrag.active) return null; // never switch mode mid-drag
  return GIZMO_HOTKEYS.find((h) => isLetter(e, h.letter))?.mode ?? null;
}

/**
 * Studio-only gizmo hotkeys: W translate / E rotate / R scale (no Ctrl/Meta/Alt, not while
 * typing or while the shortcut help is open). Escape during a drag reverts that drag; the
 * timeline's Escape handler then deselects, which detaches the gizmo.
 */
export function useGizmoHotkeys(): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mode = gizmoModeForKey(e);
      if (!mode) return;
      e.preventDefault();
      useViewportUi.getState().setGizmoMode(mode);
    };
    // Capture phase: revert an active drag BEFORE the (bubble) deselect handler unmounts the gizmo.
    const onEscapeCapture = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !gizmoDrag.active) return;
      gizmoDrag.cancel?.();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keydown', onEscapeCapture, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keydown', onEscapeCapture, true);
    };
  }, []);
}
