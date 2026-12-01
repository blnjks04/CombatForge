/**
 * Feel Lab store-bound actions: checklist fixes, A/B snapshot swap / restore, batch apply.
 * Every project edit here is exactly ONE undo step (one store action).
 */
import type { CombatProject, MoveData } from '../../types/combat';
import { findMove } from '../../lib/combatMath';
import { cloneMoveWithNewIds } from '../../lib/factories';
import { notify } from '../../lib/notify';
import { previewBatch, selectMoves } from '../../lib/batchEdit';
import { useCombatStore } from '../../store/useCombatStore';
import { useLabStore, type LabSnapshot } from '../../store/useLabStore';
import type { ChecklistAction } from './checklist';
import { buildBatchEdit, buildMoveFilter, type BatchForm } from './batchLogic';
import { timeLabel } from './labMetrics';
import { useLabUi } from './useLabUi';
import { applyFeelRecipe, canTakeRecipe, getRecipe, type FeelRecipeId } from '../inspector/feelRecipes';

const store = () => useCombatStore.getState();

function jumpToStudio(frame?: number) {
  const s = store();
  if (s.activeTab !== 'studio') s.setActiveTab('studio');
  if (frame !== undefined) store().setCurrentFrame(frame);
}

/** Executes a checklist action on the move `moveId`. Returns false when the target no longer exists. */
export function runChecklistAction(moveId: string, action: ChecklistAction): boolean {
  const s = store();
  const move = findMove(s.project, moveId)?.move;
  if (!move) return false;
  switch (action.kind) {
    case 'select_window': {
      const w = move.windows.find((x) => x.id === action.windowId);
      if (!w) return false;
      jumpToStudio(w.startFrame);
      store().selectWindow(w.id);
      return true;
    }
    case 'select_hitbox': {
      const h = move.hitboxes.find((x) => x.id === action.hitboxId);
      if (!h) return false;
      jumpToStudio(h.startFrame);
      store().selectHitbox(h.id);
      return true;
    }
    case 'cues_on_hit':
      s.mutateMove(moveId, 'Cue trigger → on hit', (d) => {
        for (const c of d.feedbackCues ?? []) if (action.cueIds.includes(c.id)) c.trigger = 'on_hit';
      });
      return true;
    case 'set_hitstop':
      if (move.hitstop) s.setHitstop(moveId, { attackerFrames: action.frames, victimFrames: action.frames });
      else s.updateMove(moveId, { hitstopFrames: action.frames });
      return true;
    case 'add_cue':
      return s.addFeedbackCue(moveId, action.cue) !== null;
    case 'add_window':
      return s.addWindow(moveId, action.type, action.startFrame, action.endFrame) !== null;
    case 'set_window_range': {
      const patch: { startFrame?: number; endFrame?: number } = {};
      if (action.startFrame !== undefined) patch.startFrame = action.startFrame;
      if (action.endFrame !== undefined) patch.endFrame = action.endFrame;
      s.updateWindow(moveId, action.windowId, patch);
      return true;
    }
    case 'set_window_condition':
      s.updateWindow(moveId, action.windowId, { condition: action.condition });
      return true;
    case 'add_reaction':
      s.setHitReaction(moveId);
      return true;
    case 'set_hitstun':
      s.setHitReaction(moveId, { hitstunFrames: action.frames });
      return true;
    case 'open_batch':
      useLabUi.getState().patchBatch({ weaponId: action.weaponId, motionType: '', nameIncludes: '' });
      useLabStore.getState().setLabSection('batch');
      return true;
  }
}

// ------------------------------------------------------------------------------------ A/B

/** Snapshot of the live move (label = "<name> @ HH:MM:SS"). Returns the id or null. */
export function takeSnapshot(moveId: string, label?: string): string | null {
  const found = findMove(store().project, moveId);
  if (!found) return null;
  return useLabStore.getState().addSnapshot(found.move, found.weapon.id, label ?? `${found.move.name} @ ${timeLabel(Date.now())}`);
}

/** Links of `move` whose target no longer exists are dropped (a snapshot can be older than a deleted move). */
function withLiveLinks(move: MoveData): { move: MoveData; dropped: number } {
  const p = store().project;
  const links = move.nextCombos.filter((l) => !!findMove(p, l.targetMoveId));
  return { move: { ...move, nextCombos: links }, dropped: move.nextCombos.length - links.length };
}

