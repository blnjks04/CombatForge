import { useCombatStore } from '../../store/useCombatStore';
import type { ValidationIssue } from './validator';

/** Moves the editor selection to the issue's move / window / hitbox / route / root motion / cue / enemy. */
export function navigateToIssue(issue: ValidationIssue): void {
  const s = useCombatStore.getState();
  if (issue.targetKind === 'enemy') {
    // enemy attack patterns are edited in the Duel Arena (pattern editor)
    if (issue.enemyId) s.selectEnemy(issue.enemyId);
    useCombatStore.getState().setActiveTab('duel');
    return;
  }
  if (issue.targetKind === 'route') {
    s.selectWeapon(issue.weaponId);
    if (issue.moveId) s.selectMove(issue.moveId);
    if (issue.targetId) useCombatStore.getState().setActiveRoute(issue.targetId);
    useCombatStore.getState().setActiveTab('combo');
    return;
  }
  if (issue.moveId) s.selectMove(issue.moveId);
  else s.selectWeapon(issue.weaponId);
  const st = useCombatStore.getState();
  if (issue.targetKind === 'window' && issue.targetId) st.selectWindow(issue.targetId);
  if (issue.targetKind === 'hitbox' && issue.targetId) st.selectHitbox(issue.targetId);
  if (issue.targetKind === 'rootMotion' && issue.targetId) st.selectRootMotion(issue.targetId);
  if (issue.targetKind === 'cue' && issue.targetId) st.selectCue(issue.targetId);
  st.setActiveTab('studio');
}
