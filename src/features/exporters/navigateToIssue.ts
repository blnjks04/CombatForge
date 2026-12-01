import { useCombatStore } from '../../store/useCombatStore';
import { useLabStore } from '../../store/useLabStore';
import type { ValidationIssue } from './validator';

/**
 * Focuses an enemy attack pattern in the Duel Arena's pattern editor once it is rendered.
 * The editor keeps its selection in local state (features/duel), so this clicks the pattern's own
 * "Select pattern" button (`pattern-item-<id>`), retrying for a few frames while the tab mounts.
 * Harmless when the item never appears (the enemy is still selected).
 */
export function focusEnemyPattern(patternId: string, tries = 12): void {
  if (typeof document === 'undefined' || typeof requestAnimationFrame !== 'function') return;
  const attempt = (left: number) => {
    const item = document.querySelector<HTMLElement>(`[data-testid="pattern-item-${CSS.escape(patternId)}"]`);
    if (item) {
      if (item.getAttribute('aria-selected') !== 'true') item.querySelector<HTMLButtonElement>('button')?.click();
      item.scrollIntoView?.({ block: 'nearest' });
      return;
    }
    if (left > 0) requestAnimationFrame(() => attempt(left - 1));
  };
  requestAnimationFrame(() => attempt(tries));
}

/**
 * Moves the editor selection to the issue's target and opens the tab / panel that edits it:
 * - move-level targets (window / hitbox / root motion / cue / anim speed / hurtbox window / link /
 *   move) → select the move (+ the item) in the Studio;
 * - route → Combo Graph with the route active;
 * - enemy (attack pattern) → Duel Arena with the enemy (and the pattern) selected;
 * - hurtbox → Studio with the owner selected (enemy = the Studio dummy) and the hurtbox selected,
 *   hurtboxes shown in the viewport so the gizmo can edit it;
 * - player (guard settings) → Duel Arena; feel (project FeelOptions) → Lab drawer "feel" section.
 * Project-level targets never change the selected weapon / move.
 */
export function navigateToIssue(issue: ValidationIssue): void {
  const s = useCombatStore.getState();
  switch (issue.targetKind) {
    case 'enemy':
      // enemy attack patterns are edited in the Duel Arena (pattern editor)
      if (issue.enemyId) s.selectEnemy(issue.enemyId);
      useCombatStore.getState().setActiveTab('duel');
      if (issue.targetId) focusEnemyPattern(issue.targetId);
      return;
    case 'player':
      // project.player.guard is edited in the Duel Arena
      s.setActiveTab('duel');
      return;
    case 'feel': {
      const lab = useLabStore.getState();
      lab.setLabSection('feel');
      lab.setLabOpen(true);
      return;
    }
    case 'hurtbox': {
      // enemy hurtboxes: the Studio dummy stands in for the ACTIVE enemy (inspector + viewport gizmo edit them)
      if (issue.enemyId) s.selectEnemy(issue.enemyId);
      const st = useCombatStore.getState();
      if (issue.targetId) {
        st.selectHurtbox(issue.targetId);
        if (st.selectedHitboxId) st.selectHitbox(null);
      }
      if (!useLabStore.getState().showHurtboxes) useLabStore.getState().setDisplay({ showHurtboxes: true });
      st.setActiveTab('studio');
      return;
    }
    case 'route':
      s.selectWeapon(issue.weaponId);
      if (issue.moveId) s.selectMove(issue.moveId);
      if (issue.targetId) useCombatStore.getState().setActiveRoute(issue.targetId);
      useCombatStore.getState().setActiveTab('combo');
      return;
    default:
      break;
  }
  if (issue.moveId) s.selectMove(issue.moveId);
  else s.selectWeapon(issue.weaponId);
  const st = useCombatStore.getState();
  const id = issue.targetId;
  if (id) {
    switch (issue.targetKind) {
      case 'window':
        st.selectWindow(id);
        break;
      case 'hitbox':
        st.selectHitbox(id);
        break;
      case 'rootMotion':
        st.selectRootMotion(id);
        break;
      case 'cue':
        st.selectCue(id);
        break;
      case 'animSpeed':
        st.selectAnimSpeed(id);
        break;
      case 'hurtboxWindow':
        st.selectHurtboxWindow(id);
        break;
      default:
        break;
    }
  }
  st.setActiveTab('studio');
}