/**
 * A/B swap: the live move becomes the snapshot's version (ONE undo step) and the previous live
 * version is kept as a new snapshot, which becomes the comparison target.
 */
export function swapWithSnapshot(snapshotId: string): boolean {
  const lab = useLabStore.getState();
  const snap = lab.snapshots.find((x) => x.id === snapshotId);
  if (!snap) return false;
  const live = findMove(store().project, snap.moveId);
  if (!live) return false;
  const prevId = lab.addSnapshot(live.move, live.weapon.id, `${live.move.name} (교체 전) @ ${timeLabel(Date.now())}`);
  const { move, dropped } = withLiveLinks(structuredClone(snap.move));
  const ok = store().replaceMove(snap.moveId, move, `A/B swap: ${snap.label}`);
  if (!ok) {
    useLabStore.getState().removeSnapshot(prevId);
    return false;
  }
  useLabStore.getState().setCompare({ moveId: snap.moveId, snapshotId: prevId });
  notify(
    'success',
    `A/B 교체: ${snap.label}`,
    `이전 버전은 새 스냅샷으로 보관했습니다.${dropped ? ` 사라진 무브로 가는 링크 ${dropped}개 제외.` : ''} Ctrl+Z로 되돌리기`,
  );
  return true;
}

/** Re-creates a snapshot whose move was deleted as a NEW move (fresh ids) in its weapon (or the active one). */
export function restoreSnapshot(snap: LabSnapshot): string | null {
  const s = store();
  const weaponId = s.project.weapons.some((w) => w.id === snap.weaponId) ? snap.weaponId : s.project.activeWeaponId;
  if (!weaponId) return null;
  const { move } = withLiveLinks(cloneMoveWithNewIds(snap.move, ' (restored)'));
  const id = s.addMove(weaponId, move);
  if (id) notify('success', `스냅샷 복원: ${move.name}`, 'Ctrl+Z로 되돌리기');
  return id;
}

// ------------------------------------------------------------------------------------ batch

/** Preview of the batch form against the current project. */
export function previewBatchForm(form: BatchForm, p: CombatProject = store().project) {
  const refs = selectMoves(p, buildMoveFilter(form));
  const edit = buildBatchEdit(form);
  return { refs, edit, preview: previewBatch(p, refs, edit) };
}

/** Moves of the batch filter a feel recipe can be applied to (they can hit). */
export function recipeTargets(form: BatchForm, p: CombatProject = store().project): MoveData[] {
  const refs = selectMoves(p, buildMoveFilter(form));
  return refs.map((r) => findMove(p, r.moveId)?.move).filter((m): m is MoveData => !!m && canTakeRecipe(m));
}

/** Applies a feel recipe to every filtered attack move as ONE undo step; returns the number of moves changed. */
export function applyRecipeBatch(form: BatchForm, recipeId: FeelRecipeId, intensity = 1): number {
  const targets = recipeTargets(form);
  if (!targets.length) {
    notify('info', '레시피를 적용할 공격 무브가 없습니다');
    return 0;
  }
  const recipe = getRecipe(recipeId);
  const edits = targets.map((m) => ({ moveId: m.id, move: applyFeelRecipe(m, recipeId, intensity).move }));
  const n = store().applyMoveBatch(`Feel recipe: ${recipe.label} (${edits.length} moves)`, edits);
  if (n > 0) notify('success', `레시피 ${recipe.label}: ${n}개 무브`, '한 번의 Ctrl+Z로 모두 되돌릴 수 있습니다');
  return n;
}

/** Applies the batch form as ONE undo step; returns the number of moves changed. */
export function applyBatchForm(form: BatchForm): number {
  const { preview } = previewBatchForm(form);
  if (!preview.moves.length) {
    notify('info', '바뀌는 무브가 없습니다');
    return 0;
  }
  const n = store().applyMoveBatch(`Batch edit (${preview.moves.length} moves)`, preview.moves.map((m) => ({ moveId: m.id, move: m })));
  if (n > 0) notify('success', `${n}개 무브 일괄 편집`, '한 번의 Ctrl+Z로 모두 되돌릴 수 있습니다');
  return n;
}
