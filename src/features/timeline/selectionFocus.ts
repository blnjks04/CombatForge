import { create } from 'zustand';
import type { MoveData } from '../../types/combat';
import { selectActiveMove, useCombatStore, type CombatState } from '../../store/useCombatStore';

/*
 * Which kind of timeline item the user selected most recently.
 *
 * The store keeps four independent selections (window, hitbox, root-motion segment, cue) that can
 * all be set at once. The Delete key and the timeline selection strip act on ONE "focused" item:
 *
 *   1. if the most recently selected kind is a root-motion segment or a cue (and it still exists),
 *      that item;
 *   2. otherwise the legacy order: selected window, else selected hitbox, else root-motion segment,
 *      else cue.
 *
 * Phase 4 adds anim speed segments and hurtbox windows: they are the target only when they were
 * selected most recently (else they come last), so the older rules are unchanged.
 *
 * Window vs hitbox keeps the pre-Phase-3 priority (window first) so existing behaviour / tests stay
 * unchanged. Recency is tracked from store selection changes (any caller) plus explicit
 * `markSelected()` calls from our own click handlers (re-selecting the same id is not a change).
 */

export type SelectionKind = 'window' | 'hitbox' | 'rootMotion' | 'cue' | 'animSpeed' | 'hurtboxWindow';

interface FocusState {
  kind: SelectionKind | null;
}

export const useSelectionFocus = create<FocusState>()(() => ({ kind: null }));

export function markSelected(kind: SelectionKind): void {
  if (useSelectionFocus.getState().kind !== kind) useSelectionFocus.setState({ kind });
}

useCombatStore.subscribe((s, p) => {
  if (s.selectedAnimSpeedId && s.selectedAnimSpeedId !== p.selectedAnimSpeedId) markSelected('animSpeed');
  else if (s.selectedHurtboxWindowId && s.selectedHurtboxWindowId !== p.selectedHurtboxWindowId) markSelected('hurtboxWindow');
  else if (s.selectedCueId && s.selectedCueId !== p.selectedCueId) markSelected('cue');
  else if (s.selectedRootMotionId && s.selectedRootMotionId !== p.selectedRootMotionId) markSelected('rootMotion');
  else if (s.selectedHitboxId && s.selectedHitboxId !== p.selectedHitboxId) markSelected('hitbox');
  else if (s.selectedWindowId && s.selectedWindowId !== p.selectedWindowId) markSelected('window');
});

export type FocusedSelection =
  | { kind: 'window'; id: string }
  | { kind: 'hitbox'; id: string }
  | { kind: 'rootMotion'; id: string }
  | { kind: 'cue'; id: string }
  | { kind: 'animSpeed'; id: string }
  | { kind: 'hurtboxWindow'; id: string };

type SelectionIds = Pick<CombatState, 'selectedWindowId' | 'selectedHitboxId' | 'selectedRootMotionId' | 'selectedCueId'> &
  Partial<Pick<CombatState, 'selectedAnimSpeedId' | 'selectedHurtboxWindowId'>>;

/** The single item Delete / the selection strip act on (see rule above), or null. */
export function resolveFocusedSelection(
  s: SelectionIds,
  move: Pick<MoveData, 'windows' | 'hitboxes' | 'rootMotion' | 'feedbackCues' | 'animSpeed' | 'hurtboxWindows'> | undefined,
  recent: SelectionKind | null,
): FocusedSelection | null {
  if (!move) return null;
  const win = s.selectedWindowId && move.windows.some((w) => w.id === s.selectedWindowId) ? s.selectedWindowId : null;
  const hb = s.selectedHitboxId && move.hitboxes.some((h) => h.id === s.selectedHitboxId) ? s.selectedHitboxId : null;
  const rm = s.selectedRootMotionId && move.rootMotion?.some((r) => r.id === s.selectedRootMotionId) ? s.selectedRootMotionId : null;
  const cue = s.selectedCueId && move.feedbackCues?.some((c) => c.id === s.selectedCueId) ? s.selectedCueId : null;
  const as = s.selectedAnimSpeedId && move.animSpeed?.some((a) => a.id === s.selectedAnimSpeedId) ? s.selectedAnimSpeedId : null;
  const hw = s.selectedHurtboxWindowId && move.hurtboxWindows?.some((h) => h.id === s.selectedHurtboxWindowId) ? s.selectedHurtboxWindowId : null;
  if (recent === 'animSpeed' && as) return { kind: 'animSpeed', id: as };
  if (recent === 'hurtboxWindow' && hw) return { kind: 'hurtboxWindow', id: hw };
  if (recent === 'cue' && cue) return { kind: 'cue', id: cue };
  if (recent === 'rootMotion' && rm) return { kind: 'rootMotion', id: rm };
  if (win) return { kind: 'window', id: win };
  if (hb) return { kind: 'hitbox', id: hb };
  if (rm) return { kind: 'rootMotion', id: rm };
  if (cue) return { kind: 'cue', id: cue };
  if (as) return { kind: 'animSpeed', id: as };
  if (hw) return { kind: 'hurtboxWindow', id: hw };
  return null;
}

/** Hook: the focused selection of the active move. */
export function useFocusedSelection(move: MoveData | undefined): FocusedSelection | null {
  const recent = useSelectionFocus((f) => f.kind);
  const selectedWindowId = useCombatStore((s) => s.selectedWindowId);
  const selectedHitboxId = useCombatStore((s) => s.selectedHitboxId);
  const selectedRootMotionId = useCombatStore((s) => s.selectedRootMotionId);
  const selectedCueId = useCombatStore((s) => s.selectedCueId);
  const selectedAnimSpeedId = useCombatStore((s) => s.selectedAnimSpeedId);
  const selectedHurtboxWindowId = useCombatStore((s) => s.selectedHurtboxWindowId);
  return resolveFocusedSelection(
    { selectedWindowId, selectedHitboxId, selectedRootMotionId, selectedCueId, selectedAnimSpeedId, selectedHurtboxWindowId },
    move,
    recent,
  );
}

/** Removes the focused item (Delete key / strip button). Returns true when something was deleted. */
export function deleteFocusedSelection(): boolean {
  const s = useCombatStore.getState();
  const move = selectActiveMove(s);
  const target = resolveFocusedSelection(s, move, useSelectionFocus.getState().kind);
  if (!move || !target) return false;
  switch (target.kind) {
    case 'window':
      s.removeWindow(move.id, target.id);
      s.selectWindow(null);
      break;
    case 'hitbox':
      s.removeHitbox(move.id, target.id);
      s.selectHitbox(null);
      break;
    case 'rootMotion':
      s.removeRootMotionSegment(move.id, target.id);
      s.selectRootMotion(null);
      break;
    case 'cue':
      s.removeFeedbackCue(move.id, target.id);
      s.selectCue(null);
      break;
    case 'animSpeed':
      s.removeAnimSpeedSegment(move.id, target.id);
      s.selectAnimSpeed(null);
      break;
    case 'hurtboxWindow':
      s.removeHurtboxWindow(move.id, target.id);
      s.selectHurtboxWindow(null);
      break;
  }
  return true;
}

