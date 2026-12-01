import { useEffect } from 'react';
import { selectActiveMove, useCombatStore } from '../../store/useCombatStore';
import { lastFrameIndex } from './timelineMath';
import { usePlaybackClock } from './usePlaybackClock';
import { deleteFocusedSelection } from './selectionFocus';

/** True when keyboard focus is in a text-entry control (hotkeys must not steal typing). */
export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.tagName !== 'string') return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true;
}

/** Inputs without a native text-undo history (selects, sliders, checkboxes...): app undo applies there. */
const NO_TEXT_UNDO_INPUTS = new Set(['range', 'checkbox', 'radio', 'color', 'button', 'submit', 'reset', 'file']);
function hasNativeTextUndo(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.tagName !== 'string') return false;
  if (el.tagName === 'SELECT') return false;
  if (el.tagName === 'INPUT') return !NO_TEXT_UNDO_INPUTS.has((el as HTMLInputElement).type);
  return isTypingTarget(el);
}

const isComma = (e: KeyboardEvent) => e.code === 'Comma' || e.key === ',' || e.key === '<';
const isPeriod = (e: KeyboardEvent) => e.code === 'Period' || e.key === '.' || e.key === '>';
const isSpace = (e: KeyboardEvent) => e.code === 'Space' || e.key === ' ';
/** Letter match by physical key too, so shortcuts work with a Korean IME active. */
const isLetter = (e: KeyboardEvent, letter: string) =>
  e.key.toLowerCase() === letter || e.code === `Key${letter.toUpperCase()}`;

/**
 * Global keyboard shortcuts + the single playback clock. Mounted once in App.
 *
 * Global: Ctrl+Z undo, Ctrl+Y / Ctrl+Shift+Z redo, Ctrl+S save file, Ctrl+O open file.
 * Studio tab: Space play/pause, , / . step (Shift = 10), Home / End, Delete / Backspace
 * remove the focused selection (most recently selected cue / root-motion / anim-speed segment /
 * hurtbox window, else window, else hitbox; see selectionFocus.ts), Escape deselect.
 * Mouse: Alt + drag a range edge on the timeline = ripple edit (rangeDrag.ts startRippleDrag).
 */
export function useTimelineHotkeys(): void {
  usePlaybackClock();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const typing = isTypingTarget(e.target);
      const s = useCombatStore.getState();
      const mod = e.ctrlKey || e.metaKey;

      if (mod && !e.altKey) {
        // Save / open also work while typing (otherwise the browser's own dialogs open).
        if (isLetter(e, 's')) {
          e.preventDefault();
          s.saveProjectToFile();
          return;
        }
        if (isLetter(e, 'o')) {
          e.preventDefault();
          void s.openProjectFile();
          return;
        }
        if (hasNativeTextUndo(e.target)) return; // keep native text undo inside text inputs
        if (isLetter(e, 'z')) {
          e.preventDefault();
          if (e.shiftKey) s.redo();
          else s.undo();
          return;
        }
        if (isLetter(e, 'y')) {
          e.preventDefault();
          s.redo();
        }
        return;
      }

      if (typing || e.altKey || s.activeTab !== 'studio') return;
      const move = selectActiveMove(s);

      if (isSpace(e)) {
        e.preventDefault(); // no page scroll, no click on a focused button
        if (!e.repeat && move) s.togglePlay();
        return;
      }
      if (isComma(e) || isPeriod(e)) {
        if (!move) return;
        e.preventDefault();
        s.stepFrame((isComma(e) ? -1 : 1) * (e.shiftKey ? 10 : 1));
        return;
      }
      switch (e.key) {
        case 'Home':
          if (!move) return;
          e.preventDefault();
          s.setCurrentFrame(0);
          return;
        case 'End':
          if (!move) return;
          e.preventDefault();
          s.setCurrentFrame(lastFrameIndex(move.totalFrames));
          return;
        case 'Delete':
        case 'Backspace': {
          if (!move) return;
          // the most recently selected cue / root-motion segment, else window, else hitbox (selectionFocus.ts)
          if (deleteFocusedSelection()) e.preventDefault();
          return;
        }
        case 'Escape':
          if (
            s.selectedWindowId ||
            s.selectedHitboxId ||
            s.selectedRootMotionId ||
            s.selectedCueId ||
            s.selectedAnimSpeedId ||
            s.selectedHurtboxWindowId
          ) {
            s.selectWindow(null);
            s.selectHitbox(null);
            s.selectRootMotion(null);
            s.selectCue(null);
            s.selectAnimSpeed(null);
            s.selectHurtboxWindow(null);
          }
          return;
        default:
      }
    };

    // Firefox activates a focused button on Space keyup; swallow it in the studio.
    const onKeyUp = (e: KeyboardEvent) => {
      if (!isSpace(e) || isTypingTarget(e.target)) return;
      if (useCombatStore.getState().activeTab !== 'studio') return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'BUTTON' || el.getAttribute?.('role') === 'button')) e.preventDefault();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);
}
